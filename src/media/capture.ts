import { cameraError, MediaError } from './errors';
import type { MediaSource } from './index';

const VIDEO: MediaTrackConstraints = {
  facingMode: 'user',
  width: { ideal: 640 },
  height: { ideal: 480 },
  frameRate: { ideal: 30 },
};
const AUDIO: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

function createVideo(): HTMLVideoElement {
  const video = document.createElement('video');
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  return video;
}

async function getStream(): Promise<MediaStream> {
  const devices = navigator.mediaDevices;
  if (!window.isSecureContext || !devices?.getUserMedia) {
    throw new MediaError('The camera only works on a secure (https) page. You can upload a video instead.');
  }
  try {
    return await devices.getUserMedia({ video: VIDEO, audio: AUDIO });
  } catch (error) {
    // A missing or busy microphone should not stop the show.
    const name = (error as Error).name;
    if (name === 'NotAllowedError' || name === 'SecurityError') throw cameraError(error);
    try {
      return await devices.getUserMedia({ video: VIDEO });
    } catch (videoError) {
      throw cameraError(videoError);
    }
  }
}

export async function openCamera(): Promise<MediaSource> {
  const stream = await getStream();
  const video = createVideo();
  video.muted = true;
  video.defaultMuted = true;
  video.autoplay = true;
  video.srcObject = stream;
  const dispose = () => {
    stream.getTracks().forEach((track) => track.stop());
    video.pause();
    video.srcObject = null;
  };
  try {
    await video.play();
  } catch (error) {
    dispose();
    throw cameraError(error);
  }
  const audio = stream.getAudioTracks();
  return { video, kind: 'camera', stream: audio.length ? new MediaStream(audio) : null, dispose };
}

const UNSUPPORTED =
  'This browser cannot play that video. Try an MP4 (H.264) file. On iPhone, choose "Most Compatible" under Settings > Camera > Formats.';

// Phone videos often carry rotation metadata. Browsers apply it, so videoWidth,
// videoHeight and drawImage() already give the upright picture.
export function openVideoFile(file: File): Promise<MediaSource> {
  const url = URL.createObjectURL(file);
  const video = createVideo();
  video.preload = 'auto';
  const dispose = () => {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  };
  return new Promise((resolve, reject) => {
    const finish = (ok: boolean, message = UNSUPPORTED) => {
      clearTimeout(timer);
      video.onloadedmetadata = video.onerror = null;
      if (ok) {
        video.pause();
        resolve({ video, kind: 'file', stream: null, dispose });
      } else {
        dispose();
        reject(new MediaError(message));
      }
    };
    const timer = setTimeout(() => finish(false, 'That video took too long to open. Please try another one.'), 20000);
    // Zero width means no decodable picture (e.g. HEVC where only the audio is supported).
    video.onloadedmetadata = () => finish(video.videoWidth > 0);
    video.onerror = () => finish(false);
    video.src = url;
    video.load();
  });
}
