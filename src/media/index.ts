export interface MediaSource {
  video: HTMLVideoElement;
  kind: 'camera' | 'file';
  /** Mic stream for a camera (null if there is no microphone); null for a file (audio is taken from the element). */
  stream: MediaStream | null;
  dispose(): void;
}

/** openCamera and openVideoFile reject with a MediaError whose message is safe to show the user. */
export { openCamera, openVideoFile } from './capture';
export { createVoiceChain } from './voice';
/** canRecord() is false when this browser cannot record a canvas. */
export { createRecorder, canRecord } from './recorder';
