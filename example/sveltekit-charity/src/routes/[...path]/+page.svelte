<script>
  let { data } = $props();
  const p = $derived(data.found);
</script>

<svelte:head>
  <!-- A plain look for the blocks (text, pictures, columns, buttons, quotes, dividers); app.css adjusts it. -->
  <link rel="stylesheet" href="/cms/sections.css" />
</svelte:head>

<!-- data-cms-item lets signed-in editors jump to this page in the dashboard. -->
<article class="wrap made-page" data-cms-item="site-pages" data-cms-id={p.id} data-cms-rendered>
  <div class="page-head"><h1>{p.title}</h1></div>
  <!-- Built by Contentment's sectionsHtml, which escapes text and sanitises formatted text: safe to insert. -->
  <div class="prose">{@html p.html}</div>
</article>

<style>
  .made-page { padding-bottom: 80px; }
</style>
