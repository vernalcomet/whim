import { describe, expect, it } from 'vitest';
import { RequestCoordinator, WhimPageError, WhimProtocolError, WhimTimeoutError } from '../src/electron/request.js';
import { PAGE_SOURCE, PROTOCOL_VERSION } from '../src/shared/protocol.js';

function pageMessage(coordinator: RequestCoordinator, request: { message: { requestId: string } }, type: string, payload: unknown) {
  return {
    source: PAGE_SOURCE,
    version: PROTOCOL_VERSION,
    sessionId: coordinator.sessionId,
    requestId: request.message.requestId,
    type,
    payload,
  };
}

describe('RequestCoordinator', () => {
  it('matches a response by session and request ID', async () => {
    const coordinator = new RequestCoordinator('session');
    const request = coordinator.request<{ ok: boolean }>('setup', {});
    expect(coordinator.handleMessage(pageMessage(coordinator, request, 'ready', { ok: true }))).toBe(true);
    await expect(request.response).resolves.toEqual({ ok: true });
    expect(coordinator.pendingCount).toBe(0);
  });

  it('ignores messages from another session', async () => {
    const coordinator = new RequestCoordinator('session');
    const request = coordinator.request('setup', {});
    const message = pageMessage(coordinator, request, 'ready', {});
    expect(coordinator.handleMessage({ ...message, sessionId: 'other' })).toBe(false);
    coordinator.cancel();
    await expect(request.response).rejects.toThrow('cancelled');
  });

  it('rejects a mismatched response type', async () => {
    const coordinator = new RequestCoordinator('session');
    const request = coordinator.request('render', { frame: 1 });
    coordinator.handleMessage(pageMessage(coordinator, request, 'ready', {}));
    await expect(request.response).rejects.toBeInstanceOf(WhimProtocolError);
  });

  it('surfaces page errors', async () => {
    const coordinator = new RequestCoordinator('session');
    const request = coordinator.request('render', { frame: 1 });
    coordinator.handleMessage(pageMessage(coordinator, request, 'error', { stage: 'render', message: 'bad frame', frame: 1 }));
    await expect(request.response).rejects.toMatchObject({
      name: 'WhimPageError',
      message: 'bad frame',
      stage: 'render',
      frame: 1,
    });
    await expect(request.response).rejects.toBeInstanceOf(WhimPageError);
  });

  it('allows only one outstanding request', async () => {
    const coordinator = new RequestCoordinator('session');
    const pending = coordinator.request('setup', {});
    expect(() => coordinator.request('audio', {})).toThrow('Only one Whim request');
    coordinator.cancel();
    await expect(pending.response).rejects.toThrow('cancelled');
  });

  it('times out and cancels pending requests', async () => {
    const coordinator = new RequestCoordinator('session');
    const request = coordinator.request('audio', {}, 5);
    await expect(request.response).rejects.toBeInstanceOf(WhimTimeoutError);
    const second = coordinator.request('render', { frame: 2 });
    coordinator.cancel();
    await expect(second.response).rejects.toThrow('cancelled');
  });
});
