import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../core/types';
import type { FaceData, HandData, PoseData } from './detectors';
import { conditionFingers, cross, handPose, mapFingers, mirrorHand, scale, type FingerName, type Side } from './hands';
import { normalize } from './math';
import { configFor } from './tracker';
import { boneDepth, PerformerSolver, type Point } from './solver';

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const same = (a: Vec3, b: Vec3, digits = 5) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], digits));

/**
 * Builds the 21 joints of a hand from the anatomy, independently of the code under test.
 * `thumbward` is written out by hand for each case, so a wrong palm sign cannot cancel out.
 */
function hand(
  up: Vec3, palm: Vec3, thumbward: Vec3,
  bend: Partial<Record<FingerName, { base: number; curl: number; spread?: number }>>,
): Vec3[] {
  const at = (u: number, t: number, p: number): Vec3 =>
    add(add(scale(up, u), scale(thumbward, t)), scale(palm, p));
  const p: Vec3[] = [at(0, 0, 0)];
  const finger = (start: Vec3, name: FingerName, away: number, lengths: number[]) => {
    const { base, curl, spread = 0 } = bend[name] ?? { base: 0, curl: 0 };
    const angles = [base, base + curl / 2, base + curl];
    const joints = [start];
    lengths.forEach((length, i) => {
      const c = Math.cos(angles[i]) * length;
      joints.push(add(joints[i], at(c * Math.cos(spread), c * Math.sin(spread) * away, Math.sin(angles[i]) * length)));
    });
    return joints;
  };
  // Thumb: metacarpal, then two bones rising at 45 degrees unless folded across the palm.
  const cmc = at(0.02, 0.025, 0);
  const mcp = at(0.05, 0.045, 0);
  const thumb = bend.thumb;
  const [ip, tip] = thumb
    ? [add(mcp, at(0.01, -0.02, 0.02)), add(mcp, at(0.01, -0.045, 0.025))]
    : [add(mcp, at(0.022, 0.022, 0)), add(mcp, at(0.04, 0.04, 0))];
  p.push(cmc, mcp, ip, tip);
  p.push(...finger(at(0.09, 0.025, 0), 'index', 1, [0.04, 0.025, 0.02]));
  p.push(...finger(at(0.095, 0, 0), 'middle', 1, [0.045, 0.028, 0.02]));
  p.push(...finger(at(0.09, -0.02, 0), 'ring', -1, [0.04, 0.026, 0.02]));
  p.push(...finger(at(0.08, -0.04, 0), 'pinky', -1, [0.03, 0.02, 0.018]));
  return p;
}
const FOLD = { base: 1.3, curl: 2.4 };
const FIST = { thumb: FOLD, index: FOLD, middle: FOLD, ring: FOLD, pinky: FOLD };
const UP: Vec3 = [0, 1, 0];
const CAMERA: Vec3 = [0, 0, 1];
/** Hand raised, palm to the camera: the thumb is towards the performer's midline. */
const raised = { left: [-1, 0, 0] as Vec3, right: [1, 0, 0] as Vec3 };

describe('hand pose', () => {
  for (const side of ['left', 'right'] as Side[]) {
    it(`${side}: open hand facing the camera`, () => {
      const pose = handPose(hand(UP, CAMERA, raised[side], { index: { base: 0, curl: 0, spread: 0.2 } }), side);
      same(pose.direction, UP);
      same(pose.palm, CAMERA);
      for (const name of ['index', 'middle', 'ring', 'pinky'] as const) {
        expect(pose.fingers[name].base).toBeCloseTo(0, 1);
        expect(pose.fingers[name].curl).toBeCloseTo(0, 5);
      }
      expect(pose.fingers.index.spread).toBeCloseTo(0.2, 2);
      expect(pose.fingers.thumb.spread).toBeGreaterThan(0.6);
      expect(pose.fingers.thumb.curl).toBeLessThan(0.4);
    });

    it(`${side}: back of the hand facing the camera`, () => {
      const away = scale(raised[side], -1);
      same(handPose(hand(UP, [0, 0, -1], away, {}), side).palm, [0, 0, -1]);
    });

    it(`${side}: fist, point and thumbs-up differ only in the right fingers`, () => {
      const fist = handPose(hand(UP, CAMERA, raised[side], FIST), side).fingers;
      expect(fist.index.base).toBeCloseTo(1.3, 1);
      expect(fist.index.curl).toBeCloseTo(2.4, 1);
      expect(fist.thumb.spread).toBeLessThan(0);
      expect(fist.thumb.base).toBeGreaterThan(0.4);

      const point = handPose(hand(UP, CAMERA, raised[side], { ...FIST, index: { base: 0, curl: 0 } }), side).fingers;
      expect(point.index.curl).toBeLessThan(0.1);
      expect(point.middle.curl).toBeGreaterThan(2);

      const { thumb: _, ...folded } = FIST;
      const forward: Vec3 = [0, 0, 1];
      const inward: Vec3 = side === 'left' ? [-1, 0, 0] : [1, 0, 0];
      const pose = handPose(hand(forward, inward, UP, folded), side);
      same(pose.palm, inward);
      expect(pose.fingers.thumb.spread).toBeGreaterThan(0.6);
      expect(pose.fingers.ring.curl).toBeGreaterThan(2);
    });

    it(`${side}: pinch bends index and thumb towards each other, others stay straight`, () => {
      const f = handPose(hand(UP, CAMERA, raised[side], { thumb: FOLD, index: { base: 0.8, curl: 1 } }), side).fingers;
      expect(f.index.base).toBeCloseTo(0.8, 1);
      expect(f.index.curl).toBeCloseTo(1, 1);
      expect(f.thumb.base).toBeGreaterThan(0.3);
      expect(f.pinky.curl).toBeLessThan(0.1);
    });
  }

  it('conditioning straightens nearly straight fingers and keeps a fist closed', () => {
    const at = (curl: number) => conditionFingers(mapFingers(() => ({ base: 0, curl, spread: 0 }))).index.curl;
    expect(at(0.5)).toBe(0);
    expect(at(0.75)).toBeLessThan(0.35);
    expect(at(3)).toBeCloseTo(3);
  });

  it('a bent-back finger has a negative base', () => {
    const f = handPose(hand(UP, CAMERA, raised.left, { index: { base: -0.25, curl: 0 } }), 'left').fingers;
    expect(f.index.base).toBeCloseTo(-0.25, 1);
  });

  it('mirroring a left hand equals solving the reflected points as a right hand', () => {
    const p = hand(normalize([0.3, 0.9, 0.2], UP), normalize(cross([0.3, 0.9, 0.2], [0, 0.2, -0.9]), CAMERA),
      normalize([0, 0.2, -0.9], UP), { index: { base: 0.4, curl: 0.9, spread: 0.1 }, ring: FOLD });
    const reflected = handPose(p.map(([x, y, z]): Vec3 => [-x, y, z]), 'right');
    const mirrored = mirrorHand(handPose(p, 'left'));
    same(reflected.direction, mirrored.direction);
    same(reflected.palm, mirrored.palm);
    mapFingers((n) => {
      expect(reflected.fingers[n].base).toBeCloseTo(mirrored.fingers[n].base, 5);
      expect(reflected.fingers[n].spread).toBeCloseTo(mirrored.fingers[n].spread, 5);
      return reflected.fingers[n];
    });
  });
});

/** Picture 16:9; positions in picture heights from the centre, +Y up. */
const ASPECT = 16 / 9;
const image = (x: number, y: number, visibility = 1): Point => ({ x: x / ASPECT + 0.5, y: 0.5 - y, z: 0, visibility });
/** Performer at 1 metre = `m` heights, facing the camera, right forearm raised out to the side. */
function person({ cx = 0, cy = 0, m = 1, yaw = 0, wristOut = false, depth = 0 } = {}): PoseData {
  const joints: Record<number, Vec3> = {
    11: [0.175, 0, 0], 13: [0.175, -0.28, 0], 15: [0.175, -0.53, 0],
    12: [-0.175, 0, 0], 14: [-0.455, 0, 0], 16: [-0.455, 0.25, depth],
  };
  const img: Point[] = Array.from({ length: 33 }, () => image(0, 0));
  const world: Point[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }));
  for (const [i, [x, y, z]] of Object.entries(joints)) {
    const rx = x * Math.cos(yaw) + z * Math.sin(yaw);
    const rz = -x * Math.sin(yaw) + z * Math.cos(yaw);
    img[+i] = image(cx + rx * m, cy + y * m);
    world[+i] = { x: rx, y: -y, z: -rz, visibility: 1 };
  }
  if (wristOut) img[16] = { ...img[16], y: -0.3, visibility: 0.1 };
  return { image: img, world };
}
/** Face matrix whose origin is 20cm above the shoulders. */
function face({ cx = 0, cy = 0, m = 1 } = {}): FaceData {
  const away = 81.6 / m;
  const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, (cx * away) / 0.816, ((cy + 0.2 * m) * away) / 0.816, -away, 1];
  return { matrix, shapes: [] };
}
function solve(solver: PerformerSolver, t: number, p: Parameters<typeof person>[0] & object, withFace = true) {
  solver.solveFace(withFace ? face(p) : null, t);
  return solver.solveBody(person(p), ASPECT, t);
}

describe('arms', () => {
  it('the performer\'s right arm drives the character\'s right, or left when mirrored', () => {
    const plain = solve(new PerformerSolver(false), 0, {}).arms;
    same(plain.right.upper!, [-1, 0, 0], 1);
    same(plain.right.fore!, [0, 1, 0], 1);
    same(plain.left.upper!, [0, -1, 0], 1);
    const mirrored = solve(new PerformerSolver(true), 0, {}).arms;
    same(mirrored.left.upper!, [1, 0, 0], 1);
    same(mirrored.left.fore!, [0, 1, 0], 1);
  });

  it('bounds the depth guess by the bone length', () => {
    expect(boneDepth(1, 0.6, 0.95)).toBeCloseTo(0.8);
    expect(boneDepth(1, 0.6, -0.95)).toBeCloseTo(-0.8);
    expect(boneDepth(1, 0.6, 0.1)).toBeCloseTo(0.1);
    expect(boneDepth(1, 1.05, 0.9)).toBe(0);
    // Drawn full length, so it cannot also be reaching forward, whatever the model says.
    const lying = solve(new PerformerSolver(false), 0, { depth: 0.4 }).arms.right.fore!;
    expect(lying[2]).toBeLessThan(0.15);
    expect(lying[1]).toBeGreaterThan(0.95);
  });

  it('reports a lost wrist as unknown and keeps the upper arm', () => {
    const { right } = solve(new PerformerSolver(false), 0, { wristOut: true }).arms;
    expect(right.fore).toBeNull();
    expect(right.upper).not.toBeNull();
  });
});

describe('body placement', () => {
  const settle = (solver: PerformerSolver, p = {}) => {
    for (let i = 0; i < 30; i++) solve(solver, i * 40, p);
  };

  it('x is the shoulder midpoint and flips when mirrored', () => {
    const p = { cx: 0.5 * ASPECT * 0.5 };
    expect(solve(new PerformerSolver(false), 0, p).placement!.x).toBeCloseTo(0.5, 3);
    expect(solve(new PerformerSolver(true), 0, p).placement!.x).toBeCloseTo(-0.5, 3);
  });

  it('scale and height are relative to neutral; coming closer is not rising', () => {
    const s = new PerformerSolver(false);
    settle(s, { cy: -0.1 });
    const near = solve(s, 1300, { cy: -0.13, m: 1.3 }).placement!;
    expect(near.scale).toBeCloseTo(1.3, 2);
    expect(near.y).toBeCloseTo(0, 2);
    const up = solve(s, 1340, { cy: 0.075 }).placement!;
    expect(up.y).toBeCloseTo(0.175 / 0.35, 2);
    s.calibrate();
    const reset = solve(s, 1380, { cy: 0.075, m: 1.3 }).placement!;
    expect([reset.y, reset.scale]).toEqual([0, 1]);
  });

  it('turning changes yaw but not scale', () => {
    for (const withFace of [true, false]) {
      const s = new PerformerSolver(false);
      settle(s);
      const left = solve(s, 2400, { yaw: 0.7 }, withFace).placement!;
      expect(left.yaw).toBeCloseTo(0.7, 1);
      expect(left.scale).toBeCloseTo(1, 1);
    }
    const mirrored = new PerformerSolver(true);
    settle(mirrored);
    expect(solve(mirrored, 1300, { yaw: 0.7 }).placement!.yaw).toBeCloseTo(-0.7, 1);
  });

  it('falls back to the face without a jump when the shoulders are cut off', () => {
    const s = new PerformerSolver(false);
    settle(s, { cx: 0.2 });
    const before = solve(s, 1300, { cx: 0.2 }).placement!;
    let last = before.x;
    for (let t = 1340; t < 2500; t += 40) {
      s.solveFace(face({ cx: 0.2 }), t);
      const cut = person({ cx: 0.2 });
      // The model invents shoulders it cannot see, well away from the true place.
      for (const i of [11, 12]) cut.image[i] = { ...cut.image[i], x: cut.image[i].x + 0.2, visibility: 0.02 };
      const { x } = s.solveBody(cut, ASPECT, t).placement!;
      expect(Math.abs(x - last)).toBeLessThan(0.1);
      last = x;
    }
    expect(last).toBeCloseTo(before.x, 1);
    s.solveFace(face({ cx: 0.2 }), 2540);
    expect(s.solveBody(null, ASPECT, 2540).placement!.x).toBeCloseTo(before.x, 1);
  });

  it('knows nothing when neither is visible', () => {
    expect(new PerformerSolver(false).solveBody(null, ASPECT, 0).placement).toBeNull();
  });
});

describe('torso roll', () => {
  it('is positive when leaning to the character\'s right, and flips when mirrored', () => {
    const lean = (mirror: boolean) => {
      const s = new PerformerSolver(mirror);
      s.solveFace(face(), 0);
      const p = person();
      p.image[11] = image(0.17, 0.05);
      p.image[12] = image(-0.17, -0.05);
      return s.solveBody(p, ASPECT, 0).torsoRoll!;
    };
    expect(lean(false)).toBeGreaterThan(0.2);
    expect(lean(true)).toBeCloseTo(-lean(false), 5);
  });
});

describe('assigning hands to arms', () => {
  const found = (x: number, y: number, label: 'Left' | 'Right', palm: Vec3 = CAMERA): HandData => ({
    label, score: 0.9,
    image: Array.from({ length: 21 }, () => image(x, y)),
    world: hand(UP, palm, raised[label === 'Left' ? 'left' : 'right'], {}).map(([a, b, c]) => ({ x: a, y: -b, z: -c })),
  });
  const RIGHT_WRIST = [-0.455, 0.25] as const;
  const LEFT_WRIST = [0.175, -0.53] as const;
  const withPose = (mirror = false) => {
    const s = new PerformerSolver(mirror);
    solve(s, 0, {});
    return s;
  };

  it('goes by the wrist, even against the label', () => {
    expect(Object.keys(withPose().solveHands([found(...RIGHT_WRIST, 'Left')], ASPECT, 10))).toEqual(['right']);
    expect(Object.keys(withPose(true).solveHands([found(...RIGHT_WRIST, 'Right')], ASPECT, 10))).toEqual(['left']);
  });

  it('handles two hands in either order, and the palm faces the camera in both mirror modes', () => {
    for (const mirror of [false, true]) {
      const hands = [found(...LEFT_WRIST, 'Left'), found(...RIGHT_WRIST, 'Right')];
      for (const order of [hands, hands.toReversed()]) {
        const out = withPose(mirror).solveHands(order, ASPECT, 10);
        expect(out.left!.palm[2]).toBeGreaterThan(0.9);
        expect(out.right!.palm[2]).toBeGreaterThan(0.9);
      }
    }
  });

  it('keeps crossed hands on their own arms', () => {
    const s = new PerformerSolver(false);
    s.solveFace(face(), 0);
    const p = person();
    p.image[15] = image(-0.15, -0.1);
    p.image[16] = image(0.15, -0.12);
    s.solveBody(p, ASPECT, 0);
    const out = s.solveHands([found(-0.15, -0.1, 'Left'), found(0.15, -0.12, 'Right')], ASPECT, 5);
    expect(Object.keys(out).sort()).toEqual(['left', 'right']);
    expect(out.left!.palm[2]).toBeGreaterThan(0.9);
  });

  it('uses the label without a pose, merges duplicates and ignores a bystander', () => {
    expect(Object.keys(new PerformerSolver(false).solveHands([found(0.3, 0, 'Right')], ASPECT, 0))).toEqual(['right']);
    expect(Object.keys(withPose().solveHands(
      [found(...RIGHT_WRIST, 'Right'), found(RIGHT_WRIST[0] + 0.01, RIGHT_WRIST[1], 'Left')], ASPECT, 10))).toEqual(['right']);
    expect(withPose().solveHands([found(0.8, 0.45, 'Left')], ASPECT, 10)).toEqual({});
  });
});


describe('configFor', () => {
  it('uses the CPU next to an integrated chip and the GPU on a graphics card', () => {
    expect(configFor('ANGLE (Intel, Mesa Intel(R) Iris(R) Xe Graphics (TGL GT2), OpenGL ES 3.2)', 8))
      .toMatchObject({ gpu: [], pose: 'lite', handLanes: 2 });
    expect(configFor('ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Ti Laptop GPU, D3D11)', 16))
      .toMatchObject({ gpu: ['face', 'pose', 'hands'], pose: 'full' });
    expect(configFor('Mali-G78', 8).gpu).toEqual([]);
  });
});
