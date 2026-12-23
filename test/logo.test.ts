import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { WHIM_LOGO_DATA_URI } from '../src/electron/logo.js';
import { PROGRESS_PROTOTYPE_HTML } from '../src/electron/prototypeHtml.js';
import { createProgressHtml } from '../src/electron/progressHtml.js';

describe('Whim logo asset', () => {
  it('replaces the text logo in both progress interfaces', () => {
    for (const html of [createProgressHtml(), PROGRESS_PROTOTYPE_HTML]) {
      expect(html).toContain(`<img class="logo" src="${WHIM_LOGO_DATA_URI}" alt="Whim" />`);
      expect(html).not.toContain('<div class="logo">WHIM</div>');
    }
  });

  it('embeds the SVG copied into the project assets directory', async () => {
    const source = await readFile(new URL('../assets/whim_logo.svg', import.meta.url), 'utf8');
    const encoded = WHIM_LOGO_DATA_URI.replace(/^data:image\/svg\+xml;base64,/, '');
    expect(Buffer.from(encoded, 'base64').toString('utf8')).toBe(source);
  });
});
