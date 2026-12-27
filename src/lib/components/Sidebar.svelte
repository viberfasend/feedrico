<script lang="ts">
  import { open } from '@tauri-apps/plugin-dialog';
  import { onMount } from 'svelte';
  import type { FeedNode, FolderNode } from '../api';
  import { assist } from '../assistant-state.svelte';
  import { folderSuggestions } from '../folder-suggestions.svelte';
  import { formatCount, mediumDateTime } from '../format';
  import { formatShortcut } from '../shortcuts';
  import { app, type Selection } from '../state.svelte';
  import ActionButton from '../ui/ActionButton.svelte';
  import Button from '../ui/Button.svelte';
  import ContextMenu, { type MenuItem } from '../ui/ContextMenu.svelte';
  import { feedSuggestions } from '../feed-suggestions.svelte';
  import Dialog from '../ui/Dialog.svelte';
  import Menu from '../ui/Menu.svelte';
  import FeedIcon from './FeedIcon.svelte';
  import FolderSuggestions from './FolderSuggestions.svelte';
  import Icon, { type IconName } from './Icon.svelte';

  // The reader panel loads the Assistant setup too, but it is only mounted with the reader, so
  // the sidebar reads it as well: the menus below stay hidden until an Assistant is set up.
  onMount(() => void assist.loadSetup());

  // Collapsed Folders are a per-machine view preference, not Library data.
  const COLLAPSED_KEY = 'feedrico.collapsedFolders';
  let collapsed = $state<Set<number>>(
    new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]') as number[]),
  );
  function toggleFolder(id: number) {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    collapsed = next;
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
  }

  const smart: { selection: Selection; label: string; icon: IconName; count: () => number }[] = [
    { selection: { kind: 'allUnread' }, label: 'All Unread', icon: 'inbox', count: () => app.sidebar?.allUnread ?? 0 },
    { selection: { kind: 'today' }, label: 'Today', icon: 'today', count: () => app.sidebar?.today ?? 0 },
    { selection: { kind: 'starred' }, label: 'Starred', icon: 'star', count: () => app.sidebar?.starred ?? 0 },
  ];

  async function backUpLibrary() {
    const folder = await open({ title: 'Back up Library to an empty folder', directory: true });
    if (typeof folder === 'string') await app.exportLibrary(folder);
  }

  // ---- Managing Feeds and Folders: context menu, inline rename, drag and drop ----------------
  type Target = { kind: 'feed'; feed: FeedNode } | { kind: 'folder'; folder: FolderNode };
  let editing = $state<{ kind: 'feed' | 'folder'; id: number } | null>(null);
  let confirm = $state<Target | null>(null);
  let dragging = $state<number | null>(null);
  let dropTarget = $state<number | 'top' | null>(null);

  /** The context-menu entries for a Feed or Folder row. */
  function menuItems(target: Target): MenuItem[] {
    const items: MenuItem[] = [{ label: 'Rename', onclick: () => startRename(target) }];
    if (target.kind === 'feed') {
      items.push({ label: 'No Folder', headingBefore: 'Move to', onclick: () => void moveTo(target.feed.id, null) });
      for (const folder of app.sidebar?.folders ?? []) {
        items.push({ label: folder.name, onclick: () => void moveTo(target.feed.id, folder.id) });
      }
      items.push({
        label: 'Suggest Feeds…',
        separatorBefore: true,
        onclick: () => void feedSuggestions.start(target.feed.id),
      });
      items.push({ label: 'Unsubscribe…', danger: true, separatorBefore: true, onclick: () => (confirm = target) });
    } else {
      // Sort this Folder's Feeds with the Assistant, when one is set up.
      if (assist.setup?.disclosureAccepted) {
        items.push({
          label: 'Suggest Folders…',
          onclick: () => folderSuggestions.start({ kind: 'folder', id: target.folder.id, name: target.folder.name }),
        });
      }
      items.push({ label: 'Delete Folder…', danger: true, separatorBefore: true, onclick: () => (confirm = target) });
    }
    return items;
  }
  function startRename(target: Target) {
    editing = target.kind === 'feed' ? { kind: 'feed', id: target.feed.id } : { kind: 'folder', id: target.folder.id };
  }
  async function commitRename(event: Event, current: string) {
    const input = event.currentTarget as HTMLInputElement;
    const edit = editing;
    editing = null;
    const value = input.value.trim();
    if (!edit || !value || value === current) return;
    if (edit.kind === 'feed') await app.renameFeed(edit.id, value);
    else await app.renameFolder(edit.id, value);
  }
  function renameKeys(event: KeyboardEvent) {
    const input = event.currentTarget as HTMLInputElement;
    if (event.key === 'Enter') input.blur();
    else if (event.key === 'Escape') {
      event.stopPropagation();
      input.value = input.defaultValue;
      input.blur();
    }
  }
  function focusSelect(node: HTMLInputElement) {
    node.focus();
    node.select();
  }
  async function moveTo(feedId: number, folderId: number | null) {
    await app.moveFeed(feedId, folderId);
  }
  async function confirmed(unsubscribeFeeds: boolean) {
    const target = confirm;
    confirm = null;
    if (!target) return;
    if (target.kind === 'feed') await app.unsubscribe(target.feed.id);
    else await app.deleteFolder(target.folder.id, unsubscribeFeeds);
  }
  const themeItems: { label: string; value: 'system' | 'light' | 'dark' }[] = [
    { label: 'Follow system', value: 'system' },
    { label: 'Light', value: 'light' },
    { label: 'Dark', value: 'dark' },
  ];
  // The Library menu: what the footer's old More menu held, plus the theme. Settings and
  // "Check for updates" live in Settings and the palette, so they are not repeated here.
  const libraryItems = $derived<MenuItem[]>([
    { label: 'Import OPML…', onclick: () => void app.chooseImportOpml() },
    { label: 'Export OPML…', onclick: () => void app.chooseExportOpml() },
    {
      label: app.exportProgress ?? 'Back up Library…',
      disabled: app.exportProgress !== null,
      onclick: () => void backUpLibrary(),
    },
    { label: 'Open another Library…', onclick: () => app.showWelcome() },
    ...(app.brokenFeeds.length
      ? [{ label: `Broken Feeds (${app.brokenFeeds.length})…`, onclick: () => (app.brokenFeedsOpen = true) }]
      : []),
    ...(app.libraryHealthCount && app.libraryHealthCount > 0
      ? [{ label: `Library Health (${app.libraryHealthCount})…`, onclick: () => (app.libraryHealthOpen = true) }]
      : [{ label: 'Library Health…', onclick: () => (app.libraryHealthOpen = true) }]),
    // Assistant entry points exist only with a set-up Assistant (off by default, ADR 0005).
    ...(assist.setup?.disclosureAccepted
      ? [
          {
            label: 'Suggest Folders…',
            onclick: () => folderSuggestions.start({ kind: 'topLevel' }),
          },
          {
            label: 'Suggest new Feeds…',
            onclick: () => void feedSuggestions.startAssistant(null),
          },
        ]
      : []),
    ...themeItems.map((t, i) => ({
      label: t.label,
      checked: app.theme === t.value,
      ...(i === 0 ? { headingBefore: 'Theme', separatorBefore: true } : {}),
      onclick: () => app.setTheme(t.value),
    })),
  ]);
  const libraryName = $derived(app.library?.portable ? 'Portable Library' : (app.library?.name ?? 'Library'));
  const feedsLabel = (n: number) => (n === 1 ? '1 Feed' : `${n} Feeds`);
  async function drop(event: DragEvent, folderId: number | null) {
    event.preventDefault();
    const id = dragging;
    dragging = dropTarget = null;
    if (id !== null) await app.moveFeed(id, folderId);
  }
  function dragOver(event: DragEvent, target: number | 'top') {
    if (dragging === null) return;
    event.preventDefault();
    dropTarget = target;
  }

  const brokenTitle = (f: FeedNode) =>
    `${f.lastError} · ${f.lastSuccessAt ? `last worked ${mediumDateTime(f.lastSuccessAt)}` : 'has never worked'}`;
</script>

{#snippet feedRow(feed: FeedNode, nested: boolean)}
  <li>
    <ContextMenu items={menuItems({ kind: 'feed', feed })}>
      <button
        class="row"
        class:nested
        class:unread={feed.unread > 0}
        aria-current={app.isSelected({ kind: 'feed', id: feed.id }) ? 'page' : undefined}
        draggable={editing === null}
        ondragstart={(e) => {
          dragging = feed.id;
          e.dataTransfer?.setData('text/plain', feed.title);
        }}
        ondragend={() => (dragging = dropTarget = null)}
        onclick={() => app.select({ kind: 'feed', id: feed.id })}
      >
        {#if editing === null}
          <span class="drag-handle" aria-label="Drag to move or use menu">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M2 7h1.5M6 7h1.5M10 7h1.5M2 3h1.5M6 3h1.5M10 3h1.5M2 11h1.5M6 11h1.5M10 11h1.5" stroke="currentColor" stroke-width="1.5"/>
            </svg>
          </span>
        {/if}
        <FeedIcon feedId={feed.id} title={feed.title} favicon={feed.favicon} />
        {#if editing?.kind === 'feed' && editing.id === feed.id}
          <!-- svelte-ignore a11y_autofocus -->
          <input class="rename" aria-label="Feed name" value={feed.title} use:focusSelect
            onblur={(e) => commitRename(e, feed.title)} onkeydown={renameKeys} onclick={(e) => e.stopPropagation()} />
        {:else}
          <span class="title" title={feed.title}>{feed.title}</span>
        {/if}
        {#if feed.lastError}
          <span class="broken" title={brokenTitle(feed)}><Icon name="warning" size={14} label="Feed has problems" /></span>
        {/if}
        {#if feed.unread}
          <span class="count">
            <span class="sr-only">{app.hideCounts ? 'has unread Articles' : `${formatCount(feed.unread)} unread`}</span>
            <span aria-hidden="true">{formatCount(feed.unread)}</span>
          </span>
        {/if}
      </button>
    </ContextMenu>
  </li>
{/snippet}

<nav class="sidebar" id="pane-sidebar" aria-label="Feeds" tabindex="-1">
  <header class="brand">
    <span class="wordmark" title="Feedrico">Feedrico</span>
    <ActionButton
      label="Add Feed"
      icon="plus"
      variant="quiet"
      labelMode="never"
      shortcut="addFeed"
      onclick={() => (app.addFeedOpen = true)}
    />
  </header>
  <div class="goto">
    <button
      type="button"
      class="row goto-row"
      aria-label="Go to… (command palette)"
      aria-keyshortcuts="Control+K Meta+K"
      onclick={() => (app.paletteOpen = true)}
    >
      <Icon name="goto" size={16} />
      <span class="title" title="Go to…">Go to…</span>
      <kbd class="key" aria-hidden="true">{formatShortcut('palette')}</kbd>
    </button>
  </div>

  <div class="scroll">
    <ul class="group">
      {#each smart as item (item.label)}
        <li>
          <button
            class="row smart"
            aria-current={app.isSelected(item.selection) ? 'page' : undefined}
            onclick={() => app.select(item.selection)}
          >
            <Icon name={item.icon} size={16} />
            <span class="title" title={item.label}>{item.label}</span>
            {#if item.count() && !(app.hideCounts && item.selection.kind === 'starred')}
              <span class="count">
                <span class="sr-only">{app.hideCounts ? 'has unread Articles' : `${formatCount(item.count())} ${item.selection.kind === 'starred' ? 'starred' : 'unread'}`}</span>
                <span aria-hidden="true">{formatCount(item.count())}</span>
              </span>
            {/if}
          </button>
        </li>
      {/each}
    </ul>

    {#if app.sidebar && (app.sidebar.folders.length || app.sidebar.feeds.length)}
      <ul
        class="group feeds"
        class:drop={dropTarget === 'top'}
        ondragover={(e) => dragOver(e, 'top')}
        ondragleave={() => (dropTarget = null)}
        ondrop={(e) => drop(e, null)}
      >
        {#each app.sidebar.folders as folder (folder.id)}
          <li class="folder-group">
            <div class="folder-row">
              <button
                class="disclosure"
                aria-expanded={!collapsed.has(folder.id)}
                aria-label={collapsed.has(folder.id) ? `Expand ${folder.name}` : `Collapse ${folder.name}`}
                onclick={() => toggleFolder(folder.id)}
              >
                <span class="chevron" class:open={!collapsed.has(folder.id)}><Icon name="chevron" size={14} /></span>
              </button>
              <ContextMenu items={menuItems({ kind: 'folder', folder })}>
                <button
                  class="row folder"
                  class:unread={folder.unread > 0}
                  class:empty={folder.feeds.length === 0}
                  aria-current={app.isSelected({ kind: 'folder', id: folder.id }) ? 'page' : undefined}
                  class:drop={dropTarget === folder.id}
                  ondragover={(e) => dragOver(e, folder.id)}
                  ondragleave={() => (dropTarget = null)}
                  ondrop={(e) => drop(e, folder.id)}
                  onclick={() => app.select({ kind: 'folder', id: folder.id })}
                >
                  {#if editing?.kind === 'folder' && editing.id === folder.id}
                    <input class="rename" aria-label="Folder name" value={folder.name} use:focusSelect
                      onblur={(e) => commitRename(e, folder.name)} onkeydown={renameKeys} onclick={(e) => e.stopPropagation()} />
                  {:else}
                    <span class="title" title={folder.name}>{folder.name}</span>
                  {/if}
                  {#if folder.unread}
                    <span class="count">
                      <span class="sr-only">{app.hideCounts ? 'has unread Articles' : `${formatCount(folder.unread)} unread`}</span>
                      <span aria-hidden="true">{formatCount(folder.unread)}</span>
                    </span>
                  {/if}
                </button>
              </ContextMenu>
            </div>
            {#if !collapsed.has(folder.id)}
              <ul>
                {#each folder.feeds as feed (feed.id)}
                  {@render feedRow(feed, true)}
                {/each}
              </ul>
            {/if}
          </li>
        {/each}
        {#each app.sidebar.feeds as feed (feed.id)}
          {@render feedRow(feed, false)}
        {/each}
      </ul>
    {:else}
      <div class="onboarding">
        <p>No Feeds yet.</p>
      </div>
    {/if}
  </div>

  <footer class="footer">
    <!-- The Library name is the Library menu; the sidebar has no spare room for a second row. -->
    <Menu
      items={libraryItems}
      align="start"
      class="library-trigger"
      action={{
        icon: 'library',
        label: libraryName,
        ariaLabel: `Library: ${libraryName}`,
        variant: 'quiet',
        chevron: true,
        tooltip: app.library?.path ?? libraryName,
      }}
    />
    <ActionButton
      label="Settings"
      icon="settings"
      variant="quiet"
      labelMode="never"
      shortcut="settings"
      onclick={() => void app.openSettings()}
    />
  </footer>
</nav>

{#if confirm}
  {@const target = confirm}
  <Dialog
    open={true}
    onOpenChange={(o) => { if (!o) confirm = null; }}
    title={target.kind === 'feed' ? `Unsubscribe from ${target.feed.title}?` : `Delete the Folder ${target.folder.name}?`}
  >
    <p class="confirm-text">
      {#if target.kind === 'feed'}
        Its Articles and cached images are removed from this Library. This can't be undone.
      {:else if target.folder.feeds.length === 0}
        The Folder is empty.
      {:else}
        It contains {feedsLabel(target.folder.feeds.length)}. Move them to the top level, or
        unsubscribe from them: their Articles and cached images are removed from this Library.
        Unsubscribing can't be undone.
      {/if}
    </p>
    <!-- Cancel comes first and gets focus on open, so Enter never removes anything. -->
    <div class="actions">
      <Button onclick={() => (confirm = null)}>Cancel</Button>
      {#if target.kind === 'feed'}
        <Button variant="primary" onclick={() => confirmed(true)}>Unsubscribe</Button>
      {:else if target.folder.feeds.length === 0}
        <Button variant="primary" onclick={() => confirmed(false)}>Delete Folder</Button>
      {:else}
        <Button onclick={() => confirmed(false)}>Move Feeds to top level</Button>
        <Button variant="primary" onclick={() => confirmed(true)}>
          Unsubscribe from {feedsLabel(target.folder.feeds.length)}
        </Button>
      {/if}
    </div>
  </Dialog>
{/if}

<FolderSuggestions />

<style>
  .rename {
    flex: 1;
    min-width: 0;
    height: calc(var(--sidebar-row-height) - 6px);
    padding-inline: var(--space-inset-sm);
    border: 1px solid var(--color-accent-default);
    border-radius: var(--radius-control);
    background: var(--color-surface-default);
    color: var(--color-text-default);
    font: inherit;
  }
  .drop {
    background: var(--color-surface-selected);
    outline: 1px dashed var(--color-accent-default);
  }
  .confirm-text {
    margin: 0 0 var(--space-stack-md);
    color: var(--color-text-muted);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-inline-sm);
  }
  .sidebar {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto auto 1fr auto;
    min-height: 0;
    height: 100%;
    background: var(--color-surface-sunken);
  }
  .brand {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-inline-sm);
    padding: var(--space-inset-md) var(--space-inset-sm) var(--space-inset-sm) var(--space-inset-lg);
  }
  .goto {
    padding: 0 var(--space-inset-sm) var(--space-inset-sm);
  }
  .goto-row {
    color: var(--color-text-muted);
  }
  .key {
    color: var(--color-text-muted);
    font: inherit;
    font-size: var(--font-size-caption);
  }
  .wordmark {
    font-family: var(--font-family-reading);
    font-size: var(--font-size-title-md);
    font-weight: var(--font-weight-heading);
    color: var(--color-text-accent);
    letter-spacing: -0.01em;
    /* At a narrow sidebar the wordmark gives way, never the Add Feed button. */
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .scroll {
    overflow-y: auto;
    overscroll-behavior-y: none;
    padding: var(--space-inset-sm);
    min-height: 0;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    /* Not `auto`: rows must shrink to the sidebar so long titles ellipsize. */
    grid-template-columns: minmax(0, 1fr);
    gap: 1px;
  }
  .group + .group {
    margin-block-start: var(--space-stack-lg);
  }
  /* Where the Folders end and the top-level Feeds begin. */
  .folder-group + li:not(.folder-group) {
    margin-block-start: var(--space-stack-sm);
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-inline-sm);
    width: 100%;
    height: var(--sidebar-row-height);
    padding-inline: var(--sidebar-row-padding-inline);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--color-text-muted);
    text-align: start;
    cursor: pointer;
    transition: background-color var(--motion-duration-fast) var(--motion-easing-standard);
  }
  .row.unread,
  .row.smart {
    color: var(--color-text-default);
  }
  .row:hover {
    background: var(--color-surface-hover);
  }
  .row[aria-current='page'] {
    background: var(--color-surface-selected);
    /* 1.4.11: the current View needs a 3:1 indicator, not just a background change. */
    box-shadow: inset 3px 0 0 var(--color-border-focus);
    color: var(--color-text-default);
    font-weight: var(--font-weight-medium);
  }
  /* Two columns, icons and names: a Folder's chevron stands in the icon column and its name in the
     name column, like a Smart View. Its Feeds' icons start under that name. */
  .row.nested {
    padding-inline-start: calc(var(--sidebar-row-padding-inline) + var(--feed-icon-size) + var(--space-inline-sm));
  }
  .row.folder {
    /* Fill what the disclosure button leaves; `.row`'s 100% would overflow the sidebar by its width. */
    flex: 1;
    min-width: 0;
    width: auto;
    padding-inline-start: var(--space-inline-sm);
    font-weight: var(--font-weight-medium);
  }
  .row.folder.empty {
    opacity: 0.6;
    font-style: italic;
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .count {
    font-size: var(--font-size-caption);
    /* Quiet in every row, also where the name is medium (Folders, the current View). */
    font-weight: var(--font-weight-regular);
    font-variant-numeric: tabular-nums;
    color: var(--color-text-muted);
  }
  /* Unread counts hidden (a Library setting): a quiet dot says "something new", no number. */
  :global([data-unread-counts='hide']) .count [aria-hidden='true'] {
    display: none;
  }
  :global([data-unread-counts='hide']) .count::after {
    content: '';
    display: block;
    width: 6px;
    height: 6px;
    border-radius: var(--radius-pill);
    background: var(--color-unread-indicator);
  }
  .broken {
    display: inline-flex;
    color: var(--color-text-muted);
    opacity: 0.7;
  }
  .drag-handle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--color-text-muted);
    opacity: 0.5;
    cursor: grab;
    margin-inline-end: calc(var(--space-inline-sm) / 2);
  }
  .drag-handle:hover {
    opacity: 0.8;
  }
  .drag-handle svg {
    flex: none;
  }
  .folder-row {
    display: flex;
    align-items: center;
  }
  .disclosure {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: calc(var(--sidebar-row-padding-inline) + var(--feed-icon-size));
    height: var(--sidebar-row-height);
    padding: 0;
    padding-inline-start: var(--sidebar-row-padding-inline);
    border: 0;
    background: none;
    color: var(--color-text-muted);
    cursor: pointer;
  }
  .chevron {
    display: inline-flex;
    transition: rotate var(--motion-duration-fast) var(--motion-easing-standard);
  }
  .chevron.open {
    rotate: 90deg;
  }
  .onboarding {
    display: grid;
    gap: var(--space-stack-sm);
    justify-items: start;
    padding: var(--space-inset-md) var(--sidebar-row-padding-inline);
    color: var(--color-text-muted);
  }
  .footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-inline-sm);
    padding: var(--space-inset-sm) var(--space-inset-md);
    border-block-start: 1px solid var(--color-border-subtle);
  }
  .footer :global(.library-trigger) {
    flex: 1;
    min-inline-size: 0;
    justify-content: flex-start;
  }
  .footer :global(.library-trigger .action-label) {
    flex: 1;
    min-inline-size: 0;
    overflow: hidden;
    text-align: start;
    text-overflow: ellipsis;
  }
</style>
