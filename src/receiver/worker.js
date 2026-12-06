import { analyzeIQ } from './dsp.js';
import { decodeTransport } from './transport.js';
self.onmessage = ({ data }) => {
  try {
    const workerStarted = performance.now(),
      progress = (stage) => self.postMessage({ stage }),
      result = analyzeIQ(new Uint8Array(data.buffer), data.options, progress);
    if (data.options?.decode) {
      const transportStarted = performance.now();
      result.transport = decodeTransport(result.carriers, result.metrics, progress);
      result.metrics.stageTimingsMs.transportDecodeMs = performance.now() - transportStarted;
    }
    result.metrics.stageTimingsMs.workerTotalMs = performance.now() - workerStarted;
    delete result.carriers;
    const transfers = [
      result.spectrum.x.buffer,
      result.spectrum.y.buffer,
      result.correlation.buffer,
      result.raw.buffer,
      result.points.buffer,
      result.diagnostics.inputIQ.buffer,
    ];
    if (result.transport) transfers.push(result.transport.bytes.buffer);
    self.postMessage({ result }, transfers);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
