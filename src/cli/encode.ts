import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  WHIM_HELPER_ENV,
  WHIM_HELPER_VALUE,
  isBundledRuntimeEnv,
} from '../shared/bundle.js';
import { serializeJobConfig } from '../shared/job.js';
import { DEFAULT_RETINA_MODE, type EncodeOptions } from './args.js';
import type { CliIo } from './index.js';
import { CliExitError } from './exit.js';

function electronBinary(): string {
  if (isBundledRuntimeEnv()) {
    // A packaged launcher starts this file through Electron's Node mode, so
    // process.execPath is the app's own Electron executable.
    if (process.execPath && existsSync(process.execPath)) return process.execPath;
    throw new Error('The bundled Electron executable could not be resolved.');
  }
  const require = createRequire(import.meta.url);
  const binary: unknown = require('electron');
  if (typeof binary !== 'string' || binary.length === 0) {
    throw new Error('The Electron executable could not be resolved.');
  }
  return binary;
}

function helperPath(): string {
  const compiled = fileURLToPath(new URL('../electron/main.js', import.meta.url));
  if (existsSync(compiled)) return compiled;
  // tsx runs from src/cli; use the compiled helper after npm run build.
  const fromSource = fileURLToPath(new URL('../../dist/electron/main.js', import.meta.url));
  if (existsSync(fromSource)) return fromSource;
  throw new Error('The Electron helper is missing. Run npm run build first.');
}

/** Launch the Electron helper without a shell or a system FFmpeg fallback. */
export async function encodeWithElectron(options: EncodeOptions, io: CliIo): Promise<void> {
  if (process.platform !== 'darwin') {
    throw new Error('Whim encoding is currently supported only on macOS.');
  }
  const cwd = resolve(io.cwd);
  const bundledRuntime = isBundledRuntimeEnv();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    WHIM_JOB_CONFIG: serializeJobConfig({ cwd, options }),
  };
  if (bundledRuntime) {
    // The launcher uses Node mode for the CLI; the helper must run as a full
    // Electron app rather than inheriting that mode. A packaged app loads its
    // Resources/app/main.js, which dispatches to electron/main.js using this flag.
    delete env.ELECTRON_RUN_AS_NODE;
    env[WHIM_HELPER_ENV] = WHIM_HELPER_VALUE;
  }
  const args: string[] = [];
  if ((options.retinaMode ?? DEFAULT_RETINA_MODE) === 0) {
    // Must be passed at process launch: Chromium ignores appendSwitch() for
    // force-device-scale-factor on macOS once Electron starts evaluating JS.
    args.push('--force-device-scale-factor=1');
  }
  if (!bundledRuntime) args.push(helperPath());
  const child = spawn(electronBinary(), args, {
    cwd,
    env,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => io.stdout.write(chunk));
  child.stderr.on('data', (chunk: string) => io.stderr.write(chunk));

  const forwardSigint = (): void => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGINT');
  };
  const forwardSigterm = (): void => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  };
  process.on('SIGINT', forwardSigint);
  process.on('SIGTERM', forwardSigterm);

  try {
    const exitCode = await new Promise<number>((resolveExit, reject) => {
      let settled = false;
      child.once('error', (error) => {
        if (settled) return;
        settled = true;
        reject(error);
      });
      child.once('close', (code, signal) => {
        if (settled) return;
        settled = true;
        if (signal === 'SIGINT') resolveExit(130);
        else if (signal) reject(new Error(`Electron helper was terminated by ${signal}.`));
        else resolveExit(code ?? 1);
      });
    });
    if (exitCode === 130) throw new CliExitError(130);
    if (exitCode !== 0) throw new Error(`Electron helper exited with code ${exitCode}.`);
  } finally {
    process.removeListener('SIGINT', forwardSigint);
    process.removeListener('SIGTERM', forwardSigterm);
  }
}
