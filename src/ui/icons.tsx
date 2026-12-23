/** Small hand-drawn line icons. */
import type { ReactNode } from 'react';

const icon = (paths: ReactNode) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{paths}</svg>
);

export const CameraIcon = () => icon(<><rect x="3" y="7" width="13" height="11" rx="2.5" /><path d="m16 11 5-3v9l-5-3" /></>);
export const UploadIcon = () => icon(<><path d="M12 15V4m0 0L8 8m4-4 4 4" /><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></>);
export const WaveIcon = () => icon(<><path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V11m0-6.5a1.5 1.5 0 0 1 3 0V11m0-5a1.5 1.5 0 0 1 3 0v8c0 4-2.5 6.5-6 6.500-3 0-4-1.500-6.500-5.500a1.600 1.600 0 0 1 2.600-1.800L8 15" /></>);
export const LaughIcon = () => icon(<><circle cx="12" cy="12" r="9" /><path d="M7.500 13.500c1 2.500 2.600 3.500 4.500 3.500s3.500-1 4.500-3.500zM8 9.500l1.500-.8M16 9.500l-1.500-.8" /></>);
export const GiftIcon = () => icon(<><rect x="4" y="10" width="16" height="10" rx="1.500" /><path d="M3 7h18v3H3zM12 7v13M12 7C9 7 7.500 5.800 7.500 4.600S9 3 10 3.800 12 7 12 7Zm0 0c3 0 4.500-1.200 4.500-2.400S15 3 14 3.800 12 7 12 7Z" /></>);
export const TargetIcon = () => icon(<><circle cx="12" cy="12" r="6" /><path d="M12 2v5M12 17v5M2 12h5M17 12h5" /></>);
export const LiveIcon = () => icon(<path d="M4 9V5a1 1 0 0 1 1-1h4m6 0h4a1 1 0 0 1 1 1v4m0 6v4a1 1 0 0 1-1 1h-4m-6 0H5a1 1 0 0 1-1-1v-4" />);
export const PlayIcon = () => icon(<path d="M8 5.500v13l11-6.500z" />);
export const PauseIcon = () => icon(<path d="M9 5v14M15 5v14" />);
export const CloseIcon = () => icon(<path d="M6 6l12 12M18 6 6 18" />);
export const PhotoIcon = () => icon(<><rect x="3" y="5" width="18" height="14" rx="2.500" /><circle cx="9" cy="10" r="1.700" /><path d="m4 18 5-4.500 3.500 3 3-2.500 5 4" /></>);

/** Santa's hat, used as the wordmark. */
export const HatMark = () => (
  <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
    <path d="M5 23C7 12 13 5 20 6c4 .6 6 4 7 8l-4 1c-1-2-2-3-3-3l3 11z" fill="#a8324a" stroke="#1d2545" strokeWidth="1.8" strokeLinejoin="round" />
    <rect x="3.500" y="21.500" width="22" height="6.500" rx="3.200" fill="#fffaf0" stroke="#1d2545" strokeWidth="1.8" />
    <circle cx="26" cy="16" r="3.600" fill="#fffaf0" stroke="#1d2545" strokeWidth="1.8" />
  </svg>
);
