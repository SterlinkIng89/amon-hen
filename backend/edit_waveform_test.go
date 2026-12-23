package backend

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"testing"
	"time"
)

func requireFFmpeg(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not available in PATH")
	}
}

func generateTestVideoWithAudio(t *testing.T, outPath string, filterExpr string, durationSec float64, extraArgs ...string) {
	t.Helper()
	args := []string{
		"-y", "-v", "error",
		"-f", "lavfi", "-i", "color=c=black:s=160x120:r=10",
		"-f", "lavfi", "-i", filterExpr,
		"-t", strconv.FormatFloat(durationSec, 'f', -1, 64),
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-c:a", "aac", "-ar", "16000", "-ac", "1",
	}
	args = append(args, extraArgs...)
	args = append(args, outPath)

	cmd := exec.Command("ffmpeg", args...)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("ffmpeg generate fixture failed: %v\n%s", err, string(out))
	}
}

func generateTestVideoNoAudio(t *testing.T, outPath string, durationSec float64) {
	t.Helper()
	cmd := exec.Command("ffmpeg",
		"-y", "-v", "error",
		"-f", "lavfi", "-i", "color=c=black:s=160x120:r=10",
		"-t", strconv.FormatFloat(durationSec, 'f', -1, 64),
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-an",
		outPath,
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("ffmpeg generate no-audio fixture failed: %v\n%s", err, string(out))
	}
}

func TestEditWaveformJSONTags(t *testing.T) {
	raw, err := json.Marshal(EditWaveform{
		BucketMs: 50,
		Peaks:    []float64{0, 0.5, 1},
		NoAudio:  false,
	})
	if err != nil {
		t.Fatalf("marshal EditWaveform: %v", err)
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("unmarshal EditWaveform: %v", err)
	}
	for _, key := range []string{"bucketMs", "peaks", "noAudio"} {
		if _, ok := m[key]; !ok {
			t.Errorf("EditWaveform JSON missing key %q: %s", key, string(raw))
		}
	}
}

func TestEditWaveformBucketLayout_TwoHoursAndCap(t *testing.T) {
	twoHoursMs := int64(2 * 3600 * 1000)
	bucketMs, count := computeWaveformBucketLayout(twoHoursMs)
	if bucketMs != 50 {
		t.Fatalf("two hours bucketMs = %d, want 50", bucketMs)
	}
	if count != 144000 {
		t.Fatalf("two hours bucket count = %d, want 144000", count)
	}

	// Partial last bucket: 120ms at 50ms -> 3 buckets
	bucketMs, count = computeWaveformBucketLayout(120)
	if bucketMs != 50 || count != 3 {
		t.Fatalf("120ms layout = (%d, %d), want (50, 3)", bucketMs, count)
	}

	// Very long recording: 4 hours -> capped at 150000
	fourHoursMs := int64(4 * 3600 * 1000)
	bucketMs, count = computeWaveformBucketLayout(fourHoursMs)
	if count > editWaveformMaxBuckets {
		t.Fatalf("four hours bucket count %d exceeds cap %d", count, editWaveformMaxBuckets)
	}
	if bucketMs <= 50 {
		t.Fatalf("four hours bucketMs = %d, want > 50", bucketMs)
	}
}

type oddChunkReader struct {
	data      []byte
	pos       int
	chunkSize int
}

func (r *oddChunkReader) Read(p []byte) (int, error) {
	if r.pos >= len(r.data) {
		return 0, io.EOF
	}
	n := r.chunkSize
	if n > len(p) {
		n = len(p)
	}
	if r.pos+n > len(r.data) {
		n = len(r.data) - r.pos
	}
	copy(p, r.data[r.pos:r.pos+n])
	r.pos += n
	return n, nil
}

func TestEditWaveformAggregatePCM_ChunkBoundaries(t *testing.T) {
	// 100ms at 8000 Hz = 800 samples, 2 buckets of 50ms (400 samples each).
	const sampleRate = int64(8000)
	const bucketMs = int64(50)
	const totalSamples = 800

	pcm := make([]byte, totalSamples*2)
	// First bucket: quiet (peak 1638 -> ~0.05)
	binary.LittleEndian.PutUint16(pcm[100*2:], uint16(1638))
	// Second bucket: negative full scale -32768 -> peak 1.0
	neg := int16(-32768)
	binary.LittleEndian.PutUint16(pcm[500*2:], uint16(neg))

	// Feed 3 bytes at a time to force every sample across odd read boundaries.
	r := &oddChunkReader{data: pcm, chunkSize: 3}
	peaks, err := aggregateWaveformPCM(context.Background(), r, sampleRate, bucketMs, 2, nil)
	if err != nil {
		t.Fatalf("aggregateWaveformPCM failed: %v", err)
	}
	if len(peaks) != 2 {
		t.Fatalf("len(peaks) = %d, want 2", len(peaks))
	}
	if math.Abs(peaks[0]-1638.0/32768.0) > 1e-6 {
		t.Errorf("peaks[0] = %f, want %f", peaks[0], 1638.0/32768.0)
	}
	if peaks[1] != 1.0 {
		t.Errorf("peaks[1] = %f, want 1.0", peaks[1])
	}
}

func TestEditWaveformAggregatePCM_TruncatedSampleFails(t *testing.T) {
	// Odd number of bytes (3 bytes = 1 sample + 1 dangling byte).
	r := bytes.NewReader([]byte{0x00, 0x00, 0x01})
	if _, err := aggregateWaveformPCM(context.Background(), r, 8000, 50, 1, nil); err == nil {
		t.Fatalf("expected error on truncated trailing PCM byte")
	}
}

type syntheticSilenceReader struct {
	remaining int64
}

func (r *syntheticSilenceReader) Read(p []byte) (int, error) {
	if r.remaining <= 0 {
		return 0, io.EOF
	}
	n := int64(len(p))
	if n > r.remaining {
		n = r.remaining
	}
	clear(p[:n])
	r.remaining -= n
	return int(n), nil
}

func TestEditWaveformAggregatePCM_StreamingMemory(t *testing.T) {
	// Simulate 30 minutes of 8kHz mono s16le PCM = 28.8 MB streamed without buffering.
	const sampleRate = int64(8000)
	const bucketMs = int64(50)
	const durationMs = int64(30 * 60 * 1000)
	_, bucketCount := computeWaveformBucketLayout(durationMs)
	totalBytes := (durationMs * sampleRate / 1000) * 2

	runtime.GC()
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)

	peaks, err := aggregateWaveformPCM(context.Background(), &syntheticSilenceReader{remaining: totalBytes}, sampleRate, bucketMs, bucketCount, nil)
	if err != nil {
		t.Fatalf("aggregateWaveformPCM failed: %v", err)
	}
	runtime.GC()
	runtime.ReadMemStats(&after)

	if len(peaks) != bucketCount {
		t.Fatalf("len(peaks) = %d, want %d", len(peaks), bucketCount)
	}
	// Peak heap must stay far smaller than the 28.8 MB PCM stream.
	if after.HeapAlloc > before.HeapAlloc+10*1024*1024 {
		t.Fatalf("unexpected heap growth: before=%d after=%d (stream=%d)", before.HeapAlloc, after.HeapAlloc, totalBytes)
	}
}

func TestEditWaveform_ToneAfterSilenceAndTiming(t *testing.T) {
	requireFFmpeg(t)
	tmpDir := t.TempDir()
	mediaDir := filepath.Join(tmpDir, "media")
	cacheDir := filepath.Join(tmpDir, "cache")
	if err := os.MkdirAll(mediaDir, 0755); err != nil {
		t.Fatal(err)
	}

	app := NewTestApp(cacheDir)
	app.config.Folders = []string{mediaDir}

	videoPath := filepath.Join(mediaDir, "tone_after_silence.mp4")
	// 1.0s silence followed by 1.0s 1000Hz tone.
	filter := "aevalsrc='if(lt(t,1),0,0.8*sin(2*PI*1000*t))':s=16000:d=2"
	generateTestVideoWithAudio(t, videoPath, filter, 2.0)

	src, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	wf, err := app.editWaveform(context.Background(), src, nil)
	if err != nil {
		t.Fatalf("editWaveform failed: %v", err)
	}
	if wf.NoAudio {
		t.Fatalf("expected NoAudio=false")
	}
	if wf.BucketMs != 50 {
		t.Fatalf("BucketMs = %d, want 50", wf.BucketMs)
	}

	// Silence region before 900ms must stay near zero.
	for i := 0; i < 18 && i < len(wf.Peaks); i++ {
		if wf.Peaks[i] > 0.05 {
			t.Errorf("expected silence at bucket %d (%dms), got %f", i, i*50, wf.Peaks[i])
		}
	}

	// First bucket with tone should appear near 1000ms (bucket 20) within +/- 1 bucket.
	firstToneBucket := -1
	for i, p := range wf.Peaks {
		if p > 0.2 {
			firstToneBucket = i
			break
		}
	}
	if firstToneBucket < 0 {
		t.Fatalf("no tone detected in waveform")
	}
	if firstToneBucket < 19 || firstToneBucket > 21 {
		t.Fatalf("tone started at bucket %d (%dms), want within [19, 21] (950-1050ms)", firstToneBucket, firstToneBucket*50)
	}
}

func TestEditWaveform_DistinguishMissingAudioFromSilence(t *testing.T) {
	requireFFmpeg(t)
	tmpDir := t.TempDir()
	mediaDir := filepath.Join(tmpDir, "media")
	cacheDir := filepath.Join(tmpDir, "cache")
	if err := os.MkdirAll(mediaDir, 0755); err != nil {
		t.Fatal(err)
	}

	app := NewTestApp(cacheDir)
	app.config.Folders = []string{mediaDir}

	noAudioPath := filepath.Join(mediaDir, "no_audio.mp4")
	generateTestVideoNoAudio(t, noAudioPath, 1.0)
	noAudioSrc, err := app.InspectEditSource(noAudioPath)
	if err != nil {
		t.Fatalf("InspectEditSource no_audio failed: %v", err)
	}
	noAudioWf, err := app.editWaveform(context.Background(), noAudioSrc, nil)
	if err != nil {
		t.Fatalf("editWaveform no_audio failed: %v", err)
	}
	if !noAudioWf.NoAudio {
		t.Fatalf("expected NoAudio=true for video without audio")
	}

	silentPath := filepath.Join(mediaDir, "silent.mp4")
	generateTestVideoWithAudio(t, silentPath, "anullsrc=r=16000:cl=mono", 1.0)
	silentSrc, err := app.InspectEditSource(silentPath)
	if err != nil {
		t.Fatalf("InspectEditSource silent failed: %v", err)
	}
	silentWf, err := app.editWaveform(context.Background(), silentSrc, nil)
	if err != nil {
		t.Fatalf("editWaveform silent failed: %v", err)
	}
	if silentWf.NoAudio {
		t.Fatalf("expected NoAudio=false for silent video with audio track")
	}
	if len(silentWf.Peaks) == 0 {
		t.Fatalf("expected non-empty peaks for silent video with audio track")
	}
	for i, p := range silentWf.Peaks {
		if p > 0.01 {
			t.Errorf("expected silent peak at bucket %d, got %f", i, p)
		}
	}
}

func TestEditWaveform_CacheHitSkipsFFmpegAndRevisionRecomputes(t *testing.T) {
	requireFFmpeg(t)
	tmpDir := t.TempDir()
	mediaDir := filepath.Join(tmpDir, "media")
	cacheDir := filepath.Join(tmpDir, "cache")
	if err := os.MkdirAll(mediaDir, 0755); err != nil {
		t.Fatal(err)
	}

	app := NewTestApp(cacheDir)
	app.config.Folders = []string{mediaDir}

	videoPath := filepath.Join(mediaDir, "cached.mp4")
	generateTestVideoWithAudio(t, videoPath, "aevalsrc='0.5*sin(2*PI*440*t)':s=16000:d=1", 1.0)
	src, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	first, err := app.editWaveform(context.Background(), src, nil)
	if err != nil {
		t.Fatalf("first editWaveform failed: %v", err)
	}

	// Clearing PATH guarantees FFmpeg cannot run on a cache hit.
	origPath := os.Getenv("PATH")
	t.Setenv("PATH", "")
	second, err := app.editWaveform(context.Background(), src, nil)
	if err != nil {
		t.Fatalf("cache hit editWaveform failed (likely invoked ffmpeg): %v", err)
	}
	if len(second.Peaks) != len(first.Peaks) || second.BucketMs != first.BucketMs {
		t.Fatalf("cache hit waveform mismatch")
	}

	// Changed revision must miss cache and try FFmpeg (failing with PATH cleared).
	staleSrc := src
	staleSrc.Revision = src.Revision + "-changed"
	if _, err := app.editWaveform(context.Background(), staleSrc, nil); err == nil {
		t.Fatalf("expected changed revision to miss cache and fail without ffmpeg")
	}

	// Restore PATH and verify recompute succeeds.
	t.Setenv("PATH", origPath)
	recomputed, err := app.editWaveform(context.Background(), staleSrc, nil)
	if err != nil {
		t.Fatalf("recomputed editWaveform failed: %v", err)
	}
	if len(recomputed.Peaks) != len(first.Peaks) {
		t.Fatalf("recomputed peaks len = %d, want %d", len(recomputed.Peaks), len(first.Peaks))
	}
}

func TestEditWaveform_CanceledDoesNotPublishCacheAndReleasesWorker(t *testing.T) {
	requireFFmpeg(t)
	tmpDir := t.TempDir()
	mediaDir := filepath.Join(tmpDir, "media")
	cacheDir := filepath.Join(tmpDir, "cache")
	if err := os.MkdirAll(mediaDir, 0755); err != nil {
		t.Fatal(err)
	}

	app := NewTestApp(cacheDir)
	app.thumbSem = make(chan struct{}, 1)
	app.config.Folders = []string{mediaDir}

	videoPath := filepath.Join(mediaDir, "canceled.mp4")
	generateTestVideoWithAudio(t, videoPath, "aevalsrc='0.5*sin(2*PI*440*t)':s=16000:d=2", 2.0)
	src, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	if _, err := app.editWaveform(ctx, src, nil); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled, got %v", err)
	}

	// Worker slot must have been released.
	select {
	case app.thumbSem <- struct{}{}:
		<-app.thumbSem
	case <-time.After(time.Second):
		t.Fatalf("worker slot was not released after cancellation")
	}

	// No cache file should be published for canceled analysis.
	wfDir := filepath.Join(cacheDir, editWaveformDirName)
	if entries, err := os.ReadDir(wfDir); err == nil && len(entries) > 0 {
		t.Fatalf("expected no cache files after cancellation, found %d", len(entries))
	}
}

func writeLegacyV1WaveformFixture(t *testing.T, cacheDir, revision string, wf EditWaveform) string {
	t.Helper()
	legacyPath := editWaveformLegacyCachePath(cacheDir, revision, wf.BucketMs)
	if err := os.MkdirAll(filepath.Dir(legacyPath), 0755); err != nil {
		t.Fatal(err)
	}
	payload, err := json.Marshal(editWaveformCacheEntry{
		Version:  editWaveformLegacyCacheVersion,
		Revision: revision,
		Waveform: wf,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(legacyPath, payload, 0644); err != nil {
		t.Fatal(err)
	}
	return legacyPath
}

func TestEditWaveform_LegacyV1ReadWithoutFFmpegAndWorkerPromotion(t *testing.T) {
	cacheDir := t.TempDir()
	app := NewTestApp(cacheDir)
	src := EditSource{
		Path:        filepath.Join(cacheDir, "missing.mp4"),
		Revision:    "rev-legacy-v1",
		DurationMs:  1000,
		AudioTracks: 1,
	}
	bucketMs, count := computeWaveformBucketLayout(src.DurationMs)
	peaks := make([]float64, count)
	for i := range peaks {
		peaks[i] = float64(i*1000%32769) / analysisPeaksScale
	}
	want := EditWaveform{
		BucketMs: bucketMs,
		Peaks:    peaks,
		NoAudio:  false,
	}

	legacyPath := writeLegacyV1WaveformFixture(t, cacheDir, src.Revision, want)
	v2Path := editWaveformCachePath(cacheDir, src.Revision, bucketMs)

	// Read-only lookup must serve v1 without creating v2 or deleting v1.
	cached, ok := readEditWaveformCache(v2Path, src.Revision, bucketMs, count)
	if !ok {
		t.Fatalf("expected readEditWaveformCache to fall back to v1")
	}
	if len(cached.Peaks) != count || cached.BucketMs != bucketMs {
		t.Fatalf("unexpected cached waveform metadata")
	}
	if _, err := os.Stat(v2Path); !os.IsNotExist(err) {
		t.Fatalf("read-only lookup must not create v2 file")
	}
	if _, err := os.Stat(legacyPath); err != nil {
		t.Fatalf("legacy v1 file must remain after read: %v", err)
	}

	// Canceled worker read must leave v1 intact and not publish v2.
	canceledCtx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := app.editWaveform(canceledCtx, src, nil); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected context.Canceled on interrupted migration, got %v", err)
	}
	if _, err := os.Stat(v2Path); !os.IsNotExist(err) {
		t.Fatalf("interrupted migration must not publish v2 file")
	}
	if _, err := os.Stat(legacyPath); err != nil {
		t.Fatalf("interrupted migration must keep v1 file: %v", err)
	}

	// Worker read with FFmpeg unavailable must succeed from v1 and promote to v2.
	t.Setenv("PATH", "")
	got, err := app.editWaveform(context.Background(), src, nil)
	if err != nil {
		t.Fatalf("editWaveform failed on v1-only cache without ffmpeg: %v", err)
	}
	if len(got.Peaks) != count || got.BucketMs != bucketMs {
		t.Fatalf("promoted waveform mismatch")
	}
	if _, err := os.Stat(v2Path); err != nil {
		t.Fatalf("expected v2 file to be published after worker read: %v", err)
	}
	if _, err := os.Stat(legacyPath); err != nil {
		t.Fatalf("expected legacy v1 file to remain intact: %v", err)
	}

	// Subsequent read after restart hits v2 directly even with v1 removed.
	if err := os.Remove(legacyPath); err != nil {
		t.Fatal(err)
	}
	restarted := NewTestApp(cacheDir)
	afterRestart, err := restarted.editWaveform(context.Background(), src, nil)
	if err != nil {
		t.Fatalf("editWaveform after restart failed without v1 or ffmpeg: %v", err)
	}
	for i := range want.Peaks {
		if math.Float64bits(afterRestart.Peaks[i]) != math.Float64bits(want.Peaks[i]) {
			t.Fatalf("peak[%d] mismatch after restart: got %v want %v", i, afterRestart.Peaks[i], want.Peaks[i])
		}
	}
}

func TestEditWaveform_RejectsCorruptLegacyV1AndWrongVersion(t *testing.T) {
	cacheDir := t.TempDir()
	const rev = "rev-bad-v1"
	bucketMs, count := computeWaveformBucketLayout(200)
	v2Path := editWaveformCachePath(cacheDir, rev, bucketMs)
	legacyPath := editWaveformLegacyCachePath(cacheDir, rev, bucketMs)
	if err := os.MkdirAll(filepath.Dir(legacyPath), 0755); err != nil {
		t.Fatal(err)
	}

	writeEntry := func(entry editWaveformCacheEntry) {
		t.Helper()
		b, err := json.Marshal(entry)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(legacyPath, b, 0644); err != nil {
			t.Fatal(err)
		}
	}

	// Wrong version.
	writeEntry(editWaveformCacheEntry{
		Version:  99,
		Revision: rev,
		Waveform: EditWaveform{BucketMs: bucketMs, Peaks: make([]float64, count)},
	})
	if _, ok := readEditWaveformCache(v2Path, rev, bucketMs, count); ok {
		t.Fatalf("expected wrong v1 version to be rejected")
	}

	// Wrong revision.
	writeEntry(editWaveformCacheEntry{
		Version:  editWaveformLegacyCacheVersion,
		Revision: "other-rev",
		Waveform: EditWaveform{BucketMs: bucketMs, Peaks: make([]float64, count)},
	})
	if _, ok := readEditWaveformCache(v2Path, rev, bucketMs, count); ok {
		t.Fatalf("expected wrong v1 revision to be rejected")
	}

	// Non-integral peak magnitude.
	badPeaks := make([]float64, count)
	badPeaks[0] = 0.333333333
	writeEntry(editWaveformCacheEntry{
		Version:  editWaveformLegacyCacheVersion,
		Revision: rev,
		Waveform: EditWaveform{BucketMs: bucketMs, Peaks: badPeaks},
	})
	if _, ok := readEditWaveformCache(v2Path, rev, bucketMs, count); ok {
		t.Fatalf("expected non-integral v1 peak to be rejected")
	}
}
