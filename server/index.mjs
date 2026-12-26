import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRoomApi } from './api.mjs';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const assetPattern = /^\/assets\/[\w.-]+\.(js|css|woff2|png|svg)$/;
const types = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  woff2: 'font/woff2',
  png: 'image/png',
  svg: 'image/svg+xml',
};

if (!existsSync(join(root, 'index.html'))) {
  console.error('Run npm run build before starting Blackjack Party.');
  process.exit(1);
}

const api = createRoomApi();
const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (request, response) => {
  api.middleware(request, response, () => {
    const path = request.url?.split('?')[0];
    const isIndex = path === '/' || path === '/index.html';
    const asset = path?.match(assetPattern);
    if ((!isIndex && !asset) || (request.method !== 'GET' && request.method !== 'HEAD')) {
      response.writeHead(404).end('Not found');
      return;
    }
    const file = join(root, isIndex ? 'index.html' : path.slice(1));
    const headers = {
      'Content-Type': types[isIndex ? 'html' : asset[1]],
      'Cache-Control': isIndex ? 'no-cache' : 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    };
    const stream = createReadStream(file);
    stream.once('error', () => {
      if (response.headersSent) response.destroy();
      else response.writeHead(404).end('Not found');
    });
    stream.once('open', () => {
      response.writeHead(200, headers);
      if (request.method === 'HEAD') {
        stream.destroy();
        response.end();
      } else stream.pipe(response);
    });
    response.once('close', () => stream.destroy());
  });
});

server.once('close', api.close);
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? '3000');
server.listen(port, host, () => console.log(`Blackjack Party listening on ${host}:${port}`));
