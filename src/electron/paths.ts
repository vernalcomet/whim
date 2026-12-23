import { fileURLToPath } from 'node:url';

export function getPreloadPath(): string {
  return fileURLToPath(new URL('../../preload/bridge.cjs', import.meta.url));
}
