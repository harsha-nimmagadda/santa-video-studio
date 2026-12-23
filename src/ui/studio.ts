/**
 * All non-visual orchestration: owns the stage, tracker, source, voice chain and
 * recorder. React subscribes to `state` and calls methods; nothing here renders.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { santa } from '../characters/santa';
import type {
  AspectRatio, Gift, PerformanceFrame, Recorder, Recording, Stage, Tracker, VoiceChain, VoiceSettings,
} from '../core/types';
import * as media from '../media';
import type { MediaSource } from '../media';
import { scenes } from '../scenes';
import { createStage } from '../stage';
import { createDemoSource, createTracker } from '../tracking';

export interface StudioDeps {
  createStage: typeof createStage;
  createTracker: typeof createTracker;
  createDemoSource: typeof createDemoSource;
  openCamera: typeof media.openCamera;
  openVideoFile: typeof media.openVideoFile;
  createVoiceChain: typeof media.createVoiceChain;
  createRecorder: typeof media.createRecorder;
  canRecord: typeof media.canRecord;
}

const realDeps: StudioDeps = {
  createStage,
  createTracker,
  createDemoSource,
  openCamera: media.openCamera,
  openVideoFile: media.openVideoFile,
  createVoiceChain: media.createVoiceChain,
  createRecorder: media.createRecorder,
  canRecord: media.canRecord,
};

export type SourceKind = 'camera' | 'file' | 'demo';
export type Phase = 'idle' | 'countdown' | 'recording' | 'finishing';

export interface StudioState {
  /** Why there is no Santa on screen, if there isn't. */
  stageError: string | null;
  canRecord: boolean;
  source: SourceKind | null;
  loading: { kind: SourceKind; progress: number } | null;
  error: string | null;
  canRetry: boolean;
  phase: Phase;
  countdown: number;
  elapsed: number;
  /** 0..1 through an uploaded file; null when unknown or live. */
  progress: number | null;
  result: Recording | null;
  saved: boolean;
  faceMissing: boolean;
  /** The tab was hidden during this recording. */
  wasHidden: boolean;
  revealed: string | null;
  voiceFailed: boolean;
}

const initialState: StudioState = {
  stageError: null, canRecord: true, source: null, loading: null, error: null, canRetry: false,
  phase: 'idle', countdown: 0, elapsed: 0, progress: null, result: null, saved: false,
  faceMissing: false, wasHidden: false, revealed: null, voiceFailed: false,
};

export interface StageSettings { sceneId: string; aspect: AspectRatio; title: string; voice: VoiceSettings }

interface Silent { stream: MediaStream; close(): void }

/** Demo mode has no microphone, but the recorder should still get an audio track. */
function silentAudio(): Silent | null {
  if (typeof AudioContext === 'undefined') return null;
  const ctx = new AudioContext();
  const dest = ctx.createMediaStreamDestination();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  gain.gain.value = 0;
  osc.connect(gain).connect(dest);
  osc.start();
  void ctx.resume();
  return { stream: dest.stream, close: () => void ctx.close().catch(() => {}) };
}

const revoke = (r: Recording) => URL.revokeObjectURL(r.url);

export class StudioController {
  state: StudioState = initialState;
  readonly demo: boolean;
  private deps: StudioDeps;
  private listeners = new Set<() => void>();
  private stage: Stage | null = null;
  private tracker: Tracker | null = null;
  private source: MediaSource | null = null;
  private silent: Silent | null = null;
  private voice: VoiceChain | null = null;
  private recorder: Recorder | null = null;
  private settings: StageSettings | null = null;
  private appliedScene = '';
  private appliedAspect = '';
  /** Bumped whenever the source changes, so late async results can tell they are stale. */
  private seq = 0;
  private lastRequest: { kind: SourceKind; file?: File } | null = null;
  private frameConfidence = 1;
  private lostSince: number | null = null;
  private countdownTimer: ReturnType<typeof setTimeout> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private faceTimer: ReturnType<typeof setInterval> | null = null;
  private wakeLock: { release(): Promise<void> } | null = null;
  private offEnded: (() => void) | null = null;
  private disposed = false;

  constructor(options: { demo?: boolean; deps?: StudioDeps } = {}) {
    this.demo = options.demo ?? false;
    this.deps = options.deps ?? realDeps;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getSnapshot = () => this.state;

  private set(patch: Partial<StudioState>) {
    if (this.disposed) return;
    const changed = (Object.keys(patch) as (keyof StudioState)[]).some((k) => patch[k] !== this.state[k]);
    if (!changed) return;
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  /* ---------- stage ---------- */

  attach(container: HTMLElement) {
    let canRecord = false;
    try { canRecord = this.deps.canRecord(); } catch { /* treated as unsupported */ }
    this.set({ canRecord });
    try {
      const stage = this.deps.createStage();
      this.stage = stage;
      stage.setCharacter(santa);
      container.appendChild(stage.canvas);
      this.appliedScene = this.appliedAspect = '';
      this.applyStage();
      stage.start();
    } catch (error) {
      console.error(error);
      this.stage?.canvas.remove();
      this.stage = null;
      this.set({ stageError: "Santa can't appear in this browser. Please try an up-to-date Chrome, Safari, Edge or Firefox." });
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);
  }

  applySettings(settings: StageSettings) {
    this.settings = settings;
    this.applyStage();
    this.voice?.set(settings.voice);
  }

  private applyStage() {
    const { stage, settings } = this;
    if (!stage || !settings) return;
    const scene = scenes.find((s) => s.id === settings.sceneId) ?? scenes[0];
    // Building a set freezes the picture for a moment, so never during a take.
    if (scene && scene.id !== this.appliedScene && this.state.phase === 'idle') {
      stage.setScene(scene);
      this.appliedScene = scene.id;
    }
    // Resizing the canvas would break a recording in progress.
    if (settings.aspect !== this.appliedAspect && this.state.phase === 'idle') {
      stage.setAspect(settings.aspect);
      this.appliedAspect = settings.aspect;
    }
    stage.setTitle(settings.title);
  }

  /* ---------- source ---------- */

  get video(): HTMLVideoElement | null {
    return this.source?.video ?? null;
  }

  useCamera = () => this.open(this.demo ? 'demo' : 'camera');
  useFile = (file: File) => this.open('file', file);
  retry = () => (this.lastRequest ? this.open(this.lastRequest.kind, this.lastRequest.file) : Promise.resolve());

  private async open(kind: SourceKind, file?: File) {
    if (this.disposed || this.state.loading?.kind === kind) return; // double click
    this.teardownSource();
    const seq = this.seq;
    this.lastRequest = { kind, file };
    this.set({ loading: { kind, progress: 0 }, error: null, canRetry: false });
    const stale = () => seq !== this.seq || this.disposed;
    const fail = (message: string, canRetry = true) => this.set({ loading: null, error: message, canRetry });

    if (kind === 'demo') {
      try {
        const demo = this.deps.createDemoSource();
        this.silent = silentAudio();
        this.watch(demo);
        this.set({ loading: null, source: 'demo' });
      } catch (error) {
        console.error(error);
        fail("The demo couldn't start.");
      }
      return;
    }

    // Ask for the camera straight away (needs the click), and load models alongside.
    const opening = (async () => (kind === 'file' ? this.deps.openVideoFile(file!) : this.deps.openCamera()))();
    const loading = (async () => {
      this.tracker ??= this.deps.createTracker();
      await this.tracker.init((progress) => {
        if (!stale()) this.set({ loading: { kind, progress } });
      });
    })();
    const [opened, loaded] = await Promise.allSettled([opening, loading]);
    if (stale()) {
      if (opened.status === 'fulfilled') opened.value.dispose();
      return;
    }
    if (opened.status === 'rejected') {
      console.error(opened.reason);
      const reason = opened.reason as { name?: string; message?: string };
      fail(reason?.name === 'MediaError' && reason.message
        ? reason.message
        : kind === 'file' ? "That video couldn't be opened. Try another one." : "The camera couldn't start. Check it's allowed, then try again.",
        kind !== 'file'); // the same file would only fail again
      return;
    }
    if (loaded.status === 'rejected') {
      console.error(loaded.reason);
      opened.value.dispose();
      // The tracker's own messages are written for the person reading them.
      fail((loaded.reason as Error)?.message || "Face tracking didn't load. Check your connection and try again.");
      return;
    }

    const source = opened.value;
    this.source = source;
    let voice: VoiceChain | null = null;
    try {
      voice = await this.deps.createVoiceChain(source, this.settings?.voice ?? { enabled: true, strength: 0.6 });
    } catch (error) {
      console.error(error);
    }
    if (stale()) {
      voice?.dispose(); // the source itself was disposed by whoever made us stale
      return;
    }
    this.voice = voice;
    if (this.settings) voice?.set(this.settings.voice);
    voice?.setMonitor(kind === 'file');
    try {
      this.tracker!.start(source.video, { mirror: kind === 'camera' });
    } catch (error) {
      console.error(error);
      this.teardownSource();
      fail("Face tracking couldn't start. Please try again.");
      return;
    }
    this.watch((now) => this.tracker?.sample(now) ?? null);
    this.set({ loading: null, source: kind, voiceFailed: !voice });
  }

  /** Feeds the stage and keeps an eye on whether a face is visible. */
  private watch(sample: (nowMs: number) => PerformanceFrame | null) {
    this.frameConfidence = 1;
    this.lostSince = null;
    this.stage?.setPerformanceSource((now) => {
      const frame = sample(now);
      this.frameConfidence = frame?.faceConfidence ?? 0;
      return frame;
    });
    this.faceTimer = setInterval(() => {
      const paused = this.source?.kind === 'file' && this.source.video.paused;
      if (this.frameConfidence >= 0.35 || paused) this.lostSince = null;
      else this.lostSince ??= Date.now();
      this.set({ faceMissing: this.lostSince !== null && Date.now() - this.lostSince > 1200 });
    }, 300);
  }

  /** Back to the idle Santa. Cancels anything in progress. */
  closeSource = () => {
    this.teardownSource();
    this.set({ error: null, canRetry: false });
  };

  private teardownSource() {
    this.seq++;
    this.abortRecording();
    if (this.faceTimer) clearInterval(this.faceTimer);
    this.faceTimer = null;
    this.stage?.setPerformanceSource(null);
    this.tracker?.stop();
    this.voice?.dispose();
    this.voice = null;
    this.source?.dispose();
    this.source = null;
    this.silent?.close();
    this.silent = null;
    this.set({ source: null, loading: null, faceMissing: false, voiceFailed: false });
  }

  level(): number {
    return this.voice?.level() ?? 0;
  }

  /* ---------- recording ---------- */

  record = () => {
    const { phase, result, source, canRecord } = this.state;
    if (phase !== 'idle' || result || !source || !canRecord || !this.stage) return;
    this.set({ error: null, canRetry: false, wasHidden: false, elapsed: 0, progress: null });
    if (source === 'file') {
      void this.recordFile();
      return;
    }
    const count = (n: number) => {
      if (n === 0) {
        this.countdownTimer = null;
        // The performer is looking at the camera now: a good moment to re-centre Santa's head.
        if (source === 'camera' && this.frameConfidence >= 0.35) this.calibrate();
        this.beginRecording();
        return;
      }
      this.set({ phase: 'countdown', countdown: n });
      this.countdownTimer = setTimeout(() => count(n - 1), 1000);
    };
    count(3);
  };

  private beginRecording(): boolean {
    try {
      this.hideGift();
      const recorder = this.deps.createRecorder();
      recorder.start(this.stage!.canvas, this.voice?.output ?? this.source?.stream ?? this.silent?.stream ?? null);
      this.recorder = recorder;
    } catch (error) {
      console.error(error);
      this.set({ phase: 'idle', error: "Recording couldn't start in this browser." });
      return false;
    }
    const started = Date.now();
    this.set({ phase: 'recording', elapsed: 0, wasHidden: typeof document !== 'undefined' && document.hidden });
    this.tickTimer = setInterval(() => {
      const video = this.source?.kind === 'file' ? this.source.video : null;
      const duration = video?.duration ?? NaN;
      this.set({
        elapsed: Math.floor((Date.now() - started) / 1000),
        progress: video && Number.isFinite(duration) && duration > 0 ? Math.min(1, video.currentTime / duration) : null,
      });
    }, 200);
    void this.lockScreen();
    return true;
  }

  private async recordFile() {
    const seq = this.seq;
    const video = this.source!.video;
    this.set({ phase: 'countdown', countdown: 0 });
    const stale = () => seq !== this.seq || this.state.phase === 'idle';
    try {
      video.pause();
      video.loop = false;
      await rewind(video);
      if (stale() || !this.beginRecording()) return;
      const ended = () => void this.stop();
      video.addEventListener('ended', ended);
      this.offEnded = () => video.removeEventListener('ended', ended);
      await video.play();
    } catch (error) {
      if (seq !== this.seq) return;
      console.error(error);
      this.abortRecording();
      this.set({ error: "That video couldn't be played. Try another one." });
    }
  }

  stop = async () => {
    if (this.state.phase === 'countdown') {
      this.abortRecording();
      return;
    }
    const recorder = this.recorder;
    if (this.state.phase !== 'recording' || !recorder) return;
    const seq = this.seq;
    this.set({ phase: 'finishing' });
    this.stopTimers();
    if (this.source?.kind === 'file') this.source.video.pause();
    try {
      const result = await recorder.stop();
      if (seq !== this.seq || this.disposed) {
        revoke(result);
        return;
      }
      this.recorder = null;
      this.set({ phase: 'idle', result, saved: false });
      this.applyStage();
    } catch (error) {
      console.error(error);
      if (seq !== this.seq) return;
      this.recorder = null;
      this.set({ phase: 'idle', error: 'The video was lost while saving. Please record it again.' });
    }
  };

  private abortRecording() {
    this.stopTimers();
    this.recorder?.cancel();
    this.recorder = null;
    if (this.source?.kind === 'file') this.source.video.pause();
    this.set({ phase: 'idle', progress: null });
    this.applyStage();
  }

  private stopTimers() {
    if (this.countdownTimer) clearTimeout(this.countdownTimer);
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.countdownTimer = this.tickTimer = null;
    this.offEnded?.();
    this.offEnded = null;
    void this.wakeLock?.release().catch(() => {});
    this.wakeLock = null;
  }

  private async lockScreen() {
    try {
      const lock = await (globalThis.navigator as Navigator | undefined)?.wakeLock?.request('screen');
      if (!lock) return;
      if (this.state.phase === 'recording') this.wakeLock = lock;
      else await lock.release();
    } catch { /* not allowed or not supported: recording still works */ }
  }

  private onVisibility = () => {
    if (this.state.phase !== 'recording') return;
    if (document.hidden) this.set({ wasHidden: true });
    else void this.lockScreen(); // the lock is dropped whenever the tab is hidden
  };

  markSaved = () => this.set({ saved: true });

  discardResult = () => {
    if (!this.state.result) return;
    revoke(this.state.result);
    this.set({ result: null, saved: false, wasHidden: false });
  };

  /* ---------- performing ---------- */

  toggleGift = (gift: Gift) => {
    if (!this.stage) return;
    if (this.state.revealed === gift.id) return this.hideGift();
    this.set({ revealed: gift.id });
    this.stage.revealGift(gift).catch((error) => console.error(error));
  };

  hideGift = () => {
    this.stage?.hideGift();
    this.set({ revealed: null });
  };

  gesture = (gesture: 'wave' | 'laugh') => this.stage?.playGesture(gesture);

  calibrate = () => this.tracker?.calibrate();

  dispose() {
    if (this.disposed) return;
    this.teardownSource();
    if (this.state.result) revoke(this.state.result);
    this.disposed = true;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    this.tracker?.dispose();
    this.tracker = null;
    this.stage?.stop();
    this.stage?.canvas.remove();
    this.stage?.dispose();
    this.stage = null;
    this.listeners.clear();
  }
}

/** Seek to the first frame, without hanging if the browser never says "seeked". */
function rewind(video: HTMLVideoElement): Promise<void> {
  if (video.currentTime === 0 && !video.ended) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      video.removeEventListener('seeked', done);
      resolve();
    };
    const timer = setTimeout(done, 1500);
    video.addEventListener('seeked', done);
    video.currentTime = 0;
  });
}

const placeholder = new StudioController({ deps: {} as StudioDeps });

/** One controller per mount (safe under StrictMode's mount/unmount/mount). */
export function useStudio(demo: boolean, container: React.RefObject<HTMLDivElement | null>) {
  const [studio, setStudio] = useState<StudioController | null>(null);
  useEffect(() => {
    const next = new StudioController({ demo });
    if (container.current) next.attach(container.current);
    setStudio(next);
    return () => next.dispose();
  }, [demo, container]);
  const current = studio ?? placeholder;
  const state = useSyncExternalStore(current.subscribe, current.getSnapshot);
  return { studio, state };
}
