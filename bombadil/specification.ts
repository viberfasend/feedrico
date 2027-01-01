// Bombadil property-based specification for the Feedrico frontend.
//
// Bombadil explores the running app with random actions and checks these properties against
// every state it passes through. The app is served by `bombadil/server.mjs`, which injects
// `bombadil/mock-tauri.js` so the unmodified Tauri frontend boots against an in-memory Library
// (a plain browser has no `window.__TAURI_INTERNALS__` to talk to).
//
// The properties below restate, as invariants over *every* reachable state, the behaviours the
// example-based tests in `src/` pin down for one specific script:
//
//   - src/App.test.ts          keyboard reading, dialogs never stacking, Escape closing only the
//                              topmost layer
//   - src/lib/components/CommandPalette.test.ts   Ctrl+K opens, Escape closes
//   - src/lib/components/AddFeed.test.ts          a dialog stays open until it is dismissed
//   - src/lib/state.svelte.test.ts                the list reloads and settles after a View change
//
// Two kinds of properties are used:
//   - `always(...)` invariants: a condition that must hold in every single state, no matter
//     what random sequence of actions Bombadil performed to get there.
//   - action-correlated guarantees: a custom action is only *offered* while its precondition
//     holds (via `.when(...)`), so whenever Bombadil performs it the expected postcondition
//     follows deterministically. `lastAction` identifies which custom action produced a state.
//
// Note on imports: `extract` callbacks and custom-action handlers are serialized and run inside
// the browser, so they are written as self-contained plain JavaScript. The `always`/`now`/
// `eventually` closures run on the Node side and read the extracted cells through `.current`.

import { always, eventually, now } from "@antithesishq/bombadil";
import {
  actions,
  extract,
  registerCustomAction,
  weighted,
} from "@antithesishq/bombadil/browser";
import { defaultActions } from "@antithesishq/bombadil/browser/defaults";
import { lastAction } from "@antithesishq/bombadil/browser/defaults/actions";

// The default crash-freedom properties: no uncaught exceptions, no unhandled promise
// rejections, no console errors, no HTTP 4xx/5xx. These are the "the app never crashes"
// invariant. They are re-exported explicitly (rather than `export * from .../defaults`) so that
// `defaultActions` is not registered a second time next to the weighted generator below.
export {
  noConsoleErrors,
  noHttpErrorCodes,
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
} from "@antithesishq/bombadil/browser/defaults/properties";

// ---- Extracted state -------------------------------------------------------------------
// One extractor, run in the browser on every captured state, returning plain JSON. Keeping it to
// a single pass per state keeps the run fast.

const ui = extract((state) => {
  const d = state.document;
  // The slide-over reader carries role="dialog" too, but it is a reading surface, not a modal
  // (src/lib/overlays.ts excludes it the same way). The command palette is a command input
  // overlay, not a modal dialog — it can coexist with a dialog when a result opens one.
  const modalDialogs = Array.from(
    d.querySelectorAll('[role="dialog"]:not(.slide-over):not(.palette-dialog), [role="alertdialog"]'),
  );
  const rows = Array.from(d.querySelectorAll("#pane-list [role='option']"));
  const toasts = Array.from(d.querySelectorAll(".toast"));
  const accessibleName = (el) => {
    const label = el.getAttribute("aria-label");
    if (label && label.trim()) return label.trim();
    const labelledby = el.getAttribute("aria-labelledby");
    if (labelledby) {
      const text = labelledby
        .split(/\s+/)
        .map((id) => {
          const target = d.getElementById(id);
          return target ? target.textContent || "" : "";
        })
        .join(" ")
        .trim();
      if (text) return text;
    }
    const heading = el.querySelector(".dialog-title, h1, h2");
    return heading ? (heading.textContent || "").trim() : "";
  };
  return {
    shellPresent: !!d.querySelector("main.shell, #pane-list"),
    welcomePresent: !!d.querySelector("main.welcome"),
    modalCount: modalDialogs.length,
    modalNames: modalDialogs.map(accessibleName),
    rowCount: rows.length,
    blankRows: rows.filter((r) => !(r.textContent || "").trim()).length,
    selectedCount: rows.filter((r) => r.getAttribute("aria-selected") === "true").length,
    paletteOpen: !!d.querySelector(".palette-dialog [role='combobox']"),
    toastCount: toasts.length,
    toastsInLiveRegion: toasts.every((t) => t.closest("[role='status'], [aria-live]") !== null),
  };
});

// ---- Custom actions --------------------------------------------------------------------
// Each handler runs in the browser. Keys are dispatched on the focused element (not `window`)
// so the event bubbles through `document` — where bits-ui listens for Escape — and up to
// `window`, where the app's global shortcuts live, in the same capture/bubble order as real input.

const openPalette = registerCustomAction("openPalette", async (document, window) => {
  (document.activeElement || document.body).dispatchEvent(
    new window.KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }),
  );
});

const closePaletteWithEscape = registerCustomAction(
  "closePaletteWithEscape",
  async (document, window) => {
    (document.activeElement || document.body).dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  },
);

const closeDialogWithEscape = registerCustomAction(
  "closeDialogWithEscape",
  async (document, window) => {
    (document.activeElement || document.body).dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  },
);

const pressReadingKey = registerCustomAction(
  "pressReadingKey",
  async (document, window, key) => {
    (document.activeElement || document.body).dispatchEvent(
      new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  },
);

// Action generators. Each custom action is offered only while its precondition holds, which is
// what makes the action-correlated properties below deterministic rather than probabilistic.
const shellIdle = () =>
  ui.current.shellPresent && !ui.current.paletteOpen && ui.current.modalCount === 0;

const paletteShortcuts = actions(() => [openPalette()]).when(
  () => shellIdle(),
);

const paletteEscape = actions(() => [closePaletteWithEscape()]).when(
  () => ui.current.paletteOpen,
);

const dialogEscape = actions(() => [closeDialogWithEscape()]).when(
  () => ui.current.modalCount > 0 && !ui.current.paletteOpen,
);

const readingKeys = actions(() =>
  ["j", "k", "Enter", "ArrowDown", "ArrowUp", "v", "s", "m"].map((key) => pressReadingKey(key)),
).when(() => shellIdle());

// Default actions (clicks, typing, scrolling, navigation, waiting) carry most of the exploration;
// the custom generators steer some of it into the keyboard-first flows this app is built around.
export const feedricoActions = weighted([
  [6, defaultActions],
  [1, paletteShortcuts],
  [1, paletteEscape],
  [1, dialogEscape],
  [2, readingKeys],
]);

// ---- Properties ------------------------------------------------------------------------

/** True when the state was produced by the named custom action. */
const lastActionIs = (name) => {
  const a = lastAction.current;
  return typeof a === "object" && a !== null && "Custom" in a && a.Custom.name === name;
};

// "Modal dialogs never stack" (src/App.test.ts: Ctrl+K/Ctrl+, do not open over another dialog).
export const singleModalDialog = always(() => ui.current.modalCount <= 1);

// Every open dialog exposes an accessible name (docs/accessibility.md, WCAG 2.2 AA).
export const dialogsHaveAccessibleName = always(() =>
  ui.current.modalNames.every((name) => name !== ""),
);

// "The feed list always shows consistent data": no rendered Article row is blank.
export const articleRowsHaveText = always(() => ui.current.blankRows === 0);

// "Navigation state is consistent": at most one Article row is selected at a time.
export const singleSelectedRow = always(() => ui.current.selectedCount <= 1);

// Toasts are announced: every toast lives inside a live region (role="status"/aria-live).
export const toastsAreAnnounced = always(() => ui.current.toastsInLiveRegion);

// "Loading states eventually resolve": after load the app reaches an interactive screen (the
// ready shell or the Welcome screen), rather than sitting on a blank loading phase forever.
export const bootsToInteractive = eventually(
  () => ui.current.shellPresent || ui.current.welcomePresent,
).within(15, "seconds");

// "The command palette opens with Ctrl+K" (CommandPalette.test.ts). Offered only while the
// palette is closed and no dialog is open, so performing it always opens the palette.
export const ctrlKOpensPalette = always(
  now(() => lastActionIs("openPalette")).implies(
    eventually(() => ui.current.paletteOpen).within(2, "seconds"),
  ),
);

// "…and closes with Escape". Offered only while the palette is open.
export const escapeClosesPalette = always(
  now(() => lastActionIs("closePaletteWithEscape")).implies(
    eventually(() => !ui.current.paletteOpen).within(2, "seconds"),
  ),
);

// "Modal dialogs can always be closed" (AddFeed.test.ts, App.test.ts). Offered only while a
// non-palette dialog is open, so Escape always dismisses it.
export const escapeClosesDialog = always(
  now(() => lastActionIs("closeDialogWithEscape")).implies(
    eventually(() => ui.current.modalCount === 0).within(2, "seconds"),
  ),
);
