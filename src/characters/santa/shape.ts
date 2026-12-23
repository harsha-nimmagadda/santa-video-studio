/** Santa's proportions and the implicit shapes that head, beard, mouth and coat share. */
import { Vector3 } from 'three';
import { clamp01, curve1, gauss, sdCapsule, sdEllipsoid, smax, smin, smoothstep, type Sdf } from './math';

/** Face morph targets, each authored at full strength. */
export const MORPHS = ['jaw', 'chin', 'smileL', 'smileR', 'pucker', 'funnel', 'stretch', 'puff', 'squintL', 'squintR'] as const;
export type MorphName = (typeof MORPHS)[number];
export type Shape = Record<MorphName, number>;
const shape = (on?: MorphName) => Object.fromEntries(MORPHS.map((m) => [m, m === on ? 1 : 0])) as Shape;
export const NEUTRAL: Shape = shape();
export const SHAPES: Shape[] = MORPHS.map((m) => shape(m));

/** Centre of the skull in character space. Face coordinates below are relative to it. */
export const HEAD = new Vector3(0, 1.235, 0.035);
export const EYE = { x: 0.078, y: 0.036, z: 0.168, r: 0.056 };
export const MOUTH_Y = -0.142;

/** Skin surface: skull, cheeks, nose and brow ridge blended together. */
export function headSdf(s: Shape): Sdf {
  const cheek = (x: number, y: number, z: number, side: number, smile: number, squint: number) => sdEllipsoid(
    x, y, z,
    side * (0.112 + 0.008 * smile + 0.022 * s.puff), -0.047 + 0.02 * smile + 0.01 * squint - 0.012 * s.puff, 0.142 + 0.012 * smile + 0.004 * squint,
    0.075 + 0.004 * smile + 0.016 * s.puff, 0.06 + 0.002 * smile + 0.014 * s.puff, 0.069 + 0.003 * smile + 0.01 * s.puff,
  );
  const smile = (s.smileL + s.smileR) * 0.5;
  return (x, y, z) => {
    let d = sdEllipsoid(x, y, z, 0, 0, 0, 0.226, 0.236, 0.212);
    // A fuller crown meets the hat brim, so there is no gap to see through when he looks up.
    d = smin(d, sdEllipsoid(x, y, z, 0, 0.135, -0.006, 0.206, 0.125, 0.194), 0.03);
    d = smin(d, cheek(x, y, z, 1, s.smileL, s.squintL), 0.04);
    d = smin(d, cheek(x, y, z, -1, s.smileR, s.squintR), 0.04);
    const ax = Math.abs(x);
    d = smin(d, sdCapsule(ax, y, z, 0, 0.1, 0.182, 0.12, 0.094, 0.154, 0.028), 0.05);
    // A broad, shallow socket: deep ones read as tired and catch hard shadows.
    d = smax(d, -(Math.hypot(ax - EYE.x - 0.004, y - EYE.y, z - EYE.z - 0.075) - 0.062), 0.06);
    // Plump skin just under the eye swallows the lower lid, so it never looks like a bag.
    const lift = x > 0 ? s.smileL * 0.004 + s.squintL * 0.007 : s.smileR * 0.004 + s.squintR * 0.007;
    d = smin(d, sdCapsule(ax, y, z, 0.05, -0.016 + lift, 0.196, 0.11, -0.012 + lift, 0.18, 0.027), 0.03);
    d = smin(d, sdCapsule(x, y, z, 0, 0.05, 0.196, 0, 0, 0.222, 0.018), 0.035);
    d = smin(d, sdEllipsoid(x, y, z, 0, -0.03 + 0.003 * smile, 0.246, 0.046 + 0.003 * smile, 0.04, 0.043), 0.03);
    d = smin(d, sdEllipsoid(ax, y, z, 0.031 + 0.004 * smile, -0.041 + 0.004 * smile, 0.223, 0.021, 0.018, 0.022), 0.014);
    // Room for the mouth cavity; the beard hides the edge.
    return smax(d, -sdEllipsoid(x, y, z, 0, -0.175, 0.24, 0.085, 0.085, 0.1), 0.01);
  };
}

/** Soft volume under the sculpted locks. */
export const beardSdf: Sdf = (x, y, z) => {
  const ax = Math.abs(x);
  let d = sdEllipsoid(x, y, z, 0, -0.115, 0.02, 0.243, 0.14, 0.192);
  d = smin(d, sdEllipsoid(x, y, z, 0, -0.215, 0.085, 0.2, 0.15, 0.142), 0.05);
  d = smin(d, sdEllipsoid(x, y, z, 0, -0.29, 0.135, 0.12, 0.1, 0.1), 0.06);
  return smin(d, sdCapsule(ax, y, z, 0.205, -0.07, 0.045, 0.212, 0.14, 0.03, 0.03), 0.03);
};

/** Face-space movement shared by beard and moustache. */
export function deformHair(p: Vector3, s: Shape) {
  const { x, y } = p;
  const side = x >= 0 ? 1 : -1;
  const ax = Math.abs(x);
  const front = clamp01(p.z / 0.12);
  const low = smoothstep(-0.128, -0.18, y);
  p.y -= 0.06 * low * s.chin;
  p.z -= 0.012 * low * s.chin;
  const corner = gauss((ax - 0.09) / 0.075) * gauss((y + 0.115) / 0.06) * front;
  const smile = side > 0 ? s.smileL : s.smileR;
  p.x += side * 0.013 * corner * smile;
  p.y += 0.024 * corner * smile;
  p.z += 0.004 * corner * smile;
  const lips = gauss(ax / 0.1) * gauss((y + 0.13) / 0.07) * front;
  p.x -= x * 0.28 * lips * (s.pucker + 0.5 * s.funnel);
  p.z += lips * (0.013 * s.pucker + 0.008 * s.funnel);
  p.y += 0.007 * lips * (s.funnel + 0.7 * s.jaw) * (1 - low);
  p.x += side * 0.012 * corner * s.stretch;
  const cheek = gauss((ax - 0.15) / 0.07) * gauss((y + 0.1) / 0.06);
  p.x += side * 0.016 * cheek * s.puff;
  p.z += 0.01 * cheek * s.puff;
}

/** Lip line at angle `a` (0 = character's left corner, PI/2 = top), grown outwards by `off`. Face space. */
export function lipContour(a: number, off: number, dz: number, s: Shape, out: Vector3) {
  const c = Math.cos(a), n = Math.sin(a);
  const smile = c > 0 ? s.smileL : s.smileR;
  const w = 0.05 + 0.015 * smile - 0.027 * s.pucker - 0.016 * s.funnel + 0.014 * s.stretch - 0.006 * s.jaw;
  const up = 0.0012 + 0.007 * s.jaw + 0.011 * s.funnel + 0.004 * s.pucker + 0.003 * s.stretch;
  const down = 0.0012 + 0.058 * s.jaw + 0.013 * s.funnel + 0.004 * s.pucker + 0.006 * s.stretch;
  const k = Math.sign(n) * Math.pow(Math.abs(n), 0.85);
  const x = c * w;
  const y = MOUTH_Y + 0.004 * c * c + 0.02 * c * c * smile - 0.004 * smile + (n > 0 ? up : down) * k;
  const z = 0.226 - 2.6 * x * x + 0.018 * s.pucker + 0.011 * s.funnel - 0.012 * s.jaw * clamp01(-n);
  return out.set(x + c * off, y + n * off, z + dz);
}

// Coat silhouette from hem to neck: half width, front depth, back depth.
const Y0 = 0.27, Y1 = 1.05;
const WIDTH = [0.36, 0.352, 0.338, 0.33, 0.33, 0.322, 0.3, 0.268, 0.222, 0.155, 0.07];
const FRONT = [0.335, 0.338, 0.336, 0.342, 0.346, 0.326, 0.285, 0.232, 0.182, 0.13, 0.06];
const BACK = [0.295, 0.285, 0.268, 0.255, 0.248, 0.24, 0.228, 0.21, 0.178, 0.13, 0.06];
export const COAT = { hem: Y0, neck: Y1, belt: 0.5 };
export const coatWidth = (y: number) => curve1(WIDTH, (y - Y0) / (Y1 - Y0));
export const coatFront = (y: number) => curve1(FRONT, (y - Y0) / (Y1 - Y0));
export const coatBack = (y: number) => curve1(BACK, (y - Y0) / (Y1 - Y0));

/** Point on the coat; `a` = 0 is the front, +PI/2 the character's left. */
export function coatPoint(a: number, y: number, off: number, out: Vector3) {
  const c = Math.sin(a), s = Math.cos(a);
  const w = coatWidth(y), d = s > 0 ? coatFront(y) : coatBack(y);
  return out.set((w + off) * c, y, (d + off) * s);
}
