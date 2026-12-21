//go:build windows

package backend

import (
	"os"
	"runtime"
	"sync"
	"syscall"
	"unsafe"
)

const (
	tbpNoProgress uint32 = 0x0
	tbpNormal     uint32 = 0x2

	coinitApartmentThreaded = 0x2
	clsctxInprocServer      = 0x1
	sOK                     = 0x0
	sFalse                  = 0x1
	rpcEChangedMode         = 0x80010106

	gwOwner        = 4
	gwlExStyle     = -20
	wsExToolWindow = 0x00000080
)

var (
	ole32DLL  = syscall.NewLazyDLL("ole32.dll")
	user32DLL = syscall.NewLazyDLL("user32.dll")

	procCoInitializeEx   = ole32DLL.NewProc("CoInitializeEx")
	procCoUninitialize   = ole32DLL.NewProc("CoUninitialize")
	procCoCreateInstance = ole32DLL.NewProc("CoCreateInstance")

	procEnumWindows              = user32DLL.NewProc("EnumWindows")
	procGetWindowThreadProcessId = user32DLL.NewProc("GetWindowThreadProcessId")
	procIsWindow                 = user32DLL.NewProc("IsWindow")
	procIsWindowVisible          = user32DLL.NewProc("IsWindowVisible")
	procGetWindow                = user32DLL.NewProc("GetWindow")
	procGetWindowLongPtrW        = user32DLL.NewProc("GetWindowLongPtrW")
	procGetWindowTextLengthW     = user32DLL.NewProc("GetWindowTextLengthW")
	procGetWindowTextW           = user32DLL.NewProc("GetWindowTextW")
)

type comGUID struct {
	Data1 uint32
	Data2 uint16
	Data3 uint16
	Data4 [8]byte
}

var (
	clsidTaskbarList = comGUID{
		Data1: 0x56FDF344,
		Data2: 0xFD6D,
		Data3: 0x11D0,
		Data4: [8]byte{0x95, 0x8A, 0x00, 0x60, 0x97, 0xC9, 0xA0, 0x90},
	}
	iidITaskbarList3 = comGUID{
		Data1: 0xEA1AFB91,
		Data2: 0x9E28,
		Data3: 0x4B86,
		Data4: [8]byte{0x90, 0xE9, 0x9E, 0x9F, 0x8A, 0x5E, 0xEF, 0xAF},
	}
)

type iTaskbarList3Vtbl struct {
	QueryInterface       uintptr
	AddRef               uintptr
	Release              uintptr
	HrInit               uintptr
	AddTab               uintptr
	DeleteTab            uintptr
	ActivateTab          uintptr
	SetActiveAlt         uintptr
	MarkFullscreenWindow uintptr
	SetProgressValue     uintptr
	SetProgressState     uintptr
}

type iTaskbarList3 struct {
	vtbl *iTaskbarList3Vtbl
}

type taskbarProgressState struct {
	active  bool
	percent int
}

func normalizeTaskbarProgress(percent int) taskbarProgressState {
	if percent < 0 {
		return taskbarProgressState{active: false, percent: 0}
	}
	if percent > 100 {
		return taskbarProgressState{active: true, percent: 100}
	}
	return taskbarProgressState{active: true, percent: percent}
}

type taskbarSink interface {
	SetProgressValue(completed, total uint64) error
	SetProgressState(state uint32) error
	Close()
}

type taskbarController struct {
	newSink func() taskbarSink
	sink    taskbarSink
	hasLast bool
	last    taskbarProgressState
	closed  bool
}

func newTaskbarController(factory func() taskbarSink) *taskbarController {
	return &taskbarController{newSink: factory}
}

func (c *taskbarController) apply(rawPercent int) {
	if c.closed {
		return
	}
	state := normalizeTaskbarProgress(rawPercent)
	if c.hasLast && c.last == state {
		return
	}

	if c.sink == nil {
		if c.newSink == nil {
			return
		}
		c.sink = c.newSink()
		if c.sink == nil {
			return
		}
	}

	if !state.active {
		if err := c.sink.SetProgressState(tbpNoProgress); err != nil {
			c.resetSink()
			return
		}
		c.last = state
		c.hasLast = true
		return
	}

	if !c.hasLast || !c.last.active {
		if err := c.sink.SetProgressState(tbpNormal); err != nil {
			c.resetSink()
			return
		}
	}
	if err := c.sink.SetProgressValue(uint64(state.percent), 100); err != nil {
		c.resetSink()
		return
	}
	c.last = state
	c.hasLast = true
}

func (c *taskbarController) close() {
	if c.closed {
		return
	}
	c.closed = true
	if c.sink != nil {
		if c.hasLast && c.last.active {
			_ = c.sink.SetProgressState(tbpNoProgress)
		}
		c.sink.Close()
		c.sink = nil
	}
	c.hasLast = false
}

func (c *taskbarController) resetSink() {
	if c.sink != nil {
		c.sink.Close()
		c.sink = nil
	}
	c.hasLast = false
}

type winTaskbarSink struct {
	obj  *iTaskbarList3
	hwnd uintptr
}

func newWinTaskbarSink(hwnd uintptr) taskbarSink {
	if hwnd == 0 {
		return nil
	}
	var obj *iTaskbarList3
	hr, _, _ := procCoCreateInstance.Call(
		uintptr(unsafe.Pointer(&clsidTaskbarList)),
		0,
		clsctxInprocServer,
		uintptr(unsafe.Pointer(&iidITaskbarList3)),
		uintptr(unsafe.Pointer(&obj)),
	)
	if int32(hr) < 0 || obj == nil || obj.vtbl == nil {
		return nil
	}
	hr, _, _ = syscall.SyscallN(obj.vtbl.HrInit, uintptr(unsafe.Pointer(obj)))
	if int32(hr) < 0 {
		syscall.SyscallN(obj.vtbl.Release, uintptr(unsafe.Pointer(obj)))
		return nil
	}
	return &winTaskbarSink{obj: obj, hwnd: hwnd}
}

func (s *winTaskbarSink) ensureWindow() bool {
	if s.hwnd != 0 {
		valid, _, _ := procIsWindow.Call(s.hwnd)
		if valid != 0 {
			return true
		}
	}
	s.hwnd = findMainWindowHWND()
	return s.hwnd != 0
}

func (s *winTaskbarSink) SetProgressValue(completed, total uint64) error {
	if s.obj == nil || !s.ensureWindow() {
		return syscall.EINVAL
	}
	hr, _, _ := syscall.SyscallN(
		s.obj.vtbl.SetProgressValue,
		uintptr(unsafe.Pointer(s.obj)),
		s.hwnd,
		uintptr(completed),
		uintptr(total),
	)
	if int32(hr) < 0 {
		return syscall.Errno(hr)
	}
	return nil
}

func (s *winTaskbarSink) SetProgressState(state uint32) error {
	if s.obj == nil || !s.ensureWindow() {
		return syscall.EINVAL
	}
	hr, _, _ := syscall.SyscallN(
		s.obj.vtbl.SetProgressState,
		uintptr(unsafe.Pointer(s.obj)),
		s.hwnd,
		uintptr(state),
	)
	if int32(hr) < 0 {
		return syscall.Errno(hr)
	}
	return nil
}

func (s *winTaskbarSink) Close() {
	if s.obj != nil {
		syscall.SyscallN(s.obj.vtbl.Release, uintptr(unsafe.Pointer(s.obj)))
		s.obj = nil
	}
	s.hwnd = 0
}

type windowSearch struct {
	pid       uint32
	title     string
	bestHWND  uintptr
	bestScore int
}

var (
	enumWindowsCallbackOnce sync.Once
	enumWindowsCallback     uintptr
)

func getEnumWindowsCallback() uintptr {
	enumWindowsCallbackOnce.Do(func() {
		enumWindowsCallback = syscall.NewCallback(func(hwnd uintptr, lParam uintptr) uintptr {
			s := (*windowSearch)(unsafe.Pointer(lParam))
			var pid uint32
			procGetWindowThreadProcessId.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
			if pid != s.pid {
				return 1
			}

			score := 0
			if title := windowText(hwnd); title != "" && title == s.title {
				score += 8
			}
			if owner, _, _ := procGetWindow.Call(hwnd, gwOwner); owner == 0 {
				score += 4
			}
			idx := int32(gwlExStyle)
			if exStyle, _, _ := procGetWindowLongPtrW.Call(hwnd, uintptr(idx)); exStyle&wsExToolWindow == 0 {
				score += 2
			}
			if visible, _, _ := procIsWindowVisible.Call(hwnd); visible != 0 {
				score += 1
			}
			if score > s.bestScore {
				s.bestScore = score
				s.bestHWND = hwnd
			}
			return 1
		})
	})
	return enumWindowsCallback
}

func findMainWindowHWND() uintptr {
	search := &windowSearch{
		pid:   uint32(os.Getpid()),
		title: WindowTitle(),
	}
	procEnumWindows.Call(getEnumWindowsCallback(), uintptr(unsafe.Pointer(search)))
	return search.bestHWND
}

func windowText(hwnd uintptr) string {
	length, _, _ := procGetWindowTextLengthW.Call(hwnd)
	if length == 0 {
		return ""
	}
	buf := make([]uint16, length+1)
	procGetWindowTextW.Call(hwnd, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	return syscall.UTF16ToString(buf)
}

type taskbarWorker struct {
	mu         sync.Mutex
	started    bool
	closing    bool
	hasPending bool
	pending    int
	wake       chan struct{}
	done       chan struct{}
}

var defaultTaskbarWorker = &taskbarWorker{
	wake: make(chan struct{}, 1),
}

func (w *taskbarWorker) set(percent int) {
	w.mu.Lock()
	if w.closing {
		w.mu.Unlock()
		return
	}
	w.pending = percent
	w.hasPending = true
	if !w.started {
		w.started = true
		w.done = make(chan struct{})
		done := w.done
		go w.run(done)
	}
	w.mu.Unlock()

	select {
	case w.wake <- struct{}{}:
	default:
	}
}

func (w *taskbarWorker) close() {
	w.mu.Lock()
	if w.closing {
		done := w.done
		w.mu.Unlock()
		if done != nil {
			<-done
		}
		return
	}
	w.closing = true
	started := w.started
	done := w.done
	w.mu.Unlock()

	if !started {
		return
	}
	select {
	case w.wake <- struct{}{}:
	default:
	}
	<-done
}

func (w *taskbarWorker) run(done chan struct{}) {
	defer close(done)

	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	hr, _, _ := procCoInitializeEx.Call(0, coinitApartmentThreaded)
	shouldUninit := hr == sOK || hr == sFalse
	if !shouldUninit && uint32(hr) != rpcEChangedMode {
		return
	}
	if shouldUninit {
		defer procCoUninitialize.Call()
	}

	ctrl := newTaskbarController(func() taskbarSink {
		return newWinTaskbarSink(findMainWindowHWND())
	})
	defer ctrl.close()

	for range w.wake {
		for {
			w.mu.Lock()
			hasPending := w.hasPending
			percent := w.pending
			w.hasPending = false
			closing := w.closing
			w.mu.Unlock()

			if closing {
				return
			}
			if !hasPending {
				break
			}
			ctrl.apply(percent)
		}
	}
}

func setTaskbarProgress(percent int) {
	defaultTaskbarWorker.set(percent)
}

func closeTaskbarProgress() {
	defaultTaskbarWorker.close()
}
