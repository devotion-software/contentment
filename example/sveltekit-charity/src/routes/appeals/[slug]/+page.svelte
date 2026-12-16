<script>
  import ItemImage from '#lib/components/ItemImage.svelte';
  import Progress from '#lib/components/Progress.svelte';
  import Link from '#lib/components/Link.svelte';

  let { data } = $props();
  const a = $derived(data.appeal);
</script>

<article class="wrap item" data-cms-item="appeals" data-cms-id={a.id} data-cms-rendered>
  <p class="crumb"><a href="/appeals">← All appeals</a></p>
  <span class="eyebrow">Appeal</span>
  <h1>{a.title}</h1>
  {#if a.summary}<p class="lede">{a.summary}</p>{/if}
  <div class="give">
    <Progress raised={a.raised} goal={a.goal} />
    {#if a.status === 'funded'}
      <p><span class="tag funded">Fully funded</span> Thank you!</p>
    {:else}
      <Link key="appeals.give" class="button" href="/get-involved" text="Give to this appeal" />
    {/if}
  </div>
  <ItemImage image={a.image} tone="clay" ratio="21 / 9" />
  {#if a.body}<div class="prose body">{@html a.body}</div>{/if}
</article>

<style>
  .item { padding-top: 32px; padding-bottom: 80px; }
  .crumb a { text-decoration: none; font-weight: 500; }
  .give { max-width: 520px; margin: 24px 0 40px; display: grid; gap: 16px; justify-items: start; }
  .give :global(.progress) { width: 100%; }
  .body { margin-top: 40px; }
</style>
