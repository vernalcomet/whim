import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CliUsageError, parseArgs, type EncodeOptions } from './args.js';
import { HELP_TEXT, renderHelpMarkdown } from './help.js';
import { VERSION } from '../version.js';
import { CliExitError } from './exit.js';

export interface TextWriter {
  write(text: string): unknown;
}

export interface CliIo {
  stdout: TextWriter;
  stderr: TextWriter;
  cwd: string;
}

export type EncodeExecutor = (options: EncodeOptions, io: CliIo) => Promise<void>;

export interface CliDependencies {
  encode?: EncodeExecutor;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isErrnoError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error;
}

export async function runCli(
  argv: readonly string[],
  io: CliIo,
  dependencies: CliDependencies = {},
): Promise<number> {
  try {
    const parsed = parseArgs(argv);

    switch (parsed.type) {
      case 'version':
        io.stdout.write(`Whim ${VERSION}\n`);
        return 0;
      case 'help':
        io.stdout.write(HELP_TEXT);
        return 0;
      case 'help-md': {
        const destination = join(io.cwd, 'WHIM.md');
        try {
          await writeFile(destination, renderHelpMarkdown(), {
            encoding: 'utf8',
            flag: 'wx',
          });
        } catch (error) {
          if (isErrnoError(error) && error.code === 'EEXIST') {
            throw new Error(`WHIM.md already exists: ${destination}`);
          }
          throw error;
        }
        io.stdout.write(`Wrote ${destination}\n`);
        return 0;
      }
      case 'encode':
        if (dependencies.encode) await dependencies.encode(parsed.options, io);
        else {
          const { encodeWithElectron } = await import('./encode.js');
          await encodeWithElectron(parsed.options, io);
        }
        return 0;
    }
  } catch (error) {
    if (error instanceof CliUsageError) {
      io.stderr.write(`Error: ${error.message}\n`);
      io.stderr.write('Run "whim --help" for usage.\n');
      return 2;
    }
    if (error instanceof CliExitError) return error.exitCode;
    io.stderr.write(`Error: ${errorMessage(error)}\n`);
    return 1;
  }
}
