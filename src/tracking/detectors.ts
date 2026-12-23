/**
 * One MediaPipe landmarker behind a plain-data interface. Runs in a worker (worker.ts) or, where
 * workers cannot do WebGL2, on the main thread.
 */
import { FaceLandmarker, HandLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { Point } from './solver';

export type Task = 'face' | 'pose' | 'hands';
export type Delegate = 'GPU' | 'CPU';

export interface FaceData { shapes: { categoryName: string; score: number }[]; matrix: number[] }
export interface PoseData { image: Point[]; world: Point[] }
export interface HandData { image: Point[]; world: Point[]; label: 'Left' | 'Right'; score: number }
/** null / empty when nobody was found. */
export interface Results { face: FaceData | null; pose: PoseData | null; hands: HandData[] }

export interface DetectorSetup {
  task: Task;
  model: Uint8Array;
  delegates: Delegate[];
  /** Absolute URL of the folder with MediaPipe's wasm files. */
  wasmUrl: string;
  inWorker: boolean;
}

export interface Detector {
  delegate: Delegate;
  detect(frame: TexImageSource, timestamp: number): Results[Task];
  close(): void;
}

const plain = (points: { x: number; y: number; z: number; visibility?: number }[]): Point[] =>
  points.map(({ x, y, z, visibility }) => ({ x, y, z, visibility }));

async function create(setup: DetectorSetup, delegate: Delegate): Promise<Detector> {
  // A module worker cannot load classic scripts, so MediaPipe ships a second build for it.
  const build = setup.inWorker ? 'vision_wasm_module_internal' : 'vision_wasm_internal';
  const fileset = {
    wasmLoaderPath: `${setup.wasmUrl}/${build}.js`,
    wasmBinaryPath: `${setup.wasmUrl}/${build}.wasm`,
  };
  const options = {
    // slice(): MediaPipe may take ownership of the buffer, and a CPU retry needs it again.
    baseOptions: { modelAssetBuffer: setup.model.slice(), delegate },
    runningMode: 'VIDEO' as const,
  };
  let close: () => void;
  let detect: Detector['detect'];
  if (setup.task === 'face') {
    const face = await FaceLandmarker.createFromOptions(fileset, {
      ...options, numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
    });
    close = () => face.close();
    detect = (frame, t) => {
      const r = face.detectForVideo(frame, t);
      const shapes = r.faceBlendshapes[0]?.categories;
      const matrix = r.facialTransformationMatrixes[0]?.data;
      return shapes && matrix
        ? { shapes: shapes.map(({ categoryName, score }) => ({ categoryName, score })), matrix: [...matrix] }
        : null;
    };
  } else if (setup.task === 'pose') {
    const pose = await PoseLandmarker.createFromOptions(fileset, { ...options, numPoses: 1 });
    close = () => pose.close();
    detect = (frame, t) => {
      const r = pose.detectForVideo(frame, t);
      const data = r.landmarks[0] && r.worldLandmarks[0]
        ? { image: plain(r.landmarks[0]), world: plain(r.worldLandmarks[0]) }
        : null;
      r.close();
      return data;
    };
  } else {
    const hands = await HandLandmarker.createFromOptions(fileset, {
      ...options, numHands: 2, minHandDetectionConfidence: 0.4, minTrackingConfidence: 0.4,
    });
    close = () => hands.close();
    detect = (frame, t) => {
      const r = hands.detectForVideo(frame, t);
      return r.landmarks.map((image, i) => ({
        image: plain(image),
        world: plain(r.worldLandmarks[i]),
        label: r.handedness[i][0].categoryName === 'Left' ? 'Left' as const : 'Right' as const,
        score: r.handedness[i][0].score,
      }));
    };
  }

  try {
    // A broken GPU often shows only on first use. This also gets shader compilation over with.
    const blank = setup.inWorker
      ? new OffscreenCanvas(256, 256)
      : Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
    (blank.getContext('2d') as CanvasRenderingContext2D).fillRect(0, 0, 256, 256);
    detect(blank, 1);
  } catch (error) {
    close();
    throw error;
  }
  return { delegate, detect, close };
}

export async function createDetector(setup: DetectorSetup): Promise<Detector> {
  let cause: unknown;
  for (const delegate of setup.delegates) {
    try {
      return await create(setup, delegate);
    } catch (error) {
      cause = error;
      console.warn(`${setup.task} tracking could not start on the ${delegate}.`, error);
    }
  }
  throw cause;
}
