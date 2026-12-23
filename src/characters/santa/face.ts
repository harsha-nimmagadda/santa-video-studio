/** Head, eyes, mouth and every hair part. Coordinates are relative to HEAD until placed. */
import { Color, Vector3 } from 'three';
import { PartBuilder, rigid, type SkinFn } from './geometry';
import { clamp01, curve1, curve3, gauss, gradient, hash, lerp, rayHit, sdEllipsoid, smax, smoothstep, wool } from './math';
import { B, skinBeard } from './rig';
import { beardSdf, deformHair, EYE, HEAD, headSdf, lipContour, MOUTH_Y, NEUTRAL, type Shape } from './shape';

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
/** Sculpting rays start here: well forward, so the nose has almost no undercut. */
const CORE = V(0, -0.02, 0.09);
const SKIN = new Color('#fac4a7'), ROSE = new Color('#f0606a'), LID = new Color('#f6b9a0'), LASH = new Color('#6b3d2e');
const HAIR = new Color('#ffffff'), HAIR_DEEP = new Color('#d3d3dc');

export function buildHead(skin: PartBuilder) {
  const cache = new Map<Shape, ReturnType<typeof headSdf>>();
  const still = new Map<number, Vector3>(); // unmorphed surface, reused by every shape that leaves the skin alone
  const d = V(0, 0, 0), core = CORE.clone().add(HEAD);
  skin.grid({
    nu: 80, nv: 46, closedU: true, morph: true, cast: 0.37, ref: HEAD, skin: rigid(B.head),
    pos(u, v, s, out) {
      const a = u * Math.PI * 2, phi = Math.PI * Math.pow(v, 1.15);
      const key = u + v * 1000, known = still.get(key);
      if (known && (phi > 2.2 || !(s.smileL + s.smileR + s.puff + s.squintL + s.squintR))) { out.copy(known); return; }
      let sdf = cache.get(s);
      if (!sdf) cache.set(s, (sdf = headSdf(s)));
      d.set(Math.sin(phi) * Math.cos(a), Math.sin(phi) * Math.sin(a), Math.cos(phi));
      out.copy(d).multiplyScalar(rayHit(sdf, CORE, d, known ? known.distanceTo(core) + 0.035 : 0.4)).add(CORE).add(HEAD);
      if (!known) still.set(key, out.clone());
    },
    color(p, _u, _v, c) {
      const x = Math.abs(p.x), y = p.y - HEAD.y, z = p.z - HEAD.z;
      const cheek = gauss((x - 0.118) / 0.055) * gauss((y + 0.042) / 0.048);
      const nose = gauss(x / 0.045) * gauss((y + 0.032) / 0.04) * smoothstep(0.2, 0.24, z);
      const socket = gauss((x - EYE.x) / 0.05) * gauss((y - EYE.y) / 0.05);
      c.copy(SKIN).lerp(ROSE, clamp01(cheek * 0.8 + nose * 0.62)).lerp(LID, socket * 0.5);
    },
  });
  for (const side of [1, -1]) {
    skin.implicit(
      (x, y, z) => smax(sdEllipsoid(x, y, z, 0, 0, 0, 0.02, 0.05, 0.036), -sdEllipsoid(x, y, z, 0.022, 0.006, 0.006, 0.014, 0.034, 0.02), 0.012),
      V(-0.03, -0.06, -0.05), V(0.03, 0.06, 0.05), 0.0085,
      (p, _u, _v, c) => { c.copy(SKIN).lerp(ROSE, p.x > 0.004 ? 0.5 : 0.3); },
      rigid(B.head),
      (p, isNormal) => {
        const a = 0.5, x = p.x * Math.cos(a) + p.z * Math.sin(a), z = -p.x * Math.sin(a) + p.z * Math.cos(a);
        p.set(side * x, p.y, z);
        if (!isNormal) p.add(HEAD).add(V(side * 0.228, 0.0, -0.022));
      },
      12, false,
    );
    buildLids(skin, side);
  }
}
const headSdf0 = headSdf(NEUTRAL);

/** Lids are hemispheres whose cut edge sweeps over the eyeball. Built with the edge level (elevation 0). */
function buildLids(skin: PartBuilder, side: number) {
  const centre = V(side * EYE.x, EYE.y, EYE.z).add(HEAD);
  const n = side > 0 ? 'L' : 'R';
  for (const up of [1, -1]) {
    const bone = up > 0 ? B[`lidU${n}`] : B[`lidD${n}`];
    const r = EYE.r * (up > 0 ? 1.085 : 1.065);
    skin.grid({
      nu: 24, nv: 9, ref: centre, cast: 0, skin: rigid(bone),
      // u sweeps corner to corner across the front, v from the edge over the top.
      pos(u, v, _s, out) {
        const a = lerp(-0.18, Math.PI + 0.18, u), e = v * 1.9;
        out.set(-Math.cos(a) * r, up * Math.sin(e) * Math.sin(a) * r, Math.cos(e) * Math.sin(a) * r);
        out.add(centre);
      },
      color: (_p, _u, v, c) => { c.copy(LID).lerp(SKIN, smoothstep(0.1, 0.7, v)); },
    });
    const t = up > 0 ? 0.0062 : 0.0032;
    skin.grid({ // rounded rim, dark like lashes on the upper lid
      nu: 24, nv: 7, cast: 0, skin: rigid(bone),
      pos(u, v, _s, out) {
        const a = lerp(-0.1, Math.PI + 0.1, u), b = v * Math.PI * 2;
        const w = t * (0.45 + 0.55 * Math.sin(clamp01(u) * Math.PI));
        const rr = r - t * 0.25 + Math.cos(b) * w;
        out.set(-Math.cos(a) * rr, Math.sin(b) * w, Math.sin(a) * rr).add(centre);
      },
      color: up > 0 ? LASH : LID,
    });
  }
}

export function buildEyes(eyes: PartBuilder, glint: PartBuilder) {
  for (const side of [1, -1]) {
    const c = V(side * EYE.x, EYE.y, EYE.z).add(HEAD);
    const bone = B[side > 0 ? 'eyeL' : 'eyeR'];
    eyes.grid({
      nu: 28, nv: 14, closedU: true, ref: c, skin: rigid(bone), color: new Color(1, 1, 1),
      uv: (p) => (p.z < c.z ? [0.5 + 0.49 * Math.sign(p.x - c.x), 0.5] : [0.5 + ((p.x - c.x) / EYE.r) * 0.49, 0.5 + ((p.y - c.y) / EYE.r) * 0.49]),
      pos(u, v, _s, out) {
        const a = u * Math.PI * 2, e = Math.pow(v, 0.9) * 2.1;
        out.set(Math.cos(a) * Math.sin(e), Math.sin(a) * Math.sin(e), Math.cos(e)).multiplyScalar(EYE.r).add(c);
      },
    });
    // One large and one small catchlight, both from the same side, just proud of the eyeball.
    for (const [dx, dy, size] of [[-0.2, 0.25, 0.0112], [0.21, -0.19, 0.005]] as const) {
      const dir = V(dx, dy, Math.sqrt(1 - dx * dx - dy * dy)), t = V(0, 1, 0).cross(dir).normalize(), b = dir.clone().cross(t);
      glint.grid({
        nu: 14, nv: 1, closedU: true, facing: V(0, 0, 1), skin: rigid(bone), color: new Color(1, 1, 1),
        pos(u, v, _s, out) {
          const a = u * Math.PI * 2;
          out.copy(dir).multiplyScalar(EYE.r * 1.022).addScaledVector(t, Math.cos(a) * size * v).addScaledVector(b, Math.sin(a) * size * v * 1.15).add(c);
        },
      });
    }
  }
}

export function buildMouth(mouth: PartBuilder) {
  const lip = new Color('#dc8474'), wet = new Color('#b34a48'), dark = new Color('#641a20'), deep = new Color('#3a0b10');
  const rings: [off: number, dz: number, c: Color][] = [
    [0.02, -0.012, lip], [0.0125, -0.002, lip], [0.0075, 0.0045, lip], [0.003, 0.0045, lip], [0, 0.0005, wet],
    [0.002, -0.009, dark], [0.006, -0.03, dark], [0.0, -0.058, deep], [0, -0.072, deep],
  ];
  const mid = V(0, 0, 0), q = V(0, 0, 0);
  mouth.grid({
    nu: 44, nv: rings.length - 1, closedU: true, morph: true, facing: V(0, 0, 1), skin: rigid(B.head),
    pos(u, v, s, out) {
      const i = Math.round(v * (rings.length - 1)), [off, dz] = rings[i]!;
      const a = u * Math.PI * 2;
      lipContour(a, off, dz, s, out);
      if (i === rings.length - 1) {
        lipContour(Math.PI / 2, 0, dz, s, mid);
        lipContour(-Math.PI / 2, 0, dz, s, q);
        out.copy(mid.add(q).multiplyScalar(0.5));
      }
      out.add(HEAD);
    },
    color: (_p, _u, v, c) => { c.copy(rings[Math.round(v * (rings.length - 1))]![2]); },
  });
  // Upper teeth: one friendly band with faint divisions.
  mouth.grid({
    nu: 40, nv: 10, closedU: false, morph: true, facing: V(0, 0, 1), skin: rigid(B.head),
    pos(u, v, s, out) {
      const x = lerp(-0.043, 0.043, u), t = v * Math.PI;
      const smile = x > 0 ? s.smileL : s.smileR;
      const gap = Math.pow(Math.abs(Math.sin((x / 0.0135 + 0.5) * Math.PI)), 0.25);
      const h = 0.0125 * Math.sqrt(Math.max(0, 1 - Math.abs(x / 0.0431) ** 5)); // rounded ends
      out.set(x, MOUTH_Y + 0.004 + h * Math.cos(t) + 0.006 * smile * (x / 0.043) ** 2, 0.203 - 2.7 * x * x + 0.007 * Math.sin(t) * (0.8 + 0.2 * gap) + 0.012 * s.pucker).add(HEAD);
    },
    color: new Color('#fff6e8'),
  });
  mouth.grid({
    nu: 18, nv: 10, closedU: true, morph: true, skin: rigid(B.head),
    pos(u, v, s, out) {
      const a = u * Math.PI * 2, e = v * Math.PI;
      const x = Math.sin(e) * Math.cos(a), z = Math.cos(e), y = Math.sin(e) * Math.sin(a);
      const groove = 0.0035 * gauss(x / 0.25) * (y > 0 ? 1 : 0);
      out.set(x * (0.031 - 0.012 * s.pucker), MOUTH_Y - 0.012 + y * 0.012 - groove - 0.043 * s.jaw - 0.006 * s.funnel, 0.178 + z * 0.028 - 0.004 * s.jaw).add(HEAD);
    },
    color: new Color('#d9626a'),
  });
}

interface Lock {
  /** Centre line, face space. */
  path: Vector3[];
  width: number;
  thickness: number;
  /** Which way the flat side faces. */
  normal: Vector3 | ((p: Vector3, out: Vector3) => void);
  skin: SkinFn;
  morph: boolean;
  nu?: number;
  nv?: number;
  /** 0..1 darkness at the root. */
  shade?: number;
  cast?: boolean;
  /** Width along the lock. */
  profile?: readonly number[];
}
const LOCK_PROFILE = [0.35, 0.86, 1, 0.98, 0.84, 0.56, 0.05];

/** One sculpted curl: a flattened, grooved teardrop swept along a curve. */
function addLock(hair: PartBuilder, o: Lock) {
  const nv = o.nv ?? 9, nu = o.nu ?? 10;
  const at: Vector3[] = [], sides: Vector3[] = [], ups: Vector3[] = [];
  const t1 = V(0, 0, 0), t0 = V(0, 0, 0), up = V(0, 0, 0);
  for (let j = 0; j <= nv; j++) {
    const t = j / nv, p = curve3(o.path, t, V(0, 0, 0));
    curve3(o.path, Math.max(0, t - 0.03), t0);
    curve3(o.path, Math.min(1, t + 0.03), t1).sub(t0).normalize();
    if (typeof o.normal === 'function') o.normal(p, up); else up.copy(o.normal);
    up.addScaledVector(t1, -up.dot(t1)).normalize();
    at.push(p); ups.push(up.clone()); sides.push(t1.clone().cross(up).normalize());
  }
  const profile = o.profile ?? LOCK_PROFILE;
  hair.grid({
    nu, nv, closedU: true, morph: o.morph, cast: o.cast ? 1 : 0, uv: [2, 1],
    skin: (p, out) => o.skin(p, out),
    pos(u, v, s, out) {
      const j = Math.round(v * nv), a = u * Math.PI * 2;
      const w = Math.max(0, curve1(profile, v)), ca = Math.cos(a), sa = Math.sin(a);
      const groove = 1 - 0.16 * gauss(ca / 0.2) * (sa > 0 ? 1 : 0); // crease along the crown
      out.copy(at[j]!)
        .addScaledVector(sides[j]!, ca * w * o.width * 0.5)
        .addScaledVector(ups[j]!, sa * groove * Math.pow(w, 0.8) * o.thickness * 0.5);
      if (o.morph) deformHair(out, s);
      out.add(HEAD);
    },
    color(_p, u, v, c) {
      const crown = Math.sin(u * Math.PI * 2);
      const ao = clamp01((o.shade ?? 0.5) * (1 - smoothstep(0, 0.5, v)) + 0.45 * smoothstep(0.35, -0.7, crown));
      c.copy(HAIR).lerp(HAIR_DEEP, ao);
    },
  });
}

export function buildBeard(hair: PartBuilder) {
  const origin = V(0, -0.2, 0.03), axis = V(0, MOUTH_Y, 0.222).sub(origin).normalize();
  const ex = V(1, 0, 0), ey = axis.clone().cross(ex).normalize();
  const d = V(0, 0, 0), lip = V(0, 0, 0);
  const surface = new Map<number, Vector3>();
  hair.grid({
    nu: 48, nv: 22, closedU: true, morph: true, skin: skinBeard, uv: [14, 3], ref: origin.clone().add(HEAD),
    pos(u, v, s, out) {
      const a = u * Math.PI * 2, key = Math.round(v * 22) * 1000 + Math.round(u * 48);
      let hit = surface.get(key);
      if (!hit) {
        const phi = 0.3 + 2.1 * Math.pow(v, 1.1);
        d.copy(axis).multiplyScalar(Math.cos(phi)).addScaledVector(ex, Math.sin(phi) * Math.cos(a)).addScaledVector(ey, Math.sin(phi) * Math.sin(a));
        hit = d.clone().multiplyScalar(rayHit(beardSdf, origin, d, 0.4)).add(origin);
        surface.set(key, hit);
      }
      deformHair(out.copy(hit), s);
      lipContour(a, 0.013, -0.003, s, lip);
      out.lerp(lip, 1 - smoothstep(0, 0.2, v)).add(HEAD);
    },
    color(p, _u, v, c) { c.copy(HAIR).lerp(HAIR_DEEP, 0.4 - 0.2 * smoothstep(-0.05, 0.1, p.y - HEAD.y) + 0.2 * (1 - smoothstep(0, 0.1, v))); },
  });

  // Tiers of overlapping curls, longest at the bottom, each flowing down and in towards the point.
  const g = V(0, 0, 0), p = V(0, 0, 0), dir = V(0, 0, 0);
  const axisPoint = V(0, 0, 0.04), ray = V(0, 0, 0);
  const tiers = [
    { y: 0.15, n: 3, from: 76, to: 100, len: 0.14 },
    { y: 0.065, n: 3, from: 76, to: 100, len: 0.12 },
    { y: 0.0, n: 3, from: 72, to: 104, len: 0.12 },
    { y: -0.065, n: 5, from: 50, to: 110, len: 0.125 },
    { y: -0.125, n: 7, from: 30, to: 112, len: 0.13 },
    { y: -0.19, n: 8, from: 6, to: 108, len: 0.135 },
    { y: -0.24, n: 7, from: 0, to: 88, len: 0.13 },
    { y: -0.29, n: 5, from: 8, to: 66, len: 0.115 },
  ];
  let seed = 1;
  for (const tier of tiers) for (let i = 0; i < tier.n; i++) for (const side of [1, -1]) {
    seed++;
    if (tier.from === 0 && i === 0 && side < 0) continue; // single centre curl
    const deg = lerp(tier.from, tier.to, i / (tier.n - 1)) + (hash(seed) - 0.5) * 6;
    const az = (side * deg * Math.PI) / 180;
    const y = tier.y + (hash(seed + 50) - 0.5) * 0.02;
    axisPoint.y = y;
    ray.set(Math.sin(az), 0, Math.cos(az));
    p.copy(axisPoint).addScaledVector(ray, rayHit(beardSdf, axisPoint, ray, 0.35));
    const path = [p.clone()];
    const len = tier.len * (0.9 + 0.25 * hash(seed + 90)), curl = (hash(seed + 7) - 0.5) * 1.1 - side * 0.12;
    const steps = 5;
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      gradient(beardSdf, p, g);
      dir.set(-p.x * 1.6 + Math.sin(t * 3.4 + seed) * 0.3 + curl * t * t, -1, 0.12);
      dir.addScaledVector(g, -dir.dot(g) * 0.85).normalize();
      p.addScaledVector(dir, len / steps);
      const lift = 0.006 + 0.016 * t * t;
      const sd = beardSdf(p.x, p.y, p.z);
      if (sd < lift) p.addScaledVector(g, lift - sd);
      path.push(p.clone());
    }
    addLock(hair, {
      path, width: 0.058 + 0.014 * hash(seed + 20), thickness: 0.036, morph: true, skin: skinBeard,
      normal: (q, out) => { gradient(beardSdf, q, out); }, shade: 0.65,
    });
  }
}

export function buildMoustache(hair: PartBuilder) {
  const front = V(0, 0.15, 1);
  for (const s of [1, -1]) {
    const lock = (pts: number[][], width: number, thickness: number, profile: number[], shade = 0.3) => addLock(hair, {
      path: pts.map(([x, y, z]) => V(s * x!, y!, z!)), width, thickness, profile, shade, normal: V(s * 0.35, front.y, 1), morph: true, skin: rigid(B.head), nu: 16, nv: 16, cast: width > 0.05,
    });
    lock([[0.0, -0.086, 0.236], [0.05, -0.1, 0.246], [0.1, -0.122, 0.226], [0.15, -0.128, 0.198], [0.186, -0.104, 0.176], [0.196, -0.072, 0.168]], 0.052, 0.05, [0.5, 0.95, 1, 0.9, 0.62, 0.36, 0.05]);
    lock([[0.0, -0.078, 0.246], [0.045, -0.084, 0.256], [0.092, -0.1, 0.24], [0.135, -0.102, 0.204], [0.16, -0.078, 0.18], [0.158, -0.056, 0.176]], 0.044, 0.044, [0.55, 0.95, 1, 0.88, 0.6, 0.34, 0.05], 0.2);
    lock([[0.004, -0.098, 0.236], [0.035, -0.112, 0.244], [0.07, -0.13, 0.234], [0.105, -0.15, 0.21], [0.128, -0.158, 0.19]], 0.032, 0.036, [0.5, 0.95, 1, 0.8, 0.5, 0.05]);
  }
}

export function buildBrows(hair: PartBuilder) {
  const g = V(0, 0, 0);
  // [start x, start y, end x, end y, arch, width]: a big swoop with shorter tufts breaking its outline.
  const tufts = [
    [0.026, 0.104, 0.146, 0.116, 0.034, 0.042], [0.03, 0.118, 0.112, 0.148, 0.016, 0.03], [0.03, 0.103, 0.094, 0.114, 0.018, 0.027],
    [0.075, 0.13, 0.158, 0.102, 0.018, 0.03], [0.04, 0.124, 0.072, 0.152, 0.006, 0.024],
  ] as const;
  for (const s of [1, -1]) tufts.forEach(([x0, y0, x1, y1, arch, width], n) => {
    const path: Vector3[] = [];
    for (let k = 0; k <= 4; k++) {
      const t = k / 4, q = V(s * lerp(x0, x1, t), lerp(y0, y1, t) + arch * Math.sin(t * Math.PI), 0.2);
      const lift = (n === 0 ? 0.008 : 0.011) + 0.008 * t * t;
      for (let it = 0; it < 12; it++) { const d = headSdf0(q.x, q.y, q.z) - lift; gradient(headSdf0, q, g); q.addScaledVector(g, -d); }
      path.push(q);
    }
    addLock(hair, { path, width, thickness: n === 0 ? 0.042 : 0.032, morph: false, skin: rigid(B[s > 0 ? 'browL' : 'browR']), normal: V(s * 0.35, 0.1, 1), nu: 12, nv: 10, shade: 0.1, profile: [0, 0.8, 1, 0.94, 0.62, 0] });
  });
}

/** Hair showing under the hat behind the ears. */
export function buildHair(hair: PartBuilder) {
  hair.grid({
    nu: 30, nv: 8, skin: rigid(B.head), uv: [12, 1], ref: HEAD,
    pos(u, v, _s, out) {
      const a = lerp(1.75, Math.PI * 2 - 1.75, u), y = lerp(0.17, -0.17, v);
      const r = Math.sqrt(Math.max(0.05, 1 - (y / 0.25) ** 2)) * (1 - 0.25 * smoothstep(0.75, 1, v));
      out.set(Math.sin(a) * 0.238 * r, y, Math.cos(a) * 0.23 * r).add(HEAD);
    },
    color: HAIR_DEEP,
  });
  for (let row = 0; row < 2; row++) for (let i = 0; i < 11; i++) {
    const a = lerp(1.86, Math.PI * 2 - 1.86, (i + (row ? 0 : 0.5)) / (row ? 10 : 11));
    const ox = Math.sin(a), oz = Math.cos(a), y = row ? 0.09 : -0.015, w = (hash(i + row * 20) - 0.5) * 0.03;
    const pts = [0, 0.33, 0.66, 1].map((t) => {
      const yy = y - t * 0.15, r = Math.sqrt(Math.max(0.1, 1 - (yy / 0.27) ** 2)) + 0.03 + 0.05 * t * t;
      return V(ox * 0.238 * r + oz * w * t, yy, oz * 0.228 * r - ox * w * t);
    });
    addLock(hair, { path: pts, width: 0.085, thickness: 0.04, normal: V(ox, 0, oz), skin: rigid(B.head), morph: false, nu: 8, nv: 7, shade: 0.6 });
  }
}

/** Woolly displacement for fur parts: height 0..1 to colour and radius. */
export const furColor = (p: Vector3, c: Color) => { c.copy(HAIR).lerp(HAIR_DEEP, 0.42 * (1 - smoothstep(0.3, 0.9, wool(p.x, p.y, p.z, 38)))); };
