<script>
  import Text from '#lib/components/Text.svelte';
  import RichText from '#lib/components/RichText.svelte';
  import Picture from '#lib/components/Picture.svelte';

  const values = [
    ['care', 'No animal turned away for being old', 'We take in the elderly, the poorly and the difficult. They often make the best companions.'],
    ['time', 'As long as it takes', 'There is no time limit on our care. Bramble, our longest resident, waited 14 months for her family.'],
    ['life', 'A helpline for life', 'Adopters can call us any time, about anything, for as long as they have the animal.'],
  ];
</script>

<div class="wrap page-head">
  <Text key="about.eyebrow" class="eyebrow" fallback="About us" />
  <Text key="about.title" as="h1" fallback="A rescue started at a kitchen table" />
</div>

<div class="wrap story">
  <RichText
    key="about.story"
    class="prose"
    fallback="<p>In 2004 Margaret Ellis found three lurchers tied to a gate on Mill Lane. She took them home, then a few more, and by the end of the year her kitchen had become a rescue.</p><p>Today Hollowmere Animal Rescue cares for around <strong>120 animals</strong> at a time on eight acres outside the village: kennels, a cattery, a rabbit village and a small farm for the goats, pigs and ponies nobody else could take.</p><h3>How we are funded</h3><p>We receive no government money. Nine in every ten pounds we spend come from people like you: donations, legacies, our two charity shops and a great many cake sales.</p>"
  />
  <Picture key="about.photo" class="about-img" src="/hero.svg" alt="A dog and a cat sitting together on a hill at sunset" />
</div>

<section class="section tint">
  <div class="wrap">
    <Text key="about.values.title" as="h2" fallback="What we believe" />
    <div class="grid values">
      {#each values as [k, title, text]}
        <div class="value">
          <Text key="about.values.{k}.title" as="h3" fallback={title} />
          <Text key="about.values.{k}.text" as="p" fallback={text} />
        </div>
      {/each}
    </div>
  </div>
</section>

<style>
  .story { display: grid; grid-template-columns: 1.3fr 1fr; gap: 56px; align-items: start; padding-bottom: 72px; }
  .story :global(.about-img) { width: 100%; border-radius: 120px 28px 28px 28px; aspect-ratio: 4 / 5; object-fit: cover; }
  @media (max-width: 820px) { .story { grid-template-columns: 1fr; } }
  .values { margin-top: 24px; }
  .value { background: #fff; padding: 28px; border-radius: calc(var(--radius) + 4px); border-top: 6px solid var(--moss); }
  .value :global(p) { margin: 0; color: var(--ink-soft); }
</style>
