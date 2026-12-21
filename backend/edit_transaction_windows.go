//go:build windows

package backend

import (
	"errors"
	"fmt"

	"golang.org/x/sys/windows"
)

// replaceSameVolumeFile atomically replaces dst with src on the same volume
// without deleting dst first. It fails closed on sharing or lock violations.
func replaceSameVolumeFile(src, dst string) error {
	srcPtr, err := windows.UTF16PtrFromString(src)
	if err != nil {
		return fmt.Errorf("invalid source path %q: %w", src, err)
	}
	dstPtr, err := windows.UTF16PtrFromString(dst)
	if err != nil {
		return fmt.Errorf("invalid destination path %q: %w", dst, err)
	}

	err = windows.MoveFileEx(
		srcPtr,
		dstPtr,
		windows.MOVEFILE_REPLACE_EXISTING|windows.MOVEFILE_WRITE_THROUGH,
	)
	if err != nil {
		if errors.Is(err, windows.ERROR_SHARING_VIOLATION) || errors.Is(err, windows.ERROR_LOCK_VIOLATION) {
			return fmt.Errorf("sharing violation replacing %q: file is in use: %w", dst, err)
		}
		return fmt.Errorf("failed to replace %q with %q: %w", dst, src, err)
	}
	return nil
}
