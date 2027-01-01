// Runs the Bombadil property-based test against the production build.
//
//   node bombadil/run.mjs [--time-limit 120s] [--origin http://127.0.0.1:PORT]
//
// Without `--origin`, this starts `bombadil/server.mjs` on an OS-assigned free port (serving
// `dist/` with the Tauri mock injected), runs Bombadil against it, and shuts the server down
// afterwards. With `--origin`, it tests an already-running server instead. The process exits with
// Bombadil's exit code: 0 when every property held, 2 on a property violation.
//
// `dist/` must exist first (`npm run build`); the `test:bombadil` script chains that.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { start } from './server.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
};
const timeLimit = flag('time-limit', '120s');
const originArg = flag('origin', null);
// GitHub-hosted Ubuntu runners restrict the namespaces Chromium needs, so CI passes
// `--no-sandbox` (the bombadil-action defaults it on for the same reason). Harmless locally.
const noSandbox = args.includes('--no-sandbox');
// Optional trace file to write (CI uploads it on failure so a violation can be inspected with
// `bombadil browser inspect <trace>`).
const outputPath = flag('output-path', null);

if (!existsSync(join(root, 'dist', 'index.html'))) {
  console.error('bombadil: dist/index.html not found — run `npm run build` first.');
  process.exit(1);
}

let server = null;
let origin = originArg;
if (!origin) {
  server = await start(0); // port 0: the OS assigns a free port
  origin = server.origin;
}

console.log(`bombadil: testing ${origin} (time limit ${timeLimit})`);

const bombadilArgs = [
  'bombadil',
  'browser',
  'test',
  origin,
  join(root, 'bombadil', 'specification.ts'),
  '--headless',
  '--time-limit',
  timeLimit,
  '--exit-on-violation',
];
if (noSandbox) bombadilArgs.push('--no-sandbox');
if (outputPath) {
  // Bombadil does not create the output directory itself.
  mkdirSync(dirname(outputPath), { recursive: true });
  bombadilArgs.push('--output-path', outputPath, '--output-path-overwrite');
}

const child = spawn('npx', bombadilArgs, { cwd: root, stdio: 'inherit' });

const exitCode = await new Promise((resolve) => {
  child.on('close', (code) => resolve(code ?? 1));
  child.on('error', (error) => {
    console.error(`bombadil: failed to start: ${error.message}`);
    resolve(1);
  });
});

if (server) await server.close();
process.exit(exitCode);
