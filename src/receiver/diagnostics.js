export function serializeDiagnosticValue(value) {
  if (value == null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (ArrayBuffer.isView(value)) return Array.from(value, (item) => serializeDiagnosticValue(item));
  if (value instanceof ArrayBuffer) return Array.from(new Uint8Array(value));
  if (Array.isArray(value)) return value.map(serializeDiagnosticValue);
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => typeof item !== 'function' && item !== undefined)
        .map(([key, item]) => [key, serializeDiagnosticValue(item)]),
    );
  }
  return null;
}

export function buildDiagnosticPayload({
  state,
  channel,
  gain,
  iqStage,
  environment,
  capturedAt = new Date().toISOString(),
}) {
  return {
    format: 'web-isdb-t-viewer-diagnostics',
    schemaVersion: 3,
    capturedAt,
    application: {
      repository: 'nestaida4096/web-isdb-t-viewer',
      branch: 'perf/receiver-throughput-and-pilot-tracking',
    },
    environment: serializeDiagnosticValue(environment),
    configuration: {
      physicalChannel: Number(channel),
      gain: gain === 'auto' ? 'auto' : Number(gain),
      selectedIqStage: iqStage,
    },
    receiver: serializeDiagnosticValue({
      status: state.status,
      connected: state.connected,
      busy: state.busy,
      running: state.running,
      error: state.error,
      droppedWindows: state.dropped,
      playbackRecoveries: state.recoveries,
      decodeMs: state.decodeMs,
      pipeline: state.pipeline,
      synchronization: state.synchronization,
      latency: state.latency,
      progress: state.progress,
      programInformation: state.programInformation,
      logs: state.logs,
    }),
    // Preserve every result field and every typed-array sample, including the
    // complete transport stream, rather than exporting only a short preview.
    result: serializeDiagnosticValue(state.result),
  };
}
