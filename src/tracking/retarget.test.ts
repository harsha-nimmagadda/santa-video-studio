import { Euler, Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { HeadRotation, Vec3 } from '../core/types';
import {
  HeadNeutral, fromEuler, mirrorHead, retargetBody, rotationFromMatrix, toEuler, type Point,
} from './retarget';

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
    const nose = (h: HeadRotation) =>
      new Vector3(0, 0, 1).applyEuler(new Euler(h.pitch, h.yaw, h.roll, 'YXZ'));
    const top = (h: HeadRotation) =>
      new Vector3(0, 1, 0).applyEuler(new Euler(h.pitch, h.yaw, h.roll, 'YXZ'));
    // Hand-written: the nose (+Z column) points to image right, which is the performer's left.
    const s = Math.SQRT1_2;
    const left = headOf([s, 0, -s, 0, 0, 1, 0, 0, s, 0, s, 0, 0, 0, -40, 1]);
    close(left, { pitch: 0, yaw: 45 * DEG, roll: 0 });
    expect(nose(left).x).toBeGreaterThan(0.7);
    // Nose points down the image.
    const down = headOf([1, 0, 0, 0, 0, s, s, 0, 0, -s, s, 0, 0, 0, -40, 1]);
    close(down, { pitch: 45 * DEG, yaw: 0, roll: 0 });
    expect(nose(down).y).toBeLessThan(-0.7);
    // Top of the head leans to image left, the performer's right.
    const tilt = headOf([s, s, 0, 0, -s, s, 0, 0, 0, 0, 1, 0, 0, 0, -40, 1]);
    close(tilt, { pitch: 0, yaw: 0, roll: 45 * DEG });
    expect(top(tilt).x).toBeLessThan(-0.7);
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
    for (let i = 0; i < 30; i++) n.apply(at(0.2, 0.3, 0.1));
    expect(n.apply(at(0.2, 0.6, 0.1)).yaw).toBeGreaterThan(0.2);
    expect(n.apply(at(0.5, 0.3, 0.1)).pitch).toBeGreaterThan(0.2);
  });
});

/**
 * An unmirrored picture of someone facing the camera: their left side is at image right (+x),
 * y is down, z is away from the camera. Their RIGHT forearm is raised, as if waving, with the
 * elbow out to the side; their left arm hangs down.
 */
function person(change: Record<number, Partial<Point>> = {}): Point[] {
  const p: Point[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }));
  p[11] = { x: 0.2, y: -0.5, z: 0, visibility: 1 };
  p[13] = { x: 0.2, y: -0.2, z: 0, visibility: 1 };
  p[15] = { x: 0.2, y: 0.05, z: 0, visibility: 1 };
  p[12] = { x: -0.2, y: -0.5, z: 0, visibility: 1 };
  p[14] = { x: -0.5, y: -0.5, z: 0, visibility: 1 };
  p[16] = { x: -0.5, y: -0.8, z: 0, visibility: 1 };
  for (const [i, c] of Object.entries(change)) Object.assign(p[Number(i)], c);
  return p;
}
const image = (change: Record<number, Partial<Point>> = {}) => {
  const p: Point[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
  for (const [i, c] of Object.entries(change)) Object.assign(p[Number(i)], c);
  return p;
};
const same = (a: Vec3, b: Vec3) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 5));

describe('arms', () => {
  it('uploaded video: the performer\'s right arm drives the character\'s right (-X)', () => {
    const { arms } = retargetBody(person(), image(), false);
    same(arms.right.upper, [-1, 0, 0]);
    same(arms.right.fore, [0, 1, 0]);
    same(arms.left.upper, [0, -1, 0]);
    same(arms.left.fore, [0, -1, 0]);
  });

  it('mirror: the performer\'s right arm drives the character\'s left (+X)', () => {
    const { arms } = retargetBody(person(), image(), true);
    same(arms.left.upper, [1, 0, 0]);
    same(arms.left.fore, [0, 1, 0]);
    same(arms.right.upper, [0, -1, 0]);
  });

  it('reaching towards the camera is +Z either way', () => {
    const reach = person({ 16: { x: -0.5, y: -0.5, z: -0.3 } });
    same(retargetBody(reach, image(), false).arms.right.fore, [0, 0, 1]);
    same(retargetBody(reach, image(), true).arms.left.fore, [0, 0, 1]);
  });

  it('confidence follows the right arm through mirroring', () => {
    const hidden = person({ 16: { visibility: 0.1 } });
    const plain = retargetBody(hidden, image(), false).arms;
    expect(plain.right.confidence).toBe(0);
    expect(plain.left.confidence).toBe(1);
    const mirrored = retargetBody(hidden, image(), true).arms;
    expect(mirrored.left.confidence).toBe(0);
    expect(mirrored.right.confidence).toBe(1);
  });

  it('drops an arm whose wrist left the picture, but tolerates an elbow just below it', () => {
    expect(retargetBody(person(), image({ 16: { y: 1.2 } }), false).arms.right.confidence).toBe(0);
    expect(retargetBody(person(), image({ 14: { y: 1.05 } }), false).arms.right.confidence)
      .toBeGreaterThan(0.8);
  });

  it('gives unit vectors even for degenerate landmarks', () => {
    const { arms } = retargetBody(person({ 14: { x: -0.2, y: -0.5 } }), image(), false);
    expect(Math.hypot(...arms.right.upper)).toBeCloseTo(1, 5);
  });
});

describe('torso roll', () => {
  // The performer's left shoulder (image right) is higher, so they lean to their right, -X.
  const leaning = person({ 11: { y: -0.6 }, 12: { y: -0.4 } });
  const angle = Math.atan2(0.2, 0.4);
  it('has the sign of head roll and flips when mirrored', () => {
    expect(retargetBody(leaning, image(), false).torsoRoll).toBeCloseTo(angle, 5);
    expect(retargetBody(leaning, image(), true).torsoRoll).toBeCloseTo(-angle, 5);
  });
});
