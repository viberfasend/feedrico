// @vitest-environment happy-dom
// Library Health (#153): stale Feeds, Feeds without Articles and empty Folders, each in its own
// tab with its own actions. Feed actions (Retry, Unsubscribe) never touch Folders; removing
// empty Folders never touches Feeds and is one undoable step. Bugs from 0.6.0 are named above
// their tests.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DuplicateGroup, EmptyFolder, FeedHealth, ListQuery, Sidebar } from '../api';

const DAY = 24 * 60 * 60;
const now = Math.floor(Date.now() / 1000);

const health = (id: number, title: string, extra: Partial<FeedHealth> = {}): FeedHealth => ({
  id,
  title,
  url: `https://${id}.example/feed`,
  folderId: null,
  folderName: null,
  lastSuccessAt: now - DAY,
  newestArticleDate: now - DAY,
  articleCount: 10,
  starredCount: 0,
  isBroken: false,
  lastError: null,
  siteUrl: `https://${id}.example`,
  unread: 0,
  favicon: null,
  ...extra,
});

const feeds = (): FeedHealth[] => [
  health(1, 'Fresh Feed'),
  // Folder ids 2 and 3 are also Feed ids here, as in a real Library: ids are per table.
  health(2, 'Old Blog', { newestArticleDate: now - 400 * DAY, folderId: 9, folderName: 'Tech' }),
  health(3, 'Silent Podcast', { articleCount: 0, newestArticleDate: null }),
];
const folders = (): EmptyFolder[] => [
  { id: 2, name: 'Archive', position: 4 },
  { id: 3, name: 'Later', position: 5 },
];

const emptySidebar = (): Sidebar => ({ allUnread: 0, starred: 0, today: 0, folders: [], feeds: [] });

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
  sidebar: vi.fn(async (): Promise<Sidebar> => emptySidebar()),
  info: vi.fn(async () => ({ path: '/lib', name: 'Lib', formatVersion: 3, feedCount: 3, portable: false })),
  feedHealth: vi.fn(async () => feeds()),
  duplicateFeeds: vi.fn(async (): Promise<DuplicateGroup[]> => []),
  emptyFolders: vi.fn(async () => folders()),
  removeEmptyFolders: vi.fn(async () => folders()),
  restoreFolders: vi.fn(async (_f: EmptyFolder[]) => {}),
  unsubscribeFeeds: vi.fn(async (ids: number[]) => ids.length),
  moveFeedsToFolder: vi.fn(async (_ids: number[], _folderId: number | null) => {}),
  retryFeed: vi.fn(async (_id: number) => ({ error: null as string | null, newArticles: 0 })),
  openExternal: vi.fn(async (_url: string) => {}),
};

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  api: mockApi,
}));

const { app } = await import('../state.svelte');
const { default: App } = await import('../../App.svelte');

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const flush = async () => {
  for (let i = 0; i < 3; i++) {
    flushSync();
    await settle();
  }
  flushSync();
};
const dialog = () => document.querySelector('.library-health-dialog');
const text = () => dialog()?.textContent?.replace(/\s+/g, ' ') ?? '';
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('.library-health-dialog button')];
const button = (name: string) =>
  buttons().find((b) => b.getAttribute('aria-label') === name || b.textContent?.trim() === name);
const tab = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('.library-health-dialog [role="tab"]')].find((t) =>
    t.textContent?.trim().replace(/\s+/g, ' ').startsWith(label),
  );
/** The confirmation's own button, whatever it says after "Unsubscribe". */
const confirmButton = () =>
  [...document.querySelectorAll<HTMLButtonElement>('.library-health-dialog [aria-label="Confirm unsubscribe"] button')].at(-1)!;
const toasts = () => app.toasts.map((t) => t.message);

async function openTab(label: string) {
  const t = tab(label);
  expect(t, `tab ${label}`).toBeDefined();
  t!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
  t!.click();
  await flush();
}

let mounted: ReturnType<typeof mount> | null = null;

async function openDialog() {
  mounted = mount(App, { target: document.body });
  await settle();
  app.phase = 'ready';
  app.sidebar = emptySidebar();
  app.libraryHealthOpen = true;
  await flush();
  expect(dialog(), 'dialog is open').not.toBeNull();
}

beforeEach(() => {
  vi.clearAllMocks();
  app.toasts = [];
  app.libraryHealthOpen = false;
  app.selection = { kind: 'allUnread' };
  app.selectedIndex = null;
});

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = null;
  app.libraryHealthOpen = false;
  document.body.innerHTML = '';
});

describe('Library Health', () => {
  it('puts stale Feeds, Feeds without Articles and empty Folders in their own tabs', async () => {
    await openDialog();
    expect(tab('Stale Feeds 1')).toBeDefined();
    expect(tab('No Articles 1')).toBeDefined();
    expect(tab('Empty Folders 2')).toBeDefined();
    expect(tab('Duplicates 0')).toBeDefined();
    // The first tab lists only the stale Feed, with when it last published.
    expect(text()).toContain('Old Blog');
    expect(text()).not.toContain('Fresh Feed');
    expect(text()).not.toContain('Silent Podcast');
  });

  // Bug (0.6.0): the stale Feed's newest Article Date was labelled "oldest".
  it('says when a stale Feed last published', async () => {
    await openDialog();
    expect(text()).toMatch(/\d last Article/);
    expect(text()).not.toContain('oldest');
  });

  // Bug (0.6.0): "Remove All Empty Folders…" opened the *unsubscribe* confirmation with the
  // Folders' ids and called unsubscribe_feeds with them: the empty Folders stayed, and any
  // Feed whose id matched a Folder's id was unsubscribed with all its Articles.
  it('removes empty Folders without ever unsubscribing a Feed', async () => {
    await openDialog();
    await openTab('Empty Folders');
    expect(text()).toContain('Archive');
    expect(text()).toContain('Later');
    button('Remove 2 empty Folders')!.click();
    await flush();
    // The confirm step of old must not appear; Undo makes this safe.
    if (button('Unsubscribe from 2 Folders')) button('Unsubscribe from 2 Folders')!.click();
    await flush();
    expect(mockApi.unsubscribeFeeds).not.toHaveBeenCalled();
    expect(mockApi.removeEmptyFolders).toHaveBeenCalledTimes(1);
    expect(toasts()).toContain('Removed 2 empty Folders');
  });

  // Bug (0.6.0): the toast's Undo only reloaded the dialog; the Folders stayed gone.
  it('undoes removing empty Folders', async () => {
    await openDialog();
    await openTab('Empty Folders');
    button('Remove 2 empty Folders')!.click();
    await flush();
    const toast = app.toasts.find((t) => t.message === 'Removed 2 empty Folders');
    expect(toast?.action?.label).toBe('Undo');
    toast!.action!.run();
    await flush();
    expect(mockApi.restoreFolders).toHaveBeenCalledWith(folders());
  });

  it('unsubscribes one Feed after naming it, and says so', async () => {
    await openDialog();
    button('Unsubscribe from Old Blog')!.click();
    await flush();
    expect(text()).toContain('Unsubscribe from Old Blog?');
    button('Unsubscribe')!.click();
    await flush();
    expect(mockApi.unsubscribeFeeds).toHaveBeenCalledWith([2]);
    expect(mockApi.removeEmptyFolders).not.toHaveBeenCalled();
    expect(toasts()).toContain('Unsubscribed from Old Blog');
    expect(mockApi.feedHealth.mock.calls.length, 'reloaded').toBeGreaterThan(1);
  });

  it('unsubscribes from every Feed of a tab after naming the count', async () => {
    mockApi.feedHealth.mockResolvedValueOnce([
      ...feeds(),
      health(4, 'Older Blog', { newestArticleDate: now - 500 * DAY }),
    ]);
    await openDialog();
    button('Unsubscribe from all 2…')!.click();
    await flush();
    expect(text()).toContain('Unsubscribe from 2 Feeds?');
    confirmButton().click();
    await flush();
    expect(mockApi.unsubscribeFeeds).toHaveBeenCalledWith([2, 4]);
  });

  // One Feed has its own button in its row; "all 1" would only be a second one.
  it('offers the action on the whole tab from two Feeds on', async () => {
    await openDialog();
    expect(buttons().filter((b) => b.textContent?.includes('from all'))).toEqual([]);
  });

  it('says the result of Retry as a toast', async () => {
    mockApi.retryFeed.mockResolvedValueOnce({ error: 'HTTP 404', newArticles: 0 });
    await openDialog();
    button('Retry Old Blog now')!.click();
    await flush();
    expect(toasts()).toContain('Old Blog still fails: HTTP 404');
  });

  it('lets the stale threshold be chosen', async () => {
    await openDialog();
    const select = document.querySelector<HTMLSelectElement>('.library-health-dialog select')!;
    select.value = String(2 * 365 * DAY);
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(tab('Stale Feeds 0')).toBeDefined();
  });

  // Bug (0.6.0): an all-clear Library closed the dialog the moment it opened.
  it('stays open and says so when there is nothing to tidy', async () => {
    mockApi.feedHealth.mockResolvedValueOnce([health(1, 'Fresh Feed')]);
    mockApi.emptyFolders.mockResolvedValueOnce([]);
    await openDialog();
    expect(dialog()).not.toBeNull();
    expect(text()).toContain('Nothing to tidy up');
  });
});

describe('Library Health: duplicate Feeds', () => {
  // The core sorts the best Feed to keep first.
  const groups = (): DuplicateGroup[] => [
    {
      reason: 'sameUrl',
      feeds: [
        health(11, 'Obsidian', { url: 'https://obsidian.example/feed' }),
        health(12, 'Obsidian (old)', { url: 'http://obsidian.example/feed', starredCount: 2 }),
        health(13, 'Obsidian (www)', { url: 'http://www.obsidian.example/feed', starredCount: 1 }),
      ],
    },
    {
      reason: 'sameTitleAndSite',
      feeds: [
        health(21, 'Ars', { url: 'https://ars.example/rss' }),
        health(22, 'Ars', { url: 'https://ars.example/atom' }),
      ],
    },
  ];
  const radio = (id: number) => {
    const url = groups().flatMap((g) => g.feeds).find((f) => f.id === id)!.url;
    return [...document.querySelectorAll<HTMLInputElement>('.library-health-dialog input[type="radio"]')].find((r) =>
      r.closest('label')?.textContent?.includes(url),
    )!;
  };

  async function openDuplicates(value = groups()) {
    mockApi.duplicateFeeds.mockResolvedValueOnce(value);
    await openDialog();
    await openTab('Duplicate');
  }

  // Bug (0.7.0): the tab counted every listed Feed (5 here), although one of each group stays.
  it('counts the Feeds that would go, not all that are listed', async () => {
    await openDuplicates();
    expect(tab('Duplicate')!.textContent).toMatch(/\b3\b/);
  });

  // Bug (0.7.0): the button said "all 3 Feeds in this group" and unsubscribed from every one, so
  // nothing was left of the Feed.
  it('keeps one Feed of the group and names it before unsubscribing from the others', async () => {
    await openDuplicates();
    button('Unsubscribe from the other 2…')!.click();
    await flush();
    expect(mockApi.unsubscribeFeeds, 'asks first').not.toHaveBeenCalled();
    expect(text()).toContain('Unsubscribe from the other 2 Feeds?');
    expect(text()).toMatch(/You keep Obsidian, https:\/\/obsidian\.example\/feed/);
    confirmButton().click();
    await flush();
    expect(mockApi.unsubscribeFeeds).toHaveBeenCalledTimes(1);
    expect(mockApi.unsubscribeFeeds).toHaveBeenCalledWith([12, 13]);
    expect(toasts()).toContain('Unsubscribed from 2 Feeds, kept Obsidian');
  });

  it('keeps the Feed the user picks instead', async () => {
    await openDuplicates();
    expect(radio(11).checked).toBe(true);
    radio(13).click();
    await flush();
    expect([radio(11), radio(12), radio(13)].map((r) => r.checked)).toEqual([false, false, true]);
    expect(radio(21).checked, 'other groups keep their choice').toBe(true);
    button('Unsubscribe from the other 2…')!.click();
    await flush();
    confirmButton().click();
    await flush();
    expect(mockApi.unsubscribeFeeds).toHaveBeenCalledWith([11, 12]);
  });

  it('says when Starred Articles would be lost', async () => {
    await openDuplicates();
    button('Unsubscribe from the other 2…')!.click();
    await flush();
    expect(text()).toContain('including 3 Starred Articles');
    expect(text()).toContain('can’t be undone');
    button('Cancel')!.click();
    await flush();
    button('Unsubscribe from the other one…')!.click();
    await flush();
    expect(text()).not.toMatch(/including \d+ Starred/);
  });

  it('offers no way to unsubscribe from the Feed that is kept', async () => {
    await openDuplicates();
    expect(button('Unsubscribe from Obsidian')).toBeUndefined();
    expect(button('Unsubscribe from Obsidian (old)')).toBeDefined();
    // Two Feeds: the group's own button is the only one.
    expect(button('Unsubscribe from Ars')).toBeUndefined();
  });

  it('tells sure duplicates from possible ones and shows the feed URLs', async () => {
    await openDuplicates();
    expect(text()).toContain('Same address');
    expect(text()).toContain('Possibly the same');
    expect(text()).toContain('https://ars.example/atom');
  });

  // An Archivist may have hundreds of groups: only the ones near the viewport are rendered, at
  // their place, and assistive technology still hears how many there are.
  it('renders only the groups near the viewport', async () => {
    const many = Array.from({ length: 200 }, (_, i): DuplicateGroup => ({
      reason: 'sameUrl',
      feeds: [health(1000 + i * 2, `Blog ${i}`), health(1001 + i * 2, `Blog ${i}`)],
    }));
    await openDuplicates(many);
    const shown = () => [...document.querySelectorAll<HTMLElement>('.library-health-dialog [role="listitem"]')];
    expect(shown().length).toBeLessThan(10);
    expect(shown()[0]!.getAttribute('aria-setsize')).toBe('200');
    const height = parseFloat(shown()[0]!.style.height);
    const list = document.querySelector<HTMLElement>('.library-health-dialog [role="list"]')!;
    list.scrollTop = 100 * height;
    list.dispatchEvent(new Event('scroll'));
    await flush();
    const item = shown().find((i) => i.getAttribute('aria-posinset') === '101')!;
    expect(item.textContent).toContain('Blog 100');
    expect(item.style.transform).toBe(`translateY(${100 * height}px)`);
    expect(shown().length).toBeLessThan(15);
  });

  // The choice belongs to the Feed, not to its place in the list.
  it('keeps the choice when the list reloads', async () => {
    await openDuplicates();
    radio(22).click();
    await flush();
    mockApi.duplicateFeeds.mockResolvedValueOnce([groups()[1]!]);
    button('Unsubscribe from Obsidian (old)')!.click();
    await flush();
    confirmButton().click();
    await flush();
    expect(radio(22).checked).toBe(true);
  });
});

// Bug (0.7.0): the dialog was as tall as its content and centred, so its title, tabs and buttons
// jumped on every tab, threshold, confirmation and reload. happy-dom has no layout; what can be
// pinned here is that the frame's parts are always there, and that the question and the reload
// don't replace the list.
describe('Library Health: the frame stays put', () => {
  const frame = () => [
    document.querySelector('.library-health-dialog h2'),
    document.querySelector('.library-health-dialog [role="tablist"]'),
    button('Close'),
  ];
  const list = () => document.querySelector('.library-health-dialog [role="list"]');
  const question = () => document.querySelector('.library-health-dialog [aria-label="Confirm unsubscribe"]');
  const escape = () =>
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

  it('shows the whole frame while loading and never replaces it', async () => {
    let finish!: (value: FeedHealth[]) => void;
    mockApi.feedHealth.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await openDialog();
    expect(text()).toContain('Checking the Library…');
    const before = frame();
    expect(before.every(Boolean), 'title, tabs and Close are there from the start').toBe(true);
    finish(feeds());
    await flush();
    expect(tab('Stale Feeds 1')).toBeDefined();
    for (const label of ['No Articles', 'Duplicate', 'Empty Folders', 'Stale']) {
      await openTab(label);
      expect(frame(), label).toEqual(before);
    }
    button('Unsubscribe from Old Blog')!.click();
    await flush();
    expect(frame(), 'while confirming').toEqual(before);
  });

  it('shows the same frame when there is nothing to tidy', async () => {
    mockApi.feedHealth.mockResolvedValueOnce([health(1, 'Fresh Feed')]);
    mockApi.emptyFolders.mockResolvedValueOnce([]);
    await openDialog();
    expect(frame().every(Boolean)).toBe(true);
  });

  it('asks over the list, which stays but is out of reach', async () => {
    await openDialog();
    const before = list();
    button('Unsubscribe from Old Blog')!.click();
    await flush();
    expect(list()).toBe(before);
    expect(list()!.closest('[inert]')).not.toBeNull();
    expect(document.activeElement).toBe(button('Cancel'));
    button('Cancel')!.click();
    await flush();
    expect(list()).toBe(before);
    expect(list()!.closest('[inert]')).toBeNull();
    expect(document.activeElement, 'focus goes back to what asked').toBe(button('Unsubscribe from Old Blog'));
  });

  it('cancels the question with Escape, then closes the dialog with the next one', async () => {
    mockApi.feedHealth.mockResolvedValueOnce([
      ...feeds(),
      health(4, 'Older Blog', { newestArticleDate: now - 500 * DAY }),
    ]);
    await openDialog();
    // Not a row's icon button: that one has a tooltip, which takes an Escape of its own.
    button('Unsubscribe from all 2…')!.click();
    await flush();
    escape();
    await flush();
    expect(question()).toBeNull();
    expect(dialog(), 'the dialog stays open').not.toBeNull();
    escape();
    await flush();
    expect(app.libraryHealthOpen).toBe(false);
  });

  it('drops the question when another tab opens', async () => {
    await openDialog();
    button('Unsubscribe from Old Blog')!.click();
    await flush();
    await openTab('No Articles');
    expect(question()).toBeNull();
    await openTab('Stale');
    expect(question()).toBeNull();
  });

  // Going back to the old list before the new one is there made the rows jump twice.
  it('keeps the question up until the list is reloaded', async () => {
    await openDialog();
    button('Unsubscribe from Old Blog')!.click();
    await flush();
    let finish!: (value: FeedHealth[]) => void;
    mockApi.feedHealth.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    confirmButton().click();
    await flush();
    expect(mockApi.unsubscribeFeeds).toHaveBeenCalledTimes(1);
    expect(question()).not.toBeNull();
    confirmButton().click(); // a second click must not unsubscribe again
    finish(feeds().filter((f) => f.id !== 2));
    await flush();
    expect(question()).toBeNull();
    expect(text()).not.toContain('Old Blog');
    expect(mockApi.unsubscribeFeeds).toHaveBeenCalledTimes(1);
    expect(dialog()!.contains(document.activeElement), 'focus stays in the dialog').toBe(true);
  });

  // Bug (0.7.0): when the check failed, the dialog said there was nothing to tidy up.
  it('offers to try again when the check fails', async () => {
    mockApi.feedHealth.mockRejectedValueOnce({ message: 'disk gone' });
    await openDialog();
    expect(text()).toContain('Couldn’t check the Library');
    expect(text()).not.toContain('Nothing to tidy up');
    button('Try again')!.click();
    await flush();
    expect(text()).toContain('Old Blog');
  });
});

describe('Library Health: bulk selection and move-to (#200)', () => {
  const twoStale = (): FeedHealth[] => [
    health(2, 'Old Blog', { newestArticleDate: now - 400 * DAY }),
    health(4, 'Older Blog', { newestArticleDate: now - 500 * DAY }),
  ];
  const checkboxes = () => [
    ...document.querySelectorAll<HTMLInputElement>('.library-health-dialog input[type="checkbox"]'),
  ];
  const feedCheckbox = (title: string) =>
    checkboxes().find((c) => c.getAttribute('aria-label') === `Select ${title}`)!;

  it('selects Feeds with checkboxes and offers bulk actions naming the count', async () => {
    mockApi.feedHealth.mockResolvedValueOnce([...twoStale(), health(1, 'Fresh Feed')]);
    await openDialog();
    // One select-all in the panel head plus one checkbox per stale row.
    expect(checkboxes().length).toBe(3);
    feedCheckbox('Old Blog').click();
    feedCheckbox('Older Blog').click();
    await flush();
    expect(text()).toContain('2 selected');
    expect(button('Unsubscribe…')).toBeDefined();
    expect(button('Move to Folder…')).toBeDefined();
  });

  it('select-all checks every Feed of the tab', async () => {
    mockApi.feedHealth.mockResolvedValueOnce([...twoStale(), health(1, 'Fresh Feed')]);
    await openDialog();
    const all = checkboxes().find((c) => c.getAttribute('aria-label')?.startsWith('Select all'))!;
    expect(all).toBeDefined();
    all.click();
    await flush();
    expect(text()).toContain('2 selected');
    expect(feedCheckbox('Old Blog').checked).toBe(true);
    expect(feedCheckbox('Older Blog').checked).toBe(true);
  });

  it('unsubscribes from the selected Feeds after naming the count', async () => {
    mockApi.feedHealth.mockResolvedValueOnce([...twoStale(), health(1, 'Fresh Feed')]);
    await openDialog();
    feedCheckbox('Old Blog').click();
    feedCheckbox('Older Blog').click();
    await flush();
    button('Unsubscribe…')!.click();
    await flush();
    expect(text()).toContain('Unsubscribe from 2 Feeds?');
    confirmButton().click();
    await flush();
    expect(mockApi.unsubscribeFeeds).toHaveBeenCalledWith([2, 4]);
    expect(toasts()).toContain('Unsubscribed from 2 Feeds');
  });

  it('moves the selected Feeds to the chosen Folder after naming the count', async () => {
    mockApi.feedHealth.mockResolvedValueOnce([...twoStale(), health(1, 'Fresh Feed')]);
    await openDialog();
    app.sidebar = { ...emptySidebar(), folders: [{ id: 9, name: 'Tech', unread: 0, feeds: [] }] };
    feedCheckbox('Old Blog').click();
    feedCheckbox('Older Blog').click();
    await flush();
    button('Move to Folder…')!.click();
    await flush();
    expect(text()).toContain('Move 2 Feeds to which Folder?');
    const select = document.querySelector<HTMLSelectElement>('.library-health-dialog .confirm select')!;
    select.value = '9';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    const moveButton = [...document.querySelectorAll<HTMLButtonElement>('.library-health-dialog .confirm button')].at(-1)!;
    expect(moveButton.textContent).toContain('Move 2 Feeds to Tech');
    moveButton.click();
    await flush();
    expect(mockApi.moveFeedsToFolder).toHaveBeenCalledWith([2, 4], 9);
    expect(toasts()).toContain('Moved 2 Feeds to Tech');
  });

  it('moves the selected Feeds to the top level when no Folder is chosen', async () => {
    mockApi.feedHealth.mockResolvedValueOnce([...twoStale(), health(1, 'Fresh Feed')]);
    await openDialog();
    feedCheckbox('Old Blog').click();
    await flush();
    button('Move to Folder…')!.click();
    await flush();
    const moveButton = [...document.querySelectorAll<HTMLButtonElement>('.library-health-dialog .confirm button')].at(-1)!;
    expect(moveButton.textContent).toContain('Move 1 Feed to the top level');
    moveButton.click();
    await flush();
    expect(mockApi.moveFeedsToFolder).toHaveBeenCalledWith([2], null);
  });
});

describe('Library Health menu entry count (#200)', () => {
  async function healthMenuEntry() {
    const trigger = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.getAttribute('aria-label')?.startsWith('Library:'),
    );
    expect(trigger, 'Library menu trigger').toBeDefined();
    trigger!.click();
    await flush();
    const menu = document.querySelector('[role="menu"]');
    expect(menu, 'menu open').not.toBeNull();
    return [...menu!.querySelectorAll('[role="menuitem"]')].find((i) =>
      i.textContent?.includes('Library Health'),
    );
  }

  it('shows the count of stale or empty Feeds plus empty Folders in the Library menu', async () => {
    mockApi.feedHealth.mockResolvedValue(feeds());
    mockApi.emptyFolders.mockResolvedValue(folders());
    await openDialog();
    await app.updateHealthCount();
    await flush();
    // Old Blog is stale, Silent Podcast has no Articles, Fresh Feed is fresh: 2 Feeds + 2 Folders.
    const entry = await healthMenuEntry();
    expect(entry?.textContent).toMatch(/Library Health \(4\)…/);
  });

  it('shows no count when the Library is healthy', async () => {
    mockApi.feedHealth.mockResolvedValue([health(1, 'Fresh Feed')]);
    mockApi.emptyFolders.mockResolvedValue([]);
    await openDialog();
    await app.updateHealthCount();
    await flush();
    const entry = await healthMenuEntry();
    expect(entry?.textContent?.trim()).toBe('Library Health…');
  });
});
