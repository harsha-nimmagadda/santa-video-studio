/** Development harness for the Santa character. Append ?bare to hide the controls. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { santa } from '../src/characters/santa';
import type { ArmPose, PerformanceFrame, Vec3 } from '../src/core/types';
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

const arm = (side: number): ArmPose => ({ confidence: 1, upper: [side * 0.6, -0.78, 0.15], fore: [side * 0.1, -0.85, 0.5] });
const frame: PerformanceFrame = { faceConfidence: 1, blendshapes: {}, head: { pitch: 0, yaw: 0, roll: 0 }, torsoRoll: 0, arms: { left: arm(1), right: arm(-1) } };
type Mode = 'idle' | 'manual' | 'demo';
let mode: Mode = 'idle';
let demo: ((now: number) => PerformanceFrame) | null = null;
try { demo = createDemoSource(); } catch { /* tracking not written yet */ }

const norm = (v: Vec3): Vec3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const ARMS: Record<string, [Vec3, Vec3]> = { // written for the left arm
  down: [[0.3, -1, 0.05], [0.1, -1, 0.15]], idle: [[0.6, -0.78, 0.15], [0.1, -0.85, 0.5]], raised: [[0.25, 1, 0.1], [0, 1, 0.1]],
  tpose: [[1, 0, 0], [1, 0, 0]], wave: [[0.85, 0.1, 0.3], [-0.05, 1, 0.2]], forward: [[0.2, -0.15, 1], [0, 0.05, 1]],
  crossed: [[0.35, -0.75, 0.5], [-1, 0.1, 0.25]], chin: [[0.3, -0.7, 0.6], [-0.5, 0.8, 0.2]], head: [[0.8, 0.5, 0.2], [-0.8, 0.5, 0]],
};
const pose = (name: string, sides = 'LR') => {
  const [u, f] = ARMS[name]!;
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
  character.update(mode === 'idle' ? null : mode === 'demo' && demo ? demo(performance.now()) : frame, dt, elapsed);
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
interface Shot { b?: Record<string, number>; head?: Partial<PerformanceFrame['head']>; lean?: number; arms?: string; armL?: string; armR?: string; cam?: [Vec3, Vec3]; idle?: boolean; play?: 'wave' | 'laugh'; at?: number }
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
Object.assign(window, { harness: { sheet, live, view, tick, render, recreate, renderer, scene, frame, lights: { fill, key, rim }, get character() { return character; } } });
