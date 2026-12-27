<script lang="ts" generics="T">
  // The scrolling list of a Library Health tab. Virtualized, because an Archivist may have
  // hundreds of stale Feeds or duplicate groups. Unlike VirtualRows (Articles, one height), items
  // may differ in height, but each height is known up front, so nothing is measured.
  import type { Snippet } from 'svelte';

  let {
    items,
    label,
    height,
    key,
    row,
  }: {
    items: T[];
    label: string;
    /** An item's height in pixels, including any gap after it. */
    height: (item: T) => number;
    key: (item: T) => number;
    row: Snippet<[T]>;
  } = $props();

  const OVERSCAN_PX = 300;
  let scrollTop = $state(0);
  let viewHeight = $state(0);

  /** Where each item starts; one more entry for the end of the list. */
  const starts = $derived.by(() => {
    const out = [0];
    for (const item of items) out.push(out.at(-1)! + height(item));
    return out;
  });
  /** The last item that starts at or above `y`. */
  function indexAt(y: number) {
    let low = 0;
    let high = items.length;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle]! <= y) low = middle;
      else high = middle - 1;
    }
    return low;
  }
  const first = $derived(indexAt(scrollTop - OVERSCAN_PX));
  const last = $derived(Math.min(items.length, indexAt(scrollTop + viewHeight + OVERSCAN_PX) + 1));
</script>

<div
  class="list"
  role="list"
  aria-label={label}
  bind:clientHeight={viewHeight}
  onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)}
>
  <div class="spacer" style:height="{starts.at(-1)}px">
    {#each items.slice(first, last) as item, i (key(item))}
      <div
        class="item"
        role="listitem"
        aria-setsize={items.length}
        aria-posinset={first + i + 1}
        style:height="{height(item)}px"
        style:transform="translateY({starts[first + i]}px)"
      >
        {@render row(item)}
      </div>
    {/each}
  </div>
</div>

<style>
  /* The scrollbar's room is always reserved, so rows don't change width with the list's length. */
  .list {
    flex: 1;
    min-height: 0;
    overflow-y: scroll;
    overscroll-behavior-y: none;
  }
  .spacer {
    position: relative;
  }
  .item {
    position: absolute;
    inset-inline: 0;
  }
</style>
