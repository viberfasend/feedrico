<script lang="ts">
  import { Tooltip, mergeProps } from 'bits-ui';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import Icon from '../components/Icon.svelte';
  import type { IconName } from '../components/Icon.svelte';
  import { ariaKeyshortcuts, formatShortcut } from '../shortcuts';

  type Props = Omit<HTMLButtonAttributes, 'class' | 'onclick' | 'aria-label'> & {
    /** Visible label: short, ideally one word ("Star", "Unread", "Open"). */
    label: string;
    /** Fuller accessible name. Must START with `label` (WCAG 2.5.3 Label in Name). */
    ariaLabel?: string;
    icon: IconName;
    variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
    /** Defined = a toggle: aria-pressed, pressed colours and a filled glyph. */
    pressed?: boolean;
    /** Rendered as aria-disabled: stays focusable and keeps its tooltip; clicks are ignored. */
    disabled?: boolean;
    /** A ShortcutId (or canonical key); shown as <kbd> in the tooltip and in aria-keyshortcuts. */
    shortcut?: string;
    /** Tooltip text; defaults to ariaLabel, then label. */
    tooltip?: string;
    /** `auto`: the Button labels setting, bar width and priority decide. `never`: icon only. */
    labelMode?: 'auto' | 'never';
    /** 1 keeps its label longest and never overflows; 3 drops it first and overflows first. */
    priority?: 1 | 2 | 3;
    /** Menu triggers: a small "down" glyph after the label. */
    chevron?: boolean;
    /** Draws the glyph filled without making it a toggle. */
    filled?: boolean;
    onclick?: (event: MouseEvent) => void;
    class?: string;
  };

  let {
    label,
    ariaLabel,
    icon,
    variant = 'quiet',
    pressed,
    disabled = false,
    shortcut,
    tooltip,
    labelMode = 'auto',
    priority = 1,
    chevron = false,
    filled = false,
    onclick,
    class: klass = '',
    ...rest
  }: Props = $props();

  // Merged with the trigger props (a Menu's, the Tooltip's) so none of their handlers is lost.
  function handleClick(event: MouseEvent) {
    if (disabled) {
      event.preventDefault();
      return;
    }
    onclick?.(event);
  }

  const key = $derived(shortcut ? formatShortcut(shortcut) : undefined);
</script>

<Tooltip.Provider delayDuration={400}>
  <Tooltip.Root>
    <Tooltip.Trigger>
      {#snippet child({ props })}
        <button
          {...mergeProps(props, rest, { onclick: handleClick })}
          type="button"
          class="action variant-{variant} {klass}"
          class:pressed={pressed === true}
          data-priority={priority}
          data-label-mode={labelMode}
          aria-label={ariaLabel ?? label}
          aria-pressed={pressed}
          aria-disabled={disabled || undefined}
          aria-keyshortcuts={shortcut ? ariaKeyshortcuts(shortcut) : undefined}
        >
          <Icon name={icon} size={20} filled={filled || pressed === true} />
          {#if labelMode !== 'never'}<span class="action-label">{label}</span>{/if}
          {#if chevron}<span class="action-chevron"><Icon name="down" size={12} /></span>{/if}
        </button>
      {/snippet}
    </Tooltip.Trigger>
    <Tooltip.Portal>
      <Tooltip.Content sideOffset={4}>
        {#snippet child({ props, wrapperProps })}
          <div {...wrapperProps}>
            <div {...props} class="tooltip">{tooltip ?? ariaLabel ?? label}{#if key} <kbd>{key}</kbd>{/if}</div>
          </div>
        {/snippet}
      </Tooltip.Content>
    </Tooltip.Portal>
  </Tooltip.Root>
</Tooltip.Provider>

<style>
  .action {
    display: inline-flex;
    /* Never squeezed below its content: a bar drops labels by its width stages instead. Without
       this, min-inline-size (which replaces the auto minimum) let a flex bar eat the padding and
       push the label into the next button. */
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    gap: var(--action-inner-gap);
    min-inline-size: var(--action-size);
    block-size: var(--action-size);
    /* The 1px border counts toward the box, so a label-less button is exactly action-size. */
    padding-inline: calc(var(--action-padding-inline) - 1px);
    border: 1px solid transparent; /* a visible ButtonBorder in forced-colors mode */
    border-radius: var(--action-radius);
    background: none;
    color: var(--color-action-quiet-text);
    font: inherit;
    font-size: var(--action-label-size);
    font-weight: var(--action-label-weight);
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color var(--motion-duration-fast) var(--motion-easing-standard),
      color var(--motion-duration-fast) var(--motion-easing-standard);
  }
  .action :global(svg) {
    inline-size: var(--action-glyph);
    block-size: var(--action-glyph);
    stroke-width: var(--action-icon-stroke);
    flex: none;
  }
  .action .action-chevron {
    display: inline-flex;
  }
  .action .action-chevron :global(svg) {
    inline-size: 12px;
    block-size: 12px;
  }
  .action-label {
    padding-inline-end: var(--action-label-end);
  }
  /* The Button labels setting, set on any ancestor (the document root). */
  :global([data-button-labels='hide']) .action-label {
    display: none;
  }
  /* With the label gone the button is square again. */
  .action[data-label-mode='never'] {
    padding-inline: 0;
    inline-size: var(--action-size);
  }

  /* quiet */
  .action:hover:not([aria-disabled='true']) {
    background: var(--color-surface-hover);
    color: var(--color-text-default);
  }
  /* secondary */
  .variant-secondary {
    background: var(--color-action-secondary-surface);
    color: var(--color-action-secondary-text);
  }
  .variant-secondary:hover:not([aria-disabled='true']) {
    background: var(--color-action-secondary-surface-hover);
    color: var(--color-action-secondary-text);
  }
  /* primary: at most one per screen */
  .variant-primary {
    background: var(--color-accent-default);
    color: var(--color-text-on-accent);
    font-weight: var(--font-weight-strong);
  }
  .variant-primary:hover:not([aria-disabled='true']) {
    background: var(--color-accent-hover);
    color: var(--color-text-on-accent);
  }
  /* danger */
  .variant-danger {
    color: var(--color-status-danger-text);
  }
  .variant-danger:hover:not([aria-disabled='true']) {
    color: var(--color-status-danger-text);
  }
  /* a toggle that is on: secondary and quiet look the same */
  .action.pressed:is(.variant-secondary, .variant-quiet) {
    background: var(--color-action-pressed-surface);
    color: var(--color-action-pressed-text);
  }
  .action.pressed:is(.variant-secondary, .variant-quiet):hover:not([aria-disabled='true']) {
    background: var(--color-action-pressed-surface-hover);
    color: var(--color-action-pressed-text);
  }
  /* disabled: ink only, never opacity */
  .action[aria-disabled='true'] {
    background: none;
    color: var(--color-text-disabled);
    cursor: default;
  }
  @media (forced-colors: active) {
    .action[aria-pressed='true'] {
      border-color: Highlight;
    }
  }

  .tooltip {
    /* bits-ui copies this onto the positioned wrapper. */
    z-index: var(--layer-popover);
    display: flex;
    align-items: center;
    gap: var(--space-inline-sm);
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
