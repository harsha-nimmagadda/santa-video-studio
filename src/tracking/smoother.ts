import type { ArmPose, Blendshapes, HeadRotation, PerformanceFrame, Vec3 } from '../core/types';
import { smoothingFor } from './blendshapes';
import { Channel, Fader, type OneEuroParams } from './filter';
import { clamp, lerp, normalize } from './math';
import { REST_ARMS, type BodyPose } from './retarget';

const HEAD: OneEuroParams = { minCutoff: 1.3, beta: 3 };
const ARM: OneEuroParams = { minCutoff: 0.9, beta: 1.2 };
const TORSO: OneEuroParams = { minCutoff: 0.6, beta: 1 };

/** Below this an arm's direction is a guess, so the last good one is held while it fades. */
const ARM_TRUST = 0.15;
/** A face missed for less than this is treated as a detector hiccup. */
const LOSS_GRACE_MS = 150;
/** After a gap, glide back over this long instead of one detection interval. */
const REACQUIRE_MS = 220;

/** Running estimate of the time between detections, ignoring gaps. */
class Cadence {
  private last = -Infinity;
  interval: number;
  constructor(initial: number, private readonly max: number) {
    this.interval = initial;
  }
  /** Returns true when this detection follows a gap. */
  tick(tMs: number): boolean {
    const gap = tMs - this.last;
    this.last = tMs;
    if (gap > this.max * 2) return true;
    this.interval = lerp(this.interval, clamp(gap, 8, this.max), 0.2);
    return false;
  }
}

class ArmTrack {
  private readonly axes = Array.from({ length: 6 }, () => new Channel(ARM));
  private readonly fader = new Fader(180, 350);
  private target = 0;

  constructor(private readonly rest: Omit<ArmPose, 'confidence'>) {
    [...rest.upper, ...rest.fore].forEach((v, i) => this.axes[i].push(v, 0, 0));
    this.axes.forEach((c) => c.reset());
  }

  push(arm: ArmPose | null, tMs: number, durationMs: number): void {
    this.target = arm?.confidence ?? 0;
    if (!arm || arm.confidence < ARM_TRUST) return;
    // Invisible so far: nothing on screen to glide from.
    const fresh = this.fader.value < 0.03;
    [...arm.upper, ...arm.fore].forEach((v, i) => {
      if (fresh) this.axes[i].reset();
      this.axes[i].push(v, tMs, fresh ? 0 : durationMs);
    });
  }

  sample(tMs: number, dtMs: number, stale: boolean): ArmPose {
    const v = this.axes.map((c) => c.at(tMs));
    return {
      confidence: this.fader.step(stale ? 0 : this.target, dtMs),
      upper: normalize(v.slice(0, 3) as Vec3, this.rest.upper),
      fore: normalize(v.slice(3) as Vec3, this.rest.fore),
    };
  }
}

/** Turns irregular face and body observations into a continuous PerformanceFrame. */
export class PerformanceSmoother {
  private readonly shapes = new Map<string, Channel>();
  private readonly head = { pitch: new Channel(HEAD), yaw: new Channel(HEAD), roll: new Channel(HEAD) };
  private readonly torso = new Channel(TORSO);
  private readonly arms = { left: new ArmTrack(REST_ARMS.left), right: new ArmTrack(REST_ARMS.right) };
  private readonly faceFader = new Fader(140, 350);
  private readonly faceCadence = new Cadence(40, 150);
  private readonly bodyCadence = new Cadence(80, 300);
  private lastFaceMs = -Infinity;
  private faceVisible = false;
  private lastSampleMs: number | null = null;

  pushFace(face: { blendshapes: Blendshapes; head: HeadRotation } | null, tMs: number): void {
    this.faceVisible = face !== null;
    if (!face) return;
    const gap = this.faceCadence.tick(tMs);
    this.lastFaceMs = tMs;
    const fresh = this.faceFader.value < 0.03;
    const { interval } = this.faceCadence;
    const slow = fresh ? 0 : gap ? REACQUIRE_MS : interval;
    const quick = fresh ? 0 : gap ? REACQUIRE_MS : interval * 0.5;

    for (const [name, value] of Object.entries(face.blendshapes)) {
      if (value === undefined) continue;
      let channel = this.shapes.get(name);
      if (!channel) this.shapes.set(name, (channel = new Channel(smoothingFor(name))));
      if (fresh) channel.reset();
      channel.push(value, tMs, /^(jaw|mouth|eyeBlink)/.test(name) ? quick : slow);
    }
    for (const axis of ['pitch', 'yaw', 'roll'] as const) {
      if (fresh) this.head[axis].reset();
      this.head[axis].push(face.head[axis], tMs, slow);
    }
  }

  pushBody(body: BodyPose | null, tMs: number): void {
    if (!body) {
      this.arms.left.push(null, tMs, 0);
      this.arms.right.push(null, tMs, 0);
      this.torso.push(0, tMs, REACQUIRE_MS);
      return;
    }
    const duration = this.bodyCadence.tick(tMs) ? REACQUIRE_MS : this.bodyCadence.interval;
    this.arms.left.push(body.arms.left, tMs, duration);
    this.arms.right.push(body.arms.right, tMs, duration);
    this.torso.push(body.torsoRoll * body.torsoConfidence, tMs, duration);
  }

  /** @param stale the source has stopped delivering, so fade out whatever was last seen */
  sample(tMs: number, stale = false): PerformanceFrame {
    // Clamped so returning from a hidden tab eases rather than jumps.
    const dt = this.lastSampleMs === null ? 16 : clamp(tMs - this.lastSampleMs, 0, 100);
    this.lastSampleMs = tMs;
    const present = !stale && (this.faceVisible || tMs - this.lastFaceMs < LOSS_GRACE_MS);

    const blendshapes: Blendshapes = {};
    for (const [name, channel] of this.shapes) blendshapes[name] = channel.at(tMs);
    return {
      faceConfidence: this.faceFader.step(present ? 1 : 0, dt),
      blendshapes,
      head: {
        pitch: this.head.pitch.at(tMs),
        yaw: this.head.yaw.at(tMs),
        roll: this.head.roll.at(tMs),
      },
      torsoRoll: this.torso.at(tMs),
      arms: {
        left: this.arms.left.sample(tMs, dt, stale),
        right: this.arms.right.sample(tMs, dt, stale),
      },
    };
  }
}
