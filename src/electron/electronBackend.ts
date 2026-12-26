import {
  ipcMain,
  type IpcMainEvent,
  type WebContents,
  type WebContentsView,
} from 'electron';
import type { WhimMessage } from '../shared/protocol.js';
import type { CaptureBackend, CaptureRect } from './capture.js';
import type { RequestCoordinator } from './request.js';

const RESPONSE_CHANNEL = 'whim:response';
const COMMAND_CHANNEL = 'whim:command';
const HOST_READY_CHANNEL = 'whim:host-ready';
const HOST_READY_TIMEOUT_MS = 60_000;

export class ElectronCaptureBackend implements CaptureBackend {
  private readonly responseListener: (event: IpcMainEvent, message: unknown) => void;
  private readonly hostReadyListener: (event: IpcMainEvent) => void;
  private readonly hostReady: Promise<void>;
  private hostReadyTimer?: NodeJS.Timeout;
  private rejectHostReady: (error: Error) => void = () => undefined;
  private closed = false;

  constructor(
    private readonly contents: WebContents,
    private readonly coordinator: RequestCoordinator,
    private readonly view?: WebContentsView,
  ) {
    this.responseListener = (event, message) => {
      if (event.sender !== this.contents) return;
      this.coordinator.handleMessage(message);
    };
    ipcMain.on(RESPONSE_CHANNEL, this.responseListener);

    let markReady!: () => void;
    let failReady!: (error: Error) => void;
    this.hostReady = new Promise<void>((resolve, reject) => {
      markReady = () => {
        this.clearHostReadyTimer();
        resolve();
      };
      failReady = (error: Error) => {
        this.clearHostReadyTimer();
        reject(error);
      };
      this.rejectHostReady = failReady;
    });
    // The promise is also awaited by send(); this handler prevents an unhandled
    // rejection if the host fails before the first command is sent.
    this.hostReady.catch(() => undefined);
    this.hostReadyListener = (event) => {
      if (event.sender === this.contents) markReady();
    };
    ipcMain.on(HOST_READY_CHANNEL, this.hostReadyListener);
    this.hostReadyTimer = setTimeout(() => {
      failReady(new Error('Timed out waiting for the Whim host page.'));
    }, HOST_READY_TIMEOUT_MS);
  }

  async send(message: WhimMessage): Promise<void> {
    if (this.closed || this.contents.isDestroyed()) throw new Error('Capture webContents is closed.');
    await this.hostReady;
    if (this.closed || this.contents.isDestroyed()) throw new Error('Capture webContents is closed.');
    this.contents.send(COMMAND_CHANNEL, message);
  }

  async prepareCapture(rect: CaptureRect): Promise<void> {
    if (!this.view) return;
    if (this.closed || this.contents.isDestroyed()) throw new Error('Capture webContents is closed.');
    if (!Object.values(rect).every((value) => Number.isFinite(value))) {
      throw new Error('The container has invalid capture dimensions.');
    }
    if (rect.x < 0 || rect.y < 0) {
      throw new Error('Negative container coordinates are not supported for capture.');
    }
    if (rect.width <= 0 || rect.height <= 0) {
      throw new Error('The container capture dimensions must be positive.');
    }
    const right = rect.x + rect.width;
    const bottom = rect.y + rect.height;
    if (
      !Number.isFinite(right) ||
      !Number.isFinite(bottom) ||
      right > 2_147_483_647 ||
      bottom > 2_147_483_647
    ) {
      throw new Error('The container is too large to capture.');
    }
    const bounds = this.view.getBounds();
    const width = Math.max(bounds.width, Math.ceil(right));
    const height = Math.max(bounds.height, Math.ceil(bottom));
    if (width === bounds.width && height === bounds.height) return;

    // WebContentsView bounds are in DIPs and may extend beyond the small
    // native window. Growing the view also grows the host iframe viewport;
    // waiting for two paints lets the target page lay out at that size before
    // the first render/capture request is processed.
    this.view.setBounds({ ...bounds, width, height });
    await this.contents.executeJavaScript(
      'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
    );
  }

  async capture(rect: CaptureRect): Promise<Buffer> {
    if (this.closed || this.contents.isDestroyed()) throw new Error('Capture webContents is closed.');
    const image = await this.contents.capturePage(rect, { stayAwake: true });
    if (image.isEmpty()) throw new Error('capturePage returned an empty image.');
    const png = image.toPNG({ scaleFactor: 1 });
    if (png.byteLength === 0) throw new Error('capturePage returned an empty image.');
    return png;
  }

  fail(error: Error): void {
    this.rejectHostReady(error);
    this.coordinator.cancel(error);
  }

  private clearHostReadyTimer(): void {
    if (!this.hostReadyTimer) return;
    clearTimeout(this.hostReadyTimer);
    this.hostReadyTimer = undefined;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.fail(new Error('Capture webContents is closed.'));
    this.clearHostReadyTimer();
    ipcMain.removeListener(RESPONSE_CHANNEL, this.responseListener);
    ipcMain.removeListener(HOST_READY_CHANNEL, this.hostReadyListener);
  }
}
