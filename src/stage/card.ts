/** The gift card face: photo if it loads, otherwise a drawn festive illustration, plus the label. */
import type { Gift } from '../core/types';

export const CARD_W = 512;
export const CARD_H = 640;
const FONT = 'Georgia, "Noto Serif", "Noto Sans", "Nirmala UI", system-ui, serif';

/** Resolves null on any failure so a bad photo never blocks the reveal. */
export function loadPhoto(url: string | undefined): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    const done = (ok: boolean) => {
      clearTimeout(timer);
      resolve(ok && img.naturalWidth > 0 ? img : null);
    };
    const timer = setTimeout(() => done(false), 4000);
    if (!/^(blob|data):/.test(url)) img.crossOrigin = 'anonymous';
    img.onload = () => done(true);
    img.onerror = () => done(false);
    img.src = url;
  });
}

function star(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.45 : r;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.fill();
}

function illustration(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, seed: number): void {
  const [paper, ribbon, sky] = [['#d92a3c', '#ffd66e', '#123a63'], ['#2e8b57', '#ffe2a0', '#3b1f5c'], ['#2f6fd1', '#fff4d8', '#0f4a46']][seed % 3];
  const bg = g.createRadialGradient(x + w / 2, y + h * 0.55, 10, x + w / 2, y + h / 2, h * 0.75);
  bg.addColorStop(0, '#fff0c2');
  bg.addColorStop(0.35, sky);
  bg.addColorStop(1, '#0b1a33');
  g.fillStyle = bg;
  g.fillRect(x, y, w, h);
  g.fillStyle = '#ffe9a6';
  for (const [sx, sy, r] of [[0.14, 0.16, 18], [0.84, 0.12, 24], [0.9, 0.46, 12], [0.1, 0.52, 14], [0.5, 0.09, 13], [0.28, 0.28, 8], [0.72, 0.3, 9]]) star(g, x + w * sx, y + h * sy, r);
  g.fillStyle = '#eef4ff';
  g.beginPath();
  g.ellipse(x + w / 2, y + h * 1.04, w * 0.75, h * 0.2, 0, 0, 7);
  g.fill();
  const cx = x + w / 2, top = y + h * 0.45, bw = w * 0.52, bh = h * 0.4;
  g.fillStyle = paper;
  g.fillRect(cx - bw / 2, top, bw, bh);
  g.fillStyle = 'rgba(0,0,0,0.18)';
  g.fillRect(cx - bw / 2, top, bw, bh * 0.1);
  g.fillStyle = paper;
  g.beginPath();
  g.roundRect(cx - bw * 0.56, top - h * 0.09, bw * 1.12, h * 0.1, 8);
  g.fill();
  g.fillStyle = ribbon;
  g.fillRect(cx - bw * 0.08, top - h * 0.09, bw * 0.16, bh + h * 0.09);
  g.strokeStyle = ribbon;
  g.lineWidth = 16;
  g.lineJoin = 'round';
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(cx, top - h * 0.1);
    g.bezierCurveTo(cx + s * w * 0.3, top - h * 0.34, cx + s * w * 0.3, top - h * 0.02, cx, top - h * 0.1);
    g.stroke();
  }
}

function lines(g: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.split(' ');
  if (words.length === 1) return [text];
  const out: string[] = [];
  for (const word of words) {
    const joined = out.length ? `${out[out.length - 1]} ${word}` : word;
    if (out.length && g.measureText(joined).width <= max) out[out.length - 1] = joined;
    else out.push(word);
  }
  return out;
}

export function paintCard(gift: Gift, photo: HTMLImageElement | null): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const g = canvas.getContext('2d')!;
  const gold = g.createLinearGradient(0, 0, CARD_W, CARD_H);
  gold.addColorStop(0, '#ffe7a0');
  gold.addColorStop(0.5, '#d9a43a');
  gold.addColorStop(1, '#ffdc85');
  g.fillStyle = gold;
  g.beginPath();
  g.roundRect(0, 0, CARD_W, CARD_H, 38);
  g.fill();
  g.fillStyle = '#fffaf0';
  g.beginPath();
  g.roundRect(16, 16, CARD_W - 32, CARD_H - 32, 26);
  g.fill();

  const x = 36, y = 36, w = CARD_W - 72, h = 430;
  g.save();
  g.beginPath();
  g.roundRect(x, y, w, h, 18);
  g.clip();
  if (photo) {
    // whole photo visible, over a zoomed and dimmed copy that fills the letterbox
    const cover = Math.max(w / photo.naturalWidth, h / photo.naturalHeight);
    const fit = Math.min(w / photo.naturalWidth, h / photo.naturalHeight);
    const draw = (s: number) => g.drawImage(photo, x + (w - photo.naturalWidth * s) / 2, y + (h - photo.naturalHeight * s) / 2, photo.naturalWidth * s, photo.naturalHeight * s);
    draw(cover);
    g.fillStyle = 'rgba(20,30,50,0.6)';
    g.fillRect(x, y, w, h);
    draw(fit);
  } else {
    illustration(g, x, y, w, h, Array.from(gift.id).reduce((a, c) => a + c.charCodeAt(0), 0));
  }
  g.restore();

  const label = gift.label.trim().replace(/\s+/g, ' ').slice(0, 80);
  g.fillStyle = '#9c1426';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.direction = /[\u0590-\u08ff\ufb1d-\ufefc]/.test(label) ? 'rtl' : 'ltr';
  let size = 62;
  let rows: string[] = [];
  for (;;) {
    g.font = `bold ${size}px ${FONT}`;
    rows = lines(g, label, w);
    if ((rows.length <= 2 && rows.every((l) => g.measureText(l).width <= w) && rows.length * size * 1.12 <= 132) || size <= 26) break;
    size -= 3;
  }
  rows = rows.slice(0, 3);
  rows.forEach((l, i) => g.fillText(l, CARD_W / 2, 540 + (i - (rows.length - 1) / 2) * size * 1.12, w));
  return canvas;
}
