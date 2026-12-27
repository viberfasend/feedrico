// @vitest-environment happy-dom
// Library Health dialog (#153, #155): empty Folders are listed separately, and removing them is
// its own confirmed action with its own wording — it must never route through the unsubscribe
// confirmation (#155), and its Undo must restore the removed Folders.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmptyFolder, FeedHealth, ListQuery, RemovedFolder, Sidebar } from '../api';

const emptyFolders: EmptyFolder[] = [
  { id: 9, name: 'Dust' },
  { id: 10, name: 'Archive leftovers' },
];

// One stale Feed keeps the dialog open after the Folders are removed (it closes only when
// nothing is left to show), so the Undo can be observed in place.
const staleFeed: FeedHealth = {
  id: 1,
  title: 'Old Blog',
  folderId: null,
  folderName: null,
  lastSuccessAt: null,
  newestArticleDate: 1_600_000_000,
  articleCount: 2,
  isBroken: false,
  lastError: null,
  siteUrl: 'https://old.example',
  unread: 0,
  favicon: null,
};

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
  sidebar: vi.fn(async (): Promise<Sidebar> => ({ allUnread: 0, starred: 0, today: 0, folders: [], feeds: [] })),
  info: vi.fn(async () => ({ path: '/lib', name: 'Lib', formatVersion: 3, feedCount: 0, portable: false })),
  feedHealth: vi.fn(async (): Promise<FeedHealth[]> => [staleFeed]),
  emptyFolders: vi.fn(async (): Promise<EmptyFolder[]> => emptyFolders),
  removeEmptyFolders: vi.fn(
    async (): Promise<RemovedFolder[]> =>
      emptyFolders.map((f, i) => ({ id: f.id, name: f.name, position: 10 + i })),
  ),
  undoRemoveEmptyFolders: vi.fn(async (_removed: RemovedFolder[]) => {}),
  unsubscribeFeeds: vi.fn(async (ids: number[]) => ids.length),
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
const dialog = () => document.querySelector('.library-health-dialog');
const confirmGroup = () => dialog()?.querySelector('[role="group"]');
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('.library-health-dialog button')].find(
    (b) => b.getAttribute('aria-label') === name || b.textContent?.trim() === name,
  );

let mounted: ReturnType<typeof mount> | null = null;

async function mountApp() {
  mounted = mount(App, { target: document.body });
  await settle();
  app.phase = 'ready';
  app.sidebar = { allUnread: 0, starred: 0, today: 0, folders: [], feeds: [] };
  flushSync();
}

async function openDialog() {
  app.libraryHealthOpen = true;
  flushSync();
  await settle();
  flushSync();
  expect(dialog(), 'dialog is open').not.toBeNull();
}

beforeEach(() => {
  vi.clearAllMocks();
  app.libraryHealthOpen = false;
  app.selection = { kind: 'allUnread' };
  app.selectedIndex = null;
  // Toasts live in shared state; earlier tests' Undo buttons must not linger.
  app.toasts = [];
});

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = null;
  app.libraryHealthOpen = false;
  document.body.innerHTML = '';
});

describe('Library Health dialog: removing empty Folders', () => {
  it('asks before removing all empty Folders, with Folder wording and no unsubscribe', async () => {
    await mountApp();
    await openDialog();
    expect(dialog()!.textContent).toContain('2 empty Folders');
    button('Remove All Empty Folders…')!.click();
    flushSync();

    const confirmText = confirmGroup()!.textContent!.replace(/\s+/g, ' ');
    expect(confirmText).toContain('Remove 2 Folders?');
    // Regression #155: the confirmation must speak of Folders, not of unsubscribing from Feeds.
    expect(confirmText).not.toContain('Unsubscribe');
    expect(confirmGroup()!.getAttribute('aria-label')).toBe('Confirm removing empty Folders');
    const actions = [...confirmGroup()!.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(actions).toEqual(['Cancel', 'Remove 2 Folders']);
    expect(mockApi.removeEmptyFolders).not.toHaveBeenCalled();
    expect(mockApi.unsubscribeFeeds).not.toHaveBeenCalled();

    // Confirm removes the Folders — and never unsubscribes from any Feed (#155: the old code
    // passed Folder ids to unsubscribeFeeds, removing Feeds that merely shared their row id).
    button('Remove 2 Folders')!.click();
    await settle();
    await settle();
    flushSync();
    expect(mockApi.removeEmptyFolders).toHaveBeenCalled();
    expect(mockApi.unsubscribeFeeds).not.toHaveBeenCalled();
  });

  it('Cancel keeps the empty Folders', async () => {
    await mountApp();
    await openDialog();
    button('Remove All Empty Folders…')!.click();
    flushSync();
    button('Cancel')!.click();
    flushSync();
    expect(mockApi.removeEmptyFolders).not.toHaveBeenCalled();
    expect(mockApi.unsubscribeFeeds).not.toHaveBeenCalled();
    expect(dialog()!.textContent).toContain('Archive leftovers');
  });

  it('the toast Undo restores the removed Folders', async () => {
    await mountApp();
    await openDialog();
    button('Remove All Empty Folders…')!.click();
    flushSync();
    button('Remove 2 Folders')!.click();
    await settle();
    await settle();
    flushSync();
    expect(dialog()!.textContent).not.toContain('Archive leftovers');

    const undo = [...document.querySelectorAll<HTMLButtonElement>('.toasts button')].find(
      (b) => b.textContent?.trim() === 'Undo',
    );
    expect(undo, 'Undo is offered').not.toBeNull();
    undo!.click();
    await settle();
    await settle();
    flushSync();

    expect(mockApi.undoRemoveEmptyFolders).toHaveBeenCalledWith([
      { id: 9, name: 'Dust', position: 10 },
      { id: 10, name: 'Archive leftovers', position: 11 },
    ]);
    expect(mockApi.emptyFolders).toHaveBeenCalled();
    expect(dialog()!.textContent).toContain('Archive leftovers');
  });

  it('names the newest Article date, not the oldest (newestArticleDate is a max)', async () => {
    await mountApp();
    await openDialog();
    const row = [...document.querySelectorAll('.library-health-dialog [role="listitem"]')]
      .find((r) => r.textContent?.includes('Old Blog'))!;
    // `article_date` feeds in as max(article_date), so the date shown is the Feed's newest.
    expect(row.textContent).toContain('newest');
    expect(row.textContent).not.toContain('oldest');
  });

  it('counts the list as stale or empty Feeds (zero-Article Feeds are not stale)', async () => {
    await mountApp();
    await openDialog();
    expect(dialog()!.textContent).toContain('1 stale or empty Feed');
    expect(document.querySelector('.library-health-dialog [role="list"]')!.getAttribute('aria-label')).toBe(
      'Stale or empty Feeds',
    );
  });

  it('lists zero-Article Feeds with "no Articles" label', async () => {
    const zeroArticleFeed: FeedHealth = {
      id: 2,
      title: 'Empty Feed',
      folderId: null,
      folderName: null,
      lastSuccessAt: null,
      newestArticleDate: null,
      articleCount: 0,
      isBroken: false,
      lastError: null,
      siteUrl: 'https://empty.example',
      unread: 0,
      favicon: null,
    };
    mockApi.feedHealth.mockResolvedValueOnce([zeroArticleFeed]);
    mockApi.emptyFolders.mockResolvedValueOnce([]);
    await mountApp();
    await openDialog();
    const row = [...document.querySelectorAll('.library-health-dialog [role="listitem"]')]
      .find((r) => r.textContent?.includes('Empty Feed'))!;
    expect(row.textContent).toContain('no Articles');
  });

  it('does not list fresh Feeds', async () => {
    const freshFeed: FeedHealth = {
      id: 3,
      title: 'Fresh Feed',
      folderId: null,
      folderName: null,
      lastSuccessAt: Date.now() / 1000,
      newestArticleDate: Date.now() / 1000,
      articleCount: 5,
      isBroken: false,
      lastError: null,
      siteUrl: 'https://fresh.example',
      unread: 0,
      favicon: null,
    };
    mockApi.feedHealth.mockResolvedValueOnce([freshFeed]);
    mockApi.emptyFolders.mockResolvedValueOnce([]);
    await mountApp();
    await openDialog();
    expect(dialog()!.textContent).toContain('Your Library is healthy!');
    const rows = [...document.querySelectorAll('.library-health-dialog [role="listitem"]')];
    expect(rows).toHaveLength(0);
  });

  it('shows combined count of stale Feeds and empty Folders', async () => {
    await mountApp();
    mockApi.feedHealth.mockResolvedValueOnce([staleFeed]);
    mockApi.emptyFolders.mockResolvedValueOnce(emptyFolders);
    await openDialog();
    expect(dialog()!.textContent).toContain('1 stale or empty Feed, 2 empty Folders');
  });
});

describe('Library Health menu entry count', () => {
  it('shows count in Library menu when there are stale Feeds', async () => {
    await mountApp();
    mockApi.feedHealth.mockResolvedValue([staleFeed]);
    mockApi.emptyFolders.mockResolvedValue([]);
    await app.updateHealthCount();
    await settle();
    flushSync();

    const libraryButton = document.querySelector<HTMLButtonElement>('[aria-label*="Library"]');
    expect(libraryButton, 'Library button exists').not.toBeNull();
    libraryButton!.click();
    await settle();
    flushSync();

    const menu = document.querySelector('[role="menu"]');
    expect(menu, 'Menu is open').not.toBeNull();
    const healthEntry = [...menu!.querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent?.includes('Library Health')
    );
    expect(healthEntry, 'Library Health menu entry exists').not.toBeNull();
    expect(healthEntry!.textContent).toMatch(/Library Health \(\d+\)…/);
  });

  it('shows count in Library menu when there are empty Folders', async () => {
    await mountApp();
    mockApi.feedHealth.mockResolvedValue([]);
    mockApi.emptyFolders.mockResolvedValue(emptyFolders);
    await app.updateHealthCount();
    await settle();
    flushSync();

    const libraryButton = document.querySelector<HTMLButtonElement>('[aria-label*="Library"]');
    libraryButton!.click();
    await settle();
    flushSync();

    const menu = document.querySelector('[role="menu"]');
    const healthEntry = [...menu!.querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent?.includes('Library Health')
    );
    expect(healthEntry!.textContent).toMatch(/Library Health \(\d+\)…/);
  });

  it('shows no count when Library is healthy', async () => {
    await mountApp();
    mockApi.feedHealth.mockResolvedValue([]);
    mockApi.emptyFolders.mockResolvedValue([]);
    await app.updateHealthCount();
    await settle();
    flushSync();

    const libraryButton = document.querySelector<HTMLButtonElement>('[aria-label*="Library"]');
    libraryButton!.click();
    await settle();
    flushSync();

    const menu = document.querySelector('[role="menu"]');
    const healthEntry = [...menu!.querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent?.includes('Library Health')
    );
    expect(healthEntry!.textContent).toBe('Library Health…');
    expect(healthEntry!.textContent).not.toMatch(/Library Health \(\d+\)/);
  });
});

describe('Library Health dialog: bulk actions', () => {
  it('can select multiple Feeds with checkboxes', async () => {
    await mountApp();
    const testFeeds: FeedHealth[] = [
      { id: 1, title: 'Feed 1', folderId: null, folderName: null, lastError: null, lastSuccessAt: null, newestArticleDate: null, isBroken: false, articleCount: 0, unread: 0, siteUrl: 'http://feed1.com', favicon: null },
      { id: 2, title: 'Feed 2', folderId: null, folderName: null, lastError: null, lastSuccessAt: null, newestArticleDate: null, isBroken: false, articleCount: 0, unread: 0, siteUrl: 'http://feed2.com', favicon: null },
    ];
    mockApi.feedHealth.mockResolvedValue(testFeeds);
    mockApi.emptyFolders.mockResolvedValue([]);
    await openDialog();

    // Check that checkboxes exist for each feed row
    const checkboxes = document.querySelectorAll('input[type="checkbox"]');
    expect(checkboxes.length).toBeGreaterThanOrEqual(3); // header + 2 feeds
    
    // Check that we can select a feed
    const firstCheckbox = checkboxes.item(1) as HTMLInputElement | undefined;
    expect(firstCheckbox).not.toBeUndefined();
    firstCheckbox!.click();
    await settle();
    flushSync();

    // Check that bulk actions appear when something is selected
    const bulkActions = document.querySelector('.bulk-actions');
    expect(bulkActions).not.toBeNull();
    expect(bulkActions!.textContent).toContain('1 selected');
  });

  it('shows count-naming for bulk unsubscribe confirmation', async () => {
    await mountApp();
    const testFeeds: FeedHealth[] = [
      { id: 1, title: 'Feed 1', folderId: null, folderName: null, lastError: null, lastSuccessAt: null, newestArticleDate: null, isBroken: false, articleCount: 0, unread: 0, siteUrl: 'http://feed1.com', favicon: null },
      { id: 2, title: 'Feed 2', folderId: null, folderName: null, lastError: null, lastSuccessAt: null, newestArticleDate: null, isBroken: false, articleCount: 0, unread: 0, siteUrl: 'http://feed2.com', favicon: null },
    ];
    mockApi.feedHealth.mockResolvedValue(testFeeds);
    mockApi.emptyFolders.mockResolvedValue([]);
    await openDialog();

    // Select both feeds
    const checkboxes = document.querySelectorAll('input[type="checkbox"]') as NodeListOf<HTMLInputElement>;
    checkboxes.item(1)!.click(); // Feed 1
    checkboxes.item(2)!.click(); // Feed 2
    await settle();
    flushSync();

    // Click bulk unsubscribe button - it's in the bulk actions div
    const bulkUnsubscribeBtn = document.querySelector('.bulk-actions button') as HTMLButtonElement;
    expect(bulkUnsubscribeBtn).not.toBeNull();
    bulkUnsubscribeBtn.click();
    await settle();
    flushSync();

    // Check that confirmation shows "2 Feeds"
    const confirmText = document.querySelector('[role="group"] p')?.textContent ?? '';
    expect(confirmText).toContain('2 Feeds');
  });

  it('has bulk move button with count-naming', async () => {
    await mountApp();
    const testFeeds: FeedHealth[] = [
      { id: 1, title: 'Feed 1', folderId: null, folderName: null, lastError: null, lastSuccessAt: null, newestArticleDate: null, isBroken: false, articleCount: 0, unread: 0, siteUrl: 'http://feed1.com', favicon: null },
      { id: 2, title: 'Feed 2', folderId: null, folderName: null, lastError: null, lastSuccessAt: null, newestArticleDate: null, isBroken: false, articleCount: 0, unread: 0, siteUrl: 'http://feed2.com', favicon: null },
    ];
    mockApi.feedHealth.mockResolvedValue(testFeeds);
    mockApi.emptyFolders.mockResolvedValue([]);
    await openDialog();

    // Select both feeds
    const checkboxes = document.querySelectorAll('input[type="checkbox"]') as NodeListOf<HTMLInputElement>;
    checkboxes.item(1)!.click(); // Feed 1
    checkboxes.item(2)!.click(); // Feed 2
    await settle();
    flushSync();

    // Bulk actions should appear with count-naming
    const bulkActions = document.querySelector('.bulk-actions');
    expect(bulkActions).not.toBeNull();
    expect(bulkActions!.textContent).toContain('2 selected');
    
    // Bulk move button should exist
    const bulkMoveBtn = bulkActions?.querySelector('button:nth-of-type(2)') as HTMLButtonElement;
    expect(bulkMoveBtn).not.toBeNull();
    expect(bulkMoveBtn.textContent).toContain('Move to Folder');
  });
});
