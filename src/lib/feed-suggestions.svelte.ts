// Suggest Feeds (#152), on explicit action only, in two ways:
// - Same site (Feed context menu, command palette): the other Feeds a followed Feed's site
//   offers. The core validates every candidate and leaves out Feeds the Library follows.
// - Assistant (off by default, ADR 0005): the user's own Assistant proposes websites like a Feed
//   and its Folder, or like the whole Library. Only Feed titles and site domains are sent. The
//   shell checks each site with the same autodiscovery, so only real Feeds are offered.
// The dialog opens at once and every outcome is said in it and as a toast.
import { api, isCommandError, type FeedNode, type Suggestion } from './api';
import {
  assistantNames,
  runAssistant,
  type AssistantErrorKind,
  type RunningTask,
} from './assistant';
import { assistantErrorKinds, assist, describeError } from './assistant-state.svelte';
import { hostOf } from './format';
import { app, errorMessage } from './state.svelte';

export type Phase = 'running' | 'done' | 'stopped' | 'error';
export type Mode = 'site' | 'assistant';

/** One offered Feed and what the user did with it in this dialog. */
export interface FeedSuggestion extends Suggestion {
  state: 'new' | 'adding' | 'followed' | 'dismissed';
  /** Assistant mode: the suggested site's home page and why it fits. */
  siteUrl?: string;
  reason?: string;
}

/** What the suggestions are for: one Feed, or (Assistant only) the whole Library. */
export interface SuggestionSource {
  feedId: number | null;
  title: string;
  /** Same-site mode: where discovery looks, for the copy. */
  place: string;
}

/** What the shell returns for an Assistant run: verified Feeds, and how many sites had none. */
interface AssistantSuggestions {
  suggestions: { url: string; title: string; siteUrl: string; reason: string }[];
  checked: number;
  dropped: number;
}

const newFeeds = (n: number) => (n === 1 ? '1 new Feed' : `${n} new Feeds`);

/** A Feed in the sidebar and the Folder it is in (`null` = top level). */
function findFeed(id: number): { feed: FeedNode; folderId: number | null; siblings: FeedNode[] } | null {
  const sidebar = app.sidebar;
  if (!sidebar) return null;
  const top = sidebar.feeds.find((f) => f.id === id);
  if (top) return { feed: top, folderId: null, siblings: [] };
  for (const folder of sidebar.folders) {
    const feed = folder.feeds.find((f) => f.id === id);
    if (feed) return { feed, folderId: folder.id, siblings: folder.feeds.filter((f) => f.id !== id) };
  }
  return null;
}

class FeedSuggestionsState {
  open = $state(false);
  mode = $state<Mode>('site');
  phase = $state<Phase | null>(null);
  source = $state<SuggestionSource | null>(null);
  /** Where followed Feeds go; starts at the source Feed's Folder. `null` = top level. */
  folderId = $state<number | null>(null);
  suggestions = $state<FeedSuggestion[]>([]);
  /** Same-site mode: the error message. */
  error = $state<string | null>(null);
  /** Assistant mode: what went wrong, for `describeError`. */
  errorKind = $state<AssistantErrorKind | null>(null);
  /** Assistant mode: how many proposed sites were checked, and how many had no new Feed. */
  checked = $state(0);
  dropped = $state(0);
  /** What the polite live region says. */
  announcement = $state('');
  /** Bumped by every start and close, so a late answer is thrown away. */
  private seq = 0;
  private task: RunningTask | null = null;

  get running() {
    return this.phase === 'running';
  }

  /** The suggestions still shown: everything not dismissed. */
  get offered() {
    return this.suggestions.filter((s) => s.state !== 'dismissed');
  }

  /** The Assistant's name, when one is set up and accepted; else null (the phase is off). */
  get assistantName(): string | null {
    return assist.setup?.disclosureAccepted ? assistantNames[assist.setup.kind] : null;
  }

  private begin(mode: Mode, source: SuggestionSource, folderId: number | null, announcement: string) {
    this.stopTask();
    const seq = ++this.seq;
    this.mode = mode;
    this.source = source;
    this.folderId = folderId;
    this.suggestions = [];
    this.error = null;
    this.errorKind = null;
    this.checked = 0;
    this.dropped = 0;
    this.phase = 'running';
    this.open = true;
    this.announcement = announcement;
    return seq;
  }

  /** Looks for more Feeds on the site of the Feed `feedId`. */
  async start(feedId: number) {
    const found = findFeed(feedId);
    if (!found) return;
    const place = hostOf(found.feed.siteUrl) || 'its website';
    const seq = this.begin('site', { feedId, title: found.feed.title, place }, found.folderId, `Looking for Feeds on ${place}…`);
    try {
      const result = await api.suggestFeeds(feedId);
      if (seq !== this.seq) return;
      this.suggestions = result.map((s) => ({ ...s, state: 'new' }));
      this.phase = 'done';
      const message = result.length ? `Found ${newFeeds(result.length)} on ${place}` : `No new Feeds found on ${place}`;
      this.announcement = message;
      app.notify(message);
    } catch (e) {
      if (seq !== this.seq) return;
      this.phase = 'error';
      this.error = errorMessage(e);
      this.announcement = `Couldn’t look for Feeds on ${place}`;
      app.notify(`Couldn’t look for Feeds on ${place}: ${this.error}`);
    }
  }

  /**
   * Asks the Assistant for websites like the Feed `feedId` and the other Feeds in its Folder, or
   * like the whole Library when `feedId` is null. Does nothing without an accepted setup.
   */
  async startAssistant(feedId: number | null) {
    const name = this.assistantName;
    if (!name) return;
    let source: SuggestionSource;
    let folderId: number | null = null;
    let feedIds: number[] = [];
    if (feedId === null) {
      source = { feedId: null, title: 'your Library', place: '' };
    } else {
      const found = findFeed(feedId);
      if (!found) return;
      source = { feedId, title: found.feed.title, place: hostOf(found.feed.siteUrl) };
      folderId = found.folderId;
      feedIds = [feedId, ...found.siblings.map((f) => f.id)];
    }
    const seq = this.begin('assistant', source, folderId, `Asking ${name}…`);
    let result: AssistantSuggestions;
    try {
      this.task = runAssistant({ kind: 'feedSuggestions', feedIds }, () => {});
      const answer = await this.task.result;
      if (seq !== this.seq) return;
      result = (answer.structured as AssistantSuggestions | null) ?? { suggestions: [], checked: 0, dropped: 0 };
    } catch (e) {
      if (seq !== this.seq) return;
      const kind: AssistantErrorKind =
        isCommandError(e) && assistantErrorKinds.includes(e.kind as AssistantErrorKind)
          ? (e.kind as AssistantErrorKind)
          : 'failed';
      if (kind === 'cancelled') {
        this.phase = 'stopped';
        this.announcement = 'Stopped';
      } else {
        this.phase = 'error';
        this.errorKind = kind;
        const what = describeError(kind, assist.setup?.kind ?? 'claudeCode').what;
        this.announcement = what;
        app.notify(what);
      }
      return;
    } finally {
      if (seq === this.seq) this.task = null;
    }
    this.suggestions = result.suggestions.map((s) => ({ ...s, state: 'new' }));
    this.checked = result.checked;
    this.dropped = result.dropped;
    this.phase = 'done';
    const message = result.suggestions.length
      ? `Found ${newFeeds(result.suggestions.length)} on sites ${name} suggested`
      : `No new Feeds on the sites ${name} suggested`;
    this.announcement = message;
    app.notify(message);
  }

  private stopTask() {
    const task = this.task;
    this.task = null;
    task?.cancel().catch(() => {});
  }

  /** Stop: ends the Assistant's run; nothing is offered from it. */
  stop() {
    this.stopTask();
  }

  private setState(url: string, state: FeedSuggestion['state']) {
    this.suggestions = this.suggestions.map((s) => (s.url === url ? { ...s, state } : s));
  }

  /**
   * Follows a suggestion through the Add Feed path, into the chosen Folder. It stays listed as
   * followed; a failed add leaves it offered (the toast says why).
   */
  async follow(url: string) {
    const suggestion = this.suggestions.find((s) => s.url === url);
    if (!suggestion || suggestion.state !== 'new') return;
    const seq = this.seq;
    this.setState(url, 'adding');
    const added = await app.addFeed(suggestion.url, suggestion.title, suggestion.siteUrl ?? null, this.folderId);
    if (seq !== this.seq) return;
    this.setState(url, added ? 'followed' : 'new');
    this.announcement = added ? `Following ${suggestion.title}` : `Couldn’t follow ${suggestion.title}`;
  }

  /** Hides one suggestion for this dialog. */
  dismiss(url: string) {
    this.setState(url, 'dismissed');
  }

  /** Hides every suggestion not followed yet. */
  dismissAll() {
    this.suggestions = this.suggestions.map((s) => (s.state === 'new' ? { ...s, state: 'dismissed' } : s));
  }

  /** Closes the dialog; a running discovery or Assistant run is stopped and its answer dropped. */
  close() {
    this.seq++;
    this.stopTask();
    this.open = false;
    this.phase = null;
    this.source = null;
    this.suggestions = [];
    this.error = null;
    this.errorKind = null;
    this.checked = 0;
    this.dropped = 0;
    this.announcement = '';
  }

  /** For tests: back to the initial state. */
  reset() {
    this.close();
  }
}

export const feedSuggestions = new FeedSuggestionsState();
