import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

interface Shifter {
  latency: number;
  setRatios(pitch: number, formant: number, immediate?: boolean): void;
  process(input: Float32Array, output: Float32Array): void;
}
interface Worklet {
  PitchShifter: new (sampleRate: number) => Shifter;
  DelayLine: new (samples: number) => { process(input: Float32Array, output: Float32Array): void };
  voiceRatios(strength: number): { pitch: number; formant: number };
}

// The exact file the browser loads. Vite will not import from public/, so load its source.
const code = readFileSync(new URL('../../public/worklets/santa-voice.js', import.meta.url), 'utf8');
const { PitchShifter, DelayLine, voiceRatios } = (await import(
  /* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
)) as Worklet;

const RATE = 48000;
const sine = (f: number, seconds: number, amp = 0.5, rate = RATE) =>
  Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / rate));

function run(input: Float32Array, semitones: number, formantSemitones = semitones, rate = RATE, block = 128) {
  const shifter = new PitchShifter(rate);
  shifter.setRatios(2 ** (semitones / 12), 2 ** (formantSemitones / 12), true);
  return blocks(shifter, input, block);
}

function blocks(shifter: Shifter, input: Float32Array, block = 128, before?: (offset: number) => void) {
  const out = new Float32Array(input.length);
  for (let i = 0; i + block <= input.length; i += block) {
    before?.(i);
    shifter.process(input.subarray(i, i + block), out.subarray(i, i + block));
  }
  return out;
}

const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const maxStep = (x: Float32Array) => x.reduce((m, v, i) => (i ? Math.max(m, Math.abs(v - x[i - 1])) : 0), 0);
const magnitude = (x: Float32Array, f: number) => {
  let re = 0;
  let im = 0;
  for (let i = 0; i < x.length; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / x.length);
    re += w * x[i] * Math.cos((2 * Math.PI * f * i) / RATE);
    im += w * x[i] * Math.sin((2 * Math.PI * f * i) / RATE);
  }
  return (4 * Math.hypot(re, im)) / x.length;
};
const peak = (x: Float32Array, from: number, to: number, step = 0.5) => {
  let best = from;
  let value = 0;
  for (let f = from; f <= to; f += step) {
    const m = magnitude(x, f);
    if (m > value) [best, value] = [f, m];
  }
  return best;
};

describe('voiceRatios', () => {
  it('maps strength to 0..-6 semitones with milder formants', () => {
    expect(voiceRatios(0)).toEqual({ pitch: 1, formant: 1 });
    expect(12 * Math.log2(voiceRatios(1).pitch)).toBeCloseTo(-6);
    expect(12 * Math.log2(voiceRatios(0.5).pitch)).toBeCloseTo(-3);
    expect(voiceRatios(1).formant).toBeGreaterThan(voiceRatios(1).pitch);
    expect(voiceRatios(7)).toEqual(voiceRatios(1));
    expect(voiceRatios(Number.NaN)).toEqual(voiceRatios(0));
  });
});

describe('PitchShifter', () => {
  for (const [f, semitones, rate] of [
    [110, -6, 48000],
    [220, -6, 48000],
    [220, -3, 44100],
    [330, -4, 48000],
    [180, 0, 48000],
  ]) {
    it(`moves a ${f} Hz sine by ${semitones} semitones at ${rate} Hz`, () => {
      const out = run(sine(f, 1.5, 0.5, rate), semitones, semitones, rate).subarray(rate / 2, rate * 1.4);
      let crossings = 0;
      let first = 0;
      let last = 0;
      for (let i = 1; i < out.length; i++) {
        if (out[i - 1] < 0 && out[i] >= 0) {
          const at = i - out[i] / (out[i] - out[i - 1]);
          if (!crossings++) first = at;
          last = at;
        }
      }
      const measured = ((crossings - 1) * rate) / (last - first);
      const expected = f * 2 ** (semitones / 12);
      expect(Math.abs(measured / expected - 1)).toBeLessThan(0.01);
      expect(rms(out) / (0.5 / Math.SQRT2)).toBeGreaterThan(0.9);
      expect(rms(out) / (0.5 / Math.SQRT2)).toBeLessThan(1.1);
      // No clicks: never much steeper than the sine itself.
      expect(maxStep(out)).toBeLessThan(0.5 * 2 * Math.sin((Math.PI * expected) / rate) * 1.2);
    });
  }

  /** Glottal pulses at f0 through one resonance. */
  function vowel(f0: number, formant: number, seconds: number) {
    const r = Math.exp((-Math.PI * 120) / RATE);
    const a1 = 2 * r * Math.cos((2 * Math.PI * formant) / RATE);
    let y1 = 0;
    let y2 = 0;
    return Float32Array.from({ length: seconds * RATE }, (_, i) => {
      const pulse = Math.floor((i * f0) / RATE) !== Math.floor(((i - 1) * f0) / RATE) ? 1 : 0;
      const y = pulse + a1 * y1 - r * r * y2;
      y2 = y1;
      y1 = y;
      return y * 0.05;
    });
  }

  it('moves the formant less than the pitch', () => {
    const out = run(vowel(150, 1200, 2), -6, -2.5).subarray(RATE, RATE * 1.5);
    const f0 = 150 * 2 ** (-6 / 12);
    expect(Math.abs(peak(out, f0 - 20, f0 + 20) - f0)).toBeLessThan(2);
    // Strongest harmonic sits near 1200 * 0.866 = 1039 Hz, not 1200 * 0.707 = 849 Hz.
    expect(Math.abs(peak(out, 400, 2000, 2) - 1039)).toBeLessThan(f0 / 2 + 5);
  });

  it('stays finite and continuous through silence, noise, glides and setting changes', () => {
    let seed = 1;
    const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    let phase = 0;
    const input = Float32Array.from({ length: RATE * 3 }, (_, i) => {
      const t = i / RATE;
      phase += (2 * Math.PI * (130 + 60 * Math.sin(t * 5))) / RATE;
      if (t < 0.3) return 0;
      if (t > 1.2 && t < 1.5) return 0.05 * noise();
      return 0.4 * Math.min(1, (t - 0.3) * 20) * Math.sin(phase);
    });
    input[5000] = Number.NaN;
    const shifter = new PitchShifter(RATE);
    const out = blocks(shifter, input, 128, (i) => {
      if (i % 9600 === 0) {
        const { pitch, formant } = voiceRatios((i / 9600) % 2);
        shifter.setRatios(pitch, formant);
      }
    });
    expect(out.every(Number.isFinite)).toBe(true);
    expect(out.reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeLessThan(0.6);
    expect(maxStep(out.subarray(0, RATE * 1.2))).toBeLessThan(0.03);
    expect(maxStep(out.subarray(RATE * 1.6))).toBeLessThan(0.03);
  });

  it('gives the same output for any block size', () => {
    const input = sine(170, 1);
    const a = run(input, -5, -2, RATE, 128);
    const b = run(input, -5, -2, RATE, 480);
    // Both place grains from the same data; allow tiny differences from mark timing.
    const n = 48000 - 480;
    const diff = a.subarray(RATE / 2, n).map((v, i) => v - b[RATE / 2 + i]);
    expect(rms(diff)).toBeLessThan(0.02);
  });

  it('has under 80 ms latency', () => {
    const input = new Float32Array(RATE);
    input.set(sine(200, 0.5), RATE / 4);
    const out = run(input, -6, -2.5);
    const onset = out.findIndex((v) => Math.abs(v) > 0.1) - RATE / 4;
    expect(onset / RATE).toBeLessThan(0.08);
    expect(onset).toBeGreaterThan(0);
    expect(new PitchShifter(RATE).latency / RATE).toBeCloseTo(0.048);
  });

  it('delays the bypass signal exactly', () => {
    const input = sine(200, 0.1);
    const out = new Float32Array(input.length);
    new DelayLine(100).process(input, out);
    expect(out.subarray(100)).toEqual(input.subarray(0, input.length - 100));
  });
});
