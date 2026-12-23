/**
 * Downloads the models and starts the detectors. Wasm is served from our own origin.
 *
 * PRIVACY: tasks-vision 1.5 also POSTs usage metrics (never images or landmarks) to
 * https://odml.pa.googleapis.com/v1/log and has no option to turn that off. The page's
 * Content-Security-Policy blocks it, in the workers too because of how lanes.ts starts them.
 */
import type { Delegate, Task } from './detectors';
import { createMainLane, createWorkerLane, type Lane } from './lanes';

const MODEL_BASE_URL = 'https://storage.googleapis.com/mediapipe-models';
const model = (path: string, name: string, approxBytes: number) =>
  ({ url: `${MODEL_BASE_URL}/${path}/${name}/float16/1/${name}.task`, approxBytes });

export const MODELS = {
  face: model('face_landmarker', 'face_landmarker', 3_760_000),
  poseFull: model('pose_landmarker', 'pose_landmarker_full', 9_400_000),
  poseLite: model('pose_landmarker', 'pose_landmarker_lite', 5_780_000),
  hands: model('hand_landmarker', 'hand_landmarker', 7_820_000),
};
export type ModelName = keyof typeof MODELS;

const STALL_MS = 30_000;
/** Share of the progress bar given to downloading; the rest is start-up. */
const DOWNLOAD_SHARE = 0.85;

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

const cache = new Map<ModelName, Uint8Array>();

/** Kept in memory, so a retry only fetches what is still missing. */
export async function downloadModels(
  names: ModelName[],
  onProgress: (progress: number) => void = () => {},
): Promise<void> {
  const parts = names.map((name) => {
    const size = cache.get(name)?.length;
    return { loaded: size ?? 0, total: size ?? MODELS[name].approxBytes };
  });
  try {
    await Promise.all(names.map(async (name, i) => {
      if (cache.has(name)) return;
      cache.set(name, await download(MODELS[name], (loaded, total) => {
        parts[i] = { loaded, total };
        const sum = (key: 'loaded' | 'total') => parts.reduce((n, p) => n + p[key], 0);
        onProgress((DOWNLOAD_SHARE * sum('loaded')) / sum('total'));
      }));
    }));
  } catch (cause) {
    throw new Error(
      'Could not download the motion-tracking files. Check your internet connection and try again.',
      { cause },
    );
  }
}

/** Name of the graphics chip. Throws a readable error when there is none to use. */
export function graphicsName(): string {
  // MediaPipe reads video frames through WebGL, even when the CPU does the inference.
  const probe = document.createElement('canvas').getContext('webgl2');
  if (!probe) {
    throw new Error(
      'This browser has 3D graphics (WebGL) turned off, which motion tracking needs. ' +
        'Turn on hardware acceleration in the browser settings, or try another browser.',
    );
  }
  const info = probe.getExtension('WEBGL_debug_renderer_info');
  const name = String(probe.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : probe.RENDERER));
  probe.getExtension('WEBGL_lose_context')?.loseContext();
  return name;
}

/** Worker first, then the main thread. The model must have been downloaded. */
export async function createLane(
  task: Task,
  name: ModelName,
  delegates: Delegate[],
  allowWorker = true,
): Promise<Lane> {
  const setup = {
    task, model: cache.get(name)!, delegates, inWorker: false,
    wasmUrl: new URL(`${import.meta.env.BASE_URL}mediapipe/wasm`, document.baseURI).href,
  };
  if (allowWorker && typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    try {
      return await createWorkerLane(setup);
    } catch (error) {
      console.warn(`${task} tracking is using the main thread.`, error);
    }
  }
  try {
    // Off the workers the GPU is the better choice everywhere: it blocks drawing for less time.
    return await createMainLane({ ...setup, delegates: ['GPU', 'CPU'] });
  } catch (cause) {
    throw new Error(
      'Motion tracking could not start in this browser. Try the latest Chrome, Edge or Safari.',
      { cause },
    );
  }
}
