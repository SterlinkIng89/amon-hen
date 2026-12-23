package analysisbench

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"hash/fnv"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"testing"
	"time"
)

const (
	audioSampleRate       = 8000
	audioBytesPerSample   = 2 // s16le mono
	audioBucketDurationMs = 50
	audioBucketSamples    = audioSampleRate * audioBucketDurationMs / 1000 // 400 samples
	audioBucketBytes      = audioBucketSamples * audioBytesPerSample       // 800 bytes
	expectedAudioSamples  = fixtureDurationSecs * audioSampleRate          // 1,200,000 samples

	videoOutWidth     = 160
	videoOutHeight    = 90
	videoFrameBytes   = videoOutWidth * videoOutHeight // 14,400 bytes (gray8)
	expectedFrames    = fixtureDurationSecs
	frameCountTol     = 1
	streamReadBufSize = 32 * 1024
)

type extractionMode string

const (
	modeAudio    extractionMode = "audio"
	modeVisual   extractionMode = "visual"
	modeCombined extractionMode = "combined"
)

type audioDigest struct {
	samples      int
	bytesRead    int64
	sha256Hex    string
	bucketHashes []uint64
	bucketRMS    []float64
}

type videoDigest struct {
	frames      int
	bytesRead   int64
	sha256Hex   string
	frameHashes []uint64
	frameMean   []float64
	frameDiff   []float64 // mean absolute diff vs previous frame; index 0 is 0
}

type extractionResult struct {
	mode        extractionMode
	wall        time.Duration
	cpu         time.Duration
	cpuOK       bool
	inputBytes  int64
	mediaSecs   float64
	audio       *audioDigest
	video       *videoDigest
	ffmpegVer   string
}

func (r extractionResult) mediaPerWall() float64 {
	if r.wall <= 0 {
		return 0
	}
	return r.mediaSecs / r.wall.Seconds()
}

func (r extractionResult) outputCounts() string {
	switch r.mode {
	case modeAudio:
		return fmt.Sprintf("pcm_samples=%d buckets=%d", r.audio.samples, len(r.audio.bucketRMS))
	case modeVisual:
		return fmt.Sprintf("frames=%d bytes=%d", r.video.frames, r.video.bytesRead)
	case modeCombined:
		return fmt.Sprintf("pcm_samples=%d frames=%d", r.audio.samples, r.video.frames)
	default:
		return ""
	}
}

func buildExtractionArgs(mode extractionMode, fixturePath, grayOutPath string) []string {
	base := []string{
		"-hide_banner",
		"-loglevel", "error",
		"-i", fixturePath,
	}

	audioOut := []string{
		"-map", "0:a:0",
		"-af", "aresample=async=1:first_pts=0",
		"-ac", "1",
		"-ar", fmt.Sprintf("%d", audioSampleRate),
		"-f", "s16le",
		"pipe:1",
	}

	videoOut := []string{
		"-map", "0:v:0",
		"-vf", fmt.Sprintf("fps=1,scale=%d:%d,format=gray", videoOutWidth, videoOutHeight),
		"-f", "rawvideo",
		"-y",
		grayOutPath,
	}

	switch mode {
	case modeAudio:
		return append(base, audioOut...)
	case modeVisual:
		return append(base, videoOut...)
	case modeCombined:
		args := append(base, videoOut...)
		return append(args, audioOut...)
	default:
		panic(fmt.Sprintf("unknown extraction mode: %s", mode))
	}
}

func streamAudioPCM(r io.Reader) (*audioDigest, error) {
	fileHash := sha256.New()
	bucketHash := fnv.New64a()
	readBuf := make([]byte, streamReadBufSize)
	bucketBuf := make([]byte, 0, audioBucketBytes)
	var totalBytes int64
	var bucketHashes []uint64
	var bucketRMS []float64

	flushBucket := func(chunk []byte) {
		bucketHash.Reset()
		_, _ = bucketHash.Write(chunk)
		bucketHashes = append(bucketHashes, bucketHash.Sum64())

		sampleCount := len(chunk) / audioBytesPerSample
		var sumSq float64
		for i := 0; i < sampleCount; i++ {
			s := int16(binary.LittleEndian.Uint16(chunk[i*2 : i*2+2]))
			v := float64(s) / 32768.0
			sumSq += v * v
		}
		rms := 0.0
		if sampleCount > 0 {
			rms = math.Sqrt(sumSq / float64(sampleCount))
		}
		bucketRMS = append(bucketRMS, rms)
	}

	for {
		n, err := r.Read(readBuf)
		if n > 0 {
			chunk := readBuf[:n]
			totalBytes += int64(n)
			_, _ = fileHash.Write(chunk)

			for len(chunk) > 0 {
				need := audioBucketBytes - len(bucketBuf)
				if len(chunk) < need {
					bucketBuf = append(bucketBuf, chunk...)
					chunk = nil
					continue
				}
				bucketBuf = append(bucketBuf, chunk[:need]...)
				flushBucket(bucketBuf)
				bucketBuf = bucketBuf[:0]
				chunk = chunk[need:]
			}
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("read pcm stream: %w", err)
		}
	}

	if totalBytes%audioBytesPerSample != 0 {
		return nil, fmt.Errorf("pcm stream ended with partial sample: %d bytes", totalBytes)
	}
	if len(bucketBuf) > 0 {
		flushBucket(bucketBuf)
	}

	return &audioDigest{
		samples:      int(totalBytes / audioBytesPerSample),
		bytesRead:    totalBytes,
		sha256Hex:    hex.EncodeToString(fileHash.Sum(nil)),
		bucketHashes: bucketHashes,
		bucketRMS:    bucketRMS,
	}, nil
}

func digestGrayFile(path string) (*videoDigest, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, fmt.Errorf("stat raw gray file: %w", err)
	}
	if info.Size()%videoFrameBytes != 0 {
		return nil, fmt.Errorf("raw gray file size %d is not a multiple of %d bytes", info.Size(), videoFrameBytes)
	}

	f, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("open raw gray file: %w", err)
	}
	defer f.Close()

	fileHash := sha256.New()
	frameHash := fnv.New64a()
	frame := make([]byte, videoFrameBytes)
	prevFrame := make([]byte, videoFrameBytes)
	hasPrev := false

	var frames int
	var totalBytes int64
	var frameHashes []uint64
	var frameMean []float64
	var frameDiff []float64

	for {
		n, err := io.ReadFull(f, frame)
		if err == io.EOF {
			break
		}
		if err == io.ErrUnexpectedEOF {
			return nil, fmt.Errorf("truncated gray frame: read %d of %d bytes", n, videoFrameBytes)
		}
		if err != nil {
			return nil, fmt.Errorf("read gray frame: %w", err)
		}

		totalBytes += int64(n)
		_, _ = fileHash.Write(frame)

		frameHash.Reset()
		_, _ = frameHash.Write(frame)
		frameHashes = append(frameHashes, frameHash.Sum64())

		var sum int64
		var diffSum int64
		for i, px := range frame {
			sum += int64(px)
			if hasPrev {
				d := int(px) - int(prevFrame[i])
				if d < 0 {
					d = -d
				}
				diffSum += int64(d)
			}
		}

		frameMean = append(frameMean, float64(sum)/float64(videoFrameBytes))
		if hasPrev {
			frameDiff = append(frameDiff, float64(diffSum)/float64(videoFrameBytes))
		} else {
			frameDiff = append(frameDiff, 0)
			hasPrev = true
		}

		copy(prevFrame, frame)
		frames++
	}

	return &videoDigest{
		frames:      frames,
		bytesRead:   totalBytes,
		sha256Hex:   hex.EncodeToString(fileHash.Sum(nil)),
		frameHashes: frameHashes,
		frameMean:   frameMean,
		frameDiff:   frameDiff,
	}, nil
}

func runExtraction(tb testing.TB, ffmpegPath, ffmpegVer, fixturePath string, inputBytes int64, mode extractionMode) extractionResult {
	tb.Helper()

	var grayPath string
	if mode == modeVisual || mode == modeCombined {
		tmpFile, err := os.CreateTemp(tb.TempDir(), "analysis-gray-*.raw")
		if err != nil {
			tb.Fatalf("create temp gray file: %v", err)
		}
		grayPath = tmpFile.Name()
		if err := tmpFile.Close(); err != nil {
			tb.Fatalf("close temp gray file: %v", err)
		}
		defer os.Remove(grayPath)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	args := buildExtractionArgs(mode, fixturePath, grayPath)
	cmd := exec.CommandContext(ctx, ffmpegPath, args...)
	stderr := newBoundedBuffer(fixtureMaxStderr)
	cmd.Stderr = stderr

	wantAudio := mode == modeAudio || mode == modeCombined
	var stdoutPipe io.ReadCloser
	var err error
	if wantAudio {
		stdoutPipe, err = cmd.StdoutPipe()
		if err != nil {
			tb.Fatalf("stdout pipe for %s: %v", mode, err)
		}
	} else {
		cmd.Stdout = io.Discard
	}

	start := time.Now()
	if err := cmd.Start(); err != nil {
		tb.Fatalf("start ffmpeg (%s): %v", mode, err)
	}

	var audio *audioDigest
	var audioErr error
	if wantAudio {
		audio, audioErr = streamAudioPCM(stdoutPipe)
		_ = stdoutPipe.Close()
	}

	waitErr := cmd.Wait()
	wall := time.Since(start)

	if waitErr != nil {
		tb.Fatalf("ffmpeg (%s) failed: %v\nstderr:\n%s", mode, waitErr, stderr.String())
	}
	if audioErr != nil {
		tb.Fatalf("audio drain (%s) failed: %v", mode, audioErr)
	}

	var video *videoDigest
	if mode == modeVisual || mode == modeCombined {
		video, err = digestGrayFile(grayPath)
		if err != nil {
			tb.Fatalf("video digest (%s) failed: %v", mode, err)
		}
	}

	var cpu time.Duration
	cpuOK := false
	if cmd.ProcessState != nil {
		cpu = cmd.ProcessState.UserTime() + cmd.ProcessState.SystemTime()
		cpuOK = true
	}

	return extractionResult{
		mode:       mode,
		wall:       wall,
		cpu:        cpu,
		cpuOK:      cpuOK,
		inputBytes: inputBytes,
		mediaSecs:  float64(fixtureDurationSecs),
		audio:      audio,
		video:      video,
		ffmpegVer:  ffmpegVer,
	}
}

func validateAudioDigest(t *testing.T, label string, d *audioDigest) {
	t.Helper()
	if d == nil || d.bytesRead == 0 {
		t.Fatalf("%s: audio output is empty", label)
	}
	diffSamples := d.samples - expectedAudioSamples
	if diffSamples < 0 {
		diffSamples = -diffSamples
	}
	if diffSamples > audioBucketSamples {
		t.Fatalf("%s: audio sample count = %d, want %d ± %d (one %d ms bucket)",
			label, d.samples, expectedAudioSamples, audioBucketSamples, audioBucketDurationMs)
	}

	// Silence window: 0.2 s to 4.5 s (buckets 4..89) must stay quiet to catch wrong track selection.
	var maxSilenceRMS float64
	for i := 4; i < 90 && i < len(d.bucketRMS); i++ {
		if d.bucketRMS[i] > maxSilenceRMS {
			maxSilenceRMS = d.bucketRMS[i]
		}
	}
	if maxSilenceRMS > 0.02 {
		t.Fatalf("%s: expected silence before %.1fs (max RMS %.4f > 0.02); possible wrong track selection",
			label, fixtureToneOnsetSec, maxSilenceRMS)
	}

	// Tone onset should appear between 4.8 s and 5.4 s (buckets 96..108).
	onsetIdx := -1
	for i := 90; i < len(d.bucketRMS); i++ {
		if d.bucketRMS[i] > 0.1 {
			onsetIdx = i
			break
		}
	}
	if onsetIdx < 0 {
		t.Fatalf("%s: tone never detected after %.1fs", label, fixtureToneOnsetSec)
	}
	onsetSec := float64(onsetIdx*audioBucketDurationMs) / 1000.0
	if onsetSec < 4.8 || onsetSec > 5.4 {
		t.Fatalf("%s: tone onset detected at %.2fs, want within [4.8s, 5.4s]", label, onsetSec)
	}

	// Steady tone check across 6 s..148 s.
	minToneRMS := math.MaxFloat64
	for i := 120; i < len(d.bucketRMS)-40; i++ {
		if d.bucketRMS[i] < minToneRMS {
			minToneRMS = d.bucketRMS[i]
		}
	}
	if minToneRMS < 0.1 {
		t.Fatalf("%s: expected continuous tone after onset, min RMS %.4f < 0.1", label, minToneRMS)
	}
}

func validateVideoDigest(t *testing.T, label string, d *videoDigest) {
	t.Helper()
	if d == nil || d.bytesRead == 0 {
		t.Fatalf("%s: video output is empty", label)
	}
	if d.frames < expectedFrames-frameCountTol || d.frames > expectedFrames+frameCountTol {
		t.Fatalf("%s: frame count = %d, want %d ± %d", label, d.frames, expectedFrames, frameCountTol)
	}

	// Static non-black scene covers 10–135 s; check interior frames 15..130.
	var maxStaticDiff float64
	for i := 15; i < 130 && i < len(d.frameMean); i++ {
		if d.frameMean[i] < 20.0 {
			t.Fatalf("%s: static scene frame %ds appears black (mean luma %.2f)", label, i, d.frameMean[i])
		}
		if d.frameDiff[i] > maxStaticDiff {
			maxStaticDiff = d.frameDiff[i]
		}
	}
	if maxStaticDiff > 5.0 {
		t.Fatalf("%s: static scene has unexpected motion (max frame diff %.2f > 5.0)", label, maxStaticDiff)
	}

	// Motion windows: 0–10 s and 135–145 s.
	var earlyMotionMax, lateMotionMax float64
	for i := 1; i < 9 && i < len(d.frameDiff); i++ {
		if d.frameDiff[i] > earlyMotionMax {
			earlyMotionMax = d.frameDiff[i]
		}
	}
	for i := 136; i < 144 && i < len(d.frameDiff); i++ {
		if d.frameDiff[i] > lateMotionMax {
			lateMotionMax = d.frameDiff[i]
		}
	}
	if earlyMotionMax < 10.0 {
		t.Fatalf("%s: expected early motion (0–10s), max diff %.2f < 10.0", label, earlyMotionMax)
	}
	if lateMotionMax < 10.0 {
		t.Fatalf("%s: expected late motion (135–145s), max diff %.2f < 10.0", label, lateMotionMax)
	}
}

func firstDiffIndex(a, b []uint64) int {
	minLen := len(a)
	if len(b) < minLen {
		minLen = len(b)
	}
	for i := 0; i < minLen; i++ {
		if a[i] != b[i] {
			return i
		}
	}
	if len(a) != len(b) {
		return minLen
	}
	return -1
}

func checkAudioParity(t *testing.T, sep, comb *audioDigest) {
	t.Helper()
	if sep.sha256Hex == comb.sha256Hex {
		return
	}
	firstDiffMs := firstDiffIndex(sep.bucketHashes, comb.bucketHashes) * audioBucketDurationMs
	t.Fatalf("parity mismatch: stream=audio first_diff_timestamp=%.3fs separate_sha256=%s combined_sha256=%s separate_samples=%d combined_samples=%d",
		float64(firstDiffMs)/1000.0, sep.sha256Hex, comb.sha256Hex, sep.samples, comb.samples)
}

func checkVideoParity(t *testing.T, sep, comb *videoDigest) {
	t.Helper()
	if sep.sha256Hex == comb.sha256Hex {
		return
	}
	firstDiffSec := firstDiffIndex(sep.frameHashes, comb.frameHashes)
	t.Fatalf("parity mismatch: stream=video first_diff_timestamp=%.1fs separate_sha256=%s combined_sha256=%s separate_frames=%d combined_frames=%d",
		float64(firstDiffSec), sep.sha256Hex, comb.sha256Hex, sep.frames, comb.frames)
}

func TestAnalysisExtraction(t *testing.T) {
	ffmpegPath, _ := requireMediaTools(t)
	ffmpegVer := getFFmpegVersion(t, ffmpegPath)
	fixturePath := makeFixture(t)

	info, err := os.Stat(fixturePath)
	if err != nil {
		t.Fatalf("stat fixture: %v", err)
	}

	audioRes := runExtraction(t, ffmpegPath, ffmpegVer, fixturePath, info.Size(), modeAudio)
	visualRes := runExtraction(t, ffmpegPath, ffmpegVer, fixturePath, info.Size(), modeVisual)
	combinedRes := runExtraction(t, ffmpegPath, ffmpegVer, fixturePath, info.Size(), modeCombined)

	validateAudioDigest(t, "audio-only", audioRes.audio)
	validateVideoDigest(t, "visual-only", visualRes.video)
	validateAudioDigest(t, "combined-audio", combinedRes.audio)
	validateVideoDigest(t, "combined-video", combinedRes.video)

	checkAudioParity(t, audioRes.audio, combinedRes.audio)
	checkVideoParity(t, visualRes.video, combinedRes.video)

	t.Logf("extraction parity ok (%s): fixture=%s bytes=%d", ffmpegVer, filepath.Base(fixturePath), info.Size())
	for _, r := range []extractionResult{audioRes, visualRes, combinedRes} {
		cpuStr := "n/a"
		if r.cpuOK {
			cpuStr = r.cpu.String()
		}
		t.Logf("  mode=%-8s media=%.1fs wall=%v media/wall=%.2fx cpu=%s %s",
			r.mode, r.mediaSecs, r.wall, r.mediaPerWall(), cpuStr, r.outputCounts())
	}
}

func medianDuration(vals []time.Duration) time.Duration {
	cp := make([]time.Duration, len(vals))
	copy(cp, vals)
	sort.Slice(cp, func(i, j int) bool { return cp[i] < cp[j] })
	return cp[len(cp)/2]
}

func BenchmarkAnalysisExtraction(b *testing.B) {
	ffmpegPath, _ := requireMediaTools(b)
	ffmpegVer := getFFmpegVersion(b, ffmpegPath)

	// Separate fixture generation from timed benchmark rounds.
	b.StopTimer()
	fixturePath := makeFixture(b)
	info, err := os.Stat(fixturePath)
	if err != nil {
		b.Fatalf("stat fixture: %v", err)
	}
	inputBytes := info.Size()

	// Rotate execution order across four rounds:
	// round 0 = first observation; rounds 1..3 = three repeat runs for median.
	rounds := [][]extractionMode{
		{modeAudio, modeVisual, modeCombined},
		{modeVisual, modeCombined, modeAudio},
		{modeCombined, modeAudio, modeVisual},
		{modeAudio, modeVisual, modeCombined},
	}

	b.ResetTimer()
	b.StartTimer()

	for i := 0; i < b.N; i++ {
		recorded := map[extractionMode][]extractionResult{
			modeAudio:    make([]extractionResult, 0, len(rounds)),
			modeVisual:   make([]extractionResult, 0, len(rounds)),
			modeCombined: make([]extractionResult, 0, len(rounds)),
		}

		for _, order := range rounds {
			for _, mode := range order {
				res := runExtraction(b, ffmpegPath, ffmpegVer, fixturePath, inputBytes, mode)
				recorded[mode] = append(recorded[mode], res)
			}
		}

		b.StopTimer()
		b.Logf("ffmpeg=%s input_bytes=%d media_secs=%.1f", ffmpegVer, inputBytes, float64(fixtureDurationSecs))
		b.Logf("| Mode | Run | Media (s) | Wall (ms) | Media/Wall | CPU (ms) | Input Bytes | Output Counts |")
		b.Logf("|---|---|---:|---:|---:|---:|---:|---|")

		for _, mode := range []extractionMode{modeAudio, modeVisual, modeCombined} {
			runs := recorded[mode]
			first := runs[0]
			cpuFirst := "n/a"
			if first.cpuOK {
				cpuFirst = fmt.Sprintf("%.1f", float64(first.cpu.Microseconds())/1000.0)
			}
			b.Logf("| %s | first | %.1f | %.1f | %.2fx | %s | %d | %s |",
				mode, first.mediaSecs, float64(first.wall.Microseconds())/1000.0,
				first.mediaPerWall(), cpuFirst, first.inputBytes, first.outputCounts())

			repeatWalls := make([]time.Duration, 0, 3)
			repeatCPUs := make([]time.Duration, 0, 3)
			allCPU := true
			for _, r := range runs[1:] {
				repeatWalls = append(repeatWalls, r.wall)
				if r.cpuOK {
					repeatCPUs = append(repeatCPUs, r.cpu)
				} else {
					allCPU = false
				}
			}
			medWall := medianDuration(repeatWalls)
			medSpeed := float64(fixtureDurationSecs) / medWall.Seconds()
			medCPUStr := "n/a"
			if allCPU && len(repeatCPUs) > 0 {
				medCPUStr = fmt.Sprintf("%.1f", float64(medianDuration(repeatCPUs).Microseconds())/1000.0)
			}
			b.Logf("| %s | median(3) | %.1f | %.1f | %.2fx | %s | %d | %s |",
				mode, first.mediaSecs, float64(medWall.Microseconds())/1000.0,
				medSpeed, medCPUStr, first.inputBytes, first.outputCounts())

			b.ReportMetric(medSpeed, string(mode)+"_media_per_wall")
			b.ReportMetric(float64(medWall.Microseconds())/1000.0, string(mode)+"_median_ms")
		}
		b.StartTimer()
	}
}
