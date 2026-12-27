import { describe, expect, it } from 'vitest';
import { parseJobConfig, serializeJobConfig } from '../src/shared/job.js';

const config = {
  cwd: '/Users/test/project',
  options: {
    startFrame: 30,
    endFrame: 60,
    containerId: 'mainContent',
    frameRate: 30,
    format: 'mp4' as const,
    retinaMode: false,
    name: 'out',
    force: false,
    overwrite: false,
  },
};

describe('Electron job configuration', () => {
  it('round-trips validated encode options', () => {
    expect(parseJobConfig(serializeJobConfig(config))).toEqual(config);
    const withOptions = {
      ...config,
      options: { ...config.options, quality: 'xhigh' as const, retinaMode: true },
    };
    expect(parseJobConfig(serializeJobConfig(withOptions))).toEqual(withOptions);
  });

  it('rejects malformed or unsafe configurations', () => {
    expect(() => parseJobConfig(undefined)).toThrow('Missing');
    expect(() => parseJobConfig('{')).toThrow('JSON');
    expect(() => parseJobConfig(JSON.stringify({ ...config, cwd: 'relative' }))).toThrow('absolute');
    expect(() =>
      parseJobConfig(
        JSON.stringify({
          ...config,
          options: { ...config.options, startFrame: 60, endFrame: 30 },
        }),
      ),
    ).toThrow();
  });
});
