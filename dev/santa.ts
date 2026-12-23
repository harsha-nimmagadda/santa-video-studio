/** Development harness for the Santa character. Append ?bare to hide the controls. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { santa } from '../src/characters/santa';
import type { ArmPose, BodyPlacement, HandPose, PerformanceFrame, Vec3 } from '../src/core/types';
import { createDemoSource } from '../src/tracking';

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#3b4a5e');
const camera = new THREE.PerspectiveCamera(35, 1, 0.05, 50);
const controls = new OrbitControls(camera, renderer.domElement);
const view = (p: Vec3, t: Vec3) => { camera.position.set(...p); controls.target.set(...t); controls.update(); };
view([0, 1.3, 3.1], [0, 1.2, 0]);

const fill = new THREE.HemisphereLight('#cfe0ff', '#7a5a48', 1.1);
const key = new THREE.DirectionalLight('#fff0dc', 2.6);
key.position.set(-1.6, 3, 2.6);
key.target.position.set(0, 1, 0);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.left = key.shadow.camera.bottom = -1.4;
key.shadow.camera.right = key.shadow.camera.top = 1.4;
key.shadow.camera.far = 8;
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.012;
key.shadow.radius = 4;
const rim = new THREE.DirectionalLight('#9cc4ff', 2);
rim.position.set(2, 2.4, -2.2);
scene.add(fill, key, key.target, rim);
const floor = new THREE.Mesh(new THREE.CircleGeometry(3, 48), new THREE.MeshStandardMaterial({ color: '#56657a', roughness: 1 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const t0 = performance.now();
let character = santa.create();
const buildMs = performance.now() - t0;
scene.add(character.root);

const norm = (v: Vec3): Vec3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const arm = (side: number): ArmPose => ({ confidence: 1, upper: norm([side * 0.3, -0.95, 0.05]), fore: norm([side * 0.12, -0.95, 0.28]) });

// thumb, index, middle, ring, pinky as [base, curl, spread]
type Digits = [number, number, number][];
const FLAT: Digits = [[0, 0.05, 0.75], [0, 0.05, 0.1], [0, 0.05, 0], [0, 0.05, 0.08], [0, 0.05, 0.15]];
const FOLD: [number, number, number] = [1.5, 2.6, 0], TUCK: [number, number, number] = [1.0, 0.8, 0.45];
const up = (...open: number[]): Digits => FLAT.map((d, i) => (open.includes(i) ? d : i === 0 ? TUCK : FOLD));
const DIGITS: Record<string, Digits> = {
  open: FLAT, one: up(1), two: up(1, 2), three: up(1, 2, 3), four: up(1, 2, 3, 4), five: FLAT, fist: up(), thumb: up(0).map((d, i) => (i ? d : [0, 0, 1.25])),
  ok: [[0.55, 0.55, 0.6], [0.95, 1.25, 0], [0.25, 0.3, 0], [0.12, 0.25, 0.08], [0.05, 0.2, 0.15]], rock: up(1, 4), call: up(0, 4),
  flat: FLAT.map(([b, c, s], i) => [b, c, i ? 0 : s * 0.5]),
  relaxed: [[0.25, 0.25, 0.55], [0.22, 0.42, 0], [0.28, 0.5, 0], [0.34, 0.6, 0], [0.4, 0.68, 0]],
};
/** Hand direction and palm normal for the RIGHT hand; mirrored for the left. */
const FACING: Record<string, [Vec3, Vec3]> = {
  up: [[0, 1, 0], [0, 0, 1]], back: [[0, 1, 0], [0, 0, -1]], thumbUp: [[0.35, 0, 0.94], [0.94, 0, -0.35]], camera: [[0.1, 0.1, 1], [0, -1, 0.1]],
  inward: [[1, 0.1, 0.1], [0, 0, -1]], clap: [[0, 0.8, 0.6], [1, 0, 0]], cheek: [[0.25, 1, 0], [0.9, 0, -0.45]], mouth: [[0.8, 0.5, 0], [0, 0, -1]], down: [[-0.1, -1, 0.2], [1, 0, -0.5]],
  side: [[-1, 0, 0], [0, 0, 1]],
};
const FINGER_NAMES = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const;
const hand = (side: number, digits: string, facing: string, confidence = 1): HandPose => {
  const [d, p] = FACING[facing], x = -side;
  return {
    confidence, direction: norm([d[0] * x, d[1], d[2]]), palm: norm([p[0] * x, p[1], p[2]]),
    fingers: Object.fromEntries(FINGER_NAMES.map((n, i) => { const [base, curl, spread] = DIGITS[digits][i]; return [n, { base, curl, spread }]; })) as HandPose['fingers'],
  };
};
const noHand = (side: number) => hand(side, 'relaxed', 'down', 0);
const still = (): BodyPlacement => ({ confidence: 1, x: 0, y: 0, scale: 1, yaw: 0 });

/** Where a real performer's palm is, relative to the middle of their shoulders (metres, right arm), and how it is held. */
const CONTACT: Record<string, { at: Vec3; facing: string; digits: string }> = {
  belly: { at: [-0.05, -0.35, 0.16], facing: 'inward', digits: 'flat' }, clap: { at: [-0.022, -0.12, 0.34], facing: 'clap', digits: 'flat' },
  mouth: { at: [-0.02, 0.16, 0.13], facing: 'mouth', digits: 'flat' }, cheek: { at: [-0.085, 0.19, 0.08], facing: 'cheek', digits: 'flat' },
  beside: { at: [-0.32, 0.24, 0.12], facing: 'up', digits: 'open' }, chest: { at: [0.08, -0.13, 0.16], facing: 'inward', digits: 'flat' },
  hips: { at: [-0.23, -0.47, 0.02], facing: 'down', digits: 'fist' }, overhead: { at: [-0.25, 0.56, 0.05], facing: 'up', digits: 'open' },
  tpose: { at: [-0.8, 0, 0], facing: 'side', digits: 'open' }, front: { at: [-0.2, -0.05, 0.5], facing: 'up', digits: 'open' },
  show: { at: [-0.34, 0.02, 0.25], facing: 'up', digits: 'open' },
};
/** Joint angles a tracker would report for that hand position. */
const reach = (side: number, name: string, facing: string): ArmPose => {
  const x = -side, c = CONTACT[name].at, h = norm(FACING[facing][0]);
  const S = new THREE.Vector3(side * 0.185, 0, 0), W = new THREE.Vector3(c[0] * x - h[0] * x * 0.085, c[1] - h[1] * 0.085, c[2] - h[2] * 0.085);
  const d = W.clone().sub(S), l = Math.min(d.length(), 0.528), U = 0.28, F = 0.25;
  d.normalize(); W.copy(S).addScaledVector(d, l);
  const pole = new THREE.Vector3(side * 0.5, -1, -0.2); pole.addScaledVector(d, -pole.dot(d)).normalize();
  const a = (U * U - F * F + l * l) / (2 * l), E = S.clone().addScaledVector(d, a).addScaledVector(pole, Math.sqrt(Math.max(0, U * U - a * a)));
  return { confidence: 1, upper: norm(E.clone().sub(S).toArray() as Vec3), fore: norm(W.sub(E).toArray() as Vec3) };
};

const frame: PerformanceFrame = {
  faceConfidence: 1, blendshapes: {}, head: { pitch: 0, yaw: 0, roll: 0 }, torsoRoll: 0,
  arms: { left: arm(1), right: arm(-1) }, hands: { left: noHand(1), right: noHand(-1) }, body: still(),
};
const contact = (side: 1 | -1, name: string, digits?: string, facing?: string) => {
  const c = CONTACT[name], n = side > 0 ? 'left' : 'right';
  frame.arms[n] = reach(side, name, facing ?? c.facing);
  frame.hands[n] = hand(side, digits ?? c.digits, facing ?? c.facing);
};
type Mode = 'idle' | 'manual' | 'demo';
let mode: Mode = 'idle';
let demo: ((now: number) => PerformanceFrame) | null = null;
try { demo = createDemoSource(); } catch { /* tracking not written yet */ }

const ARMS: Record<string, [Vec3, Vec3]> = { // written for the left arm
  down: [[0.3, -1, 0.05], [0.1, -1, 0.15]], idle: [[0.6, -0.78, 0.15], [0.1, -0.85, 0.5]], raised: [[0.25, 1, 0.1], [0, 1, 0.1]],
  tpose: [[1, 0, 0], [1, 0, 0]], wave: [[0.85, 0.1, 0.3], [-0.05, 1, 0.2]], forward: [[0.2, -0.15, 1], [0, 0.05, 1]],
  crossed: [[0.35, -0.75, 0.5], [-1, 0.1, 0.25]], chin: [[0.3, -0.7, 0.6], [-0.5, 0.8, 0.2]], head: [[0.8, 0.5, 0.2], [-0.8, 0.5, 0]],
};
const pose = (name: string, sides = 'LR') => {
  const [u, f] = ARMS[name]!;
  if (sides.includes('L')) frame.hands.left = noHand(1);
  if (sides.includes('R')) frame.hands.right = noHand(-1);
  if (sides.includes('L')) Object.assign(frame.arms.left, { upper: norm(u), fore: norm(f) });
  if (sides.includes('R')) Object.assign(frame.arms.right, { upper: norm([-u[0], u[1], u[2]]), fore: norm([-f[0], f[1], f[2]]) });
};

const ui = document.getElementById('ui')!;
if (location.search.includes('bare')) ui.style.display = 'none';
const button = (text: string, fn: () => void) => { const b = document.createElement('button'); b.textContent = text; b.onclick = fn; ui.append(b); };
const slider = (text: string, min: number, max: number, set: (v: number) => void) => {
  const l = document.createElement('label'), i = document.createElement('input');
  Object.assign(i, { type: 'range', min, max, step: 0.01, value: 0 });
  i.oninput = () => { mode = 'manual'; set(+i.value); };
  l.append(text, i);
  ui.append(l);
};
button('idle', () => (mode = 'idle'));
button('manual', () => (mode = 'manual'));
button('demo', () => { if (demo) mode = 'demo'; });
button('wave', () => character.play('wave'));
button('laugh', () => character.play('laugh'));
button('front', () => view([0, 1.3, 3.1], [0, 1.2, 0]));
button('face', () => view([0, 1.22, 1.35], [0, 1.2, 0]));
ui.append(document.createElement('br'));
for (const n of Object.keys(ARMS)) button(n, () => { mode = 'manual'; pose(n); });
ui.append(document.createElement('br'), 'both hands: ');
for (const n of Object.keys(CONTACT)) button(n, () => { mode = 'manual'; contact(1, n); contact(-1, n); });
ui.append(document.createElement('br'), 'right hand: ');
const GESTURES: [string, string, string][] = [
  ...['one', 'two', 'three', 'four', 'five', 'fist', 'ok', 'rock'].map((n): [string, string, string] => [n, n, 'up']), ['thumbs up', 'thumb', 'thumbUp'], ['point at you', 'one', 'camera'], ['back', 'open', 'back'],
];
for (const [label, digits, facing] of GESTURES) button(label, () => { mode = 'manual'; contact(-1, 'show', digits, facing); });
slider('body x', -1, 1, (v) => (frame.body.x = v));
slider('body y', -0.5, 0.5, (v) => (frame.body.y = v));
slider('body size', -0.3, 0.3, (v) => (frame.body.scale = 1 + v));
slider('body yaw', -0.9, 0.9, (v) => (frame.body.yaw = v));
for (const n of FINGER_NAMES) for (const k of ['base', 'curl', 'spread'] as const) {
  slider(`${n} ${k}`, k === 'spread' ? -0.3 : 0, k === 'curl' ? 3 : 1.6, (v) => { for (const h of [frame.hands.left, frame.hands.right]) { h.confidence = 1; h.fingers[n][k] = v; } });
}
slider('yaw', -1, 1, (v) => (frame.head.yaw = v));
slider('pitch', -0.7, 0.7, (v) => (frame.head.pitch = v));
slider('roll', -0.7, 0.7, (v) => (frame.head.roll = v));
slider('torsoRoll', -0.4, 0.4, (v) => (frame.torsoRoll = v));
const pairs = ['mouthSmile', 'mouthStretch', 'mouthFrown', 'eyeBlink', 'eyeSquint', 'eyeWide', 'browDown', 'browOuterUp', 'cheekSquint', 'eyeLookUp', 'eyeLookDown'];
for (const n of ['jawOpen', 'mouthClose', 'mouthPucker', 'mouthFunnel', 'cheekPuff', 'browInnerUp']) slider(n, 0, 1, (v) => (frame.blendshapes[n] = v));
for (const n of pairs) slider(n, 0, 1, (v) => { frame.blendshapes[`${n}Left`] = v; frame.blendshapes[`${n}Right`] = v; });

const stats = document.getElementById('stats')!;
let elapsed = 0, last = performance.now(), cpu = 0, paused = false;
const render = () => renderer.render(scene, camera);
const tick = (dt: number) => {
  elapsed += dt;
  const t = performance.now();
  const f = mode === 'idle' ? null : mode === 'demo' && demo ? demo(performance.now()) : frame;
  const b = f?.body;
  character.place((b?.x ?? 0) * 0.75, (b?.y ?? 0) * 0.45, b?.scale ?? 1); // the real stage decides this from its framing
  character.update(f, dt, elapsed);
  cpu += (performance.now() - t - cpu) * 0.05;
};
const resize = () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); };
addEventListener('resize', resize);
resize();
renderer.setAnimationLoop(() => {
  const now = performance.now();
  if (!paused) tick(Math.min(0.05, (now - last) / 1000));
  last = now;
  controls.update();
  render();
  stats.textContent = `${renderer.info.render.triangles} tris (with shadow pass), ${renderer.info.render.calls} calls, build ${buildMs.toFixed(0)} ms, update ${cpu.toFixed(2)} ms`;
});

/** Several poses on one canvas, for reviewing in a single screenshot. */
interface Shot { L?: string; R?: string; both?: string; body?: Partial<BodyPlacement>; b?: Record<string, number>; head?: Partial<PerformanceFrame['head']>; lean?: number; arms?: string; armL?: string; armR?: string; cam?: [Vec3, Vec3]; idle?: boolean; play?: 'wave' | 'laugh'; at?: number }
const sheet = (shots: Shot[], cols = 3, cam: [Vec3, Vec3] = [[0, 1.3, 3.1], [0, 1.2, 0]]) => {
  paused = true;
  const rows = Math.ceil(shots.length / cols), w = Math.floor(innerWidth / cols), h = Math.floor(innerHeight / rows);
  let c = document.getElementById('sheet') as HTMLCanvasElement | null;
  if (!c) { c = document.createElement('canvas'); c.id = 'sheet'; c.style.cssText = 'position:fixed;inset:0;z-index:9'; document.body.append(c); }
  c.width = innerWidth; c.height = innerHeight;
  const g = c.getContext('2d')!;
  renderer.setSize(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  shots.forEach((s, i) => {
    frame.blendshapes = {};
    for (const [k, v] of Object.entries(s.b ?? {})) {
      if (/^(mouth(Smile|Stretch|Frown)|eye(Blink|Squint|Wide|LookUp|LookDown)|browDown|browOuterUp|cheekSquint)$/.test(k)) { frame.blendshapes[`${k}Left`] = v; frame.blendshapes[`${k}Right`] = v; } else frame.blendshapes[k] = v;
    }
    frame.head = { pitch: 0, yaw: 0, roll: 0, ...s.head };
    frame.torsoRoll = s.lean ?? 0;
    pose(s.arms ?? 'idle');
    if (s.armL) pose(s.armL, 'L');
    if (s.armR) pose(s.armR, 'R');
    frame.body = { ...still(), ...s.body };
    // "where", "where/fingers" or "where/fingers/facing"
    const set = (side: 1 | -1, text?: string) => { if (text) { const [where, digits, facing] = text.split('/'); contact(side, where, digits || undefined, facing || undefined); } };
    set(1, s.L ?? s.both); set(-1, s.R ?? s.both);
    mode = s.idle ? 'idle' : 'manual';
    for (let k = 0; k < 90; k++) tick(1 / 30);
    if (s.play) { character.play(s.play); for (let k = 0; k < (s.at ?? 1) * 60; k++) tick(1 / 60); }
    view(...(s.cam ?? cam));
    render();
    g.drawImage(renderer.domElement, (i % cols) * w, Math.floor(i / cols) * h, w, h);
    if (s.play) for (let k = 0; k < 120; k++) tick(1 / 30);
  });
};
const live = () => { document.getElementById('sheet')?.remove(); paused = false; resize(); };
const recreate = () => { character.dispose(); character = santa.create(); scene.add(character.root); return renderer.info.memory; };
Object.assign(window, { harness: { sheet, contact, reach, hand, contacts: CONTACT, still, aspect: (a: number) => { camera.aspect = a; camera.updateProjectionMatrix(); }, live, view, tick, render, recreate, renderer, scene, frame, lights: { fill, key, rim }, get character() { return character; } } });
