<!-- A picture editors can replace from the media library: <Picture key="home.photo" src="/hero.svg" alt="…" /> -->
<script>
  import { page } from '$app/state';
  import { pictureSources } from '#lib/sizes.js';

  let { key, src, alt = '', ...rest } = $props();
  const entry = $derived(page.data.content?.[key]);
  const value = $derived(entry?.type === 'image' && entry.value.src ? entry.value : { src, alt });
  // Other pictures for phones and tablets, if editors chose any (a tall crop for phones, say).
  const sources = $derived(page.data.breakpoints ? pictureSources(page.data.content, key, page.data.breakpoints) : []);
</script>

{#if sources.length}
  <picture data-cms-picture>
    {#each sources as s}<source media={s.media} srcset={s.srcset} />{/each}
    <img data-cms={key} src={value.src} alt={value.alt} {...rest} />
  </picture>
{:else}
  <img data-cms={key} src={value.src} alt={value.alt} {...rest} />
{/if}
