// @vitest-environment happy-dom
// Suggest Feeds (#152): same-site discovery for one followed Feed. The dialog opens at once and
// says what it is doing; results can be followed (through the Add Feed path, into a chosen
// Folder) or dismissed one by one or all at once; failures and empty results are said plainly,
// in the dialog and as a toast. Bugs from 0.6.0 are named above their tests.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import source from './FeedSuggestions.svelte?raw';
import type { FeedNode, ListQuery, Sidebar, Suggestion } from '../api';

const feed = (id: number, title: string, siteUrl: string | null): FeedNode => ({
  id,
  title,
  siteUrl,
  unread: 0,
  lastError: null,
  lastSuccessAt: null,
  favicon: null,
});

const sidebar = (): Sidebar => ({
  allUnread: 0,
  starred: 0,
  today: 0,
  folders: [
    { id: 2, name: 'Tech', unread: 0, feeds: [feed(5, 'Rust Blog', 'https://blog.rust-lang.org/')] },
    { id: 3, name: 'Reading', unread: 0, feeds: [] },
  ],
  feeds: [feed(7, 'No Site', null)],
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}
let pending = deferred<Suggestion[]>();

const mockApi = {
  startup: vi.fn(async () => ({ kind: 'welcome', defaultPath: '' })),
  recentLibraries: vi.fn(async () => [] as string[]),
  onRefreshProgress: vi.fn(async () => () => {}),
  onMediaCached: vi.fn(async () => () => {}),
  onArticlesPruned: vi.fn(async () => () => {}),
  onFerricoExportProgress: vi.fn(async () => () => {}),
  count: vi.fn(async (_q: ListQuery) => 0),
  list: vi.fn(async (_q: ListQuery, _o: number, _l: number) => []),
  refresh: vi.fn(async () => true),
  sidebar: vi.fn(async (): Promise<Sidebar> => sidebar()),
  info: vi.fn(async () => ({ path: '/lib', name: 'Lib', formatVersion: 3, feedCount: 2, portable: false })),
  suggestFeeds: vi.fn((_feedId: number) => pending.promise),
  addFeed: vi.fn(async (_url: string, _title: string, _site: string | null, _folder: number | null) => ({
    kind: 'added' as const,
    feedId: 40,
  })),
};

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  api: mockApi,
}));

const { app } = await import('../state.svelte');
const { feedSuggestions } = await import('../feed-suggestions.svelte');
const { assist } = await import('../assistant-state.svelte');
const { default: App } = await import('../../App.svelte');

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const flush = async () => {
  flushSync();
  await settle();
  flushSync();
};
const dialog = () => document.querySelector('.feed-suggestions-dialog');
const text = () => dialog()?.textContent?.replace(/\s+/g, ' ') ?? '';
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('.feed-suggestions-dialog button')].find(
    (b) => b.getAttribute('aria-label') === name || b.textContent?.trim() === name,
  );
const toasts = () => app.toasts.map((t) => t.message);

const POSTS = { url: 'https://blog.rust-lang.org/feed.xml', title: 'Posts' };
const INSIDE = { url: 'https://blog.rust-lang.org/inside-rust/feed.xml', title: 'Inside Rust' };

let mounted: ReturnType<typeof mount> | null = null;

async function mountApp() {
  mounted = mount(App, { target: document.body });
  await settle();
  app.phase = 'ready';
  app.sidebar = sidebar();
  flushSync();
}

/** Runs "Suggest Feeds…" from the command palette for the selected Feed, as a user would. */
async function runFromPalette() {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
  await flush();
  const input = document.getElementById('palette-input') as HTMLInputElement;
  input.value = 'suggest feeds';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await flush();
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  await flush();
}

beforeEach(() => {
  vi.clearAllMocks();
  pending = deferred<Suggestion[]>();
  app.toasts = [];
  app.selection = { kind: 'feed', id: 5 };
  app.selectedIndex = null;
  app.paletteOpen = false;
  feedSuggestions.reset();
});

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = null;
  feedSuggestions.reset();
  document.body.innerHTML = '';
});

describe('Suggest Feeds', () => {
  // Bug (0.6.0): running it from the palette did nothing visible: the store never opened
  // its dialog, so the request ran (or failed) unseen.
  it('opens the dialog at once and says where it is looking', async () => {
    await mountApp();
    await runFromPalette();
    expect(dialog(), 'dialog is open while discovery runs').not.toBeNull();
    expect(text()).toContain('Looking for Feeds on blog.rust-lang.org');
    expect(mockApi.suggestFeeds).toHaveBeenCalledWith(5);
  });

  it('lists what was found and follows one into the source Feed’s Folder', async () => {
    await mountApp();
    feedSuggestions.start(5);
    await flush();
    pending.resolve([POSTS, INSIDE]);
    await flush();
    expect(text()).toContain('Posts');
    expect(text()).toContain('Inside Rust');
    expect(toasts()).toContain('Found 2 new Feeds on blog.rust-lang.org');

    button('Follow Posts')!.click();
    await flush();
    expect(mockApi.addFeed).toHaveBeenCalledWith(POSTS.url, 'Posts', null, 2);
    expect(toasts()).toContain('Added Posts');
    // It stays listed, marked as followed, so the list doesn't jump under the pointer.
    expect(button('Following Posts')?.disabled).toBe(true);
  });

  it('follows into the Folder chosen in the dialog', async () => {
    await mountApp();
    feedSuggestions.start(5);
    pending.resolve([POSTS]);
    await flush();
    const select = document.querySelector<HTMLSelectElement>('.feed-suggestions-dialog select')!;
    select.value = '3';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    button('Follow Posts')!.click();
    await flush();
    expect(mockApi.addFeed).toHaveBeenCalledWith(POSTS.url, 'Posts', null, 3);
  });

  // Bug (0.6.0): Follow hid the suggestion before adding it, so a failed add made it vanish.
  it('keeps a suggestion whose Follow failed, and says why', async () => {
    mockApi.addFeed.mockRejectedValueOnce({ kind: 'network', message: 'HTTP 500' });
    await mountApp();
    feedSuggestions.start(5);
    pending.resolve([POSTS]);
    await flush();
    button('Follow Posts')!.click();
    await flush();
    expect(button('Follow Posts'), 'still offered').toBeDefined();
    expect(toasts().some((t) => t.includes('HTTP 500'))).toBe(true);
  });

  it('dismisses one, and all at once', async () => {
    await mountApp();
    feedSuggestions.start(5);
    pending.resolve([POSTS, INSIDE]);
    await flush();
    button('Dismiss Posts')!.click();
    await flush();
    expect(text()).not.toContain('Posts');
    expect(text()).toContain('Inside Rust');
    button('Dismiss all')!.click();
    await flush();
    expect(text()).not.toContain('Inside Rust');
    expect(text()).toContain('Nothing left to follow');
  });

  // Bug (0.6.0): errors were shown only with an Assistant set up, and then misread as an
  // Assistant error kind; without one the dialog stayed blank.
  it('says plainly when the site can’t be reached, in the dialog and as a toast', async () => {
    await mountApp();
    feedSuggestions.start(5);
    pending.reject({ kind: 'network', message: 'timed out' });
    await flush();
    expect(text()).toContain('Couldn’t look for Feeds on blog.rust-lang.org');
    expect(text()).toContain('timed out');
    expect(toasts().some((t) => t.startsWith('Couldn’t look for Feeds') && t.includes('timed out'))).toBe(true);
  });

  it('runs the same search again after an error', async () => {
    await mountApp();
    feedSuggestions.start(5);
    pending.reject({ kind: 'network', message: 'timed out' });
    await flush();
    pending = deferred<Suggestion[]>();
    button('Try again')!.click();
    await flush();
    expect(mockApi.suggestFeeds).toHaveBeenCalledTimes(2);
    expect(mockApi.suggestFeeds).toHaveBeenLastCalledWith(5);
    expect(text()).toContain('Looking for Feeds on blog.rust-lang.org');
    expect(button('Try again')).toBeUndefined();
  });

  // Bug (0.7.0): Dismiss removed the focused button, so a keyboard user lost their place.
  it('keeps the focus in the list while dismissing, then moves it to Close', async () => {
    await mountApp();
    feedSuggestions.start(5);
    pending.resolve([POSTS, INSIDE]);
    await flush();
    button('Dismiss Posts')!.focus();
    button('Dismiss Posts')!.click();
    await flush();
    expect(document.activeElement).toBe(button('Dismiss Inside Rust'));
    button('Dismiss Inside Rust')!.click();
    await flush();
    expect(document.activeElement).toBe(button('Close'));
  });

  // Bug (0.7.0): Follow disabled the focused button; the focus jumped to the Folder select, where
  // the next arrow key silently changed the Folder.
  it('keeps the focus on the row that was followed', async () => {
    await mountApp();
    feedSuggestions.start(5);
    pending.resolve([POSTS, INSIDE]);
    await flush();
    button('Follow Inside Rust')!.focus();
    button('Follow Inside Rust')!.click();
    await flush();
    expect(document.activeElement?.closest('li')?.textContent).toContain('Inside Rust');
  });

  it('moves the focus to Close after Dismiss all', async () => {
    await mountApp();
    feedSuggestions.start(5);
    pending.resolve([POSTS, INSIDE]);
    await flush();
    button('Dismiss all')!.focus();
    button('Dismiss all')!.click();
    await flush();
    expect(document.activeElement).toBe(button('Close'));
  });

  // Bugs (0.7.0), only visible with a real layout, so the rules themselves are guarded: one long
  // title or address widened every row and pushed Follow and Dismiss out of the dialog; and the
  // dialog grew from its middle when the results came in.
  it('keeps the buttons in view and the dialog at one height', () => {
    const rule = (selector: string) =>
      [...source.matchAll(/^ {2}(\S[^{}]*?) \{([^}]*)\}/gm)]
        .filter((m) => m[1]!.split(/,\s*/).includes(selector))
        .map((m) => m[2])
        .join('\n');
    expect(rule('.suggestions')).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(rule(':global(div.dialog.feed-suggestions-dialog)')).toMatch(/^\s*height: min\(var\(--dialog-list-height\)/m);
  });

  it('says when the site offers nothing new', async () => {
    await mountApp();
    feedSuggestions.start(5);
    pending.resolve([]);
    await flush();
    expect(text()).toContain('No new Feeds found on blog.rust-lang.org');
    expect(toasts()).toContain('No new Feeds found on blog.rust-lang.org');
  });

  it('throws away a result that arrives after the dialog was closed', async () => {
    await mountApp();
    feedSuggestions.start(5);
    await flush();
    button('Cancel')!.click();
    await flush();
    pending.resolve([POSTS]);
    await flush();
    expect(dialog()).toBeNull();
    expect(feedSuggestions.suggestions).toEqual([]);
    expect(toasts()).toEqual([]);
  });

  it('is offered in the palette only while a Feed is selected', async () => {
    await mountApp();
    app.selection = { kind: 'allUnread' };
    flushSync();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
    await flush();
    const labels = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? '');
    expect(labels.some((l) => l.includes('Suggest Feeds'))).toBe(false);
  });

  it('is offered in a Feed’s context menu and starts for that Feed', async () => {
    await mountApp();
    app.selection = { kind: 'allUnread' };
    flushSync();
    const row = [...document.querySelectorAll<HTMLButtonElement>('button.row')].find(
      (b) => b.textContent?.includes('Rust Blog'),
    )!;
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
    await flush();
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) =>
      m.textContent?.includes('Suggest Feeds…'),
    );
    expect(item, 'menu entry').toBeDefined();
    item!.click();
    await flush();
    expect(mockApi.suggestFeeds).toHaveBeenCalledWith(5);
    expect(dialog()).not.toBeNull();
  });

  // #152 phase 2: the Library-wide Assistant entry exists only with an accepted setup (ADR 0005).
  it('offers "Assistant: Suggest new Feeds…" in the palette only with an Assistant set up', async () => {
    await mountApp();
    const labels = async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
      await flush();
      const found = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? '');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
      await flush();
      return found;
    };
    expect((await labels()).some((l) => l.includes('Suggest new Feeds'))).toBe(false);
    assist.setup = { kind: 'claudeCode', path: '/bin/claude', model: null, disclosureAccepted: true };
    flushSync();
    expect((await labels()).some((l) => l.includes('Assistant: Suggest new Feeds…'))).toBe(true);
    assist.reset();
  });
});
