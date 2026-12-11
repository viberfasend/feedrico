<script lang="ts">
  // Feed suggestions (#152): same-site discovery and Assistant suggestions.
  // Shows discovered feeds from a Feed's site URL, with Follow and Dismiss actions.
  // Assistant phase shows candidates that were verified before being offered.
  import { assist, describeError } from '../assistant-state.svelte';
  import { feedSuggestions } from '../feed-suggestions.svelte';
  import Button from '../ui/Button.svelte';
  import Dialog from '../ui/Dialog.svelte';

  const s = feedSuggestions;
  const error = $derived(s.error && assist.setup ? describeError(s.error as any, assist.setup.kind) : null);
  const title = $derived(s.scope ? `Suggest Feeds for ${s.scope.title}` : 'Suggest Feeds');
</script>

{#if s.open}
  <Dialog
    open={true}
    onOpenChange={(o) => {
      if (!o) s.close();
    }}
    title={title}
    class="feed-suggestions-dialog"
  >
    <div class="sr-only" role="status" aria-live="polite">{s.announcement}</div>
    
    {#if s.running}
      <p class="progress" aria-busy="true">
        {s.busy ? s.announcement : ''}
      </p>
    {:else if error}
      <div class="error">
        <p class="what">{error.what}</p>
        <p class="next">{error.next}</p>
      </div>
    {/if}

    {#if s.suggestions.length > 0}
      <ul class="suggestions">
        {#each s.suggestions as suggestion (suggestion.url)}
          {#if !suggestion.dismissed}
            <li>
              <div class="suggestion">
                <div class="info">
                  <strong class="suggestion-title" title={suggestion.title}>{suggestion.title}</strong>
                  <span class="url" title={suggestion.url}>{suggestion.url}</span>
                </div>
                <div class="actions">
                  <Button
                    variant="ghost"
                    onclick={() => void s.follow(suggestion, null)}
                  >
                    Follow
                  </Button>
                  <Button
                    variant="ghost"
                    onclick={() => s.dismiss(suggestion.url)}
                  >
                    Dismiss
                  </Button>
                </div>
              </div>
            </li>
          {/if}
        {/each}
      </ul>
    {:else if !s.running}
      <p class="empty">No suggestions found for this Feed.</p>
    {/if}

    <div class="dialog-actions">
      {#if s.running}
        <Button onclick={() => s.stop()}>Stop</Button>
      {/if}
      <Button onclick={() => s.close()}>{s.running ? 'Cancel' : 'Close'}</Button>
    </div>
  </Dialog>
{/if}

<style>
  .progress {
    margin: 0 0 var(--space-stack-sm);
    color: var(--color-text-muted);
    font-size: var(--font-size-small);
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
  
  .suggestions {
    list-style: none;
    margin: 0 0 var(--space-stack-md);
    padding: 0;
    display: grid;
    gap: 1px;
    max-height: 50vh;
    overflow-y: auto;
    overscroll-behavior-y: none;
  }
  
  .suggestion {
    display: flex;
    align-items: center;
    gap: var(--space-inline-md);
    min-height: var(--menu-item-height, 32px);
    padding: var(--space-inset-sm) var(--space-inset-md);
    border-radius: var(--radius-control);
    background: var(--color-surface-raised);
  }
  
  .suggestion:hover {
    background: var(--color-surface-hover);
  }
  
  .info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  
  .suggestion-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--color-text-default);
    font-size: var(--font-size-small);
  }
  
  .url {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
  
  .actions {
    display: flex;
    gap: var(--space-inline-sm);
    flex-shrink: 0;
  }
  
  .empty {
    margin: 0 0 var(--space-stack-md);
    color: var(--color-text-muted);
  }
  
  .dialog-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-inline-sm);
  }
</style>
