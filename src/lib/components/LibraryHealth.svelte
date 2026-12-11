<script lang="ts">
  // Library Health dialog (issue #153): lists stale Feeds, Feeds with zero Articles, and
  // empty Folders. Modeled on BrokenFeeds.svelte. Rows are virtualized.
  import { SvelteSet } from 'svelte/reactivity';
  import { app } from '../state.svelte';
  import { tokens } from '../tokens/runtime.svelte';
  import { DEFAULT_STALE_SECONDS, classifyStaleness, type FeedHealth, type EmptyFolder } from '../api';
  import Button from '../ui/Button.svelte';
  import Dialog from '../ui/Dialog.svelte';
  import ActionButton from '../ui/ActionButton.svelte';
  import FeedIcon from './FeedIcon.svelte';

  const OVERSCAN = 6;
  const rowHeight = $derived(tokens.px('--library-health-row-height') || 56);
  let scrollTop = $state(0);
  let viewHeight = $state(0);

  // Health data
  let feedHealth = $state<FeedHealth[]>([]);
  let emptyFolders = $state<EmptyFolder[]>([]);
  let loading = $state(false);

  // Staleness threshold (configurable, default 6 months)
  let staleThreshold = $state(DEFAULT_STALE_SECONDS);

  // Load health data when dialog opens
  async function loadHealth() {
    if (app.libraryHealthOpen) {
      loading = true;
      try {
        feedHealth = await app.feedHealth();
        emptyFolders = await app.emptyFolders();
      } catch (e) {
        console.error('Failed to load health data:', e);
        app.notify('Failed to load Library health');
      } finally {
        loading = false;
      }
    }
  }

  $effect(() => {
    if (app.libraryHealthOpen) {
      void loadHealth();
    }
  });

  // Categorize feeds
  const staleFeeds = $derived(
    feedHealth.filter((f) => classifyStaleness(f, staleThreshold) === 'stale')
  );
  const zeroArticleFeeds = $derived(
    feedHealth.filter((f) => classifyStaleness(f, staleThreshold) === 'zeroArticles')
  );

  // All feed items combined for display
  const allFeeds = $derived([...staleFeeds, ...zeroArticleFeeds]);

  // For virtualization
  const first = $derived(Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN));
  const last = $derived(Math.min(allFeeds.length, Math.ceil((scrollTop + viewHeight) / rowHeight) + OVERSCAN));
  const visible = $derived(allFeeds.slice(first, last));

  // Action state
  const retrying = new SvelteSet<number>();
  let status = $state('');
  // Unsubscribing Feeds (top) and removing empty Folders (bottom) are two different actions with
  // their own confirmations: Folder removal touches no Feeds, so it must never reuse the
  // unsubscribe confirmation (#155).
  let confirm = $state<{ ids: number[]; name: string } | null>(null);
  let folderConfirm = $state(false);

  const feedsLabel = (n: number) => (n === 1 ? '1 Feed' : `${n} Feeds`);
  const foldersLabel = (n: number) => (n === 1 ? '1 Folder' : `${n} Folders`);

  const lastWorked = (at: number | null) =>
    at ? `last worked ${new Date(at * 1000).toLocaleDateString()}` : 'has never worked';

  // `newestArticleDate` is max(article_date), so this date is the Feed's newest Article.
  const newestArticle = (at: number | null) =>
    at ? `newest ${new Date(at * 1000).toLocaleDateString()}` : 'no Articles';

  const stalenessLabel = (f: FeedHealth) => {
    const s = classifyStaleness(f, staleThreshold);
    if (s === 'zeroArticles') return 'no Articles';
    if (s === 'stale') return newestArticle(f.newestArticleDate);
    return 'fresh';
  };

  async function retry(id: number, title: string) {
    retrying.add(id);
    status = `Retrying ${title}…`;
    const error = await app.retryFeed(id);
    retrying.delete(id);
    status = error === null ? `${title} works again` : `${title} still fails: ${error}`;
    await loadHealth();
  }

  async function unsubscribe() {
    const target = confirm;
    confirm = null;
    if (!target) return;
    if (await app.unsubscribeFeeds(target.ids)) {
      status = `Unsubscribed from ${target.name}`;
      await loadHealth();
    }
  }

  /** Removes all empty Folders. No Feeds are touched; the toast's Undo restores the Folders. */
  async function removeEmptyFolders() {
    try {
      const removed = await app.removeEmptyFolders();
      if (removed.length === 0) {
        status = 'There are no empty Folders to remove';
        return;
      }
      const removedIds = new Set(removed.map((r) => r.id));
      emptyFolders = emptyFolders.filter((f) => !removedIds.has(f.id));
      status = `Removed ${removed.length} empty ${removed.length === 1 ? 'Folder' : 'Folders'}`;
      app.notify(`Removed ${removed.length} empty ${removed.length === 1 ? 'Folder' : 'Folders'}`, {
        label: 'Undo',
        run: async () => {
          await app.undoRemoveEmptyFolders(removed);
          emptyFolders = await app.emptyFolders();
          status = `Restored ${removed.length} empty ${removed.length === 1 ? 'Folder' : 'Folders'}`;
        },
      });
    } catch (e) {
      app.notify(`Failed to remove empty Folders: ${e}`);
    }
  }

  async function removeEmptyFoldersConfirmed() {
    folderConfirm = false;
    await removeEmptyFolders();
  }

  // Nothing left to show: close
  $effect(() => {
    if (app.libraryHealthOpen && !loading && allFeeds.length === 0 && emptyFolders.length === 0) {
      app.libraryHealthOpen = false;
      app.notify('Library is healthy');
    }
  });

  // Cancel takes focus when a confirmation appears
  let confirmBox = $state<HTMLDivElement>();
  let folderConfirmBox = $state<HTMLDivElement>();
  $effect(() => {
    (confirmBox ?? folderConfirmBox)?.querySelector<HTMLButtonElement>('button')?.focus();
  });
</script>

<Dialog bind:open={app.libraryHealthOpen} title="Library Health" class="library-health-dialog">
  {#if loading}
    <p class="intro">Loading Library health…</p>
  {:else}
    <p class="intro">
      {allFeeds.length === 0 && emptyFolders.length === 0
        ? 'Your Library is healthy!'
        : `${allFeeds.length} stale or empty ${allFeeds.length === 1 ? 'Feed' : 'Feeds'}${emptyFolders.length > 0 ? `, ${emptyFolders.length} empty ${emptyFolders.length === 1 ? 'Folder' : 'Folders'}` : ''}.`}
    </p>

    {#if allFeeds.length > 0}
      <div
        class="list"
        role="list"
        aria-label="Stale or empty Feeds"
        bind:clientHeight={viewHeight}
        onscroll={(e) => (scrollTop = (e.currentTarget as HTMLDivElement).scrollTop)}
      >
        <div class="spacer" style:height="{allFeeds.length * rowHeight}px">
          {#each visible as feed, i (feed.id)}
            <div
              class="row"
              role="listitem"
              aria-setsize={allFeeds.length}
              aria-posinset={first + i + 1}
              style:height="{rowHeight}px"
              style:transform="translateY({(first + i) * rowHeight}px)"
            >
              <FeedIcon feedId={feed.id} title={feed.title} favicon={feed.favicon} />
              <div class="text">
                <div class="title" title={feed.title}>{feed.title}</div>
                <div class="meta" title={feed.lastError ?? ''}>
                  {#if feed.folderName}
                    <span class="folder">{feed.folderName}</span>
                    ·
                  {/if}
                  <span class:zero={classifyStaleness(feed, staleThreshold) === 'zeroArticles'}
                    >{stalenessLabel(feed)}</span>
                  {#if feed.isBroken}
                    · <span class="error">{feed.lastError}</span>
                  {/if}
                  {#if feed.lastSuccessAt}
                    · <span>{lastWorked(feed.lastSuccessAt)}</span>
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
                  disabled={retrying.has(feed.id)}
                  onclick={() => void retry(feed.id, feed.title)}
                />
                <ActionButton
                  icon="close"
                  label="Unsubscribe"
                  ariaLabel={`Unsubscribe from ${feed.title}`}
                  tooltip="Unsubscribe…"
                  variant="danger"
                  onclick={() => (confirm = { ids: [feed.id], name: feed.title })}
                />
              </div>
            </div>
          {/each}
        </div>
      </div>
    {/if}

    {#if emptyFolders.length > 0}
      <div class="empty-folders">
        <p class="section-title">Empty Folders</p>
        <div class="empty-list">
          {#each emptyFolders as folder (folder.id)}
            <span class="empty-folder-badge">{folder.name}</span>
          {/each}
        </div>
      </div>
    {/if}

    <p class="sr-only" role="status">{status}</p>
  {/if}

  {#if confirm}
    {@const count = confirm.ids.length}
    <div class="confirm" role="group" aria-label="Confirm unsubscribe" bind:this={confirmBox}>
      <p>
        Unsubscribe from {count === 1 ? confirm.name : feedsLabel(count)}? Their Articles and cached
        images are removed from this Library. This can't be undone.
      </p>
      <div class="actions">
        <Button onclick={() => (confirm = null)}>Cancel</Button>
        <Button variant="primary" onclick={() => void unsubscribe()}>
          Unsubscribe from {count === 1 ? confirm.name : feedsLabel(count)}
        </Button>
      </div>
    </div>
  {:else if folderConfirm}
    <div
      class="confirm"
      role="group"
      aria-label="Confirm removing empty Folders"
      bind:this={folderConfirmBox}
    >
      <p>
        Remove {foldersLabel(emptyFolders.length)}? No Feeds are unsubscribed and no Articles are
        deleted — only the empty Folders are removed. You can undo this.
      </p>
      <div class="actions">
        <Button onclick={() => (folderConfirm = false)}>Cancel</Button>
        <Button variant="primary" onclick={() => void removeEmptyFoldersConfirmed()}>
          Remove {foldersLabel(emptyFolders.length)}
        </Button>
      </div>
    </div>
  {:else}
    <div class="actions">
      {#if emptyFolders.length > 0}
        <Button variant="ghost" onclick={() => (folderConfirm = true)}
          >Remove All Empty Folders…</Button
        >
      {/if}
      <Button onclick={() => (app.libraryHealthOpen = false)}>Close</Button>
    </div>
  {/if}
</Dialog>

<style>
  :global(.library-health-dialog) {
    width: min(var(--dialog-wide-width), calc(100vw - 2rem)) !important;
  }
  .intro {
    margin: 0 0 var(--space-stack-md);
    color: var(--color-text-muted);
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
  .folder {
    color: var(--color-text-muted);
  }
  .zero {
    color: var(--color-status-danger-text);
  }
  .error {
    color: var(--color-status-danger-text);
  }
  .row-actions {
    flex: none;
    display: flex;
    gap: var(--space-inline-xs);
  }
  .empty-folders {
    margin-top: var(--space-stack-md);
    padding-top: var(--space-stack-md);
    border-top: 1px solid var(--color-border-subtle);
  }
  .section-title {
    margin: 0 0 var(--space-stack-sm);
    font-size: var(--font-size-body);
    font-weight: var(--font-weight-medium);
    color: var(--color-text-default);
  }
  .empty-list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-inline-sm);
  }
  .empty-folder-badge {
    padding: var(--space-inset-xs) var(--space-inset-sm);
    background: var(--color-surface-subtle);
    border-radius: var(--radius-pill);
    font-size: var(--font-size-caption);
    color: var(--color-text-muted);
  }
  .confirm p {
    margin: var(--space-stack-md) 0;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-inline-sm);
    margin-block-start: var(--space-stack-md);
  }
</style>
