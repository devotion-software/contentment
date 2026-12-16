<script>
  import Text from '#lib/components/Text.svelte';
  import NewsCard from '#lib/components/NewsCard.svelte';

  let { data } = $props();
</script>

<div class="wrap page-head">
  <Text key="news.eyebrow" class="eyebrow" fallback="News" />
  <Text key="news.title" as="h1" fallback="News from the yard" />
</div>

<div class="wrap list">
  <div class="grid">
    {#each data.news as post (post.id)}
      <NewsCard {post} />
    {:else}
      <p class="empty">No news yet.</p>
    {/each}
  </div>
  {#if data.pages > 1}
    <nav class="pager" aria-label="More news">
      {#if data.pageNo > 1}<a href="?page={data.pageNo - 1}">← Newer</a>{/if}
      <span>Page {data.pageNo} of {data.pages}</span>
      {#if data.pageNo < data.pages}<a href="?page={data.pageNo + 1}">Older →</a>{/if}
    </nav>
  {/if}
</div>

<style>
  .list { padding-bottom: 80px; }
  .pager { display: flex; gap: 24px; justify-content: center; margin-top: 40px; color: var(--ink-soft); }
</style>
