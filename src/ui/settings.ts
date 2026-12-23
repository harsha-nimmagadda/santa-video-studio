/** Pure settings state: what the parent typed and chose. Persisted locally; never photos or footage. */
import type { AspectRatio, VoiceSettings } from '../core/types';

export const MAX_GIFTS = 5;
export const STORAGE_KEY = 'santa-video-studio:v1';

export interface GiftDraft { id: string; label: string; photoUrl?: string }

export interface Settings {
  name: string;
  /** null = follow the name automatically. */
  titleOverride: string | null;
  titleOn: boolean;
  gifts: GiftDraft[];
  sceneId: string;
  aspect: AspectRatio;
  voice: VoiceSettings;
  scriptId: string;
  /** Hand-edited script text, per template. */
  scriptEdits: Record<string, string>;
  prompterOn: boolean;
  /** 1..10 */
  prompterSpeed: number;
  /** px */
  prompterSize: number;
  selfViewOn: boolean;
}

export function defaultSettings(narrow: boolean): Settings {
  return {
    name: '',
    titleOverride: null,
    titleOn: true,
    gifts: [],
    sceneId: '',
    aspect: narrow ? '9:16' : '16:9',
    voice: { enabled: true, strength: 0.6 },
    scriptId: 'greeting',
    scriptEdits: {},
    prompterOn: true,
    prompterSpeed: 4,
    prompterSize: 22,
    selfViewOn: true,
  };
}

/** "mia, leo and ava" -> ["Mia", "Leo", "Ava"]. Only the first letter is touched, so "McKay" survives. */
export function parseNames(input: string): string[] {
  return input
    .split(/\s*(?:,|&|\+|\band\b)\s*/i)
    .map((n) => n.trim())
    .filter(Boolean)
    .map((n) => n.charAt(0).toLocaleUpperCase() + n.slice(1));
}

export function joinNames(names: string[], and = '&'): string {
  if (names.length < 2) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} ${and} ${names[names.length - 1]}`;
}

export function autoTitle(name: string): string {
  const names = joinNames(parseNames(name));
  return names ? `Merry Christmas, ${names}!` : 'Merry Christmas!';
}

/** What the stage should draw; empty string hides the title. */
export function stageTitle(s: Pick<Settings, 'name' | 'titleOverride' | 'titleOn'>): string {
  return s.titleOn ? (s.titleOverride ?? autoTitle(s.name)).trim() : '';
}

export function fileName(name: string, extension: string, date = new Date()): string {
  const slug = parseNames(name)
    .join(' and ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
  return `santa-message${slug ? `-for-${slug}` : ''}-${stamp}.${extension}`;
}

export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function serialize(s: Settings): string {
  return JSON.stringify({ ...s, gifts: s.gifts.map(({ id, label }) => ({ id, label })) });
}

/** Tolerates missing, corrupt or outdated storage. */
export function deserialize(raw: string | null, narrow: boolean): Settings {
  const base = defaultSettings(narrow);
  if (!raw) return base;
  let data: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return base;
    data = parsed as Record<string, unknown>;
  } catch {
    return base;
  }
  const str = (v: unknown, d: string) => (typeof v === 'string' ? v : d);
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  const num = (v: unknown, d: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d;
  const voice = (data.voice ?? {}) as Record<string, unknown>;
  const gifts = Array.isArray(data.gifts) ? data.gifts : [];
  const edits = data.scriptEdits && typeof data.scriptEdits === 'object' ? data.scriptEdits : {};
  return {
    name: str(data.name, base.name),
    titleOverride: typeof data.titleOverride === 'string' ? data.titleOverride : null,
    titleOn: bool(data.titleOn, base.titleOn),
    gifts: gifts
      .filter((g): g is GiftDraft => !!g && typeof g.id === 'string' && typeof g.label === 'string')
      .slice(0, MAX_GIFTS)
      .map(({ id, label }) => ({ id, label })),
    sceneId: str(data.sceneId, base.sceneId),
    aspect: data.aspect === '16:9' || data.aspect === '9:16' || data.aspect === '1:1' ? data.aspect : base.aspect,
    voice: { enabled: bool(voice.enabled, base.voice.enabled), strength: num(voice.strength, base.voice.strength, 0, 1) },
    scriptId: str(data.scriptId, base.scriptId),
    scriptEdits: Object.fromEntries(Object.entries(edits).filter(([, v]) => typeof v === 'string')) as Record<string, string>,
    prompterOn: bool(data.prompterOn, base.prompterOn),
    prompterSpeed: num(data.prompterSpeed, base.prompterSpeed, 1, 10),
    prompterSize: num(data.prompterSize, base.prompterSize, 16, 40),
    selfViewOn: bool(data.selfViewOn, base.selfViewOn),
  };
}

export function newId(): string {
  return `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}
