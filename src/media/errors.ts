/** An error whose message is safe to show the user. */
export class MediaError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'MediaError';
  }
}

export function cameraError(error: unknown): MediaError {
  const name = (error as { name?: string } | null)?.name;
  const message =
    name === 'NotAllowedError' || name === 'SecurityError'
      ? 'Camera access is blocked. Allow the camera and microphone in your browser settings, then try again.'
      : name === 'NotFoundError' || name === 'OverconstrainedError'
        ? 'No camera found. Plug one in, or upload a video instead.'
        : name === 'NotReadableError' || name === 'AbortError'
          ? 'Your camera is busy. Close other apps that use it, then try again.'
          : 'The camera could not be started. Please try again, or upload a video instead.';
  return new MediaError(message, { cause: error });
}
