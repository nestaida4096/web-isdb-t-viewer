import { useEffect, useRef } from 'react';
import { attachLivePlayer } from '../media/live-player';
import type { LiveTransport } from '../media/live-transport.js';
import { AspectRatio, Box, Center, Paper, Text } from '@mantine/core';

export function VideoPlayer({
  stream,
  reportError,
  recoverPlayback,
  onPlaybackMetrics,
}: {
  stream: LiveTransport | null;
  reportError: (message: string) => void;
  recoverPlayback: (stream: LiveTransport, message: string) => void;
  onPlaybackMetrics: (metrics: {
    playbackBufferedAheadSec: number | null;
    playbackReadyState: number;
    playbackWaitingEvents: number;
  }) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    element.defaultMuted = false;
    element.muted = false;
    let waitingEvents = 0;
    const reportBuffer = () => {
      const current = element.currentTime;
      let bufferedAhead: number | null = null;
      for (let i = 0; i < element.buffered.length; i++) {
        const start = element.buffered.start(i);
        const end = element.buffered.end(i);
        if (current >= start - 0.25 && current <= end + 0.25) {
          bufferedAhead = Math.max(0, end - current);
          break;
        }
      }
      onPlaybackMetrics({
        playbackBufferedAheadSec: bufferedAhead,
        playbackReadyState: element.readyState,
        playbackWaitingEvents: waitingEvents,
      });
    };
    const onWaiting = () => {
      waitingEvents++;
      reportBuffer();
    };
    element.addEventListener('progress', reportBuffer);
    element.addEventListener('timeupdate', reportBuffer);
    element.addEventListener('playing', reportBuffer);
    element.addEventListener('waiting', onWaiting);
    if (stream) {
      try {
        const detach = attachLivePlayer(element, stream, reportError, (message) =>
          recoverPlayback(stream, message),
        );
        reportBuffer();
        return () => {
          detach();
          element.removeEventListener('progress', reportBuffer);
          element.removeEventListener('timeupdate', reportBuffer);
          element.removeEventListener('playing', reportBuffer);
          element.removeEventListener('waiting', onWaiting);
        };
      } catch (error) {
        element.removeEventListener('progress', reportBuffer);
        element.removeEventListener('timeupdate', reportBuffer);
        element.removeEventListener('playing', reportBuffer);
        element.removeEventListener('waiting', onWaiting);
        queueMicrotask(() => reportError(error instanceof Error ? error.message : String(error)));
        return;
      }
    }
    element.pause();
    element.removeAttribute('src');
    element.load();
    reportBuffer();
    return () => {
      element.removeEventListener('progress', reportBuffer);
      element.removeEventListener('timeupdate', reportBuffer);
      element.removeEventListener('playing', reportBuffer);
      element.removeEventListener('waiting', onWaiting);
    };
  }, [stream, reportError, recoverPlayback, onPlaybackMetrics]);
  return (
    <Paper withBorder style={{ overflow: 'hidden' }}>
      <AspectRatio ratio={16 / 9} bg="black" pos="relative">
        <Box
          component="video"
          ref={video}
          controls={!!stream}
          w="100%"
          h="100%"
          style={{
            display: 'block',
            objectFit: 'contain',
            visibility: stream ? 'visible' : 'hidden',
          }}
          playsInline
          aria-label="Television playback"
        />
        {!stream && (
          <Center pos="absolute" inset={0} c="white" style={{ pointerEvents: 'none' }}>
            <Text size="sm">No signal</Text>
          </Center>
        )}
      </AspectRatio>
    </Paper>
  );
}
