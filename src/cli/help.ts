import { VERSION } from '../version.js';

/**
 * The single source for both terminal help and WHIM.md.
 * Public help text is English, as required by the project specification.
 */
export const HELP_TEXT = `Whim ${VERSION}

Usage:
  whim --encode <startFrame> <endFrame> [options]
  whim --version
  whim --help
  whim --help-md

Options:
  -v,  --version                 Show version information
  -h,  --help                    Show this help
  -hm, --help-md                 Write the same help to WHIM.md in the current directory
  -e,  --encode <start> <end>    Encode an inclusive frame range
  -c,  --container-id <id>       Target container ID (default: mainContent)
  -fr, --frame-rate <number>     Frame rate (default: 30)
  -f,  --format <format>         mp4, png, webm, mov, alpha-png, alpha-webm, alpha-mov
  -n,  --name <name>             Output name without extension (default: out)
      --force                    Continue after page-side errors
      --overwrite                Allow replacing existing output

Notes:
  - The start and end frames are both included.
  - PNG sequences use the original frame numbers.
  - PNG output ignores audio with a warning.
  - Existing output requires --overwrite; --force does not overwrite files.
`;

export function renderHelpMarkdown(): string {
  return `# Whim\n\n\`\`\`text\n${HELP_TEXT}\`\`\`\n`;
}
