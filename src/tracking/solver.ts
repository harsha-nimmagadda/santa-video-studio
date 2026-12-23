/**
 * Turns raw landmarks into character-space observations. Pure: no DOM, no MediaPipe, no smoothing.
 *
 * PICTURE SPACE: +X image right, +Y up, origin at the picture centre, 1 = picture HEIGHT. The
 * picture is unmirrored, so a performer facing the camera has their left at +X, exactly like
 * character space. Everything is solved that way and reflected once at the end when mirroring.
 *
 * MediaPipe world landmarks are +Y down and +Z away from the camera; `toCharacter` flips both.
 *
 * DEPTH: pictures give X and Y accurately and Z hardly at all; the model's own Z is exaggerated.
 * Bones have a fixed length, so a bone drawn shorter than it is must be tilted in depth, by
 * sqrt(length^2 - drawn^2). That bounds the model's Z, which then only supplies the sign and
 * decides whether to use less than the bound.
 */
import type { BodyPlacement, HandPose, HeadRotation, Vec3 } from '../core/types';
import type { FaceData, HandData, PoseData } from './detectors';
import { conditionFingers, handPose, mirrorHand, other, type Side } from './hands';
import { clamp, lerp, normalize, smoothstep } from './math';
import { HeadNeutral, mirrorHead, rotationFromMatrix } from './retarget';

export interface Point { x: number; y: number; z: number; visibility?: number }
interface Vec2 { x: number; y: number }

export const POSE = {
  left: { shoulder: 11, elbow: 13, wrist: 15 },
  right: { shoulder: 12, elbow: 14, wrist: 16 },
} as const;
const SIDES: Side[] = ['left', 'right'];

/** null = not seen, keep the last known direction. */
export interface ArmObservation { upper: Vec3 | null; fore: Vec3 | null }
export interface BodyObservation {
  /** null when neither shoulders nor face are visible. */
  placement: Omit<BodyPlacement, 'confidence'> | null;
  torsoRoll: number | null;
  arms: Record<Side, ArmObservation>;
}
export type HandObservation = Omit<HandPose, 'confidence'>;

/** MediaPipe assumes this vertical field of view for the face matrix: 1 / (2 tan(63deg / 2)). */
const FACE_FOCAL = 0.816;
/** Typical adult distances in metres; the first and last are refined while tracking. */
const SHOULDER_WIDTH = 0.35;
const UPPER_ARM = 0.28;
const FOREARM = 0.25;
const FACE_TO_SHOULDERS: Vec2 = { x: 0, y: -0.2 };

const RECENT_MS = 400;
const NEUTRAL_SAMPLES = 20;

const toCharacter = (p: Point): Vec3 => [p.x, -p.y, -p.z];
const flip = ([x, y, z]: Vec3): Vec3 => [-x, y, z];
const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

/** Depth of a bone of known length from how long it looks, with the model's guess as sign and limit. */
export function boneDepth(length: number, drawn: number, modelDepth: number): number {
  const bound = Math.sqrt(Math.max(0, length * length - drawn * drawn));
  return clamp(modelDepth, -bound, bound);
}

/** How well a joint can be used: 1 in the picture, falling to 0 at `margin` heights outside it. */
function usable(p: Point, visible: number, margin: number): number {
  const outside = Math.max(-p.x, p.x - 1, -p.y, p.y - 1, 0);
  return smoothstep(visible * 0.5, visible, p.visibility ?? 1) * (1 - smoothstep(margin * 0.5, margin, outside));
}

interface Timed<T> { t: number; value: T }

export class PerformerSolver {
  private readonly headNeutral = new HeadNeutral();
  private face: Timed<{ centre: Vec2; perMetre: number }> | null = null;
  private lastPerMetre = 0;

  // Learned body proportions, metres.
  private shoulderWidth = SHOULDER_WIDTH;
  private upperArm = UPPER_ARM;
  private forearm = FOREARM;
  private offset: Vec2 = { ...FACE_TO_SHOULDERS };
  private offsetKnown = false;

  /** Shoulders minus where the face says they should be. Fades to 0 while they are out of view. */
  private residual: Vec2 = { x: 0, y: 0 };
  private yaw = 0;
  private placedAt = -Infinity;
  private neutral = { height: 0, perMetre: 0, samples: 0 };

  private wrists: Timed<Record<Side, { at: Vec2; seen: boolean }>>[] = [];
  /** Where the hand model puts the wrist relative to the pose model, which it beats on accuracy. */
  private wristFix: Record<Side, Timed<Vec2>> = {
    left: { t: -Infinity, value: { x: 0, y: 0 } },
    right: { t: -Infinity, value: { x: 0, y: 0 } },
  };
  private lastHands: Partial<Record<Side, Timed<Vec2>>> = {};

  constructor(private readonly mirror: boolean) {}

  calibrate(): void {
    this.headNeutral.calibrate();
    this.neutral = { height: 0, perMetre: 0, samples: 0 };
    this.recalibrating = true;
  }
  private recalibrating = false;

  solveFace(data: FaceData | null, t: number): HeadRotation | null {
    if (!data) return null;
    const m = data.matrix;
    const away = Math.max(1, -m[14]);
    this.face = {
      t,
      value: {
        centre: { x: (FACE_FOCAL * m[12]) / away, y: (FACE_FOCAL * m[13]) / away },
        perMetre: (FACE_FOCAL * 100) / away,
      },
    };
    const head = this.headNeutral.apply(rotationFromMatrix(m));
    return this.mirror ? mirrorHead(head) : head;
  }

  solveBody(data: PoseData | null, aspect: number, t: number): BodyObservation {
    const face = this.face && t - this.face.t < RECENT_MS ? this.face.value : null;
    const at = (p: Point): Vec2 => ({ x: (p.x - 0.5) * aspect, y: 0.5 - p.y });
    const nothing: ArmObservation = { upper: null, fore: null };
    const arms: Record<Side, ArmObservation> = { left: nothing, right: nothing };

    let shoulders: { mid: Vec2; quality: number; yaw: number; roll: number; perMetre: number } | null = null;
    if (data) {
      const { image, world } = data;
      const l = at(image[POSE.left.shoulder]);
      const r = at(image[POSE.right.shoulder]);
      const drawn = dist(l, r);
      const wl = toCharacter(world[POSE.left.shoulder]);
      const wr = toCharacter(world[POSE.right.shoulder]);
      const span = Math.hypot(wl[0] - wr[0], wl[1] - wr[1], wl[2] - wr[2]) || 1;
      const modelZ = (wl[2] - wr[2]) / span;

      if (face && drawn > 0) this.learnWidth(drawn / face.perMetre, Math.abs(modelZ));
      // Shoulders narrow when turning; the face size does not, so it is the better ruler.
      const facing = Math.sqrt(Math.max(0.1, 1 - modelZ * modelZ));
      const perMetre = face?.perMetre ?? drawn / facing / this.shoulderWidth;
      const width = this.shoulderWidth * perMetre;
      const depth = boneDepth(width, drawn, modelZ * width);
      shoulders = {
        mid: { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 },
        quality: Math.min(
          usable(image[POSE.left.shoulder], 0.5, 0.12), usable(image[POSE.right.shoulder], 0.5, 0.12)),
        // Turning left (+yaw) takes the left shoulder away from the camera.
        yaw: Math.atan2(-depth, Math.max(1e-6, l.x - r.x)),
        roll: Math.asin(clamp((l.y - r.y) / Math.max(width, drawn, 1e-6), -0.6, 0.6)),
        perMetre,
      };
      this.solveArms(data, at, perMetre, t, arms);
    } else {
      this.wrists = [];
    }

    const result: BodyObservation = {
      placement: this.place(face, shoulders, aspect, t),
      torsoRoll: shoulders && shoulders.quality > 0.3 ? shoulders.roll : null,
      arms,
    };
    if (!this.mirror) return result;
    const reflect = (a: ArmObservation): ArmObservation =>
      ({ upper: a.upper && flip(a.upper), fore: a.fore && flip(a.fore) });
    return {
      placement: result.placement && { ...result.placement, x: -result.placement.x, yaw: -result.placement.yaw },
      torsoRoll: result.torsoRoll === null ? null : -result.torsoRoll,
      arms: { left: reflect(arms.right), right: reflect(arms.left) },
    };
  }

  /** The widest the shoulders look is their true width, so grow fast and shrink only when facing us. */
  private learnWidth(seen: number, turned: number): void {
    const rate = seen > this.shoulderWidth ? 0.15 : turned < 0.2 ? 0.04 : 0;
    this.shoulderWidth = clamp(lerp(this.shoulderWidth, seen, rate), 0.2, 0.5);
  }

  private solveArms(
    { image, world }: PoseData, at: (p: Point) => Vec2, perMetre: number, t: number,
    arms: Record<Side, ArmObservation>,
  ): void {
    const wrists = {} as Record<Side, { at: Vec2; seen: boolean }>;
    // Arms scale with the body: a child's are shorter than an adult's.
    const size = this.shoulderWidth / SHOULDER_WIDTH;
    for (const side of SIDES) {
      const { shoulder, elbow, wrist } = POSE[side];
      const s = at(image[shoulder]);
      const e = at(image[elbow]);
      const w = at(image[wrist]);
      const fix = this.wristFix[side];
      const fixed = t - fix.t < 250;
      wrists[side] = { at: { ...w }, seen: usable(image[wrist], 0.3, 0.06) > 0.5 };
      if (fixed) {
        w.x += fix.value.x;
        w.y += fix.value.y;
      }
      const bone = (from: Vec2, to: Vec2, a: number, b: number, length: number): Vec3 => {
        const p = toCharacter(world[a]);
        const q = toCharacter(world[b]);
        const len = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) || 1;
        const depth = boneDepth(length, dist(from, to), ((q[2] - p[2]) / len) * length);
        return normalize([to.x - from.x, to.y - from.y, depth], [0, -1, 0]);
      };
      this.upperArm = this.learnLength(this.upperArm, dist(s, e) / perMetre / size, UPPER_ARM);
      this.forearm = this.learnLength(this.forearm, dist(e, w) / perMetre / size, FOREARM);
      // The model guesses unseen joints. An elbow just below the picture is still a good guess.
      const elbowSeen = usable(image[shoulder], 0.3, 0.3) > 0.5 && usable(image[elbow], 0.2, 0.4) > 0.5;
      const wristSeen = elbowSeen && (wrists[side].seen || fixed);
      arms[side] = {
        upper: elbowSeen ? bone(s, e, shoulder, elbow, this.upperArm * size * perMetre) : null,
        fore: wristSeen ? bone(e, w, elbow, wrist, this.forearm * size * perMetre) : null,
      };
    }
    this.wrists.push({ t, value: wrists });
    if (this.wrists.length > 3) this.wrists.shift();
  }

  /** An arm drawn longer than expected proves it is longer; leaning towards the camera exaggerates. */
  private learnLength(known: number, seen: number, typical: number): number {
    return seen > known ? Math.min(lerp(known, seen, 0.05), typical * 1.2) : known;
  }

  private place(
    face: { centre: Vec2; perMetre: number } | null,
    shoulders: { mid: Vec2; quality: number; yaw: number; roll: number; perMetre: number } | null,
    aspect: number, t: number,
  ): Omit<BodyPlacement, 'confidence'> | null {
    const quality = shoulders?.quality ?? 0;
    if (!face && quality < 0.3) return null;

    if (face && shoulders && quality > 0.8) {
      const seen = {
        x: (shoulders.mid.x - face.centre.x) / face.perMetre,
        y: (shoulders.mid.y - face.centre.y) / face.perMetre,
      };
      const rate = this.offsetKnown ? 0.15 : 1;
      this.offset = { x: lerp(this.offset.x, seen.x, rate), y: lerp(this.offset.y, seen.y, rate) };
      this.offsetKnown = true;
    }
    const elapsed = t - this.placedAt;
    this.placedAt = t;
    const forget = Math.exp(-clamp(elapsed, 0, 1000) / 200);
    this.yaw = lerp(this.yaw * forget, shoulders?.yaw ?? 0, quality);

    const byFace = face && {
      x: face.centre.x + this.offset.x * face.perMetre,
      y: face.centre.y + this.offset.y * face.perMetre,
    };
    if (byFace) {
      // The shoulders decide, but only as a slow correction to the face: the model invents
      // shoulders it cannot see, and those must not pull the body away on their way out.
      const rate = quality * (elapsed > 1000 ? 1 : 1 - Math.exp(-elapsed / 60));
      this.residual = {
        x: lerp(this.residual.x * lerp(forget, 1, quality), (shoulders?.mid.x ?? 0) - byFace.x, rate),
        y: lerp(this.residual.y * lerp(forget, 1, quality), (shoulders?.mid.y ?? 0) - byFace.y, rate),
      };
    }
    const mid = byFace ? { x: byFace.x + this.residual.x, y: byFace.y + this.residual.y } : shoulders!.mid;
    const perMetre = face?.perMetre ?? shoulders!.perMetre;
    this.lastPerMetre = perMetre;

    // In shoulder widths above the camera axis, so coming closer does not read as rising.
    const height = mid.y / (this.shoulderWidth * perMetre);
    const n = this.neutral;
    if (n.samples < (this.recalibrating ? 1 : NEUTRAL_SAMPLES)) {
      n.samples++;
      n.height += (height - n.height) / n.samples;
      n.perMetre += (perMetre - n.perMetre) / n.samples;
    }
    return {
      x: clamp((2 * mid.x) / aspect, -1.3, 1.3),
      y: clamp(height - n.height, -3, 3),
      scale: clamp(perMetre / n.perMetre, 0.3, 3),
      yaw: this.yaw,
    };
  }

  /** Whether looking for hands is worthwhile. True when there is no pose to tell. */
  get wristInView(): boolean {
    const last = this.wrists.at(-1);
    return !last || last.value.left.seen || last.value.right.seen;
  }

  /** Pose wrist at time t, from the two poses around or before it. */
  private wristAt(side: Side, t: number): { at: Vec2; seen: boolean } | null {
    const b = this.wrists.at(-1);
    if (!b || Math.abs(t - b.t) > RECENT_MS) return null;
    const a = this.wrists.at(-2);
    if (!a || b.t <= a.t) return b.value[side];
    const k = clamp((t - a.t) / (b.t - a.t), 0, 1.8);
    const p = a.value[side].at;
    const q = b.value[side].at;
    return { at: { x: lerp(p.x, q.x, k), y: lerp(p.y, q.y, k) }, seen: b.value[side].seen };
  }

  /** Keys are the CHARACTER's sides. */
  solveHands(data: HandData[], aspect: number, t: number): Partial<Record<Side, HandObservation>> {
    const width = this.shoulderWidth * (this.lastPerMetre || 1);
    const candidates = data.map((hand) => ({
      hand,
      at: { x: (hand.image[0].x - 0.5) * aspect, y: 0.5 - hand.image[0].y },
    }));
    const pose = { left: this.wristAt('left', t), right: this.wristAt('right', t) };

    /** In shoulder widths. The arm it hangs from says most, then where it just was, then the label. */
    const cost = (c: (typeof candidates)[number], side: Side): number => {
      const wrist = pose[side];
      const last = this.lastHands[side];
      let sum = c.hand.label.toLowerCase() === side ? 0 : 0.35 * c.hand.score;
      if (wrist) sum += Math.min(dist(c.at, wrist.at) / width, 2) * (wrist.seen ? 1 : 0.4);
      if (last && t - last.t < RECENT_MS) sum += Math.min(dist(c.at, last.value) / width, 1) * 0.5;
      return sum;
    };
    const chosen: Partial<Record<Side, (typeof candidates)[number]>> = {};
    if (candidates.length === 1) {
      const [c] = candidates;
      chosen[cost(c, 'left') <= cost(c, 'right') ? 'left' : 'right'] = c;
    } else if (candidates.length >= 2) {
      const [a, b] = candidates;
      if (dist(a.at, b.at) < width * 0.12) {
        // The same hand found twice.
        const c = a.hand.score >= b.hand.score ? a : b;
        chosen[cost(c, 'left') <= cost(c, 'right') ? 'left' : 'right'] = c;
      } else if (cost(a, 'left') + cost(b, 'right') <= cost(a, 'right') + cost(b, 'left')) {
        Object.assign(chosen, { left: a, right: b });
      } else {
        Object.assign(chosen, { left: b, right: a });
      }
    }

    const out: Partial<Record<Side, HandObservation>> = {};
    for (const side of SIDES) {
      const c = chosen[side];
      if (!c) continue;
      const wrist = pose[side];
      // Someone else's hand.
      if (wrist?.seen && dist(c.at, wrist.at) > width * 1.3) continue;
      this.lastHands[side] = { t, value: c.at };
      if (wrist) {
        const fix = { x: c.at.x - wrist.at.x, y: c.at.y - wrist.at.y };
        const old = this.wristFix[side];
        const rate = t - old.t < RECENT_MS ? 0.35 : 1;
        this.wristFix[side] = {
          t, value: { x: lerp(old.value.x, fix.x, rate), y: lerp(old.value.y, fix.y, rate) },
        };
      }
      const measured = handPose(c.hand.world.map(toCharacter), side);
      const pose3d = { ...measured, fingers: conditionFingers(measured.fingers) };
      out[this.mirror ? other(side) : side] = this.mirror ? mirrorHand(pose3d) : pose3d;
    }
    return out;
  }
}

