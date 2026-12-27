<script lang="ts">
  // Library Health (#153): what makes a big Library heavy without helping. Four kinds, each in
  // its own tab with only the actions that fit it. Per row they are quiet; red is for the action
  // on a whole tab and for the confirmation.
  // - Stale Feeds: still followed, but nothing new for longer than the chosen threshold.
  // - No Articles: Feeds that never delivered an Article.
  // - Duplicates: groups that look like one Feed followed several times. Each group keeps
  //   exactly one Feed, which the user can change, so the count is what would go, not what is listed.
  // - Empty Folders: Folders without Feeds. Removing them never touches a Feed and can be undone.
  // Feed actions (Open website, Retry, Unsubscribe) work on Feeds only. Listing makes no requests.
  // The stale and No-Articles tabs also offer checkboxes: the footer then unsubscribes from the
  // selected Feeds or moves them to a Folder, each with a count-naming confirmation (#200).
  // The frame never moves: title, tabs and footer keep their place while loading, on every tab,
  // while confirming and after a reload. Only the panel's list scrolls.
  import { app } from '../state.svelte';
  import { tokens } from '../tokens/runtime.svelte';
  import { hostOf, shortDate } from '../format';
  import { DEFAULT_STALE_SECONDS, classifyStaleness, type DuplicateGroup, type EmptyFolder, type FeedHealth } from '../api';
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import ActionButton from '../ui/ActionButton.svelte';
  import Button from '../ui/Button.svelte';
  import Dialog from '../ui/Dialog.svelte';
  import Select from '../ui/Select.svelte';
  import Tabs from '../ui/Tabs.svelte';
  import FeedIcon from './FeedIcon.svelte';
  import HealthList from './HealthList.svelte';
  import Icon from './Icon.svelte';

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

  // ---- Heights (the lists are virtualized) ----
  const rowHeight = $derived(tokens.px('--library-health-row-height') || 56);
  const headHeight = $derived(tokens.px('--library-health-group-head-height') || 48);
  const folderHeight = $derived(tokens.px('--library-health-folder-row-height') || 40);
  const groupGap = $derived(tokens.px('--space-stack-md') || 16);
  /** Head and rows, the group's border above and below, and the gap to the next one. */
  const groupHeight = (g: DuplicateGroup) => headHeight + g.feeds.length * rowHeight + 2 + groupGap;

  // ---- Words ----
  const feedsLabel = (n: number) => (n === 1 ? '1 Feed' : `${n} Feeds`);
  const articlesLabel = (n: number) => (n === 1 ? '1 Article' : `${n} Articles`);
  const nameOf = (feeds: FeedHealth[]) => (feeds.length === 1 ? feeds[0]!.title : feedsLabel(feeds.length));
  const foldersLabel = (n: number) => (n === 1 ? '1 empty Folder' : `${n} empty Folders`);
  const joined = (...parts: (string | null)[]) => parts.filter(Boolean).join(' · ');
  const failure = (f: FeedHealth) => `fails: ${f.lastError}`;
  /** Counts appear once they are known; the tabs keep their width either way. */
  const count = (n: number) => (loaded ? n : undefined);

  // ---- Actions ----
  const retrying = new SvelteSet<number>();
  /** Feeds to unsubscribe from, waiting for confirmation; `keep` is the duplicate that stays. */
  let confirm = $state<{ feeds: FeedHealth[]; keep?: FeedHealth } | null>(null);
  let removing = $state(false);

  // Bulk selection (#200): checkboxes on the Feed rows of the stale and zero tabs. The footer
  // then acts on the selection: unsubscribe, or move to a Folder.
  const selected = new SvelteSet<number>();
  /** The Feeds of the open tab: what the checkboxes and the select-all act on. */
  const tabFeeds = $derived(tab === 'stale' ? staleFeeds : tab === 'zero' ? zeroFeeds : []);
  const selectedOfTab = $derived(tabFeeds.filter((f) => selected.has(f.id)));
  const selectedCount = $derived(selectedOfTab.length);
  const allSelected = $derived(tabFeeds.length > 0 && selectedCount === tabFeeds.length);

  function toggleFeed(id: number) {
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
  }

  function toggleSelectAll() {
    for (const f of tabFeeds) {
      if (allSelected) selected.delete(f.id);
      else selected.add(f.id);
    }
  }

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
      selected.clear();
      await load();
      void app.updateHealthCount(); // the Library menu's badge follows
    }
    removing = false;
    await closeConfirm();
  }

  // Bulk move to a Folder (#200): the question names the count and asks for the target Folder.
  let moving = $state<number[] | null>(null);
  let moveFolderId = $state<number | null>(null);
  const folderOptions = $derived([
    { value: '', label: 'No Folder (top level)' },
    ...(app.sidebar?.folders ?? []).map((f) => ({ value: String(f.id), label: f.name })),
  ]);
  const moveFolderName = $derived(
    moveFolderId === null
      ? 'the top level'
      : (app.sidebar?.folders.find((f) => f.id === moveFolderId)?.name ?? 'the top level'),
  );

  function askMove(event: MouseEvent, ids: number[]) {
    askedBy = event.currentTarget as HTMLElement | null;
    moving = ids;
    moveFolderId = null;
  }

  async function closeMove() {
    moving = null;
    await tick(); // the list is inert until then
    if (askedBy?.isConnected) askedBy.focus();
    else panel?.focus();
    askedBy = null;
  }

  async function moveSelected() {
    if (!moving || removing) return;
    removing = true;
    const ids = moving;
    // Read the name now: the reload inside the move replaces the Sidebar, and with it the name.
    const targetName = moveFolderName;
    if (await app.moveFeedsToFolder(ids, moveFolderId)) {
      app.notify(`Moved ${feedsLabel(ids.length)} to ${targetName}`);
      selected.clear();
      await load();
      void app.updateHealthCount(); // the Library menu's badge follows
    }
    removing = false;
    await closeMove();
  }

  // Another tab is another question, another selection.
  $effect(() => {
    void tab;
    confirm = null;
    moving = null;
    selected.clear();
  });

  function onEscapeKeydown(event: KeyboardEvent) {
    if (!confirm && !moving) return;
    event.preventDefault(); // cancels the question, not the dialog
    if (!removing) void (confirm ? closeConfirm() : closeMove());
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

{#snippet feedRow(feed: FeedHealth, about: string, fact?: [string, string])}
  <div class="row">
    <label class="pick">
      <input
        type="checkbox"
        checked={selected.has(feed.id)}
        onchange={() => toggleFeed(feed.id)}
        aria-label={`Select ${feed.title}`}
      />
    </label>
    <FeedIcon feedId={feed.id} title={feed.title} favicon={feed.favicon} />
    <div class="text">
      <div class="title" title={feed.title}>{feed.title}</div>
      {#if feed.isBroken}
        <div class="meta error" title={feed.lastError}>{joined(failure(feed), feed.folderName)}</div>
      {:else}
        <div class="meta" title={about}>{about}</div>
      {/if}
    </div>
    {#if fact}
      <div class="fact">
        <div>{fact[0]}</div>
        <div class="fact-label">{fact[1]}</div>
      </div>
    {/if}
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
        onclick={(e) => ask(e, [feed])}
      />
    </div>
  </div>
{/snippet}

{#snippet duplicateGroup(group: DuplicateGroup)}
  {@const kept = keptOf(group)}
  {@const others = group.feeds.filter((f) => f.id !== kept.id)}
  <fieldset class="group">
    <legend class="sr-only">Feed to keep: {kept.title}</legend>
    <div class="group-head">
      <span class="group-reason">{group.reason === 'sameUrl' ? 'Same address' : 'Possibly the same'}</span>
      <span class="group-why">
        {group.reason === 'sameUrl'
          ? 'apart from http, www or a final slash'
          : 'same title and website; compare the addresses'}
      </span>
      <Button onclick={(e) => ask(e, others, kept)}>
        Unsubscribe from the other {others.length === 1 ? 'one' : others.length}…
      </Button>
    </div>
    {#each group.feeds as feed (feed.id)}
      <div class="row">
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
            <span class="title-line">
              <span class="title" title={feed.title}>{feed.title}</span>
              {#if feed.id === kept.id}<span class="pill" aria-hidden="true">Keep</span>{/if}
            </span>
            <span class="meta" title={feed.url}>{feed.url}</span>
          </span>
          <span class="fact">
            <span>{joined(articlesLabel(feed.articleCount), feed.starredCount ? `${feed.starredCount} Starred` : null)}</span>
            {#if feed.isBroken}
              <span class="fact-note error" title={feed.lastError}>{failure(feed)}</span>
            {:else}
              <span class="fact-note" title={feed.folderName}>{feed.folderName ?? 'No Folder'}</span>
            {/if}
          </span>
        </label>
        <!-- One by one only where that differs from the group's button; never for the kept Feed. -->
        {#if others.length > 1}
          <div class="row-actions" class:vacant={feed.id === kept.id}>
            {#if feed.id !== kept.id}
              <ActionButton
                icon="close"
                label="Unsubscribe…"
                ariaLabel={`Unsubscribe from ${feed.title}`}
                labelMode="never"
                onclick={(e) => ask(e, [feed])}
              />
            {/if}
          </div>
        {/if}
      </div>
    {/each}
  </fieldset>
{/snippet}

{#snippet empty(title: string, why: string)}
  <div class="empty">
    <Icon name="check" size={20} />
    <h3>{title}</h3>
    <p>{why}</p>
  </div>
{/snippet}

{#snippet question(target: { feeds: FeedHealth[]; keep?: FeedHealth })}
  {@const one = target.feeds.length === 1}
  {@const starred = target.feeds.reduce((sum, f) => sum + f.starredCount, 0)}
  <div
    class="confirm"
    role="group"
    aria-label="Confirm unsubscribe"
    aria-describedby="health-question health-consequence"
    bind:this={confirmBox}
  >
    <div id="health-question">
      {#if target.keep}
        <p class="question">Unsubscribe from the other {one ? 'Feed' : feedsLabel(target.feeds.length)}?</p>
        <p class="kept">You keep {target.keep.title}, {target.keep.url}</p>
      {:else}
        <p class="question">Unsubscribe from {nameOf(target.feeds)}?</p>
      {/if}
    </div>
    <p id="health-consequence">
      {one ? 'Its' : 'Their'} Articles and cached images are removed from this Library{#if starred},
        including <strong>{starred === 1 ? '1 Starred Article' : `${starred} Starred Articles`}</strong>{/if}.
      This can’t be undone.
    </p>
    <div class="confirm-actions">
      <Button onclick={() => void closeConfirm()}>Cancel</Button>
      <Button variant="danger" onclick={() => void unsubscribe()}>
        {removing ? 'Unsubscribing…' : one ? 'Unsubscribe' : `Unsubscribe from ${feedsLabel(target.feeds.length)}`}
      </Button>
    </div>
  </div>
{/snippet}

{#snippet moveQuestion(ids: number[])}
  <div
    class="confirm"
    role="group"
    aria-label="Confirm move to Folder"
    aria-describedby="health-question health-consequence"
    bind:this={confirmBox}
  >
    <div id="health-question">
      <p class="question">Move {feedsLabel(ids.length)} to which Folder?</p>
      <label class="threshold">
        <span>Target</span>
        <Select
          label="Target Folder"
          value={moveFolderId === null ? '' : String(moveFolderId)}
          options={folderOptions}
          onchange={(v) => (moveFolderId = v === '' ? null : Number(v))}
        />
      </label>
    </div>
    <p id="health-consequence">
      Their Articles and Starred Articles stay; only the Folder changes. Moving to the top level
      takes them out of every Folder.
    </p>
    <div class="confirm-actions">
      <Button onclick={() => void closeMove()}>Cancel</Button>
      <Button variant="primary" onclick={() => void moveSelected()}>
        {removing ? 'Moving…' : `Move ${feedsLabel(ids.length)} to ${moveFolderName}`}
      </Button>
    </div>
  </div>
{/snippet}

<Dialog bind:open={app.libraryHealthOpen} {onEscapeKeydown} title="Library Health" class="library-health-dialog">
  <p class="intro">
    {tidy
      ? 'Nothing to tidy up. Your Library is in good shape.'
      : 'Feeds and Folders you may no longer need. Nothing changes until you act.'}
  </p>

  <Tabs
    bind:value={tab}
    class="health-tabs"
    tabs={[
      { value: 'stale', label: 'Stale Feeds', count: count(staleFeeds.length) },
      { value: 'zero', label: 'No Articles', count: count(zeroFeeds.length) },
      { value: 'duplicates', label: 'Duplicates', count: count(duplicateCount) },
      { value: 'folders', label: 'Empty Folders', count: count(emptyFolders.length) },
    ]}
  >
    {#snippet children(value: string)}
      {#if value === tab}
        <div class="panel" tabindex="-1" bind:this={panel}>
          <div class="panel-content" inert={confirm !== null || moving !== null}>
            <div class="panel-head">
              {#if value === 'stale' || value === 'zero'}
                <label class="pick select-all">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onchange={() => toggleSelectAll()}
                    aria-label={`Select all ${tabFeeds.length} Feeds`}
                  />
                  <span>All</span>
                </label>
              {/if}
              {#if value === 'stale'}
                <label class="threshold">
                  <span>No new Article for more than</span>
                  <Select
                    label="No new Article for more than"
                    value={String(threshold)}
                    options={thresholds}
                    onchange={(v) => (threshold = Number(v))}
                  />
                </label>
              {:else if value === 'zero'}
                These Feeds never delivered an Article. Retry one to see if it works now.
              {:else if value === 'duplicates'}
                Pick the Feed to keep. Preselected: it works and has the most Articles.
              {:else}
                Folders without Feeds. Removing them touches no Feed, and you can undo it.
              {/if}
            </div>
            {#if failed}
              <div class="empty">
                <Icon name="warning" size={20} />
                <h3>Couldn’t check the Library</h3>
                <Button onclick={() => void load()}>Try again</Button>
              </div>
            {:else if !loaded}
              <div class="empty"><p>Checking the Library…</p></div>
            {:else if value === 'stale'}
              {#if staleFeeds.length}
                <!-- Another threshold is another list: it starts at the top. -->
                {#key threshold}
                  <HealthList items={staleFeeds} label="Stale Feeds" key={(f) => f.id} height={() => rowHeight}>
                    {#snippet row(feed)}
                      {@render feedRow(feed, joined(hostOf(feed.siteUrl ?? feed.url), feed.folderName), [
                        shortDate(feed.newestArticleDate!),
                        'last Article',
                      ])}
                    {/snippet}
                  </HealthList>
                {/key}
              {:else}
                {@render empty('No stale Feeds', `Every Feed with Articles published within ${thresholdLabel}.`)}
              {/if}
            {:else if value === 'zero'}
              {#if zeroFeeds.length}
                <HealthList items={zeroFeeds} label="Feeds without Articles" key={(f) => f.id} height={() => rowHeight}>
                  {#snippet row(feed)}
                    {@render feedRow(feed, joined(feed.lastSuccessAt ? 'fetched, but empty' : 'not fetched yet', feed.folderName))}
                  {/snippet}
                </HealthList>
              {:else}
                {@render empty('No Feeds without Articles', 'Every Feed delivered at least one.')}
              {/if}
            {:else if value === 'duplicates'}
              {#if duplicateGroups.length}
                <HealthList
                  items={duplicateGroups}
                  label="Groups of duplicate Feeds"
                  key={(g) => Math.min(...g.feeds.map((f) => f.id))}
                  height={groupHeight}
                  row={duplicateGroup}
                />
              {:else}
                {@render empty('No duplicate Feeds', 'No two Feeds share an address, or a title and website.')}
              {/if}
            {:else if emptyFolders.length}
              <HealthList items={emptyFolders} label="Empty Folders" key={(f) => f.id} height={() => folderHeight}>
                {#snippet row(folder)}
                  <div class="row">
                    <Icon name="folder" size={16} />
                    <div class="title" title={folder.name}>{folder.name}</div>
                  </div>
                {/snippet}
              </HealthList>
            {:else}
              {@render empty('No empty Folders', 'Every Folder has at least one Feed.')}
            {/if}
          </div>
          {#if confirm}
            {@render question(confirm)}
          {:else if moving}
            {@render moveQuestion(moving)}
          {/if}
        </div>
      {/if}
    {/snippet}
  </Tabs>

  <!-- One row, always there: what the open tab can do to all of its list, and Close. -->
  <div class="footer">
    {#if !loaded}
      <!-- nothing to act on yet -->
    {:else if (tab === 'stale' || tab === 'zero') && tabFeeds.length > 0}
      {#if selectedCount > 0}
        <span class="selection-count">{selectedCount} selected</span>
        <Button variant="danger" disabled={confirm !== null || moving !== null} onclick={(e) => ask(e, selectedOfTab)}>
          Unsubscribe…
        </Button>
        <Button disabled={confirm !== null || moving !== null} onclick={(e) => askMove(e, selectedOfTab.map((f) => f.id))}>
          Move to Folder…
        </Button>
      {:else if tabFeeds.length > 1}
        <Button variant="danger" disabled={confirm !== null || moving !== null} onclick={(e) => ask(e, tabFeeds)}>
          Unsubscribe from all {tabFeeds.length}…
        </Button>
      {/if}
    {:else if tab === 'duplicates' && duplicateGroups.length}
      <p>Keeping one Feed per group removes {duplicateCount}.</p>
    {:else if tab === 'folders' && emptyFolders.length}
      <Button disabled={removing} onclick={() => void removeFolders()}>
        Remove {foldersLabel(emptyFolders.length)}
      </Button>
    {/if}
    <span class="close"><Button onclick={() => (app.libraryHealthOpen = false)}>Close</Button></span>
  </div>
</Dialog>

<style>
  /* A fixed frame: only the list inside the panel scrolls. */
  :global(div.dialog.library-health-dialog) {
    display: flex;
    flex-direction: column;
    width: min(var(--dialog-wide-width), calc(100vw - 2rem));
    height: min(var(--library-health-height), calc(100vh - 2rem));
    overflow: hidden;
    border-radius: var(--radius-overlay);
  }
  :global(div.library-health-dialog h2.dialog-title) {
    margin-block-end: var(--space-stack-xs);
  }
  :global(.library-health-dialog .health-tabs) {
    flex: 1;
    min-height: 0;
    grid-template-rows: auto minmax(0, 1fr);
  }
  :global(.library-health-dialog .tabs-content) {
    min-height: 0;
  }
  .intro {
    margin: 0 0 var(--space-stack-md);
    color: var(--color-text-muted);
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
  .panel-head {
    flex: none;
    display: flex;
    align-items: center;
    min-height: var(--control-height);
    margin-block: var(--space-stack-xs) var(--space-stack-sm);
    color: var(--color-text-muted);
    font-size: var(--font-size-small);
  }
  .threshold {
    display: flex;
    align-items: center;
    gap: var(--space-inline-sm);
    white-space: nowrap;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-inline-md);
    height: 100%;
    padding-inline: var(--space-inset-md);
    border-block-end: 1px solid var(--color-border-raised);
  }
  .text {
    flex: 1;
    min-width: 0;
  }
  .title,
  .meta,
  .fact-note {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    font-weight: var(--font-weight-medium);
  }
  .meta,
  .fact-label,
  .fact-note {
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
  .meta.error,
  .fact-note.error {
    color: var(--color-status-danger-text);
  }
  /* What to judge the Feed by, in one column to scan down. */
  .fact {
    flex: none;
    max-width: 40%;
    font-size: var(--font-size-small);
    font-variant-numeric: tabular-nums;
    text-align: end;
  }
  .row-actions {
    flex: none;
    display: flex;
  }
  .row-actions.vacant {
    inline-size: var(--action-size);
  }
  /* The bulk-selection checkbox; the theme colours native checkboxes (app.css). */
  .pick {
    flex: none;
    display: flex;
    align-items: center;
    cursor: pointer;
  }
  .select-all {
    gap: var(--space-inline-xs);
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
  .selection-count {
    color: var(--color-text-muted);
  }

  .group {
    min-inline-size: 0;
    margin: 0;
    padding: 0;
    border: 1px solid var(--color-border-raised);
    border-radius: var(--radius-control);
    overflow: hidden;
  }
  .group-head {
    display: flex;
    align-items: center;
    gap: var(--space-inline-sm);
    height: var(--library-health-group-head-height);
    padding-inline: var(--space-inset-md) var(--space-inset-sm);
    background: var(--color-surface-sunken);
  }
  .group-reason {
    flex: none;
    font-weight: var(--font-weight-medium);
  }
  .group-why {
    flex: 1;
    min-width: 0;
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
  .group .row {
    height: var(--library-health-row-height);
  }
  .group .row:last-child {
    border-block-end: 0;
  }
  .choice {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--space-inline-md);
    height: 100%;
    cursor: pointer;
  }
  /* Drawn by us: WebKitGTK's own radio ignores the theme's colours. */
  .choice input {
    appearance: none;
    -webkit-appearance: none;
    flex: none;
    width: var(--library-health-radio-size);
    height: var(--library-health-radio-size);
    margin: 0;
    border: 1px solid var(--color-border-default);
    border-radius: var(--radius-pill);
    background: var(--color-surface-raised);
    cursor: inherit;
  }
  .choice input:checked {
    border: calc(var(--library-health-radio-size) / 3) solid var(--color-border-focus);
  }
  .title-line {
    display: flex;
    align-items: center;
    gap: var(--space-inline-sm);
  }
  .pill {
    flex: none;
    padding-inline: var(--space-inset-sm);
    border: 1px solid var(--color-border-default);
    border-radius: var(--radius-pill);
    font-size: var(--font-size-caption);
  }

  .empty {
    flex: 1;
    display: grid;
    align-content: center;
    justify-items: center;
    gap: var(--space-stack-xs);
    padding: var(--space-inset-lg);
    color: var(--color-text-muted);
    font-size: var(--font-size-small);
    text-align: center;
  }
  .empty h3 {
    color: var(--color-text-default);
    font-size: var(--font-size-title-sm);
    font-weight: var(--font-weight-strong);
  }

  /* Over the list, not instead of it: nothing moves, and the list keeps its scroll position. */
  .confirm {
    position: absolute;
    inset-inline: 0;
    inset-block-end: 0;
    display: grid;
    gap: var(--space-stack-sm);
    max-height: 100%;
    overflow-y: auto;
    padding: var(--space-inset-lg);
    border: 1px solid var(--color-border-default);
    border-radius: var(--radius-control);
    background: var(--color-surface-sunken);
    box-shadow: var(--shadow-overlay);
    font-size: var(--font-size-small);
  }
  .question {
    font-size: var(--font-size-body);
    font-weight: var(--font-weight-strong);
  }
  .kept {
    margin-block-start: var(--space-stack-xs);
    overflow-wrap: anywhere;
  }
  .confirm-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-inline-sm);
  }

  .footer {
    display: flex;
    align-items: center;
    gap: var(--space-inline-sm);
    padding-block-start: var(--space-stack-md);
    border-block-start: 1px solid var(--color-border-raised);
    color: var(--color-text-muted);
    font-size: var(--font-size-small);
  }
  .footer :global(.btn),
  .confirm :global(.btn),
  .group-head :global(.btn) {
    font-size: var(--font-size-body);
  }
  .close {
    margin-inline-start: auto;
  }
</style>
