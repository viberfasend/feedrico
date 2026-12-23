<script lang="ts">
  import { assist } from '../assistant-state.svelte';
  import { folderSuggestions } from '../folder-suggestions.svelte';
  import { feedSuggestions } from '../feed-suggestions.svelte';
  import { rank, type Rankable } from '../palette';
  import { panes } from '../pane-state.svelte';
  import { app } from '../state.svelte';
  import Dialog from '../ui/Dialog.svelte';
  import Input from '../ui/Input.svelte';
  import { formatShortcut, type ShortcutId } from '../shortcuts';
  import Icon, { type IconName } from './Icon.svelte';

  type Group = 'action' | 'folder' | 'feed';

  interface PaletteEntry extends Rankable {
    id: string;
    group: Group;
    icon: IconName;
    /** A ShortcutId: shown as a key when the action has one. */
    shortcut?: ShortcutId;
    run: () => void;
  }

  let { open = $bindable(false) }: { open?: boolean } = $props();

  let query = $state('');
  let selected = $state(0);

  /** Rendered rows never exceed this, so 300 Feeds stay instant. */
  const MAX_ROWS = 50;

  const GROUP_LABEL: Record<Group, string> = {
    action: 'Actions',
    folder: 'Folders',
    feed: 'Feeds',
  };

  function actions(): PaletteEntry[] {
    return [
      { id: 'action:refresh', group: 'action', icon: 'refresh', label: 'Refresh all Feeds', shortcut: 'refresh', run: () => void app.startRefresh(true) },
      { id: 'action:addFeed', group: 'action', icon: 'plus', label: 'Add Feed…', shortcut: 'addFeed', run: () => (app.addFeedOpen = true) },
      { id: 'action:importOpml', group: 'action', icon: 'import', label: 'Import OPML…', run: () => void app.chooseImportOpml() },
      { id: 'action:exportOpml', group: 'action', icon: 'export', label: 'Export OPML…', run: () => void app.chooseExportOpml() },
      ...(app.brokenFeeds.length
        ? [{ id: 'action:brokenFeeds', group: 'action' as const, icon: 'warning' as const, label: `Broken Feeds (${app.brokenFeeds.length})…`, run: () => (app.brokenFeedsOpen = true) }]
        : []),
      { id: 'action:markAllRead', group: 'action', icon: 'check', label: 'Mark all as read', shortcut: 'markAllRead', run: () => void app.markAllRead() },
      // Saving to Ferrico needs an open Article with a web link.
      ...(app.article?.url
        ? [{ id: 'action:saveToFerrico', group: 'action' as const, icon: 'bookmark' as const, label: 'Save Article to Ferrico', shortcut: 'save' as const, run: () => void app.saveToFerrico() }]
        : []),
      { id: 'action:sidebar', group: 'action', icon: 'library', label: panes.sidebarHidden ? 'Show sidebar' : 'Hide sidebar', run: () => panes.toggleSidebar() },
      { id: 'action:theme', group: 'action', icon: 'sun', label: `Toggle theme (now ${app.theme})`, run: () => app.cycleTheme() },
      { id: 'action:settings', group: 'action', icon: 'settings', label: 'Open settings…', shortcut: 'settings', run: () => void app.openSettings() },
      { id: 'action:openLibrary', group: 'action', icon: 'library', label: 'Open another Library…', run: () => app.showWelcome() },
      { id: 'action:updates', group: 'action', icon: 'update', label: 'Check for updates', run: () => void app.checkForUpdates() },
      // Assistant entries only exist with a setup and an Article in the reader; an entry can
      // also gate itself (a text selection exists, for example).
      ...(assist.available
        ? assist.readerEntries
            .filter((e) => !e.when || e.when())
            .map((e) => ({ id: `action:assistant:${e.id}`, group: 'action' as const, icon: 'check' as const, label: e.paletteLabel, run: () => assist.start(e) }))
        : []),
      ...(assist.viewAvailable
        ? assist.viewEntries.map((e) => ({ id: `action:assistant:${e.id}`, group: 'action' as const, icon: 'check' as const, label: e.paletteLabel, run: () => assist.start(e) }))
        : []),
      // Folder suggestions work on the sidebar, no Article needed; still only with a setup.
      ...(assist.setup?.disclosureAccepted
        ? [
            {
              id: 'action:suggestFolders',
              group: 'action' as const,
              icon: 'folder' as const,
              label: 'Assistant: Suggest Folders for unsorted Feeds…',
              run: () => folderSuggestions.start({ kind: 'topLevel' }),
            },
            {
              id: 'action:suggestNewFeeds',
              group: 'action' as const,
              icon: 'plus' as const,
              label: 'Assistant: Suggest new Feeds…',
              run: () => void feedSuggestions.startAssistant(null),
            },
          ]
        : []),
      // Suggest Feeds (#152): same-site discovery for the selected Feed.
      ...(app.selection.kind === 'feed'
        ? [
            {
              id: 'action:suggestFeeds',
              group: 'action' as const,
              icon: 'plus' as const,
              label: 'Suggest Feeds from this Feed’s website…',
              run: () => {
                if (app.selection.kind === 'feed') void feedSuggestions.start(app.selection.id);
              },
            },
          ]
        : []),
      { id: 'action:libraryHealth', group: 'action', icon: 'library', label: 'Library Health…', run: () => (app.libraryHealthOpen = true) },
    ];
  }

  function folders(): PaletteEntry[] {
    return (app.sidebar?.folders ?? []).map((f) => ({
      id: `folder:${f.id}`,
      group: 'folder' as const,
      icon: 'folder' as const,
      label: f.name,
      run: () => app.select({ kind: 'folder', id: f.id }),
    }));
  }

  function feeds(): PaletteEntry[] {
    const sidebar = app.sidebar;
    const all = [...(sidebar?.folders ?? []).flatMap((f) => f.feeds), ...(sidebar?.feeds ?? [])];
    return all.map((f) => ({
      id: `feed:${f.id}`,
      group: 'feed' as const,
      icon: 'circle' as const,
      label: f.title,
      keywords: f.siteUrl ?? undefined,
      run: () => app.select({ kind: 'feed', id: f.id }),
    }));
  }

  /** One ranked list; empty query keeps the group order actions → Folders → Feeds. */
  let visible = $derived(
    [...rank(query, actions()), ...rank(query, folders()), ...rank(query, feeds())].slice(0, MAX_ROWS),
  );

  // Fresh query and selection each time the palette opens; no IPC, everything is already loaded.
  // The reader's text selection is captured now, before the input takes focus and collapses it.
  let wasOpen = false;
  $effect(() => {
    if (open && !wasOpen) {
      assist.captureSelection();
      query = '';
      selected = 0;
      const t = setTimeout(() => document.getElementById('palette-input')?.focus(), 0);
      wasOpen = true;
      return () => clearTimeout(t);
    }
    if (!open) wasOpen = false;
  });

  $effect(() => {
    if (selected >= visible.length) selected = Math.max(0, visible.length - 1);
  });

  // Keep the highlighted row in view.
  $effect(() => {
    void selected;
    document.getElementById(`palette-option-${selected}`)?.scrollIntoView({ block: 'nearest' });
  });

  function onInputKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      selected = (selected + 1) % Math.max(1, visible.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      selected = (selected - 1 + Math.max(1, visible.length)) % Math.max(1, visible.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const entry = visible[selected];
      if (entry) run(entry);
    }
  }

  function run(entry: PaletteEntry) {
    open = false;
    entry.run();
  }
</script>

<Dialog bind:open title="Command palette" class="palette-dialog">
  <Input
    bind:value={query}
    id="palette-input"
    type="text"
    placeholder="Jump to a Feed or Folder, or run an action…"
    autocomplete="off"
    spellcheck={false}
    role="combobox"
    aria-expanded="true"
    aria-controls="palette-list"
    aria-activedescendant={visible[selected] ? `palette-option-${selected}` : undefined}
    onkeydown={onInputKeydown}
  />
  <p class="sr-only" role="status">{visible.length ? '' : 'No matches'}</p>
  <div class="list" id="palette-list" role="listbox" aria-label="Commands, Folders and Feeds">
    {#each visible as entry, i (entry.id)}
      {#if i === 0 || visible[i - 1]!.group !== entry.group}
        <div class="group-label" role="presentation">{GROUP_LABEL[entry.group]}</div>
      {/if}
      <button
        type="button"
        id="palette-option-{i}"
        class="option"
        class:selected={i === selected}
        role="option"
        tabindex="-1"
        aria-selected={i === selected}
        onclick={() => run(entry)}
        onmousemove={() => (selected = i)}
      >
        <Icon name={entry.icon} size={14} />
        <span class="option-label" title={entry.label}>{entry.label}</span>
        {#if entry.shortcut}<kbd class="option-key" aria-hidden="true">{formatShortcut(entry.shortcut)}</kbd>{/if}
      </button>
    {:else}
      <div class="empty" aria-hidden="true">No matches</div>
    {/each}
  </div>
</Dialog>

<style>
  /* Passed through to the Dialog component's element, so it must be global; div.dialog outranks
     the centring there. Hanging from a fixed top edge, the field stays put while results change. */
  :global(div.dialog.palette-dialog) {
    inset-block: 10vh auto;
    margin-block: 0;
    padding-block: var(--space-inset-md);
  }
  .list {
    display: grid;
    /* minmax(0, …): a long Feed title ends in an ellipsis instead of scrolling the list sideways. */
    grid-template-columns: minmax(0, 1fr);
    gap: 1px;
    max-height: 50vh;
    overflow-y: auto;
    margin-block-start: var(--space-inset-sm);
  }
  .group-label {
    padding: var(--space-inset-xs) var(--space-inset-md) 0;
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
  .option {
    display: flex;
    align-items: center;
    gap: var(--space-inline-sm);
    height: var(--menu-item-height);
    padding-inline: var(--space-inset-md);
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: var(--color-text-default);
    text-align: start;
    cursor: pointer;
  }
  .option.selected {
    background: var(--color-surface-hover);
  }
  .option-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .option-key {
    margin-inline-start: auto;
    padding-inline-start: var(--space-inset-lg);
    color: var(--color-text-muted);
    font: inherit;
    font-size: var(--font-size-caption);
  }
  .empty {
    padding: var(--space-inset-md);
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
</style>
