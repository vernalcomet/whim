import { describe, expect, it, vi } from 'vitest';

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
  },
  dialog: { showMessageBox: vi.fn() },
}));

vi.mock('../src/app/run.js', () => ({
  defaultCliPath: vi.fn(() => '/tmp/whim-cli.js'),
  runAppSetup: vi.fn(),
}));

describe('app entry point', () => {
  it('does not block module evaluation while waiting for Electron readiness', async () => {
    await import('../src/app/main.js');
    expect(electronMocks.appendSwitch).toHaveBeenCalledWith('disable-metal-shader-cache');
    expect(electronMocks.whenReady).toHaveBeenCalledOnce();
    expect(electronMocks.exit).not.toHaveBeenCalled();
  });
});
