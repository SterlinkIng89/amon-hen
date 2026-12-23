package backend

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
)

type editPathLease struct {
	writers int
	readers int
}

// editGuardKey returns the canonical display path and a platform-normalized map key
// (lowercase on Windows) so case-equivalent paths and symlinks contend on one lease.
func editGuardKey(path string) (canonPath string, key string, err error) {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return "", "", fmt.Errorf("media path is required")
	}

	resolved, resolveErr := canonicalizePath(trimmed)
	if resolveErr == nil {
		canonPath = resolved
	} else {
		canonPath = normalizePath(trimmed)
	}

	clean := filepath.Clean(canonPath)
	if runtime.GOOS == "windows" {
		clean = strings.ToLower(clean)
	}
	return canonPath, clean, nil
}

func (a *App) uploadGuardError(canonPath, key string) error {
	base := filepath.Base(canonPath)

	// Copy keys before resolving symlinks so filesystem I/O never runs under uploadsMu.
	a.uploadsMu.Lock()
	uploadPaths := make([]string, 0, len(a.uploads))
	for uploadPath := range a.uploads {
		uploadPaths = append(uploadPaths, uploadPath)
	}
	a.uploadsMu.Unlock()

	for _, uploadPath := range uploadPaths {
		_, uploadKey, err := editGuardKey(uploadPath)
		if err == nil && uploadKey == key {
			return fmt.Errorf("cannot edit %s while a YouTube upload is active; wait for it to finish or cancel it first", base)
		}
	}

	if a.db == nil || a.db.conn == nil {
		return fmt.Errorf("cannot edit %s because upload session verification is unavailable", base)
	}
	sessions, err := a.db.ListUploadSessions()
	if err != nil {
		return fmt.Errorf("cannot edit %s because upload session verification failed: %w", base, err)
	}

	for _, s := range sessions {
		_, sessionKey, keyErr := editGuardKey(s.VideoPath)
		if keyErr != nil || sessionKey != key {
			continue
		}
		if strings.EqualFold(s.Status, "interrupted") {
			return fmt.Errorf("cannot edit or restore %s while an interrupted YouTube upload session exists; resume or discard the upload session first", base)
		}
		return fmt.Errorf("cannot edit or restore %s while a YouTube upload session is active (%s); wait for it to finish or cancel it first", base, s.Status)
	}

	return nil
}

func (a *App) leaseReleaser(key string, writer bool) func() {
	var once sync.Once
	return func() {
		once.Do(func() {
			a.editGuardMu.Lock()
			if cur := a.editGuardLeases[key]; cur != nil {
				if writer {
					cur.writers--
				} else {
					cur.readers--
				}
				if cur.writers <= 0 && cur.readers <= 0 {
					delete(a.editGuardLeases, key)
				}
			}
			a.editGuardMu.Unlock()
		})
	}
}

func (a *App) acquireExclusiveKey(canonPath, key string) (func(), error) {
	a.editGuardMu.Lock()
	if a.editGuardLeases == nil {
		a.editGuardLeases = make(map[string]*editPathLease)
	}
	lease := a.editGuardLeases[key]
	if lease != nil && (lease.writers > 0 || lease.readers > 0) {
		writers := lease.writers
		a.editGuardMu.Unlock()
		if writers > 0 {
			return nil, fmt.Errorf("another edit, restore, or delete is already in progress for %s", filepath.Base(canonPath))
		}
		return nil, fmt.Errorf("%s is currently in use by an active upload, export, or backup", filepath.Base(canonPath))
	}
	a.editGuardLeases[key] = &editPathLease{writers: 1}
	a.editGuardMu.Unlock()

	return a.leaseReleaser(key, true), nil
}

// acquireEdit acquires an exclusive nonblocking writer lease for an edit or restore
// operation on path. It refuses active or interrupted persisted upload sessions,
// unavailable session verification, and concurrent same-path leases.
// The returned release function is idempotent.
func (a *App) acquireEdit(path string) (func(), error) {
	canonPath, key, err := editGuardKey(path)
	if err != nil {
		return nil, err
	}

	if recErr := a.editRecoveryError(canonPath); recErr != nil {
		return nil, recErr
	}

	if err := a.uploadGuardError(canonPath, key); err != nil {
		return nil, err
	}

	release, err := a.acquireExclusiveKey(canonPath, key)
	if err != nil {
		return nil, err
	}

	// Recheck after acquiring the writer lease to close the TOCTOU window where an
	// upload registered or persisted between the initial check and lease acquisition.
	// editGuardMu is not held during this I/O check.
	if err := a.uploadGuardError(canonPath, key); err != nil {
		release()
		return nil, err
	}

	return release, nil
}

// acquireMediaUse acquires a shared nonblocking reader lease for upload, export, or
// backup operations on path. Multiple shared readers may run concurrently on the same
// path, but any active exclusive edit/restore/delete lease causes immediate rejection.
// The returned release function is idempotent.
func (a *App) acquireMediaUse(path string) (func(), error) {
	canonPath, key, err := editGuardKey(path)
	if err != nil {
		return nil, err
	}

	a.editGuardMu.Lock()
	if a.editGuardLeases == nil {
		a.editGuardLeases = make(map[string]*editPathLease)
	}
	lease := a.editGuardLeases[key]
	if lease != nil && lease.writers > 0 {
		a.editGuardMu.Unlock()
		return nil, fmt.Errorf("%s is currently being edited, restored, or deleted", filepath.Base(canonPath))
	}
	if lease == nil {
		lease = &editPathLease{}
		a.editGuardLeases[key] = lease
	}
	lease.readers++
	a.editGuardMu.Unlock()

	return a.leaseReleaser(key, false), nil
}

// acquireExclusiveBatch acquires exclusive nonblocking leases for every unique path
// in canonical sorted order. If any path is busy, all acquired leases are released
// before returning an error.
func (a *App) acquireExclusiveBatch(paths []string) (func(), error) {
	type target struct {
		canonPath string
		key       string
	}
	seen := make(map[string]target, len(paths))
	for _, p := range paths {
		canonPath, key, err := editGuardKey(p)
		if err != nil {
			return nil, err
		}
		if _, exists := seen[key]; !exists {
			seen[key] = target{canonPath: canonPath, key: key}
		}
	}

	targets := make([]target, 0, len(seen))
	for _, t := range seen {
		targets = append(targets, t)
	}
	sort.Slice(targets, func(i, j int) bool {
		return targets[i].key < targets[j].key
	})

	releases := make([]func(), 0, len(targets))
	releaseAll := func() {
		for i := len(releases) - 1; i >= 0; i-- {
			releases[i]()
		}
	}

	for _, t := range targets {
		rel, err := a.acquireExclusiveKey(t.canonPath, t.key)
		if err != nil {
			releaseAll()
			return nil, err
		}
		releases = append(releases, rel)
	}

	var once sync.Once
	return func() {
		once.Do(releaseAll)
	}, nil
}

// verifyEditRevision confirms that path still matches expectedRevision immediately
// before promoting staged bytes over the primary recording.
func (a *App) verifyEditRevision(path, expectedRevision string) error {
	if strings.TrimSpace(expectedRevision) == "" {
		return fmt.Errorf("expected revision is required before promotion")
	}
	canonPath, _, err := editGuardKey(path)
	if err != nil {
		return err
	}
	info, err := os.Stat(canonPath)
	if err != nil {
		return fmt.Errorf("failed to re-stat %s before promotion: %w", filepath.Base(canonPath), err)
	}
	current := editSourceRevision(canonPath, info.Size(), info.ModTime().UnixNano())
	if current != expectedRevision {
		return fmt.Errorf("source file %s changed concurrently; reload before saving", filepath.Base(canonPath))
	}
	return nil
}
