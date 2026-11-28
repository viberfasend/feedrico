<script lang="ts">
  import type { Snippet } from 'svelte';

  let {
    label,
    inset = true,
    class: klass = '',
    children,
  }: {
    /** aria-label of the toolbar. */
    label: string;
    /** Bar padding from the action.bar tokens; false when the parent pads (e.g. the list header). */
    inset?: boolean;
    class?: string;
    children: Snippet;
  } = $props();
</script>

<!-- A named size container. Its font-size is the bar unit (half an action), so the `em`
     breakpoints of a region's container queries hold in every density. -->
<div role="toolbar" aria-label={label} class="action-bar {klass}" class:inset>
  {@render children()}
</div>

<style>
  .action-bar {
    container: action-bar / inline-size;
    display: flex;
    align-items: center;
    gap: var(--action-gap);
    font-size: var(--action-bar-unit);
  }
  .action-bar.inset {
    padding: var(--action-bar-padding-block) var(--action-bar-padding-inline);
  }
  /* The unit is only for queries: children read at normal text sizes. */
  .action-bar > :global(*) {
    font-size: var(--font-size-body);
  }
</style>
