import { WHIM_LOGO_DATA_URI } from './logo.js';

export function createProgressHtml(): string {
  return `<!doctype html>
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
        gap: 22px;
      }
      .logo { display: block; width: 64px; height: 64px; object-fit: contain; }
      .bar { width: 60%; height: 8px; border-radius: 999px; background: #333; overflow: hidden; }
      .bar > div { width: 0%; height: 100%; background: #8ab4ff; transition: width 120ms linear; }
      .message { font-size: 15px; color: #c8c8c8; text-align: center; }
      .note { font-size: 12px; color: #888; }
    </style>
  </head>
  <body>
    <img class="logo" src="${WHIM_LOGO_DATA_URI}" alt="Whim" />
    <div class="bar"><div id="progress"></div></div>
    <div class="message" id="message">Preparing Whim.</div>
    <div class="note">Do not close or minimize this window.</div>
  </body>
</html>`;
}

export function createProgressUpdateScript(label: string, percent: number): string {
  const safeLabel = JSON.stringify(label);
  const safePercent = JSON.stringify(Math.max(0, Math.min(100, percent)));
  return `(() => {
    const bar = document.getElementById('progress');
    const message = document.getElementById('message');
    if (bar) bar.style.width = ${safePercent} + '%';
    if (message) message.textContent = ${safeLabel};
  })();`;
}
