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
- SIGINT, SIGTERM, and window-close cancellation propagate to active media commands and clean up staging files
- alpha formats stay disabled until real macOS alpha capture is verified
- unit and integration tests for these foundations

The Node CLI now launches the Electron helper, which connects the local server, page bridge, capture session, managed FFmpeg build, verification, and atomic output job. For AI-generated pages, `whim --help` and `whim --help-md` include the `window.WhimContent` hooks, a minimal `index.html` example, and the version 1 `postMessage` protocol. A window-layout prototype is also available:

```sh
npm run prototype
```

The prototype places an animated capture view below an opaque progress view in one native `BaseWindow`, then captures only the lower `WebContents`. It writes `whim-window-prototype.png` to the system temporary directory. On the current macOS/Electron prototype, the captured image excludes the progress UI; a 640×360 capture rectangle at device pixel ratio 2 produced a 1280×720 PNG. The job validates either CSS-sized or device-sized captures and never resizes them implicitly.

The encoder uses the full display rather than the work area and expands its capture view when a container is larger than the display. This preserves Retina dimensions and full-screen content without cropping. Negative target coordinates are rejected rather than silently clipped. On macOS 27, Whim disables only Chromium's Metal shader cache to avoid a GPU-helper sandbox-extension warning; the renderer sandbox and hardware acceleration remain enabled.

The FFmpeg source manager resolves binaries only from Whim's managed official-source build directory. It downloads the official release archive and signing key, verifies the signature with OpenPGP.js (no `gpg` executable is required), and builds `ffmpeg` and `ffprobe`. Homebrew's x264, libvpx, Opus, and nasm development tools are added only to the build environment; no Homebrew or system `ffmpeg`/`ffprobe` executable is used as a fallback. The official-source build and macOS E2E exports of PNG, MP4, WebM, and MOV (including trimmed audio) have passed on this machine.

Alpha capture was also tested with `npm run prototype:alpha`. The transparent-window prototype produced an RGB PNG without an alpha channel, so alpha formats remain disabled rather than silently discarding transparency.

The development `.app` entry point is available as `npm run app`. It does not start an encode. If no user-level `whim` command exists, it shows an English Add to PATH / Cancel dialog; approval creates a user-level launcher and updates the detected shell profile with a backup, while cancellation makes no changes. Existing `whim` commands are never overwritten.

## Standalone app

Build the distributable app with:

```sh
npm run package:app
```

This creates `build/Whim.app` containing the Electron runtime, compiled CLI and encode helper, preload bridge, production dependencies, and Whim-managed FFmpeg 9.1 / ffprobe with their non-system shared libraries under `Contents/Resources/ffmpeg-media/9.1`. Packaging uses the official FFmpeg source manager; it does not use a Homebrew, system, or third-party FFmpeg executable as a fallback. A new source build downloads and verifies the official archive and signature before compiling.

The Icon Composer source is stored at `assets/whim_icon.icon`. Packaging uses Xcode's `actool` to embed the macOS 26+ icon in `Contents/Resources/Assets.car` and generate the legacy `whim_icon.icns` fallback. `CFBundleIconFile` and `CFBundleIconName` are set to `whim_icon`. Packaging therefore requires Xcode 26 or later with Icon Composer support.

The generated app can be moved as a single bundle. Its PATH launcher invokes the bundled Electron executable in Node mode for the CLI, and encoding starts that same executable in helper mode. At runtime Whim does not need an external Node, Electron, or FFmpeg installation and does not download, build, or search `PATH` for media tools. Missing or broken bundled media is an error, not a reason to use another FFmpeg.

Packaging checks the bundled binaries and rejects app-bundle symlinks that point outside the app. It ad-hoc signs the development package by default. Set `WHIM_CODESIGN_IDENTITY` to use a distribution signing identity; distribution signing and notarization remain separate release steps.

A relocated-app smoke test also passed with an empty home directory and a restricted `PATH`, including PNG capture, bundled FFmpeg encoding, verification, and atomic output finalization.

Interrupt handling uses the same cancellation signal for page requests, FFmpeg/ffprobe, and managed source-build commands. Timed SIGINT smoke tests during capture and during FFmpeg encoding exited with status 130 and left no final output or staging directory.

## Development

```sh
npm install
npm run build
npm test
```

The design specification is stored outside this Git repository at:

`/Users/vernalcomet/Obsidian/Whim/v0.1.0/設計仕様.md`
