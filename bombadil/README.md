# Bombadil property-based tests

[Bombadil](https://antithesishq.github.io/bombadil/) explores the running frontend with random
actions and checks the invariants in [`specification.ts`](specification.ts) against every state it
passes through — instead of replaying one fixed script like the vitest suites in `src/`.

## Run

```sh
npm run test:bombadil          # builds, serves, explores for 120s; exit 0 = all properties held
node bombadil/run.mjs --time-limit 30s     # quicker iteration (needs `npm run build` first)
node bombadil/run.mjs --origin http://127.0.0.1:4173   # against an already-running server
```

The exit code is Bombadil's: `0` when every property held, `2` on a violation. On a violation the
trace can be stepped through with `bombadil browser inspect <trace>` (CI uploads it as the
`bombadil-trace` artifact).

## Why there is a mock

Feedrico is a Tauri shell: every piece of data crosses `window.__TAURI_INTERNALS__.invoke()`, which
does not exist in the plain Chrome that Bombadil drives. Without a backend the app would throw
during startup and never leave its loading phase. So:

- [`mock-tauri.js`](mock-tauri.js) installs an in-memory Library (Feeds, Folders, Articles) behind
  the same `invoke()`/`listen()` bridge the Rust core implements. Mutating commands update that
  state like the core would, which is what makes the state-consistency properties meaningful.
- [`server.mjs`](server.mjs) serves the production build from `dist/` and injects the mock into
  `index.html` as a classic `<script>` ahead of the deferred app module.
- [`run.mjs`](run.mjs) starts that server on a free port, runs Bombadil, and forwards the exit code.

The app source, `index.html` and `vite.config.ts` are deliberately untouched: the mock lives only
in this directory and only reaches a browser through `server.mjs`, so the Tauri build and
`vite preview` stay clean.

## The properties

`specification.ts` re-exports Bombadil's default crash-freedom properties (no uncaught exceptions,
unhandled rejections, console errors or HTTP errors) and adds invariants restated from the
example-based tests: dialogs never stack and always have an accessible name, no Article row renders
blank, at most one row is selected, toasts are announced, the app reaches an interactive screen,
and — via custom actions offered only while their precondition holds — Ctrl+K opens the command
palette and Escape closes the palette or the open dialog.
