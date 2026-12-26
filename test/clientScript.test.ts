import { Script, runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { createHostHtml } from '../src/electron/hostHtml.js';
import { WHIM_CLIENT_SCRIPT } from '../src/electron/clientScript.js';

interface SentMessage {
  source: string;
  version: number;
  sessionId: string;
  requestId: string;
  type: string;
  payload: Record<string, unknown>;
}

function mountClient(hooks: Record<string, unknown>) {
  const listeners = new Map<string, Array<(event: Record<string, unknown>) => void>>();
  const sent: SentMessage[] = [];
  const origin = 'http://127.0.0.1:12345';
  const parent = {
    postMessage(message: SentMessage) {
      sent.push(message);
    },
  };
  const element = {
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 320, height: 180 }),
  };
  const windowObj = {
    parent,
    location: { origin },
    innerWidth: 640,
    innerHeight: 360,
    scrollX: 0,
    scrollY: 0,
    devicePixelRatio: 1,
    WhimContent: hooks,
    addEventListener(name: string, listener: (event: Record<string, unknown>) => void) {
      const list = listeners.get(name) ?? [];
      list.push(listener);
      listeners.set(name, list);
    },
  };
  const documentObj = {
    fonts: { ready: Promise.resolve() },
    images: [],
    getElementById: (id: string) => (id === 'mainContent' ? element : null),
  };
  runInNewContext(WHIM_CLIENT_SCRIPT, {
    window: windowObj,
    document: documentObj,
    requestAnimationFrame: (callback: () => void) => queueMicrotask(callback),
    Promise,
    Error,
    Number,
    Array,
    String,
    Boolean,
  });

  const emit = (name: string, event: Record<string, unknown>) => {
    for (const listener of listeners.get(name) ?? []) listener(event);
  };
  const dispatch = (type: string, requestId: string, payload: Record<string, unknown>) => {
    emit('message', {
      source: parent,
      origin,
      data: {
        source: 'whim-host',
        version: 1,
        sessionId: 'session-1',
        requestId,
        type,
        payload,
      },
    });
  };
  const flush = async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  };

  return { sent, emit, dispatch, flush };
}

describe('browser bridge scripts', () => {
  it('parses the Whim page client as JavaScript', () => {
    expect(() => new Script(WHIM_CLIENT_SCRIPT)).not.toThrow();
  });

  it('restricts host relay to the iframe and same origin', () => {
    const html = createHostHtml();
    expect(html).toContain('event.source !== iframe.contentWindow');
    expect(html).toContain('event.origin !== targetOrigin');
    expect(html).toContain("message.source !== 'whim-page'");
  });

  it('preserves multiple queued page errors before setup', async () => {
    const client = mountClient({});
    client.emit('error', { error: new Error('first load error') });
    client.emit('unhandledrejection', { reason: new Error('second load error') });
    client.dispatch('setup', 'req-1', {
      frameRate: 30,
      startFrame: 0,
      endFrame: 0,
      containerId: 'mainContent',
    });
    await client.flush();
    expect(client.sent).toHaveLength(1);
    expect(client.sent[0]).toMatchObject({ type: 'error', requestId: 'req-1' });
    expect(String(client.sent[0]!.payload.message)).toContain('first load error');
    expect(String(client.sent[0]!.payload.message)).toContain('second load error');
  });

  it('does not send rendered after an error was already reported for that request', async () => {
    let resolveRender!: () => void;
    const client = mountClient({
      renderFrame: () =>
        new Promise<void>((resolve) => {
          resolveRender = resolve;
        }),
    });
    client.dispatch('render', 'req-2', { frame: 0 });
    await client.flush();
    client.emit('error', { error: new Error('async render failure') });
    resolveRender();
    await client.flush();
    expect(client.sent).toHaveLength(1);
    expect(client.sent[0]).toMatchObject({ type: 'error', requestId: 'req-2' });
  });
});
