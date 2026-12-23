/*
 * Graph:  source -> worklet -+-> [0] shifted -> highpass -> low shelf -> high shelf -> lowpass
 *                            |                  -> compressor -> (+ room) -> wet gain --+
 *                            +-> [1] delayed original -------------------> dry gain ----+-> master
 * master -> MediaStreamDestination (recorder), analyser (meter), monitor gain (speakers)
 *
 * LATENCY: audio leaves about 54 ms after it enters (48 ms pitch shifter + 6 ms compressor
 * look-ahead), the same with the effect on or off. That is within the usual lip-sync tolerance
 * for late audio, and face tracking also lags the camera, so the recorder does not compensate.
 */
import type { VoiceChain, VoiceSettings } from '../core/types';
import type { MediaSource } from './index';

const WORKLET = 'worklets/santa-voice.js';

// One context for the page: an element can be captured only once, and only by one context.
let shared: AudioContext | null = null;
let loading: Promise<void> | null = null;
const elementSources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();

function getContext(): AudioContext {
  if (shared && shared.state !== 'closed') return shared;
  const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const context = new Context({ latencyHint: 'interactive' });
  // Browsers (iOS Safari especially) only start audio from a user gesture, and may
  // suspend it again after an interruption, so keep listening.
  const resume = () => {
    if (context.state !== 'running' && context.state !== 'closed') void context.resume().catch(() => {});
  };
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
    window.addEventListener(type, resume, { capture: true, passive: true });
  }
  document.addEventListener('visibilitychange', resume);
  loading = null;
  return (shared = context);
}

function loadWorklet(context: AudioContext): Promise<void> {
  loading ??= context.audioWorklet.addModule(`${import.meta.env.BASE_URL}${WORKLET}`).catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}

function roomImpulse(context: AudioContext): AudioBuffer {
  const length = Math.round(context.sampleRate * 0.35);
  const delay = Math.round(context.sampleRate * 0.012);
  const buffer = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let energy = 0;
    let smooth = 0;
    let seed = 1234 + channel;
    for (let i = delay; i < length; i++) {
      seed = (seed * 16807) % 2147483647;
      smooth += 0.4 * ((seed / 2147483647) * 2 - 1 - smooth); // darker tail
      data[i] = smooth * Math.exp((-6 * i) / length);
      energy += data[i] * data[i];
    }
    const scale = 1 / Math.sqrt(energy);
    for (let i = delay; i < length; i++) data[i] *= scale;
  }
  return buffer;
}

export async function createVoiceChain(source: MediaSource, settings: VoiceSettings): Promise<VoiceChain> {
  const context = getContext();
  const { video } = source;
  // Not awaited: without a gesture resume() stays pending.
  const resume = () => void context.resume().catch(() => {});
  resume();
  video.addEventListener('play', resume);

  let worklet: AudioWorkletNode | null = null;
  try {
    await loadWorklet(context);
    worklet = new AudioWorkletNode(context, 'santa-voice', {
      numberOfInputs: 1,
      numberOfOutputs: 2,
      outputChannelCount: [1, 1],
      processorOptions: { strength: settings.strength },
    });
  } catch (error) {
    console.warn('Santa voice unavailable, using the natural voice.', error);
  }

  const gain = (value: number) => new GainNode(context, { gain: value });
  const filter = (options: BiquadFilterOptions) => new BiquadFilterNode(context, options);
  const master = gain(1);
  const monitor = gain(0);
  const dry = gain(worklet ? 0 : 1);
  const wet = gain(0);

  const input = gain(1);
  let inputSource: AudioNode | null = null;
  if (source.kind === 'file') {
    let node = elementSources.get(video);
    if (!node) {
      node = context.createMediaElementSource(video);
      elementSources.set(video, node);
    }
    video.muted = false; // a muted element feeds silence into the graph
    inputSource = node;
  } else if (source.stream?.getAudioTracks().length) {
    inputSource = context.createMediaStreamSource(source.stream);
  }
  inputSource?.connect(input);

  const effects: AudioNode[] = [];
  if (worklet) {
    const chain = [
      filter({ type: 'highpass', frequency: 60 }),
      filter({ type: 'lowshelf', frequency: 250, gain: 4 }),
      filter({ type: 'highshelf', frequency: 4500, gain: -4 }),
      filter({ type: 'lowpass', frequency: 10000, Q: 0 }),
      new DynamicsCompressorNode(context, { threshold: -20, knee: 12, ratio: 3, attack: 0.008, release: 0.2 }),
    ];
    const room = new ConvolverNode(context, { disableNormalization: true });
    room.buffer = roomImpulse(context);
    const roomLevel = gain(0.08);
    input.connect(worklet);
    worklet.connect(chain[0], 0);
    chain.reduce((from, to) => (from.connect(to), to));
    const last = chain[chain.length - 1];
    last.connect(wet);
    last.connect(room).connect(roomLevel).connect(wet);
    worklet.connect(dry, 1);
    effects.push(worklet, ...chain, room, roomLevel);
  } else {
    input.connect(dry);
  }
  dry.connect(master);
  wet.connect(master);

  const destination = context.createMediaStreamDestination();
  const analyser = new AnalyserNode(context, { fftSize: 1024 });
  master.connect(destination);
  master.connect(analyser);
  master.connect(monitor).connect(context.destination);

  const ramp = (node: GainNode, value: number) => node.gain.setTargetAtTime(value, context.currentTime, 0.02);
  const apply = ({ enabled, strength }: VoiceSettings) => {
    if (!worklet) return;
    worklet.port.postMessage({ strength });
    ramp(wet, enabled ? 1 : 0);
    ramp(dry, enabled ? 0 : 1);
  };
  wet.gain.value = worklet && settings.enabled ? 1 : 0;
  dry.gain.value = worklet && settings.enabled ? 0 : 1;
  monitor.gain.value = source.kind === 'file' ? 1 : 0;

  const samples = new Float32Array(analyser.fftSize);
  let level = 0;
  let disposed = false;

  return {
    output: destination.stream,
    level() {
      if (disposed) return 0;
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const v of samples) sum += v * v;
      // -60 dB .. -6 dB mapped to 0 .. 1; fast rise, slow fall.
      const db = 10 * Math.log10(sum / samples.length + 1e-12);
      const now = Math.min(1, Math.max(0, (db + 60) / 54));
      level += (now - level) * (now > level ? 0.6 : 0.15);
      return level;
    },
    set: apply,
    setMonitor(on) {
      ramp(monitor, on ? 1 : 0);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      video.removeEventListener('play', resume);
      inputSource?.disconnect(input);
      worklet?.port.postMessage({ dispose: true });
      for (const node of [input, ...effects, dry, wet, master, monitor, analyser]) node.disconnect();
      destination.stream.getTracks().forEach((track) => track.stop());
    },
  };
}
