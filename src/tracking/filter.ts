import { clamp, lerp } from './math';

export interface OneEuroParams {
  /** Hz. Lower is smoother at rest. */
  minCutoff: number;
  /** Extra Hz per unit/second of speed. Higher lags less in motion. */
  beta: number;
}

const DERIVATIVE_CUTOFF = 1.5;
const alpha = (cutoff: number, dt: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

/** One Euro filter (Casiez et al. 2012): heavy smoothing at rest, little lag in motion. */
export class OneEuro {
  private x: number | null = null;
  private dx = 0;
  private tMs = 0;

  constructor(private readonly params: OneEuroParams) {}

  filter(value: number, tMs: number): number {
    if (this.x === null) {
      this.x = value;
      this.dx = 0;
      this.tMs = tMs;
      return value;
    }
    const dt = Math.max(1, tMs - this.tMs) / 1000;
    this.tMs = tMs;
    this.dx = lerp(this.dx, (value - this.x) / dt, alpha(DERIVATIVE_CUTOFF, dt));
    this.x = lerp(this.x, value, alpha(this.params.minCutoff + this.params.beta * Math.abs(this.dx), dt));
    return this.x;
  }

  reset(): void {
    this.x = null;
  }
}

/** A filtered value that glides between irregular detections, so it can be drawn at any rate. */
export class Channel {
  private readonly euro: OneEuro;
  private from = 0;
  private to = 0;
  private startMs = 0;
  private durationMs = 0;

  constructor(params: OneEuroParams) {
    this.euro = new OneEuro(params);
  }

  /** Move from what is on screen now to the filtered value, over durationMs. 0 jumps. */
  push(value: number, tMs: number, durationMs: number): void {
    this.from = this.at(tMs);
    this.to = this.euro.filter(value, tMs);
    this.startMs = tMs;
    this.durationMs = durationMs;
  }

  at(tMs: number): number {
    if (this.durationMs <= 0) return this.to;
    return lerp(this.from, this.to, clamp((tMs - this.startMs) / this.durationMs, 0, 1));
  }

  reset(): void {
    this.euro.reset();
  }
}

/** 0..1 value easing towards a target, with different rise and fall times. */
export class Fader {
  value = 0;
  constructor(private readonly riseMs: number, private readonly fallMs: number) {}

  step(target: number, dtMs: number): number {
    const tau = target > this.value ? this.riseMs : this.fallMs;
    this.value = lerp(target, this.value, Math.exp(-dtMs / tau));
    if (Math.abs(target - this.value) < 0.002) this.value = target;
    return this.value;
  }
}
