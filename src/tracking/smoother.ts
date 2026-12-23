import type { ArmPose, BodyPlacement, Blendshapes, HandPose, HeadRotation, PerformanceFrame, Vec3 } from '../core/types';
import { smoothingFor } from './blendshapes';
import { Channel, Presence, type ChannelParams } from './filter';
import { FINGERS, mapFingers, orthogonalPalm, restHand, type Side } from './hands';
import { clamp, normalize } from './math';
import type { ArmObservation, BodyObservation, HandObservation } from './solver';

// Tuned for closeness to the performer first and calm second; units are radians, unit-vector
// components, or picture halves (body x).
const HEAD: ChannelParams = { minCutoff: 3, beta: 10, lead: 120, steps: 2, settle: 20, quiet: 0.15 };
const ARM: ChannelParams = { minCutoff: 2.5, beta: 10, lead: 120, steps: 1.5, settle: 20, quiet: 0.2 };
const HAND: ChannelParams = { minCutoff: 2.5, beta: 6, lead: 110, steps: 1.3, settle: 30, quiet: 0.4 };
const FINGER: ChannelParams = { minCutoff: 3, beta: 4, lead: 60, steps: 1, settle: 25, quiet: 1 };
const PLACE: ChannelParams = { minCutoff: 2.5, beta: 15, lead: 130, steps: 1.8, settle: 25, quiet: 0.05 };
const SCALE: ChannelParams = { minCutoff: 2, beta: 10, lead: 120, steps: 2, settle: 40, quiet: 0.06 };
const TURN: ChannelParams = { minCutoff: 1.5, beta: 4, lead: 80, steps: 1.3, settle: 40, quiet: 0.2 };

/** After a dropout, glide back this slowly rather than jump. */
const REACQUIRE_MS = 90;
const GAP_MS = 300;

const REST: Record<Side, { upper: Vec3; fore: Vec3 }> = {
  left: { upper: normalize([0.29, -0.95, 0.1], [0, -1, 0]), fore: normalize([0.1, -0.95, 0.29], [0, -1, 0]) },
  right: { upper: normalize([-0.29, -0.95, 0.1], [0, -1, 0]), fore: normalize([-0.1, -0.95, 0.29], [0, -1, 0]) },
};

interface When { captured: number; now: number }

/** Several channels that are observed together and share how they come back after a gap. */
class Bundle {
  private readonly channels: Channel[];
  private seenMs = -Infinity;
  constructor(params: ChannelParams, initial: number[]) {
    this.channels = initial.map((value) => {
      const channel = new Channel(params);
      channel.push(value, 0, 0, 0);
      channel.reset();
      return channel;
    });
  }

  /** @param hidden nobody can see the current value, so take the new one at once */
  push(values: number[], when: When, hidden: boolean): void {
    const gap = when.now - this.seenMs > GAP_MS;
    this.seenMs = when.now;
    values.forEach((value, i) => {
      if (gap || hidden) this.channels[i].reset();
      this.channels[i].push(value, when.captured, when.now, hidden ? 0 : gap ? REACQUIRE_MS : undefined);
    });
  }

  at(now: number): number[] {
    return this.channels.map((c) => c.at(now));
  }
}

const HIDDEN = 0.03;

class ArmTrack {
  private readonly upper: Bundle;
  private readonly fore: Bundle;
  // A wrist that slips out of the picture for a moment should not make the arm drop.
  private readonly presence = new Presence(90, 900, 350);

  constructor(private readonly side: Side) {
    this.upper = new Bundle(ARM, REST[side].upper);
    this.fore = new Bundle(ARM, REST[side].fore);
  }

  push({ upper, fore }: ArmObservation, when: When): void {
    const hidden = this.presence.value < HIDDEN;
    if (upper && (fore || !hidden)) this.upper.push(upper, when, hidden);
    if (!fore) return;
    this.fore.push(fore, when, hidden);
    this.presence.seen(when.now);
  }

  sample(now: number, dt: number, gone: boolean, frozen: boolean): ArmPose {
    return {
      confidence: this.presence.step(now, dt, gone, frozen),
      upper: normalize(this.upper.at(now) as Vec3, REST[this.side].upper),
      fore: normalize(this.fore.at(now) as Vec3, REST[this.side].fore),
    };
  }
}

class HandTrack {
  private readonly pose: Bundle;
  private readonly fingers: Bundle;
  private readonly rest: HandPose;
  private readonly presence = new Presence(80, 350, 250);

  constructor(side: Side) {
    this.rest = restHand(side);
    this.pose = new Bundle(HAND, [...this.rest.direction, ...this.rest.palm]);
    this.fingers = new Bundle(FINGER, this.flatten(this.rest.fingers));
  }

  private flatten(fingers: HandPose['fingers']): number[] {
    return FINGERS.flatMap((name) => [fingers[name].base, fingers[name].curl, fingers[name].spread]);
  }

  push(hand: HandObservation, when: When): void {
    const hidden = this.presence.value < HIDDEN;
    this.pose.push([...hand.direction, ...hand.palm], when, hidden);
    this.fingers.push(this.flatten(hand.fingers), when, hidden);
    this.presence.seen(when.now);
  }

  sample(now: number, dt: number, gone: boolean, frozen: boolean): HandPose {
    const v = this.pose.at(now);
    const f = this.fingers.at(now);
    const direction = normalize(v.slice(0, 3) as Vec3, this.rest.direction);
    return {
      confidence: this.presence.step(now, dt, gone, frozen),
      direction,
      palm: orthogonalPalm(direction, v.slice(3) as Vec3, orthogonalPalm(direction, this.rest.palm, [0, 0, 1])),
      fingers: mapFingers((name) => {
        const i = FINGERS.indexOf(name) * 3;
        return { base: f[i], curl: Math.max(0, f[i + 1]), spread: f[i + 2] };
      }),
    };
  }
}

/** Turns irregular, late observations into the pose to draw right now. */
export class PerformanceSmoother {
  private readonly shapes = new Map<string, Channel>();
  private readonly head = new Bundle(HEAD, [0, 0, 0]);
  private readonly torso = new Bundle(TURN, [0]);
  private readonly place = new Bundle(PLACE, [0, 0]);
  private readonly size = new Bundle(SCALE, [1]);
  private readonly turn = new Bundle(TURN, [0]);
  private readonly arms = { left: new ArmTrack('left'), right: new ArmTrack('right') };
  private readonly hands = { left: new HandTrack('left'), right: new HandTrack('right') };
  private readonly facePresence = new Presence(100, 250, 350);
  private readonly bodyPresence = new Presence(200, 800, 700);
  private lastSampleMs: number | null = null;

  /** @param captured when the frame was taken, @param now when the result arrived */
  pushFace(face: { blendshapes: Blendshapes; head: HeadRotation } | null, captured: number, now = captured): void {
    if (!face) return;
    const hidden = this.facePresence.value < HIDDEN;
    const settle = hidden ? 0 : this.facePresence.gap(now) > GAP_MS ? REACQUIRE_MS : undefined;
    for (const [name, value] of Object.entries(face.blendshapes)) {
      if (value === undefined) continue;
      let channel = this.shapes.get(name);
      if (!channel) this.shapes.set(name, (channel = new Channel(smoothingFor(name))));
      if (settle !== undefined) channel.reset();
      channel.push(value, captured, now, settle);
    }
    const { pitch, yaw, roll } = face.head;
    this.head.push([pitch, yaw, roll], { captured, now }, hidden);
    this.facePresence.seen(now);
  }

  pushBody(body: BodyObservation, captured: number, now = captured): void {
    const when = { captured, now };
    this.arms.left.push(body.arms.left, when);
    this.arms.right.push(body.arms.right, when);
    if (!body.placement) return;
    const hidden = this.bodyPresence.value < HIDDEN;
    this.place.push([body.placement.x, body.placement.y], when, hidden);
    this.size.push([body.placement.scale], when, hidden);
    this.turn.push([body.placement.yaw], when, hidden);
    this.torso.push([body.torsoRoll ?? 0], when, hidden);
    this.bodyPresence.seen(now);
  }

  pushHands(hands: Partial<Record<Side, HandObservation>>, captured: number, now = captured): void {
    if (hands.left) this.hands.left.push(hands.left, { captured, now });
    if (hands.right) this.hands.right.push(hands.right, { captured, now });
  }

  /**
   * @param gone the source has stopped delivering, so fade out whatever was last seen
   * @param frozen the source is paused, so hold it
   */
  sample(now: number, gone = false, frozen = false): PerformanceFrame {
    // Clamped so returning from a hidden tab eases rather than jumps.
    const dt = this.lastSampleMs === null ? 16 : clamp(now - this.lastSampleMs, 0, 100);
    this.lastSampleMs = now;

    const blendshapes: Blendshapes = {};
    for (const [name, channel] of this.shapes) blendshapes[name] = clamp(channel.at(now), 0, 1);
    const [pitch, yaw, roll] = this.head.at(now);
    const [x, y] = this.place.at(now);
    const body: BodyPlacement = {
      confidence: this.bodyPresence.step(now, dt, gone, frozen),
      x, y, scale: this.size.at(now)[0], yaw: this.turn.at(now)[0],
    };
    return {
      faceConfidence: this.facePresence.step(now, dt, gone, frozen),
      blendshapes,
      head: { pitch, yaw, roll },
      torsoRoll: this.torso.at(now)[0] * body.confidence,
      arms: {
        left: this.arms.left.sample(now, dt, gone, frozen),
        right: this.arms.right.sample(now, dt, gone, frozen),
      },
      hands: {
        left: this.hands.left.sample(now, dt, gone, frozen),
        right: this.hands.right.sample(now, dt, gone, frozen),
      },
      body,
    };
  }
}
