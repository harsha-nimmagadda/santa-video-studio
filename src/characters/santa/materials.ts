/** Materials and their procedurally generated, tiling textures. */
import {
  CanvasTexture, Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial,
  RepeatWrapping, RGBAFormat, SRGBColorSpace, Vector2, type Texture,
} from 'three';
import { clamp01, hash, lerp, smoothstep } from './math';

/** Bake a tiling height function (u, v in 0..1) to a normal map. */
function normalMap(size: number, rows: number, strength: number, height: (u: number, v: number) => number): DataTexture {
  const h = new Float32Array(size * rows);
  for (let y = 0; y < rows; y++) for (let x = 0; x < size; x++) h[y * size + x] = height(x / size, y / rows);
  const px = new Uint8Array(size * rows * 4);
  const at = (x: number, y: number) => h[((y + rows) % rows) * size + ((x + size) % size)]!;
  for (let y = 0; y < rows; y++) for (let x = 0; x < size; x++) {
    const dx = (at(x - 1, y) - at(x + 1, y)) * strength, dy = (at(x, y - 1) - at(x, y + 1)) * strength;
    const l = Math.hypot(dx, dy, 1), k = (y * size + x) * 4;
    px[k] = (dx / l * 0.5 + 0.5) * 255;
    px[k + 1] = (dy / l * 0.5 + 0.5) * 255;
    px[k + 2] = (1 / l * 0.5 + 0.5) * 255;
    px[k + 3] = 255;
  }
  const t = new DataTexture(px, size, rows, RGBAFormat);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Tiling value noise with independent frequencies per axis. */
function noise(u: number, v: number, fu: number, fv: number, seed: number) {
  const x = u * fu, y = v * fv;
  const ix = Math.floor(x), iy = Math.floor(y);
  const sx = smoothstep(0, 1, x - ix), sy = smoothstep(0, 1, y - iy);
  const g = (a: number, b: number) => hash(((a % fu) + fu) % fu + (((b % fv) + fv) % fv) * 131 + seed * 977);
  return lerp(lerp(g(ix, iy), g(ix + 1, iy), sx), lerp(g(ix, iy + 1), g(ix + 1, iy + 1), sx), sy);
}

function woolHeight(cells: number) {
  return (u: number, v: number) => {
    const x = u * cells, y = v * cells, ix = Math.floor(x), iy = Math.floor(y);
    let best = 9;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const a = ((ix + i) % cells + cells) % cells, b = ((iy + j) % cells + cells) % cells;
      const dx = ix + i + hash(a + b * 57) - x, dy = iy + j + hash(a * 31 + b * 17 + 5) - y;
      best = Math.min(best, dx * dx + dy * dy);
    }
    return clamp01(1 - best) + noise(u, v, 48, 48, 3) * 0.3 + noise(u, v, 100, 100, 8) * 0.25;
  };
}

function irisTexture(): CanvasTexture {
  const n = 512, c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  const m = n / 2;
  const white = g.createRadialGradient(m, m, 0, m, m, m);
  white.addColorStop(0, '#fffdf9');
  white.addColorStop(0.72, '#fbf4ee');
  white.addColorStop(1, '#e6cfc6');
  g.fillStyle = white;
  g.fillRect(0, 0, n, n);
  const r = n * 0.29;
  const iris = g.createRadialGradient(m, m + r * 0.25, r * 0.2, m, m, r);
  iris.addColorStop(0, '#8fd0ef');
  iris.addColorStop(0.55, '#3f8fc7');
  iris.addColorStop(0.86, '#1f5488');
  iris.addColorStop(1, '#13304f');
  g.fillStyle = iris;
  g.beginPath(); g.arc(m, m, r, 0, 7); g.fill();
  for (let i = 0; i < 90; i++) { // iris fibres
    const a = (i / 90) * Math.PI * 2 + hash(i) * 0.05;
    g.strokeStyle = i % 2 ? 'rgba(205,238,255,.28)' : 'rgba(12,50,90,.22)';
    g.lineWidth = 1.5 + hash(i + 9) * 2;
    g.beginPath();
    g.moveTo(m + Math.cos(a) * r * 0.5, m + Math.sin(a) * r * 0.5);
    g.lineTo(m + Math.cos(a) * r * (0.75 + hash(i + 40) * 0.17), m + Math.sin(a) * r * (0.75 + hash(i + 40) * 0.17));
    g.stroke();
  }
  g.fillStyle = '#0b0d14';
  g.beginPath(); g.arc(m, m, r * 0.52, 0, 7); g.fill();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A faint cool glow keeps whites snowy under warm lamps without flattening the curls. */
const SNOW = new Color('#c4d6ff');

export function createMaterials() {
  const fleece = normalMap(192, 192, 1.8, woolHeight(14));
  const strands = normalMap(256, 32, 2.6, (u, v) => noise(u, v, 22, 3, 1) + 0.6 * noise(u, v, 52, 4, 2) + 0.3 * noise(u, v, 110, 6, 4));
  const felt = normalMap(128, 128, 1.1, (u, v) => noise(u, v, 60, 60, 5) * 0.6 + noise(u, v, 30, 30, 6) * 0.4 + noise(u, v, 12, 12, 7) * 0.5);
  const iris = irisTexture();
  const vertexColors = true;
  const materials = {
    felt: new MeshPhysicalMaterial({ vertexColors, roughness: 0.86, normalMap: felt, normalScale: new Vector2(0.45, 0.45), sheen: 0.5, sheenRoughness: 0.4, sheenColor: new Color('#a8908a') }),
    fur: new MeshPhysicalMaterial({ vertexColors, roughness: 0.95, normalMap: fleece, normalScale: new Vector2(0.7, 0.7), emissive: SNOW, emissiveIntensity: 0.13, sheen: 0.5, sheenRoughness: 0.6, sheenColor: new Color('#f4f7ff') }),
    hair: new MeshStandardMaterial({ vertexColors, roughness: 0.72, normalMap: strands, normalScale: new Vector2(0.5, 0.5), emissive: SNOW, emissiveIntensity: 0.13 }),
    skin: new MeshPhysicalMaterial({ vertexColors, roughness: 0.55, emissive: new Color('#ff8c84'), emissiveIntensity: 0.07, sheen: 0.5, sheenRoughness: 0.5, sheenColor: new Color('#ff8f78') }),
    mouth: new MeshStandardMaterial({ vertexColors, roughness: 0.55, emissive: new Color('#7a2a24'), emissiveIntensity: 0.12 }),
    leather: new MeshStandardMaterial({ vertexColors, roughness: 0.42 }),
    gold: new MeshStandardMaterial({ vertexColors, roughness: 0.28, metalness: 0.85, emissive: new Color('#5a3200'), emissiveIntensity: 0.35 }),
    eyes: new MeshPhysicalMaterial({ map: iris, vertexColors, emissive: new Color('#ffffff'), emissiveMap: iris, emissiveIntensity: 0.16, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06 }),
    glint: new MeshBasicMaterial({ color: '#ffffff' }),
  };
  const textures: Texture[] = [fleece, strands, felt, iris];
  return {
    materials,
    dispose() {
      for (const m of Object.values(materials)) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}
export type Materials = ReturnType<typeof createMaterials>['materials'];
