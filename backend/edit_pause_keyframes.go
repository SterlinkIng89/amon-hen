package backend

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"math"
	"os/exec"
	"sort"
	"strconv"
	"strings"
)

const (
	editPauseMaxKeyframeGapMs = int64(15_000)
	editPauseProbeMaxStderr   = 16 * 1024
)

func parseKeyframePacketsCSV(r io.Reader) ([]int64, error) {
	scanner := bufio.NewScanner(r)
	var raw []int64

	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		parts := strings.Split(line, ",")
		if len(parts) < 3 {
			continue
		}
		flags := strings.TrimSpace(parts[2])
		if !strings.Contains(flags, "K") {
			continue
		}
		tsStr := strings.TrimSpace(parts[0])
		if tsStr == "" || strings.EqualFold(tsStr, "N/A") {
			tsStr = strings.TrimSpace(parts[1])
		}
		if tsStr == "" || strings.EqualFold(tsStr, "N/A") {
			continue
		}
		secs, err := strconv.ParseFloat(tsStr, 64)
		if err != nil || math.IsNaN(secs) || math.IsInf(secs, 0) {
			continue
		}
		ms := int64(math.Round(secs * 1000))
		if ms < 0 {
			ms = 0
		}
		raw = append(raw, ms)
	}
	if err := scanner.Err(); err != nil {
		return nil, fmt.Errorf("scan ffprobe keyframe packets: %w", err)
	}
	if len(raw) == 0 {
		return []int64{}, nil
	}

	sort.Slice(raw, func(i, j int) bool { return raw[i] < raw[j] })
	out := make([]int64, 0, len(raw))
	for _, ts := range raw {
		if len(out) == 0 || ts > out[len(out)-1] {
			out = append(out, ts)
		}
	}
	return out, nil
}

func keyframeGapsAcceptable(keyframesMs []int64, durationMs int64) bool {
	if len(keyframesMs) < 2 || durationMs <= 0 {
		return false
	}
	if keyframesMs[0] > editPauseMaxKeyframeGapMs {
		return false
	}
	for i := 1; i < len(keyframesMs); i++ {
		if keyframesMs[i]-keyframesMs[i-1] > editPauseMaxKeyframeGapMs {
			return false
		}
	}
	tailGap := durationMs - keyframesMs[len(keyframesMs)-1]
	return tailGap <= editPauseMaxKeyframeGapMs
}

func probeKeyframeTimestampsMs(ctx context.Context, path string) ([]int64, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	args := []string{
		"-v", "error",
		"-select_streams", "v:0",
		"-show_entries", "packet=pts_time,dts_time,flags",
		"-of", "csv=p=0",
		path,
	}
	cmd := exec.CommandContext(ctx, "ffprobe", args...)
	hideWindow(cmd)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, fmt.Errorf("create ffprobe stdout pipe: %w", err)
	}
	stderr := &boundedStderrBuffer{max: editPauseProbeMaxStderr}
	cmd.Stderr = stderr

	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start ffprobe keyframe probe: %w", err)
	}

	keyframes, parseErr := parseKeyframePacketsCSV(stdout)
	if parseErr != nil {
		_ = stdout.Close()
		_ = cmd.Wait()
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, parseErr
	}

	if err := cmd.Wait(); err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if msg := stderr.String(); msg != "" {
			return nil, fmt.Errorf("ffprobe keyframe probe failed: %s: %w", msg, err)
		}
		return nil, fmt.Errorf("ffprobe keyframe probe failed: %w", err)
	}

	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return keyframes, nil
}
