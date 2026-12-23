/** Performer with the detected skeleton on the left, the real Santa on the right. */
import { santa } from '../src/characters/santa';
import type { ArmPose, HandPose, PerformanceFrame } from '../src/core/types';
import { scenes } from '../src/scenes';
import { createStage } from '../src/stage';
import { createDemoSource } from '../src/tracking';
import { createDebugTracker } from '../src/tracking/tracker';

type Points = { x: number; y: number }[];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>('video');
const overlay = $<HTMLCanvasElement>('overlay');
const ink = overlay.getContext('2d')!;
const mirror = $<HTMLInputElement>('mirror');
const status = $('status');

const tracker = createDebugTracker();
const stage = createStage();
stage.setCharacter(santa);
stage.setScene(scenes[0]);
$('santa').append(stage.canvas);

let source: ((nowMs: number) => PerformanceFrame | null) | null = null;
let latest: PerformanceFrame | null = null;
let stopFeed = () => {};
stage.setPerformanceSource((now) => (latest = source?.(now) ?? null));
stage.start();

/** Google's public MediaPipe test photos: real people. Fetched into memory only. */
const SAMPLES = 'https://storage.googleapis.com/mediapipe-assets/';
for (const name of [
  'pose.jpg', 'male_full_height_hands.jpg', 'portrait.jpg', 'business-person.png', 'hand-woman-man.jpg', 'man-woman-okay.jpg',
  'left_hands.jpg', 'right_hands.jpg', 'fist.jpg', 'pointing_up.jpg', 'victory.jpg', 'thumb_up.jpg',
]) $('sample').append(new Option(name));

/** Photos become a video via a canvas. `paint` can be replaced in the console to add movement. */
const still = { paint: null as ((ctx: CanvasRenderingContext2D, img: ImageBitmap) => void) | null };
const raw = { pose: null as Points | null, hands: [] as Points[], face: 0 };
const log: { task: string; captured: number; arrived: number; data: unknown }[] = [];
Object.assign(window, { trackingDebug: { tracker, stage, still, raw, log, load, sample: () => source?.(performance.now()), latest: () => latest } });

tracker.probe.onResult = (task, data, captured, arrived) => {
  log.push({ task, captured, arrived, data });
  if (log.length > 600) log.shift();
  if (task === 'pose') raw.pose = (data as { image: Points } | null)?.image ?? null;
  if (task === 'hands') raw.hands = (data as { image: Points }[]).map((h) => h.image);
};

function release(): void {
  tracker.stop();
  source = null;
  raw.pose = null;
  raw.hands = [];
  log.length = 0;
  stopFeed();
  stopFeed = () => {};
  if (video.srcObject instanceof MediaStream) video.srcObject.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
  if (video.src) URL.revokeObjectURL(video.src);
  video.removeAttribute('src');
}

function setMirror(on: boolean): void {
  mirror.checked = on;
  $('picture').className = on ? 'mirror' : '';
}

async function track(mirrored: boolean): Promise<void> {
  setMirror(mirrored);
  await video.play();
  tracker.start(video, { mirror: mirrored });
  source = (now) => tracker.sample(now);
  await tracker.init((p) => (status.textContent = `Loading ${Math.round(p * 100)}%`));
  status.textContent = 'Tracking';
}

async function photoStream(file: Blob): Promise<MediaStream> {
  const img = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const shrink = Math.min(1, 1280 / Math.max(img.width, img.height));
  canvas.width = Math.round(img.width * shrink);
  canvas.height = Math.round(img.height * shrink);
  const ctx = canvas.getContext('2d')!;
  const timer = setInterval(() => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#888';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (still.paint) still.paint(ctx, img);
    else ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  }, 1000 / 30);
  stopFeed = () => clearInterval(timer);
  return canvas.captureStream(30);
}

async function load(file: Blob, mirrored = false): Promise<void> {
  release();
  if (file.type.startsWith('image/')) video.srcObject = await photoStream(file);
  else video.src = URL.createObjectURL(file);
  await track(mirrored);
}

const guard = (action: () => Promise<void>) => () =>
  action().catch((e: Error) => (status.textContent = `Error: ${e.message}`));

$('demo').onclick = () => {
  release();
  source = createDemoSource();
  status.textContent = 'Demo';
};
$('webcam').onclick = guard(async () => {
  release();
  video.srcObject = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
  });
  await track(true);
});
$('file').onchange = guard(async () => {
  const file = $<HTMLInputElement>('file').files?.[0];
  if (file) await load(file);
});
$('sample').onchange = guard(async () => {
  const name = $<HTMLSelectElement>('sample').value;
  if (name) await load(await (await fetch(SAMPLES + name)).blob(), mirror.checked);
});
mirror.onchange = () => {
  setMirror(mirror.checked);
  if (source && (video.src || video.srcObject)) tracker.start(video, { mirror: mirror.checked });
};
$('calibrate').onclick = () => tracker.calibrate();
$('stop').onclick = () => {
  release();
  status.textContent = 'Stopped';
};

const ARMS = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24]];
const FINGERS = [0, 1, 2, 3, 4, -1, 0, 5, 6, 7, 8, -1, 5, 9, 10, 11, 12, -1, 9, 13, 14, 15, 16, -1, 13, 17, 18, 19, 20, -1, 0, 17];

function drawOverlay(): void {
  const { videoWidth: w, videoHeight: h } = video;
  if (overlay.width !== w || overlay.height !== h) Object.assign(overlay, { width: w, height: h });
  ink.clearRect(0, 0, w, h);
  ink.lineWidth = Math.max(2, h / 150);
  const line = (points: Points, from: number, to: number) => {
    ink.beginPath();
    ink.moveTo(points[from].x * w, points[from].y * h);
    ink.lineTo(points[to].x * w, points[to].y * h);
    ink.stroke();
  };
  ink.strokeStyle = '#0ff';
  if (raw.pose) for (const [a, b] of ARMS) line(raw.pose, a, b);
  ink.strokeStyle = '#fd0';
  for (const hand of raw.hands) {
    for (let i = 1; i < FINGERS.length; i++) {
      if (FINGERS[i] >= 0 && FINGERS[i - 1] >= 0) line(hand, FINGERS[i - 1], FINGERS[i]);
    }
  }
}

const n = (v: number) => v.toFixed(2).padStart(6);
function numbers(f: PerformanceFrame): string {
  const arm = (a: ArmPose) => [`  arm ${n(a.confidence)}`, `  up  ${a.upper.map(n)}`, `  fore${a.fore.map(n)}`];
  const hand = (h: HandPose) => [
    `  hand${n(h.confidence)}`, `  dir ${h.direction.map(n)}`, `  palm${h.palm.map(n)}`,
    ...Object.entries(h.fingers).map(([k, v]) => `  ${k.padEnd(7)}b${n(v.base)} c${n(v.curl)} s${n(v.spread)}`),
  ];
  return [
    `face ${n(f.faceConfidence)}  torso ${n(f.torsoRoll)}`,
    `pitch${n(f.head.pitch)} yaw${n(f.head.yaw)} roll${n(f.head.roll)}`,
    `body ${n(f.body.confidence)} x${n(f.body.x)} y${n(f.body.y)}`, `  scale${n(f.body.scale)} yaw${n(f.body.yaw)}`,
    'LEFT', ...arm(f.arms.left), ...hand(f.hands.left), 'RIGHT', ...arm(f.arms.right), ...hand(f.hands.right),
    ...Object.entries(f.blendshapes).filter(([, v]) => (v ?? 0) > 0.05).map(([k, v]) => `${k.padEnd(20)}${n(v ?? 0)}`),
  ].join('\n');
}

setInterval(() => {
  const now = performance.now();
  const stats = tracker.stats();
  $('speed').textContent = (['face', 'pose', 'hands'] as const).map((task) => {
    const recent = log.filter((l) => l.task === task && l.arrived > now - 2000);
    const s = stats[task];
    return s ? `${task} ${(recent.length / 2).toFixed(0)}Hz ${s.costMs.toFixed(0)}ms ${s.model} ${s.delegate} ${s.kind}` : '';
  }).join(' | ');
}, 500);

function draw(): void {
  requestAnimationFrame(draw);
  drawOverlay();
  $('numbers').textContent = latest ? numbers(latest) : 'null';
}
draw();
