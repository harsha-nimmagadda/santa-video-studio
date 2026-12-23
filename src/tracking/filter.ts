import { clamp, lerp } from './math';

export interface OneEuroParams {
  /** Hz. Lower is smoother at rest. */
  minCutoff: number;
  /** Extra Hz per unit/second of speed. Higher lags less in motion. */
  beta: number;
}

const DERIVATIVE_CUTOFF = 8;
const alpha = (cutoff: number, dt: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

/** One Euro filter (Casiez et al. 2012): heavy smoothing at rest, little lag in motion. */
export class OneEuro {
  private x: number | null = null;
  private tMs = 0;
  /** Units per second. */
  speed = 0;

  constructor(private readonly params: OneEuroParams) {}

  filter(value: number, tMs: number): number {
    if (this.x === null) {
      this.x = value;
      this.speed = 0;
      this.tMs = tMs;
      return value;
    }
    const dt = Math.max(1, tMs - this.tMs) / 1000;
    this.tMs = tMs;
    this.speed = lerp(this.speed, (value - this.x) / dt, alpha(DERIVATIVE_CUTOFF, dt));
    this.x = lerp(this.x, value, alpha(this.params.minCutoff + this.params.beta * Math.abs(this.speed), dt));
    return this.x;
  }

  reset(): void {
    this.x = null;
  }
}

export interface ChannelParams extends OneEuroParams {
  /** Furthest to predict past the frame a value was measured in, ms. 0 = never predict. */
  lead: number;
  /** The same limit in detection intervals: more lags less but overshoots fast waves. */
  steps: number;
  /** How quickly a wrong prediction is corrected, ms. */
  settle: number;
  /** Speed below which nothing is predicted, units per second; keeps noise from being amplified. */
  quiet: number;
}

/**
 * One tracked number. A detection describes the past: the frame was captured, then processed. So
 * the value drawn now is extrapolated along the current speed, for at most `lead` ms, and when a
 * new detection disagrees with what was drawn the difference is blended out instead of jumping.
 */
export class Channel {
  private readonly euro: OneEuro;
  private value = 0;
  private speed = 0;
  private lastRaw = 0;
  private lastSpeed = 0;
  private capturedMs = -Infinity;
  private error = 0;
  private pushedMs = 0;
  private settleMs: number;
  private leadMs = 0;

  constructor(private readonly params: ChannelParams) {
    this.euro = new OneEuro(params);
    this.settleMs = params.settle;
  }

  /**
   * @param capturedMs when the video frame was taken
   * @param nowMs when the result arrived; later than capturedMs
   * @param settleMs overrides the blend time, e.g. slower after a dropout. 0 jumps.
   */
  push(raw: number, capturedMs: number, nowMs: number, settleMs = this.params.settle): void {
    const drawn = this.at(nowMs);
    const dt = (capturedMs - this.capturedMs) / 1000;
    this.value = this.euro.filter(raw, capturedMs);
    const latest = dt > 0 && dt < 0.25 ? (raw - this.lastRaw) / dt : 0;
    // If the movement is slowing down, expect it to go on slowing down: a waving arm that is
    // about to turn must not be thrown past its turning point. Never expect it to speed up.
    const trend = latest - this.lastSpeed;
    const slowing = latest * this.lastSpeed > 0 && trend * latest < 0;
    const ahead = 0.5 + this.params.lead / 2 / Math.max(dt * 1000, 8);
    const expected = slowing ? latest + trend * ahead : latest;
    this.lastSpeed = latest;
    // And predict only what the smoothed and the newest speed agree on.
    const agreed = expected * latest > 0 && latest * this.euro.speed > 0
      ? Math.sign(latest) * Math.min(Math.abs(expected), Math.abs(this.euro.speed))
      : 0;
    this.speed = Math.sign(agreed) * Math.max(0, Math.abs(agreed) - this.params.quiet);
    // Two detections say little about what happens much later than one more would show.
    this.leadMs = Math.min(this.params.lead, dt * 1000 * this.params.steps);
    this.lastRaw = raw;
    this.capturedMs = capturedMs;
    this.pushedMs = nowMs;
    this.error = 0;
    this.settleMs = settleMs;
    if (settleMs > 0) this.error = drawn - this.at(nowMs);
  }

  at(nowMs: number): number {
    const age = nowMs - this.capturedMs;
    // Nothing new for a while means the source stopped, so take the prediction back.
    const expired = Math.max(0, age - this.leadMs - 60);
    const lead = (clamp(age, 0, this.leadMs) / 1000) * Math.exp(-expired / 150);
    const wrong = this.error ? this.error * Math.exp(-Math.max(0, nowMs - this.pushedMs) / this.settleMs) : 0;
    return this.value + this.speed * lead + wrong;
  }

  /** Forget the history but keep showing the current value. */
  reset(): void {
    this.euro.reset();
    this.speed = 0;
    this.lastSpeed = 0;
    this.capturedMs = -Infinity;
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

/** Visible while observed; holds through short gaps, then fades. */
export class Presence {
  private readonly fader: Fader;
  private seenMs = -Infinity;
  constructor(riseMs: number, private readonly holdMs: number, fallMs: number) {
    this.fader = new Fader(riseMs, fallMs);
  }

  get value(): number {
    return this.fader.value;
  }

  seen(nowMs: number): void {
    this.seenMs = nowMs;
  }

  /** ms since last seen. */
  gap(nowMs: number): number {
    return nowMs - this.seenMs;
  }

  /** @param frozen time stands still, e.g. a paused video: keep showing what was there */
  step(nowMs: number, dtMs: number, gone: boolean, frozen: boolean): number {
    if (frozen) this.seenMs += dtMs;
    return this.fader.step(!gone && this.gap(nowMs) < this.holdMs ? 1 : 0, dtMs);
  }
}
