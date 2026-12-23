import { app } from 'electron';

let configured = false;

/** Configure Chromium before Electron emits its ready event. */
export function configureElectronRuntime(): void {
  if (configured) return;
  configured = true;
  // macOS 27 can deny Metal's shader-cache sandbox extension in the GPU helper.
  // Keep the renderer sandbox and hardware acceleration intact.
  app.commandLine.appendSwitch('disable-metal-shader-cache');
}
