import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDiagnosticPayload, serializeDiagnosticValue } from '../src/receiver/diagnostics.js';

test('serializes nested typed arrays without dropping samples', () => {
  assert.deepEqual(
    serializeDiagnosticValue({
      input: new Float32Array([0.25, -0.5]),
      bytes: new Uint8Array([0, 71, 255]),
      nested: { samples: new Int16Array([-2, 3]) },
    }),
    {
      input: [0.25, -0.5],
      bytes: [0, 71, 255],
      nested: { samples: [-2, 3] },
    },
  );
});

test('diagnostic payload retains all result metrics and complete transport bytes', () => {
  const state = {
    status: 'Receiving',
    connected: true,
    busy: false,
    running: true,
    error: '',
    dropped: 2,
    recoveries: 1,
    decodeMs: 1234,
    pipeline: { decodeLoadPercent: 125.5 },
    synchronization: { stats: { windows: 3 } },
    latency: 0.5,
    progress: 100,
    programInformation: null,
    logs: ['received'],
    stream: { notSerializable: true },
    result: {
      metrics: { cpCorrelation: 0.75, stageTimingsMs: { transportDecodeMs: 456 } },
      raw: new Float32Array([1, 2]),
      transport: { bytes: new Uint8Array([0x47, 0x40, 0x11]), validPackets: 1 },
    },
  };
  const payload = buildDiagnosticPayload({
    state,
    channel: '18',
    gain: 'auto',
    iqStage: 'input',
    environment: { hardwareConcurrency: 8 },
    capturedAt: '2026-12-09T00:00:00.000Z',
  });
  assert.equal(payload.schemaVersion, 3);
  assert.equal(payload.configuration.physicalChannel, 18);
  assert.equal(payload.result.metrics.stageTimingsMs.transportDecodeMs, 456);
  assert.deepEqual(payload.result.raw, [1, 2]);
  assert.deepEqual(payload.result.transport.bytes, [0x47, 0x40, 0x11]);
  assert.equal(payload.receiver.pipeline.decodeLoadPercent, 125.5);
  assert.equal('stream' in payload.receiver, false);
});
