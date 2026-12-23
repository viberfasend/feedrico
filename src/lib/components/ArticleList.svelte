<script lang="ts">
  import { onMount } from 'svelte';
  import { LAYOUTS, type Layout } from '../api';
  import { assist } from '../assistant-state.svelte';
  import { app } from '../state.svelte';
  import ActionBar from '../ui/ActionBar.svelte';
  import ActionButton from '../ui/ActionButton.svelte';
  import Button from '../ui/Button.svelte';
  import { formatShortcut } from '../shortcuts';
  import Menu, { type MenuItem } from '../ui/Menu.svelte';
  import AssistantViewPanel from './AssistantViewPanel.svelte';
  import EmptyState from './EmptyState.svelte';
  import Icon, { type IconName } from './Icon.svelte';
  import CardsLayout from './layouts/CardsLayout.svelte';
  import GalleryLayout from './layouts/GalleryLayout.svelte';
  import ListLayout from './layouts/ListLayout.svelte';
  import MagazineLayout from './layouts/MagazineLayout.svelte';

  const layoutMeta: Record<Layout, { label: string; icon: IconName }> = {
    list: { label: 'List', icon: 'list' },
    cards: { label: 'Cards', icon: 'cards' },
    magazine: { label: 'Magazine', icon: 'magazine' },
    gallery: { label: 'Gallery', icon: 'gallery' },
  };

  const sortLabel = $derived(app.sort === 'newestFirst' ? 'newest first' : 'oldest first');
  const viewLabel = $derived(`View options: ${layoutMeta[app.layout].label}, ${sortLabel}`);
  const viewItems = $derived<MenuItem[]>([
    ...LAYOUTS.map((layout, i): MenuItem => ({
      label: layoutMeta[layout].label,
      checked: app.layout === layout,
      icon: layoutMeta[layout].icon,
      headingBefore: i === 0 ? 'Layout (v cycles)' : undefined,
      onclick: () => void app.setLayout(layout),
    })),
    {
      label: 'Newest first',
      checked: app.sort === 'newestFirst',
      separatorBefore: true,
      headingBefore: 'Sort',
      onclick: () => app.setSort('newestFirst'),
    },
    { label: 'Oldest first', checked: app.sort === 'oldestFirst', onclick: () => app.setSort('oldestFirst') },
    // The Assistant's View actions (#120, #121), only with a setup. They live here rather than
    // in a button of their own, so the header keeps room for the search field at 880 px.
    ...(assist.viewAvailable
      ? assist.viewEntries.map(
          (e, i): MenuItem => ({
            label: e.menuLabel,
            disabled: app.total === 0,
            separatorBefore: i === 0,
            headingBefore: i === 0 ? 'Assistant' : undefined,
            onclick: () => assist.start(e),
          }),
        )
      : []),
  ]);

  const viewName = $derived.by(() => {
    const s = app.selection;
    const sidebar = app.sidebar;
    switch (s.kind) {
      case 'allUnread':
        return 'All Unread';
      case 'today':
        return 'Today';
      case 'starred':
        return 'Starred';
      case 'folder':
        return sidebar?.folders.find((f) => f.id === s.id)?.name ?? 'Folder';
      case 'feed':
        return (
          [...(sidebar?.feeds ?? []), ...(sidebar?.folders.flatMap((f) => f.feeds) ?? [])].find(
            (f) => f.id === s.id,
          )?.title ?? 'Feed'
        );
    }
  });
  const title = $derived(app.search.trim() ? `Search: ${app.search.trim()}` : viewName);
  let searchFocused = $state(false);
  const showScope = $derived(app.searchScope !== null && (searchFocused || app.search.trim() !== ''));
  /** The name of the scope the current search runs in (an Assistant-picked one wins, #122). */
  const scopeName = $derived.by(() => {
    const s = app.searchScope;
    if (!s) return viewName;
    const sidebar = app.sidebar;
    if (s.kind === 'folder') return sidebar?.folders.find((f) => f.id === s.id)?.name ?? 'Folder';
    const feeds = [...(sidebar?.feeds ?? []), ...(sidebar?.folders.flatMap((f) => f.feeds) ?? [])];
    return feeds.find((f) => f.id === s.id)?.title ?? 'Feed';
  });

  const hasFeeds = $derived((app.library?.feedCount ?? 0) > 0);
  const refreshing = $derived(app.refresh !== null && !app.refresh.finished);
  /** The date range an Assistant search picked (#122), shown so the filter is never hidden. */
  const dateRange = $derived.by(() => {
    const a = app.searchAssisted;
    if (!app.search.trim() || !a || (a.since == null && a.until == null)) return null;
    const fmt = (t: number) => new Date(t * 1000).toLocaleDateString(undefined, { dateStyle: 'medium' });
    if (a.since != null && a.until != null) return `from ${fmt(a.since)} – ${fmt(a.until)}`;
    return a.since != null ? `since ${fmt(a.since)}` : `until ${fmt(a.until!)}`;
  });
  const showAssistantPanel = $derived(assist.viewRun !== null);

  /**
   * The Starred View's Ferrico banner: a prominent export-all CTA plus the count of starred
   * Articles not yet in Ferrico. Hidden while searching (the list is then a filtered subset)
   * and when nothing is starred.
   */
  const showFerricoBanner = $derived(
    app.selection.kind === 'starred' && !app.search.trim() && app.total > 0,
  );

  // The search trigger and the View menu's Assistant actions need the machine-local setup, even
  // with no Article open (the reader's panel loads it only then); reading it is cheap and local.
  onMount(() => void assist.loadSetup());

  let searchTimer: ReturnType<typeof setTimeout>;
  function onSearch(event: Event) {
    const value = (event.currentTarget as HTMLInputElement).value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => app.setSearch(value), 150);
  }

  /** The separate Assistant trigger (#122): the field's text becomes the question. */
  async function onAskAssistant() {
    const input = document.getElementById('search') as HTMLInputElement | null;
    const question = (input?.value ?? app.search).trim();
    if (!question) {
      input?.focus();
      return;
    }
    await assist.askSearch(question);
  }


</script>

{#snippet refreshButton()}
  <Button onclick={() => app.startRefresh(true)}>
    <Icon name="refresh" size={16} /> Refresh <kbd class="key">{formatShortcut('refresh')}</kbd>
  </Button>
{/snippet}

<section
  class="list"
  class:has-panel={showAssistantPanel}
  class:has-ferrico={showFerricoBanner}
  id="pane-list"
  aria-label="Articles"
  tabindex="-1"
>
  <header class="header">
    <div class="row" class:grid={app.isGrid}>
      <div class="row-inner">
      <div class="heading">
        <h1 title={title}>{title}</h1>
        <!-- The count is the title's caption, on its own line: it never sits beside the View
             actions, and it never takes width from the title. -->
        {#if !app.hideCounts || dateRange}
          <div class="caption">
            {#if !app.hideCounts}<span class="total">{app.total.toLocaleString()} Article{app.total === 1 ? '' : 's'}</span>{/if}
            {#if dateRange}
              <button
                class="dates"
                title="Remove the date range"
                aria-label={`Only Articles ${dateRange}. Remove the date range`}
                onclick={() => void app.clearSearchDates()}
              ><span class="scope-name" title={dateRange}>{dateRange.replace(/^from /, '')}</span><Icon name="close" size={12} /></button>
            {/if}
          </div>
        {/if}
      </div>
      <!-- The bar is the container, so its width (what is left of the row once the heading has
           shrunk) decides which labels show. em = the bar unit, so the breakpoints hold in every
           Density. Stages: all labels, then Mark all read's label drops, then every label drops
           (breakpoints in the styles below). Nothing is ever hidden, clipped or squeezed. -->
      <ActionBar label="View actions" inset={false} class="view-actions">
        <Menu
          items={viewItems}
          align="end"
          label={viewLabel}
          action={{
            icon: layoutMeta[app.layout].icon,
            label: layoutMeta[app.layout].label,
            ariaLabel: viewLabel,
            shortcut: 'layout',
            chevron: true,
            priority: 1,
          }}
        />
        <ActionButton
          label="Mark all read"
          ariaLabel="Mark all as read"
          icon="check-all"
          shortcut="markAllRead"
          priority={2}
          onclick={() => app.markAllRead()}
        />
        <ActionButton
          label="Refresh"
          icon="refresh"
          labelMode="never"
          shortcut="refresh"
          class={refreshing ? 'spinning' : ''}
          aria-busy={refreshing}
          onclick={() => app.startRefresh(true)}
        />
      </ActionBar>
      </div>
    </div>
    <div class="search" class:focused={searchFocused}>
      <Icon name="search" size={16} />
      {#if showScope}
        <button
          class="scope"
          title="Search everywhere instead"
          aria-label={`Searching in ${scopeName}. Search everywhere instead`}
          onmousedown={(e) => e.preventDefault()}
          onclick={() => void app.searchEverywhere()}
        ><span class="scope-name" title="in {scopeName}">in {scopeName}</span><Icon name="close" size={12} /></button>
      {/if}
      <input
        id="search"
        type="search"
        aria-label="Search"
        placeholder="Search"
        value={app.search}
        oninput={onSearch}
        onfocus={() => (searchFocused = true)}
        onblur={() => (searchFocused = false)}
        onkeydown={(e) => {
          if (e.key === 'Backspace' && e.currentTarget.value === '' && app.searchScope) {
            void app.searchEverywhere();
          }
          if (e.key === 'Escape') {
            app.setSearch('');
            (e.currentTarget as HTMLInputElement).blur();
          }
        }}
      />
      {#if !app.search && !searchFocused}<kbd class="hint" aria-hidden="true">/</kbd>{/if}
      {#if assist.setup?.disclosureAccepted}
        <ActionButton
          id="assistant-search"
          label="Ask the Assistant to search"
          icon="sparkles"
          labelMode="never"
          class={assist.searchRun === 'running' ? 'spinning in-field' : 'in-field'}
          aria-busy={assist.searchRun === 'running'}
          disabled={assist.searchRun === 'running'}
          onclick={() => void onAskAssistant()}
        />
      {/if}
    </div>
    {#if app.hiddenWithoutImage > 0}
      <p class="note" role="status">
        {app.hiddenWithoutImage.toLocaleString()} Article{app.hiddenWithoutImage === 1 ? '' : 's'} without images not shown
      </p>
    {/if}
    {#if app.refresh}
      <div class="progress" role="progressbar" aria-valuemin={0} aria-valuemax={app.refresh.total} aria-valuenow={app.refresh.done}>
        <div class="bar" style:width="{app.refresh.total ? (app.refresh.done / app.refresh.total) * 100 : 100}%"></div>
      </div>
    {/if}
  </header>

  {#if showFerricoBanner}
    <div class="ferrico" role="region" aria-label="Export starred Articles to Ferrico">
      {#if app.ferricoExport}
        <div
          class="ferrico-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={app.ferricoExport.total}
          aria-valuenow={app.ferricoExport.done}
          aria-label="Exporting starred Articles to Ferrico"
        >
          <div
            class="ferrico-bar"
            style:width="{app.ferricoExport.total ? (app.ferricoExport.done / app.ferricoExport.total) * 100 : 100}%"
          ></div>
        </div>
        <span class="ferrico-text" role="status">
          Saving to Ferrico… {app.ferricoExport.done.toLocaleString()} / {app.ferricoExport.total.toLocaleString()}
        </span>
      {:else if app.ferricoStatusError}
        <Icon name="warning" size={15} />
        <span class="ferrico-text" role="status">{app.ferricoStatusError}</span>
      {:else if app.ferricoStatus}
        {#if app.ferricoStatus.notSaved > 0}
          <span class="ferrico-text" role="status">
            <strong>{app.ferricoStatus.notSaved.toLocaleString()}</strong>
            of {app.ferricoStatus.total.toLocaleString()} starred not yet in Ferrico
          </span>
          <Button
            variant="primary"
            disabled={app.ferricoStatusChecking}
            onclick={() => void app.exportStarredToFerrico()}
          >
            <Icon name="bookmark" size={15} /> Export all starred to Ferrico
          </Button>
        {:else}
          <Icon name="check" size={15} />
          <span class="ferrico-text" role="status">
            All {app.ferricoStatus.total.toLocaleString()} starred are in Ferrico
          </span>
        {/if}
      {:else}
        <span class="ferrico-text" role="status">Checking Ferrico…</span>
      {/if}
    </div>
  {/if}

  {#if showAssistantPanel}
    <AssistantViewPanel />
  {/if}

  {#if app.hasNewArticles}
    <button class="new-pill" onclick={() => app.resetList()}>New Articles · show</button>
  {/if}

  {#if app.total === 0}
    <div class="empty">
      {#if !hasFeeds}
        <EmptyState title="Add your first Feed">
          Paste the address of a website you like to read. Coming from another reader? Import
          its list of Feeds (an OPML file).
          {#snippet actions()}
            <Button variant="primary" onclick={() => (app.addFeedOpen = true)}>Add a website or Feed…</Button>
            <Button onclick={() => void app.chooseImportOpml()}>Import a list of Feeds…</Button>
          {/snippet}
        </EmptyState>
      {:else if refreshing}
        <EmptyState title="Fetching your Feeds…">Articles will drift in here in a moment.</EmptyState>
      {:else if app.layout === 'gallery' && app.hiddenWithoutImage > 0}
        <EmptyState title="No images here">This View has no Articles with images. Try Cards or List.</EmptyState>
      {:else if app.search.trim()}
        {#if app.searchScope}
          <EmptyState title={`No matches in ${scopeName}`}>
            Try fewer or shorter words.
            {#snippet actions()}
              <Button onclick={() => void app.searchEverywhere()}>Search everywhere</Button>
            {/snippet}
          </EmptyState>
        {:else}
          <EmptyState title="No matches">Try fewer or shorter words.</EmptyState>
        {/if}
      {:else if app.selection.kind === 'allUnread'}
        <EmptyState title="All caught up">
          Enjoy the late-summer sun.
          {#snippet actions()}{@render refreshButton()}{/snippet}
        </EmptyState>
      {:else}
        <EmptyState title="Nothing here">
          No Articles in this view.
          {#snippet actions()}{@render refreshButton()}{/snippet}
        </EmptyState>
      {/if}
    </div>
  {:else if app.layout === 'cards'}
    <CardsLayout label={title} />
  {:else if app.layout === 'magazine'}
    <MagazineLayout label={title} />
  {:else if app.layout === 'gallery'}
    <GalleryLayout label={title} />
  {:else}
    <ListLayout label={title} />
  {/if}
</section>

<style>
  .list {
    position: relative;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    min-width: 0;
    overflow: hidden;
    min-height: 0;
    height: 100%;
    background: var(--color-surface-base);
  }
  /* With an Assistant panel above the list (#120/#121), the list gets the remaining row. */
  .list.has-panel {
    /* The panel row takes what the panel needs, at most 45% of the pane; the panel scrolls
       inside it. A percentage max-height on the panel itself would resolve against its own
       content-sized row and leave a gap below it. */
    grid-template-rows: auto fit-content(45%) minmax(0, 1fr);
  }
  /* The Starred View's Ferrico banner sits between the header and the list as its own row. */
  .list.has-ferrico {
    grid-template-rows: auto auto minmax(0, 1fr);
  }
  .list.has-ferrico.has-panel {
    grid-template-rows: auto auto fit-content(45%) minmax(0, 1fr);
  }
  .ferrico {
    display: flex;
    align-items: center;
    gap: var(--space-inline-sm);
    padding: var(--space-inset-sm) var(--space-inset-lg);
    border-block-end: 1px solid var(--color-border-subtle);
    background: var(--color-accent-subtle);
    color: var(--color-text-default);
    font-size: var(--font-size-small);
  }
  .ferrico-text {
    min-width: 0;
  }
  /* The banner's one button is the export CTA (its class arrives via Button's class prop). */
  .ferrico :global(.btn) {
    flex: none;
    margin-inline-start: auto;
    height: var(--control-height);
  }
  .ferrico-progress {
    flex: 1;
    min-width: 0;
    height: 4px;
    border-radius: var(--radius-pill);
    background: var(--color-surface-raised);
    overflow: hidden;
  }
  .ferrico-bar {
    height: 100%;
    background: var(--color-accent-default);
    transition: width var(--motion-duration-base) var(--motion-easing-standard);
  }
  .header {
    position: relative;
    display: grid;
    gap: var(--space-stack-sm);
    padding: var(--space-inset-lg) var(--space-inset-lg) var(--space-inset-md);
    border-block-end: 1px solid var(--color-border-subtle);
  }
  /* Row 1 and row 2 stay at most 40rem wide and left-aligned, so in the grid Layouts (where the
     pane spans the window) the actions sit next to the heading, not at the window's far edge. */
  .row,
  .search {
    max-inline-size: 40rem;
    min-inline-size: 0;
  }
  /* The row is a second size container (em = the bar unit, as in the ActionBar), because the
     ActionBar itself has no intrinsic width: the row decides how much of itself the bar may take,
     and the bar then drops labels by its own width. */
  .row {
    container: list-row / inline-size;
    font-size: var(--action-bar-unit);
  }
  .row-inner {
    display: flex;
    align-items: center;
    gap: var(--space-inline-lg);
  }
  .row-inner > :global(*) {
    font-size: var(--font-size-body);
  }
  .heading {
    display: flex;
    flex-direction: column;
    /* The title block takes the free width, so the actions end where the search field ends, and
       it gives way first (two lines, then an ellipsis; full text in the title attribute). */
    flex: 1 20 auto;
    min-inline-size: 5rem;
    gap: var(--space-stack-2xs);
  }
  h1 {
    min-width: 0;
    font-family: var(--font-family-reading);
    font-size: var(--font-size-title-md);
    font-weight: var(--font-weight-heading);
    line-height: var(--font-line-height-heading);
    /* It shares its row with the View actions: wrap to two lines before cutting anything
       off (full text in the title attribute). */
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    overflow-wrap: break-word;
    /* Literata's descenders reach below a 1.2 line box: room for them inside the clip, and none
       of it in the layout. */
    padding-block-end: 0.15em;
    margin-block-end: -0.15em;
  }
  .caption {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-stack-2xs) var(--space-inline-sm);
    min-inline-size: 0;
  }
  .total {
    flex: none;
    color: var(--color-text-muted);
    font-size: var(--font-size-small);
    font-variant-numeric: tabular-nums;
  }
  /* The bar is a size container (zero intrinsic width), so its width is set here and it never
     shrinks: a long title wraps or ellipsizes instead of costing an action its label. The width
     steps up with the row; below the wrap point the bar takes its own line. Each width and stage
     is the widest measured content (Compact, the longest Layout name), each width its stage plus
     0.25em. The List Layout (the only one in a narrow column) shows "List"; the grid Layouts need
     room for "Magazine". */
  .row :global(.view-actions) {
    flex: 0 0 10em;
    /* `safe`: if the actions ever outgrow the bar they spill to the end, not onto the title. */
    justify-content: safe flex-end;
    min-inline-size: calc(var(--action-size) * 3.3);
  }
  .row.grid :global(.view-actions) {
    flex-basis: 12.75em;
  }
  @container list-row (width >= 28em) {
    .row :global(.view-actions) {
      flex-basis: 16em;
    }
  }
  @container list-row (width >= 30em) {
    .row.grid :global(.view-actions) {
      flex-basis: 18.75em;
    }
  }
  /* Too narrow to share (bar + gap + the heading's 5rem): the heading keeps a whole line, the
     actions get the next one. */
  @container list-row (width < 16em) {
    .row-inner {
      flex-wrap: wrap;
    }
    .heading {
      flex-basis: 100%;
    }
    .row :global(.view-actions) {
      flex-basis: 100%;
    }
  }
  @container list-row (width < 18.75em) {
    .row.grid .row-inner {
      flex-wrap: wrap;
    }
    .row.grid .heading {
      flex-basis: 100%;
    }
    .row.grid :global(.view-actions) {
      flex-basis: 100%;
    }
  }
  /* Stage 2: Mark all read's label goes first; stage 3: every label goes. Tune against the
     worst case (Magazine, Large) by measuring; raise a breakpoint, never shrink a target. */
  @container action-bar (width < 15.75em) {
    .row :global(.action[data-priority='2'] .action-label) {
      display: none;
    }
  }
  @container action-bar (width < 18.5em) {
    .row.grid :global(.action[data-priority='2'] .action-label) {
      display: none;
    }
  }
  @container action-bar (width < 9.75em) {
    .row :global(.action .action-label) {
      display: none;
    }
  }
  @container action-bar (width < 12.5em) {
    .row.grid :global(.action .action-label) {
      display: none;
    }
  }
  .search {
    display: flex;
    align-items: center;
    gap: var(--space-inline-xs);
    block-size: var(--action-size);
    padding-inline: var(--space-inset-md) var(--space-stack-2xs);
    border: 1px solid var(--color-border-subtle);
    border-radius: var(--radius-control);
    background: var(--color-surface-raised);
    color: var(--color-text-muted);
  }
  .scope {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: var(--space-stack-2xs);
    max-width: 45%;
    min-height: 28px;
    padding-inline: var(--space-inset-sm);
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--color-accent-subtle);
    color: var(--color-text-default);
    font: inherit;
    font-size: var(--font-size-caption);
    cursor: pointer;
  }
  .dates {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: var(--space-stack-2xs);
    min-width: 0;
    max-width: 100%;
    min-height: 28px;
    padding-inline: var(--space-inset-sm);
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--color-accent-subtle);
    color: var(--color-text-default);
    font: inherit;
    font-size: var(--font-size-caption);
    cursor: pointer;
  }
  .scope-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .search.focused {
    border-color: var(--color-border-focus);
  }
  input {
    flex: 1;
    width: 0;
    min-width: 0;
    border: 0;
    background: none;
    color: var(--color-text-default);
    font: inherit;
    outline: none;
  }
  .hint {
    flex: none;
    padding: 0 var(--space-inset-xs);
    border: 1px solid var(--color-border-default);
    border-radius: var(--radius-control);
    color: var(--color-text-muted);
    font-family: var(--font-family-mono);
    font-size: var(--font-size-caption);
  }
  /* The Assistant button sits inside the field, a little smaller than the field itself. */
  .search :global(.action.in-field) {
    flex: none;
    block-size: calc(var(--action-size) - 8px);
    min-inline-size: calc(var(--action-size) - 8px);
    inline-size: calc(var(--action-size) - 8px);
  }
  .row :global(.action.spinning svg),
  .search :global(.action.spinning svg) {
    animation: spin var(--motion-duration-spin) linear infinite;
  }
  @keyframes spin {
    to {
      rotate: 360deg;
    }
  }
  .progress {
    position: absolute;
    inset-inline: 0;
    inset-block-end: -1px;
    height: 2px;
  }
  .bar {
    height: 100%;
    background: var(--color-accent-default);
    transition: width var(--motion-duration-base) var(--motion-easing-standard);
  }
  .new-pill {
    position: absolute;
    z-index: var(--layer-list);
    inset-block-start: calc(var(--space-inset-2xl) * 2.4);
    inset-inline-start: 50%;
    translate: -50% 0;
    min-block-size: var(--action-size);
    padding-inline: var(--space-inset-lg);
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--color-accent-default);
    color: var(--color-text-on-accent);
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-strong);
    box-shadow: var(--shadow-raised);
    cursor: pointer;
  }
  .empty,
  .list > :global(.viewport) {
    min-height: 0;
  }
  .key {
    margin-inline-start: var(--space-inline-xs);
    color: var(--color-text-muted);
    font-family: var(--font-family-mono);
    font-size: var(--font-size-caption);
  }
  .note {
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
</style>
