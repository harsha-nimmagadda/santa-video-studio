/**
 * Head rotation: conversions from MediaPipe's face matrix to character space (core/types.ts).
 *
 * The matrix is 4x4 column-major, canonical face -> camera, in centimetres. +X image right, +Y up,
 * +Z towards the camera. A performer facing the camera has their left at image right, so these
 * axes already equal character space. Input images must NOT be mirrored; a CSS-flipped preview is
 * fine. Mirroring reflects the result through X=0: yaw and roll change sign.
 */
import type { HeadRotation } from '../core/types';
import { clamp } from './math';

/** 3x3 rotation, row-major. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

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
