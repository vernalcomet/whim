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
 * whole display. The capture view can extend beyond the native window; the
 * upper progress view only covers the visible native window.
 *
 * The full display is intentional: workAreaSize excludes the menu bar and
 * Dock, so a full-screen container can be taller than the capture viewport.
 * The optional captureArea also lets callers provide a larger virtual area.
 */
export function createJobWindowLayout(
  workArea: Size,
  captureArea: Size = workArea,
): JobWindowLayout {
  for (const area of [workArea, captureArea]) {
    if (
      !Number.isFinite(area.width) ||
      !Number.isFinite(area.height) ||
      area.width <= 0 ||
      area.height <= 0
    ) {
      throw new Error('The macOS work area or capture area has invalid dimensions.');
    }
  }
  const windowWidth = Math.min(640, Math.floor(workArea.width));
  const windowHeight = Math.min(360, Math.floor(workArea.height));
  const captureWidth = Math.max(windowWidth, Math.floor(captureArea.width));
  const captureHeight = Math.max(windowHeight, Math.floor(captureArea.height));
  return {
    window: { width: windowWidth, height: windowHeight },
    captureView: { x: 0, y: 0, width: captureWidth, height: captureHeight },
    progressView: { x: 0, y: 0, width: windowWidth, height: windowHeight },
  };
}
