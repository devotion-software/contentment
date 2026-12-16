<script>
  import ItemImage from '#lib/components/ItemImage.svelte';
  import Link from '#lib/components/Link.svelte';

  let { data } = $props();
  const a = $derived(data.animal);
  const facts = $derived(
    [
      ['Kind', a.species],
      ['Breed', a.breed],
      ['Age', a.age],
      ['Sex', a.sex],
      ['Good with', a.goodWith],
    ].filter(([, v]) => v),
  );
</script>

<!-- data-cms-item and data-cms-id give signed-in editors an "Edit this animals" button that opens this animal in the dashboard. -->
<article class="wrap animal" data-cms-item="animals" data-cms-id={a.id} data-cms-rendered>
  <p class="crumb"><a href="/adopt">← All animals</a></p>
  <div class="layout">
    <ItemImage image={a.photo} tone={a.species === 'dog' ? 'clay' : a.species === 'cat' ? 'moss' : 'honey'} ratio="1 / 1" animal={a.species} />
    <div>
      {#if a.status && a.status !== 'available'}<span class="tag {a.status}">{a.status}</span>{/if}
      <h1>{a.name}</h1>
      {#if a.summary}<p class="lede">{a.summary}</p>{/if}
      <dl>
        {#each facts as [label, value]}
          <div><dt>{label}</dt><dd>{value}</dd></div>
        {/each}
      </dl>
      {#if a.status !== 'adopted'}
        <Link key="adopt.enquire" class="button" href="mailto:rehoming@example.org" text="Ask about adopting" />
      {/if}
    </div>
  </div>
  {#if a.story}
    <div class="prose story">
      <h2>{a.name}'s story</h2>
      {@html a.story}
    </div>
  {/if}
</article>

<style>
  .animal { padding-top: 32px; padding-bottom: 80px; }
  .crumb a { text-decoration: none; font-weight: 500; }
  .layout { display: grid; grid-template-columns: 1fr 1fr; gap: 48px; align-items: start; margin-top: 16px; }
  @media (max-width: 820px) { .layout { grid-template-columns: 1fr; } }
  h1 { margin-top: 0.3em; }
  dl { display: grid; grid-template-columns: repeat(2, 1fr); gap: 1px; background: var(--line); border-radius: var(--radius); overflow: hidden; margin: 24px 0 28px; }
  dl div { background: #fff; padding: 12px 16px; }
  dl div:last-child:nth-child(odd) { grid-column: span 2; }
  dt { font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--ink-soft); }
  dd { margin: 0; font-weight: 600; }
  dd::first-letter { text-transform: uppercase; }
  .story { margin-top: 56px; }
</style>
