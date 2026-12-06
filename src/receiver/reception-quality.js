const clamp01 = (value) => Math.max(0, Math.min(1, value));
const finite = (value) => typeof value === 'number' && Number.isFinite(value);

/**
 * Estimate relative reception quality from the receiver's measured OFDM and
 * transport metrics. This is a 0–100 quality index, not calibrated RF power.
 */
export function calculateReceptionQuality(metrics, transport = null) {
  if (!metrics) return null;

  const components = [];
  if (finite(metrics.cpCorrelation)) {
    components.push({ value: clamp01((metrics.cpCorrelation - 0.35) / 0.45), weight: 0.25 });
  }
  if (finite(metrics.pilotCoherence)) {
    components.push({ value: clamp01((metrics.pilotCoherence - 0.65) / 0.3), weight: 0.3 });
  }
  if (finite(metrics.evmPercent)) {
    components.push({ value: clamp01((35 - metrics.evmPercent) / 30), weight: 0.45 });
  }
  if (!components.length) return null;

  const weight = components.reduce((sum, item) => sum + item.weight, 0);
  let quality = components.reduce((sum, item) => sum + item.value * item.weight, 0) / weight;

  if (transport) {
    const transportParts = [];
    if (finite(transport.syncScore)) transportParts.push({ value: clamp01(transport.syncScore), weight: 0.35 });
    const valid = finite(transport.validPackets) ? Math.max(0, transport.validPackets) : 0;
    const failed = finite(transport.failedPackets) ? Math.max(0, transport.failedPackets) : 0;
    if (valid + failed > 0) {
      transportParts.push({ value: valid / (valid + failed), weight: 0.65 });
    }
    if (transportParts.length) {
      const transportWeight = transportParts.reduce((sum, item) => sum + item.weight, 0);
      const transportQuality =
        transportParts.reduce((sum, item) => sum + item.value * item.weight, 0) / transportWeight;
      quality = quality * 0.75 + transportQuality * 0.25;
    } else if (transport.tmccFrames === 0) {
      quality = Math.min(quality, 0.49);
    }
  }

  // Without OFDM lock, a high-looking partial metric must not imply usable reception.
  if (metrics.locked === false) quality = Math.min(quality, 0.39);

  const score = Math.round(clamp01(quality) * 100);
  const label =
    score < 20 ? '受信困難' :
    score < 40 ? '不安定' :
    score < 60 ? '弱い' :
    score < 80 ? '実用圏' :
    score < 95 ? '良好' : '非常に良好';

  return { score, label };
}
