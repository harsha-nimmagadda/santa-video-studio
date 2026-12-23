import {
  AdditiveBlending, Color, Fog, HemisphereLight, Mesh, MeshStandardMaterial, PlaneGeometry, PointLight, Scene, ShaderMaterial,
} from 'three';
import type { SceneInstance, Vec3 } from '../core/types';
import { Props, ball, box, canvasTexture, cone, cyl, disposeScene, extrude, fairyLights, gem, faceLight, keyLight, planks, rimLight, rng, starShape, swag, tiled, torus } from './kit';
import { present, teddy } from './toys';

const WALL = -2.35; // far enough back that he can step away without walking into the tree or hearth

function wallpaper() {
  return canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#1d4a48';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#21524f';
    for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 28, h);
    g.fillStyle = 'rgba(232,196,120,0.22)';
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const cx = x * 64 + 46, cy = y * 64 + (x % 2 ? 48 : 16);
      for (let k = 0; k < 4; k++) {
        g.beginPath();
        g.ellipse(cx + Math.cos((k * Math.PI) / 2) * 4, cy + Math.sin((k * Math.PI) / 2) * 4, 4, 2, (k * Math.PI) / 2, 0, 7);
        g.fill();
      }
    }
  });
}

function rugTexture() {
  return canvasTexture(512, 512, (g) => {
    const rings: [number, string][] = [[254, '#7d1c28'], [232, '#e9d6ae'], [220, '#9c2633'], [170, '#1f5a46'], [150, '#e9d6ae'], [142, '#8e212e'], [70, '#a62f3b']];
    for (const [r, c] of rings) {
      g.fillStyle = c;
      g.beginPath();
      g.arc(256, 256, r, 0, 7);
      g.fill();
    }
    g.fillStyle = '#e9d6ae';
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      g.beginPath();
      g.arc(256 + Math.cos(a) * 196, 256 + Math.sin(a) * 196, 10, 0, 7);
      g.fill();
    }
  });
}

/** Flames as layered noise on one additive quad. */
function flames() {
  const material = new ShaderMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending,
    uniforms: { uTime: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      uniform float uTime; varying vec2 vUv;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      void main(){
        float t = uTime;
        float k = n(vec2(vUv.x*6.0, vUv.y*4.0 - t*2.6))*0.65 + n(vec2(vUv.x*13.0, vUv.y*9.0 - t*4.5))*0.35;
        float shape = (1.0 - smoothstep(0.15, 0.5, abs(vUv.x-0.5))) * (1.0 - vUv.y);
        float f = smoothstep(0.18, 0.62, shape * (0.35 + k*1.25));
        vec3 c = mix(vec3(0.9,0.18,0.02), vec3(1.0,0.82,0.35), smoothstep(0.35,1.0,f*(1.0-vUv.y*0.6)));
        gl_FragColor = vec4(c, f);
        #include <colorspace_fragment>
      }`,
  });
  return new Mesh(new PlaneGeometry(0.66, 0.6), material);
}

/** Night outside the window: sky, moon, pines and falling flakes, all in one shader. */
function nightWindow(w: number, h: number) {
  const material = new ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uAspect: { value: w / h } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      uniform float uTime, uAspect; varying vec2 vUv;
      float h(vec2 p){ return fract(sin(dot(p, vec2(41.3,289.1))) * 43758.5453); }
      float tree(vec2 p, float x, float s){ vec2 q = (p - vec2(x, 0.0)) / s;
        float tier = fract(q.y * 3.0); float wdt = (1.0 - q.y) * 0.22 + (1.0 - tier) * 0.07;
        return step(abs(q.x), wdt) * step(q.y, 1.0); }
      void main(){
        vec2 p = vec2(vUv.x * uAspect, vUv.y);
        vec3 c = mix(vec3(0.16,0.27,0.52), vec3(0.02,0.04,0.16), vUv.y);
        float moon = length(p - vec2(uAspect*0.7, 0.78));
        c += vec3(0.25,0.28,0.38) * smoothstep(0.3, 0.05, moon);
        c = mix(c, vec3(0.98,0.95,0.82), smoothstep(0.085, 0.075, moon));
        float t = max(max(tree(p, uAspect*0.18, 0.55), tree(p, uAspect*0.85, 0.45)), tree(p, uAspect*0.45, 0.3));
        c = mix(c, vec3(0.02,0.08,0.11), t);
        float ground = 0.12 + sin(vUv.x*5.0)*0.03;
        c = mix(c, vec3(0.55,0.66,0.86), smoothstep(ground+0.01, ground, vUv.y));
        for (int i=0;i<3;i++){
          float s = 7.0 + float(i)*5.0;
          vec2 q = p*s + vec2(sin(uTime*0.4+float(i))*0.3 + float(i)*7.3, uTime*(0.5+float(i)*0.2));
          vec2 id = floor(q); vec2 f = fract(q) - 0.5 - (vec2(h(id), h(id+3.1)) - 0.5)*0.6;
          c = mix(c, vec3(0.95,0.97,1.0), smoothstep(0.11, 0.03, length(f)) * step(0.55, h(id+9.2)));
        }
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  return new Mesh(new PlaneGeometry(w, h), material);
}

export function fireside(): SceneInstance {
  const scene = new Scene();
  scene.background = new Color('#14100f');
  scene.fog = new Fog('#1a1210', 7, 13);
  const r = rng(21);

  const wall = new Mesh(new PlaneGeometry(9, 5), new MeshStandardMaterial({ map: tiled(wallpaper(), 14, 8), roughness: 0.95 }));
  wall.position.set(0, 2.5, WALL);
  wall.receiveShadow = true;
  const floor = new Mesh(new PlaneGeometry(9, 7), new MeshStandardMaterial({ map: tiled(planks(['#6e3f22', '#7a4828', '#63371d'], false), 3, 3), roughness: 0.65 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, WALL + 3.5);
  floor.receiveShadow = true;
  const rug = new Mesh(new PlaneGeometry(2.6, 2.1), new MeshStandardMaterial({ map: rugTexture(), transparent: true, roughness: 1 }));
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(0, 0.008, 0.05);
  rug.receiveShadow = true;
  scene.add(wall, floor, rug);

  const p = new Props();
  // wainscot, rail and skirting
  for (let x = -4.4; x <= 4.4; x += 0.3) p.add(box(0.285, 0.72, 0.03), '#5a2f1c', [x, 0.42, WALL + 0.015]);
  p.add(box(9, 0.07, 0.08), '#7a4526', [0, 0.82, WALL + 0.04]);
  p.add(box(9, 0.11, 0.06), '#4a2516', [0, 0.055, WALL + 0.03]);

  // fireplace and chimney breast
  const fx = -1.22, fz = WALL + 0.16;
  p.add(box(1.0, 2.6, 0.12, 0.02), '#8c3a2c', [fx, 2.2, WALL + 0.06]);
  const brick = ['#a8462f', '#96402c', '#b35236', '#8a3626'];
  for (let row = 0; row < 11; row++) {
    for (let i = -4; i <= 4; i++) {
      const x = i * 0.15 + (row % 2 ? 0.075 : 0);
      const y = 0.06 + row * 0.093;
      if (Math.abs(x) > 0.61 || (Math.abs(x) < 0.37 && y < 0.7)) continue;
      p.add(box(0.14, 0.084, 0.32, 0.012), brick[Math.floor(r() * 4)], [fx + x, y, fz]);
    }
  }
  p.add(box(0.76, 0.72, 0.04), '#170b08', [fx, 0.36, WALL + 0.14]);
  p.add(box(1.46, 0.09, 0.45, 0.02), '#6b3a1f', [fx, 1.11, fz + 0.03], [0, 0, 0], 1, 'gloss');
  p.add(box(1.36, 0.06, 0.5, 0.02), '#4b403c', [fx, 0.03, fz + 0.14]);
  for (const [dx, y, a] of [[-0.1, 0.1, 0.35], [0.1, 0.1, -0.35], [0, 0.17, 0.05]]) {
    p.add(cyl(0.05, 0.055, 0.46), '#43230f', [fx + dx, y, fz + 0.12], [0, a, Math.PI / 2]);
  }
  for (let i = 0; i < 9; i++) p.add(gem(0.035), i % 2 ? '#ff7a1c' : '#ffb13a', [fx - 0.24 + i * 0.06, 0.07, fz + 0.18 + r() * 0.04], [r(), r(), 0], 1, 'glow');

  // stockings
  const boot: [number, number][] = [[-0.065, 0.13], [0.065, 0.13], [0.065, -0.11], [0.145, -0.14], [0.15, -0.21], [0.06, -0.235], [-0.065, -0.2]];
  ['#c62a37', '#2e8b57', '#c62a37'].forEach((c, i) => {
    const x = fx - 0.43 + i * 0.41;
    p.add(extrude(boot, 0.05, 0.022), c, [x, 0.86, fz + 0.25], [0, 0, 0.05 * (i - 1)]);
    p.add(box(0.19, 0.07, 0.11, 0.03), '#f6efe2', [x, 0.99, fz + 0.25]);
    p.add(ball(0.025), '#f6efe2', [x + 0.12, 0.66, fz + 0.27]);
  });
  // mantel garland, candles, ornaments
  for (let i = 0; i < 90; i++) {
    const u = r();
    p.add(cone(0.03, 0.12, 6), r() > 0.5 ? '#1e6b3a' : '#2a7f46', [fx - 0.7 + u * 1.4, 1.16 + r() * 0.04, fz + 0.2 + r() * 0.08], [r() * 3, 0, Math.PI / 2 + r() - 0.5]);
  }
  for (const [dx, h] of [[-0.5, 0.2], [-0.39, 0.14], [0.5, 0.18]]) {
    p.add(cyl(0.028, 0.028, h), '#f4ead6', [fx + dx, 1.155 + h / 2, fz]);
    p.add(cone(0.016, 0.06, 8), '#ffd36b', [fx + dx, 1.19 + h, fz], [0, 0, 0], 1, 'glow');
  }
  teddy(p, [fx + 0.14, 1.155, fz + 0.02], 0.72);
  // wreath
  const wy = 1.78;
  for (let i = 0; i < 150; i++) {
    const a = r() * Math.PI * 2, rr = 0.23 + (r() - 0.5) * 0.09;
    p.add(cone(0.028, 0.1, 5), ['#1c5e35', '#27784a', '#35905a'][i % 3], [fx + Math.cos(a) * rr, wy + Math.sin(a) * rr, WALL + 0.16 + r() * 0.04], [0, 0, a + (r() - 0.5)]);
  }
  for (let i = 0; i < 9; i++) p.add(ball(0.028), i % 3 ? '#d8263a' : '#f2c14e', [fx + Math.cos(i * 0.7) * 0.23, wy + Math.sin(i * 0.7) * 0.23, WALL + 0.23], [0, 0, 0], 1, 'gloss');
  for (const k of [-1, 1]) p.add(cone(0.07, 0.16, 8), '#c62a37', [fx + k * 0.08, wy - 0.23, WALL + 0.24], [0, 0, k * Math.PI / 2]);
  p.add(ball(0.04), '#c62a37', [fx, wy - 0.23, WALL + 0.25], [0, 0, 0], 1, 'gloss');

  // window frame and curtains
  const win = { x: 0.66, y: 1.74, w: 0.76, h: 0.94 };
  for (const s of [-1, 1]) {
    p.add(box(win.w + 0.12, 0.07, 0.09), '#e8dcc4', [win.x, win.y + (s * win.h) / 2, WALL + 0.045]);
    p.add(box(0.07, win.h, 0.09), '#e8dcc4', [win.x + (s * win.w) / 2, win.y, WALL + 0.045]);
    for (let i = 0; i < 3; i++) p.add(cyl(0.035, 0.065 - i * 0.008, win.h + 0.18), i % 2 ? '#a32332' : '#b92c3c', [win.x + s * (win.w / 2 + 0.02 + i * 0.06), win.y - 0.02, WALL + 0.1]);
    p.add(torus(0.085, 0.018), '#e9b949', [win.x + s * (win.w / 2 + 0.08), win.y - 0.18, WALL + 0.11], [Math.PI / 2, 0, 0], [1.2, 0.8, 1], 'gloss');
  }
  p.add(box(0.03, win.h, 0.03), '#e8dcc4', [win.x, win.y, WALL + 0.04]);
  p.add(box(win.w, 0.03, 0.03), '#e8dcc4', [win.x, win.y, WALL + 0.04]);
  p.add(box(win.w + 0.22, 0.05, 0.16), '#e8dcc4', [win.x, win.y - win.h / 2 - 0.05, WALL + 0.08]);
  p.add(box(win.w + 0.04, 0.04, 0.12, 0.02), '#f4f7ff', [win.x, win.y - win.h / 2 + 0.05, WALL + 0.07]);
  p.add(cyl(0.018, 0.018, win.w + 0.55), '#c89a3c', [win.x, win.y + win.h / 2 + 0.12, WALL + 0.12], [0, 0, Math.PI / 2], 1, 'gloss');

  // tree
  const tx = 1.45, tz = WALL + 0.52;
  p.add(cyl(0.2, 0.15, 0.24), '#8a2a2f', [tx, 0.12, tz], [0, 0, 0], 1, 'gloss');
  p.add(cyl(0.07, 0.08, 0.3), '#4a2c16', [tx, 0.35, tz]);
  const tiers: [number, number, number][] = [[0.4, 0.68, 0.62], [0.74, 0.58, 0.6], [1.06, 0.49, 0.56], [1.37, 0.39, 0.52], [1.67, 0.29, 0.46]];
  tiers.forEach(([y, rad, h], i) => {
    const c = ['#155232', '#1a5f39', '#1f6c41', '#24794a', '#2a8652'][i];
    p.add(cone(rad, h, 20), c, [tx, y + h / 2, tz]);
    for (let k = 0; k < 22; k++) {
      const a = (k / 22) * Math.PI * 2 + i;
      p.add(cone(0.055, 0.17, 5), c, [tx + Math.sin(a) * rad * 0.93, y + 0.02, tz + Math.cos(a) * rad * 0.93], [Math.cos(a) * 2.2, 0, -Math.sin(a) * 2.2]);
    }
  });
  p.add(extrude(starShape(0.15), 0.05, 0.012), '#ffd24a', [tx, 2.24, tz], [0, -0.2, 0], 1, 'glow');
  const lights: Vec3[] = [];
  const surface = (u: number) => 0.68 - u * 0.57;
  for (let i = 0; i < 80; i++) {
    const u = i / 80, a = i * 0.92;
    lights.push([tx + Math.sin(a) * surface(u), 0.52 + u * 1.55, tz + Math.cos(a) * surface(u)]);
  }
  for (let i = 0; i < 38; i++) {
    const u = 0.02 + r() * 0.9, a = r() * 3.6 - 2.2;
    p.add(ball(0.043), ['#d8263a', '#f2c14e', '#3a86d8', '#e9edf5'][i % 4], [tx + Math.sin(a) * surface(u), 0.5 + u * 1.55, tz + Math.cos(a) * surface(u)], [0, 0, 0], 1, 'gloss');
  }

  present(p, [1.04, 0, -1.45], 0.28, 0.22, 0.26, '#c62a37', '#f2c14e', 0.3);
  present(p, [1.5, 0, -1.3], 0.22, 0.32, 0.22, '#2f6fb3', '#f4f0e6', -0.4);
  present(p, [1.96, 0, -1.45], 0.36, 0.2, 0.3, '#2e8b57', '#e0485a', -0.2);
  present(p, [1.08, 0.22, -1.47], 0.17, 0.14, 0.17, '#f4f0e6', '#c62a37', -0.2);
  present(p, [-2.3, 0, -1.5], 0.34, 0.26, 0.3, '#7a3f9d', '#f2c14e', 0.35);
  present(p, [-2.26, 0.26, -1.5], 0.2, 0.17, 0.2, '#c62a37', '#f4f0e6', -0.1);

  // framed picture and shelf of books on the far edges for wide frames
  p.add(box(0.5, 0.4, 0.05), '#c89a3c', [-2.35, 1.72, WALL + 0.03], [0, 0, 0], 1, 'gloss');
  p.add(box(0.4, 0.3, 0.02), '#24406e', [-2.35, 1.72, WALL + 0.065]);
  p.add(box(0.4, 0.09, 0.02), '#dbe6fb', [-2.35, 1.615, WALL + 0.07]);
  for (const [dx, h] of [[-0.09, 0.19], [0.07, 0.13]]) p.add(cone(h * 0.36, h, 8), '#2a7f46', [-2.35 + dx, 1.65 + h / 2, WALL + 0.085], [0, 0, 0], [1, 1, 0.2]);
  p.add(ball(0.035), '#fff4d0', [-2.23, 1.81, WALL + 0.078], [0, 0, 0], [1, 1, 0.2], 'glow');
  p.add(box(0.75, 0.05, 0.22), '#6b3a1f', [2.45, 1.4, WALL + 0.11]);
  for (let i = 0; i < 8; i++) {
    const h = 0.2 + r() * 0.1;
    p.add(box(0.06, h, 0.16), ['#b92c3c', '#e9b949', '#2f6fb3', '#e8dcc4'][i % 4], [2.15 + i * 0.075, 1.43 + h / 2, WALL + 0.12]);
  }

  // overhead greenery swags
  const strings: [Vec3, Vec3][] = [[[-2.9, 2.68, WALL + 0.2], [-1.0, 2.6, WALL + 0.2]], [[-1.0, 2.6, WALL + 0.2], [1.0, 2.6, WALL + 0.2]], [[1.0, 2.6, WALL + 0.2], [2.9, 2.68, WALL + 0.2]]];
  for (const [a, b] of strings) {
    for (const [x, y, z] of swag(a, b, 0.2, 55)) for (let k = 0; k < 3; k++) p.add(cone(0.028, 0.12, 5), k % 2 ? '#1e6b3a' : '#2a7f46', [x, y + (r() - 0.5) * 0.06, z - 0.03], [r() * 3, r() * 3, r() * 3]);
    lights.push(...swag(a, b, 0.21, 13).map(([x, y, z]): Vec3 => [x, y - 0.04, z + 0.04]));
    p.add(ball(0.06), '#c62a37', [a[0], a[1], a[2] + 0.05], [0, 0, 0], 1, 'gloss');
  }
  scene.add(p.build());

  const glass = nightWindow(win.w, win.h);
  glass.position.set(win.x, win.y, WALL + 0.012);
  const fire = flames();
  fire.position.set(fx, 0.38, fz + 0.2);
  const bulbs = fairyLights(lights);
  scene.add(glass, fire, bulbs.object);

  const fireLight = new PointLight('#ff8a35', 3.2, 4.5, 1.6);
  fireLight.position.set(fx + 0.1, 0.5, fz + 0.55);
  const treeLight = new PointLight('#ffc27a', 1.4, 3, 1.8);
  treeLight.position.set(tx - 0.55, 1.5, tz + 0.75);
  scene.add(new HemisphereLight('#ffe2c4', '#3a2018', 0.85), keyLight('#ffe3c2', 2.0), rimLight('#9cc4ff', 1.8), fireLight, treeLight);

  scene.add(faceLight('#fff0e0', 0.9));

  return {
    scene,
    update(dt, t) {
      const flicker = 0.75 + 0.14 * Math.sin(t * 9.1) + 0.1 * Math.sin(t * 17.3 + 1) + 0.08 * Math.sin(t * 4.7);
      fireLight.intensity = 3.4 * flicker;
      (fire.material as ShaderMaterial).uniforms.uTime.value = t;
      (glass.material as ShaderMaterial).uniforms.uTime.value = t;
      bulbs.update(dt, t);
    },
    dispose() {
      disposeScene(scene);
    },
  };
}
