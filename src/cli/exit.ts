export class CliExitError extends Error {
  constructor(readonly exitCode: number) {
    super(`Whim exited with code ${exitCode}.`);
    this.name = 'CliExitError';
  }
}
