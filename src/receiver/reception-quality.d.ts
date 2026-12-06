export interface ReceptionMetrics {
  cpCorrelation?: number | null;
  pilotCoherence?: number | null;
  evmPercent?: number | null;
  locked?: boolean;
}

export interface ReceptionTransportMetrics {
  syncScore?: number | null;
  validPackets?: number | null;
  failedPackets?: number | null;
  tmccFrames?: number | null;
}

/**
 * Estimate relative reception quality from measured OFDM and transport metrics.
 * Returns null until at least one usable OFDM metric is available.
 */
export function calculateReceptionQuality(
  metrics: ReceptionMetrics | null | undefined,
  transport?: ReceptionTransportMetrics | null,
): { score: number; label: string } | null;
