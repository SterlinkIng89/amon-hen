//go:build !windows

package backend

import (
	"fmt"
	"os"
)

// replaceSameVolumeFile atomically replaces dst with src on the same volume
// without deleting dst first.
func replaceSameVolumeFile(src, dst string) error {
	if err := os.Rename(src, dst); err != nil {
		return fmt.Errorf("failed to replace %q with %q: %w", dst, src, err)
	}
	return nil
}
