import { describe, expect, it } from 'vitest';
import { cameraError } from './errors';
import { chooseMimeType, extensionFor } from './mime';
import { addWebmDuration, fixWebmDuration } from './webm';

describe('mime choice', () => {
  it('prefers H.264 + AAC MP4', () => {
    const type = chooseMimeType(() => true, true)!;
    expect(type).toBe('video/mp4;codecs=avc1.42E028,mp4a.40.2');
    expect(extensionFor(type)).toBe('mp4');
  });
  it('falls back to WebM when MP4 cannot take AAC', () => {
    const type = chooseMimeType((t) => t.startsWith('video/webm') || !t.includes('mp4a'), true)!;
    expect(type).toBe('video/webm;codecs=vp9,opus');
    expect(extensionFor(type)).toBe('webm');
  });
  it('names no audio codec for silent recordings', () => {
    expect(chooseMimeType(() => true, false)).toBe('video/mp4;codecs=avc1.42E028');
  });
  it('returns undefined when nothing is supported', () => {
    expect(chooseMimeType(() => false, true)).toBeUndefined();
  });
});

const element = (id: number[], body: number[]) => [...id, 0x80 | body.length, ...body];
const header = element([0x1a, 0x45, 0xdf, 0xa3], [0x42, 0x86, 0x81, 0x01]);
const segment = [0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
const scale = element([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40]); // 1 000 000
const info = (body: number[]) => element([0x15, 0x49, 0xa9, 0x66], body);
const cluster = [0x1f, 0x43, 0xb6, 0x75, 0xff, 9, 8, 7];
const file = (...parts: number[][]) => new Uint8Array(parts.flat());

describe('WebM duration', () => {
  it('adds Duration to Info and keeps the rest', () => {
    const input = file(header, segment, info(scale), cluster);
    const out = addWebmDuration(input, 4321)!;
    expect(out.length).toBe(input.length + 11 + 7); // element + wider size field
    expect([...out.slice(-cluster.length)]).toEqual(cluster);
    const at = out.length - cluster.length - 11;
    expect([...out.slice(at, at + 3)]).toEqual([0x44, 0x89, 0x88]);
    expect(new DataView(out.buffer).getFloat64(at + 3)).toBe(4321);
    const sizeAt = header.length + segment.length + 4;
    expect([...out.slice(sizeAt, sizeAt + 8)]).toEqual([1, 0, 0, 0, 0, 0, 0, scale.length + 11]);
  });
  it('leaves unsafe or unexpected files alone', () => {
    const once = addWebmDuration(file(header, segment, info(scale), cluster), 10)!;
    expect(addWebmDuration(once, 10)).toBeNull();
    const seekHead = element([0x11, 0x4d, 0x9b, 0x74], []);
    expect(addWebmDuration(file(header, segment, seekHead, info(scale)), 10)).toBeNull();
    const sized = [0x18, 0x53, 0x80, 0x67, 0x80 | info(scale).length];
    expect(addWebmDuration(file(header, sized, info(scale)), 10)).toBeNull();
    expect(addWebmDuration(new Uint8Array([1, 2, 3]), 10)).toBeNull();
    expect(addWebmDuration(new Uint8Array(0), 10)).toBeNull();
    expect(addWebmDuration(file(header, segment, info(scale)).slice(0, -2), 10)).toBeNull();
  });
  it('patches a blob and returns other blobs unchanged', async () => {
    const good = new Blob([file(header, segment, info(scale), cluster)], { type: 'video/webm' });
    const fixed = await fixWebmDuration(good, 500);
    expect(fixed.size).toBe(good.size + 18);
    expect(fixed.type).toBe('video/webm');
    const other = new Blob(['not webm']);
    expect(await fixWebmDuration(other, 500)).toBe(other);
  });
});

describe('camera errors', () => {
  it.each([
    ['NotAllowedError', /blocked/],
    ['NotFoundError', /No camera/],
    ['NotReadableError', /busy/],
    ['Whatever', /could not be started/],
  ])('explains %s', (name, message) => {
    expect(cameraError({ name }).message).toMatch(message);
  });
});
