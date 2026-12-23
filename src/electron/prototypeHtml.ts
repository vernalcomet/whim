import { WHIM_LOGO_DATA_URI } from './logo.js';

export const CAPTURE_PROTOTYPE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <style>
      html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #202020; }
      #mainContent {
        position: absolute;
        left: 40px;
        top: 30px;
        width: 640px;
        height: 360px;
        box-sizing: border-box;
        background: linear-gradient(135deg, #ff4d4d, #4d79ff 55%, #4dff88);
        color: white;
        font: 700 32px/1.2 sans-serif;
        display: grid;
        place-items: center;
      }
      #frameLabel { position: absolute; right: 20px; bottom: 16px; font-size: 18px; }
    </style>
  </head>
  <body>
    <div id="mainContent">Whim capture prototype<span id="frameLabel">frame 0</span></div>
    <script>
      let frame = 0;
      const label = document.getElementById('frameLabel');
      setInterval(() => {
        frame += 1;
        label.textContent = 'frame ' + frame;
        document.getElementById('mainContent').style.filter = 'hue-rotate(' + (frame * 7) + 'deg)';
      }, 100);
    </script>
  </body>
</html>`;

export const PROGRESS_PROTOTYPE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <style>
      html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; }
      body {
        box-sizing: border-box;
        background: #111111;
        color: #f5f5f5;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 24px;
      }
      .logo { display: block; width: 64px; height: 64px; object-fit: contain; }
      .bar { width: 60%; height: 8px; border-radius: 999px; background: #333; overflow: hidden; }
      .bar > div { width: 45%; height: 100%; background: #8ab4ff; }
      .message { font-size: 15px; color: #c8c8c8; text-align: center; }
    </style>
  </head>
  <body>
    <img class="logo" src="${WHIM_LOGO_DATA_URI}" alt="Whim" />
    <div class="bar"><div></div></div>
    <div class="message">Whim is exporting video.<br />Do not close or minimize this window.</div>
  </body>
</html>`;

export function asDataUrl(html: string): string {
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
