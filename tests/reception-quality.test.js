import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateReceptionQuality } from '../src/receiver/reception-quality.js';

test('returns null until receiver metrics are available', () => {
  assert.equal(calculateReceptionQuality(null), null);
  assert.equal(calculateReceptionQuality({}), null);
});

test('reports high quality for stable OFDM and clean transport packets', () => {
  const result = calculateReceptionQuality(
    { cpCorrelation: 0.9, pilotCoherence: 0.98, evmPercent: 4, locked: true },
    { syncScore: 1, validPackets: 100, failedPackets: 0, tmccFrames: 1 },
  );
  assert.equal(result.score, 100);
  assert.equal(result.label, '非常に良好');
});

test('caps score when OFDM synchronization is not locked', () => {
  const result = calculateReceptionQuality({
    cpCorrelation: 0.9,
    pilotCoherence: 0.98,
    evmPercent: 4,
    locked: false,
  });
  assert.ok(result.score <= 39);
  assert.equal(result.label, '不安定');
});

test('penalizes transport packet failures', () => {
  const metrics = { cpCorrelation: 0.9, pilotCoherence: 0.98, evmPercent: 4, locked: true };
  const clean = calculateReceptionQuality(metrics, {
    syncScore: 1, validPackets: 100, failedPackets: 0, tmccFrames: 1,
  });
  const damaged = calculateReceptionQuality(metrics, {
    syncScore: 0.5, validPackets: 50, failedPackets: 50, tmccFrames: 1,
  });
  assert.ok(damaged.score < clean.score);
});

test('clamps poor metrics to zero', () => {
  const result = calculateReceptionQuality({
    cpCorrelation: 0,
    pilotCoherence: 0,
    evmPercent: 100,
    locked: true,
  });
  assert.equal(result.score, 0);
  assert.equal(result.label, '受信困難');
});
