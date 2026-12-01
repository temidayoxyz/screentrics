# Platform support

Development and verification are on Windows.

| Capability | Windows | macOS | Linux |
| --- | --- | --- | --- |
| Rune window | Used | Rune supports it; not retested here | Rune supports it; not retested here |
| Display and window capture | xcap | xcap is wired; not retested here | xcap is wired; Wayland is limited |
| Pointer position during capture | `GetCursorPos`, relative to the display or window | Not collected | Not collected |
| Microphone and system audio | Not implemented | Not implemented | Not implemented |
| Webcam | Not implemented | Not implemented | Not implemented |
| Preview | JPEG frames drawn with Rune pixels | Rune video exists on macOS; this app still uses frames | Frames |
| Export | GIF, MJPEG AVI | Same code; not retested | Same code; not retested |
| H.264 MP4 | Not available; ffmpeg is not linked | Not available | Not available |

The Screentrics window is not hidden from the capture. A primary-display recording includes it.

Still screenshots stay in the existing library. Recordings are separate projects under the app data `projects` directory.
