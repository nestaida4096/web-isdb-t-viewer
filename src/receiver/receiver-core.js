import { ProgramInformation } from './program-information.js';
import { ProgramAssociation } from '../media/program-association.js';
import { LiveTransport, TransportJoiner } from '../media/live-transport.js';
import { channels } from './channels.js';
import RtlSdr from '../radio/rtlsdr.js';
import { SAMPLE_RATE, TUNER_OFFSET } from './dsp.js';

export const initialState = {
  status: 'Disconnected',
  connected: false,
  busy: false,
  running: false,
  error: '',
  logs: [],
  result: null,
  stream: null,
  programInformation: null,
  dropped: 0,
  latency: 0,
  progress: 0,
  recoveries: 0,
  decodeMs: 0,
  synchronization: {
    history: [],
    stats: {
      windows: 0,
      failures: 0,
      analysisErrors: 0,
      recoveries: 0,
      consecutiveFailures: 0,
      lastRecoveryMs: null,
      currentOutageMs: 0,
    },
  },
  pipeline: {
    usbReadAvgMs: 0,
    usbReadMaxMs: 0,
    usbReads: 0,
    captureIntervalMs: 0,
    captureQueueWaitMs: 0,
    captureOverruns: 0,
    decodeMs: 0,
    decodeLoadPercent: 0,
    transportBytesPerSecond: 0,
    playbackBufferedAheadSec: null,
    playbackReadyState: 0,
    playbackWaitingEvents: 0,
  },
};
export class Receiver {
  constructor(update) {
    this.update = update;
    this.state = { ...initialState };
    this.jobs = new Set();
    this.programInformation = new ProgramInformation();
    this.epoch = 0;
  }
  recordSynchronization(metrics, failureReason = null, now = performance.now(), timestamp = Date.now(), captureContext = {}) {
    const previous = this.state.synchronization;
    const previousStats = previous.stats;
    const analysisError = Boolean(failureReason) || !metrics;
    const failed = !analysisError && metrics.locked === false;
    let outageStartedAt = this.syncOutageStartedAt ?? null;
    let recoveryMs = null;

    if (failed) {
      if (outageStartedAt === null) outageStartedAt = now;
      this.syncOutageStartedAt = outageStartedAt;
    } else if (!analysisError && metrics?.locked) {
      if (outageStartedAt !== null) {
        recoveryMs = Math.max(0, now - outageStartedAt);
        outageStartedAt = null;
        this.syncOutageStartedAt = null;
      }
    }

    const reason = failureReason ??
      (metrics?.locked ? null :
        metrics?.cpCorrelation <= 0.5 ? 'CP correlation below lock threshold' :
        metrics?.pilotCoherence <= 0.8 ? 'Pilot coherence below lock threshold' :
        'Synchronization quality below lock criteria');
    const sample = {
      sequence: previousStats.windows + 1,
      timestamp: new Date(timestamp).toISOString(),
      elapsedMs: Math.max(0, now - (this.syncSessionStartedAt ?? now)),
      captureIntervalMs: captureContext.captureIntervalMs ?? null,
      captureOverruns: captureContext.captureOverruns ?? this.state.pipeline.captureOverruns,
      droppedWindows: captureContext.droppedWindows ?? this.state.dropped,
      cpCorrelation: metrics?.cpCorrelation ?? null,
      totalCfoHz: metrics?.totalCfoHz ?? null,
      cfoDriftEstimateHz: metrics?.cfoDriftEstimateHz ?? null,
      pilotCoherence: metrics?.pilotCoherence ?? null,
      locked: analysisError ? null : Boolean(metrics.locked),
      status: analysisError ? 'analysis-error' : failed ? 'unlocked' : 'locked',
      failureReason: analysisError || failed ? reason : null,
      recoveryMs,
    };
    const stats = {
      windows: previousStats.windows + 1,
      failures: previousStats.failures + (failed ? 1 : 0),
      analysisErrors: previousStats.analysisErrors + (analysisError ? 1 : 0),
      recoveries: previousStats.recoveries + (recoveryMs === null ? 0 : 1),
      consecutiveFailures: failed ? previousStats.consecutiveFailures + 1 :
        !analysisError && metrics?.locked ? 0 : previousStats.consecutiveFailures,
      lastRecoveryMs: recoveryMs ?? previousStats.lastRecoveryMs,
      currentOutageMs: outageStartedAt !== null ? Math.max(0, now - outageStartedAt) : 0,
    };
    this.emit({
      synchronization: {
        history: [...previous.history, sample].slice(-120),
        stats,
      },
    });
    return sample;
  }
  reportPlaybackMetrics(metrics) {
    this.emit({ pipeline: { ...this.state.pipeline, ...metrics } });
  }
  emit(patch) {
    const previousError = this.state.error;
    this.state = { ...this.state, ...patch };
    if (patch.error && patch.error !== previousError) this.logError(patch.error);
    else this.update(this.state);
  }
  log(message) {
    this.emit({ logs: [...this.state.logs.slice(-199), message] });
  }
  logError(message) {
    console.error(message);
    this.log(`[ERROR] ${message}`);
  }
  recoverPlayback(stream, message) {
    if (!this.state.running || this.state.stream !== stream || stream.closed) return;
    stream.close();
    this.logError(message);
    this.log('Reinitializing playback; waiting for the next keyframe');
    this.emit({ stream: new LiveTransport(), recoveries: this.state.recoveries + 1 });
  }
  async connect(gain) {
    if (this.state.busy || this.device) return;
    const epoch = ++this.epoch;
    this.emit({ busy: true, error: '', status: 'Connecting' });
    let device;
    try {
      const permitted = await RtlSdr.getDevices();
      device = permitted.length === 1 ? permitted[0] : await RtlSdr.requestDevice();
      if (epoch !== this.epoch) return;
      await device.open({ ppm: 0, gain });
      if (epoch !== this.epoch) {
        await device.abort();
        return;
      }
      this.device = device;
      this.usb = typeof navigator !== 'undefined' ? navigator.usb : null;
      this.onDisconnect = (event) => {
        if (event.device !== device._usbDevice?._device) return;
        this.emit({ error: 'RTL-SDR disconnected. Reconnect the receiver.' });
        void this.stop();
      };
      this.usb?.addEventListener('disconnect', this.onDisconnect);
      this.emit({ connected: true, status: 'Ready' });
    } catch (error) {
      await device?.abort().catch(() => {});
      if (epoch === this.epoch)
        this.emit({
          error: error.name === 'NotFoundError' ? '' : error.message,
          status: 'Disconnected',
        });
    } finally {
      if (epoch === this.epoch) this.emit({ busy: false });
    }
  }
  stop() {
    if (this.stopping) return this.stopping;
    ++this.epoch;
    this.pending = null;
    this.state.stream?.close();
    for (const job of this.jobs) job.cancel();
    this.jobs.clear();
    const device = this.device;
    this.device = null;
    if (this.onDisconnect) this.usb?.removeEventListener('disconnect', this.onDisconnect);
    this.onDisconnect = null;
    this.emit({
      running: false,
      connected: false,
      busy: true,
      status: 'Stopping',
      progress: 0,
      stream: null,
      programInformation: null,
    });
    this.stopping = Promise.resolve()
      .then(() => device?.abort())
      .catch((error) => this.log(error.message))
      .finally(() => {
        this.stopping = null;
        this.emit({ busy: false, status: 'Disconnected' });
      });
    return this.stopping;
  }
  analyze(bytes, options) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      const finish = () => {
        clearTimeout(timer);
        worker.terminate();
        this.jobs.delete(job);
      };
      const job = {
        cancel: () => {
          finish();
          reject(new Error('Cancelled'));
        },
      };
      const timer = setTimeout(() => {
        finish();
        reject(new Error('Decoder timed out'));
      }, 90000);
      this.jobs.add(job);
      worker.onmessage = ({ data }) => {
        if (data.stage) {
          this.emit({ status: data.stage });
          return;
        }
        finish();
        if (data.error) reject(new Error(data.error));
        else resolve(data.result);
      };
      worker.onerror = (event) => {
        finish();
        reject(new Error(event.message || 'Decoder worker failed'));
      };
      worker.postMessage({ buffer: bytes.buffer, options }, [bytes.buffer]);
    });
  }
  async start(channel, gain) {
    if (!this.device || this.state.busy || this.state.running) return;
    const station = channels.find((station) => station.channel === channel);
    if (!station) {
      this.emit({ error: 'Choose a physical channel from 13 to 52' });
      return;
    }
    const epoch = ++this.epoch,
      device = this.device;
    this.joiner = new TransportJoiner();
    this.association = new ProgramAssociation();
    this.programInformation = new ProgramInformation();
    const stream = new LiveTransport();
    this.emit({
      stream,
      programInformation: null,
      running: true,
      busy: true,
      error: '',
      result: null,
      dropped: 0,
      latency: 0,
      recoveries: 0,
      decodeMs: 0,
      pipeline: { ...initialState.pipeline },
      synchronization: {
        history: [],
        stats: { ...initialState.synchronization.stats },
      },
      status: 'Tuning',
    });
    this.processing = false;
    this.syncSessionStartedAt = performance.now();
    this.syncOutageStartedAt = null;
    try {
      await device.setGain(gain);
      const sampleRate = await device.setSampleRate(SAMPLE_RATE);
      const requestedTunerFrequency = station.center + TUNER_OFFSET;
      const tuned = await device.setCenterFrequency(requestedTunerFrequency);
      await device.resetBuffer();
      if (epoch !== this.epoch) return;
      const options = {
        sampleRate,
        offset: tuned - station.center,
        decode: true,
        tuning: {
          targetRfHz: station.center,
          requestedTunerRfHz: requestedTunerFrequency,
          pllDerivedRfHz: tuned,
          requestedSampleRateHz: SAMPLE_RATE,
          calculatedSampleRateHz: sampleRate,
        },
      };
      this.emit({ busy: false, status: 'Receiving' });
      // Four-second windows retain a one-second overlap for transport joining.
      // The remaining ~3.8 seconds still exceed the maximum time-interleaver
      // acquisition transient while reducing repeated DSP/FEC work by one third.
      const block = 32768,
        count = 250,
        stride = 187;
      let bytes = new Uint8Array(count * block * 2),
        index = 0,
        capturedAt = Date.now(),
        lastCaptureAt = 0,
        readCount = 0,
        readAverageMs = 0,
        readMaxMs = 0;
      // Keep USB reads outstanding even while workers decode the previous capture.
      const read = () => {
        const started = performance.now();
        return device.readSamples(block).then(
          (data) => ({ data, elapsedMs: performance.now() - started }),
          (error) => ({ error, elapsedMs: performance.now() - started }),
        );
      };
      const reads = Array.from({ length: 4 }, read);
      while (epoch === this.epoch) {
        let timer;
        const packet = await Promise.race([
          reads.shift(),
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(new Error('USB read timed out. Reconnect the receiver.')),
              5000,
            );
          }),
        ]).finally(() => clearTimeout(timer));
        if (epoch !== this.epoch) break;
        if (packet.error) throw packet.error;
        readCount++;
        readAverageMs += (packet.elapsedMs - readAverageMs) / readCount;
        readMaxMs = Math.max(readMaxMs, packet.elapsedMs);
        if (readCount % 16 === 0) {
          this.emit({
            pipeline: {
              ...this.state.pipeline,
              usbReadAvgMs: readAverageMs,
              usbReadMaxMs: readMaxMs,
              usbReads: readCount,
            },
          });
        }
        if (packet.data.byteLength !== block * 2)
          throw new Error('Short USB read. Reconnect the receiver.');
        reads.push(read());
        bytes.set(new Uint8Array(packet.data), index++ * block * 2);
        if (index % 16 === 0) this.emit({ progress: (index / count) * 100 });
        // Reception metrics are published by the full decode in drain().
        // Avoid a second, overlapping DSP worker for periodic monitor samples:
        // it competes for CPU with transport decoding and can make capture
        // windows fall behind. The full decode already produces the same
        // spectrum and OFDM metrics together with transport results.
        if (index === count) {
          const now = performance.now();
          const captureIntervalMs = lastCaptureAt ? now - lastCaptureAt : 0;
          lastCaptureAt = now;
          const captureWasOverwritten = Boolean(this.pending);
          const captureOverruns = this.state.pipeline.captureOverruns + (captureWasOverwritten ? 1 : 0);
          const droppedWindows = this.state.dropped + (captureWasOverwritten ? 1 : 0);
          if (captureWasOverwritten) this.emit({ dropped: droppedWindows });
          const overlap = bytes.slice(stride * block * 2);
          this.pending = { bytes, options, capturedAt, capturedAtWall: Date.now(), enqueuedAt: now, captureIntervalMs, captureOverruns, droppedWindows };
          this.emit({
            pipeline: {
              ...this.state.pipeline,
              captureIntervalMs,
              captureOverruns,
            },
          });
          void this.drain(epoch);
          bytes = new Uint8Array(count * block * 2);
          bytes.set(overlap);
          index = count - stride;
          capturedAt += ((stride * block) / sampleRate) * 1000;
        }
      }
    } catch (error) {
      if (epoch === this.epoch) {
        this.emit({ error: error.message });
        await this.stop();
      }
    }
  }
  async drain(epoch) {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.pending && epoch === this.epoch) {
        const capture = this.pending;
        this.pending = null;
        const queueWaitMs = Math.max(0, performance.now() - capture.enqueuedAt);
        this.emit({
          pipeline: { ...this.state.pipeline, captureQueueWaitMs: queueWaitMs },
        });
        let analysisCompleted = false;
        try {
          const decodeStarted = performance.now();
          const result = await this.analyze(capture.bytes, capture.options);
          analysisCompleted = true;
          if (epoch !== this.epoch) return;
          this.recordSynchronization(result.metrics, null, capture.enqueuedAt, capture.capturedAtWall, capture);
          const decodeElapsedMs = performance.now() - decodeStarted;
          const budgetMs = capture.captureIntervalMs || (187 * 32768 / capture.options.sampleRate) * 1000;
          const transportBytes = result.transport?.bytes?.length ?? 0;
          this.emit({
            result,
            decodeMs: decodeElapsedMs,
            pipeline: {
              ...this.state.pipeline,
              decodeMs: decodeElapsedMs,
              decodeLoadPercent: (decodeElapsedMs / budgetMs) * 100,
              transportBytesPerSecond: transportBytes / Math.max(0.001, budgetMs / 1000),
            },
          });
          if (!result.transport.bytes.length) {
            this.emit({ status: 'Searching', error: result.transport.error });
            continue;
          }
          const joined = this.joiner.push(result.transport.bytes);
          if (joined.discontinuity) {
            this.programInformation.resetFragments();
            // A transport gap does not invalidate the MSE pipeline. Keep the
            // current player alive so it can resume on subsequent valid TS
            // packets instead of rebuilding its startup buffer on every gap.
            this.log('Transport discontinuity: continuing playback with recovered packets');
          }
          const playable = this.association.push(joined.bytes);
          this.emit({
            programInformation: this.programInformation.push(
              joined.bytes,
              this.association.program?.number,
            ),
          });
          this.state.stream.write(playable);
          if (!playable.length) this.log('Waiting for a one-seg PMT');
          this.emit({
            error: '',
            status: 'Receiving',
            latency: (Date.now() - capture.capturedAt) / 1000,
          });
        } catch (error) {
          if (epoch === this.epoch) {
            if (!analysisCompleted)
              this.recordSynchronization(null, error.message || 'DSP analysis failed', capture.enqueuedAt, capture.capturedAtWall, capture);
            this.emit({ error: error.message, status: 'Searching' });
          }
        }
      }
    } finally {
      if (epoch === this.epoch) this.processing = false;
    }
  }
}
