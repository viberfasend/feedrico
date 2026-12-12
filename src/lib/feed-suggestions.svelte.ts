// Suggest Feeds (#152): the other Feeds a followed Feed's site offers. Same-site discovery only,
// on explicit action (Feed context menu or command palette): the core validates every candidate
// and leaves out Feeds the Library already follows. The dialog opens at once and every outcome is
// said in it and as a toast, so the action never looks like it did nothing.
import { api, type FeedNode, type Suggestion } from './api';
import { hostOf } from './format';
import { app, errorMessage } from './state.svelte';

export type Phase = 'running' | 'done' | 'error';

/** One offered Feed and what the user did with it in this dialog. */
export interface FeedSuggestion extends Suggestion {
  state: 'new' | 'adding' | 'followed' | 'dismissed';
}

export interface SuggestionSource {
  feedId: number;
  title: string;
  /** Where discovery looks, for the copy: the site's host, or a stand-in without a site URL. */
  place: string;
}

const feedsLabel = (n: number) => (n === 1 ? '1 new Feed' : `${n} new Feeds`);

/** A Feed in the sidebar and the Folder it is in (`null` = top level). */
function findFeed(id: number): { feed: FeedNode; folderId: number | null } | null {
  const sidebar = app.sidebar;
  if (!sidebar) return null;
  const top = sidebar.feeds.find((f) => f.id === id);
  if (top) return { feed: top, folderId: null };
  for (const folder of sidebar.folders) {
    const feed = folder.feeds.find((f) => f.id === id);
    if (feed) return { feed, folderId: folder.id };
  }
  return null;
}

class FeedSuggestionsState {
  open = $state(false);
  phase = $state<Phase | null>(null);
  source = $state<SuggestionSource | null>(null);
  /** Where followed Feeds go; starts at the source Feed's Folder. `null` = top level. */
  folderId = $state<number | null>(null);
  suggestions = $state<FeedSuggestion[]>([]);
  error = $state<string | null>(null);
  /** What the polite live region says. */
  announcement = $state('');
  /** Bumped by every start and close, so a late answer is thrown away. */
  private seq = 0;

  get running() {
    return this.phase === 'running';
  }

  /** The suggestions still shown: everything not dismissed. */
  get offered() {
    return this.suggestions.filter((s) => s.state !== 'dismissed');
  }

  /** Looks for more Feeds on the site of the Feed `feedId`. */
  async start(feedId: number) {
    const found = findFeed(feedId);
    if (!found) return;
    const seq = ++this.seq;
    const place = hostOf(found.feed.siteUrl) || 'its website';
    this.source = { feedId, title: found.feed.title, place };
    this.folderId = found.folderId;
    this.suggestions = [];
    this.error = null;
    this.phase = 'running';
    this.open = true;
    this.announcement = `Looking for Feeds on ${place}…`;
    try {
      const result = await api.suggestFeeds(feedId);
      if (seq !== this.seq) return;
      this.suggestions = result.map((s) => ({ ...s, state: 'new' }));
      this.phase = 'done';
      const message = result.length ? `Found ${feedsLabel(result.length)} on ${place}` : `No new Feeds found on ${place}`;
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
    const added = await app.addFeed(suggestion.url, suggestion.title, null, this.folderId);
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

  /** Closes the dialog; a running discovery's answer is thrown away. */
  close() {
    this.seq++;
    this.open = false;
    this.phase = null;
    this.source = null;
    this.suggestions = [];
    this.error = null;
    this.announcement = '';
  }

  /** For tests: back to the initial state. */
  reset() {
    this.close();
  }
}

export const feedSuggestions = new FeedSuggestionsState();
