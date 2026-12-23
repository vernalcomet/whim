# Whim

Whim is a macOS-oriented, web-based video encoder CLI under development.

## Current increment

This first implementation increment provides the TypeScript project skeleton and the CLI foundation:

- argument parsing and validation
- `--help`, `--version`, and `--help-md`
- page protocol types, request correlation, timeouts, and page-error handling
- loopback-only static server with MIME, Range requests, and path traversal protection
- capture-session frame synchronization, geometry-change detection, capture timeouts, and original-frame PNG naming
- fatal versus forceable page errors, with `--force` never suppressing transport or I/O failures
- audio base64 validation, temporary storage, and inclusive frame-range timing
- Electron preload, same-origin iframe relay, and injectable page-side Whim client
- output layout planning, original-frame PNG names, and overwrite checks
- FFmpeg video command construction for black compositing, alpha codecs, and audio trimming
- private staging directories and atomic output replacement with rollback protection
- managed `ffprobe` integration and PNG header validation
- capture/audio/encode/verify/finalize job orchestration with atomic outputs
- alpha formats stay disabled until real macOS alpha capture is verified
- unit and integration tests for these foundations

The Electron helper and CLI launcher are not connected to the job orchestration yet. A window-layout prototype is available:

```sh
npm run prototype
```

The prototype places an animated capture view below an opaque progress view in one native `BaseWindow`, then captures only the lower `WebContents`. It writes `whim-window-prototype.png` to the system temporary directory. On the current macOS/Electron prototype, the captured image excludes the progress UI; a 640×360 capture rectangle at device pixel ratio 2 produced a 1280×720 PNG. The job validates either CSS-sized or device-sized captures and never resizes them implicitly.

The FFmpeg source manager resolves binaries only from Whim's managed official-source build directory. It downloads the official release archive and signing key, verifies the signature, and builds `ffmpeg` and `ffprobe`. Required development libraries such as libx264, libvpx, and libopus must be available; build failures never fall back to Homebrew or system FFmpeg.

## Development

```sh
npm install
npm run build
npm test
```

The design specification is stored outside this Git repository at:

`/Users/vernalcomet/Obsidian/Whim/v0.1.0/設計仕様.md`
