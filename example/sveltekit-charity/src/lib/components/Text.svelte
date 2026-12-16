<!--
  Plain text editors can change in place: <Text key="home.title" as="h1" fallback="Hello" />
  The server renders the published value, so visitors and search engines get it in the first response.
  Svelte escapes it like any other text. `fallback` is shown until something is published.
-->
<script>
  import { page } from '$app/state';

  let { key, as = 'span', fallback = '', ...rest } = $props();
  const entry = $derived(page.data.content?.[key]);
  const text = $derived(entry?.type === 'text' ? entry.value : fallback);
</script>

<svelte:element this={as} data-cms={key} {...rest}>{text}</svelte:element>
