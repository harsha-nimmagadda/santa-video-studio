/** Little props reused across sets. All are built around their base centre. */
import type { Vec3 } from '../core/types';
import { Props, ball, box, cone, cyl, extrude, gem, starShape, torus } from './kit';

export function present(p: Props, pos: Vec3, w: number, h: number, d: number, paper: string, ribbon: string, yaw = 0): void {
  p.at(pos, yaw, 1, () => {
    p.add(box(w, h, d), paper, [0, h / 2, 0]);
    p.add(box(w * 0.16, h + 0.006, d + 0.006, 0.003), ribbon, [0, h / 2, 0], [0, 0, 0], 1, 'gloss');
    p.add(box(w + 0.006, h + 0.004, d * 0.16, 0.003), ribbon, [0, h / 2, 0], [0, 0, 0], 1, 'gloss');
    for (const s of [-1, 1]) p.add(torus(w * 0.13, w * 0.04), ribbon, [s * w * 0.12, h + w * 0.07, 0], [0, 0, s * -0.6], 1, 'gloss');
  });
}

export function teddy(p: Props, pos: Vec3, s: number, fur = '#b9763f', yaw = 0): void {
  p.at(pos, yaw, s, () => {
    p.add(ball(0.11), fur, [0, 0.12, 0], [0, 0, 0], [1, 1.15, 0.9]);
    p.add(ball(0.085), fur, [0, 0.3, 0]);
    for (const k of [-1, 1]) {
      p.add(ball(0.035), fur, [k * 0.065, 0.37, 0]);
      p.add(ball(0.045), fur, [k * 0.11, 0.16, 0.03], [0, 0, k * 0.6], [0.8, 1.4, 0.8]);
      p.add(ball(0.05), fur, [k * 0.08, 0.045, 0.08], [0, 0, 0], [1, 0.9, 1.3]);
      p.add(ball(0.012), '#1c1008', [k * 0.03, 0.32, 0.078], [0, 0, 0], 1, 'gloss');
    }
    p.add(ball(0.04), '#e6c39a', [0, 0.28, 0.065], [0, 0, 0], [1, 0.8, 0.8]);
    p.add(ball(0.013), '#1c1008', [0, 0.295, 0.1], [0, 0, 0], 1, 'gloss');
    p.add(torus(0.055, 0.016), '#c8202f', [0, 0.23, 0], [Math.PI / 2, 0, 0]);
  });
}

export function blocks(p: Props, pos: Vec3, s: number, yaw = 0): void {
  p.at(pos, yaw, s, () => {
    p.add(box(0.13, 0.13, 0.13), '#d9402f', [-0.075, 0.065, 0], [0, 0.2, 0]);
    p.add(box(0.13, 0.13, 0.13), '#2f7fd1', [0.075, 0.065, 0], [0, -0.15, 0]);
    p.add(box(0.13, 0.13, 0.13), '#f2b632', [0, 0.196, 0], [0, 0.5, 0]);
    p.add(extrude(starShape(0.038), 0.008, 0), '#fff4d0', [-0.062, 0.065, 0.07], [0, 0.2, 0]);
    p.add(torus(0.028, 0.009), '#fff4d0', [0.064, 0.065, 0.069], [0, -0.15, 0]);
  });
}

export function toyBall(p: Props, pos: Vec3, r: number, a: string, b: string): void {
  p.add(ball(r), a, [pos[0], pos[1] + r, pos[2]], [0, 0, 0], 1, 'gloss');
  p.add(torus(r, r * 0.14), b, [pos[0], pos[1] + r, pos[2]], [1.2, 0.3, 0], 1, 'gloss');
}

export function drum(p: Props, pos: Vec3, s: number): void {
  p.at(pos, 0, s, () => {
    p.add(cyl(0.11, 0.11, 0.14), '#c4242f', [0, 0.08, 0], [0, 0, 0], 1, 'gloss');
    for (const y of [0.012, 0.152]) p.add(torus(0.112, 0.012), '#f2c14e', [0, y, 0], [Math.PI / 2, 0, 0], 1, 'gloss');
    p.add(cyl(0.105, 0.105, 0.006), '#f5ead2', [0, 0.155, 0]);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      p.add(cyl(0.005, 0.005, 0.16, 5), '#fff1c4', [Math.sin(a) * 0.113, 0.082, Math.cos(a) * 0.113], [Math.cos(a) * 0.5, 0, -Math.sin(a) * 0.5]);
    }
  });
}

export function rocket(p: Props, pos: Vec3, s: number): void {
  p.at(pos, 0, s, () => {
    p.add(cyl(0.055, 0.07, 0.22), '#eef2f7', [0, 0.16, 0], [0, 0, 0], 1, 'gloss');
    p.add(cone(0.056, 0.11), '#d9402f', [0, 0.325, 0], [0, 0, 0], 1, 'gloss');
    p.add(torus(0.026, 0.009), '#f2b632', [0, 0.19, 0.062], [0, 0, 0], 1, 'gloss');
    p.add(ball(0.022), '#6fc3e8', [0, 0.19, 0.052], [0, 0, 0], 1, 'gloss');
    for (let i = 0; i < 3; i++) p.at([0, 0, 0], (i / 3) * Math.PI * 2, 1, () => p.add(box(0.012, 0.11, 0.07), '#d9402f', [0, 0.06, 0.085], [0.45, 0, 0]));
  });
}

export function rings(p: Props, pos: Vec3, s: number): void {
  p.at(pos, 0, s, () => {
    ['#d9402f', '#f08a2c', '#f2c632', '#48a860', '#2f7fd1'].forEach((c, i) =>
      p.add(torus(0.095 - i * 0.013, 0.027), c, [0, 0.03 + i * 0.05, 0], [Math.PI / 2, 0, 0], 1, 'gloss'));
    p.add(ball(0.035), '#8a4fc0', [0, 0.3, 0], [0, 0, 0], 1, 'gloss');
  });
}

export function nutcracker(p: Props, pos: Vec3, s: number): void {
  p.at(pos, 0, s, () => {
    for (const k of [-1, 1]) {
      p.add(cyl(0.022, 0.022, 0.13), '#1d2b50', [k * 0.028, 0.065, 0]);
      p.add(box(0.022, 0.11, 0.025), '#c4242f', [k * 0.072, 0.21, 0]);
    }
    p.add(cyl(0.055, 0.05, 0.14), '#c4242f', [0, 0.2, 0]);
    p.add(box(0.014, 0.12, 0.01), '#f2c14e', [0, 0.2, 0.053]);
    p.add(cyl(0.045, 0.045, 0.085), '#f1c29a', [0, 0.31, 0]);
    p.add(box(0.07, 0.035, 0.02), '#f4f1ea', [0, 0.28, 0.042]);
    p.add(cyl(0.05, 0.05, 0.11), '#141a2e', [0, 0.405, 0]);
    p.add(gem(0.018), '#f2c14e', [0, 0.43, 0.05], [0, 0, 0], 1, 'gloss');
    for (const k of [-1, 1]) p.add(ball(0.008), '#111', [k * 0.018, 0.32, 0.044]);
  });
}

export function candyCane(p: Props, pos: Vec3, s: number, flip = 1): void {
  p.at(pos, 0, s, () => {
    const colors = ['#d5283a', '#fbf6ee'];
    for (let i = 0; i < 12; i++) p.add(cyl(0.035, 0.035, 0.062), colors[i % 2], [0, 0.03 + i * 0.06, 0], [0, 0, 0], 1, 'gloss');
    for (let i = 0; i < 7; i++) {
      const a = (i + 0.5) * (Math.PI / 7);
      p.add(cyl(0.035, 0.035, 0.05), colors[i % 2], [flip * (0.09 - Math.cos(a) * 0.09), 0.72 + Math.sin(a) * 0.09, 0], [0, 0, -flip * (a - Math.PI)], 1, 'gloss');
    }
  });
}
