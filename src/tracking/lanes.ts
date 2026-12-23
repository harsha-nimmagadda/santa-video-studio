/** A lane feeds one detector with the newest video frame each time it is free. */
import { createDetector, type Detector, type DetectorSetup, type Results, type Task } from './detectors';
import type { FromWorker, ToWorker } from './worker';
import workerUrl from './worker?worker&url';

export interface Lane {
  readonly task: Task;
  readonly kind: 'worker' | 'main';
  readonly delegate: string;
  readonly busy: boolean;
  /** Smoothed milliseconds per detection. */
  cost: number;
  /** Main-thread lanes decline when they have used their share of time; workers never do. */
  ready(now: number): boolean;
  detect(video: HTMLVideoElement, maxSize: number): Promise<Results[Task]>;
  close(): void;
}

/** Strictly increasing whole milliseconds, as MediaPipe requires. 1 was used by the warm-up. */
class Clock {
  private last = 1;
  next(): number {
    return (this.last = Math.max(this.last + 1, Math.round(performance.now())));
  }
}

const track = (lane: { cost: number }, ms: number) => {
  lane.cost = lane.cost ? lane.cost + (Math.min(ms, 400) - lane.cost) * 0.1 : ms;
};

/**
 * The worker starts from a blob: URL because only then does it inherit the page's
 * Content-Security-Policy. A worker started from its own URL would use that file's response
 * headers instead, and MediaPipe's usage metrics would get out (see models.ts).
 */
function spawn(): Worker {
  const url = new URL(workerUrl, document.baseURI).href;
  const blob = URL.createObjectURL(new Blob([`import ${JSON.stringify(url)};`], { type: 'text/javascript' }));
  const worker = new Worker(blob, { type: 'module' });
  setTimeout(() => URL.revokeObjectURL(blob), 60_000);
  return worker;
}

const START_TIMEOUT_MS = 40_000;

export async function createWorkerLane(setup: DetectorSetup): Promise<Lane> {
  const worker = spawn();
  const post = (message: ToWorker, transfer: Transferable[] = []) => worker.postMessage(message, transfer);
  let settle: { resolve(data: Results[Task]): void; reject(error: Error): void } | null = null;
  const lane = {
    task: setup.task, kind: 'worker' as const, delegate: '', busy: false, cost: 0,
    ready: () => !lane.busy,
    async detect(video: HTMLVideoElement, maxSize: number) {
      lane.busy = true;
      try {
        const shrink = maxSize ? Math.min(1, maxSize / Math.max(video.videoWidth, video.videoHeight)) : 1;
        const frame = shrink < 1
          ? await createImageBitmap(video, {
            resizeWidth: Math.round(video.videoWidth * shrink), resizeHeight: Math.round(video.videoHeight * shrink), resizeQuality: 'low',
          })
          : 'VideoFrame' in globalThis ? new VideoFrame(video) : await createImageBitmap(video);
        return await new Promise<Results[Task]>((resolve, reject) => {
          settle = { resolve, reject };
          post({ type: 'detect', frame, timestamp: clock.next() }, [frame]);
        });
      } finally {
        lane.busy = false;
        settle = null;
      }
    },
    close() {
      worker.terminate();
      settle?.reject(new Error('closed'));
    },
  };
  const clock = new Clock();

  await new Promise<void>((resolve, reject) => {
    const fail = (message: string) => {
      clearTimeout(timer);
      worker.terminate();
      reject(new Error(message));
      settle?.reject(new Error(message));
    };
    const timer = setTimeout(() => fail('The tracking worker did not start in time.'), START_TIMEOUT_MS);
    worker.onerror = (event) => fail(event.message || 'The tracking worker could not be loaded.');
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (data.type === 'ready') {
        clearTimeout(timer);
        lane.delegate = data.delegate;
        resolve();
      } else if (data.type === 'unavailable') {
        fail(data.message);
      } else if (data.type === 'result') {
        track(lane, data.cost);
        settle?.resolve(data.data);
      } else {
        settle?.reject(new Error(data.message));
      }
    };
    post({ type: 'init', setup: { ...setup, inWorker: true } });
  });
  return lane;
}

/** Most of the main thread each detector may take, so that drawing always gets a share. */
const DUTY: Record<Task, number> = { face: 0.4, pose: 0.2, hands: 0.2 };

export async function createMainLane(setup: DetectorSetup): Promise<Lane> {
  const detector: Detector = await createDetector({ ...setup, inWorker: false });
  const clock = new Clock();
  let last = -Infinity;
  const lane = {
    task: setup.task, kind: 'main' as const, delegate: detector.delegate, busy: false, cost: 0,
    ready: (now: number) => !lane.busy && now - last >= lane.cost / DUTY[setup.task] - 4,
    async detect(video: HTMLVideoElement) {
      lane.busy = true;
      // Its own task, so that a rendered frame can come between two detectors.
      await new Promise((resolve) => setTimeout(resolve, 0));
      try {
        last = performance.now();
        const data = detector.detect(video, clock.next());
        track(lane, performance.now() - last);
        return data;
      } finally {
        lane.busy = false;
      }
    },
    close: () => detector.close(),
  };
  return lane;
}
