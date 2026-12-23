import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { createHostHtml } from '../src/electron/hostHtml.js';
import { WHIM_CLIENT_SCRIPT } from '../src/electron/clientScript.js';

describe('browser bridge scripts', () => {
  it('parses the Whim page client as JavaScript', () => {
    expect(() => new Script(WHIM_CLIENT_SCRIPT)).not.toThrow();
  });

  it('restricts host relay to the iframe and same origin', () => {
    const html = createHostHtml();
    expect(html).toContain('event.source !== iframe.contentWindow');
    expect(html).toContain('event.origin !== targetOrigin');
    expect(html).toContain("message.source !== 'whim-page'");
  });
});
