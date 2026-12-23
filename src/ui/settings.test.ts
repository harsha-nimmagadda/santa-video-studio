import { describe, expect, it } from 'vitest';
import {
  autoTitle, defaultSettings, deserialize, fileName, formatTime, joinNames, parseNames, serialize, stageTitle,
} from './settings';
import { keyAction } from './keys';

describe('names and titles', () => {
  it('splits several names', () => {
    expect(parseNames('mia, leo and ava & McKay')).toEqual(['Mia', 'Leo', 'Ava', 'McKay']);
    expect(parseNames('Andrew')).toEqual(['Andrew']);
    expect(parseNames('  ')).toEqual([]);
  });
  it('joins them', () => {
    expect(joinNames(['A'])).toBe('A');
    expect(joinNames(['A', 'B', 'C'])).toBe('A, B & C');
  });
  it('makes the title', () => {
    expect(autoTitle('mia')).toBe('Merry Christmas, Mia!');
    expect(autoTitle('')).toBe('Merry Christmas!');
  });
  it('honours the override and the switch', () => {
    expect(stageTitle({ name: 'Mia', titleOverride: null, titleOn: false })).toBe('');
    expect(stageTitle({ name: 'Mia', titleOverride: 'Hi!', titleOn: true })).toBe('Hi!');
  });
});

describe('file names and time', () => {
  const date = new Date(2026, 11, 23, 9, 5);
  it('is safe for any name', () => {
    expect(fileName('Zoë and Sam/..', 'mp4', date)).toBe('santa-message-for-zoë-and-sam-2026-12-23-0905.mp4');
    expect(fileName('', 'webm', date)).toBe('santa-message-2026-12-23-0905.webm');
  });
  it('formats', () => expect(formatTime(75.9)).toBe('1:15'));
});

describe('storage', () => {
  it('never persists photos', () => {
    const s = { ...defaultSettings(true), name: 'Mia', gifts: [{ id: 'g1', label: 'Bike', photoUrl: 'blob:x' }] };
    expect(serialize(s)).not.toContain('blob:');
    expect(deserialize(serialize(s), false)).toEqual({ ...s, gifts: [{ id: 'g1', label: 'Bike' }] });
  });
  it('defaults to a tall video on phones', () => {
    expect(deserialize(null, true).aspect).toBe('9:16');
    expect(deserialize(null, false).aspect).toBe('16:9');
  });
  it('survives junk', () => {
    expect(deserialize('{nope', false)).toEqual(defaultSettings(false));
    expect(deserialize('null', false)).toEqual(defaultSettings(false));
    const s = deserialize(JSON.stringify({
      aspect: '4:3', prompterSpeed: 900, voice: { strength: -1 }, gifts: [null, 3, ...Array(9).fill({ id: 'a', label: 'b' })],
    }), false);
    expect(s.aspect).toBe('16:9');
    expect(s.prompterSpeed).toBe(10);
    expect(s.voice.strength).toBe(0);
    expect(s.gifts).toHaveLength(5);
  });
});

describe('keyboard shortcuts', () => {
  const press = (key: string, tag = 'BODY', type = '') =>
    keyAction({ key, tag, type, modified: false, repeat: false, editable: false });
  it('works outside fields', () => {
    expect(press('W')).toEqual({ type: 'wave' });
    expect(press('2')).toEqual({ type: 'gift', index: 1 });
    expect(press(' ')).toEqual({ type: 'record' });
  });
  it('is ignored while typing', () => {
    expect(press('w', 'INPUT', 'text')).toBeNull();
    expect(press('r', 'TEXTAREA')).toBeNull();
    expect(press('1', 'SELECT')).toBeNull();
  });
  it('leaves Space to buttons and keeps browser shortcuts', () => {
    expect(press(' ', 'BUTTON')).toBeNull();
    expect(keyAction({ key: 'r', tag: 'BODY', type: '', modified: true, repeat: false, editable: false })).toBeNull();
  });
});
