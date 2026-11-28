<script lang="ts" module>
  /** One entry of a Menu or ContextMenu. */
  export interface MenuItem {
    label: string;
    onclick: () => void;
    danger?: boolean;
    disabled?: boolean;
    /** Renders a separator above this item (e.g. before a destructive action). */
    separatorBefore?: boolean;
    /** Renders a non-interactive heading above this item. */
    headingBefore?: string;
    /** Makes this a radio item (`menuitemradio`); consecutive radio items form one group. */
    checked?: boolean;
    /** A ShortcutId (or canonical key); shown right-aligned as <kbd>, muted. */
    shortcut?: string;
    /** A leading glyph. */
    icon?: IconName;
  }

  /** The trigger drawn as an ActionButton instead of the bare default. */
  export interface MenuAction {
    icon: IconName;
    label: string;
    ariaLabel?: string;
    variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
    priority?: 1 | 2 | 3;
    labelMode?: 'auto' | 'never';
    chevron?: boolean;
    shortcut?: string;
    tooltip?: string;
  }
</script>

<script lang="ts">
  import { DropdownMenu } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import type { IconName } from '../components/Icon.svelte';
  import ActionButton from './ActionButton.svelte';
  import { ariaKeyshortcuts, formatShortcut } from '../shortcuts';

  let {
    items,
    label,
    open = $bindable(false),
    align = 'start',
    action,
    overflowOnly = false,
    class: klass = '',
    children,
  }: {
    items: MenuItem[];
    /** Accessible name for the trigger; required when the trigger shows only an icon. */
    label?: string;
    open?: boolean;
    align?: 'start' | 'center' | 'end';
    /** Draws the trigger as an ActionButton (then `children` is not used). */
    action?: MenuAction;
    /** Marks the trigger `data-overflow-only`, so a bar can hide it until actions overflow. */
    overflowOnly?: boolean;
    class?: string;
    /** The trigger content (the default trigger only). */
    children?: Snippet;
  } = $props();

  /** Consecutive radio items share one RadioGroup, started again by a heading or separator. */
  const rows = $derived.by(() => {
    const out: { first: MenuItem; items: MenuItem[]; radio: boolean }[] = [];
    for (const item of items) {
      const radio = item.checked !== undefined;
      const last = out[out.length - 1];
      if (last && last.radio === radio && !item.headingBefore && !item.separatorBefore) {
        last.items.push(item);
      } else {
        out.push({ first: item, items: [item], radio });
      }
    }
    return out;
  });
</script>

{#snippet extras(item: MenuItem)}
  {#if item.shortcut}<kbd class="item-key" aria-hidden="true">{formatShortcut(item.shortcut)}</kbd>{/if}
{/snippet}

<DropdownMenu.Root bind:open>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      {#if action}
        <ActionButton
          {...props}
          {...action}
          data-overflow-only={overflowOnly ? '' : undefined}
          class="menu-trigger {klass}"
        />
      {:else}
        <button {...props} type="button" aria-label={label} title={label} class="menu-trigger {klass}" data-overflow-only={overflowOnly ? '' : undefined}>{@render children?.()}</button>
      {/if}
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Portal>
    <DropdownMenu.Content {align} sideOffset={4}>
      {#snippet child({ props, wrapperProps })}
        <!-- bits-ui positions the wrapper; without it the menu lands at the page's end. -->
        <div {...wrapperProps}>
        <div {...props} class="menu">
          {#each rows as row (row.first.label)}
            {#if row.first.separatorBefore}<div class="menu-separator" role="separator"></div>{/if}
            {#if row.first.headingBefore}<div class="menu-heading" aria-hidden="true">{row.first.headingBefore}</div>{/if}
            {#if row.radio}
              <DropdownMenu.RadioGroup value={row.items.find((i) => i.checked)?.label ?? ''}>
                {#snippet child({ props: groupProps })}
                  <div {...groupProps} aria-label={row.first.headingBefore}>
                    {#each row.items as item (item.label)}
                      <DropdownMenu.RadioItem
                        value={item.label}
                        disabled={item.disabled}
                        textValue={item.label}
                        onSelect={() => item.onclick()}
                      >
                        {#snippet child({ props: itemProps })}
                          <div {...itemProps} class="menu-item" aria-keyshortcuts={item.shortcut ? ariaKeyshortcuts(item.shortcut) : undefined}>
                            <!-- 1.4.1: the chosen item needs more than bold text to stand out. -->
                            <span class="radio-mark" aria-hidden="true">{#if item.checked}<Icon name="check" size={14} />{/if}</span>
                            {item.label}{@render extras(item)}
                          </div>
                        {/snippet}
                      </DropdownMenu.RadioItem>
                    {/each}
                  </div>
                {/snippet}
              </DropdownMenu.RadioGroup>
            {:else}
              {#each row.items as item (item.label)}
                <DropdownMenu.Item
                  disabled={item.disabled}
                  textValue={item.label}
                  onSelect={() => item.onclick()}
                >
                  {#snippet child({ props: itemProps })}
                    <div {...itemProps} class="menu-item" class:danger={item.danger} aria-keyshortcuts={item.shortcut ? ariaKeyshortcuts(item.shortcut) : undefined}>
                      {#if item.icon}<span class="item-icon" aria-hidden="true"><Icon name={item.icon} size={16} /></span>{/if}{item.label}{@render extras(item)}
                    </div>
                  {/snippet}
                </DropdownMenu.Item>
              {/each}
            {/if}
          {/each}
        </div>
        </div>
      {/snippet}
    </DropdownMenu.Content>
  </DropdownMenu.Portal>
</DropdownMenu.Root>

<style>
  .menu-trigger {
    font: inherit;
    color: inherit;
  }
  .menu {
    /* bits-ui copies this onto the positioned wrapper. */
    z-index: var(--layer-popover);
    min-width: var(--menu-min-width);
    padding: var(--menu-padding);
    border: 1px solid var(--color-border-default);
    border-radius: var(--radius-control);
    background: var(--color-surface-raised);
    box-shadow: var(--shadow-overlay);
  }
  .menu-item {
    display: flex;
    align-items: center;
    height: var(--menu-item-height);
    padding-inline: var(--space-inset-md);
    border-radius: var(--radius-control);
    color: var(--color-text-default);
    cursor: pointer;
    outline: none;
  }
  .menu-item[data-highlighted] {
    background: var(--color-surface-hover);
  }
  .menu-item[aria-checked='true'] {
    font-weight: var(--font-weight-strong);
  }
  .item-icon {
    display: inline-flex;
    flex: none;
    margin-inline-end: var(--space-inline-sm);
  }
  .item-key {
    margin-inline-start: auto;
    padding-inline-start: var(--space-inset-lg);
    color: var(--color-text-muted);
    font: inherit;
    font-size: var(--font-size-caption);
  }
  .radio-mark {
    display: inline-flex;
    flex: none;
    width: 14px;
    margin-inline-end: var(--space-inline-sm);
    color: var(--color-text-accent);
  }
  .menu-item.danger {
    color: var(--color-status-warning-text);
  }
  .menu-separator {
    margin: var(--space-inset-xs) 0;
    border-top: 1px solid var(--color-border-subtle);
  }
  .menu-heading {
    padding: var(--space-inset-sm) var(--space-inset-md) 0;
    color: var(--color-text-muted);
    font-size: var(--font-size-caption);
  }
</style>
