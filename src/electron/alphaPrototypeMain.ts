import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app, BaseWindow, WebContentsView } from 'electron';
import { readPngHeader } from '../shared/png.js';

const html = `<!doctype html>
<html><head><meta charset="utf-8"><style>
html,body { margin:0; width:100%; height:100%; background:transparent; overflow:hidden; }
#box { position:absolute; left:80px; top:45px; width:160px; height:90px; background:#ff0000; }
</style></head><body><div id="box"></div></body></html>`;

async function run(): Promise<void> {
  const window = new BaseWindow({
    width: 320,
    height: 180,
    frame: false,
    transparent: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    show: true,
  });
  const view = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  window.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: 320, height: 180 });
  await view.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const image = await view.webContents.capturePage(
    { x: 0, y: 0, width: 320, height: 180 },
    { stayAwake: true },
  );
  const png = image.toPNG({ scaleFactor: 1 });
  const outputPath = join(tmpdir(), 'whim-alpha-prototype.png');
  await writeFile(outputPath, png);
  console.log(JSON.stringify({ outputPath, header: readPngHeader(png), size: image.getSize() }));
  view.webContents.close();
  window.destroy();
  app.exit(0);
}

app.whenReady().then(run).catch((error: unknown) => {
  console.error(error);
  app.exit(1);
});
