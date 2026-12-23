/**
 * MP4 (H.264 + AAC) first because WhatsApp and iMessage play it. Codecs are spelled out
 * so a browser cannot quietly put VP9/Opus in an MP4. H.264 level 4.0 covers 1080x1080.
 */
export function mimeCandidates(withAudio: boolean): string[] {
  const list = (container: string, video: string[], audio: string) =>
    video.map((v) => `video/${container};codecs=${v}${withAudio ? `,${audio}` : ''}`);
  return [
    ...list('mp4', ['avc1.42E028', 'avc1.4D0028', 'avc1.640028', 'avc1'], 'mp4a.40.2'),
    ...list('webm', ['vp9', 'vp8'], 'opus'),
    'video/webm',
    'video/mp4',
  ];
}

export function chooseMimeType(isSupported: (type: string) => boolean, withAudio: boolean): string | undefined {
  return mimeCandidates(withAudio).find(isSupported);
}

export function extensionFor(mimeType: string): 'mp4' | 'webm' {
  return mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';
}
