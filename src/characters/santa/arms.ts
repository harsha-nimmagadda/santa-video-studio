/**
 * Arms. The performer's joint angles are turned back into "where is the hand relative to my own shoulders,
 * belly and face", that point is mapped onto the same landmark on Santa, and the arm is solved to reach it.
 * What the camera sees (x and y) wins; depth is what gives way to keep hands out of the body.
 */
import { Bone, Matrix4, Quaternion, Vector3 } from 'three';
import { clamp, clamp01, damp, lerp, smoothstep } from './math';
import { openness, poseFingers, relaxedFingers, type Fingers } from './hands';
import { ARM_BIND, ARM_BONES, ARM_S, B, FORE, UPPER, type Rig } from './rig';
import { coatBack, coatFront, coatWidth, HEAD } from './shape';

// Adult proportions in metres: half shoulder width, upper arm, forearm, wrist to palm centre.
const HUMAN = { shoulder: 0.185, upper: 0.28, fore: 0.25, hand: 0.085 };
/** Height above the shoulders on a person -> height on Santa: hanging, hip, belly, chest, shoulder, chin, mouth, cheek, eyes, brow, overhead. */
const HEIGHTS = [
  [-0.62, 0.36], [-0.5, 0.47], [-0.35, 0.62], [-0.15, 0.79], [0, 0.905], [0.08, 0.99],
  [0.17, 1.095], [0.21, 1.18], [0.26, 1.27], [0.36, 1.38], [0.62, 1.51],
] as const;
/** Wrist to palm centre on Santa. */
const HAND = 0.062;
const HAND_RADIUS = 0.05;
const REACH = (UPPER + FORE) * 0.995;

export interface ArmState {
  side: 1 | -1;
  /** Directions in the performer's own torso frame, after blending idle, tracking and gestures. */
  upper: Vector3;
  fore: Vector3;
  /** Last good tracked values, held while their weight fades out. */
  heldUpper: Vector3;
  heldFore: Vector3;
  armWeight: number;
  handWeight: number;
  /** Character space. */
  handDir: Vector3;
  handPalm: Vector3;
  fingers: Fingers;
  /** Bind-space shoulder, set by the animator. */
  shoulderBind: Vector3;
  shoulder: Vector3;
  elbow: Vector3;
  wrist: Vector3;
  /** Centre of the palm. */
  palm: Vector3;
  /** Direction used for the hand this frame. */
  aim: Vector3;
  lag: Vector3;
  rest: Quaternion;
  bones: Bone[];
  handBone: Bone;
  firstFinger: number;
  bind: Vector3;
}

export function createArm(rig: Rig, side: 1 | -1): ArmState {
  const n = side > 0 ? 'L' : 'R', base = B[`arm${n}0`];
  return {
    side,
    upper: new Vector3(side * 0.6, -0.8, 0.1), fore: new Vector3(side * 0.1, -0.9, 0.3),
    heldUpper: new Vector3(side * 0.6, -0.8, 0.1), heldFore: new Vector3(side * 0.1, -0.9, 0.3),
    armWeight: 0, handWeight: 0,
    handDir: new Vector3(0, -1, 0), handPalm: new Vector3(-side, 0, 0), fingers: relaxedFingers(),
    shoulderBind: new Vector3(), shoulder: new Vector3(), elbow: new Vector3(), wrist: new Vector3(), palm: new Vector3(),
    aim: new Vector3(0, -1, 0), lag: new Vector3(0, -1, 0), rest: new Quaternion(),
    bones: rig.bones.slice(base, base + ARM_BONES), handBone: rig.bones[B[`hand${n}`]], firstFinger: B[`f${n}00`],
    bind: new Vector3(ARM_BIND.x * side, ARM_BIND.y, ARM_BIND.z),
  };
}

/** Bind space to character space for the chest and head, with inverses. */
export interface BodySpaces { chest: Matrix4; chestInv: Matrix4; head: Matrix4; headInv: Matrix4 }

const d = new Vector3(), prev = new Vector3(), a = new Vector3(), b = new Vector3(), pole = new Vector3(), tipPoint = new Vector3();
const palm = new Vector3(), side = new Vector3(), mid = new Vector3(), q = new Quaternion(), step = new Quaternion(), m = new Matrix4();

function mapHeight(y: number) {
  const n = HEIGHTS.length;
  let i = 1;
  while (i < n - 1 && y > HEIGHTS[i][0]) i++;
  const [y0, s0] = HEIGHTS[i - 1], [y1, s1] = HEIGHTS[i];
  return s0 + ((y - y0) / (y1 - y0)) * (s1 - s0);
}

/** A person's hand, relative to the middle of their shoulders -> Santa's bind space. */
function mapToSanta(p: Vector3) {
  // Santa's belly and head are far wider than a person's, so small offsets from the midline grow most.
  const extra = lerp(0.135, 0.215, smoothstep(0.02, 0.18, p.y));
  const x = Math.abs(p.x);
  p.set(Math.sign(p.x) * (0.82 * x + extra * (1 - Math.exp(-((x / 0.1) ** 1.6)))), mapHeight(p.y), p.z * 1.15);
}

/** Front profile of a round body, 1 in the middle. Runs out along its tangent, so a hand never drops off the edge. */
const profile = (rho: number) => (rho < 0.85 ? Math.sqrt(1 - rho * rho) : Math.max(0, 0.5268 - 1.6136 * (rho - 0.85)));
const edge = (rho: number) => 1 - smoothstep(0.95, 1.35, rho);

/** Depth needed for a point to sit on the front of an ellipsoid; unchanged when beside it. */
function inFront(p: Vector3, z: number, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number) {
  const rho = Math.hypot((p.x - cx) / rx, (p.y - cy) / ry), front = cz + rz * profile(rho);
  return front > z ? lerp(z, front, edge(rho)) : z;
}

/** Forward push that takes a sphere at p (chest bind space) off the coat. */
function coatPush(p: Vector3, r: number) {
  if (p.y > 1 || p.y < 0.2) return 0;
  const w = coatWidth(Math.max(0.28, p.y)) + r, rho = Math.abs(p.x) / w;
  const need = (coatFront(Math.max(0.28, p.y)) + r) * profile(rho);
  return need > p.z ? (need - p.z) * edge(rho) : 0;
}

/** Same for head, nose, beard, hat brim and pompom (head bind space). */
function headPush(p: Vector3, r: number) {
  let z = inFront(p, p.z, 0, HEAD.y, HEAD.z, 0.232 + r, 0.25 + r, 0.215 + r);
  z = inFront(p, z, 0, HEAD.y - 0.2, HEAD.z + 0.06, 0.205 + r, 0.18 + r, 0.185 + r);
  z = inFront(p, z, 0, HEAD.y - 0.03, HEAD.z + 0.21, 0.05 + r, 0.045 + r, 0.08 + r);
  z = inFront(p, z, 0, HEAD.y + 0.19, HEAD.z, 0.262 + r, 0.05 + r, 0.25 + r);
  return inFront(p, z, 0.326, HEAD.y + 0.2, HEAD.z + 0.055, 0.075 + r, 0.075 + r, 0.075 + r) - p.z;
}

/** Work out where the palm goes. */
export function targetArm(arm: ArmState, spaces: BodySpaces) {
  const s = arm.side;
  // Hand direction: the performer's if seen, else in line with the forearm.
  arm.aim.copy(arm.fore).transformDirection(spaces.chest).lerp(arm.handDir, arm.handWeight).normalize();
  a.copy(arm.aim).transformDirection(spaces.chestInv);
  const p = arm.palm.set(s * HUMAN.shoulder, 0, 0)
    .addScaledVector(arm.upper, HUMAN.upper).addScaledVector(arm.fore, HUMAN.fore).addScaledVector(a, HUMAN.hand);
  mapToSanta(p);
  // Fingertips count too: a flat hand on a round belly must not sink in.
  const reach = 0.1 * openness(arm.fingers, arm.handWeight);
  tipPoint.copy(p).addScaledVector(a, reach);
  if (p.z > -0.2) p.z += Math.max(coatPush(p, HAND_RADIUS), coatPush(tipPoint, 0.024)) * smoothstep(-0.2, -0.1, p.z);
  p.applyMatrix4(spaces.chest);

  a.copy(p).applyMatrix4(spaces.headInv);
  tipPoint.copy(p).addScaledVector(arm.aim, reach).applyMatrix4(spaces.headInv);
  a.z += Math.max(headPush(a, HAND_RADIUS), headPush(tipPoint, 0.024));
  p.copy(a.applyMatrix4(spaces.head));
}

/** Hands meet palm to palm, or one slides in front of the other. */
export function separateHands(l: ArmState, r: ArmState) {
  d.subVectors(l.palm, r.palm);
  // Flat hands are thin across the palm and wide along it.
  const facing = Math.abs(d.dot(palm.set(0, 0, 1).applyQuaternion(l.handBone.quaternion))) / (d.length() || 1);
  const gap = lerp(0.1, 0.066, facing), across = Math.hypot(d.x, d.y);
  if (d.length() >= gap) return;
  if (facing > 0.6 && Math.abs(d.x) > Math.abs(d.z)) {
    const push = (Math.sqrt(Math.max(0, gap * gap - d.y * d.y - d.z * d.z)) - Math.abs(d.x)) / 2;
    const dirX = d.x >= 0 ? 1 : -1;
    l.palm.x += dirX * push; r.palm.x -= dirX * push;
    return;
  }
  const need = Math.sqrt(Math.max(0, gap * gap - across * across));
  // Ease in from the edge so passing hands glide around each other.
  const front = d.z >= 0 ? l.palm : r.palm, z = (d.z >= 0 ? r.palm.z : l.palm.z) + need;
  front.z = lerp(front.z, z, smoothstep(0, 0.45, 1 - across / gap));
}

export function solveArm(arm: ArmState, spaces: BodySpaces) {
  const s = arm.side;
  arm.wrist.copy(arm.palm).addScaledVector(arm.aim, -HAND);
  arm.shoulder.copy(arm.shoulderBind).applyMatrix4(spaces.chest);

  // Out of reach: slide the shoulder first, then give up depth, and only then the visible position.
  d.subVectors(arm.wrist, arm.shoulder);
  let l = d.length();
  if (l > REACH) {
    arm.shoulder.addScaledVector(d, Math.min(0.05, l - REACH) / l);
    d.subVectors(arm.wrist, arm.shoulder);
    l = d.length();
    if (l > REACH) {
      const flat = Math.hypot(d.x, d.y);
      const z = REACH * profile(flat / REACH); // tangent run-out: no sudden drop as the arm straightens
      if (z < Math.abs(d.z)) d.z = Math.max(z, Math.abs(d.z) - 0.12) * Math.sign(d.z);
      l = d.length();
      if (l > REACH) { d.multiplyScalar(REACH / l); l = REACH; }
      arm.wrist.copy(arm.shoulder).add(d);
    }
  }
  l = Math.max(l, 0.09);
  d.normalize();

  // The elbow bends the way the performer's does; with a straight arm, down and out.
  pole.copy(arm.upper).transformDirection(spaces.chest);
  pole.addScaledVector(d, -pole.dot(d));
  side.set(s * 0.6, -0.75, -0.25);
  side.addScaledVector(d, -side.dot(d)).normalize();
  pole.addScaledVector(side, 0.12).normalize();
  const along = clamp((UPPER * UPPER - FORE * FORE + l * l) / (2 * l), -UPPER, UPPER);
  const out = Math.sqrt(Math.max(0, UPPER * UPPER - along * along));
  for (let i = 0; ; i++) {
    arm.elbow.copy(arm.shoulder).addScaledVector(d, along).addScaledVector(pole, out);
    if (i === 3 || out < 0.01) break;
    // Swing the elbow around the shoulder-hand line until it clears the body; the hand never moves.
    a.copy(arm.elbow).applyMatrix4(spaces.chestInv);
    const w = coatWidth(clamp(a.y, 0.28, 1)) + 0.055;
    const back = coatBack(clamp(a.y, 0.28, 1)) + 0.05, depth = a.z > 0 ? coatFront(clamp(a.y, 0.28, 1)) + 0.055 : back;
    const k = Math.hypot(a.x / w, a.z / depth);
    b.copy(arm.elbow).applyMatrix4(spaces.headInv);
    const hx = b.x / 0.31, hy = (b.y - HEAD.y + 0.06) / 0.36, hz = (b.z - HEAD.z) / 0.3, h = Math.hypot(hx, hy, hz);
    if ((k >= 1 || a.y > 1) && h >= 1) break;
    side.set(0, 0, 0);
    if (k < 1 && a.y <= 1) side.set(a.x || s * 0.01, 0, a.z).normalize().multiplyScalar(1 - k);
    if (h < 1) side.addScaledVector(mid.set(s * Math.abs(hx) + s * 0.3, hy, hz).normalize(), 1 - h);
    pole.addScaledVector(side.addScaledVector(d, -side.dot(d)), 3.5).normalize();
  }
}

/** Point on the arm with the elbow rounded off. */
function along(arm: ArmState, s: number, out: Vector3) {
  const r = 0.22;
  if (s <= 0.5 - r) return out.lerpVectors(arm.shoulder, arm.elbow, s * 2);
  if (s >= 0.5 + r) return out.lerpVectors(arm.elbow, arm.wrist, s * 2 - 1);
  const t = (s - 0.5 + r) / (2 * r);
  a.lerpVectors(arm.shoulder, arm.elbow, 1 - 2 * r);
  b.lerpVectors(arm.elbow, arm.wrist, 2 * r);
  return out.set(0, 0, 0).addScaledVector(a, (1 - t) * (1 - t)).addScaledVector(arm.elbow, 2 * t * (1 - t)).addScaledVector(b, t * t);
}

/** @param open 0..1 forces an open hand (the wave gesture) */
export function poseArm(arm: ArmState, bones: Bone[], open: number, dt: number) {
  prev.copy(arm.bind);
  q.identity();
  for (let i = 0; i < ARM_BONES; i++) {
    const s = ARM_S[i];
    along(arm, Math.min(1, s + 0.04), mid);
    along(arm, Math.max(0, s - 0.04), side);
    d.subVectors(mid, side).normalize();
    // Carry the frame from bone to bone, which avoids any twist building up.
    q.premultiply(step.setFromUnitVectors(prev, d));
    prev.copy(d);
    along(arm, s, arm.bones[i].position);
    arm.bones[i].quaternion.copy(q);
  }

  // Untracked hand: trails the forearm slightly and turns its palm the way a relaxed person would.
  arm.lag.lerp(d, damp(11, dt)).normalize();
  d.addScaledVector(side.subVectors(arm.lag, d), 0.45).normalize();
  const medial = clamp01(-d.x * arm.side);
  const up = smoothstep(-0.15, 0.65, d.y) * (1 - 0.85 * medial * (1 - smoothstep(0.5, 0.9, d.y)));
  palm.set(-arm.side * (1 - up), 0, up - (1.6 * medial + 0.8 * Math.max(0, -d.y)) * (1 - up));
  basis(d, palm, q);
  arm.rest.slerp(q, damp(16, dt));
  // Keep the fingers exactly on the forearm line even while the palm is still turning.
  side.set(0, 1, 0).applyQuaternion(arm.rest);
  arm.rest.premultiply(step.setFromUnitVectors(side, d));

  // Tracked hand: the performer's orientation, undelayed.
  basis(arm.handDir, arm.handPalm, q);
  arm.handBone.position.copy(arm.wrist);
  arm.handBone.quaternion.copy(arm.rest).slerp(q, arm.handWeight);
  poseFingers(bones, arm.firstFinger, arm.side, arm.fingers, arm.handWeight, open);
}

/** Orientation with +Y along the hand and +Z out of the palm. */
function basis(dir: Vector3, facing: Vector3, out: Quaternion) {
  a.copy(facing).addScaledVector(dir, -facing.dot(dir));
  if (a.lengthSq() < 1e-4) a.set(0, 0, 1).addScaledVector(dir, -dir.z);
  if (a.lengthSq() < 1e-4) a.set(0, 1, 0).addScaledVector(dir, -dir.y);
  a.normalize();
  b.crossVectors(dir, a);
  out.setFromRotationMatrix(m.makeBasis(b, dir, a));
}
