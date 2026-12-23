import { describe, expect, it, vi } from 'vitest';

const electronMocks = vi.hoisted(() => ({
  appendSwitch: vi.fn(),
}));

vi.mock('electron', () => ({
  app: {
    commandLine: { appendSwitch: electronMocks.appendSwitch },
  },
}));

import { configureElectronRuntime } from '../src/electron/runtime.js';

describe('Electron runtime configuration', () => {
  it('disables only the Metal shader cache before startup', () => {
    configureElectronRuntime();
    configureElectronRuntime();
    expect(electronMocks.appendSwitch).toHaveBeenCalledOnce();
    expect(electronMocks.appendSwitch).toHaveBeenCalledWith('disable-metal-shader-cache');
  });
});
