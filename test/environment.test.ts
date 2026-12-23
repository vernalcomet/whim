import { delimiter } from 'node:path';
import { describe, expect, it } from 'vitest';
import { withHomebrewBuildTools } from '../src/ffmpeg/environment.js';

describe('FFmpeg build environment', () => {
  it('adds development pkg-config paths and build tools without changing the caller', () => {
    const env = { PATH: '/usr/bin', PKG_CONFIG_PATH: '/custom/pkgconfig', HOMEBREW_PREFIX: '/custom/brew' };
    const result = withHomebrewBuildTools(env);
    expect(result.PKG_CONFIG_PATH?.split(delimiter)).toEqual([
      '/custom/pkgconfig',
      '/custom/brew/lib/pkgconfig',
      '/opt/homebrew/lib/pkgconfig',
      '/usr/local/lib/pkgconfig',
    ]);
    expect(result.PATH?.split(delimiter)).toContain('/custom/brew/bin');
    expect(result.PATH?.split(delimiter)).toContain('/opt/homebrew/bin');
    expect(env.PKG_CONFIG_PATH).toBe('/custom/pkgconfig');
  });
});
