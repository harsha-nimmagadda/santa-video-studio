/** Turns performance frames, idle behaviour and gestures into bone and morph values. */
import { Euler, Matrix4, Quaternion, Vector3, type Object3D, type SkinnedMesh } from 'three';
import type { ArmPose, Blendshapes, HandPose, PerformanceFrame } from '../../core/types';
import { createArm, poseArm, separateHands, solveArm, targetArm, type ArmState, type BodySpaces } from './arms';
import { readFingers } from './hands';
import { clamp, clamp01, damp, kneeLimit, lerp, smoothstep, softLimit } from './math';
import { B, FOOT_X, HAT_BONES, SHOULDER, type Rig } from './rig';
import { MORPHS } from './shape';

const CHANNELS = [
  'jaw', 'close', 'smileL', 'smileR', 'pucker', 'funnel', 'stretch', 'puff', 'squintL', 'squintR',
  'blinkL', 'blinkR', 'wide', 'gazeX', 'gazeY', 'browIn', 'browDownL', 'browDownR', 'browOutL', 'browOutR',
  'pitch', 'yaw', 'roll', 'lean', 'turn',
] as const;
type Channel = (typeof CHANNELS)[number];
type Face = Record<Channel, number>;
const face = () => Object.fromEntries(CHANNELS.map((c) => [c, 0])) as Face;

const at = (x: number | undefined) => clamp01(x ?? 0);

/** The tracker already normalises blendshapes to a full 0..1, so this only combines and styles them. */
function readFrame(f: PerformanceFrame, o: Face) {
  const s: Blendshapes = f.blendshapes;
  o.jaw = clamp01(Math.pow(at(s.jawOpen), 0.9) + 0.12 * (at(s.mouthLowerDownLeft) + at(s.mouthLowerDownRight)));
  o.close = at(s.mouthClose);
  // A gentle resting smile: Santa should look kind while the performer concentrates.
  o.smileL = 0.3 + 0.75 * at(s.mouthSmileLeft) - 0.6 * at(s.mouthFrownLeft);
  o.smileR = 0.3 + 0.75 * at(s.mouthSmileRight) - 0.6 * at(s.mouthFrownRight);
  o.pucker = at(s.mouthPucker);
  o.funnel = at(s.mouthFunnel);
  o.stretch = Math.max(at(s.mouthStretchLeft), at(s.mouthStretchRight));
  o.puff = at(s.cheekPuff);
  o.squintL = Math.max(at(s.eyeSquintLeft), at(s.cheekSquintLeft));
  o.squintR = Math.max(at(s.eyeSquintRight), at(s.cheekSquintRight));
  o.gazeX = (at(s.eyeLookOutLeft) - at(s.eyeLookInLeft) + at(s.eyeLookInRight) - at(s.eyeLookOutRight)) * 0.5;
  o.gazeY = (at(s.eyeLookUpLeft) + at(s.eyeLookUpRight) - at(s.eyeLookDownLeft) - at(s.eyeLookDownRight)) * 0.5;
  o.blinkL = at(s.eyeBlinkLeft);
  o.blinkR = at(s.eyeBlinkRight);
  o.wide = Math.max(at(s.eyeWideLeft), at(s.eyeWideRight));
  o.browIn = at(s.browInnerUp);
  o.browDownL = at(s.browDownLeft);
  o.browDownR = at(s.browDownRight);
  o.browOutL = at(s.browOuterUpLeft);
  o.browOutR = at(s.browOuterUpRight);
  // One-to-one through the normal range, easing only near the limits.
  o.pitch = kneeLimit(f.head.pitch, 0.7);
  o.yaw = kneeLimit(f.head.yaw, 1.2);
  o.roll = kneeLimit(f.head.roll, 0.65);
  o.lean = kneeLimit(f.torsoRoll, 0.45);
  o.turn = kneeLimit(at(f.body?.confidence) * (f.body?.yaw ?? 0), 0.95);
}

/** Second-order follower: lags, overshoots and settles. */
class Spring {
  x = 0; v = 0;
  constructor(private readonly k: number, private readonly c: number) {}
  step(target: number, dt: number) {
    const h = dt / 3;
    for (let i = 0; i < 3; i++) { this.v += ((target - this.x) * this.k - this.v * this.c) * h; this.x += this.v * h; }
    return this.x;
  }
}

const axis = new Vector3();
/** Rotates unit vector `from` towards `to` along the arc between them; opposite directions pass through the front. */
function turnTo(from: Vector3, to: Vector3, k: number) {
  if (k <= 0) return;
  if (k >= 1) { from.copy(to); return; }
  axis.crossVectors(from, to);
  const cos = from.dot(to);
  if (cos < -0.98) axis.set(from.y, -from.x, 0); // turns `from` through +Z
  if (axis.lengthSq() > 1e-10) from.applyAxisAngle(axis.normalize(), Math.acos(clamp(cos, -1, 1)) * k);
}
/** Fades tracking in over 0.2 s and out over 0.45 s. */
const approach = (x: number, goal: number, dt: number) => (goal > x ? Math.min(goal, x + dt / 0.2) : Math.max(goal, x - dt / 0.45));

const DURATION = { wave: 3, laugh: 3.1 } as const;
type Gesture = keyof typeof DURATION;

export class Animator {
  private readonly idle = face();
  private readonly live = face();
  private readonly now = face();
  /** `now` with any gesture on top. */
  private readonly out = face();
  private readonly left: ArmState;
  private readonly right: ArmState;
  private track = 0;
  private bodyTrack = 0;
  /** Hand visibility for left and right, before gestures take over. */
  private readonly armRaw = [0, 0];
  private readonly handRaw = [0, 0];
  private readonly at = { x: 0, y: 0, scale: 1, lastX: 0, lastY: 0, vx: 0, vy: 0 };
  private readonly feet = [{ x: FOOT_X, from: FOOT_X, t: 1 }, { x: -FOOT_X, from: -FOOT_X, t: 1 }];
  private readonly sway = new Spring(70, 10);
  private gesture: Gesture | null = null;
  private gestureTime = 0;
  /** Blend weights outlive a gesture so replacing one never pops. */
  private readonly weight = { wave: 0, laugh: 0 };
  private blinkAt = 1.5;
  private blinkPhase = 1;
  private glanceAt = 2;
  private glanceX = 0;
  private glanceY = 0;
  private gx = 0;
  private gy = 0;
  private time = 0;
  private readonly hat = { p: new Spring(95, 7), y: new Spring(95, 7), r: new Spring(95, 7) };
  private readonly pom = { p: new Spring(150, 7), y: new Spring(150, 7), r: new Spring(150, 7) };
  private readonly beard = { p: new Spring(170, 17), y: new Spring(170, 17), r: new Spring(170, 17) };
  private readonly belly = new Spring(210, 9);
  private readonly dir = new Vector3();
  private readonly torso = new Quaternion();
  private readonly euler = new Euler();
  private readonly spaces: BodySpaces = { chest: new Matrix4(), chestInv: new Matrix4(), head: new Matrix4(), headInv: new Matrix4() };
  private readonly m = new Matrix4();
  private readonly morphs: number[] = MORPHS.map(() => 0);

  constructor(private readonly rig: Rig, private readonly morphMeshes: SkinnedMesh[]) {
    this.left = createArm(rig, 1);
    this.right = createArm(rig, -1);
    for (const n of Object.keys(B)) rig.bones[B[n]].rotation.order = 'YXZ';
  }

  play(g: Gesture) { this.gesture = g; this.gestureTime = 0; }

  update(frame: PerformanceFrame | null, dtRaw: number, elapsed: number) {
    const dt = clamp(dtRaw, 0.0001, 0.05);
    this.time += dt;
    const { idle, live, now } = this;
    this.updateIdle(dt, elapsed);
    if (frame) readFrame(frame, live);
    // Tracked values pass straight through. Only the switch between idle and tracked is eased.
    this.track += ((frame ? clamp01(frame.faceConfidence) : 0) - this.track) * damp(9, dt);
    this.bodyTrack += ((frame ? Math.max(clamp01(frame.faceConfidence), at(frame.body?.confidence)) : 0) - this.bodyTrack) * damp(9, dt);
    const w = smoothstep(0, 0.97, this.track), wb = smoothstep(0, 0.97, this.bodyTrack);
    for (let i = 0; i < CHANNELS.length; i++) {
      const c = CHANNELS[i];
      now[c] = lerp(idle[c], live[c], c === 'lean' || c === 'turn' ? wb : w);
    }
    for (let i = 0; i < CHANNELS.length; i++) this.out[CHANNELS[i]!] = now[CHANNELS[i]!];
    this.stepGesture(dt);
    this.follow(dt);
    this.poseTorso(elapsed, dt);
    this.poseHead(dt);
    this.poseFace();
    this.poseArms(frame, elapsed, dt);
  }

  private updateIdle(dt: number, t: number) {
    const o = this.idle;
    this.blinkPhase += dt / 0.24;
    if (this.time > this.blinkAt) {
      this.blinkPhase = 0;
      this.blinkAt = this.time + (Math.random() < 0.18 ? 0.34 : 2.2 + Math.random() * 3);
    }
    const p = this.blinkPhase;
    o.blinkL = o.blinkR = p < 1 ? smoothstep(0, 0.32, p) * (1 - smoothstep(0.45, 1, p)) : 0;
    if (this.time > this.glanceAt) {
      const away = this.glanceX === 0 && Math.random() < 0.6;
      this.glanceX = away ? (Math.random() - 0.5) * 1.3 : 0;
      this.glanceY = away ? (Math.random() - 0.4) * 0.5 : 0;
      this.glanceAt = this.time + (away ? 0.8 + Math.random() : 2.5 + Math.random() * 2.5);
    }
    this.gx += (this.glanceX - this.gx) * damp(16, dt);
    this.gy += (this.glanceY - this.gy) * damp(16, dt);
    o.gazeX = this.gx; o.gazeY = this.gy;
    const smile = 0.42 + 0.1 * Math.sin(t * 0.37);
    o.smileL = smile; o.smileR = smile;
    o.squintL = o.squintR = 0.12;
    o.browIn = 0.12 + 0.12 * Math.max(0, Math.sin(t * 0.53));
    o.browOutL = o.browOutR = 0.1;
    // Slow drifting head with a delayed look towards each glance.
    o.yaw += (this.glanceX * 0.22 + 0.05 * Math.sin(t * 0.61) - o.yaw) * damp(3, dt);
    o.pitch += (-this.glanceY * 0.15 + 0.03 * Math.sin(t * 0.83 + 1) - o.pitch) * damp(3, dt);
    o.roll = 0.045 * Math.sin(t * 0.47 + 0.5) + o.yaw * 0.12;
    o.lean = 0.018 * Math.sin(t * 0.55);
    o.turn = o.yaw * 0.16;
  }

  /** Overlay the gesture on this frame's face channels. */
  private stepGesture(dt: number) {
    const { weight } = this;
    this.gestureTime += dt;
    if (this.gesture && this.gestureTime > DURATION[this.gesture] - 0.35) this.gesture = null;
    weight.wave += ((this.gesture === 'wave' ? 1 : 0) - weight.wave) * damp(7, dt);
    weight.laugh += ((this.gesture === 'laugh' ? 1 : 0) - weight.laugh) * damp(8, dt);
    const t = this.gestureTime, a = weight.wave, b = weight.laugh, ho = this.ho();
    this.mix('smileL', 0.95, a * 0.8); this.mix('smileR', 0.95, a * 0.8);
    this.mix('browOutL', 0.8, a * 0.7); this.mix('browOutR', 0.8, a * 0.7);
    this.mix('roll', -0.1 + 0.05 * Math.sin(t * 7), a * 0.6);
    this.mix('jaw', 0.18 + 0.62 * ho, b); this.mix('close', 0, b); this.mix('funnel', 0.3 * ho, b); this.mix('pucker', 0, b);
    this.mix('smileL', 0.85, b); this.mix('smileR', 0.85, b); this.mix('squintL', 1, b); this.mix('squintR', 1, b);
    this.mix('blinkL', 0.95, b); this.mix('blinkR', 0.95, b); this.mix('wide', 0, b);
    this.mix('browOutL', 0.7, b); this.mix('browOutR', 0.7, b); this.mix('browIn', 0.5, b);
    this.mix('pitch', -0.17 + 0.09 * ho, b); this.mix('yaw', this.out.yaw * 0.5, b); this.mix('roll', 0.05 * Math.sin(t * 5), b * 0.7);
  }

  private mix(c: Channel, to: number, w: number) { this.out[c] = lerp(this.out[c], to, w); }

  /** One "ho" every 0.42 s, 0..1. */
  private ho() { return Math.pow(0.5 - 0.5 * Math.cos((this.gestureTime / 0.42) * Math.PI * 2), 1.3); }

  private place3(i: number, x: number, y: number, z: number) {
    const r = this.rig.rest[i]!;
    this.rig.bones[i]!.position.set(r.x + x, r.y + y, r.z + z);
  }
  private turn(i: number, x: number, y: number, z: number) { this.rig.bones[i]!.rotation.set(x, y, z); }

  private poseTorso(t: number, dt: number) {
    const o = this.out, laugh = this.weight.laugh, tilt = this.sway.x;
    const breath = Math.sin(t * 1.75), sway = Math.sin(t * 0.55) * (1 - this.track);
    const shake = laugh * (this.ho() - 0.4);
    // The hips lead a sideways move while chest and head stay exactly where the performer is;
    // they also slide against a lean, for balance.
    this.place3(B.hips, 0.008 * sway + o.lean * 0.06 + tilt * 0.6, 0.002 * breath + 0.006 * shake, 0);
    this.turn(B.hips, 0, o.turn * 0.18, tilt - o.lean * 0.12);
    this.turn(B.spine, -0.05 * laugh + 0.006 * breath, o.turn * 0.36, o.lean * 0.6);
    this.place3(B.chest, 0, 0.004 * breath + 0.012 * shake, 0);
    this.turn(B.chest, -0.012 * breath - 0.03 * laugh, o.turn * 0.46, o.lean * 0.52);
    const b = this.belly.step(0.3 * breath + 5 * shake, dt);
    this.place3(B.belly, o.lean * 0.03, 0.0045 * b, 0.0042 * b);
  }

  private poseHead(dt: number) {
    const o = this.out;
    // The torso already contributes its own turn and lean; the rest is shared by neck and head.
    const yaw = o.yaw - o.turn, roll = o.roll - o.lean - this.sway.x, pitch = o.pitch + 0.08 * this.weight.laugh;
    const fwd = Math.max(0, o.pitch);
    this.turn(B.neck, pitch * 0.35, yaw * 0.35, roll * 0.4);
    this.place3(B.neck, 0, 0.012 * fwd, 0.03 * fwd);
    this.turn(B.head, pitch * 0.65, yaw * 0.65, roll * 0.6);

    // Followers chase the head's angles; the difference is the visible lag.
    const { hat, pom, beard } = this;
    // The tip may fly outwards but not swing in through the head.
    const hp = clamp(hat.p.step(o.pitch, dt) - o.pitch, -0.5, 0.5) - o.pitch * 0.25;
    const hy = clamp(hat.y.step(o.yaw, dt) - o.yaw, -0.5, 0.5);
    const hr = clamp(hat.r.step(o.roll, dt) - o.roll, -0.16, 0.45) - o.roll * 0.3;
    const bounce = -0.12 * this.weight.laugh * (this.ho() - 0.4);
    for (let i = 0; i < HAT_BONES; i++) {
      const k = 0.1 + 0.07 * i;
      this.turn(B.hat0 + i, hp * k, hy * k, (hr + bounce) * k);
    }
    const pp = clamp(pom.p.step(hat.p.x, dt) - o.pitch, -0.8, 0.8), pr = clamp(pom.r.step(hat.r.x, dt) - o.roll, -0.25, 0.7);
    this.turn(B.pompom, pp * 0.9, 0, pr * 0.9 + bounce * 2);

    const by = clamp(beard.y.step(o.yaw, dt) - o.yaw, -0.4, 0.4), bp = clamp(beard.p.step(o.pitch, dt) - o.pitch, -0.4, 0.4);
    const br = clamp(beard.r.step(o.roll, dt) - o.roll, -0.4, 0.4);
    // Rest on the chest when looking down; stay partly with the body when turning.
    this.turn(B.beard, bp * 0.5 - o.pitch * (o.pitch > 0 ? 0.75 : 0.45), by * 0.5 - (o.yaw - o.turn) * 0.35, br * 0.5 - (o.roll - o.lean) * 0.4);
    this.place3(B.beard, 0, 0.05 * fwd, 0.05 * fwd);
  }

  private poseFace() {
    const o = this.out, m = this.morphs;
    const open = Math.max(0, o.jaw - o.close);
    m[0] = open;
    m[1] = o.jaw;
    // Pursed lips and a wide smile cancel, and a big open mouth keeps some of its smile.
    const calm = 1 - 0.6 * Math.max(o.pucker, o.funnel);
    m[2] = o.smileL * (o.smileL > 0 ? calm : 1);
    m[3] = o.smileR * (o.smileR > 0 ? calm : 1);
    m[4] = o.pucker * (1 - 0.35 * open);
    m[5] = o.funnel;
    m[6] = o.stretch * calm;
    m[7] = o.puff;
    m[8] = o.squintL;
    m[9] = o.squintR;
    for (const mesh of this.morphMeshes) for (let i = 0; i < m.length; i++) mesh.morphTargetInfluences![i] = m[i]!;

    const gx = softLimit(o.gazeX * 0.62, 0.42), gy = softLimit(o.gazeY * 0.5, 0.3);
    this.turn(B.eyeL, -gy, gx - 0.025, 0);
    this.turn(B.eyeR, -gy, gx + 0.025, 0);
    this.lids(B.lidUL, B.lidDL, o.blinkL, Math.max(o.squintL * 0.9, o.smileL * 0.45), o.wide, gy);
    this.lids(B.lidUR, B.lidDR, o.blinkR, Math.max(o.squintR * 0.9, o.smileR * 0.45), o.wide, gy);
    this.brow(B.browL, 1, o.browDownL, o.browOutL);
    this.brow(B.browR, -1, o.browDownR, o.browOutR);
  }

  /** Lid edges as elevations over the eyeball; they meet higher when smiling, giving happy crescents. */
  private lids(upper: number, lower: number, blink: number, squint: number, wide: number, gazeY: number) {
    const meet = -0.22 + 0.5 * squint;
    // Relaxed lids clear the whole iris. A squint comes mostly from below, pushed up by the cheeks, so it reads as happy.
    const top = 0.8 - 0.26 * squint * squint + 0.2 * wide + 0.55 * gazeY;
    const bottom = -0.64 + 0.3 * squint + 0.42 * squint * squint - 0.06 * wide + 0.25 * gazeY;
    this.turn(upper, -lerp(top, meet, blink), 0, 0);
    this.turn(lower, -lerp(bottom, meet - 0.09, blink), 0, 0);
  }

  private brow(bone: number, side: number, down: number, out: number) {
    const inner = this.out.browIn;
    const up = 0.55 * inner + 0.6 * out - 0.75 * down;
    this.place3(bone, -side * 0.006 * down, 0.006 + 0.02 * up, -0.004 * Math.max(0, up) + 0.004 * down);
    // Positive tilt raises the outer end.
    this.turn(bone, 0, 0, side * (0.2 * out - 0.2 * inner + 0.24 * down));
  }

  private updateSpaces() {
    // Where the leaning, turning, breathing body carries the shoulders and the head.
    const { bones, bind } = this.rig, { chest, chestInv, head, headInv } = this.spaces;
    chest.identity();
    for (let i = B.hips; i <= B.chest; i++) { bones[i].updateMatrix(); chest.multiply(bones[i].matrix); }
    head.copy(chest);
    for (let i = B.neck; i <= B.head; i++) { bones[i].updateMatrix(); head.multiply(bones[i].matrix); }
    // Bone matrices map bone-local points; shift them to take bind-pose positions.
    chest.multiply(this.m.makeTranslation(-bind.chest.x, -bind.chest.y, -bind.chest.z));
    head.multiply(this.m.makeTranslation(-bind.head.x, -bind.head.y, -bind.head.z));
    chestInv.copy(chest).invert();
    headInv.copy(head).invert();
  }

  private poseArms(frame: PerformanceFrame | null, t: number, dt: number) {
    this.updateSpaces();
    // The performer's own torso turn and lean, so arm directions can be read relative to their body.
    this.torso.setFromEuler(this.euler.set(0, this.live.turn, this.live.lean, 'YXZ')).invert();
    this.readArm(this.left, frame?.arms.left, frame?.hands?.left, dt);
    this.readArm(this.right, frame?.arms.right, frame?.hands?.right, dt);
    this.blendArm(this.left, t);
    this.blendArm(this.right, t);
    targetArm(this.left, this.spaces);
    targetArm(this.right, this.spaces);
    separateHands(this.left, this.right);
    solveArm(this.left, this.spaces);
    solveArm(this.right, this.spaces);
    poseArm(this.left, this.rig.bones, 0, dt);
    poseArm(this.right, this.rig.bones, this.weight.wave, dt);
  }

  /** Tracked values are used as they come: the tracker has already smoothed them. Only the weights ease. */
  private readArm(arm: ArmState, pose: ArmPose | undefined, hand: HandPose | undefined, dt: number) {
    const gesture = Math.max(this.weight.laugh, arm.side < 0 ? this.weight.wave : 0), i = arm.side > 0 ? 0 : 1;
    const seen = pose ? smoothstep(0.1, 0.55, pose.confidence) : 0;
    if (pose && seen > 0) {
      arm.heldUpper.fromArray(pose.upper).applyQuaternion(this.torso);
      arm.heldFore.fromArray(pose.fore).applyQuaternion(this.torso);
    }
    this.armRaw[i] = approach(this.armRaw[i], seen, dt);
    arm.armWeight = smoothstep(0, 1, this.armRaw[i]);
    const handSeen = hand ? smoothstep(0.1, 0.55, hand.confidence) : 0;
    if (hand && handSeen > 0) {
      arm.handDir.fromArray(hand.direction);
      arm.handPalm.fromArray(hand.palm);
      readFingers(hand, arm.fingers);
    }
    this.handRaw[i] = approach(this.handRaw[i], handSeen, dt);
    arm.handWeight = smoothstep(0, 1, this.handRaw[i]) * (1 - gesture);
  }

  private blendArm(arm: ArmState, t: number) {
    const s = arm.side, swing = Math.sin(t * 0.55 + s) * 0.04, { wave, laugh } = this.weight, dir = this.dir;
    arm.upper.set(s * (0.5 + swing * 0.5), -0.84, 0.05 + swing).normalize();
    turnTo(arm.upper, arm.heldUpper, arm.armWeight);
    if (s < 0) arm.upper.lerp(dir.set(-0.8, 0.02, 0.3).normalize(), wave);
    arm.upper.lerp(dir.set(s * 0.42, -0.82, 0.2).normalize(), laugh).normalize();

    arm.fore.set(s * 0.12, -0.9, 0.36 + swing).normalize();
    turnTo(arm.fore, arm.heldFore, arm.armWeight);
    if (s < 0) arm.fore.lerp(dir.set(-0.12 + 0.48 * Math.sin(this.gestureTime * 8.5), 0.95, 0.2).normalize(), wave);
    arm.fore.lerp(dir.set(-s * 0.62, -0.22 + 0.12 * this.ho(), 0.62).normalize(), laugh).normalize();

    // Raising an arm lifts and tucks the shoulder, as a collarbone would.
    const lift = clamp01(arm.upper.y * 0.6 + 0.35);
    arm.shoulderBind.set(s * (SHOULDER.x - 0.012 * lift), SHOULDER.y + 0.03 * lift, SHOULDER.z + 0.03 * Math.max(0, arm.upper.z));
  }

  /** Called by the stage. The position itself is exact; only secondary motion reacts to it. */
  place(root: Object3D, x: number, y: number, scale: number) {
    root.position.set(x, y, 0);
    root.scale.setScalar(scale);
    this.at.x = x; this.at.y = y; this.at.scale = scale;
  }

  /** Weight shift, stepping feet and trailing cloth from sideways and vertical movement. */
  private follow(dt: number) {
    const { at, feet } = this;
    const k = damp(14, dt), vx = clamp((at.x - at.lastX) / dt, -4, 4) / at.scale, vy = clamp((at.y - at.lastY) / dt, -4, 4) / at.scale;
    at.lastX = at.x; at.lastY = at.y;
    const ax = ((vx - at.vx) * k) / dt, ay = ((vy - at.vy) * k) / dt;
    at.vx += (vx - at.vx) * k;
    at.vy += (vy - at.vy) * k;
    this.sway.step(clamp(at.vx * 0.055, -0.06, 0.06), dt);
    this.hat.r.v += ax * dt * 4.5; this.pom.r.v += ax * dt * 5; this.beard.r.v += ax * dt * 4;
    this.hat.p.v -= ay * dt * 3; this.belly.v -= ay * dt * 10;

    // Feet stay planted on the floor and take quick alternating steps to catch up.
    for (let i = 0; i < 2; i++) {
      const foot = feet[i], other = feet[1 - i], side = i ? -1 : 1, home = at.x + side * FOOT_X * at.scale;
      const limit = 0.11 * at.scale;
      if (foot.t >= 1) {
        const miss = Math.abs(foot.x - home);
        if (miss > 0.035 * at.scale && (other.t > 0.55 || miss > limit) && miss >= Math.abs(other.x - (at.x - side * FOOT_X * at.scale)) - 0.02) { foot.t = 0; foot.from = foot.x; }
      }
      if (foot.t < 1) {
        foot.t = Math.min(1, foot.t + dt / 0.2);
        foot.x = lerp(foot.from, home + at.vx * 0.05 * at.scale * (1 - foot.t), smoothstep(0, 1, foot.t));
      }
      foot.x = clamp(foot.x, home - limit, home + limit);
      const lift = Math.sin(Math.PI * foot.t) * 0.035;
      this.place3(i ? B.footR : B.footL, (foot.x - home) / at.scale, foot.t < 1 ? lift : 0, 0);
      this.turn(i ? B.footR : B.footL, foot.t < 1 ? lift * 3 : 0, 0, 0);
    }
  }
}
