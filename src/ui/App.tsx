import { useCallback, useEffect, useRef, useState } from 'react';
import { CameraIcon, GiftIcon, HatMark, LaughIcon, LiveIcon, TargetIcon, UploadIcon, WaveIcon } from './icons';
import { Panel } from './Panel';
import { Prompter } from './Prompter';
import { ResultDialog } from './ResultDialog';
import { writeScript } from './scripts';
import { STORAGE_KEY, defaultSettings, deserialize, formatTime, serialize, stageTitle, type GiftDraft, type Settings } from './settings';
import { keyAction } from './keys';
import { useStudio } from './studio';
import './styles.css';

const demo = typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo');
const isNarrow = () => window.matchMedia('(max-width: 600px)').matches;
const ratios = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1 };

function loadSettings(): Settings {
  try {
    return deserialize(localStorage.getItem(STORAGE_KEY), isNarrow());
  } catch {
    return defaultSettings(isNarrow());
  }
}

export function App() {
  const holder = useRef<HTMLDivElement>(null);
  const { studio, state } = useStudio(demo, holder);
  const [settings, setSettings] = useState(loadSettings);
  const update = useCallback((patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch })), []);
  const [live, setLive] = useState(false);
  const [liveHint, setLiveHint] = useState(false);
  const [scrolling, setScrolling] = useState(false);
  const [take, setTake] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const selfView = useRef<HTMLDivElement>(null);

  const { source, phase, result, loading } = state;
  const busy = phase !== 'idle';
  const recording = phase === 'recording';
  const performing = source === 'camera' || source === 'demo';
  const script = settings.scriptEdits[settings.scriptId]
    ?? writeScript(settings.scriptId, settings.name, settings.gifts.map((g) => g.label));
  const gifts = settings.gifts.filter((g) => g.label.trim() || g.photoUrl);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, serialize(settings));
    } catch { /* private mode: just don't remember */ }
  }, [settings]);

  const title = stageTitle(settings);
  useEffect(() => {
    studio?.applySettings({ sceneId: settings.sceneId, aspect: settings.aspect, title, voice: settings.voice });
  }, [studio, settings.sceneId, settings.aspect, title, settings.voice, phase]);

  // The script scrolls by itself during a take.
  useEffect(() => {
    if (phase === 'countdown') setTake((t) => t + 1);
    setScrolling(phase === 'recording');
  }, [phase]);

  // Self-view shows the element being tracked: iOS only keeps a camera video running while it is in the page.
  useEffect(() => {
    const video = studio?.video;
    if (!video || !source) return;
    video.playsInline = true;
    selfView.current?.appendChild(video);
    return () => video.remove();
  }, [studio, source]);

  /* Gift photos are object URLs, so each one is revoked when it goes away. */
  const onPhoto = (gift: GiftDraft, file: File | null) => {
    if (!file) return;
    if (state.revealed === gift.id) studio?.hideGift();
    if (gift.photoUrl) URL.revokeObjectURL(gift.photoUrl);
    const photoUrl = URL.createObjectURL(file);
    setSettings((s) => ({ ...s, gifts: s.gifts.map((g) => (g.id === gift.id ? { ...g, photoUrl } : g)) }));
  };
  const onRemoveGift = (gift: GiftDraft) => {
    if (state.revealed === gift.id) studio?.hideGift();
    if (gift.photoUrl) URL.revokeObjectURL(gift.photoUrl);
    setSettings((s) => ({ ...s, gifts: s.gifts.filter((g) => g.id !== gift.id) }));
  };
  const onClear = () => {
    studio?.hideGift();
    settings.gifts.forEach((g) => g.photoUrl && URL.revokeObjectURL(g.photoUrl));
    const fresh = defaultSettings(isNarrow());
    const { sceneId, aspect, voice } = settings;
    setSettings({ ...fresh, sceneId, aspect, voice });
  };

  const toggleGift = useCallback((gift: GiftDraft) => {
    studio?.toggleGift({ ...gift, label: gift.label.trim() || 'A surprise' });
  }, [studio]);

  /* ---------- live mode ---------- */
  const enterLive = useCallback(() => {
    setLive(true);
    setLiveHint(true);
    document.documentElement.requestFullscreen?.().catch(() => {});
  }, []);
  const exitLive = useCallback(() => {
    setLive(false);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }, []);
  useEffect(() => {
    const change = () => { if (!document.fullscreenElement) setLive(false); };
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);
  useEffect(() => {
    if (!liveHint) return;
    const timer = setTimeout(() => setLiveHint(false), 6000);
    return () => clearTimeout(timer);
  }, [liveHint]);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!studio || result) return;
      const target = event.target as HTMLElement | null;
      const action = keyAction({
        key: event.key,
        modified: event.ctrlKey || event.metaKey || event.altKey,
        repeat: event.repeat,
        tag: target?.tagName ?? '',
        type: (target as HTMLInputElement | null)?.type ?? '',
        editable: !!target?.isContentEditable,
      });
      if (!action) return;
      if (action.type === 'exit') {
        if (live) exitLive();
        else if (phase === 'countdown') void studio.stop();
        return;
      }
      event.preventDefault();
      if (action.type === 'record') busy ? void studio.stop() : studio.record();
      else if (action.type === 'wave') studio.gesture('wave');
      else if (action.type === 'laugh') studio.gesture('laugh');
      else if (action.type === 'calibrate') studio.calibrate();
      else if (action.type === 'live') live ? exitLive() : enterLive();
      else if (action.type === 'prompter') setScrolling((s) => !s);
      else if (action.type === 'gift') {
        const gift = gifts[action.index];
        if (gift) toggleGift(gift);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    if (!busy && !(result && !state.saved)) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy, result, state.saved]);

  const level = useCallback(() => studio?.level() ?? 0, [studio]);
  const pickFile = () => fileInput.current?.click();
  const ratio = ratios[settings.aspect];

  return (
    <div className={`studio${live ? ' is-live' : ''}`}>
      <header className="masthead">
        <HatMark />
        <h1>Santa Video Studio</h1>
        {demo && <span className="badge">Demo</span>}
        {source && (
          <nav>
            {!settings.prompterOn && performing && (
              <button type="button" className="link" onClick={() => update({ prompterOn: true })}>Show script</button>
            )}
            <button type="button" className="link" disabled={busy} onClick={() => studio?.closeSource()}>
              {source === 'file' ? 'Change video' : 'Camera off'}
            </button>
          </nav>
        )}
      </header>

      <main className="stage-area" onClick={live ? exitLive : undefined}>
        <div className="frame" style={{ '--ratio': ratio } as React.CSSProperties}>
          <div className="canvas-holder" ref={holder} role="img" aria-label="Santa, as he will appear in your video" />
          {state.stageError && <div className="stage-message" role="alert"><p>{state.stageError}</p></div>}
          {phase === 'countdown' && state.countdown > 0 && (
            <div className="countdown" aria-live="assertive">
              <span key={state.countdown}>{state.countdown}</span>
              <p>Look at the camera</p>
            </div>
          )}
          {recording && (
            <div className="rec-badge"><i />{formatTime(state.elapsed)}</div>
          )}
          {loading && (
            <div className="stage-toast" role="status">
              <span>{loading.kind === 'file' ? 'Opening your video' : 'Waking Santa up'}…</span>
              <progress max={1} value={loading.progress || undefined} />
            </div>
          )}
          {state.faceMissing && !loading && (
            <div className="stage-toast" role="status">
              <span>{source === 'file' ? "Santa can't see a face here." : "Face not found. Look towards the camera."}</span>
            </div>
          )}
        </div>

        {source && settings.prompterOn && performing && !result && (
          <Prompter text={script} speed={settings.prompterSpeed} size={settings.prompterSize} scrolling={scrolling}
            takeKey={take} onToggle={() => setScrolling((s) => !s)} onClose={() => update({ prompterOn: false })} />
        )}

        {source && source !== 'demo' && (
          <div className={`self-view${source === 'camera' ? ' mirrored' : ''}${settings.selfViewOn ? '' : ' hidden'}`}>
            <div ref={selfView} />
            <button type="button" onClick={(e) => { e.stopPropagation(); update({ selfViewOn: !settings.selfViewOn }); }}>
              {settings.selfViewOn ? 'Hide' : 'Show'} {source === 'file' ? 'video' : 'me'}
            </button>
          </div>
        )}
        {live && liveHint && (
          <p className="live-hint" role="status">
            Share this window in Zoom, Meet or OBS. The call hears your normal voice, not the Santa voice. Press Esc or tap to leave.
          </p>
        )}
      </main>

      <section className="actions" aria-label="Controls">
        {state.error && (
          <div className="alert" role="alert">
            <span>{state.error}</span>
            {state.canRetry && <button type="button" className="btn small" onClick={() => void studio?.retry()}>Try again</button>}
          </div>
        )}
        {!state.canRecord && !state.stageError && (
          <p className="alert" role="alert">This browser can't record video. You can still use Live. To save a video, try Chrome or Safari.</p>
        )}
        {state.voiceFailed && source === 'file' && (
          <p className="alert" role="alert">The sound in this video can't be used here, so Santa's video will be silent.</p>
        )}
        {recording && state.wasHidden && (
          <p className="alert" role="alert">Keep this page on screen. Santa freezes while it's hidden.</p>
        )}

        <input ref={fileInput} type="file" accept="video/*" hidden onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void studio?.useFile(file);
        }} />

        {!source ? (
          <>
            <div className="choose">
              <button type="button" className="btn primary big" disabled={!studio || !!state.stageError || loading?.kind === 'camera'}
                onClick={() => void studio?.useCamera()}>
                <CameraIcon />{demo ? 'Start demo' : 'Use camera'}
              </button>
              <button type="button" className="btn big" disabled={!studio || !!state.stageError || loading?.kind === 'file'} onClick={pickFile}>
                <UploadIcon />Upload a video
              </button>
            </div>
            {loading
              ? <button type="button" className="link" onClick={() => studio?.closeSource()}>Cancel</button>
              : <p className="note">Your video stays on this device. Nothing is uploaded.</p>}
          </>
        ) : (
          <>
            {gifts.length > 0 && (
              <div className="gift-row">
                {gifts.map((gift, i) => (
                  <button key={gift.id} type="button" className="chip" aria-pressed={state.revealed === gift.id}
                    aria-keyshortcuts={String(i + 1)} onClick={() => toggleGift(gift)}>
                    <GiftIcon />{state.revealed === gift.id ? 'Hide' : 'Reveal'} {gift.label.trim() || `gift ${i + 1}`}
                  </button>
                ))}
              </div>
            )}
            <div className="transport">
              <button type="button" className="tool" aria-keyshortcuts="w" onClick={() => studio?.gesture('wave')}>
                <WaveIcon /><span>Wave</span>
              </button>
              <button type="button" className="tool" aria-keyshortcuts="h" onClick={() => studio?.gesture('laugh')}>
                <LaughIcon /><span>Ho ho ho</span>
              </button>
              <button type="button" className={`record${busy ? ' on' : ''}`} aria-keyshortcuts="r Space"
                disabled={!state.canRecord || phase === 'finishing'} onClick={() => (busy ? void studio?.stop() : studio?.record())}>
                <i />
                <span>
                  {phase === 'finishing' ? 'Saving…' : phase === 'countdown' ? 'Cancel' : recording ? 'Stop'
                    : source === 'file' ? 'Create video' : 'Record'}
                </span>
              </button>
              <button type="button" className="tool" aria-keyshortcuts="c" onClick={() => studio?.calibrate()}
                title="Look straight ahead, then press to re-centre Santa's head">
                <TargetIcon /><span>Centre</span>
              </button>
              <button type="button" className="tool" aria-keyshortcuts="l" onClick={enterLive}>
                <LiveIcon /><span>Live</span>
              </button>
            </div>
            {source === 'file' && recording ? (
              <progress className="take" max={1} value={state.progress ?? undefined} aria-label="Video progress" />
            ) : null}
          </>
        )}
      </section>

      <Panel settings={settings} update={update} onPhoto={onPhoto} onRemoveGift={onRemoveGift} onClear={onClear}
        recording={busy} level={level} hasSource={!!source && source !== 'demo'}
        voiceFailed={state.voiceFailed} isFile={source === 'file'} />

      {result && (
        <ResultDialog result={result} name={settings.name} saved={state.saved} wasHidden={state.wasHidden}
          onSaved={() => studio?.markSaved()} onDiscard={() => studio?.discardResult()} />
      )}
    </div>
  );
}
