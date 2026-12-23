import { join } from 'node:path';
import {
  isWhimCommandPresent,
  setupWhimPath,
  type PathSetupOptions,
  type PathSetupResult,
} from './pathSetup.js';

export type AppSetupOutcome = 'already-configured' | 'cancelled' | 'configured';

export interface AppSetupOptions extends PathSetupOptions {
  showAddToPath: () => Promise<boolean>;
  commandPresent?: () => Promise<boolean>;
  setup?: (options: PathSetupOptions) => Promise<PathSetupResult>;
}

/** .app startup never encodes and never changes files after cancellation. */
export async function runAppSetup(options: AppSetupOptions): Promise<AppSetupOutcome> {
  const commandPresent =
    options.commandPresent ?? (() => isWhimCommandPresent(options.homeDir, options.binDir));
  if (await commandPresent()) return 'already-configured';
  if (!(await options.showAddToPath())) return 'cancelled';
  const setup = options.setup ?? setupWhimPath;
  const result = await setup(options);
  return result.changed ? 'configured' : 'already-configured';
}

export function defaultCliPath(resourcesPath: string): string {
  return join(resourcesPath, 'cli', 'main.js');
}
