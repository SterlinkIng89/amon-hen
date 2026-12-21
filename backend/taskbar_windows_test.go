//go:build windows

package backend

import (
	"errors"
	"testing"
)

type fakeTaskbarCall struct {
	kind      string
	state     uint32
	completed uint64
	total     uint64
}

type fakeTaskbarSink struct {
	calls    []fakeTaskbarCall
	closed   bool
	stateErr error
	valueErr error
}

func (f *fakeTaskbarSink) SetProgressState(state uint32) error {
	f.calls = append(f.calls, fakeTaskbarCall{kind: "state", state: state})
	return f.stateErr
}

func (f *fakeTaskbarSink) SetProgressValue(completed, total uint64) error {
	f.calls = append(f.calls, fakeTaskbarCall{kind: "value", completed: completed, total: total})
	return f.valueErr
}

func (f *fakeTaskbarSink) Close() {
	f.closed = true
	f.calls = append(f.calls, fakeTaskbarCall{kind: "close"})
}

func TestTaskbarControllerProgressAndClear(t *testing.T) {
	sink := &fakeTaskbarSink{}
	ctrl := newTaskbarController(func() taskbarSink { return sink })

	ctrl.apply(-1)
	ctrl.apply(-1)
	if len(sink.calls) != 1 || sink.calls[0].kind != "state" || sink.calls[0].state != tbpNoProgress {
		t.Fatalf("expected single clear call, got %+v", sink.calls)
	}

	sink.calls = nil
	ctrl.apply(0)
	if len(sink.calls) != 2 ||
		sink.calls[0].state != tbpNormal ||
		sink.calls[1].kind != "value" || sink.calls[1].completed != 0 || sink.calls[1].total != 100 {
		t.Fatalf("expected normal state and value 0/100, got %+v", sink.calls)
	}

	sink.calls = nil
	ctrl.apply(50)
	if len(sink.calls) != 1 || sink.calls[0].kind != "value" || sink.calls[0].completed != 50 {
		t.Fatalf("expected single value update 50, got %+v", sink.calls)
	}

	sink.calls = nil
	ctrl.apply(50)
	if len(sink.calls) != 0 {
		t.Fatalf("expected duplicate update to coalesce, got %+v", sink.calls)
	}

	sink.calls = nil
	ctrl.apply(100)
	ctrl.apply(250)
	if len(sink.calls) != 1 || sink.calls[0].kind != "value" || sink.calls[0].completed != 100 {
		t.Fatalf("expected clamped value 100 and coalesced high value, got %+v", sink.calls)
	}

	sink.calls = nil
	ctrl.apply(-1)
	ctrl.apply(-1)
	if len(sink.calls) != 1 || sink.calls[0].kind != "state" || sink.calls[0].state != tbpNoProgress {
		t.Fatalf("expected single clear after active progress, got %+v", sink.calls)
	}
}

func TestTaskbarControllerMissingWindowAndShutdown(t *testing.T) {
	attempts := 0
	var created *fakeTaskbarSink
	ctrl := newTaskbarController(func() taskbarSink {
		attempts++
		if attempts == 1 {
			return nil
		}
		created = &fakeTaskbarSink{}
		return created
	})

	ctrl.apply(25)
	if attempts != 1 {
		t.Fatalf("expected 1 sink creation attempt, got %d", attempts)
	}

	ctrl.apply(25)
	if attempts != 2 || created == nil {
		t.Fatalf("expected retry after missing window, got attempts=%d created=%v", attempts, created)
	}
	if len(created.calls) != 2 || created.calls[0].state != tbpNormal || created.calls[1].completed != 25 {
		t.Fatalf("expected progress 25 applied after window appears, got %+v", created.calls)
	}

	ctrl.close()
	if !created.closed {
		t.Fatalf("expected sink to be closed on shutdown")
	}
	if len(created.calls) != 4 || created.calls[2].state != tbpNoProgress || created.calls[3].kind != "close" {
		t.Fatalf("expected clear then close on shutdown, got %+v", created.calls)
	}

	before := len(created.calls)
	ctrl.apply(75)
	ctrl.close()
	if len(created.calls) != before {
		t.Fatalf("expected no calls after shutdown, got %+v", created.calls[before:])
	}
}

func TestTaskbarControllerResetsSinkOnError(t *testing.T) {
	first := &fakeTaskbarSink{valueErr: errors.New("window lost")}
	second := &fakeTaskbarSink{}
	calls := 0
	ctrl := newTaskbarController(func() taskbarSink {
		calls++
		if calls == 1 {
			return first
		}
		return second
	})

	ctrl.apply(40)
	if !first.closed {
		t.Fatalf("expected failed sink to be closed and reset")
	}

	ctrl.apply(40)
	if len(second.calls) != 2 || second.calls[0].state != tbpNormal || second.calls[1].completed != 40 {
		t.Fatalf("expected retry on new sink after error, got %+v", second.calls)
	}
}

func TestNormalizeTaskbarProgress(t *testing.T) {
	cases := []struct {
		in   int
		want taskbarProgressState
	}{
		{in: -100, want: taskbarProgressState{active: false, percent: 0}},
		{in: -1, want: taskbarProgressState{active: false, percent: 0}},
		{in: 0, want: taskbarProgressState{active: true, percent: 0}},
		{in: 50, want: taskbarProgressState{active: true, percent: 50}},
		{in: 100, want: taskbarProgressState{active: true, percent: 100}},
		{in: 101, want: taskbarProgressState{active: true, percent: 100}},
		{in: 9999, want: taskbarProgressState{active: true, percent: 100}},
	}
	for _, tc := range cases {
		if got := normalizeTaskbarProgress(tc.in); got != tc.want {
			t.Errorf("normalizeTaskbarProgress(%d) = %+v, want %+v", tc.in, got, tc.want)
		}
	}
}
