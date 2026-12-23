package backend

import (
	"context"
	"sync"
)

const maxAnalysisProbeEntries = 128

type analysisProbeEntry struct {
	durationMs  int64
	audioTracks int
}

type analysisProbeCall struct {
	done        chan struct{}
	durationMs  int64
	audioTracks int
	err         error
}

// analysisProbeCache stores validated source duration and audio-track counts
// keyed by edit source revision. Zero-value safe; never holds mu across I/O.
type analysisProbeCache struct {
	mu       sync.Mutex
	entries  map[string]analysisProbeEntry
	order    []string
	inflight map[string]*analysisProbeCall
}

func (c *analysisProbeCache) lookup(ctx context.Context, revision string, probe func() (int64, int, error)) (int64, int, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return 0, 0, err
	}

	c.mu.Lock()
	if entry, ok := c.entries[revision]; ok {
		c.mu.Unlock()
		return entry.durationMs, entry.audioTracks, nil
	}
	if call, ok := c.inflight[revision]; ok {
		c.mu.Unlock()
		select {
		case <-call.done:
			return call.durationMs, call.audioTracks, call.err
		case <-ctx.Done():
			return 0, 0, ctx.Err()
		}
	}

	call := &analysisProbeCall{done: make(chan struct{})}
	if c.inflight == nil {
		c.inflight = make(map[string]*analysisProbeCall)
	}
	c.inflight[revision] = call
	c.mu.Unlock()

	go func() {
		dur, tracks, err := probe()
		call.durationMs = dur
		call.audioTracks = tracks
		call.err = err

		c.mu.Lock()
		delete(c.inflight, revision)
		if err == nil && dur > 0 {
			c.storeLocked(revision, analysisProbeEntry{
				durationMs:  dur,
				audioTracks: tracks,
			})
		}
		c.mu.Unlock()
		close(call.done)
	}()

	select {
	case <-call.done:
		return call.durationMs, call.audioTracks, call.err
	case <-ctx.Done():
		return 0, 0, ctx.Err()
	}
}

func (c *analysisProbeCache) remember(src EditSource) {
	if src.Revision == "" || src.DurationMs <= 0 {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.storeLocked(src.Revision, analysisProbeEntry{
		durationMs:  src.DurationMs,
		audioTracks: src.AudioTracks,
	})
}

func (c *analysisProbeCache) evict(revision string) {
	if revision == "" {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, ok := c.entries[revision]; !ok {
		return
	}
	delete(c.entries, revision)
	for i, k := range c.order {
		if k == revision {
			c.order = append(c.order[:i], c.order[i+1:]...)
			break
		}
	}
}

func (c *analysisProbeCache) storeLocked(revision string, entry analysisProbeEntry) {
	if revision == "" {
		return
	}
	if c.entries == nil {
		c.entries = make(map[string]analysisProbeEntry, maxAnalysisProbeEntries)
	}
	if _, exists := c.entries[revision]; exists {
		c.entries[revision] = entry
		return
	}
	for len(c.entries) >= maxAnalysisProbeEntries && len(c.order) > 0 {
		oldest := c.order[0]
		c.order = c.order[1:]
		delete(c.entries, oldest)
	}
	c.entries[revision] = entry
	c.order = append(c.order, revision)
}
