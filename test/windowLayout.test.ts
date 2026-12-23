import { describe, expect, it } from 'vitest';
import { createPrototypeLayout } from '../src/electron/prototypeLayout.js';
import { createJobWindowLayout } from '../src/electron/windowLayout.js';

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

describe('encode window layout', () => {
  it('uses a small opaque window and a work-area-sized capture view', () => {
    const layout = createJobWindowLayout({ width: 1440, height: 900 });
    expect(layout.window).toEqual({ width: 640, height: 360 });
    expect(layout.captureView).toEqual({ x: 0, y: 0, width: 1440, height: 900 });
    expect(layout.progressView).toEqual({ x: 0, y: 0, width: 640, height: 360 });
  });

  it('uses the full display height instead of the work-area height', () => {
    const layout = createJobWindowLayout(
      { width: 1920, height: 1050 },
      { width: 1920, height: 1080 },
    );
    expect(layout.window).toEqual({ width: 640, height: 360 });
    expect(layout.captureView).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
  });

  it('supports a virtual capture area larger than the display', () => {
    const layout = createJobWindowLayout(
      { width: 1920, height: 1050 },
      { width: 2560, height: 1440 },
    );
    expect(layout.captureView).toEqual({ x: 0, y: 0, width: 2560, height: 1440 });
  });

  it('rejects an invalid work area', () => {
    expect(() => createJobWindowLayout({ width: 0, height: 100 })).toThrow('work area');
  });
});
