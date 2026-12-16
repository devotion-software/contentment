<!-- A picture editors can replace from the media library: <Picture key="home.photo" src="/hero.svg" alt="…" /> -->
<script>
  import { page } from '$app/state';

  let { key, src, alt = '', ...rest } = $props();
  const entry = $derived(page.data.content?.[key]);
  const value = $derived(entry?.type === 'image' && entry.value.src ? entry.value : { src, alt });
</script>

<img data-cms={key} src={value.src} alt={value.alt} {...rest} />
