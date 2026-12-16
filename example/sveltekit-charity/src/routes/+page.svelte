<script>
  import Text from '#lib/components/Text.svelte';
  import RichText from '#lib/components/RichText.svelte';
  import Picture from '#lib/components/Picture.svelte';
  import Link from '#lib/components/Link.svelte';
  import AnimalCard from '#lib/components/AnimalCard.svelte';
  import NewsCard from '#lib/components/NewsCard.svelte';
  import EventRow from '#lib/components/EventRow.svelte';
  import ItemImage from '#lib/components/ItemImage.svelte';
  import Progress from '#lib/components/Progress.svelte';

  let { data } = $props();
</script>

<section class="hero">
  <div class="wrap hero-grid">
    <div>
      <Text key="home.eyebrow" class="eyebrow" fallback="Rescue · Care · Rehome" />
      <Text key="home.title" as="h1" fallback="Every animal deserves a warm place to land" />
      <RichText
        key="home.intro"
        class="lede"
        fallback="<p>Since 2004 we have taken in more than <strong>9,000</strong> dogs, cats, rabbits and farm animals: lost, unwanted or mistreated. We nurse them, settle them and find them homes for life.</p>"
      />
      <div class="actions">
        <Link key="home.cta.primary" class="button" href="/adopt" text="Meet our animals" />
        <Link key="home.cta.secondary" class="button ghost" href="/get-involved" text="Help us help them" />
      </div>
    </div>
    <Picture key="home.photo" class="hero-img" src="/hero.svg" alt="A dog and a cat sitting together on a hill at sunset" />
  </div>
</section>

<section class="stats">
  <div class="wrap stat-grid">
    {#each [['rehomed', '412', 'animals rehomed last year'], ['volunteers', '230', 'volunteers every week'], ['care', '£14', 'feeds a rescued dog for a week']] as [k, number, label]}
      <div class="stat">
        <Text key="home.stats.{k}.number" as="strong" fallback={number} />
        <Text key="home.stats.{k}.label" fallback={label} />
      </div>
    {/each}
  </div>
</section>

<section class="section">
  <div class="wrap">
    <div class="section-head">
      <div>
        <Text key="home.adopt.eyebrow" class="eyebrow" fallback="Looking for a home" />
        <Text key="home.adopt.title" as="h2" fallback="Could you give one of them a sofa?" />
      </div>
      <a class="button ghost" href="/adopt">See all animals</a>
    </div>
    <div class="grid">
      {#each data.animals as animal (animal.id)}
        <AnimalCard {animal} />
      {:else}
        <p class="empty">No animals are featured yet. Tick "Show on the home page" on an animal in the dashboard.</p>
      {/each}
    </div>
  </div>
</section>

{#if data.appeal}
  <section class="section tint">
    <!-- Appeals are edited in the dashboard: data-cms-of and data-cms-id give editors an "Edit in dashboard" button here. -->
    <div class="wrap appeal" data-cms-of="appeals" data-cms-id={data.appeal.id}>
      <ItemImage image={data.appeal.image} tone="clay" />
      <div>
        <Text key="home.appealEyebrow" class="eyebrow" fallback="Urgent appeal" />
        <h2>{data.appeal.title}</h2>
        {#if data.appeal.summary}<p class="lede">{data.appeal.summary}</p>{/if}
        <Progress raised={data.appeal.raised} goal={data.appeal.goal} />
        <p class="actions"><a class="button" href="/appeals/{data.appeal.slug}">Support this appeal</a></p>
      </div>
    </div>
  </section>
{/if}

<section class="section">
  <div class="wrap two">
    <div>
      <div class="section-head">
        <Text key="home.events.title" as="h2" fallback="Coming up" />
        <Link key="home.events.link" href="/events" text="All events" />
      </div>
      <div>
        {#each data.events as event (event.id)}
          <EventRow {event} />
        {:else}
          <p class="empty">No events planned right now. Check back soon.</p>
        {/each}
      </div>
    </div>
    <aside class="visit">
      <Text key="home.visit.title" as="h3" fallback="Thinking of adopting?" />
      <RichText
        key="home.visit.text"
        fallback="<p>Come to an open day, meet the animals and talk to our rehoming team. There is no pressure and the kettle is always on.</p><p>Most adoptions take two to three weeks, including a home visit.</p>"
      />
      <Link key="home.visit.link" class="button" href="/adopt" text="How adoption works" />
    </aside>
  </div>
</section>

<section class="section tint">
  <div class="wrap">
    <div class="section-head">
      <Text key="home.news.title" as="h2" fallback="News from the yard" />
      <Link key="home.news.link" href="/news" text="All news" />
    </div>
    <div class="grid">
      {#each data.news as post (post.id)}
        <NewsCard {post} />
      {/each}
    </div>
  </div>
</section>

<section class="band">
  <div class="wrap band-inner">
    <div>
      <Text key="home.band.title" as="h2" fallback="£5 a month keeps a kennel warm" />
      <Text key="home.band.text" as="p" fallback="Regular gifts let us plan ahead: vet bills, food, bedding and the odd squeaky toy." />
    </div>
    <Link key="home.band.link" class="button" href="/get-involved" text="Give monthly" />
  </div>
</section>

<style>
  .hero { padding: 56px 0 40px; overflow: hidden; }
  .hero-grid { display: grid; grid-template-columns: 1.1fr 1fr; gap: 48px; align-items: center; }
  .hero :global(.hero-img) { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 28px 28px 120px 28px; box-shadow: 0 24px 60px rgb(31 59 45 / 0.18); }
  .actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 28px; }
  @media (max-width: 820px) { .hero-grid { grid-template-columns: 1fr; } }
  .stats { background: var(--forest); color: #e9efe6; }
  .stat-grid { display: grid; grid-template-columns: repeat(3, 1fr); padding-top: 32px; padding-bottom: 32px; gap: 20px; }
  .stat { display: flex; flex-direction: column; }
  .stat :global(strong) { font: 700 2.4rem/1.1 var(--serif); color: var(--honey); }
  @media (max-width: 640px) { .stat-grid { grid-template-columns: 1fr; } }
  .appeal { display: grid; grid-template-columns: 1fr 1.1fr; gap: 48px; align-items: center; }
  @media (max-width: 820px) { .appeal { grid-template-columns: 1fr; } }
  .two { display: grid; grid-template-columns: 1.6fr 1fr; gap: 56px; align-items: start; }
  @media (max-width: 900px) { .two { grid-template-columns: 1fr; } }
  .visit { background: #fff; border-radius: calc(var(--radius) + 4px); padding: 32px; border-top: 6px solid var(--honey); }
  .band { background: var(--clay); color: #fff; padding: 56px 0; }
  .band :global(h2) { color: #fff; margin-bottom: 0.2em; }
  .band :global(p) { margin: 0; opacity: 0.92; }
  .band-inner { display: flex; align-items: center; justify-content: space-between; gap: 32px; flex-wrap: wrap; }
  .band :global(.button) { background: var(--forest); }
  .band :global(.button:hover) { background: #13261c; }
</style>
