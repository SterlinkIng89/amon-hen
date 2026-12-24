package backend

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func testPauseCacheSource(revision string, durationMs int64) EditSource {
	return EditSource{
		Path:       filepath.Join("library", "sample.mp4"),
		Revision:   revision,
		DurationMs: durationMs,
	}
}

func TestPauseCacheRoundTripAndEmptyHit(t *testing.T) {
	dir := t.TempDir()
	src := testPauseCacheSource("rev-roundtrip", 600_000)

	want := []PauseCandidate{
		{
			ID:      formatPauseCandidateID(src.Revision, 60_000, 180_000),
			Reason:  editPauseReasonLowMotion,
			StartMs: 60_000,
			EndMs:   180_000,
		},
		{
			ID:      formatPauseCandidateID(src.Revision, 180_000, 320_000),
			Reason:  editPauseReasonLowMotion,
			StartMs: 180_000,
			EndMs:   320_000,
		},
	}

	if err := writePauseCache(context.Background(), dir, src, want); err != nil {
		t.Fatalf("writePauseCache positive failed: %v", err)
	}

	cachePath := editPauseCachePath(dir, src.Revision)
	if !strings.Contains(filepath.ToSlash(cachePath), "/edit_pauses/") {
		t.Fatalf("expected cache path under edit_pauses subdir, got %q", cachePath)
	}

	raw, err := os.ReadFile(cachePath)
	if err != nil {
		t.Fatalf("read written cache file: %v", err)
	}

	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatalf("unmarshal raw cache JSON: %v", err)
	}
	for _, key := range []string{"version", "revision", "durationMs", "analyzedAt", "items"} {
		if _, ok := decoded[key]; !ok {
			t.Fatalf("missing required key %q in cache JSON: %s", key, string(raw))
		}
	}
	if len(decoded) != 5 {
		t.Fatalf("unexpected extra keys in cache JSON (must not store review state): %v", decoded)
	}
	analyzedAt, _ := decoded["analyzedAt"].(string)
	parsedTime, err := time.Parse(time.RFC3339Nano, analyzedAt)
	if err != nil || parsedTime.Location() != time.UTC {
		t.Fatalf("expected valid UTC analyzedAt timestamp, got %q (err=%v)", analyzedAt, err)
	}

	entries, err := os.ReadDir(filepath.Dir(cachePath))
	if err != nil {
		t.Fatalf("readdir cache dir: %v", err)
	}
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".tmp") {
			t.Fatalf("found leftover temp file %q", e.Name())
		}
	}

	got, ok := readPauseCache(dir, src)
	if !ok {
		t.Fatalf("expected cache hit for valid positive entry")
	}
	if len(got) != len(want) {
		t.Fatalf("expected %d items, got %d: %+v", len(want), len(got), got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("item %d mismatch: want %+v, got %+v", i, want[i], got[i])
		}
	}

	// Valid empty list must also be a cache hit returning a non-nil empty slice.
	emptySrc := testPauseCacheSource("rev-empty", 180_000)
	if err := writePauseCache(context.Background(), dir, emptySrc, []PauseCandidate{}); err != nil {
		t.Fatalf("writePauseCache empty failed: %v", err)
	}
	gotEmpty, ok := readPauseCache(dir, emptySrc)
	if !ok {
		t.Fatalf("expected cache hit for valid empty entry")
	}
	if gotEmpty == nil || len(gotEmpty) != 0 {
		t.Fatalf("expected non-nil empty slice, got %#v", gotEmpty)
	}
}

func TestPauseCacheDisabledWhenDirEmpty(t *testing.T) {
	src := testPauseCacheSource("rev-disabled", 180_000)
	if err := writePauseCache(context.Background(), "", src, []PauseCandidate{}); err != nil {
		t.Fatalf("expected nil error when cache dir is empty, got %v", err)
	}
	if got, ok := readPauseCache("", src); ok || got != nil {
		t.Fatalf("expected miss when cache dir is empty, got ok=%v items=%#v", ok, got)
	}
}

func TestPauseCacheKeyIncludesRevisionAndDetectorParams(t *testing.T) {
	dir := t.TempDir()
	p1 := editPauseCachePath(dir, "rev-a")
	p2 := editPauseCachePath(dir, "rev-b")
	if p1 == p2 {
		t.Fatalf("expected distinct cache filenames for different revisions")
	}

	key1 := editPauseCacheKey("rev-a")
	if !strings.Contains(key1, editPauseReasonLowMotion) {
		t.Fatalf("expected cache key input to include reason")
	}
}

func TestEditPauseCacheKeyChangesWithVersion(t *testing.T) {
	rev := "rev-version"
	v1Key := strings.Join([]string{
		"v1",
		rev,
		"w=160",
		"h=90",
		"fps=1",
		"min=120000",
		"reason=low-motion",
		"adj=3",
		"ref=6",
		"px=18",
		"frac=0.03",
		"bmean=12",
		"bstd=8",
		"confirm=3",
	}, "|")
	got := editPauseCacheKey(rev)
	if got == v1Key {
		t.Fatalf("expected v2 cache key to differ from v1 key %q", v1Key)
	}
	if !strings.HasPrefix(got, "v5|") {
		t.Fatalf("expected cache key to start with v5|, got %q", got)
	}
	if !strings.Contains(got, "|fps=1/5|interval=5000|policy=first-per-window|") {
		t.Fatalf("expected cache key to include fps, interval, and policy params, got %q", got)
	}
	if !strings.Contains(got, "|kfgap=15000|mingap=5000|refine_interval=1000|refine_budget=0.1|refine_maxwin=32") {
		t.Fatalf("expected cache key to include kfgap, mingap, and refine params, got %q", got)
	}
	if !strings.Contains(got, "|reg_enabled=true|reg_cols=4|reg_rows=4|reg_still=14") {
		t.Fatalf("expected cache key to include regional policy params, got %q", got)
	}
	v2Key := strings.Join([]string{
		"v2",
		rev,
		"w=160",
		"h=90",
		"fps=1",
		"min=120000",
		"reason=low-motion",
		"adj=3",
		"ref=6",
		"px=18",
		"frac=0.03",
		"bmean=12",
		"bstd=8",
		"confirm=3",
		"kfgap=15000",
		"mingap=1000",
	}, "|")
	if got == v2Key {
		t.Fatalf("expected v3 cache key to differ from v2 key %q", v2Key)
	}
}

func TestPauseCacheRejectsMalformedAndInvalidEntries(t *testing.T) {
	src := testPauseCacheSource("rev-validate", 500_000)
	validItem := PauseCandidate{
		ID:      formatPauseCandidateID(src.Revision, 10_000, 140_000),
		Reason:  editPauseReasonLowMotion,
		StartMs: 10_000,
		EndMs:   140_000,
	}
	validItem2 := PauseCandidate{
		ID:      formatPauseCandidateID(src.Revision, 200_000, 350_000),
		Reason:  editPauseReasonLowMotion,
		StartMs: 200_000,
		EndMs:   350_000,
	}
	nowUTC := time.Now().UTC().Format(time.RFC3339Nano)

	mustMarshal := func(v any) []byte {
		t.Helper()
		b, err := json.Marshal(v)
		if err != nil {
			t.Fatalf("marshal fixture: %v", err)
		}
		return b
	}

	cases := []struct {
		name string
		data []byte
	}{
		{
			name: "invalid JSON",
			data: []byte("{not-json"),
		},
		{
			name: "trailing JSON",
			data: append(mustMarshal(pauseCacheEntry{
				Version:    editPauseCacheVersion,
				Revision:   src.Revision,
				DurationMs: src.DurationMs,
				AnalyzedAt: nowUTC,
				Items:      []PauseCandidate{},
			}), []byte(" {}")...),
		},
		{
			name: "unknown review state field",
			data: []byte(`{"version":1,"revision":"rev-validate","durationMs":500000,"analyzedAt":"` + nowUTC + `","items":[],"decisions":{}}`),
		},
		{
			name: "null items list",
			data: []byte(`{"version":1,"revision":"rev-validate","durationMs":500000,"analyzedAt":"` + nowUTC + `","items":null}`),
		},
		{
			name: "wrong version",
			data: mustMarshal(pauseCacheEntry{
				Version:    editPauseCacheVersion + 1,
				Revision:   src.Revision,
				DurationMs: src.DurationMs,
				AnalyzedAt: nowUTC,
				Items:      []PauseCandidate{validItem},
			}),
		},
		{
			name: "wrong revision",
			data: mustMarshal(pauseCacheEntry{
				Version:    editPauseCacheVersion,
				Revision:   "other-revision",
				DurationMs: src.DurationMs,
				AnalyzedAt: nowUTC,
				Items:      []PauseCandidate{validItem},
			}),
		},
		{
			name: "wrong durationMs",
			data: mustMarshal(pauseCacheEntry{
				Version:    editPauseCacheVersion,
				Revision:   src.Revision,
				DurationMs: src.DurationMs + 1,
				AnalyzedAt: nowUTC,
				Items:      []PauseCandidate{validItem},
			}),
		},
		{
			name: "invalid analyzedAt",
			data: mustMarshal(pauseCacheEntry{
				Version:    editPauseCacheVersion,
				Revision:   src.Revision,
				DurationMs: src.DurationMs,
				AnalyzedAt: "not-a-timestamp",
				Items:      []PauseCandidate{validItem},
			}),
		},
		{
			name: "bad deterministic ID",
			data: mustMarshal(pauseCacheEntry{
				Version:    editPauseCacheVersion,
				Revision:   src.Revision,
				DurationMs: src.DurationMs,
				AnalyzedAt: nowUTC,
				Items: []PauseCandidate{{
					ID:      "pause-wrong",
					Reason:  editPauseReasonLowMotion,
					StartMs: 10_000,
					EndMs:   140_000,
				}},
			}),
		},
		{
			name: "wrong reason",
			data: mustMarshal(pauseCacheEntry{
				Version:    editPauseCacheVersion,
				Revision:   src.Revision,
				DurationMs: src.DurationMs,
				AnalyzedAt: nowUTC,
				Items: []PauseCandidate{{
					ID:      validItem.ID,
					Reason:  "silence",
					StartMs: validItem.StartMs,
					EndMs:   validItem.EndMs,
				}},
			}),
		},
		{
			name: "out of bounds endMs",
			data: mustMarshal(pauseCacheEntry{
				Version:    editPauseCacheVersion,
				Revision:   src.Revision,
				DurationMs: src.DurationMs,
				AnalyzedAt: nowUTC,
				Items: []PauseCandidate{{
					ID:      formatPauseCandidateID(src.Revision, 10_000, src.DurationMs+1000),
					Reason:  editPauseReasonLowMotion,
					StartMs: 10_000,
					EndMs:   src.DurationMs + 1000,
				}},
			}),
		},
		{
			name: "negative startMs",
			data: mustMarshal(pauseCacheEntry{
				Version:    editPauseCacheVersion,
				Revision:   src.Revision,
				DurationMs: src.DurationMs,
				AnalyzedAt: nowUTC,
				Items: []PauseCandidate{{
					ID:      formatPauseCandidateID(src.Revision, -1000, 140_000),
					Reason:  editPauseReasonLowMotion,
					StartMs: -1000,
					EndMs:   140_000,
				}},
			}),
		},
		{
			name: "shorter than minimum length",
			data: mustMarshal(pauseCacheEntry{
				Version:    editPauseCacheVersion,
				Revision:   src.Revision,
				DurationMs: src.DurationMs,
				AnalyzedAt: nowUTC,
				Items: []PauseCandidate{{
					ID:      formatPauseCandidateID(src.Revision, 10_000, 10_000+editPauseMinDurationMs-1),
					Reason:  editPauseReasonLowMotion,
					StartMs: 10_000,
					EndMs:   10_000 + editPauseMinDurationMs - 1,
				}},
			}),
		},
		{
			name: "unordered intervals",
			data: mustMarshal(pauseCacheEntry{
				Version:    editPauseCacheVersion,
				Revision:   src.Revision,
				DurationMs: src.DurationMs,
				AnalyzedAt: nowUTC,
				Items:      []PauseCandidate{validItem2, validItem},
			}),
		},
		{
			name: "overlapping intervals",
			data: mustMarshal(pauseCacheEntry{
				Version:    editPauseCacheVersion,
				Revision:   src.Revision,
				DurationMs: src.DurationMs,
				AnalyzedAt: nowUTC,
				Items: []PauseCandidate{
					validItem,
					{
						ID:      formatPauseCandidateID(src.Revision, 130_000, 300_000),
						Reason:  editPauseReasonLowMotion,
						StartMs: 130_000,
						EndMs:   300_000,
					},
				},
			}),
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			path := editPauseCachePath(dir, src.Revision)
			if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
				t.Fatalf("mkdir cache dir: %v", err)
			}
			if err := os.WriteFile(path, tc.data, 0o644); err != nil {
				t.Fatalf("write fixture: %v", err)
			}
			if got, ok := readPauseCache(dir, src); ok || got != nil {
				t.Fatalf("expected miss for %s, got ok=%v items=%+v", tc.name, ok, got)
			}
		})
	}
}

func TestPauseCacheRejectsOversizedFile(t *testing.T) {
	dir := t.TempDir()
	src := testPauseCacheSource("rev-huge", 500_000)
	path := editPauseCachePath(dir, src.Revision)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir cache dir: %v", err)
	}
	oversized := make([]byte, editPauseCacheMaxBytes+1)
	if err := os.WriteFile(path, oversized, 0o644); err != nil {
		t.Fatalf("write oversized fixture: %v", err)
	}
	if got, ok := readPauseCache(dir, src); ok || got != nil {
		t.Fatalf("expected miss for oversized cache file, got ok=%v", ok)
	}
}

func TestPauseCacheWriteRejectsCanceledAndNilItems(t *testing.T) {
	dir := t.TempDir()
	src := testPauseCacheSource("rev-cancel-write", 200_000)

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := writePauseCache(ctx, dir, src, []PauseCandidate{}); err == nil {
		t.Fatalf("expected error on canceled context")
	}
	if _, ok := readPauseCache(dir, src); ok {
		t.Fatalf("canceled write must not publish cache entry")
	}

	if err := writePauseCache(context.Background(), dir, src, nil); err == nil {
		t.Fatalf("expected error when writing nil items slice")
	}
}
