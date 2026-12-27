// @vitest-environment happy-dom
// Suggest Feeds, Assistant phase (#152): off by default; on explicit action the user's own
// Assistant proposes websites like a Feed (and its Folder) or like the whole Library. The shell
// verifies every site with autodiscovery, so the dialog only offers real Feeds and says how many
// proposed sites were dropped. Stop, errors and results are said in the dialog and as a toast.
// Assistant runs are faked; no real CLI is used.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedNode, Sidebar, Suggestion } from '../api';
import type { AssistantAction, AssistantEvent, AssistantResult, AssistantSetup } from '../assistant';

const feed = (id: number, title: string): FeedNode => ({
  id,
  title,
  siteUrl: `https://${id}.example/`,
  unread: 0,
  lastError: null,
  lastSuccessAt: null,
  favicon: null,
});
const sidebar: Sidebar = {
  allUnread: 0,
  starred: 0,
  today: 0,
  folders: [{ id: 2, name: 'Tech', unread: 0, feeds: [feed(5, 'Rust Blog'), feed(6, 'LWN')] }],
  feeds: [feed(7, 'Cooking')],
};

const mockApi = {
  suggestFeeds: vi.fn(async (_id: number): Promise<Suggestion[]> => []),
  addFeed: vi.fn(async () => ({ kind: 'added' as const, feedId: 40 })),
  info: vi.fn(async () => ({ path: '/lib', name: 'Lib', formatVersion: 3, feedCount: 3, portable: false })),
  sidebar: vi.fn(async () => sidebar),
  count: vi.fn(async () => 0),
  list: vi.fn(async () => []),
  refresh: vi.fn(async () => true),
};
vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  api: mockApi,
}));

interface FakeTask {
  action: AssistantAction;
  resolve: (r: AssistantResult) => void;
  reject: (e: unknown) => void;
  cancel: ReturnType<typeof vi.fn>;
}
const tasks: FakeTask[] = [];
vi.mock('../assistant', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../assistant')>()),
  runAssistant: vi.fn((action: AssistantAction, _onEvent: (e: AssistantEvent) => void) => {
    let resolve!: FakeTask['resolve'];
    let reject!: FakeTask['reject'];
    const result = new Promise<AssistantResult>((res, rej) => ((resolve = res), (reject = rej)));
    result.catch(() => {});
    const cancel = vi.fn(async () => reject({ kind: 'cancelled', message: 'stopped' }));
    tasks.push({ action, resolve, reject, cancel });
    return { runId: `r${tasks.length}`, result, cancel };
  }),
}));

const { app } = await import('../state.svelte');
const { assist } = await import('../assistant-state.svelte');
const { feedSuggestions } = await import('../feed-suggestions.svelte');
const { default: FeedSuggestions } = await import('./FeedSuggestions.svelte');

const setup: AssistantSetup = { kind: 'claudeCode', path: '/bin/claude', model: null, disclosureAccepted: true };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const flush = async () => {
  flushSync();
  await settle();
  flushSync();
};
const text = () => document.querySelector('.feed-suggestions-dialog')?.textContent?.replace(/\s+/g, ' ') ?? '';
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('.feed-suggestions-dialog button')].find(
    (b) => b.getAttribute('aria-label') === name || b.textContent?.trim() === name,
  );
const toasts = () => app.toasts.map((t) => t.message);

const INSIDE = {
  url: 'https://fasterthanli.me/index.xml',
  title: 'fasterthanli.me',
  siteUrl: 'https://fasterthanli.me/',
  reason: 'Long, careful Rust posts.',
};

let mounted: ReturnType<typeof mount> | null = null;

async function render(withSetup = true) {
  app.sidebar = sidebar;
  assist.setup = withSetup ? setup : null;
  mounted = mount(FeedSuggestions, { target: document.body });
  await flush();
}

beforeEach(() => {
  tasks.length = 0;
  vi.clearAllMocks();
  app.toasts = [];
});

afterEach(() => {
  if (mounted) unmount(mounted);
  mounted = null;
  feedSuggestions.reset();
  assist.reset();
  app.sidebar = null;
  document.body.innerHTML = '';
});

describe('Suggest Feeds with the Assistant', () => {
  it('is off without an accepted setup: no button, and starting runs nothing', async () => {
    await render(false);
    void feedSuggestions.start(5);
    await flush();
    expect(text()).toContain('No new Feeds found');
    expect(button('Ask Claude Code for similar sites')).toBeUndefined();
    void feedSuggestions.startAssistant(5);
    await flush();
    expect(tasks).toHaveLength(0);
  });

  it('asks about the Feed and its Folder, then offers only verified Feeds with the reason', async () => {
    await render();
    void feedSuggestions.start(5);
    await flush();
    button('Ask Claude Code for similar sites')!.click();
    await flush();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.action).toEqual({ kind: 'feedSuggestions', feedIds: [5, 6] });
    expect(text()).toContain('Asking Claude Code for sites like Rust Blog');
    expect(text()).toContain('Only Feed titles and website names are sent');

    tasks[0]!.resolve({ text: '', structured: { suggestions: [INSIDE], checked: 3, dropped: 2 } });
    await flush();
    expect(text()).toContain('fasterthanli.me');
    expect(text()).toContain('Long, careful Rust posts.');
    expect(text()).toContain('2 suggested sites had no Feed and were left out');
    expect(toasts()).toContain('Found 1 new Feed on sites Claude Code suggested');

    button('Follow fasterthanli.me')!.click();
    await flush();
    expect(mockApi.addFeed).toHaveBeenCalledWith(INSIDE.url, INSIDE.title, INSIDE.siteUrl, 2);
  });

  it('asks about the whole Library from the Library entry', async () => {
    await render();
    void feedSuggestions.startAssistant(null);
    await flush();
    expect(tasks[0]!.action).toEqual({ kind: 'feedSuggestions', feedIds: [] });
    expect(document.querySelector('.dialog-title')?.textContent).toBe('Suggest new Feeds');
    expect(text()).toContain('sites like the Feeds you follow');
  });

  it('a top-level Feed is asked about alone', async () => {
    await render();
    void feedSuggestions.startAssistant(7);
    await flush();
    expect(tasks[0]!.action).toEqual({ kind: 'feedSuggestions', feedIds: [7] });
  });

  it('Stop ends the run and says so', async () => {
    await render();
    void feedSuggestions.startAssistant(5);
    await flush();
    button('Stop')!.click();
    await flush();
    expect(tasks[0]!.cancel).toHaveBeenCalled();
    expect(text()).toContain('Stopped');
    expect(toasts()).toEqual([]);
  });

  it('says an Assistant error calmly, in the dialog and as a toast', async () => {
    await render();
    void feedSuggestions.startAssistant(5);
    await flush();
    tasks[0]!.reject({ kind: 'usageLimit', message: 'limit' });
    await flush();
    expect(text()).toContain("Claude Code says you've reached its usage limit.");
    expect(toasts().some((t) => t.includes('usage limit'))).toBe(true);
  });

  it('says when no proposed site had a Feed', async () => {
    await render();
    void feedSuggestions.startAssistant(5);
    await flush();
    tasks[0]!.resolve({ text: '', structured: { suggestions: [], checked: 4, dropped: 4 } });
    await flush();
    expect(text()).toContain('None of the 4 sites Claude Code suggested had a Feed you don’t follow yet');
    expect(toasts()).toContain('No new Feeds on the sites Claude Code suggested');
  });
});
