<script lang="ts">
  import { articleOptionLabel } from '../../aria';
  import { shortDate } from '../../format';
  import { assist } from '../../assistant-state.svelte';
  import { app } from '../../state.svelte';
  import { tokens } from '../../tokens/runtime.svelte';
  import FeedIcon from '../FeedIcon.svelte';
  import Icon from '../Icon.svelte';
  import VirtualRows from '../VirtualRows.svelte';

  let { label }: { label: string } = $props();
  const rowHeight = $derived(tokens.px('--article-list-row-height') || 101);
</script>

<VirtualRows {rowHeight} {label}>
  {#snippet row(index)}
    {@const article = app.rowAt(index)}
    {@const pick = article ? assist.pickFor(article.id) : null}
    <div
      class="row"
      class:unread={article && !article.isRead}
      class:selected={app.selectedIndex === index}
      role="option"
      aria-selected={app.selectedIndex === index}
      aria-setsize={app.total}
      aria-posinset={index + 1}
      aria-label={article ? articleOptionLabel(article) : undefined}
      tabindex="-1"
      onclick={() => app.selectIndex(index)}
      onkeydown={(e) => e.key === 'Enter' && app.selectIndex(index)}
    >
      {#if article}
        <div class="meta">
          <span class="dot" aria-hidden="true"></span>
          <FeedIcon feedId={article.feedId} title={article.feedTitle} favicon={article.favicon} />
          <span class="feed" title={article.feedTitle}>{article.feedTitle}</span>
          {#if article.isStarred}<span class="star"><Icon name="star" size={12} filled label="Starred" /></span>{/if}
          {#if pick}<span class="pick" title={pick.reason}>Pick</span>{/if}
          <time>{shortDate(article.articleDate)}</time>
        </div>
        <div class="title" title={article.title}>{article.title}</div>
        <div class="excerpt" title={article.excerpt}><div class="lines">{article.excerpt}</div></div>
      {:else}
        <div class="skeleton"></div>
      {/if}
    </div>
  {/snippet}
</VirtualRows>

<style>
  .row {
    height: 100%;
    padding: var(--article-list-row-padding-block) var(--article-list-row-padding-inline);
    display: grid;
    grid-template-rows: auto auto 1fr;
    /* A one-line title stays right under its meta line; the spare height goes below it. */
    align-content: start;
    gap: var(--space-stack-2xs);
    overflow: hidden;
    cursor: pointer;
  }
  .row:hover {
    background: var(--color-surface-hover);
  }
  .row.selected {
    background: var(--color-surface-selected);
    /* 1.4.11: the selected state needs a 3:1 indicator, not just a background change. */
    box-shadow: inset 3px 0 0 var(--color-border-focus);
  }
  .meta {
    display: flex;
    align-items: center;
    gap: var(--space-inline-xs);
    min-width: 0;
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
  /* The dot hangs in the row's padding, so the Feed icon, title and excerpt share one left edge
     whether the Article is Read or not. */
  .dot {
    flex: none;
    width: 6px;
    height: 6px;
    margin-inline-start: calc(-6px - var(--space-inline-xs));
    border-radius: var(--radius-pill);
  }
  .unread .dot {
    background: var(--color-unread-indicator);
  }
  .feed {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .star {
    display: inline-flex;
    color: var(--color-text-accent);
  }
  /* A pick of the session's last picks run (#121); the reason is its tooltip. */
  .pick {
    flex: none;
    padding-inline: var(--space-inset-xs);
    border-radius: var(--radius-pill);
    background: var(--color-accent-subtle);
    color: var(--color-text-accent);
    font-size: var(--font-size-caption);
  }
  time {
    flex: none;
    font-variant-numeric: tabular-nums;
  }
  /* The row height is fixed (VirtualRows needs it). The title takes up to two lines; the excerpt
     gets the remaining 1fr: two lines when the title is short, one when it is long. */
  .title {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
    color: var(--color-text-muted);
    font-weight: var(--font-weight-medium);
  }
  .unread .title {
    color: var(--color-text-default);
    font-weight: var(--font-weight-strong);
  }
  /* The excerpt is a size container for its text, so the text knows how many lines fit. */
  .excerpt {
    container: excerpt / size;
    min-height: 0;
    color: var(--color-text-muted);
    font-size: var(--font-size-small);
  }
  .lines {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    /* Whole lines only: never the tops of the next one. */
    max-height: round(down, 100cqh, 1lh);
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  @container excerpt (height < 2lh) {
    .lines {
      -webkit-line-clamp: 1;
      line-clamp: 1;
    }
  }
  :global([data-density='compact']) .excerpt {
    display: none;
  }
  :global([data-density='compact']) .row {
    grid-template-rows: auto auto;
  }
  .skeleton {
    grid-row: 1 / -1;
    margin-block: var(--space-stack-xs);
    border-radius: var(--radius-control);
    background: var(--color-surface-hover);
  }
</style>
