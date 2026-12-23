/**
 * Browser-side Whim client. This file is served as plain JavaScript and is
 * injected into the target index.html by the local server.
 */
export const WHIM_CLIENT_SCRIPT = String.raw`
(() => {
  const VERSION = 1;
  const HOST_SOURCE = 'whim-host';
  const PAGE_SOURCE = 'whim-page';

  function send(target, request, type, payload) {
    target.postMessage({
      source: PAGE_SOURCE,
      version: VERSION,
      sessionId: request.sessionId,
      requestId: request.requestId,
      type,
      payload,
    }, window.location.origin);
  }

  function errorPayload(error, stage, frame) {
    return {
      stage,
      message: error && error.message ? error.message : String(error),
      stack: error && error.stack ? String(error.stack) : undefined,
      frame,
    };
  }

  function geometry(containerId) {
    const element = document.getElementById(containerId);
    if (!element) throw new Error('Container not found: ' + containerId);
    const rect = element.getBoundingClientRect();
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };
  }

  function nextPaint() {
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }

  async function handle(request) {
    const frame = request.payload && request.payload.frame;
    try {
      if (request.type === 'setup') {
        const hooks = window.WhimContent || {};
        if (typeof hooks.setup === 'function') {
          await hooks.setup({ ...request.payload, sessionId: request.sessionId });
        }
        if (document.fonts && document.fonts.ready) await document.fonts.ready;
        send(window.parent, request, 'ready', { geometry: geometry(request.payload.containerId) });
        return;
      }
      if (request.type === 'audio') {
        const hooks = window.WhimContent || {};
        const audio = typeof hooks.getAudio === 'function'
          ? await hooks.getAudio()
          : { hasAudio: false };
        send(window.parent, request, 'audio', audio);
        return;
      }
      if (request.type === 'render') {
        const hooks = window.WhimContent || {};
        if (typeof hooks.renderFrame !== 'function') {
          throw new Error('WhimContent.renderFrame is not implemented.');
        }
        await hooks.renderFrame(frame);
        if (document.fonts && document.fonts.ready) await document.fonts.ready;
        await nextPaint();
        send(window.parent, request, 'rendered', { frame });
        return;
      }
    } catch (error) {
      send(window.parent, request, 'error', errorPayload(error, request.type, frame));
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || event.origin !== window.location.origin) return;
    const request = event.data;
    if (!request || request.source !== HOST_SOURCE || request.version !== VERSION) return;
    if (typeof request.sessionId !== 'string' || typeof request.requestId !== 'string') return;
    void handle(request);
  });
})();
`;
