/**
 * Loads MediaPipe and its models. Wasm is served from our own origin.
 *
 * PRIVACY: tasks-vision 1.5 also POSTs usage metrics (never images or landmarks) to
 * https://odml.pa.googleapis.com/v1/log and has no option to turn that off. A page that must not
 * do so needs a Content-Security-Policy whose connect-src omits that host, as dev/tracking.html
 * does; MediaPipe then drops the metrics and tracking is unaffected.
 */
import type { FaceLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision';

const MODEL_BASE_URL = 'https://storage.googleapis.com/mediapipe-models';
const FACE_MODEL = {
  url: `${MODEL_BASE_URL}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
  approxBytes: 3_760_000,
};
const POSE_MODEL = {
  url: `${MODEL_BASE_URL}/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`,
  approxBytes: 5_780_000,
};
const STALL_MS = 30_000;
/** Share of the progress bar given to downloading; the rest is start-up. */
const DOWNLOAD_SHARE = 0.85;

export type Delegate = 'GPU' | 'CPU';
export interface ModelBytes { face: Uint8Array; pose: Uint8Array }
export interface Landmarkers { face: FaceLandmarker; pose: PoseLandmarker; delegate: Delegate }

async function download(
  { url, approxBytes }: { url: string; approxBytes: number },
  onProgress: (loaded: number, total: number) => void,
): Promise<Uint8Array> {
  const abort = new AbortController();
  let timer = setTimeout(() => abort.abort(), STALL_MS);
  try {
    const response = await fetch(url, { signal: abort.signal });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status} for ${url}`);
    const total = Number(response.headers.get('content-length')) || approxBytes;
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      clearTimeout(timer);
      timer = setTimeout(() => abort.abort(), STALL_MS);
      chunks.push(value);
      loaded += value.length;
      onProgress(loaded, Math.max(total, loaded));
    }
    const bytes = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return bytes;
  } finally {
    clearTimeout(timer);
  }
}

export async function downloadModels(onProgress: (progress: number) => void): Promise<ModelBytes> {
  const parts = [FACE_MODEL, POSE_MODEL].map((m) => ({ loaded: 0, total: m.approxBytes }));
  const report = (i: number) => (loaded: number, total: number) => {
    parts[i] = { loaded, total };
    const sum = (key: 'loaded' | 'total') => parts[0][key] + parts[1][key];
    onProgress((DOWNLOAD_SHARE * sum('loaded')) / sum('total'));
  };
  try {
    const [face, pose] = await Promise.all([
      download(FACE_MODEL, report(0)),
      download(POSE_MODEL, report(1)),
    ]);
    return { face, pose };
  } catch (cause) {
    throw new Error(
      'Could not download the motion-tracking files. Check your internet connection and try again.',
      { cause },
    );
  }
}

async function create(bytes: ModelBytes, delegate: Delegate): Promise<Landmarkers> {
  const { FaceLandmarker, FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
  const wasmUrl = new URL(`${import.meta.env.BASE_URL}mediapipe/wasm`, document.baseURI).href;
  const fileset = await FilesetResolver.forVisionTasks(wasmUrl);
  let face: FaceLandmarker | undefined;
  let pose: PoseLandmarker | undefined;
  try {
    // slice(): MediaPipe may take ownership of the buffer, and a CPU retry needs it again.
    face = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: bytes.face.slice(), delegate },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
    pose = await PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: bytes.pose.slice(), delegate },
      runningMode: 'VIDEO',
      numPoses: 1,
    });
    // A broken GPU often shows only on first use. This also gets shader compilation over with.
    const blank = document.createElement('canvas');
    blank.width = blank.height = 256;
    blank.getContext('2d')!.fillRect(0, 0, 256, 256);
    face.detectForVideo(blank, 1);
    pose.detectForVideo(blank, 1).close();
    return { face, pose, delegate };
  } catch (error) {
    face?.close();
    pose?.close();
    throw error;
  }
}

export async function createLandmarkers(bytes: ModelBytes, delegates: Delegate[]): Promise<Landmarkers> {
  // MediaPipe reads video frames through WebGL, even when the CPU does the inference.
  const probe = document.createElement('canvas').getContext('webgl2');
  if (!probe) {
    throw new Error(
      'This browser has 3D graphics (WebGL) turned off, which motion tracking needs. ' +
        'Turn on hardware acceleration in the browser settings, or try another browser.',
    );
  }
  probe.getExtension('WEBGL_lose_context')?.loseContext();

  let cause: unknown;
  for (const delegate of delegates) {
    try {
      return await create(bytes, delegate);
    } catch (error) {
      cause = error;
      console.warn(`Motion tracking could not start on the ${delegate}.`, error);
    }
  }
  throw new Error(
    'Motion tracking could not start in this browser. Try the latest Chrome, Edge or Safari.',
    { cause },
  );
}
