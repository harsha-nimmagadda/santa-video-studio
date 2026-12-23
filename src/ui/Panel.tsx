/** The settings tabs. */
import { useId, useState, useEffect, useRef, type ReactNode } from 'react';
import type { AspectRatio } from '../core/types';
import { scenes } from '../scenes';
import { CloseIcon, PhotoIcon } from './icons';
import { MAX_GIFTS, autoTitle, newId, type GiftDraft, type Settings } from './settings';
import { templates, writeScript } from './scripts';

const tabs = ['Message', 'Script', 'Scene', 'Voice'] as const;
type Tab = (typeof tabs)[number];

const shapes: { value: AspectRatio; label: string; w: number; h: number }[] = [
  { value: '9:16', label: 'Tall (phone)', w: 12, h: 21 },
  { value: '16:9', label: 'Wide (TV)', w: 24, h: 14 },
  { value: '1:1', label: 'Square', w: 18, h: 18 },
];

interface Props {
  settings: Settings;
  update(patch: Partial<Settings>): void;
  onPhoto(gift: GiftDraft, file: File | null): void;
  onRemoveGift(gift: GiftDraft): void;
  onClear(): void;
  recording: boolean;
  /** Changes meter in place, without re-rendering. */
  level(): number;
  hasSource: boolean;
  voiceFailed: boolean;
  isFile: boolean;
}

function Check({ checked, onChange, children }: { checked: boolean; onChange(v: boolean): void; children: ReactNode }) {
  return (
    <label className="switch">
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch-track" aria-hidden="true" />
      <span>{children}</span>
    </label>
  );
}

function Meter({ level }: { level(): number }) {
  const bar = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const timer = setInterval(() => {
      if (bar.current) bar.current.style.transform = `scaleX(${Math.min(1, Math.max(0, level()))})`;
    }, 80);
    return () => clearInterval(timer);
  }, [level]);
  return <div className="meter" aria-hidden="true"><span ref={bar} /></div>;
}

export function Panel({ settings, update, onPhoto, onRemoveGift, onClear, recording, level, hasSource, voiceFailed, isFile }: Props) {
  const [tab, setTab] = useState<Tab>('Message');
  const [confirmClear, setConfirmClear] = useState(false);
  const id = useId();
  const giftLabels = settings.gifts.map((g) => g.label);
  const script = settings.scriptEdits[settings.scriptId] ?? writeScript(settings.scriptId, settings.name, giftLabels);
  const edited = settings.scriptId in settings.scriptEdits;

  const setGift = (gift: GiftDraft, label: string) =>
    update({ gifts: settings.gifts.map((g) => (g.id === gift.id ? { ...g, label } : g)) });

  const onTabKey = (e: React.KeyboardEvent) => {
    const move = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!move) return;
    e.preventDefault();
    const next = tabs[(tabs.indexOf(tab) + move + tabs.length) % tabs.length]!;
    setTab(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };

  return (
    <aside className="panel">
      <div className="tabs" role="tablist" aria-label="Settings" onKeyDown={onTabKey}>
        {tabs.map((t) => (
          <button key={t} id={`${id}-${t}`} type="button" role="tab" aria-selected={tab === t}
            aria-controls={`${id}-body`} tabIndex={tab === t ? 0 : -1} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>
      <div className="panel-body" id={`${id}-body`} role="tabpanel" aria-labelledby={`${id}-${tab}`}>
        {tab === 'Message' && (
          <>
            <label className="field">
              <span>Child's name</span>
              <input value={settings.name} placeholder="Mia  (or Mia and Leo)" autoComplete="off" enterKeyHint="done"
                maxLength={60} onChange={(e) => update({ name: e.target.value })} />
            </label>
            <Check checked={settings.titleOn} onChange={(titleOn) => update({ titleOn })}>Show a title in the video</Check>
            {settings.titleOn && (
              <label className="field">
                <span>Title</span>
                <input value={settings.titleOverride ?? autoTitle(settings.name)} maxLength={60}
                  onChange={(e) => update({ titleOverride: e.target.value })} />
              </label>
            )}
            {settings.titleOn && settings.titleOverride !== null && (
              <button type="button" className="link" onClick={() => update({ titleOverride: null })}>Use the name again</button>
            )}
            <h2>Gifts</h2>
            {settings.gifts.length > 0 && (
              <ul className="gifts">
                {settings.gifts.map((gift, i) => (
                  <li key={gift.id}>
                    <label className="photo" title={gift.photoUrl ? 'Change photo' : 'Add a photo'}>
                      {gift.photoUrl ? <img src={gift.photoUrl} alt="" /> : <PhotoIcon />}
                      <input type="file" accept="image/*" aria-label={`Photo for gift ${i + 1} (optional)`}
                        onChange={(e) => {
                          onPhoto(gift, e.target.files?.[0] ?? null);
                          e.target.value = '';
                        }} />
                    </label>
                    <input value={gift.label} aria-label={`Gift ${i + 1}`} placeholder="A red bicycle" maxLength={40}
                      autoComplete="off" onChange={(e) => setGift(gift, e.target.value)} />
                    <button type="button" className="icon" aria-label={`Remove gift ${i + 1}`} onClick={() => onRemoveGift(gift)}>
                      <CloseIcon />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {settings.gifts.length < MAX_GIFTS && (
              <button type="button" className="btn small" onClick={() => update({ gifts: [...settings.gifts, { id: newId(), label: '' }] })}>
                Add a gift
              </button>
            )}
            <div className="clear">
              {confirmClear ? (
                <>
                  <span>Forget the name, gifts and scripts?</span>
                  <button type="button" className="btn small danger" onClick={() => { onClear(); setConfirmClear(false); }}>Clear</button>
                  <button type="button" className="btn small" onClick={() => setConfirmClear(false)}>Keep</button>
                </>
              ) : (
                <button type="button" className="link" disabled={recording} onClick={() => setConfirmClear(true)}>
                  Clear saved details
                </button>
              )}
            </div>
          </>
        )}

        {tab === 'Script' && (
          <>
            <label className="field">
              <span>Start from</span>
              <select value={settings.scriptId} onChange={(e) => update({ scriptId: e.target.value })}>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Your words</span>
              <textarea rows={6} value={script}
                onChange={(e) => update({ scriptEdits: { ...settings.scriptEdits, [settings.scriptId]: e.target.value } })} />
            </label>
            {edited && (
              <button type="button" className="link" onClick={() => {
                const { [settings.scriptId]: _, ...scriptEdits } = settings.scriptEdits;
                update({ scriptEdits });
              }}>Start this one over</button>
            )}
            <Check checked={settings.prompterOn} onChange={(prompterOn) => update({ prompterOn })}>Show it while I perform</Check>
            <label className="field">
              <span>Scroll speed</span>
              <input type="range" min={1} max={10} step={1} value={settings.prompterSpeed}
                onChange={(e) => update({ prompterSpeed: Number(e.target.value) })} />
            </label>
            <label className="field">
              <span>Text size</span>
              <input type="range" min={16} max={40} step={2} value={settings.prompterSize}
                onChange={(e) => update({ prompterSize: Number(e.target.value) })} />
            </label>
          </>
        )}

        {tab === 'Scene' && (
          <>
            <fieldset className="cards" disabled={recording}>
              <legend>Where is Santa?</legend>
              {scenes.map((scene) => (
                <label key={scene.id} className="card">
                  <input type="radio" name="scene" checked={(scenes.find((s) => s.id === settings.sceneId) ?? scenes[0]) === scene}
                    onChange={() => update({ sceneId: scene.id })} />
                  <span className="swatch" style={{ background: scene.swatch }} />
                  <span>{scene.name}</span>
                </label>
              ))}
            </fieldset>
            <fieldset className="shapes" disabled={recording}>
              <legend>Video shape</legend>
              {shapes.map((s) => (
                <label key={s.value} className="card">
                  <input type="radio" name="shape" checked={settings.aspect === s.value} onChange={() => update({ aspect: s.value })} />
                  <svg width="28" height="24" viewBox="0 0 28 24" aria-hidden="true">
                    <rect x={14 - s.w / 2} y={12 - s.h / 2} width={s.w} height={s.h} rx="2.5" fill="none" stroke="currentColor" strokeWidth="2" />
                  </svg>
                  <span>{s.label}</span>
                </label>
              ))}
            </fieldset>
          </>
        )}

        {tab === 'Voice' && (
          <>
            <Check checked={settings.voice.enabled} onChange={(enabled) => update({ voice: { ...settings.voice, enabled } })}>
              Give me a Santa voice
            </Check>
            <label className="field">
              <span>How deep</span>
              <input type="range" min={0} max={1} step={0.05} value={settings.voice.strength} disabled={!settings.voice.enabled}
                onChange={(e) => update({ voice: { ...settings.voice, strength: Number(e.target.value) } })} />
            </label>
            {voiceFailed ? (
              <p className="note">
                {isFile ? "The sound in this video can't be used here." : "The voice effect isn't available here, so your own voice is used."}
              </p>
            ) : hasSource ? (
              <><span className="label">Sound level</span><Meter level={level} /></>
            ) : (
              <p className="note">Choose a camera or video to see the sound level.</p>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
