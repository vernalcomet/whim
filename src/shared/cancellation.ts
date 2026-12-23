export class WhimCancelledError extends Error {
  constructor(readonly reason?: unknown) {
    super('Whim operation was cancelled.', reason === undefined ? undefined : { cause: reason });
    this.name = 'WhimCancelledError';
  }
}

export function cancelledError(signal: AbortSignal): WhimCancelledError {
  return new WhimCancelledError(signal.reason);
}

export function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw cancelledError(signal);
}

export function isWhimCancelledError(error: unknown): boolean {
  return (
    error instanceof WhimCancelledError ||
    (error instanceof Error && error.name === 'AbortError')
  );
}
