import type { LiveTransport } from '../media/live-transport.js';
export interface ReceptionResult {
  points: Float32Array;
  /** Pre-equalization FFT carrier samples, normalized for display. */
  raw: Float32Array;
  /** Bounded ADC-domain IQ samples captured before DC removal and tuning. */
  diagnostics: {
    inputIQ: Float32Array;
  };
  spectrum: { x: Float32Array; y: Float32Array };
  metrics: {
    locked: boolean;
    clearQpsk: boolean;
    cpCorrelation: number;
    pilotCoherence: number;
    pilotCoherenceSearch: number;
    pilotCoherenceValidation: number | null;
    pilotCoherenceAllSymbols: number;
    pilotSearchSymbols: number;
    pilotValidationSymbols: number;
    fractionalCfoHz: number;
    cfoTrackingDeviationHz: number;
    guard: number;
    guardCandidates: Record<number, number>;
    integerCfoBins: number;
    firstSpPhase: number;
    dataPoints: number;
    evmPercent: number | null;
    merDb: number | null;
    totalCfoHz: number;
    targetRfHz: number | null;
    requestedTunerRfHz: number | null;
    pllDerivedRfHz: number | null;
    pllDerivedRfErrorHz: number | null;
    requestedSampleRateHz: number | null;
    calculatedSampleRateHz: number;
    sampleRateCalculationDeltaHz: number | null;
    offset: number;
    clippedPercent: number;
    symbols: number;
    guardRatio: string;
    cfoDriftEstimateHz: number;
    cfoDriftUnweightedHz: number;
    cfoFirstEdgeHz: number;
    cfoLastEdgeHz: number;
    cfoEdgeSymbols: number;
    cpCoherenceAverage: number;
    cpCoherenceMinimum: number;
    cpLowConfidenceSymbols: number;
    cpLowConfidenceThreshold: number;
    cpFirstEdgeAverage: number;
    cpLastEdgeAverage: number;
    cpFirstEdgeLowConfidenceSymbols: number;
    cpLastEdgeLowConfidenceSymbols: number;
    cfoFirstEdgeReliableHz: number | null;
    cfoLastEdgeReliableHz: number | null;
    cfoFirstEdgeReliableSymbols: number;
    cfoLastEdgeReliableSymbols: number;
    stageTimingsMs: {
      spectrumMs: number;
      resampleAndMixMs: number;
      synchronizationMs: number;
      equalizationMs: number;
      transportDecodeMs?: number;
      workerTotalMs?: number;
    };
  };
  transport?: {
    bytes: Uint8Array;
    validPackets?: number;
    failedPackets?: number;
    correctedBytes?: number;
    tmccFrames: number;
    error?: string;
    parameters?: { rateIndex: number; interleave: number };
    viterbiFullPasses?: number;
    viterbiProbePasses?: number;
  };
}
export interface ProgramEvent {
  id: number;
  title: string;
  description: string;
  start: number | null;
  end: number | null;
}
export interface ProgramInformation {
  serviceId: number;
  stationName: string;
  current: ProgramEvent | null;
  next: ProgramEvent | null;
}
export interface ReceiverState {
  programInformation: ProgramInformation | null;
  status: string;
  connected: boolean;
  busy: boolean;
  running: boolean;
  error: string;
  logs: string[];
  result: ReceptionResult | null;
  stream: LiveTransport | null;
  dropped: number;
  latency: number;
  progress: number;
  recoveries: number;
  decodeMs: number;
  synchronization: {
    history: {
      sequence: number;
      timestamp: string;
      elapsedMs: number;
      captureIntervalMs: number | null;
      captureOverruns: number;
      droppedWindows: number;
      cpCorrelation: number | null;
      totalCfoHz: number | null;
      cfoDriftEstimateHz: number | null;
      pilotCoherence: number | null;
      locked: boolean | null;
      status: 'locked' | 'unlocked' | 'analysis-error';
      failureReason: string | null;
      recoveryMs: number | null;
    }[];
    stats: {
      windows: number;
      failures: number;
      analysisErrors: number;
      recoveries: number;
      consecutiveFailures: number;
      lastRecoveryMs: number | null;
      currentOutageMs: number;
    };
  };
  pipeline: {
    usbReadAvgMs: number;
    usbReadMaxMs: number;
    usbReads: number;
    captureIntervalMs: number;
    captureQueueWaitMs: number;
    captureOverruns: number;
    decodeMs: number;
    decodeLoadPercent: number;
    transportBytesPerSecond: number;
    playbackBufferedAheadSec: number | null;
    playbackReadyState: number;
    playbackWaitingEvents: number;
  };
}
export const initialState: ReceiverState;
export class Receiver {
  constructor(update: (state: ReceiverState) => void);
  connect(gain: number | null): Promise<void>;
  stop(): Promise<void>;
  start(channel: number, gain: number | null): Promise<void>;
  emit(patch: Partial<ReceiverState>): void;
  reportPlaybackMetrics(metrics: Partial<ReceiverState['pipeline']>): void;
  logError(message: string): void;
  recoverPlayback(stream: LiveTransport, message: string): void;
}
