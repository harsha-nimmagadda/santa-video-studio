import type { ArmPose, FingerPose, HandPose, PerformanceFrame, Vec3 } from '../core/types';
import { FINGERS, mapFingers, orthogonalPalm, RELAXED_FINGERS, restHand, type FingerName, type Side } from './hands';
import { lerp, normalize, smoothstep } from './math';

const TAU = Math.PI * 2;
/** Length of the gesture sequence in seconds. */
export const DEMO_CYCLE = 28;
const PHRASE_PERIOD = 4.2;

/** 0 -> 1 -> 0 window with soft edges. */
const pulse = (t: number, start: number, end: number, edge: number) =>
  smoothstep(start, start + edge, t) * (1 - smoothstep(end - edge, end, t));

const mix = (a: Vec3, b: Vec3, k: number): Vec3 =>
  normalize([lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)], b);

type Fingers = HandPose['fingers'];
const straight = (name: FingerName): FingerPose => ({
  base: 0, curl: 0.05, spread: { thumb: 0.9, index: 0.18, middle: 0, ring: 0.14, pinky: 0.32 }[name],
});
const folded = (name: FingerName): FingerPose =>
  name === 'thumb' ? { base: 0.9, curl: 1, spread: 0.2 } : { base: 1.4, curl: 2.5, spread: 0 };
/** The named fingers straight, the others in a fist. */
const shape = (...up: FingerName[]): Fingers => mapFingers((n) => (up.includes(n) ? straight(n) : folded(n)));

const OPEN = shape(...FINGERS);
const FIST = shape();
const POINT = shape('index');
const THUMBS_UP = shape('thumb');
const PINCH: Fingers = {
  ...OPEN,
  thumb: { base: 0.75, curl: 0.4, spread: 0.55 },
  index: { base: 0.8, curl: 1.1, spread: 0 },
};
/** Fist, then 1 to 5: index first, thumb last. */
const COUNT: Fingers[] = [
  FIST, POINT, shape('index', 'middle'), shape('index', 'middle', 'ring'),
  shape('index', 'middle', 'ring', 'pinky'), OPEN,
];

const mixFingers = (a: Fingers, b: Fingers, k: number): Fingers => mapFingers((n) => ({
  base: lerp(a[n].base, b[n].base, k),
  curl: lerp(a[n].curl, b[n].curl, k),
  spread: lerp(a[n].spread, b[n].spread, k),
}));

/** Written for the LEFT side (+X outwards); the right side is its reflection. */
interface Gesture { amount: number; upper: Vec3; fore: Vec3; palm: Vec3; fingers: Fingers }

function limb(side: Side, gestures: Gesture[]): { arm: ArmPose; hand: HandPose } {
  let upper: Vec3 = normalize([0.3, -0.95, 0.08], [0, -1, 0]);
  let fore: Vec3 = normalize([0.12, -0.95, 0.28], [0, -1, 0]);
  let palm: Vec3 = restHand('left').palm;
  let fingers = RELAXED_FINGERS;
  for (const g of gestures) {
    upper = mix(upper, g.upper, g.amount);
    fore = mix(fore, g.fore, g.amount);
    palm = mix(palm, g.palm, g.amount);
    fingers = mixFingers(fingers, g.fingers, g.amount);
  }
  palm = orthogonalPalm(fore, palm, [0, 0, 1]);
  const place = ([x, y, z]: Vec3): Vec3 => [side === 'left' ? x : -x, y, z];
  return {
    arm: { confidence: 0.95, upper: place(upper), fore: place(fore) },
    hand: { confidence: 0.95, direction: place(fore), palm: place(palm), fingers },
  };
}

/**
 * Synthetic talking, waving, counting and moving performance for development without a camera.
 * A pure function of nowMs, so the same time always gives the same frame.
 *
 * Gesture sequence, repeating every 28s:
 *   2.5-6 right arm waves, open hand · 7-14 left hand: fist, then counts 1 to 5 ·
 *   15-18 right hand points at the viewer · 19-22 right thumbs-up · 23-27 left hand pinches
 * Meanwhile the body walks side to side (15s), leans closer (11s), bobs and turns.
 */
export function createDemoSource(): (nowMs: number) => PerformanceFrame {
  return (nowMs) => {
    const t = nowMs / 1000;
    const sin = (hz: number, phase = 0) => Math.sin(t * hz * TAU + phase);

    // Speech: syllables at ~4Hz inside phrases separated by short pauses.
    const phraseT = t % PHRASE_PERIOD;
    const speaking = pulse(phraseT, 0.1, 3.4, 0.2);
    const syllable = Math.max(0, 0.5 + 0.5 * sin(4.1) + 0.25 * sin(2.7, 1.3) - 0.15);
    const jaw = Math.min(1, speaking * syllable * 0.75);
    const round = speaking * smoothstep(0.35, 0.95, sin(0.83, 0.6)); // "oo"
    const wide = speaking * smoothstep(0.2, 0.9, sin(1.31, 2.1)); // "ee"

    // Two blinks per 5.3s, unevenly spaced.
    const blinkT = t % 5.3;
    const blink = Math.max(pulse(blinkT, 1.2, 1.38, 0.07), pulse(blinkT, 3.9, 4.08, 0.07));

    const smile = 0.25 + 0.55 * smoothstep(0.1, 0.8, sin(1 / 7.3)) * (1 - 0.5 * round);
    const browUp = 0.7 * smoothstep(0.4, 0.95, sin(0.31, 0.9));
    const browDown = 0.5 * smoothstep(0.6, 0.98, sin(0.19, 3.5));
    const look = 0.35 * sin(0.17, 1);

    const at = t % DEMO_CYCLE;
    const talk = speaking * (0.35 + 0.25 * sin(0.6, 0.4));
    const step = Math.min(COUNT.length - 1, Math.max(0, at - 7.8));
    const count = mixFingers(
      COUNT[Math.floor(step)],
      COUNT[Math.min(COUNT.length - 1, Math.floor(step) + 1)],
      smoothstep(0.75, 1, step % 1),
    );
    const squeeze = 0.5 + 0.5 * sin(0.8);
    const left = limb('left', [
      { amount: talk, upper: [0.4, -0.85, 0.35], fore: [0.05, 0.1, 0.99], palm: [-0.5, 0.8, 0], fingers: OPEN },
      { amount: pulse(at, 7, 14, 0.6), upper: [0.6, -0.7, 0.4], fore: [0.15, 0.95, 0.2], palm: [0, 0, 1], fingers: count },
      { amount: pulse(at, 23, 27, 0.6), upper: [0.5, -0.8, 0.35], fore: [0.05, 0.85, 0.5], palm: [-0.4, 0, 1], fingers: mixFingers(OPEN, PINCH, squeeze) },
    ]);
    const right = limb('right', [
      { amount: pulse(at, 2.5, 6, 0.6), upper: [0.88, 0.05, 0.3], fore: [0.1 + 0.45 * sin(1.6), 0.95, 0.25], palm: [0, 0, 1], fingers: OPEN },
      { amount: pulse(at, 15, 18, 0.5), upper: [0.35, -0.5, 0.8], fore: [-0.1, 0.12, 0.98], palm: [0, -1, 0], fingers: POINT },
      { amount: pulse(at, 19, 22, 0.5), upper: [0.4, -0.8, 0.45], fore: [-0.1, 0.35, 0.93], palm: [-1, 0, 0], fingers: THUMBS_UP },
    ]);

    return {
      faceConfidence: 1,
      blendshapes: {
        jawOpen: jaw,
        mouthClose: 0,
        mouthFunnel: 0.6 * round,
        mouthPucker: 0.7 * round,
        mouthStretchLeft: 0.4 * wide,
        mouthStretchRight: 0.4 * wide,
        mouthLowerDownLeft: 0.6 * jaw,
        mouthLowerDownRight: 0.6 * jaw,
        mouthUpperUpLeft: 0.35 * jaw,
        mouthUpperUpRight: 0.35 * jaw,
        mouthSmileLeft: smile,
        mouthSmileRight: smile * 0.92,
        cheekSquintLeft: smile * 0.6,
        cheekSquintRight: smile * 0.6,
        eyeBlinkLeft: blink,
        eyeBlinkRight: blink,
        eyeSquintLeft: smile * 0.3,
        eyeSquintRight: smile * 0.3,
        browInnerUp: browUp,
        browOuterUpLeft: browUp * 0.8,
        browOuterUpRight: browUp * 0.8,
        browDownLeft: browDown,
        browDownRight: browDown,
        // Looking left (+X): left eye turns out, right eye turns in.
        eyeLookOutLeft: Math.max(0, look),
        eyeLookInRight: Math.max(0, look),
        eyeLookInLeft: Math.max(0, -look),
        eyeLookOutRight: Math.max(0, -look),
      },
      head: {
        pitch: 0.06 * sin(0.45) + 0.07 * speaking * sin(1.1, 0.5),
        yaw: 0.28 * sin(0.13) + 0.06 * sin(0.37, 1),
        roll: 0.09 * sin(0.21, 2),
      },
      torsoRoll: 0.05 * sin(0.16, 0.7),
      arms: { left: left.arm, right: right.arm },
      hands: { left: left.hand, right: right.hand },
      body: {
        confidence: 1,
        x: 0.5 * sin(1 / 15),
        y: 0.04 * sin(0.9) - 0.35 * pulse(t % 19, 12, 14, 0.5),
        scale: 1 + 0.35 * pulse(t % 11, 5, 8.5, 1.2),
        yaw: 0.45 * sin(1 / 13, 1),
      },
    };
  };
}
