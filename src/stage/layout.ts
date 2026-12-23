/** Per-aspect framing. u/v are fractions of the frame, v measured from the bottom. */
import type { AspectRatio } from '../core/types';

export interface Layout {
  width: number;
  height: number;
  /** World height visible at the character's plane, and the height the camera looks at. */
  viewHeight: number;
  lookY: number;
  title: { bottom: number; maxWidth: number; maxHeight: number; fontSize: number };
  /** boxLeaves: the empty box shrinks away once the card is out, where there is no room for both. */
  gift: { u: number; boxV: number; boxSize: number; cardV: number; cardHeight: number; boxLeaves?: boolean };
}

export const LAYOUTS: Record<AspectRatio, Layout> = {
  '16:9': {
    width: 1280, height: 720, viewHeight: 1.955, lookY: 1.14,
    title: { bottom: 0.002, maxWidth: 0.62, maxHeight: 0.18, fontSize: 0.072 },
    gift: { u: 0.815, boxV: 0.2, boxSize: 0.17, cardV: 0.6, cardHeight: 0.56 },
  },
  // Thigh-up so his mouth and eyes read on a phone; an open gift sits over his belly.
  '9:16': {
    width: 720, height: 1280, viewHeight: 1.9, lookY: 1.22,
    title: { bottom: 0.028, maxWidth: 0.92, maxHeight: 0.13, fontSize: 0.043 },
    gift: { u: 0.765, boxV: 0.2, boxSize: 0.085, cardV: 0.292, cardHeight: 0.235, boxLeaves: true },
  },
  '1:1': {
    width: 1080, height: 1080, viewHeight: 2.08, lookY: 1.24,
    title: { bottom: 0.03, maxWidth: 0.9, maxHeight: 0.17, fontSize: 0.07 },
    gift: { u: 0.805, boxV: 0.22, boxSize: 0.12, cardV: 0.47, cardHeight: 0.37 },
  },
};
