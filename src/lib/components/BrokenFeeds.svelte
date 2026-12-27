<script lang="ts">
  // One place to deal with broken Feeds (#66): each one with its Folder, last error and last
  // success, and actions to open the website, retry now, or unsubscribe. The sidebar keeps its
  // quiet badge; this dialog is opened on purpose. Rows are virtualized: an Archivist may have
  // hundreds of broken Feeds.
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { app } from '../state.svelte';
  import { tokens } from '../tokens/runtime.svelte';
  import Button from '../ui/Button.svelte';
  import Dialog from '../ui/Dialog.svelte';
  import ActionButton from '../ui/ActionButton.svelte';
  import FeedIcon from './FeedIcon.svelte';

  const OVERSCAN = 6;
  const rowHeight = $derived(tokens.px('--broken-feeds-row-height') || 56);
  let scrollTop = $state(0);
  let viewHeight = $state(0);

  const items = $derived(app.brokenFeeds);
  const first = $derived(Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN));
  const last = $derived(Math.min(items.length, Math.ceil((scrollTop + viewHeight) / rowHeight) + OVERSCAN));
  const visible = $derived(items.slice(first, last));

  /**
   * The height of the list and its footer is settled when the dialog opens (at least three rows,
   * so there is room for the confirmation). Later the list gives way, so nothing jumps.
   */
  const rowsAtOpen = Math.max(3, app.brokenFeeds.length);

  const retrying = new SvelteSet<number>();
  let status = $state('');
  /** Feeds to unsubscribe from, waiting for confirmation. `row`: asked from this row, else for all. */
  let confirm = $state<{ ids: number[]; name: string; row?: number } | null>(null);

  const feedsLabel = (n: number) => (n === 1 ? '1 Feed' : `${n} Feeds`);
  const lastWorked = (at: number | null) =>
    at ? `last worked ${new Date(at * 1000).toLocaleDateString()}` : 'has never worked';

  async function retry(id: number, title: string) {
    retrying.add(id);
    status = `Retrying ${title}…`;
    const error = await app.retryFeed(id);
    retrying.delete(id);
    status = error === null ? `${title} works again` : `${title} still fails: ${error}`;
  }

  let list = $state<HTMLDivElement>();
  let footer = $state<HTMLDivElement>();

  /** The confirmation took the focus: give it back to where the question came from. */
  async function returnFocus(row: number | undefined) {
    await tick();
    const index = row === undefined ? undefined : Math.min(row, items.length - 1);
    const from =
      index === undefined
        ? footer?.querySelector<HTMLButtonElement>('button')
        : list?.querySelector<HTMLButtonElement>(`[aria-posinset="${index + 1}"] [aria-label^="Unsubscribe"]`);
    from?.focus({ preventScroll: true });
  }

  function cancel() {
    const row = confirm?.row;
    confirm = null;
    void returnFocus(row);
  }

  async function unsubscribe() {
    const target = confirm;
    confirm = null;
    if (!target) return;
    if (await app.unsubscribeFeeds(target.ids)) status = `Unsubscribed from ${target.name}`;
    await returnFocus(target.row);
  }

  // Cancel takes focus when a confirmation appears, so Enter never removes anything.
  let confirmBox = $state<HTMLDivElement>();
  $effect(() => {
    confirmBox?.querySelector<HTMLButtonElement>('button')?.focus();
  });

  // Nothing left to show: close, and say why.
  $effect(() => {
    if (app.brokenFeedsOpen && items.length === 0) {
      app.brokenFeedsOpen = false;
      app.notify('No broken Feeds left');
    }
  });
</script>

<Dialog bind:open={app.brokenFeedsOpen} title="Broken Feeds" class="broken-feeds-dialog">
  <p class="intro">
    {feedsLabel(items.length)} failed on their last fetch. Feedrico keeps retrying them on its own,
    less often each time.
  </p>
  <p class="sr-only" role="status">{status}</p>
  <div class="stage" style:--rows="{rowsAtOpen * rowHeight}px">
    <div
      class="list"
      bind:this={list}
      role="list"
      aria-label="Broken Feeds"
      bind:clientHeight={viewHeight}
      onscroll={(e) => (scrollTop = (e.currentTarget as HTMLDivElement).scrollTop)}
    >
      <div class="spacer" style:height="{items.length * rowHeight}px">
        {#each visible as { feed, folder }, i (feed.id)}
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
              <div class="meta" title={feed.lastError}>
                {#if folder}<span class="folder">{folder}</span> ·{/if}
                <span class="error">{feed.lastError}</span>
                · <span>{lastWorked(feed.lastSuccessAt)}</span>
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
                onclick={() => (confirm = { ids: [feed.id], name: feed.title, row: first + i })}
              />
            </div>
          </div>
        {/each}
      </div>
    </div>
    {#if confirm}
      {@const count = confirm.ids.length}
      <div class="confirm" role="group" aria-label="Confirm unsubscribe" bind:this={confirmBox}>
        <p>
          Unsubscribe from {count === 1 ? confirm.name : feedsLabel(count)}? {count === 1 ? 'Its' : 'Their'}
          Articles and cached images are removed from this Library. This can't be undone.
        </p>
        <Button onclick={cancel}>Cancel</Button>
        <Button variant="danger" onclick={() => void unsubscribe()}>
          {count === 1 ? 'Unsubscribe' : `Unsubscribe from ${feedsLabel(count)}`}
        </Button>
      </div>
    {:else}
      <div class="actions" bind:this={footer}>
        {#if items.length > 1}
          <Button
            variant="danger"
            onclick={() => (confirm = { ids: items.map((b) => b.feed.id), name: feedsLabel(items.length) })}
          >
            Unsubscribe from all {feedsLabel(items.length)}…
          </Button>
        {/if}
        <Button onclick={() => (app.brokenFeedsOpen = false)}>Close</Button>
      </div>
    {/if}
  </div>
</Dialog>

<style>
  :global(div.dialog.broken-feeds-dialog) {
    display: flex;
    flex-direction: column;
    width: min(var(--dialog-wide-width), calc(100vw - 2rem));
  }
  /* List and footer share one height. The footer grows for a confirmation and the list gives way;
     in a low window the list shrinks too, so the buttons never scroll out of view. */
  .stage {
    flex: 0 1 auto;
    height: calc(
      min(var(--rows), var(--broken-feeds-list-max-height)) + var(--space-stack-md) + var(--button-height)
    );
    display: flex;
    flex-direction: column;
    gap: var(--space-stack-md);
    min-height: 0;
  }
  .intro {
    margin: 0 0 var(--space-stack-md);
    color: var(--color-text-muted);
  }
  .list {
    position: relative;
    flex: 1;
    min-height: 0;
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
  .confirm {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--space-inline-sm);
    padding: var(--space-inset-md);
    border: 1px solid var(--color-border-subtle);
    border-radius: var(--radius-control);
    background: var(--color-status-warning-surface);
  }
  .confirm p {
    flex: 1;
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
  }
  .confirm :global(.btn) {
    flex: none;
  }
  .actions {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-inline-sm);
  }
  /* The bulk action stands apart from Close. */
  .actions :global(.btn:not(:last-child)) {
    margin-inline-end: auto;
  }
</style>
