import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  resolveOutputApp,
  shouldCopyDistEntry,
} from '../scripts/package-app.mjs';

describe('package-app helpers', () => {
  it('resolves relative WHIM_APP_OUTPUT paths inside the project root', () => {
    const root = '/Users/example/My Whim Project 100%';
    expect(resolveOutputApp(root, undefined)).toBe(join(root, 'build', 'Whim.app'));
    expect(resolveOutputApp(root, 'out/Whim.app')).toBe(resolve(root, 'out/Whim.app'));
    expect(resolveOutputApp(root, '/tmp/custom/Whim.app')).toBe('/tmp/custom/Whim.app');
  });

  it('excludes prototype files from packaged dist contents', () => {
    expect(shouldCopyDistEntry('electron/prototypeMain.js')).toBe(false);
    expect(shouldCopyDistEntry('electron/prototypeMain.js.map')).toBe(false);
    expect(shouldCopyDistEntry('electron/prototypeHtml.js')).toBe(false);
    expect(shouldCopyDistEntry('electron/prototypeLayout.js')).toBe(false);
    expect(shouldCopyDistEntry('electron/alphaPrototypeMain.js')).toBe(false);
    expect(shouldCopyDistEntry('electron/alphaPrototypeMain.js.map')).toBe(false);
    expect(shouldCopyDistEntry('electron/main.js')).toBe(true);
    expect(shouldCopyDistEntry('cli/main.js')).toBe(true);
  });
});
