/** Skeleton. In the bind pose every bone is axis-aligned, so rotations read directly in character space. */
import { Bone, Matrix4, Skeleton, Vector3 } from 'three';
import { smoothstep, gauss, clamp01 } from './math';
import { EYE, HEAD } from './shape';
import type { SkinFn } from './geometry';
import { FINGER_SHAPES, jointAt, JOINTS } from './hands';

export const ARM_BONES = 7;
/** Bone positions along the arm: 0 shoulder, 0.5 elbow, 1 wrist. */
export const ARM_S = [0, 0.24, 0.39, 0.5, 0.61, 0.76, 1] as const;
export const UPPER = 0.25;
export const FORE = 0.25;
export const HAT_BONES = 5;
export const FOOT_X = 0.142;

export const SHOULDER = new Vector3(0.222, 0.905, 0.0);
/** Bind direction of the left arm: a relaxed A-pose. */
export const ARM_BIND = new Vector3(0.78, -0.62, 0.05).normalize();
/** Hat centre line, relative to HEAD: stands up, then flops to the character's left. */
export const HAT_SPINE = [
  new Vector3(0, 0.186, -0.008), new Vector3(0.004, 0.262, -0.016), new Vector3(0.028, 0.36, -0.026),
  new Vector3(0.09, 0.437, -0.028), new Vector3(0.188, 0.43, -0.008), new Vector3(0.272, 0.35, 0.02), new Vector3(0.314, 0.245, 0.045),
];

const BONES: string[] = [
  'root', 'hips', 'spine', 'chest', 'belly', 'neck', 'head', 'beard', 'browL', 'browR', 'eyeL', 'eyeR',
  'lidUL', 'lidUR', 'lidDL', 'lidDR', 'hat0', 'hat1', 'hat2', 'hat3', 'hat4', 'pompom',
  'armL0', 'armL1', 'armL2', 'armL3', 'armL4', 'armL5', 'armL6', 'handL',
  'armR0', 'armR1', 'armR2', 'armR3', 'armR4', 'armR5', 'armR6', 'handR', 'footL', 'footR',
  // Fingers: f + side + finger (thumb..pinky) + joint, contiguous per hand.
  ...['L', 'R'].flatMap((n) => FINGER_SHAPES.flatMap((_, f) => Array.from({ length: JOINTS }, (_unused, j) => `f${n}${f}${j}`))),
];
export const B: Record<string, number> = Object.fromEntries(BONES.map((n, i) => [n, i]));

const PARENT: Record<string, string> = {
  hips: 'root', spine: 'hips', chest: 'spine', belly: 'spine', neck: 'chest', head: 'neck', beard: 'head',
  browL: 'head', browR: 'head', eyeL: 'head', eyeR: 'head', lidUL: 'head', lidUR: 'head', lidDL: 'head', lidDR: 'head',
  hat0: 'head', hat1: 'hat0', hat2: 'hat1', hat3: 'hat2', hat4: 'hat3', pompom: 'hat4',
};

const rel = (x: number, y: number, z: number) => new Vector3(x, y, z).add(HEAD);
/** Along the arm in the bind pose. */
export const armBind = (side: number, s: number, out: Vector3) => {
  out.copy(ARM_BIND).multiplyScalar(s * (UPPER + FORE)).add(SHOULDER);
  out.x *= side;
  return out;
};

export function createRig() {
  const at: Record<string, Vector3> = {};
  at.root = new Vector3();
  at.hips = new Vector3(0, 0.3, 0);
  at.spine = new Vector3(0, 0.48, 0);
  at.chest = new Vector3(0, 0.74, 0);
  at.belly = new Vector3(0, 0.62, 0.08);
  at.neck = new Vector3(0, 0.985, 0);
  at.head = new Vector3(0, 1.09, 0.012);
  at.beard = rel(0, -0.16, 0.08);
  for (const [n, s] of [['L', 1], ['R', -1]] as const) {
    at[`brow${n}`] = rel(s * 0.08, 0.115, 0.18);
    at[`eye${n}`] = rel(s * EYE.x, EYE.y, EYE.z);
    at[`lidU${n}`] = at[`eye${n}`].clone();
    at[`lidD${n}`] = at[`eye${n}`].clone();
    for (let i = 0; i < ARM_BONES; i++) at[`arm${n}${i}` ] = armBind(s, ARM_S[i]!, new Vector3());
    at[`hand${n}`] = armBind(s, 1, new Vector3());
    at[`foot${n}`] = new Vector3(s * FOOT_X, 0, 0);
    for (let f = 0; f < FINGER_SHAPES.length; f++) for (let j = 0; j < JOINTS; j++) {
      const p = jointAt(f, j, new Vector3());
      p.x *= -s;
      at[`f${n}${f}${j}`] = p.add(at[`hand${n}`]);
      PARENT[`f${n}${f}${j}`] = j ? `f${n}${f}${j - 1}` : `hand${n}`;
    }
  }
  for (let i = 0; i < HAT_BONES; i++) at[`hat${i}` ] = HAT_SPINE[i + 1]!.clone().add(HEAD);
  at.pompom = HAT_SPINE[6]!.clone().add(HEAD);

  const bones = BONES.map((n) => { const b = new Bone(); b.name = n; return b; });
  BONES.forEach((n, i) => {
    if (n === 'root') return;
    const p = PARENT[n] ?? 'root';
    bones[B[p]]!.add(bones[i]!);
    bones[i]!.position.copy(at[n]).sub(at[p]);
  });
  const inverses = BONES.map((n) => new Matrix4().makeTranslation(-at[n].x, -at[n].y, -at[n].z));
  const skeleton = new Skeleton(bones, inverses);
  const rest = bones.map((b) => b.position.clone());
  return { bones, skeleton, rest, bind: at };
}
export type Rig = ReturnType<typeof createRig>;

export const skinTorso: SkinFn = (p, out) => {
  const hips = 1 - smoothstep(0.32, 0.54, p.y);
  const chest = smoothstep(0.6, 0.86, p.y);
  const front = clamp01((p.z + 0.05) / 0.25);
  const belly = 0.8 * gauss((p.y - 0.62) / 0.15) * front;
  const rest = 1 - belly;
  out.add(B.hips, hips * rest);
  out.add(B.spine, (1 - hips - chest) * rest);
  out.add(B.chest, chest * rest);
  out.add(B.belly, belly);
};

/** Beard length follows its own bone so it can rest on the chest while the head turns. */
export const skinBeard: SkinFn = (p, out) => {
  const w = smoothstep(-0.13, -0.3, p.y - HEAD.y) * clamp01((p.z - HEAD.z + 0.05) / 0.12);
  out.add(B.head, 1 - w);
  out.add(B.beard, w);
};

export const skinArm = (side: number): SkinFn => {
  const base = B[side > 0 ? 'armL0' : 'armR0'];
  const o = new Vector3(), d = new Vector3();
  return (p, out) => {
    armBind(side, 0, o);
    armBind(side, 1, d).sub(o).normalize();
    const s = clamp01(d.dot(o.subVectors(p, o)) / (UPPER + FORE));
    let i = 0;
    while (i < ARM_BONES - 2 && s > ARM_S[i + 1]!) i++;
    const t = (s - ARM_S[i]!) / (ARM_S[i + 1]! - ARM_S[i]!);
    out.add(base + i, 1 - t);
    out.add(base + i + 1, t);
  };
};

export const skinHat: SkinFn = (() => {
  const abs = HAT_SPINE.map((p) => p.clone().add(HEAD));
  const ab = new Vector3(), ap = new Vector3();
  return (p, out) => {
    // Nearest point on the centre line decides which pair of bones holds the vertex.
    let best = 1e9, at = 0;
    for (let i = 0; i < abs.length - 1; i++) {
      ab.subVectors(abs[i + 1]!, abs[i]!);
      const t = clamp01(ap.subVectors(p, abs[i]!).dot(ab) / ab.lengthSq());
      const d = ap.addScaledVector(ab, -t).lengthSq();
      if (d < best) { best = d; at = i + t; }
    }
    const f = Math.max(0, at - 0.5); // 0 = head, k = hat bone k-1
    const i = Math.min(Math.floor(f), HAT_BONES - 1), t = Math.min(1, f - i);
    const bone = (k: number) => (k <= 0 ? B.head : B.hat0 + k - 1);
    out.add(bone(i), 1 - t);
    out.add(bone(i + 1), t);
  };
})();
