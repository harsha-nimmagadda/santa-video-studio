import type { Character, CharacterDef } from '../../core/types';
import { Animator } from './animate';
import { buildSanta } from './build';

export const santa: CharacterDef = {
  id: 'santa',
  name: 'Santa',
  create(): Character {
    const { root, rig, morphMeshes, dispose } = buildSanta();
    const animator = new Animator(rig, morphMeshes);
    animator.update(null, 1 / 60, 0);
    return {
      id: 'santa',
      root,
      update: (frame, dt, elapsed) => animator.update(frame, dt, elapsed),
      place: (x, y, scale) => animator.place(root, x, y, scale),
      play: (gesture) => animator.play(gesture),
      dispose,
    };
  },
};
