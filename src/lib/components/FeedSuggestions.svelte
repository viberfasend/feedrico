<script lang="ts">
  // Suggest Feeds (#152). Same site: the other Feeds a followed Feed's site offers. Assistant (off
  // by default): Feeds on sites the user's own Assistant proposes, each verified before it shows.
  // Opens at once with a progress line, then lists what was found with Follow and Dismiss per
  // Feed, a Folder to follow into, and Dismiss all. Errors and empty results are said plainly.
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
    {:else if s.phase === 'stopped'}
      <p class="intro">Stopped. Nothing was suggested.</p>
    {:else if s.phase === 'error'}
      <div class="error">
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
        <p class="intro">
          {s.checked
            ? `None of the ${s.checked} sites ${name} suggested had a Feed you don’t follow yet.`
            : `${name} suggested no new sites.`}
        </p>
      {:else}
        <p class="intro">No new Feeds found on {place}. Feeds you already follow aren’t listed.</p>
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
      <label class="folder">
        <span>Follow into</span>
        <Select
          label="Folder for followed Feeds"
          value={s.folderId === null ? '' : String(s.folderId)}
          options={folderOptions}
          onchange={(v) => (s.folderId = v === '' ? null : Number(v))}
        />
      </label>
      {#if s.offered.length > 0}
        <ul class="suggestions" aria-label="Suggested Feeds">
          {#each s.offered as suggestion (suggestion.url)}
            <li class="suggestion">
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
                    variant="primary"
                    disabled={suggestion.state === 'adding'}
                    ariaLabel={`Follow ${suggestion.title}`}
                    onclick={() => void s.follow(suggestion.url)}
                  >
                    {suggestion.state === 'adding' ? 'Following…' : 'Follow'}
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={suggestion.state === 'adding'}
                    ariaLabel={`Dismiss ${suggestion.title}`}
                    onclick={() => s.dismiss(suggestion.url)}
                  >
                    Dismiss
                  </Button>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="intro">Nothing left to follow{assistant ? '' : ` from ${place}`}.</p>
      {/if}
    {/if}

    <div class="dialog-actions">
      {#if canAsk && s.source?.feedId != null}
        {@const feedId = s.source.feedId}
        <Button class="ask" onclick={() => void s.startAssistant(feedId)}>Ask {name} for similar sites</Button>
      {/if}
      {#if anyNew}
        <Button variant="ghost" onclick={() => s.dismissAll()}>Dismiss all</Button>
      {/if}
      {#if s.running && assistant}
        <Button onclick={() => s.stop()}>Stop</Button>
      {/if}
      <Button onclick={() => s.close()}>{s.running && !assistant ? 'Cancel' : 'Close'}</Button>
    </div>
  </Dialog>
{/if}

<style>
  :global(.feed-suggestions-dialog) {
    width: min(var(--dialog-wide-width), calc(100vw - 2rem)) !important;
  }
  .progress,
  .intro {
    margin: 0 0 var(--space-stack-md);
    color: var(--color-text-muted);
  }
  .error {
    margin: 0 0 var(--space-stack-md);
  }
  .error .what {
    margin: 0;
    font-weight: var(--font-weight-medium);
  }
  .error .next {
    margin: var(--space-stack-xs, 0.25em) 0 0;
    color: var(--color-text-muted);
    font-size: var(--font-size-small);
  }
  .folder {
    display: flex;
    max-width: 24rem;
    align-items: center;
    gap: var(--space-inline-sm);
    margin: 0 0 var(--space-stack-md);
    color: var(--color-text-muted);
    font-size: var(--font-size-small);
  }
  .folder span {
    white-space: nowrap;
  }
  .suggestions {
    list-style: none;
    margin: 0 0 var(--space-stack-md);
    padding: 0;
    display: grid;
    gap: var(--space-stack-xs, 0.25em);
    max-height: 50vh;
    overflow-y: auto;
    overscroll-behavior-y: none;
  }
  .suggestion {
    display: flex;
    align-items: center;
    gap: var(--space-inline-md);
    padding: var(--space-inset-sm) var(--space-inset-md);
    border-radius: var(--radius-control);
    background: var(--color-surface-raised);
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
