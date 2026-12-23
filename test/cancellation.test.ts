import { describe, expect, it } from 'vitest';
import { runCommand } from '../src/ffmpeg/manager.js';
import { WhimCancelledError } from '../src/shared/cancellation.js';

describe('media command cancellation', () => {
  it('rejects an already-aborted command without starting a process', async () => {
    const controller = new AbortController();
    controller.abort(new Error('stop'));

    await expect(
      runCommand(process.execPath, ['-e', 'process.exit(0)'], {
        signal: controller.signal,
      }),
    ).rejects.toBeInstanceOf(WhimCancelledError);
  });

  it('terminates a running command and waits for it to close', async () => {
    const controller = new AbortController();
    const command = runCommand(
      process.execPath,
      ['-e', 'setInterval(() => {}, 1000)'],
      { signal: controller.signal },
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    controller.abort(new Error('stop'));

    await expect(command).rejects.toBeInstanceOf(WhimCancelledError);
  }, 5000);
});
