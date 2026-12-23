package backend

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"hash/crc32"
	"math"
)

const (
	analysisPeaksMagic        = "AHW2"
	analysisPeaksHeaderSize   = 4 + 1 + sha256.Size + 8 + 4
	analysisPeaksTrailerSize  = 4
	analysisPeaksScale        = 32768.0
	analysisPeaksMaxMagnitude = 32768
)

func peakToMagnitude(peak float64) (uint16, bool) {
	if math.IsNaN(peak) || math.IsInf(peak, 0) || peak < 0 || peak > 1.0 {
		return 0, false
	}
	scaled := peak * analysisPeaksScale
	if scaled != math.Trunc(scaled) {
		return 0, false
	}
	return uint16(scaled), true
}

func encodeAnalysisPeaks(revision string, wf EditWaveform) ([]byte, error) {
	if wf.BucketMs <= 0 {
		return nil, fmt.Errorf("invalid waveform bucket duration: %d", wf.BucketMs)
	}

	var (
		noAudioFlag byte
		count       int
	)
	if wf.NoAudio {
		if len(wf.Peaks) != 0 {
			return nil, fmt.Errorf("no-audio waveform must have zero peaks, got %d", len(wf.Peaks))
		}
		noAudioFlag = 1
	} else {
		count = len(wf.Peaks)
		if count > editWaveformMaxBuckets {
			return nil, fmt.Errorf("waveform peak count %d exceeds max %d", count, editWaveformMaxBuckets)
		}
	}

	totalLen := analysisPeaksHeaderSize + count*2 + analysisPeaksTrailerSize
	buf := make([]byte, totalLen)

	copy(buf[0:4], analysisPeaksMagic)
	buf[4] = noAudioFlag
	revDigest := sha256.Sum256([]byte(revision))
	copy(buf[5:5+sha256.Size], revDigest[:])
	binary.LittleEndian.PutUint64(buf[37:45], uint64(wf.BucketMs))
	binary.LittleEndian.PutUint32(buf[45:49], uint32(count))

	offset := analysisPeaksHeaderSize
	for i := 0; i < count; i++ {
		mag, ok := peakToMagnitude(wf.Peaks[i])
		if !ok {
			return nil, fmt.Errorf("invalid waveform peak at index %d: %v", i, wf.Peaks[i])
		}
		binary.LittleEndian.PutUint16(buf[offset:offset+2], mag)
		offset += 2
	}

	checksum := crc32.ChecksumIEEE(buf[:offset])
	binary.LittleEndian.PutUint32(buf[offset:offset+analysisPeaksTrailerSize], checksum)
	return buf, nil
}

func decodeAnalysisPeaks(data []byte, revision string, bucketMs int64, count int) (EditWaveform, bool) {
	if bucketMs <= 0 || count < 0 || count > editWaveformMaxBuckets {
		return EditWaveform{}, false
	}
	minLen := analysisPeaksHeaderSize + analysisPeaksTrailerSize
	if len(data) < minLen {
		return EditWaveform{}, false
	}
	if string(data[0:4]) != analysisPeaksMagic {
		return EditWaveform{}, false
	}

	payloadEnd := len(data) - analysisPeaksTrailerSize
	expectedCRC := binary.LittleEndian.Uint32(data[payloadEnd:])
	if crc32.ChecksumIEEE(data[:payloadEnd]) != expectedCRC {
		return EditWaveform{}, false
	}

	noAudioFlag := data[4]
	if noAudioFlag != 0 && noAudioFlag != 1 {
		return EditWaveform{}, false
	}

	revDigest := sha256.Sum256([]byte(revision))
	if !bytes.Equal(data[5:5+sha256.Size], revDigest[:]) {
		return EditWaveform{}, false
	}

	storedBucketMs := binary.LittleEndian.Uint64(data[37:45])
	if storedBucketMs != uint64(bucketMs) {
		return EditWaveform{}, false
	}

	storedCount := binary.LittleEndian.Uint32(data[45:49])
	if noAudioFlag == 1 {
		if storedCount != 0 || len(data) != minLen {
			return EditWaveform{}, false
		}
		return EditWaveform{
			BucketMs: bucketMs,
			Peaks:    []float64{},
			NoAudio:  true,
		}, true
	}

	if int64(storedCount) != int64(count) {
		return EditWaveform{}, false
	}
	expectedLen := analysisPeaksHeaderSize + count*2 + analysisPeaksTrailerSize
	if len(data) != expectedLen {
		return EditWaveform{}, false
	}

	peaks := make([]float64, count)
	offset := analysisPeaksHeaderSize
	for i := 0; i < count; i++ {
		mag := binary.LittleEndian.Uint16(data[offset : offset+2])
		if mag > analysisPeaksMaxMagnitude {
			return EditWaveform{}, false
		}
		peaks[i] = float64(mag) / analysisPeaksScale
		offset += 2
	}

	return EditWaveform{
		BucketMs: bucketMs,
		Peaks:    peaks,
		NoAudio:  false,
	}, true
}
