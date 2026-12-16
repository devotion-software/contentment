<script>
  import ItemImage from './ItemImage.svelte';
  import { longDate } from '#lib/format.js';

  let { post } = $props();
</script>

<a class="card" href="/news/{post.slug}" data-cms-of="news" data-cms-id={post.id}>
  <ItemImage image={post.image} tone="honey" ratio="16 / 9" />
  <div class="card-body">
    {#if post.date}<p class="meta"><time datetime={post.date}>{longDate(post.date)}</time></p>{/if}
    <h3>{post.title}</h3>
    {#if post.summary}<p>{post.summary}</p>{/if}
  </div>
</a>

<style>
  .meta { margin-bottom: 0.4em !important; }
</style>
