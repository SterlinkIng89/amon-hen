package backend

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

// VerifiedEdit holds verified metadata and identity for a staged edit output.
type VerifiedEdit struct {
	Path       string
	DurationMs int64
	Size       int64
	Digest     string
}

type ffprobeVerifyStream struct {
	Index        int    `json:"index"`
	CodecType    string `json:"codec_type"`
	Width        int    `json:"width"`
	Height       int    `json:"height"`
	RFrameRate   string `json:"r_frame_rate"`
	AvgFrameRate string `json:"avg_frame_rate"`
	SampleRate   string `json:"sample_rate"`
	StartTime    string `json:"start_time"`
	Disposition  struct {
		AttachedPic int `json:"attached_pic"`
	} `json:"disposition"`
}

type ffprobeVerifyOutput struct {
	Streams []ffprobeVerifyStream `json:"streams"`
	Format  struct {
		Duration  string `json:"duration"`
		StartTime string `json:"start_time"`
	} `json:"format"`
}

type ffprobePacketLine struct {
	CodecType string `json:"codec_type"`
	StreamIdx int    `json:"stream_index"`
	PTS       string `json:"pts_time"`
	DTS       string `json:"dts_time"`
}

type ffprobePacketsOutput struct {
	Packets []ffprobePacketLine `json:"packets"`
}

type verifiedProbeMeta struct {
	durationMs     int64
	formatStartSec float64
	streams        []ffprobeVerifyStream
	video          ffprobeVerifyStream
	videoStartSec  float64
	audios         []ffprobeVerifyStream
	toleranceMs    float64
}

func parseStrictFloat(raw string) (float64, bool) {
	s := strings.TrimSpace(raw)
	if s == "" || strings.EqualFold(s, "N/A") {
		return 0, false
	}
	v, err := strconv.ParseFloat(s, 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		return 0, false
	}
	return v, true
}

func parseFrameRate(raw string) (float64, bool) {
	s := strings.TrimSpace(raw)
	if s == "" || s == "0/0" || strings.EqualFold(s, "N/A") {
		return 0, false
	}
	numStr, denStr, ok := strings.Cut(s, "/")
	if !ok {
		v, err := strconv.ParseFloat(s, 64)
		if err != nil || math.IsNaN(v) || math.IsInf(v, 0) || v <= 0 {
			return 0, false
		}
		return v, true
	}
	num, err1 := strconv.ParseFloat(numStr, 64)
	den, err2 := strconv.ParseFloat(denStr, 64)
	if err1 != nil || err2 != nil || den <= 0 || num <= 0 {
		return 0, false
	}
	fps := num / den
	if math.IsNaN(fps) || math.IsInf(fps, 0) || fps <= 0 {
		return 0, false
	}
	return fps, true
}

func measuredToleranceMs(video ffprobeVerifyStream, audios []ffprobeVerifyStream) float64 {
	var tolMs float64

	if fps, ok := parseFrameRate(video.AvgFrameRate); ok && fps > 0 {
		tolMs = math.Max(tolMs, 1000.0/fps)
	} else if fps, ok := parseFrameRate(video.RFrameRate); ok && fps > 0 {
		tolMs = math.Max(tolMs, 1000.0/fps)
	}

	for _, a := range audios {
		if sr, ok := parseStrictFloat(a.SampleRate); ok && sr > 0 {
			// Standard audio frame size (e.g., AAC 1024 samples).
			pktMs := (1024.0 / sr) * 1000.0
			tolMs = math.Max(tolMs, pktMs)
		}
	}

	if tolMs <= 0 {
		return 1.0
	}
	return tolMs
}

func probeVerifyMedia(ctx context.Context, path string) (verifiedProbeMeta, error) {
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
			return verifiedProbeMeta{}, ctxErr
		}
		msg := strings.TrimSpace(stderr.String())
		if msg != "" {
			return verifiedProbeMeta{}, fmt.Errorf("ffprobe failed for %q: %s: %w", filepath.Base(path), msg, err)
		}
		return verifiedProbeMeta{}, fmt.Errorf("ffprobe failed for %q: %w", filepath.Base(path), err)
	}

	var parsed ffprobeVerifyOutput
	if err := json.Unmarshal(stdout.Bytes(), &parsed); err != nil {
		return verifiedProbeMeta{}, fmt.Errorf("failed to parse ffprobe output for %q: %w", filepath.Base(path), err)
	}

	durSec, ok := parseStrictFloat(parsed.Format.Duration)
	if !ok || durSec <= 0 {
		return verifiedProbeMeta{}, fmt.Errorf("missing or invalid container duration for %q", filepath.Base(path))
	}
	durationMs := int64(math.Round(durSec * 1000.0))
	if durationMs <= 0 {
		return verifiedProbeMeta{}, fmt.Errorf("non-positive container duration for %q", filepath.Base(path))
	}

	var formatStartSec float64
	if strings.TrimSpace(parsed.Format.StartTime) != "" && !strings.EqualFold(strings.TrimSpace(parsed.Format.StartTime), "N/A") {
		st, ok := parseStrictFloat(parsed.Format.StartTime)
		if !ok {
			return verifiedProbeMeta{}, fmt.Errorf("invalid format start_time %q for %q", parsed.Format.StartTime, filepath.Base(path))
		}
		formatStartSec = st
	}

	meta := verifiedProbeMeta{
		durationMs:     durationMs,
		formatStartSec: formatStartSec,
		streams:        parsed.Streams,
	}

	videoCount := 0
	for _, s := range parsed.Streams {
		if strings.TrimSpace(s.StartTime) != "" && !strings.EqualFold(strings.TrimSpace(s.StartTime), "N/A") {
			if _, ok := parseStrictFloat(s.StartTime); !ok {
				return verifiedProbeMeta{}, fmt.Errorf("invalid start_time %q on stream %d", s.StartTime, s.Index)
			}
		}
		switch s.CodecType {
		case "video":
			if s.Disposition.AttachedPic != 0 {
				continue
			}
			if videoCount == 0 {
				meta.video = s
				if st, ok := parseStrictFloat(s.StartTime); ok {
					meta.videoStartSec = st
				} else {
					meta.videoStartSec = formatStartSec
				}
			}
			videoCount++
		case "audio":
			meta.audios = append(meta.audios, s)
		}
	}

	if videoCount == 0 {
		return verifiedProbeMeta{}, fmt.Errorf("no video stream found in %q", filepath.Base(path))
	}
	if meta.video.Width <= 0 || meta.video.Height <= 0 {
		return verifiedProbeMeta{}, fmt.Errorf("invalid video dimensions %dx%d in %q", meta.video.Width, meta.video.Height, filepath.Base(path))
	}

	meta.toleranceMs = measuredToleranceMs(meta.video, meta.audios)
	return meta, nil
}

func validateStagedForVerify(ctx context.Context, src EditSource, staged string) (string, string, os.FileInfo, error) {
	if err := ctx.Err(); err != nil {
		return "", "", nil, err
	}
	if strings.TrimSpace(src.Path) == "" {
		return "", "", nil, errors.New("source path is required")
	}
	if strings.TrimSpace(src.Revision) == "" {
		return "", "", nil, errors.New("source revision is required")
	}
	if strings.TrimSpace(staged) == "" {
		return "", "", nil, errors.New("staged path is required")
	}

	srcLinfo, err := os.Lstat(src.Path)
	if err != nil {
		return "", "", nil, fmt.Errorf("failed to inspect source file: %w", err)
	}
	if srcLinfo.Mode()&os.ModeSymlink != 0 || !srcLinfo.Mode().IsRegular() {
		return "", "", nil, errors.New("source path must be a regular non-symlink file")
	}
	canonSrc, err := canonicalizePath(src.Path)
	if err != nil {
		return "", "", nil, fmt.Errorf("failed to canonicalize source path: %w", err)
	}

	currentRev := editSourceRevision(canonSrc, srcLinfo.Size(), srcLinfo.ModTime().UnixNano())
	if currentRev != src.Revision {
		return "", "", nil, errors.New("source file has changed since inspection")
	}
	if src.Size > 0 && srcLinfo.Size() != src.Size {
		return "", "", nil, errors.New("source file size has changed since inspection")
	}

	srcExt := strings.ToLower(filepath.Ext(canonSrc))
	if !isSupportedRenderExt(srcExt) {
		return "", "", nil, fmt.Errorf("unsupported source extension %q", srcExt)
	}

	stagedLinfo, err := os.Lstat(staged)
	if err != nil {
		return "", "", nil, fmt.Errorf("failed to inspect staged file: %w", err)
	}
	if stagedLinfo.Mode()&os.ModeSymlink != 0 || !stagedLinfo.Mode().IsRegular() {
		return "", "", nil, errors.New("staged path must be a regular non-symlink file")
	}
	if stagedLinfo.Size() <= 0 {
		return "", "", nil, errors.New("staged file is empty")
	}
	if os.SameFile(srcLinfo, stagedLinfo) {
		return "", "", nil, errors.New("staged path must not point to the source file")
	}

	canonStaged, err := canonicalizePath(staged)
	if err != nil {
		return "", "", nil, fmt.Errorf("failed to canonicalize staged path: %w", err)
	}
	if strings.EqualFold(canonStaged, canonSrc) {
		return "", "", nil, errors.New("staged path must not equal source path")
	}

	stagedExt := strings.ToLower(filepath.Ext(canonStaged))
	if stagedExt != srcExt || !isSupportedRenderExt(stagedExt) {
		return "", "", nil, fmt.Errorf("staged extension %q does not match source extension %q", stagedExt, srcExt)
	}

	wsDir, err := editWorkspace(canonSrc)
	if err != nil {
		return "", "", nil, err
	}
	canonStagedDir := filepath.Dir(canonStaged)
	if !strings.EqualFold(canonStagedDir, wsDir) && !isPathWithinRoot(wsDir, canonStagedDir, false) {
		return "", "", nil, fmt.Errorf("staged file must reside inside edit workspace %q", wsDir)
	}
	if !strings.EqualFold(filepath.VolumeName(canonStaged), filepath.VolumeName(wsDir)) {
		return "", "", nil, errors.New("staged file must reside on the same volume as the edit workspace")
	}

	return canonSrc, canonStaged, stagedLinfo, nil
}

func probeDecodedAudioOnsetMs(ctx context.Context, path string, audioIdx int, audioStartSec, videoStartSec, windowSec float64) (float64, bool, error) {
	const sampleRate = 48000
	const threshold = 0.01

	cmd := exec.CommandContext(
		ctx,
		"ffmpeg", "-v", "error",
		"-i", path,
		"-map", fmt.Sprintf("0:a:%d", audioIdx),
		"-t", strconv.FormatFloat(windowSec, 'f', 3, 64),
		"-ac", "1",
		"-ar", strconv.Itoa(sampleRate),
		"-f", "f32le",
		"-",
	)
	hideWindow(cmd)

	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return 0, false, ctxErr
		}
		return 0, false, fmt.Errorf("failed to decode audio track %d onset: %s: %w", audioIdx, strings.TrimSpace(stderr.String()), err)
	}

	raw := stdout.Bytes()
	nSamples := len(raw) / 4
	for i := 0; i < nSamples; i++ {
		bits := binary.LittleEndian.Uint32(raw[i*4 : i*4+4])
		sample := math.Abs(float64(math.Float32frombits(bits)))
		if sample >= threshold {
			onsetSec := audioStartSec + float64(i)/float64(sampleRate)
			return (onsetSec - videoStartSec) * 1000.0, true, nil
		}
	}
	return 0, false, nil
}

func validateStreamCompatibility(ctx context.Context, stagedPath string, srcMeta, stagedMeta verifiedProbeMeta) error {
	if len(srcMeta.streams) != len(stagedMeta.streams) {
		return fmt.Errorf("stream count mismatch: source has %d, staged has %d", len(srcMeta.streams), len(stagedMeta.streams))
	}
	for i := range srcMeta.streams {
		if srcMeta.streams[i].CodecType != stagedMeta.streams[i].CodecType {
			return fmt.Errorf("stream order/type mismatch at index %d: source is %q, staged is %q", i, srcMeta.streams[i].CodecType, stagedMeta.streams[i].CodecType)
		}
	}
	if srcMeta.video.Width != stagedMeta.video.Width || srcMeta.video.Height != stagedMeta.video.Height {
		return fmt.Errorf(
			"video dimensions mismatch: source is %dx%d, staged is %dx%d",
			srcMeta.video.Width, srcMeta.video.Height,
			stagedMeta.video.Width, stagedMeta.video.Height,
		)
	}

	tolMs := math.Max(srcMeta.toleranceMs, stagedMeta.toleranceMs)

	// Verify per-track audio start offsets relative to video clock.
	for i := range srcMeta.audios {
		srcAudioStart := srcMeta.formatStartSec
		if st, ok := parseStrictFloat(srcMeta.audios[i].StartTime); ok {
			srcAudioStart = st
		}
		stagedAudioStart := stagedMeta.formatStartSec
		if st, ok := parseStrictFloat(stagedMeta.audios[i].StartTime); ok {
			stagedAudioStart = st
		}

		srcOffsetMs := (srcAudioStart - srcMeta.videoStartSec) * 1000.0
		stagedOffsetMs := (stagedAudioStart - stagedMeta.videoStartSec) * 1000.0
		if math.Abs(stagedOffsetMs-srcOffsetMs) <= tolMs {
			continue
		}

		// When a source track is muxed with a delay relative to video, accept
		// rendered output whose decoded signal onset preserves that delay.
		if math.Abs(srcOffsetMs) > tolMs {
			windowSec := math.Max(1.0, math.Abs(srcOffsetMs)/1000.0+0.5)
			onsetMs, found, err := probeDecodedAudioOnsetMs(ctx, stagedPath, i, stagedAudioStart, stagedMeta.videoStartSec, windowSec)
			if err != nil {
				return err
			}
			if found && math.Abs(onsetMs-srcOffsetMs) <= tolMs {
				continue
			}
			return fmt.Errorf(
				"audio track %d onset offset mismatch: source=%.1fms, staged_start=%.1fms, staged_onset=%.1fms (found=%v)",
				i, srcOffsetMs, stagedOffsetMs, onsetMs, found,
			)
		}

		return fmt.Errorf(
			"audio track %d onset offset mismatch: source=%.1fms, staged=%.1fms",
			i, srcOffsetMs, stagedOffsetMs,
		)
	}
	return nil
}

func probePacketInterval(ctx context.Context, path string, interval string) ([]ffprobePacketLine, error) {
	cmd := exec.CommandContext(
		ctx,
		"ffprobe",
		"-v", "error",
		"-print_format", "json",
		"-show_packets",
		"-show_entries", "packet=codec_type,stream_index,pts_time,dts_time,duration_time",
		"-read_intervals", interval,
		path,
	)
	hideWindow(cmd)

	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return nil, ctxErr
		}
		msg := strings.TrimSpace(stderr.String())
		if msg != "" {
			return nil, fmt.Errorf("packet probe failed (%s): %s: %w", interval, msg, err)
		}
		return nil, fmt.Errorf("packet probe failed (%s): %w", interval, err)
	}

	var parsed ffprobePacketsOutput
	if err := json.Unmarshal(stdout.Bytes(), &parsed); err != nil {
		return nil, fmt.Errorf("failed to parse packet probe (%s): %w", interval, err)
	}
	return parsed.Packets, nil
}

func validatePacketContinuity(ctx context.Context, path string, meta verifiedProbeMeta, kept []EditRange) error {
	durSec := float64(meta.durationMs) / 1000.0
	intervals := []string{fmt.Sprintf("%.3f%%+0.500", meta.formatStartSec)}

	var cursorMs int64
	for i := 0; i < len(kept)-1; i++ {
		cursorMs += kept[i].EndMs - kept[i].StartMs
		joinSec := meta.formatStartSec + float64(cursorMs)/1000.0
		start := math.Max(meta.formatStartSec, joinSec-0.400)
		intervals = append(intervals, fmt.Sprintf("%.3f%%+0.800", start))
	}

	if durSec > 0.600 {
		endStart := math.Max(meta.formatStartSec, meta.formatStartSec+durSec-0.500)
		intervals = append(intervals, fmt.Sprintf("%.3f%%+0.600", endStart))
	}

	gapLimitSec := math.Max(meta.toleranceMs*4.0/1000.0, 0.150)

	for idx, iv := range intervals {
		pkts, err := probePacketInterval(ctx, path, iv)
		if err != nil {
			return err
		}
		if len(pkts) == 0 {
			return fmt.Errorf("no playable packets found near interval %s", iv)
		}

		lastDTS := make(map[int]float64)
		ptsByStream := make(map[int][]float64)
		sawVideo := false
		for _, p := range pkts {
			if p.CodecType == "video" {
				sawVideo = true
			}
			pts, hasPTS := parseStrictFloat(p.PTS)
			dts, hasDTS := parseStrictFloat(p.DTS)
			if !hasPTS && !hasDTS {
				return fmt.Errorf("invalid packet timestamp in interval %s (stream %d)", iv, p.StreamIdx)
			}
			if hasDTS {
				if prev, seen := lastDTS[p.StreamIdx]; seen && dts < prev-0.001 {
					return fmt.Errorf("non-monotonic DTS on stream %d in interval %s: %.6f < %.6f", p.StreamIdx, iv, dts, prev)
				}
				lastDTS[p.StreamIdx] = dts
			}
			if hasPTS {
				ptsByStream[p.StreamIdx] = append(ptsByStream[p.StreamIdx], pts)
			}
		}
		for streamIdx, ptsList := range ptsByStream {
			sort.Float64s(ptsList)
			for k := 1; k < len(ptsList); k++ {
				if ptsList[k]-ptsList[k-1] > gapLimitSec {
					return fmt.Errorf("timestamp gap on stream %d in interval %s: %.3fs", streamIdx, iv, ptsList[k]-ptsList[k-1])
				}
			}
		}
		if (idx == 0 || idx == len(intervals)-1) && !sawVideo {
			return fmt.Errorf("missing video packets at endpoint interval %s", iv)
		}
	}
	return nil
}

func verifyDecodeClean(ctx context.Context, path string) error {
	cmd := exec.CommandContext(ctx, "ffmpeg", "-v", "error", "-xerror", "-i", path, "-f", "null", "-")
	hideWindow(cmd)

	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			return ctxErr
		}
		msg := strings.TrimSpace(stderr.String())
		if msg != "" {
			return fmt.Errorf("decode verification failed: %s: %w", msg, err)
		}
		return fmt.Errorf("decode verification failed: %w", err)
	}
	if msg := strings.TrimSpace(stderr.String()); msg != "" {
		return fmt.Errorf("decode verification reported errors: %s", msg)
	}
	return nil
}

func streamFileSHA256(ctx context.Context, path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", fmt.Errorf("failed to open staged file for digest: %w", err)
	}
	defer f.Close()

	h := sha256.New()
	buf := make([]byte, 256*1024)
	for {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		n, readErr := f.Read(buf)
		if n > 0 {
			if _, writeErr := h.Write(buf[:n]); writeErr != nil {
				return "", fmt.Errorf("failed to hash staged file: %w", writeErr)
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return "", fmt.Errorf("failed to read staged file for digest: %w", readErr)
		}
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// verifyEdit independently validates a staged rendered file against src and kept
// before any replacement can occur. It never writes to the source or uses cached probes.
func verifyEdit(ctx context.Context, src EditSource, kept []EditRange, staged string) (VerifiedEdit, error) {
	if ctx == nil {
		return VerifiedEdit{}, errors.New("verification context is required")
	}
	if err := ctx.Err(); err != nil {
		return VerifiedEdit{}, err
	}

	expectedMs, err := validateKeptRanges(kept, src.DurationMs)
	if err != nil {
		return VerifiedEdit{}, err
	}

	canonSrc, canonStaged, stagedInfo, err := validateStagedForVerify(ctx, src, staged)
	if err != nil {
		return VerifiedEdit{}, err
	}

	srcMeta, err := probeVerifyMedia(ctx, canonSrc)
	if err != nil {
		return VerifiedEdit{}, err
	}
	stagedMeta, err := probeVerifyMedia(ctx, canonStaged)
	if err != nil {
		return VerifiedEdit{}, err
	}

	if err := validateStreamCompatibility(ctx, canonStaged, srcMeta, stagedMeta); err != nil {
		return VerifiedEdit{}, err
	}

	// Never substitute expectedMs for missing probe output (probeVerifyMedia enforces real duration).
	tolMs := math.Max(srcMeta.toleranceMs, stagedMeta.toleranceMs)
	if math.Abs(float64(stagedMeta.durationMs-expectedMs)) > tolMs {
		return VerifiedEdit{}, fmt.Errorf(
			"staged duration %dms differs from expected %dms by more than %.1fms",
			stagedMeta.durationMs, expectedMs, tolMs,
		)
	}

	if err := validatePacketContinuity(ctx, canonStaged, stagedMeta, kept); err != nil {
		return VerifiedEdit{}, err
	}

	if err := verifyDecodeClean(ctx, canonStaged); err != nil {
		return VerifiedEdit{}, err
	}

	digest, err := streamFileSHA256(ctx, canonStaged)
	if err != nil {
		return VerifiedEdit{}, err
	}

	return VerifiedEdit{
		Path:       canonStaged,
		DurationMs: stagedMeta.durationMs,
		Size:       stagedInfo.Size(),
		Digest:     digest,
	}, nil
}
