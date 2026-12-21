package backend

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestEditConflict_ExportSingleVideoBlockedByActiveEdit(t *testing.T) {
	app, dir := newEditGuardTestApp(t)
	srcA := createDisposableVideo(t, dir, "export_srcA.mp4", "alpha")
	srcB := createDisposableVideo(t, dir, "export_srcB.mp4", "beta")
	outDir := filepath.Join(dir, "exports")
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		t.Fatalf("MkdirAll failed: %v", err)
	}

	relEdit, err := app.acquireEdit(srcA)
	if err != nil {
		t.Fatalf("acquireEdit failed: %v", err)
	}
	defer relEdit()

	_, _, err = app.exportSingleVideo(ExportItem{SourcePath: srcA, TargetTitle: "Blocked"}, outDir, false, false)
	if err == nil {
		t.Fatal("expected exportSingleVideo(srcA) to fail while edit lease is held")
	}
	if !strings.Contains(strings.ToLower(err.Error()), "edited") {
		t.Fatalf("expected edit conflict error, got: %v", err)
	}

	// Different file remains exportable while srcA is being edited.
	destB, _, err := app.exportSingleVideo(ExportItem{SourcePath: srcB, TargetTitle: "Allowed"}, outDir, false, false)
	if err != nil {
		t.Fatalf("expected exportSingleVideo(srcB) to succeed: %v", err)
	}
	if _, statErr := os.Stat(destB); statErr != nil {
		t.Fatalf("expected exported file %s to exist: %v", destB, statErr)
	}
}

func TestEditConflict_ExportSingleVideoReleasesMediaUse(t *testing.T) {
	app, dir := newEditGuardTestApp(t)
	srcA := createDisposableVideo(t, dir, "export_release.mp4", "bytes")
	outDir := filepath.Join(dir, "exports_rel")
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		t.Fatalf("MkdirAll failed: %v", err)
	}

	// Failure path (missing file) must not leak lease.
	missing := filepath.Join(dir, "missing.mp4")
	if _, _, err := app.exportSingleVideo(ExportItem{SourcePath: missing, TargetTitle: "Missing"}, outDir, false, false); err == nil {
		t.Fatal("expected missing file export to fail")
	}
	if rel, err := app.acquireEdit(missing); err != nil {
		t.Fatalf("expected acquireEdit(missing) to succeed after failed export: %v", err)
	} else {
		rel()
	}

	// Success path must release lease so acquireEdit succeeds immediately afterward.
	if _, _, err := app.exportSingleVideo(ExportItem{SourcePath: srcA, TargetTitle: "Good"}, outDir, false, false); err != nil {
		t.Fatalf("exportSingleVideo failed: %v", err)
	}
	if rel, err := app.acquireEdit(srcA); err != nil {
		t.Fatalf("expected acquireEdit(srcA) to succeed after export completed: %v", err)
	} else {
		rel()
	}
}
