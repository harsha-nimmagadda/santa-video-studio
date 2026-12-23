/**
 * Turns the performer's position in their own picture into a spot for the character.
 * He steps nearer or further in real depth, so perspective and floor shadows stay true.
 */
import type { BodyPlacement } from '../core/types';
import type { Reaches } from './hands';
import type { Layout } from './layout';

export interface Spot { x: number; y: number; z: number }

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const finite = (v: number | undefined, fallback: number) => (Number.isFinite(v) ? (v as number) : fallback);

/** Half-width (at scale 1) that must stay inside the frame: face only in portrait, whole head otherwise. */
const MARGIN = { portrait: 0.27, wide: 0.4 };
/** His face sits this far in front of his feet, so perspective pushes it further off centre. */
const FACE_DEPTH = 0.3;
const HOP_PER_SHOULDER = 0.4;
/** Frame-edge breathing room for a raised glove. */
const EDGE = 0.01;

/** 1:1 with the performer's picture near the middle, easing into the edge limit; linear where the frame is narrow. */
function across(x: number, halfWidth: number, limit: number): number {
  const a = Math.abs(x);
  if (limit >= halfWidth) return x * halfWidth;
  if (limit < halfWidth * 0.75) return x * limit;
  const knee = limit * 0.7;
  const wanted = a * halfWidth;
  if (wanted <= knee) return x * halfWidth;
  // quadratic ease with matching slope at the knee that still reaches exactly `limit` at |x| = 1
  const u = (wanted - knee) / (halfWidth - knee);
  const slope = Math.min(2, (halfWidth - knee) / (limit - knee));
  return Math.sign(x) * (knee + (limit - knee) * (slope * u + (1 - slope) * u * u));
}

export class Placement {
  private weight = 0;
  private x = 0;
  private y = 0;
  private scale = 1;

  /** The tracker already filters; only presence is eased here. */
  update(body: BodyPlacement | undefined, layout: Layout, cameraDistance: number, reaches: Reaches, dt: number): Spot {
    let target = 0;
    if (body) {
      target = clamp(finite(body.confidence, 0), 0, 1);
      // Hold the last good position while confidence drains, so he glides home from where he was.
      if (target > 0.05) {
        this.x = clamp(finite(body.x, this.x), -1, 1);
        this.y = finite(body.y, this.y);
        this.scale = clamp(finite(body.scale, this.scale), 0.8, 1.35);
      }
    }
    this.weight += clamp(target - this.weight, -dt * 1.5, dt * 3);
    const k = this.weight * this.weight * (3 - 2 * this.weight);
    const scale = 1 + (this.scale - 1) * k;
    const halfWidth = (layout.viewHeight * layout.width) / layout.height / 2;
    const margin = layout.width < layout.height ? MARGIN.portrait : MARGIN.wide;
    // `screenX` is where he should appear, measured on the z = 0 plane.
    const faceZoom = (cameraDistance - FACE_DEPTH * scale) / cameraDistance;
    let screenX = across(this.x * k, halfWidth, Math.max(0.05, (halfWidth - margin * scale) * faceZoom));
    const z = cameraDistance * (1 - 1 / scale);
    // A raised glove near the edge: come in by the least that keeps it visible, never past centre.
    const side = Math.sign(screenX);
    const reach = side > 0 ? reaches.screenRight : reaches.screenLeft;
    const depth = (cameraDistance - z - reach.z) / cameraDistance;
    const limit = ((halfWidth - EDGE) * depth - reach.x) * scale;
    if (reach.x > 0 && Math.abs(screenX) > limit) screenX = side * Math.max(0, limit);
    return {
      x: screenX / scale,
      y: clamp(this.y * HOP_PER_SHOULDER, -0.22, 0.25) * k,
      z,
    };
  }
}
