import { describe, expect, it } from 'vitest';
import type { PerformanceFrame } from '../core/types';
import { conditionBlendshapes, mirrorName } from './blendshapes';
import { createDemoSource } from './demo';
import { Channel, Fader, OneEuro } from './filter';
import { restHand } from './hands';
import { PerformanceSmoother } from './smoother';
import type { BodyObservation } from './solver';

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

  const CHANNEL = { minCutoff: 2.5, beta: 10, lead: 120, steps: 1.5, settle: 20, quiet: 0.2 };
  /** 25Hz detections that arrive 50ms late, drawn at 60Hz. Returns drawn values from 1s on. */
  function follow(truth: (t: number) => number, params = CHANNEL) {
    const c = new Channel(params);
    const out: { t: number; drawn: number; truth: number }[] = [];
    let next = 0;
    for (let t = 0; t < 4000; t += 1000 / 60) {
      while (next + 50 <= t) {
        c.push(truth(next), next, next + 50);
        next += 40;
      }
      if (t > 1000) out.push({ t, drawn: c.at(t), truth: truth(t) });
    }
    return out;
  }
  const worst = (run: ReturnType<typeof follow>) => Math.max(...run.map((r) => Math.abs(r.drawn - r.truth)));

  it('prediction cancels most of the delay in steady motion', () => {
    const ramp = (t: number) => t / 250;
    const delayMs = (lead: number) => worst(follow(ramp, { ...CHANNEL, lead })) / 0.004;
    expect(delayMs(CHANNEL.lead)).toBeLessThan(65);
    expect(delayMs(0)).toBeGreaterThan(90);
  });

  it('prediction hardly overshoots a sudden stop and never runs away', () => {
    const stop = follow((t) => Math.min(t / 1000, 2) * 2); // 2 units/s, stops dead at 4
    expect(Math.max(...stop.map((r) => r.drawn)) - 4).toBeLessThan(0.2);
    expect(stop.at(-1)!.drawn).toBeCloseTo(4, 2);
  });

  it('follows a 1.5Hz wave without exceeding its range by much', () => {
    const wave = follow((t) => 0.5 * Math.sin(t * 0.0015 * 2 * Math.PI));
    expect(Math.max(...wave.map((r) => r.drawn))).toBeLessThan(0.6);
    // Top speed is 4.7/s, so this is a delay of about 85ms although detections are 50-90ms old.
    expect(worst(wave)).toBeLessThan(0.4);
  });

  it('takes the prediction back when detections stop', () => {
    const c = new Channel(CHANNEL);
    for (let t = 0; t <= 400; t += 40) c.push(t / 200, t, t);
    expect(c.at(480)).toBeGreaterThan(2);
    expect(c.at(2000)).toBeLessThanOrEqual(2.001);
  });

  it('a new detection never makes the drawn value jump', () => {
    const c = new Channel(CHANNEL);
    c.push(0, 0, 50);
    c.push(1, 40, 90);
    const before = c.at(120);
    c.push(-1, 80, 120);
    expect(c.at(120)).toBeCloseTo(before, 6);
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

  const body = (up: number, seen = true): BodyObservation => ({
    placement: { x: 0.4, y: 0, scale: 1.2, yaw: 0.1 },
    torsoRoll: 0,
    arms: {
      left: { upper: [1, 0, 0], fore: seen ? [0, up, 0] : null },
      right: { upper: null, fore: null },
    },
  });

  it('holds an arm whose wrist slipped out of the picture, then lets it go', () => {
    const s = new PerformanceSmoother();
    const up = run(s, 0, 1500, (t) => s.pushBody(body(1), t)).at(-1)!;
    expect(up.arms.left.confidence).toBeGreaterThan(0.95);
    expect(up.arms.right.confidence).toBe(0);
    expect(up.body.x).toBeCloseTo(0.4, 2);
    expect(up.body.scale).toBeCloseTo(1.2, 2);
    const held = run(s, 1500, 2200, (t) => s.pushBody(body(0, false), t)).at(-1)!;
    expect(held.arms.left.fore[1]).toBeCloseTo(1, 2);
    expect(held.arms.left.confidence).toBeGreaterThan(0.95);
    const gone = run(s, 2200, 5000, (t) => s.pushBody(body(0, false), t)).at(-1)!;
    expect(gone.arms.left.confidence).toBe(0);
  });

  it('holds a hand through a dropout, then fades it; palm stays perpendicular', () => {
    const s = new PerformanceSmoother();
    const { confidence: _, ...hand } = restHand('left');
    const fingers = { ...hand.fingers, index: { base: 1, curl: 2, spread: 0 } };
    run(s, 0, 1000, (t) => s.pushHands({ left: { ...hand, direction: [0, 1, 0], palm: [0, 0, 1], fingers } }, t));
    const held = run(s, 1000, 1250, () => {}).at(-1)!.hands.left;
    expect(held.confidence).toBeGreaterThan(0.95);
    expect(held.fingers.index.curl).toBeCloseTo(2, 1);
    expect(held.direction[0] * held.palm[0] + held.direction[1] * held.palm[1] + held.direction[2] * held.palm[2]).toBeCloseTo(0, 6);
    expect(run(s, 1250, 3500, () => {}).at(-1)!.hands.left.confidence).toBe(0);
  });

  it('freezes with a paused video', () => {
    const s = new PerformanceSmoother();
    run(s, 0, 1000, (t) => { s.pushFace(face(0.5), t); s.pushBody(body(1), t); });
    let f = s.sample(1000, false, true);
    for (let t = 1016; t < 9000; t += 16) f = s.sample(t, false, true);
    expect(f.faceConfidence).toBeGreaterThan(0.95);
    expect(f.arms.left.confidence).toBeGreaterThan(0.95);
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
      for (const h of [f.hands.left, f.hands.right]) {
        expect(Math.hypot(...h.palm)).toBeCloseTo(1, 5);
        expect(h.palm[0] * h.direction[0] + h.palm[1] * h.direction[1] + h.palm[2] * h.direction[2]).toBeCloseTo(0, 5);
      }
    }
    expect(opened).toBeGreaterThan(0.5);
    expect(blinked).toBeGreaterThan(0.9);
    expect(raised).toBeGreaterThan(0.8);
  });
});
