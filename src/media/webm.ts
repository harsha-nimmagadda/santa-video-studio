/*
 * MediaRecorder writes WebM with no Duration, so players show no length and a broken
 * seek bar. This adds it to the Info element at the start of the file.
 * Returns null (leave the file alone) for any layout where inserting bytes is not safe.
 */
const EBML = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const SEEK_HEAD = 0x114d9b74;
const INFO = 0x1549a966;
const TIMECODE_SCALE = 0x2ad7b1;
const DURATION = 0x4489;

interface Element {
  id: number;
  start: number;
  data: number;
  /** -1 when the size is "unknown" */
  size: number;
}

function readElement(bytes: Uint8Array, start: number): Element | null {
  const length = (first: number) => Math.clz32(first) - 23; // leading zeros in the byte, plus 1
  const idLength = length(bytes[start] ?? 0);
  const sizeStart = start + idLength;
  const sizeLength = length(bytes[sizeStart] ?? 0);
  if (idLength > 4 || sizeLength > 8 || sizeStart + sizeLength > bytes.length) return null;
  let id = 0;
  for (let i = start; i < sizeStart; i++) id = id * 256 + bytes[i];
  const mask = 0xff >> sizeLength;
  let size = bytes[sizeStart] & mask;
  let unknown = size === mask;
  for (let i = sizeStart + 1; i < sizeStart + sizeLength; i++) {
    size = size * 256 + bytes[i];
    unknown &&= bytes[i] === 0xff;
  }
  return { id, start, data: sizeStart + sizeLength, size: unknown ? -1 : size };
}

/** 8-byte EBML size. */
function writeSize(size: number): Uint8Array {
  const out = new Uint8Array(8);
  for (let i = 7; i > 0; i--, size = Math.floor(size / 256)) out[i] = size % 256;
  out[0] = 0x01;
  return out;
}

/** `head` is the start of the file, long enough to contain the whole Info element. */
export function addWebmDuration(head: Uint8Array, durationMs: number): Uint8Array | null {
  const header = readElement(head, 0);
  if (header?.id !== EBML || header.size < 0) return null;
  const segment = readElement(head, header.data + header.size);
  // A sized segment would mean a finalised file, with indexes that point past Info.
  if (segment?.id !== SEGMENT || segment.size !== -1) return null;

  let info = readElement(head, segment.data);
  while (info && info.id !== INFO) {
    if (info.id === SEEK_HEAD || info.size < 0) return null;
    info = readElement(head, info.data + info.size);
  }
  if (!info || info.size < 0 || info.data + info.size > head.length) return null;

  const end = info.data + info.size;
  let scale = 1_000_000;
  for (let child = readElement(head, info.data); child && child.start < end; child = readElement(head, child.data + child.size)) {
    if (child.size < 0 || child.id === DURATION) return null;
    if (child.id === TIMECODE_SCALE) {
      scale = head.subarray(child.data, child.data + child.size).reduce((n, byte) => n * 256 + byte, 0);
    }
  }

  const duration = new Uint8Array([0x44, 0x89, 0x88, 0, 0, 0, 0, 0, 0, 0, 0]);
  new DataView(duration.buffer).setFloat64(3, (durationMs * 1_000_000) / scale);

  const parts = [
    head.subarray(0, info.start),
    head.subarray(info.start, info.start + 4), // Info id
    writeSize(info.size + duration.length),
    head.subarray(info.data, end),
    duration,
    head.subarray(end),
  ];
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export async function fixWebmDuration(blob: Blob, durationMs: number): Promise<Blob> {
  const length = Math.min(blob.size, 65536);
  const head = new Uint8Array(await blob.slice(0, length).arrayBuffer());
  const patched = addWebmDuration(head, durationMs);
  return patched ? new Blob([patched as Uint8Array<ArrayBuffer>, blob.slice(length)], { type: blob.type }) : blob;
}
