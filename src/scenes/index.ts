import type { SceneDef } from '../core/types';
import { fireside } from './fireside';
import { northPole } from './north-pole';
import { workshop } from './workshop';

export const scenes: SceneDef[] = [
  { id: 'fireside', name: 'Cosy Fireside', swatch: 'radial-gradient(circle at 25% 80%, #ff9a3c 0%, #8c3a2c 25%, #1d4a48 70%)', create: fireside },
  { id: 'workshop', name: 'Toy Workshop', swatch: 'linear-gradient(160deg, #f2b632 0%, #95603a 40%, #4a2a14 100%)', create: workshop },
  { id: 'north-pole', name: 'North Pole', swatch: 'linear-gradient(180deg, #08103a 0%, #2bbf8a 45%, #2a4a86 62%, #dbe8ff 100%)', create: northPole },
];
