<script lang="ts">
  import { Tooltip } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { formatShortcut } from '../shortcuts';

  let {
    text,
    shortcut,
    side = 'top',
    children,
  }: {
    text: string;
    /** A ShortcutId; shown after the text as <kbd>. */
    shortcut?: string;
    side?: 'top' | 'right' | 'bottom' | 'left';
    /** The wrapped trigger content. */
    children: Snippet;
  } = $props();
</script>

<Tooltip.Provider delayDuration={400}>
  <Tooltip.Root>
    <Tooltip.Trigger>
      {#snippet child({ props })}
        <button {...props} type="button" class="tooltip-trigger">{@render children()}</button>
      {/snippet}
    </Tooltip.Trigger>
    <Tooltip.Portal>
      <Tooltip.Content {side} sideOffset={4}>
        {#snippet child({ props, wrapperProps })}
          <div {...wrapperProps}><div {...props} class="tooltip">{text}{#if shortcut} <kbd>{formatShortcut(shortcut)}</kbd>{/if}</div></div>
        {/snippet}
      </Tooltip.Content>
    </Tooltip.Portal>
  </Tooltip.Root>
</Tooltip.Provider>

<style>
  .tooltip-trigger {
    font: inherit;
    color: inherit;
  }
  .tooltip {
    /* bits-ui copies this onto the positioned wrapper. */
    z-index: var(--layer-popover);
    padding: var(--tooltip-padding-block) var(--tooltip-padding-inline);
    /* Like menus and toasts: without an edge it vanishes on a dialog in the dark theme. */
    border: 1px solid var(--color-border-default);
    border-radius: var(--radius-control);
    background: var(--color-surface-overlay);
    color: var(--color-text-default);
    font-size: var(--font-size-caption);
    box-shadow: var(--shadow-overlay);
  }
  .tooltip kbd {
    padding-inline: var(--space-inset-xs);
    border: 1px solid var(--color-border-default);
    border-radius: var(--radius-control);
    color: var(--color-text-muted);
    font: inherit;
  }
</style>
