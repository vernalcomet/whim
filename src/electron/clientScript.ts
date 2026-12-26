/**
 * Browser-side Whim client. This file is served as plain JavaScript and is
 * injected into the target index.html by the local server.
 */
export const WHIM_CLIENT_SCRIPT = String.raw`
(() => {
  'use strict';
  const VERSION = 1;
  const HOST_SOURCE = 'whim-host';
  const PAGE_SOURCE = 'whim-page';
  const REQUEST_TYPES = ['setup', 'audio', 'render'];
  let active = null;
  let queuedErrors = [];
  let containerId = 'mainContent';
  let queue = Promise.resolve();

  function send(request, type, payload) {
    if (!window.parent) return;
    window.parent.postMessage({
      source: PAGE_SOURCE,
      version: VERSION,
      sessionId: request.sessionId,
      requestId: request.requestId,
      type,
      payload
    }, window.location.origin);
  }

  function errorPayload(error, stage, frame, fatal) {
    return {
      stage,
      message: error && error.message ? error.message : String(error),
      stack: error && error.stack ? String(error.stack) : undefined,
      frame,
      fatal: fatal === true || Boolean(error && error.whimFatal)
    };
  }

  function report(state, error, stage, fatal) {
    if (state.reported) return;
    state.reported = true;
    const frame = state.request.payload && state.request.payload.frame;
    send(state.request, 'error', errorPayload(error, stage, frame, fatal));
  }

  function globalError(error) {
    if (active) {
      report(active, error, 'page', false);
    } else {
      queuedErrors.push(error);
    }
  }

  window.addEventListener('error', (event) => {
    globalError(event.error || event.message || 'Page error');
  });
  window.addEventListener('unhandledrejection', (event) => {
    globalError(event.reason || 'Unhandled page rejection');
  });

  function fatalError(message) {
    const error = new Error(message);
    error.whimFatal = true;
    return error;
  }

  function geometry(id) {
    const element = document.getElementById(id);
    if (!element) throw fatalError('Container not found: ' + id);
    const rect = element.getBoundingClientRect();
    let frameRect = { x: 0, y: 0 };
    try {
      const frameElement = window.frameElement;
      if (frameElement) {
        const bounds = frameElement.getBoundingClientRect();
        frameRect = { x: bounds.x, y: bounds.y };
      }
    } catch (_) {
      // The host iframe is same-origin; if a page changes that, its geometry
      // cannot be made safe to capture and the main process will reject it.
    }
    const result = {
      x: rect.x + frameRect.x,
      y: rect.y + frameRect.y,
      width: rect.width,
      height: rect.height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      devicePixelRatio: window.devicePixelRatio || 1
    };
    if (![result.x, result.y, result.width, result.height, result.viewportWidth, result.viewportHeight].every((value) => Number.isFinite(value))) {
      throw fatalError('Container geometry is not finite.');
    }
    if (result.width <= 0 || result.height <= 0 || result.viewportWidth <= 0 || result.viewportHeight <= 0) {
      throw fatalError('Container or viewport has zero size.');
    }
    return result;
  }

  function nextPaint() {
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }

  function waitForFonts() {
    return document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
  }

  function waitForImages() {
    const images = Array.from(document.images).filter((image) => !image.complete);
    return Promise.all(images.map((image) => new Promise((resolve) => {
      image.addEventListener('load', resolve, { once: true });
      image.addEventListener('error', resolve, { once: true });
    })));
  }

  function combineQueuedErrors(errors) {
    if (errors.length === 1) return errors[0];
    const messages = errors.map((error) =>
      error && error.message ? error.message : String(error)
    );
    const combined = new Error(messages.join('\n'));
    const firstWithStack = errors.find((error) => error && error.stack);
    if (firstWithStack) combined.stack = firstWithStack.stack;
    return combined;
  }

  async function handle(request) {
    const state = { request, reported: false };
    active = state;
    try {
      if (queuedErrors.length > 0) {
        const errors = queuedErrors;
        queuedErrors = [];
        report(state, combineQueuedErrors(errors), 'page', false);
        return;
      }
      if (request.type === 'setup') {
        containerId = request.payload.containerId;
        const hooks = window.WhimContent || {};
        if (typeof hooks.setup === 'function') {
          await hooks.setup({ ...request.payload, sessionId: request.sessionId });
        }
        await waitForFonts();
        await waitForImages();
        await nextPaint();
        if (!state.reported) send(request, 'ready', { geometry: geometry(containerId) });
        return;
      }
      if (request.type === 'audio') {
        const hooks = window.WhimContent || {};
        const audio = typeof hooks.getAudio === 'function'
          ? await hooks.getAudio()
          : { hasAudio: false };
        if (!state.reported) send(request, 'audio', audio);
        return;
      }
      if (request.type === 'render') {
        const frame = request.payload.frame;
        if (!Number.isSafeInteger(frame) || frame < 0) {
          throw fatalError('Render request has an invalid frame number.');
        }
        const hooks = window.WhimContent || {};
        if (typeof hooks.renderFrame !== 'function') {
          throw fatalError('WhimContent.renderFrame is not implemented.');
        }
        await hooks.renderFrame(frame);
        await waitForFonts();
        await waitForImages();
        await nextPaint();
        if (!state.reported) send(request, 'rendered', { frame, geometry: geometry(containerId) });
        return;
      }
      throw fatalError('Unknown Whim request type.');
    } catch (error) {
      report(state, error, request.type, false);
    } finally {
      if (active === state) active = null;
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || event.origin !== window.location.origin) return;
    const request = event.data;
    if (!request || request.source !== HOST_SOURCE || request.version !== VERSION) return;
    if (typeof request.sessionId !== 'string' || typeof request.requestId !== 'string') return;
    if (!REQUEST_TYPES.includes(request.type) || !request.payload || typeof request.payload !== 'object') return;
    queue = queue.then(() => handle(request)).catch((error) => {
      queuedErrors.push(error);
    });
  });
})();
`;
