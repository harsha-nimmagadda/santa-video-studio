import type { PerformanceFrame, Tracker, TrackerOptions } from '../core/types';
import { conditionBlendshapes } from './blendshapes';
import type { Delegate, FaceData, HandData, PoseData, Task } from './detectors';
import type { Lane } from './lanes';
import { createLane, downloadModels, graphicsName, type ModelName } from './models';
import { PerformanceSmoother } from './smoother';
import { PerformerSolver } from './solver';

/** Without a detection for this long, a source that should be playing counts as stalled. */
const STALL_MS = 700;
const MAX_FAILURES = 5;
/** A detector on the graphics chip slower than this is moved to the CPU. */
const GPU_BUDGET_MS = 40;
const JUDGE_AFTER = 40;

export interface TrackingConfig {
  worker: boolean;
  /** Detectors that run on the graphics chip; the others run on the CPU. */
  gpu: Task[];
  pose: 'full' | 'lite';
  /** Two take turns, which doubles the rate but not the delay. */
  handLanes: number;
  /** Longest side of the picture given to the detectors; 0 = as it is. */
  maxSize: number;
}

/**
 * Measured on an i5-1135G7 with Santa rendering: detectors on the integrated GPU queue behind each
 * other and behind the drawing (face 17Hz, pose 9Hz, hands 6Hz), while CPU workers, two for hands,
 * give 24, 17 and 19Hz and leave drawing at 60fps. A separate graphics card has room for everything.
 */
export function configFor(graphics: string, threads: number): TrackingConfig {
  const strong = /nvidia|geforce|rtx|quadro|radeon (rx|pro)|apple/i.test(graphics);
  return strong
    ? { worker: true, gpu: ['face', 'pose', 'hands'], pose: 'full', handLanes: 1, maxSize: 0 }
    : { worker: true, gpu: [], pose: 'lite', handLanes: threads >= 8 ? 2 : 1, maxSize: 640 };
}

/** Everything that belongs to one start() call; discarded on stop(). */
interface Session {
  video: HTMLVideoElement;
  mirror: boolean;
  solver: PerformerSolver;
  smoother: PerformanceSmoother;
  /** Counts new video frames, so a free lane knows whether there is something new to look at. */
  frame: number;
  frameMs: number;
  seen: Record<Task, number>;
  /** Capture time of the newest result used. */
  done: Record<Task, number>;
  retryTimer?: ReturnType<typeof setTimeout>;
  /** Looking for absent hands costs as much as tracking two, so it is done less often. */
  nextHandSearch: number;
  lastResultMs: number;
  detected: boolean;
  stop(): void;
}

/** Raw results and timings, for dev/tracking.html. */
export interface TrackingProbe {
  onResult?(task: Task, data: FaceData | PoseData | HandData[] | null, capturedMs: number, arrivedMs: number): void;
}

export interface TrackerInternals {
  probe: TrackingProbe;
  /** Overrides configFor() at the next init(). */
  override: Partial<TrackingConfig>;
  stats(): Partial<Record<Task, { kind: string; delegate: string; model: string; costMs: number }>>;
}

class MediaPipeTracker implements Tracker, TrackerInternals {
  readonly probe: TrackingProbe = {};
  override: Partial<TrackingConfig> = {};
  private config: TrackingConfig = configFor('', 4);
  private lanes: Lane[] = [];
  private ready = false;
  private initializing: Promise<void> | null = null;
  private readonly progressListeners = new Set<(progress: number) => void>();
  private session: Session | null = null;
  private failures: Record<Task, number> = { face: 0, pose: 0, hands: 0 };
  private readonly replacing = new WeakSet<Lane>();
  private readonly judged = new WeakMap<Lane, number>();
  private generation = 0;

  init(onProgress?: (progress: number) => void): Promise<void> {
    if (this.ready) {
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
    this.config = { ...configFor(graphicsName(), navigator.hardwareConcurrency || 4), ...this.override };
    await downloadModels(['face', this.modelFor('pose'), 'hands'], report);
    let started = 0;
    const results = await Promise.allSettled(this.plan().map(async (task) => {
      const lane = await createLane(task, this.modelFor(task), this.delegates(task), this.config.worker);
      report(0.85 + (0.15 * ++started) / this.plan().length);
      return lane;
    }));
    const lanes = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const failed = results.find((r) => r.status === 'rejected');
    if (failed || generation !== this.generation) {
      lanes.forEach((lane) => lane.close());
      throw failed?.reason ?? new Error('Motion tracking was closed while it was starting.');
    }
    this.lanes = lanes;
    this.ready = true;
    report(1);
    if (this.session) this.pump(this.session);
  }

  private delegates(task: Task): Delegate[] {
    return this.config.gpu.includes(task) ? ['GPU', 'CPU'] : ['CPU'];
  }

  private plan(): Task[] {
    return ['face', 'pose', ...Array<Task>(this.config.handLanes).fill('hands')];
  }

  private modelFor(task: Task): ModelName {
    if (task !== 'pose') return task;
    return this.config.pose === 'full' ? 'poseFull' : 'poseLite';
  }

  start(video: HTMLVideoElement, options: TrackerOptions): void {
    this.stop();
    const session: Session = {
      video,
      mirror: options.mirror,
      solver: new PerformerSolver(options.mirror),
      smoother: new PerformanceSmoother(),
      frame: 0,
      frameMs: performance.now(),
      seen: { face: 0, pose: 0, hands: 0 },
      done: { face: 0, pose: 0, hands: 0 },
      nextHandSearch: 0,
      lastResultMs: performance.now(),
      detected: false,
      stop: () => {},
    };
    this.session = session;
    session.stop = this.watchFrames(session);
  }

  stop(): void {
    this.session?.stop();
    this.session = null;
  }

  /** Notes each new video frame and offers it to the lanes. Pauses by itself in a hidden tab. */
  private watchFrames(session: Session): () => void {
    const { video } = session;
    let handle = 0;
    let cancelled = false;
    const arrived = (capturedMs: number) => {
      session.frame++;
      session.frameMs = capturedMs;
      this.pump(session);
    };

    if ('requestVideoFrameCallback' in video) {
      const onFrame = (now: number, meta: VideoFrameCallbackMetadata) => {
        if (cancelled) return;
        handle = video.requestVideoFrameCallback(onFrame);
        // Cameras say when the picture was taken, which makes the prediction honest. Uploaded
        // video is matched to what is on screen.
        const captured = meta.captureTime;
        arrived(captured !== undefined && now - captured >= 0 && now - captured < 150 ? captured : now);
      };
      handle = video.requestVideoFrameCallback(onFrame);
      // A paused video already showing its frame delivers no callback until play or seek.
      const first = setInterval(() => {
        if (session.detected) clearInterval(first);
        else if (video.paused && video.readyState >= 2) arrived(performance.now());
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
      lastTime = element.currentTime;
      arrived(performance.now());
    };
    handle = requestAnimationFrame(poll);
    return () => {
      cancelled = true;
      cancelAnimationFrame(handle);
    };
  }

  /** Gives every free lane the newest frame it has not seen. Older frames are simply skipped. */
  private pump(session: Session): void {
    if (session !== this.session) return;
    for (const lane of this.lanes) {
      if (lane.busy || session.seen[lane.task] >= session.frame) continue;
      if (lane.task === 'hands' && !session.video.paused && performance.now() < session.nextHandSearch) continue;
      void this.run(session, lane);
    }
  }

  /** While paused no later frame will make up for a skipped one, as when scrubbing. */
  private retry(session: Session): void {
    if (!session.video.paused || session.retryTimer) return;
    session.retryTimer = setTimeout(() => {
      session.retryTimer = undefined;
      this.pump(session);
    }, 50);
  }

  private async run(session: Session, lane: Lane): Promise<void> {
    const { video, solver, smoother } = session;
    const { task } = lane;
    // A seek can announce its frame before the element will hand it over.
    if (video.readyState < 2 || !video.videoWidth || !lane.ready(performance.now())) {
      this.retry(session);
      return;
    }
    session.seen[task] = session.frame;
    const captured = session.frameMs;
    const aspect = video.videoWidth / video.videoHeight;
    try {
      const data = await lane.detect(video, this.config.maxSize);
      this.failures[task] = 0;
      if (session !== this.session) return;
      // With two lanes for one task a newer frame can finish first.
      if (captured < session.done[task]) return this.pump(session);
      session.done[task] = captured;
      const now = performance.now();
      if (task === 'face') {
        const face = data as FaceData | null;
        const head = solver.solveFace(face, captured);
        smoother.pushFace(
          face && head && { blendshapes: conditionBlendshapes(face.shapes, session.mirror), head }, captured, now);
      } else if (task === 'pose') {
        smoother.pushBody(solver.solveBody(data as PoseData | null, aspect, captured), captured, now);
      } else {
        const found = (data as HandData[]).length > 0;
        session.nextHandSearch = found ? 0 : now + (solver.wristInView ? 60 : 400);
        smoother.pushHands(solver.solveHands(data as HandData[], aspect, captured), captured, now);
      }
      this.judge(lane);
      session.lastResultMs = now;
      session.detected = true;
      this.probe.onResult?.(task, data, captured, now);
    } catch (error) {
      if (this.lanes.includes(lane)) this.onFailure(lane, error);
    }
    if (this.session) this.pump(this.session);
  }

  /** The guess in configFor() can be wrong; what a detector actually costs decides. */
  private judge(lane: Lane): void {
    if (lane.delegate !== 'GPU' || lane.kind !== 'worker' || this.override.gpu) return;
    const count = (this.judged.get(lane) ?? 0) + 1;
    this.judged.set(lane, count % JUDGE_AFTER);
    if (count < JUDGE_AFTER || lane.cost < GPU_BUDGET_MS) return;
    if (lane.task === 'pose') this.config.pose = 'lite';
    void this.replace(lane);
  }

  /** Moves a detector to the CPU. The old lane keeps running until the new one works. */
  private async replace(lane: Lane): Promise<void> {
    if (this.replacing.has(lane)) return;
    this.replacing.add(lane);
    const { generation } = this;
    const { task } = lane;
    try {
      const name = this.modelFor(task);
      await downloadModels([name]);
      const next = await createLane(task, name, ['CPU'], this.config.worker);
      if (generation !== this.generation) return next.close();
      this.lanes = this.lanes.map((l) => (l === lane ? next : l));
      lane.close();
      this.failures[task] = 0;
      if (this.session) this.pump(this.session);
    } catch (error) {
      console.error(`${task} tracking could not be restarted.`, error);
    }
  }

  /** A lost graphics context makes every call fail; rebuild on the CPU rather than freeze. */
  private onFailure(lane: Lane, error: unknown): void {
    const count = ++this.failures[lane.task];
    if (count === 1) console.warn(`${lane.task} tracking missed a frame.`, error);
    if (count === MAX_FAILURES) void this.replace(lane);
  }

  sample(nowMs: number): PerformanceFrame | null {
    const { session } = this;
    if (!session?.detected) return null;
    const { video, smoother } = session;
    // A paused video holds its pose. An ended or stalled one lets the character go idle.
    const limit = Math.max(STALL_MS, 4 * (this.lanes.find((l) => l.task === 'face')?.cost ?? 0));
    const stalled = !video.paused && performance.now() - session.lastResultMs > limit;
    return smoother.sample(nowMs, video.ended || stalled, video.paused && !video.ended);
  }

  calibrate(): void {
    this.session?.solver.calibrate();
  }

  stats(): ReturnType<TrackerInternals['stats']> {
    return Object.fromEntries(this.lanes.map((lane) =>
      [lane.task, { kind: lane.kind, delegate: lane.delegate, model: this.modelFor(lane.task), costMs: lane.cost }]));
  }

  dispose(): void {
    this.generation++;
    this.stop();
    this.lanes.forEach((lane) => lane.close());
    this.lanes = [];
    this.ready = false;
    this.initializing = null;
    this.progressListeners.clear();
  }
}

/** sample(nowMs) expects the performance.now() / requestAnimationFrame clock. */
export function createTracker(): Tracker {
  return new MediaPipeTracker();
}

/** The same tracker with its internals exposed, for the debug page. */
export function createDebugTracker(): Tracker & TrackerInternals {
  return new MediaPipeTracker();
}
