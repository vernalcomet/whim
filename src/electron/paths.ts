import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function getPreloadPath(): string {
  const candidates = [
    process.resourcesPath ? join(process.resourcesPath, 'preload', 'bridge.cjs') : undefined,
    fileURLToPath(new URL('../preload/bridge.cjs', import.meta.url)),
    // Source and development builds keep preload at the project root.
    fileURLToPath(new URL('../../preload/bridge.cjs', import.meta.url)),
  ];
  const path = candidates.find((candidate) => candidate && existsSync(candidate));
  if (!path) throw new Error('The Whim preload bridge is missing.');
  return path;
}
