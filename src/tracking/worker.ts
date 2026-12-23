/** Runs one detector off the main thread. Started by lanes.ts, one worker per detector. */
import { createDetector, type Detector, type DetectorSetup, type Results, type Task } from './detectors';

export type ToWorker =
  | { type: 'init'; setup: DetectorSetup }
  | { type: 'detect'; frame: VideoFrame | ImageBitmap; timestamp: number };

export type FromWorker =
  | { type: 'ready'; delegate: string }
  | { type: 'unavailable'; message: string }
  | { type: 'result'; data: Results[Task]; cost: number }
  | { type: 'failed'; message: string };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
  postMessage(message: FromWorker): void;
};
let detector: Detector | null = null;

scope.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      if (!new OffscreenCanvas(1, 1).getContext('webgl2')) throw new Error('No WebGL2 in workers');
      detector = await createDetector(data.setup);
      scope.postMessage({ type: 'ready', delegate: detector.delegate });
    } catch (error) {
      scope.postMessage({ type: 'unavailable', message: String(error) });
    }
    return;
  }
  try {
    const start = performance.now();
    const result = detector!.detect(data.frame, data.timestamp);
    scope.postMessage({ type: 'result', data: result, cost: performance.now() - start });
  } catch (error) {
    scope.postMessage({ type: 'failed', message: String(error) });
  } finally {
    data.frame.close();
  }
};
