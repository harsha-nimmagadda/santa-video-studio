import type { Recorder, Recording } from '../core/types';
import { MediaError } from './errors';
import { chooseMimeType, extensionFor } from './mime';
import { fixWebmDuration } from './webm';

const FAILED = 'Recording failed. Please try again.';
const UNSUPPORTED = 'This browser cannot record video. Please try Chrome or Safari.';

export function canRecord(): boolean {
  return (
    typeof MediaRecorder !== 'undefined' &&
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function' &&
    chooseMimeType((type) => MediaRecorder.isTypeSupported(type), true) !== undefined
  );
}

interface Session {
  recorder: MediaRecorder;
  chunks: Blob[];
  videoTracks: MediaStreamTrack[];
  startedAt: number;
  endedAt: number;
  error: unknown;
  stopped: Promise<void>;
}

export function createRecorder(): Recorder {
  let session: Session | null = null;

  const halt = (current: Session) => {
    current.endedAt ||= performance.now();
    if (current.recorder.state !== 'inactive') current.recorder.stop();
  };

  return {
    get state() {
      return session ? 'recording' : 'idle';
    },

    start(canvas, audio) {
      if (session) throw new MediaError('A recording is already running.');
      if (!canRecord()) throw new MediaError(UNSUPPORTED);
      const videoTracks = canvas.captureStream(30).getVideoTracks();
      // The audio track belongs to the voice chain, so it is never stopped here.
      const audioTracks = audio?.getAudioTracks().slice(0, 1) ?? [];
      try {
        const mimeType = chooseMimeType((type) => MediaRecorder.isTypeSupported(type), audioTracks.length > 0);
        const recorder = new MediaRecorder(new MediaStream([...videoTracks, ...audioTracks]), {
          mimeType,
          videoBitsPerSecond: 6_000_000,
          audioBitsPerSecond: 128_000,
        });
        let done = () => {};
        const current: Session = {
          recorder,
          chunks: [],
          videoTracks,
          startedAt: performance.now(),
          endedAt: 0,
          error: null,
          stopped: new Promise<void>((resolve) => (done = resolve)),
        };
        recorder.onstart = () => (current.startedAt = performance.now());
        recorder.ondataavailable = (event) => {
          if (event.data.size) current.chunks.push(event.data);
        };
        recorder.onerror = (event) => {
          current.error = (event as Event & { error?: unknown }).error ?? event;
        };
        recorder.onstop = () => {
          current.endedAt ||= performance.now();
          videoTracks.forEach((track) => track.stop());
          done();
        };
        recorder.start(1000);
        session = current;
      } catch (error) {
        videoTracks.forEach((track) => track.stop());
        throw new MediaError(FAILED, { cause: error });
      }
    },

    async stop(): Promise<Recording> {
      const current = session;
      if (!current) throw new MediaError('Nothing is being recorded.');
      session = null;
      halt(current);
      await current.stopped;
      if (current.error || !current.chunks.length) throw new MediaError(FAILED, { cause: current.error });
      const mimeType = current.recorder.mimeType || current.chunks[0].type;
      const extension = extensionFor(mimeType);
      const durationMs = current.endedAt - current.startedAt;
      let blob = new Blob(current.chunks, { type: mimeType });
      if (extension === 'webm') blob = await fixWebmDuration(blob, durationMs);
      return { blob, url: URL.createObjectURL(blob), mimeType, extension, durationSeconds: durationMs / 1000 };
    },

    cancel() {
      const current = session;
      if (!current) return;
      session = null;
      current.recorder.ondataavailable = null;
      current.chunks.length = 0;
      halt(current);
      current.videoTracks.forEach((track) => track.stop());
    },
  };
}
