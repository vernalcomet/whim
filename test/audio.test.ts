import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getAudioTiming, saveAudioPayload } from '../src/electron/audio.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

describe('audio handling', () => {
  it('calculates inclusive frame-range timing', () => {
    const timing = getAudioTiming(30, 60, 30);
    expect(timing.start).toBe(1);
    expect(timing.end).toBeCloseTo(61 / 30);
    expect(timing.duration).toBeCloseTo(31 / 30);
  });

  it('saves base64 audio and ignores audio-free responses', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'whim-audio-'));
    cleanups.push(() => rm(outputDir, { recursive: true, force: true }));
    await expect(saveAudioPayload({ hasAudio: false }, outputDir)).resolves.toBeUndefined();
    const data = Buffer.from('audio data');
    const saved = await saveAudioPayload(
      { hasAudio: true, audio: { base64: data.toString('base64'), format: 'wav' } },
      outputDir,
    );
    expect(saved?.size).toBe(data.byteLength);
    await expect(readFile(saved!.path)).resolves.toEqual(data);
  });

  it('rejects invalid base64', async () => {
    const outputDir = await mkdtemp(join(tmpdir(), 'whim-audio-'));
    cleanups.push(() => rm(outputDir, { recursive: true, force: true }));
    await expect(
      saveAudioPayload(
        { hasAudio: true, audio: { base64: 'not base64!', format: 'wav' } },
        outputDir,
      ),
    ).rejects.toThrow('base64');
  });
});
