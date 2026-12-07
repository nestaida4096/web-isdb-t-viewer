# Receiver Stability and Real-Time Performance Roadmap

## Goal

Maintain reliable ISDB-T reception and continuous playback over long-running RTL-SDR sessions. Signal quality, synchronization, input continuity, decode throughput, and playback health must be evaluated separately so that a failure in one stage is not mistaken for a problem in another.

This roadmap prioritizes standards-correct processing and measurable diagnosis. Do not increase buffer capacity or change demodulation algorithms merely to hide symptoms; first identify the stage responsible.

## Stage 1 — Investigate synchronization stability

**Objective:** Determine why synchronization quality can change significantly between capture windows, and make the receiver's synchronization behavior observable over time.

Track time-series data for:

- CP correlation.
- Carrier frequency offset (CFO) and CFO drift.
- Pilot coherence.
- Synchronization success/failure frequency.
- Time required to recover synchronization after a failure.

Requirements:

- Record measurements per capture window with timestamps.
- Distinguish unavailable measurements from zero-valued measurements.
- Preserve enough history to correlate synchronization changes with input delays and dropped capture windows.
- Avoid changing synchronization thresholds or algorithms until the failure pattern is understood.

**Exit criteria:**

- Synchronization metrics can be inspected over time rather than only as the latest snapshot.
- Failure frequency and recovery duration can be measured.
- The causes of observed synchronization degradation are sufficiently isolated to plan a targeted correction.

## Stage 2 — Investigate USB input and buffering

**Objective:** Establish whether IQ data is being delivered, queued, and consumed continuously, and identify any input-side or queue-side starvation.

Measure:

- USB read latency: average, maximum, and distribution/percentiles.
- Outstanding USB read requests and their pending duration.
- IQ data received versus IQ data consumed, including rates and cumulative counts.
- Capture queue occupancy and high-water mark.
- Data gaps, dropped windows, overruns, and overwritten captures.

Requirements:

- Correlate input and queue measurements with Stage 1 synchronization time-series data.
- Distinguish USB transfer delay from decode backlog and playback starvation.
- Do not treat a larger buffer as a fix by itself; added capacity can merely accumulate latency while leaving a throughput deficit unresolved.

**Exit criteria:**

- Input rate, consumption rate, and queue occupancy are measurable.
- Data loss and overwrite events are attributable to a specific boundary where possible.
- USB input starvation can be distinguished from downstream processing backlog.

## Stage 3 — Stabilize the demodulation chain

**Objective:** Verify each demodulation stage independently and correct any standards or implementation defects without weakening ISDB-T processing requirements.

Review and validate, in order:

1. FFT and carrier extraction.
2. Scattered-pilot (SP) channel estimation.
3. Equalization.
4. TMCC decoding.
5. Viterbi decoding.
6. Reed-Solomon (RS) decoding.

Requirements:

- Verify each stage's input, output, indexing, ordering, and numerical conventions.
- Use deterministic synthetic tests and regression fixtures where available.
- Preserve standards-correct behavior; do not change expected test results merely to make tests pass.
- Compare stage metrics across stable and degraded reception intervals.

**Exit criteria:**

- Each stage has meaningful correctness tests.
- TMCC and FEC processing remain stable during sustained reception with a usable signal.
- Failures can be localized to a processing stage rather than inferred only from final playback.

## Stage 4 — Optimize real-time performance

**Objective:** Improve throughput and continuous playback while preserving the signal quality and demodulation correctness established in earlier stages.

Optimize:

- DSP processing.
- Viterbi and RS processing.
- Worker scheduling and contention.
- Buffering and data handoff.
- MPEG-TS delivery and continuous video playback.

Requirements:

- Use repeatable benchmarks and representative reception data.
- Measure processing time against the actual capture interval and input rate.
- Avoid optimizations that silently drop data, reduce correctness, or conceal latency growth.
- Validate long-running reception, not only short successful playback.

**Exit criteria:**

- Processing keeps pace with the incoming data over sustained runs.
- Capture queues do not continually grow or empty.
- No recurring buffer starvation, unexplained capture loss, or playback interruption occurs during the agreed validation period.
- Demodulation quality remains within the project's measured acceptance criteria.

## Execution order and working rules

1. Start with Stage 1 and Stage 2. They may proceed in parallel because synchronization and input/buffer behavior need to be correlated.
2. Proceed to Stage 3 once the relevant input and synchronization behavior is sufficiently characterized; revisit earlier stages if evidence points backward.
3. Proceed to Stage 4 after correctness and stability are established.
4. For each change: inspect the current implementation, isolate the cause, define the intended behavior, implement the smallest justified change, add or update tests, and report verification results.
5. Do not claim real-hardware validation unless it has actually been performed with RTL-SDR hardware.
6. Keep signal-quality failures, input starvation, decode backlog, and playback starvation as separate diagnostic categories.

## Current status

### Stage 1 — In progress

- Added a rolling history of up to 120 analyzed capture windows with capture-completion timestamps.
- Each history sample records CP correlation, total residual CFO, CFO drift estimate, pilot coherence, lock state, and failure reason.
- Each sample is timestamped at capture completion and includes the capture interval plus cumulative dropped-window and capture-overrun counters for correlation.
- Added per-session counts for analyzed windows, synchronization failures, analysis errors (kept separate from signal lock loss), recovery events, consecutive failures, last recovery duration, and the outage duration at the latest sample.
- Added a synchronization history table and summary counters to the UI.
- Included synchronization history and counters in the copyable diagnostic bundle (schema version 2).
- Added unit tests for lock loss/recovery accounting, analysis errors, history bounds, and initial-state isolation.
- Pilot search still uses the first 100 symbols for candidate selection, preserving the existing lock-decision input. Added separate held-out validation coherence (remaining symbols) and fixed-candidate all-symbol coherence metrics to expose search optimism without changing synchronization decisions.
- Added synthetic-test assertions for search/validation sample counts, finite bounded coherence values, and captures too short to have a held-out range.
- Added CFO confidence diagnostics without changing the correction path: weighted and unweighted first/last-edge drift estimates, edge CFO values, average/minimum CP coherence, and the number of symbols below the existing 0.15 confidence threshold. The UI displays these side by side to show whether weak CP observations materially affect the drift estimate.
- A real RTL-SDR snapshot showed weighted CFO drift -4.94 Hz versus unweighted -22.00 Hz, with 190/3350 symbols below CP coherence 0.15. The aggregate count does not reveal whether low-confidence symbols are concentrated in the first or last drift-estimation edge window, so edge-specific coherence averages and low-confidence counts were added before deciding whether the estimator needs adjustment. A subsequent live capture showed a strong asymmetry: first-edge CP coherence 0.936 with 0/335 low-confidence symbols, versus last-edge coherence 0.095 with 292/335 low-confidence symbols. The existing drift estimator weights edge CFO samples by raw coherence, while the local per-symbol correction uses a separate confidence ramp. Added diagnostics that calculate first/last edge CFO using only samples at or above the existing 0.15 threshold; this is diagnostic-only and does not alter tracking. The same snapshot had decode load 113.2% and zero TS output; treat throughput pressure and failed demodulation as separate findings.
- Added synthetic regression assertions that clean constant-CFO observations keep weighted and unweighted drift estimates close, and that drift captures expose finite CFO/coherence confidence metrics.
- The first local verification run reported one test failure in post-recovery outage accounting and one lint error in the playback metrics callback dependency list; both issues have been corrected in follow-up commits.
- The build passed in that run. The full test suite and lint must be rerun against the follow-up fixes; this stage is not complete until those checks pass and the time-series data is reviewed during real reception.

### Stage 2 — Pending

- Existing USB latency and capture-overrun snapshot metrics remain available.
- USB request backlog, IQ receive/consume accounting, latency distribution, and queue occupancy history are not yet implemented or verified.

### Stage 3 — Pending

- No new demodulation-chain changes are included in this Stage 1 work.

### Stage 4 — Pending

- No further real-time optimization is included in this Stage 1 work.

The current diagnostics are implementation progress, not evidence of successful real-hardware validation. No stage is marked complete.
