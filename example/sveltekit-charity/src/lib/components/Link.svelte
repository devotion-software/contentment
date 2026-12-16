<!-- A link whose label and address editors can change: <Link key="home.cta" href="/donate" text="Donate" /> -->
<script>
  import { page } from '$app/state';
  import { versions } from '#lib/sizes.js';

  let { key, href, text, ...rest } = $props();
  const entry = $derived(page.data.content?.[key]);
  const value = $derived(entry?.type === 'link' ? entry.value : { href, text });
  // A shorter label on phones or tablets, if editors set one.
  const parts = $derived(versions(page.data.content, key, 'link', { href, text }));
</script>

<a data-cms={key} href={value.href} {...rest}
  >{#if parts}{#each parts as p}<span class="cms-size {p.classes}">{p.value.text}</span>{/each}{:else}{value.text}{/if}</a
>
