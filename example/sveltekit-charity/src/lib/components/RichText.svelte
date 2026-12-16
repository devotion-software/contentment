<!--
  Formatted text: <RichText key="about.story" fallback="<p>Our story…</p>" />
  Only `rich` values are inserted as HTML: Contentment sanitises them on the server. The fallback is your own markup.
-->
<script>
  import { page } from '$app/state';

  let { key, as = 'div', fallback = '', ...rest } = $props();
  const entry = $derived(page.data.content?.[key]);
  const html = $derived(entry?.type === 'rich' ? entry.value : fallback);
</script>

<svelte:element this={as} data-cms={key} data-cms-type="rich" {...rest}>{@html html}</svelte:element>
