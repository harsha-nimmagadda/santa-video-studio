/** Two-segment cartoon arms: aim along the pose, slide around the body, then bend a chain of bones smoothly. */
import { Bone, Quaternion, Matrix4, Vector3 } from 'three';
import { clamp01, damp, smoothstep } from './math';
import { ARM_BIND, ARM_BONES, ARM_S, B, FORE, UPPER, type Rig } from './rig';
import { COAT, coatBack, coatFront, coatWidth, HEAD } from './shape';

const HAND = 0.075; // wrist to the middle of the mitten
const REACH = FORE + HAND;
const ARM_RADIUS = 0.082, HAND_RADIUS = 0.07;

export interface ArmState {
  side: 1 | -1;
  /** Current smoothed directions. */
  upper: Vector3;
  fore: Vector3;
  shoulder: Vector3;
  elbow: Vector3;
  /** Middle of the mitten. */
  hand: Vector3;
  lag: Vector3;
  palm: Quaternion;
  bones: Bone[];
  handBone: Bone;
  bind: Vector3;
}

export function createArm(rig: Rig, side: 1 | -1): ArmState {
  const base = B[side > 0 ? 'armL0' : 'armR0'];
  return {
    side,
    upper: new Vector3(side * 0.6, -0.8, 0.1).normalize(), fore: new Vector3(side * 0.2, -0.9, 0.3).normalize(),
    shoulder: new Vector3(), elbow: new Vector3(), hand: new Vector3(), lag: new Vector3(0, -1, 0), palm: new Quaternion(),
    bones: rig.bones.slice(base, base + ARM_BONES), handBone: rig.bones[B[side > 0 ? 'handL' : 'handR']]!,
    bind: new Vector3(ARM_BIND.x * side, ARM_BIND.y, ARM_BIND.z),
  };
}

const d = new Vector3(), prev = new Vector3(), wrist = new Vector3(), a = new Vector3(), b = new Vector3();
const palm = new Vector3(), side = new Vector3(), q = new Quaternion(), step = new Quaternion(), m = new Matrix4(), mid = new Vector3();

function outOfEllipsoid(p: Vector3, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number) {
  const x = (p.x - cx) / rx, y = (p.y - cy) / ry, z = (p.z - cz) / rz;
  const k = Math.hypot(x, y, z);
  if (k >= 1 || k < 1e-4) return;
  // Bias to the front, where a performer's hands really are.
  const bz = p.z > -0.05 ? z + (1 - k) * 0.8 : z;
  const l = Math.hypot(x, y, bz);
  p.set(cx + (x / l) * rx, cy + (y / l) * ry, cz + (bz / l) * rz);
}

/** Push a sphere of radius r out of coat, beard, head and hat. */
function outOfBody(p: Vector3, r: number, lean: number) {
  const y = p.y;
  if (y > COAT.hem - r && y < 1.0) {
    const cy = Math.max(COAT.hem, y), ox = -Math.sin(lean) * Math.max(0, y - 0.48);
    const w = coatWidth(cy) + r, x = (p.x - ox) / w;
    let z = p.z;
    let depth = (z > 0 ? coatFront(cy) : coatBack(cy)) + r;
    let k = Math.hypot(x, z / depth);
    if (k < 1) {
      if (z > -0.08) { z += (1 - k) * 0.16; depth = (z > 0 ? coatFront(cy) : coatBack(cy)) + r; k = Math.max(1e-3, Math.hypot(x, z / depth)); }
      if (k < 1) { p.x = ox + (x / k) * w; p.z = z / k; } else p.z = z;
    }
  }
  outOfEllipsoid(p, 0, HEAD.y - 0.2, HEAD.z + 0.07, 0.2 + r, 0.2 + r, 0.18 + r);
  outOfEllipsoid(p, 0, HEAD.y + 0.02, HEAD.z, 0.25 + r, 0.29 + r, 0.24 + r);
}

function limitLength(from: Vector3, p: Vector3, length: number) {
  d.subVectors(p, from);
  const l = d.length();
  if (l > 1e-5) p.copy(from).addScaledVector(d, length / l);
}

export function solveArms(left: ArmState, right: ArmState, lean: number) {
  aim(left, lean);
  aim(right, lean);
  // Folded arms: keep one hand in front of the other.
  for (let i = 0; i < 3; i++) {
    d.subVectors(left.hand, right.hand);
    const gap = d.length();
    if (gap >= 0.135) break;
    d.z += 0.05; d.y += 0.02;
    d.normalize().multiplyScalar((0.135 - gap) * 0.55);
    left.hand.add(d);
    right.hand.sub(d);
    outOfBody(left.hand, HAND_RADIUS, lean);
    limitLength(left.elbow, left.hand, REACH);
    outOfBody(right.hand, HAND_RADIUS, lean);
    limitLength(right.elbow, right.hand, REACH);
  }
}

function aim(arm: ArmState, lean: number) {
  arm.elbow.copy(arm.shoulder).addScaledVector(arm.upper, UPPER);
  arm.hand.copy(arm.elbow).addScaledVector(arm.fore, REACH);
  for (let i = 0; i < 4; i++) {
    // The upper arm starts inside the coat, so give the elbow a little less clearance.
    outOfBody(arm.elbow, ARM_RADIUS * 0.8, lean);
    limitLength(arm.shoulder, arm.elbow, UPPER);
    outOfBody(arm.hand, HAND_RADIUS, lean);
    mid.lerpVectors(arm.elbow, arm.hand, 0.5);
    prev.copy(mid);
    outOfBody(mid, ARM_RADIUS, lean);
    arm.hand.addScaledVector(mid.sub(prev), 1.2);
    limitLength(arm.elbow, arm.hand, REACH);
  }
}

/** Point on the arm with the elbow rounded off. */
function along(arm: ArmState, s: number, out: Vector3) {
  const r = 0.24;
  if (s <= 0.5 - r) return out.lerpVectors(arm.shoulder, arm.elbow, s * 2);
  if (s >= 0.5 + r) return out.lerpVectors(arm.elbow, wrist, s * 2 - 1);
  const t = (s - 0.5 + r) / (2 * r);
  a.lerpVectors(arm.shoulder, arm.elbow, 1 - 2 * r);
  b.lerpVectors(arm.elbow, wrist, 2 * r);
  return out.set(0, 0, 0).addScaledVector(a, (1 - t) * (1 - t)).addScaledVector(arm.elbow, 2 * t * (1 - t)).addScaledVector(b, t * t);
}

export function poseArm(arm: ArmState, dt: number) {
  d.subVectors(arm.hand, arm.elbow).normalize();
  wrist.copy(arm.elbow).addScaledVector(d, FORE);
  prev.copy(arm.bind);
  q.identity();
  for (let i = 0; i < ARM_BONES; i++) {
    const s = ARM_S[i]!;
    along(arm, Math.min(1, s + 0.04), mid);
    along(arm, Math.max(0, s - 0.04), side);
    d.subVectors(mid, side).normalize();
    // Carry the frame from bone to bone, which avoids any twist building up.
    q.premultiply(step.setFromUnitVectors(prev, d));
    prev.copy(d);
    const bone = arm.bones[i]!;
    along(arm, s, bone.position);
    bone.quaternion.copy(q);
  }

  // Hand: trails the forearm slightly, and turns its palm the way a relaxed person would.
  arm.lag.lerp(d, damp(11, dt)).normalize();
  d.addScaledVector(side.subVectors(arm.lag, d), 0.45).normalize();
  const medial = clamp01(-d.x * arm.side);
  const up = smoothstep(-0.15, 0.65, d.y) * (1 - 0.85 * medial * (1 - smoothstep(0.5, 0.9, d.y)));
  palm.set(-arm.side * (1 - up), 0, up - (1.6 * medial + 0.8 * Math.max(0, -d.y)) * (1 - up));
  palm.addScaledVector(d, -palm.dot(d));
  if (palm.lengthSq() < 1e-4) palm.set(0, 0, 1).addScaledVector(d, -d.z);
  palm.normalize();
  side.crossVectors(d, palm);
  q.setFromRotationMatrix(m.makeBasis(side, d, palm));
  arm.palm.slerp(q, damp(16, dt));
  // Keep the fingers exactly on the forearm line even while the palm is still turning.
  side.set(0, 1, 0).applyQuaternion(arm.palm);
  arm.palm.premultiply(step.setFromUnitVectors(side, d));
  arm.handBone.position.copy(wrist);
  arm.handBone.quaternion.copy(arm.palm);
}
