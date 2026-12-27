import { VERSION } from '../version.js';

/**
 * The single source for both terminal help and WHIM.md.
 * Public help text is English, as required by the project specification.
 */
export const HELP_TEXT = `Whim ${VERSION}

Usage:
  whim --encode <startFrame> <endFrame> [options]
  whim --version
  whim --help
  whim --help-md

Options:
  -v,  --version                 Show version information
  -h,  --help                    Show this help
  -hm, --help-md                 Write the same help to WHIM.md in the current directory
  -e,  --encode <start> <end>    Encode an inclusive frame range
  -c,  --container-id <id>       Target container ID (default: mainContent)
  -fr, --frame-rate <number>     Frame rate (default: 30)
  -f,  --format <format>         mp4, png, webm, mov, alpha-png, alpha-webm, alpha-mov
  -q,  --quality <level>         Video quality: low, medium, high (default), xhigh
  -r,  --retina-mode <0|1>       0: CSS pixel size (default), 1: Retina display resolution
  -n,  --name <name>             Output name without extension (default: out)
      --force                    Continue after page-side errors
      --overwrite                Allow replacing existing output

Notes:
  - The current directory must contain index.html.
  - The start and end frames are both included.
  - The target container must exist and keep a stable rectangle during the job.
    Whim expands its capture view for containers larger than the display.
    Negative target coordinates are rejected instead of being clipped.
  - PNG sequences use the original frame numbers.
  - PNG output ignores audio with a warning.
  - --quality applies to video only (audio bitrate stays fixed). xhigh is
    near-maximum non-lossless quality. Supported for mp4, webm, mov (and
    alpha-webm); rejected for png, alpha-png, and alpha-mov.
  - --retina-mode 0 (default) forces a device scale factor of 1 so a 1920x1080
    container exports at 1920x1080 even on Retina displays. Use --retina-mode 1
    to capture at the display's native Retina resolution.
  - Audio is trimmed to the inclusive frame range for video output.
  - Existing output requires --overwrite; --force does not overwrite files.
  - alpha-png, alpha-webm, and alpha-mov are disabled in v0.1.0.

Page integration (for AI-generated index.html):
  Whim serves index.html in a same-origin iframe and injects its client.
  Define window.WhimContent; you normally do not need to write postMessage code.

  Optional hooks:
    setup(context)       context includes frameRate, startFrame, endFrame,
                         containerId, and sessionId. May return a Promise.
    getAudio()           Return { hasAudio: false }, or { hasAudio: true,
                         audio: { base64, format, mimeType? } }. May be async.

  Required hook:
    renderFrame(frame)   Draw the requested frame and resolve when rendering is
                         complete. May return a Promise. Whim waits for fonts,
                         images, and two animation frames before capturing.

  Minimal example (put this in index.html):
      <div id="mainContent" style="width:640px;height:360px">Frame 0</div>
      <script>
        window.WhimContent = {
          async renderFrame(frame) {
            document.getElementById('mainContent').textContent = 'Frame ' + frame;
          }
        };
      </script>

Raw postMessage protocol (version 1):
  The injected client handles this protocol for window.WhimContent. A custom
  bridge must use the same loopback origin and check event.source/event.origin.
  Every message has source, version, sessionId, requestId, type, and payload.
  Host requests use source="whim-host"; page responses use source="whim-page".
  Responses echo the request's sessionId and requestId. Only one request may be
  pending at a time, and each request times out after 60 seconds.

  Direction     Type      Payload / response
  host -> page  setup     {frameRate, startFrame, endFrame, containerId}
  page -> host  ready     {geometry}
  host -> page  audio     {}
  page -> host  audio     {hasAudio:false} or audio response above
  host -> page  render    {frame}
  page -> host  rendered  {frame, geometry?}
  page -> host  error     {stage, message, frame?, stack?, fatal?}

  Geometry contains x, y, width, height, viewportWidth, viewportHeight and
  optional scrollX, scrollY, devicePixelRatio. Width and height must be positive
  integers in v0.1.0. The target rectangle and device pixel ratio must remain
  stable; Whim may resize the iframe viewport to fit the capture view. Negative
  target x/y coordinates are not supported in v0.1.0.

  --force can ignore non-fatal page JavaScript errors during audio/render only.
  It never suppresses setup failures, fatal page errors, protocol errors,
  timeouts, transport failures, or I/O errors.
`;

export function renderHelpMarkdown(): string {
  return `# Whim\n\n\`\`\`text\n${HELP_TEXT}\`\`\`\n`;
}
