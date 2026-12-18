import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createCMS, toNode, storageFromEnv } from '../src/index.js';

const port = Number(process.env.PORT || 3000);
// secureCookies:false is ONLY for local http. Leave it at the default in production.
const cms = createCMS({
  storage: storageFromEnv(),
  secureCookies: false,
  // Lets AI apps connect over MCP (set CONTENTMENT_MCP=1). Needs the public address of the site.
  ...(process.env.CONTENTMENT_MCP && { mcp: true, origin: `http://localhost:${port}` }),
  seo: { siteUrl: `http://localhost:${port}`, siteName: 'Example bakery', pages: ['/'], organization: { name: 'Example bakery' } },
  search: true, // a search page for visitors at /search
  comments: { collections: ['posts'] }, // visitors comment on blog posts; publishers approve them (Comments screen)
  languages: ['en', 'fr'], // pages also work under /fr/ ; editors translate by editing the French page
  richText: { embeds: true }, // lets editors add YouTube and Vimeo videos
  // Pages editors create in the dashboard (Pages, then New page) are built in. Contentment answers at each page's own
  // address, inside this template (without one, a plain page).
  pages: { template: new URL('./page.html', import.meta.url) },
  collections: {
    authors: { label: 'Authors', fields: { name: { type: 'text', required: true }, bio: 'text' } },
    posts: {
      label: 'Blog posts',
      fields: {
        title: { type: 'text', required: true },
        author: { type: 'relation', collection: 'authors' },
        image: 'image',
        date: 'date',
        body: 'rich',
        // Repeatable blocks: editors add as many as they like.
        extras: { type: 'list', label: 'Extra sections', max: 10, fields: { heading: 'text', text: 'rich' } },
      },
      sort: '-date',
      seo: { url: '/post?slug={slug}' },
      feed: true, // RSS at /feed/posts.xml, Atom at /feed/posts.atom
    },
  },
});
const handle = toNode(cms);

createServer((req, res) =>
  handle(req, res, async () => {
    const { pathname } = new URL(req.url, 'http://localhost');
    // /fr/about and /about are the same page in two languages; the library works out which from the address.
    const page = { '/': './index.html', '/post': './post.html' }[pathname.replace(/^\/fr(?=\/|$)/, '') || '/'];
    if (!page) {
      // Old addresses that no longer have a page: the dashboard's Redirects tab sends visitors on.
      const moved = await cms.redirect(req.url);
      if (moved) {
        res.statusCode = moved.status;
        res.setHeader('location', moved.to);
        return res.end();
      }
      res.statusCode = 404;
      return res.end('Not found');
    }
    const source = await readFile(new URL(page, import.meta.url), 'utf8');
    const { html, status, redirect } = await cms.renderPage(source, { url: req.url });
    if (redirect) {
      res.statusCode = redirect.status;
      res.setHeader('location', redirect.to);
      return res.end();
    }
    res.statusCode = status;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(html);
  }),
).listen(port, '127.0.0.1', () => console.log(`Site: http://localhost:${port}  Dashboard: http://localhost:${port}/cms/admin`));
