package backend

import (
	"encoding/binary"
	"encoding/json"
	"hash/crc32"
	"math"
	"testing"
)

func TestAnalysisPeaksRoundTripAllMagnitudes(t *testing.T) {
	const (
		revision = "rev-all-mags"
		bucketMs = int64(50)
		count    = analysisPeaksMaxMagnitude + 1 // 32769 magnitudes: 0..32768
	)

	peaks := make([]float64, count)
	for i := 0; i < count; i++ {
		peaks[i] = float64(i) / analysisPeaksScale
	}
	// Verify full negative int16 sample maps identically to magnitude 32768.
	if absPCM16ToNorm(-32768) != peaks[analysisPeaksMaxMagnitude] {
		t.Fatalf("absPCM16ToNorm(-32768) = %v, want %v", absPCM16ToNorm(-32768), peaks[analysisPeaksMaxMagnitude])
	}

	wf := EditWaveform{
		BucketMs: bucketMs,
		Peaks:    peaks,
		NoAudio:  false,
	}

	encoded, err := encodeAnalysisPeaks(revision, wf)
	if err != nil {
		t.Fatalf("encodeAnalysisPeaks failed: %v", err)
	}
	expectedLen := analysisPeaksHeaderSize + count*2 + analysisPeaksTrailerSize
	if len(encoded) != expectedLen {
		t.Fatalf("encoded len = %d, want %d", len(encoded), expectedLen)
	}

	decoded, ok := decodeAnalysisPeaks(encoded, revision, bucketMs, count)
	if !ok {
		t.Fatalf("decodeAnalysisPeaks returned false")
	}
	if decoded.BucketMs != bucketMs || decoded.NoAudio {
		t.Fatalf("unexpected decoded metadata: %+v", decoded)
	}
	if len(decoded.Peaks) != count {
		t.Fatalf("decoded peaks len = %d, want %d", len(decoded.Peaks), count)
	}
	for i := 0; i < count; i++ {
		if math.Float64bits(decoded.Peaks[i]) != math.Float64bits(peaks[i]) {
			t.Fatalf("peak[%d] mismatch: got %v (%x), want %v (%x)", i, decoded.Peaks[i], math.Float64bits(decoded.Peaks[i]), peaks[i], math.Float64bits(peaks[i]))
		}
	}
}

func TestAnalysisPeaksOneHourExactSize(t *testing.T) {
	bucketMs, count := computeWaveformBucketLayout(3600 * 1000)
	if bucketMs != 50 || count != 72000 {
		t.Fatalf("1h layout = (%d, %d), want (50, 72000)", bucketMs, count)
	}

	peaks := make([]float64, count)
	for i := range peaks {
		peaks[i] = float64(i%32769) / analysisPeaksScale
	}
	encoded, err := encodeAnalysisPeaks("rev-1h", EditWaveform{
		BucketMs: bucketMs,
		Peaks:    peaks,
		NoAudio:  false,
	})
	if err != nil {
		t.Fatalf("encodeAnalysisPeaks failed: %v", err)
	}
	payloadBytes := len(encoded) - analysisPeaksHeaderSize - analysisPeaksTrailerSize
	if payloadBytes != 144000 {
		t.Fatalf("payloadBytes = %d, want 144000", payloadBytes)
	}
}

func TestAnalysisPeaksNoAudioSilenceAndPartialBucket(t *testing.T) {
	t.Run("NoAudio", func(t *testing.T) {
		encoded, err := encodeAnalysisPeaks("rev-noaudio", EditWaveform{
			BucketMs: 50,
			Peaks:    []float64{},
			NoAudio:  true,
		})
		if err != nil {
			t.Fatalf("encode NoAudio failed: %v", err)
		}
		if len(encoded) != analysisPeaksHeaderSize+analysisPeaksTrailerSize {
			t.Fatalf("NoAudio encoded len = %d, want %d", len(encoded), analysisPeaksHeaderSize+analysisPeaksTrailerSize)
		}
		decoded, ok := decodeAnalysisPeaks(encoded, "rev-noaudio", 50, 120)
		if !ok {
			t.Fatalf("decode NoAudio returned false")
		}
		if !decoded.NoAudio || decoded.BucketMs != 50 || len(decoded.Peaks) != 0 {
			t.Fatalf("unexpected decoded NoAudio: %+v", decoded)
		}
	})

	t.Run("Silence", func(t *testing.T) {
		peaks := make([]float64, 40)
		encoded, err := encodeAnalysisPeaks("rev-silence", EditWaveform{
			BucketMs: 50,
			Peaks:    peaks,
			NoAudio:  false,
		})
		if err != nil {
			t.Fatalf("encode silence failed: %v", err)
		}
		decoded, ok := decodeAnalysisPeaks(encoded, "rev-silence", 50, 40)
		if !ok || decoded.NoAudio || len(decoded.Peaks) != 40 {
			t.Fatalf("unexpected decoded silence: ok=%v wf=%+v", ok, decoded)
		}
		for i, p := range decoded.Peaks {
			if p != 0 {
				t.Fatalf("peak[%d] = %v, want 0", i, p)
			}
		}
	})

	t.Run("PartialLastBucket", func(t *testing.T) {
		bucketMs, count := computeWaveformBucketLayout(120)
		if bucketMs != 50 || count != 3 {
			t.Fatalf("120ms layout = (%d, %d), want (50, 3)", bucketMs, count)
		}
		peaks := []float64{0.25, 0.5, 1.0}
		encoded, err := encodeAnalysisPeaks("rev-partial", EditWaveform{
			BucketMs: bucketMs,
			Peaks:    peaks,
		})
		if err != nil {
			t.Fatalf("encode partial failed: %v", err)
		}
		decoded, ok := decodeAnalysisPeaks(encoded, "rev-partial", bucketMs, count)
		if !ok || len(decoded.Peaks) != 3 {
			t.Fatalf("unexpected decoded partial: ok=%v len=%d", ok, len(decoded.Peaks))
		}
	})
}

func TestAnalysisPeaksRejectsInvalidAndCorrupt(t *testing.T) {
	invalidPeaks := []struct {
		name string
		peak float64
	}{
		{"negative", -1.0 / analysisPeaksScale},
		{"above_one", 1.0 + 1.0/analysisPeaksScale},
		{"non_integral", 0.500001},
		{"decimal_tenth", 0.1},
		{"nan", math.NaN()},
		{"pos_inf", math.Inf(1)},
		{"neg_inf", math.Inf(-1)},
	}
	for _, tc := range invalidPeaks {
		t.Run("Encode_"+tc.name, func(t *testing.T) {
			if _, err := encodeAnalysisPeaks("rev", EditWaveform{
				BucketMs: 50,
				Peaks:    []float64{tc.peak},
			}); err == nil {
				t.Fatalf("expected encode error for %s (%v)", tc.name, tc.peak)
			}
		})
	}

	t.Run("Encode_NoAudioWithPeaks", func(t *testing.T) {
		if _, err := encodeAnalysisPeaks("rev", EditWaveform{
			BucketMs: 50,
			Peaks:    []float64{0},
			NoAudio:  true,
		}); err == nil {
			t.Fatalf("expected error for NoAudio with non-empty peaks")
		}
	})

	t.Run("Encode_ExceedsMaxBuckets", func(t *testing.T) {
		peaks := make([]float64, editWaveformMaxBuckets+1)
		if _, err := encodeAnalysisPeaks("rev", EditWaveform{
			BucketMs: 50,
			Peaks:    peaks,
		}); err == nil {
			t.Fatalf("expected error when count exceeds editWaveformMaxBuckets")
		}
	})

	valid, err := encodeAnalysisPeaks("rev-valid", EditWaveform{
		BucketMs: 50,
		Peaks:    []float64{0, 0.5, 1.0},
	})
	if err != nil {
		t.Fatalf("encode valid failed: %v", err)
	}

	cases := []struct {
		name     string
		mutate   func([]byte) []byte
		revision string
		bucketMs int64
		count    int
	}{
		{"wrong_revision", func(b []byte) []byte { return b }, "rev-other", 50, 3},
		{"wrong_bucketMs", func(b []byte) []byte { return b }, "rev-valid", 100, 3},
		{"wrong_count", func(b []byte) []byte { return b }, "rev-valid", 50, 4},
		{"truncated", func(b []byte) []byte { return b[:len(b)-1] }, "rev-valid", 50, 3},
		{"extra_byte", func(b []byte) []byte { return append(b, 0) }, "rev-valid", 50, 3},
		{"wrong_magic", func(b []byte) []byte {
			b[0] = 'X'
			return b
		}, "rev-valid", 50, 3},
		{"bad_crc", func(b []byte) []byte {
			b[analysisPeaksHeaderSize] ^= 0x01
			return b
		}, "rev-valid", 50, 3},
		{"invalid_flag", func(b []byte) []byte {
			b[4] = 2
			crc := crc32.ChecksumIEEE(b[:len(b)-4])
			binary.LittleEndian.PutUint32(b[len(b)-4:], crc)
			return b
		}, "rev-valid", 50, 3},
		{"magnitude_out_of_range", func(b []byte) []byte {
			binary.LittleEndian.PutUint16(b[analysisPeaksHeaderSize:], analysisPeaksMaxMagnitude+1)
			crc := crc32.ChecksumIEEE(b[:len(b)-4])
			binary.LittleEndian.PutUint32(b[len(b)-4:], crc)
			return b
		}, "rev-valid", 50, 3},
	}

	for _, tc := range cases {
		t.Run("Decode_"+tc.name, func(t *testing.T) {
			buf := append([]byte(nil), valid...)
			buf = tc.mutate(buf)
			if _, ok := decodeAnalysisPeaks(buf, tc.revision, tc.bucketMs, tc.count); ok {
				t.Fatalf("expected decodeAnalysisPeaks to reject %s", tc.name)
			}
		})
	}
}

func makeSyntheticWaveform(count int) EditWaveform {
	peaks := make([]float64, count)
	for i := range peaks {
		peaks[i] = float64(i%32769) / analysisPeaksScale
	}
	return EditWaveform{
		BucketMs: 50,
		Peaks:    peaks,
		NoAudio:  false,
	}
}

func BenchmarkAnalysisPeaksEncode(b *testing.B) {
	wf := makeSyntheticWaveform(72000)
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if _, err := encodeAnalysisPeaks("bench-rev", wf); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkAnalysisPeaksDecode(b *testing.B) {
	wf := makeSyntheticWaveform(72000)
	encoded, err := encodeAnalysisPeaks("bench-rev", wf)
	if err != nil {
		b.Fatal(err)
	}
	b.SetBytes(int64(len(encoded)))
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if _, ok := decodeAnalysisPeaks(encoded, "bench-rev", wf.BucketMs, len(wf.Peaks)); !ok {
			b.Fatal("decode failed")
		}
	}
}

func BenchmarkAnalysisPeaksDecodeV1JSON(b *testing.B) {
	wf := makeSyntheticWaveform(72000)
	encoded, err := json.Marshal(editWaveformCacheEntry{
		Version:  editWaveformLegacyCacheVersion,
		Revision: "bench-rev",
		Waveform: wf,
	})
	if err != nil {
		b.Fatal(err)
	}
	b.SetBytes(int64(len(encoded)))
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		var entry editWaveformCacheEntry
		if err := json.Unmarshal(encoded, &entry); err != nil {
			b.Fatal(err)
		}
	}
}
