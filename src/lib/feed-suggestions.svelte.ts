// Feed suggestions (#152): same-site discovery and Assistant suggestions.
// The Assistant phase: on explicit action, send Feed titles and site domains to the user's own
// Assistant and show the returned candidate websites; each candidate is then verified with
// autodiscovery before it is offered.
import { api, isCommandError, type FeedCandidate, type Suggestion } from './api';
import { app, errorMessage } from './state.svelte';
import {
  assistantNames,
  runAssistant,
  type AssistantAction,
  type AssistantErrorKind,
  type AssistantResult,
  type RunningTask,
} from './assistant';
import { assistantErrorKinds, assist, describeError } from './assistant-state.svelte';

/** What is being suggested for: a specific Feed, or all Feeds. */
export type SuggestionScope = { kind: 'feed'; id: number; title: string; siteUrl: string };

export interface FeedSuggestion {
  url: string;
  title: string;
  /** Whether this suggestion has been dismissed in the current session. */
  dismissed: boolean;
}

export type Phase = 'running' | 'done' | 'stopped' | 'error';

/** One Assistant-suggested candidate URL that may or may not resolve to a real Feed. */
export interface CandidateUrl {
  url: string;
  /** Whether verification succeeded and it's a valid Feed. */
  verified: boolean;
  /** The Feed title if verified. */
  title?: string;
}

class FeedSuggestionsState {
  /** The suggestion dialog. */
  open = $state(false);
  phase = $state<Phase | null>(null);
  scope = $state<SuggestionScope | null>(null);
  suggestions = $state<FeedSuggestion[]>([]);
  error = $state<string | null>(null);
  busy = $state(false);
  /** For Assistant phase: candidate URLs before verification. */
  candidates = $state<CandidateUrl[]>([]);
  /** What the polite live region says. */
  announcement = $state('');
  private task: RunningTask | null = null;
  private seq = 0;

  get running() {
    return this.phase === 'running';
  }

  get assistantName() {
    return assist.setup ? assistantNames[assist.setup.kind] : '';
  }

  /** The site URL for the current scope. */
  get siteUrl() {
    return this.scope?.siteUrl ?? '';
  }

  /** All existing Feed URLs in the Library. */
  get existingFeedUrls(): string[] {
    const sidebar = app.sidebar;
    if (!sidebar) return [];
    return [
      ...sidebar.feeds.map((f) => f.siteUrl ?? ''),
      ...sidebar.folders.flatMap((folder) => folder.feeds.map((f) => f.siteUrl ?? '')),
    ].filter((url) => url);
  }

  /**
   * One explicit user action: ask for suggestions for a specific Feed.
   * Uses same-site discovery against its site URL.
   */
  async start(scope: SuggestionScope) {
    this.seq++;
    const seq = this.seq;
    this.scope = scope;
    this.suggestions = [];
    this.candidates = [];
    this.error = null;
    this.phase = 'running';
    this.busy = true;
    this.announcement = 'Discovering feeds...';

    try {
      const suggestions = await api.suggestFeedsFast(scope.siteUrl, this.existingFeedUrls);
      if (this.seq !== seq) return;
      
      this.suggestions = suggestions.map((c) => ({
        url: c.url,
        title: c.title ?? c.url,
        dismissed: false,
      }));
      this.phase = 'done';
      this.announcement = suggestions.length > 0 
        ? `${suggestions.length} suggestion${suggestions.length === 1 ? '' : 's'} found`
        : 'No suggestions found';
    } catch (e) {
      if (this.seq !== seq) return;
      this.phase = 'error';
      this.error = errorMessage(e);
      this.announcement = 'Failed to discover feeds';
    } finally {
      this.busy = false;
    }
  }

  /**
   * Assistant phase: on explicit action, ask the Assistant for candidate websites.
   * Then verify each candidate with autodiscovery.
   */
  async startAssistant(scope: SuggestionScope) {
    if (!assist.setup?.disclosureAccepted) return;
    
    this.seq++;
    const seq = this.seq;
    this.scope = scope;
    this.suggestions = [];
    this.candidates = [];
    this.error = null;
    this.phase = 'running';
    this.busy = true;
    this.announcement = `Asking ${this.assistantName}...`;

    // Prepare the feeds data for the Assistant
    const feedTitles = [scope.title];
    const siteDomains = scope.siteUrl ? [new URL(scope.siteUrl).hostname] : [];

    const action: AssistantAction = {
      kind: 'feedSuggestions',
      feedTitles,
      siteDomains,
    };

    try {
      this.task = runAssistant(action, () => {});
      const result: AssistantResult = await this.task.result;
      
      if (this.seq !== seq) return;
      
      // Parse candidate URLs from the result
      let candidateUrls: string[] = [];
      if (result.structured) {
        try {
          const structured = result.structured as { candidates?: string[] };
          candidateUrls = structured.candidates ?? [];
        } catch {
          // Try to parse from text
          const urls = result.text.match(/https?:\/\/[^\s]+/g) ?? [];
          candidateUrls = urls.map((u) => u.trim());
        }
      } else {
        const urls = result.text.match(/https?:\/\/[^\s]+/g) ?? [];
        candidateUrls = urls.map((u) => u.trim());
      }

      this.candidates = candidateUrls.map((url) => ({
        url,
        verified: false,
      }));
      
      this.announcement = 'Verifying candidates...';
      
      // Verify each candidate
      const verified = await api.verifyFeedCandidates(
        candidateUrls,
        this.existingFeedUrls
      );
      
      if (this.seq !== seq) return;
      
      this.suggestions = verified.map((s) => ({
        url: s.url,
        title: s.title,
        dismissed: false,
      }));
      
      // Update candidates with verification status
      this.candidates = candidateUrls.map((url) => {
        const found = verified.find((v) => v.url === url);
        return {
          url,
          verified: !!found,
          title: found?.title,
        };
      });
      
      this.phase = 'done';
      this.announcement = verified.length > 0
        ? `${verified.length} verified suggestion${verified.length === 1 ? '' : 's'}`
        : 'No valid feeds found';
    } catch (e) {
      if (this.seq !== seq) return;
      const kind: AssistantErrorKind =
        isCommandError(e) && assistantErrorKinds.includes(e.kind as AssistantErrorKind)
          ? (e.kind as AssistantErrorKind)
          : 'failed';
      if (kind === 'cancelled') {
        this.phase = 'stopped';
        this.announcement = 'Stopped';
      } else {
        this.phase = 'error';
        this.error = errorMessage(e);
        this.announcement = describeError(kind, assist.setup?.kind ?? 'claudeCode').what;
      }
    } finally {
      this.task = null;
      this.busy = false;
    }
  }

  /** Stop: ends the current process; what already arrived stays. */
  stop() {
    const task = this.task;
    this.task = null;
    task?.cancel().catch(() => {});
  }

  /** Dismiss one suggestion for this session. */
  dismiss(url: string) {
    this.suggestions = this.suggestions.map((s) =>
      s.url === url ? { ...s, dismissed: true } : s
    );
  }

  /** Dismiss all suggestions for this session. */
  dismissAll() {
    this.suggestions = this.suggestions.map((s) => ({ ...s, dismissed: true }));
  }

  /** Follow a suggestion: add it as a Feed through the existing Add Feed flow. */
  async follow(suggestion: FeedSuggestion, folderId: number | null) {
    if (this.suggestions.some((s) => s.url === suggestion.url && !s.dismissed)) {
      // Mark as dismissed when followed
      this.dismiss(suggestion.url);
    }
    
    try {
      const outcome = await app.addFeed(suggestion.url, suggestion.title, null, folderId);
      return outcome;
    } catch (e) {
      app.notify(errorMessage(e));
      return false;
    }
  }

  /** Close the dialog; a running task is cancelled and its result thrown away. */
  close() {
    this.seq++;
    this.stop();
    this.open = false;
    this.phase = null;
    this.scope = null;
    this.suggestions = [];
    this.candidates = [];
    this.error = null;
    this.announcement = '';
    this.busy = false;
  }

  /** For tests: back to the initial state. */
  reset() {
    this.close();
  }
}

export const feedSuggestions = new FeedSuggestionsState();
