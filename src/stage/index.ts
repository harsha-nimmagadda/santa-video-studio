import { ACESFilmicToneMapping, Group, Light, Mesh, PCFShadowMap, PerspectiveCamera, SRGBColorSpace, Vector3, WebGLRenderer } from 'three';
import type { AspectRatio, Character, CharacterDef, PerformanceFrame, SceneDef, SceneInstance, Stage } from '../core/types';
import { type FaceBox, GiftLayer } from './gift';
import { HandReach } from './hands';
import { LAYOUTS, type Layout } from './layout';
import { Placement, type Spot } from './placement';
import { Title } from './title';

/** Extras for the dev harness; the app only needs `Stage`. */
export interface DebugStage extends Stage {
  /** Simulate and render `seconds` of time synchronously. */
  advance(seconds: number): void;
  stats(): { calls: number; triangles: number; frameMs: number; cpuMs: number; quality: number; geometries: number; textures: number };
}

const FOV = 35;

export function createStage(): DebugStage {
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.info.autoReset = false;
  const canvas = renderer.domElement;

  const camera = new PerspectiveCamera(FOV, 16 / 9, 0.1, 100);
  let layout: Layout = LAYOUTS['16:9'];
  const title = new Title(layout);
  const gifts = new GiftLayer(layout);

  let character: Character | null = null;
  /** Carries the character's depth; `place()` handles x and y. */
  const holder = new Group();
  const placement = new Placement();
  const hands = new HandReach();
  const centre = new Vector3();
  let spot: Spot = { x: 0, y: 0, z: 0 };
  /** Lights that travel with him, with their authored positions. */
  let followers: { light: Light; home: Vector3 }[] = [];
  let armsRaised = { screenLeft: 0, screenRight: 0 };
  let set: SceneInstance | null = null;
  let source: ((nowMs: number) => PerformanceFrame | null) | null = null;
  let running = false;
  let lost = false;
  let disposed = false;
  let last = 0;
  let elapsed = 0;

  // adaptive quality: 0 full, 1 smaller shadows and fewer particles, 2 minimal
  let quality = 0;
  let slowFor = 0;
  let frameMs = 16.7;
  let cpuMs = 0;

  function applyQuality(): void {
    set?.scene.traverse((o) => {
      const light = o as Light & { shadow?: { mapSize: { x: number; set(x: number, y: number): void }; map: { dispose(): void } | null } };
      if (light.isLight && light.castShadow && light.shadow) {
        const size = [1024, 512, 256][quality];
        if (light.shadow.mapSize.x !== size) {
          light.shadow.mapSize.set(size, size);
          light.shadow.map?.dispose();
          light.shadow.map = null;
        }
      }
      const particles = o.userData.particles as number | undefined;
      if (particles) (o as Mesh).geometry.setDrawRange(0, Math.round(particles * [1, 0.6, 0.3][quality]));
    });
  }

  const cameraDistance = () => layout.viewHeight / 2 / Math.tan((FOV * Math.PI) / 360);

  function moveCharacter(frame: PerformanceFrame | null, dt: number): void {
    spot = placement.update(frame?.body, layout, cameraDistance(), hands.reaches, dt);
    holder.position.z = spot.z;
    // Older characters may not implement place() yet; move the holder for them.
    if (typeof character?.place === 'function') character.place(spot.x, spot.y, 1);
    else holder.position.set(spot.x, spot.y, spot.z);
    for (const { light, home } of followers) light.position.set(home.x + spot.x, home.y + spot.y, home.z + spot.z);
  }

  /** Where his eyes and mouth are in the frame, so the gift card can keep off them. */
  function faceBox(): FaceBox {
    camera.updateMatrixWorld();
    const p = new Vector3();
    const at = (dx: number, y: number) => p.set(spot.x + dx, spot.y + y, spot.z).project(camera);
    const u = (at(0, 1.35).x + 1) / 2;
    const bottom = (at(0, 1.04).y + 1) / 2;
    return { u, bottom, halfWidth: Math.abs((at(0.24, 1.35).x + 1) / 2 - u) };
  }

  function frameCamera(t: number): void {
    const { lookY } = layout;
    const distance = cameraDistance();
    camera.position.set(Math.sin(t * 0.23) * 0.02, lookY + 0.1 + Math.sin(t * 0.31) * 0.01, distance);
    camera.lookAt(0, lookY, 0);
  }

  function setAspect(aspect: AspectRatio): void {
    layout = LAYOUTS[aspect];
    renderer.setSize(layout.width, layout.height, false);
    camera.aspect = layout.width / layout.height;
    camera.updateProjectionMatrix();
    title.resize(layout);
    gifts.resize(layout);
    frameCamera(elapsed);
    moveCharacter(null, 0);
    // Resizing clears the buffer; redraw at once so a recording never captures a blank frame.
    render();
  }

  function simulate(dt: number, nowMs: number): void {
    elapsed += dt;
    let frame: PerformanceFrame | null = null;
    try {
      frame = source?.(nowMs) ?? null;
    } catch (error) {
      console.error('performance source failed', error);
      source = null;
    }
    frameCamera(elapsed);
    moveCharacter(frame, dt);
    character?.update(frame, dt, elapsed);
    // Measured after posing; placement uses it next frame.
    hands.measure(centre.set(spot.x, spot.y, spot.z), 1, dt);
    set?.update(dt, elapsed);
    const raised = (arm: PerformanceFrame['arms']['left'] | undefined) => (arm && arm.confidence > 0.3 ? arm.upper[1] + arm.fore[1] : -2);
    // His left arm is on screen right.
    armsRaised = { screenLeft: raised(frame?.arms.right), screenRight: raised(frame?.arms.left) };
    title.update(dt, elapsed);
    gifts.update(dt, faceBox());
  }

  function render(): void {
    if (lost || disposed || !set) return;
    renderer.info.reset();
    renderer.autoClear = true;
    renderer.render(set.scene, camera);
    renderer.autoClear = false;
    if (gifts.visible) {
      renderer.clearDepth();
      renderer.render(gifts.scene, gifts.camera);
    }
    if (title.visible) renderer.render(title.scene, title.camera);
  }

  function tick(now: number): void {
    const raw = last ? (now - last) / 1000 : 1 / 60;
    last = now;
    const dt = Math.min(Math.max(raw, 0), 0.05);
    const start = performance.now();
    simulate(dt, now);
    render();
    cpuMs += (performance.now() - start - cpuMs) * 0.05;
    // Ignore long gaps (tab hidden, debugger) when judging performance.
    if (raw < 0.25) {
      frameMs += (raw * 1000 - frameMs) * 0.05;
      slowFor = frameMs > 30 ? slowFor + raw : 0;
      if (slowFor > 3 && quality < 2) {
        quality++;
        slowFor = 0;
        applyQuality();
      }
    }
  }

  const onLost = (event: Event) => { event.preventDefault(); lost = true; };
  // three rebuilds its GPU state itself; we only need to resume drawing.
  const onRestored = () => { lost = false; last = 0; };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  renderer.setSize(layout.width, layout.height, false);
  frameCamera(0);

  return {
    canvas,
    camera,
    setCharacter(def: CharacterDef) {
      const next = def.create();
      if (character) {
        character.root.removeFromParent();
        character.dispose();
      }
      character = next;
      let casts = false;
      next.root.traverse((o) => { casts ||= (o as Mesh).isMesh && o.castShadow; });
      if (!casts) next.root.traverse((o) => { if ((o as Mesh).isMesh) o.castShadow = true; });
      holder.position.set(0, 0, 0);
      holder.add(next.root);
      hands.bind(next.root);
      set?.scene.add(holder);
    },
    setScene(def: SceneDef) {
      const next = def.create();
      // Detach first so disposing the old set can never touch the character.
      holder.removeFromParent();
      set?.dispose();
      set = next;
      next.scene.add(holder);
      followers = [];
      next.scene.traverse((o) => { if (o.userData.followsCharacter) followers.push({ light: o as Light, home: o.position.clone() }); });
      applyQuality();
      next.update(0, elapsed);
    },
    setAspect,
    setPerformanceSource(next) { source = next; },
    setTitle(text) { title.set(text); },
    revealGift(gift) {
      if (disposed) return Promise.resolve();
      // The side with more room; when he is central, the side whose arm is lower.
      const face = faceBox();
      const centred = Math.abs(face.u - 0.5) < 0.07;
      const side = centred ? (armsRaised.screenRight > armsRaised.screenLeft + 0.3 ? -1 : 1) : face.u > 0.5 ? -1 : 1;
      return gifts.reveal(gift, side, face);
    },
    hideGift() { gifts.hide(); },
    playGesture(gesture) { character?.play(gesture); },
    start() {
      if (running || disposed) return;
      running = true;
      last = 0;
      renderer.setAnimationLoop(tick);
    },
    stop() {
      if (!running) return;
      running = false;
      renderer.setAnimationLoop(null);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      running = false;
      renderer.setAnimationLoop(null);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      holder.removeFromParent();
      character?.root.removeFromParent();
      character?.dispose();
      set?.dispose();
      character = set = source = null;
      title.dispose();
      gifts.dispose();
      renderer.dispose();
    },
    advance(seconds) {
      for (let done = 0; done < seconds; done += 1 / 30) simulate(1 / 30, elapsed * 1000);
      render();
    },
    stats: () => ({
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      frameMs,
      cpuMs,
      quality,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
    }),
  };
}
