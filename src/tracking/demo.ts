import type { PerformanceFrame, Vec3 } from '../core/types';
import { lerp, normalize, smoothstep } from './math';

const TAU = Math.PI * 2;
const WAVE_PERIOD = 9;
const PHRASE_PERIOD = 4.2;

/** 0 -> 1 -> 0 window with soft edges. */
const pulse = (t: number, start: number, end: number, edge: number) =>
  smoothstep(start, start + edge, t) * (1 - smoothstep(end - edge, end, t));

const mix = (a: Vec3, b: Vec3, k: number): Vec3 =>
  normalize([lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)], b);

/**
 * Synthetic talking, nodding, waving performance for development without a camera.
 * A pure function of nowMs, so the same time always gives the same frame.
 * Each 9s cycle the character's RIGHT arm (-X, screen left) waves from about 2.5s to 6s.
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

    const waveT = t % WAVE_PERIOD;
    const wave = pulse(waveT, 2.5, 6, 0.7);
    const swing = 0.45 * sin(1.6);
    const gesture = speaking * (0.35 + 0.25 * sin(0.6, 0.4));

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
      arms: {
        left: {
          confidence: 0.9,
          upper: mix([0.3, -0.95, 0.08], [0.4, -0.85, 0.35], gesture),
          fore: mix([0.12, -0.95, 0.28], [0.05, 0.1, 0.99], gesture),
        },
        right: {
          confidence: 0.9,
          upper: mix([-0.3, -0.95, 0.08], [-0.88, 0.05, 0.3], wave),
          fore: mix([-0.12, -0.95, 0.28], [-0.1 + swing, 0.95, 0.25], wave),
        },
      },
    };
  };
}
