<script lang="ts">
  import { Dialog } from 'bits-ui';
  import type { Snippet } from 'svelte';

  let {
    open = $bindable(false),
    onOpenChange,
    title,
    class: klass = '',
    children,
  }: {
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    title: string;
    class?: string;
    children: Snippet;
  } = $props();

  $effect(() => {
    onOpenChange?.(open);
  });

  // Focus returns to whatever had it when the dialog opened (via bits' close hook).
  let previousFocus: HTMLElement | null = null;
  $effect(() => {
    if (open) previousFocus = document.activeElement as HTMLElement | null;
  });

  function onCloseAutoFocus(event: Event) {
    event.preventDefault();
    previousFocus?.focus({ preventScroll: true });
    previousFocus = null;
  }

  // Keys pressed in a dialog are the dialog's. The shell listens on the window for reading
  // shortcuts: Enter there kept buttons from being pressed, and `m` or `j` acted on the Article
  // behind the dialog. Shortcuts with Ctrl or ⌘ are app-wide and still go through, and so does
  // Escape: bits closes the dialog from a listener on the document as well.
  let content = $state<HTMLDivElement>();
  function keepKeys(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.key === 'Escape') return;
    if (event.target instanceof Node && content?.contains(event.target)) event.stopPropagation();
  }
</script>

<svelte:document onkeydown={keepKeys} />

<Dialog.Root bind:open>
  <Dialog.Portal>
    <Dialog.Overlay>
      {#snippet child({ props })}
        <div {...props} class="scrim"></div>
      {/snippet}
    </Dialog.Overlay>
    <Dialog.Content {onCloseAutoFocus}>
      {#snippet child({ props })}
        <div {...props} class="dialog {klass}" bind:this={content}>
          <Dialog.Title>
            {#snippet child({ props: titleProps })}
              <h2 {...titleProps} class="dialog-title">{title}</h2>
            {/snippet}
          </Dialog.Title>
          {@render children()}
        </div>
      {/snippet}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: var(--layer-scrim);
    background: color-mix(in srgb, black 40%, transparent);
  }
  .dialog {
    position: fixed;
    z-index: var(--layer-dialog);
    inset: 0;
    margin: auto;
    width: min(var(--dialog-width), calc(100vw - 2rem));
    height: fit-content;
    max-height: calc(100vh - 2rem);
    overflow-y: auto;
    overscroll-behavior-y: none;
    padding: var(--dialog-padding);
    border: 1px solid var(--color-border-default);
    border-radius: var(--radius-control);
    background: var(--color-surface-raised);
    box-shadow: var(--shadow-overlay);
    outline: none;
  }
  .dialog-title {
    margin: 0 0 var(--space-stack-md);
    font-family: var(--font-family-reading);
    font-size: var(--font-size-title-md);
    font-weight: var(--font-weight-heading);
  }
</style>
