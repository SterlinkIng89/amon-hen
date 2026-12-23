//go:build !windows

package backend

import (
	"fmt"
	"syscall"
)

func editFreeSpaceBytes(dir string) (uint64, error) {
	var stat syscall.Statfs_t
	if err := syscall.Statfs(dir, &stat); err != nil {
		return 0, fmt.Errorf("statfs failed for %q: %w", dir, err)
	}
	return stat.Bavail * uint64(stat.Bsize), nil
}
