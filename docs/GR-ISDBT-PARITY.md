# gr-isdbt implementation parity

## Goal

Bring the browser receiver's ISDB-T processing into measurable agreement with
`git-artes/gr-isdbt` and the applicable ISDB-T specification. The acceptance
target is not a high diagnostic score: it is repeatable recovery of valid TMCC,
valid transport packets, and continuous playable output from real captures.

The reference README describes a GNU Radio receiver that outputs a Transport
Stream and supports full-segment and 1-seg reception. It also documents an
important limitation: transmission mode and guard interval are configured
manually before TMCC parameters are obtained. Therefore, reference parity does
not imply automatic mode detection unless that is implemented and tested
separately.

## Licensing boundary

This project is identified as Apache-2.0. `gr-isdbt` is GPL-3.0-or-later.
Do not copy or mechanically translate its implementation files into this
repository as part of an Apache-2.0 distribution without an explicit licensing
decision. Prefer an independent implementation from the ISDB-T specification,
using the reference as a behavioral oracle. If direct source translation is
later desired, first decide whether the combined distribution can and should
move to GPL-3.0-or-later, and review all inherited project contributions and
dependencies. This note is a project engineering constraint, not legal advice.

## Current diagnostic additions

- `synchronize()` now returns `cpCoherenceBySymbol`, a Float32Array containing
  the normalized CP coherence for every extracted OFDM symbol.
- `equalize()` now returns `pilotCandidateScores`, a Float32Array with 724
  entries. Entry `(integerCfoBins + 90) * 4 + firstSpPhase` is the score for
  that offset/phase candidate.
- These values are diagnostic-only. They do not change synchronization,
  equalization, CFO correction, lock thresholds, or transport decisions.
- Unit tests verify the array dimensions, numeric ranges, and that the selected
  pilot candidate is the maximum-scoring candidate.

## Parity work plan

| Stage | Reference area | Browser area | Required evidence |
|---|---|---|---|
| 1. IQ and sample-rate contract | GNU Radio source/sink chain | WebUSB capture, byte conversion, resampler | Identical IQ fixture and sample-count/timing checks |
| 2. OFDM synchronization | `ofdm_synchronization_impl.cc` | `dsp.js:synchronize` | CP correlation surface, timing peak, guard interval, FFT window and CFO compared on the same IQ |
| 3. Pilot and channel estimation | `pilot_signals_impl.cc` | `dsp.js:equalize` | PRBS sequence, active-carrier map, SP positions, phase, channel estimates and equalized constellation |
| 4. TMCC | `tmcc_decoder_impl.cc` | receiver TMCC decoder | Per-carrier DBPSK decisions, majority vote, 204-bit window, sync-word location and BCH parity result |
| 5. Carrier and FEC chain | demapper, bit/frequency/time/byte deinterleavers, Viterbi and RS blocks | demapper/FEC modules | Bit-exact intermediate vectors and known-answer tests per block |
| 6. TS assembly | GNU Radio TS output chain | transport parser/joiner/player | 188-byte sync, continuity counters, PAT/PMT, valid PES and sustained playback |
| 7. Runtime | GNU Radio scheduler and SDR source | WebUSB and browser scheduling | Read-latency histogram, outstanding-read age, capture cadence and zero unexplained sample gaps |

## Comparison rules

1. Use the same recorded complex IQ samples for both implementations. Live
   captures alone are not a valid algorithm comparison because the RF channel
   changes between runs.
2. Normalize sample representation, sample rate, frequency translation and
   initial sample index before comparing DSP outputs.
3. Compare intermediate arrays before comparing final quality metrics.
4. Keep reference and browser parameterization identical: mode, guard interval,
   active segment selection, carrier indexing and frame/symbol origin.
5. Do not tune thresholds to make a fixture pass. A mismatch must be explained
   by a documented convention, a defect, or an explicit supported difference.
6. Preserve the original fixture and expected reference output with provenance.
7. A stage is complete only after deterministic fixture tests and real-reception
   evidence agree.

## Immediate next work

1. Export per-symbol CP coherence and the complete pilot candidate score grid.
2. Add a deterministic pilot/PRBS and carrier-index test against values derived
   independently from the standard.
3. Add TMCC intermediate diagnostics without changing its decisions.
4. Build a small offline comparison harness that accepts one IQ fixture and
   records matching intermediate arrays from both receivers.
5. Only then correct algorithm mismatches, one processing block at a time.
