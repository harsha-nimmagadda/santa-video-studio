/**
 * Shared contracts. Every module depends on this file and not on each other's
 * internals, so characters, scenes and trackers can be added independently.
 *
 * CHARACTER SPACE (used by everything 3D): right-handed, +Y up, the character
 * faces +Z (towards the camera), so +X is the character's LEFT and screen RIGHT.
 * Units are roughly metres; feet on y=0, standing at the origin.
 */
import type { Object3D, PerspectiveCamera, Scene } from 'three';

export type Vec3 = [x: number, y: number, z: number];

/** Radians, applied in 'YXZ' order. +yaw turns to character's left (+X), +pitch looks down, +roll tips the head's top towards -X. */
export interface HeadRotation { pitch: number; yaw: number; roll: number }

/** Unit direction vectors in character space. */
export interface ArmPose {
  /** 0..1; fade to idle as it approaches 0. */
  confidence: number;
  /** shoulder -> elbow */
  upper: Vec3;
  /** elbow -> wrist */
  fore: Vec3;
}

/**
 * Where the performer is in their own picture, so the character can move with them.
 * Horizontal sign follows character space AFTER mirroring: +x is screen right.
 */
export interface BodyPlacement {
  /** 0..1; ease back to centre as it approaches 0. */
  confidence: number;
  /** Shoulder midpoint across the source picture: -1 left edge, 0 centre, +1 right edge. Not calibrated. */
  x: number;
  /** Rise (+) or drop (-) from the neutral height, in shoulder widths (jumping, crouching, sitting taller). */
  y: number;
  /** Apparent size relative to neutral: 1 = as calibrated, 1.3 = came closer. */
  scale: number;
  /** Shoulder-line turn about Y, radians, same sign as head yaw. */
  yaw: number;
}

/** Radians. 0 = straight, in line with the palm. */
export interface FingerPose {
  /** Knuckle (MCP) flexion towards the palm, about -0.3..1.6. */
  base: number;
  /** Combined middle + end joint flexion, about 0..3. */
  curl: number;
  /** Sideways angle within the palm plane, + away from the middle finger (thumb: away from the palm edge). */
  spread: number;
}

export interface HandPose {
  /** 0..1; fade to a relaxed hand as it approaches 0. Independent of ArmPose.confidence. */
  confidence: number;
  /** Unit vector, character space: wrist -> middle knuckle. */
  direction: Vec3;
  /** Unit vector, character space: out of the PALM side of the hand (not the back). */
  palm: Vec3;
  fingers: Record<'thumb' | 'index' | 'middle' | 'ring' | 'pinky', FingerPose>;
}

/** The 52 ARKit-style names MediaPipe emits (e.g. jawOpen, eyeBlinkLeft), each 0..1. Left/right are the CHARACTER's. */
export type Blendshapes = Partial<Record<string, number>>;

export interface PerformanceFrame {
  /** 0..1, smoothed. Characters blend towards idle as it falls. */
  faceConfidence: number;
  blendshapes: Blendshapes;
  head: HeadRotation;
  /** Lean of the torso about Z, radians, same sign as head roll. */
  torsoRoll: number;
  arms: { left: ArmPose; right: ArmPose };
  hands: { left: HandPose; right: HandPose };
  body: BodyPlacement;
}

export interface TrackerOptions {
  /** true for a live camera (acts like a mirror), false for uploaded video. */
  mirror: boolean;
}

export interface Tracker {
  /** Loads models. Safe to call repeatedly. progress is 0..1. */
  init(onProgress?: (progress: number) => void): Promise<void>;
  /** Begin tracking a playing video element. Replaces any current source. */
  start(video: HTMLVideoElement, options: TrackerOptions): void;
  stop(): void;
  /** Smoothed pose to draw now; null when nothing is being tracked. Call once per rendered frame. */
  sample(nowMs: number): PerformanceFrame | null;
  /** Re-zero head rotation, body height and body scale to the performer's current pose. */
  calibrate(): void;
  dispose(): void;
}

export interface Character {
  readonly id: string;
  readonly root: Object3D;
  /** frame === null means idle: breathing, blinking, looking around. */
  update(frame: PerformanceFrame | null, dtSeconds: number, elapsedSeconds: number): void;
  /**
   * World position of the feet and uniform scale. Set by the stage (which knows the framing)
   * from PerformanceFrame.body; the character adds secondary motion such as sway and follow-through.
   */
  place(x: number, y: number, scale: number): void;
  /** One-shot canned gesture, blended over tracking. */
  play(gesture: 'wave' | 'laugh'): void;
  dispose(): void;
}

export interface CharacterDef { id: string; name: string; create(): Character }

export interface SceneInstance {
  /** Contains set, lights and props; the stage adds the character to it. Owns background and environment. */
  readonly scene: Scene;
  update(dtSeconds: number, elapsedSeconds: number): void;
  dispose(): void;
}

export interface SceneDef {
  id: string;
  name: string;
  /** CSS background used for the picker card. */
  swatch: string;
  create(): SceneInstance;
}

export interface Gift {
  id: string;
  label: string;
  /** Local object/data URL. Never uploaded. */
  photoUrl?: string;
}

export type AspectRatio = '16:9' | '9:16' | '1:1';

/** Owns the WebGL canvas, camera and render loop. */
export interface Stage {
  readonly canvas: HTMLCanvasElement;
  readonly camera: PerspectiveCamera;
  setCharacter(def: CharacterDef): void;
  setScene(def: SceneDef): void;
  /** Output is 1280x720, 720x1280 or 1080x1080; CSS scales the canvas. */
  setAspect(aspect: AspectRatio): void;
  /** Polled every rendered frame. */
  setPerformanceSource(source: ((nowMs: number) => PerformanceFrame | null) | null): void;
  /** Title drawn INSIDE the canvas so it is recorded. Empty string hides it. */
  setTitle(text: string): void;
  /** Present flies in, opens, and shows the gift; resolves when open. Replaces a gift already shown. */
  revealGift(gift: Gift): Promise<void>;
  hideGift(): void;
  playGesture(gesture: 'wave' | 'laugh'): void;
  start(): void;
  stop(): void;
  dispose(): void;
}

export interface VoiceSettings {
  enabled: boolean;
  /** 0 = natural, 1 = deepest */
  strength: number;
}

export interface VoiceChain {
  /** Processed audio, for the recorder. */
  readonly output: MediaStream;
  /** 0..1 current loudness, for a meter. */
  level(): number;
  set(settings: VoiceSettings): void;
  /** Play processed audio through speakers. Off for mic (feedback), on for uploads. */
  setMonitor(on: boolean): void;
  dispose(): void;
}

export interface Recording {
  blob: Blob;
  url: string;
  mimeType: string;
  /** 'mp4' or 'webm' */
  extension: string;
  durationSeconds: number;
}

export interface Recorder {
  readonly state: 'idle' | 'recording';
  start(canvas: HTMLCanvasElement, audio: MediaStream | null): void;
  stop(): Promise<Recording>;
  cancel(): void;
}
