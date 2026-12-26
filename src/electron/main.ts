import {
  app,
  BaseWindow,
  screen,
  WebContentsView,
  type WebContents,
} from 'electron';
import { runCommand } from '../ffmpeg/manager.js';
import { resolveFfmpegPaths } from '../ffmpeg/runtime.js';
import {
  WHIM_JOB_ENV,
  parseJobConfig,
  type WhimJobConfig,
} from '../shared/job.js';
import { CaptureSession } from './capture.js';
import { WHIM_CLIENT_SCRIPT } from './clientScript.js';
import { ElectronCaptureBackend } from './electronBackend.js';
import { createHostHtml } from './hostHtml.js';
import { getPreloadPath } from './paths.js';
import { createProgressHtml, createProgressUpdateScript } from './progressHtml.js';
import { RequestCoordinator } from './request.js';
import { configureElectronRuntime } from './runtime.js';
import { startWhimServer, type WhimServer } from './server.js';
import { createJobWindowLayout } from './windowLayout.js';
import { executeEncodeJob, type EncodeProgress } from './job.js';

configureElectronRuntime();

type ProgressInput = EncodeProgress | { stage: 'ffmpeg' };

export function progressLabel(progress: ProgressInput): { label: string; percent: number } {
  switch (progress.stage) {
    case 'ffmpeg':
      return { label: 'Preparing Whim-managed FFmpeg.', percent: 5 };
    case 'setup':
      return { label: 'Preparing the page.', percent: 10 };
    case 'audio':
      return { label: 'Reading audio.', percent: 15 };
    case 'capture': {
      const ratio = progress.total > 0 ? progress.current / progress.total : 0;
      return {
        label:
          progress.current === 0
            ? 'Capturing frames.'
            : `Captured ${progress.current} of ${progress.total} frames.`,
        percent: 15 + ratio * 70,
      };
    }
    case 'encode':
      return { label: 'Encoding video.', percent: 85 };
    case 'verify':
      return { label: 'Verifying output.', percent: 95 };
    case 'finalize':
      return { label: 'Finalizing output.', percent: 100 };
  }
}

export function preventExternalNavigation(
  contents: WebContents,
  allowedOrigin: string | undefined,
  onFailure: (error: Error) => void,
): void {
  const allowed = (url: string): boolean =>
    allowedOrigin !== undefined && (url === allowedOrigin || url.startsWith(`${allowedOrigin}/`));
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event, url) => {
    if (!allowed(url)) event.preventDefault();
  });
  contents.on('will-redirect', (event, url) => {
    if (!allowed(url)) event.preventDefault();
  });
  contents.on(
    'did-fail-load',
    (_event, _errorCode, errorDescription, _validatedURL, isMainFrame) => {
      if (isMainFrame) onFailure(new Error(`Whim host failed to load: ${errorDescription}`));
    },
  );
  contents.on('render-process-gone', () => {
    onFailure(new Error('The Whim renderer process stopped unexpectedly.'));
  });
}

function closeContents(view: WebContentsView | undefined): void {
  if (view && !view.webContents.isDestroyed()) view.webContents.close();
}

async function runJob(config: WhimJobConfig): Promise<void> {
  let server: WhimServer | undefined;
  let window: BaseWindow | undefined;
  let captureView: WebContentsView | undefined;
  let progressView: WebContentsView | undefined;
  let backend: ElectronCaptureBackend | undefined;
  const coordinator = new RequestCoordinator();
  const abortController = new AbortController();
  let exitCode = 1;
  let cancelRequested = false;
  let cleaningUp = false;
  let jobStarted = false;

  const requestClose = (message = 'The Whim window was closed.', code = 130): void => {
    if (cleaningUp) return;
    if (!cancelRequested) {
      cancelRequested = true;
      exitCode = code;
    }
    const error = new Error(message);
    abortController.abort(error);
    backend?.fail(error);
    coordinator.cancel(error);
  };
  const onSigint = (): void => requestClose('The Whim job was interrupted.', 130);
  const onSigterm = (): void => requestClose('The Whim job was terminated.', 130);

  const updateProgress = (progress: ProgressInput): void => {
    const { label, percent } = progressLabel(progress);
    console.log(`[whim] ${label}`);
    if (progressView && !progressView.webContents.isDestroyed()) {
      void progressView.webContents
        .executeJavaScript(createProgressUpdateScript(label, percent))
        .catch(() => undefined);
    }
  };

  const cleanup = async (): Promise<void> => {
    if (cleaningUp) return;
    cleaningUp = true;
    abortController.abort(new Error('Whim job cleanup.'));
    process.removeListener('SIGINT', onSigint);
    process.removeListener('SIGTERM', onSigterm);
    backend?.close();
    closeContents(captureView);
    closeContents(progressView);
    if (server) await server.close().catch(() => undefined);
    if (window && !window.isDestroyed()) window.destroy();
  };

  try {
    server = await startWhimServer({
      rootDir: config.cwd,
      hostHtml: createHostHtml(),
      clientScript: WHIM_CLIENT_SCRIPT,
    });
    const display = screen.getPrimaryDisplay();
    const layout = createJobWindowLayout(display.workAreaSize, display.size);
    window = new BaseWindow({
      width: layout.window.width,
      height: layout.window.height,
      frame: false,
      resizable: false,
      minimizable: false,
      backgroundColor: '#111111',
      title: 'Whim',
      show: true,
    });
    window.center();
    captureView = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        sandbox: true,
        backgroundThrottling: false,
        preload: getPreloadPath(),
      },
    });
    progressView = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    window.contentView.addChildView(captureView);
    window.contentView.addChildView(progressView);
    captureView.setBounds(layout.captureView);
    progressView.setBounds(layout.progressView);
    captureView.webContents.setAudioMuted(true);
    window.on('closed', () => requestClose('The Whim window was closed.', 130));
    window.on('resize', () => {
      if (jobStarted) requestClose('The Whim window was resized during encoding.', 1);
    });
    process.once('SIGINT', onSigint);
    process.once('SIGTERM', onSigterm);

    backend = new ElectronCaptureBackend(captureView.webContents, coordinator, captureView);
    const captureBackend = backend;
    preventExternalNavigation(captureView.webContents, server.origin, (error) =>
      captureBackend.fail(error),
    );
    // The progress view loads a self-contained data URL and must never navigate away.
    preventExternalNavigation(progressView.webContents, undefined, () => undefined);

    const progressUrl = `data:text/html;charset=utf-8,${encodeURIComponent(createProgressHtml())}`;
    await Promise.all([
      captureView.webContents.loadURL(`${server.origin}/__whim/host`),
      progressView.webContents.loadURL(progressUrl),
    ]);
    updateProgress({ stage: 'ffmpeg' });

    const ffmpegPaths = await resolveFfmpegPaths({
      signal: abortController.signal,
      packaged: app.isPackaged,
    });
    jobStarted = true;
    const result = await executeEncodeJob(config.options, config.cwd, {
      ffmpegPaths,
      run: runCommand,
      alphaSupport: 'unknown',
      signal: abortController.signal,
      onProgress: updateProgress,
      onWarning: (warning) => console.warn(`[whim] ${warning}`),
      createCaptureSession: (options) =>
        new CaptureSession({
          coordinator,
          backend: captureBackend,
          outputDir: options.outputDir,
          audioOutputDir: options.audioOutputDir,
          force: options.force,
          onWarning: options.onWarning,
          settleMs: 20,
          captureTimeoutMs: 60_000,
        }),
    });
    console.log(`Wrote ${result.outputPath}`);
    await cleanup();
    app.exit(0);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Whim: ${message}`);
    await cleanup();
    app.exit(cancelRequested ? exitCode : 1);
  }
}

app.whenReady()
  .then(async () => {
    let config: WhimJobConfig;
    try {
      config = parseJobConfig(process.env[WHIM_JOB_ENV]);
    } catch (error) {
      console.error(`Whim: ${error instanceof Error ? error.message : String(error)}`);
      app.exit(2);
      return;
    }
    await runJob(config);
  })
  .catch((error: unknown) => {
    console.error(`Whim: ${error instanceof Error ? error.message : String(error)}`);
    app.exit(1);
  });
