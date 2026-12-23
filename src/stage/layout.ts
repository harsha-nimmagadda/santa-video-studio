/** Per-aspect framing. u/v are fractions of the frame, v measured from the bottom. */
import type { AspectRatio } from '../core/types';

export interface Layout {
  width: number;
  height: number;
  /** World height visible at the character's plane, and the height the camera looks at. */
  viewHeight: number;
  lookY: number;
  title: { bottom: number; maxWidth: number; maxHeight: number; fontSize: number };
  gift: { u: number; boxV: number; boxSize: number; cardV: number; cardHeight: number };
}

export const LAYOUTS: Record<AspectRatio, Layout> = {
  '16:9': {
    width: 1280, height: 720, viewHeight: 1.955, lookY: 1.14,
    title: { bottom: 0.002, maxWidth: 0.62, maxHeight: 0.18, fontSize: 0.072 },
    gift: { u: 0.84, boxV: 0.2, boxSize: 0.16, cardV: 0.55, cardHeight: 0.52 },
  },
  // Thigh-up so his mouth and eyes read on a phone, just wide enough for a wave beside the head.
  '9:16': {
    width: 720, height: 1280, viewHeight: 2.25, lookY: 1.3,
    title: { bottom: 0.028, maxWidth: 0.92, maxHeight: 0.13, fontSize: 0.043 },
    gift: { u: 0.775, boxV: 0.19, boxSize: 0.08, cardV: 0.272, cardHeight: 0.215 },
  },
  '1:1': {
    width: 1080, height: 1080, viewHeight: 2.08, lookY: 1.24,
    title: { bottom: 0.03, maxWidth: 0.9, maxHeight: 0.17, fontSize: 0.07 },
    gift: { u: 0.805, boxV: 0.22, boxSize: 0.12, cardV: 0.47, cardHeight: 0.37 },
  },
};
