/** Accumulates sculpted parts into one skinned (optionally morphing) geometry per material. */
import { BufferAttribute, BufferGeometry, Color, Float32BufferAttribute, Uint16BufferAttribute, Vector3 } from 'three';
import { gradient, type Sdf } from './math';
import { MORPHS, NEUTRAL, SHAPES, type Shape } from './shape';

/** Writes up to four (bone, weight) pairs for a bind-pose position. */
export type SkinFn = (p: Vector3, out: SkinOut) => void;
export class SkinOut {
  readonly bone = [0, 0, 0, 0];
  readonly weight = [0, 0, 0, 0];
  private n = 0;
  reset() { this.n = 0; this.bone.fill(0); this.weight.fill(0); }
  add(bone: number, weight: number) {
    if (weight <= 1e-4 || this.n > 3) return;
    this.bone[this.n] = bone;
    this.weight[this.n++] = weight;
  }
  normalise() {
    const s = this.weight[0]! + this.weight[1]! + this.weight[2]! + this.weight[3]!;
    for (let i = 0; i < 4; i++) this.weight[i]! /= s;
  }
}
export const rigid = (bone: number): SkinFn => (_p, out) => out.add(bone, 1);

type ColorFn = (p: Vector3, u: number, v: number, out: Color) => void;

export interface GridOptions {
  nu: number;
  nv: number;
  closedU?: boolean;
  /** Rows wrap too (a ring), so shading must match across the join. */
  closedV?: boolean;
  /** Bind-pose position in character space. `shape` is one unit morph (or neutral). */
  pos(u: number, v: number, shape: Shape, out: Vector3): void;
  morph?: boolean;
  color: ColorFn | Color;
  /** Texture repeats across u and v, or an explicit mapping. */
  uv?: [number, number] | ((p: Vector3) => [number, number]);
  skin: SkinFn;
  /** Surface faces away from this point (default: its centroid)... */
  ref?: Vector3;
  /** ...or towards this direction. */
  facing?: Vector3;
  /** Share of the rows (from v = 0) that cast shadows; default all. */
  cast?: number;
}

const v0 = new Vector3(), v1 = new Vector3(), v2 = new Vector3(), v3 = new Vector3();

export class PartBuilder {
  private pos: number[] = [];
  private nor: number[] = [];
  private uvs: number[] = [];
  private col: number[] = [];
  private si: number[] = [];
  private sw: number[] = [];
  /** Shadow casters come first in the index, so the shadow pass can draw just those. */
  private idx: number[] = [];
  private idxQuiet: number[] = [];
  private mPos: number[][] = [];
  private mNor: number[][] = [];
  private readonly skinOut = new SkinOut();

  constructor(private readonly morphing = false) {
    if (morphing) for (let i = 0; i < MORPHS.length; i++) { this.mPos.push([]); this.mNor.push([]); }
  }

  get count() { return this.pos.length / 3; }
  /** Number of indices to draw in the shadow pass. */
  get casting() { return this.idx.length; }

  grid(o: GridOptions) {
    const { nu, nv } = o;
    const cols = nu + 1, count = cols * (nv + 1);
    const sample = (shape: Shape) => {
      const a = new Float32Array(count * 3);
      const p = new Vector3();
      for (let j = 0, k = 0; j <= nv; j++) for (let i = 0; i <= nu; i++, k += 3) {
        o.pos(o.closedU && i === nu ? 0 : i / nu, j / nv, shape, p);
        a[k] = p.x; a[k + 1] = p.y; a[k + 2] = p.z;
      }
      return a;
    };
    const base = sample(NEUTRAL);
    const tris: number[] = [];
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = j * cols + i, b = a + 1, c = a + cols, d = c + 1;
      tris.push(a, c, b, b, c, d);
    }
    if (this.isInsideOut(base, tris, o)) for (let t = 0; t < tris.length; t += 3) {
      const s = tris[t + 1]!; tris[t + 1] = tris[t + 2]!; tris[t + 2] = s;
    }
    const normals = (a: Float32Array) => {
      const n = vertexNormals(a, tris);
      const merge = (ids: number[]) => {
        let x = 0, y = 0, z = 0;
        for (const i of ids) { x += n[i * 3]!; y += n[i * 3 + 1]!; z += n[i * 3 + 2]!; }
        for (const i of ids) { n[i * 3] = x; n[i * 3 + 1] = y; n[i * 3 + 2] = z; }
      };
      if (o.closedU) for (let j = 0; j <= nv; j++) merge([j * cols, j * cols + nu]);
      if (o.closedV) for (let i = 0; i <= nu; i++) merge([i, nv * cols + i]);
      for (const j of [0, nv]) { // collapsed rows are poles
        const s = j * cols * 3, m = (j * cols + (nu >> 1)) * 3;
        if (Math.hypot(a[s]! - a[m]!, a[s + 1]! - a[m + 1]!, a[s + 2]! - a[m + 2]!) < 1e-6) {
          merge(Array.from({ length: cols }, (_, i) => j * cols + i));
        }
      }
      return normalise(n);
    };
    const nBase = normals(base);
    const start = this.count;
    const p = new Vector3(), c = new Color();
    const map = o.uv ?? [1, 1];
    const uvAt = (at: Vector3, u: number, v: number): [number, number] => (typeof map === 'function' ? map(at) : [u * map[0], v * map[1]]);
    for (let j = 0, k = 0; j <= nv; j++) for (let i = 0; i <= nu; i++, k += 3) {
      p.set(base[k]!, base[k + 1]!, base[k + 2]!);
      this.vertex(p, nBase[k]!, nBase[k + 1]!, nBase[k + 2]!, ...uvAt(p, i / nu, j / nv), o.color, i / nu, j / nv, o.skin, c);
    }
    const casting = Math.round((o.cast ?? 1) * nv) * nu * 6;
    tris.forEach((t, i) => (i < casting ? this.idx : this.idxQuiet).push(start + t));
    if (this.morphing) SHAPES.forEach((shape, m) => {
      const mp = this.mPos[m]!, mn = this.mNor[m]!;
      if (!o.morph) { for (let i = 0; i < count * 3; i++) { mp.push(0); mn.push(0); } return; }
      const a = sample(shape);
      const n = normals(a);
      for (let i = 0; i < count * 3; i++) { mp.push(a[i]! - base[i]!); mn.push(n[i]! - nBase[i]!); }
    });
  }

  /** Mesh an implicit surface with surface nets. `place` maps sculpting space to the bind pose. */
  implicit(sdf: Sdf, min: Vector3, max: Vector3, cell: number, color: ColorFn | Color, skin: SkinFn, place?: (p: Vector3, isNormal: boolean) => void, uvScale = 12, casts = true) {
    const nx = Math.ceil((max.x - min.x) / cell), ny = Math.ceil((max.y - min.y) / cell), nz = Math.ceil((max.z - min.z) / cell);
    const sx = nx + 1, sxy = sx * (ny + 1);
    const f = new Float32Array(sxy * (nz + 1));
    for (let k = 0, q = 0; k <= nz; k++) for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, q++) {
      f[q] = sdf(min.x + i * cell, min.y + j * cell, min.z + k * cell);
    }
    const ids = new Int32Array(f.length).fill(-1);
    const start = this.count;
    const p = new Vector3(), n = new Vector3(), c = new Color();
    let made = 0;
    const index = casts ? this.idx : this.idxQuiet;
    const flipped = place !== undefined && isMirror(place);
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const o = i + j * sx + k * sxy;
      let cnt = 0;
      p.set(0, 0, 0);
      for (let a = 0; a < 8; a++) for (let ax = 1; ax < 8; ax <<= 1) {
        if (a & ax) continue;
        const b = a | ax;
        const fa = f[o + (a & 1) + ((a >> 1) & 1) * sx + (a >> 2) * sxy]!;
        const fb = f[o + (b & 1) + ((b >> 1) & 1) * sx + (b >> 2) * sxy]!;
        if (fa < 0 === fb < 0) continue;
        const t = fa / (fa - fb);
        p.x += (a & 1) + (ax === 1 ? t : 0);
        p.y += ((a >> 1) & 1) + (ax === 2 ? t : 0);
        p.z += (a >> 2) + (ax === 4 ? t : 0);
        cnt++;
      }
      if (!cnt) continue;
      p.multiplyScalar(1 / cnt).add(v0.set(i, j, k)).multiplyScalar(cell).add(min);
      for (let it = 0; it < 2; it++) { gradient(sdf, p, n); p.addScaledVector(n, -sdf(p.x, p.y, p.z) * 0.9); }
      gradient(sdf, p, n);
      const u = (p.x + p.z) * uvScale, v = (p.y + p.z * 0.3) * uvScale;
      if (typeof color === 'function') color(p, u, v, c); else c.copy(color);
      place?.(p, false);
      place?.(n, true);
      ids[o] = made++;
      this.vertex(p, n.x, n.y, n.z, u, v, c.clone(), u, v, skin, c);
    }
    const quad = (a: number, b: number, d: number, e: number, flip: boolean) => {
      const q = [ids[a]!, ids[b]!, ids[d]!, ids[e]!].map((i) => i + start);
      if (flip === flipped) index.push(q[0]!, q[2]!, q[1]!, q[0]!, q[3]!, q[2]!);
      else index.push(q[0]!, q[1]!, q[2]!, q[0]!, q[2]!, q[3]!);
    };
    for (let k = 1; k < nz; k++) for (let j = 1; j < ny; j++) for (let i = 1; i < nx; i++) {
      const o = i + j * sx + k * sxy;
      const inside = f[o]! < 0;
      if (inside !== f[o + 1]! < 0) quad(o, o - sx, o - sx - sxy, o - sxy, inside);
      if (inside !== f[o + sx]! < 0) quad(o, o - sxy, o - sxy - 1, o - 1, inside);
      if (inside !== f[o + sxy]! < 0) quad(o, o - 1, o - 1 - sx, o - sx, inside);
    }
    for (const m of this.mPos) for (let i = 0; i < made * 3; i++) m.push(0);
    for (const m of this.mNor) for (let i = 0; i < made * 3; i++) m.push(0);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
    g.setAttribute('skinIndex', new Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new Float32BufferAttribute(this.sw, 4));
    const index = [...this.idx, ...this.idxQuiet];
    g.setIndex(new BufferAttribute(this.count > 65535 ? new Uint32Array(index) : new Uint16Array(index), 1));
    if (this.morphing) {
      g.morphTargetsRelative = true;
      g.morphAttributes.position = this.mPos.map((a) => new Float32BufferAttribute(a, 3));
      g.morphAttributes.normal = this.mNor.map((a) => new Float32BufferAttribute(a, 3));
    }
    return g;
  }

  private vertex(p: Vector3, nx: number, ny: number, nz: number, s: number, t: number, color: ColorFn | Color, u: number, v: number, skin: SkinFn, c: Color) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(nx, ny, nz);
    this.uvs.push(s, t);
    if (typeof color === 'function') color(p, u, v, c); else c.copy(color);
    this.col.push(c.r, c.g, c.b);
    this.skinOut.reset();
    skin(p, this.skinOut);
    this.skinOut.normalise();
    this.si.push(...this.skinOut.bone);
    this.sw.push(...this.skinOut.weight);
  }

  private isInsideOut(a: Float32Array, tris: number[], o: GridOptions) {
    const ref = new Vector3();
    if (o.ref) ref.copy(o.ref);
    else {
      for (let i = 0; i < a.length; i += 3) { ref.x += a[i]!; ref.y += a[i + 1]!; ref.z += a[i + 2]!; }
      ref.multiplyScalar(3 / a.length);
    }
    let s = 0;
    for (let t = 0; t < tris.length; t += 3) {
      v0.fromArray(a, tris[t]! * 3);
      v1.fromArray(a, tris[t + 1]! * 3).sub(v0);
      v2.fromArray(a, tris[t + 2]! * 3).sub(v0);
      v1.cross(v2);
      s += v1.dot(o.facing ?? v3.copy(v0).sub(ref));
    }
    return s < 0;
  }
}

function isMirror(place: (p: Vector3, isNormal: boolean) => void) {
  const x = new Vector3(1, 0, 0), y = new Vector3(0, 1, 0), z = new Vector3(0, 0, 1);
  place(x, true); place(y, true); place(z, true);
  return x.cross(y).dot(z) < 0;
}

function vertexNormals(a: Float32Array, tris: number[]) {
  const n = new Float32Array(a.length);
  for (let t = 0; t < tris.length; t += 3) {
    const i = tris[t]! * 3, j = tris[t + 1]! * 3, k = tris[t + 2]! * 3;
    v0.fromArray(a, i);
    v1.fromArray(a, j).sub(v0);
    v2.fromArray(a, k).sub(v0);
    v1.cross(v2);
    for (const q of [i, j, k]) { n[q]! += v1.x; n[q + 1]! += v1.y; n[q + 2]! += v1.z; }
  }
  return n;
}

function normalise(n: Float32Array) {
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i]!, n[i + 1]!, n[i + 2]!) || 1;
    n[i]! /= l; n[i + 1]! /= l; n[i + 2]! /= l;
  }
  return n;
}
