/** Watch, save, share or redo the finished video. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Recording } from '../core/types';
import { fileName } from './settings';

interface Props {
  result: Recording;
  name: string;
  saved: boolean;
  wasHidden: boolean;
  onSaved(): void;
  onDiscard(): void;
}

export function ResultDialog({ result, name, saved, wasHidden, onSaved, onDiscard }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [shareError, setShareError] = useState(false);
  const filename = useMemo(() => fileName(name, result.extension), [result, name]);
  const file = useMemo(
    () => (typeof File === 'undefined' ? null : new File([result.blob], filename, { type: result.mimeType.split(';')[0] })),
    [result, filename],
  );
  const canShare = !!file && !!navigator.canShare?.({ files: [file] });

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  const share = async () => {
    setShareError(false);
    try {
      await navigator.share({ files: [file!], title: 'A message from Santa' });
      onSaved();
    } catch (error) {
      if ((error as Error).name !== 'AbortError') setShareError(true);
    }
  };

  const again = () => (saved ? onDiscard() : setConfirming(true));

  return (
    <dialog ref={dialog} className="result" aria-labelledby="result-title"
      onCancel={(e) => { e.preventDefault(); again(); }}>
      <h2 id="result-title">Santa's message is ready</h2>
      <video src={result.url} controls playsInline preload="metadata" />
      {(result.extension === 'webm' || wasHidden) && (
        <p className="note">
          {result.extension === 'webm' && 'This is a WebM file, which some phones may not play. '}
          {wasHidden && "The page was hidden while recording, so check the picture didn't freeze."}
        </p>
      )}
      {confirming ? (
        <div className="result-actions" role="alert">
          <p>You haven't saved this one. Throw it away?</p>
          <button type="button" className="btn danger" onClick={onDiscard}>Throw it away</button>
          <button type="button" className="btn" onClick={() => setConfirming(false)}>Keep it</button>
        </div>
      ) : (
        <div className="result-actions">
          <a className="btn primary" href={result.url} download={filename} onClick={onSaved}>Download</a>
          {canShare && <button type="button" className="btn" onClick={share}>Share</button>}
          <button type="button" className="btn" onClick={again}>Record again</button>
        </div>
      )}
      {shareError && <p className="note" role="alert">Sharing didn't work. Download it instead.</p>}
    </dialog>
  );
}
