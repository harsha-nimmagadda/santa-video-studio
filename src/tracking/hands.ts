/**
 * Finger, palm and wrist maths. Pure; see core/types.ts for the target conventions.
 *
 * MediaPipe hand landmarks: 0 wrist; thumb 1 CMC, 2 MCP, 3 IP, 4 tip; then MCP, PIP, DIP, tip for
 * index 5-8, middle 9-12, ring 13-16, pinky 17-20.
 */
import type { FingerPose, HandPose, Vec3 } from '../core/types';
import { clamp, normalize } from './math';

export type Side = 'left' | 'right';
export type FingerName = keyof HandPose['fingers'];
export const FINGERS: FingerName[] = ['thumb', 'index', 'middle', 'ring', 'pinky'];

export const other = (side: Side): Side => (side === 'left' ? 'right' : 'left');

/** A loose, slightly curled hand. */
export const RELAXED_FINGERS: HandPose['fingers'] = {
  thumb: { base: 0.2, curl: 0.3, spread: 0.5 },
  index: { base: 0.25, curl: 0.5, spread: 0.05 },
  middle: { base: 0.3, curl: 0.55, spread: 0 },
  ring: { base: 0.35, curl: 0.6, spread: 0.04 },
  pinky: { base: 0.4, curl: 0.6, spread: 0.08 },
};

/** Hanging at the side: fingers down, palm towards the thigh. */
export function restHand(side: Side): HandPose {
  return {
    confidence: 0,
    direction: normalize([side === 'left' ? 0.1 : -0.1, -0.95, 0.2], [0, -1, 0]),
    palm: [side === 'left' ? -1 : 1, 0, 0],
    fingers: structuredClone(RELAXED_FINGERS),
  };
}

export const mapFingers = (f: (name: FingerName) => FingerPose): HandPose['fingers'] => ({
  thumb: f('thumb'), index: f('index'), middle: f('middle'), ring: f('ring'), pinky: f('pinky'),
});

export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const angle = (a: Vec3, b: Vec3) => Math.atan2(Math.hypot(...cross(a, b)), dot(a, b));

/** Makes `palm` perpendicular to `direction`, which smoothing and blending disturb. */
export function orthogonalPalm(direction: Vec3, palm: Vec3, fallback: Vec3): Vec3 {
  return normalize(sub(palm, scale(direction, dot(palm, direction))), fallback);
}

const MCP: Record<FingerName, number> = { thumb: 2, index: 5, middle: 9, ring: 13, pinky: 17 };

/**
 * @param p 21 hand points in character space, NOT mirrored
 * @param side which hand of the performer this is; decides which side of the plane is the palm
 */
export function handPose(p: Vec3[], side: Side): Omit<HandPose, 'confidence'> {
  const direction = normalize(sub(p[9], p[0]), [0, 1, 0]);
  // Performer's left hand up, palm to the camera: the thumb is on the inside, towards their
  // midline (-X), so pinky -> index is -X and (-X) x (+Y) = -Z, which is the BACK of the hand.
  const across = sub(p[5], p[17]);
  const normal = cross(across, direction);
  const outward = side === 'left' ? scale(normal, -1) : normal;
  const palm = normalize(outward, [0, 0, 1]);
  /** In-plane axis from the pinky side to the thumb side. */
  const thumbward = normalize(sub(across, scale(direction, dot(across, direction))), [1, 0, 0]);

  const fingers = mapFingers((name) => {
    const m = MCP[name];
    const proximal = sub(p[m + 1], p[m]);
    if (name === 'thumb') {
      const metacarpal = sub(p[2], p[1]);
      const distal = sub(p[4], p[3]);
      // Out of the palm plane, and away from the palm edge within it.
      const lift = Math.atan2(dot(proximal, palm), Math.hypot(dot(proximal, thumbward), dot(proximal, direction)));
      return {
        base: clamp(lift, -0.3, 1.6),
        curl: clamp(angle(metacarpal, proximal) * 0.5 + angle(proximal, distal), 0, 3),
        spread: clamp(Math.atan2(dot(proximal, thumbward), dot(proximal, direction)), -1, 1.8),
      };
    }
    const middle = sub(p[m + 2], p[m + 1]);
    const distal = sub(p[m + 3], p[m + 2]);
    const forward = dot(proximal, direction);
    const down = dot(proximal, palm);
    const sideways = dot(proximal, thumbward);
    // Seen from a strongly bent knuckle, the sideways angle is mostly noise.
    const flat = clamp(forward / (Math.hypot(...proximal) || 1), 0, 1);
    // Positive is away from the middle finger, which itself counts + towards the thumb.
    const away = name === 'ring' || name === 'pinky' ? -1 : 1;
    return {
      base: clamp(Math.atan2(down, forward), -0.3, 1.7),
      curl: clamp(angle(proximal, middle) + angle(middle, distal), 0, 3.1),
      spread: clamp(Math.atan2(sideways, Math.max(forward, 1e-6)) * flat * away, -0.6, 0.8),
    };
  });
  return { direction, palm: orthogonalPalm(direction, palm, [0, 0, 1]), fingers };
}

/**
 * Straight fingers of real hands measure 0.4 to 0.8 rad of curl, because joints are never exactly in
 * line and the angle cannot go negative to average that out. Remove it so that straight looks
 * straight, and keep a full fist (about 3) full.
 */
export function conditionFingers(fingers: HandPose['fingers']): HandPose['fingers'] {
  return mapFingers((name) => {
    const rest = name === 'thumb' ? 0.25 : 0.5;
    const { base, curl, spread } = fingers[name];
    return { base, curl: (Math.max(0, curl - rest) * 3) / (3 - rest), spread };
  });
}

/** Reflection through X=0. The caller also swaps left and right. Finger angles are unaffected. */
export function mirrorHand<T extends Omit<HandPose, 'confidence'>>(hand: T): T {
  const flip = ([x, y, z]: Vec3): Vec3 => [-x, y, z];
  return { ...hand, direction: flip(hand.direction), palm: flip(hand.palm) };
}
