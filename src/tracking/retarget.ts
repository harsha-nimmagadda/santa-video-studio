/**
 * Pure conversions from MediaPipe's spaces to character space (see core/types.ts).
 *
 * Face matrix: 4x4 column-major, canonical face -> camera. +X image right, +Y up, +Z towards
 * the camera. A performer facing the camera has their left at image right, so these axes
 * already equal character space.
 *
 * Pose world landmarks: +X image right, +Y DOWN, +Z AWAY from the camera, so Y and Z flip.
 * Landmark names (11 = left shoulder) are the performer's own left and right.
 *
 * Input images must NOT be mirrored; a CSS-flipped preview is fine. Mirroring reflects the
 * result through the X=0 plane: X, yaw and roll change sign and left/right swap.
 */
import type { ArmPose, HeadRotation, Vec3 } from '../core/types';
import { clamp, normalize, smoothstep } from './math';

export interface Point { x: number; y: number; z: number; visibility?: number }

/** 3x3 rotation, row-major. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export const POSE = {
  left: { shoulder: 11, elbow: 13, wrist: 15 },
  right: { shoulder: 12, elbow: 14, wrist: 16 },
} as const;

/** Idle arm directions, used when landmarks have no usable direction. */
export const REST_ARMS: { left: Omit<ArmPose, 'confidence'>; right: Omit<ArmPose, 'confidence'> } = {
  left: { upper: normalize([0.29, -0.95, 0.1], [0, -1, 0]), fore: normalize([0.1, -0.95, 0.29], [0, -1, 0]) },
  right: { upper: normalize([-0.29, -0.95, 0.1], [0, -1, 0]), fore: normalize([-0.1, -0.95, 0.29], [0, -1, 0]) },
};

const NO_ROTATION: HeadRotation = { pitch: 0, yaw: 0, roll: 0 };
const DEG = Math.PI / 180;

/** Rotation part of a column-major 4x4, with any scale removed. */
export function rotationFromMatrix(m: ArrayLike<number>): Mat3 {
  const sx = Math.hypot(m[0], m[1], m[2]) || 1;
  const sy = Math.hypot(m[4], m[5], m[6]) || 1;
  const sz = Math.hypot(m[8], m[9], m[10]) || 1;
  return [
    m[0] / sx, m[4] / sy, m[8] / sz,
    m[1] / sx, m[5] / sy, m[9] / sz,
    m[2] / sx, m[6] / sy, m[10] / sz,
  ];
}

/** Same convention as three.js Euler order 'YXZ': R = Ry(yaw) Rx(pitch) Rz(roll). */
export function toEuler(r: Mat3): HeadRotation {
  return {
    pitch: Math.asin(clamp(-r[5], -1, 1)),
    yaw: Math.atan2(r[2], r[8]),
    roll: Math.atan2(r[3], r[4]),
  };
}

export function fromEuler({ pitch, yaw, roll }: HeadRotation): Mat3 {
  const cx = Math.cos(pitch), sx = Math.sin(pitch);
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cz = Math.cos(roll), sz = Math.sin(roll);
  return [
    cy * cz + sy * sx * sz, sy * sx * cz - cy * sz, sy * cx,
    cx * sz, cx * cz, -sx,
    cy * sx * sz - sy * cz, sy * sz + cy * sx * cz, cy * cx,
  ];
}

/** transpose(a) * b: rotation b as seen from a. */
export function relativeRotation(a: Mat3, b: Mat3): Mat3 {
  const out = [] as number[];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) out.push(a[i] * b[j] + a[3 + i] * b[3 + j] + a[6 + i] * b[6 + j]);
  }
  return out as Mat3;
}

export function mirrorHead(h: HeadRotation): HeadRotation {
  return { pitch: h.pitch, yaw: -h.yaw, roll: -h.roll };
}

/**
 * Removes the constant offset caused by where the camera sits. Until calibrate() is called
 * the neutral is a guess: the average of the first frames, limited so a performer who starts
 * by looking away is not permanently skewed. Roll is left alone; upright is upright.
 */
export class HeadNeutral {
  private static readonly SAMPLES = 20;
  private static readonly LIMIT = 12 * DEG;
  private neutral = fromEuler(NO_ROTATION);
  private pitchSum = 0;
  private yawSum = 0;
  private count = 0;
  private pending = false;

  /** Takes effect on the next detected face, so it also works while the face is out of view. */
  calibrate(): void {
    this.pending = true;
  }

  reset(): void {
    this.neutral = fromEuler(NO_ROTATION);
    this.pitchSum = this.yawSum = this.count = 0;
    this.pending = false;
  }

  apply(rotation: Mat3): HeadRotation {
    if (this.pending) {
      this.pending = false;
      this.neutral = rotation;
      this.count = HeadNeutral.SAMPLES;
    } else if (this.count < HeadNeutral.SAMPLES) {
      const e = toEuler(rotation);
      this.pitchSum += e.pitch;
      this.yawSum += e.yaw;
      this.count++;
      const limit = (sum: number) => clamp(sum / this.count, -HeadNeutral.LIMIT, HeadNeutral.LIMIT);
      this.neutral = fromEuler({ pitch: limit(this.pitchSum), yaw: limit(this.yawSum), roll: 0 });
    }
    const e = toEuler(relativeRotation(this.neutral, rotation));
    return {
      pitch: clamp(e.pitch, -50 * DEG, 50 * DEG),
      yaw: clamp(e.yaw, -75 * DEG, 75 * DEG),
      roll: clamp(e.roll, -50 * DEG, 50 * DEG),
    };
  }
}

/**
 * The model exaggerates how far arms reach towards the camera, which would turn a wave into a
 * pointing gesture. Scaling depth keeps the silhouette the audience sees; pure reaching is unchanged.
 */
const DEPTH_TRUST = 0.4;
const toCharacter = (from: Point, to: Point, depth = 1): Vec3 =>
  [to.x - from.x, from.y - to.y, (from.z - to.z) * depth];
const flipX = ([x, y, z]: Vec3): Vec3 => [-x, y, z];

/** 1 inside the picture, falling to 0 at `margin` picture-widths outside it. */
function inFrame(p: Point, margin: number): number {
  const outside = Math.max(-p.x, p.x - 1, -p.y, p.y - 1, 0);
  return 1 - smoothstep(0, margin, outside);
}

export interface BodyPose {
  torsoRoll: number;
  torsoConfidence: number;
  arms: { left: ArmPose; right: ArmPose };
}

/**
 * @param world PoseLandmarker worldLandmarks for one person (metres)
 * @param image the matching normalised landmarks, for judging what is out of frame
 */
export function retargetBody(world: Point[], image: Point[], mirror: boolean): BodyPose {
  const arm = (side: 'left' | 'right'): ArmPose => {
    const { shoulder, elbow, wrist } = POSE[side];
    const seen = (i: number) => world[i].visibility ?? image[i].visibility ?? 1;
    // The model guesses unseen joints. An elbow just below the picture is still a good guess
    // (a typical webcam wave); a wrist that has left the picture is not.
    const confidence =
      smoothstep(0.3, 0.7, seen(shoulder)) *
      smoothstep(0.15, 0.5, seen(elbow)) * inFrame(image[elbow], 0.35) *
      smoothstep(0.3, 0.65, seen(wrist)) * inFrame(image[wrist], 0.08);
    return {
      confidence,
      upper: normalize(toCharacter(world[shoulder], world[elbow], DEPTH_TRUST), REST_ARMS[side].upper),
      fore: normalize(toCharacter(world[elbow], world[wrist], DEPTH_TRUST), REST_ARMS[side].fore),
    };
  };
  const reflect = (a: ArmPose): ArmPose => ({ ...a, upper: flipX(a.upper), fore: flipX(a.fore) });

  const l = world[POSE.left.shoulder];
  const r = world[POSE.right.shoulder];
  const [dx, dy, dz] = toCharacter(r, l);
  const roll = clamp(Math.atan2(dy, Math.hypot(dx, dz) || 1e-6), -35 * DEG, 35 * DEG);
  const torsoConfidence = smoothstep(0.3, 0.7, Math.min(l.visibility ?? 1, r.visibility ?? 1));

  const left = arm('left');
  const right = arm('right');
  return mirror
    ? { torsoRoll: -roll, torsoConfidence, arms: { left: reflect(right), right: reflect(left) } }
    : { torsoRoll: roll, torsoConfidence, arms: { left, right } };
}
