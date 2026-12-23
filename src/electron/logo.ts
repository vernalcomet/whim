import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LOGO_FILENAME = 'whim_logo.svg';

function logoCandidates(): string[] {
  return [
    process.resourcesPath ? join(process.resourcesPath, 'assets', LOGO_FILENAME) : undefined,
    // Compiled development and source execution both resolve the project asset.
    fileURLToPath(new URL(`../assets/${LOGO_FILENAME}`, import.meta.url)),
    fileURLToPath(new URL(`../../assets/${LOGO_FILENAME}`, import.meta.url)),
  ].filter((candidate): candidate is string => candidate !== undefined);
}

function loadLogoDataUri(): string {
  const path = logoCandidates().find((candidate) => existsSync(candidate));
  if (!path) throw new Error('The Whim logo asset is missing.');
  const svg = readFileSync(path);
  return `data:image/svg+xml;base64,${svg.toString('base64')}`;
}

/** Embedded so the logo also works when progress HTML is loaded as a data URL. */
export const WHIM_LOGO_DATA_URI = loadLogoDataUri();
