export const WHIM_BUNDLED_RUNTIME_ENV = 'WHIM_BUNDLED_RUNTIME';
export const WHIM_BUNDLED_RUNTIME_VALUE = '1';
export const WHIM_HELPER_ENV = 'WHIM_HELPER';
export const WHIM_HELPER_VALUE = '1';

export function isBundledRuntimeEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[WHIM_BUNDLED_RUNTIME_ENV] === WHIM_BUNDLED_RUNTIME_VALUE;
}

/** A packaged app loads Resources/app/main.js; select its encode helper explicitly. */
export function isHelperRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[WHIM_HELPER_ENV] === WHIM_HELPER_VALUE;
}
