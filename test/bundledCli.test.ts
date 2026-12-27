import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeWithElectron } from '../src/cli/encode.js';
import {
  WHIM_BUNDLED_RUNTIME_ENV,
  WHIM_BUNDLED_RUNTIME_VALUE,
  WHIM_HELPER_ENV,
  WHIM_HELPER_VALUE,
} from '../src/shared/bundle.js';

vi.mock('node:child_process', () => ({ spawn: vi.fn() }));

const spawnMock = vi.mocked(spawn);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

function successfulChild() {
  const child = Object.assign(new EventEmitter(), {
    stdout: Object.assign(new EventEmitter(), { setEncoding: vi.fn() }),
    stderr: Object.assign(new EventEmitter(), { setEncoding: vi.fn() }),
    exitCode: null as number | null,
    signalCode: null as NodeJS.Signals | null,
    kill: vi.fn(),
  });
  queueMicrotask(() => {
    child.exitCode = 0;
    child.emit('close', 0, null);
  });
  return child;
}

describe('bundled CLI helper launch', () => {
  it('starts the packaged app in helper mode without Node mode', async () => {
    vi.stubEnv(WHIM_BUNDLED_RUNTIME_ENV, WHIM_BUNDLED_RUNTIME_VALUE);
    vi.stubEnv('ELECTRON_RUN_AS_NODE', '1');
    const child = successfulChild();
    spawnMock.mockReturnValue(child as unknown as ReturnType<typeof spawn>);

    await encodeWithElectron(
      {
        startFrame: 0,
        endFrame: 0,
        containerId: 'mainContent',
        frameRate: 30,
        format: 'png',
        retinaMode: false,
        name: 'out',
        force: false,
        overwrite: false,
      },
      { cwd: process.cwd(), stdout: { write() {} }, stderr: { write() {} } },
    );

    expect(spawnMock).toHaveBeenCalledOnce();
    const [binary, args, options] = spawnMock.mock.calls[0]!;
    expect(binary).toBe(process.execPath);
    expect(args).toEqual(['--force-device-scale-factor=1']);
    expect(options?.env?.[WHIM_HELPER_ENV]).toBe(WHIM_HELPER_VALUE);
    expect(options?.env?.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(options?.env?.WHIM_JOB_CONFIG).toBeTypeOf('string');
  });

  it('omits --force-device-scale-factor=1 when retinaMode is enabled', async () => {
    vi.stubEnv(WHIM_BUNDLED_RUNTIME_ENV, WHIM_BUNDLED_RUNTIME_VALUE);
    vi.stubEnv('ELECTRON_RUN_AS_NODE', '1');
    const child = successfulChild();
    spawnMock.mockReturnValue(child as unknown as ReturnType<typeof spawn>);

    await encodeWithElectron(
      {
        startFrame: 0,
        endFrame: 0,
        containerId: 'mainContent',
        frameRate: 30,
        format: 'png',
        retinaMode: true,
        name: 'out',
        force: false,
        overwrite: false,
      },
      { cwd: process.cwd(), stdout: { write() {} }, stderr: { write() {} } },
    );

    const [, args] = spawnMock.mock.calls[0]!;
    expect(args).toEqual([]);
  });
});
