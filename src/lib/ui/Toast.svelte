<script lang="ts">
  let {
    message,
    action,
    onDismiss,
    onHold,
    onRelease,
  }: {
    message: string;
    action?: { label: string; run: () => void };
    onDismiss?: () => void;
    /** Hover or focus began: the owner should stop the dismiss timer. */
    onHold?: () => void;
    /** Hover and focus both ended: the owner may restart the dismiss timer. */
    onRelease?: () => void;
  } = $props();

  let hovered = false;
  let focused = false;
  function update() {
    if (hovered || focused) onHold?.();
    else onRelease?.();
  }
</script>

<!-- The timer waits while the toast is hovered or focused, so the action can be reached. -->
<div
  class="toast"
  role="presentation"
  onmouseenter={() => ((hovered = true), update())}
  onmouseleave={() => ((hovered = false), update())}
  onfocusin={() => ((focused = true), update())}
  onfocusout={() => ((focused = false), update())}
>
  <span>{message}</span>
  {#if action}
    {@const a = action}
    <button type="button" onclick={() => { a.run(); onDismiss?.(); }}>{a.label}</button>
  {/if}
</div>

<style>
  .toast {
    display: flex;
    align-items: center;
    gap: var(--space-inline-lg);
    padding: var(--toast-padding-block) var(--toast-padding-inline);
    border: 1px solid var(--color-border-default);
    border-radius: var(--radius-card);
    background: var(--color-surface-overlay);
    overflow-wrap: anywhere;
    box-shadow: var(--shadow-overlay);
    animation: rise var(--motion-duration-base) var(--motion-easing-enter);
  }
  button {
    flex: none;
    min-block-size: 32px;
    padding-inline: 12px;
    border: 0;
    border-radius: var(--radius-control);
    background: var(--color-accent-subtle);
    color: var(--color-text-accent);
    font: inherit;
    font-weight: var(--font-weight-strong);
    cursor: pointer;
  }
  button:hover {
    background: var(--color-surface-hover);
  }
  @keyframes rise {
    from {
      opacity: 0;
      translate: 0 8px;
    }
  }
</style>
