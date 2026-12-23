// Santa voice pitch shifter. Plain JS so AudioContext.audioWorklet.addModule()
// can load it as is; the DSP is exported so vitest can import the same file.
//
// Method: TD-PSOLA. The input is cut into grains centred on pitch-synchronous
// marks. Pitch is set by how far apart the grains are laid down, formants by how
// fast each grain is read, so the two move independently.

/** Processing delay. Must cover one synthesis period + half a period + a grain half at MIN_F0. */
export const PITCH_LATENCY_SECONDS = 0.048;
/** Look-ahead of DynamicsCompressorNode, added to the bypass path so both paths line up. */
export const COMPRESSOR_DELAY_SECONDS = 0.006;

const MIN_F0 = 70;
const MAX_F0 = 500;
const RING = 1 << 16;
const MASK = RING - 1;

/** strength 0..1 -> pitch 0..-6 semitones, formants 0..-2.5 semitones. */
export function voiceRatios(strength) {
  const s = Number.isFinite(strength) ? Math.min(1, Math.max(0, strength)) : 0;
  return { pitch: 2 ** ((-6 * s) / 12), formant: 2 ** ((-2.5 * s) / 12) };
}

export class PitchShifter {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.latency = Math.round(PITCH_LATENCY_SECONDS * sampleRate);
    this.input = new Float32Array(RING);
    this.output = new Float32Array(RING);
    this.inPos = 0; // absolute sample counts
    this.outPos = 0;

    this.decimate = Math.max(1, Math.round(sampleRate / 12000));
    const low = sampleRate / this.decimate;
    this.minLag = Math.floor(low / MAX_F0);
    this.maxLag = Math.ceil(low / MIN_F0);
    this.window = Math.round(low * 0.025);
    this.frame = new Float32Array(this.window + this.maxLag);
    this.diff = new Float32Array(this.maxLag + 2);

    this.unvoicedPeriod = Math.round(sampleRate * 0.005);
    this.period = this.unvoicedPeriod;
    this.voiced = false;
    this.hop = Math.round(sampleRate * 0.005);
    this.nextDetect = this.hop;

    this.marks = [{ pos: 0, period: this.unvoicedPeriod, voiced: false }];
    this.prevTs = 0; // previous and next synthesis mark, in output time
    this.ts = this.unvoicedPeriod;

    this.pitch = this.targetPitch = 1;
    this.formant = this.targetFormant = 1;
  }

  /** Changes glide over about 40 ms. */
  setRatios(pitch, formant, immediate = false) {
    this.targetPitch = pitch;
    this.targetFormant = formant;
    if (immediate) {
      this.pitch = pitch;
      this.formant = formant;
    }
  }

  /** input and output are equal-length Float32Arrays of at most 4096 samples. */
  process(input, output) {
    const n = output.length;
    for (let i = 0; i < n; i++) {
      const v = input[i];
      this.input[(this.inPos + i) & MASK] = Number.isFinite(v) ? v : 0;
    }
    this.inPos += n;

    while (this.inPos >= this.nextDetect) {
      this.detect(this.nextDetect);
      this.addMarks(this.nextDetect);
      this.nextDetect += this.hop;
    }

    const end = this.outPos + n;
    while (this.prevTs < end) this.addGrain();

    for (let i = 0; i < n; i++) {
      const j = (this.outPos + i) & MASK;
      output[i] = this.output[j];
      this.output[j] = 0;
    }
    this.outPos = end;
  }

  read(pos) {
    const i = Math.floor(pos);
    const t = pos - i;
    const x = this.input;
    const a = x[(i - 1) & MASK];
    const b = x[i & MASK];
    const c = x[(i + 1) & MASK];
    const d = x[(i + 2) & MASK];
    // Catmull-Rom
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  }

  /** YIN on a decimated copy of the newest audio. */
  detect(now) {
    const { frame, diff, decimate, window, maxLag, minLag } = this;
    const start = now - frame.length * decimate;
    if (start < 0) return;
    let energy = 0;
    for (let i = 0; i < frame.length; i++) {
      let sum = 0;
      for (let k = 0; k < decimate; k++) sum += this.input[(start + i * decimate + k) & MASK];
      frame[i] = sum / decimate;
      energy += frame[i] * frame[i];
    }
    let found = 0;
    if (Math.sqrt(energy / frame.length) > 0.003) {
      const from = frame.length - window - maxLag;
      let running = 0;
      diff[0] = 1;
      for (let lag = 1; lag <= maxLag; lag++) {
        let d = 0;
        for (let i = from; i < from + window; i++) {
          const e = frame[i] - frame[i + lag];
          d += e * e;
        }
        running += d;
        diff[lag] = running > 0 ? (d * lag) / running : 1;
      }
      let best = 0;
      for (let lag = minLag; lag <= maxLag; lag++) {
        if (diff[lag] < 0.15) {
          while (lag < maxLag && diff[lag + 1] < diff[lag]) lag++;
          best = lag;
          break;
        }
      }
      if (!best) {
        let min = 0.35;
        for (let lag = minLag; lag <= maxLag; lag++) {
          if (diff[lag] < min) {
            min = diff[lag];
            best = lag;
          }
        }
      }
      if (best) found = (best + (best < maxLag ? parabola(diff[best - 1], diff[best], diff[best + 1]) : 0)) * decimate;
    }
    this.voiced = found > 0;
    this.period = found || this.unvoicedPeriod;
  }

  /** Extend the analysis marks as far as the input up to `now` allows. */
  addMarks(now) {
    const marks = this.marks;
    for (;;) {
      const last = marks[marks.length - 1];
      const p = this.period;
      const search = this.voiced && last.voiced ? Math.floor(p * 0.12) : 0;
      const half = Math.floor(p / 2);
      let pos = last.pos + p;
      if (pos + search + half + 3 > now) break;
      if (search) pos += this.align(last.pos, pos, half, search);
      marks.push({ pos, period: p, voiced: this.voiced });
    }
    while (marks.length > 2 && marks[1].pos < now - this.sampleRate * 0.2) marks.shift();
  }

  /** Offset (within +-search) at which the audio around `b` best matches that around `a`. */
  align(a, b, half, search) {
    const score = (k) => {
      let xy = 0;
      let yy = 1e-9;
      for (let i = -half; i <= half; i += 2) {
        const y = this.read(b + k + i);
        xy += this.read(a + i) * y;
        yy += y * y;
      }
      return xy / Math.sqrt(yy);
    };
    let best = 0;
    let bestScore = -Infinity;
    for (let k = -search; k <= search; k++) {
      const s = score(k);
      if (s > bestScore) {
        bestScore = s;
        best = k;
      }
    }
    if (Math.abs(best) === search) return best;
    // Negated so the correlation peak is a minimum.
    return best + parabola(-score(best - 1), -bestScore, -score(best + 1));
  }

  addGrain() {
    const marks = this.marks;
    const ts = this.ts;
    const target = ts - this.latency;
    let m = marks.length - 1;
    while (m > 0 && Math.abs(marks[m - 1].pos - target) <= Math.abs(marks[m].pos - target)) m--;
    const mark = marks[m];

    const left = ts - this.prevTs;
    const k = Math.min(1, left / (this.sampleRate * 0.04));
    this.pitch += (this.targetPitch - this.pitch) * k;
    this.formant += (this.targetFormant - this.formant) * k;
    const right = mark.voiced ? mark.period / this.pitch : mark.period;

    // Raised-cosine halves spanning the neighbouring marks: overlapping windows always sum to 1.
    const newest = this.inPos - 3;
    for (let n = Math.ceil(this.prevTs); n < ts + right; n++) {
      const x = n - ts;
      const w = 0.5 + 0.5 * Math.cos(Math.PI * (x < 0 ? x / left : x / right));
      const src = Math.min(newest, mark.pos + x * this.formant);
      if (src >= 1) this.output[n & MASK] += w * this.read(src);
    }
    this.prevTs = ts;
    this.ts = ts + right;
  }
}

/** Vertex offset (-0.5..0.5) of the parabola through three equally spaced points around a minimum. */
function parabola(a, b, c) {
  const d = a - 2 * b + c;
  return d > 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / d)) : 0;
}

export class DelayLine {
  constructor(samples) {
    this.buffer = new Float32Array(Math.max(1, samples));
    this.index = 0;
  }

  process(input, output) {
    const buffer = this.buffer;
    for (let i = 0; i < output.length; i++) {
      const v = input[i];
      output[i] = buffer[this.index];
      buffer[this.index] = v;
      this.index = (this.index + 1) % buffer.length;
    }
  }
}

// Only inside an AudioWorkletGlobalScope. Output 0: shifted. Output 1: unprocessed, delay matched.
if (typeof registerProcessor === 'function') {
  registerProcessor(
    'santa-voice',
    class extends AudioWorkletProcessor {
      constructor(options) {
        super();
        this.shifter = new PitchShifter(sampleRate);
        const { pitch, formant } = voiceRatios(options.processorOptions?.strength ?? 0);
        this.shifter.setRatios(pitch, formant, true);
        this.delay = new DelayLine(this.shifter.latency + Math.round(COMPRESSOR_DELAY_SECONDS * sampleRate));
        this.mono = new Float32Array(128);
        this.alive = true;
        this.port.onmessage = ({ data }) => {
          if (data.dispose) this.alive = false;
          else {
            const ratios = voiceRatios(data.strength);
            this.shifter.setRatios(ratios.pitch, ratios.formant);
          }
        };
      }

      process(inputs, outputs) {
        const wet = outputs[0][0];
        const dry = outputs[1][0];
        if (this.mono.length !== wet.length) this.mono = new Float32Array(wet.length);
        const channels = inputs[0];
        this.mono.fill(0);
        for (const channel of channels) {
          for (let i = 0; i < this.mono.length; i++) this.mono[i] += channel[i] / channels.length;
        }
        this.shifter.process(this.mono, wet);
        this.delay.process(this.mono, dry);
        return this.alive;
      }
    },
  );
}
