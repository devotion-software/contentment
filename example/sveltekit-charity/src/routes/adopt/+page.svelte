<script>
  import Text from '#lib/components/Text.svelte';
  import RichText from '#lib/components/RichText.svelte';
  import AnimalCard from '#lib/components/AnimalCard.svelte';

  let { data } = $props();
  const plural = (s) => (s === 'small pet' ? 'Small pets' : s === 'farm animal' ? 'Farm animals' : s[0].toUpperCase() + s.slice(1) + 's');
</script>

<div class="wrap page-head">
  <Text key="adopt.eyebrow" class="eyebrow" fallback="Adopt" />
  <Text key="adopt.title" as="h1" fallback="Meet the animals looking for a home" />
  <RichText
    key="adopt.intro"
    class="lede"
    fallback="<p>Every animal has been health-checked, vaccinated and neutered, and we know them well. Tell us about your home and we will help you find the right match.</p>"
  />
</div>

<div class="wrap">
  <nav class="filters" aria-label="Filter by kind of animal">
    <a href="/adopt" aria-current={data.species ? undefined : 'page'}>All</a>
    {#each data.speciesList as s}
      <a href="/adopt?species={encodeURIComponent(s)}" aria-current={data.species === s ? 'page' : undefined}>{plural(s)}</a>
    {/each}
  </nav>

  <div class="grid">
    {#each data.animals as animal (animal.id)}
      <AnimalCard {animal} />
    {:else}
      <p class="empty">No {data.species ? plural(data.species).toLowerCase() : 'animals'} are waiting right now. Have a look at the others, or check back soon.</p>
    {/each}
  </div>
</div>

<section class="section">
  <div class="wrap how">
    <div>
      <Text key="adopt.how.title" as="h2" fallback="How adoption works" />
      <RichText
        key="adopt.how.steps"
        fallback="<ol><li><strong>Fill in an enquiry</strong> about the animal you like, or about your home if you are not sure yet.</li><li><strong>Meet them</strong> at the rescue, as many times as you need.</li><li><strong>Home visit</strong>: a friendly chat with a volunteer, not an inspection.</li><li><strong>Take them home</strong> with four weeks of free insurance and our helpline for life.</li></ol>"
      />
    </div>
    {#if data.adopted.length}
      <div>
        <Text key="adopt.adopted.title" as="h2" fallback="Recently found homes" />
        <ul class="adopted">
          {#each data.adopted as a (a.id)}
            <li data-cms-of="animals" data-cms-id={a.id}><a href="/adopt/{a.slug}">{a.name}</a> <span class="meta">{a.breed || a.species}</span></li>
          {/each}
        </ul>
      </div>
    {/if}
  </div>
</section>

<style>
  .filters { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 32px; }
  .filters a { padding: 0.45em 1.1em; border-radius: 99px; background: #fff; color: var(--forest); text-decoration: none; font-weight: 500; box-shadow: inset 0 0 0 1px var(--line); }
  .filters a:hover { box-shadow: inset 0 0 0 2px var(--forest); }
  .filters a[aria-current='page'] { background: var(--forest); color: #fff; box-shadow: none; }
  .how { display: grid; grid-template-columns: 1.4fr 1fr; gap: 56px; }
  .how :global(ol) { padding-left: 1.2em; }
  .how :global(li) { margin-bottom: 0.8em; }
  .adopted { list-style: none; padding: 0; margin: 0; }
  .adopted li { padding: 10px 0; border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; }
  @media (max-width: 820px) { .how { grid-template-columns: 1fr; } }
</style>
