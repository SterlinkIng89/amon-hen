package backend

import (
	"context"
)

func (q *analysisQueue) join(
	ctx context.Context,
	key string,
	report func(int),
	run func(context.Context, func(int)) (analysisProducts, error),
) (analysisProducts, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return analysisProducts{}, err
	}
	if run == nil {
		return analysisProducts{}, nil
	}
	if q == nil {
		return run(ctx, report)
	}

	f := &q.flights

	var (
		entry      *analysisFlight
		sub        *analysisFlightSubscriber
		startChild bool
		childCtx   context.Context
		childCanc  context.CancelFunc
	)

	for {
		if err := ctx.Err(); err != nil {
			return analysisProducts{}, err
		}

		f.mu.Lock()
		if f.shuttingDown {
			f.mu.Unlock()
			return analysisProducts{}, errAnalysisQueueStopped
		}
		if retiringDone, ok := f.retiring[key]; ok {
			f.mu.Unlock()
			select {
			case <-retiringDone:
				continue
			case <-ctx.Done():
				return analysisProducts{}, ctx.Err()
			}
		}

		f.nextID++
		subID := f.nextID
		sub = &analysisFlightSubscriber{
			id:     subID,
			report: report,
		}

		if existing, ok := f.entries[key]; ok {
			existing.subscribers[subID] = sub
			entry = existing
			startChild = false
			f.mu.Unlock()
			break
		}

		if f.entries == nil {
			f.entries = make(map[string]*analysisFlight)
		}
		if f.retiring == nil {
			f.retiring = make(map[string]chan struct{})
		}
		childCtx, childCanc = context.WithCancel(context.Background())
		entry = &analysisFlight{
			key:         key,
			cancel:      childCanc,
			done:        make(chan struct{}),
			subscribers: map[uint64]*analysisFlightSubscriber{subID: sub},
		}
		f.entries[key] = entry
		startChild = true
		f.mu.Unlock()
		break
	}

	if startChild {
		broadcast := func(pct int) {
			f.mu.Lock()
			subs := make([]*analysisFlightSubscriber, 0, len(entry.subscribers))
			for _, s := range entry.subscribers {
				subs = append(subs, s)
			}
			f.mu.Unlock()

			for _, s := range subs {
				if s.report == nil {
					continue
				}
				s.mu.Lock()
				if !s.canceled {
					s.report(pct)
				}
				s.mu.Unlock()
			}
		}

		go func() {
			defer func() {
				childCanc()
				f.mu.Lock()
				if f.entries[key] == entry {
					delete(f.entries, key)
				}
				if f.retiring[key] == entry.done {
					delete(f.retiring, key)
				}
				f.mu.Unlock()
				close(entry.done)
			}()

			res, err := run(childCtx, broadcast)
			entry.result = res
			entry.err = err
		}()
	}

	select {
	case <-entry.done:
		// Guard against a subscriber returning a result after its own context was canceled.
		if err := ctx.Err(); err != nil {
			sub.mu.Lock()
			sub.canceled = true
			sub.mu.Unlock()
			return analysisProducts{}, err
		}
		sub.mu.Lock()
		sub.canceled = true
		sub.mu.Unlock()
		return entry.result, entry.err
	case <-ctx.Done():
		sub.mu.Lock()
		sub.canceled = true
		sub.mu.Unlock()

		var cancelChild context.CancelFunc
		f.mu.Lock()
		delete(entry.subscribers, sub.id)
		if f.entries[key] == entry && len(entry.subscribers) == 0 {
			delete(f.entries, key)
			if f.retiring == nil {
				f.retiring = make(map[string]chan struct{})
			}
			f.retiring[key] = entry.done
			cancelChild = entry.cancel
		}
		f.mu.Unlock()

		if cancelChild != nil {
			cancelChild()
		}
		return analysisProducts{}, ctx.Err()
	}
}
