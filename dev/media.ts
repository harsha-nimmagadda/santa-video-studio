import type { Recording, VoiceChain } from '../src/core/types';
import { canRecord, createRecorder, createVoiceChain, openVideoFile, type MediaSource } from '../src/media';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const log = (text: string) => ($('log').textContent += `${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const canvas = $<HTMLCanvasElement>('canvas');
const g = canvas.getContext('2d')!;
const settings = () => ({
  enabled: $<HTMLInputElement>('enabled').checked,
  strength: Number($<HTMLInputElement>('strength').value),
});

// A worker timer keeps drawing when the tab is in the background.
let frames = 0;
const ticker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 33)'])));
ticker.onmessage = () => {
  frames++;
  g.fillStyle = '#123';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#c22';
  g.beginPath();
  g.arc(640 + 400 * Math.sin(frames / 15), 360, 90, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#fff';
  g.font = '60px system-ui';
  g.fillText(`frame ${frames}`, 40, 80);
};

/** Sawtooth "vowel" at 200 Hz through two formants, pulsing like syllables. */
function speechLike(): MediaStream {
  const context = new AudioContext();
  void context.resume();
  const voice = new OscillatorNode(context, { type: 'sawtooth', frequency: 200 });
  const syllables = new GainNode(context, { gain: 0.6 });
  const lfo = new OscillatorNode(context, { frequency: 2.5 });
  lfo.connect(new GainNode(context, { gain: 0.4 })).connect(syllables.gain);
  const destination = context.createMediaStreamDestination();
  for (const [frequency, gain] of [[700, 0.9], [1200, 0.5]]) {
    voice.connect(new BiquadFilterNode(context, { type: 'bandpass', frequency, Q: 4 }))
      .connect(new GainNode(context, { gain })).connect(syllables);
  }
  voice.connect(new GainNode(context, { gain: 0.08 })).connect(syllables);
  syllables.connect(destination);
  voice.start();
  lfo.start();
  return destination.stream;
}

/** Autocorrelation pitch of a stretch of audio. */
function pitchOf(data: Float32Array, rate: number): number {
  let best = 0;
  let score = 0;
  for (let lag = Math.floor(rate / 400); lag < rate / 80; lag++) {
    let xy = 0;
    let yy = 1e-9;
    for (let i = 0; i < 4096; i++) {
      xy += data[i] * data[i + lag];
      yy += data[i + lag] ** 2;
    }
    if (xy / Math.sqrt(yy) > score * 1.05) [best, score] = [lag, xy / Math.sqrt(yy)];
  }
  return rate / best;
}

async function inspect(recording: Recording) {
  const video = $<HTMLVideoElement>('result');
  video.src = recording.url;
  video.muted = true;
  await new Promise((resolve, reject) => {
    video.onloadedmetadata = resolve;
    video.onerror = () => reject(new Error('recording does not load'));
  });
  log(`blob ${recording.blob.size} bytes, ${recording.mimeType} (.${recording.extension}), measured ${recording.durationSeconds.toFixed(2)} s`);
  log(`element: ${video.videoWidth}x${video.videoHeight}, duration ${video.duration}`);
  const played = await video.play().then(() => sleep(1200)).then(() => video.currentTime, (e) => String(e));
  video.pause();
  log(`played to ${played}`);
  const context = new OfflineAudioContext(1, 1, 48000);
  const audio = await context.decodeAudioData(await recording.blob.arrayBuffer());
  const data = audio.getChannelData(0);
  const rms = Math.sqrt(data.reduce((s, v) => s + v * v, 0) / data.length);
  const top = data.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  log(`audio track: ${audio.duration.toFixed(2)} s, rms ${rms.toFixed(3)}, peak ${top.toFixed(3)}, pitch ${pitchOf(data.subarray(48000), 48000).toFixed(1)} Hz (input 200)`);
}

let last: Recording | null = null;
let chain: VoiceChain | null = null;
for (const id of ['enabled', 'strength']) $(id).oninput = () => chain?.set(settings());

$('run').onclick = async () => {
  $('log').textContent = '';
  try {
    const video = document.createElement('video');
    const source: MediaSource = { video, kind: 'camera', stream: speechLike(), dispose() {} };
    chain?.dispose();
    chain = await createVoiceChain(source, settings());
    log(`canRecord ${canRecord()}`);
    const recorder = createRecorder();
    await sleep(300);
    recorder.start(canvas, chain.output);
    const levels: number[] = [];
    for (let i = 0; i < 40; i++) {
      await sleep(100);
      levels.push(chain.level());
    }
    log(`state ${recorder.state}, level ${Math.min(...levels.slice(5)).toFixed(2)}..${Math.max(...levels).toFixed(2)}`);
    last = await recorder.stop();
    log(`state ${recorder.state}`);
    await inspect(last);
    recorder.start(canvas, null);
    recorder.cancel();
    recorder.start(canvas, null);
    await sleep(1200);
    const silent = await recorder.stop();
    log(`silent recording after cancel: ${silent.mimeType}, ${silent.blob.size} bytes, ${silent.durationSeconds.toFixed(2)} s`);
    const check = document.createElement('video');
    check.src = silent.url;
    await new Promise((resolve, reject) => ((check.onloadedmetadata = resolve), (check.onerror = reject)));
    log(`silent element: ${check.videoWidth}x${check.videoHeight}, duration ${check.duration}`);
    log(`mp4+aac supported: ${MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.42E028,mp4a.40.2')}`);
    log('DONE');
  } catch (error) {
    log(`ERROR ${error}`);
  }
};

$('file').onclick = async () => {
  $('log').textContent = '';
  try {
    if (!last) throw new Error('record first');
    const source = await openVideoFile(new File([last.blob], `clip.${last.extension}`, { type: last.mimeType }));
    log(`opened ${source.video.videoWidth}x${source.video.videoHeight} paused=${source.video.paused} t=${source.video.currentTime}`);
    for (const attempt of [1, 2]) {
      chain?.dispose();
      chain = await createVoiceChain(source, settings());
      chain.setMonitor(false);
      source.video.currentTime = 0;
      await source.video.play();
      let level = 0;
      for (let i = 0; i < 15; i++) {
        await sleep(100);
        level = Math.max(level, chain.level());
      }
      source.video.pause();
      log(`file chain ${attempt}: max level ${level.toFixed(2)}, tracks ${chain.output.getAudioTracks().length}`);
    }
    source.dispose();
    const bad = await openVideoFile(new File(['not a video'], 'x.mov')).then(() => 'opened?!', (e: Error) => e.message);
    log(`bad file: ${bad}`);
    log('DONE');
  } catch (error) {
    log(`ERROR ${error}`);
  }
};

$('offline').onclick = async () => {
  $('log').textContent = '';
  const rate = 48000;
  const context = new OfflineAudioContext(2, rate * 10, rate);
  await context.audioWorklet.addModule(`${import.meta.env.BASE_URL}worklets/santa-voice.js`);
  const node = new AudioWorkletNode(context, 'santa-voice', {
    numberOfOutputs: 2,
    outputChannelCount: [1, 1],
    processorOptions: { strength: 1 },
  });
  const tone = new OscillatorNode(context, { frequency: 120, type: 'sawtooth' });
  const level = new GainNode(context, { gain: 0.05 });
  const merger = new ChannelMergerNode(context, { numberOfInputs: 2 });
  tone.connect(level).connect(node);
  // Shifted path through a compressor (as in the chain) on the left, bypass on the right.
  node.connect(new DynamicsCompressorNode(context, { ratio: 1, threshold: 0, knee: 0 }), 0).connect(merger, 0, 0);
  node.connect(merger, 1, 1);
  merger.connect(context.destination);
  tone.start(0.5);
  const started = performance.now();
  const out = await context.startRendering();
  log(`rendered 10 s in ${(performance.now() - started).toFixed(0)} ms`);
  for (const [name, channel] of [['shifted + compressor', 0], ['bypass', 1]] as const) {
    const onset = out.getChannelData(channel).findIndex((v) => Math.abs(v) > 0.01);
    log(`${name} latency ${(((onset - rate / 2) / rate) * 1000).toFixed(1)} ms`);
  }
  log('DONE');
};
