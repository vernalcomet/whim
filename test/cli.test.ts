import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CliUsageError, parseArgs } from '../src/cli/args.js';
import { runCli, type CliIo } from '../src/cli/index.js';
import { CliExitError } from '../src/cli/exit.js';

function memoryIo(cwd = process.cwd()): CliIo & { out: string; err: string } {
  const state = { out: '', err: '' };
  return {
    cwd,
    get out() {
      return state.out;
    },
    get err() {
      return state.err;
    },
    stdout: {
      write(text: string) {
        state.out += text;
      },
    },
    stderr: {
      write(text: string) {
        state.err += text;
      },
    },
  };
}

describe('parseArgs', () => {
  it('uses the documented defaults', () => {
    expect(parseArgs(['-e', '30', '60'])).toEqual({
      type: 'encode',
      options: {
        startFrame: 30,
        endFrame: 60,
        containerId: 'mainContent',
        frameRate: 30,
        format: 'mp4',
        retinaMode: false,
        name: 'out',
        force: false,
        overwrite: false,
      },
    });
  });

  it('accepts aliases and options before the encode command', () => {
    const parsed = parseArgs([
      '-c',
      'custom',
      '-fr',
      '29.97',
      '-f',
      'alpha-webm',
      '-q',
      'xhigh',
      '-r',
      '-n',
      'clip',
      '--force',
      '--overwrite',
      '-e',
      '0',
      '1',
    ]);
    expect(parsed).toMatchObject({
      type: 'encode',
      options: {
        containerId: 'custom',
        frameRate: 29.97,
        format: 'alpha-webm',
        quality: 'xhigh',
        retinaMode: true,
        name: 'clip',
        force: true,
        overwrite: true,
      },
    });
    expect(parseArgs(['-e', '0', '1', '--retina-mode'])).toMatchObject({
      type: 'encode',
      options: { retinaMode: true },
    });
  });

  it.each([
    ['-e', '5', '4'],
    ['-e', '-1', '2'],
    ['-e', '0'],
    ['-e', '0', '1', '-f', 'gif'],
    ['-e', '0', '1', '-n', 'out.mp4'],
    ['-e', '0', '1', '-fr', '0'],
    ['-e', '0', '1', '-f', 'png', '--format', 'mp4'],
    ['-e', '0', '1', '-c', 'a', '--container-id', 'b'],
    ['-e', '0', '1', '-q', 'low', '--quality', 'high'],
    ['-e', '0', '1', '-q', 'lossless'],
    ['-e', '0', '1', '-r', '--retina-mode'],
    ['-e', '0', '1', '-r', '0'],
    ['-e', '0', '1', '-r', '1'],
    ['-e', '0', '1', '--retina-mode=1'],
    ['-e', '0', '1', '-f', 'png', '-q', 'high'],
    ['-e', '0', '1', '-q', 'low', '-f', 'alpha-png'],
    ['-e', '0', '1', '-f', 'alpha-mov', '-q', 'xhigh'],
    ['--force', '--help'],
    ['-e', '0', '1', '--version'],
  ])('rejects invalid input: %s', (...args) => {
    expect(() => parseArgs(args)).toThrow(CliUsageError);
  });
});

describe('runCli', () => {
  it('prints help without starting an encoder', async () => {
    const io = memoryIo();
    await expect(runCli(['--help'], io)).resolves.toBe(0);
    expect(io.out).toContain('Usage:');
    expect(io.out).toContain('window.WhimContent');
    expect(io.out).toContain('renderFrame(frame)');
    expect(io.out).toContain('Raw postMessage protocol');
    expect(io.out).toContain('sessionId');
    expect(io.out).toContain('requestId');
    expect(io.err).toBe('');
  });

  it('writes WHIM.md from the same help source', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'whim-cli-'));
    try {
      const io = memoryIo(cwd);
      await expect(runCli(['--help-md'], io)).resolves.toBe(0);
      const markdown = await readFile(join(cwd, 'WHIM.md'), 'utf8');
      expect(markdown).toContain('whim --encode');
      expect(markdown).toContain('--overwrite');
      expect(markdown).toContain('window.WhimContent');
      expect(markdown).toContain('renderFrame(frame)');
      expect(markdown).toContain('Raw postMessage protocol');
      expect(markdown).toContain('sessionId');
      expect(markdown).toContain('requestId');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('does not overwrite an existing WHIM.md', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'whim-cli-'));
    try {
      await writeFile(join(cwd, 'WHIM.md'), 'keep me', 'utf8');
      const io = memoryIo(cwd);
      await expect(runCli(['--help-md'], io)).resolves.toBe(1);
      await expect(readFile(join(cwd, 'WHIM.md'), 'utf8')).resolves.toBe('keep me');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('preserves the interrupt exit code', async () => {
    const io = memoryIo();
    await expect(
      runCli(['-e', '0', '1'], io, {
        encode: async () => {
          throw new CliExitError(130);
        },
      }),
    ).resolves.toBe(130);
    expect(io.err).toBe('');
  });

  it('passes validated options to the encode executor', async () => {
    const io = memoryIo();
    let received: unknown;
    const exitCode = await runCli(['-e', '2', '3'], io, {
      encode: async (options) => {
        received = options;
      },
    });
    expect(exitCode).toBe(0);
    expect(received).toMatchObject({ startFrame: 2, endFrame: 3 });
  });
});
