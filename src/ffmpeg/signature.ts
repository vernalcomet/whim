import { readFile } from 'node:fs/promises';
import * as openpgp from 'openpgp';
import { FFMPEG_PUBLIC_KEY_FINGERPRINT } from './source.js';

export interface OfficialSignatureInput {
  archivePath: string;
  signaturePath: string;
  keyPath: string;
  expectedFingerprint?: string;
}

export class FfmpegSignatureError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'FfmpegSignatureError';
  }
}

/**
 * Verify a detached official release signature without relying on a system
 * gpg executable. The expected primary-key fingerprint is checked separately
 * from the cryptographic signature verification.
 */
export async function verifyFfmpegSignature(
  input: OfficialSignatureInput,
): Promise<void> {
  let archive: Buffer;
  let armoredSignature: string;
  let armoredKey: string;
  try {
    [archive, armoredSignature, armoredKey] = await Promise.all([
      readFile(input.archivePath),
      readFile(input.signaturePath, 'utf8'),
      readFile(input.keyPath, 'utf8'),
    ]);
  } catch (error) {
    throw new FfmpegSignatureError(`Could not read FFmpeg signature inputs: ${String(error)}`, {
      cause: error,
    });
  }

  try {
    const key = await openpgp.readKey({ armoredKey });
    const fingerprint = key.getFingerprint().toUpperCase();
    const expected = (input.expectedFingerprint ?? FFMPEG_PUBLIC_KEY_FINGERPRINT).toUpperCase();
    if (fingerprint !== expected) {
      throw new FfmpegSignatureError(
        `Unexpected FFmpeg signing key fingerprint: ${fingerprint}.`,
      );
    }
    const signature = await openpgp.readSignature({ armoredSignature });
    const message = await openpgp.createMessage({ binary: new Uint8Array(archive) });
    const result = await openpgp.verify({
      message,
      verificationKeys: key,
      signature,
      format: 'binary',
      expectSigned: true,
    });
    if (result.signatures.length === 0) {
      throw new FfmpegSignatureError('The FFmpeg archive signature is missing.');
    }
    await Promise.all(result.signatures.map((entry) => entry.verified));
  } catch (error) {
    if (error instanceof FfmpegSignatureError) throw error;
    throw new FfmpegSignatureError(
      `FFmpeg source signature verification failed: ${String(error)}`,
      { cause: error },
    );
  }
}
