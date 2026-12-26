import { describe, expect, it, vi } from 'vitest';
import type { WebContents } from 'electron';

const electronMocks = vi.hoisted(() => ({
  whenReady: vi.fn(() => new Promise<void>(() => {})),
  exit: vi.fn(),
  appendSwitch: vi.fn(),
}));

vi.mock('electron', () => ({
  app: {
    whenReady: electronMocks.whenReady,
    exit: electronMocks.exit,
    commandLine: { appendSwitch: electronMocks.appendSwitch },
    isPackaged: false,
  },
  BaseWindow: vi.fn(),
  screen: { getPrimaryDisplay: vi.fn() },
  WebContentsView: vi.fn(),
}));

import { preventExternalNavigation, progressLabel } from '../src/electron/main.js';

describe('electron main helpers', () => {
  it('computes capture progress labels and percentages', () => {
    expect(progressLabel({ stage: 'capture', current: 0, total: 10 })).toEqual({
      label: 'Capturing frames.',
      percent: 15,
    });
    expect(progressLabel({ stage: 'capture', current: 5, total: 10 })).toEqual({
      label: 'Captured 5 of 10 frames.',
      percent: 50,
    });
    expect(progressLabel({ stage: 'capture', current: 10, total: 10 })).toEqual({
      label: 'Captured 10 of 10 frames.',
      percent: 85,
    });
  });

  it('denies all navigation when allowedOrigin is undefined', () => {
    const handlers = new Map<string, (...args: unknown[]) => void>();
    const contents = {
      setWindowOpenHandler: vi.fn(),
      on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
        handlers.set(event, listener);
      }),
    } as unknown as WebContents;

    preventExternalNavigation(contents, undefined, vi.fn());
    const navigateEvent = { preventDefault: vi.fn() };
    handlers.get('will-navigate')?.(navigateEvent, 'http://127.0.0.1:8080/');
    expect(navigateEvent.preventDefault).toHaveBeenCalledOnce();

    const redirectEvent = { preventDefault: vi.fn() };
    handlers.get('will-redirect')?.(redirectEvent, 'https://example.com/');
    expect(redirectEvent.preventDefault).toHaveBeenCalledOnce();
  });

  it('allows only same-origin navigation when allowedOrigin is set', () => {
    const handlers = new Map<string, (...args: unknown[]) => void>();
    const contents = {
      setWindowOpenHandler: vi.fn(),
      on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
        handlers.set(event, listener);
      }),
    } as unknown as WebContents;

    preventExternalNavigation(contents, 'http://127.0.0.1:8080', vi.fn());
    const sameOrigin = { preventDefault: vi.fn() };
    handlers.get('will-navigate')?.(sameOrigin, 'http://127.0.0.1:8080/index.html');
    expect(sameOrigin.preventDefault).not.toHaveBeenCalled();

    const crossOrigin = { preventDefault: vi.fn() };
    handlers.get('will-navigate')?.(crossOrigin, 'http://127.0.0.1:8081/index.html');
    expect(crossOrigin.preventDefault).toHaveBeenCalledOnce();
  });
});
