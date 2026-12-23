/**
 * MediaPipe names Left/Right after the SUBJECT's own face, given an unmirrored image
 * (vision.d.ts, FaceLandmarkerResult.faceBlendshapes; also checked by painting out one eye
 * of a drawn face, and by moving its gaze). The character's own left is therefore the same name
 * when mirror=false, and the opposite name when mirror=true.
 */
import type { Blendshapes } from '../core/types';
import type { ChannelParams } from './filter';
import { clamp, lerp, smoothstep } from './math';

interface Rule { bias: number; gain: number }

/** Matched by prefix, first hit wins. Resting faces score above zero; cartoons need bigger shapes. */
const RULES: [prefix: string, rule: Rule][] = [
  ['jawOpen', { bias: 0.03, gain: 1.7 }],
  ['jaw', { bias: 0.04, gain: 1.4 }],
  ['mouthClose', { bias: 0.03, gain: 1.2 }],
  ['mouthFunnel', { bias: 0.03, gain: 2 }],
  ['mouthPucker', { bias: 0.15, gain: 1.4 }],
  ['mouthSmile', { bias: 0.06, gain: 1.35 }],
  ['mouthFrown', { bias: 0.04, gain: 1.8 }],
  ['mouthStretch', { bias: 0.05, gain: 1.6 }],
  ['mouthLowerDown', { bias: 0.04, gain: 1.6 }],
  ['mouthUpperUp', { bias: 0.04, gain: 1.6 }],
  ['mouthRoll', { bias: 0.08, gain: 1.3 }],
  ['mouthShrug', { bias: 0.1, gain: 1.3 }],
  ['mouth', { bias: 0.04, gain: 1.4 }],
  ['browInnerUp', { bias: 0.08, gain: 1.4 }],
  ['browOuterUp', { bias: 0.06, gain: 1.5 }],
  ['browDown', { bias: 0.06, gain: 1.5 }],
  ['eyeSquint', { bias: 0.25, gain: 1.3 }],
  ['eyeWide', { bias: 0.04, gain: 2 }],
  ['eyeLook', { bias: 0.05, gain: 1.15 }],
  ['cheekPuff', { bias: 0.02, gain: 3 }],
];
const DEFAULT_RULE: Rule = { bias: 0.03, gain: 1.3 };

/** Raw scores below OPEN are ignored (squints, looking down); above SHUT the eye is fully closed. */
const BLINK_OPEN = 0.25;
const BLINK_SHUT = 0.55;

export function mirrorName(name: string): string {
  if (name.endsWith('Left')) return `${name.slice(0, -4)}Right`;
  if (name.endsWith('Right')) return `${name.slice(0, -5)}Left`;
  return name;
}

export function conditionBlendshapes(
  raw: Iterable<{ categoryName: string; score: number }>,
  mirror: boolean,
): Blendshapes {
  const out: Blendshapes = {};
  for (const { categoryName, score } of raw) {
    if (!categoryName || categoryName === '_neutral') continue;
    const name = mirror ? mirrorName(categoryName) : categoryName;
    if (name.startsWith('eyeBlink')) {
      out[name] = score;
      continue;
    }
    const { bias, gain } = RULES.find(([prefix]) => name.startsWith(prefix))?.[1] ?? DEFAULT_RULE;
    out[name] = clamp((score - bias) * gain, 0, 1);
  }

  const { eyeBlinkLeft: left, eyeBlinkRight: right } = out;
  if (left !== undefined && right !== undefined) {
    // A small difference is noise, so both eyes blink together; a large one is a wink.
    const wink = smoothstep(0.2, 0.4, Math.abs(left - right));
    const mean = (left + right) / 2;
    out.eyeBlinkLeft = smoothstep(BLINK_OPEN, BLINK_SHUT, lerp(mean, left, wink));
    out.eyeBlinkRight = smoothstep(BLINK_OPEN, BLINK_SHUT, lerp(mean, right, wink));
  }
  return out;
}

/** Lip sync and blinks need speed; brows and gaze can afford to be calm. */
export function smoothingFor(name: string): ChannelParams {
  if (name.startsWith('eyeBlink')) return { minCutoff: 10, beta: 10, lead: 0, steps: 0, settle: 8, quiet: 0 };
  if (/^(jaw|mouth)/.test(name)) return { minCutoff: 8, beta: 8, lead: 25, steps: 1, settle: 12, quiet: 1 };
  return { minCutoff: 2.5, beta: 3, lead: 0, steps: 0, settle: 30, quiet: 0 };
}
