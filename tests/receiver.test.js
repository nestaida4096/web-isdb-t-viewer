import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveTransport, TransportJoiner } from '../src/media/live-transport.js';
import { Receiver } from '../src/receiver/receiver-core.js';
import { deinterleave } from '../src/receiver/transport.js';
import { FREQUENCY_PERM } from '../src/receiver/isdb-tables.js';
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
const transport = () => {
  const bytes = new Uint8Array(188 * 3);
  for (let i = 0; i < bytes.length; i += 188) bytes[i] = 0x47;
  return bytes;
};

test('stop cancels decoder jobs and releases the USB device', async () => {
  let cancelled = 0,
    aborted = 0;
  const receiver = new Receiver(() => {});
  receiver.device = {
    abort: async () => {
      aborted++;
    },
  };
  receiver.jobs.add({
    cancel() {
      cancelled++;
    },
  });
  receiver.pending = { bytes: new Uint8Array(100) };
  receiver.emit({
    running: true,
    connected: true,
    programInformation: { stationName: 'Previous station' },
  });
  await receiver.stop();
  assert.equal(cancelled, 1);
  assert.equal(aborted, 1);
  assert.equal(receiver.pending, null);
  assert.equal(receiver.jobs.size, 0);
  assert.equal(receiver.state.connected, false);
  assert.equal(receiver.state.programInformation, null);
  assert.equal(receiver.state.busy, false);
});
test('USB short reads stop reception and surface a recoverable error', async () => {
  const receiver = new Receiver(() => {});
  let aborted = false;
  receiver.device = {
    setGain: async () => {},
    setSampleRate: async () => 2048000,
    setCenterFrequency: async (frequency) => frequency,
    resetBuffer: async () => {},
    readSamples: async () => new ArrayBuffer(4),
    abort: async () => {
      aborted = true;
    },
  };
  receiver.emit({ connected: true });
  await receiver.start(27, null);
  assert.match(receiver.state.error, /Short USB read/);
  assert.equal(aborted, true);
  assert.equal(receiver.state.running, false);
});
test('decoder continues after a corrupt capture and publishes live transport', async () => {
  const receiver = new Receiver(() => {});
  receiver.joiner = new TransportJoiner();
  receiver.association = { push: (bytes) => bytes };
  receiver.emit({ stream: new LiveTransport() });
  let delivered;
  receiver.state.stream.subscribe((bytes) => {
    delivered = bytes;
  });
  receiver.pending = { bytes: new Uint8Array(), options: {}, capturedAt: Date.now() };
  let calls = 0;
  receiver.analyze = async () => {
    calls++;
    if (calls === 1) {
      receiver.pending = { bytes: new Uint8Array(), options: {}, capturedAt: Date.now() };
      throw new Error('Corrupt capture');
    }
    return { transport: { bytes: transport() } };
  };
  await receiver.drain(receiver.epoch);
  assert.equal(calls, 2);
  assert.deepEqual(delivered, transport());
  assert.equal(receiver.state.error, '');
  assert.equal(receiver.processing, false);
});
test('transport discontinuities do not recreate the live playback stream', async () => {
  const receiver = new Receiver(() => {});
  const stream = new LiveTransport();
  receiver.emit({ running: true, stream });
  receiver.joiner = {
    push: (bytes) => ({ bytes, overlap: 0, discontinuity: true }),
  };
  receiver.association = { push: (bytes) => bytes };
  let delivered;
  stream.subscribe((bytes) => {
    delivered = bytes;
  });
  receiver.pending = { bytes: new Uint8Array(), options: {}, capturedAt: Date.now() };
  receiver.analyze = async () => ({ transport: { bytes: transport() } });
  await receiver.drain(receiver.epoch);
  assert.equal(receiver.state.stream, stream);
  assert.equal(stream.closed, false);
  assert.deepEqual(delivered, transport());
  assert.ok(receiver.state.logs.some((line) => line.includes('continuing playback')));
});
test('log history is bounded', () => {
  const receiver = new Receiver(() => {});
  for (let i = 0; i < 250; i++) receiver.log(String(i));
  assert.equal(receiver.state.logs.length, 200);
  assert.equal(receiver.state.logs[0], '50');
});
test('overlapping stop requests share one device shutdown', async () => {
  const shutdown = deferred();
  let aborted = 0;
  const receiver = new Receiver(() => {});
  receiver.device = {
    abort: () => {
      aborted++;
      return shutdown.promise;
    },
  };
  const first = receiver.stop(),
    second = receiver.stop();
  assert.equal(first, second);
  await Promise.resolve();
  assert.equal(aborted, 1);
  shutdown.resolve();
  await first;
  assert.equal(receiver.state.busy, false);
});
test('playback failure replaces only the active stream and keeps reception alive', () => {
  const receiver = new Receiver(() => {});
  const stream = new LiveTransport();
  receiver.emit({ running: true, connected: true, stream });
  receiver.recoverPlayback(stream, 'decode failed');
  const replacement = receiver.state.stream;
  assert.notEqual(replacement, stream);
  assert.equal(stream.closed, true);
  assert.equal(receiver.state.running, true);
  assert.equal(receiver.state.connected, true);
  assert.equal(receiver.state.recoveries, 1);
  receiver.recoverPlayback(stream, 'late error from old player');
  assert.equal(receiver.state.stream, replacement);
  assert.equal(receiver.state.recoveries, 1);
});
test('stopped receivers ignore late playback errors', async () => {
  const receiver = new Receiver(() => {});
  const stream = new LiveTransport();
  receiver.emit({ running: true, stream });
  await receiver.stop();
  receiver.recoverPlayback(stream, 'late failure');
  assert.equal(receiver.state.stream, null);
  assert.equal(receiver.state.recoveries, 0);
});

test('precomputed carrier maps preserve frequency and I/Q deinterleaving', () => {
  const control = new Set(
    [2693, 2723, 2878, 2941, 2599, 2681, 2798, 2801, 2818, 2836, 2969, 2999].map(
      (carrier) => carrier - 2592,
    ),
  );
  const carriers = new Float32Array(4 * 432 * 2);
  const sampleValue = (symbol, carrier) => Math.fround((symbol * 432 + carrier + 1) / 2048);
  for (let symbol = 0; symbol < 4; symbol++)
    for (let carrier = 0; carrier < 432; carrier++) {
      const at = 2 * (symbol * 432 + carrier);
      carriers[at] = sampleValue(symbol, carrier);
      carriers[at + 1] = -sampleValue(symbol, carrier);
    }
  const actual = deinterleave(carriers, 0, 0);
  const positions = Array.from({ length: 4 }, (_, symbol) =>
    Array.from({ length: 432 }, (_, carrier) => carrier).filter(
      (carrier) => carrier % 12 !== 3 * (symbol % 4) && !control.has(carrier),
    ),
  );
  for (let sample = 0; sample < actual.length / 2; sample++) {
    const iSymbol = Math.floor(sample / 384),
      iCarrier = sample % 384,
      qSample = sample + 120,
      qSymbol = Math.floor(qSample / 384),
      qCarrier = qSample % 384,
      iSource = positions[iSymbol][FREQUENCY_PERM[iCarrier]],
      qSource = positions[qSymbol][FREQUENCY_PERM[qCarrier]];
    assert.equal(actual[2 * sample], sampleValue(iSymbol, iSource));
    assert.equal(actual[2 * sample + 1], -sampleValue(qSymbol, qSource));
  }
});
