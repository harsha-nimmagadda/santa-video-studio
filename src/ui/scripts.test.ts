import { describe, expect, it } from 'vitest';
import { templates, writeScript } from './scripts';

describe('script templates', () => {
  it('reads well with nothing filled in', () => {
    for (const t of templates) {
      const text = writeScript(t.id, '', ['', '  ']);
      expect(text).not.toMatch(/undefined|null|, !|,\s*\.|:\s*\.| {2}/);
      expect(text.startsWith('Ho ho ho! Hello there!')).toBe(true);
    }
  });
  it('fills in names and gifts', () => {
    const text = writeScript('gifts', 'mia and leo', ['a bike', 'a puzzle', 'socks']);
    expect(text).toContain('Hello, Mia and Leo!');
    expect(text).toContain('a bike, a puzzle and socks');
    expect(text).toContain('you all will love it');
  });
  it('falls back to the first template', () => {
    expect(writeScript('nope', 'Ava', [])).toBe(writeScript('greeting', 'Ava', []));
  });
});
