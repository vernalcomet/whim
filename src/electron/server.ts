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

const CLIENT_SCRIPT_PATH = '/__whim/client.js';
const CLIENT_SCRIPT_TAG = `<script src="${CLIENT_SCRIPT_PATH}"></script>`;
const CLIENT_SCRIPT_PATTERN = /<script\b[^>]*\bsrc\s*=\s*(?:"\/__whim\/client\.js"|'\/__whim\/client\.js'|\/__whim\/client\.js)(?=[\s/>])/i;

function injectClientScript(original: string): string {
  const withoutComments = original.replace(/<!--[\s\S]*?-->/g, '');
  if (CLIENT_SCRIPT_PATTERN.test(withoutComments)) return original;

  const headClose = /<\/head\s*>/i.exec(original);
  if (headClose) {
    return `${original.slice(0, headClose.index)}${CLIENT_SCRIPT_TAG}${original.slice(headClose.index)}`;
  }
  const htmlOpen = /<html\b[^>]*>/i.exec(original);
  if (htmlOpen) {
    const insertAt = htmlOpen.index + htmlOpen[0].length;
    return `${original.slice(0, insertAt)}${CLIENT_SCRIPT_TAG}${original.slice(insertAt)}`;
  }
  const doctype = /<!doctype\b[^>]*>/i.exec(original);
  if (doctype) {
    const insertAt = doctype.index + doctype[0].length;
    return `${original.slice(0, insertAt)}${CLIENT_SCRIPT_TAG}${original.slice(insertAt)}`;
  }
  return `${CLIENT_SCRIPT_TAG}${original}`;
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

  let relativePath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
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
      const realIndex = await realpath(indexPath);
      if (!isInside(realRoot, realIndex)) {
        sendText(response, 403, 'Forbidden');
        return;
      }
      const indexInfo = await stat(realIndex);
      if (!indexInfo.isFile()) {
        sendText(response, 404, 'Not found');
        return;
      }
      realCandidate = realIndex;
      info = indexInfo;
      relativePath = relative(realRoot, realIndex).replaceAll(sep, '/');
    } catch {
      sendText(response, 404, 'Not found');
      return;
    }
  } else if (!info.isFile()) {
    sendText(response, 404, 'Not found');
    return;
  }

  const extension = extname(realCandidate).toLowerCase();
  const isIndexHtml =
    clientScript !== undefined &&
    extension === '.html' &&
    (relativePath === 'index.html' || relativePath.endsWith('/index.html'));
  if (isIndexHtml) {
    const original = await readFile(realCandidate, 'utf8');
    const body = Buffer.from(injectClientScript(original), 'utf8');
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
    'Content-Type': MIME_TYPES[extension] ?? 'application/octet-stream',
    'Content-Length': length,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': extension === '.html' ? 'no-store' : 'public, max-age=0',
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
  let expectedHost = '';
  const server: Server = createServer((request, response) => {
    void (async () => {
      if (request.headers.host && request.headers.host.toLowerCase() !== expectedHost) {
        sendText(response, 403, 'Forbidden');
        return;
      }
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
  expectedHost = `127.0.0.1:${address.port}`;

  return {
    origin: `http://${expectedHost}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    },
  };
}
