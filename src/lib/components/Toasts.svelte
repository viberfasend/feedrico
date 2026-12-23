<script lang="ts">
  import { app } from '../state.svelte';
  import Toast from '../ui/Toast.svelte';
</script>

<div class="toasts" role="status" aria-live="polite">
  {#each app.toasts as toast (toast.id)}
    <Toast
      message={toast.message}
      action={toast.action}
      onDismiss={() => app.dismiss(toast.id)}
      onHold={() => app.holdToast(toast.id)}
      onRelease={() => app.releaseToast(toast.id)}
    />
  {/each}
</div>

<style>
  .toasts {
    position: fixed;
    inset-block-end: var(--space-inset-xl);
    inset-inline-start: 50%;
    translate: -50% 0;
    /* Placed at 50%, the box would only get the right half of the window: long messages wrapped
       early. Each toast is as wide as its own message. */
    width: max-content;
    max-width: min(var(--dialog-width), calc(100vw - 2rem));
    display: grid;
    justify-items: center;
    gap: var(--space-stack-sm);
    z-index: var(--layer-toast);
  }
</style>
