import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Container,
  Grid,
  Group,
  Paper,
  Progress,
  Select,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import { Receiver, initialState } from '../receiver/receiver.js';
import { channels } from '../receiver/channels.js';
import { calculateReceptionQuality } from '../receiver/reception-quality.js';
import { SignalPlot } from '../components/SignalPlot';
import { ProgramInformation } from '../components/ProgramInformation';
import { VideoPlayer } from '../components/VideoPlayer';
import type { LiveTransport } from '../media/live-transport.js';
import { buildDiagnosticPayload } from '../receiver/diagnostics.js';

const channelOptions = channels.map(({ channel, center }) => ({
  value: String(channel),
  label: `CH ${channel} · ${(center / 1e6).toFixed(3)} MHz`,
}));
const gains = [
  0, 0.9, 1.4, 2.7, 3.7, 7.7, 8.7, 12.5, 14.4, 15.7, 16.6, 19.7, 20.7, 22.9, 25.4, 28, 29.7, 32.8,
  33.8, 36.4, 37.2, 38.6, 40.2, 42.1, 43.4, 43.9, 44.5, 48, 49.6,
];
const gainOptions = [
  { value: 'auto', label: 'Auto' },
  ...gains.map((gain) => ({ value: String(gain), label: `${gain.toFixed(1)} dB` })),
];
const format = (value: number | null | undefined, unit = '', decimals = 1) =>
  value != null && Number.isFinite(value) ? `${value.toFixed(decimals)}${unit}` : '—';
function preference(key: string, fallback: string, choices: { value: string }[]) {
  try {
    const value = localStorage.getItem(key);
    return choices.some((choice) => choice.value === value) ? value! : fallback;
  } catch {
    return fallback;
  }
}
function numericDiagnosticEntries(value: unknown, prefix: string): [string, string][] {
  if (value === null) return [[prefix, 'null']];
  if (typeof value === 'number') return [[prefix, Number.isFinite(value) ? String(value) : '非有限値']];
  if (ArrayBuffer.isView(value)) {
    const samples = value as unknown as ArrayLike<number>;
    let minimum = Infinity, maximum = -Infinity, finiteCount = 0;
    for (let index = 0; index < samples.length; index++) {
      const sample = samples[index];
      if (!Number.isFinite(sample)) continue;
      minimum = Math.min(minimum, sample);
      maximum = Math.max(maximum, sample);
      finiteCount++;
    }
    return [
      [`${prefix}.length`, String(samples.length)],
      [`${prefix}.min`, finiteCount ? String(minimum) : '—'],
      [`${prefix}.max`, finiteCount ? String(maximum) : '—'],
    ];
  }
  if (Array.isArray(value)) {
    const objectItems = value.flatMap((item, index) =>
      item && typeof item === 'object' && !ArrayBuffer.isView(item)
        ? numericDiagnosticEntries(item, `${prefix}[${index}]`)
        : [],
    );
    let minimum = Infinity, maximum = -Infinity, numericCount = 0;
    for (const item of value) {
      if (typeof item !== 'number' || !Number.isFinite(item)) continue;
      minimum = Math.min(minimum, item);
      maximum = Math.max(maximum, item);
      numericCount++;
    }
    return [
      [`${prefix}.length`, String(value.length)],
      [`${prefix}.min`, numericCount ? String(minimum) : '—'],
      [`${prefix}.max`, numericCount ? String(maximum) : '—'],
      ...objectItems,
    ];
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) =>
      numericDiagnosticEntries(item, prefix ? `${prefix}.${key}` : key),
    );
  }
  return [];
}

function App() {
  const [state, setState] = useState(initialState);
  const [iqStage, setIqStage] = useState<'input' | 'fft' | 'equalized'>('equalized');
  const [diagnosticExportStatus, setDiagnosticExportStatus] = useState('');
  const [receiver] = useState(() => new Receiver(setState));
  const [channel, setChannel] = useState(() => preference('isdb-channel', '27', channelOptions));
  const [gain, setGain] = useState(() => preference('isdb-gain', '20.7', gainOptions));
  const logs = useRef<HTMLPreElement>(null);
  const followLogs = useRef(true);
  const receptionRequested = useRef(false);
  const configurationVersion = useRef(0);
  const configurationQueue = useRef<Promise<void>>(Promise.resolve());
  const selectedConfiguration = useRef({ channel, gain });
  const supported = window.isSecureContext && 'usb' in navigator;
  const reportPlaybackError = useCallback(
    (message: string) => receiver.logError(message),
    [receiver],
  );
  const recoverPlayback = useCallback(
    (stream: LiveTransport, message: string) => receiver.recoverPlayback(stream, message),
    [receiver],
  );
  const reportPlaybackMetrics = useCallback(
    (metrics: {
      playbackBufferedAheadSec: number | null;
      playbackReadyState: number;
      playbackWaitingEvents: number;
    }) => receiver.reportPlaybackMetrics(metrics),
    [receiver],
  );
  useEffect(() => {
    const instance = receiver;
    const unload = () => {
      void instance.stop();
    };
    window.addEventListener('pagehide', unload);
    return () => {
      window.removeEventListener('pagehide', unload);
      void instance.stop();
    };
  }, [receiver]);
  useEffect(() => {
    try {
      localStorage.setItem('isdb-channel', channel);
      localStorage.setItem('isdb-gain', gain);
    } catch {
      /* Private browsing may disallow storage. */
    }
  }, [channel, gain]);
  useEffect(() => {
    if (logs.current && followLogs.current) logs.current.scrollTop = logs.current.scrollHeight;
  }, [state.logs]);
  const exportDiagnosticData = () => {
    try {
      const payload = buildDiagnosticPayload({
        state,
        channel,
        gain,
        iqStage,
        environment: {
          userAgent: navigator.userAgent,
          platform: navigator.platform,
          language: navigator.language,
          hardwareConcurrency: navigator.hardwareConcurrency ?? null,
          devicePixelRatio: window.devicePixelRatio,
          screen: { width: window.screen.width, height: window.screen.height },
          secureContext: window.isSecureContext,
          webUsbAvailable: 'usb' in navigator,
        },
      });
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = `web-isdb-t-viewer-diagnostics-${new Date()
        .toISOString()
        .replaceAll(':', '-')}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setDiagnosticExportStatus('JSONファイルのダウンロードを開始しました。');
    } catch (error) {
      setDiagnosticExportStatus(
        `ファイル出力に失敗しました: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
  const actionDisabled = state.busy || state.running;
  const metrics = state.result?.metrics,
    transport = state.result?.transport;
  const receptionQuality = state.running ? calculateReceptionQuality(metrics, transport) : null;
  const qualityColor =
    receptionQuality === null ? 'gray' :
    receptionQuality.score < 40 ? 'red' :
    receptionQuality.score < 70 ? 'yellow' : 'green';
  const queueReception = (restart: boolean) => {
    receptionRequested.current = true;
    const version = ++configurationVersion.current;
    configurationQueue.current = configurationQueue.current.then(async () => {
      if (!receptionRequested.current || version !== configurationVersion.current) return;
      if (restart) await receiver.stop();
      if (!receptionRequested.current || version !== configurationVersion.current) return;
      const { channel: nextChannel, gain: nextGain } = selectedConfiguration.current;
      const nextGainValue = nextGain === 'auto' ? null : Number(nextGain);
      await receiver.connect(nextGainValue);
      if (!receptionRequested.current || version !== configurationVersion.current) {
        await receiver.stop();
        return;
      }
      void receiver.start(Number(nextChannel), nextGainValue);
    });
  };
  const entries = [
    ['Decode time', format(state.decodeMs / 1000, ' s', 2)],
    ['Resample / mix', format(metrics?.stageTimingsMs?.resampleAndMixMs, ' ms', 0)],
    ['OFDM sync', format(metrics?.stageTimingsMs?.synchronizationMs, ' ms', 0)],
    ['Equalization', format(metrics?.stageTimingsMs?.equalizationMs, ' ms', 0)],
    ['Transport decode', format(metrics?.stageTimingsMs?.transportDecodeMs, ' ms', 0)],
    ['Worker total', format(metrics?.stageTimingsMs?.workerTotalMs, ' ms', 0)],
    ['CFO drift (weighted)', format(metrics?.cfoDriftEstimateHz, ' Hz', 2)],
    ['CFO drift (unweighted)', format(metrics?.cfoDriftUnweightedHz, ' Hz', 2)],
    ['CFO first / last edge', format(metrics?.cfoFirstEdgeHz, ' Hz', 2) + ' / ' + format(metrics?.cfoLastEdgeHz, ' Hz', 2)],
    ['CP coherence avg / min', format(metrics?.cpCoherenceAverage, ' / ', 3) + format(metrics?.cpCoherenceMinimum, '', 3)],
    ['CP low-confidence symbols', String(metrics?.cpLowConfidenceSymbols ?? 0) + ' / ' + String(metrics?.symbols ?? 0) + ' (< ' + String(metrics?.cpLowConfidenceThreshold ?? 0.15) + ')'],
    ['CP edge coherence (first / last)', format(metrics?.cpFirstEdgeAverage, ' / ', 3) + format(metrics?.cpLastEdgeAverage, '', 3)],
    ['CP edge low-confidence (first / last)', String(metrics?.cpFirstEdgeLowConfidenceSymbols ?? 0) + ' / ' + String(metrics?.cpLastEdgeLowConfidenceSymbols ?? 0) + ' of ' + String(metrics?.cfoEdgeSymbols ?? 0)],
    ['Reliable CFO edge (first / last)', format(metrics?.cfoFirstEdgeReliableHz, ' / ', 2) + format(metrics?.cfoLastEdgeReliableHz, ' Hz', 2)],
    ['Reliable CFO samples (first / last)', String(metrics?.cfoFirstEdgeReliableSymbols ?? 0) + ' / ' + String(metrics?.cfoLastEdgeReliableSymbols ?? 0)],
    ['Sync windows', String(state.synchronization.stats.windows)],
    ['Sync failures', String(state.synchronization.stats.failures)],
    ['Analysis errors', String(state.synchronization.stats.analysisErrors)],
    ['Sync failure rate', format(state.synchronization.stats.windows > state.synchronization.stats.analysisErrors ? (100 * state.synchronization.stats.failures) / (state.synchronization.stats.windows - state.synchronization.stats.analysisErrors) : null, '%', 1)],
    ['Sync recoveries', String(state.synchronization.stats.recoveries)],
    ['Consecutive sync failures', String(state.synchronization.stats.consecutiveFailures)],
    ['Last sync recovery', format(state.synchronization.stats.lastRecoveryMs != null ? state.synchronization.stats.lastRecoveryMs / 1000 : null, ' s', 2)],
    ['Current sync outage', format(state.synchronization.stats.currentOutageMs / 1000, ' s', 2)],
    [
      'Viterbi passes',
      transport
        ? `${transport.viterbiFullPasses ?? 0} full + ${transport.viterbiProbePasses ?? 0} probe`
        : '—',
    ],
    ['Dropped windows', String(state.dropped)],
    ['Playback recoveries', String(state.recoveries)],
    ['USB read avg / max', `${format(state.pipeline.usbReadAvgMs, ' / ', 2)}${format(state.pipeline.usbReadMaxMs, ' ms', 2)}`],
    ['Capture interval', format(state.pipeline.captureIntervalMs, ' ms', 0)],
    ['Capture queue wait', format(state.pipeline.captureQueueWaitMs, ' ms', 0)],
    ['Capture overruns', String(state.pipeline.captureOverruns)],
    ['Decode load / budget', format(state.pipeline.decodeLoadPercent, '%', 1)],
    ['TS output rate', format(state.pipeline.transportBytesPerSecond, ' B/s', 0)],
    ['Playback buffer ahead', format(state.pipeline.playbackBufferedAheadSec, ' s', 2)],
    ['Playback ready state', String(state.pipeline.playbackReadyState)],
    ['Playback waiting events', String(state.pipeline.playbackWaitingEvents)],
    ['MER', format(metrics?.merDb, ' dB')],
    ['EVM', format(metrics?.evmPercent, '%')],
    ['Target RF', format(metrics?.targetRfHz != null ? metrics.targetRfHz / 1e6 : null, ' MHz', 6)],
    ['Tuner target', format(metrics?.requestedTunerRfHz != null ? metrics.requestedTunerRfHz / 1e6 : null, ' MHz', 6)],
    ['PLL-derived RF', format(metrics?.pllDerivedRfHz != null ? metrics.pllDerivedRfHz / 1e6 : null, ' MHz', 6)],
    ['PLL frequency delta', format(metrics?.pllDerivedRfErrorHz, ' Hz', 3)],
    ['DSP mix offset', format(metrics?.offset, ' Hz', 1)],
    ['Requested sample rate', format(metrics?.requestedSampleRateHz != null ? metrics.requestedSampleRateHz / 1e6 : null, ' MS/s', 6)],
    ['Calculated sample rate', format(metrics?.calculatedSampleRateHz != null ? metrics.calculatedSampleRateHz / 1e6 : null, ' MS/s', 6)],
    ['Sample-rate delta', format(metrics?.sampleRateCalculationDeltaHz, ' Hz', 3)],
    ['Residual CFO', format(metrics?.totalCfoHz, ' Hz')],
    ['ADC clipping', format(metrics?.clippedPercent, '%', 3)],
    ['CP correlation', format(metrics?.cpCorrelation, '', 3)],
    ['Pilot coherence (search)', format(metrics?.pilotCoherenceSearch, '', 3)],
    ['Pilot coherence (validation)', format(metrics?.pilotCoherenceValidation, '', 3)],
    ['Pilot coherence (all symbols)', format(metrics?.pilotCoherenceAllSymbols, '', 3)],
    ['Pilot search / validation symbols', String(metrics?.pilotSearchSymbols ?? 0) + ' / ' + String(metrics?.pilotValidationSymbols ?? 0)],
    ['Guard interval', metrics?.guardRatio || '—'],
    ['Symbols', metrics?.symbols.toLocaleString() || '—'],
    ['RS packets', transport?.validPackets?.toLocaleString() ?? '—'],
    ['RS failures', transport?.failedPackets?.toLocaleString() ?? '—'],
    ['TMCC frames', transport?.tmccFrames?.toLocaleString() ?? '—'],
    [
      'Code rate',
      transport?.parameters
        ? ['1/2', '2/3', '3/4', '5/6', '7/8'][transport.parameters.rateIndex]
        : '—',
    ],
  ];
  const detailedNumericEntries = [
    ...numericDiagnosticEntries(state.result, 'result'),
    ...numericDiagnosticEntries(state.pipeline, 'pipeline'),
    ...numericDiagnosticEntries(state.synchronization.stats, 'synchronization.stats'),
    ...numericDiagnosticEntries(state.synchronization.history, 'synchronization.history'),
    ...numericDiagnosticEntries({
      decodeMs: state.decodeMs,
      droppedWindows: state.dropped,
      playbackRecoveries: state.recoveries,
      latency: state.latency,
      progress: state.progress,
      hardwareConcurrency: navigator.hardwareConcurrency ?? null,
      screenWidth: window.screen.width,
      screenHeight: window.screen.height,
      devicePixelRatio: window.devicePixelRatio,
    }, 'runtime'),
  ];
  return (
    <Container fluid mih="100dvh" px={{ base: 'xs', sm: 'md' }} py="sm">
      <Stack maw={1440} mih="calc(100dvh - var(--mantine-spacing-md))" mx="auto" gap="md">
        {!supported && (
          <Alert title="WebUSB unavailable">Use Chrome or Edge over HTTPS or localhost.</Alert>
        )}
        <Paper withBorder p="md">
          <Group align="end" gap="sm">
            <Select
              label="Physical channel"
              labelProps={{ mb: 'xs' }}
              data={channelOptions}
              value={channel}
              onChange={(value) => {
                if (!value) return;
                selectedConfiguration.current = {
                  ...selectedConfiguration.current,
                  channel: value,
                };
                setChannel(value);
                if (receptionRequested.current) queueReception(true);
              }}
              searchable
              allowDeselect={false}
              flex={1}
              miw={{ base: '100%', xs: 220 }}
            />
            <Select
              label="Tuner gain"
              labelProps={{ mb: 'xs' }}
              data={gainOptions}
              value={gain}
              onChange={(value) => {
                if (!value) return;
                selectedConfiguration.current = { ...selectedConfiguration.current, gain: value };
                setGain(value);
                if (receptionRequested.current) queueReception(true);
              }}
              allowDeselect={false}
              w={140}
            />
            {!state.connected && (
              <Button
                color="dark"
                variant="white"
                disabled={!supported || actionDisabled}
                onClick={() => queueReception(false)}
                loading={state.busy && state.status === 'Connecting'}
              >
                Connect RTL-SDR
              </Button>
            )}
          </Group>
        </Paper>
        <Grid gutter="md">
          <Grid.Col span={{ base: 12, md: 8 }}>
            <Stack gap="md">
              <Paper withBorder p="md">
                <Group justify="space-between" align="center" mb="xs">
                  <Box>
                    <Text size="xs" c="dimmed">RECEPTION QUALITY</Text>
                    <Text size="sm" fw={600}>受信品質</Text>
                  </Box>
                  <Text size="xs" c={qualityColor} fw={600}>
                    {receptionQuality?.label ?? '測定中'}
                  </Text>
                </Group>
                <Group align="baseline" gap={4}>
                  <Text
                    size="3rem"
                    fw={700}
                    c={qualityColor}
                    ff="monospace"
                    style={{ fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}
                  >
                    {receptionQuality?.score ?? '—'}
                  </Text>
                  <Text size="sm" c="dimmed">/ 100</Text>
                </Group>
                <Progress
                  value={receptionQuality?.score ?? 0}
                  color={qualityColor}
                  size="md"
                  radius="xs"
                  mt="sm"
                />
                <Text size="xs" c="dimmed" mt="xs">
                  OFDM同期・パイロット品質・EVM・TSパケット成功率から算出した相対指標です。電界強度(dBm)ではありません。
                </Text>
              </Paper>
              <VideoPlayer
                stream={state.stream}
                reportError={reportPlaybackError}
                recoverPlayback={recoverPlayback}
                onPlaybackMetrics={reportPlaybackMetrics}
              />
              <ProgramInformation information={state.programInformation} running={state.running} />
              <Paper withBorder p="md">
                <SimpleGrid
                  component="dl"
                  cols={{ base: 3, sm: 4 }}
                  spacing="xs"
                  verticalSpacing="lg"
                  m={0}
                >
                  {entries.map(([label, value]) => (
                    <Box key={label}>
                      <Text component="dt" size="10px" c="dimmed" mb={5}>
                        {label}
                      </Text>
                      <Text
                        component="dd"
                        size="xs"
                        m={0}
                        ff="monospace"
                        style={{ fontVariantNumeric: 'tabular-nums' }}
                      >
                        {value}
                      </Text>
                    </Box>
                  ))}
                  <Box style={{ gridColumn: '1 / -1', minWidth: 0 }}>
                    <Text component="dt" size="10px" c="dimmed" mb={5}>
                      Status
                    </Text>
                    <Text component="dd" size="xs" m={0} style={{ overflowWrap: 'anywhere' }}>
                      {state.status}
                    </Text>
                  </Box>
                </SimpleGrid>
              </Paper>
              <Paper withBorder p="md">
                <Text size="sm" fw={600} mb="xs">取得できた数値の詳細</Text>
                <Text size="xs" c="dimmed" mb="sm">
                  メトリクス・復調・トランスポート・受信パイプラインの数値を全件表示します。配列データは件数と最小・最大値を表示します。
                </Text>
                <Box mah={360} style={{ overflow: 'auto' }}>
                  <Table striped withTableBorder withColumnBorders fz="xs">
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>項目</Table.Th>
                        <Table.Th>値</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {detailedNumericEntries.map(([label, value]) => (
                        <Table.Tr key={label}>
                          <Table.Td style={{ overflowWrap: 'anywhere' }}>{label}</Table.Td>
                          <Table.Td style={{ fontFamily: 'monospace', overflowWrap: 'anywhere' }}>{value}</Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Box>
              </Paper>
              <Paper withBorder p="md">
                <Group justify="space-between" align="center" mb="xs">
                  <Text size="sm" fw={600}>同期状態の時系列</Text>
                  <Text size="xs" c="dimmed">{state.synchronization.history.length} / 120 windows</Text>
                </Group>
                {state.synchronization.history.length ? (
                  <Table.ScrollContainer minWidth={900}>
                    <Table striped highlightOnHover withTableBorder withColumnBorders fz="xs">
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th>時刻</Table.Th>
                          <Table.Th>Capture ms</Table.Th>
                          <Table.Th>Drop / overrun</Table.Th>
                          <Table.Th>CP</Table.Th>
                          <Table.Th>CFO</Table.Th>
                          <Table.Th>CFO drift</Table.Th>
                          <Table.Th>Pilot</Table.Th>
                          <Table.Th>状態</Table.Th>
                          <Table.Th>回復時間</Table.Th>
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {[...state.synchronization.history].reverse().slice(0, 20).map((sample) => (
                          <Table.Tr key={sample.sequence}>
                            <Table.Td>{new Date(sample.timestamp).toLocaleTimeString()}</Table.Td>
                            <Table.Td>{format(sample.captureIntervalMs, ' ms', 0)}</Table.Td>
                            <Table.Td>{sample.droppedWindows} / {sample.captureOverruns}</Table.Td>
                            <Table.Td>{format(sample.cpCorrelation, '', 3)}</Table.Td>
                            <Table.Td>{format(sample.totalCfoHz, ' Hz', 1)}</Table.Td>
                            <Table.Td>{format(sample.cfoDriftEstimateHz, ' Hz', 2)}</Table.Td>
                            <Table.Td>{format(sample.pilotCoherence, '', 3)}</Table.Td>
                            <Table.Td>
                              <Text size="xs" c={sample.status === 'locked' ? 'teal' : sample.status === 'unlocked' ? 'red' : 'yellow'}>
                                {sample.status === 'locked' ? 'LOCKED' : sample.status === 'unlocked' ? 'UNLOCKED' : `ANALYSIS ERROR: ${sample.failureReason ?? 'unknown'}`}
                              </Text>
                            </Table.Td>
                            <Table.Td>{format(sample.recoveryMs != null ? sample.recoveryMs / 1000 : null, ' s', 2)}</Table.Td>
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  </Table.ScrollContainer>
                ) : (
                  <Text size="xs" c="dimmed">受信開始後、同期解析結果がここに記録されます。</Text>
                )}
              </Paper>
            </Stack>
          </Grid.Col>
          <Grid.Col span={{ base: 12, md: 4 }}>
            <SimpleGrid cols={{ base: 1, xs: 2, md: 1 }} spacing="md" h="100%">
              <Paper
                withBorder
                style={{ overflow: 'hidden', display: 'flex', flexDirection: 'column' }}
              >
                <Stack gap="xs" p="sm">
                  <Text size="xs" c="dimmed">
                    IQ diagnostic stage
                  </Text>
                  <SegmentedControl
                    size="xs"
                    fullWidth
                    value={iqStage}
                    onChange={(value) => setIqStage(value as 'input' | 'fft' | 'equalized')}
                    data={[
                      { label: 'Raw IQ', value: 'input' },
                      { label: 'FFT', value: 'fft' },
                      { label: 'Equalized', value: 'equalized' },
                    ]}
                  />
                  <Button
                    size="sm"
                    variant="light"
                    onClick={exportDiagnosticData}
                  >
                    診断データをJSONファイルに保存
                  </Button>
                  {diagnosticExportStatus && (
                    <Text size="xs" c={diagnosticExportStatus.startsWith('ファイル出力に失敗') ? 'red' : 'teal'}>
                      {diagnosticExportStatus}
                    </Text>
                  )}
                </Stack>
                <SignalPlot result={state.result} iqStage={iqStage} />
              </Paper>
              <Paper
                withBorder
                style={{ overflow: 'hidden', display: 'flex', flexDirection: 'column' }}
              >
                <Group justify="space-between" p="sm">
                  <Text size="xs" c="dimmed">
                    dBFS/Hz
                  </Text>
                </Group>
                <SignalPlot result={state.result} spectrum />
              </Paper>
            </SimpleGrid>
          </Grid.Col>
        </Grid>
        <Paper withBorder style={{ overflow: 'hidden' }}>
          <Box
            component="pre"
            ref={logs}
            tabIndex={0}
            aria-label="Receiver log"
            onScroll={(event) => {
              const log = event.currentTarget;
              followLogs.current = log.scrollHeight - log.scrollTop - log.clientHeight <= 1;
            }}
            m={0}
            h={148}
            p="sm"
            bg="dark.9"
            c="dimmed"
            fz={11}
            lh={1.8}
            style={{ overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
          >
            {state.logs.length
              ? state.logs.map((line, index) => (
                  <Text
                    component="span"
                    c={line.startsWith('[ERROR] ') ? 'red.5' : undefined}
                    inherit
                    key={`${index}-${line}`}
                  >
                    {line}
                    {'\n'}
                  </Text>
                ))
              : ''}
          </Box>
        </Paper>
      </Stack>
    </Container>
  );
}
export default App;
