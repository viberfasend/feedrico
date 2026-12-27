<script lang="ts">
  // Suggest Feeds (#152). Same site: the other Feeds a followed Feed's site offers. Assistant (off
  // by default): Feeds on sites the user's own Assistant proposes, each verified before it shows.
  // Opens at once with a progress line, then lists what was found with Follow and Dismiss per
  // Feed, a Folder to follow into, and Dismiss all. Errors and empty results are said plainly.
  // The dialog keeps one height in every phase: the list (or its placeholder) takes the slack.
  import { tick } from 'svelte';
  import { assist, describeError } from '../assistant-state.svelte';
  import { feedSuggestions } from '../feed-suggestions.svelte';
  import { app } from '../state.svelte';
  import Button from '../ui/Button.svelte';
  import Dialog from '../ui/Dialog.svelte';
  import Select from '../ui/Select.svelte';

  const s = feedSuggestions;
  const assistant = $derived(s.mode === 'assistant');
  const name = $derived(s.assistantName ?? 'the Assistant');
  const place = $derived(s.source?.place ?? '');
  const like = $derived(s.source?.feedId === null ? 'the Feeds you follow' : (s.source?.title ?? ''));
  const title = $derived(
    !s.source
      ? 'Suggest Feeds'
      : assistant
        ? s.source.feedId === null
          ? 'Suggest new Feeds'
          : `Sites like ${s.source.title}`
        : `Suggest Feeds for ${s.source.title}`,
  );
  const assistantError = $derived(
    s.errorKind && assist.setup ? describeError(s.errorKind, assist.setup.kind) : null,
  );
  const folderOptions = $derived([
    { value: '', label: 'No Folder' },
    ...(app.sidebar?.folders ?? []).map((f) => ({ value: String(f.id), label: f.name })),
  ]);
  const anyNew = $derived(s.suggestions.some((x) => x.state === 'new'));
  const sitesLabel = (n: number) => (n === 1 ? '1 suggested site' : `${n} suggested sites`);
  let list = $state<HTMLUListElement>();
  let footer = $state<HTMLDivElement>();
  const closeButton = () => [...(footer?.querySelectorAll('button') ?? [])].at(-1);

  /** Follow disables its own button: the row takes the focus, and Tab goes on from there. */
  function follow(event: MouseEvent, url: string) {
    (event.currentTarget as HTMLElement).closest('li')?.focus({ preventScroll: true });
    void s.follow(url);
  }

  /** Dismissing removes the focused button: focus moves to the next Dismiss, or to Close. */
  async function dismiss(url: string) {
    const buttons = () => [...(list?.querySelectorAll<HTMLButtonElement>('[data-dismiss] button') ?? [])];
    const index = buttons().findIndex((b) => b === document.activeElement);
    s.dismiss(url);
    await tick();
    if (index < 0) return;
    const left = buttons();
    (left[Math.min(index, left.length - 1)] ?? closeButton())?.focus();
  }

  async function dismissAll() {
    s.dismissAll();
    await tick();
    closeButton()?.focus();
  }

  /** The same search again, after an error. */
  function retry() {
    if (!s.source) return;
    if (assistant) void s.startAssistant(s.source.feedId);
    else if (s.source.feedId !== null) void s.start(s.source.feedId);
  }

  const canAsk = $derived(
    !assistant && !s.running && s.assistantName !== null && s.source?.feedId !== null && s.source?.feedId !== undefined,
  );
</script>

{#if s.open}
  <Dialog
    open={true}
    onOpenChange={(o) => {
      if (!o) s.close();
    }}
    {title}
    class="feed-suggestions-dialog"
  >
    <p class="sr-only" role="status" aria-live="polite">{s.announcement}</p>

    {#if s.running}
      {#if assistant}
        <p class="progress" aria-busy="true">
          Asking {name} for sites like {like}, then checking each one for a Feed…
        </p>
        <p class="note">Only Feed titles and website names are sent to {name}.</p>
      {:else}
        <p class="progress" aria-busy="true">Looking for Feeds on {place}…</p>
      {/if}
      <!-- Holds the place of the rows. Static on purpose: calm, and nothing to reduce. -->
      <div class="placeholder" aria-hidden="true">
        {#each [36, 28, 42, 32] as width (width)}
          <span class="ghost-row"><span style:width="{width}%"></span><span style:width="{width + 18}%"></span></span>
        {/each}
      </div>
    {:else if s.phase === 'stopped'}
      <p class="message">Stopped. Nothing was suggested.</p>
    {:else if s.phase === 'error'}
      <div class="message">
        {#if assistant && assistantError}
          <p class="what">{assistantError.what}</p>
          <p class="next">{assistantError.next}</p>
        {:else}
          <p class="what">Couldn’t look for Feeds on {place}.</p>
          <p class="next">{s.error}</p>
        {/if}
      </div>
    {:else if s.suggestions.length === 0}
      {#if assistant}
        <p class="message">
          {s.checked
            ? `None of the ${s.checked} sites ${name} suggested had a Feed you don’t follow yet.`
            : `${name} suggested no new sites.`}
        </p>
      {:else}
        <p class="message">No new Feeds found on {place}. Feeds you already follow aren’t listed.</p>
      {/if}
    {:else}
      <p class="intro">
        {#if assistant}
          {s.suggestions.length === 1 ? 'A Feed' : `${s.suggestions.length} Feeds`} on sites {name} suggested.
          Each one was checked; {name} can still be wrong about why it fits.
        {:else}
          {s.suggestions.length === 1 ? 'A Feed' : `${s.suggestions.length} Feeds`} on {place} you don’t follow
          yet.
        {/if}
      </p>
      {#if assistant && s.dropped > 0}
        <p class="note">{sitesLabel(s.dropped)} had no Feed and were left out.</p>
      {/if}
      <div class="toolbar">
        <label class="folder">
          <span>Follow into</span>
          <Select
            label="Folder for followed Feeds"
            value={s.folderId === null ? '' : String(s.folderId)}
            options={folderOptions}
            onchange={(v) => (s.folderId = v === '' ? null : Number(v))}
          />
        </label>
        {#if anyNew}
          <Button variant="ghost" onclick={() => void dismissAll()}>Dismiss all</Button>
        {/if}
      </div>
      {#if s.offered.length > 0}
        <ul class="suggestions" aria-label="Suggested Feeds" bind:this={list}>
          {#each s.offered as suggestion (suggestion.url)}
            <li class="suggestion" tabindex="-1">
              <div class="info">
                <span class="suggestion-title" title={suggestion.title}>{suggestion.title}</span>
                {#if suggestion.reason}
                  <span class="reason">{suggestion.reason}</span>
                {/if}
                <span class="url" title={suggestion.url}>{suggestion.url}</span>
              </div>
              <div class="actions">
                {#if suggestion.state === 'followed'}
                  <Button variant="ghost" disabled ariaLabel={`Following ${suggestion.title}`}>Following</Button>
                {:else}
                  <Button
                    disabled={suggestion.state === 'adding'}
                    ariaLabel={`Follow ${suggestion.title}`}
                    onclick={(event) => follow(event, suggestion.url)}
                  >
                    {suggestion.state === 'adding' ? 'Following…' : 'Follow'}
                  </Button>
                  <span data-dismiss>
                    <Button
                      variant="ghost"
                      disabled={suggestion.state === 'adding'}
                      ariaLabel={`Dismiss ${suggestion.title}`}
                      onclick={() => void dismiss(suggestion.url)}
                    >
                      Dismiss
                    </Button>
                  </span>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="message">Nothing left to follow{assistant ? '' : ` from ${place}`}.</p>
      {/if}
    {/if}

    <div class="dialog-actions" bind:this={footer}>
      {#if canAsk && s.source?.feedId != null}
        {@const feedId = s.source.feedId}
        <Button class="ask" onclick={() => void s.startAssistant(feedId)}>Ask {name} for similar sites</Button>
      {/if}
      {#if s.phase === 'error'}
        <Button onclick={retry}>Try again</Button>
      {/if}
      {#if s.running && assistant}
        <Button onclick={() => s.stop()}>Stop</Button>
      {/if}
      <Button onclick={() => s.close()}>{s.running && !assistant ? 'Cancel' : 'Close'}</Button>
    </div>
  </Dialog>
{/if}

<style>
  :global(div.dialog.feed-suggestions-dialog) {
    display: flex;
    flex-direction: column;
    width: min(var(--dialog-wide-width), calc(100vw - 2rem));
    height: min(var(--dialog-list-height), calc(100vh - 2rem));
  }
  .progress,
  .intro {
    margin: 0 0 var(--space-stack-md);
    color: var(--color-text-muted);
  }
  /* No list to show: the message sits in the middle of its place. */
  .message {
    flex: 1;
    display: grid;
    align-content: center;
    justify-items: center;
    margin: 0;
    padding-inline: var(--space-inset-xl);
    color: var(--color-text-muted);
    text-align: center;
  }
  .message .what {
    margin: 0;
    color: var(--color-text-default);
    font-weight: var(--font-weight-medium);
  }
  .message .next {
    margin: var(--space-stack-xs, 0.25em) 0 0;
    color: var(--color-text-muted);
    font-size: var(--font-size-small);
  }
  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-inline-md);
    margin: 0 0 var(--space-stack-sm);
  }
  .folder {
    display: flex;
    flex: 0 1 24rem;
    min-width: 0;
    align-items: center;
    gap: var(--space-inline-sm);
    color: var(--color-text-muted);
    font-size: var(--font-size-small);
  }
  .folder span {
    white-space: nowrap;
  }
  .suggestions,
  .placeholder {
    flex: 1;
    min-height: 0;
    margin: 0 0 var(--space-stack-md);
    padding: 0;
    border-block: 1px solid var(--color-border-subtle);
  }
  .suggestions {
    list-style: none;
    display: grid;
    /* minmax(0, …): a long title ends in an ellipsis instead of pushing the buttons out. */
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    overflow-y: auto;
    overscroll-behavior-y: none;
  }
  .suggestion {
    display: flex;
    align-items: center;
    gap: var(--space-inline-md);
    padding: var(--space-inset-sm);
  }
  .suggestion:focus-visible {
    outline-offset: calc(var(--focus-ring-width) * -1);
  }
  .suggestion + .suggestion {
    border-block-start: 1px solid var(--color-border-subtle);
  }
  .placeholder {
    overflow: hidden;
  }
  .ghost-row {
    display: grid;
    align-content: center;
    gap: var(--space-stack-sm);
    height: var(--broken-feeds-row-height);
    padding-inline: var(--space-inset-sm);
  }
  .ghost-row span {
    height: var(--space-stack-sm);
    border-radius: var(--radius-pill);
    background: var(--color-surface-sunken);
  }
  .info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .suggestion-title,
  .url {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .suggestion-title {
    font-weight: var(--font-weight-medium);
  }
  .reason {
    color: var(--color-text-default);
    font-size: var(--font-size-small);
  }
  .note {
    margin: 0 0 var(--space-stack-md);
    color: var(--color-text-muted);
    font-size: var(--font-size-small);
  }
  .url {
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
  .actions {
    display: flex;
    gap: var(--space-inline-sm);
    flex-shrink: 0;
  }
  /* The Assistant offer sits apart from the buttons that end the dialog. */
  .dialog-actions :global(.ask) {
    margin-inline-end: auto;
  }
  .dialog-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-inline-sm);
  }
</style>
