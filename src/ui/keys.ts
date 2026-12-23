/** Desktop shortcuts, kept pure so the "not while typing" rule can be tested. */
export interface KeyInput {
  key: string;
  modified: boolean;
  repeat: boolean;
  tag: string;
  type: string;
  editable: boolean;
}

export type KeyAction =
  | { type: 'record' | 'wave' | 'laugh' | 'calibrate' | 'live' | 'prompter' | 'exit' }
  | { type: 'gift'; index: number };

export function keyAction({ key, modified, repeat, tag, type, editable }: KeyInput): KeyAction | null {
  if (modified || repeat) return null;
  if (key === 'Escape') return { type: 'exit' };
  if (editable || tag === 'TEXTAREA' || tag === 'SELECT') return null;
  if (tag === 'INPUT' && !['checkbox', 'radio', 'range', 'file'].includes(type)) return null;
  // Space already activates whatever control has focus.
  if (key === ' ') return ['BUTTON', 'INPUT', 'A', 'VIDEO'].includes(tag) ? null : { type: 'record' };
  if (/^[1-5]$/.test(key)) return { type: 'gift', index: Number(key) - 1 };
  const letters = { r: 'record', w: 'wave', h: 'laugh', c: 'calibrate', l: 'live', p: 'prompter' } as const;
  const action = letters[key.toLowerCase() as keyof typeof letters];
  return action ? { type: action } : null;
}
