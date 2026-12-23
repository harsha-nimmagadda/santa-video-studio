import { Color, Fog, Group, HemisphereLight, Mesh, MeshStandardMaterial, PlaneGeometry, PointLight, Scene } from 'three';
import type { SceneInstance, Vec3 } from '../core/types';
import { Props, ball, box, cone, cyl, disposeScene, extrude, fairyLights, gem, faceLight, keyLight, planks, rimLight, rng, starShape, swag, tiled, torus } from './kit';
import { blocks, candyCane, drum, nutcracker, present, rings, rocket, teddy, toyBall } from './toys';

const WALL = -2.2; // room for him to step back

/** A toothed wheel in the XY plane. */
function gear(radius: number, teeth: number, color: string): Group {
  const p = new Props();
  const pts: [number, number][] = [];
  for (let i = 0; i < teeth * 4; i++) {
    const a = (i / (teeth * 4)) * Math.PI * 2;
    const r = i % 4 < 2 ? radius : radius * 0.83;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  p.add(extrude(pts, 0.05), color, [0, 0, 0], [0, 0, 0], 1, 'gloss');
  p.add(torus(radius * 0.45, radius * 0.09), '#5a3418', [0, 0, 0.035]);
  for (let i = 0; i < 3; i++) p.add(box(radius * 0.9, radius * 0.11, 0.025), '#5a3418', [0, 0, 0.035], [0, 0, (i * Math.PI) / 3]);
  p.add(cyl(radius * 0.14, radius * 0.14, 0.09), '#c4242f', [0, 0, 0.04], [Math.PI / 2, 0, 0], 1, 'gloss');
  return p.build({ cast: false });
}

function car(color: string, engine: boolean): Group {
  const p = new Props();
  p.add(box(0.24, 0.05, 0.11), '#2b2b30', [0, 0.055, 0]);
  if (engine) {
    p.add(cyl(0.05, 0.05, 0.14), color, [0.045, 0.13, 0], [0, 0, Math.PI / 2], 1, 'gloss');
    p.add(box(0.09, 0.13, 0.11), color, [-0.07, 0.145, 0], [0, 0, 0], 1, 'gloss');
    p.add(box(0.11, 0.025, 0.13), '#f2c14e', [-0.07, 0.222, 0]);
    p.add(cyl(0.03, 0.018, 0.07), '#2b2b30', [0.08, 0.205, 0]);
    p.add(gem(0.022), '#ffe9a0', [0.12, 0.13, 0], [0, 0, 0], 1, 'glow');
  } else {
    p.add(box(0.21, 0.07, 0.11), color, [0, 0.115, 0], [0, 0, 0], 1, 'gloss');
    present(p, [-0.045, 0.148, 0], 0.08, 0.07, 0.08, '#f4f0e6', '#c4242f');
    p.add(ball(0.042), '#48a860', [0.055, 0.19, 0], [0, 0, 0], 1, 'gloss');
  }
  for (const x of [-0.075, 0.075]) for (const z of [-0.058, 0.058]) p.add(cyl(0.035, 0.035, 0.022), '#c4242f', [x, 0.035, z], [Math.PI / 2, 0, 0], 1, 'gloss');
  return p.build({ cast: false });
}

export function workshop(): SceneInstance {
  const scene = new Scene();
  scene.background = new Color('#201208');
  scene.fog = new Fog('#2a170b', 6.5, 12);
  const r = rng(5);

  const wall = new Mesh(new PlaneGeometry(9, 5), new MeshStandardMaterial({ map: tiled(planks(['#8a5530', '#95603a', '#7d4b2a'], true, 4), 4, 2), roughness: 0.9 }));
  wall.position.set(0, 2.5, WALL);
  wall.receiveShadow = true;
  const floor = new Mesh(new PlaneGeometry(9, 7), new MeshStandardMaterial({ map: tiled(planks(['#5e3a20', '#6b4426', '#52321b'], false, 9), 3, 3), roughness: 0.7 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, WALL + 3.5);
  floor.receiveShadow = true;
  scene.add(wall, floor);

  const p = new Props();
  // timber frame
  for (const x of [-2.75, 2.75]) p.add(box(0.16, 4, 0.12), '#4a2a14', [x, 2, WALL + 0.06]);
  p.add(box(9, 0.16, 0.16), '#4a2a14', [0, 2.82, WALL + 0.08]);

  // shelves of toys either side; the middle stays plain so his head reads clearly
  const toys: ((pos: Vec3) => void)[] = [
    (v) => teddy(p, v, 0.95),
    (v) => rocket(p, v, 0.95),
    (v) => blocks(p, v, 1),
    (v) => drum(p, v, 1),
    (v) => rings(p, v, 0.95),
    (v) => nutcracker(p, v, 0.85),
    (v) => toyBall(p, v, 0.11, '#2f7fd1', '#f4f0e6'),
    (v) => present(p, v, 0.24, 0.19, 0.2, '#2e8b57', '#f2c14e', 0.2),
    (v) => teddy(p, v, 0.85, '#e8d3b0'),
    (v) => toyBall(p, v, 0.09, '#d9402f', '#f2c14e'),
    (v) => present(p, v, 0.2, 0.26, 0.2, '#c4242f', '#f4f0e6', -0.3),
  ];
  let n = 0;
  for (const side of [-1, 1]) {
    for (const [level, y] of [0.58, 1.08, 1.58].entries()) {
      const inner = 0.66 + level * 0.04;
      p.add(box(1.75, 0.05, 0.3), '#b5793f', [side * (inner + 0.875), y, WALL + 0.15]);
      for (const x of [inner + 0.1, inner + 1.6]) p.add(box(0.05, 0.16, 0.2), '#5a3418', [side * x, y - 0.1, WALL + 0.1]);
      for (let i = 0; i < 6; i++) toys[(n++ * 4) % toys.length]([side * (inner + 0.17 + i * 0.285), y + 0.027, WALL + 0.16]);
    }
  }

  // track shelf high across the back
  const trackY = 2.1;
  p.add(box(6, 0.045, 0.2), '#b5793f', [0, trackY, WALL + 0.1]);
  p.add(box(6, 0.025, 0.015), '#d9a35a', [0, trackY - 0.03, WALL + 0.205]);
  for (const z of [0.052, 0.148]) p.add(box(6, 0.012, 0.012), '#b9bec9', [0, trackY + 0.028, WALL + z], [0, 0, 0], 1, 'gloss');

  // workbench with half-built toys
  p.at([-2.15, 0, -1.55], 0.25, 1, () => {
    p.add(box(1.0, 0.09, 0.55), '#c08a4c', [0, 0.74, 0]);
    for (const x of [-0.43, 0.43]) for (const z of [-0.2, 0.2]) p.add(box(0.09, 0.72, 0.09), '#6b3f1f', [x, 0.36, z]);
    p.add(box(0.9, 0.06, 0.4), '#8a5a30', [0, 0.3, 0]);
    rocket(p, [-0.3, 0.785, 0], 0.9);
    blocks(p, [0.27, 0.785, 0.02], 0.9, 0.3);
    p.add(cyl(0.018, 0.018, 0.22), '#d9a35a', [0, 0.805, 0.16], [0, 0.4, Math.PI / 2]);
    p.add(box(0.07, 0.055, 0.12), '#8d929c', [0.11, 0.815, 0.11], [0, 0.4, 0], 1, 'gloss');
    for (let i = 0; i < 4; i++) p.add(cyl(0.035, 0.035, 0.09), ['#d9402f', '#2f7fd1', '#48a860', '#f2c632'][i], [-0.13 + i * 0.08, 0.83, -0.16], [0, 0, 0], 1, 'gloss');
    present(p, [0.1, 0.33, 0], 0.34, 0.24, 0.3, '#c4242f', '#f2c14e');
  });

  // sacks and parcels
  p.add(ball(0.3), '#a9772f', [2.15, 0.27, -1.6], [0, 0, 0], [1, 1.05, 0.9]);
  p.add(cyl(0.13, 0.09, 0.16), '#a9772f', [2.15, 0.63, -1.6]);
  p.add(torus(0.1, 0.022), '#7a1f28', [2.15, 0.58, -1.6], [Math.PI / 2, 0, 0]);
  present(p, [1.6, 0, -1.55], 0.26, 0.24, 0.26, '#2f7fd1', '#f4f0e6', 0.5);
  candyCane(p, [2.6, 0, -1.5], 1.3, -1);
  candyCane(p, [-2.8, 0, -1.5], 1.2, 1);

  // overhead bunting
  const bunting = [...swag([-3.0, 2.76, -1.7], [0, 2.7, -1.7], 0.1, 15), ...swag([0, 2.7, -1.7], [3.0, 2.76, -1.7], 0.1, 15)];
  bunting.forEach(([x, y, z], i) => p.add(cone(0.085, 0.17, 3), ['#c4242f', '#f4f0e6', '#2e8b57', '#f2b632'][i % 4], [x, y - 0.08, z], [Math.PI, 0, 0], [1, 1, 0.12]));

  // hanging lamps
  const lamps: Vec3[] = [[-0.68, 2.3, -1.5], [0.7, 2.34, -1.5]];
  for (const [x, y, z] of lamps) {
    p.add(cyl(0.008, 0.008, 1.5), '#2a1a10', [x, y + 0.85, z]);
    p.add(cyl(0.05, 0.17, 0.15), '#1f6b52', [x, y + 0.05, z], [0, 0, 0], 1, 'gloss');
    p.add(torus(0.17, 0.012), '#f2c14e', [x, y - 0.025, z], [Math.PI / 2, 0, 0], 1, 'gloss');
    p.add(ball(0.065), '#ffe7a8', [x, y - 0.035, z], [0, 0, 0], 1, 'glow');
  }
  p.add(extrude(starShape(0.13), 0.04), '#f2b632', [0, 2.52, WALL + 0.08], [0, 0, 0], 1, 'gloss');
  scene.add(p.build());

  const gears: [Group, number][] = [
    [gear(0.21, 12, '#e2a93c'), 0.35], [gear(0.14, 8, '#2e8b57'), -0.525], [gear(0.11, 7, '#c4242f'), 0.6],
    [gear(0.18, 10, '#2f7fd1'), -0.3], [gear(0.12, 8, '#e2a93c'), 0.44],
  ];
  const gearPos: Vec3[] = [[-1.42, 2.4, WALL + 0.07], [-1.11, 2.31, WALL + 0.09], [-1.69, 2.27, WALL + 0.11], [1.25, 2.39, WALL + 0.07], [1.53, 2.29, WALL + 0.09]];
  gears.forEach(([g], i) => { g.position.set(...gearPos[i]); scene.add(g); });

  const train = new Group();
  [car('#c4242f', true), car('#2f7fd1', false), car('#f2b632', false), car('#2e8b57', false)].forEach((c, i) => {
    c.position.x = -i * 0.29;
    train.add(c);
  });
  train.position.set(0, trackY + 0.032, WALL + 0.1);
  scene.add(train);

  const bulbs = fairyLights(
    [...swag([-2.7, 1.98, WALL + 0.24], [-1.0, 2.0, WALL + 0.24], 0.07, 12), ...swag([1.0, 2.0, WALL + 0.24], [2.7, 1.98, WALL + 0.24], 0.07, 12),
      ...Array.from({ length: 14 }, (): Vec3 => [(r() > 0.5 ? 1 : -1) * (0.9 + r() * 1.5), 2.72 + r() * 0.04, WALL + 0.18])],
    0.02, ['#ffd27a', '#ffb45a', '#fff1c4'],
  );
  scene.add(bulbs.object);

  const lampLights = lamps.map(([x, y, z]) => {
    const l = new PointLight('#ffb866', 2.2, 4, 1.6);
    l.position.set(x, y - 0.15, z);
    scene.add(l);
    return l;
  });
  scene.add(new HemisphereLight('#ffe6c8', '#3d2415', 0.8), keyLight('#ffe6c4', 1.9), rimLight('#a8ccff', 1.7, [-1.8, 2.6, -2]));

  scene.add(faceLight('#fff3e8', 1.2));

  return {
    scene,
    update(dt, t) {
      for (const [g, speed] of gears) g.rotation.z += speed * dt;
      // Loops along the track, re-entering from the left well outside the widest frame.
      train.position.x = ((t * 0.28 + 2.2) % 7) - 3;
      lampLights.forEach((l, i) => (l.intensity = 2.2 + 0.08 * Math.sin(t * 3 + i * 2)));
      bulbs.update(dt, t);
    },
    dispose: () => disposeScene(scene),
  };
}
