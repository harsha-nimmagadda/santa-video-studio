# Architecture

A static web app. Everything runs on the user's device: no backend, accounts or uploads.

    camera / uploaded file -> <video> -> Tracker -> PerformanceFrame -> Character \
                                   \                                    SceneDef  -> Stage canvas -> Recorder -> file
                                    -> audio -> VoiceChain -------------------------------------/

| Folder | Public entry | Responsibility |
|---|---|---|
| `src/core` | `types.ts` | Contracts and coordinate conventions |
| `src/tracking` | `index.ts`: `createTracker()`, `createDemoSource()` | MediaPipe face + pose to a smoothed `PerformanceFrame` |
| `src/characters/santa` | `index.ts`: `santa: CharacterDef` | Procedural 3D Santa rig |
| `src/scenes` | `index.ts`: `scenes: SceneDef[]` | Santa sets |
| `src/stage` | `index.ts`: `createStage()` | Renderer, camera, title, gift reveal |
| `src/media` | `index.ts`: `createVoiceChain()`, `createRecorder()`, `openCamera()`, `openVideoFile()` | Capture, voice effect, recording |
| `src/ui` | `App.tsx` | React interface and flow |

Rules: modules import `core/types` and other modules' `index.ts` only. No network requests
except the MediaPipe model files. Names, gifts, photos and footage never leave the browser.
