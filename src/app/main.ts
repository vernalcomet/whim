import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { app, dialog } from 'electron';
import { defaultCliPath, runAppSetup } from './run.js';

app.whenReady()
  .then(async () => {
    const packagedCliPath = defaultCliPath(process.resourcesPath);
    const developmentCliPath = fileURLToPath(new URL('../cli/main.js', import.meta.url));
    const cliPath =
      process.env.WHIM_CLI_PATH ??
      (existsSync(packagedCliPath) ? packagedCliPath : developmentCliPath);
    const outcome = await runAppSetup({
      homeDir: homedir(),
      shell: process.env.SHELL,
      cliPath,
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
  })
  .catch((error: unknown) => {
    console.error(`Whim: ${error instanceof Error ? error.message : String(error)}`);
    app.exit(1);
  });
