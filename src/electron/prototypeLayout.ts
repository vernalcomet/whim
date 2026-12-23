export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PrototypeLayout {
  window: {
    width: number;
    height: number;
  };
  captureView: Rect;
  progressView: Rect;
  captureRect: Rect;
}

/**
 * The capture view is deliberately larger than the native window and offset.
 * The progress view covers the whole window. The capture rectangle is expressed
 * in the capture view's page coordinates.
 */
export function createPrototypeLayout(): PrototypeLayout {
  const window = { width: 640, height: 360 };
  const captureView = { x: -40, y: -30, width: 720, height: 420 };
  const progressView = { x: 0, y: 0, width: window.width, height: window.height };
  const captureRect = { x: 40, y: 30, width: window.width, height: window.height };

  return { window, captureView, progressView, captureRect };
}
