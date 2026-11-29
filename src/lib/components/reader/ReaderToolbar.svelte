<script lang="ts">
  // The Article's action bar: stays at the top while the Article scrolls, packed at the left of
  // the reading column (same measure and padding as the <article>) so the actions sit beside
  // the text they act on, labelled where there is room. Priority-3 actions (Save to Ferrico,
  // the Assistant) move into a More menu when the pane is too narrow for them.
  import { hostOf } from '../../format';
  import { app } from '../../state.svelte';
  import { assist } from '../../assistant-state.svelte';
  import ActionBar from '../../ui/ActionBar.svelte';
  import ActionButton from '../../ui/ActionButton.svelte';
  import Menu from '../../ui/Menu.svelte';
  import type { MenuItem } from '../../ui/Menu.svelte';
  import type { ArticleDetail } from '../../api';

  let { article, title, scrolled }: { article: ArticleDetail; title: string; scrolled: boolean } = $props();

  const index = $derived(app.selectedIndex ?? 0);
  const host = $derived(article.url ? hostOf(article.url) || 'the web' : '');
  const assistantOn = $derived(assist.setup?.disclosureAccepted === true);

  // The entries that apply right now (an entry can need a text selection, for example), and the
  // selection captured while the menu opens, before focus moves into it.
  const items = $derived<MenuItem[]>(
    assist.readerEntries
      .filter((e) => !e.when || e.when())
      .map((e) => ({ label: e.menuLabel, shortcut: e.shortcut, onclick: () => assist.start(e) })),
  );
  // The More menu lists what the bar drops when it is narrow, with the keys.
  const moreItems = $derived<MenuItem[]>([
    ...(article.url ? [{ label: 'Save to Ferrico', icon: 'send' as const, shortcut: 'save', disabled: app.savingToFerrico, onclick: () => void app.saveToFerrico() }] : []),
    ...(assistantOn ? items.map((item, i) => ({ ...item, headingBefore: i === 0 ? 'Assistant' : undefined })) : []),
  ]);
  let column = $state<HTMLElement>();
  let moreOpen = $state(false);
  $effect(() => {
    if (!assist.menuOpen) return;
    assist.captureSelection();
    // `i` opens the Assistant menu; in a narrow bar its trigger is hidden, so open More instead,
    // which lists the same entries. Otherwise the menu would anchor to an invisible button.
    const trigger = column?.querySelector('.assistant-trigger');
    if (trigger && getComputedStyle(trigger).display === 'none') {
      assist.menuOpen = false;
      moreOpen = true;
    }
  });
</script>

<ActionBar label="Article actions" inset={false} class="toolbar {scrolled ? 'scrolled' : ''}">
  <div class="column" bind:this={column}>
    {#if app.isGrid}
      <ActionButton label="Close" ariaLabel="Close reader" icon="close" labelMode="never" shortcut="close" onclick={() => app.closeReader()} />
    {/if}
    <ActionButton label="Previous" ariaLabel="Previous Article" icon="up" labelMode="never" shortcut="previous" disabled={index <= 0} onclick={() => void app.move(-1)} />
    <ActionButton label="Next" ariaLabel="Next Article" icon="down" labelMode="never" shortcut="next" disabled={index >= app.total - 1} onclick={() => void app.move(1)} />

    <span class="gap" aria-hidden="true"></span>
    <ActionButton
      label="Star"
      variant="secondary"
      icon="star"
      shortcut="star"
      tooltip={article.isStarred ? 'Unstar' : 'Star'}
      pressed={article.isStarred}
      onclick={() => void app.toggleStar()}
    />
    <ActionButton
      label="Unread"
      variant="secondary"
      icon="circle"
      shortcut="read"
      tooltip={article.isRead ? 'Mark unread' : 'Mark read'}
      pressed={!article.isRead}
      onclick={() => void app.toggleRead()}
    />
    {#if article.url}
      <ActionButton label="Open" ariaLabel={`Open on ${host}`} variant="secondary" icon="external" shortcut="open" onclick={() => app.openInBrowser()} />
      <ActionButton
        label="Ferrico"
        ariaLabel="Save to Ferrico"
        icon="send"
        priority={3}
        shortcut="save"
        disabled={app.savingToFerrico}
        onclick={() => void app.saveToFerrico()}
      />
    {/if}

    {#if assistantOn}
      <span class="gap" aria-hidden="true"></span>
      <Menu
        label="Assistant"
        class="assistant-trigger"
        bind:open={assist.menuOpen}
        items={items}
        action={{ icon: 'sparkles', label: 'Assistant', variant: 'quiet', priority: 3, chevron: true }}
      />
    {/if}
    {#if moreItems.length > 0}
      <Menu
        label="More Article actions"
        overflowOnly
        bind:open={moreOpen}
        items={moreItems}
        action={{ icon: 'more', label: 'More', ariaLabel: 'More Article actions', labelMode: 'never' }}
      />
    {/if}

    <!-- Once the heading scrolls away, the bar says which Article this is, if there is room. -->
    <p class="title" aria-hidden="true" title={title}>{title}</p>
  </div>
</ActionBar>

<style>
  /* The bar spans the pane; .column is the reading column (same rules as the <article>). */
  :global(div.toolbar.action-bar) {
    position: sticky;
    inset-block-start: 0;
    z-index: var(--layer-sticky);
    display: block;
    padding-block: var(--action-bar-padding-block);
    background: var(--color-surface-raised);
    border-block-end: 1px solid transparent;
    transition: border-color var(--motion-duration-fast) var(--motion-easing-standard);
  }
  :global(div.toolbar.action-bar.scrolled) {
    border-block-end-color: var(--color-border-subtle);
  }
  .column {
    display: flex;
    align-items: center;
    gap: var(--action-gap);
    max-width: var(--reader-measure);
    margin-inline: auto;
    padding-inline: clamp(var(--space-inset-md), 6cqi, var(--reader-padding-inline));
    box-sizing: content-box;
  }
  .gap {
    flex: none;
    inline-size: var(--action-gap);
  }
  .title {
    flex: 1 1 0;
    min-inline-size: 0;
    margin: 0;
    margin-inline-start: var(--action-gap);
    overflow: hidden;
    color: var(--color-text-default);
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    text-overflow: ellipsis;
    white-space: nowrap;
    opacity: 0;
    transition: opacity var(--motion-duration-fast) var(--motion-easing-standard);
  }
  :global(.toolbar.scrolled) .title {
    opacity: 1;
  }
  .column :global([data-overflow-only]) {
    display: none;
  }

  /* Width stages, in em of the bar unit so one set holds in every density (design B 4.3):
     all labels, then Priority 1 labels, then icons only, then Priority 3 moves into More. */
  /* The title needs room beyond the actions: it shows only in a wide pane. */
  @container action-bar (width < 45em) {
    .title {
      display: none;
    }
  }
  @container action-bar (width < 39em) {
    .column :global(.action[data-priority='2'] .action-label),
    .column :global(.action[data-priority='3'] .action-label) {
      display: none;
    }
  }
  @container action-bar (width < 31em) {
    .column :global(.action-label) {
      display: none;
    }
    /* A menu trigger keeps its chevron, so it is wider than a square: it keeps its padding. */
    .column :global(.action:not([data-label-mode='never']):not(:has(.action-chevron))) {
      padding-inline: 0;
      inline-size: var(--action-size);
    }
  }
  @container action-bar (width < 23em) {
    .column :global(.action[data-priority='3']) {
      display: none;
    }
    .column :global([data-overflow-only]) {
      display: inline-flex;
    }
  }
</style>
