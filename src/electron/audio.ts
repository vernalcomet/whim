import { mkdir, open, rm } from 'node:fs/promises';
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
const DECODE_CHUNK_BYTES = 48 * 1024;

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
    opus: '.opus',
    'audio/opus': '.opus',
    webm: '.webm',
    'audio/webm': '.webm',
    m4a: '.m4a',
    'audio/x-m4a': '.m4a',
    mp4: '.mp4',
    'audio/mp4': '.mp4',
    aac: '.aac',
    'audio/aac': '.aac',
    flac: '.flac',
    'audio/flac': '.flac',
  };
  return extensions[normalized] ?? '.audio';
}

function isWhitespaceCode(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 11 || code === 12;
}

function base64CharValue(code: number): number {
  if (code >= 65 && code <= 90) return code - 65; // A-Z
  if (code >= 97 && code <= 122) return code - 71; // a-z
  if (code >= 48 && code <= 57) return code + 4; // 0-9
  if (code === 43) return 62; // +
  if (code === 47) return 63; // /
  return -1;
}

/** Validate base64 in one pass without copying the whole string. */
function measureStrictBase64(input: string, maxBytes: number): number {
  let validChars = 0;
  let padding = 0;
  let sawPadding = false;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    if (isWhitespaceCode(code)) continue;
    if (code === 61) {
      sawPadding = true;
      padding += 1;
      if (padding > 2) throw new Error('Audio data is not valid base64.');
    } else {
      if (sawPadding || base64CharValue(code) < 0) {
        throw new Error('Audio data is not valid base64.');
      }
    }
    validChars += 1;
  }
  if (validChars === 0 || validChars % 4 !== 0) {
    throw new Error('Audio data is not valid base64.');
  }
  const byteLength = (validChars / 4) * 3 - padding;
  if (byteLength <= 0 || byteLength > maxBytes) {
    throw new Error('Audio data is empty or too large.');
  }
  return byteLength;
}

/** Stream-decode validated base64 directly to disk to avoid large buffer copies. */
async function writeDecodedBase64(input: string, destination: string): Promise<void> {
  const handle = await open(destination, 'wx');
  const out = Buffer.allocUnsafe(DECODE_CHUNK_BYTES);
  let outOffset = 0;
  let quartet = 0;
  let quartetLen = 0;
  let padding = 0;

  try {
    for (let index = 0; index < input.length; index += 1) {
      const code = input.charCodeAt(index);
      if (isWhitespaceCode(code)) continue;
      if (code === 61) {
        quartet = quartet << 6;
        padding += 1;
      } else {
        quartet = (quartet << 6) | base64CharValue(code);
      }
      quartetLen += 1;
      if (quartetLen === 4) {
        out[outOffset++] = (quartet >> 16) & 0xff;
        if (padding < 2) out[outOffset++] = (quartet >> 8) & 0xff;
        if (padding < 1) out[outOffset++] = quartet & 0xff;
        quartet = 0;
        quartetLen = 0;
        padding = 0;
        if (outOffset >= DECODE_CHUNK_BYTES) {
          await handle.write(out, 0, outOffset);
          outOffset = 0;
        }
      }
    }
    if (outOffset > 0) await handle.write(out, 0, outOffset);
  } catch (error) {
    await handle.close().catch(() => undefined);
    await rm(destination, { force: true }).catch(() => undefined);
    throw error;
  }
  await handle.close();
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
  const size = measureStrictBase64(audio.base64, MAX_AUDIO_BYTES);
  await mkdir(outputDir, { recursive: true });
  const path = join(outputDir, `audio${audioExtension(audio.format)}`);
  await writeDecodedBase64(audio.base64, path);
  return { path, format: audio.format, size };
}
