/** Small procedural modelling kit shared by the sets: merged vertex-coloured props, textures, lights, particles. */
import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, ConeGeometry, CylinderGeometry,
  DirectionalLight, DynamicDrawUsage, Euler, ExtrudeGeometry, Group, IcosahedronGeometry, InstancedMesh, Light, Material,
  Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PointLight, Points, PointsMaterial, Quaternion, RepeatWrapping,
  Scene, ShaderMaterial, Shape, SphereGeometry, SRGBColorSpace, Texture, TorusGeometry, Vector2, Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Vec3 } from '../core/types';

/** Deterministic random so a set looks the same every time. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- geometry shorthands ----
// Tessellation follows size: sets are seen at 250-500 px per metre, so small parts need very few sides.
const sides = (r: number) => (r < 0.02 ? 5 : r < 0.04 ? 7 : r < 0.07 ? 9 : r < 0.12 ? 12 : r < 0.2 ? 16 : 20);
/** Rounded (108 triangles) only where the bevel can be seen, otherwise a plain box (12). */
export const box = (w: number, h: number, d: number, r = 0.015): BufferGeometry =>
  r >= 0.012 && Math.min(w, h, d) >= 0.05 && Math.max(w, h, d) >= 0.12
    ? new RoundedBoxGeometry(w, h, d, 1, Math.min(r * 1.4, w / 2.01, h / 2.01, d / 2.01))
    : new BoxGeometry(w, h, d);
export const cyl = (rTop: number, rBottom: number, h: number, seg = sides(Math.max(rTop, rBottom))) => new CylinderGeometry(rTop, rBottom, h, seg);
export const cone = (r: number, h: number, seg = sides(r)) => new ConeGeometry(r, h, seg);
export const ball = (r: number, seg = sides(r)) => new SphereGeometry(r, seg, Math.max(4, Math.round(seg * 0.7)));
export const gem = (r: number, detail = 0) => new IcosahedronGeometry(r, detail);
export const torus = (r: number, tube: number, seg = sides(r) + 4, arc = Math.PI * 2) => new TorusGeometry(r, tube, tube < 0.015 ? 4 : 6, seg, arc);
export function extrude(points: [number, number][], depth: number, bevel = 0.008): BufferGeometry {
  const shape = new Shape(points.map(([x, y]) => new Vector2(x, y)));
  const g = new ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1 });
  g.translate(0, 0, -depth / 2);
  return g;
}
export const starShape = (r: number, inner = 0.45, n = 5): [number, number][] =>
  Array.from({ length: n * 2 }, (_, i) => {
    const a = Math.PI / 2 + (i * Math.PI) / n;
    const rr = i % 2 ? r * inner : r;
    return [Math.cos(a) * rr, Math.sin(a) * rr];
  });

export type Finish = 'matte' | 'gloss' | 'glow';

/** Collects coloured primitives and merges them into one mesh per finish (three draw calls at most). */
export class Props {
  private parts: Record<Finish, BufferGeometry[]> = { matte: [], gloss: [], glow: [] };
  private base = new Matrix4();

  add(g: BufferGeometry, color: string | number, pos: Vec3 = [0, 0, 0], rot: Vec3 = [0, 0, 0], scale: Vec3 | number = 1, finish: Finish = 'matte'): this {
    const src = g.index ? g.toNonIndexed() : g;
    if (src !== g) g.dispose();
    src.deleteAttribute('uv');
    src.clearGroups();
    const s = typeof scale === 'number' ? new Vector3(scale, scale, scale) : new Vector3(...scale);
    src.applyMatrix4(new Matrix4().compose(new Vector3(...pos), new Quaternion().setFromEuler(new Euler(...rot)), s));
    src.applyMatrix4(this.base);
    const c = new Color(color);
    const n = src.getAttribute('position').count;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(colors, i * 3);
    src.setAttribute('color', new BufferAttribute(colors, 3));
    this.parts[finish].push(src);
    return this;
  }

  /** Everything added inside `fn` is placed relative to pos / yaw / scale. */
  at(pos: Vec3, yaw: number, scale: number, fn: () => void): this {
    const previous = this.base.clone();
    this.base.multiply(new Matrix4().compose(new Vector3(...pos), new Quaternion().setFromEuler(new Euler(0, yaw, 0)), new Vector3(scale, scale, scale)));
    fn();
    this.base.copy(previous);
    return this;
  }

  build(shadows: { cast?: boolean; receive?: boolean } = {}): Group {
    const group = new Group();
    for (const finish of ['matte', 'gloss', 'glow'] as const) {
      const list = this.parts[finish];
      if (!list.length) continue;
      const geometry = mergeGeometries(list)!;
      list.forEach((g) => g.dispose());
      this.parts[finish] = [];
      const material: Material = finish === 'glow'
        ? new MeshBasicMaterial({ vertexColors: true })
        : new MeshStandardMaterial({ vertexColors: true, roughness: finish === 'gloss' ? 0.28 : 0.85, metalness: finish === 'gloss' ? 0.15 : 0 });
      const mesh = new Mesh(geometry, material);
      if (finish !== 'glow') {
        mesh.castShadow = shadows.cast ?? true;
        mesh.receiveShadow = shadows.receive ?? true;
      }
      group.add(mesh);
    }
    return group;
  }
}

// ---- textures ----
export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!, w, h);
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function tiled(t: Texture, x: number, y: number): Texture {
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.set(x, y);
  return t;
}

export function planks(colors: string[], vertical: boolean, seed = 7): CanvasTexture {
  return canvasTexture(512, 512, (g, w, h) => {
    const r = rng(seed);
    const n = 8;
    if (vertical) { g.translate(w, 0); g.rotate(Math.PI / 2); }
    for (let i = 0; i < n; i++) {
      const y = (i * h) / n;
      g.fillStyle = colors[Math.floor(r() * colors.length)];
      g.fillRect(0, y, w, h / n);
      for (let k = 0; k < 16; k++) {
        g.strokeStyle = `rgba(40,16,4,${0.05 + r() * 0.12})`;
        g.lineWidth = 1 + r() * 2;
        const yy = y + r() * (h / n);
        g.beginPath();
        g.moveTo(0, yy);
        g.bezierCurveTo(w * 0.3, yy + r() * 8 - 4, w * 0.7, yy + r() * 8 - 4, w, yy);
        g.stroke();
      }
      g.fillStyle = 'rgba(20,8,0,0.45)';
      g.fillRect(0, y, w, 3);
      g.fillRect(r() * w, y, 3, h / n);
    }
  });
}

let glowSprite: HTMLCanvasElement | null = null;
/** Soft round falloff used for halos, snow and sparkles. Each call returns a new texture (safe to dispose). */
export function glowTexture(): CanvasTexture {
  if (!glowSprite) {
    glowSprite = document.createElement('canvas');
    glowSprite.width = glowSprite.height = 64;
    const g = glowSprite.getContext('2d')!;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.3, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  }
  return new CanvasTexture(glowSprite);
}

// ---- lights ----
/** The single shadow-casting light: front-left and above, which doubles as the flattering face key. */
export function keyLight(color: string, intensity: number, pos: Vec3 = [-1.7, 3.2, 2.6]): DirectionalLight {
  const l = new DirectionalLight(color, intensity);
  l.position.set(...pos);
  l.target.position.set(0, 0.9, -0.4);
  l.castShadow = true;
  l.shadow.mapSize.set(1024, 1024);
  const c = l.shadow.camera;
  c.left = -3; c.right = 3; c.top = 3; c.bottom = -2.5; c.near = 0.5; c.far = 10;
  l.shadow.bias = -0.0004;
  l.shadow.normalBias = 0.025;
  l.shadow.radius = 4;
  return l;
}

export function rimLight(color: string, intensity: number, pos: Vec3 = [1.8, 2.6, -2]): DirectionalLight {
  const l = new DirectionalLight(color, intensity);
  l.position.set(...pos);
  l.target.position.set(0, 1.2, 0);
  return l;
}

/**
 * Soft frontal fill that makes his face the focal point. Its range stops well short of
 * the back of every set, so the mood lighting there is untouched.
 */
export function faceLight(color = '#fff2e4', intensity = 0.8): PointLight {
  const l = new PointLight(color, intensity, 2.4, 1);
  l.position.set(-0.3, 1.45, 1.35);
  l.userData.followsCharacter = true;
  return l;
}

// ---- animated bits ----
export interface Animated { object: Object3D; update(dt: number, t: number): void }

/** Twinkling fairy lights: instanced bulbs plus additive halos. */
export function fairyLights(points: Vec3[], size = 0.022, colors = ['#ffd27a', '#ff5a4f', '#6fe08a', '#6fb8ff', '#fff1c4'], seed = 3): Animated {
  const r = rng(seed);
  const bulbs = new InstancedMesh(gem(size, 1), new MeshBasicMaterial(), points.length);
  const halo = new BufferGeometry();
  const pos = new Float32Array(points.length * 3);
  const col = new Float32Array(points.length * 3);
  const base = points.map(() => new Color(colors[Math.floor(r() * colors.length)]));
  const phase = points.map(() => r() * 6.28);
  const speed = points.map(() => 0.8 + r() * 2.2);
  const m = new Matrix4();
  points.forEach((p, i) => {
    bulbs.setMatrixAt(i, m.makeTranslation(...p));
    bulbs.setColorAt(i, base[i]);
    pos.set(p, i * 3);
    base[i].toArray(col, i * 3);
  });
  bulbs.instanceColor!.setUsage(DynamicDrawUsage);
  halo.setAttribute('position', new BufferAttribute(pos, 3));
  halo.setAttribute('color', new BufferAttribute(col, 3).setUsage(DynamicDrawUsage));
  const halos = new Points(halo, new PointsMaterial({
    size: size * 7, map: glowTexture(), vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0.75,
  }));
  halos.frustumCulled = false;
  const object = new Group().add(bulbs, halos);
  const c = new Color();
  return {
    object,
    update(_dt, t) {
      const colorAttr = halo.getAttribute('color') as BufferAttribute;
      for (let i = 0; i < points.length; i++) {
        const k = 0.55 + 0.45 * Math.sin(t * speed[i] + phase[i]);
        c.copy(base[i]).multiplyScalar(0.45 + 0.75 * k);
        bulbs.setColorAt(i, c);
        c.toArray(colorAttr.array, i * 3);
      }
      bulbs.instanceColor!.needsUpdate = true;
      colorAttr.needsUpdate = true;
    },
  };
}

/** Sagging string between two points, for garlands and light strings. */
export function swag(a: Vec3, b: Vec3, sag: number, n: number): Vec3[] {
  return Array.from({ length: n }, (_, i) => {
    const u = (i + 0.5) / n;
    return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u - sag * 4 * u * (1 - u), a[2] + (b[2] - a[2]) * u];
  });
}

/** GPU-animated falling snow inside a box. Marked so the stage can thin it on slow devices. */
export function snowfall(count: number, min: Vec3, max: Vec3, size: number, seed = 11): Animated {
  const r = rng(seed);
  const pos = new Float32Array(count * 3);
  const extra = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) pos[i * 3 + k] = min[k] + r() * (max[k] - min[k]);
    extra.set([0.12 + r() * 0.22, r() * 6.28, 0.5 + r()], i * 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('extra', new BufferAttribute(extra, 3));
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: { value: 0 }, uSize: { value: size }, uMin: { value: min[1] }, uSpan: { value: max[1] - min[1] }, uHeight: { value: 720 } },
    vertexShader: `
      attribute vec3 extra; uniform float uTime, uSize, uMin, uSpan, uHeight;
      void main() {
        vec3 p = position;
        p.y = uMin + mod(p.y - uMin - uTime * extra.x, uSpan);
        p.x += sin(uTime * 0.7 + extra.y) * 0.08;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = uSize * extra.z * uHeight / max(0.5, -mv.z);
      }`,
    fragmentShader: `
      void main() {
        float d = length(gl_PointCoord - 0.5);
        gl_FragColor = vec4(0.93, 0.96, 1.0, smoothstep(0.5, 0.1, d) * 0.9);
      }`,
  });
  const points = new Points(g, material);
  points.frustumCulled = false;
  points.userData.particles = count;
  const v = new Vector2();
  points.onBeforeRender = (renderer) => { material.uniforms.uHeight.value = renderer.getDrawingBufferSize(v).y; };
  return { object: points, update(_dt, t) { material.uniforms.uTime.value = t; } };
}

/** Frees geometries, materials, textures and shadow maps below a scene. */
export function disposeScene(scene: Scene): void {
  scene.traverse((o) => {
    const mesh = o as Mesh;
    mesh.geometry?.dispose();
    const materials = mesh.material ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : [];
    for (const m of materials) {
      for (const value of Object.values(m)) if (value instanceof Texture) value.dispose();
      m.dispose();
    }
    if (o instanceof InstancedMesh) o.dispose();
    if ((o as Light).isLight) (o as Light).dispose();
  });
  if (scene.background instanceof Texture) scene.background.dispose();
  scene.clear();
}
