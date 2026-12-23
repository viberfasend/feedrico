<script lang="ts">
  // Library Health (#153): what makes a big Library heavy without helping. Four kinds, each in
  // its own tab with only the actions that fit it:
  // - Stale Feeds: still followed, but nothing new for longer than the chosen threshold.
  // - No Articles: Feeds that never delivered an Article.
  // - Duplicate Feeds: groups that look like one Feed followed several times. Each group keeps
  //   exactly one Feed, which the user can change, so the count is what would go, not what is listed.
  // - Empty Folders: Folders without Feeds. Removing them never touches a Feed and can be undone.
  // Feed actions (Open website, Retry, Unsubscribe) work on Feeds only. Listing makes no requests.
  // Feed rows are virtualized: an Archivist may have hundreds of stale Feeds.
  // The frame never moves: title, tabs and footer keep their place while loading, on every tab,
  // while confirming and after a reload. Only the panel's list scrolls.
  import { app } from '../state.svelte';
  import { tokens } from '../tokens/runtime.svelte';
  import { shortDate } from '../format';
  import { DEFAULT_STALE_SECONDS, classifyStaleness, type DuplicateGroup, type EmptyFolder, type FeedHealth } from '../api';
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import ActionButton from '../ui/ActionButton.svelte';
  import Button from '../ui/Button.svelte';
  import Dialog from '../ui/Dialog.svelte';
  import Select from '../ui/Select.svelte';
  import Tabs from '../ui/Tabs.svelte';
  import FeedIcon from './FeedIcon.svelte';

  type Tab = 'stale' | 'zero' | 'duplicates' | 'folders';

  const DAY = 24 * 60 * 60;
  const thresholds = [
    { value: String(90 * DAY), label: '3 months' },
    { value: String(DEFAULT_STALE_SECONDS), label: '6 months' },
    { value: String(365 * DAY), label: '1 year' },
    { value: String(730 * DAY), label: '2 years' },
  ];

  let feedHealth = $state<FeedHealth[]>([]);
  let duplicateGroups = $state<DuplicateGroup[]>([]);
  let emptyFolders = $state<EmptyFolder[]>([]);
  let loaded = $state(false);
  let failed = $state(false);
  let threshold = $state(DEFAULT_STALE_SECONDS);
  let tab = $state<Tab>('stale');

  const thresholdLabel = $derived(thresholds.find((t) => Number(t.value) === threshold)?.label ?? '');
  const staleFeeds = $derived(feedHealth.filter((f) => classifyStaleness(f, threshold) === 'stale'));
  const zeroFeeds = $derived(feedHealth.filter((f) => classifyStaleness(f, threshold) === 'zeroArticles'));
  /** Feeds that would go if every group kept one. */
  const duplicateCount = $derived(duplicateGroups.reduce((sum, g) => sum + g.feeds.length - 1, 0));
  const tidy = $derived(loaded && staleFeeds.length === 0 && zeroFeeds.length === 0 && duplicateGroups.length === 0 && emptyFolders.length === 0);

  async function load() {
    failed = false;
    try {
      [feedHealth, duplicateGroups, emptyFolders] = await Promise.all([
        app.feedHealth(),
        app.duplicateFeeds(),
        app.emptyFolders(),
      ]);
    } catch (e) {
      failed = true;
      app.notify(`Couldn’t check the Library: ${e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e)}`);
    }
    if (!loaded && !failed && tab === 'stale') {
      // Open on the first kind that has something to show.
      tab = staleFeeds.length ? 'stale' : zeroFeeds.length ? 'zero' : duplicateGroups.length ? 'duplicates' : emptyFolders.length ? 'folders' : 'stale';
    }
    loaded = !failed;
  }
  void load();

  // ---- Feed rows (virtualized) ----
  const OVERSCAN = 6;
  const rowHeight = $derived(tokens.px('--broken-feeds-row-height') || 56);
  let scrollTop = $state(0);
  let viewHeight = $state(0);
  $effect(() => {
    void tab;
    scrollTop = 0;
  });

  const feedsLabel = (n: number) => (n === 1 ? '1 Feed' : `${n} Feeds`);
  const articlesLabel = (n: number) => (n === 1 ? '1 Article' : `${n} Articles`);
  const nameOf = (feeds: FeedHealth[]) => (feeds.length === 1 ? feeds[0]!.title : feedsLabel(feeds.length));
  /** Counts appear once they are known; the tabs keep their width either way. */
  const count = (n: number) => (loaded ? ` (${n})` : '');
  const foldersLabel = (n: number) => (n === 1 ? '1 empty Folder' : `${n} empty Folders`);
  const lastArticle = (f: FeedHealth) => (f.newestArticleDate ? `last Article ${shortDate(f.newestArticleDate)}` : 'no Articles yet');
  const lastWorked = (at: number | null) => (at ? `fetched fine ${shortDate(at)}` : 'never fetched fine');

  // ---- Actions ----
  const retrying = new SvelteSet<number>();
  /** Feeds to unsubscribe from, waiting for confirmation; `keep` is the duplicate that stays. */
  let confirm = $state<{ feeds: FeedHealth[]; keep?: FeedHealth } | null>(null);
  let removing = $state(false);

  // Which Feed of a duplicate group stays: the user's choice, else the first (the core sorts the
  // best one to keep first). Kept by Feed id, so a choice survives a reload.
  const chosen = new SvelteSet<number>();
  const keptOf = (group: DuplicateGroup) => group.feeds.find((f) => chosen.has(f.id)) ?? group.feeds[0]!;
  function keep(group: DuplicateGroup, feed: FeedHealth) {
    for (const other of group.feeds) chosen.delete(other.id);
    chosen.add(feed.id);
  }

  async function retry(feed: FeedHealth) {
    retrying.add(feed.id);
    const error = await app.retryFeed(feed.id);
    retrying.delete(feed.id);
    app.notify(error === null ? `${feed.title} works again` : `${feed.title} still fails: ${error}`);
    await load();
  }

  /** The button that asked, so focus can go back to it. */
  let askedBy: HTMLElement | null = null;
  let panel = $state<HTMLDivElement>();

  function ask(event: MouseEvent, feeds: FeedHealth[], keep?: FeedHealth) {
    askedBy = event.currentTarget as HTMLElement | null;
    confirm = { feeds, keep };
  }

  async function closeConfirm() {
    confirm = null;
    await tick(); // the list is inert until then
    if (askedBy?.isConnected) askedBy.focus();
    else panel?.focus();
    askedBy = null;
  }

  // The question stays up until the list is reloaded: going back to the old list first would make
  // the rows jump twice.
  async function unsubscribe() {
    if (!confirm || removing) return;
    const { feeds, keep } = confirm;
    removing = true;
    if (await app.unsubscribeFeeds(feeds.map((f) => f.id))) {
      app.notify(`Unsubscribed from ${nameOf(feeds)}${keep ? `, kept ${keep.title}` : ''}`);
      await load();
    }
    removing = false;
    await closeConfirm();
  }

  // Another tab is another question.
  $effect(() => {
    void tab;
    confirm = null;
  });

  function onEscapeKeydown(event: KeyboardEvent) {
    if (!confirm) return;
    event.preventDefault(); // cancels the question, not the dialog
    if (!removing) void closeConfirm();
  }

  async function removeFolders() {
    removing = true;
    await app.removeEmptyFolders(load);
    removing = false;
  }

  // Cancel takes focus when a confirmation appears, so Enter never removes anything.
  let confirmBox = $state<HTMLDivElement>();
  $effect(() => {
    confirmBox?.querySelector<HTMLButtonElement>('button')?.focus();
  });
</script>

{#snippet feedList(items: FeedHealth[], label: string)}
  {@const first = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN)}
  {@const last = Math.min(items.length, Math.ceil((scrollTop + viewHeight) / rowHeight) + OVERSCAN)}
  <div
    class="list"
    role="list"
    aria-label={label}
    bind:clientHeight={viewHeight}
    onscroll={(e) => (scrollTop = (e.currentTarget as HTMLDivElement).scrollTop)}
  >
    <div class="spacer" style:height="{items.length * rowHeight}px">
      {#each items.slice(first, last) as feed, i (feed.id)}
        <div
          class="row"
          role="listitem"
          aria-setsize={items.length}
          aria-posinset={first + i + 1}
          style:height="{rowHeight}px"
          style:transform="translateY({(first + i) * rowHeight}px)"
        >
          <FeedIcon feedId={feed.id} title={feed.title} favicon={feed.favicon} />
          <div class="text">
            <div class="title" title={feed.title}>{feed.title}</div>
            <div class="meta" title={feed.lastError ?? ''}>
              {#if feed.folderName}<span>{feed.folderName}</span> ·{/if}
              <span>{lastArticle(feed)}</span>
              ·
              {#if feed.isBroken}
                <span class="error">fails: {feed.lastError}</span>
              {:else}
                <span>{lastWorked(feed.lastSuccessAt)}</span>
              {/if}
            </div>
          </div>
          <div class="row-actions">
            {#if feed.siteUrl}
              <ActionButton
                icon="external"
                label="Open website"
                ariaLabel={`Open the website of ${feed.title}`}
                labelMode="never"
                onclick={() => app.openExternal(feed.siteUrl!)}
              />
            {/if}
            <ActionButton
              icon="refresh"
              label="Retry"
              ariaLabel={retrying.has(feed.id) ? `Retrying ${feed.title}` : `Retry ${feed.title} now`}
              labelMode="never"
              disabled={retrying.has(feed.id)}
              onclick={() => void retry(feed)}
            />
            <ActionButton
              icon="close"
              label="Unsubscribe…"
              ariaLabel={`Unsubscribe from ${feed.title}`}
              labelMode="never"
              variant="danger"
              onclick={(e) => ask(e, [feed])}
            />
          </div>
        </div>
      {/each}
    </div>
  </div>
{/snippet}

{#snippet confirmUnsubscribe(target: { feeds: FeedHealth[]; keep?: FeedHealth })}
  {@const starred = target.feeds.reduce((sum, f) => sum + f.starredCount, 0)}
  <div class="confirm" role="group" aria-label="Confirm unsubscribe" bind:this={confirmBox}>
    {#if target.keep}
      <p>
        Unsubscribe from the other {target.feeds.length === 1 ? 'one' : feedsLabel(target.feeds.length)}? You
        keep {target.keep.title} ({target.keep.url}).
      </p>
    {:else}
      <p>Unsubscribe from {nameOf(target.feeds)}?</p>
    {/if}
    <p>
      {target.feeds.length === 1 ? 'Its' : 'Their'} Articles and cached images are removed from this
      Library{#if starred}, including <strong>{starred === 1 ? '1 Starred Article' : `${starred} Starred Articles`}</strong>{/if}.
      This can't be undone. Folders stay as they are.
    </p>
    <div class="actions">
      <Button onclick={() => void closeConfirm()}>Cancel</Button>
      <Button variant="danger" onclick={() => void unsubscribe()}>{removing ? 'Unsubscribing…' : 'Unsubscribe'}</Button>
    </div>
  </div>
{/snippet}

<Dialog bind:open={app.libraryHealthOpen} {onEscapeKeydown} title="Library Health" class="library-health-dialog">
  <div class="head">
    <p class="intro">
      {tidy
        ? 'Nothing to tidy up. Your Library is in good shape.'
        : 'Quiet, empty and duplicate Feeds, and Folders with nothing in them. Nothing changes until you act.'}
    </p>
    <label class="threshold">
      <span>Stale after</span>
      <Select
        label="Stale after"
        value={String(threshold)}
        options={thresholds}
        onchange={(v) => (threshold = Number(v))}
      />
    </label>
  </div>

  <Tabs
    bind:value={tab}
    class="health-tabs"
    tabs={[
      { value: 'stale', label: `Stale Feeds${count(staleFeeds.length)}` },
      { value: 'zero', label: `No Articles${count(zeroFeeds.length)}` },
      { value: 'duplicates', label: `Duplicate Feeds${count(duplicateCount)}` },
      { value: 'folders', label: `Empty Folders${count(emptyFolders.length)}` },
    ]}
  >
    {#snippet children(value: string)}
      <!-- Only the open tab renders: its list owns the shared scroll position. -->
      {#if value === tab}
        <div class="panel" tabindex="-1" bind:this={panel}>
          <div class="panel-content" inert={confirm !== null}>
            {#if failed}
              <p class="hint">Couldn’t check the Library.</p>
              <div><Button onclick={() => void load()}>Try again</Button></div>
            {:else if !loaded}
              <p class="hint">Checking the Library…</p>
            {:else if value === 'stale'}
              <p class="hint">No new Article for more than {thresholdLabel}.</p>
              {#if staleFeeds.length}
                {@render feedList(staleFeeds, 'Stale Feeds')}
              {:else}
                <p class="none">No stale Feeds.</p>
              {/if}
            {:else if value === 'zero'}
              <p class="hint">These Feeds never delivered an Article. Retry one to see whether it works now.</p>
              {#if zeroFeeds.length}
                {@render feedList(zeroFeeds, 'Feeds without Articles')}
              {:else}
                <p class="none">Every Feed has Articles.</p>
              {/if}
            {:else if value === 'duplicates'}
              <p class="hint">
                Choose which Feed of each group to keep. Preselected: one that works, then the one with
                the most Articles.
              </p>
              {#if duplicateGroups.length}
                <div class="duplicate-groups">
                  {#each duplicateGroups as group (Math.min(...group.feeds.map((f) => f.id)))}
                    {@const kept = keptOf(group)}
                    {@const others = group.feeds.filter((f) => f.id !== kept.id)}
                    <fieldset class="duplicate-group">
                      <legend class="sr-only">Feed to keep: {kept.title}</legend>
                      <div class="group-header">
                        <strong>{group.reason === 'sameUrl' ? 'Same address' : 'Possibly the same'}</strong>
                        <span class="group-reason">
                          {group.reason === 'sameUrl'
                            ? 'apart from http, www or a final slash'
                            : 'same title and website; compare the addresses'}
                        </span>
                      </div>
                      <ul class="duplicate-feeds">
                        {#each group.feeds as feed (feed.id)}
                          <li class="duplicate-feed-row">
                            <label class="choice">
                              <input
                                type="radio"
                                name="keep-{group.feeds[0]!.id}"
                                checked={feed.id === kept.id}
                                onchange={() => keep(group, feed)}
                              />
                              <span class="sr-only">Keep</span>
                              <FeedIcon feedId={feed.id} title={feed.title} favicon={feed.favicon} />
                              <span class="text">
                                <span class="title" title={feed.title}>{feed.title}</span>
                                <span class="meta" title={feed.url}>{feed.url}</span>
                                <span class="meta" title={feed.lastError ?? ''}>
                                  {#if feed.folderName}{feed.folderName} ·{/if}
                                  {articlesLabel(feed.articleCount)}
                                  {#if feed.starredCount}· {feed.starredCount} Starred{/if}
                                  {#if feed.isBroken}· <span class="error">fails: {feed.lastError}</span>{/if}
                                </span>
                              </span>
                            </label>
                            <!-- In a group of two, the group's button says the same. -->
                            {#if others.length > 1 && feed.id !== kept.id}
                              <ActionButton
                                icon="close"
                                label="Unsubscribe…"
                                ariaLabel={`Unsubscribe from ${feed.title}`}
                                labelMode="never"
                                variant="danger"
                                onclick={(e) => ask(e, [feed])}
                              />
                            {/if}
                          </li>
                        {/each}
                      </ul>
                      <div class="actions">
                        <Button variant="danger" onclick={(e) => ask(e, others, kept)}>
                          Unsubscribe from the other {others.length === 1 ? 'one' : others.length}…
                        </Button>
                      </div>
                    </fieldset>
                  {/each}
                </div>
              {:else}
                <p class="none">No duplicate Feeds found.</p>
              {/if}
            {:else}
              <p class="hint">Folders without Feeds. Removing them never touches a Feed, and you can undo it.</p>
              {#if emptyFolders.length}
                <ul class="folders" aria-label="Empty Folders">
                  {#each emptyFolders as folder (folder.id)}
                    <li>{folder.name}</li>
                  {/each}
                </ul>
              {:else}
                <p class="none">No empty Folders.</p>
              {/if}
            {/if}
          </div>
          {#if confirm}
            {@render confirmUnsubscribe(confirm)}
          {/if}
        </div>
      {/if}
    {/snippet}
  </Tabs>

  <!-- One row, always there: what the open tab can do to all of its list, and Close. -->
  <div class="footer">
    {#if loaded && tab === 'stale' && staleFeeds.length}
      <Button variant="danger" disabled={confirm !== null} onclick={(e) => ask(e, staleFeeds)}>
        Unsubscribe from all {staleFeeds.length === 1 ? '1 stale Feed' : `${staleFeeds.length} stale Feeds`}…
      </Button>
    {:else if loaded && tab === 'zero' && zeroFeeds.length}
      <Button variant="danger" disabled={confirm !== null} onclick={(e) => ask(e, zeroFeeds)}>
        Unsubscribe from all {feedsLabel(zeroFeeds.length)} without Articles…
      </Button>
    {:else if loaded && tab === 'folders' && emptyFolders.length}
      <Button variant="primary" disabled={removing} onclick={() => void removeFolders()}>
        Remove {foldersLabel(emptyFolders.length)}
      </Button>
    {/if}
    <span class="close"><Button onclick={() => (app.libraryHealthOpen = false)}>Close</Button></span>
  </div>
</Dialog>

<style>
  /* A fixed frame: only the lists inside the panel scroll. */
  :global(div.dialog.library-health-dialog) {
    display: flex;
    flex-direction: column;
    width: min(var(--dialog-wide-width), calc(100vw - 2rem));
    height: min(var(--library-health-height), calc(100vh - 2rem));
    overflow: hidden;
  }
  :global(.library-health-dialog .health-tabs) {
    flex: 1;
    min-height: 0;
    grid-template-rows: auto minmax(0, 1fr);
  }
  :global(.library-health-dialog .tabs-content) {
    min-height: 0;
  }
  .panel {
    position: relative;
    height: 100%;
    outline: none;
  }
  .panel-content {
    display: flex;
    flex-direction: column;
    height: 100%;
  }
  /* Behind the question: out of reach, and visibly so. */
  .panel-content[inert] {
    opacity: 0.4;
  }
  .head {
    display: grid;
    justify-items: start;
    gap: var(--space-stack-sm);
    margin: 0 0 var(--space-stack-md);
  }
  .intro {
    margin: 0;
    color: var(--color-text-muted);
  }
  .threshold {
    display: flex;
    align-items: center;
    gap: var(--space-inline-sm);
    color: var(--color-text-muted);
    font-size: var(--font-size-small);
  }
  .threshold span {
    white-space: nowrap;
  }
  .hint,
  .none {
    margin: 0 0 var(--space-stack-sm);
    color: var(--color-text-muted);
    font-size: var(--font-size-small);
  }
  /* The scrollbar's room is always reserved, so rows don't change width with the list's length. */
  .list,
  .duplicate-groups,
  .folders {
    flex: 1;
    min-height: 0;
    overflow-y: scroll;
    overscroll-behavior-y: none;
  }
  .list {
    position: relative;
    border-block: 1px solid var(--color-border-subtle);
  }
  .spacer {
    position: relative;
  }
  .row {
    position: absolute;
    inset-inline: 0;
    display: flex;
    align-items: center;
    gap: var(--space-inline-sm);
    padding-inline: var(--space-inset-sm);
    border-block-end: 1px solid var(--color-border-subtle);
  }
  .row:focus-within {
    background: var(--color-surface-hover);
  }
  .text {
    flex: 1;
    min-width: 0;
  }
  .title,
  .meta {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    font-weight: var(--font-weight-medium);
  }
  .meta {
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
  .error {
    color: var(--color-status-danger-text);
  }
  .row-actions {
    flex: none;
    display: flex;
    gap: var(--space-inline-xs);
  }
  .duplicate-group + .duplicate-group {
    margin-block-start: var(--space-stack-md);
  }
  .duplicate-group {
    min-inline-size: 0;
    margin: 0;
    border: 1px solid var(--color-border-subtle);
    border-radius: var(--radius-control);
    padding: var(--space-inset-sm);
  }
  .group-header {
    display: flex;
    align-items: baseline;
    gap: var(--space-inline-sm);
    margin-bottom: var(--space-stack-sm);
  }
  .group-reason {
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
  .duplicate-feeds {
    list-style: none;
    margin: 0;
    padding: 0;
    border-block: 1px solid var(--color-border-subtle);
  }
  .duplicate-feed-row {
    display: flex;
    align-items: center;
    gap: var(--space-inline-sm);
    padding: var(--space-inset-sm);
    border-block-end: 1px solid var(--color-border-subtle);
  }
  .duplicate-feed-row:last-child {
    border-block-end: none;
  }
  .choice {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--space-inline-sm);
    cursor: pointer;
  }
  .choice input {
    flex: none;
    margin: 0;
    accent-color: var(--color-accent-default);
  }
  .choice .title,
  .choice .meta {
    display: block;
  }
  .folders {
    list-style: none;
    margin: 0;
    padding: 0;
    border-block: 1px solid var(--color-border-subtle);
  }
  .folders li {
    padding: var(--space-inset-sm);
    border-block-end: 1px solid var(--color-border-subtle);
  }
  .folders li:last-child {
    border-block-end: none;
  }
  /* Over the list, not instead of it: nothing moves, and the list keeps its scroll position. */
  .confirm {
    position: absolute;
    inset-inline: 0;
    inset-block-end: 0;
    max-height: 100%;
    overflow-y: auto;
    padding: var(--space-inset-lg);
    border: 1px solid var(--color-border-default);
    border-radius: var(--radius-control);
    background: var(--color-surface-sunken);
  }
  .confirm p {
    margin: 0 0 var(--space-stack-md);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-inline-sm);
    margin-block-start: var(--space-stack-md);
  }
  .footer {
    display: flex;
    align-items: center;
    gap: var(--space-inline-sm);
    margin-block-start: var(--space-stack-md);
    border-block-start: 1px solid var(--color-border-subtle);
    padding-block-start: var(--space-stack-md);
  }
  .close {
    margin-inline-start: auto;
  }
</style>
