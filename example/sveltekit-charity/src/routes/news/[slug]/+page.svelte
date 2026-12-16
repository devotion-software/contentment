<script>
  import ItemImage from '#lib/components/ItemImage.svelte';
  import { longDate } from '#lib/format.js';

  let { data } = $props();
  const p = $derived(data.post);
</script>

<article class="wrap item" data-cms-item="news" data-cms-id={p.id} data-cms-rendered>
  <p class="crumb"><a href="/news">← All news</a></p>
  {#if p.date}<p class="meta"><time datetime={p.date}>{longDate(p.date)}</time></p>{/if}
  <h1>{p.title}</h1>
  {#if p.summary}<p class="lede">{p.summary}</p>{/if}
  <ItemImage image={p.image} tone="honey" ratio="21 / 9" />
  {#if p.body}<div class="prose body">{@html p.body}</div>{/if}
</article>

<style>
  .item { padding-top: 32px; padding-bottom: 80px; max-width: 860px; }
  .crumb a { text-decoration: none; font-weight: 500; }
  .body { margin-top: 40px; }
</style>
