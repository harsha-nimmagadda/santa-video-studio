/** Reading aid shown over the stage, near the camera. Plain DOM: it can never end up in the video. */
import { useEffect, useRef } from 'react';
import { PauseIcon, PlayIcon, CloseIcon } from './icons';

interface Props {
  text: string;
  speed: number;
  size: number;
  scrolling: boolean;
  /** Changes when a new take starts, to rewind the script. */
  takeKey: number;
  onToggle(): void;
  onClose(): void;
}

export function Prompter({ text, speed, size, scrolling, takeKey, onToggle, onClose }: Props) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (box.current) box.current.scrollTop = 0;
  }, [takeKey, text]);

  useEffect(() => {
    if (!scrolling) return;
    let frame = 0;
    let last = performance.now();
    let position = box.current?.scrollTop ?? 0;
    const step = (now: number) => {
      const el = box.current;
      if (el) {
        // Follow the reader if they scrolled by hand.
        if (Math.abs(el.scrollTop - position) > 2) position = el.scrollTop;
        position += (Math.min(100, now - last) / 1000) * speed * size * 0.22;
        el.scrollTop = position;
        position = Math.min(position, el.scrollHeight - el.clientHeight);
      }
      last = now;
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [scrolling, speed, size]);

  return (
    <section className="prompter" aria-label="Script prompter (not in the video)">
      <div className="prompter-text" ref={box} style={{ fontSize: size }} tabIndex={0}>
        <p>{text || 'Your script is empty. Add some words under Script.'}</p>
      </div>
      <div className="prompter-buttons">
        <button type="button" onClick={onToggle} aria-label={scrolling ? 'Pause script scrolling' : 'Scroll the script'}>
          {scrolling ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button type="button" onClick={onClose} aria-label="Hide script"><CloseIcon /></button>
      </div>
    </section>
  );
}
