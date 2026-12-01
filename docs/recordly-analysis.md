# Recordly, as a product reference

Recordly 2.0.0-beta.1 (https://github.com/webadderallorg/Recordly) is AGPL-3.0. Screentrics does not copy its source, assets, or brand. This note is the product map used while building the native recorder.

## What it is

Electron + Vite + TypeScript. Capture, cursor monitoring, and GPU export sit in native helpers. The UI is a compact capture pill plus a full video editor. Accounts, billing, and hosted sharing are part of Recordly and are out of scope here.

## Feature inventory that matters

- Source picker with live screen and window previews.
- Countdown, then record, pause, resume, stop.
- Microphone, system audio, and webcam overlays.
- Cursor samples, smoothing, click rings, and highlights.
- Manual zoom regions and automatic zoom from pointer activity.
- Wallpapers, padding, corner radius, and shadow around the recording.
- Timeline trim, split, and clip timing.
- Annotations and captions.
- MP4 and GIF export.
- Project files that reopen the edit.

## Interaction pattern worth keeping

The recording control is a small bar, not a dashboard. Choosing a source is a popover of live thumbnails. Recording state is the bar itself: timer, pause, stop. The editor is a preview, a time ruler, and a few properties, and the preview matches the export.

## What Screentrics does instead

The desktop UI is AnomalyCo Rune (`d751f07106eac47bdd4e33756dee71e1f593c9e2`), not Electron. Recording writes JPEG frames and pointer samples on a background thread. Playback composites those frames in the UI because Rune's video player is real only on macOS. Export is GIF and MJPEG AVI. H.264 MP4, microphone, system audio, and webcam are not implemented.
