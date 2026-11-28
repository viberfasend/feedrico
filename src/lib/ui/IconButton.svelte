<script lang="ts">
  import ActionButton from './ActionButton.svelte';
  import type { IconName } from '../components/Icon.svelte';

  // Deprecated: a quiet, icon-only ActionButton. Regions migrate to ActionButton directly so
  // their actions can carry a label; the remaining call sites grow with the action tokens.
  let {
    label,
    icon,
    onclick,
    disabled = false,
    title,
    pressed,
    filled = false,
    shortcut,
    class: klass = '',
  }: {
    /** Required: the accessible name of an icon-only button. */
    label: string;
    icon: IconName;
    onclick?: (event: MouseEvent) => void;
    /** Rendered as aria-disabled: the button stays focusable and its tooltip readable. */
    disabled?: boolean;
    /** Longer tooltip text; falls back to `label`. */
    title?: string;
    /** A toggle (Star, Read): sets aria-pressed and the pressed colours. */
    pressed?: boolean;
    /** Draws the icon filled, e.g. a set star. */
    filled?: boolean;
    /** A ShortcutId; shown in the tooltip. */
    shortcut?: string;
    class?: string;
  } = $props();
</script>

<ActionButton
  variant="quiet"
  labelMode="never"
  {label}
  {icon}
  {onclick}
  {disabled}
  {pressed}
  {filled}
  {shortcut}
  tooltip={title}
  class={klass}
/>
