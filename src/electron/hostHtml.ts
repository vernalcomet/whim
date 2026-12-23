export function createHostHtml(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <style>
      html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }
      #content { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
    </style>
  </head>
  <body>
    <iframe id="content" src="/index.html"></iframe>
    <script>
      (() => {
        const iframe = document.getElementById('content');
        const bridge = window.__whimBridge;
        if (!bridge) throw new Error('Whim preload bridge is unavailable.');
        const targetOrigin = window.location.origin;

        window.addEventListener('message', (event) => {
          if (event.source !== iframe.contentWindow || event.origin !== targetOrigin) return;
          const message = event.data;
          if (!message || message.source !== 'whim-page') return;
          bridge.sendResponse(message);
        });

        bridge.onCommand((message) => {
          if (!iframe.contentWindow) return;
          iframe.contentWindow.postMessage(message, targetOrigin);
        });

        let notified = false;
        const notifyReady = () => {
          if (notified) return;
          notified = true;
          bridge.hostReady();
        };
        iframe.addEventListener('load', notifyReady, { once: true });
        if (iframe.contentDocument && iframe.contentDocument.readyState === 'complete') {
          queueMicrotask(notifyReady);
        }
      })();
    </script>
  </body>
</html>`;
}
