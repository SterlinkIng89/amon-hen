package backend

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const (
	reservedEditDirName = ".amon-hen-edits"
	editProbeTimeout    = 15 * time.Second
)

// EditRange represents a half-open millisecond interval [StartMs, EndMs).
type EditRange struct {
	StartMs int64 `json:"startMs"`
	EndMs   int64 `json:"endMs"`
}

// EditSource describes a validated local recording bound to a revision token.
type EditSource struct {
	Path        string `json:"path"`
	Revision    string `json:"revision"`
	DurationMs  int64  `json:"durationMs"`
	Size        int64  `json:"size"`
	AudioTracks int    `json:"audioTracks"`
	HasOriginal bool   `json:"hasOriginal"`
}

// EditRequest specifies a proposed cut operation against an inspected source.
type EditRequest struct {
	Path     string      `json:"path"`
	Revision string      `json:"revision"`
	Mode     string      `json:"mode"`
	Removed  []EditRange `json:"removed"`
}

type ffprobeEditOutput struct {
	Streams []struct {
		CodecType   string `json:"codec_type"`
		Disposition struct {
			AttachedPic int `json:"attached_pic"`
		} `json:"disposition"`
	} `json:"streams"`
	Format struct {
		Duration string `json:"duration"`
	} `json:"format"`
}

func isTempEditFilename(name string) bool {
	ext := strings.ToLower(filepath.Ext(name))
	switch ext {
	case ".tmp", ".part", ".crdownload", ".swp":
		return true
	default:
		return false
	}
}

func canonicalizePath(p string) (string, error) {
	abs := normalizePath(p)
	resolved, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", err
	}
	return normalizePath(resolved), nil
}

func editSourceRevision(canonPath string, size, modTimeUnixNano int64) string {
	raw := fmt.Sprintf("%s|%d|%d", canonPath, size, modTimeUnixNano)
	sum := sha256.Sum256([]byte(raw))
	return fmt.Sprintf("%x", sum)
}

func (a *App) resolveEditSourcePath(path string) (string, os.FileInfo, error) {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return "", nil, fmt.Errorf("source path is required")
	}

	canonPath, err := canonicalizePath(trimmed)
	if err != nil {
		return "", nil, fmt.Errorf("failed to resolve source path: %w", err)
	}

	if isTempEditFilename(filepath.Base(canonPath)) {
		return "", nil, fmt.Errorf("temporary files cannot be edited: %s", filepath.Base(canonPath))
	}
	if isEditInternal(canonPath) {
		return "", nil, fmt.Errorf("files inside %s cannot be edited", reservedEditDirName)
	}

	a.configMu.RLock()
	roots := make([]string, len(a.config.Folders))
	copy(roots, a.config.Folders)
	a.configMu.RUnlock()

	withinRoot := false
	for _, root := range roots {
		if strings.TrimSpace(root) == "" {
			continue
		}
		canonRoot, rootErr := canonicalizePath(root)
		if rootErr != nil {
			continue
		}
		if isPathWithinRoot(canonRoot, canonPath, false) {
			withinRoot = true
			break
		}
	}
	if !withinRoot {
		return "", nil, fmt.Errorf("source path is outside configured library folders")
	}

	info, err := os.Stat(canonPath)
	if err != nil {
		return "", nil, fmt.Errorf("failed to stat source file: %w", err)
	}
	if !info.Mode().IsRegular() {
		return "", nil, fmt.Errorf("source path must be a regular file")
	}

	return canonPath, info, nil
}

func probeEditSource(path string) (durationMs int64, audioTracks int, err error) {
	ctx, cancel := context.WithTimeout(context.Background(), editProbeTimeout)
	defer cancel()

	cmd := exec.CommandContext(
		ctx,
		"ffprobe",
		"-v", "error",
		"-print_format", "json",
		"-show_format",
		"-show_streams",
		path,
	)
	hideWindow(cmd)

	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg != "" {
			return 0, 0, fmt.Errorf("ffprobe failed: %s: %w", msg, err)
		}
		return 0, 0, fmt.Errorf("ffprobe failed: %w", err)
	}

	var parsed ffprobeEditOutput
	if err := json.Unmarshal(stdout.Bytes(), &parsed); err != nil {
		return 0, 0, fmt.Errorf("failed to parse ffprobe output: %w", err)
	}

	hasVideo := false
	for _, stream := range parsed.Streams {
		switch stream.CodecType {
		case "video":
			if stream.Disposition.AttachedPic == 0 {
				hasVideo = true
			}
		case "audio":
			audioTracks++
		}
	}
	if !hasVideo {
		return 0, 0, fmt.Errorf("source file has no video stream")
	}

	durStr := strings.TrimSpace(parsed.Format.Duration)
	if durStr == "" || durStr == "N/A" {
		return 0, 0, fmt.Errorf("source file duration is unavailable")
	}
	durSecs, err := strconv.ParseFloat(durStr, 64)
	if err != nil || math.IsNaN(durSecs) || math.IsInf(durSecs, 0) || durSecs <= 0 {
		return 0, 0, fmt.Errorf("invalid source duration %q", durStr)
	}

	durationMs = int64(math.Round(durSecs * 1000))
	if durationMs <= 0 {
		return 0, 0, fmt.Errorf("source duration must be positive")
	}

	return durationMs, audioTracks, nil
}

var editSourceProbeFn = probeEditSource

func (a *App) probeEditSourceWithLimit(path string) (int64, int, error) {
	if a.thumbSem != nil {
		a.thumbSem <- struct{}{}
		defer func() { <-a.thumbSem }()
	}
	return editSourceProbeFn(path)
}

// InspectEditSource validates a local library recording and probes its video,
// duration, and audio stream metadata directly with ffprobe (bypassing caches).
func (a *App) InspectEditSource(path string) (EditSource, error) {
	canonPath, info, err := a.resolveEditSourcePath(path)
	if err != nil {
		return EditSource{}, err
	}
	if recErr := a.editRecoveryError(canonPath); recErr != nil {
		return EditSource{}, recErr
	}

	durationMs, audioTracks, err := a.probeEditSourceWithLimit(canonPath)
	if err != nil {
		return EditSource{}, err
	}

	src := EditSource{
		Path:        canonPath,
		Revision:    editSourceRevision(canonPath, info.Size(), info.ModTime().UnixNano()),
		DurationMs:  durationMs,
		Size:        info.Size(),
		AudioTracks: audioTracks,
	}

	_, hasOriginal, err := lookupEditOriginal(src)
	if err != nil {
		return EditSource{}, err
	}
	src.HasOriginal = hasOriginal

	if postInfo, statErr := os.Stat(canonPath); statErr == nil &&
		postInfo.Mode().IsRegular() &&
		editSourceRevision(canonPath, postInfo.Size(), postInfo.ModTime().UnixNano()) == src.Revision {
		a.analysisProbes.remember(src)
	}

	return src, nil
}

func validateEditRequest(src EditSource, req EditRequest) ([]EditRange, error) {
	if src.DurationMs <= 0 {
		return nil, fmt.Errorf("source duration must be positive")
	}
	if strings.TrimSpace(src.Revision) == "" {
		return nil, fmt.Errorf("source revision is required")
	}
	if strings.TrimSpace(req.Path) == "" || !strings.EqualFold(filepath.Clean(req.Path), filepath.Clean(src.Path)) {
		return nil, fmt.Errorf("edit request path does not match inspected source")
	}
	if req.Revision == "" || req.Revision != src.Revision {
		return nil, fmt.Errorf("edit request revision is stale")
	}
	if req.Mode != "precise" && req.Mode != "fast" {
		return nil, fmt.Errorf("unsupported edit mode %q", req.Mode)
	}
	if len(req.Removed) == 0 {
		return nil, fmt.Errorf("at least one removed range is required")
	}

	kept := make([]EditRange, 0, len(req.Removed)+1)
	var cursor int64

	for i, r := range req.Removed {
		if r.StartMs < 0 || r.EndMs > src.DurationMs || r.StartMs >= r.EndMs {
			return nil, fmt.Errorf("invalid removed range [%d, %d) for duration %d ms", r.StartMs, r.EndMs, src.DurationMs)
		}
		if i > 0 && r.StartMs < req.Removed[i-1].EndMs {
			return nil, fmt.Errorf("removed ranges must be sorted and disjoint")
		}
		if r.StartMs > cursor {
			kept = append(kept, EditRange{StartMs: cursor, EndMs: r.StartMs})
		}
		cursor = r.EndMs
	}

	if cursor < src.DurationMs {
		kept = append(kept, EditRange{StartMs: cursor, EndMs: src.DurationMs})
	}
	if len(kept) == 0 {
		return nil, fmt.Errorf("edit removes the entire recording")
	}

	return kept, nil
}
