package backend

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
)

const (
	editWaveformLegacyCacheVersion = 1
	editWaveformCacheVersion       = 2
	editWaveformDirName            = "edit_waveforms"
	editWaveformBaseBucketMs       = int64(50)
	editWaveformMaxBuckets         = 150000
	editWaveformSampleRate         = int64(8000)
	editWaveformReadBufSize        = 32 * 1024
	editWaveformMaxStderr          = 16 * 1024
)

// EditWaveform holds a bounded, time-indexed audio peak envelope for a recording.
type EditWaveform struct {
	BucketMs int64     `json:"bucketMs"`
	Peaks    []float64 `json:"peaks"`
	NoAudio  bool      `json:"noAudio"`
}

type editWaveformCacheEntry struct {
	Version  int          `json:"version"`
	Revision string       `json:"revision"`
	Waveform EditWaveform `json:"waveform"`
}

type boundedStderrBuffer struct {
	buf       []byte
	max       int
	truncated bool
}

func (b *boundedStderrBuffer) Write(p []byte) (int, error) {
	n := len(p)
	if b.max <= 0 {
		return n, nil
	}
	remaining := b.max - len(b.buf)
	if remaining <= 0 {
		b.truncated = true
		return n, nil
	}
	if len(p) > remaining {
		b.buf = append(b.buf, p[:remaining]...)
		b.truncated = true
		return n, nil
	}
	b.buf = append(b.buf, p...)
	return n, nil
}

func (b *boundedStderrBuffer) String() string {
	s := strings.TrimSpace(string(b.buf))
	if b.truncated {
		if s != "" {
			return s + " (truncated)"
		}
		return "(truncated)"
	}
	return s
}

func computeWaveformBucketLayout(durationMs int64) (bucketMs int64, bucketCount int) {
	if durationMs <= 0 {
		return editWaveformBaseBucketMs, 0
	}
	bucketMs = editWaveformBaseBucketMs
	count := (durationMs + bucketMs - 1) / bucketMs
	if count > editWaveformMaxBuckets {
		bucketMs = (durationMs + editWaveformMaxBuckets - 1) / editWaveformMaxBuckets
		count = (durationMs + bucketMs - 1) / bucketMs
	}
	return bucketMs, int(count)
}

func absPCM16ToNorm(sample int16) float64 {
	if sample == -32768 {
		return 1.0
	}
	if sample < 0 {
		sample = -sample
	}
	return float64(sample) / 32768.0
}

func aggregateWaveformPCM(
	ctx context.Context,
	r io.Reader,
	sampleRate int64,
	bucketMs int64,
	bucketCount int,
	progress func(int),
) ([]float64, error) {
	if sampleRate <= 0 || bucketMs <= 0 {
		return nil, fmt.Errorf("invalid waveform parameters: sampleRate=%d bucketMs=%d", sampleRate, bucketMs)
	}
	if bucketCount < 0 {
		return nil, fmt.Errorf("invalid bucket count: %d", bucketCount)
	}

	peaks := make([]float64, bucketCount)
	buf := make([]byte, editWaveformReadBufSize)
	denom := sampleRate * bucketMs

	var (
		carry       byte
		hasCarry    bool
		sampleIndex int64
		lastBucket  = -1
		lastPct     = -1
	)

	reportProgress := func(bucketIdx int) {
		if progress == nil || bucketCount == 0 || bucketIdx == lastBucket {
			return
		}
		lastBucket = bucketIdx
		pct := (bucketIdx + 1) * 100 / bucketCount
		if pct > 100 {
			pct = 100
		}
		if pct > lastPct {
			lastPct = pct
			progress(pct)
		}
	}

	processSample := func(lo, hi byte) {
		if bucketCount == 0 {
			return
		}
		bucketIdx := int((sampleIndex * 1000) / denom)
		sampleIndex++
		if bucketIdx < 0 || bucketIdx >= bucketCount {
			return
		}
		sample := int16(uint16(lo) | uint16(hi)<<8)
		norm := absPCM16ToNorm(sample)
		if norm > peaks[bucketIdx] {
			peaks[bucketIdx] = norm
		}
		reportProgress(bucketIdx)
	}

	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}

		n, readErr := r.Read(buf)
		if n > 0 {
			chunk := buf[:n]
			i := 0
			if hasCarry {
				processSample(carry, chunk[0])
				hasCarry = false
				i = 1
			}
			for ; i+1 < len(chunk); i += 2 {
				processSample(chunk[i], chunk[i+1])
			}
			if i < len(chunk) {
				carry = chunk[i]
				hasCarry = true
			}
		}

		if readErr != nil {
			if errors.Is(readErr, io.EOF) {
				break
			}
			return nil, fmt.Errorf("read PCM stream: %w", readErr)
		}
	}

	if hasCarry {
		return nil, fmt.Errorf("incomplete PCM sample at end of stream")
	}
	if bucketCount > 0 && sampleIndex == 0 {
		return nil, fmt.Errorf("empty PCM stream")
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	return peaks, nil
}

func editWaveformCachePathInDir(dir string, version int, ext, revision string, bucketMs int64) string {
	keyInput := fmt.Sprintf("v%d|%s|%d|%d", version, revision, editWaveformSampleRate, bucketMs)
	sum := sha256.Sum256([]byte(keyInput))
	return filepath.Join(dir, fmt.Sprintf("%x.%s", sum, ext))
}

func editWaveformLegacyCachePath(cacheDir, revision string, bucketMs int64) string {
	return editWaveformCachePathInDir(filepath.Join(cacheDir, editWaveformDirName), editWaveformLegacyCacheVersion, "json", revision, bucketMs)
}

func editWaveformCachePath(cacheDir, revision string, bucketMs int64) string {
	return editWaveformCachePathInDir(filepath.Join(cacheDir, editWaveformDirName), editWaveformCacheVersion, "bin", revision, bucketMs)
}

func readEditWaveformV2Cache(cachePath, expectedRevision string, expectedBucketMs int64, expectedBucketCount int) (EditWaveform, bool) {
	data, err := os.ReadFile(cachePath)
	if err != nil {
		return EditWaveform{}, false
	}
	return decodeAnalysisPeaks(data, expectedRevision, expectedBucketMs, expectedBucketCount)
}

func readLegacyEditWaveformCache(legacyPath, expectedRevision string, expectedBucketMs int64, expectedBucketCount int) (EditWaveform, bool) {
	data, err := os.ReadFile(legacyPath)
	if err != nil {
		return EditWaveform{}, false
	}
	var entry editWaveformCacheEntry
	if err := json.Unmarshal(data, &entry); err != nil {
		return EditWaveform{}, false
	}
	if entry.Version != editWaveformLegacyCacheVersion || entry.Revision != expectedRevision {
		return EditWaveform{}, false
	}
	if entry.Waveform.BucketMs != expectedBucketMs {
		return EditWaveform{}, false
	}
	if entry.Waveform.NoAudio {
		if len(entry.Waveform.Peaks) != 0 {
			return EditWaveform{}, false
		}
		if entry.Waveform.Peaks == nil {
			entry.Waveform.Peaks = []float64{}
		}
		return entry.Waveform, true
	}
	if len(entry.Waveform.Peaks) != expectedBucketCount {
		return EditWaveform{}, false
	}
	for _, peak := range entry.Waveform.Peaks {
		if _, ok := peakToMagnitude(peak); !ok {
			return EditWaveform{}, false
		}
	}
	return entry.Waveform, true
}

func readEditWaveformCache(cachePath, expectedRevision string, expectedBucketMs int64, expectedBucketCount int) (EditWaveform, bool) {
	if cached, ok := readEditWaveformV2Cache(cachePath, expectedRevision, expectedBucketMs, expectedBucketCount); ok {
		return cached, true
	}
	legacyPath := editWaveformCachePathInDir(filepath.Dir(cachePath), editWaveformLegacyCacheVersion, "json", expectedRevision, expectedBucketMs)
	return readLegacyEditWaveformCache(legacyPath, expectedRevision, expectedBucketMs, expectedBucketCount)
}

func writeEditWaveformCacheAtomic(ctx context.Context, cachePath, revision string, wf EditWaveform) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	dir := filepath.Dir(cachePath)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return fmt.Errorf("create waveform cache dir: %w", err)
	}
	payload, err := encodeAnalysisPeaks(revision, wf)
	if err != nil {
		return fmt.Errorf("encode waveform cache: %w", err)
	}

	tmpFile, err := os.CreateTemp(dir, "waveform-*.tmp")
	if err != nil {
		return fmt.Errorf("create waveform cache temp file: %w", err)
	}
	tmpPath := tmpFile.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	if _, err := tmpFile.Write(payload); err != nil {
		_ = tmpFile.Close()
		return fmt.Errorf("write waveform cache temp file: %w", err)
	}
	if err := tmpFile.Sync(); err != nil {
		_ = tmpFile.Close()
		return fmt.Errorf("sync waveform cache temp file: %w", err)
	}
	if err := tmpFile.Close(); err != nil {
		return fmt.Errorf("close waveform cache temp file: %w", err)
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, cachePath); err != nil {
		return fmt.Errorf("publish waveform cache: %w", err)
	}
	cleanup = false
	return nil
}

func (a *App) editWaveform(ctx context.Context, src EditSource, progress func(int)) (EditWaveform, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return EditWaveform{}, err
	}
	if strings.TrimSpace(src.Path) == "" {
		return EditWaveform{}, fmt.Errorf("source path is required")
	}
	if strings.TrimSpace(src.Revision) == "" {
		return EditWaveform{}, fmt.Errorf("source revision is required")
	}
	if src.DurationMs <= 0 {
		return EditWaveform{}, fmt.Errorf("source duration must be positive")
	}

	bucketMs, bucketCount := computeWaveformBucketLayout(src.DurationMs)

	var cachePath string
	if a.cacheDir != "" {
		cachePath = editWaveformCachePath(a.cacheDir, src.Revision, bucketMs)
		if cached, ok := readEditWaveformV2Cache(cachePath, src.Revision, bucketMs, bucketCount); ok {
			if progress != nil {
				progress(100)
			}
			return cached, nil
		}
		legacyPath := editWaveformLegacyCachePath(a.cacheDir, src.Revision, bucketMs)
		if legacy, ok := readLegacyEditWaveformCache(legacyPath, src.Revision, bucketMs, bucketCount); ok {
			if err := writeEditWaveformCacheAtomic(ctx, cachePath, src.Revision, legacy); err != nil {
				return EditWaveform{}, err
			}
			if progress != nil {
				progress(100)
			}
			return legacy, nil
		}
	}

	if src.AudioTracks <= 0 {
		wf := EditWaveform{
			BucketMs: bucketMs,
			Peaks:    []float64{},
			NoAudio:  true,
		}
		if cachePath != "" {
			if err := writeEditWaveformCacheAtomic(ctx, cachePath, src.Revision, wf); err != nil {
				return EditWaveform{}, err
			}
		}
		if progress != nil {
			progress(100)
		}
		return wf, nil
	}

	if a.thumbSem != nil {
		select {
		case a.thumbSem <- struct{}{}:
			defer func() { <-a.thumbSem }()
		case <-ctx.Done():
			return EditWaveform{}, ctx.Err()
		}
	}

	if err := ctx.Err(); err != nil {
		return EditWaveform{}, err
	}

	args := []string{
		"-v", "error",
		"-nostdin",
		"-i", src.Path,
		"-map", "0:a:0",
		"-vn", "-sn", "-dn",
		"-af", "aresample=async=1:first_pts=0",
		"-ac", "1",
		"-ar", strconv.FormatInt(editWaveformSampleRate, 10),
		"-f", "s16le",
		"pipe:1",
	}

	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	hideWindow(cmd)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return EditWaveform{}, fmt.Errorf("create ffmpeg stdout pipe: %w", err)
	}
	stderr := &boundedStderrBuffer{max: editWaveformMaxStderr}
	cmd.Stderr = stderr

	if err := cmd.Start(); err != nil {
		return EditWaveform{}, fmt.Errorf("start ffmpeg waveform extraction: %w", err)
	}

	peaks, aggErr := aggregateWaveformPCM(ctx, stdout, editWaveformSampleRate, bucketMs, bucketCount, progress)
	if aggErr != nil {
		_ = stdout.Close()
		_ = cmd.Wait()
		if ctx.Err() != nil {
			return EditWaveform{}, ctx.Err()
		}
		return EditWaveform{}, aggErr
	}

	if err := cmd.Wait(); err != nil {
		if ctx.Err() != nil {
			return EditWaveform{}, ctx.Err()
		}
		msg := stderr.String()
		if msg != "" {
			return EditWaveform{}, fmt.Errorf("ffmpeg waveform failed: %s: %w", msg, err)
		}
		return EditWaveform{}, fmt.Errorf("ffmpeg waveform failed: %w", err)
	}

	if err := ctx.Err(); err != nil {
		return EditWaveform{}, err
	}

	wf := EditWaveform{
		BucketMs: bucketMs,
		Peaks:    peaks,
		NoAudio:  false,
	}

	if cachePath != "" {
		if err := writeEditWaveformCacheAtomic(ctx, cachePath, src.Revision, wf); err != nil {
			return EditWaveform{}, err
		}
	}
	if progress != nil {
		progress(100)
	}

	return wf, nil
}
