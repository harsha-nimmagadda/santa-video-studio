/** Small scalar helpers, signed distance primitives and noise used while sculpting. */
import { Vector3 } from 'three';

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const clamp01 = (x: number) => clamp(x, 0, 1);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const gauss = (x: number) => Math.exp(-x * x);
/** Frame-rate independent smoothing factor. */
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
/** Clamp with a soft knee, so extremes ease instead of stopping dead. */
export const softLimit = (x: number, limit: number) => limit * Math.tanh(x / limit);

export type Sdf = (x: number, y: number, z: number) => number;

export function sdEllipsoid(x: number, y: number, z: number, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number) {
  const dx = x - cx, dy = y - cy, dz = z - cz;
  const k0 = Math.hypot(dx / rx, dy / ry, dz / rz);
  const k1 = Math.hypot(dx / (rx * rx), dy / (ry * ry), dz / (rz * rz));
  return k1 < 1e-9 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
}

export function sdCapsule(x: number, y: number, z: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number) {
  const px = x - ax, py = y - ay, pz = z - az;
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const h = clamp01((px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz));
  return Math.hypot(px - dx * h, py - dy * h, pz - dz * h) - r;
}

export const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
export const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);

/** Distance from `o` to the outermost surface along unit `d`, marching inwards from rMax. */
export function rayHit(sdf: Sdf, o: Vector3, d: Vector3, rMax: number, steps = 48): number {
  let r = rMax;
  for (let i = 0; i < steps; i++) {
    const s = sdf(o.x + d.x * r, o.y + d.y * r, o.z + d.z * r);
    if (Math.abs(s) < 1e-5) break;
    r -= s * 0.92;
    if (r <= 0) return 0;
  }
  return r;
}

export function gradient(sdf: Sdf, p: Vector3, out: Vector3, e = 1e-3) {
  return out.set(
    sdf(p.x + e, p.y, p.z) - sdf(p.x - e, p.y, p.z),
    sdf(p.x, p.y + e, p.z) - sdf(p.x, p.y - e, p.z),
    sdf(p.x, p.y, p.z + e) - sdf(p.x, p.y, p.z - e),
  ).normalize();
}

export const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return s - Math.floor(s);
};
const hash3 = (x: number, y: number, z: number) => {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647 ^ 0x5bd1e995)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Rounded woolly lumps, 0 (crevice) .. 1 (top of a tuft). `f` is lumps per metre. */
export function wool(px: number, py: number, pz: number, f: number): number {
  const x = px * f, y = py * f, z = pz * f;
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let best = 9;
  for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const a = ix + i, b = iy + j, c = iz + k;
    const dx = a + hash3(a, b, c) - x, dy = b + hash3(b, c, a + 57) - y, dz = c + hash3(c, a, b + 113) - z;
    const d = dx * dx + dy * dy + dz * dz;
    if (d < best) best = d;
  }
  return clamp01(1 - best);
}

/** Uniform Catmull-Rom through scalar keys, t in 0..1. */
export function curve1(keys: readonly number[], t: number): number {
  const n = keys.length - 1;
  const f = clamp01(t) * n;
  const i = Math.min(Math.floor(f), n - 1);
  const u = f - i;
  const b = keys[i]!, c = keys[i + 1]!;
  const a = i > 0 ? keys[i - 1]! : 2 * b - c;
  const d = i + 2 <= n ? keys[i + 2]! : 2 * c - b;
  return 0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u * u * u);
}

export function curve3(pts: readonly Vector3[], t: number, out: Vector3): Vector3 {
  const n = pts.length - 1;
  const f = clamp01(t) * n;
  const i = Math.min(Math.floor(f), n - 1);
  const u = f - i, u2 = u * u, u3 = u2 * u;
  const b = pts[i]!, c = pts[i + 1]!;
  const a = pts[i - 1], d = pts[i + 2];
  const wa = -0.5 * u3 + u2 - 0.5 * u, wb = 1.5 * u3 - 2.5 * u2 + 1;
  const wc = -1.5 * u3 + 2 * u2 + 0.5 * u, wd = 0.5 * u3 - 0.5 * u2;
  const at = (k: 'x' | 'y' | 'z') =>
    (a ? a[k] : 2 * b[k] - c[k]) * wa + b[k] * wb + c[k] * wc + (d ? d[k] : 2 * c[k] - b[k]) * wd;
  return out.set(at('x'), at('y'), at('z'));
}

/** Exact up to 70% of the limit, then eases into it. */
export const kneeLimit = (x: number, limit: number) => {
  const k = limit * 0.7, a = Math.abs(x);
  return a <= k ? x : Math.sign(x) * (k + (limit - k) * Math.tanh((a - k) / (limit - k)));
};
