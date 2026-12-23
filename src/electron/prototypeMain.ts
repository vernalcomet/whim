import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app, BaseWindow, WebContentsView } from 'electron';
import { createPrototypeLayout } from './prototypeLayout.js';
import {
  CAPTURE_PROTOTYPE_HTML,
  PROGRESS_PROTOTYPE_HTML,
  asDataUrl,
} from './prototypeHtml.js';

const webPreferences = {
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  backgroundThrottling: false,
} as const;

async function runPrototype(): Promise<void> {
  const layout = createPrototypeLayout();
  const window = new BaseWindow({
    width: layout.window.width,
    height: layout.window.height,
    frame: false,
    backgroundColor: '#111111',
    title: 'Whim window prototype',
  });

  const captureView = new WebContentsView({ webPreferences });
  const progressView = new WebContentsView({ webPreferences });

  window.contentView.addChildView(captureView);
  window.contentView.addChildView(progressView);
  captureView.setBounds(layout.captureView);
  progressView.setBounds(layout.progressView);

  window.on('closed', () => {
    if (!captureView.webContents.isDestroyed()) captureView.webContents.close();
    if (!progressView.webContents.isDestroyed()) progressView.webContents.close();
  });

  await Promise.all([
    captureView.webContents.loadURL(asDataUrl(CAPTURE_PROTOTYPE_HTML)),
    progressView.webContents.loadURL(asDataUrl(PROGRESS_PROTOTYPE_HTML)),
  ]);

  // Let the first paint and the animated prototype settle before capturing.
  await new Promise((resolve) => setTimeout(resolve, 300));
  const image = await captureView.webContents.capturePage(layout.captureRect, {
    stayAwake: true,
  });
  const outputPath = join(tmpdir(), 'whim-window-prototype.png');
  console.log('Prototype image metrics', {
    size: image.getSize(),
    scaleFactors: image.getScaleFactors(),
    zoomFactor: captureView.webContents.getZoomFactor(),
    devicePixelRatio: await captureView.webContents.executeJavaScript('window.devicePixelRatio'),
  });
  await writeFile(outputPath, image.toPNG({ scaleFactor: 1 }));
  console.log(`Whim prototype capture: ${outputPath}`);
  console.log('The window remains open for visual inspection. Close it to exit.');
}

app.whenReady()
  .then(runPrototype)
  .catch((error: unknown) => {
    console.error(error);
    app.exit(1);
  });

app.on('window-all-closed', () => {
  app.quit();
});
