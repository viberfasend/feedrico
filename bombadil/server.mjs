// Static server for Bombadil: serves the production build in `dist/` the way `vite preview`
// would, except that it injects `bombadil/mock-tauri.js` into `index.html` ahead of the app
// module. The mock installs the in-memory Tauri IPC bridge (see mock-tauri.js) before the
// deferred app bundle runs, which is what lets the unmodified frontend boot in plain Chrome.
//
// The app source, `index.html` and `vite.config.ts` are deliberately untouched: the mock lives
// entirely in `bombadil/` and only ever reaches a browser through this server, so the Tauri
// build and `vite preview` stay clean.
//
// Usage:
//   node bombadil/server.mjs [port]     # serves until Ctrl-C (default port 4173)
//   import { start } from './server.mjs' # used by run.mjs; port 0 lets the OS pick a free one

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = fileURLToPath(new URL('../', import.meta.url));
const dist = join(root, 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

/** The built index.html with the mock injected as a classic script before the app module. */
async function injectedIndex() {
  const html = await readFile(join(dist, 'index.html'), 'utf8');
  const tag = '<script src="/bombadil/mock-tauri.js"></script>';
  // A classic (non-module) script runs during parsing, before the deferred module bundle, so the
  // IPC bridge exists by the time main.ts mounts the app. Inject right after <head>.
  if (html.includes(tag)) return html;
  return html.replace(/<head>/i, `<head>\n    ${tag}`);
}

async function resolveFile(urlPath) {
  // Serve the mock from this directory; everything else from the build output.
  if (urlPath === '/bombadil/mock-tauri.js') {
    return { file: join(here, 'mock-tauri.js'), type: MIME['.js'] };
  }
  const clean = normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, '');
  let file = join(dist, clean);
  try {
    const { stat } = await import('node:fs/promises');
    const info = await stat(file);
    if (info.isDirectory()) file = join(file, 'index.html');
    return { file, type: MIME[extname(file)] || 'application/octet-stream' };
  } catch {
    return null;
  }
}

export async function start(port = 0) {
  const indexHtml = await injectedIndex();

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://localhost');
    let path = url.pathname;

    try {
      if (path === '/' || path === '/index.html') {
        res.writeHead(200, { 'content-type': MIME['.html'] });
        res.end(indexHtml);
        return;
      }
      const resolved = await resolveFile(path);
      if (resolved) {
        const body = await readFile(resolved.file);
        res.writeHead(200, { 'content-type': resolved.type });
        res.end(body);
        return;
      }
      // SPA fallback: the app has no router, but a reload on any path should still boot it.
      res.writeHead(200, { 'content-type': MIME['.html'] });
      res.end(indexHtml);
    } catch (error) {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(String(error));
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  return {
    server,
    port: actualPort,
    origin: `http://127.0.0.1:${actualPort}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// Run standalone: `node bombadil/server.mjs [port]`.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.argv[2] || 4173);
  const { origin } = await start(port);
  console.log(`Bombadil server serving ${dist} at ${origin}`);
  console.log('Press Ctrl-C to stop.');
}
