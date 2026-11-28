<script lang="ts">
  import Menu, { type MenuItem } from '../Menu.svelte';

  let { overflowOnly = false }: { overflowOnly?: boolean } = $props();
  const items: MenuItem[] = [
    { label: 'Refresh', shortcut: 'refresh', icon: 'refresh', onclick: () => {} },
    { label: 'Settings', shortcut: 'settings', onclick: () => {} },
    { label: 'Plain', onclick: () => {} },
  ];
</script>

<Menu {items} {overflowOnly} action={{ icon: 'more', label: 'More', ariaLabel: 'More actions', labelMode: 'never' }} />
