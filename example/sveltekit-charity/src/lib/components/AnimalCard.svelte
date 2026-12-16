<script>
  import ItemImage from './ItemImage.svelte';

  let { animal } = $props();
  const tones = { dog: 'clay', cat: 'moss', rabbit: 'honey', 'small pet': 'honey', 'farm animal': 'moss' };
</script>

<a class="card" href="/adopt/{animal.slug}" data-cms-of="animals" data-cms-id={animal.id}>
  <ItemImage image={animal.photo} tone={tones[animal.species] ?? 'moss'} animal={animal.species} />
  <div class="card-body">
    <div class="row">
      <h3>{animal.name}</h3>
      {#if animal.status && animal.status !== 'available'}<span class="tag {animal.status}">{animal.status}</span>{/if}
    </div>
    <p class="meta">{[animal.breed || animal.species, animal.age, animal.sex].filter(Boolean).join(' · ')}</p>
    {#if animal.summary}<p>{animal.summary}</p>{/if}
  </div>
</a>

<style>
  .row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
  .meta { margin: 0 0 0.6em !important; }
  .meta::first-letter { text-transform: uppercase; }
</style>
