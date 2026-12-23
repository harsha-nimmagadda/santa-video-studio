import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StudioController, type StudioDeps } from './studio';

function setup() {
  const sources: { dispose: ReturnType<typeof vi.fn> }[] = [];
  const makeSource = (kind: 'camera' | 'file') => {
    const source = {
      kind,
      stream: null,
      dispose: vi.fn(),
      video: {
        currentTime: 0, ended: false, loop: true, paused: true, duration: 10,
        pause: vi.fn(), play: vi.fn(async () => {}), addEventListener: vi.fn(), removeEventListener: vi.fn(),
      },
    };
    sources.push(source);
    return source;
  };
  const recorder = {
    state: 'idle' as const,
    start: vi.fn(),
    cancel: vi.fn(),
    stop: vi.fn(async () => ({ blob: new Blob(), url: 'blob:r', mimeType: 'video/mp4', extension: 'mp4', durationSeconds: 1 })),
  };
  const stage = {
    canvas: { remove: vi.fn() }, setCharacter: vi.fn(), setScene: vi.fn(), setAspect: vi.fn(), setTitle: vi.fn(),
    setPerformanceSource: vi.fn(), revealGift: vi.fn(async () => {}), hideGift: vi.fn(), playGesture: vi.fn(),
    start: vi.fn(), stop: vi.fn(), dispose: vi.fn(),
  };
  const tracker = { init: vi.fn(async () => {}), start: vi.fn(), stop: vi.fn(), sample: vi.fn(() => null), calibrate: vi.fn(), dispose: vi.fn() };
  const voice = { output: {}, level: () => 0, set: vi.fn(), setMonitor: vi.fn(), dispose: vi.fn() };
  const deps = {
    createStage: () => stage,
    createTracker: () => tracker,
    createDemoSource: () => () => null,
    openCamera: vi.fn(async () => makeSource('camera')),
    openVideoFile: vi.fn(async () => makeSource('file')),
    createVoiceChain: vi.fn(async () => voice),
    createRecorder: () => recorder,
    canRecord: () => true,
  };
  const studio = new StudioController({ deps: deps as unknown as StudioDeps });
  studio.attach({ appendChild: vi.fn() } as unknown as HTMLElement);
  return { studio, deps, sources, recorder, stage, tracker, voice };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('StudioController', () => {
  it('ignores a double click on the camera button', async () => {
    const { studio, deps } = setup();
    await Promise.all([studio.useCamera(), studio.useCamera()]);
    expect(deps.openCamera).toHaveBeenCalledTimes(1);
    expect(studio.state.source).toBe('camera');
  });

  it('counts down, records and stops', async () => {
    const { studio, recorder } = setup();
    await studio.useCamera();
    studio.record();
    studio.record();
    expect(studio.state.countdown).toBe(3);
    await vi.advanceTimersByTimeAsync(3000);
    expect(recorder.start).toHaveBeenCalledTimes(1);
    expect(studio.state.phase).toBe('recording');
    await studio.stop();
    expect(studio.state.result?.url).toBe('blob:r');
  });

  it('can cancel the countdown', async () => {
    const { studio, recorder } = setup();
    await studio.useCamera();
    studio.record();
    await studio.stop();
    await vi.advanceTimersByTimeAsync(4000);
    expect(recorder.start).not.toHaveBeenCalled();
    expect(studio.state.phase).toBe('idle');
  });

  it('cancels the recording when the source changes', async () => {
    const { studio, recorder, sources, voice } = setup();
    await studio.useCamera();
    studio.record();
    await vi.advanceTimersByTimeAsync(3000);
    await studio.useFile({} as File);
    expect(recorder.cancel).toHaveBeenCalled();
    expect(sources[0]!.dispose).toHaveBeenCalled();
    expect(voice.dispose).toHaveBeenCalled();
    expect(studio.state).toMatchObject({ source: 'file', phase: 'idle', result: null });
  });

  it('disposes a camera that arrives after it is no longer wanted', async () => {
    const { studio, deps, sources } = setup();
    const pending = studio.useCamera();
    studio.dispose();
    await pending;
    expect(sources[0]!.dispose).toHaveBeenCalled();
    expect(deps.createVoiceChain).not.toHaveBeenCalled();
  });

  it('offers a retry when the models fail to load', async () => {
    const { studio, tracker, sources } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    tracker.init.mockRejectedValueOnce(new Error('offline'));
    await studio.useCamera();
    expect(studio.state).toMatchObject({ source: null, canRetry: true });
    expect(sources[0]!.dispose).toHaveBeenCalled();
    await studio.retry();
    expect(studio.state.source).toBe('camera');
  });

  it('plays an upload from the start and monitors it', async () => {
    const { studio, recorder, sources, voice, tracker } = setup();
    await studio.useFile({} as File);
    expect(voice.setMonitor).toHaveBeenCalledWith(true);
    expect(tracker.start).toHaveBeenCalledWith(expect.anything(), { mirror: false });
    studio.record();
    await vi.advanceTimersByTimeAsync(0);
    expect(recorder.start).toHaveBeenCalled();
    expect((sources[0] as unknown as { video: { loop: boolean } }).video.loop).toBe(false);
  });
});
