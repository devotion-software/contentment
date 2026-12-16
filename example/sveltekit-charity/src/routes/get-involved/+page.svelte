<script>
  import Text from '#lib/components/Text.svelte';
  import RichText from '#lib/components/RichText.svelte';
  import Link from '#lib/components/Link.svelte';
  import Form from '#lib/components/Form.svelte';

  const ways = [
    ['donate', 'Give a gift', '<p>A one-off gift or £5 a month pays for food, bedding and vet care. Add Gift Aid and we get 25% more.</p>', 'Donate now', '#donate'],
    ['volunteer', 'Volunteer', '<p>Dog walkers, cat cuddlers, drivers, shop helpers and fixers of fences: there is a job for everyone over 16.</p>', 'Volunteer with us', 'mailto:volunteers@example.org'],
    ['foster', 'Foster', '<p>Some animals need a quiet home while they recover. We cover food and vet bills; you provide a sofa and patience.</p>', 'Find out about fostering', 'mailto:fostering@example.org'],
    ['fundraise', 'Fundraise', '<p>Run, bake, sponsor-a-kennel or shave your head. We will send a pack with ideas, posters and a collecting tin.</p>', 'Ask for a pack', 'mailto:fundraising@example.org'],
  ];
</script>

<div class="wrap page-head">
  <Text key="involved.eyebrow" class="eyebrow" fallback="Get involved" />
  <Text key="involved.title" as="h1" fallback="Every bit of help reaches an animal" />
  <RichText key="involved.intro" class="lede" fallback="<p>We are a small charity: what you give, in money or time, makes a visible difference within days.</p>" />
</div>

<div class="wrap ways">
  {#each ways as [k, title, text, label, href]}
    <section class="way" id={k}>
      <Text key="involved.{k}.title" as="h2" fallback={title} />
      <RichText key="involved.{k}.text" fallback={text} />
      <Link key="involved.{k}.link" class="button" {href} text={label} />
    </section>
  {/each}
</div>

<section class="wrap signup" id="volunteer-form">
  <Text key="involved.form.title" as="h2" fallback="Sign up to volunteer" />
  <RichText key="involved.form.intro" fallback="<p>Tell us a little about yourself and we will find a role that suits you.</p>" />
  <Form slug="volunteer" />
</section>

<style>
  .ways { display: grid; grid-template-columns: repeat(2, 1fr); gap: 28px; padding-bottom: 80px; }
  @media (max-width: 760px) { .ways { grid-template-columns: 1fr; } }
  .way { background: #fff; border-radius: calc(var(--radius) + 4px); padding: 36px; display: flex; flex-direction: column; align-items: flex-start; }
  .way :global([data-cms-type='rich']) { flex: 1; color: var(--ink-soft); }
  .way:nth-child(1) { border-top: 6px solid var(--clay); }
  .way:nth-child(2) { border-top: 6px solid var(--moss); }
  .way:nth-child(3) { border-top: 6px solid var(--honey); }
  .way:nth-child(4) { border-top: 6px solid var(--forest); }
  .signup { background: #fff; border-radius: calc(var(--radius) + 4px); padding: 40px; margin-bottom: 80px; }
  .signup :global(.cms-form) { max-width: 44rem; }
  .signup :global(.cms-form-submit) { background: var(--clay); }
</style>
