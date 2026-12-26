import { request as httpRequest } from 'node:http';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startWhimServer, type WhimServer } from '../src/electron/server.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function fixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'whim-server-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), '<h1>Whim</h1>');
  await writeFile(join(root, 'asset.txt'), '0123456789');
  await mkdir(join(root, '.git'));
  await writeFile(join(root, '.git', 'secret'), 'secret');
  return root;
}

describe('Whim local server', () => {
  it('serves index.html and static assets only on loopback', async () => {
    const root = await fixture();
    const server = await startWhimServer({ rootDir: root });
    cleanups.push(server.close);
    expect(server.origin.startsWith('http://127.0.0.1:')).toBe(true);
    await expect((await fetch(`${server.origin}/`)).text()).resolves.toBe('<h1>Whim</h1>');
    await expect((await fetch(`${server.origin}/asset.txt`)).text()).resolves.toBe('0123456789');
    expect((await fetch(`${server.origin}/.git/secret`)).status).toBe(404);
  });

  it('supports byte ranges and rejects invalid ranges', async () => {
    const root = await fixture();
    const server = await startWhimServer({ rootDir: root });
    cleanups.push(server.close);
    const response = await fetch(`${server.origin}/asset.txt`, { headers: { range: 'bytes=2-5' } });
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 2-5/10');
    await expect(response.text()).resolves.toBe('2345');
    expect((await fetch(`${server.origin}/asset.txt`, { headers: { range: 'bytes=20-30' } })).status).toBe(416);
  });

  it('serves the host route without exposing other Whim routes', async () => {
    const root = await fixture();
    const server = await startWhimServer({ rootDir: root, hostHtml: '<iframe src="/"></iframe>' });
    cleanups.push(server.close);
    await expect((await fetch(`${server.origin}/__whim/host`)).text()).resolves.toContain('<iframe');
    expect((await fetch(`${server.origin}/__whim/private`)).status).toBe(404);
  });

  it('injects and serves the Whim browser client', async () => {
    const root = await fixture();
    const server = await startWhimServer({
      rootDir: root,
      clientScript: 'window.__whimClient = true;',
    });
    cleanups.push(server.close);
    const html = await (await fetch(`${server.origin}/`)).text();
    expect(html).toContain('<script src="/__whim/client.js"></script>');
    await expect((await fetch(`${server.origin}/__whim/client.js`)).text()).resolves.toBe(
      'window.__whimClient = true;',
    );
  });

  it('does not follow symlinks outside the served root', async () => {
    const root = await fixture();
    const outside = await mkdtemp(join(tmpdir(), 'whim-outside-'));
    cleanups.push(() => rm(outside, { recursive: true, force: true }));
    await writeFile(join(outside, 'secret.txt'), 'secret');
    await symlink(join(outside, 'secret.txt'), join(root, 'link.txt'));
    const server = await startWhimServer({ rootDir: root });
    cleanups.push(server.close);
    expect((await fetch(`${server.origin}/link.txt`)).status).toBe(403);
  });

  it('keeps doctype first when injecting client script without a closing head tag', async () => {
    const root = await fixture();
    await writeFile(
      join(root, 'index.html'),
      '<!doctype html><html><!-- /__whim/client.js --><div>Hi</div></html>',
    );
    const server = await startWhimServer({
      rootDir: root,
      clientScript: 'window.__whimClient = true;',
    });
    cleanups.push(server.close);
    const html = await (await fetch(`${server.origin}/`)).text();
    expect(html.startsWith('<!doctype html><html><script src="/__whim/client.js"></script>')).toBe(
      true,
    );
  });

  it('does not duplicate the client script tag when already present', async () => {
    const root = await fixture();
    await writeFile(
      join(root, 'index.html'),
      '<!doctype html><html><head><script src="/__whim/client.js"></script></head></html>',
    );
    const server = await startWhimServer({
      rootDir: root,
      clientScript: 'window.__whimClient = true;',
    });
    cleanups.push(server.close);
    const html = await (await fetch(`${server.origin}/`)).text();
    expect(html.match(/\/__whim\/client\.js/g)).toHaveLength(1);
  });

  it('serves directory index.html when the directory name contains a percent sign', async () => {
    const root = await fixture();
    await mkdir(join(root, '100%'));
    await writeFile(join(root, '100%', 'index.html'), '<h1>Percent</h1>');
    await writeFile(join(root, 'PAGE.HTML'), '<h1>Upper</h1>');
    const server = await startWhimServer({
      rootDir: root,
      clientScript: 'window.__whimClient = true;',
    });
    cleanups.push(server.close);
    const percentRes = await fetch(`${server.origin}/100%25/`);
    expect(percentRes.status).toBe(200);
    expect(await percentRes.text()).toContain('<h1>Percent</h1>');
    const upperRes = await fetch(`${server.origin}/PAGE.HTML`);
    expect(upperRes.status).toBe(200);
    expect(upperRes.headers.get('cache-control')).toBe('no-store');
  });

  it('rejects requests with an unexpected Host header', async () => {
    const root = await fixture();
    const server = await startWhimServer({ rootDir: root });
    cleanups.push(server.close);
    const url = new URL(server.origin);
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = httpRequest(
        {
          hostname: url.hostname,
          port: url.port,
          path: '/',
          headers: { Host: 'evil.example' },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(403);
  });
});
