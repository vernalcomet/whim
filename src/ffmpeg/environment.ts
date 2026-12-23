import { delimiter, join } from 'node:path';

/**
 * Add Homebrew's development-library pkg-config directories and build tools to
 * the environment used only for compiling Whim's own FFmpeg. No ffmpeg or
 * ffprobe executable is resolved from this PATH.
 */
export function withHomebrewBuildTools(
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const prefixes = [...new Set([env.HOMEBREW_PREFIX, '/opt/homebrew', '/usr/local'].filter(
    (prefix): prefix is string => Boolean(prefix),
  ))];
  const pkgConfigPaths = [
    env.PKG_CONFIG_PATH,
    ...prefixes.map((prefix) => join(prefix, 'lib', 'pkgconfig')),
  ].filter((path): path is string => Boolean(path));
  const paths = [
    env.PATH,
    ...prefixes.map((prefix) => join(prefix, 'bin')),
  ].filter((path): path is string => Boolean(path));
  return {
    ...env,
    PKG_CONFIG_PATH: pkgConfigPaths.join(delimiter),
    PATH: paths.join(delimiter),
  };
}
