import type { PerformanceFrame, Tracker, TrackerOptions } from '../core/types';
import { conditionBlendshapes } from './blendshapes';
import { lerp } from './math';
import { createLandmarkers, downloadModels, type Landmarkers, type ModelBytes } from './models';
import { HeadNeutral, mirrorHead, retargetBody, rotationFromMatrix } from './retarget';
import { PerformanceSmoother } from './smoother';

/** Most of the main thread that each detector may use, so that rendering always gets a share. */
const FACE_DUTY = 0.65;
const POSE_DUTY = 0.2;
const POSE_MIN_INTERVAL_MS = 80;
/** Without a detection for this long, a source that should be playing counts as stalled. */
const STALL_MS = 700;
const MAX_FAILURES = 5;

/** Paces one detector and guarantees the strictly increasing timestamps MediaPipe requires. */
class Pacer {
  cost = 0;
  private lastStart = -Infinity;
  private lastTimestamp = 1; // 1 was used by the warm-up

  constructor(private readonly duty: number, private readonly minInterval: number) {}

  due(now: number): boolean {
    // 4ms of slack, or frames arriving a hair early would halve the rate.
    return now - this.lastStart >= Math.max(this.minInterval, this.cost / this.duty) - 4;
  }

  run<T>(detect: (timestamp: number) => T): T {
    const start = performance.now();
    this.lastStart = start;
    this.lastTimestamp = Math.max(this.lastTimestamp + 1, Math.round(start));
    const result = detect(this.lastTimestamp);
    // One slow frame (shader compilation, a busy tab) must not throttle for long.
    this.cost = lerp(this.cost, Math.min(performance.now() - start, 400), 0.2);
    return result;
  }
}

/** Everything that belongs to one start() call; discarded on stop(). */
interface Session {
  video: HTMLVideoElement;
  mirror: boolean;
  smoother: PerformanceSmoother;
  neutral: HeadNeutral;
  lastResultMs: number;
  detected: boolean;
  stop(): void;
}

class MediaPipeTracker implements Tracker {
  private bytes: ModelBytes | null = null;
  private landmarkers: Landmarkers | null = null;
  private initializing: Promise<void> | null = null;
  private readonly progressListeners = new Set<(progress: number) => void>();
  private session: Session | null = null;
  private facePacer = new Pacer(FACE_DUTY, 0);
  private posePacer = new Pacer(POSE_DUTY, POSE_MIN_INTERVAL_MS);
  private failures = 0;
  private generation = 0;

  init(onProgress?: (progress: number) => void): Promise<void> {
    if (this.landmarkers) {
      onProgress?.(1);
      return Promise.resolve();
    }
    if (onProgress) this.progressListeners.add(onProgress);
    if (!this.initializing) {
      const loading = this.load(this.generation).finally(() => {
        if (this.initializing !== loading) return; // disposed and restarted meanwhile
        this.initializing = null;
        this.progressListeners.clear();
      });
      this.initializing = loading;
    }
    return this.initializing;
  }

  private async load(generation: number): Promise<void> {
    const report = (p: number) => {
      if (generation === this.generation) this.progressListeners.forEach((listener) => listener(p));
    };
    report(0);
    const bytes = this.bytes ?? (await downloadModels(report));
    const landmarkers = await createLandmarkers(bytes, ['GPU', 'CPU']);
    if (generation !== this.generation) {
      landmarkers.face.close();
      landmarkers.pose.close();
      throw new Error('Motion tracking was closed while it was starting.');
    }
    this.bytes = bytes;
    this.use(landmarkers);
    report(1);
  }

  private use(landmarkers: Landmarkers | null): void {
    this.landmarkers?.face.close();
    this.landmarkers?.pose.close();
    this.landmarkers = landmarkers;
    this.facePacer = new Pacer(FACE_DUTY, 0);
    this.posePacer = new Pacer(POSE_DUTY, POSE_MIN_INTERVAL_MS);
    this.failures = 0;
  }

  start(video: HTMLVideoElement, options: TrackerOptions): void {
    this.stop();
    const session: Session = {
      video,
      mirror: options.mirror,
      smoother: new PerformanceSmoother(),
      neutral: new HeadNeutral(),
      lastResultMs: performance.now(),
      detected: false,
      stop: () => {},
    };
    session.stop = this.watchFrames(session);
    this.session = session;
  }

  stop(): void {
    this.session?.stop();
    this.session = null;
  }

  /** Calls detect() for each new video frame. Both callbacks pause by themselves in a hidden tab. */
  private watchFrames(session: Session): () => void {
    const { video } = session;
    let handle = 0;
    let cancelled = false;

    if ('requestVideoFrameCallback' in video) {
      const onFrame = () => {
        if (cancelled) return;
        // Ask first: a frame that arrives during detection is then not missed.
        handle = video.requestVideoFrameCallback(onFrame);
        // While paused no later frame will make up for a skipped one, as when scrubbing.
        if (!this.detect(session) && video.paused) {
          setTimeout(() => !cancelled && this.detect(session), 150);
        }
      };
      handle = video.requestVideoFrameCallback(onFrame);
      // A paused video already showing its frame delivers no callback until play or seek.
      const first = setInterval(() => {
        if (session.detected) clearInterval(first);
        else if (video.paused) this.detect(session);
      }, 250);
      return () => {
        cancelled = true;
        clearInterval(first);
        video.cancelVideoFrameCallback(handle);
      };
    }

    let lastTime = -1;
    const element = video as HTMLVideoElement;
    const poll = () => {
      if (cancelled) return;
      handle = requestAnimationFrame(poll);
      if (element.currentTime === lastTime || element.seeking || element.readyState < 2) return;
      if (this.detect(session)) lastTime = element.currentTime;
    };
    handle = requestAnimationFrame(poll);
    return () => {
      cancelled = true;
      cancelAnimationFrame(handle);
    };
  }

  /** Runs the detectors that are due. Returns false if this frame was skipped. */
  private detect(session: Session): boolean {
    const { video, smoother, neutral, mirror } = session;
    const { landmarkers } = this;
    if (!landmarkers || video.readyState < 2 || !video.videoWidth) return false;
    if (!this.facePacer.due(performance.now())) return false;

    try {
      const face = this.facePacer.run((t) => landmarkers.face.detectForVideo(video, t));
      const seenAt = performance.now();
      const shapes = face.faceBlendshapes[0];
      const matrix = face.facialTransformationMatrixes[0];
      if (shapes && matrix) {
        const head = neutral.apply(rotationFromMatrix(matrix.data));
        smoother.pushFace(
          {
            blendshapes: conditionBlendshapes(shapes.categories, mirror),
            head: mirror ? mirrorHead(head) : head,
          },
          seenAt,
        );
      } else {
        smoother.pushFace(null, seenAt);
      }
      session.lastResultMs = seenAt;
      session.detected = true;
      this.failures = 0;
    } catch (error) {
      this.onFailure(error);
      return true;
    }

    // In its own task, so that a rendered frame can come between the two detectors.
    if (this.posePacer.due(performance.now())) setTimeout(() => this.detectBody(session), 0);
    return true;
  }

  private detectBody(session: Session): void {
    const { video, smoother, mirror } = session;
    const { landmarkers } = this;
    if (session !== this.session || !landmarkers || video.readyState < 2) return;
    if (!this.posePacer.due(performance.now())) return;
    try {
      const result = this.posePacer.run((t) => landmarkers.pose.detectForVideo(video, t));
      const world = result.worldLandmarks[0];
      const image = result.landmarks[0];
      smoother.pushBody(world && image ? retargetBody(world, image, mirror) : null, performance.now());
      result.close();
    } catch (error) {
      this.onFailure(error);
    }
  }

  /** A lost graphics context makes every call fail; rebuild on the CPU rather than freeze. */
  private onFailure(error: unknown): void {
    this.failures++;
    if (this.failures === 1) console.warn('Motion tracking missed a frame.', error);
    if (this.failures < MAX_FAILURES || !this.bytes) return;
    const { bytes, generation } = this;
    this.use(null);
    if (this.initializing) return;
    const rebuilding = createLandmarkers(bytes, ['CPU'])
      .then((landmarkers) => {
        if (generation === this.generation) return this.use(landmarkers);
        landmarkers.face.close();
        landmarkers.pose.close();
      })
      .finally(() => {
        if (this.initializing === rebuilding) this.initializing = null;
      });
    this.initializing = rebuilding;
    rebuilding.catch((cause) => console.error('Motion tracking stopped.', cause));
  }

  sample(nowMs: number): PerformanceFrame | null {
    const { session } = this;
    if (!session?.detected) return null;
    const { video, smoother } = session;
    // A paused video holds its pose. An ended or stalled one lets the character go idle.
    const limit = Math.max(STALL_MS, 4 * (this.facePacer.cost / FACE_DUTY));
    const stalled = !video.paused && performance.now() - session.lastResultMs > limit;
    return smoother.sample(nowMs, video.ended || stalled);
  }

  calibrate(): void {
    this.session?.neutral.calibrate();
  }

  dispose(): void {
    this.generation++;
    this.stop();
    this.use(null);
    this.bytes = null;
    this.initializing = null;
    this.progressListeners.clear();
  }
}

/** sample(nowMs) expects the performance.now() / requestAnimationFrame clock. */
export function createTracker(): Tracker {
  return new MediaPipeTracker();
}
