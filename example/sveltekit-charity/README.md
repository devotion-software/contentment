# Hollowmere Animal Rescue: a SvelteKit example

A small website for a made-up animal rescue charity, built with SvelteKit 3 and edited with Contentment.

- **Click-to-edit pages.** Headlines, text, pictures and links on every page, plus the footer.
- **Four collections**, filled in from the dashboard: animals for adoption, appeals (with a fundraising bar), news and events.
- **A menu with drop-downs** from a nested collection: publishers reorder it, and put entries inside others, on the
  dashboard's Menu → Arrange view. The layout reads it with `cms.tree('menu')`.
- **Server rendered.** Visitors and search engines get the published content, `<title>`, description, canonical address,
  social cards and structured data in the first response. Works with JavaScript turned off.
- **Sitemap, robots.txt and redirects** from Contentment. Draft previews of items from the dashboard.

## Run it

```bash
npm install
npm run seed      # publishes made-up animals, appeals, news, events and a menu (only into empty collections)
CMS_PASSWORD='choose-one' npx contentment create-user you@example.com admin --config contentment.config.js
npm run dev
```

Open http://localhost:5173 for the site and http://localhost:5173/cms/admin to sign in. Back on the site, the
editing bar (**View / Edit**) appears at the bottom.

This example uses Contentment from this repository (`"contentment": "file:../.."`). In your own project, use
`npm install contentment`.

## How it fits together

| File | What it does |
|---|---|
| `contentment.config.js` | Collections, fields and SEO. Read by the site and by `npx contentment describe/doctor`. |
| `src/lib/server/cms.js` | The one Contentment instance, plus helpers for head tags and draft previews. |
| `src/hooks.server.js` | Hands `/cms/*`, `/sitemap.xml` and `/robots.txt` to Contentment; redirects for old addresses. |
| `src/routes/+layout.server.js` | Loads published page content for every page. |
| `src/routes/[...path]/` | Pages editors create on the dashboard's Pages screen (New page), drawn in the site's layout with `cms.findPage()`. Other routes always come first. |
| `src/lib/components/` | `Text`, `RichText`, `Picture` and `Link`: render a `data-cms` element with its published value. |
| `src/app.html` | Adds `/cms/client.js`, which gives signed-in editors the edit bar. |

Page content is written like this, with the fallback shown until something is published:

```svelte
<Text key="home.title" as="h1" fallback="Every animal deserves a warm place to land" />
<RichText key="home.intro" fallback="<p>Since 2004 we have…</p>" />
<Picture key="home.photo" src="/hero.svg" alt="A dog and a cat on a hill" />
<Link key="home.cta.primary" class="button" href="/adopt" text="Meet our animals" />
```

Collections are queried in each page's `+page.server.js` with `cms.find()` and `cms.findBySlug()`, and rendered with
`{#each}`. Editors change them in the dashboard; on an animal's page the edit bar offers to open that animal there.

Things worth knowing:

- Signed-in editors get ordinary page loads (`data-sveltekit-reload`), so the edit bar is set up for each page.
  Visitors keep SvelteKit's client-side navigation.
- `find()` returns at most 100 items and `where` filters are exact matches, so the adopt page asks once per status
  and the events pages split upcoming from past events in code.
- Restart `npm run dev` after changing `contentment.config.js`: the instance is kept across hot reloads.

## Production

```bash
npm run build
ORIGIN=https://your-site.example BODY_SIZE_LIMIT=11M npm start
```

- `ORIGIN` is the public https address. It sets Contentment's `origin` and the SEO `siteUrl`.
- adapter-node accepts request bodies up to 512 KB by default; `BODY_SIZE_LIMIT=11M` lets uploads up to 10 MB through.
- Secure cookies are on outside `vite dev`, so signing in needs https.
- `cms-data/` holds content, uploads and password hashes: keep it on a persistent disk, out of any public folder,
  and back it up (`npx contentment export`). Or use S3/R2 or a database (see the main README).
