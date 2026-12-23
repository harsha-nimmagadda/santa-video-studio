import type { ArmPose, PerformanceFrame } from '../src/core/types';
import { createDemoSource, createTracker } from '../src/tracking';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>('video');
const figure = $<HTMLCanvasElement>('figure').getContext('2d')!;
const mirror = $<HTMLInputElement>('mirror');
const status = $('status');

const tracker = createTracker();
let source: ((nowMs: number) => PerformanceFrame | null) | null = null;
let stopFeed = () => {};

/** Photos become a video via a canvas. `paint` can be replaced in the console to alter the picture. */
const still = { paint: null as ((ctx: CanvasRenderingContext2D, img: ImageBitmap) => void) | null };
const stats = { drawn: 0, worstFrameMs: 0 };
Object.assign(window, { trackingDebug: { tracker, still, stats, sample: () => source?.(performance.now()) } });

function release(): void {
  tracker.stop();
  source = null;
  stopFeed();
  stopFeed = () => {};
  if (video.srcObject instanceof MediaStream) video.srcObject.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
  if (video.src) URL.revokeObjectURL(video.src);
  video.removeAttribute('src');
}

async function track(mirrored: boolean): Promise<void> {
  mirror.checked = mirrored;
  await video.play();
  tracker.start(video, { mirror: mirrored });
  source = (now) => tracker.sample(now);
  await tracker.init((p) => (status.textContent = `Loading ${Math.round(p * 100)}%`));
  status.textContent = 'Tracking';
}

async function photoStream(file: File): Promise<MediaStream> {
  const img = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d')!;
  const timer = setInterval(() => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (still.paint) still.paint(ctx, img);
    else ctx.drawImage(img, 0, 0);
  }, 33);
  stopFeed = () => clearInterval(timer);
  return canvas.captureStream(30);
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
  video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
  await track(true);
});
$('file').onchange = guard(async () => {
  const file = $<HTMLInputElement>('file').files?.[0];
  if (!file) return;
  release();
  if (file.type.startsWith('image/')) video.srcObject = await photoStream(file);
  else video.src = URL.createObjectURL(file);
  await track(false);
});
mirror.onchange = () => {
  if (source && (video.src || video.srcObject)) tracker.start(video, { mirror: mirror.checked });
};
$('calibrate').onclick = () => tracker.calibrate();
$('stop').onclick = () => {
  release();
  status.textContent = 'Stopped';
};

/** Front view of the character: +X is screen right. */
function drawFigure(f: PerformanceFrame): void {
  const s = 80;
  figure.save();
  figure.translate(240, 210);
  figure.scale(1, -1);
  figure.rotate(f.torsoRoll);
  figure.lineWidth = 6;
  const arm = (a: ArmPose, x: number, colour: string) => {
    figure.globalAlpha = 0.15 + 0.85 * a.confidence;
    figure.strokeStyle = colour;
    figure.beginPath();
    figure.moveTo(x, 40);
    figure.lineTo(x + a.upper[0] * s, 40 + a.upper[1] * s);
    figure.lineTo(x + (a.upper[0] + a.fore[0]) * s, 40 + (a.upper[1] + a.fore[1]) * s);
    figure.stroke();
  };
  arm(f.arms.left, 45, '#5cf');
  arm(f.arms.right, -45, '#fa5');
  figure.globalAlpha = 0.15 + 0.85 * f.faceConfidence;
  figure.strokeStyle = '#eee';
  figure.strokeRect(-45, -90, 90, 130);
  figure.translate(0, 95);
  figure.rotate(f.head.roll);
  figure.strokeRect(-35, -40, 70, 80);
  figure.fillStyle = '#eee';
  const nx = Math.sin(f.head.yaw) * 40;
  const ny = -Math.sin(f.head.pitch) * 40;
  const b = f.blendshapes;
  figure.fillRect(nx - 3, ny - 3, 6, 6);
  figure.fillRect(nx + 10, ny + 12, 10, 1 + 8 * (1 - (b.eyeBlinkLeft ?? 0)));
  figure.fillRect(nx - 20, ny + 12, 10, 1 + 8 * (1 - (b.eyeBlinkRight ?? 0)));
  figure.fillRect(nx - 12, ny - 16 - 16 * (b.jawOpen ?? 0), 24, 3 + 16 * (b.jawOpen ?? 0));
  figure.restore();
}

const n = (v: number) => v.toFixed(2).padStart(6);
let last = performance.now();
function draw(now: number): void {
  requestAnimationFrame(draw);
  stats.drawn++;
  stats.worstFrameMs = Math.max(stats.worstFrameMs, now - last);
  last = now;
  figure.clearRect(0, 0, 480, 360);
  const f = source?.(now) ?? null;
  if (!f) {
    $('numbers').textContent = 'null';
    return;
  }
  drawFigure(f);
  const arm = (a: ArmPose) => `${n(a.confidence)}  up ${a.upper.map(n)}  fore ${a.fore.map(n)}`;
  $('numbers').textContent = [
    `face  ${n(f.faceConfidence)}`,
    `pitch ${n(f.head.pitch)}  yaw ${n(f.head.yaw)}  roll ${n(f.head.roll)}`,
    `torso ${n(f.torsoRoll)}`,
    `left  ${arm(f.arms.left)}`,
    `right ${arm(f.arms.right)}`,
    ...Object.entries(f.blendshapes).map(([k, v]) => `${k.padEnd(20)}${n(v ?? 0)} ${'#'.repeat(Math.round((v ?? 0) * 20))}`),
  ].join('\n');
}
requestAnimationFrame(draw);
