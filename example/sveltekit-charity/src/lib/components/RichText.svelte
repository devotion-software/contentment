<!--
  Formatted text: <RichText key="about.story" fallback="<p>Our story…</p>" />
  Only `rich` values are inserted as HTML: Contentment sanitises them on the server. The fallback is your own markup.
-->
<script>
  import { page } from '$app/state';
  import { versions } from '#lib/sizes.js';

  let { key, as = 'div', fallback = '', ...rest } = $props();
  const entry = $derived(page.data.content?.[key]);
  const html = $derived(entry?.type === 'rich' ? entry.value : fallback);
  const parts = $derived(versions(page.data.content, key, 'rich', fallback));
</script>

<svelte:element this={as} data-cms={key} data-cms-type="rich" {...rest}
  >{#if parts}{#each parts as p}<span class="cms-size {p.classes}">{@html p.value}</span>{/each}{:else}{@html html}{/if}</svelte:element
>
