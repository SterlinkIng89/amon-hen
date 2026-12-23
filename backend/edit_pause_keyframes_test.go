package backend

import (
	"context"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestParseKeyframePacketsCSV(t *testing.T) {
	csv := strings.Join([]string{
		"1.000000,1.000000,K_",
		"1.033000,1.033000,__",
		"N/A,5.500000,K_",
		"N/A,N/A,K_",
		"3.250400,3.250000,K__",
		"1.000000,1.000000,K_",
		"",
		"badline",
	}, "\n")

	got, err := parseKeyframePacketsCSV(strings.NewReader(csv))
	if err != nil {
		t.Fatalf("parseKeyframePacketsCSV error: %v", err)
	}
	want := []int64{1000, 3250, 5500}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestParseKeyframePacketsCSVSkipsNonKeyframesAndHandlesEmpty(t *testing.T) {
	got, err := parseKeyframePacketsCSV(strings.NewReader("0.000000,0.000000,__\n0.033000,0.033000,__"))
	if err != nil {
		t.Fatalf("parseKeyframePacketsCSV error: %v", err)
	}
	if len(got) != 0 {
		t.Fatalf("expected empty slice, got %v", got)
	}
}

func TestKeyframeGapsAcceptable(t *testing.T) {
	cases := []struct {
		name       string
		keyframes  []int64
		durationMs int64
		want       bool
	}{
		{
			name:       "regular 4s gaps",
			keyframes:  []int64{0, 4000, 8000, 12000, 16000},
			durationMs: 18000,
			want:       true,
		},
		{
			name:       "gap over 15s rejected",
			keyframes:  []int64{0, 4000, 24000, 28000},
			durationMs: 30000,
			want:       false,
		},
		{
			name:       "first keyframe over 15s rejected",
			keyframes:  []int64{20000, 24000, 28000},
			durationMs: 30000,
			want:       false,
		},
		{
			name:       "tail gap over 15s rejected",
			keyframes:  []int64{0, 4000, 8000},
			durationMs: 30000,
			want:       false,
		},
		{
			name:       "fewer than 2 keyframes rejected",
			keyframes:  []int64{0},
			durationMs: 10000,
			want:       false,
		},
		{
			name:       "empty keyframes rejected",
			keyframes:  nil,
			durationMs: 10000,
			want:       false,
		},
		{
			name:       "exact 15s boundary accepted",
			keyframes:  []int64{15000, 30000},
			durationMs: 45000,
			want:       true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := keyframeGapsAcceptable(tc.keyframes, tc.durationMs); got != tc.want {
				t.Fatalf("keyframeGapsAcceptable(%v, %d) = %v, want %v", tc.keyframes, tc.durationMs, got, tc.want)
			}
		})
	}
}

func TestProbeKeyframeTimestampsMsWithFFprobe(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not available")
	}
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip("ffprobe not available")
	}

	path := filepath.Join(t.TempDir(), "kf_probe.mp4")
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx,
		"ffmpeg", "-y", "-v", "error",
		"-f", "lavfi", "-i", "color=c=0x406080:s=64x64:r=10:d=4",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-g", "20", "-keyint_min", "20", "-sc_threshold", "0",
		path,
	)
	hideWindow(cmd)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("create fixture: %v\n%s", err, string(out))
	}

	kf, err := probeKeyframeTimestampsMs(ctx, path)
	if err != nil {
		t.Fatalf("probeKeyframeTimestampsMs failed: %v", err)
	}
	if len(kf) != 2 {
		t.Fatalf("expected 2 keyframes at 0s and 2s, got %v", kf)
	}
}
