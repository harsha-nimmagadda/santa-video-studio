/** Festive ribbon title, drawn to a canvas texture and composited in an ortho pass so it is recorded. */
import { CanvasTexture, LinearFilter, Mesh, MeshBasicMaterial, OrthographicCamera, PlaneGeometry, Scene, SRGBColorSpace } from 'three';
import type { Layout } from './layout';

const FONT = 'Georgia, "Noto Serif", "Times New Roman", "Noto Sans", "Nirmala UI", system-ui, serif';

const segments = (text: string): string[] =>
  typeof Intl.Segmenter === 'function' ? Array.from(new Intl.Segmenter().segment(text), (s) => s.segment) : Array.from(text);

/** At most two balanced lines; splits between words, or between graphemes for text without spaces. */
function wrap(g: CanvasRenderingContext2D, text: string, max: number): string[] {
  if (g.measureText(text).width <= max) return [text];
  let units = text.split(' ');
  let glue = ' ';
  if (units.length === 1) { units = segments(text); glue = ''; }
  let best = [text];
  let bestWidth = g.measureText(text).width;
  for (let i = 1; i < units.length; i++) {
    const lines = [units.slice(0, i).join(glue), units.slice(i).join(glue)];
    const w = Math.max(...lines.map((l) => g.measureText(l).width));
    if (w < bestWidth) { best = lines; bestWidth = w; }
  }
  return best;
}

function paint(text: string, layout: Layout): HTMLCanvasElement {
  const maxW = layout.title.maxWidth * layout.width;
  const maxH = layout.title.maxHeight * layout.height;
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d')!;
  let size = Math.round(layout.title.fontSize * layout.height);
  let lines: string[] = [];
  let textW = 0;
  for (;;) {
    g.font = `bold ${size}px ${FONT}`;
    const room = maxW - size * 2.2;
    lines = wrap(g, text, room);
    textW = Math.max(...lines.map((l) => g.measureText(l).width));
    if ((textW <= room && lines.length * size * 1.22 + size * 0.6 <= maxH) || size <= 14) break;
    size = Math.floor(size * 0.92);
  }
  const lineH = size * 1.22;
  const bandH = lines.length * lineH + size * 0.42;
  const tail = size * 0.85;
  const bandW = Math.min(maxW - tail, Math.max(textW + size * 1.3, size * 6));
  canvas.width = Math.ceil(bandW + tail * 2);
  canvas.height = Math.ceil(bandH + size * 0.6);
  const x = (canvas.width - bandW) / 2;
  const y = size * 0.14;

  g.shadowColor = 'rgba(0,0,0,0.45)';
  g.shadowBlur = size * 0.25;
  g.shadowOffsetY = size * 0.1;
  // swallow tails tucked behind the band
  for (const [edge, dir] of [[x, -1], [x + bandW, 1]] as const) {
    const top = y + size * 0.3;
    g.fillStyle = '#7d101f';
    g.beginPath();
    g.moveTo(edge - dir * size * 0.3, top);
    g.lineTo(edge + dir * tail * 0.92, top);
    g.lineTo(edge + dir * tail * 0.55, top + bandH / 2);
    g.lineTo(edge + dir * tail * 0.92, top + bandH);
    g.lineTo(edge - dir * size * 0.3, top + bandH);
    g.fill();
  }
  const red = g.createLinearGradient(0, y, 0, y + bandH);
  red.addColorStop(0, '#d92a3c');
  red.addColorStop(1, '#a01528');
  g.fillStyle = red;
  g.beginPath();
  g.roundRect(x, y, bandW, bandH, size * 0.28);
  g.fill();
  g.shadowColor = 'transparent';
  g.strokeStyle = '#f7d27a';
  g.lineWidth = Math.max(2, size * 0.06);
  g.beginPath();
  g.roundRect(x + size * 0.14, y + size * 0.14, bandW - size * 0.28, bandH - size * 0.28, size * 0.18);
  g.stroke();

  g.font = `bold ${size}px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.direction = /[\u0590-\u08ff\ufb1d-\ufefc]/.test(text) ? 'rtl' : 'ltr';
  g.lineJoin = 'round';
  lines.forEach((line, i) => {
    const ly = y + size * 0.21 + lineH * (i + 0.5);
    g.strokeStyle = '#5a0712';
    g.lineWidth = size * 0.17;
    g.strokeText(line, canvas.width / 2, ly, bandW - size);
    const gold = g.createLinearGradient(0, ly - size / 2, 0, ly + size / 2);
    gold.addColorStop(0, '#fffdf0');
    gold.addColorStop(0.55, '#ffe9a6');
    gold.addColorStop(1, '#f6c453');
    g.fillStyle = gold;
    g.fillText(line, canvas.width / 2, ly, bandW - size);
  });
  // holly sprigs on both ends
  for (const [edge, dir] of [[x, 1], [x + bandW, -1]] as const) {
    g.save();
    g.translate(edge + dir * size * 0.14, y + size * 0.16);
    g.scale(dir, 1);
    for (const a of [-2.5, 0.7]) {
      g.save();
      g.rotate(a);
      g.fillStyle = '#2f8f52';
      g.beginPath();
      g.moveTo(0, 0);
      g.quadraticCurveTo(size * 0.25, -size * 0.24, size * 0.55, 0);
      g.quadraticCurveTo(size * 0.25, size * 0.24, 0, 0);
      g.fill();
      g.restore();
    }
    g.fillStyle = '#ff5a4f';
    for (const [bx, by] of [[0, -0.07], [0.09, 0.07], [-0.08, 0.08]]) {
      g.beginPath();
      g.arc(bx * size, by * size, size * 0.09, 0, 7);
      g.fill();
    }
    g.restore();
  }
  return canvas;
}

export class Title {
  readonly scene = new Scene();
  /** Pixel space, origin bottom-left. */
  readonly camera = new OrthographicCamera(0, 1, 1, 0, -1, 1);
  private mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private text = '';
  private shown = 0;
  private layout: Layout;

  constructor(layout: Layout) {
    this.layout = layout;
    const material = new MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
    this.mesh = new Mesh(new PlaneGeometry(1, 1), material);
    this.mesh.visible = false;
    this.scene.add(this.mesh);
    this.resize(layout);
  }

  get visible(): boolean { return this.mesh.visible; }

  set(text: string): void {
    const next = text.trim().replace(/\s+/g, ' ').slice(0, 120);
    if (next === this.text) return;
    this.text = next;
    if (next) this.redraw();
  }

  resize(layout: Layout): void {
    this.layout = layout;
    this.camera.right = layout.width;
    this.camera.top = layout.height;
    this.camera.updateProjectionMatrix();
    if (this.text) this.redraw();
  }

  private redraw(): void {
    const canvas = paint(this.text, this.layout);
    const map = new CanvasTexture(canvas);
    map.colorSpace = SRGBColorSpace;
    map.minFilter = LinearFilter;
    map.generateMipmaps = false;
    this.mesh.material.map?.dispose();
    this.mesh.material.map = map;
    this.mesh.material.needsUpdate = true;
    this.mesh.userData.size = [canvas.width, canvas.height];
  }

  update(dt: number, t: number): void {
    const target = this.text ? 1 : 0;
    this.shown = Math.max(0, Math.min(1, this.shown + (target ? dt / 0.6 : -dt / 0.35)));
    this.mesh.visible = this.shown > 0;
    if (!this.mesh.visible) return;
    const [w, h] = this.mesh.userData.size as [number, number];
    const u = this.shown - 1;
    const pop = target ? 1 + 2.4 * u * u * u + 1.4 * u * u : this.shown; // overshoot in, ease out
    const scale = 0.7 + 0.3 * pop;
    this.mesh.material.opacity = Math.min(1, this.shown * 2);
    this.mesh.scale.set(w * scale, h * scale, 1);
    this.mesh.position.set(
      this.layout.width / 2,
      this.layout.title.bottom * this.layout.height + h / 2 - (1 - pop) * h * 0.5 + Math.sin(t * 1.6) * this.layout.height * 0.002,
      0,
    );
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.map?.dispose();
    this.mesh.material.dispose();
  }
}
