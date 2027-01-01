package backend

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
)

const editRenderMaxStderr = 16 * 1024

var (
	checkPreciseEncoderAvailable = defaultCheckPreciseEncoder
	runPreciseFFmpegCmd          = defaultRunPreciseFFmpeg
	editRenderEncoderCacheMu     sync.RWMutex
	editRenderEncoderCache       = make(map[string]bool)
)

type renderStreamMeta struct {
	ordinal  int
	language string
	title    string
	startSec float64
}

type renderSourceMeta struct {
	containerExt string
	originSec    float64
	video        renderStreamMeta
	audios       []renderStreamMeta
}

type ffprobeRenderOutput struct {
	Streams []struct {
		Index          int               `json:"index"`
		CodecType      string            `json:"codec_type"`
		PixFmt         string            `json:"pix_fmt"`
		StartTime      string            `json:"start_time"`
		ColorTransfer  string            `json:"color_transfer"`
		ColorPrimaries string            `json:"color_primaries"`
		Tags           map[string]string `json:"tags"`
		Disposition    struct {
			AttachedPic int `json:"attached_pic"`
		} `json:"disposition"`
	} `json:"streams"`
	Format struct {
		StartTime string `json:"start_time"`
	} `json:"format"`
}

func isSupportedRenderExt(ext string) bool {
	switch strings.ToLower(ext) {
	case ".mp4", ".mov", ".mkv":
		return true
	default:
		return false
	}
}

func isUnsupportedHDRVideo(pixFmt, colorTransfer, colorPrimaries string) string {
	transfer := strings.ToLower(strings.TrimSpace(colorTransfer))
	switch transfer {
	case "smpte2084", "arib-std-b67":
		return fmt.Sprintf("HDR color transfer %q is not supported", transfer)
	}

	pix := strings.ToLower(strings.TrimSpace(pixFmt))
	primaries := strings.ToLower(strings.TrimSpace(colorPrimaries))
	highBitMarkers := []string{"p10", "p12", "p14", "p16", "010", "012", "016", "rgb48", "rgba64"}
	for _, marker := range highBitMarkers {
		if strings.Contains(pix, marker) {
			return fmt.Sprintf("high bit-depth pixel format %q is not supported", pixFmt)
		}
	}
	if primaries == "bt2020" {
		return fmt.Sprintf("wide-gamut color primaries %q are not supported", primaries)
	}
	return ""
}

func parseStartTimeSec(raw string) float64 {
	s := strings.TrimSpace(raw)
	if s == "" || s == "N/A" {
		return 0
	}
	v, err := strconv.ParseFloat(s, 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return v
}

func probeRenderSource(ctx context.Context, path string) (renderSourceMeta, error) {
	ext := strings.ToLower(filepath.Ext(path))
	if !isSupportedRenderExt(ext) {
		return renderSourceMeta{}, fmt.Errorf("unsupported container format %q (supported: .mp4, .mov, .mkv)", ext)
	}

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
		if ctxErr := ctx.Err(); ctxErr != nil {
			return renderSourceMeta{}, ctxErr
		}
		msg := strings.TrimSpace(stderr.String())
		if msg != "" {
			return renderSourceMeta{}, fmt.Errorf("ffprobe failed: %s: %w", msg, err)
		}
		return renderSourceMeta{}, fmt.Errorf("ffprobe failed: %w", err)
	}

	var parsed ffprobeRenderOutput
	if err := json.Unmarshal(stdout.Bytes(), &parsed); err != nil {
		return renderSourceMeta{}, fmt.Errorf("failed to parse ffprobe output: %w", err)
	}

	meta := renderSourceMeta{
		containerExt: ext,
	}

	videoCount := 0
	audioIdx := 0
	minStart := math.Inf(1)

	for _, s := range parsed.Streams {
		switch s.CodecType {
		case "video":
			if s.Disposition.AttachedPic != 0 {
				return renderSourceMeta{}, fmt.Errorf("unsupported attached picture stream (index %d)", s.Index)
			}
			if videoCount > 0 {
				return renderSourceMeta{}, fmt.Errorf("multiple video streams are not supported")
			}
			if reason := isUnsupportedHDRVideo(s.PixFmt, s.ColorTransfer, s.ColorPrimaries); reason != "" {
				return renderSourceMeta{}, fmt.Errorf("unsupported video stream: %s", reason)
			}
			st := parseStartTimeSec(s.StartTime)
			if st < minStart {
				minStart = st
			}
			meta.video = renderStreamMeta{
				ordinal: videoCount,
			}
			videoCount++

		case "audio":
			st := parseStartTimeSec(s.StartTime)
			if st < minStart {
				minStart = st
			}
			var lang, title string
			if s.Tags != nil {
				lang = strings.TrimSpace(s.Tags["language"])
				title = strings.TrimSpace(s.Tags["title"])
			}
			meta.audios = append(meta.audios, renderStreamMeta{
				ordinal:  audioIdx,
				language: lang,
				title:    title,
				startSec: st,
			})
			audioIdx++

		default:
			return renderSourceMeta{}, fmt.Errorf("unsupported stream type %q (index %d)", s.CodecType, s.Index)
		}
	}

	if videoCount == 0 {
		return renderSourceMeta{}, fmt.Errorf("source file has no video stream")
	}

	if math.IsInf(minStart, 0) {
		minStart = parseStartTimeSec(parsed.Format.StartTime)
	}
	meta.originSec = minStart

	return meta, nil
}

func validateKeptRanges(kept []EditRange, durationMs int64) (int64, error) {
	if durationMs <= 0 {
		return 0, fmt.Errorf("source duration must be positive")
	}
	if len(kept) == 0 {
		return 0, fmt.Errorf("at least one retained interval is required")
	}

	var totalMs int64
	for i, r := range kept {
		if r.StartMs < 0 || r.EndMs > durationMs || r.StartMs >= r.EndMs {
			return 0, fmt.Errorf("invalid retained interval [%d, %d) for duration %d ms", r.StartMs, r.EndMs, durationMs)
		}
		if i > 0 && r.StartMs < kept[i-1].EndMs {
			return 0, fmt.Errorf("retained intervals must be sorted and disjoint")
		}
		totalMs += r.EndMs - r.StartMs
	}
	if totalMs <= 0 {
		return 0, fmt.Errorf("total retained duration must be positive")
	}
	return totalMs, nil
}

func validateStagedDest(srcPath, dest string) (string, string, error) {
	if strings.TrimSpace(srcPath) == "" {
		return "", "", fmt.Errorf("source path is required")
	}
	if strings.TrimSpace(dest) == "" {
		return "", "", fmt.Errorf("destination path is required")
	}

	wsDir, err := editWorkspace(srcPath)
	if err != nil {
		return "", "", err
	}
	canonSrc, err := canonicalizePath(srcPath)
	if err != nil {
		return "", "", fmt.Errorf("failed to resolve source path: %w", err)
	}

	srcExt := strings.ToLower(filepath.Ext(canonSrc))
	if !isSupportedRenderExt(srcExt) {
		return "", "", fmt.Errorf("unsupported container format %q (supported: .mp4, .mov, .mkv)", srcExt)
	}

	cleanDest := normalizePath(dest)
	destExt := strings.ToLower(filepath.Ext(cleanDest))
	if destExt != srcExt {
		return "", "", fmt.Errorf("destination extension %q does not match source extension %q", destExt, srcExt)
	}
	if strings.EqualFold(cleanDest, canonSrc) {
		return "", "", fmt.Errorf("destination path must not equal source path")
	}

	destDir := filepath.Dir(cleanDest)
	canonDestDir, err := canonicalizePath(destDir)
	if err != nil {
		return "", "", fmt.Errorf("failed to resolve destination directory: %w", err)
	}
	if !strings.EqualFold(canonDestDir, wsDir) && !isPathWithinRoot(wsDir, canonDestDir, false) {
		return "", "", fmt.Errorf("destination must be inside the per-source edit workspace %q", wsDir)
	}
	if !strings.EqualFold(filepath.VolumeName(canonDestDir), filepath.VolumeName(wsDir)) {
		return "", "", fmt.Errorf("destination must be on the same volume as the edit workspace")
	}

	if _, err := os.Lstat(cleanDest); err == nil {
		return "", "", fmt.Errorf("destination %q already exists", cleanDest)
	} else if !os.IsNotExist(err) {
		return "", "", fmt.Errorf("failed to inspect destination %q: %w", cleanDest, err)
	}

	return canonSrc, filepath.Join(canonDestDir, filepath.Base(cleanDest)), nil
}

func defaultCheckPreciseEncoder(ctx context.Context, encoder string) error {
	editRenderEncoderCacheMu.RLock()
	cached, ok := editRenderEncoderCache[encoder]
	editRenderEncoderCacheMu.RUnlock()
	if ok {
		if cached {
			return nil
		}
		return fmt.Errorf("required encoder %q is not available in ffmpeg", encoder)
	}

	cmd := exec.CommandContext(ctx, "ffmpeg", "-hide_banner", "-encoders")
	hideWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return ctxErr
		}
		return fmt.Errorf("failed to query ffmpeg encoders: %w", err)
	}

	found := false
	for _, line := range strings.Split(string(out), "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 2 && fields[1] == encoder {
			found = true
			break
		}
	}

	editRenderEncoderCacheMu.Lock()
	editRenderEncoderCache[encoder] = found
	editRenderEncoderCacheMu.Unlock()

	if !found {
		return fmt.Errorf("required encoder %q is not available in ffmpeg", encoder)
	}
	return nil
}

func fmtRenderSec(sec float64) string {
	return strconv.FormatFloat(sec, 'f', 6, 64)
}

func buildAudioSegmentFilter(input, label string, startSec, endSec, audioDelaySec float64) string {
	const delayEpsilonSec = 0.0005
	if audioDelaySec <= startSec+delayEpsilonSec {
		return fmt.Sprintf(
			"%satrim=start=%s:end=%s,asetpts=PTS-STARTPTS%s",
			input, fmtRenderSec(startSec), fmtRenderSec(endSec), label,
		)
	}
	segDurSec := endSec - startSec
	if audioDelaySec >= endSec-delayEpsilonSec {
		return fmt.Sprintf(
			"%satrim=duration=%s,volume=0,apad=whole_dur=%s,atrim=duration=%s,asetpts=PTS-STARTPTS%s",
			input, fmtRenderSec(segDurSec), fmtRenderSec(segDurSec), fmtRenderSec(segDurSec), label,
		)
	}
	leadMs := (audioDelaySec - startSec) * 1000.0
	return fmt.Sprintf(
		"%satrim=start=%s:end=%s,asetpts=PTS-STARTPTS,adelay=%s:all=1,atrim=duration=%s%s",
		input, fmtRenderSec(startSec), fmtRenderSec(endSec), strconv.FormatFloat(leadMs, 'f', 3, 64), fmtRenderSec(segDurSec), label,
	)
}

func buildPreciseFilterComplex(meta renderSourceMeta, kept []EditRange) string {
	nSeg := len(kept)
	nAudio := len(meta.audios)
	var parts []string

	vInputs := make([]string, nSeg)
	if nSeg == 1 {
		vInputs[0] = fmt.Sprintf("[0:v:%d]", meta.video.ordinal)
	} else {
		var splitOuts strings.Builder
		for i := 0; i < nSeg; i++ {
			label := fmt.Sprintf("[vsrc%d]", i)
			vInputs[i] = label
			splitOuts.WriteString(label)
		}
		parts = append(parts, fmt.Sprintf("[0:v:%d]split=%d%s", meta.video.ordinal, nSeg, splitOuts.String()))
	}

	aInputs := make([][]string, nAudio)
	for j, a := range meta.audios {
		aInputs[j] = make([]string, nSeg)
		if nSeg == 1 {
			aInputs[j][0] = fmt.Sprintf("[0:a:%d]", a.ordinal)
			continue
		}
		var splitOuts strings.Builder
		for i := 0; i < nSeg; i++ {
			label := fmt.Sprintf("[asrc%d_%d]", i, j)
			aInputs[j][i] = label
			splitOuts.WriteString(label)
		}
		parts = append(parts, fmt.Sprintf("[0:a:%d]asplit=%d%s", a.ordinal, nSeg, splitOuts.String()))
	}

	var concatInputs strings.Builder
	for i, r := range kept {
		// FFmpeg without -copyts normalizes input timestamps by subtracting the
		// container start_time before entering filter_complex, so trim/atrim
		// bounds must be source-relative (zero-based) rather than shifted by originSec.
		startSec := float64(r.StartMs) / 1000.0
		endSec := float64(r.EndMs) / 1000.0
		vLabel := fmt.Sprintf("[v%d]", i)
		parts = append(parts, fmt.Sprintf(
			"%strim=start=%s:end=%s,setpts=PTS-STARTPTS%s",
			vInputs[i], fmtRenderSec(startSec), fmtRenderSec(endSec), vLabel,
		))
		concatInputs.WriteString(vLabel)

		for j := 0; j < nAudio; j++ {
			aLabel := fmt.Sprintf("[a%d_%d]", i, j)
			aDelaySec := meta.audios[j].startSec - meta.originSec
			parts = append(parts, buildAudioSegmentFilter(aInputs[j][i], aLabel, startSec, endSec, aDelaySec))
			concatInputs.WriteString(aLabel)
		}
	}

	var concatOutputs strings.Builder
	concatOutputs.WriteString("[vout]")
	for j := 0; j < nAudio; j++ {
		concatOutputs.WriteString(fmt.Sprintf("[aout%d]", j))
	}

	parts = append(parts, fmt.Sprintf(
		"%sconcat=n=%d:v=1:a=%d%s",
		concatInputs.String(), nSeg, nAudio, concatOutputs.String(),
	))

	return strings.Join(parts, ";")
}

func buildPreciseFFmpegArgs(srcPath, dest string, meta renderSourceMeta, kept []EditRange) []string {
	filterComplex := buildPreciseFilterComplex(meta, kept)

	args := []string{
		"-nostdin",
		"-y",
		"-v", "error",
		"-i", srcPath,
		"-filter_complex", filterComplex,
		"-map", "[vout]",
	}

	for j := range meta.audios {
		args = append(args, "-map", fmt.Sprintf("[aout%d]", j))
	}

	args = append(args,
		"-map_chapters", "-1",
		"-c:v", "libx264",
		"-pix_fmt", "yuv420p",
		"-preset", "medium",
		"-crf", "18",
	)

	if len(meta.audios) > 0 {
		args = append(args, "-c:a", "aac", "-b:a", "192k")
		for j, a := range meta.audios {
			if a.language != "" {
				args = append(args, fmt.Sprintf("-metadata:s:a:%d", j), "language="+a.language)
			}
			if a.title != "" {
				args = append(args, fmt.Sprintf("-metadata:s:a:%d", j), "title="+a.title)
			}
		}
	}

	if meta.containerExt == ".mp4" || meta.containerExt == ".mov" {
		args = append(args, "-movflags", "+faststart")
	}

	args = append(args, "-progress", "pipe:1", "-nostats", dest)
	return args
}

func parseFFmpegProgressUs(key, val string) (int64, bool) {
	trimmed := strings.TrimSpace(val)
	if key == "out_time_us" || key == "out_time_ms" {
		us, err := strconv.ParseInt(trimmed, 10, 64)
		if err != nil || us < 0 {
			return 0, false
		}
		return us, true
	}
	if key == "out_time" {
		// Format: HH:MM:SS.ffffff (or negative/N/A which we reject)
		if strings.HasPrefix(trimmed, "-") || trimmed == "" || strings.EqualFold(trimmed, "N/A") {
			return 0, false
		}
		hms := strings.Split(trimmed, ":")
		if len(hms) != 3 {
			return 0, false
		}
		h, errH := strconv.ParseInt(hms[0], 10, 64)
		m, errM := strconv.ParseInt(hms[1], 10, 64)
		sec, errS := strconv.ParseFloat(hms[2], 64)
		if errH != nil || errM != nil || errS != nil || h < 0 || m < 0 || sec < 0 {
			return 0, false
		}
		us := int64(math.Round((float64(h*3600+m*60) + sec) * 1_000_000.0))
		if us < 0 {
			return 0, false
		}
		return us, true
	}
	return 0, false
}

func parseFFmpegProgressLine(line string, totalRetainedMs int64) (int, bool) {
	key, val, ok := strings.Cut(strings.TrimSpace(line), "=")
	if !ok || totalRetainedMs <= 0 {
		return 0, false
	}
	us, ok := parseFFmpegProgressUs(key, val)
	if !ok {
		return 0, false
	}
	totalUs := totalRetainedMs * 1000
	pct := int(math.Round(float64(us) / float64(totalUs) * 100.0))
	if pct > 99 {
		pct = 99
	}
	return clampEditPercent(pct), true
}

func defaultRunPreciseFFmpeg(ctx context.Context, args []string, _ string, totalRetainedMs int64, progress func(int)) error {
	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	hideWindow(cmd)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return fmt.Errorf("failed to attach ffmpeg progress pipe: %w", err)
	}
	stderrBuf := &boundedStderrBuffer{max: editRenderMaxStderr}
	cmd.Stderr = stderrBuf

	if err := cmd.Start(); err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return ctxErr
		}
		return fmt.Errorf("failed to start ffmpeg: %w", err)
	}

	lastPct := -1
	scanner := bufio.NewScanner(stdout)
	for scanner.Scan() {
		if progress == nil {
			continue
		}
		if pct, ok := parseFFmpegProgressLine(scanner.Text(), totalRetainedMs); ok && pct > lastPct {
			lastPct = pct
			progress(pct)
		}
	}

	waitErr := cmd.Wait()
	if waitErr != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return ctxErr
		}
		msg := stderrBuf.String()
		if msg != "" {
			return fmt.Errorf("ffmpeg render failed: %s: %w", msg, waitErr)
		}
		return fmt.Errorf("ffmpeg render failed: %w", waitErr)
	}

	if progress != nil {
		progress(100)
	}
	return nil
}

// renderPrecise renders the retained intervals from src into a new, private staged
// file inside editWorkspace(src.Path) using frame-accurate trim/atrim and concat.
// On failure or cancellation, only the job-owned staged output is removed.
func renderPrecise(ctx context.Context, src EditSource, kept []EditRange, dest string, progress func(int)) (retErr error) {
	if ctx == nil {
		return errors.New("render context is required")
	}
	if err := ctx.Err(); err != nil {
		return err
	}

	totalRetainedMs, err := validateKeptRanges(kept, src.DurationMs)
	if err != nil {
		return err
	}

	canonSrc, cleanDest, err := validateStagedDest(src.Path, dest)
	if err != nil {
		return err
	}

	meta, err := probeRenderSource(ctx, canonSrc)
	if err != nil {
		return err
	}

	if err := checkPreciseEncoderAvailable(ctx, "libx264"); err != nil {
		return err
	}
	if len(meta.audios) > 0 {
		if err := checkPreciseEncoderAvailable(ctx, "aac"); err != nil {
			return err
		}
	}

	// Atomically reserve the staged destination so we only ever delete output we created.
	placeholder, err := os.OpenFile(cleanDest, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("failed to reserve staged output %q: %w", cleanDest, err)
	}
	if err := placeholder.Close(); err != nil {
		_ = os.Remove(cleanDest)
		return fmt.Errorf("failed to close reserved staged output %q: %w", cleanDest, err)
	}

	defer func() {
		if retErr != nil {
			_ = os.Remove(cleanDest)
		}
	}()

	if err := ctx.Err(); err != nil {
		return err
	}

	args := buildPreciseFFmpegArgs(canonSrc, cleanDest, meta, kept)
	return runPreciseFFmpegCmd(ctx, args, cleanDest, totalRetainedMs, progress)
}
