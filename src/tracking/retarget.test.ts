import { Euler, Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { HeadRotation } from '../core/types';
import { HeadNeutral, fromEuler, mirrorHead, rotationFromMatrix, toEuler } from './retarget';

const DEG = Math.PI / 180;

/** What MediaPipe returns for a head turned by (x, y, z), 40cm from the camera: column-major. */
const faceMatrix = (x: number, y: number, z: number) =>
  new Matrix4()
    .makeRotationFromEuler(new Euler(x, y, z, 'YXZ'))
    .scale(new Vector3(1.1, 1.1, 1.1))
    .setPosition(2, -3, -40)
    .toArray();

const headOf = (m: number[]) => toEuler(rotationFromMatrix(m));
const close = (a: HeadRotation, b: HeadRotation) => {
  expect(a.pitch).toBeCloseTo(b.pitch, 5);
  expect(a.yaw).toBeCloseTo(b.yaw, 5);
  expect(a.roll).toBeCloseTo(b.roll, 5);
};

describe('head rotation', () => {
  it('matches the documented signs', () => {
    const turn = (v: Vector3, h: HeadRotation) => v.applyEuler(new Euler(h.pitch, h.yaw, h.roll, 'YXZ'));
    // Hand-written: the nose (+Z column) points to image right, which is the performer's left.
    const s = Math.SQRT1_2;
    const left = headOf([s, 0, -s, 0, 0, 1, 0, 0, s, 0, s, 0, 0, 0, -40, 1]);
    close(left, { pitch: 0, yaw: 45 * DEG, roll: 0 });
    expect(turn(new Vector3(0, 0, 1), left).x).toBeGreaterThan(0.7);
    // Nose points down the image.
    const down = headOf([1, 0, 0, 0, 0, s, s, 0, 0, -s, s, 0, 0, 0, -40, 1]);
    close(down, { pitch: 45 * DEG, yaw: 0, roll: 0 });
    expect(turn(new Vector3(0, 0, 1), down).y).toBeLessThan(-0.7);
    // Top of the head leans to image left, the performer's right.
    const tilt = headOf([s, s, 0, 0, -s, s, 0, 0, 0, 0, 1, 0, 0, 0, -40, 1]);
    close(tilt, { pitch: 0, yaw: 0, roll: 45 * DEG });
    expect(turn(new Vector3(0, 1, 0), tilt).x).toBeLessThan(-0.7);
  });

  it('agrees with three.js for combined rotations and ignores scale', () => {
    const h = { pitch: 0.3, yaw: -0.6, roll: 0.25 };
    close(headOf(faceMatrix(h.pitch, h.yaw, h.roll)), h);
    close(toEuler(fromEuler(h)), h);
  });

  it('mirrors yaw and roll, exactly as reflecting the matrix would', () => {
    const h = { pitch: 0.2, yaw: 0.5, roll: -0.3 };
    const [a, b, c, d, e, f, g, i, j] = fromEuler(h);
    close(mirrorHead(h), toEuler([a, -b, -c, -d, e, f, -g, i, j]));
  });
});

describe('HeadNeutral', () => {
  const at = (pitch: number, yaw: number, roll = 0) => fromEuler({ pitch, yaw, roll });

  it('absorbs a low camera but not a large deliberate turn', () => {
    const n = new HeadNeutral();
    for (let i = 0; i < 30; i++) n.apply(at(-8 * DEG, 0));
    close(n.apply(at(-8 * DEG, 0)), { pitch: 0, yaw: 0, roll: 0 });

    const turned = new HeadNeutral();
    for (let i = 0; i < 30; i++) turned.apply(at(0, 40 * DEG));
    expect(turned.apply(at(0, 40 * DEG)).yaw).toBeCloseTo(28 * DEG, 3);
  });

  it('calibrate() re-zeroes all axes at the next face, and keeps signs', () => {
    const n = new HeadNeutral();
    n.apply(at(0, 0));
    n.calibrate();
    close(n.apply(at(0.2, 0.3, 0.1)), { pitch: 0, yaw: 0, roll: 0 });
    expect(n.apply(at(0.2, 0.6, 0.1)).yaw).toBeGreaterThan(0.2);
    expect(n.apply(at(0.5, 0.3, 0.1)).pitch).toBeGreaterThan(0.2);
  });
});
