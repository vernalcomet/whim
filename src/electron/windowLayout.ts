export interface Size {
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface JobWindowLayout {
  window: Size;
  captureView: Rect;
  progressView: Rect;
}

/**
 * Keep the native window small and opaque while giving the capture view the
 * whole work area. The capture view can extend beyond the native window; the
 * upper progress view only covers the visible native window.
 */
export function createJobWindowLayout(workArea: Size): JobWindowLayout {
  if (
    !Number.isFinite(workArea.width) ||
    !Number.isFinite(workArea.height) ||
    workArea.width <= 0 ||
    workArea.height <= 0
  ) {
    throw new Error('The macOS work area has invalid dimensions.');
  }
  const windowWidth = Math.min(640, Math.floor(workArea.width));
  const windowHeight = Math.min(360, Math.floor(workArea.height));
  const captureWidth = Math.max(windowWidth, Math.floor(workArea.width));
  const captureHeight = Math.max(windowHeight, Math.floor(workArea.height));
  return {
    window: { width: windowWidth, height: windowHeight },
    captureView: { x: 0, y: 0, width: captureWidth, height: captureHeight },
    progressView: { x: 0, y: 0, width: windowWidth, height: windowHeight },
  };
}
