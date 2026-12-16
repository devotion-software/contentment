<script>
  import '../app.css';
  import { page } from '$app/state';
  import Text from '#lib/components/Text.svelte';
  import Link from '#lib/components/Link.svelte';

  let { data, children } = $props();
  let menuOpen = $state(false);

  const nav = [
    { href: '/adopt', label: 'Adopt' },
    { href: '/appeals', label: 'Appeals' },
    { href: '/news', label: 'News' },
    { href: '/events', label: 'Events' },
    { href: '/about', label: 'About us' },
  ];
  const current = (href) => page.url.pathname === href || page.url.pathname.startsWith(href + '/');
</script>

<svelte:head>
  <!-- Title, description, canonical, social cards and structured data from Contentment (escaped there). -->
  {@html page.data.head ?? ''}
</svelte:head>

<!--
  Editors get ordinary page loads, so Contentment's edit bar is set up afresh for each page.
  Visitors keep SvelteKit's fast client-side navigation.
-->
<div class="site" data-sveltekit-reload={data.editor ? '' : undefined}>
  <header class="top">
    <div class="wrap bar">
      <a class="brand" href="/" aria-label="Hollowmere Animal Rescue, home">
        <img src="/favicon.svg" alt="" width="40" height="40" />
        <span>Hollowmere<small>Animal Rescue</small></span>
      </a>
      <button class="menu" aria-expanded={menuOpen} aria-controls="main-nav" onclick={() => (menuOpen = !menuOpen)}>Menu</button>
      <nav id="main-nav" class:open={menuOpen}>
        {#each nav as item}
          <a href={item.href} aria-current={current(item.href) ? 'page' : undefined} onclick={() => (menuOpen = false)}>{item.label}</a>
        {/each}
        <a class="button" href="/get-involved" onclick={() => (menuOpen = false)}>Donate</a>
      </nav>
    </div>
  </header>

  <main>{@render children()}</main>

  <footer class="foot">
    <div class="wrap cols">
      <div>
        <Text key="site.footer.title" as="h3" fallback="Every animal deserves a second chance" />
        <Text
          key="site.footer.text"
          as="p"
          fallback="We are a small, independent rescue on the edge of Hollowmere village, run by a handful of staff and over two hundred volunteers."
        />
      </div>
      <div>
        <h3>Visit us</h3>
        <Text key="site.footer.address" as="p" class="pre" fallback={'Hollowmere Animal Rescue\nMill Lane, Hollowmere\nOpen Wed to Sun, 11:00 to 16:00'} />
      </div>
      <div>
        <h3>Get in touch</h3>
        <p><Link key="site.footer.email" href="mailto:hello@example.org" text="hello@example.org" /></p>
        <Text key="site.footer.phone" as="p" fallback="01234 567 890" />
      </div>
    </div>
    <div class="wrap small">
      <p>A made-up charity, built to show <a href="https://github.com/devotion-software/contentment">Contentment</a> with SvelteKit. <a href="/cms/admin" data-sveltekit-reload>Staff sign-in</a></p>
    </div>
  </footer>
</div>

<style>
  .top {
    position: sticky;
    top: 0;
    z-index: 10;
    background: rgb(248 242 232 / 0.92);
    backdrop-filter: blur(8px);
    border-bottom: 1px solid var(--line);
  }
  .bar { display: flex; align-items: center; justify-content: space-between; height: 76px; gap: 20px; }
  .brand { display: flex; align-items: center; gap: 12px; text-decoration: none; color: var(--forest); }
  .brand span { font: 700 1.3rem/1 var(--serif); display: flex; flex-direction: column; }
  .brand small { font: 600 0.68rem/1.6 var(--sans); letter-spacing: 0.14em; text-transform: uppercase; color: var(--clay-dark); }
  nav { display: flex; align-items: center; gap: 26px; }
  nav a:not(.button) { color: var(--ink); text-decoration: none; font-weight: 500; padding: 6px 0; border-bottom: 2px solid transparent; }
  nav a:not(.button):hover, nav a[aria-current='page'] { border-color: var(--clay); }
  nav .button { padding: 0.6em 1.3em; }
  .menu { display: none; font: inherit; font-weight: 600; background: none; border: 2px solid var(--forest); border-radius: 99px; padding: 6px 16px; color: var(--forest); }
  @media (max-width: 820px) {
    .menu { display: block; }
    nav { display: none; position: absolute; top: 76px; left: 0; right: 0; flex-direction: column; align-items: stretch; gap: 0; padding: 12px 20px 20px; background: var(--oat); border-bottom: 1px solid var(--line); }
    nav.open { display: flex; }
    nav a:not(.button) { padding: 12px 0; border: 0; border-bottom: 1px solid var(--line); }
    nav .button { margin-top: 14px; text-align: center; }
  }
  .foot { background: var(--forest); color: #dfe8dc; padding: 64px 0 24px; margin-top: 0; }
  .foot :global(h3) { color: #fff; }
  .foot a { color: var(--honey); }
  .cols { display: grid; gap: 40px; grid-template-columns: 2fr 1fr 1fr; }
  @media (max-width: 760px) { .cols { grid-template-columns: 1fr; } }
  .foot :global(.pre) { white-space: pre-line; }
  .small { margin-top: 48px; padding-top: 20px; border-top: 1px solid rgb(255 255 255 / 0.12); font-size: 0.85rem; opacity: 0.8; }
</style>
