/**
 * The present reveal. It lives in its own overlay scene whose z=0 plane is 10 units
 * tall, so it lands in the same screen spot in every aspect and never hides behind scenery.
 */
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, DirectionalLight, DoubleSide, Group, HemisphereLight,
  InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Points,
  PointsMaterial, Quaternion, Euler, Scene, Sprite, SpriteMaterial, SRGBColorSpace, Texture, TorusGeometry, Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Gift } from '../core/types';
import { CARD_H, CARD_W, loadPhoto, paintCard } from './card';
import type { Layout } from './layout';

const VIEW_H = 10;
const OPEN_AT = 2.9;
const CONFETTI = 110;
const SPARKS = 60;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => { const c = clamp(v); return c * c * (3 - 2 * c); };
const back = (v: number) => { const u = clamp(v) - 1; return 1 + 2.7 * u * u * u + 1.7 * u * u; };

function softDot(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,240,200,0.6)');
  grad.addColorStop(1, 'rgba(255,220,150,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}

function paperTexture(base: string, dot: string): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = dot;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) {
    g.beginPath();
    g.arc(x * 56 + (y % 2 ? 44 : 16), y * 56 + 16, 8, 0, 7);
    g.fill();
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** His eyes-and-mouth area in frame fractions (u from the left, v from the bottom). */
export interface FaceBox { u: number; bottom: number; halfWidth: number }

/** +1 = screen right, -1 = screen left. */
export type Side = 1 | -1;

/** Where the card can go on one side without covering his face. */
function fitCard(layout: Layout, side: Side, face: FaceBox): { u: number; v: number; scale: number } {
  const h = layout.gift.cardHeight * 1.04; // the card sits slightly in front of the z = 0 plane
  const halfW = (h * (CARD_W / CARD_H) * layout.height) / layout.width / 2;
  const u = side > 0 ? layout.gift.u : 1 - layout.gift.u;
  const v = layout.gift.cardV;
  const need = face.halfWidth + halfW;
  if (side * (u - face.u) >= need || v + h / 2 <= face.bottom) return { u, v, scale: 1 };
  const beside = face.u + side * need;
  if (beside >= halfW + 0.01 && beside <= 1 - halfW - 0.01) return { u: beside, v, scale: 1 };
  // No room beside him: slide down under his chin, shrinking a little if the title is in the way.
  const floor = layout.title.bottom + layout.title.maxHeight;
  const scale = Math.max(0.7, Math.min(1, (face.bottom - floor) / h));
  const low = Math.min(v, Math.max(floor + (h * scale) / 2, face.bottom - (h * scale) / 2));
  return { u: side > 0 ? Math.min(1 - halfW * scale - 0.01, Math.max(u, beside)) : Math.max(halfW * scale + 0.01, Math.min(u, beside)), v: low, scale };
}

/** One present and its card. Built per reveal and fully disposed afterwards. */
class Present {
  readonly group = new Group();
  private box = new Group();
  private lid = new Group();
  private card = new Group();
  private glow: Sprite;
  private confetti: InstancedMesh;
  private sparks: Points;
  private seeds = Array.from({ length: CONFETTI * 4 }, Math.random);
  private face: MeshBasicMaterial;
  /** Side the box landed on; the card may later move to the other one. */
  private readonly boxSide: Side;
  private cardSide: Side;
  private spot: { u: number; v: number; scale: number } | null = null;
  /** 0..1 while the card hops across to the other side. */
  private hop = 1;
  time = 0;
  /** Seconds since hide was requested, or -1. */
  leaving = -1;
  cardReady = false;
  private disposed = false;

  constructor(gift: Gift, side: Side) {
    this.boxSide = this.cardSide = side;
    const paper = new MeshStandardMaterial({ map: paperTexture('#c81f34', '#f6d27a'), roughness: 0.45 });
    const ribbon = new MeshStandardMaterial({ color: '#f4c552', roughness: 0.25, metalness: 0.35 });
    const body = new Mesh(new RoundedBoxGeometry(1, 0.78, 1, 2, 0.04), paper);
    const bandA = new Mesh(new RoundedBoxGeometry(0.17, 0.79, 1.015, 1, 0.01), ribbon);
    const bandB = new Mesh(new RoundedBoxGeometry(1.015, 0.79, 0.17, 1, 0.01), ribbon);
    const top = new Mesh(new RoundedBoxGeometry(1.1, 0.22, 1.1, 2, 0.04), paper);
    const topA = new Mesh(new RoundedBoxGeometry(0.17, 0.235, 1.115, 1, 0.01), ribbon);
    const topB = new Mesh(new RoundedBoxGeometry(1.115, 0.235, 0.17, 1, 0.01), ribbon);
    this.lid.add(top, topA, topB);
    for (const s of [-1, 1]) {
      const loop = new Mesh(new TorusGeometry(0.19, 0.06, 10, 24), ribbon);
      loop.position.set(s * 0.19, 0.24, 0);
      loop.rotation.z = s * -0.55;
      loop.scale.y = 0.72;
      this.lid.add(loop);
    }
    this.lid.position.y = 0.45;
    this.box.add(body, bandA, bandB, this.lid);

    this.face = new MeshBasicMaterial({ transparent: true, toneMapped: false });
    const front = new Mesh(new PlaneGeometry(CARD_W / CARD_H, 1), this.face);
    const rear = new Mesh(new PlaneGeometry(CARD_W / CARD_H, 1), new MeshStandardMaterial({ color: '#d9a43a', metalness: 0.3, roughness: 0.4 }));
    rear.rotation.y = Math.PI;
    rear.position.z = -0.004;
    this.card.add(front, rear);
    this.card.visible = false;

    const dot = softDot();
    this.glow = new Sprite(new SpriteMaterial({ map: dot, color: '#ffd98a', transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0 }));
    this.glow.renderOrder = -1;

    this.confetti = new InstancedMesh(new PlaneGeometry(0.11, 0.17), new MeshBasicMaterial({ side: DoubleSide }), CONFETTI);
    const colors = ['#ff4d5e', '#ffd24a', '#4fd07a', '#55b4ff', '#ffffff', '#d98cff'];
    for (let i = 0; i < CONFETTI; i++) this.confetti.setColorAt(i, new Color(colors[i % colors.length]));
    this.confetti.visible = false;
    this.confetti.frustumCulled = false;

    const sparkGeo = new BufferGeometry();
    sparkGeo.setAttribute('position', new BufferAttribute(new Float32Array(SPARKS * 3), 3));
    this.sparks = new Points(sparkGeo, new PointsMaterial({ size: 0.4, map: softDot(), color: '#ffe6a8', transparent: true, depthWrite: false, depthTest: false, blending: AdditiveBlending }));
    this.sparks.visible = false;
    this.sparks.frustumCulled = false;

    this.group.add(this.box, this.glow, this.card, this.confetti, this.sparks);

    void loadPhoto(gift.photoUrl).then((photo) => {
      if (this.disposed) return;
      let canvas: HTMLCanvasElement;
      try {
        canvas = paintCard(gift, photo);
      } catch {
        canvas = paintCard(gift, null);
      }
      const map = new CanvasTexture(canvas);
      map.colorSpace = SRGBColorSpace;
      map.anisotropy = 8;
      this.face.map = map;
      this.face.needsUpdate = true;
      this.cardReady = true;
    });
  }

  /** `calm` is the time the lid has been open; it only starts once the card texture exists. */
  private placeCard(dt: number, layout: Layout, face: FaceBox): { u: number; v: number; scale: number; squeeze: number } {
    let target = fitCard(layout, this.cardSide, face);
    // If he walks over to the card's side, it hops across to the roomier one.
    if (this.hop >= 1 && this.time > 2.9 && this.cardSide * (face.u - 0.5) > 0.12) {
      this.cardSide = -this.cardSide as Side;
      this.hop = 0;
      target = fitCard(layout, this.cardSide, face);
    }
    if (this.hop < 1) this.hop = Math.min(1, this.hop + dt / 0.3);
    const ease = 1 - Math.exp(-dt * 12);
    // Before the card is out, and at the midpoint of a hop, go straight there.
    if (!this.spot || this.time < 1.95 || (this.hop >= 0.5 && this.hop < 1)) this.spot = { u: target.u, v: target.v, scale: target.scale };
    else if (this.hop >= 1) {
      this.spot.u += (target.u - this.spot.u) * ease;
      this.spot.v += (target.v - this.spot.v) * ease;
      this.spot.scale += (target.scale - this.spot.scale) * ease;
    }
    return { ...this.spot, squeeze: Math.abs(1 - 2 * this.hop) };
  }

  update(dt: number, layout: Layout, face: FaceBox): void {
    this.time = Math.min(this.time + dt, this.cardReady ? Infinity : 1.7);
    if (this.leaving >= 0) this.leaving += dt;
    const t = this.time;
    const W = (VIEW_H * layout.width) / layout.height;
    const side = this.boxSide;
    const x = side * (layout.gift.u - 0.5) * W;
    const card = this.placeCard(dt, layout, face);
    const cardX = (card.u - 0.5) * W;
    const size = layout.gift.boxSize * VIEW_H;
    const boxY = (layout.gift.boxV - 0.5) * VIEW_H;
    const cardH = layout.gift.cardHeight * VIEW_H;
    const cardY = (card.v - 0.5) * VIEW_H;
    const out = smooth(this.leaving / 0.55);

    // fly in along an arc, land with a squash, then shake
    const fly = clamp(t / 0.9);
    const e = 1 - Math.pow(1 - fly, 3);
    const squash = t > 0.9 && t < 1.15 ? Math.sin(((t - 0.9) / 0.25) * Math.PI) * 0.14 : 0;
    const shake = t > 1.1 && t < 1.8 ? Math.sin(t * 42) * 0.13 * Math.sin(((t - 1.1) / 0.7) * Math.PI) : 0;
    this.box.position.set(x + side * (1 - e) * (W * 0.55 + size), boxY + Math.sin(fly * Math.PI) * VIEW_H * 0.22 - out * VIEW_H * 0.45, 0);
    this.box.rotation.set(0.33, side * (-0.55 + (1 - e) * 5), shake);
    // The empty box bows out once the card is up, so he never walks behind it.
    const gone = 1 - smooth((t - 2.3) / 0.5);
    const s = Math.max(1e-4, size * (1 - out * 0.4) * gone);
    this.box.scale.set(s * (1 + squash), s * (1 - squash), s * (1 + squash));

    const pop = t - 1.8;
    this.lid.position.set(0, 0.45, 0);
    this.lid.rotation.set(0, 0, 0);
    if (pop > 0) {
      const k = clamp(pop / 0.55);
      // lid tumbles up and off to the outer side, then shrinks away
      this.lid.position.set(side * k * 1.1, 0.45 + Math.sin(k * Math.PI * 0.75) * 1.5, -k * 0.6);
      this.lid.rotation.set(-k * 1.6, 0, -side * k * 2.4);
    }
    this.lid.scale.setScalar(1 - smooth((pop - 0.45) / 0.3));

    const rise = clamp((t - 1.95) / 0.9);
    this.card.visible = this.cardReady && t > 1.95 && out < 1;
    const bob = Math.sin(t * 1.7) * 0.07 * rise;
    const cy = boxY + (cardY - boxY) * back(rise) + bob - out * VIEW_H * 0.3;
    const cs = cardH * card.scale * card.squeeze * (0.15 + 0.85 * back(rise)) * (1 - out);
    // rises out of the box, then tracks its own spot
    this.card.position.set(x + (cardX - x) * smooth(rise), cy, 0.9);
    this.card.scale.setScalar(Math.max(1e-4, cs));
    this.card.rotation.set(0, (1 - smooth(rise)) * Math.PI * 2 + Math.sin(t * 0.9) * 0.07 * rise, Math.sin(t * 1.1) * 0.02);

    this.glow.position.set(this.card.position.x, cy, -0.5);
    this.glow.scale.setScalar(cardH * (1.55 + Math.sin(t * 2.3) * 0.06));
    this.glow.material.opacity = 0.7 * smooth(pop / 0.4) * (1 - out);

    this.burst(pop, x, boxY + size * 0.4, size, 1 - out);
  }

  private burst(pop: number, x: number, y: number, size: number, alive: number): void {
    // Gone within two seconds of the lid popping, so nothing lingers over his face.
    this.confetti.visible = pop > 0 && pop < 1.8 && alive > 0.02;
    this.sparks.visible = pop > 0 && alive > 0.02;
    const r = this.seeds;
    if (this.confetti.visible) {
      const m = new Matrix4(), q = new Quaternion(), e = new Euler(), v = new Vector3(), sc = new Vector3();
      for (let i = 0; i < CONFETTI; i++) {
        const a = r[i * 4] * Math.PI * 2;
        const speed = (0.8 + r[i * 4 + 1] * 2.6) * size;
        const up = (2.5 + r[i * 4 + 2] * 3.5) * size;
        const drag = 1 - Math.exp(-pop * 2);
        // thrown mostly to the outer side, away from him
        const outward = Math.cos(a);
        v.set(x + outward * (outward * this.boxSide < 0 ? 0.35 : 1) * speed * drag, y + up * drag * 1.6 - pop * pop * 0.45 * size - pop * 0.3, 1 + Math.sin(a) * 0.4);
        e.set(pop * (3 + r[i * 4 + 3] * 8), pop * (2 + r[i * 4] * 6), a);
        sc.setScalar(Math.max(1e-4, (1 - smooth((pop - 1) / 0.8)) * alive * (0.6 + size * 0.25)));
        this.confetti.setMatrixAt(i, m.compose(v, q.setFromEuler(e), sc));
      }
      this.confetti.instanceMatrix.needsUpdate = true;
    }
    if (this.sparks.visible) {
      const pos = this.sparks.geometry.getAttribute('position') as BufferAttribute;
      const card = this.card.position;
      const half = this.card.scale.y / 2;
      for (let i = 0; i < SPARKS; i++) {
        const a = r[i * 4 + 1] * Math.PI * 2;
        if (pop < 1.1) {
          const d = (1 - Math.exp(-pop * 3)) * (1 + r[i * 4 + 2] * 2.5) * size;
          pos.setXYZ(i, x + Math.cos(a) * d, y + Math.abs(Math.sin(a)) * d, 1.2);
        } else if (i < 12) {
          // a few slow twinkles around the finished card
          const k = Math.sin((this.time * 0.5 + r[i * 4]) * Math.PI);
          const px = card.x + Math.cos(a) * half * (0.85 + Math.abs(k) * 0.12);
          pos.setXYZ(i, px, card.y + Math.sin(a) * half * 1.05, Math.abs(k) > 0.6 ? 1.2 : -100);
        } else pos.setXYZ(i, 0, 0, -100);
      }
      pos.needsUpdate = true;
      (this.sparks.material as PointsMaterial).opacity = alive;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.group.traverse((o) => {
      const mesh = o as Mesh;
      // Sprites share one module-wide geometry that three owns.
      if (!(o as Sprite).isSprite) mesh.geometry?.dispose();
      const materials = mesh.material ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : [];
      for (const material of materials) {
        for (const value of Object.values(material)) if (value instanceof Texture) value.dispose();
        material.dispose();
      }
      if (o instanceof InstancedMesh) o.dispose();
    });
    this.group.removeFromParent();
  }
}

export class GiftLayer {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(24, 16 / 9, 1, 120);
  private present: Present | null = null;
  private pending: (() => void) | null = null;
  private timer = 0;
  private layout: Layout;

  constructor(layout: Layout) {
    this.layout = layout;
    this.camera.position.z = VIEW_H / 2 / Math.tan((this.camera.fov * Math.PI) / 360);
    const sun = new DirectionalLight('#fff0d8', 1.8);
    sun.position.set(-3, 5, 6);
    this.scene.add(new HemisphereLight('#fff4e6', '#6a3a40', 1.5), sun);
    this.resize(layout);
  }

  get visible(): boolean { return this.present !== null; }


  resize(layout: Layout): void {
    this.layout = layout;
    this.camera.aspect = layout.width / layout.height;
    this.camera.updateProjectionMatrix();
  }

  reveal(gift: Gift, side: Side, face: FaceBox): Promise<void> {
    this.clear();
    this.present = new Present(gift, side);
    this.scene.add(this.present.group);
    this.present.update(0, this.layout, face);
    return new Promise((resolve) => {
      this.pending = resolve;
      // Safety net for when the render loop is paused (hidden tab, stopped stage).
      this.timer = window.setTimeout(() => this.settle(), 6000);
    });
  }

  hide(): void {
    if (this.present && this.present.leaving < 0) this.present.leaving = 0;
    this.settle();
  }

  update(dt: number, face: FaceBox): void {
    const p = this.present;
    if (!p) return;
    p.update(dt, this.layout, face);
    if (p.time >= OPEN_AT) this.settle();
    if (p.leaving > 0.6) this.clear();
  }

  private settle(): void {
    clearTimeout(this.timer);
    this.pending?.();
    this.pending = null;
  }

  private clear(): void {
    this.settle();
    this.present?.dispose();
    this.present = null;
  }

  dispose(): void {
    this.clear();
    this.scene.traverse((o) => (o as DirectionalLight).isLight && (o as DirectionalLight).dispose());
  }
}
