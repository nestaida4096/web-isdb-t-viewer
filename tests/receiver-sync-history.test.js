import test from 'node:test';
import assert from 'node:assert/strict';
import { Receiver, initialState } from '../src/receiver/receiver-core.js';

const lockedMetrics = {
  locked: true,
  cpCorrelation: 0.91,
  totalCfoHz: -392.5,
  cfoDriftEstimateHz: 1.25,
  pilotCoherence: 0.94,
};

test('records synchronization metrics and counts a failure-to-lock recovery', () => {
  const receiver = new Receiver(() => {});
  receiver.syncSessionStartedAt = 100;
  receiver.recordSynchronization(lockedMetrics, null, 1100, 1700000000000, {
    captureIntervalMs: 3077,
    captureOverruns: 2,
    droppedWindows: 3,
  });
  receiver.recordSynchronization(
    { ...lockedMetrics, locked: false, cpCorrelation: 0.42, pilotCoherence: 0.69 },
    null,
    2100,
  );
  receiver.recordSynchronization(lockedMetrics, null, 4600);

  const { history, stats } = receiver.state.synchronization;
  assert.equal(history.length, 3);
  assert.equal(history[0].elapsedMs, 1000);
  assert.equal(history[0].cpCorrelation, 0.91);
  assert.equal(history[0].captureIntervalMs, 3077);
  assert.equal(history[0].captureOverruns, 2);
  assert.equal(history[0].droppedWindows, 3);
  assert.equal(history[0].timestamp, new Date(1700000000000).toISOString());
  assert.equal(history[1].locked, false);
  assert.match(history[1].failureReason, /CP correlation/);
  assert.equal(history[2].locked, true);
  assert.equal(history[2].recoveryMs, 2500);
  assert.equal(stats.windows, 3);
  assert.equal(stats.failures, 1);
  assert.equal(stats.recoveries, 1);
  assert.equal(stats.consecutiveFailures, 0);
  assert.equal(stats.lastRecoveryMs, 2500);
  assert.equal(stats.currentOutageMs, 0);
});

test('records analysis errors as failures without inventing signal metrics', () => {
  const receiver = new Receiver(() => {});
  receiver.recordSynchronization(null, 'Not enough samples for OFDM analysis', 500);

  const sample = receiver.state.synchronization.history[0];
  assert.equal(sample.locked, null);
  assert.equal(sample.status, 'analysis-error');
  assert.equal(sample.cpCorrelation, null);
  assert.equal(sample.totalCfoHz, null);
  assert.equal(sample.pilotCoherence, null);
  assert.equal(sample.failureReason, 'Not enough samples for OFDM analysis');
  assert.equal(receiver.state.synchronization.stats.failures, 0);
  assert.equal(receiver.state.synchronization.stats.analysisErrors, 1);
  assert.equal(receiver.state.synchronization.stats.consecutiveFailures, 0);
  assert.equal(receiver.state.synchronization.stats.currentOutageMs, 0);
});

test('retains only the latest 120 synchronization windows', () => {
  const receiver = new Receiver(() => {});
  for (let i = 0; i < 125; i++)
    receiver.recordSynchronization(lockedMetrics, null, 1000 + i);

  const { history, stats } = receiver.state.synchronization;
  assert.equal(history.length, 120);
  assert.equal(history[0].sequence, 6);
  assert.equal(history.at(-1).sequence, 125);
  assert.equal(stats.windows, 125);
});

test('initial synchronization diagnostics start empty and do not mutate the shared initial state', () => {
  const receiver = new Receiver(() => {});
  assert.deepEqual(receiver.state.synchronization, initialState.synchronization);
  receiver.recordSynchronization(lockedMetrics, null, 100);
  assert.equal(initialState.synchronization.history.length, 0);
});
