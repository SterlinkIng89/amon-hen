# Visual Pause Analysis: 64-bit dHash Evaluation

## Summary & Recommendation

**Recommendation: Reject dHash for production rollout (retain existing pixel scorer).**

- On a full **1-hour synthetic stream** (720 grayscale frames at 1/5 fps, `160x90`), the existing pixel scorer (`pixel_ref`) takes only **31.1 ms** median total scoring time. Replacing it with `dhash_only` (**16.9 ms**, -45.7% scoring) or `dhash_prefilter` (**22.3 ms**, -28.4% scoring) saves only **~9–14 ms per hour of video**.
- On end-to-end FFmpeg decode + score benchmarks across 3 rotated rounds (`-count=3`), median end-to-end change versus `pixel_ref` ranged from **-5.9% to +4.0%**, failing the **>= 10% median end-to-end improvement** adoption gate on every held-out fixture.
- Unit tests confirm that 9x8 dHash produces **exact collisions** on distinct flat scenes (e.g., flat luma `40` vs `210` both hash to `0x0`) and is **blind to uniform brightness shifts** (`+35` luma shift on a gradient preserves Hamming distance `0` while pixel `meanDiff=32.58`, `changedFrac=0.925`). Matching fingerprints therefore do not prove stillness.
- **Limitation:** No real hour-plus local capture file was provided (`AMON_HEN_DHASH_LONG_MEDIA` was unset). While a synthetic 1-hour stream confirmed bounded memory (`~30 KB` total alloc) and negligible scoring cost, real high-bitrate 1080p/4K captures were not tested.

No production detector, cache, review, or export code was modified. All experiments live in `backend/pause_dhash_test.go`.

## Commands

Run from the repository root:

```powershell
# Unit tests, calibration/held-out sweep, synthetic 1h memory check, and existing variants
go test ./backend -run 'TestPauseDHash|TestAnalysisVariants' -count=1 -v

# Isolated scoring + 3-round rotated end-to-end benchmark
go test ./backend -run '^$' -bench BenchmarkPauseDHash -benchmem -benchtime=1x -count=3
```

To include a real hour-plus local recording without committing large media:

```powershell
$env:AMON_HEN_DHASH_LONG_MEDIA = "C:\path\to\long-recording.mp4"
go test ./backend -run TestPauseDHash/optional_real_hour_plus_media -count=1 -v
```

## Environment

- **OS / Architecture**: `windows/amd64`
- **CPU**: AMD Ryzen 5 5600X 6-Core Processor (`GOMAXPROCS=12`)
- **Memory**: 31.9 GB RAM
- **Go**: `go1.26.1 windows/amd64`
- **FFmpeg**: `8.0.1-full_build-www.gyan.dev` (`gcc 15.2.0`, `libavutil 60.8.100`, `libavcodec 62.11.100`, `libavformat 62.3.100`, `libavfilter 11.4.100`)
- **Codec / Resolution / GOP (synthetic fixtures)**: H.264 (`libx264 -preset ultrafast -pix_fmt yuv420p`), `320x180`, 5 fps, mono 16 kHz AAC audio. Calibration fixtures use `-g 10` (2 s GOP); held-out fixtures use `-g 25` (5 s GOP).
- **Sampling schedule**: Identical across all variants (`fps=1/5,scale=160:90,format=gray`, verified via identical input frame stream SHA-256).
- **Warm-up & cache state**: `BenchmarkPauseDHash` uses isolated temp directories with no pause cache hits; end-to-end runs execute 3 rotated orders per benchmark invocation (`{pixel_ref, dhash_only, dhash_prefilter}`, `{dhash_only, dhash_prefilter, pixel_ref}`, `{dhash_prefilter, pixel_ref, dhash_only}`).

## Unit Test Results (`TestPauseDHash`)

All 7 executable subtests passed; `optional_real_hour_plus_media` skipped explicitly because `AMON_HEN_DHASH_LONG_MEDIA` was unset.

| Subtest | Result | Key Observation |
|---|---|---|
| `constant_and_flat_scenes_collide` | Pass | Flat `40` and flat `210` both hash to `0x0` (Hamming `0`) while pixel `meanDiff=170.0`. |
| `brightness_shift_preserves_hash` | Pass | `+35` uniform brightness shift on horizontal gradient keeps Hamming distance `0` (`0x0` vs `0x0`) while pixel `meanDiff=32.58`, `changedFrac=0.925`. |
| `opposite_gradients_max_distance` | Pass | Left-to-right vs right-to-left horizontal gradients yield Hamming distance `64`. |
| `small_hud_animation_and_camera_motion` | Pass | Small `8x8` white HUD box yields Hamming distance `1`; `24px` horizontal pan yields Hamming distance `16`. |
| `synthetic_one_hour_bounded_memory` | Pass | 720 frames (3600 s @ 1/5 fps): all 3 variants match candidate `[1200000, 1805000]` ms with `~30 KB` total allocation. |
| `calibration_and_heldout_sweep` | Pass | Locked threshold `0` from calibration sweep (`0, 2, 4, 8`). All calibration and held-out fixtures reported `FP=0, FN=0, startErr=0ms, endErr=0ms`. |
| `optional_real_hour_plus_media` | **Skipped** | `AMON_HEN_DHASH_LONG_MEDIA` not set. |

### Pre-existing Note on `TestAnalysisVariants`

When running `go test ./backend -run 'TestPauseDHash|TestAnalysisVariants' -count=1 -v`, `TestAnalysisVariants` passed 10/13 subtests (`failure_cleanup`, `short_gop`, `long_gop`, `irregular_kf`, `vfr`, `dark_scene`, `hidden_motion`, `cursor_change`, `offset_audio`, `trailing_menu`) and failed on `interval_119s`, `interval_120s`, and `interval_121s` with `gpu_cuda` reporting `FP=1` relative to `sw_ref` (which returned `0` candidates). That mismatch predates this evaluation (it stems from `gpu_cuda` in `backend/analysis_variants_test.go` calling the older global-only scorer rather than the production sparse/regional pipeline) and was left untouched to avoid out-of-scope changes.

## Benchmark Results (`BenchmarkPauseDHash`)

### 1. Isolated 1-Hour Scoring (No FFmpeg I/O)

720 synthetic grayscale frames (`160x90`, 3600 s @ 1/5 fps, threshold `0`). Includes deterministic 9x8 integer box-average reduction + 64-bit Hamming distance.

| Variant | Run 1 (µs) | Run 2 (µs) | Run 3 (µs) | Median (µs) | vs `pixel_ref` | TotalAlloc (B) | PixelChecks | FastRejects |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `pixel_ref` | 32,604.4 | 31,068.1 | 28,084.8 | **31,068.1** | Baseline | 30,232–30,552 | 719 | 0 |
| `dhash_only` | 17,655.8 | 16,866.8 | 16,245.2 | **16,866.8** | -45.7% | 30,552 | 0 | 0 |
| `dhash_prefilter` | 25,252.7 | 22,255.1 | 21,287.0 | **22,255.1** | -28.4% | 30,232–30,552 | 120 | 599 |

### 2. End-to-End FFmpeg Decode + Score (Held-Out Set)

Each `-count` invocation executes 3 rotated rounds per fixture and reports the median wall time. The table shows the median across all 3 `-count=3` invocations. All runs used `1` FFmpeg decoder start per variant and matched input frame SHA-256 exactly.

| Fixture | Duration | Variant | Count 1 (ms) | Count 2 (ms) | Count 3 (ms) | Median (ms) | vs `pixel_ref` | FP | FN | Start/End Err (ms) | Gate (>= 10% faster) |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `hold_static_with_audio` | 160 s | `pixel_ref` | 89.00 | 90.34 | 86.06 | **89.00** | +0.0% | 0 | 0 | 0 / 0 | Baseline |
| `hold_static_with_audio` | 160 s | `dhash_only` | 85.82 | 94.67 | 86.48 | **86.48** | +2.8% | 0 | 0 | 0 / 0 | **Fail** |
| `hold_static_with_audio` | 160 s | `dhash_prefilter` | 82.32 | 85.47 | 87.55 | **85.47** | +4.0% | 0 | 0 | 0 / 0 | **Fail** |
| `hold_quiet_moving` | 145 s | `pixel_ref` | 112.5 | 124.3 | 111.2 | **112.5** | +0.0% | 0 | 0 | 0 / 0 | Baseline |
| `hold_quiet_moving` | 145 s | `dhash_only` | 116.9 | 119.1 | 121.1 | **119.1** | -5.9% | 0 | 0 | 0 / 0 | **Fail** |
| `hold_quiet_moving` | 145 s | `dhash_prefilter` | 119.5 | 108.3 | 111.2 | **111.2** | +1.2% | 0 | 0 | 0 / 0 | **Fail** |
| `hold_two_pauses` | 295 s | `pixel_ref` | 104.9 | 119.0 | 111.6 | **111.6** | +0.0% | 0 | 0 | 0 / 0 | Baseline |
| `hold_two_pauses` | 295 s | `dhash_only` | 109.9 | 114.6 | 99.67 | **109.9** | +1.5% | 0 | 0 | 0 / 0 | **Fail** |
| `hold_two_pauses` | 295 s | `dhash_prefilter` | 114.7 | 110.4 | 103.4 | **110.4** | +1.1% | 0 | 0 | 0 / 0 | **Fail** |

Overall Go benchmark allocation metrics: `80,304–80,552 B/op`, `1,086–1,094 allocs/op` across `BenchmarkPauseDHash-12` (dominated by fixture setup/tracking structs, bounded on long runs).

## Limitations & Uncertainty

1. **No real hour-plus capture file tested**: `AMON_HEN_DHASH_LONG_MEDIA` was unset in this environment. Real gameplay recordings with H.264/HEVC/AV1 compression artifacts, film grain, or animated UI noise may cause different Hamming distances and false-reject rates.
2. **Synthetic resolution & decoder path**: The held-out benchmark decodes `320x180` synthetic H.264 via FFmpeg's `buildLegacyPauseArgs` path so every variant sees byte-identical frames. In production, FFmpeg decoding and demuxing dominate wall-clock time even more heavily on 1080p/4K captures, which would shrink the already-tiny ~9–14 ms/hour scoring delta even further.
3. **Why `dhash_only` is unsafe**: Distinct flat or low-texture scenes share `dHash=0x0`, and uniform brightness shifts keep Hamming distance `0`, so `dhash_only` cannot safely replace pixel verification for stillness detection.
4. **Why `dhash_prefilter` is not worth the complexity**: Even when it fast-rejects 83% of frames (599/719 on the 1-hour synthetic stream), end-to-end savings stay well below 10% because scoring is already ~0.03 s per hour of video.
