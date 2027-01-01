package backend

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
)

var errPreciseRequired = errors.New("these cuts require Precise mode")

type fastStream struct {
	Index         int               `json:"index"`
	Type          string            `json:"codec_type"`
	Codec         string            `json:"codec_name"`
	Config        string            `json:"extradata_hash"`
	TimeBase      string            `json:"time_base"`
	Start         *int64            `json:"start_pts"`
	FieldOrder    string            `json:"field_order"`
	NALLengthSize string            `json:"nal_length_size"`
	SampleRate    string            `json:"sample_rate"`
	Channels      int               `json:"channels"`
	BitsPerSample int               `json:"bits_per_sample"`
	Tags          map[string]string `json:"tags"`
	Disposition   struct {
		AttachedPic int `json:"attached_pic"`
	} `json:"disposition"`

	ticksPerSecond int64
	sampleRate     int64
}

type fastPacket struct {
	Stream   int               `json:"stream_index"`
	PTS      *int64            `json:"pts"`
	DTS      *int64            `json:"dts"`
	Duration int64             `json:"duration"`
	Size     string            `json:"size"`
	Flags    string            `json:"flags"`
	Hash     string            `json:"data_hash"`
	SideData []json.RawMessage `json:"side_data_list"`
}

type fastPacketRun struct {
	start, end int64
	next       int64
	digest     hash.Hash
}

type fastStreamRuns struct {
	runs    []fastPacketRun
	cursor  int
	lastEnd int64
}

func fastCommand(ctx context.Context, name string, args ...string) (*exec.Cmd, *boundedStderrBuffer) {
	cmd := exec.CommandContext(ctx, name, args...)
	hideWindow(cmd)
	stderr := &boundedStderrBuffer{max: editRenderMaxStderr}
	cmd.Stderr = stderr
	return cmd, stderr
}

func fastCommandError(ctx context.Context, cmd *exec.Cmd, stderr *boundedStderrBuffer, err error) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if message := stderr.String(); message != "" {
		return fmt.Errorf("%s: %s", filepath.Base(cmd.Path), message)
	}
	return err
}

func probeFastStreams(ctx context.Context, path string) ([]fastStream, error) {
	cmd, stderr := fastCommand(ctx, "ffprobe", "-v", "error", "-protocol_whitelist", "file",
		"-show_streams", "-show_format", "-show_data_hash", "sha256", "-of", "json", path)
	data, err := cmd.Output()
	if err := fastCommandError(ctx, cmd, stderr, err); err != nil {
		return nil, err
	}
	var probe struct {
		Streams []fastStream `json:"streams"`
		Format  struct {
			Name  string `json:"format_name"`
			Start string `json:"start_time"`
		} `json:"format"`
	}
	if err := json.Unmarshal(data, &probe); err != nil {
		return nil, err
	}
	expectedFormat := "mov,mp4,m4a,3gp,3g2,mj2"
	if strings.EqualFold(filepath.Ext(path), ".mkv") {
		expectedFormat = "matroska,webm"
	}
	if probe.Format.Name != expectedFormat || probe.Format.Start != "0.000000" {
		return nil, errors.New("container or timeline origin cannot be verified")
	}

	videos := 0
	for i := range probe.Streams {
		s := &probe.Streams[i]
		// Compare integer ticks so a rounded timestamp cannot appear to align with a cut.
		denominator, unitTimeBase := strings.CutPrefix(s.TimeBase, "1/")
		ticksPerSecond, err := strconv.ParseInt(denominator, 10, 64)
		s.ticksPerSecond = ticksPerSecond
		if s.Index != i || s.Start == nil || *s.Start != 0 ||
			!unitTimeBase || err != nil || s.ticksPerSecond <= 0 || s.ticksPerSecond > 1_000_000_000 {
			return nil, fmt.Errorf("stream %d has an unsupported timestamp layout", i)
		}
		switch s.Type {
		case "video":
			videos++
			if s.Codec != "h264" || s.Config == "" || s.NALLengthSize != "4" ||
				s.Disposition.AttachedPic != 0 || s.FieldOrder != "progressive" {
				return nil, fmt.Errorf("video stream %d is not supported for stream copy", i)
			}
		case "audio":
			// PCM packets are independently decodable. Audio with priming or
			// inter-packet decoder state needs a separate splice proof.
			switch s.Codec {
			case "pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_s16be", "pcm_s24be", "pcm_s32be":
			default:
				return nil, fmt.Errorf("audio stream %d uses unsupported codec %s", i, s.Codec)
			}
			sampleRate, err := strconv.ParseInt(s.SampleRate, 10, 64)
			s.sampleRate = sampleRate
			if err != nil || s.sampleRate <= 0 || s.sampleRate > 1_000_000 || s.Channels < 1 || s.Channels > 64 ||
				(s.BitsPerSample != 16 && s.BitsPerSample != 24 && s.BitsPerSample != 32) {
				return nil, fmt.Errorf("audio stream %d has an unsupported sample layout", i)
			}
		default:
			return nil, fmt.Errorf("unsupported stream type %q", s.Type)
		}
	}
	if videos != 1 {
		return nil, errors.New("stream copy requires exactly one video stream")
	}
	return probe.Streams, nil
}

func readFastPackets(ctx context.Context, path string, visit func(fastPacket) error) error {
	// Limit ffprobe work to the packet fields needed to verify the splice.
	cmd, stderr := fastCommand(ctx, "ffprobe", "-v", "error", "-protocol_whitelist", "file",
		"-show_packets", "-show_data_hash", "sha256",
		"-show_entries", "packet=stream_index,pts,dts,duration,size,flags,data_hash:packet_side_data",
		"-of", "json", path)
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return fastCommandError(ctx, cmd, stderr, err)
	}
	if err := decodeFastPackets(ctx, pipe, visit); err != nil {
		_ = cmd.Process.Kill()
		_ = pipe.Close()
		_ = cmd.Wait()
		return err
	}
	return fastCommandError(ctx, cmd, stderr, cmd.Wait())
}

func decodeFastPackets(ctx context.Context, pipe io.Reader, visit func(fastPacket) error) error {
	decoder := json.NewDecoder(pipe)
	for _, want := range []json.Token{json.Delim('{'), "packets", json.Delim('[')} {
		if token, err := decoder.Token(); err != nil || token != want {
			return errors.New("could not read ffprobe packet list")
		}
	}
	for decoder.More() {
		if err := ctx.Err(); err != nil {
			return err
		}
		var p fastPacket
		if err := decoder.Decode(&p); err != nil {
			return err
		}
		if err := visit(p); err != nil {
			return err
		}
	}
	for _, want := range []json.Token{json.Delim(']'), json.Delim('}')} {
		if token, err := decoder.Token(); err != nil || token != want {
			return errors.New("incomplete ffprobe packet list")
		}
	}
	if _, err := decoder.Token(); err != io.EOF {
		return errors.New("unexpected data after ffprobe packet list")
	}
	return nil
}

func fastBoundaryTicks(ms, rate int64) (int64, bool) {
	seconds := ms / 1000
	fraction := ms % 1000 * rate
	if fraction%1000 != 0 || seconds > (math.MaxInt64-fraction/1000)/rate {
		return 0, false
	}
	return seconds*rate + fraction/1000, true
}

func newFastPacketRuns(stream fastStream, kept []EditRange) ([]fastPacketRun, error) {
	runs := make([]fastPacketRun, 0, len(kept))
	for _, r := range kept {
		start, startExact := fastBoundaryTicks(r.StartMs, stream.ticksPerSecond)
		end, endExact := fastBoundaryTicks(r.EndMs, stream.ticksPerSecond)
		if !startExact || !endExact {
			return nil, fmt.Errorf("interval [%d, %d) is outside the verifiable time base of stream %d", r.StartMs, r.EndMs, stream.Index)
		}
		runs = append(runs, fastPacketRun{start: start, end: end, next: start, digest: sha256.New()})
	}
	return runs, nil
}

func fastPacketDigests(ctx context.Context, path string, streams []fastStream, kept []EditRange, wholeFile bool, totalMs int64, onFraction func(float64)) ([][]string, error) {
	timelines := make([]fastStreamRuns, len(streams))
	for i, stream := range streams {
		runs, err := newFastPacketRuns(stream, kept)
		if err != nil {
			return nil, err
		}
		timelines[i].runs = runs
	}
	var lastFraction float64
	err := readFastPackets(ctx, path, func(p fastPacket) error {
		if p.Stream < 0 || p.Stream >= len(streams) {
			return fmt.Errorf("packet references unknown stream %d", p.Stream)
		}
		timeline := &timelines[p.Stream]
		if p.PTS == nil || p.DTS == nil || *p.PTS != *p.DTS || *p.PTS < timeline.lastEnd || p.Duration <= 0 ||
			*p.PTS > math.MaxInt64-p.Duration || len(p.SideData) != 0 ||
			p.Hash == "" || p.Flags == "" || strings.Trim(p.Flags, "K_") != "" {
			return fmt.Errorf("stream %d has missing, reordered or unsupported packet timing", p.Stream)
		}
		start, end := *p.PTS, *p.PTS+p.Duration
		timeline.lastEnd = end
		stream := streams[p.Stream]
		if onFraction != nil && totalMs > 0 && stream.Type == "video" && stream.ticksPerSecond > 0 {
			posMs := float64(end) / float64(stream.ticksPerSecond) * 1000.0
			frac := posMs / float64(totalMs)
			if frac > 1 {
				frac = 1
			}
			if frac > lastFraction {
				lastFraction = frac
				onFraction(frac)
			}
		}
		if stream.Type == "audio" {
			size, err := strconv.ParseInt(p.Size, 10, 32)
			frameSize := int64(stream.Channels * (stream.BitsPerSample / 8))
			if err != nil || size <= 0 || size%frameSize != 0 || p.Duration > math.MaxInt64/stream.sampleRate ||
				p.Duration*stream.sampleRate != size/frameSize*stream.ticksPerSecond {
				return fmt.Errorf("audio packet duration cannot be verified for stream %d", p.Stream)
			}
		}

		for timeline.cursor < len(timeline.runs) && start >= timeline.runs[timeline.cursor].end {
			timeline.cursor++
		}
		if timeline.cursor == len(timeline.runs) || end <= timeline.runs[timeline.cursor].start {
			if wholeFile {
				return fmt.Errorf("stream %d contains extra packets", p.Stream)
			}
			return nil
		}
		run := &timeline.runs[timeline.cursor]
		if start != run.next || end > run.end ||
			(stream.Type == "video" && start == run.start && !strings.Contains(p.Flags, "K")) {
			return fmt.Errorf("stream %d does not align with retained interval %d", p.Stream, timeline.cursor+1)
		}
		fmt.Fprintf(run.digest, "%d %d %s %s\n", start-run.start, p.Duration, p.Flags, p.Hash)
		run.next = end
		return nil
	})
	if err != nil {
		return nil, err
	}
	digests := make([][]string, len(streams))
	for i, timeline := range timelines {
		for _, run := range timeline.runs {
			if run.next != run.end {
				return nil, fmt.Errorf("stream %d does not cover the entire retained interval", i)
			}
			digests[i] = append(digests[i], string(run.digest.Sum(nil)))
		}
	}
	return digests, nil
}

// A container keyframe flag can also mark an open-GOP recovery point. Inspect
// the first copied H.264 access unit for IDR slices, using the avcC length size
// checked by probeFastStreams.
func verifyFastIDR(ctx context.Context, path string) error {
	cmd, stderr := fastCommand(ctx, "ffmpeg", "-nostdin", "-v", "error", "-xerror",
		"-protocol_whitelist", "file", "-i", path, "-map", "0:v:0", "-c:v", "copy",
		"-frames:v", "1", "-f", "data", "pipe:1")
	packet, err := cmd.Output()
	if err := fastCommandError(ctx, cmd, stderr, err); err != nil {
		return err
	}
	foundIDR := false
	for len(packet) >= 5 {
		size := uint64(binary.BigEndian.Uint32(packet))
		if size == 0 || size > uint64(len(packet)-4) || packet[4]&0x80 != 0 {
			break
		}
		switch packet[4] & 0x1f {
		case 5:
			foundIDR = true
		case 6, 7, 8, 9, 12:
			// Supplemental data, parameter sets, access unit delimiter and filler.
		default:
			return errors.New("first video packet contains a non-IDR slice or unsupported unit")
		}
		packet = packet[4+int(size):]
	}
	if !foundIDR || len(packet) != 0 {
		return errors.New("first video packet is not a verifiable H.264 IDR")
	}
	return nil
}

func runFastRemux(ctx context.Context, inputArgs []string, dest string, totalMs int64, onFraction func(float64)) error {
	args := []string{"-nostdin", "-n", "-v", "error", "-xerror", "-protocol_whitelist", "file"}
	args = append(args, inputArgs...)
	args = append(args, "-map", "0", "-map_chapters", "-1", "-c", "copy", "-avoid_negative_ts", "disabled", "-progress", "pipe:1", "-nostats", dest)
	cmd, stderr := fastCommand(ctx, "ffmpeg", args...)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return fastCommandError(ctx, cmd, stderr, err)
	}
	var lastFraction float64
	scanner := bufio.NewScanner(stdout)
	for scanner.Scan() {
		if onFraction == nil || totalMs <= 0 {
			continue
		}
		key, val, ok := strings.Cut(strings.TrimSpace(scanner.Text()), "=")
		if !ok {
			continue
		}
		us, ok := parseFFmpegProgressUs(key, val)
		if !ok {
			continue
		}
		frac := float64(us) / float64(totalMs*1000)
		if frac > 1 {
			frac = 1
		}
		if frac > lastFraction {
			lastFraction = frac
			onFraction(frac)
		}
	}
	return fastCommandError(ctx, cmd, stderr, cmd.Wait())
}

func fastSeconds(ms int64) string {
	return fmt.Sprintf("%d.%03d", ms/1000, ms%1000)
}

func renderFast(ctx context.Context, src EditSource, kept []EditRange, dest string, progress func(int)) error {
	if ctx == nil {
		return errors.New("render context is required")
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	total, err := validateKeptRanges(kept, src.DurationMs)
	if err != nil {
		return err
	}
	if !isSupportedRenderExt(filepath.Ext(src.Path)) {
		return errPreciseRequired
	}
	source, dest, err := validateStagedDest(src.Path, dest)
	if err != nil {
		return err
	}
	original, err := os.Stat(source)
	if err != nil {
		return err
	}
	if !original.Mode().IsRegular() {
		return errors.New("stream copy requires a regular source file")
	}
	if src.Revision != "" && editSourceRevision(source, original.Size(), original.ModTime().UnixNano()) != src.Revision {
		return errors.New("source changed after inspection")
	}

	lastPercent := 0
	reportPercent := func(pct int) {
		if progress == nil {
			return
		}
		if pct > 99 {
			pct = 99
		}
		if pct > lastPercent {
			lastPercent = pct
			progress(pct)
		}
	}

	preciseRequired := func(err error) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return fmt.Errorf("%w: %v", errPreciseRequired, err)
	}
	streams, err := probeFastStreams(ctx, source)
	if err != nil {
		return preciseRequired(err)
	}
	want, err := fastPacketDigests(ctx, source, streams, kept, false, src.DurationMs, func(frac float64) {
		reportPercent(int(math.Round(frac * 25.0)))
	})
	if err != nil {
		return preciseRequired(err)
	}
	reportPercent(25)

	work, err := os.MkdirTemp(filepath.Dir(dest), "fast-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(work)
	ext := filepath.Ext(dest)
	var manifest strings.Builder
	manifest.WriteString("ffconcat version 1.0\n")
	if strings.ContainsAny(work, "\r\n") {
		return preciseRequired(errors.New("workspace path cannot be represented in a concat manifest"))
	}
	var completed int64
	var joined []EditRange
	for i, r := range kept {
		name := fmt.Sprintf("part-%d%s", i, ext)
		part := filepath.Join(work, name)
		duration := r.EndMs - r.StartMs
		segBase := completed
		if err := runFastRemux(ctx, []string{
			"-ss", fastSeconds(r.StartMs), "-i", source, "-t", fastSeconds(duration),
		}, part, duration, func(frac float64) {
			overall := (float64(segBase) + frac*float64(duration)) / float64(total)
			reportPercent(25 + int(math.Round(overall*45.0)))
		}); err != nil {
			return preciseRequired(err)
		}
		if err := verifyFastIDR(ctx, part); err != nil {
			return preciseRequired(err)
		}
		// An explicit file URL prevents concat from resolving parts relative
		// to the manifest URL, which can misinterpret a '#' in the workspace.
		quotedPart := strings.ReplaceAll(filepath.ToSlash(part), "'", "'\\''")
		fmt.Fprintf(&manifest, "file 'file:%s'\nduration %s\n", quotedPart, fastSeconds(duration))
		joined = append(joined, EditRange{StartMs: completed, EndMs: completed + duration})
		completed += duration
		reportPercent(25 + int(math.Round(float64(completed)/float64(total)*45.0)))
		if err := ctx.Err(); err != nil {
			return err
		}
	}
	list := filepath.Join(work, "list.ffconcat")
	if err := os.WriteFile(list, []byte(manifest.String()), 0o600); err != nil {
		return err
	}
	output := filepath.Join(work, "output"+ext)
	if err := runFastRemux(ctx, []string{"-f", "concat", "-safe", "0", "-auto_convert", "0", "-i", list}, output, total, func(frac float64) {
		reportPercent(70 + int(math.Round(frac*10.0)))
	}); err != nil {
		return preciseRequired(err)
	}
	reportPercent(80)
	if err := verifyFastOutput(ctx, output, streams, joined, want, total, func(frac float64) {
		reportPercent(80 + int(math.Round(frac*15.0)))
	}); err != nil {
		return preciseRequired(err)
	}
	reportPercent(95)
	current, err := os.Stat(source)
	if err != nil {
		return err
	}
	if !os.SameFile(original, current) || original.Size() != current.Size() || original.ModTime() != current.ModTime() {
		return errors.New("source changed during stream copy")
	}
	if err := copyVerifiedFastStage(ctx, output, dest, func(frac float64) {
		reportPercent(95 + int(math.Round(frac*4.0)))
	}); err != nil {
		return fmt.Errorf("publish staged output: %w", err)
	}
	if progress != nil {
		progress(100)
	}
	return nil
}

// Reserve the staged destination only after verification. Copy through that
// open handle so a concurrent export cannot replace an existing destination.
func copyVerifiedFastStage(ctx context.Context, verified, dest string, onFraction func(float64)) (retErr error) {
	if err := ctx.Err(); err != nil {
		return err
	}
	input, err := os.Open(verified)
	if err != nil {
		return err
	}
	defer input.Close()
	var totalBytes int64
	if info, err := input.Stat(); err == nil {
		totalBytes = info.Size()
	}
	output, err := os.OpenFile(dest, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer func() {
		retErr = errors.Join(retErr, output.Close())
		if retErr != nil {
			retErr = errors.Join(retErr, os.Remove(dest))
		}
	}()
	var copied int64
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		n, err := io.CopyN(output, input, 4<<20)
		copied += n
		if onFraction != nil && totalBytes > 0 && n > 0 {
			frac := float64(copied) / float64(totalBytes)
			if frac > 1 {
				frac = 1
			}
			onFraction(frac)
		}
		if errors.Is(err, io.EOF) {
			return ctx.Err()
		}
		if err != nil {
			return err
		}
	}
}

func verifyFastOutput(ctx context.Context, path string, source []fastStream, joined []EditRange, want [][]string, totalMs int64, onFraction func(float64)) error {
	output, err := probeFastStreams(ctx, path)
	if err != nil {
		return err
	}
	if len(output) != len(source) {
		return errors.New("stream count changed during remux")
	}
	for i, actual := range output {
		expected := source[i]
		if actual.Type != expected.Type || actual.Codec != expected.Codec || actual.Config != expected.Config ||
			actual.TimeBase != expected.TimeBase || actual.SampleRate != expected.SampleRate ||
			actual.Channels != expected.Channels || actual.BitsPerSample != expected.BitsPerSample ||
			actual.Tags["language"] != expected.Tags["language"] || actual.Tags["title"] != expected.Tags["title"] {
			return fmt.Errorf("stream %d changed during remux", i)
		}
	}
	got, err := fastPacketDigests(ctx, path, output, joined, true, totalMs, onFraction)
	if err != nil {
		return err
	}
	for i, stream := range got {
		for j, digest := range stream {
			if digest != want[i][j] {
				return fmt.Errorf("stream %d differs from source at retained interval %d", i, j+1)
			}
		}
	}
	return nil
}
