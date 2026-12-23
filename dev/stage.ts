import { santa } from '../src/characters/santa';
import type { AspectRatio, Gift } from '../src/core/types';
import { scenes } from '../src/scenes';
import { createStage } from '../src/stage';
import { createDemoSource } from '../src/tracking';

const bar = document.getElementById('bar')!;
const stage = createStage();
document.getElementById('view')!.append(stage.canvas);

function button(label: string, onClick: () => void): void {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = onClick;
  bar.append(b);
}

stage.setScene(scenes[0]);
try {
  stage.setCharacter(santa);
} catch (error) {
  console.warn('character unavailable', error);
}
let demo: ReturnType<typeof createDemoSource> | null = null;
try {
  demo = createDemoSource();
} catch (error) {
  console.warn('demo source unavailable', error);
}
/** Sliders override the demo's body placement. */
const body = { on: false, x: 0, y: 0, scale: 1 };
stage.setPerformanceSource((now) => {
  const frame = demo?.(now);
  if (!frame) return null;
  return body.on ? { ...frame, body: { confidence: 1, x: body.x, y: body.y, scale: body.scale, yaw: 0 } } : frame;
});

const photo = (() => {
  const c = document.createElement('canvas');
  c.width = 400;
  c.height = 300;
  const g = c.getContext('2d')!;
  g.fillStyle = '#7ec8f0';
  g.fillRect(0, 0, 400, 300);
  g.fillStyle = '#d9402f';
  g.fillRect(90, 130, 220, 80);
  g.fillStyle = '#222';
  for (const x of [140, 260]) { g.beginPath(); g.arc(x, 220, 35, 0, 7); g.fill(); }
  return c.toDataURL();
})();
const gifts: [string, Gift][] = [
  ['gift', { id: 'bike', label: 'A shiny red bicycle' }],
  ['gift+photo', { id: 'car', label: 'Racing car set', photoUrl: photo }],
  ['gift bad photo', { id: 'bad', label: 'Teddy bear', photoUrl: 'data:image/png;base64,nope' }],
];

for (const s of scenes) button(s.name, () => stage.setScene(s));
for (const a of ['16:9', '9:16', '1:1'] as AspectRatio[]) button(a, () => stage.setAspect(a));
const input = document.createElement('input');
input.value = 'Merry Christmas, Aanya!';
bar.append(input);
button('title', () => stage.setTitle(input.value));
button('no title', () => stage.setTitle(''));
for (const [label, gift] of gifts) button(label, () => void stage.revealGift(gift).then(() => console.log('gift open', gift.id)));
button('hide gift', () => stage.hideGift());
button('wave', () => stage.playGesture('wave'));
button('laugh', () => stage.playGesture('laugh'));
for (const [key, min, max] of [['x', -1, 1], ['y', -0.6, 0.6], ['scale', 0.8, 1.35]] as const) {
  const slider = Object.assign(document.createElement('input'), { type: 'range', min: String(min), max: String(max), step: '0.01', value: String(body[key]) });
  slider.oninput = () => { body.on = true; body[key] = Number(slider.value); };
  bar.append(`body ${key}`, slider);
}
button('demo body', () => { body.on = false; });
const readout = document.createElement('span');
bar.append(readout);
setInterval(() => {
  const s = stage.stats();
  readout.textContent = `${s.calls} calls, ${Math.round(s.triangles / 1000)}k tris, ${s.frameMs.toFixed(1)} ms (cpu ${s.cpuMs.toFixed(1)}), q${s.quality}`;
}, 500);

stage.start();
Object.assign(window, { stage, scenes, gifts, santa, body });
