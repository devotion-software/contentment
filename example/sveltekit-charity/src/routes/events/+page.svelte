<script>
  import Text from '#lib/components/Text.svelte';
  import RichText from '#lib/components/RichText.svelte';
  import EventRow from '#lib/components/EventRow.svelte';
  import { longDate } from '#lib/format.js';

  let { data } = $props();
</script>

<div class="wrap page-head">
  <Text key="events.eyebrow" class="eyebrow" fallback="Events" />
  <Text key="events.title" as="h1" fallback="Come and see us" />
  <RichText key="events.intro" class="lede" fallback="<p>Open days, fundraisers and our famously chaotic fun dog show. Everyone is welcome, with or without four legs.</p>" />
</div>

<div class="wrap list">
  {#each data.upcoming as event (event.id)}
    <EventRow {event} />
  {:else}
    <p class="empty">Nothing planned just now. Check back soon.</p>
  {/each}

  {#if data.past.length}
    <h2 class="past-title">Recently</h2>
    <ul class="past">
      {#each data.past as e (e.id)}
        <li data-cms-of="events" data-cms-id={e.id}><span>{e.title}</span> <span class="meta">{longDate(e.date)}</span></li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .list { padding-bottom: 80px; max-width: 900px; }
  .past-title { margin-top: 56px; }
  .past { list-style: none; padding: 0; margin: 0; }
  .past li { display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid var(--line); }
</style>
