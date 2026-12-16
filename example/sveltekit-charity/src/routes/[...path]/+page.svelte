<script>
  let { data } = $props();
  const p = $derived(data.found);
</script>

<svelte:head>
  <!-- A plain look for the blocks (text, pictures, columns, buttons, quotes, dividers); app.css adjusts it. -->
  <link rel="stylesheet" href="/cms/sections.css" />
</svelte:head>

<!-- data-cms-item and data-field let signed-in editors change the title and content right here, in editing mode. -->
<article class="wrap made-page" data-cms-item="site-pages" data-cms-id={p.id} data-cms-rendered>
  <div class="page-head"><h1 data-field="title">{p.title}</h1></div>
  <!-- Built by Contentment's sectionsHtml, which escapes text and sanitises formatted text: safe to insert. -->
  <div class="prose" data-field="body" data-field-type="sections">{@html p.html}</div>
</article>

<style>
  .made-page { padding-bottom: 80px; }
</style>
