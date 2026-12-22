package backend

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func requireFFmpegTools(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not available on PATH")
	}
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip("ffprobe not available on PATH")
	}
}

func makeFixtureMedia(t *testing.T, path string, args ...string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("failed to create fixture dir: %v", err)
	}
	cmdArgs := append([]string{"-y", "-loglevel", "error"}, args...)
	cmdArgs = append(cmdArgs, path)
	cmd := exec.Command("ffmpeg", cmdArgs...)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("ffmpeg failed for %s: %v\n%s", path, err, string(out))
	}
}

func TestEditSourceJSONTags(t *testing.T) {
	rngBytes, err := json.Marshal(EditRange{StartMs: 100, EndMs: 250})
	if err != nil {
		t.Fatalf("marshal EditRange: %v", err)
	}
	if got := string(rngBytes); got != `{"startMs":100,"endMs":250}` {
		t.Fatalf("unexpected EditRange JSON: %s", got)
	}

	srcBytes, err := json.Marshal(EditSource{
		Path:        "C:/videos/test.mp4",
		Revision:    "rev1",
		DurationMs:  5000,
		Size:        1234,
		AudioTracks: 2,
		HasOriginal: false,
	})
	if err != nil {
		t.Fatalf("marshal EditSource: %v", err)
	}
	for _, key := range []string{`"path"`, `"revision"`, `"durationMs"`, `"size"`, `"audioTracks"`, `"hasOriginal"`} {
		if !strings.Contains(string(srcBytes), key) {
			t.Errorf("EditSource JSON missing key %s: %s", key, string(srcBytes))
		}
	}

	reqBytes, err := json.Marshal(EditRequest{
		Path:     "C:/videos/test.mp4",
		Revision: "rev1",
		Mode:     "precise",
		Removed:  []EditRange{{StartMs: 10, EndMs: 20}},
	})
	if err != nil {
		t.Fatalf("marshal EditRequest: %v", err)
	}
	for _, key := range []string{`"path"`, `"revision"`, `"mode"`, `"removed"`} {
		if !strings.Contains(string(reqBytes), key) {
			t.Errorf("EditRequest JSON missing key %s: %s", key, string(reqBytes))
		}
	}
}

func TestEditRequestValidation_MiddleExclusion(t *testing.T) {
	src := EditSource{
		Path:       filepath.Join("C:", "library", "session.mp4"),
		Revision:   "abc123",
		DurationMs: 7200000,
		Size:       1000,
	}
	req := EditRequest{
		Path:     src.Path,
		Revision: src.Revision,
		Mode:     "precise",
		Removed:  []EditRange{{StartMs: 2700000, EndMs: 4500000}},
	}

	kept, err := validateEditRequest(src, req)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(kept) != 2 {
		t.Fatalf("expected 2 kept ranges, got %d: %+v", len(kept), kept)
	}
	if kept[0] != (EditRange{StartMs: 0, EndMs: 2700000}) {
		t.Errorf("unexpected first kept range: %+v", kept[0])
	}
	if kept[1] != (EditRange{StartMs: 4500000, EndMs: 7200000}) {
		t.Errorf("unexpected second kept range: %+v", kept[1])
	}

	var total int64
	for _, r := range kept {
		total += r.EndMs - r.StartMs
	}
	if total != 5400000 {
		t.Errorf("expected total kept duration 5400000 ms, got %d", total)
	}
}

func TestEditRequestValidation_ModesAndAdjacentEdges(t *testing.T) {
	src := EditSource{
		Path:       filepath.Join("C:", "library", "clip.mp4"),
		Revision:   "rev-1",
		DurationMs: 1000,
		Size:       512,
	}

	// Leading adjacent disjoint half-open exclusions in fast mode.
	kept, err := validateEditRequest(src, EditRequest{
		Path:     src.Path,
		Revision: src.Revision,
		Mode:     "fast",
		Removed: []EditRange{
			{StartMs: 0, EndMs: 100},
			{StartMs: 100, EndMs: 250},
			{StartMs: 900, EndMs: 1000},
		},
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(kept) != 1 || kept[0] != (EditRange{StartMs: 250, EndMs: 900}) {
		t.Fatalf("expected single kept range [250, 900), got %+v", kept)
	}
}

func TestEditRequestValidation_RejectsInvalidInputs(t *testing.T) {
	src := EditSource{
		Path:       filepath.Join("C:", "library", "clip.mp4"),
		Revision:   "rev-current",
		DurationMs: 1000,
		Size:       512,
	}

	cases := []struct {
		name string
		src  EditSource
		req  EditRequest
	}{
		{
			name: "empty removed",
			src:  src,
			req:  EditRequest{Path: src.Path, Revision: src.Revision, Mode: "precise"},
		},
		{
			name: "stale revision",
			src:  src,
			req:  EditRequest{Path: src.Path, Revision: "rev-old", Mode: "precise", Removed: []EditRange{{StartMs: 0, EndMs: 100}}},
		},
		{
			name: "empty revision",
			src:  src,
			req:  EditRequest{Path: src.Path, Revision: "", Mode: "precise", Removed: []EditRange{{StartMs: 0, EndMs: 100}}},
		},
		{
			name: "path mismatch",
			src:  src,
			req:  EditRequest{Path: filepath.Join("C:", "library", "other.mp4"), Revision: src.Revision, Mode: "precise", Removed: []EditRange{{StartMs: 0, EndMs: 100}}},
		},
		{
			name: "invalid mode",
			src:  src,
			req:  EditRequest{Path: src.Path, Revision: src.Revision, Mode: "lossless", Removed: []EditRange{{StartMs: 0, EndMs: 100}}},
		},
		{
			name: "negative start",
			src:  src,
			req:  EditRequest{Path: src.Path, Revision: src.Revision, Mode: "precise", Removed: []EditRange{{StartMs: -1, EndMs: 100}}},
		},
		{
			name: "zero length range",
			src:  src,
			req:  EditRequest{Path: src.Path, Revision: src.Revision, Mode: "precise", Removed: []EditRange{{StartMs: 100, EndMs: 100}}},
		},
		{
			name: "inverted range",
			src:  src,
			req:  EditRequest{Path: src.Path, Revision: src.Revision, Mode: "precise", Removed: []EditRange{{StartMs: 300, EndMs: 200}}},
		},
		{
			name: "exceeds duration",
			src:  src,
			req:  EditRequest{Path: src.Path, Revision: src.Revision, Mode: "precise", Removed: []EditRange{{StartMs: 500, EndMs: 1001}}},
		},
		{
			name: "unsorted ranges",
			src:  src,
			req: EditRequest{
				Path:     src.Path,
				Revision: src.Revision,
				Mode:     "precise",
				Removed: []EditRange{
					{StartMs: 400, EndMs: 500},
					{StartMs: 100, EndMs: 200},
				},
			},
		},
		{
			name: "overlapping ranges",
			src:  src,
			req: EditRequest{
				Path:     src.Path,
				Revision: src.Revision,
				Mode:     "precise",
				Removed: []EditRange{
					{StartMs: 100, EndMs: 300},
					{StartMs: 250, EndMs: 400},
				},
			},
		},
		{
			name: "empty output full duration removed",
			src:  src,
			req:  EditRequest{Path: src.Path, Revision: src.Revision, Mode: "precise", Removed: []EditRange{{StartMs: 0, EndMs: 1000}}},
		},
		{
			name: "empty output adjacent full duration",
			src:  src,
			req: EditRequest{
				Path:     src.Path,
				Revision: src.Revision,
				Mode:     "precise",
				Removed: []EditRange{
					{StartMs: 0, EndMs: 400},
					{StartMs: 400, EndMs: 1000},
				},
			},
		},
		{
			name: "non-positive source duration",
			src:  EditSource{Path: src.Path, Revision: src.Revision, DurationMs: 0},
			req:  EditRequest{Path: src.Path, Revision: src.Revision, Mode: "precise", Removed: []EditRange{{StartMs: 0, EndMs: 100}}},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := validateEditRequest(tc.src, tc.req); err == nil {
				t.Errorf("expected error for case %q, got nil", tc.name)
			}
		})
	}
}

func TestInspectEditSource_VideoWithNoAudio(t *testing.T) {
	requireFFmpegTools(t)
	tmp := t.TempDir()
	libRoot := filepath.Join(tmp, "library")
	videoPath := filepath.Join(libRoot, "no_audio.mp4")

	makeFixtureMedia(t, videoPath,
		"-f", "lavfi", "-i", "color=c=black:s=160x90:r=10:d=1",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-an",
	)

	app := NewTestApp(filepath.Join(tmp, "cache"))
	app.config.Folders = []string{libRoot}

	src, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}
	if src.AudioTracks != 0 {
		t.Errorf("expected 0 audio tracks, got %d", src.AudioTracks)
	}
	if src.DurationMs < 800 || src.DurationMs > 1500 {
		t.Errorf("unexpected durationMs: %d", src.DurationMs)
	}
	if src.Size <= 0 {
		t.Errorf("expected positive size, got %d", src.Size)
	}
	if src.Revision == "" {
		t.Errorf("expected non-empty revision")
	}
	if src.HasOriginal {
		t.Errorf("expected HasOriginal to default to false")
	}

	// Verify duration cache was bypassed and no config file was written.
	entries, err := os.ReadDir(filepath.Join(app.cacheDir, "durations"))
	if err != nil {
		t.Fatalf("failed to read durations cache dir: %v", err)
	}
	if len(entries) != 0 {
		t.Errorf("expected durations cache to remain empty, found %d entries", len(entries))
	}
	if _, err := os.Stat(app.configPath); !os.IsNotExist(err) {
		t.Errorf("expected no config file side effect, stat err=%v", err)
	}
}

func TestInspectEditSource_VideoWithMultipleAudioTracks(t *testing.T) {
	requireFFmpegTools(t)
	tmp := t.TempDir()
	libRoot := filepath.Join(tmp, "library")
	videoPath := filepath.Join(libRoot, "multi_audio.mp4")

	makeFixtureMedia(t, videoPath,
		"-f", "lavfi", "-i", "color=c=blue:s=160x90:r=10:d=1",
		"-f", "lavfi", "-i", "sine=frequency=440:duration=1",
		"-f", "lavfi", "-i", "sine=frequency=880:duration=1",
		"-map", "0:v", "-map", "1:a", "-map", "2:a",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
	)

	app := NewTestApp(filepath.Join(tmp, "cache"))
	app.config.Folders = []string{libRoot}

	src, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}
	if src.AudioTracks != 2 {
		t.Errorf("expected 2 audio tracks, got %d", src.AudioTracks)
	}
}

func TestInspectEditSource_MissingVideoStream(t *testing.T) {
	requireFFmpegTools(t)
	tmp := t.TempDir()
	libRoot := filepath.Join(tmp, "library")
	audioOnlyPath := filepath.Join(libRoot, "audio_only.mp4")

	makeFixtureMedia(t, audioOnlyPath,
		"-f", "lavfi", "-i", "sine=frequency=440:duration=1",
		"-c:a", "aac", "-vn",
	)

	app := NewTestApp(filepath.Join(tmp, "cache"))
	app.config.Folders = []string{libRoot}

	if _, err := app.InspectEditSource(audioOnlyPath); err == nil {
		t.Fatal("expected error for audio-only file without video stream")
	}
}

func TestInspectEditSource_ChangedFileUpdatesRevision(t *testing.T) {
	requireFFmpegTools(t)
	tmp := t.TempDir()
	libRoot := filepath.Join(tmp, "library")
	videoPath := filepath.Join(libRoot, "changing.mp4")

	makeFixtureMedia(t, videoPath,
		"-f", "lavfi", "-i", "color=c=red:s=160x90:r=10:d=1",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-an",
	)

	app := NewTestApp(filepath.Join(tmp, "cache"))
	app.config.Folders = []string{libRoot}

	first, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("first InspectEditSource failed: %v", err)
	}

	// Ensure mtime differs even on coarse filesystems.
	makeFixtureMedia(t, videoPath,
		"-f", "lavfi", "-i", "color=c=green:s=160x90:r=10:d=2",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-an",
	)
	future := time.Now().Add(2 * time.Second)
	if err := os.Chtimes(videoPath, future, future); err != nil {
		t.Fatalf("chtimes failed: %v", err)
	}

	second, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("second InspectEditSource failed: %v", err)
	}
	if first.Revision == second.Revision {
		t.Fatalf("expected revision to change after file modification, stayed %s", first.Revision)
	}

	staleReq := EditRequest{
		Path:     second.Path,
		Revision: first.Revision,
		Mode:     "precise",
		Removed:  []EditRange{{StartMs: 0, EndMs: 500}},
	}
	if _, err := validateEditRequest(second, staleReq); err == nil {
		t.Fatal("expected validateEditRequest to reject stale revision after file change")
	}
}

func TestInspectEditSource_RejectsOutsideRootTempAndReservedDir(t *testing.T) {
	tmp := t.TempDir()
	libRoot := filepath.Join(tmp, "library")
	outsideDir := filepath.Join(tmp, "outside")
	reservedDir := filepath.Join(libRoot, ".amon-hen-edits")

	for _, d := range []string{libRoot, outsideDir, reservedDir} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", d, err)
		}
	}

	outsideFile := filepath.Join(outsideDir, "outside.mp4")
	tempFile := filepath.Join(libRoot, "recording.mp4.tmp")
	partFile := filepath.Join(libRoot, "recording.part")
	reservedFile := filepath.Join(reservedDir, "staged.mp4")
	for _, f := range []string{outsideFile, tempFile, partFile, reservedFile} {
		if err := os.WriteFile(f, []byte("stub"), 0o644); err != nil {
			t.Fatalf("write %s: %v", f, err)
		}
	}

	app := NewTestApp(filepath.Join(tmp, "cache"))
	app.config.Folders = []string{libRoot}

	cases := []struct {
		name string
		path string
	}{
		{"empty path", ""},
		{"missing file", filepath.Join(libRoot, "missing.mp4")},
		{"directory", libRoot},
		{"outside root", outsideFile},
		{"relative escape", filepath.Join(libRoot, "..", "outside", "outside.mp4")},
		{"tmp file", tempFile},
		{"part file", partFile},
		{"reserved edits dir", reservedFile},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := app.InspectEditSource(tc.path); err == nil {
				t.Errorf("expected error for %s (%q), got nil", tc.name, tc.path)
			}
		})
	}
}

func TestInspectEditSource_SeedsCacheAndAlwaysProbesDirectly(t *testing.T) {
	origProbe := editSourceProbeFn
	defer func() { editSourceProbeFn = origProbe }()

	var probes atomic.Int32
	editSourceProbeFn = func(path string) (int64, int, error) {
		probes.Add(1)
		return 5000, 1, nil
	}

	tmp := t.TempDir()
	libRoot := filepath.Join(tmp, "library")
	if err := os.MkdirAll(libRoot, 0o755); err != nil {
		t.Fatalf("mkdir library: %v", err)
	}
	videoPath := filepath.Join(libRoot, "probe_count.mp4")
	if err := os.WriteFile(videoPath, []byte("stub"), 0o644); err != nil {
		t.Fatalf("write stub: %v", err)
	}

	app := NewTestApp(filepath.Join(tmp, "cache"))
	app.config.Folders = []string{libRoot}

	first, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("first InspectEditSource failed: %v", err)
	}
	second, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("second InspectEditSource failed: %v", err)
	}
	if probes.Load() != 2 {
		t.Fatalf("expected repeated public InspectEditSource calls to probe directly (2), got %d", probes.Load())
	}
	if first.Revision != second.Revision {
		t.Fatalf("expected matching revisions, got %q vs %q", first.Revision, second.Revision)
	}

	// Seeded entry should serve analysis lookups without probing again.
	dur, tracks, err := app.analysisProbes.lookup(context.Background(), first.Revision, func() (int64, int, error) {
		probes.Add(1)
		return 9999, 2, nil
	})
	if err != nil {
		t.Fatalf("cache lookup failed: %v", err)
	}
	if dur != 5000 || tracks != 1 || probes.Load() != 2 {
		t.Fatalf("expected cache hit with 2 total probes, got dur=%d tracks=%d probes=%d", dur, tracks, probes.Load())
	}
}

func TestInspectEditSource_ChangedDuringProbeDoesNotSeedCache(t *testing.T) {
	origProbe := editSourceProbeFn
	defer func() { editSourceProbeFn = origProbe }()

	tmp := t.TempDir()
	libRoot := filepath.Join(tmp, "library")
	if err := os.MkdirAll(libRoot, 0o755); err != nil {
		t.Fatalf("mkdir library: %v", err)
	}
	videoPath := filepath.Join(libRoot, "mutating.mp4")
	if err := os.WriteFile(videoPath, []byte("initial"), 0o644); err != nil {
		t.Fatalf("write initial stub: %v", err)
	}

	editSourceProbeFn = func(path string) (int64, int, error) {
		if err := os.WriteFile(path, []byte("changed-content-longer"), 0o644); err != nil {
			return 0, 0, err
		}
		future := time.Now().Add(2 * time.Second)
		if err := os.Chtimes(path, future, future); err != nil {
			return 0, 0, err
		}
		return 5000, 1, nil
	}

	app := NewTestApp(filepath.Join(tmp, "cache"))
	app.config.Folders = []string{libRoot}

	src, err := app.InspectEditSource(videoPath)
	if err != nil {
		t.Fatalf("InspectEditSource failed: %v", err)
	}

	var missCalls atomic.Int32
	dur, _, err := app.analysisProbes.lookup(context.Background(), src.Revision, func() (int64, int, error) {
		missCalls.Add(1)
		return 1111, 0, nil
	})
	if err != nil {
		t.Fatalf("lookup failed: %v", err)
	}
	if missCalls.Load() != 1 || dur != 1111 {
		t.Fatalf("expected changed source not to seed cache (miss=1), got miss=%d dur=%d", missCalls.Load(), dur)
	}
}
