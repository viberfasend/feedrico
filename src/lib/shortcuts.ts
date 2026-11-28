// The display table for keyboard shortcuts: one place that says which key does what, so
// tooltips, menu rows, the palette and aria-keyshortcuts never drift apart. Key *handling* stays
// in App.svelte (onKeydown); this file only describes it. A test keeps the two in step.

export type ShortcutId =
  | 'next'
  | 'previous'
  | 'scroll'
  | 'star'
  | 'read'
  | 'open'
  | 'save'
  | 'refresh'
  | 'addFeed'
  | 'search'
  | 'layout'
  | 'markAllRead'
  | 'close'
  | 'openReader'
  | 'palette'
  | 'settings'
  | 'panes';

export interface Shortcut {
  /** Canonical key: "j", "Escape", "Mod+K". `Mod` is Ctrl, or ⌘ on macOS. */
  key: string;
  /** What it does, as a short phrase for menus and docs. */
  label: string;
}

export const shortcuts: Record<ShortcutId, Shortcut> = {
  next: { key: 'j', label: 'Next Article' },
  previous: { key: 'k', label: 'Previous Article' },
  scroll: { key: 'Space', label: 'Scroll, then next Article' },
  star: { key: 's', label: 'Star' },
  read: { key: 'm', label: 'Mark read or unread' },
  open: { key: 'o', label: 'Open on the website' },
  save: { key: 'b', label: 'Save to Ferrico' },
  refresh: { key: 'r', label: 'Refresh' },
  addFeed: { key: 'a', label: 'Add Feed' },
  search: { key: '/', label: 'Search' },
  layout: { key: 'v', label: 'Cycle Layout' },
  // Handled by a later change; listed so the buttons that show it can already name the key.
  markAllRead: { key: 'Shift+A', label: 'Mark all as read' },
  close: { key: 'Escape', label: 'Close' },
  openReader: { key: 'Enter', label: 'Open the Reader' },
  palette: { key: 'Mod+K', label: 'Command palette' },
  settings: { key: 'Mod+,', label: 'Settings' },
  panes: { key: 'F6', label: 'Move between panes' },
};

/** True on macOS, where Mod is ⌘ and modifiers are drawn as symbols. */
export function isMac(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return /mac|iphone|ipad/i.test(nav.userAgentData?.platform ?? nav.platform ?? '');
}

const mac: Record<string, string> = { Mod: '⌘', Shift: '⇧', Alt: '⌥', Ctrl: '⌃' };
const names: Record<string, string> = { Escape: 'Esc', ArrowDown: '↓', ArrowUp: '↑', ArrowLeft: '←', ArrowRight: '→' };

/** Renders a canonical key for this platform: `Ctrl+K` / `⌘K`, `Shift+A` / `⇧A`, `Esc`. */
export function formatKey(key: string, onMac: boolean = isMac()): string {
  const parts = key.split('+').filter(Boolean);
  // A bare "+" key or "Mod++" would split to nothing; none of ours is one.
  const last = parts[parts.length - 1] ?? '';
  const base = names[last] ?? last;
  const mods = parts.slice(0, -1);
  if (onMac) return mods.map((m) => mac[m] ?? m).join('') + (base.length === 1 ? base.toUpperCase() : base);
  return [...mods.map((m) => (m === 'Mod' ? 'Ctrl' : m)), base].join('+');
}

const keyOf = (idOrKey: string): string => (idOrKey in shortcuts ? shortcuts[idOrKey as ShortcutId].key : idOrKey);

/** The text shown in a tooltip, menu row or <kbd>. Takes a ShortcutId, or a canonical key for
 * the few keys that have no id (it is rendered the same way). */
export function formatShortcut(idOrKey: ShortcutId | (string & {}), onMac: boolean = isMac()): string {
  return formatKey(keyOf(idOrKey), onMac);
}

const aria: Record<string, string> = { Space: 'Space', Mod: 'Control' };

/** Value for `aria-keyshortcuts`: `Control+K` (`Meta+K` on macOS), `Shift+A`, `j`. */
export function ariaKeyshortcuts(idOrKey: ShortcutId | (string & {}), onMac: boolean = isMac()): string {
  return keyOf(idOrKey)
    .split('+')
    .map((p) => (p === 'Mod' ? (onMac ? 'Meta' : 'Control') : (aria[p] ?? p)))
    .join('+');
}
