//go:build windows

package backend

import (
	"fmt"

	"golang.org/x/sys/windows"
)

func editFreeSpaceBytes(dir string) (uint64, error) {
	ptr, err := windows.UTF16PtrFromString(dir)
	if err != nil {
		return 0, fmt.Errorf("invalid directory path %q: %w", dir, err)
	}
	var freeBytesAvailable uint64
	if err := windows.GetDiskFreeSpaceEx(ptr, &freeBytesAvailable, nil, nil); err != nil {
		return 0, fmt.Errorf("GetDiskFreeSpaceEx failed for %q: %w", dir, err)
	}
	return freeBytesAvailable, nil
}
