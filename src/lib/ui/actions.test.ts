// @vitest-environment happy-dom
// Contract tests for ActionButton, ActionBar and the Menu/Tooltip/IconButton changes built on it.
import { createRawSnippet, flushSync, mount, type Component, type ComponentProps } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ActionBar from './ActionBar.svelte';
import ActionButton from './ActionButton.svelte';
import IconButton from './IconButton.svelte';
import Tooltip from './Tooltip.svelte';
import ActionMenuFixture from './fixtures/ActionMenuFixture.svelte';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  document.body.innerHTML = '';
});

function mountToBody<C extends Component<any>>(component: C, props: ComponentProps<C>) {
  const c = mount(component, { target: document.body, props });
  flushSync();
  return c;
}
const button = () => document.body.querySelector('button')!;

describe('ActionButton', () => {
  it('names itself by ariaLabel, which starts with the visible label (WCAG 2.5.3)', () => {
    mountToBody(ActionButton, { label: 'Open', ariaLabel: 'Open on theverge.com', icon: 'external' });
    const name = button().getAttribute('aria-label')!;
    expect(name).toBe('Open on theverge.com');
    expect(name.startsWith(button().querySelector('.action-label')!.textContent!)).toBe(true);
  });

  it('falls back to the label as its name', () => {
    mountToBody(ActionButton, { label: 'Star', icon: 'star' });
    expect(button().getAttribute('aria-label')).toBe('Star');
  });

  it('is a toggle with a filled glyph when pressed, and keeps its name', () => {
    mountToBody(ActionButton, { label: 'Star', icon: 'star', pressed: true, variant: 'secondary' });
    expect(button().getAttribute('aria-pressed')).toBe('true');
    expect(button().getAttribute('aria-label')).toBe('Star');
    expect(button().querySelector('svg')!.getAttribute('fill')).toBe('currentColor');
  });

  it('is not a toggle when pressed is undefined, and draws an outline glyph when off', () => {
    mountToBody(ActionButton, { label: 'Add', icon: 'plus' });
    expect(button().hasAttribute('aria-pressed')).toBe(false);
    expect(button().querySelector('svg')!.getAttribute('fill')).toBe('none');
    document.body.innerHTML = '';
    mountToBody(ActionButton, { label: 'Star', icon: 'star', pressed: false });
    expect(button().getAttribute('aria-pressed')).toBe('false');
    expect(button().querySelector('svg')!.getAttribute('fill')).toBe('none');
  });

  it('ignores clicks when disabled but stays focusable and not natively disabled', () => {
    const onclick = vi.fn();
    mountToBody(ActionButton, { label: 'Previous Article', icon: 'up', disabled: true, onclick });
    const btn = button();
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.hasAttribute('disabled')).toBe(false);
    btn.focus();
    expect(document.activeElement).toBe(btn);
    btn.click();
    expect(onclick).not.toHaveBeenCalled();
  });

  it('fires onclick when enabled', () => {
    const onclick = vi.fn();
    mountToBody(ActionButton, { label: 'Star', icon: 'star', onclick });
    button().click();
    expect(onclick).toHaveBeenCalledTimes(1);
  });

  it('announces its key with aria-keyshortcuts', () => {
    mountToBody(ActionButton, { label: 'Star', icon: 'star', shortcut: 'star' });
    expect(button().getAttribute('aria-keyshortcuts')).toBe('s');
    document.body.innerHTML = '';
    mountToBody(ActionButton, { label: 'Go to', icon: 'goto', shortcut: 'palette' });
    expect(button().getAttribute('aria-keyshortcuts')).toMatch(/^(Control|Meta)\+K$/);
  });

  it('shows a label element in auto mode and none in never mode', () => {
    mountToBody(ActionButton, { label: 'Star', icon: 'star' });
    expect(button().querySelector('.action-label')?.textContent).toBe('Star');
    expect(button().dataset.labelMode).toBe('auto');
    expect(button().dataset.priority).toBe('1');
    document.body.innerHTML = '';
    mountToBody(ActionButton, { label: 'Star', icon: 'star', labelMode: 'never', priority: 3 });
    expect(button().querySelector('.action-label')).toBeNull();
    expect(button().dataset.labelMode).toBe('never');
    expect(button().dataset.priority).toBe('3');
  });

  it('shows the name and the formatted key in its tooltip', async () => {
    mountToBody(ActionButton, { label: 'Star', icon: 'star', shortcut: 'settings', tooltip: 'Star this Article' });
    button().dispatchEvent(new Event('focus'));
    button().focus();
    flushSync();
    await new Promise((resolve) => setTimeout(resolve, 600));
    const tip = document.querySelector('.tooltip');
    expect(tip, 'tooltip opens on focus').not.toBeNull();
    expect(tip!.textContent).toContain('Star this Article');
    expect(tip!.querySelector('kbd')!.textContent).toMatch(/^(Ctrl\+,|⌘,)$/);
    expect(tip!.closest('[data-bits-floating-content-wrapper]'), 'positioned').not.toBeNull();
  });
});

describe('ActionBar', () => {
  it('is a labelled toolbar', () => {
    mountToBody(ActionBar, { label: 'Article actions', children: createRawSnippet(() => ({ render: () => '<button>x</button>' })) });
    const bar = document.querySelector('[role="toolbar"]')!;
    expect(bar.getAttribute('aria-label')).toBe('Article actions');
    expect(bar.classList.contains('action-bar')).toBe(true);
  });
});

describe('IconButton', () => {
  it('stays a named, icon-only, quiet button for its callers', () => {
    const onclick = vi.fn();
    mountToBody(IconButton, { label: 'Close reader', title: 'Close (Esc)', icon: 'close', onclick });
    expect(button().getAttribute('aria-label')).toBe('Close reader');
    expect(button().querySelector('.action-label')).toBeNull();
    button().click();
    expect(onclick).toHaveBeenCalledTimes(1);
  });

  it('is aria-disabled, ignores clicks and keeps focus', () => {
    const onclick = vi.fn();
    mountToBody(IconButton, { label: 'Next Article', icon: 'down', disabled: true, onclick });
    expect(button().getAttribute('aria-disabled')).toBe('true');
    button().click();
    expect(onclick).not.toHaveBeenCalled();
  });

  it('toggles with aria-pressed', () => {
    mountToBody(IconButton, { label: 'Starred', icon: 'star', pressed: true });
    expect(button().getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Tooltip', () => {
  it('shows a key next to its text', async () => {
    mountToBody(Tooltip, { text: 'Refresh', shortcut: 'refresh', children: createRawSnippet(() => ({ render: () => '<span>r</span>' })) });
    button().focus();
    flushSync();
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(document.querySelector('.tooltip kbd')?.textContent).toBe('r');
  });
});

describe('Menu with rows and an action trigger', () => {
  async function open() {
    mountToBody(ActionMenuFixture, {});
    button().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    flushSync();
    await settle();
  }

  it('renders the trigger as an ActionButton that still opens a positioned menu', async () => {
    await open();
    expect(button().classList.contains('action')).toBe(true);
    expect(button().getAttribute('aria-label')).toBe('More actions');
    const menu = document.querySelector('[role="menu"]');
    expect(menu, 'the ActionButton trigger opens the menu').not.toBeNull();
    // Dropping wrapperProps leaves menus unplaced (past bug).
    expect(menu!.closest('[data-bits-floating-content-wrapper]')).not.toBeNull();
  });

  it('renders shortcuts as <kbd> and icons on rows', async () => {
    await open();
    const rows = [...document.querySelectorAll('[role="menuitem"]')];
    expect(rows.map((r) => r.querySelector('kbd')?.textContent ?? null)).toEqual([
      expect.stringMatching(/^r$|^R$/),
      expect.stringMatching(/^(Ctrl\+,|⌘,)$/),
      null,
    ]);
    expect(rows[0]!.querySelector('svg')).not.toBeNull();
    expect(rows[2]!.querySelector('svg')).toBeNull();
    expect(rows[0]!.getAttribute('aria-keyshortcuts')).toBe('r');
  });

  it('marks an overflow-only trigger for the region to hide', () => {
    mountToBody(ActionMenuFixture, { overflowOnly: true });
    expect(button().hasAttribute('data-overflow-only')).toBe(true);
  });
});
