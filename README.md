# Santa Video Studio

Make a free video of Santa greeting your child by name: https://harsha-nimmagadda.github.io/santa-video-studio/

Perform in front of a camera, or upload a video, and an animated 3D Santa copies your face, arms and fingers, and moves around the picture with you.
Everything runs in the browser; footage, names and photos stay on the device.

    pnpm install
    pnpm dev        # http://localhost:5173  (add ?demo to try it without a camera)
    pnpm test
    pnpm build      # static site in dist/

Browsers only allow camera access on localhost or HTTPS. Hardware acceleration (WebGL) must be on.

Structure and conventions: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
Tuning pages while `pnpm dev` runs: `/dev/tracking.html`, `/dev/santa.html`, `/dev/stage.html`, `/dev/media.html`.
