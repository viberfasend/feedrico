<script lang="ts">
  import { tick } from 'svelte';
  import { api, type Discovery, type FeedCandidate } from '../api';
  import { app, errorMessage } from '../state.svelte';
  import Button from '../ui/Button.svelte';
  import Dialog from '../ui/Dialog.svelte';
  import Input from '../ui/Input.svelte';
  import Select from '../ui/Select.svelte';

  let input = $state('');
  let folderId = $state<number | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let choices = $state<FeedCandidate[] | null>(null);
  let form = $state<HTMLFormElement>();

  const folderOptions = $derived([
    { value: '', label: 'No Folder (top level)' },
    ...(app.sidebar?.folders ?? []).map((f) => ({ value: String(f.id), label: f.name })),
  ]);

  function close() {
    app.addFeedOpen = false;
  }

  // The address field gets focus when the dialog opens (after the dialog's own focus).
  $effect(() => {
    if (app.addFeedOpen) {
      const t = setTimeout(() => document.getElementById('add-feed-url')?.focus(), 0);
      return () => clearTimeout(t);
    }
  });

  async function subscribe(url: string, title: string, siteUrl: string | null) {
    if (await app.addFeed(url, title, siteUrl, folderId)) close();
  }

  /** One pick, one add: the other choices wait until this one is through. */
  async function pick(choice: FeedCandidate) {
    if (busy) return;
    busy = true;
    try {
      await subscribe(choice.url, choice.title ?? choice.url, null);
    } finally {
      busy = false;
    }
  }

  /** The answer belonged to the old address. */
  function onAddressInput() {
    error = null;
    choices = null;
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !input.trim()) return;
    busy = true;
    error = null;
    choices = null;
    try {
      const found: Discovery = await api.discoverFeed(input);
      if (found.kind === 'found') await subscribe(found.url, found.title, found.siteUrl);
      else choices = found.candidates;
    } catch (e) {
      error = errorMessage(e);
    } finally {
      busy = false;
    }
    // On to what comes next: pick a Feed, or correct the address.
    await tick();
    if (choices) form?.querySelector<HTMLButtonElement>('.choice')?.focus();
    else if (error) document.getElementById('add-feed-url')?.focus();
  }
</script>

<Dialog bind:open={app.addFeedOpen} title="Add Feed" class="add-feed-dialog">
  <form onsubmit={submit} bind:this={form}>
    <label for="add-feed-url">Feed or website address</label>
    <Input
      bind:value={input}
      id="add-feed-url"
      type="text"
      inputmode="url"
      autocomplete="off"
      spellcheck={false}
      oninput={onAddressInput}
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={error ? 'add-feed-error' : undefined}
      placeholder="example.com or https://example.com/feed.xml"
    />
    {#if error}<p class="error" id="add-feed-error" role="alert">{error}</p>{/if}
    <label for="add-feed-folder">Folder</label>
    <Select
      id="add-feed-folder"
      label="Folder"
      value={folderId === null ? '' : String(folderId)}
      options={folderOptions}
      onchange={(v) => (folderId = v === '' ? null : Number(v))}
    />

    {#if choices}
      <p class="caption" id="add-feed-choices">{choices.length} Feeds found. Pick one:</p>
      <div class="choices" role="group" aria-labelledby="add-feed-choices">
        {#each choices as choice (choice.url)}
          <button type="button" class="choice" disabled={busy} onclick={() => void pick(choice)}>
            {#if choice.title}<strong>{choice.title}</strong>{/if}
            <span title={choice.url}>{choice.url}</span>
          </button>
        {/each}
      </div>
    {/if}

    <div class="actions">
      <Button type="button" onclick={close}>Cancel</Button>
      <Button variant="primary" type="submit" disabled={busy || choices !== null || !input.trim()}>
        {busy && !choices ? 'Looking…' : 'Add'}
      </Button>
    </div>
  </form>
</Dialog>

<style>
  /* Hangs from a fixed top edge: an error or a list of Feeds only moves the lower edge, never the
     address field. The list scrolls on its own, so Cancel stays in view. */
  :global(div.dialog.add-feed-dialog) {
    inset-block: 10vh auto;
    margin-block: 0;
    max-height: 80vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  form {
    display: flex;
    flex-direction: column;
    min-height: 0;
    gap: var(--space-stack-sm);
  }
  /* Only the list gives way in a low window, not the fields. */
  form > :global(*) {
    flex: none;
  }
  label,
  .caption {
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
  .error {
    margin: 0;
    color: var(--color-status-danger-text);
    font-size: var(--font-size-small);
  }
  form > .choices {
    flex: 0 1 auto;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: var(--space-stack-xs);
    /* Room for the focus ring, which the scrolling box would clip. */
    margin-inline: calc(var(--space-inset-xs) * -1);
    padding: var(--space-inset-xs);
    overflow-y: auto;
    overscroll-behavior-y: none;
  }
  .choice {
    display: grid;
    gap: 2px;
    height: auto;
    padding: var(--space-inset-sm) var(--space-inset-md);
    border: 1px solid var(--color-border-default);
    border-radius: var(--radius-control);
    background: var(--color-surface-raised);
    color: var(--color-text-default);
    text-align: start;
    cursor: pointer;
    transition: background-color var(--motion-duration-fast) var(--motion-easing-standard);
  }
  .choice:hover:not(:disabled) {
    background: var(--color-surface-hover);
  }
  .choice:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .choice strong {
    font-weight: var(--font-weight-medium);
    overflow-wrap: anywhere;
  }
  .choice span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-inline-sm);
    margin-block-start: var(--space-stack-sm);
  }
</style>
