package backend

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
)

func fastFixture(t *testing.T, videoParams string, audioPacketSamples string) EditSource {
	t.Helper()
	requireFFmpegAndFFprobe(t)
	root := filepath.Join(t.TempDir(), "my 'recordings' #1")
	if err := os.Mkdir(root, 0o700); err != nil {
		t.Fatal(err)
	}
	name := "source 'with spaces'.mkv"
	if runtime.GOOS != "windows" {
		name = "source 'with spaces' and \"quotes\".mkv"
	}
	path := filepath.Join(root, name)
	runFFmpegFixture(t,
		"-f", "lavfi", "-i", "testsrc2=size=64x48:rate=10:duration=6",
		"-f", "lavfi", "-i", "sine=frequency=439:sample_rate=8000:duration=6",
		"-f", "lavfi", "-i", "sine=frequency=661:sample_rate=8000:duration=6",
		"-map", "0:v", "-map", "1:a", "-map", "2:a",
		"-c:v", "libx264", "-x264-params", videoParams,
		"-c:a", "pcm_s16le", "-filter:a", "asetnsamples=n="+audioPacketSamples+":p=0",
		"-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=spa",
		path,
	)
	src, err := newTestAppForRender(t, root).InspectEditSource(path)
	if err != nil {
		t.Fatal(err)
	}
	return src
}

const fastClosedGOP = "keyint=10:min-keyint=10:scenecut=0:open-gop=0:bframes=0"

func fastDecoded(t *testing.T, path, stream, format string) []byte {
	t.Helper()
	cmd := exec.Command("ffmpeg", "-v", "error", "-xerror", "-i", path, "-map", stream, "-f", format, "pipe:1")
	hideWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("decode %s from %s: %v", stream, path, err)
	}
	return out
}

func fastTestPacketHashes(t *testing.T, path string) []string {
	t.Helper()
	cmd := exec.Command("ffprobe", "-v", "error", "-select_streams", "v:0", "-show_packets",
		"-show_data_hash", "sha256", "-show_entries", "packet=data_hash", "-of", "csv=p=0", path)
	hideWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("probe compressed video packets in %s: %v", path, err)
	}
	return strings.Fields(string(out))
}

func TestRenderFast_CopiesOnlyRetainedVideoAndBothAudioTracks(t *testing.T) {
	src := fastFixture(t, fastClosedGOP, "800")
	dest := stagedDestPath(t, src.Path, "staged 'recording'.mkv")
	kept := []EditRange{{StartMs: 1000, EndMs: 2000}, {StartMs: 3000, EndMs: 4000}, {StartMs: 5000, EndMs: 6000}}
	var progress []int
	if err := renderFast(context.Background(), src, kept, dest, func(p int) { progress = append(progress, p) }); err != nil {
		t.Fatal(err)
	}
	if len(progress) < 3 || progress[len(progress)-1] != 100 {
		t.Fatalf("expected duration-based progress followed by completion, got %v", progress)
	}
	for i := 1; i < len(progress); i++ {
		if progress[i] <= progress[i-1] {
			t.Fatalf("progress must increase, got %v", progress)
		}
	}
	compressed := fastTestPacketHashes(t, src.Path)
	if len(compressed) != 60 {
		t.Fatalf("unexpected fixture video packet count: %d", len(compressed))
	}
	var retained []string
	for _, r := range kept {
		retained = append(retained, compressed[r.StartMs/100:r.EndMs/100]...)
	}
	if got := fastTestPacketHashes(t, dest); !reflect.DeepEqual(got, retained) {
		t.Fatalf("compressed output differs from the %d retained video packets (got %d)", len(retained), len(got))
	}
	for _, check := range []struct {
		stream, format string
		bytesPerSecond int
	}{
		{"0:v:0", "rawvideo", 64 * 48 * 3 / 2 * 10},
		{"0:a:0", "s16le", 8000 * 2},
		{"0:a:1", "s16le", 8000 * 2},
	} {
		original := fastDecoded(t, src.Path, check.stream, check.format)
		if len(original) != 6*check.bytesPerSecond {
			t.Fatalf("fixture has unexpected decoded size: %d", len(original))
		}
		var want []byte
		for _, r := range kept {
			want = append(want, original[int(r.StartMs/1000)*check.bytesPerSecond:int(r.EndMs/1000)*check.bytesPerSecond]...)
		}
		if got := fastDecoded(t, dest, check.stream, check.format); !bytes.Equal(got, want) {
			t.Errorf("%s differs from retained media (got %d bytes, want %d)", check.stream, len(got), len(want))
		}
	}
	info := probeFull(t, dest)
	if len(info.Streams) != 3 || info.Streams[0].CodecName != "h264" ||
		info.Streams[1].Tags["language"] != "eng" || info.Streams[2].Tags["language"] != "spa" {
		t.Fatalf("unexpected staged stream layout: %+v", info.Streams)
	}
}

func TestRenderFast_VideoOnlyMP4(t *testing.T) {
	requireFFmpegAndFFprobe(t)
	root := t.TempDir()
	path := filepath.Join(root, "source 'without audio'.mp4")
	runFFmpegFixture(t, "-f", "lavfi", "-i", "testsrc2=size=64x48:rate=10:duration=3",
		"-c:v", "libx264", "-x264-params", fastClosedGOP, path)
	src, err := newTestAppForRender(t, root).InspectEditSource(path)
	if err != nil {
		t.Fatal(err)
	}
	dest := stagedDestPath(t, path, "staged.mp4")
	kept := []EditRange{{StartMs: 0, EndMs: 1000}, {StartMs: 2000, EndMs: 3000}}
	if err := renderFast(context.Background(), src, kept, dest, nil); err != nil {
		t.Fatal(err)
	}
	source := fastTestPacketHashes(t, path)
	if len(source) != 30 {
		t.Fatalf("expected 30 fixture video packets, got %d", len(source))
	}
	if got := fastTestPacketHashes(t, dest); !reflect.DeepEqual(got, append(source[:10:10], source[20:]...)) {
		t.Fatalf("unexpected video packets in MP4 output: %d", len(got))
	}
	if info := probeFull(t, dest); len(info.Streams) != 1 || info.Format.Duration != "2.000000" {
		t.Fatalf("unexpected video-only output layout or duration: %+v", info)
	}
}

func TestRenderFast_RejectsUnsafeBoundariesWithoutChangingSource(t *testing.T) {
	for _, tc := range []struct {
		name, samples string
		kept          EditRange
	}{
		{"off keyframe", "800", EditRange{StartMs: 1100, EndMs: 2000}},
		{"inside audio packet", "640", EditRange{StartMs: 1000, EndMs: 2000}},
		{"inside video frame", "800", EditRange{StartMs: 1000, EndMs: 2050}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			src := fastFixture(t, fastClosedGOP, tc.samples)
			before, err := os.ReadFile(src.Path)
			if err != nil {
				t.Fatal(err)
			}
			dest := stagedDestPath(t, src.Path, "unsafe.mkv")
			if err := renderFast(context.Background(), src, []EditRange{tc.kept}, dest, nil); !errors.Is(err, errPreciseRequired) {
				t.Fatalf("expected Precise to be required, got %v", err)
			}
			if _, err := os.Stat(dest); !os.IsNotExist(err) {
				t.Fatalf("unexpected staged output: %v", err)
			}
			after, err := os.ReadFile(src.Path)
			if err != nil || !bytes.Equal(after, before) {
				t.Fatalf("source changed: %v", err)
			}
		})
	}
}

func TestRenderFast_CancelCleansStagingAndExistingDestIsProtected(t *testing.T) {
	src := fastFixture(t, fastClosedGOP, "800")
	dest := stagedDestPath(t, src.Path, "canceled.mkv")
	existing := stagedDestPath(t, src.Path, "existing.mkv")
	if err := os.WriteFile(existing, []byte("keep"), 0o600); err != nil {
		t.Fatal(err)
	}
	ls := func() []string {
		entries, err := os.ReadDir(filepath.Dir(dest))
		if err != nil {
			t.Fatal(err)
		}
		var names []string
		for _, entry := range entries {
			names = append(names, entry.Name())
		}
		return names
	}
	before := ls()
	kept := []EditRange{{StartMs: 0, EndMs: 1000}, {StartMs: 3000, EndMs: 4000}}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := renderFast(ctx, src, kept, dest, func(p int) {
		if p > 0 {
			cancel()
		}
	}); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected cancellation after staging began, got %v", err)
	}
	if err := renderFast(context.Background(), src, kept, existing, nil); err == nil {
		t.Fatal("expected existing destination to be rejected")
	}
	if data, err := os.ReadFile(existing); err != nil || string(data) != "keep" {
		t.Fatalf("existing destination changed: %q, %v", data, err)
	}
	if after := ls(); !reflect.DeepEqual(before, after) {
		t.Fatalf("staging contents changed: before %v, after %v", before, after)
	}

	claimed := false
	if err := renderFast(context.Background(), src, kept, dest, func(p int) {
		if !claimed && p > 0 {
			if err := os.WriteFile(dest, []byte("claimed"), 0o600); err != nil {
				t.Fatal(err)
			}
			claimed = true
		}
	}); !errors.Is(err, os.ErrExist) {
		t.Fatalf("expected destination created during staging to be protected, got %v", err)
	}
	if data, err := os.ReadFile(dest); err != nil || string(data) != "claimed" {
		t.Fatalf("destination created during staging changed: %q, %v", data, err)
	}
}
