import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const MIME_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.ogg': 'audio/ogg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav',
  '.webm': 'video/webm',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
};

export interface WhimServerOptions {
  rootDir: string;
  hostHtml?: string;
  clientScript?: string;
}

export interface WhimServer {
  origin: string;
  close: () => Promise<void>;
}

function sendText(response: ServerResponse, status: number, text: string): void {
  response.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(text);
}

function isInside(root: string, candidate: string): boolean {
  const relation = relative(root, candidate);
  return relation === '' || (!relation.startsWith(`..${sep}`) && relation !== '..' && !isAbsolute(relation));
}

function parseRange(header: string | undefined, size: number): { start: number; end: number } | undefined | 'invalid' {
  if (!header) return undefined;
  const match = /^bytes=(\d+)-(\d*)$/.exec(header.trim());
  if (!match) return 'invalid';
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) {
    return 'invalid';
  }
  return { start, end: Math.min(end, size - 1) };
}

async function serveFile(
  request: IncomingMessage,
  response: ServerResponse,
  rootDir: string,
  pathname: string,
  clientScript?: string,
): Promise<void> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    sendText(response, 400, 'Bad request');
    return;
  }
  if (decoded.split('/').some((segment) => segment.startsWith('.'))) {
    sendText(response, 404, 'Not found');
    return;
  }

  const relativePath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const candidate = resolve(rootDir, relativePath);
  if (!isInside(rootDir, candidate)) {
    sendText(response, 403, 'Forbidden');
    return;
  }

  let realRoot: string;
  let realCandidate: string;
  try {
    [realRoot, realCandidate] = await Promise.all([realpath(rootDir), realpath(candidate)]);
  } catch {
    sendText(response, 404, 'Not found');
    return;
  }
  if (!isInside(realRoot, realCandidate)) {
    sendText(response, 403, 'Forbidden');
    return;
  }

  let info = await stat(realCandidate);
  if (info.isDirectory()) {
    const indexPath = join(realCandidate, 'index.html');
    try {
      info = await stat(indexPath);
      return serveFile(request, response, realRoot, relative(realRoot, indexPath), clientScript);
    } catch {
      sendText(response, 404, 'Not found');
      return;
    }
  }
  if (!info.isFile()) {
    sendText(response, 404, 'Not found');
    return;
  }

  const isIndexHtml =
    clientScript !== undefined &&
    extname(realCandidate).toLowerCase() === '.html' &&
    (relativePath === 'index.html' || relativePath.endsWith('/index.html'));
  if (isIndexHtml) {
    const original = await readFile(realCandidate, 'utf8');
    const script = '<script src="/__whim/client.js"></script>';
    const headIndex = original.toLowerCase().indexOf('</head>');
    const html = original.includes('/__whim/client.js')
      ? original
      : headIndex >= 0
        ? `${original.slice(0, headIndex)}${script}${original.slice(headIndex)}`
        : `${script}${original}`;
    const body = Buffer.from(html, 'utf8');
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.byteLength,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(request.method === 'HEAD' ? undefined : body);
    return;
  }

  const range = parseRange(request.headers.range, info.size);
  if (range === 'invalid') {
    response.writeHead(416, { 'Content-Range': `bytes */${info.size}` });
    response.end();
    return;
  }
  const start = range?.start ?? 0;
  const end = range?.end ?? info.size - 1;
  const length = info.size === 0 ? 0 : end - start + 1;
  const headers: Record<string, string | number> = {
    'Content-Type': MIME_TYPES[extname(realCandidate).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': length,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': extname(realCandidate) === '.html' ? 'no-store' : 'public, max-age=0',
  };
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`;
  response.writeHead(range ? 206 : 200, headers);
  if (request.method === 'HEAD' || length === 0) {
    response.end();
    return;
  }
  const stream = createReadStream(realCandidate, { start, end });
  stream.on('error', () => response.destroy());
  stream.pipe(response);
}

export async function startWhimServer(options: WhimServerOptions): Promise<WhimServer> {
  const rootDir = await realpath(resolve(options.rootDir));
  const server: Server = createServer((request, response) => {
    void (async () => {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        sendText(response, 405, 'Method not allowed');
        return;
      }
      const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (requestUrl.pathname === '/__whim/host' && options.hostHtml !== undefined) {
        const body = Buffer.from(options.hostHtml, 'utf8');
        response.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': body.byteLength,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        response.end(request.method === 'HEAD' ? undefined : body);
        return;
      }
      if (requestUrl.pathname === '/__whim/client.js' && options.clientScript !== undefined) {
        const body = Buffer.from(options.clientScript, 'utf8');
        response.writeHead(200, {
          'Content-Type': 'text/javascript; charset=utf-8',
          'Content-Length': body.byteLength,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        response.end(request.method === 'HEAD' ? undefined : body);
        return;
      }
      if (requestUrl.pathname.startsWith('/__whim/')) {
        sendText(response, 404, 'Not found');
        return;
      }
      await serveFile(request, response, rootDir, requestUrl.pathname, options.clientScript);
    })().catch(() => {
      if (!response.headersSent) sendText(response, 500, 'Internal server error');
      else response.destroy();
    });
  });

  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolveListen();
    });
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Whim server did not bind to a TCP port.');
  }

  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    },
  };
}
