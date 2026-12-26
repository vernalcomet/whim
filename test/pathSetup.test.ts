import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runAppSetup } from '../src/app/run.js';
import { profilePathForShell, setupWhimPath } from '../src/app/pathSetup.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function fixture() {
  const homeDir = await mkdtemp(join(tmpdir(), 'whim-path-'));
  cleanups.push(() => rm(homeDir, { recursive: true, force: true }));
  const cliPath = join(homeDir, 'cli.js');
  await writeFile(cliPath, '#!/usr/bin/env node\n');
  return { homeDir, cliPath };
}

describe('user PATH setup', () => {
  it('creates a launcher and updates zsh without duplicating setup', async () => {
    const { homeDir, cliPath } = await fixture();
    const result = await setupWhimPath({ homeDir, cliPath, shell: '/bin/zsh' });
    expect(result.changed).toBe(true);
    const profile = await readFile(join(homeDir, '.zshrc'), 'utf8');
    expect(profile).toContain('export PATH="$HOME/.local/bin:$PATH"');
    const launcher = await readFile(result.commandPath, 'utf8');
    expect(launcher).toContain(cliPath);
    const second = await setupWhimPath({ homeDir, cliPath, shell: '/bin/zsh' });
    expect(second.reason).toBe('already-exists');
    await expect(readFile(join(homeDir, '.zshrc'), 'utf8')).resolves.toBe(profile);
  });

  it('creates a bundled launcher without requiring system Node', async () => {
    const { homeDir, cliPath } = await fixture();
    const runtimePath = join(homeDir, 'Whim.app', 'Contents', 'MacOS', 'Whim');
    await mkdir(dirname(runtimePath), { recursive: true });
    await writeFile(runtimePath, 'runtime', { mode: 0o755 });
    const result = await setupWhimPath({ homeDir, cliPath, runtimePath, shell: '/bin/zsh' });
    const launcher = await readFile(result.commandPath, 'utf8');
    expect(launcher).toContain('WHIM_BUNDLED_RUNTIME=1');
    expect(launcher).toContain('ELECTRON_RUN_AS_NODE=1');
    expect(launcher).toContain(runtimePath);
    expect(launcher).toContain(cliPath);
    expect(launcher).not.toContain('/usr/bin/env node');
  });

  it('backs up an existing profile and preserves its contents', async () => {
    const { homeDir, cliPath } = await fixture();
    const profilePath = join(homeDir, '.zshrc');
    await writeFile(profilePath, 'export EDITOR=vim');
    const result = await setupWhimPath({ homeDir, cliPath, shell: '/bin/zsh' });
    expect(result.backupPath).toBeDefined();
    await expect(readFile(result.backupPath!, 'utf8')).resolves.toBe('export EDITOR=vim');
    const profile = await readFile(profilePath, 'utf8');
    expect(profile).toContain('export EDITOR=vim');
    expect(profile).toContain('.local/bin');
  });

  it('never overwrites an existing whim command', async () => {
    const { homeDir, cliPath } = await fixture();
    const commandPath = join(homeDir, '.local', 'bin', 'whim');
    await mkdir(join(homeDir, '.local', 'bin'), { recursive: true });
    await writeFile(commandPath, 'keep me');
    const result = await setupWhimPath({ homeDir, cliPath });
    expect(result.reason).toBe('already-exists');
    await expect(readFile(commandPath, 'utf8')).resolves.toBe('keep me');
  });

  it('selects shell-specific profiles', () => {
    expect(profilePathForShell('/home/test', '/bin/bash')).toBe('/home/test/.bash_profile');
    expect(profilePathForShell('/home/test', '/opt/homebrew/bin/fish')).toBe(
      '/home/test/.config/fish/config.fish',
    );
  });

  it('ignores commented PATH lines and checks custom binDir accurately', async () => {
    const { homeDir, cliPath } = await fixture();
    const profilePath = join(homeDir, '.zshrc');
    await writeFile(profilePath, '# export PATH="$HOME/.local/bin:$PATH"\n');
    const first = await setupWhimPath({ homeDir, cliPath, shell: '/bin/zsh' });
    expect(first.changed).toBe(true);
    const afterDefault = await readFile(profilePath, 'utf8');
    expect(afterDefault).toContain('\nexport PATH="$HOME/.local/bin:$PATH"\n');

    const customBin = join(homeDir, 'custom-bin');
    const second = await setupWhimPath({
      homeDir,
      cliPath,
      binDir: customBin,
      shell: '/bin/zsh',
    });
    expect(second.changed).toBe(true);
    const afterCustom = await readFile(profilePath, 'utf8');
    expect(afterCustom).toContain(customBin);
  });
});

describe('.app setup flow', () => {
  it('does not call setup after cancellation', async () => {
    const { homeDir, cliPath } = await fixture();
    let called = false;
    const outcome = await runAppSetup({
      homeDir,
      cliPath,
      showAddToPath: async () => false,
      setup: async () => {
        called = true;
        throw new Error('must not run');
      },
    });
    expect(outcome).toBe('cancelled');
    expect(called).toBe(false);
  });

  it('skips the dialog when a whim command already exists', async () => {
    const { homeDir, cliPath } = await fixture();
    const outcome = await runAppSetup({
      homeDir,
      cliPath,
      commandPresent: async () => true,
      showAddToPath: async () => {
        throw new Error('dialog must not open');
      },
    });
    expect(outcome).toBe('already-configured');
  });
});
