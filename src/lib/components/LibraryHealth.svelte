<script lang="ts">
  // Library Health dialog (issue #153): lists stale Feeds, Feeds with zero Articles, and
  // empty Folders. Modeled on BrokenFeeds.svelte. Rows are virtualized.
  import { SvelteSet } from 'svelte/reactivity';
  import { app } from '../state.svelte';
  import { tokens } from '../tokens/runtime.svelte';
  import { api } from '../api';
  import { DEFAULT_STALE_SECONDS, classifyStaleness, type FeedHealth, type EmptyFolder, type Sidebar } from '../api';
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

  // Bulk selection state
  const selectedFeeds = $state(new SvelteSet<number>());
  let selectAll = $state(false);

  // Move to folder dialog
  let showMoveDialog = $state(false);
  let targetFolderId = $state<number | null>(null);
  let folderOptions = $state<{ id: number | null; name: string }[]>([]);

  // Bulk move state
  let showBulkMoveConfirm = $state(false);
  let bulkMoveFolderId = $state<number | null>(null);
  const bulkMoveFolderName = $derived(
    folderOptions.find((f) => f.id === bulkMoveFolderId)?.name ?? 'Root'
  );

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

  // Update select all state based on visible feeds
  $effect(() => {
    if (visible.length === 0) {
      selectAll = false;
    } else {
      selectAll = visible.every((f) => selectedFeeds.has(f.id));
    }
  });

  function toggleSelectAll() {
    selectAll = !selectAll;
    for (const feed of visible) {
      if (selectAll) {
        selectedFeeds.add(feed.id);
      } else {
        selectedFeeds.delete(feed.id);
      }
    }
  }

  function toggleFeed(id: number) {
    if (selectedFeeds.has(id)) {
      selectedFeeds.delete(id);
    } else {
      selectedFeeds.add(id);
    }
  }

  function selectFeed(id: number, shiftKey: boolean, idx: number) {
    if (shiftKey && visible.length > 0) {
      // Find the last selected feed index
      const lastSelectedIdx = visible.findIndex((f) => selectedFeeds.has(f.id));
      if (lastSelectedIdx !== -1) {
        const start = Math.min(lastSelectedIdx, idx);
        const end = Math.max(lastSelectedIdx, idx);
        const range = visible.slice(start, end + 1);
        for (const feed of range) {
          selectedFeeds.add(feed.id);
        }
        return;
      }
    }
    toggleFeed(id);
  }

  const selectedCount = $derived(selectedFeeds.size);
  const visibleSelectedCount = $derived(visible.filter((f) => selectedFeeds.has(f.id)).length);

  // Load folder options for move dialog
  async function loadFolderOptions() {
    const sidebar: Sidebar = await api.sidebar(0);
    folderOptions = [
      { id: null, name: 'Root' },
      ...sidebar.folders.map((f: { id: number; name: string }) => ({ id: f.id, name: f.name })),
    ];
  }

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
      selectedFeeds.clear();
      await loadHealth();
    }
  }

  async function bulkUnsubscribe() {
    const ids = Array.from(selectedFeeds);
    if (ids.length === 0) return;
    const count = ids.length;
    const firstTitle = feedHealth.find((f) => f.id === ids[0])?.title ?? 'selected Feeds';
    const name = count === 1 ? firstTitle : `${count} selected Feeds`;
    confirm = { ids, name };
  }

  async function bulkMoveToFolder() {
    await loadFolderOptions();
    showMoveDialog = true;
  }

  async function confirmBulkMove() {
    showMoveDialog = false;
    if (targetFolderId === null || selectedFeeds.size === 0) return;
    
    const ids = Array.from(selectedFeeds);
    const count = ids.length;
    const folderName = folderOptions.find((f) => f.id === targetFolderId)?.name ?? 'Root';
    bulkMoveFolderId = targetFolderId;
    showBulkMoveConfirm = true;
  }

  async function executeBulkMove() {
    showBulkMoveConfirm = false;
    if (bulkMoveFolderId === null || selectedFeeds.size === 0) return;
    
    const ids = Array.from(selectedFeeds);
    
    status = `Moving ${ids.length} Feed${ids.length === 1 ? '' : 's'} to ${bulkMoveFolderName}…`;
    try {
      await api.moveFeedsToFolder(ids, bulkMoveFolderId);
      status = `Moved ${ids.length} Feed${ids.length === 1 ? '' : 's'} to ${bulkMoveFolderName}`;
      selectedFeeds.clear();
      await loadHealth();
    } catch (e) {
      app.notify(`Failed to move Feeds: ${e}`);
      status = '';
    }
    bulkMoveFolderId = null;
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

  // Note: Unlike the original implementation, we don't auto-close the dialog when it becomes
  // empty. The user can manually close it. This keeps the behavior consistent with
  // BrokenFeeds.svelte and allows the "Your Library is healthy!" message to be shown.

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
      {#if selectedCount > 0}
        <div class="bulk-actions">
          <span class="selection-count">{selectedCount} selected</span>
          <Button variant="ghost" onclick={() => void bulkUnsubscribe()} disabled={selectedCount === 0}>
            Unsubscribe…
          </Button>
          <Button variant="ghost" onclick={() => void bulkMoveToFolder()} disabled={selectedCount === 0}>
            Move to Folder…
          </Button>
        </div>
      {/if}
      <div
        class="list"
        role="list"
        aria-label="Stale or empty Feeds"
        bind:clientHeight={viewHeight}
        onscroll={(e) => (scrollTop = (e.currentTarget as HTMLDivElement).scrollTop)}
      >
        <div class="header-row">
          <label class="checkbox-cell">
            <input
              type="checkbox"
              bind:checked={selectAll}
              onclick={(e: MouseEvent) => {
                e.preventDefault();
                toggleSelectAll();
              }}
              aria-label={`Select all ${allFeeds.length} feeds`}
            />
          </label>
          <div class="text">Feed</div>
          <div class="row-actions">Actions</div>
        </div>
        <div class="spacer" style:height="{allFeeds.length * rowHeight}px">
          {#each visible as feed, i (feed.id)}
            {@const isSelected = selectedFeeds.has(feed.id)}
            <div
              class="row"
              class:selected={isSelected}
              role="listitem"
              aria-setsize={allFeeds.length}
              aria-posinset={first + i + 1}
              tabindex={-1}
              style:height="{rowHeight}px"
              style:transform="translateY({(first + i + 1) * rowHeight}px)"
              onclick={(e) => {
                if ((e.target as HTMLElement).classList.contains('row-actions') ||
                    (e.target as HTMLElement).closest('.row-actions')) {
                  return;
                }
                selectFeed(feed.id, (e as MouseEvent).shiftKey, i);
              }}
              onkeydown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  selectFeed(feed.id, e.shiftKey, i);
                }
              }}
            >
              <label class="checkbox-cell">
                <input
                  type="checkbox"
                  checked={isSelected}
                  onclick={(e: MouseEvent) => e.stopPropagation()}
                  onchange={(e: Event) => {
                    e.stopPropagation();
                    toggleFeed(feed.id);
                  }}
                  aria-label={`Select ${feed.title}`}
                />
              </label>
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
                    onclick={(e) => {
                      e.stopPropagation();
                      app.openExternal(feed.siteUrl!);
                    }}
                  />
                {/if}
                <ActionButton
                  icon="refresh"
                  label="Retry"
                  ariaLabel={retrying.has(feed.id) ? `Retrying ${feed.title}` : `Retry ${feed.title} now`}
                  disabled={retrying.has(feed.id)}
                  onclick={(e) => {
                    e.stopPropagation();
                    void retry(feed.id, feed.title);
                  }}
                />
                <ActionButton
                  icon="close"
                  label="Unsubscribe"
                  ariaLabel={`Unsubscribe from ${feed.title}`}
                  tooltip="Unsubscribe…"
                  variant="danger"
                  onclick={(e) => {
                    e.stopPropagation();
                    confirm = { ids: [feed.id], name: feed.title };
                  }}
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

  {#if showMoveDialog}
    <div class="confirm" role="dialog" aria-label="Move to Folder" bind:this={folderConfirmBox}>
      <p>Move {selectedCount} selected Feed{selectedCount === 1 ? '' : 's'} to which Folder?</p>
      <div class="select-container">
        <select
          bind:value={targetFolderId}
          class="folder-select"
          aria-label="Select target Folder"
          onchange={(e) => {
            const val = (e.currentTarget as HTMLSelectElement).value;
            bulkMoveFolderId = val === '' ? null : Number(val);
          }}
        >
          <option value="">Select a Folder…</option>
          {#each folderOptions as opt (opt.id)}
            <option value={opt.id ?? ''}>{opt.name}</option>
          {/each}
        </select>
      </div>
      <div class="actions">
        <Button onclick={() => (showMoveDialog = false)}>Cancel</Button>
        <Button variant="primary" onclick={() => void confirmBulkMove()} disabled={targetFolderId === null}>
          Move to Folder
        </Button>
      </div>
    </div>
  {:else if showBulkMoveConfirm}
    <div class="confirm" role="group" aria-label="Confirm bulk move" bind:this={confirmBox}>
      <p>
        Move {selectedCount} selected Feed{selectedCount === 1 ? '' : 's'} to Folder "{bulkMoveFolderName}"?
      </p>
      <div class="actions">
        <Button onclick={() => (showBulkMoveConfirm = false, bulkMoveFolderId = null)}>Cancel</Button>
        <Button variant="primary" onclick={() => void executeBulkMove()}>
          Move {selectedCount} Feed{selectedCount === 1 ? '' : 's'}
        </Button>
      </div>
    </div>
  {:else if confirm}
    {@const count = confirm.ids.length}
    <div class="confirm" role="group" aria-label="Confirm unsubscribe" bind:this={confirmBox}>
      <p>
        Unsubscribe from {count === 1 ? confirm.name : feedsLabel(count)}? Their Articles and cached
        images are removed from this Library. This can't be undone.
      </p>
      <div class="actions">
        <Button onclick={() => (confirm = null, selectedFeeds.clear())}>Cancel</Button>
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
  .select-container {
    margin-block: var(--space-stack-sm);
  }
  .folder-select {
    width: 100%;
    max-width: 300px;
    height: var(--input-height);
    padding-inline: var(--input-padding-inline);
    border: 1px solid var(--color-border-default);
    border-radius: var(--radius-control);
    background: var(--color-surface-raised);
    color: var(--color-text-default);
    font: inherit;
    cursor: pointer;
  }
  .folder-select:focus-visible {
    outline: var(--focus-ring-width) solid var(--color-border-focus);
    outline-offset: var(--focus-ring-offset);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-inline-sm);
    margin-block-start: var(--space-stack-md);
  }
  .bulk-actions {
    display: flex;
    align-items: center;
    gap: var(--space-inline-sm);
    padding: var(--space-inset-sm);
    background: var(--color-surface-subtle);
    border-block-end: 1px solid var(--color-border-subtle);
    margin-block-end: var(--space-stack-sm);
  }
  .selection-count {
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
  .header-row {
    position: absolute;
    inset-inline: 0;
    display: flex;
    align-items: center;
    gap: var(--space-inline-sm);
    height: var(--library-health-row-height);
    padding-inline: var(--space-inset-sm);
    background: var(--color-surface-raised);
    border-block-end: 1px solid var(--color-border-subtle);
    font-weight: var(--font-weight-medium);
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
    z-index: var(--layer-header);
  }
  .checkbox-cell {
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--library-health-checkbox-width, 40px);
    flex: none;
    cursor: pointer;
  }
  .checkbox-cell input[type='checkbox'] {
    width: var(--space-unit);
    height: var(--space-unit);
    accent-color: var(--color-accent-default);
    cursor: pointer;
  }
  .row {
    cursor: pointer;
  }
  .row:hover {
    background: var(--color-surface-hover);
  }
  .row.selected {
    background: var(--color-surface-selected);
  }
</style>
