import { describe, expect, it } from 'vitest';
import type { PerformanceFrame } from '../core/types';
import { conditionBlendshapes, mirrorName } from './blendshapes';
import { createDemoSource } from './demo';
import { Channel, Fader, OneEuro } from './filter';
import type { BodyPose } from './retarget';
import { PerformanceSmoother } from './smoother';

const raw = (scores: Record<string, number>) =>
  Object.entries(scores).map(([categoryName, score]) => ({ categoryName, score }));

describe('blendshapes', () => {
  it('swaps sides only when mirrored', () => {
    expect(mirrorName('eyeLookInLeft')).toBe('eyeLookInRight');
    expect(mirrorName('mouthRight')).toBe('mouthLeft');
    expect(mirrorName('jawOpen')).toBe('jawOpen');
    const wink = raw({ eyeBlinkLeft: 0.8, eyeBlinkRight: 0.05, mouthSmileLeft: 0.6, mouthSmileRight: 0 });
    const plain = conditionBlendshapes(wink, false);
    expect([plain.eyeBlinkLeft, plain.eyeBlinkRight]).toEqual([1, 0]);
    expect(plain.mouthSmileLeft).toBeGreaterThan(0.5);
    const mirrored = conditionBlendshapes(wink, true);
    expect([mirrored.eyeBlinkLeft, mirrored.eyeBlinkRight]).toEqual([0, 1]);
    expect(mirrored.mouthSmileRight).toBeGreaterThan(0.5);
    expect(mirrored.mouthSmileLeft).toBe(0);
  });

  it('removes resting bias, exaggerates speech, and stays in 0..1', () => {
    const rest = conditionBlendshapes(
      raw({ _neutral: 0.9, jawOpen: 0.02, eyeBlinkLeft: 0.2, eyeBlinkRight: 0.25, browInnerUp: 0.05 }), false);
    expect(rest).toEqual({ jawOpen: 0, eyeBlinkLeft: 0, eyeBlinkRight: 0, browInnerUp: 0 });
    expect(conditionBlendshapes(raw({ jawOpen: 0.4 }), false).jawOpen).toBeGreaterThan(0.6);
    expect(conditionBlendshapes(raw({ jawOpen: 1 }), false).jawOpen).toBe(1);
  });

  it('closes both eyes together on an uneven blink', () => {
    const b = conditionBlendshapes(raw({ eyeBlinkLeft: 0.7, eyeBlinkRight: 0.6 }), false);
    expect(b.eyeBlinkLeft).toBe(b.eyeBlinkRight);
    expect(b.eyeBlinkLeft).toBe(1);
  });
});

describe('filters', () => {
  it('One Euro removes jitter at rest but follows fast motion', () => {
    const f = new OneEuro({ minCutoff: 1, beta: 3 });
    let out = 0;
    let worst = 0;
    for (let i = 0; i < 60; i++) {
      out = f.filter(0.5 + (i % 2 ? 0.02 : -0.02), i * 40);
      if (i > 20) worst = Math.max(worst, Math.abs(out - 0.5));
    }
    expect(worst).toBeLessThan(0.008);
    for (let i = 60; i < 65; i++) out = f.filter(1.5, i * 40);
    expect(out).toBeGreaterThan(1.35);
  });

  it('Channel is continuous across irregular pushes', () => {
    const c = new Channel({ minCutoff: 100, beta: 0 });
    c.push(0, 0, 0);
    c.push(1, 40, 40);
    expect(c.at(40)).toBeCloseTo(0);
    const before = c.at(60);
    expect(before).toBeGreaterThan(0.4);
    c.push(0, 60, 40);
    expect(c.at(60)).toBeCloseTo(before);
  });

  it('Fader does not depend on frame rate', () => {
    const a = new Fader(200, 200);
    const b = new Fader(200, 200);
    for (let i = 0; i < 10; i++) a.step(1, 10);
    for (let i = 0; i < 5; i++) b.step(1, 20);
    expect(a.value).toBeCloseTo(b.value, 6);
  });
});

describe('PerformanceSmoother', () => {
  const face = (jawOpen: number, yaw = 0) => ({
    blendshapes: { jawOpen }, head: { pitch: 0, yaw, roll: 0 },
  });
  /** Detects at 25Hz, draws at 60Hz. */
  function run(s: PerformanceSmoother, from: number, to: number, detect: (t: number) => void) {
    const frames: PerformanceFrame[] = [];
    let next = from;
    for (let t = from; t < to; t += 1000 / 60) {
      while (next <= t) {
        detect(next);
        next += 40;
      }
      frames.push(s.sample(t));
    }
    return frames;
  }
  const biggestStep = (values: number[]) =>
    Math.max(...values.slice(1).map((v, i) => Math.abs(v - values[i])));

  it('moves on every drawn frame between detections', () => {
    const s = new PerformanceSmoother();
    const yaw = run(s, 0, 2000, (t) => s.pushFace(face(0, t / 2000), t)).map((f) => f.head.yaw);
    const steps = yaw.slice(60).map((v, i) => v - yaw[59 + i]);
    expect(Math.min(...steps)).toBeGreaterThan(0.002);
    expect(Math.max(...steps)).toBeLessThan(0.02);
  });

  it('opens the mouth within 100ms', () => {
    const s = new PerformanceSmoother();
    run(s, 0, 1000, (t) => s.pushFace(face(0), t));
    const jaw = run(s, 1000, 1100, (t) => s.pushFace(face(1), t)).map((f) => f.blendshapes.jawOpen!);
    expect(jaw.at(-1)).toBeGreaterThan(0.85);
  });

  it('ignores a single missed face, then fades without snapping', () => {
    const s = new PerformanceSmoother();
    const seen = run(s, 0, 1500, (t) => s.pushFace(t === 1000 ? null : face(0.5, 0.4), t));
    expect(seen.at(-1)!.faceConfidence).toBe(1);
    expect(seen[62].faceConfidence).toBe(1);
    const lost = run(s, 1500, 4000, (t) => s.pushFace(null, t));
    const confidence = lost.map((f) => f.faceConfidence);
    expect(biggestStep(confidence)).toBeLessThan(0.06);
    expect(confidence.at(-1)).toBe(0);
    expect(biggestStep(lost.map((f) => f.head.yaw))).toBeLessThan(0.02);
  });

  it('holds the last trusted arm direction while the arm fades', () => {
    const s = new PerformanceSmoother();
    const arm = (confidence: number, up: number) => ({
      confidence, upper: [1, 0, 0] as [number, number, number], fore: [0, up, 0] as [number, number, number],
    });
    const body = (confidence: number, up: number): BodyPose => ({
      torsoRoll: 0, torsoConfidence: 1, arms: { left: arm(confidence, up), right: arm(0, 1) },
    });
    const up = run(s, 0, 1500, (t) => s.pushBody(body(1, 1), t)).at(-1)!;
    expect(up.arms.left.confidence).toBeGreaterThan(0.95);
    expect(up.arms.right.confidence).toBe(0);
    // Wrist gone: the model now guesses "down", which must not be shown.
    const gone = run(s, 1500, 1800, (t) => s.pushBody(body(0, -1), t)).at(-1)!;
    expect(gone.arms.left.fore[1]).toBeCloseTo(1, 1);
    expect(gone.arms.left.confidence).toBeLessThan(0.6);
  });

  it('fades out when the source goes stale', () => {
    const s = new PerformanceSmoother();
    run(s, 0, 1000, (t) => s.pushFace(face(0), t));
    let f = s.sample(1000, true);
    for (let t = 1016; t < 3500; t += 16) f = s.sample(t, true);
    expect(f.faceConfidence).toBe(0);
  });
});

describe('demo source', () => {
  it('is deterministic, valid, and waves the right arm', () => {
    const demo = createDemoSource();
    expect(demo(4321)).toEqual(createDemoSource()(4321));
    let opened = 0;
    let blinked = 0;
    let raised = 0;
    for (let t = 0; t < 30000; t += 33) {
      const f = demo(t);
      for (const v of Object.values(f.blendshapes)) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      for (const a of [f.arms.left, f.arms.right]) {
        expect(Math.hypot(...a.upper)).toBeCloseTo(1, 5);
        expect(Math.hypot(...a.fore)).toBeCloseTo(1, 5);
      }
      opened = Math.max(opened, f.blendshapes.jawOpen!);
      blinked = Math.max(blinked, f.blendshapes.eyeBlinkLeft!);
      raised = Math.max(raised, f.arms.right.fore[1]);
      expect(f.arms.right.upper[0]).toBeLessThan(0);
    }
    expect(opened).toBeGreaterThan(0.5);
    expect(blinked).toBeGreaterThan(0.9);
    expect(raised).toBeGreaterThan(0.8);
  });
});
