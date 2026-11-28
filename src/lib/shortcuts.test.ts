import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ariaKeyshortcuts, formatKey, formatShortcut, shortcuts, type ShortcutId } from './shortcuts';

describe('shortcuts display table', () => {
  it('renders Ctrl on other platforms and symbols on macOS', () => {
    expect(formatShortcut('palette', false)).toBe('Ctrl+K');
    expect(formatShortcut('palette', true)).toBe('⌘K');
    expect(formatShortcut('settings', false)).toBe('Ctrl+,');
    expect(formatShortcut('settings', true)).toBe('⌘,');
    expect(formatShortcut('markAllRead', false)).toBe('Shift+A');
    expect(formatShortcut('markAllRead', true)).toBe('⇧A');
  });

  it('leaves single keys alone and shortens named ones', () => {
    expect(formatShortcut('star', false)).toBe('s');
    expect(formatShortcut('star', true)).toBe('S');
    expect(formatShortcut('close', false)).toBe('Esc');
    expect(formatKey('ArrowDown', false)).toBe('↓');
    expect(formatShortcut('panes', false)).toBe('F6');
  });

  it('gives aria-keyshortcuts the W3C key names', () => {
    expect(ariaKeyshortcuts('palette', false)).toBe('Control+K');
    expect(ariaKeyshortcuts('palette', true)).toBe('Meta+K');
    expect(ariaKeyshortcuts('markAllRead', false)).toBe('Shift+A');
    expect(ariaKeyshortcuts('next', false)).toBe('j');
    expect(ariaKeyshortcuts('close', false)).toBe('Escape');
  });

  it('accepts a raw key for the few keys without an id', () => {
    expect(formatShortcut('Mod+Z', false)).toBe('Ctrl+Z');
  });

  // The table only describes App.svelte's key handling; this keeps the two from drifting.
  it('covers every key App.svelte handles', () => {
    const app = readFileSync(new URL('../App.svelte', import.meta.url), 'utf8');
    const block = app.slice(app.indexOf('const actions'), app.indexOf("if (event.key === ' ')"));
    const handled = [...block.matchAll(/^\s+(?:'([^']+)'|(\w+)):\s*\(\)/gm)].map((m) => m[1] ?? m[2] ?? '');
    expect(handled.length).toBeGreaterThan(10);
    const keys = new Set(Object.values(shortcuts).map((s) => s.key));
    // Arrow keys move spatially in grid Layouts and are documented elsewhere.
    // A shifted letter is handled as its capital (`A`) and listed as `Shift+A`.
    for (const key of handled.filter((k) => k && !k.startsWith('Arrow')).map((k) => (/^[A-Z]$/.test(k) ? `Shift+${k}` : k))) {
      expect(keys.has(key), `${key} is in the table`).toBe(true);
    }
    for (const id of ['palette', 'settings', 'panes'] satisfies ShortcutId[]) expect(shortcuts[id]).toBeDefined();
  });
});
