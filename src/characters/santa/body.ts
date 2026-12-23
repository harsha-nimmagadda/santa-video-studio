/** Coat, belt, trousers, boots, arms, mittens, hat and all fur trim. */
import { Color, Quaternion, Vector3 } from 'three';
import { PartBuilder, rigid, type SkinFn } from './geometry';
import { clamp01, curve1, curve3, gauss, lerp, sdCapsule, sdEllipsoid, smax, smin, smoothstep, wool } from './math';
import { ARM_BIND, armBind, B, FOOT_X, FORE, HAT_SPINE, skinArm, skinHat, skinTorso, UPPER } from './rig';
import { COAT, coatFront, coatPoint, HEAD } from './shape';
import { furColor } from './face';
import { FINGER_SHAPES } from './hands';

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
const RED = new Color('#c8141c'), RED_DEEP = new Color('#7d0711'), GREEN = new Color('#2b8248'), GREEN_DEEP = new Color('#0e4425');
const BLACK = new Color('#1c1614'), BOOT = new Color('#2a1d18'), SOLE = new Color('#0f0b0a'), GOLD = new Color('#ffc23d');
const TAU = Math.PI * 2;
const LUMP = 38;

/** Fur tube swept along a closed or open path with a woolly surface. */
function furTube(fur: PartBuilder, o: {
  nu: number; nv: number; closed: boolean; cast?: boolean; skin: SkinFn; minor: number; flat?: number; length: number;
  /** centre, outward and "up" axes of the cross-section at t */
  frame(t: number, c: Vector3, out: Vector3, up: Vector3): void;
}) {
  const c = V(0, 0, 0), n = V(0, 0, 0), up = V(0, 0, 0), q = V(0, 0, 0);
  fur.grid({
    nu: o.nu, nv: o.nv, closedU: true, closedV: o.closed, cast: o.cast ? 1 : 0, skin: o.skin, uv: [Math.max(1, Math.round((o.minor * TAU) / 0.13)), Math.round(o.length / 0.13)],
    pos(u, v, _s, out) {
      // v runs along the tube; close it exactly.
      o.frame(o.closed && v === 1 ? 0 : v, c, n, up);
      const a = u * TAU, cap = o.closed ? 1 : Math.pow(clamp01(Math.sin(v * Math.PI) * 6), 0.5);
      out.copy(c).addScaledVector(n, Math.cos(a) * o.minor * (o.flat ?? 1) * cap).addScaledVector(up, Math.sin(a) * o.minor * cap);
      const k = (wool(out.x, out.y, out.z, LUMP) - 0.45) * 0.017 * cap;
      q.subVectors(out, c);
      if (q.lengthSq() > 1e-9) out.addScaledVector(q.normalize(), k);
    },
    color: (p, _u, _v, col) => furColor(p, col),
  });
}

export function buildCoat(felt: PartBuilder, fur: PartBuilder, leather: PartBuilder, gold: PartBuilder) {
  felt.grid({
    nu: 64, nv: 34, closedU: true, skin: skinTorso, uv: [14, 6], ref: V(0, 0.65, 0),
    pos(u, v, _s, out) {
      const a = u * TAU, y = lerp(COAT.hem, COAT.neck, v);
      // Gathers above and below the belt, and soft pleats in the skirt.
      const skirt = 1 - smoothstep(0.3, 0.47, y);
      const gather = gauss((y - 0.59) / 0.05) + 0.7 * gauss((y - 0.42) / 0.05);
      const fold = 0.0035 * gather * Math.sin(a * 17 + Math.sin(a * 3) * 1.5) + 0.006 * skirt * Math.sin(a * 11);
      coatPoint(a, y, fold - 0.014 * gauss((y - COAT.belt) / 0.045), out);
    },
    color(p, _u, _v, c) {
      const neck = smoothstep(0.86, 0.99, p.y) * smoothstep(-0.05, 0.12, p.z);
      const belt = gauss((p.y - COAT.belt) / 0.055);
      c.copy(RED).lerp(RED_DEEP, clamp01(0.7 * neck + 0.55 * belt));
    },
  });
  furTube(fur, {
    nu: 12, nv: 128, closed: true, skin: skinTorso, minor: 0.044, length: 2.1,
    frame(t, c, n, up) { coatPoint(t * TAU, COAT.hem + 0.012, -0.004, c); n.set(Math.sin(t * TAU), 0, Math.cos(t * TAU)); up.set(0, 1, 0); },
  });
  furTube(fur, { // front placket
    nu: 12, nv: 50, closed: false, skin: skinTorso, minor: 0.04, flat: 0.42, length: 0.66,
    frame(t, c, n, up) { const y = lerp(COAT.hem + 0.03, 0.94, t); c.set(0, y, coatFront(y) - 0.002 - 0.03 * gauss((y - COAT.belt) / 0.04)); n.set(0, 0, 1); up.set(1, 0, 0); },
  });
  furTube(fur, { // collar, mostly behind the beard
    nu: 9, nv: 48, closed: true, skin: rigid(B.chest), minor: 0.045, length: 1,
    frame(t, c, n, up) { const a = t * TAU; n.set(Math.sin(a), 0.5, Math.cos(a)).normalize(); up.set(-Math.sin(a) * 0.5, 1, -Math.cos(a) * 0.5).normalize(); c.set(Math.sin(a) * 0.165, 0.975 - 0.02 * Math.cos(a), Math.cos(a) * 0.14 + 0.005); },
  });
  // Belt: a rounded strap following the coat.
  const beltHalf = 0.04;
  leather.grid({
    nu: 12, nv: 72, closedU: true, closedV: true, cast: 0, skin: skinTorso,
    pos(u, v, _s, out) {
      const b = u * TAU, sx = Math.sign(Math.cos(b)) * Math.pow(Math.abs(Math.cos(b)), 0.45), sy = Math.sign(Math.sin(b)) * Math.pow(Math.abs(Math.sin(b)), 0.45);
      coatPoint((v === 1 ? 0 : v) * TAU, COAT.belt + sy * beltHalf, 0.004 + sx * 0.011, out);
    },
    color: BLACK,
  });
  const z = coatFront(COAT.belt) + 0.022;
  gold.grid({ // buckle frame, a rounded square bent around the belly
    nu: 10, nv: 56, closedU: true, closedV: true, cast: 0, skin: skinTorso,
    pos(u, v, _s, out) {
      const a = (v === 1 ? 0 : v) * TAU, b = u * TAU;
      const p = (x: number) => Math.sign(x) * Math.pow(Math.abs(x), 0.42);
      const cx = p(Math.cos(a)), cy = p(Math.sin(a)), r = Math.cos(b) * 0.0095;
      const x = cx * (0.066 + r), y = cy * (0.056 + r);
      out.set(x, COAT.belt + y, z - x * x * 1.6 + Math.sin(b) * 0.0095);
    },
    color: GOLD,
  });
  gold.grid({
    nu: 8, nv: 10, closedU: true, cast: 0, skin: skinTorso,
    pos(u, v, _s, out) {
      const b = u * TAU, x = lerp(-0.062, 0.018, v), r = 0.0075 * Math.sqrt(clamp01(Math.min(v, 1 - v) * 8));
      out.set(x, COAT.belt + Math.cos(b) * r, z + 0.006 - x * x * 1.6 + Math.sin(b) * r);
    },
    color: GOLD,
  });
}

export function buildLegs(felt: PartBuilder, leather: PartBuilder, fur: PartBuilder) {
  for (const s of [1, -1]) {
    const cx = s * FOOT_X, foot = B[s > 0 ? 'footL' : 'footR'];
    felt.grid({
      nu: 20, nv: 6, closedU: true, uv: [5, 2],
      skin: (p, out) => { const h = smoothstep(0.2, 0.34, p.y); out.add(foot, 1 - h); out.add(B.hips, h); },
      pos(u, v, _s, out) { const a = u * TAU, y = lerp(0.17, 0.38, v), r = 0.108 + 0.01 * Math.sin(v * 3); out.set(cx + Math.sin(a) * r, y, Math.cos(a) * r - 0.005); },
      color: RED_DEEP,
    });
    leather.implicit(
      (x, y, z) => {
        let d = sdCapsule(x, y, z, 0, 0.09, 0, 0, 0.2, 0, 0.098);
        d = smin(d, sdEllipsoid(x, y, z, 0.008, 0.07, 0.085, 0.108, 0.088, 0.135), 0.07);
        d = smax(d, -y + 0.004, 0.016);
        d = Math.min(d, smax(sdEllipsoid(x, y, z, 0.006, 0.02, 0.06, 0.122, 0.06, 0.172), Math.abs(y - 0.016) - 0.014, 0.012)); // welt
        return smax(d, y - 0.21, 0.01);
      },
      V(-0.15, -0.02, -0.14), V(0.15, 0.23, 0.26), 0.017,
      (p, _u, _v, c) => { c.copy(p.y < 0.031 ? SOLE : BOOT); },
      rigid(foot),
      (p, isNormal) => {
        const a = 0.22, x = p.x * Math.cos(a) + p.z * Math.sin(a), z = -p.x * Math.sin(a) + p.z * Math.cos(a);
        p.set(s * x, p.y, z);
        if (!isNormal) p.x += cx;
      },
    );
    furTube(fur, {
      nu: 9, nv: 36, closed: true, skin: rigid(foot), minor: 0.032, length: 0.7,
      frame(t, c, n, up) { const a = t * TAU; c.set(cx + Math.sin(a) * 0.1, 0.205, Math.cos(a) * 0.1); n.set(Math.sin(a), 0, Math.cos(a)); up.set(0, 1, 0); },
    });
  }
}

/** Palm and thumb mound in hand space (see hands.ts); the fingers are separate tubes rooted inside it. */
const palmSdf = (x: number, y: number, z: number) => {
  let d = sdEllipsoid(x, y, z, 0, 0.05, 0, 0.062, 0.06, 0.029);
  d = smin(d, sdCapsule(x, y, z, -0.04, 0.076, -0.002, 0.042, 0.084, -0.002, 0.0215), 0.02);
  d = smin(d, sdCapsule(x, y, z, 0.018, 0.02, 0.01, 0.04, 0.034, 0.012, 0.021), 0.02);
  return smin(d, sdCapsule(x, y, z, 0, -0.012, 0, 0, 0.02, 0, 0.041), 0.03);
};

function buildGlove(felt: PartBuilder, s: number, wrist: Vector3) {
  const n = s > 0 ? 'L' : 'R';
  felt.implicit(palmSdf, V(-0.085, -0.075, -0.066), V(0.085, 0.13, 0.066), 0.0115,
    (p, _u, _v, c) => { c.copy(GREEN).lerp(GREEN_DEEP, 0.6 * (1 - smoothstep(-0.02, 0.04, p.y)) + 0.3 * smoothstep(0.085, 0.105, p.y)); }, rigid(B[`hand${n}`]),
    (p, isNormal) => { p.x *= -s; if (!isNormal) p.add(wrist); });
  FINGER_SHAPES.forEach((shape, f) => {
    const dir = shape.dir.clone(), ex = V(dir.y, -dir.x, 0), first = B[`f${n}${f}0`];
    const [l0, l1, l2] = shape.lengths, r = shape.radius, end = l0 + l1 + l2 + r, joints = [l0, l0 + l1];
    // Rings gather around the joints, where the bend happens. The root is a ball, so a bent knuckle stays round.
    const rows = [-r, -r * 0.75, -r * 0.3, l0 * 0.45, l0 - 0.009, l0, l0 + 0.009, l0 + l1 - 0.008, l0 + l1, l0 + l1 + 0.008, l0 + l1 + l2 * 0.75, end - r * 0.62, end - r * 0.2, end];
    felt.grid({
      nu: 10, nv: rows.length - 1, closedU: true, uv: [2, 2],
      pos(u, v, _s, out) {
        const t = rows[Math.round(v * (rows.length - 1))], a = u * TAU;
        const cap = t > end - r ? Math.sqrt(Math.max(0, 1 - ((t - end + r) / r) ** 2)) : t < 0 ? Math.sqrt(1 - (t / r) ** 2) : 1;
        const w = r * cap * (t > l0 + l1 + l2 * 0.5 ? 1.04 : 1);
        out.copy(shape.root).addScaledVector(dir, t).addScaledVector(ex, Math.cos(a) * w);
        out.z += Math.sin(a) * w;
        out.x *= -s;
        out.add(wrist);
      },
      // Seams between neighbouring fingers and at the roots stay dark, so they separate at video size.
      color(_p, u, v, c) { c.copy(GREEN).lerp(GREEN_DEEP, clamp01(0.75 * Math.abs(Math.cos(u * TAU)) ** 3 + 0.5 * (1 - smoothstep(0.1, 0.35, v)))); },
      skin(p, out) {
        const t = (-s * (p.x - wrist.x) - shape.root.x) * dir.x + (p.y - wrist.y - shape.root.y) * dir.y;
        const a = smoothstep(joints[0] - 0.012, joints[0] + 0.012, t), b = smoothstep(joints[1] - 0.011, joints[1] + 0.011, t);
        out.add(first, 1 - a);
        out.add(first + 1, a * (1 - b));
        out.add(first + 2, b);
      },
    });
  });
}

export function buildArms(felt: PartBuilder, fur: PartBuilder) {
  const len = UPPER + FORE;
  for (const s of [1, -1]) {
    const axis = ARM_BIND.clone();
    axis.x *= s;
    const q = new Quaternion().setFromUnitVectors(V(0, 1, 0), axis);
    const ex = V(1, 0, 0).applyQuaternion(q), ez = V(0, 0, 1).applyQuaternion(q), o = armBind(s, 0, V(0, 0, 0));
    const skin = skinArm(s);
    const radius = [0.097, 0.09, 0.083, 0.079, 0.077, 0.077, 0.079, 0.08, 0.07];
    felt.grid({
      nu: 24, nv: 32, closedU: true, skin, uv: [4, 4],
      pos(u, v, _s, out) {
        // The first part is a dome centred on the shoulder, so any arm direction stays closed.
        const a = u * TAU, along = lerp(-0.09, len, v);
        const dome = along < 0.02 ? Math.sqrt(clamp01(1 - ((along - 0.02) / 0.11) ** 2)) : 1;
        const crease = 0.0035 * gauss((along - len * 0.5) / 0.05) * Math.sin(along * 210);
        const r = v === 0 ? 0 : curve1(radius, clamp01(along / len)) * dome + crease;
        out.copy(o).addScaledVector(axis, along).addScaledVector(ex, Math.cos(a) * r).addScaledVector(ez, Math.sin(a) * r);
      },
      color(_p, _u, v, c) { c.copy(RED).lerp(RED_DEEP, 0.45 * smoothstep(0.86, 0.97, v)); },
    });
    const wrist = armBind(s, 1, V(0, 0, 0));
    furTube(fur, {
      nu: 11, nv: 42, closed: true, cast: true, skin: rigid(B[s > 0 ? 'armL6' : 'armR6']), minor: 0.034, length: 0.6,
      frame(t, c, n, up) { const a = t * TAU; n.copy(ex).multiplyScalar(Math.cos(a)).addScaledVector(ez, Math.sin(a)); up.copy(axis); c.copy(wrist).addScaledVector(axis, -0.03).addScaledVector(n, 0.06); },
    });
    buildGlove(felt, s, wrist);
  }
}

export function buildHat(felt: PartBuilder, fur: PartBuilder) {
  const spine = HAT_SPINE.map((p) => p.clone().add(HEAD));
  const radius = [0.232, 0.222, 0.18, 0.132, 0.092, 0.06, 0.034];
  const rows = 34, at: Vector3[] = [], ex: Vector3[] = [], ez: Vector3[] = [];
  const t0 = V(0, 0, 0), t1 = V(0, 0, 0), q = new Quaternion(), last = V(0, 1, 0), x = V(1, 0, 0), z = V(0, 0, 1);
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    curve3(spine, Math.max(0, t - 0.02), t0);
    curve3(spine, Math.min(1, t + 0.02), t1).sub(t0).normalize();
    q.setFromUnitVectors(last, t1);
    last.copy(t1); x.applyQuaternion(q); z.applyQuaternion(q);
    at.push(curve3(spine, t, V(0, 0, 0))); ex.push(x.clone()); ez.push(z.clone());
  }
  felt.grid({
    nu: 44, nv: rows, closedU: true, skin: skinHat, uv: [8, 5], ref: spine[2],
    pos(u, v, _s, out) {
      const j = Math.round(v * rows), a = u * TAU;
      const bend = smoothstep(0.3, 0.5, v) * (1 - smoothstep(0.75, 0.95, v));
      const inner = clamp01(Math.cos(a)); // folds gather on the inside of the flop
      const r = curve1(radius, v) * (1 + 0.075 * bend * inner * Math.sin(v * 62) + 0.018 * Math.sin(a * 5 + v * 9) * (1 - v));
      out.copy(at[j]!).addScaledVector(ex[j]!, Math.cos(a) * r).addScaledVector(ez[j]!, Math.sin(a) * r * 0.97);
    },
    color(_p, _u, v, c) { c.copy(RED).lerp(RED_DEEP, 0.6 * (1 - smoothstep(0.02, 0.2, v))); },
  });
  furTube(fur, {
    nu: 15, nv: 108, closed: true, cast: true, skin: rigid(B.head), minor: 0.047, length: 1.5,
    frame(t, c, n, up) {
      const a = t * TAU;
      n.set(Math.sin(a), 0, Math.cos(a)); up.set(0, 1, 0);
      c.set(Math.sin(a) * 0.222, 0.19 + 0.032 * Math.cos(a), Math.cos(a) * 0.212 - 0.008).add(HEAD);
    },
  });
  const tip = spine[6]!.clone().add(V(0.012, -0.045, 0.01));
  fur.grid({
    nu: 32, nv: 20, closedU: true, skin: rigid(B.pompom), uv: [3, 2], ref: tip,
    pos(u, v, _s, out) {
      const a = u * TAU, e = v * Math.PI;
      out.set(Math.sin(e) * Math.cos(a), Math.cos(e), Math.sin(e) * Math.sin(a));
      const r = 0.06 + 0.02 * wool(out.x * 0.06 + 3, out.y * 0.06, out.z * 0.06, LUMP);
      out.multiplyScalar(r).add(tip);
    },
    color: (p, _u, _v, c) => furColor(p, c),
  });
}
