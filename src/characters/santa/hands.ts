/** Five-finger gloves. Hand space: +Y to the fingertips, palm facing +Z, thumb on +X (the left hand is mirrored in X). */
import { Quaternion, Vector3, type Bone } from 'three';
import type { HandPose } from '../../core/types';
import { clamp, clamp01, lerp, smoothstep } from './math';

export const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const;
export const JOINTS = 3;

export interface FingerShape { root: Vector3; dir: Vector3; lengths: [number, number, number]; radius: number }
const finger = (x: number, y: number, z: number, fan: number, l: [number, number, number], radius: number): FingerShape =>
  ({ root: new Vector3(x, y, z), dir: new Vector3(Math.sin(fan), Math.cos(fan), 0), lengths: l, radius });

/** Thumb is authored part-way out from the palm edge; `spread` is measured from the edge itself. */
const THUMB_BIND = 0.7;
export const FINGER_SHAPES: FingerShape[] = [
  finger(0.04, 0.03, 0.012, THUMB_BIND, [0.036, 0.03, 0.022], 0.019),
  finger(0.0495, 0.09, 0, 0.05, [0.036, 0.026, 0.019], 0.0168),
  finger(0.0165, 0.097, 0, 0.012, [0.04, 0.029, 0.021], 0.0172),
  finger(-0.0165, 0.093, 0, -0.03, [0.037, 0.027, 0.02], 0.0168),
  finger(-0.0485, 0.081, 0, -0.08, [0.03, 0.021, 0.017], 0.0152),
];
/** Joint positions in the bind pose, unmirrored. */
export function jointAt(f: number, j: number, out: Vector3) {
  const s = FINGER_SHAPES[f];
  let d = 0;
  for (let i = 0; i < j; i++) d += s.lengths[i];
  return out.copy(s.root).addScaledVector(s.dir, d);
}

/** base, curl, spread for thumb..pinky. */
export type Fingers = Float32Array;
const RELAXED = [0.25, 0.25, 0.55, 0.22, 0.42, 0.03, 0.28, 0.5, 0, 0.34, 0.6, 0.03, 0.4, 0.68, 0.06];
const OPEN = [0, 0.08, 0.85, 0.02, 0.1, 0.12, 0, 0.1, 0, 0.02, 0.12, 0.1, 0.05, 0.14, 0.2];

export const relaxedFingers = () => new Float32Array(RELAXED);

export function readFingers(pose: HandPose, out: Fingers) {
  for (let i = 0; i < 5; i++) {
    const f = pose.fingers[FINGERS[i]];
    out[i * 3] = clamp(f.base, -0.35, 1.65);
    out[i * 3 + 1] = clamp(f.curl, 0, 3);
    out[i * 3 + 2] = clamp(f.spread, -0.4, i === 0 ? 1.6 : 0.5);
  }
}

const PINCH_TURN = 0.85;
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const q = new Quaternion(), swing = new Quaternion(), dir = new Vector3(), flex = new Vector3(), axis = new Vector3();
const tip = new Vector3(), goal = new Vector3(), p = new Vector3(), bind = new Vector3();

/** @param tracked 0 relaxed .. 1 the performer's fingers. @param open 0..1 forces a splayed, open hand */
export function poseFingers(bones: Bone[], first: number, side: 1 | -1, pose: Fingers, tracked: number, open: number) {
  const at = (i: number) => lerp(lerp(RELAXED[i], pose[i], tracked), OPEN[i], open);
  const mx = -side; // +1 for the right hand, whose thumb is on +X
  for (let f = 1; f < 5; f++) {
    const base = at(f * 3), curl = at(f * 3 + 1);
    // Spread closes as the knuckle bends, as real ligaments force it to.
    const spread = at(f * 3 + 2) * (1 - 0.8 * smoothstep(0.4, 1.3, base)) * (f === 1 ? -1 : f === 2 ? 0 : 1);
    const b = bones[first + f * JOINTS];
    b.quaternion.setFromAxisAngle(Z, spread * mx).multiply(q.setFromAxisAngle(X, base));
    bones[first + f * JOINTS + 1].quaternion.setFromAxisAngle(X, curl * 0.57);
    bones[first + f * JOINTS + 2].quaternion.setFromAxisAngle(X, curl * 0.43);
  }

  // Thumb: swing out from the palm edge, then flex across the front of the palm.
  const base = at(0), curl = at(1), spread = at(2);
  const grip = smoothstep(1.4, 2.4, at(4)) * smoothstep(1.2, 2.2, at(7)); // fingers in the way
  dir.set(Math.sin(spread) * mx, Math.cos(spread), 0.18 + 0.75 * grip * smoothstep(0.2, 0.9, base)).normalize();
  flex.set(-0.82 * mx, 0.05, 0.5 * (1 - grip) + 0.12).addScaledVector(dir, -flex.dot(dir));
  flex.normalize();
  axis.crossVectors(dir, flex).normalize();
  bind.copy(FINGER_SHAPES[0].dir);
  bind.x *= mx;
  const t0 = bones[first], t1 = bones[first + 1], t2 = bones[first + 2];
  swing.setFromUnitVectors(bind, dir).premultiply(q.setFromAxisAngle(axis, base));
  // Curl axis as seen from inside the already-rotated thumb.
  axis.applyQuaternion(q.copy(swing).invert());
  t0.quaternion.copy(swing);
  t1.quaternion.setFromAxisAngle(axis, curl * 0.6);
  t2.quaternion.setFromAxisAngle(axis, curl * 0.4);

  // Pinch: when thumb and index tips are nearly touching, close the last gap so "OK" really meets.
  const indexCurl = at(4);
  if (indexCurl < 2.3) {
    fingertip(bones, first, 0, mx, tip);
    fingertip(bones, first, 1, mx, goal);
    goal.z += 0.004;
    const near = 1 - smoothstep(0.028, 0.062, tip.distanceTo(goal));
    if (near > 0 && at(3) + indexCurl > 0.7) {
      // Turn the index towards the thumb, so the ring opens to the camera instead of being seen edge-on.
      const root = bones[first + JOINTS].quaternion;
      root.setFromAxisAngle(Z, -at(5) * mx).multiply(q.setFromAxisAngle(Y, PINCH_TURN * near * mx)).multiply(q.setFromAxisAngle(X, at(3)));
      fingertip(bones, first, 1, mx, goal);
      for (let i = 0; i < 2; i++) {
        fingertip(bones, first, 0, mx, tip);
        p.copy(t0.position);
        tip.sub(p).normalize();
        dir.copy(goal).sub(p).normalize();
        q.setFromUnitVectors(tip, dir);
        t0.quaternion.premultiply(swing.identity().slerp(q, near));
      }
    }
  }
}

/** Centre of a fingertip in hand space. */
function fingertip(bones: Bone[], first: number, f: number, mx: number, out: Vector3) {
  const s = FINGER_SHAPES[f], b = first + f * JOINTS;
  bind.set(s.dir.x * mx, s.dir.y, s.dir.z);
  out.copy(bind).multiplyScalar(s.lengths[2]);
  out.applyQuaternion(bones[b + 2].quaternion).add(bones[b + 2].position);
  out.applyQuaternion(bones[b + 1].quaternion).add(bones[b + 1].position);
  return out.applyQuaternion(bones[b].quaternion).add(bones[b].position);
}

/** How far the fingers reach out straight, 0 fist .. 1 flat. */
export function openness(pose: Fingers, tracked: number) {
  const curl = (pose[4] + pose[7]) * 0.5 + (pose[3] + pose[6]) * 0.5;
  return lerp(0.75, clamp01(1 - curl / 2.6), tracked);
}
