export function frameFileName(frame: number): string {
  if (!Number.isSafeInteger(frame) || frame < 0) {
    throw new Error(`Invalid frame number: ${frame}`);
  }
  return `${String(frame).padStart(4, '0')}.png`;
}

export function frameCount(startFrame: number, endFrame: number): number {
  if (
    !Number.isSafeInteger(startFrame) ||
    !Number.isSafeInteger(endFrame) ||
    startFrame < 0 ||
    endFrame < startFrame
  ) {
    throw new Error('Invalid frame range.');
  }
  return endFrame - startFrame + 1;
}
