<script>
  import Text from '#lib/components/Text.svelte';
  import RichText from '#lib/components/RichText.svelte';
  import ItemImage from '#lib/components/ItemImage.svelte';
  import Progress from '#lib/components/Progress.svelte';

  let { data } = $props();
</script>

<div class="wrap page-head">
  <Text key="appeals.eyebrow" class="eyebrow" fallback="Appeals" />
  <Text key="appeals.title" as="h1" fallback="Help with something specific" />
  <RichText key="appeals.intro" class="lede" fallback="<p>Some needs are bigger than our day-to-day budget. Every pound given to an appeal goes to that appeal.</p>" />
</div>

<div class="wrap">
  <div class="grid">
    {#each data.open as appeal (appeal.id)}
      <a class="card" href="/appeals/{appeal.slug}" data-cms-of="appeals" data-cms-id={appeal.id}>
        <ItemImage image={appeal.image} tone="clay" ratio="16 / 9" />
        <div class="card-body">
          <h3>{appeal.title}</h3>
          {#if appeal.summary}<p>{appeal.summary}</p>{/if}
        </div>
        <div class="progress"><Progress raised={appeal.raised} goal={appeal.goal} /></div>
      </a>
    {:else}
      <p class="empty">No open appeals right now. Thank you to everyone who helped!</p>
    {/each}
  </div>

  {#if data.done.length}
    <h2 class="done-title">Funded, thanks to you</h2>
    <ul class="done">
      {#each data.done as appeal (appeal.id)}
        <li><a href="/appeals/{appeal.slug}">{appeal.title}</a> <span class="tag funded">funded</span></li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .progress { padding: 16px 8px 0; }
  .done-title { margin-top: 64px; }
  .done { list-style: none; padding: 0; margin: 0 0 80px; max-width: 640px; }
  .done li { display: flex; justify-content: space-between; align-items: center; padding: 12px 0; border-bottom: 1px solid var(--line); }
  .grid { margin-bottom: 80px; }
</style>
