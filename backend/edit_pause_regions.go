package backend

import "math/bits"

const (
	editPauseRegionCols               = 4
	editPauseRegionRows               = 4
	editPauseRegionCount              = editPauseRegionCols * editPauseRegionRows
	editPauseRegionStillMin           = 14
	editPauseRegionMovingMax          = editPauseRegionCount - editPauseRegionStillMin
	editPauseRegionalExceptionEnabled = true
)

type editPauseRegionDiff struct {
	global  editPauseFrameDiff
	regions [editPauseRegionCount]editPauseFrameDiff
}

func worstPauseRegionDiff() editPauseRegionDiff {
	worst := editPauseFrameDiff{meanDiff: 255, changedFrac: 1}
	var out editPauseRegionDiff
	out.global = worst
	for i := range out.regions {
		out.regions[i] = worst
	}
	return out
}

func pauseRegionBounds(width, height int) ([editPauseRegionRows + 1]int, [editPauseRegionCols + 1]int) {
	var ys [editPauseRegionRows + 1]int
	var xs [editPauseRegionCols + 1]int
	for r := 0; r <= editPauseRegionRows; r++ {
		ys[r] = r * height / editPauseRegionRows
	}
	for c := 0; c <= editPauseRegionCols; c++ {
		xs[c] = c * width / editPauseRegionCols
	}
	return ys, xs
}

// comparePauseFrameRegionsWithSize accumulates global and 4x4 regional frame
// differences in a single pixel traversal using integer boundaries so every
// pixel is counted exactly once, including uneven row/column sizes.
func comparePauseFrameRegionsWithSize(a, b []byte, width, height int) editPauseRegionDiff {
	n := len(a)
	if n == 0 || n != len(b) || width < editPauseRegionCols || height < editPauseRegionRows || n != width*height {
		return worstPauseRegionDiff()
	}

	ys, xs := pauseRegionBounds(width, height)
	var globalSum int64
	var globalChanged int64
	var out editPauseRegionDiff

	for r := 0; r < editPauseRegionRows; r++ {
		y0, y1 := ys[r], ys[r+1]
		for c := 0; c < editPauseRegionCols; c++ {
			x0, x1 := xs[c], xs[c+1]
			var regSum int64
			var regChanged int64
			var regCount int64
			for y := y0; y < y1; y++ {
				rowOff := y * width
				for x := x0; x < x1; x++ {
					i := rowOff + x
					d := int(a[i]) - int(b[i])
					if d < 0 {
						d = -d
					}
					regSum += int64(d)
					if d > editPausePixelDeltaThreshold {
						regChanged++
					}
					regCount++
				}
			}
			globalSum += regSum
			globalChanged += regChanged
			out.regions[r*editPauseRegionCols+c] = editPauseFrameDiff{
				meanDiff:    float64(regSum) / float64(regCount),
				changedFrac: float64(regChanged) / float64(regCount),
			}
		}
	}

	out.global = editPauseFrameDiff{
		meanDiff:    float64(globalSum) / float64(n),
		changedFrac: float64(globalChanged) / float64(n),
	}
	return out
}

func comparePauseFrameRegions(a, b []byte) editPauseRegionDiff {
	return comparePauseFrameRegionsWithSize(a, b, editPauseWidth, editPauseHeight)
}

func pauseMovingRegionMask(diff editPauseRegionDiff, meanMax, changedFracMax float64) uint16 {
	var mask uint16
	for i := 0; i < editPauseRegionCount; i++ {
		if !isLowMotionDiff(diff.regions[i], meanMax, changedFracMax) {
			mask |= 1 << uint(i)
		}
	}
	return mask
}

func evaluatePauseAdjStill(isBlack bool, adjDiff editPauseRegionDiff, hasRegions bool) (still bool, movingMask uint16) {
	if isBlack {
		return false, 0
	}
	if isLowMotionDiff(adjDiff.global, editPauseAdjacentDiffMax, editPauseChangedFracMax) {
		return true, 0
	}
	if !editPauseRegionalExceptionEnabled || !hasRegions {
		return false, 0
	}
	adjMask := pauseMovingRegionMask(adjDiff, editPauseAdjacentDiffMax, editPauseChangedFracMax)
	if bits.OnesCount16(adjMask) <= editPauseRegionMovingMax {
		return true, adjMask
	}
	return false, 0
}

func evaluatePauseRunStill(
	isBlack bool,
	adjDiff, refDiff editPauseRegionDiff,
	hasRegions bool,
	changeStreak int,
	unionMask uint16,
) (still bool, nextUnion uint16) {
	if isBlack {
		return false, unionMask
	}
	adjGlobalStill := isLowMotionDiff(adjDiff.global, editPauseAdjacentDiffMax, editPauseChangedFracMax)
	refGlobalStill := isLowMotionDiff(refDiff.global, editPauseRefDiffMax, editPauseChangedFracMax)
	if (changeStreak == 0 && adjGlobalStill && refGlobalStill) || (changeStreak > 0 && refGlobalStill) {
		return true, unionMask
	}
	if !editPauseRegionalExceptionEnabled || !hasRegions {
		return false, unionMask
	}
	candidateUnion := unionMask | pauseMovingRegionMask(refDiff, editPauseRefDiffMax, editPauseChangedFracMax)
	if changeStreak == 0 {
		candidateUnion |= pauseMovingRegionMask(adjDiff, editPauseAdjacentDiffMax, editPauseChangedFracMax)
	}
	if bits.OnesCount16(candidateUnion) <= editPauseRegionMovingMax {
		return true, candidateUnion
	}
	return false, unionMask
}
