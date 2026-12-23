/**
 * How far each raised glove reaches sideways from the character, read from the posed rig,
 * so the stage can nudge him inward just enough to keep it in frame.
 */
import { type Object3D, Vector3 } from 'three';

export interface Reach {
  /** Outward distance from his centre to the edge of the glove, in world units; 0 when the hand is low. */
  x: number;
  /** How far the glove is in front of him, which perspective magnifies. */
  z: number;
}

export interface Reaches { screenLeft: Reach; screenRight: Reach }

/** Padding around joint positions for the thickness of the glove. */
const GLOVE = 0.055;
const HOLD_SECONDS = 1.2;

class Side {
  readonly value: Reach = { x: 0, z: 0 };
  private held = 0;
  private quiet = 0;
  private joints: Object3D[] = [];
  private point = new Vector3();

  constructor(private readonly sign: 1 | -1) {}

  bind(hand: Object3D | undefined): void {
    this.joints = [];
    hand?.traverse((o) => this.joints.push(o));
    this.value.x = this.value.z = this.held = this.quiet = 0;
  }

  measure(centre: Vector3, scale: number, dt: number): void {
    let x = 0;
    let z = 0;
    let height = 0;
    this.joints[0]?.updateWorldMatrix(true, true);
    for (const joint of this.joints) {
      this.point.setFromMatrixPosition(joint.matrixWorld).sub(centre);
      const out = this.point.x * this.sign + GLOVE * scale;
      if (out > x) { x = out; z = this.point.z; }
      height = Math.max(height, this.point.y / scale);
    }
    // Only a hand raised to chest height or above counts; hands at rest never move him.
    const raised = Math.max(0, Math.min(1, (height - 0.75) / 0.2));
    const target = x * raised;
    // Quick to make room, slow to give it back, so a wave does not slide him to and fro.
    if (target >= this.held - 0.04) this.quiet = 0;
    else this.quiet += dt;
    if (target > this.held) this.held += (target - this.held) * (1 - Math.exp(-dt * 9));
    else if (this.quiet > HOLD_SECONDS) this.held += (target - this.held) * (1 - Math.exp(-dt * 2));
    this.value.x = this.held;
    // Depth belongs to the widest point of the gesture; following the swing would make him drift.
    if (raised > 0 && target >= this.held) this.value.z += (z - this.value.z) * (1 - Math.exp(-dt * 6));
  }
}

export class HandReach {
  private left = new Side(-1);
  private right = new Side(1);
  readonly reaches: Reaches = { screenLeft: this.left.value, screenRight: this.right.value };

  /** Characters without bones named handL / handR are simply never nudged. */
  bind(root: Object3D): void {
    // The character's left is screen right.
    this.right.bind(root.getObjectByName('handL'));
    this.left.bind(root.getObjectByName('handR'));
  }

  measure(centre: Vector3, scale: number, dt: number): void {
    this.left.measure(centre, scale, dt);
    this.right.measure(centre, scale, dt);
  }
}
