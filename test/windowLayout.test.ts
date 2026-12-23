import { describe, expect, it } from 'vitest';
import { createPrototypeLayout } from '../src/electron/prototypeLayout.js';

describe('prototype window layout', () => {
  it('places the capture view beyond the native window and covers it with progress UI', () => {
    const layout = createPrototypeLayout();
    expect(layout.captureView.x).toBeLessThan(0);
    expect(layout.captureView.y).toBeLessThan(0);
    expect(layout.captureView.width).toBeGreaterThan(layout.window.width);
    expect(layout.captureView.height).toBeGreaterThan(layout.window.height);
    expect(layout.progressView).toEqual({
      x: 0,
      y: 0,
      width: layout.window.width,
      height: layout.window.height,
    });
  });

  it('maps the visible capture rectangle into capture-view page coordinates', () => {
    const layout = createPrototypeLayout();
    expect(layout.captureRect).toEqual({
      x: -layout.captureView.x,
      y: -layout.captureView.y,
      width: layout.window.width,
      height: layout.window.height,
    });
  });
});
