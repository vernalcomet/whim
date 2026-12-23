import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { app, dialog } from 'electron';
import { isHelperRuntime } from '../shared/bundle.js';
import { configureElectronRuntime } from '../electron/runtime.js';
import { defaultCliPath, runAppSetup } from './run.js';

async function runSetup(): Promise<void> {
  await app.whenReady();
  const packagedCliPath = defaultCliPath(process.resourcesPath);
  const developmentCliPath = fileURLToPath(new URL('../cli/main.js', import.meta.url));
  // Once the packaged CLI is present, never fall back to system Node for the
  // user-level launcher, even when a development CLI override is supplied.
  const usePackagedRuntime = existsSync(packagedCliPath);
  const cliPath = process.env.WHIM_CLI_PATH ??
    (usePackagedRuntime ? packagedCliPath : developmentCliPath);
  const outcome = await runAppSetup({
    homeDir: homedir(),
    shell: process.env.SHELL,
    cliPath,
    runtimePath: usePackagedRuntime ? process.execPath : undefined,
    showAddToPath: async () => {
      const { response } = await dialog.showMessageBox({
        type: 'question',
        title: 'Whim',
        message: 'Add Whim to your PATH?',
        detail:
          'Whim can add a user-level whim command and update your shell profile. Your existing whim command will not be overwritten.',
        buttons: ['Add to PATH', 'Cancel'],
        defaultId: 0,
        cancelId: 1,
      });
      return response === 0;
    },
  });
  if (outcome === 'configured') console.log('Whim was added to your user PATH.');
  if (outcome === 'cancelled') console.log('Whim PATH setup was cancelled; no files were changed.');
  app.exit(0);
}

async function main(): Promise<void> {
  if (isHelperRuntime()) {
    // A packaged Electron executable always loads Resources/app/main.js. The
    // CLI sets this flag when it needs the encode helper instead of setup.
    await import('../electron/main.js');
    return;
  }
  await runSetup();
}

// Configure Chromium synchronously in both setup and helper entry points. The
// helper is imported dynamically below, so waiting for that import is too late
// to guarantee that the switch is present before Electron becomes ready.
configureElectronRuntime();

// Let Electron finish evaluating the main module before waiting for `ready`.
// A top-level await here can leave setup waiting forever.
void main().catch((error: unknown) => {
  console.error(`Whim: ${error instanceof Error ? error.message : String(error)}`);
  app.exit(1);
});
