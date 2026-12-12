<script lang="ts">
  // Suggest Feeds (#152): the other Feeds a followed Feed's site offers. Opens at once with a
  // progress line, then lists what was found with Follow and Dismiss per Feed, a Folder to follow
  // into, and Dismiss all. Errors and empty results are said in plain words.
  import { feedSuggestions } from '../feed-suggestions.svelte';
  import { app } from '../state.svelte';
  import Button from '../ui/Button.svelte';
  import Dialog from '../ui/Dialog.svelte';
  import Select from '../ui/Select.svelte';

  const s = feedSuggestions;
  const place = $derived(s.source?.place ?? '');
  const title = $derived(s.source ? `Suggest Feeds for ${s.source.title}` : 'Suggest Feeds');
  const folderOptions = $derived([
    { value: '', label: 'No Folder' },
    ...(app.sidebar?.folders ?? []).map((f) => ({ value: String(f.id), label: f.name })),
  ]);
  const anyNew = $derived(s.suggestions.some((x) => x.state === 'new'));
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
      <p class="progress" aria-busy="true">Looking for Feeds on {place}…</p>
    {:else if s.phase === 'error'}
      <div class="error">
        <p class="what">Couldn’t look for Feeds on {place}.</p>
        <p class="next">{s.error}</p>
      </div>
    {:else if s.suggestions.length === 0}
      <p class="intro">No new Feeds found on {place}. Feeds you already follow aren’t listed.</p>
    {:else}
      <p class="intro">
        {s.suggestions.length === 1 ? 'A Feed' : `${s.suggestions.length} Feeds`} on {place} you don’t follow
        yet.
      </p>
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
        <p class="intro">Nothing left to follow from {place}.</p>
      {/if}
    {/if}

    <div class="dialog-actions">
      {#if anyNew}
        <Button variant="ghost" onclick={() => s.dismissAll()}>Dismiss all</Button>
      {/if}
      <Button onclick={() => s.close()}>{s.running ? 'Cancel' : 'Close'}</Button>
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
  .url {
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
  .actions {
    display: flex;
    gap: var(--space-inline-sm);
    flex-shrink: 0;
  }
  .dialog-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-inline-sm);
  }
</style>
