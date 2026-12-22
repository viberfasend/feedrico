<script lang="ts">
  // Library Health (#153): what makes a big Library heavy without helping. Four kinds, each in
  // its own tab with only the actions that fit it:
  // - Stale Feeds: still followed, but nothing new for longer than the chosen threshold.
  // - No Articles: Feeds that never delivered an Article.
  // - Duplicate Feeds: Feeds with the same title or site_url — likely subscribed twice.
  // - Empty Folders: Folders without Feeds. Removing them never touches a Feed and can be undone.
  // Feed actions (Open website, Retry, Unsubscribe) work on Feeds only. Listing makes no requests.
  // Feed rows are virtualized: an Archivist may have hundreds of stale Feeds.
  import { app } from '../state.svelte';
  import { tokens } from '../tokens/runtime.svelte';
  import { shortDate } from '../format';
  import { DEFAULT_STALE_SECONDS, classifyStaleness, type DuplicateGroup, type EmptyFolder, type FeedHealth } from '../api';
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
  let threshold = $state(DEFAULT_STALE_SECONDS);
  let tab = $state<Tab>('stale');

  const thresholdLabel = $derived(thresholds.find((t) => Number(t.value) === threshold)?.label ?? '');
  const staleFeeds = $derived(feedHealth.filter((f) => classifyStaleness(f, threshold) === 'stale'));
  const zeroFeeds = $derived(feedHealth.filter((f) => classifyStaleness(f, threshold) === 'zeroArticles'));
  const duplicateCount = $derived(duplicateGroups.reduce((sum, g) => sum + g.feeds.length, 0));
  const tidy = $derived(loaded && staleFeeds.length === 0 && zeroFeeds.length === 0 && duplicateGroups.length === 0 && emptyFolders.length === 0);

  async function load() {
    try {
      [feedHealth, duplicateGroups, emptyFolders] = await Promise.all([
        app.feedHealth(),
        app.duplicateFeeds(),
        app.emptyFolders(),
      ]);
    } catch (e) {
      app.notify(`Couldn’t check the Library: ${e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e)}`);
    }
    if (!loaded) {
      // Open on the first kind that has something to show.
      tab = staleFeeds.length ? 'stale' : zeroFeeds.length ? 'zero' : duplicateGroups.length ? 'duplicates' : emptyFolders.length ? 'folders' : 'stale';
    }
    loaded = true;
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
  const foldersLabel = (n: number) => (n === 1 ? '1 empty Folder' : `${n} empty Folders`);
  const lastArticle = (f: FeedHealth) => (f.newestArticleDate ? `last Article ${shortDate(f.newestArticleDate)}` : 'no Articles yet');
  const lastWorked = (at: number | null) => (at ? `fetched fine ${shortDate(at)}` : 'never fetched fine');

  // ---- Actions ----
  const retrying = new SvelteSet<number>();
  /** Feeds to unsubscribe from, waiting for confirmation. */
  let confirm = $state<{ ids: number[]; name: string } | null>(null);
  let removing = $state(false);

  async function retry(feed: FeedHealth) {
    retrying.add(feed.id);
    const error = await app.retryFeed(feed.id);
    retrying.delete(feed.id);
    app.notify(error === null ? `${feed.title} works again` : `${feed.title} still fails: ${error}`);
    await load();
  }

  async function unsubscribe() {
    const target = confirm;
    confirm = null;
    if (!target) return;
    if (await app.unsubscribeFeeds(target.ids)) {
      app.notify(`Unsubscribed from ${target.name}`);
      await load();
    }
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
              onclick={() => (confirm = { ids: [feed.id], name: feed.title })}
            />
          </div>
        </div>
      {/each}
    </div>
  </div>
{/snippet}

{#snippet confirmUnsubscribe(target: { ids: number[]; name: string })}
  {@const what = target.ids.length === 1 ? target.name : feedsLabel(target.ids.length)}
  <div class="confirm" role="group" aria-label="Confirm unsubscribe" bind:this={confirmBox}>
    <p>
      Unsubscribe from {what}? Their Articles and cached images are removed from this Library. This
      can't be undone. Folders stay as they are.
    </p>
    <div class="actions">
      <Button onclick={() => (confirm = null)}>Cancel</Button>
      <Button variant="danger" onclick={() => void unsubscribe()}>Unsubscribe</Button>
    </div>
  </div>
{/snippet}

<Dialog bind:open={app.libraryHealthOpen} title="Library Health" class="library-health-dialog">
  {#if !loaded}
    <p class="intro">Checking the Library…</p>
  {:else if tidy}
    <p class="intro">
      Nothing to tidy up: every Feed published within {thresholdLabel}, every Feed has Articles, no
      duplicate Feeds, and every Folder has Feeds.
    </p>
  {:else}
    <div class="head">
      <p class="intro">Feeds that went quiet and Folders with nothing in them. Nothing changes until you act.</p>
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
        { value: 'stale', label: `Stale Feeds (${staleFeeds.length})` },
        { value: 'zero', label: `No Articles (${zeroFeeds.length})` },
        { value: 'duplicates', label: `Duplicate Feeds (${duplicateCount})` },
        { value: 'folders', label: `Empty Folders (${emptyFolders.length})` },
      ]}
    >
      {#snippet children(value: string)}
        <!-- Only the open tab renders: its list owns the shared scroll position. -->
        {#if value !== tab}
          <!-- hidden tab -->
        {:else if confirm}
          {@render confirmUnsubscribe(confirm)}
        {:else if value === 'stale'}
          <p class="hint">No new Article for more than {thresholdLabel}. They still fetch; they just went quiet.</p>
          {#if staleFeeds.length}
            {@render feedList(staleFeeds, 'Stale Feeds')}
            <div class="actions">
              <Button
                variant="danger"
                onclick={() => (confirm = { ids: staleFeeds.map((f) => f.id), name: feedsLabel(staleFeeds.length) })}
              >
                Unsubscribe from all {staleFeeds.length === 1 ? '1 stale Feed' : `${staleFeeds.length} stale Feeds`}…
              </Button>
            </div>
          {:else}
            <p class="none">No stale Feeds.</p>
          {/if}
        {:else if value === 'zero'}
          <p class="hint">These Feeds never delivered an Article. Retry one to see whether it works now.</p>
          {#if zeroFeeds.length}
            {@render feedList(zeroFeeds, 'Feeds without Articles')}
            <div class="actions">
              <Button
                variant="danger"
                onclick={() => (confirm = { ids: zeroFeeds.map((f) => f.id), name: feedsLabel(zeroFeeds.length) })}
              >
                Unsubscribe from all {feedsLabel(zeroFeeds.length)} without Articles…
              </Button>
            </div>
          {:else}
            <p class="none">Every Feed has Articles.</p>
          {/if}
        {:else if value === 'duplicates'}
          <p class="hint">Feeds with the same title or site URL — likely subscribed twice. Unsubscribe from the redundant ones.</p>
          {#if duplicateGroups.length}
            <div class="duplicate-groups">
              {#each duplicateGroups as group (group.reason + group.key)}
                <div class="duplicate-group">
                  <div class="group-header">
                    <strong>{group.key}</strong>
                    <span class="group-reason">({group.reason === 'title' ? 'same title' : 'same site URL'})</span>
                  </div>
                  <ul class="duplicate-feeds" aria-label={`Duplicate Feeds: ${group.key}`}>
                    {#each group.feeds as feed (feed.id)}
                      <li class="duplicate-feed-row">
                        <FeedIcon feedId={feed.id} title={feed.title} favicon={feed.favicon} />
                        <div class="text">
                          <div class="title" title={feed.title}>{feed.title}</div>
                          <div class="meta" title={feed.siteUrl ?? ''}>
                            {#if feed.folderName}<span>{feed.folderName}</span> ·{/if}
                            <span>{feed.siteUrl ?? 'no site URL'}</span>
                          </div>
                        </div>
                        <div class="row-actions">
                          <ActionButton
                            icon="close"
                            label="Unsubscribe…"
                            ariaLabel={`Unsubscribe from ${feed.title}`}
                            labelMode="never"
                            variant="danger"
                            onclick={() => (confirm = { ids: [feed.id], name: feed.title })}
                          />
                        </div>
                      </li>
                    {/each}
                  </ul>
                  <div class="actions">
                    <Button
                      variant="danger"
                      onclick={() => (confirm = { ids: group.feeds.map((f) => f.id), name: `all ${feedsLabel(group.feeds.length)} in “${group.key}”` })}
                    >
                      Unsubscribe from all {feedsLabel(group.feeds.length)} in this group…
                    </Button>
                  </div>
                </div>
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
            <div class="actions">
              <Button variant="primary" disabled={removing} onclick={() => void removeFolders()}>
                Remove {foldersLabel(emptyFolders.length)}
              </Button>
            </div>
          {:else}
            <p class="none">No empty Folders.</p>
          {/if}
        {/if}
      {/snippet}
    </Tabs>
  {/if}

  <div class="actions footer">
    <Button onclick={() => (app.libraryHealthOpen = false)}>Close</Button>
  </div>
</Dialog>

<style>
  :global(.library-health-dialog) {
    width: min(var(--dialog-wide-width), calc(100vw - 2rem)) !important;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-inline-md);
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
  .list {
    position: relative;
    max-height: var(--broken-feeds-list-max-height);
    overflow-y: auto;
    overscroll-behavior-y: none;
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
  .duplicate-groups {
    display: flex;
    flex-direction: column;
    gap: var(--space-stack-md);
  }
  .duplicate-group {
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
  .duplicate-feed-row .text {
    flex: 1;
    min-width: 0;
  }
  .duplicate-feed-row .title,
  .duplicate-feed-row .meta {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .duplicate-feed-row .title {
    font-weight: var(--font-weight-medium);
  }
  .duplicate-feed-row .meta {
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
  .duplicate-feed-row .row-actions {
    flex: none;
    display: flex;
    gap: var(--space-inline-xs);
  }
  .folders {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: var(--broken-feeds-list-max-height);
    overflow-y: auto;
    border-block: 1px solid var(--color-border-subtle);
  }
  .folders li {
    padding: var(--space-inset-sm);
    border-block-end: 1px solid var(--color-border-subtle);
  }
  .folders li:last-child {
    border-block-end: none;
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
    border-block-start: 1px solid var(--color-border-subtle);
    padding-block-start: var(--space-stack-md);
  }
</style>
