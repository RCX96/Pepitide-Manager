import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = new Set([
  'index.html',
  'styles.css',
  'manifest.webmanifest',
  'service-worker.js',
  'favicon.ico',
  'favicon-hexagono.png',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png',
  'apple-touch-icon.png',
]);
const folders = new Set(['js', 'fonts', 'vendor', 'screenshots']);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
};

createServer(async (request, response) => {
  try {
    if (!['GET', 'HEAD'].includes(request.method)) return response.writeHead(405).end();
    const route =
      decodeURIComponent(new URL(request.url, 'http://localhost').pathname).slice(1) ||
      'index.html';
    const parts = route.split('/');
    if (
      parts.some((part) => !part || part.startsWith('.') || part.includes('\\')) ||
      !(files.has(route) || folders.has(parts[0]))
    )
      return response.writeHead(404).end();
    const path = resolve(root, route);
    if (!path.startsWith(resolve(root) + sep)) return response.writeHead(404).end();
    const buffer = await readFile(path);
    response.writeHead(200, {
      'Content-Type': mime[extname(path)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    response.end(request.method === 'HEAD' ? undefined : buffer);
  } catch {
    response.writeHead(404).end();
  }
}).listen(4173, '127.0.0.1');
