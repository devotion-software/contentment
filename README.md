<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/icons/contentment-transparent-dark.svg">
    <img src=".github/icons/contentment-transparent-light.svg" alt="Contentment" width="96" height="96">
  </picture>
</p>

# Contentment

A self-hosted CMS you add to an existing website. Mark up elements, sign in, click and edit.
Requires Node.js 24+. Stores everything in server files, an S3-compatible bucket or a database.
TypeScript types are included (`CMSOptions`, `CMS`, `Item`, `FindOptions` and the rest), so options and results are checked as you type.

## Try it

From a clone of the repository:

    npm install
    node bin/cli.js create-user you@example.com
    npm run example

Open http://localhost:3000/cms/admin to sign in, then visit http://localhost:3000 and switch the bar to **Edit**.

The dashboard opens on **Pages**: every page of the site, found from the home page, the sitemap and the links between
pages (read in your browser, up to 200). Switch between two views: **Tree** nests pages by address and groups the pages
of collection items; **Links map** draws Home in the middle, its sections around it and lines for the links between
pages (drag to move, scroll to zoom). Choosing a page shows its layout (headings, editable areas and lists in order;
areas found on most pages are folded together), unpublished changes, and the pages it links to and from. **Edit on page**
opens it with editing turned on. Filters find pages with unpublished changes, pages nothing links to, broken links,
and **content problems**: pictures with no description (no `alt`; an empty `alt=""` counts as decoration on purpose),
headings that skip a level (an `h4` straight after an `h2`), links with no words for screen readers, and paragraphs
over 150 words. Each page's panel lists its own problems too.
**Text content** lists every piece of page text that has been changed, with its status.
Pages built entirely in the browser by scripts show no editable areas there, but can still be edited on the page.

## Choose where everything is stored

Content, accounts, sessions and uploads all go to the one place you pick, or uploads go somewhere of their own.

**A database for content, a bucket for uploads** (a common choice: MariaDB, MySQL, PostgreSQL or SQLite holds content,
collections, settings and accounts; S3 or Cloudflare R2 holds pictures and files):

```js
createCMS({ storage: {
  type: 'mariadb', url: process.env.DATABASE_URL,          // or 'postgres', 'mysql', 'sqlite'
  media: {
    type: 's3', bucket: 'my-site-uploads', endpoint: 'https://<account-id>.r2.cloudflarestorage.com', // R2; or region: 'eu-west-2' for S3
    accessKeyId: process.env.S3_KEY, secretAccessKey: process.env.S3_SECRET,
  },
} });
```

From the environment: `CONTENTMENT_STORAGE=mariadb` with `CONTENTMENT_DB_URL`, plus `CONTENTMENT_MEDIA=s3` with the
`CONTENTMENT_S3_*` settings below. The bucket stays private (Contentment serves the files), and each part is described
in full below.

File and S3 storage are right for most sites. They have no search index, so listing or searching a collection goes through every item in it (items that have not changed are not read again). Above about 5,000 items in one collection, use SQLite (built into Node) or PostgreSQL, which keep an index; `contentment doctor` tells you when a collection gets that big.

**Files on the server** (default):

```js
createCMS({ storage: { type: 'file', dir: './cms-data' } });
```

A folder that has not changed since it was last listed is not listed again (one look at the folder instead of one per
file). On a network file system that caches folder times (NFS), set `listCache: false`.

**Amazon S3:**

```js
createCMS({ storage: {
  type: 's3', bucket: 'my-site', region: 'eu-west-2',
  accessKeyId: process.env.S3_KEY, secretAccessKey: process.env.S3_SECRET,
} });
```

**Cloudflare R2** (or another S3-compatible service): the same, with
`endpoint: 'https://<account-id>.r2.cloudflarestorage.com'` in place of `region`.
Add `prefix: 'site-name'` to share a bucket between sites.

- **Keep the bucket private.** It holds account records with password hashes. Never enable public access;
  Contentment serves uploads itself.
- Give the key read, write and delete on that bucket only.
- The provider must support conditional writes (`If-Match`, `If-None-Match`). Contentment
  checks this before writing and refuses to run if they are ignored.

**MariaDB** (also MySQL), after `npm install mariadb`:

```js
createCMS({ storage: {
  type: 'mariadb', host: 'localhost', database: 'mysite',
  user: process.env.DB_USER, password: process.env.DB_PASSWORD,
} });
```

- Already have a pool from the `mariadb` package? Pass `{ type: 'mariadb', pool }`.
  Contentment then leaves closing it to you.
- `url: 'mariadb://user:pass@host/db'` also works, as do the connector's other options such as `ssl`.
- **MySQL 8** signs in with `caching_sha2_password`: connect with `ssl`, or, on a network you trust (the same machine, a
  private network), add `allowPublicKeyRetrieval: true` (in a URL: `?allowPublicKeyRetrieval=true`). Without either,
  Contentment stops at once with a message saying so.
- Everything goes in one table, `contentment` by default (`table` changes it). It is created on
  first use. If the account may not create tables, make it yourself:

```sql
CREATE TABLE contentment (k VARBINARY(191) PRIMARY KEY, etag CHAR(36) NOT NULL,
  body LONGBLOB NOT NULL, modified BIGINT NOT NULL);
```

**PostgreSQL** (`npm install pg`): `type: 'postgres'` with the same settings, `url` or `pool`.
**SQLite** (built into Node, nothing to install): `{ type: 'sqlite', file: './cms-data/cms.db' }`.

Each record is one row holding JSON, so you get your database's backups and transactions,
but not tidy columns to query yourself.

**Uploads** go in the database too. To keep them out of it, add `media`:

```js
storage: { type: 'mariadb', /* … */ media: { type: 'file', dir: './cms-uploads' } }  // or type: 's3'
```

For uploads in the database, MariaDB's `max_allowed_packet` must be larger than your biggest
file (`maxUploadBytes`, 10 MB by default).

The CLI and example site read the same choice from the environment:
`CONTENTMENT_STORAGE=s3` with `CONTENTMENT_S3_BUCKET`, `_REGION`, `_ENDPOINT`,
`_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY` and `_PREFIX`. In your own code, use
`createCMS({ storage: storageFromEnv() })`. For databases, set `CONTENTMENT_STORAGE=mariadb` (or `mysql`, `postgres`, `sqlite`) with
`CONTENTMENT_DB_URL`, or `_DB_HOST`, `_DB_USER`, `_DB_PASSWORD`, `_DB_NAME`; SQLite uses `_DB_FILE`.
`CONTENTMENT_MEDIA=file` or `s3` moves uploads out. Test the settings with `node bin/cli.js check-storage`.

## 1. Add the server

Express (mount **before** any body parser):

```js
import express from 'express';
import { createCMS, toNode } from 'contentment';

const cms = createCMS({ storage: { type: 'file', dir: './cms-data' }, origin: 'https://example.com' });
const app = express();
app.use(toNode(cms));
// On shutdown: await cms.close();
```

Plain Node: `createServer((req, res) => toNode(cms)(req, res, yourHandler))`.

Server-side failures (storage down, a bug) answer 500 and are logged with `console.error`. To send them to Sentry or your own
logger instead, pass `toNode(cms, { onError: (err, req) => ... })`. Errors are never passed to `next`, which many setups
use to serve the page instead.

Web-standard servers (Next.js route handlers on a Node server, Hono on Node):

```js
// app/cms/[...path]/route.js
const handler = (req) => cms.handle(req); // with createCMS({ trustProxy: 1 }) on a platform that sets X-Forwarded-For
export { handler as GET, handler as PUT, handler as POST, handler as PATCH, handler as DELETE };
```

**Behind a proxy or load balancer** (nginx, Caddy, a platform like Vercel or Fly), set `trustProxy` to the number of proxies in front of
the site, usually `1`. Contentment then reads the visitor's address from `X-Forwarded-For` the safe way (counting from the right, so a
visitor cannot fake it). Without it the header is ignored, and every visitor arriving through the proxy shares one sign-in limit.
With `toNode` the socket address is used automatically; with `cms.handle(request, { ip })` pass the address your server gives you.

Sites that are not written in Node can run Contentment as its own process and have the
web server proxy `/cms/` to it.

## 2. Mark up your pages

```html
<h1 data-cms="home.title">Default heading</h1>
<img data-cms="home.photo" src="/default.jpg" alt="Shop">
<a data-cms="home.cta" href="/order">Order</a>
<div data-cms="home.about" data-cms-type="rich"><p>Formatted text</p></div>
<script src="/cms/client.js" defer></script>
```

**Sections.** An area marked `data-cms-type="sections"` lets editors build part of a page themselves: in editing mode,
clicking it opens a list where they add, change, reorder and remove text, pictures, 2 to 4 columns, buttons, quotes, dividers,
galleries, tables, questions and answers, file downloads, embeds, forms, synced blocks and **HTML** blocks. An HTML block is hand-written HTML (a `.cms-html` wrapper), cleaned when it is saved: layout tags,
classes, ids, most styles and embeds from YouTube, Vimeo, Google Maps, Google Forms and Calendar and Spotify are kept;
scripts, event handlers, forms, `<style>`, `url()` and positioning are removed. Any editor can use it, since it cannot run
code or draw over the rest of the page.

- **Gallery**: pictures in a grid (2 to 5 across) or a row that scrolls sideways (`cms-gallery-grid` or
  `cms-gallery-slider`, no script), each with an optional caption.
- **Table**: plain-text cells (up to 100 rows and 12 columns), the first row as headings if wanted, and a caption.
  Cells copied from a spreadsheet can be pasted into it.
- **Questions and answers**: an accordion (`<details>`), the answers formatted text. Marked as frequently asked
  questions, `renderPage` also tells search engines (`FAQPage` structured data).
- **File download**: a link to a file from the media library, with its type and size.
- **Embed**: the address of a YouTube or Vimeo video, a Spotify or SoundCloud page, a Loom video or a Google Maps
  "Embed a map" link. The server works out the provider's player address from it (anything else is refused) and the page
  shows it in a sandboxed `<iframe>`. A site with a Content-Security-Policy allows those players in `frame-src`.

```html
<link rel="stylesheet" href="/cms/sections.css">   <!-- a plain default look; style .cms-text, .cms-columns… yourself -->
<div data-cms="about.more" data-cms-type="sections"><p>Shown until sections are published</p></div>
```

Blocks get the classes `cms-block` plus `cms-text`, `cms-image`, `cms-columns cms-cols-2|3|4` (each column `cms-column`),
`cms-button` (link `cms-button-link`; set `--cms-button` for its colour), `cms-quote` or `cms-divider`. Text in them is
sanitised like `rich`, addresses are checked like links. `renderPage` fills them on the server; frameworks turn a stored
value into HTML with `import { sectionsHtml } from 'contentment'` and render it with `{@html}` / `dangerouslySetInnerHTML`.

**Phones and tablets.** The bar's **Screen sizes** button shows a second bar beside it, with a **Desktop / Tablet /
Phone** switch (in View and Edit alike; the browser remembers whether it is shown). Desktop is what every size shows; a
change made with Tablet or Phone chosen becomes that size's own version (the key `home.title@phone`), for a shorter
headline, a shorter button label or a taller picture on phones. Fields with their own version for the chosen size are
outlined in purple; publishers remove one with **Use the desktop version**. Each section block also has **Show on**
ticks: Phone, Tablet, Desktop.

Choosing Tablet or Phone shows the page in a frame of that width (390 and 820 pixels to start), so the site's own
layout for that size applies, and you edit in it. Drag the handles beside it, or type a width, to try other widths:
the width stays within the size's range (phones 320 to 639 pixels, tablets 640 to 1023, following `breakpoints`).
While it is open, the page's own bar sits beside the size bar as usual. Desktop, Escape or **Screen sizes** closes the
frame; showing the size bar again after hiding it this way reopens the same size at the same width. A page whose own headers refuse to be framed (`X-Frame-Options`,
`frame-ancestors`) cannot be shown this way: narrow the browser window instead, as the editor follows its width.

- `renderPage` draws every version and the rules that show the right one, so it works without JavaScript and search
  engines see the desktop text: text and labels get one `span.cms-size` each, pictures a `<picture>` with a `<source>`
  per size, and blocks the classes `cms-show cms-on-phone`… The page script then shows one at a time and switches when
  the window crosses a breakpoint.
- Sizes begin at `breakpoints: { phone: 640, tablet: 1024 }` (narrower than 640 pixels is a phone, narrower than 1024
  a tablet). `headTags` and `siteCode` include the rules; frameworks that draw content themselves read
  `content['home.title@phone']` (see the SvelteKit example's `src/lib/sizes.js`).
- With languages, each language has its own: `home.title@fr@phone`. A translated text never shows the default
  language's phone version.
- Page title and other `<title>`-like elements have one version only. SEO settings are the same on every size.

The script finds the CMS from its own address. If you load it as a module or from another script, add `data-cms-base="/cms"` to `<html>` (or the script tag) when `basePath` is not `/cms`.

Types: `text`, `rich`, `image`, `link`, `sections`. Images and links are detected from the tag.
The HTML you write is the fallback until something is published. A key keeps the type it
was first saved with. The same key on several pages shares one value.

To render on the server (better for SEO, no flash of old content), use `cms.getContent()`,
which resolves to `{ key: { type, value } }`. `text` values are plain text: escape them.

## Collections: blog posts, products and more

Declare them in code. The dashboard builds a tab and a form for each.

```js
createCMS({
  collections: {
    posts: {
      label: 'Blog posts',
      icon: 'article',
      sort: '-date',
      fields: {
        title: { type: 'text', required: true },
        date: 'date',
        image: 'image',
        body: 'rich',
        category: { type: 'select', options: ['news', 'events'] },
      },
    },
  },
});
```

Field types: `text`, `rich`, `image`, `link`, `number`, `boolean`, `date`, `select`, `sections` (blocks, shown with
`data-field-type="sections"`). Items have drafts,
publishing, scheduling and history like page content, plus **Unpublish** and **Delete**. Each gets a
`slug` from its title, which never changes, so links keep working. `required` is checked on publish.
`icon` picks the collection's icon in the dashboard menu: `collection` (the default), `article`, `calendar`, `heart`,
`paw`, `tag`, `box`, `star`, `user`, `folder`, `image`, `megaphone`, `map` or `book`.

**History** keeps the last 50 versions of every piece of content and every item. It is opened from the item (dashboard)
or the selected field (page editor), and shows what changed between any two versions, or between a version and your
draft: words taken out are struck through and words added are highlighted, items field by field (only the fields that
changed), sections block by block, and SEO settings, pictures and links part by part. Everything there is shown as text.
**Restore** puts an older version back as your draft.

### Show them with HTML only

```html
<ul data-cms-collection="posts" data-cms-limit="10" data-cms-sort="-date"
    data-cms-where="category=news">
  <template>
    <li><a data-cms-href="/post?slug={slug}"><span data-field="title"></span></a>
        <small data-field="date" data-field-type="date"></small></li>
  </template>
</ul>
```

The page for one item reads `?slug=` from the address (or `data-cms-slug`):

```html
<article data-cms-item="posts">
  <h1 data-field="title"></h1>
  <img data-field="image" alt="">
  <div data-field="body" data-field-type="rich"></div>
</article>
```

A missing item gets the attribute `data-cms-missing`. See `example/`.

Collection items are edited on the page too. When an editor switches the bar to **Edit**, the item's own `data-field`
elements (text, rich text, numbers, dates, choices, yes/no, pictures, links and sections) are outlined: text is typed in
place, the rest opens a small dialog. Each change is the person's own draft of that item, and it is published, scheduled or
sent for review from the bar's **Publish…** list with the rest of the page. On a page in another language the change goes to
that language's translation. Fields of related items (`author.name`) and repeatable lists stay in the dashboard: every item
also gets an **Edit in dashboard** button that opens it there. Contentment marks the items it fills itself; when your own
code or framework renders items, add `data-cms-of="<collection>"` and `data-cms-id="<item id>"` to each item's outer element:

```html
<a class="card" href="/adopt/{slug}" data-cms-of="animals" data-cms-id="{id}">...</a>
```

### Or query from the server (better for SEO)

```js
const { items, total } = await cms.find('posts', {
  where: { category: 'news' }, search: 'bread', sort: '-date', limit: 10, offset: 0,
});
const post = await cms.findBySlug('posts', 'hot-cross-buns');
```

The browser can use `/cms/api/public/posts?where.category=news&sort=-date&limit=10` and
`/cms/api/public/posts/<slug>`. Only published items are returned, and **all of them are public**.

### Excerpts and reading time

Collections with a rich text or sections field get two values worked out from the content each time an item is read:
`excerpt` (its first 40 words as plain text, or its `excerpt` / `summary` field when that is filled in) and
`readingTime` (whole minutes at 220 words a minute; 0 with no text). They appear in `find()`, `findBySlug()`, the
public API and templates like any field:

```html
<li><a data-cms-href="/blog/{slug}" data-field="title"></a> <span data-field="readingTime"></span> min
  <p data-field="excerpt"></p></li>
```

```js
posts: { fields: { /* ... */ }, derived: { excerptWords: 30, excerptField: 'intro', wordsPerMinute: 200 } } // or derived: false
```

The excerpt is text: show it escaped. A field of the collection's own named `excerpt` or `readingTime` keeps its
stored value; an empty `excerpt` field is filled in (as a paragraph of escaped text when it is rich text). Derived
values cannot be used in `where` or `sort`.

### Many items at once, and spreadsheets

On a collection's screen in the dashboard, tick items to publish, unpublish or delete them together (editors, who
cannot publish, ask for a review instead). Each item is done on its own, so one that cannot be changed (no draft of
yours to publish, say) is listed afterwards and the rest go ahead.

**Export CSV** downloads every item you can see, as you see it: columns `id`, `slug`, `status`, then one per field.
Text, numbers, dates and choices are written as they are, `true`/`false` for yes-or-no fields, rich text as HTML,
related items as ids separated by spaces, and pictures, links, lists and sections as JSON. Cells a spreadsheet would
treat as a formula start with an apostrophe.

**Import CSV** adds items from such a file (or any file whose heading row names fields; `id` and `status` are ignored).
Each row becomes a new draft of yours, cleaned and checked like anything saved through the API. A row whose slug an
item already has is left out, so importing the same file twice adds nothing twice. The dashboard checks the whole file
first: if any row has a problem, nothing is added and the rows are listed. Up to 1000 rows a file. The API is
`GET /cms/api/collections/<name>/export.csv` and `POST /cms/api/collections/<name>/import` (the CSV as the body;
`?dryRun=1` only checks).

### Nested collections: menus, chapters, categories

`nested: true` lets items sit inside other items, as deep as you like (`nested: { maxDepth: 2 }` limits it):

```js
collections: {
  menu: { nested: { maxDepth: 3 }, fields: { label: { type: 'text', required: true }, link: 'link' } },
}
const menu = await cms.tree('menu'); // [{ id, label, link, ..., children: [{ ..., children: [] }] }]
```

Publishers arrange the items on the collection's **Arrange** view in the dashboard: drag to reorder, drop on the right half
of an item to put it inside, or use the arrow buttons. Saving changes the site at once (it is not a draft). Items the
arrangement does not mention yet go at the end of the top level; an item inside one that is not published is hidden with it.
The browser can read `/cms/api/trees/menu`. `find()` still lists every item, ignoring the arrangement.

Filtering (exact match) and sorting work on `text`, `number`, `boolean`, `date` and `select` fields,
plus `createdAt` and `publishedAt`. Search looks in `text`, `rich` and `select` fields. Text is compared
ignoring case, and only its first 191 characters for filtering and sorting.

With a **database**, these run as SQL against two indexed tables (`contentment_items` and
`contentment_fields`, created on first use, so the account needs `CREATE` once). With files or S3
they run in memory, which suits smaller collections. The index rebuilds itself when fields change;
`cms.reindex()` forces it.

### Comments from visitors

```js
createCMS({ comments: { collections: ['posts'] } }); // or comments: true for every collection with seo.url
```

```html
<section data-cms-comments="posts"></section>   <!-- on the post's page: its approved comments and a form -->
```

Visitors give a name, an email address (never shown) and their comment. The same spam checks as forms stop bots: a
hidden box, a signed start time (a person takes a few seconds) and attempt limits shared through storage (5 comments an
hour from one address, 60 an hour on one item). Each comment waits on the dashboard's **Comments** screen until a
publisher approves it (`moderation: false` shows them at once); publishers can also mark one as spam, hide it again or
delete it. `notify: true` emails publishers when one arrives (never what it says or who wrote it); `maxLength` (default
3000) limits its length.

The element finds its item like `data-cms-item`: `data-cms-slug`, the page's address (`seo.url`), or `?slug=`.
`renderPage` fills it (every value escaped, line breaks kept) and the page script sends the form without leaving the
page; without the page script the form still works and the visitor gets a short page back. Frameworks put
`await cms.commentsHtml('posts', slug)` in their own page. Style `.cms-comments`, `.cms-comment`, `.cms-comment-form`.

Comments hold personal details: they are read and moderated in the dashboard by publishers and admins only, never with
API tokens or over MCP, and they go into exports (keep exports private).

### Synced blocks: the same sections on many pages

A **synced block** is a group of sections saved once and placed on many pages: opening hours, a call to action, a
notice. Make one on the dashboard's **Blocks** screen, or choose **Make synced…** on a block while editing sections;
place it with **Synced block** in any sections area (page text, Pages-screen pages, sections fields of items). It is
the page text `block:<name>`, so it is drafted, reviewed, published and kept in the history like any other: when a
publisher publishes a change, every page that shows it changes. The Blocks screen lists where each block is placed,
and says so again before it is edited or deleted. A synced block cannot hold another one.

Pages show `<div class="cms-block cms-synced" data-cms-synced="<name>">`, which `renderPage` fills with the published
block (the page script fills it on pages that do not pass through `renderPage`). Frameworks rendering sections
themselves pass the blocks: `sectionsHtml(value, { synced: await cms.syncedBlocks({ lang }) })`.

### Pages that editors create

Built in, nothing to turn on: on the dashboard's **Pages** screen, editors press **New page**, give it a title, an
address such as `/visit/hours`, a description for search engines and the content (sections), then publish.
**Archive** takes a page off the site and keeps it (publish it again to bring it back); **Delete** removes it and its
history. Pages have drafts, review, scheduling, history and preview links like any item, appear in the sitemap and,
with `languages`, also answer under `/fr/...`. `pages: false` turns them off.

**Starting points.** New page asks what the page starts with: a blank page, a layout (text page, about, landing page,
questions and answers), or a template a publisher saved. Publishers save any page's sections as a template with **Save as
template…** in its editor; templates are kept for everyone (up to 100), cleaned like page content, deleted from the same
New page window, and included in exports. A layout only fills the new page's sections: nothing is saved until the
person saves, and pages made from a template do not change when it does. Give your own layouts in place of the
built-in ones (or `false` for none) in code:

```js
createCMS({ pages: { starters: [{ name: 'Shop', description: 'Opening times and a map', body: [/* section blocks */] }] } });
```

**Plain sites (Contentment does the routing).** `cms.handle` / `toNode(cms)` answers at each published page's address,
inside a template. Mount it before your own routes: it answers only for published page addresses (never `/cms/...`,
nor anything with a dot such as `/style.css`) and passes everything else on. A page published at an address your site
also uses (even `/`) is the one shown.

```js
createCMS({ pages: { template: new URL('./page.html', import.meta.url) } });
```

The template is your site's page with one element marked `data-cms-page`, where each page goes (as a heading and its
content; put your own `data-cms-item="site-pages"` markup with `data-field`s inside it to lay pages out yourself). The
`<title>` and description are set for you. Without a template, a plain page is used. Add `/cms/sections.css` or your
own styles for the blocks. In editing mode the page's title (`data-field="title"`) and content (`data-field="body"`)
are edited on the page like any other part, and published with it; the address and description stay in the dashboard
(**Page settings** on the edit bar). On the Pages screen every page has **Edit on page** and **Edit here**: for the
site's own pages, Edit here lists their editable parts to change in the dashboard.

**Frameworks (your site does the routing).** With `pages: { serve: false }`, Contentment leaves the addresses alone
and a catch-all route draws pages in your own layout with `cms.findPage(path, { draft })`, which gives the title,
description and `html` (the sections, safe to insert). Your other routes always win over a catch-all. The SvelteKit
example does this in `src/routes/[...path]`:

```js
const page = await cms.findPage(url.pathname, { draft: await cms.previewOk(url.searchParams.get('cms-preview')) });
if (!page) error(404);
```

Addresses are lower-case words and dashes in up to six folders, and two published pages cannot share one. Pages use
the collection name `site-pages`; a site with its own collection of that name goes without them unless it asks.

**Hiding the site's own pages.** Pages that are part of your site's code cannot be deleted from the dashboard, but a
publisher can choose one on the Pages screen and press **Hide from visitors** (and **Show again** later). `cms.handle`
then answers "page not found" at that address (and its translations) to everyone but signed-in editors, and the
sitemap leaves it out. The page itself and links to it are not changed. This needs `cms.handle` / `toNode(cms)` to run
before your own routes, as in the examples; where it cannot, check `await cms.isHidden(path)` yourself. The home page
and the CMS's own addresses cannot be hidden, and people limited to some content cannot hide pages.

## Pictures, rich text, relations and repeatable blocks

**Pictures.** Install `sharp` (`npm install sharp`) and uploads are decoded (broken or huge files are refused),
JPEGs are rotated and stripped of camera data such as location, and every picture can be served smaller: add
`?w=640` to its address (320, 640, 960, 1280 or 1920; never enlarged). The smaller copy is made once and kept.
Pictures you place with `data-cms` or `data-field` get a `srcset` automatically. Without sharp everything
works as before and pictures are served as uploaded. GIFs and PDFs are never changed.

**Focal points.** When editors choose a picture (an image field, a picture on the page, or a picture section) they can click
the part to keep in view, or move it with the arrow keys. It is saved with the picture (`{ src, alt, focus: { x, y } }`, in
percent across and down) and drawn as `object-position`, so a picture your CSS crops with `object-fit: cover` (cards, banners)
keeps its subject in frame. Frameworks drawing pictures themselves can use `focusCss(value.focus)` from `contentment`.

**Files that can be uploaded.** Each upload is identified from its bytes, never from its name or the type the
browser claims, and anything else is refused:

| Kind (`uploadTypes`) | Files | How they are checked and served |
|---|---|---|
| `images` | PNG, JPEG, GIF, WebP | file signature; decoded by sharp when installed |
| `pdf` | PDF | file signature; always served as a download |
| `text` | `.txt`, `.csv`, `.md` | must be named so, be valid UTF-8 with no control bytes, and not start like HTML, SVG or XML; always served as `text/plain` |
| `video` | MP4, WebM | file signature and brand (QuickTime and other Matroska files are refused); served in parts so players can seek |

Every file is served with `X-Content-Type-Options: nosniff` and a sandboxing `Content-Security-Policy`, so nothing in
an upload can run on your site's address. All kinds are on by default; `uploadTypes: ['images', 'pdf']` limits them.
SVG and HTML are never accepted. The dashboard's viewer shows pictures, plays videos, and shows text, CSV files as a
table and Markdown formatted (built from plain text, so any HTML in the file is shown, not run).

**Rich text** supports headings, lists, quotes, tables, alignment, links, pictures with captions, and (with
`richText: { embeds: true }`) YouTube and Vimeo videos. Nothing else is allowed through.

**Relations and blocks.** A field can point at another collection and a page can show the related item:

```js
collections: {
  authors: { fields: { name: 'text' } },
  posts: { fields: {
    title: 'text',
    author: { type: 'relation', collection: 'authors' },          // add many: true for several
    extras: { type: 'list', max: 10, fields: { heading: 'text', text: 'rich' } }, // repeatable blocks
  } },
}
```

```html
<article data-cms-item="posts" data-cms-expand="author">
  <p data-field="author.name"></p>
  <div data-field="extras"><template><h2 data-field="heading"></h2></template></div>
</article>
```

Relations can be used in `data-cms-where`. Repeat a name to match any of several values: `data-cms-where="author=<id>&author=<id>"`
(or `where: { author: [id1, id2] }` with `cms.find`, `?where.author=<id>&where.author=<id>` on `/cms/api/public/<name>`). On a
relation to several items (`many: true`) an item matches when it points to any of the ids given. `contentment scan` checks these paths.

**Preview links.** In the dashboard, "Preview link" on an item makes an address (valid 1 to 7 days) that shows
unpublished drafts to anyone holding it (for page content: the drafts of whoever made the link), with `noindex`. Revoke all links with `DELETE /cms/api/previews`.
On an item page, editors see "Edit this …", which opens that item in the dashboard.

## SEO

```js
const cms = createCMS({
  seo: { siteUrl: 'https://example.com', siteName: 'My bakery', pages: ['/', '/contact'] },
  collections: {
    posts: { fields: { /* … */ }, seo: { url: '/blog/{slug}' } },   // or '/post?slug={slug}'
  },
});
```

### Render pages on the server

Social networks and many crawlers do not run JavaScript. Pass your HTML through `renderPage`
before sending it, and it arrives with content, lists, item pages and `<head>` tags filled in:

```js
app.get('/', async (req, res) => {
  const { html, status } = await cms.renderPage(await readFile('index.html', 'utf8'), { url: req.originalUrl });
  res.status(status).send(html);   // status is 404 for a missing item
});
```

Using a framework with its own `<head>`, such as Next.js? Call `await cms.metadata('/blog/buns')` for
`{ title, description, image, canonical, noindex, siteName, type, status }`, or `cms.headTags(url)`
for ready-made HTML. **Without one of these, the settings below are saved but never appear on your pages.**

### What editors can change

- **SEO** button on a page, or the **SEO** tab: title, description, social image, hide from search.
- **Site defaults**, used where a page has nothing of its own.
- Drafts, publishing, scheduling and history work as for other content.

A page uses its published settings, then the `<title>` and description already in your HTML, then the
site defaults. Item pages take title, description and image from the item's fields. To choose which:
`seo: { url, title: 'headline', description: 'summary', image: 'photo' }`.

### Sitemap

Served at `/sitemap.xml` (with `toNode` or `cms.handle`; route that address to it). It lists
`seo.pages`, pages with published SEO settings and published items, leaving out hidden pages.
Add `Sitemap: https://example.com/sitemap.xml` to your `robots.txt`, or let the Settings screen write robots.txt for you.

One sitemap holds up to 50,000 addresses (the sitemaps limit). Past that, `/sitemap.xml` becomes a sitemap index listing
one or more sitemaps per group: `/sitemap-pages-1.xml` for the site's pages, then `/sitemap-posts-1.xml`,
`/sitemap-posts-2.xml`... for each collection, each with the date of its newest change. Route `/sitemap-*.xml` to
`cms.handle` too (`toNode` does it). `seo.sitemapSize` (100 to 50,000) sets how many addresses go in each.

### RSS and Atom feeds

Give a collection `feed: true` (it needs `seo.url` on the collection and the `seo` option's `siteUrl`):

```js
posts: { fields: { /* ... */ }, seo: { url: '/blog/{slug}' }, feed: true },
// or: feed: { path: '/blog/feed.xml', title: 'Bakery news', description: 'Fresh from the oven', limit: 20 }
```

The newest published items (20 by default, at most 100) are served as RSS 2.0 at `/feed/posts.xml` (or `path`) and as
Atom at the same address ending `.atom`, through `toNode` or `cms.handle` like the sitemap. Each entry has the title, the
item's address, when it was published and changed, a plain-text summary (from `seo.description`, else the first rich
text or sections field) and the author (`seo.author`). Nothing in a feed is HTML, and drafts never appear. With
`languages`, each language has its own feed under its prefix (`/fr/feed/posts.xml`) with that language's titles and
addresses. `renderPage` and `headTags` add `<link rel="alternate" type="application/rss+xml">` for every feed to every
page, so feed readers find them. Frameworks can also call `await cms.feed('/feed/posts.xml')` for `{ body, type }`.

### Categories and tags (taxonomies)

A taxonomy is a collection of terms that another collection points to with a relation field. Give the terms' collection
an address (`seo.url`) and `archive`, and each published term gets an archive page listing its items:

```js
collections: {
  categories: { fields: { name: 'text', description: 'rich' }, seo: { url: '/category/{slug}' }, archive: { of: 'posts', field: 'category' } },
  tags: { fields: { name: 'text' }, seo: { url: '/tag/{slug}' }, archive: { of: 'posts', field: 'tags', perPage: 20 } },
  posts: {
    fields: {
      title: 'text',
      category: { type: 'relation', collection: 'categories' },
      tags: { type: 'relation', collection: 'tags', many: true },
    },
    seo: { url: '/blog/{slug}' },
  },
}
```

`archive` options: `of` and `field` (a relation field of `of` pointing at the terms, one or `many`), `perPage` (1 to 100,
default 10), `sort` (default: `of`'s sort), `serve` (default true) and `template`. Editors add terms like any other item,
and pick them on each post.

Contentment serves `/category/news` itself (mount `toNode(cms)` before your routes): the term's heading and description,
then its published items a page at a time (`?page=2`, with Newer and Older links), inside `template`: HTML, a path or file
URL of an HTML file, or a function of the term returning HTML, with an element marked `data-cms-archive` where the list
goes. Markup already inside that element is used as it is: a `data-cms-item="categories"` element is filled with the term,
a `data-cms-collection="posts"` list gets the filter and page (`data-cms-where`, `data-cms-limit`, `data-cms-offset`) set
for it, and a `data-cms-pager` element holds the page links. The page's title, description and canonical address come
from the term through `renderPage`, and archive pages are in the sitemap. A page made on the Pages screen at the same
address wins.

Frameworks set `serve: false` and render `await cms.archive(pathname, { page })` themselves: `{ term, items, total, page,
pages, perPage, url, prev, next }`, or `null` (no such term, or past the last page: answer 404). `await cms.terms('tags')`
lists the published terms with `url` and `count` (how many published items each holds), for a category menu or a tag
cloud; terms read through `cms.find`, `/cms/api/public/<name>` and page lists carry `url` and `count` too:

```html
<ul data-cms-collection="tags" data-cms-sort="name">
  <template><li><a data-cms-href="{url}" data-field="name"></a> (<span data-field="count"></span>)</li></template>
</ul>
```

Any list can skip items with `data-cms-offset="20"` (`offset` in the API).

### Search for visitors

`search: true` gives visitors a search page at `/search` (mount `toNode(cms)` before your routes):

```js
createCMS({ search: true });
// or: search: { path: '/find', collections: ['posts', 'site-pages'], perPage: 10, template: './search.html' }
```

It searches published pages made on the Pages screen and the published items of every collection with `seo.url` (or
the ones you list), through their text, rich text and sections. A result must hold every word typed; titles count most.
Drafts are never found. The page is the template (by default a plain one) with its `data-cms-search` element filled
with a search box, the results (title, link and a piece of text around the words) and Previous/Next page links; it is
`noindex`, and every value on it is escaped. Each visitor address may search 30 times a minute.

Put a search box anywhere with `<div data-cms-search="/search"></div>`: the page script draws the box, and on a page with
`?q=` in its address, the results too (from `GET /cms/api/site-search?q=...&page=2`). Frameworks render their own
results page with `await cms.searchSite(q, { page, lang })`: `{ query, results: [{ title, url, snippet, collection }],
total, page, pages, prev, next }`. Show `title` and `snippet` as text.

### Custom CSS and code snippets (admins)

The dashboard's **Code** screen (`/cms/admin/code`, admins only) has two parts.

**Custom CSS** goes on every page and always wins: when it is sent, every rule is marked `!important`, so it beats the
site's own styles and `style` attributes whatever their selectors (only the site's own `!important` rules can compete).
What admins wrote is kept as written. Rules in `@keyframes` and `@font-face` are left alone. It is cleaned: it cannot close its `<style>` tag, use
`@import`, load anything from another site (`url()` only to files on this site, such as `/cms/media/…`), or use escapes
or old script tricks. It changes how the site looks, nothing else.

**Code snippets** are HTML added to pages as it is, scripts included: analytics, chat widgets, tracking pixels. Each
has a name, a place (in `<head>`, at the start or at the end of `<body>`), and the pages it is on (empty: every page;
`/blog/*`: `/blog` and everything under it). Because they run in every visitor's browser, they are guarded:

- Only admins signed in to the dashboard change them: never API tokens or AI connections, at any level.
- Saving needs a recent sign-in (15 minutes), or the password again.
- Every other admin is emailed when they change (names only, not the code), and the last 20 versions are listed.
- `customCode: { approval: true }` makes each change wait until **another** admin approves it (it needs two admins).
- **Switch off** on the Code screen, or `npx contentment disable-code`, stops every snippet at once and keeps them.
  `customCode: false` turns the feature off in code.
- Snippets restored from a backup come back switched off, for an admin to look at first.

Pages get both through `renderPage` (or `headTags`, which includes the CSS and the head snippets). Frameworks put
`(await cms.siteCode(path)).bodyStart` and `.bodyEnd` into `<body>` themselves; the SvelteKit example does it in
`hooks.server.js`. With a strict Content-Security-Policy, pass the page's nonce (`renderPage(html, { url, nonce })`,
`headTags(url, {}, { nonce })`, `siteCode(url, { nonce })`) and every `<script>` and `<style>` gets it.

**Cookie consent.** Each snippet is **Necessary** (the default), **Analytics** or **Marketing**. Switch on the cookie
consent banner on the Code screen (saved, guarded and approved like the snippets) and analytics and marketing snippets
no longer run on their own: they are sent inside inert `<template>` elements, and a banner asks the visitor first.
Declining is the default: until the visitor accepts, those snippets never load. **Accept all**, **Reject
all** or **Choose** (one box per kind of snippet on that page) is remembered for six months in a `cms_consent` cookie,
and an accepted snippet is then put in its place on every page. Pages whose snippets are all necessary show no banner.
The banner's text, its button labels and a link to your privacy page are set on the Code screen; every word is escaped.
Let visitors change their mind with a link to `#cookie-settings` (or any element with `data-cms-cookie-settings`),
for example in the footer: it opens the banner again, and withdrawing consent reloads the page so the snippet stops.
The banner comes with `siteCode().bodyEnd`, so frameworks get it where they already put that.

### The dashboard's home page

The dashboard opens on **Home**: widgets that say what needs doing. Changes waiting for review (publishers), your drafts
that need changes or are not published, drafts shared with you, what is scheduled, how much content there is, shortcuts,
site health (broken links and content problems, found by following your site's links when you ask), and, for admins, recent activity and the Contentment
version. Each person chooses **Customise** to reorder the widgets (drag, or the arrows), make them small, medium or wide,
and hide them; the layout is kept with their account (in the browser with your own `auth`).

The version widget only checks for newer releases with `updateCheck: true`: the server then asks the npm registry at most
twice a day. It is off by default, so nothing leaves your server unasked. When a newer version is out it links to
[docs/upgrading.md](docs/upgrading.md): the steps for every upgrade (back up, install, `doctor`, `scan`) and each
version's own notes (breaking changes, config changes, steps).

### Site settings (admins)

The dashboard's **Settings** screen (`/cms/admin/settings`, admins only) changes, over what your code sets:

- **Site name** and **sign-in message**: the dashboard, the sign-in screen, `og:site_name`, and titles of pages
  Contentment makes. They replace `branding.name` / `seo.siteName` and `branding.message`.
- **Dashboard colour** and **logo**, replacing `branding.color` and `branding.logo`.
- **Favicon**, a picture from the media library: pages that go through `renderPage`, `headTags` or `metadata()`
  get `<link rel="icon">` (replacing their own), and `/favicon.ico` sends browsers to it.
- **robots.txt**, served at `/robots.txt` with a `Sitemap:` line added when `seo.siteUrl` is set.
- **Ask search engines not to list the site**, for a site that is not ready: every page is marked `noindex` and
  robots.txt disallows everything.
- **Visitors see**: the site, a "back soon" page (maintenance) or a "coming soon" page, with a title and message of
  your own. See below.

Nothing changes until something is saved: without settings, your own robots.txt and favicon answer as before. They
need `cms.handle` / `toNode(cms)` to run before your routes and static files (a framework's own `static/robots.txt`
wins). Changes apply at once on this server and within a few seconds on others; browsers may keep the old robots.txt or
favicon for up to 5 minutes. Security, storage and sign-in are never on this screen: it shows what the code sets,
read-only, so they stay reviewed in code. Settings are kept in `settings/site.json`, included in backups.

#### Maintenance and coming-soon mode

While it is on, visitors asking for a page get a short page with code 503 ("service unavailable", which search engines
understand as temporary; maintenance also sends `Retry-After: 3600`). Everyone signed in to the dashboard sees the site
as usual, and the dashboard's home page reminds them it is closed. Only page addresses are answered (no file extension,
or `.html`, with GET or HEAD): pictures, CSS, scripts, `/cms/...`, robots.txt, feeds, the sitemap, and requests such as
form posts and webhooks your own code receives keep working. Like hidden pages, it needs `cms.handle` / `toNode(cms)`
before your routes. Frameworks that call `cms.handle` for every request get it for free; otherwise return
`await cms.maintenanceResponse(request)` when it is not null.

The page is plain and centred. To use your site's own look, give a template with a `data-cms-maintenance` element
(HTML, a file path or a function); the title and message are put in it, as text:

```js
createCMS({ maintenance: { template: new URL('./maintenance.html', import.meta.url) } });
```

## Forms

The dashboard's **Forms** screen builds forms visitors fill in: contact, volunteering, event sign-up. Each field is a
short or long answer, email address, phone number, number, date, web address, drop-down list, one choice, several
choices, a single tick box (for consent), a file or a heading with text, and can be required, half width or have help
under it. A form has a button label, a thank-you message and can be closed with a message of its own.

**Fields shown after an answer.** Any field (or heading) can be shown only when a choice or tick box above it has one of
the answers you pick ("Show this field: only when Role is… Driver"). The page script shows and hides it as visitors
answer; the server works it out again from what was sent, so an answer to a hidden field is dropped and a hidden
required field need not be filled in. Without JavaScript every field shows, and none of the conditional ones is marked
required in the HTML.

**Files.** A file field takes one picture (PNG, JPEG, GIF, WebP), PDF or text file (.txt, .csv, .md), as you choose, up to
a size you set (1 to 100 MB, and never more than `maxUploadBytes`). Files are checked by their bytes exactly as uploads to
the media library are (the name and the browser's word count for nothing), and only the kinds `uploadTypes` allows are
taken. Pictures are re-encoded when `sharp` is installed, which drops what they carry besides the picture (such as where a
photo was taken). Up to 5 file fields per form. Files are stored privately under `formfiles/` (never in the media library
and never served to visitors), downloaded from a response by the people who read the form's responses (always as a
download, with a sandboxing CSP), go with exports, and are deleted with their response.

**Putting one on a page.** Editors add a **Form** block to a sections area. In your own HTML, mark where it goes with its
short name:

```html
<form data-cms-form="contact"></form>   <!-- or <div data-cms-form="contact">, which gets the form inside -->
```

`renderPage` draws it on the server, so it works without JavaScript (the browser then gets a plain thank-you or error
page back). With the page script it is sent in place: errors appear beside the fields and the thank-you message replaces
the form. Frameworks get the HTML from `await cms.formHtml('contact')` (every value in it is escaped) and render it with
`{@html}` inside `<div data-cms-form="contact">`; see the SvelteKit example's `Form.svelte`. Style it with `.cms-form`,
`.cms-field`, `.cms-half`, `.cms-error` and `.cms-form-submit`; `/cms/sections.css` has a plain default (the page script
adds it).

**Spam.** Every form has a box people never see (bots fill it in), and a signed time it was shown: anything sent within
3 seconds is a bot. Both are told it worked and nothing is kept. One address can send 10 responses an hour, and a form
takes at most 300 an hour from everyone. There is no CAPTCHA, so nothing from another company loads.

**Responses** are read on the form's **Responses** tab: newest first, marked **New** until you open them (each person has
their own), with **Mark all as seen** and **Download spreadsheet** (CSV; cells that a spreadsheet could take for a
formula are made plain text). The dashboard's home page counts new responses.

- Publishers and admins read every form's responses; editors build forms, and read a form's responses only when it names
  them under **Who else can read the responses**. API tokens never read responses.
- Only publishers and admins choose who is emailed about new responses (needs the `mail` option), whether the answers go
  in the email (off by default: the email says there is a new response and links to it), who else reads them, and how
  long they are kept (until deleted, or 30 days to two years; older ones are removed automatically).
- Publishers and admins delete single responses, all of a form's responses, or the form with its responses.
- Visitors' addresses are not stored with responses.

The API (signed in, never tokens): `GET/POST /api/forms`, `GET/PUT/DELETE /api/forms/<id>`, `GET /api/forms/<id>/responses`
(`?offset=`), `POST /api/forms/<id>/responses/seen` (`{ ids }` or `{ all: true }`), `DELETE /api/forms/<id>/responses[/<id>]`
and `GET /api/forms/<id>/responses.csv`; a file: `GET /api/forms/<id>/responses/<id>/files/<field name>`. Visitors send to
`POST /api/form/<short name>` (JSON or an ordinary form post; `multipart/form-data` for forms with files).

## Search engines: structured data, several languages, redirects

**Structured data (JSON-LD).** With the `seo` option, the home page gets `WebSite` data (and `Organization` if you set
`seo.organization: { name, logo, sameAs: [...] }`). Collection item pages get an `Article` (or `BlogPosting`, `NewsArticle`,
`WebPage`: set `seo.schemaType` on the collection) with headline, description, image, dates, address and publisher. Set
`seo.author` to a text field, or a relation to a collection with a title field, to include an author. Nothing is emitted for
drafts, previews or noindex pages, and data is escaped so it cannot end the script block. Every other page also gets
`BreadcrumbList` data (the home page, then the page), which search results show as the path to the page.

**SEO checklist.** The SEO screen's **Check every page** reads each published page as visitors get it and lists what to
improve, worst first: a missing, short or long title (30 to 60 characters) or description (70 to 160), titles or
descriptions used on two pages, no main heading or several, empty, repeated or skipped heading levels, pictures without
a description (alt text), pages hidden from search engines, and pages with little text. The dialog for a page's
settings (on the SEO screen, or SEO on the page's editing bar) shows the same checklist and updates it as you type. A
page's settings can hold a **focus keyword**: the checklist then says whether it is in the title, description, main
heading, first paragraph and address. The keyword is stored with the page's other SEO settings (it is published with
them, but not put on the page). The checklist reads pages as they are served, so a site whose pages do not pass through
`renderPage` is checked with its fallback HTML.

Products, events and questions are described too:

```js
products: {
  fields: { name: 'text', price: 'number', stock: { type: 'select', options: ['InStock', 'OutOfStock', 'PreOrder'] }, sku: 'text' },
  seo: { url: '/shop/{slug}', schemaType: 'Product', price: 'price', currency: 'GBP', availability: 'stock', sku: 'sku' },
},
events: {
  fields: { title: 'text', starts: 'date', ends: 'date', venue: 'text' },
  seo: { url: '/events/{slug}', schemaType: 'Event', startDate: 'starts', endDate: 'ends', location: 'venue' },
},
guides: {
  fields: { title: 'text', faq: { type: 'list', fields: { question: 'text', answer: 'rich' } } },
  seo: { url: '/help/{slug}', faq: 'faq' }, // or { field, question, answer } for other sub-field names
},
```

A product's `availability` is a yes/no field (in stock or not) or a select whose options are schema.org names (`InStock`,
`OutOfStock`, `PreOrder`, `BackOrder`, `Discontinued`, `LimitedAvailability`, `SoldOut`); `brand` is a text field or a relation.
An event's `location` is a text field or a relation; an event without a start date is not described. `seo.faq` adds a `FAQPage`
block beside the item's own data (rich answers as plain text), from any collection.

**Languages.** `languages: ['en', 'fr']` (the first is the default). Editors open `/fr/…` (or a page with `<html lang="fr">`)
and edit as usual; translations are saved next to the original (`headline` and `headline@fr`). Anything not yet translated shows the
default language. Page SEO settings, canonical addresses, `hreflang` links and the sitemap are all per language. Your site must serve
the pages under the `/fr/` prefix (see `example/server.js`).

Collection items are translated too. Text, rich text, sections, links and pictures (and lists holding them) are translated by
default; numbers, dates, choices, relations and the rest are the same in every language. Set `translate: false` on a field to share it,
or `translate: true` on one to translate it. In the dashboard an item has a language switch: the French view shows only the
translated fields, with the English text under each, and anything left empty shows English. Each translation is published, scheduled,
reviewed and unpublished on its own, and can have its own address (`/fr/blog/pain-de-seigle`); the default language's slug
finds the item in every language. Lists, items and `data-cms-href` links on a `/fr/` page use French, and so do the sitemap,
canonical and `hreflang` links. Pages made on the Pages screen are translated by opening them under `/fr/` and editing as usual.
On the server, pass `lang` to `cms.find()` and `cms.findBySlug()` (`/cms/api/public/<collection>?lang=fr` for the public API);
with a database, each language has its own search index. The MCP tools take `lang` for an item's translation.
`lang` is a reserved field name.

**Redirects.** The dashboard's Redirects tab (publishers) sends an old address to a new path or `https` address (301, 302, 307 or 308).
`cms.renderPage()` returns `{ redirect: { to, status } }`; for addresses that have no page at all, call `cms.redirect(url)` where you
handle "not found". Loops, paths under `/cms` and non-https targets are refused. To move a whole folder, end the old address with
`/*`: `/blog/*` sends `/blog` and everything under it. End the new address with `/*` too to keep the rest of the address
(`/blog/*` to `/news/*` sends `/blog/2024/bread` to `/news/2024/bread`), or leave it off to send them all to one page. An exact
address wins over a folder, and a deeper folder over a shallower one.

**Addresses not found.** The Redirects tab also lists addresses visitors asked for that do not exist, most asked for
first, each with up to three pages of the site whose address looks like it (the same last part in another folder, or a
close spelling) and a button to redirect there. Only the address (no query string) and how often it was asked for are
kept: never who asked or where they came from. Probes for other software (`.php`, `/wp-login`, `.env`...) are left out,
the list holds at most 1000 addresses, addresses not asked for in 90 days drop off, and adding a redirect takes an
address off. `toNode` notes your site's own 404 answers, and `renderPage` notes items that do not exist; elsewhere call
`cms.notFound(url)` where you answer "not found". `notFoundLog: false` turns it off.

## Moving from WordPress

Declare the collections first (posts, and the categories, tags and authors they point to: see Categories and tags), then
bring the old site in from its export file (WordPress: Tools → Export → All content) or, for what the public can read,
straight from the live site's REST API:

```bash
npx contentment import-wordpress export.xml --config contentment.config.js --as you@example.com --uploads ./wp-content/uploads --dry-run
npx contentment import-wordpress export.xml --config contentment.config.js --as you@example.com --uploads ./wp-content/uploads
npx contentment import-wordpress https://old.example.com --config contentment.config.js --as you@example.com --publish
```

- **Posts** go into `posts` (`--collection` for another): title, content (the first rich text or sections field, or one
  named body or content), excerpt (a field named excerpt, summary, intro or description), date, featured picture (an
  image field), category and tags (relation fields to collections whose names have "categ" and "tag" in them) and author
  (a relation to an authors collection, which gets one item per author, or a text field named author). Code can choose:
  `cms.importWordPress(source, { fields: { body: 'content', author: null } })`.
- **Pages** go to the Pages screen, at their old addresses. **Categories and tags** become items of their collections,
  with the same slugs. Uncategorized is left out.
- **Pictures and files** are read from a copy of `wp-content/uploads` (`--uploads`) or downloaded from their public
  addresses, then checked exactly like uploads: kinds this site does not take (SVG, for one) are skipped and reported.
  Each keeps its old place as its readable address (`/cms/media/2023/05/bread.jpg`). Pictures and links inside posts
  are pointed at their new addresses; block comments, shortcodes and responsive copies are dropped, and all HTML is
  cleaned as for any rich text.
- **Authors** whose email belongs to someone here own their posts; otherwise the importing person does.
- Everything comes in as **drafts**, shared with everyone who edits, unless `--publish`: then what was published in
  WordPress is published here with its original date, and **redirects** (301) are added from the old addresses of posts
  and category pages (`--no-redirects` to skip). Private, trashed and other kinds of WordPress posts are not imported.
- **Run it again safely**: anything whose slug (or file address) is already here is left as it is. `--dry-run` reports
  what would be added without changing anything, and `--json` prints the report.

The person named by `--as` must be a publisher or admin here (with your own `auth`, any address is accepted).

## Telling other systems: webhooks and onPublish

```js
createCMS({
  webhooks: [{ url: 'https://example.com/hooks/rebuild', secret: 'at least 16 characters, kept private', events: ['published', 'unpublished', 'deleted'] }],
  onPublish: (event) => { /* e.g. revalidate a framework cache */ },
});
```

Each event is a JSON `POST` `{ event, kind: 'page'|'item', key | collection, id, slug, url, by, at }`. Check it with the headers
`x-contentment-timestamp` and `x-contentment-signature: sha256=` + HMAC-SHA256(secret, `${timestamp}.${body}`) (reject old timestamps).
The first attempt is waited for (up to 5 seconds). A failed delivery is kept in storage and tried again after 1 second, 10 seconds,
1 minute, 10 minutes and 1 hour, by whichever server checks first, so a restart or deploy does not lose it. Addresses must be https
(http only for localhost).

**Scheduled** publications send `published` (with `scheduled: true`) once they go live, unless they were cancelled first. Each server
checks every 30 seconds and when it answers a request, and only one sends each event, so an event can arrive up to about 30 seconds
late. Serverless hosts, which only run while answering, should also call `await cms.sendDue()` from a scheduled job (every minute,
say) so that events are sent on quiet sites. Events are only noted for schedules made while webhooks or `onPublish` are set.

## Frameworks

See [docs/frameworks.md](docs/frameworks.md): Express, Hono, Next.js and SvelteKit were run (see the SvelteKit example in `example/sveltekit-charity`); Astro, Nuxt and others are written out but untested.

## Running a team: limits, review, activity, backups, single sign-on

**Limits (scopes).** Roles say what someone may do; a limit says where. In the dashboard (Users, then Limits) choose the collections
a person can work in and which page content they can touch: everything, nothing, or keys that start with certain text (`blog.`).
Within a collection they can be given all items, only the items they add, or chosen items (with chosen items they cannot
add new ones). Pages made on the Pages screen are items of the `site-pages` collection, so single pages are limited the same
way. Files: everyone who edits can see and use every upload; a limit can let them change and remove only their own
uploads, or none (no uploading either). Admins are never limited. API tokens can be limited too (and can only narrow their
owner's limits). With host logins, return a scope from `auth.getUser`; an unreadable scope means no access:

```js
scope: {
  collections: ['posts', 'site-pages'],
  pages: ['blog.'],                                      // page content: keys starting with these
  items: { posts: 'own', 'site-pages': ['<item id>'] }, // or { ids: [...], own: true }
  media: 'own',                                          // or false
}
```

**Drafts are personal.** Changes to page content and collection items are saved as the person's own draft: they see it
on the page and in the dashboard, everyone else keeps seeing what is published. A new item is seen only by the person
who made it until they share or publish it. To show a draft to others, press **Share…** (on the selected field, on Text
content, or in an item's side menu): with everyone who edits, or with chosen people by email. Drafts shared with you
appear under the field, on Text content and in item lists, where you can take one as your own draft or, as a publisher,
publish it. Asking for a review shares the draft with publishers. Discarding throws away only your own draft (an item
nobody else has drafts of is deleted instead), and unpublishing an item keeps what was live as a draft everyone can see.

**Nothing typed is lost.** Text typed on the page or in an item's form is kept in the browser as it is typed, and saved
as the person's draft once typing pauses for three seconds (finishing an edit or pressing Save draft saves at once, as
before). If a tab closes, the browser crashes or the connection drops before then, the next visit offers the typing back
(**Restore** saves it as a draft, **Discard** forgets it). New items are kept in the browser only, until their first
save. What is kept belongs to the person signed in: it is dropped when someone else signs in on that browser, cleared on
signing out, and forgotten after a week.
An API token works on the drafts of the person it belongs to. Preview links show the drafts of whoever made the link.
Through the API: `POST …/share` (on `/entries/<key>` or `/collections/<name>/items/<id>`) with
`{ "with": "all" | ["a@x.com"] | "none" }`, and `from: "<email>"` on publish (and on review/decline) to act on someone
else's shared draft. Drafts saved before 0.14 were shared by everyone, so they carry over as drafts shared with everyone
by whoever saved them last.

**Review.** Editors cannot publish. They press "Ask for review" (on a page, or on an item in the dashboard) with an optional note.
Publishers see a Review tab, and either publish (which clears the request) or "Send back" with a note. Anyone who can edit can leave
comments. Webhooks and `onPublish` get `review_requested` and `changes_requested`. Editing after asking marks the request "edited since".

**Activity.** Every successful change is recorded: who, what, where, when and (unless `audit: { ip: false }`) the address they came from.
Never passwords, tokens or content. Admins read it in the Activity tab or `GET /cms/api/audit`. Kept 365 days (`audit: { retainDays }`),
`audit: false` turns it off. Failed attempts and reads are not recorded.

The log is a chain: each entry carries a number, its own hash and the hash of the one before, so a changed, added or
removed entry shows up when it is checked (Activity → **Check the log**, `GET /cms/api/audit/verify`, or
`npx contentment verify-log`). Give it a secret kept out of storage to sign each entry, so even someone who can write to
storage cannot rebuild the chain:

```js
createCMS({ audit: { key: process.env.CONTENTMENT_AUDIT_KEY } }); // 32+ characters, e.g. openssl rand -base64 32
```

Removing the newest entries and winding the chain back is caught only against a copy of the head kept elsewhere: the
check prints it (`Head: #1234 …`), so record it from time to time. Entries from before 1.0 are counted, not checked.

**Backups and moving.** Dashboard, Backup tab, or `contentment export backup.ndjson` (`--without-users` leaves out accounts and API tokens).
One text file with content, drafts, history, uploads and redirects. To restore, or to move between files, S3 and any database:
`contentment import backup.ndjson` against the new setup (into an empty store; `--force` merges over existing data). Imports are
checked completely (every line, the key and shape of every record, the type of every upload, and a checksum) before anything is
written, and content is cleaned exactly as the API cleans it (rich text sanitised, links and pictures checked). Treat an export file
like a password: with accounts included it holds password hashes. Not included: two-step sign-in secrets (people turn two-step sign-in
on again after an import), sessions, login limits, previews, the activity log, resized copies (made again on demand). Collections must
be in the configuration you import into. The checksum finds damage and edits, but a file someone built on purpose can still contain
accounts and settings, so import only files you made.

**Single sign-on (OpenID Connect).** Google, Microsoft Entra ID, Okta, Auth0, Keycloak and the like:

```js
createCMS({
  origin: 'https://example.com',   // required: the return address is https://example.com/cms/api/sso/callback
  sso: { issuer: 'https://accounts.google.com', clientId: '…', clientSecret: process.env.GOOGLE_SECRET,
         label: 'Google', defaultRole: 'editor', allowedDomains: ['example.com'] },
});
```

Register that return address with the provider. People with an account sign in with their verified email. Someone new gets an account (as
`defaultRole`, never admin) only if their email is in `allowedDomains` or `allowedEmails`; without `defaultRole`, only existing accounts can come in.
`onlySso: true` switches off password sign-in. `admins: false` keeps admins off single sign-on: they sign in with their password
and two-step code only, so taking over someone's provider account never gives admin access (with `onlySso`, admins are then the only
ones who use a password). An admin whose account was made through single sign-on needs a password first:
`contentment reset-password <email>`. The code flow uses PKCE, a one-time state tied to the browser, a nonce, and checks the token's signature,
issuer, audience and expiry. The provider must say the email is verified (`trustEmail: true` relaxes that for single-company Microsoft tenants,
whose tokens do not carry the flag). For Microsoft use your own tenant's issuer (`https://login.microsoftonline.com/<tenant-id>/v2.0`).
The first single sign-on ties an account to that provider identity (issuer and subject); afterwards a different identity with the same email is
refused, so a reused or claimed address cannot take the account over. People who turned on two-step sign-in in the dashboard still enter their
code after the provider signs them in.

**Single sign-on (SAML 2.0).** For providers that offer SAML rather than OpenID Connect (Okta, Microsoft Entra ID, Google Workspace,
OneLogin, ADFS, JumpCloud and others). Install the optional package that checks signed XML (`npm install @node-saml/node-saml`), then:

```js
createCMS({
  origin: 'https://example.com',
  sso: {
    saml: {
      entryPoint: 'https://idp.example.com/sso/saml',   // the provider's sign-in (SSO) address
      idpIssuer: 'https://idp.example.com/entity',       // the provider's entity ID
      idpCert: process.env.SAML_IDP_CERT,                // its signing certificate (PEM), or a list while it rotates
    },
    label: 'Okta', defaultRole: 'editor', allowedDomains: ['example.com'],
  },
});
```

Give the provider this site's metadata address, `https://example.com/cms/api/sso/metadata`, or enter by hand: entity ID (audience) that
same address, and reply (ACS) address `https://example.com/cms/api/sso/callback`, HTTP-POST. Ask for the NameID as an email address or a persistent
id; with a persistent id, send the email as an attribute (`email`, `mail` and the usual Microsoft and LDAP names are found; `emailAttribute`
names another). `entityId` and `nameIdFormat` change what the site asks for. `label`, `defaultRole`, `allowedDomains`, `allowedEmails`,
`onlySso` and `admins` work as above; the provider is your own directory, so its email addresses count as verified.
Only assertions signed with that certificate are accepted, addressed to this site, within their time limits, in answer to a request this site
made in the last 10 minutes. Each request and each assertion works once, even across several servers. The provider posts its answer from
its own site, so no cookie comes with it. The browser is then sent on to `/cms/api/sso/finish`, and only the browser that started the
sign-in can finish it there. `npx contentment doctor` checks that the package is installed. Signing out of the provider does not sign people out here
(no single logout), and encrypted assertions are not supported.

## Let an AI agent edit your content (MCP)

`contentment-mcp` is an [MCP](https://modelcontextprotocol.io) server, so Claude and other agents can read and edit
your content: page text, collection items, SEO settings and uploads. It talks to your site's normal API with an
**API token**, so roles, validation, HTML sanitising and edit-conflict checks all still apply.

1. In the dashboard, open **Account → API tokens** and create a token. Choose the access:
   - **Read only**: the agent can look but not change anything.
   - **Edit drafts** (recommended): the agent saves drafts; a person reviews and publishes.
   - **Edit and publish**: the agent can also publish. Only if you trust the task.
   A token never has more access than the person who made it, is shown once, expires (90 days by default)
   and is revoked from the same screen. Changing that person's password or disabling them ends it too.
2. Add the server to your MCP client:

```json
{ "mcpServers": { "contentment": {
  "command": "npx", "args": ["contentment-mcp"],
  "env": { "CONTENTMENT_URL": "https://example.com/cms", "CONTENTMENT_TOKEN": "cmt_..." } } } }
```

Optional `CONTENTMENT_MCP_UPLOAD_DIR=/some/folder` lets the agent upload files from that folder only
(symlinks out of it are refused); otherwise it can only send file data directly.

| Access | Tools |
|---|---|
| all | `site_info`, `list_content`, `get_content`, `list_items`, `get_item`, `list_versions`, `list_media`, `get_page_seo` |
| edit drafts | `set_content`, `set_page_seo`, `create_item`, `update_item`, `delete_item` (never-published only), `upload_media` |
| edit drafts | also `restore_version` (puts an older version back as the draft) |
| publish | `publish_content`, `publish_item`, `unpublish_item` (also accept a future time to schedule), `delete_media` |
| admin | `list_users`, `update_user` (role editor or publisher, disable, limits), `get_activity_log` |

The **admin** level exists for tasks like “disable Sam's account”. It cannot make admins, set passwords or change
two-step sign-in, and it cannot edit its own owner: those stay in the dashboard. Collections and their fields are
set in your site's code (the `collections` option), so an agent changes them by editing that code in your
repository, not through MCP. Give admin tokens short lives and only when needed.

Tools the token cannot use are not offered. The agent is told that site text is untrusted data, and that it
may only publish when you ask. Edits are credited in history as `you@example.com via <token name>`.

**Things to know:**
- A token is a password for the agent. Put it in the MCP client's environment, never in code or chat.
- Text an agent reads from your site can contain instructions written by someone else (a comment, a
  pasted page). The “edit drafts” level means a manipulated agent can only create drafts you can review.
- Tokens work with built-in logins. With `auth` (your own logins), your `getUser` receives the
  `Authorization` header and can accept your own tokens; the MCP server works unchanged.
- The server needs `CONTENTMENT_URL` to be the same address editors use (or your `origin` option).

### Connect from Claude, ChatGPT and other apps without a token file (hosted MCP)

Instead of running `contentment-mcp` on your own computer, your site can offer an MCP address that AI apps
connect to directly, signing in with OAuth. Turn it on (it needs built-in logins and your public `origin`):

```js
createCMS({ origin: 'https://example.com', mcp: true, /* ... */ });
```

Then add `https://example.com/cms/mcp` as a custom connector in the AI app. It will open a page on your site where
the person signs in, sees which app is asking, chooses **Read only / Edit / Edit and publish** (admins also get
**Admin**), and allows or cancels. The app then gets a one-hour token it renews quietly; the connection shows under
**Account → API tokens** as “AI app: …” and removing it stops everything it was given at once.

- Uses OAuth 2.1 with PKCE (S256 only) and rotating refresh tokens. Client registration is stateless: the app's
  details are signed with your site's secret, so strangers registering writes nothing to your storage.
- Only `https` return addresses (or `http` on localhost) are accepted, and the app is shown the exact address it is sent to.
- Requests from other websites' browsers are refused (`mcp: { allowedOrigins: ['https://tool.example'] }` adds exceptions).
- Any app can register under any name, so the consent page shows where access goes (the app's return address) in large type and says the name is unchecked. To allow only apps you know, list their return hosts: `mcp: { redirectHosts: ['claude.ai'] }` (apps on this computer, `localhost`, are always allowed).
- Until you list them, giving an app admin access asks for your password (or your two-step code, if you use one) again on the consent page. A page that tricked you into opening the link cannot type that for you.
- Some apps look for sign-in details at `/.well-known/oauth-protected-resource/cms/mcp`. If yours does, route
  `/.well-known/oauth-*` to `cms.handle` too (it answers them). Most apps follow the address in the `401` reply and need nothing.
- The hosted endpoint cannot read files from a folder, so `upload_media` takes file data only.
- Apps that accept a stream (Streamable HTTP, `Accept: text/event-stream`) get the answer as server-sent events.
  While a tool runs they get `notifications/progress` for the call's `progressToken` (every 10 seconds at least,
  `mcp: { heartbeatMs }` to change it), so long tools are not given up on, and a comment keeps quiet connections
  open through proxies. Other clients get plain JSON as before. There is no separate GET stream: the server never
  starts a conversation itself.

## For AI agents and scripts

`AGENTS.md` and `llms.txt` ship in the package; point your coding agent at `node_modules/contentment/AGENTS.md`
(or copy it into your project's `AGENTS.md` / `CLAUDE.md`). The CLI prints JSON an agent can act on:

    npx contentment scan site/ --config contentment.config.js --json   # markup problems, with fixes
    npx contentment describe --config contentment.config.js            # collections, fields, SEO setup
    npx contentment doctor --config contentment.config.js              # storage, users, cookies, SEO checks
    npx contentment list                                               # all entries, drafts included

`scan` needs no storage. It finds invalid or reserved keys, type clashes between pages, nested or misplaced
`data-cms`, lists without a `<template>`, and unknown collections, fields, filters and sorts (with `--config`).
All commands exit with code 1 when they find a problem.

## Signing in: passkeys, email codes, two-step sign-in and password reset (built-in logins)

**Two-step sign-in:** each person turns it on under **Account → Two-step sign-in**: scan a QR code with any
authenticator app (Google Authenticator, 1Password, Authy…), confirm one code, and save the 10 one-time recovery
codes. Sign-in then asks for a code after the password. A code works once, wrong guesses are limited (5 per 15
minutes), and tokens cannot touch these settings. Lost phone? An admin can press **Reset two-step** on the Users
tab, or run `contentment reset-2fa <email>`. The secret is stored in the user's record, so keep storage private.

**Ways in:** built-in logins offer a password and passkeys by default. `signIn` chooses:

```js
createCMS({ signIn: { methods: ['password', 'email', 'passkey'] } });
```

- `password`: email and password (with the rules below).
- `email`: a 6-digit code sent by email. It works once, for 10 minutes, with 5 guesses at most; the page answers the same
  whether or not the address has an account. Needs `mail`. Without `password`, people are added without one and sign in
  this way.
- `passkey`: sign in with a fingerprint, face or device PIN (WebAuthn), with no email or password typed. People add
  passkeys under **Account → Passkeys** (a recent sign-in, or the password again, is needed to add one). Passkeys are tied
  to your site's address (`origin`), must check the person (not only the device), and skip the two-step code. Passkeys
  cannot be the only way in: people need another way to sign in before they can add one. An admin can **Remove passkeys**
  on the People screen, or run `contentment reset-passkeys <email>`.

Two-step codes (below) still apply after a password or an email code. Single sign-on rules (`onlySso`) apply to every way.

**Password rules:** new passwords need 12 or more characters unless you say otherwise. `passwords` sets the rules:

```js
createCMS({ passwords: { minLength: 10, uppercase: true, numbers: true } }); // also lowercase, symbols
```

`minLength` goes from 8 to 128. Existing passwords keep working; the rules apply when one is set or changed, and the
dashboard says what is needed beside each new-password box.

**Email (sign-in codes and password reset):** give `mail` one of these, and `origin` (used in links):

```js
import { mailFromEnv } from 'contentment';
createCMS({ origin: 'https://example.com', mail: { from: 'Site <cms@example.com>', resend: { apiKey: process.env.RESEND_API_KEY } } });
createCMS({ origin: 'https://example.com', mail: { from: 'cms@example.com', smtp: process.env.SMTP_URL } }); // npm install nodemailer
createCMS({ origin: 'https://example.com', mail: { from: 'cms@example.com', smtp: { host, port: 587, secure: false, user, pass } } });
createCMS({ origin: 'https://example.com', mail: { send: ({ to, subject, text }) => myProvider.send({ to, subject, text }) } });
createCMS({ origin: 'https://example.com', mail: mailFromEnv() }); // CONTENTMENT_MAIL_FROM + _RESEND_API_KEY or _SMTP_URL
```

SMTP on port 587 must upgrade to an encrypted connection (`requireTLS`). Keep keys and passwords in environment variables.

The sign-in page then shows **Forgot password?**. The link works once, for an hour, and signing out everywhere
follows. The page answers the same whether or not the address has an account. Without `mail`, an admin sets
a password in the Users tab, or run `contentment reset-password <email>`.

Login, two-step, reset, token-failure, form and hosted-MCP limits are kept in storage, so they hold across several servers.
Each counted attempt is a write; to keep them elsewhere (for instance Redis), give a store:

```js
createCMS({
  rateLimits: {
    store: {
      // Add one and return the count; a new key (or one whose window is over) starts a window of windowMs.
      async hit(key, windowMs) {
        const n = await redis.incr(key);
        if (n === 1) await redis.pexpire(key, windowMs);
        return n;
      },
      clear: (key) => redis.del(key),
    },
  },
});
```

Keys are hashed, so the store never sees an email or address. A count it cannot give counts as over the limit, and each
server still turns away floods by itself before asking the store.

## Check it against your own storage

I tested S3 against a local emulator, not real AWS or R2. The whole suite can run against yours, in a scratch
bucket or with a throwaway prefix (each test uses its own prefix and cleans nothing it did not create):

    TEST_STORAGE='{"type":"s3","endpoint":"https://<account>.r2.cloudflarestorage.com","region":"auto","bucket":"scratch","accessKeyId":"…","secretAccessKey":"…"}' npm test
    TEST_STORAGE='{"type":"mariadb","host":"…","user":"…","password":"…","database":"scratch"}' npm test

Everything should pass. If the first thing to fail is "ignores conditional writes", the provider cannot be used.

## Logins: built in, or your own

**Built in** (default): create the first admin with `contentment create-user`, then manage
people in the dashboard.

**Your site's logins:** pass `auth`. Contentment then stores no accounts or passwords.

```js
const cms = createCMS({
  auth: {
    // Return { id, email, role } for someone allowed to edit, otherwise null.
    async getUser(request, context) {
      const user = await mySessions.lookup(request.headers.get('cookie'));
      return user?.canEdit ? { id: user.id, email: user.email, role: 'publisher' } : null;
    },
    loginUrl: '/login',
    logoutUrl: '/logout',
  },
});
```

- `context.req` is the Node request when you use `toNode` (useful for `req.session` or `req.user`,
  if your session middleware is mounted first).
- Your login must be cookie-based. Tokens kept in `localStorage` are not sent by the editor.
- You own password rules, 2FA, lockout and sign-out. Return `null` for anyone unsure.
- Every page view makes one extra request to check who is signed in.

## What is stored

Paths are file names, bucket keys or values of the `k` column.

| Path | Contents |
|---|---|
| `entries/` | one file per content item: draft, live and scheduled versions |
| `history/<item>/` | one file per replaced version (the last 50 are kept, including the live one) |
| `users/`, `sessions/` | one file per account and per login |
| `media/`, `meta/` | each upload and its details |
| `items/<collection>/`, `slugs/`, `schema/` | collection items, their addresses, index version |
| `settings/` | what admins set on the Settings screen |
| `forms/`, `submissions/<form>/`, `formfiles/<form>/` | forms built on the Forms screen, and what visitors sent, files included (personal details) |
| `admins.json`, `csrf.key` | list of active admins; secret for host logins |

Item and account file names are hashes. `getContent(['home.title'])` reads only those items.

## Media library

The dashboard's **Media** screen lists every upload with its size, dimensions, and upload and edit dates. Search, filter
by type and sort it; tick several files to copy their addresses, move them to a folder, duplicate or delete them
together. **Folders** (one name each, up to 60 characters) group files on the Media screen and in the picture picker,
where a list narrows to one folder; a new upload goes into the folder being looked at. Folders never change a file's
address, so moving files breaks nothing. Choose a file to:

- rename it and describe it (alt text);
- give it a readable **address** such as `/cms/media/animals/biscuit.jpg`. Earlier addresses keep working, so pages
  that already use the file never break;
- **replace** it with a new upload of the same type: every page using it shows the new file;
- **crop, turn and mirror** a picture (free shape, original, square, 4:3, 3:2, 16:9 or 4:5), and **resize** it (both with
  `sharp` installed), as a copy or in place;
- duplicate or delete it.

### The bin

Deleting a collection item, a page made on the Pages screen or a file puts it in the **bin** (Publishing → Bin) instead of
erasing it. While there it is gone for visitors, lists and searches, but keeps its history, translations and address
(a file keeps its readable addresses; pages using it show a broken file until it comes back). **Restore** brings it back
as it was, live again if it was live (a `published` webhook is sent). After the bin's days (30 by default) it is erased
for good, checked at most hourly while the site is running and whenever the bin is opened.

```js
createCMS({ bin: { days: 14 } }); // 1 to 365 days; bin: false erases at once
```

Editors see what they may delete and restore what was never published; only publishers bring back published items,
handle files, **Delete forever** one thing or **Empty bin**. The bin goes with exports and backups, checked and cleaned
on import like everything else. API: `GET /cms/api/bin`, `POST /cms/api/bin/items/<collection>/<id>/restore`,
`POST /cms/api/bin/media/<id>/restore`, `DELETE /cms/api/bin/items/<collection>/<id>`, `DELETE /cms/api/bin/media/<id>`
and `DELETE /cms/api/bin` (empty).

**From a web address** downloads a file on the server and checks it like any upload. Only public internet addresses
on the standard ports are fetched: the server refuses its own and private network addresses (checked again after every
redirect), and the size limit applies.

The API: `PATCH /api/media/<id>` (`name`, `alt`, `path`), `PUT /api/media/<id>/file` (the new file as the body),
`POST /api/media/<id>/resize` (`width`, `copy`), `POST /api/media/<id>/edit` (`rotate`: 0, 90, 180 or 270 clockwise,
`flip`: mirror left to right, `crop`: `{ left, top, width, height }` measured on the turned picture, `copy`), `POST /api/media/<id>/duplicate` and `POST /api/media/from-url`
(`url`, `name`).

## Roles

| Role | Can |
|---|---|
| editor | build forms, edit drafts, upload media (also from a web address), rename, describe, give addresses to, duplicate, crop and resize copies of media, restore old versions |
| publisher | also read and delete form responses, choose who is emailed about them, publish, schedule, replace, crop or resize in place and delete media |
| admin | also manage users (built-in logins only) |

## Bigger sites and several servers

- **Dashboard lists** read only the page you are looking at (25 items), ordered by last change. Searching still reads
  every item of that collection, which is fine for thousands of items but not hundreds of thousands.
- **Direct uploads to the bucket.** With media in an S3-compatible bucket, the dashboard sends files straight from
  the browser to the bucket using a short-lived signed address, then the server checks and files them. This avoids
  hosting limits on request size (for example 4.5 MB on some serverless platforms) and saves bandwidth. Add a CORS rule
  to the bucket that allows `PUT` from your site's address with the `Content-Type` header. If the browser is refused,
  the editor sees a message naming CORS. Files are checked by their real contents after upload and removed if they
  are the wrong type or size. The signed address cannot cap size by itself, so the server checks it afterwards.
- **Several instances or serverless.** Everything is stored in the shared storage, and every read of content checks the
  stored version tag, so instances do not serve each other's old content except for the `cacheMs` window (set it
  to `0` for always-fresh). To share the cache itself, pass `cache` with async `get(key)`, `set(key, {data, etag, at})`
  and `delete(key)` (for example backed by Redis). It is only used together with the stored etag, so it can make
  reads cheaper but never wrong. Login limits, sessions, reviews and everything else already live in storage.
- **Changes reach every server at once.** Give the servers a message channel they share, and each change is
  announced by its key (never its content); the others forget their copy straight away instead of after `cacheMs`:

  ```js
  import { createClient } from 'redis';
  const pub = createClient({ url: process.env.REDIS_URL });
  const sub = pub.duplicate();
  await Promise.all([pub.connect(), sub.connect()]);
  createCMS({
    invalidation: {
      publish: (message) => pub.publish('contentment', message),
      subscribe: async (onMessage) => {
        await sub.subscribe('contentment', onMessage);
        return () => sub.unsubscribe('contentment');
      },
    },
  });
  ```

  A lost message only means that server waits out `cacheMs`, so keep it as the safety net.

## Options

`storage`, `cacheMs` (how stale visitors' content may be: 5000 on S3, 0 on files), `basePath` (`/cms`),
`branding` (`{ name, logo, color, message }` for the sign-in screen and dashboard: `logo` is an https:// address or a path on your site, `color` a hex colour dark enough for white text, the default accent colour that each person can change for themselves under **Account**, `message` a line under the sign-in heading; `name` defaults to `seo.siteName`),
`adminPath` (the dashboard's address, default `/cms/admin`: for example `/editor`; the old address then answers 404), `origin`, `secureCookies` (`true`),
`maxUploadBytes` (10 MB), `bin` (`{ days: 30 }` by default, or `false`; see The bin), `uploadTypes` (see above), `passwords` (rules for new passwords, see below), `signIn` (ways in: password, email codes, passkeys, see below), `trustProxy` (proxies in front of the site, for visitor addresses), `auth`, `richText` (`{ embeds: true }` lets editors add YouTube and Vimeo videos),
`images` (`false` turns picture handling off), `languages` (`['en', 'fr']`), `webhooks`, `onPublish`, `audit`, `sso`,
`mcp` (`true` offers the hosted MCP address), `cache` (a shared cache for several instances), `updateCheck` (`true`
shows admins on the home page when a newer Contentment is out; asks npm twice a day), `customCode` (code snippets:
`true` by default, `false` turns them off, `{ approval: true }` needs a second admin for each change).

## Security checklist for production

- Serve over HTTPS and leave `secureCookies` on.
- Set `origin` to your public address, especially behind a proxy.
- Keep the storage folder outside any publicly served folder (or the bucket private), and back it up.
- Behind a proxy, set `trustProxy` to the number of proxies in front of the site; otherwise every visitor shares the proxy's address and one sign-in limit.

Built in: scrypt password hashing, hashed server-side sessions (8 hours), HttpOnly SameSite=Strict
cookies, origin and CSRF token checks, login rate limits, server-side HTML sanitising, URL scheme
checks, upload type detection by file contents (no SVG), and edit-conflict detection.

## Limits of version 0.13

What this version does not do, and what has and has not been checked:

**Not independently verified.** The security work has been checked by the project's own tests (`test/security.test.js` and
the adversarial cases in the other test files) and self-review only. There has been no independent security audit or
penetration test. Have one done before storing anything sensitive or exposing the hosted MCP endpoint widely.

**Tested only partly:**
- S3 support runs against a local S3 emulator (moto), not real AWS S3 or Cloudflare R2. The checklist is under "Check it against
  your own storage", and direct uploads need your bucket's CORS rule.
- Databases tested: MariaDB 10.11, MySQL 8.4 (through the MariaDB driver), PostgreSQL 16 and SQLite.
- Browsers: Chromium only. Frameworks run: Express, Hono, Next.js 15 and SvelteKit 3; Astro and Nuxt are documented but untried.
- Single sign-on was tested against stand-in providers (OpenID Connect and SAML), not Google, Microsoft, Okta or other real ones.
- The hosted MCP endpoint was tested with the official MCP SDK client and a scripted OAuth sign-in, not with Claude, ChatGPT or other apps themselves.
- Serverless platforms and edge runtimes have not been tried.

**Not built:**
- Forms: one file per file field, conditions on one earlier answer each (no "and"/"or"), no payments, no multi-page forms; responses
  cannot be edited, and new-response emails need the `mail` option.
- No free-form page builder: a page's layout is its own HTML. Areas marked `sections` let editors add and reorder text, pictures, columns, buttons, quotes and dividers. On the page, items' related fields and repeatable lists are edited in the dashboard.
- Pictures: cropping and resizing need `sharp` (a native module); focal points steer CSS cropping only, not the smaller copies.
- Collections and fields are defined in code; there is no screen or MCP tool to change them.
- Searching the dashboard reads every item of a collection on file and bucket storage; on a database it asks the database first.
- Limits cover page keys, collections, items and uploads; page content outside Pages-screen pages is limited by key, not by address. Reviews have one requester and any publisher approves.
- SEO: item SEO comes from fields; redirects are exact paths or whole folders (`/old/*`), not patterns;
  structured data covers the site, organisation, breadcrumbs, articles, products, events and questions; the SEO checklist reads one page at a time in the browser.
- The activity log is tamper-evident, not tamper-proof: changes are detected, not prevented, and without `audit.key` someone who rebuilds the whole chain goes unnoticed. It is pruned by age.
- Webhooks: events for scheduled publications can be up to about 30 seconds late (on serverless hosts, until `cms.sendDue()` is next called).
- The hosted MCP endpoint streams answers and progress per request, but keeps no session: a request cannot be resumed after a dropped connection, and the server never sends anything unasked. It needs built-in logins.
- Direct uploads: the signed address cannot limit size, so an editor could briefly leave an oversized object in the bucket (removed
  when finishing, or after an hour if abandoned).
- A login-limit flood of made-up emails writes short-lived records to storage (unless `rateLimits.store` keeps them elsewhere).
- Visitors' content from a bucket can be up to `cacheMs` old unless the servers share an `invalidation` channel.
- Moving content between storage types is possible with export and import (from 0.12 onward), not from versions 0.1 or 0.2.

## Licence

MIT. See [LICENSE](LICENSE).
