<!-- A link whose label and address editors can change: <Link key="home.cta" href="/donate" text="Donate" /> -->
<script>
  import { page } from '$app/state';

  let { key, href, text, ...rest } = $props();
  const entry = $derived(page.data.content?.[key]);
  const value = $derived(entry?.type === 'link' ? entry.value : { href, text });
</script>

<a data-cms={key} href={value.href} {...rest}>{value.text}</a>
