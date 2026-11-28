# Design Review: Bigger, clearer actions

**Date:** 2026-11-28
**Branch:** `design/bigger-actions`
**Status:** Design decided; implementation on the branch

The request: *"Rethink the UI CTA icons/buttons. Make them bigger, easier to see, not in the
top right corner super small. Research how to do this depending on where you are, which user."*

## Method

1. **Audit** of every action in the app, measured in Chrome with the mock IPC at 1280 and 880 px,
   both themes, both densities.
2. **Research:** WCAG 2.2 (2.5.8, 2.5.5, 1.4.11, 2.5.3), GNOME HIG / libadwaita, Apple HIG,
   Fluent / WinUI CommandBar, NN/g on icon usability and Fitts's law; how NetNewsWire, Reeder,
   Readwise Reader, Feedly, Inoreader, Miniflux, NewsFlash, Thunderbird and Apple Mail place
   their actions.
3. **Two rival designs:** A, "actions where the work is" (placement and hierarchy), and B, "a size
   system that adapts predictably" (tokens, component, settings). This document merges them.

## Findings on `main`

- Every action is a 32×32 (28 compact) ghost button with a hard-coded 16 px glyph drawn at a
  1.2 px stroke, in the muted text colour, with no resting fill and no label. Contrast passes
  (6.1:1 light) but the buttons read as decoration. GNOME's own header buttons are ~34 px.
- The Reader's Star / Mark read / Open / Save sit flush right; in Cards, Magazine and Gallery the
  slide-over is pinned to the window edge, so they land in the **window's top-right corner**.
  Prev/next sit at the far left; the middle is empty.
- The list header has three identical icons: the Layout glyph (reads as a hamburger), Mark all
  as read (a plain tick, no key) and Refresh.
- The sidebar footer hides Settings behind `⋯`; Theme (rare) looks exactly like Add Feed; the
  command palette has no visible entry.
- Mark read (tick) and Mark unread (hollow circle) show the action, not the state; Star shows the
  state.
- Below 24 px: code-block Copy, the toast action, chip close glyphs.
- Nothing is hover-only. No Layout has per-row actions.

## Principles

1. **Act where you look.** An action sits beside the object it changes: Article actions on the
   Article's reading column, View actions on the View heading, Library actions in the sidebar.
   A pane corner inside a window gets none of Fitts's screen-edge benefit.
2. **The hit box is the button, and the glyph grows with it.** No action under 32 px in any
   density; the glyph is ~55% of the box.
3. **Frequent actions look like buttons at rest** (tonal fill, full-strength ink). Hierarchy comes
   from style, not size: at most one accent button per screen, never in a pane toolbar.
4. **Words where there is room, icons where there isn't, decided by pane width alone.** Labels drop
   in a fixed priority order through container queries; overflow only after every label is gone.
5. **A toggle shows state.** One name, `aria-pressed`, filled glyph when on.
6. **Explicit preferences, no guessing.** Size and labels are settings; pane width is the only
   automatic input. No `pointer: coarse` sniffing (WebKitGTK reports it without a touch screen),
   no usage-based reordering.
7. **Every tooltip and menu row teaches its key.** Nothing is reachable only by hover.

## The system

### Sizes (tokens, per density)

| Token | Compact | Comfortable | **Large** (new) |
|---|---|---|---|
| `action.size` (hit box) | 32 | 36 | 44 |
| `action.glyph` | 18 | 20 | 24 |
| `action.paddingInline` | 7 | 8 | 10 |
| `action.innerGap` (glyph ↔ label) | 6 | 6 | 8 |
| `action.labelSize` | 13 | 14 | 16 |
| `action.gap` (between buttons) | 4 | 6 | 8 |
| `action.bar.unit` (`em` of bar breakpoints) | 16 | 18 | 22 |
| bar height (size + 2 × padding-block) | 40 | 48 | 60 |
| `control.height` | 28 | 32 | 40 |
| `sidebar.row.height` | 26 | 32 | 40 |

Large also grows switches (44×24), slider thumbs (22) and splitters (12). Article rows, cards,
Magazine and Gallery keep their Comfortable geometry in Large, so the virtualised list budgets
don't change. `iconButton.size` becomes `{action.size}`, so every remaining `IconButton` grows.
Action glyphs draw with a 1.75 stroke (20-unit grid).

### Colours

Quiet ink moves from `text.muted` to `action.quiet.text` (paper.700 / dusk.100: 9.3:1 light,
12.8:1 dark on base). Secondary actions get a tonal resting fill (`action.secondary.*`). Pressed
toggles get an amber fill with a filled glyph (`action.pressed.*`). Disabled uses
`text.disabled` at full opacity, never `opacity: 0.6`. All text pairs go into
`tokens/contrast-pairs.json`.

### Components

- **`ActionButton`** (new): `label`, `ariaLabel` (starts with `label`), `icon`,
  `variant: primary | secondary | quiet | danger`, `pressed`, `disabled` (as `aria-disabled`,
  stays focusable), `shortcut`, `tooltip`, `labelMode: auto | never`, `priority: 1 | 2 | 3`,
  `chevron`. The accessible name never changes with width; the tooltip always shows name + key.
- **`ActionBar`** (new): `role="toolbar"`, a named `action-bar` size container whose font-size is
  `action.bar.unit`, so `em` breakpoints hold in every density.
- **`IconButton`** becomes a thin wrapper over `ActionButton` (`quiet`, `labelMode="never"`).
- **`Menu`**: trigger can be an `ActionButton`; rows gain a right-aligned `<kbd>` shortcut;
  `overflowOnly` trigger for a bar's More menu. This replaces the three hand-copied trigger looks
  (`ArticleList .tool`, `Sidebar .more`, `ReaderToolbar .assistant-trigger`).
- **`shortcuts.ts`**: one table of display strings for keys (`Ctrl+K` / `⌘K`), used by tooltips,
  menu rows, the palette and `aria-keyshortcuts`. Key handling in `App.svelte` stays as is.

### Adaptation

| Input | Rule |
|---|---|
| **Density** setting (Library) | Compact · Comfortable · **Large**. Large: "easier to hit with a touchpad, a touch screen or an unsteady hand". |
| **Button labels** setting (Library) | **With labels** (default) · Icons only. Labels still drop where a pane is too narrow. |
| Pane width | Per-bar container queries: all labels → priority-1 labels → icons only → priority-3 actions move into the bar's More menu (shown only then). Pure CSS. |
| Input modality | Not used. |

Both settings live in the Library next to theme and density, so they travel with the Carrier
and leave the Host's Library untouched. This is not a format change: a new setting key and a new
enum value. An older app reads `"large"` as Comfortable (the tolerant parser) and ignores
`buttonLabels`. Known cosmetic loss: if the Host saves any setting into the Carrier's Library
with an older app, density is written back as Comfortable.

## Regions

### Reader bar (docked and slide-over)

One cluster, left-packed and aligned with the reading column (same measure and padding as the
`<article>`), never pushed to the corner:

`[× Close]` (slide-over only) `[⌃][⌄]` ┆ `[★ Star]` `[○ Unread]` `[↗ Open]` `[⤴ Ferrico]` ┆ `[✦ Assistant ▾]` ┆ title (when room)

| Action | Variant | Label priority | Key |
|---|---|---|---|
| Close, Previous, Next | quiet, `labelMode="never"` | — | Esc, k, j |
| Star | secondary toggle | 1 | s |
| Unread (replaces Mark read/unread) | secondary toggle: hollow circle = Read, filled dot = Unread | 1 | m |
| Open (name "Open on ‹host›") | secondary | 1 | o |
| Save to Ferrico (new glyph `send`, not `bookmark`) | quiet | 3 (overflows) | b |
| Assistant menu (only when set up) | quiet, chevron | 3 (overflows) | — |

In a 1280 window Star sits beside the text (x ≈ 720 in the slide-over), not at the window edge.
The scrolled title shows only where the bar has room after the actions. Code-block Copy grows to
28 px with a resting tonal fill. The end-of-Article buttons show their key.

### Article list header

- **Row 1, the View:** heading · count · `[▤ List ▾]` View menu (glyph and **name** of the current
  Layout; name "View options: …" kept) · `[✓✓ Mark all read]` (new glyph `check-all`, new key
  **Shift+A**, Undo toast unchanged) · `[⟳]` Refresh (`r`). Refresh stays here because the
  sidebar can be hidden.
- **Row 2:** search at full width; the Assistant search button moves inside the field; `/` hint
  while empty.
- Header content is capped at 40rem and left-aligned in grid Layouts, so the actions never drift
  to the window's right edge.
- "New Articles · show" pill: 36 px tall.
- Empty states: one accent button (40 px) at most; "All caught up" / "Nothing here" offer
  Refresh.

### Sidebar

- **Header:** wordmark · `[+]` Add Feed (`a`).
- **Go to… row** under the header: glyph `goto`, label "Go to…", trailing `<kbd>Ctrl K</kbd>`.
  Opens the command palette (its first visible entry).
- **Footer:** the **Library name is the Library menu** (Import OPML, Export OPML, Back up, Open
  another Library, Broken Feeds, Suggest Folders, Theme radios: Follow system / Light / Dark) ·
  `[⚙]` Settings (`Ctrl+,`). The `⋯` menu and the sun button go away.
- Broken Feeds rows: `[↗]` Open website · `[Retry]` · `[Unsubscribe…]` (labelled; the bare `×`
  read as "dismiss").

### Layout rows and tiles

No per-row actions. Rows are listbox options (three Layouts use `<button role="option">`), so
nested buttons fail axe `nested-interactive`; per-row buttons also cost ~75 components per scroll
frame against the 60 fps budget. A delegated right-click Article menu is a follow-up.

### Toasts

The action becomes a real 32 px button; the dismiss timer pauses while the toast is hovered or
focused.

## Personas

| Persona | Gains | Watch |
|---|---|---|
| Newcomer | Labels on Star, Unread, Open, the View menu; visible Settings and Go to…; one clear first step | — |
| Archivist | Every key kept, `Shift+A` added, keys in every tooltip and menu; Compact fits more labels; "Icons only" for a quiet bar; no per-row DOM | Sees labels after the update (one setting) |
| Skimmer | Labelled, visible actions beside the text in the slide-over; tiles stay clean | Busier bar; only three tonal buttons, rest quiet |
| Carrier / Host | Settings travel with the Library; width is the only automatic input, so the same width looks the same everywhere | Older Host app shows Large as Comfortable |
| Offline Reader | Pure CSS; "Open on ‹host›" names the only network action | — |
| Motor spectrum | Large: 44 px (WCAG 2.5.5), 40 px rows and menus, 12 px splitters; Comfortable now 36 px | — |
| Vision spectrum | 20–24 px glyphs, heavier stroke, 9.3:1 ink, labels, fills | — |
| Attention spectrum | One hierarchy; toggles show state; nothing moves except by width; toasts wait | — |

## Follow-ups (not in this batch)

- Delegated right-click Article menu on rows and tiles.
- Chip close glyphs (12 px) and Segmented options in compact.
- `prefers-contrast: more`.
- Check `em` container-query breakpoints and `<kbd>` tooltips in WebView2 and WKWebView.
