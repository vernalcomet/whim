# Whim

Whim is a macOS-oriented, web-based video encoder CLI under development.

## Current increment

This first implementation increment provides the TypeScript project skeleton and the CLI foundation:

- argument parsing and validation
- `--help`, `--version`, and `--help-md`
- unit tests for the CLI foundation

The Electron capture pipeline and FFmpeg execution are not implemented yet. FFmpeg will be built from the official FFmpeg source archive under Whim's management; Homebrew and system FFmpeg binaries will not be used as a fallback.

## Development

```sh
npm install
npm run build
npm test
```

The design specification is stored outside this Git repository at:

`/Users/vernalcomet/Obsidian/Whim/v0.1.0/設計仕様.md`
