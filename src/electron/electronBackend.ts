import { ipcMain, type IpcMainEvent, type WebContents } from 'electron';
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
  ) {
    this.responseListener = (event, message) => {
      if (event.sender !== this.contents) return;
      this.coordinator.handleMessage(message);
    };
    ipcMain.on(RESPONSE_CHANNEL, this.responseListener);

    let markReady!: () => void;
    let failReady!: (error: Error) => void;
    this.hostReady = new Promise<void>((resolve, reject) => {
      markReady = resolve;
      failReady = reject;
      this.rejectHostReady = reject;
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

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.fail(new Error('Capture webContents is closed.'));
    if (this.hostReadyTimer) clearTimeout(this.hostReadyTimer);
    ipcMain.removeListener(RESPONSE_CHANNEL, this.responseListener);
    ipcMain.removeListener(HOST_READY_CHANNEL, this.hostReadyListener);
  }
}
