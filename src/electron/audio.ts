import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AudioResponsePayload } from '../shared/protocol.js';

export interface SavedAudio {
  path: string;
  format: string;
  size: number;
}

export interface AudioTiming {
  start: number;
  end: number;
  duration: number;
}

const MAX_AUDIO_BYTES = 256 * 1024 * 1024;

export function getAudioTiming(startFrame: number, endFrame: number, frameRate: number): AudioTiming {
  if (!Number.isSafeInteger(startFrame) || !Number.isSafeInteger(endFrame) || startFrame < 0 || endFrame < startFrame) {
    throw new Error('Invalid frame range for audio timing.');
  }
  if (!Number.isFinite(frameRate) || frameRate <= 0) {
    throw new Error('Frame rate must be positive.');
  }
  return {
    start: startFrame / frameRate,
    end: (endFrame + 1) / frameRate,
    duration: (endFrame - startFrame + 1) / frameRate,
  };
}

function audioExtension(format: string): string {
  const normalized = format.trim().toLowerCase().split(';', 1)[0];
  const extensions: Record<string, string> = {
    wav: '.wav',
    wave: '.wav',
    'audio/wav': '.wav',
    'audio/x-wav': '.wav',
    mp3: '.mp3',
    'audio/mpeg': '.mp3',
    ogg: '.ogg',
    'audio/ogg': '.ogg',
    webm: '.webm',
    'audio/webm': '.webm',
  };
  return extensions[normalized] ?? '.audio';
}

export async function saveAudioPayload(
  payload: AudioResponsePayload,
  outputDir: string,
): Promise<SavedAudio | undefined> {
  if (typeof payload !== 'object' || payload === null || typeof payload.hasAudio !== 'boolean') {
    throw new Error('Invalid audio response.');
  }
  if (!payload.hasAudio) return undefined;
  const audio = payload.audio;
  if (!audio || typeof audio.base64 !== 'string' || typeof audio.format !== 'string') {
    throw new Error('Audio response is missing base64 data or format.');
  }
  const base64 = audio.base64.replace(/\s/g, '');
  if (base64.length === 0 || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
    throw new Error('Audio data is not valid base64.');
  }
  const data = Buffer.from(base64, 'base64');
  if (data.byteLength === 0 || data.byteLength > MAX_AUDIO_BYTES) {
    throw new Error('Audio data is empty or too large.');
  }
  await mkdir(outputDir, { recursive: true });
  const path = join(outputDir, `audio${audioExtension(audio.format)}`);
  await writeFile(path, data, { flag: 'wx' });
  return { path, format: audio.format, size: data.byteLength };
}
