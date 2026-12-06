import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeTransport } from '../src/receiver/transport.js';

test('records TMCC timing even when no parity-validated frame is found', () => {
  const carriers = new Float32Array(274 * 432 * 2);
  const result = decodeTransport(carriers, { firstSpPhase: 0 });

  assert.equal(result.tmccFrames, 0);
  assert.equal(result.error, 'No parity-validated TMCC frame');
  assert.ok(Number.isFinite(result.stageTimings.tmccMs));
  assert.ok(result.stageTimings.tmccMs >= 0);
  assert.equal(result.stageTimings.timeDeinterleaveMs, undefined);
  assert.equal(result.stageTimings.viterbiAndPacketSyncMs, undefined);
});
