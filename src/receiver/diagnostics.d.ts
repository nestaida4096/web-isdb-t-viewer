import type { ReceiverState } from './receiver.d.ts';

export function serializeDiagnosticValue(value: unknown): unknown;
export function buildDiagnosticPayload(options: {
  state: ReceiverState;
  channel: string;
  gain: string;
  iqStage: 'input' | 'fft' | 'equalized';
  environment: Record<string, unknown>;
  capturedAt?: string;
}): Record<string, unknown>;
