import {
  BackSide, Color, DynamicDrawUsage, Fog, HemisphereLight, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PlaneGeometry, PointLight, Quaternion, Scene, ShaderMaterial, SphereGeometry, Vector3,
} from 'three';
import type { SceneInstance, Vec3 } from '../core/types';
import { Props, ball, box, cone, cyl, disposeScene, extrude, fairyLights, gem, faceLight, keyLight, rimLight, rng, snowfall, starShape, swag, torus } from './kit';
import { candyCane, present } from './toys';

function sky() {
  const material = new ShaderMaterial({
    side: BackSide, depthWrite: false, fog: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      uniform float uTime; varying vec3 vDir;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      void main(){
        vec3 d = normalize(vDir);
        float y = d.y, a = atan(d.x, -d.z);
        vec3 c = mix(vec3(0.11,0.22,0.46), vec3(0.02,0.045,0.17), smoothstep(-0.02, 0.22, y));
        c = mix(c, vec3(0.004,0.008,0.05), smoothstep(0.22, 0.6, y));
        for (int i=0;i<3;i++){
          float fi = float(i);
          float base = 0.085 + fi*0.055 + sin(a*(3.0+fi) + uTime*0.12 + fi*2.0)*0.035 + (n(vec2(a*5.0+fi*9.0, uTime*0.08))-0.5)*0.05;
          float over = y - base;
          float band = smoothstep(-0.012, 0.012, over) * exp(-max(over,0.0)*(24.0 - fi*4.0));
          float rays = 0.15 + 1.1*n(vec2(a*42.0 + fi*17.0 + sin(uTime*0.2+a*4.0), uTime*0.25));
          vec3 col = mix(vec3(0.12,0.95,0.55), vec3(0.55,0.3,0.95), clamp(over*7.0 + fi*0.2, 0.0, 1.0));
          c += col * band * rays * 0.34;
        }
        vec2 g = vec2(a, y) * 90.0; vec2 id = floor(g);
        float star = step(0.93, h(id)) * smoothstep(0.22, 0.03, length(fract(g) - 0.5 - (vec2(h(id+1.0),h(id+2.0))-0.5)*0.5));
        c += vec3(star) * (0.55 + 0.45*sin(uTime*2.0 + h(id+5.0)*30.0)) * smoothstep(0.02, 0.12, y);
        float moon = distance(d, normalize(vec3(0.17, 0.2, -1.0)));
        c += vec3(0.3,0.36,0.5) * smoothstep(0.11, 0.015, moon);
        c = mix(c, vec3(1.0,0.96,0.84) - n(d.xy*140.0)*0.1, smoothstep(0.032, 0.029, moon));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  return new Mesh(new SphereGeometry(40, 32, 20), material);
}

/** Height of the snowfield: flat where he stands, gently rolling further back. */
const snowHeight = (x: number, z: number) => {
  const far = Math.min(1, Math.max(0, (-z - 1.5) / 5));
  return far * (0.18 + 0.16 * Math.sin(x * 0.8 + z * 0.35) + 0.1 * Math.sin(x * 1.9 - z * 0.7));
};

export function northPole(): SceneInstance {
  const scene = new Scene();
  scene.background = new Color('#070d28');
  scene.fog = new Fog('#1d3866', 8, 26);
  const r = rng(91);
  const skyMesh = sky();
  skyMesh.frustumCulled = false;
  scene.add(skyMesh);

  const groundGeo = new PlaneGeometry(40, 22, 60, 36);
  groundGeo.rotateX(-Math.PI / 2);
  groundGeo.translate(0, 0, -5);
  const gp = groundGeo.getAttribute('position');
  for (let i = 0; i < gp.count; i++) gp.setY(i, snowHeight(gp.getX(i), gp.getZ(i)));
  groundGeo.computeVertexNormals();
  const ground = new Mesh(groundGeo, new MeshStandardMaterial({ color: '#a9bfec', roughness: 0.9 }));
  ground.receiveShadow = true;
  scene.add(ground);

  // distant mountains and pine forest, no shadows
  const far = new Props();
  for (const [x, z, h, w] of [[-9, -17, 3.3, 4], [-4.5, -19, 2.4, 3], [4, -18, 3.0, 3.6], [9, -16, 3.8, 4.5], [0.5, -22, 1.8, 3]]) {
    far.add(cone(w, h, 7), '#33508a', [x, h / 2 - 0.1, z], [0, r() * 3, 0]);
    far.add(cone(w * 0.36, h * 0.36, 7), '#cfdcf7', [x, h * 0.82 - 0.085, z], [0, 0, 0], 1.02);
  }
  const pine = (x: number, z: number, s: number) => far.at([x, snowHeight(x, z) - 0.05, z], r() * 3, s, () => {
    far.add(cyl(0.07, 0.09, 0.3), '#3b2a24', [0, 0.15, 0]);
    for (let i = 0; i < 3; i++) {
      const rad = 0.5 - i * 0.12, y = 0.48 + i * 0.34;
      far.add(cone(rad, 0.55, 9), ['#14433f', '#18504a', '#1d5c55'][i], [0, y, 0]);
      far.add(cone(rad * 0.56, 0.24, 9), '#dfeaff', [0, y + 0.17, 0]);
    }
  });
  for (let i = 0; i < 70; i++) {
    const x = r() * 22 - 11, z = -4.5 - r() * 9;
    if (Math.abs(x) < 1.7 && z > -9) continue;
    if (x < -0.9 && x > -3.2 && z > -7) continue;
    pine(x, z, 0.65 + r() * 0.6);
  }
  pine(3.0, -2.8, 1.35);
  pine(2.3, -4.2, 1.1);
  pine(-3.4, -2.6, 1.25);
  pine(1.3, -6.5, 0.8);
  scene.add(far.build({ cast: false, receive: false }));

  // cabin
  const p = new Props();
  const cabin: Vec3 = [-1.55, snowHeight(-1.55, -4.2) - 0.05, -4.2];
  const lights: Vec3[] = [];
  p.at(cabin, 0.3, 1, () => {
    for (let i = 0; i < 7; i++) p.add(cyl(0.085, 0.085, 1.45), i % 2 ? '#8a4f2a' : '#7a4424', [0, 0.085 + i * 0.155, 0.42], [0, 0, Math.PI / 2]);
    p.add(box(1.32, 1.08, 0.8), '#6e3c20', [0, 0.54, 0]);
    p.add(extrude([[-0.66, 1.06], [0.66, 1.06], [0, 1.6]], 0.82, 0), '#8a4f2a');
    for (const s of [-1, 1]) {
      p.add(box(0.95, 0.1, 1.15), '#8e2f36', [s * 0.38, 1.36, 0.04], [0, 0, -s * 0.69]);
      p.add(box(0.99, 0.09, 1.19, 0.04), '#eef4ff', [s * 0.4, 1.43, 0.04], [0, 0, -s * 0.69]);
    }
    p.add(box(0.18, 0.5, 0.18), '#8c3a2c', [0.38, 1.6, -0.1]);
    p.add(box(0.23, 0.08, 0.23, 0.03), '#eef4ff', [0.38, 1.87, -0.1]);
    for (const x of [-0.4, 0.38]) {
      p.add(box(0.36, 0.34, 0.04), '#e8dcc4', [x, 0.6, 0.5]);
      p.add(box(0.29, 0.27, 0.03), '#ffc559', [x, 0.6, 0.52], [0, 0, 0], 1, 'glow');
      p.add(box(0.02, 0.28, 0.02), '#7a4424', [x, 0.6, 0.54]);
      p.add(box(0.3, 0.02, 0.02), '#7a4424', [x, 0.6, 0.54]);
      p.add(box(0.42, 0.055, 0.1, 0.02), '#eef4ff', [x, 0.41, 0.52]);
    }
    p.add(box(0.27, 0.56, 0.05), '#2e6b4a', [0, 0.29, 0.51]);
    p.add(torus(0.07, 0.025), '#3d9a5f', [0, 0.44, 0.545]);
    p.add(ball(0.018), '#c4242f', [0, 0.375, 0.57]);
    p.add(extrude(starShape(0.1), 0.03), '#ffd24a', [0, 1.3, 0.43], [0, 0, 0], 1, 'glow');
  });
  const eaves: [Vec3, Vec3][] = [[[-0.72, 0.98, 0.62], [0, 1.57, 0.62]], [[0, 1.57, 0.62], [0.72, 0.98, 0.62]]];
  const c = Math.cos(0.3), s = Math.sin(0.3);
  for (const [a, b] of eaves) lights.push(...swag(a, b, 0.02, 10).map(([x, y, z]): Vec3 => [cabin[0] + x * c + z * s, cabin[1] + y, cabin[2] - x * s + z * c]));

  // sleigh loaded with presents
  p.at([1.55, snowHeight(1.55, -1.5), -1.5], -0.42, 0.92, () => {
    const side: [number, number][] = [[-0.62, 0.3], [0.38, 0.3], [0.56, 0.4], [0.66, 0.66], [0.6, 0.76], [0.45, 0.62], [0.3, 0.56], [-0.28, 0.56], [-0.46, 0.66], [-0.6, 0.86], [-0.72, 0.82], [-0.7, 0.5]];
    for (const z of [-0.26, 0.26]) {
      p.add(extrude(side, 0.05, 0.015), '#b5202f', [0, 0, z], [0, 0, 0], 1, 'gloss');
      p.add(cyl(0.022, 0.022, 1.3), '#e9b949', [0, 0.06, z], [0, 0, Math.PI / 2], 1, 'gloss');
      p.add(torus(0.14, 0.022, 20, Math.PI * 1.25), '#e9b949', [0.65, 0.2, z], [0, 0, -Math.PI / 2], 1, 'gloss');
      for (const x of [-0.35, 0.3]) p.add(cyl(0.018, 0.018, 0.27), '#e9b949', [x, 0.18, z], [0, 0, 0], 1, 'gloss');
    }
    p.add(box(1.0, 0.08, 0.5), '#8e1c28', [-0.1, 0.33, 0]);
    p.add(box(0.06, 0.42, 0.5), '#8e1c28', [-0.6, 0.55, 0], [0, 0, 0.2]);
    p.add(ball(0.27), '#8a5a2c', [-0.34, 0.66, 0], [0, 0, 0], [0.95, 1.05, 0.95]);
    p.add(cyl(0.11, 0.07, 0.14), '#8a5a2c', [-0.36, 0.98, 0]);
    p.add(torus(0.085, 0.02), '#e9b949', [-0.36, 0.94, 0], [Math.PI / 2, 0, 0]);
    present(p, [0.03, 0.37, 0.02], 0.28, 0.32, 0.28, '#2e8b57', '#f2c14e', 0.3);
    present(p, [0.31, 0.37, -0.02], 0.22, 0.24, 0.24, '#2f6fb3', '#f4f0e6', -0.2);
    present(p, [0.08, 0.69, 0], 0.18, 0.15, 0.18, '#c4242f', '#f4f0e6', -0.4);
  });

  // snowman
  p.at([-1.68, 0, -1.0], 0.4, 1, () => {
    p.add(ball(0.27), '#eef4ff', [0, 0.23, 0]);
    p.add(ball(0.19), '#eef4ff', [0, 0.62, 0]);
    p.add(ball(0.14), '#eef4ff', [0, 0.9, 0]);
    for (const k of [-1, 1]) {
      p.add(ball(0.018), '#161a24', [k * 0.047, 0.93, 0.125]);
      p.add(cyl(0.012, 0.012, 0.35), '#5a3b22', [k * 0.3, 0.72, 0], [0, 0, -k * 1.0]);
    }
    p.add(cone(0.027, 0.14, 8), '#f08a2c', [0, 0.89, 0.19], [Math.PI / 2, 0, 0]);
    for (let i = 0; i < 3; i++) p.add(ball(0.018), '#161a24', [0, 0.54 + i * 0.07, 0.18 + (i === 1 ? 0.012 : -0.008)]);
    p.add(torus(0.12, 0.038), '#c4242f', [0, 0.78, 0], [Math.PI / 2, 0, 0]);
    p.add(box(0.07, 0.22, 0.035, 0.015), '#c4242f', [0.08, 0.68, 0.17], [-0.2, 0, 0.15]);
    p.add(cyl(0.15, 0.15, 0.022), '#1c2236', [0, 1.0, 0]);
    p.add(cyl(0.095, 0.1, 0.15), '#1c2236', [0, 1.08, 0]);
    p.add(cyl(0.102, 0.102, 0.035), '#c4242f', [0, 1.03, 0]);
  });

  // candy cane path, lamp post and foreground drifts
  for (const [x, z] of [[-1.05, -0.55], [1.05, -0.7], [-1.0, -2.3], [1.0, -2.5], [-0.9, -3.4], [0.95, -3.6]]) candyCane(p, [x, snowHeight(x, z), z], 0.72, x < 0 ? 1 : -1);
  p.add(cyl(0.025, 0.035, 1.75), '#1c2236', [-2.15, 0.87, -1.2]);
  p.add(box(0.18, 0.22, 0.18, 0.02), '#ffcf6e', [-2.15, 1.85, -1.2], [0, 0, 0], 1, 'glow');
  p.add(cone(0.18, 0.14, 4), '#1c2236', [-2.15, 2.03, -1.2], [0, Math.PI / 4, 0]);
  for (let i = 0; i < 26; i++) {
    const x = (r() > 0.5 ? 1 : -1) * (0.8 + r() * 2.2), z = -3 + r() * 3.4;
    p.add(gem(0.1 + r() * 0.16, 2), '#d4e2fb', [x, snowHeight(x, z) - 0.04, z], [0, 0, 0], [1.6, 0.45, 1.2]);
  }
  present(p, [-0.95, 0, -0.9], 0.2, 0.18, 0.2, '#7a3f9d', '#f2c14e', 0.4);
  scene.add(p.build());

  const bulbs = fairyLights(lights, 0.028);
  const snow = snowfall(650, [-4, 0, -5], [4, 4, 1.6], 0.011);
  scene.add(bulbs.object, snow.object);

  // chimney smoke
  const puffs = new InstancedMesh(gem(0.09, 1), new MeshBasicMaterial({ color: '#8fa6cf', transparent: true, opacity: 0.28, depthWrite: false }), 7);
  puffs.instanceMatrix.setUsage(DynamicDrawUsage);
  puffs.frustumCulled = false;
  scene.add(puffs);
  const chimney = new Vector3(cabin[0] + 0.33, cabin[1] + 1.96, cabin[2] - 0.21);
  const m = new Matrix4(), q = new Quaternion(), v = new Vector3(), sc = new Vector3();

  const cabinLight = new PointLight('#ffb45a', 3, 4, 1.5);
  cabinLight.position.set(cabin[0] + 0.25, cabin[1] + 0.6, cabin[2] + 0.95);
  const lampLight = new PointLight('#ffc46a', 2.4, 3.5, 1.6);
  lampLight.position.set(-2.0, 1.8, -0.95);
  scene.add(new HemisphereLight('#8fb0ff', '#3c4a6e', 0.85), keyLight('#ffe4c8', 1.8), rimLight('#9fe6e6', 1.7, [1.4, 2.6, -2.4]), cabinLight, lampLight);

  scene.add(faceLight('#fff0e2', 0.8));

  return {
    scene,
    update(dt, t) {
      (skyMesh.material as ShaderMaterial).uniforms.uTime.value = t;
      bulbs.update(dt, t);
      snow.update(dt, t);
      cabinLight.intensity = 3 + 0.3 * Math.sin(t * 5.3) * Math.sin(t * 2.1);
      for (let i = 0; i < 7; i++) {
        const u = (t * 0.12 + i / 7) % 1;
        v.set(chimney.x + u * u * 0.5 + Math.sin(t + i) * 0.04, chimney.y + u * 0.8, chimney.z);
        sc.setScalar(Math.sin(u * Math.PI) * (0.6 + u));
        puffs.setMatrixAt(i, m.compose(v, q, sc));
      }
      puffs.instanceMatrix.needsUpdate = true;
    },
    dispose: () => disposeScene(scene),
  };
}
