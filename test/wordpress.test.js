import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setup, ORIGIN } from './helpers.js';
import { PNG } from './fixtures.js';
import { convertHtml, parseWxr } from '../src/wordpress.js';

const COLLECTIONS = {
  categories: {
    fields: { name: 'text', description: 'text' },
    seo: { url: '/topics/{slug}' },
    archive: { of: 'posts', field: 'category' },
  },
  tags: { fields: { name: 'text' }, seo: { url: '/tag/{slug}' }, archive: { of: 'posts', field: 'tags' } },
  authors: { fields: { name: 'text' } },
  posts: {
    fields: {
      title: 'text',
      summary: 'text',
      date: 'date',
      cover: 'image',
      body: 'rich',
      category: { type: 'relation', collection: 'categories' },
      tags: { type: 'relation', collection: 'tags', many: true },
      author: { type: 'relation', collection: 'authors' },
    },
    seo: { url: '/blog/{slug}' },
  },
};

const OLD = 'https://old.example';
const item = (x) => `<item>
  <title>${x.title}</title><link>${x.link}</link><dc:creator><![CDATA[${x.author ?? 'anna'}]]></dc:creator>
  <content:encoded><![CDATA[${x.content ?? ''}]]></content:encoded><excerpt:encoded><![CDATA[${x.excerpt ?? ''}]]></excerpt:encoded>
  <wp:post_id>${x.id}</wp:post_id><wp:post_date_gmt><![CDATA[${x.date ?? '2021-03-04 10:00:00'}]]></wp:post_date_gmt>
  <wp:post_name><![CDATA[${x.slug ?? ''}]]></wp:post_name><wp:status><![CDATA[${x.status ?? 'publish'}]]></wp:status>
  <wp:post_type><![CDATA[${x.type ?? 'post'}]]></wp:post_type>
  ${x.url ? `<wp:attachment_url><![CDATA[${x.url}]]></wp:attachment_url>` : ''}
  ${(x.cats ?? []).map((c) => `<category domain="category" nicename="${c}"><![CDATA[${c}]]></category>`).join('')}
  ${(x.tags ?? []).map((c) => `<category domain="post_tag" nicename="${c}"><![CDATA[${c}]]></category>`).join('')}
  ${Object.entries(x.meta ?? {})
    .map(
      ([k, v]) => `<wp:postmeta><wp:meta_key><![CDATA[${k}]]></wp:meta_key><wp:meta_value><![CDATA[${v}]]></wp:meta_value></wp:postmeta>`,
    )
    .join('')}
</item>`;
const WXR = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/">
<channel>
  <title>Old bakery</title><link>${OLD}</link><wp:base_site_url>${OLD}</wp:base_site_url>
  <wp:author><wp:author_login><![CDATA[anna]]></wp:author_login><wp:author_email><![CDATA[p@x.test]]></wp:author_email><wp:author_display_name><![CDATA[Anna Baker]]></wp:author_display_name></wp:author>
  <wp:category><wp:category_nicename><![CDATA[news]]></wp:category_nicename><wp:cat_name><![CDATA[News &amp; notes]]></wp:cat_name><wp:category_description><![CDATA[What is new]]></wp:category_description></wp:category>
  <wp:category><wp:category_nicename><![CDATA[uncategorized]]></wp:category_nicename><wp:cat_name><![CDATA[Uncategorized]]></wp:cat_name></wp:category>
  <wp:tag><wp:tag_slug><![CDATA[bread]]></wp:tag_slug><wp:tag_name><![CDATA[Bread]]></wp:tag_name></wp:tag>
  ${item({ id: 10, type: 'attachment', title: 'Loaf', link: `${OLD}/loaf/`, url: `${OLD}/wp-content/uploads/2021/03/loaf.png`, meta: { _wp_attachment_image_alt: 'A loaf' } })}
  ${item({ id: 11, type: 'attachment', title: 'Logo', link: `${OLD}/logo/`, url: `${OLD}/wp-content/uploads/2021/03/logo.svg` })}
  ${item({
    id: 1,
    title: 'Rye &amp; spelt',
    slug: 'rye-and-spelt',
    link: `${OLD}/2021/03/04/rye-and-spelt/`,
    excerpt: '<p>A <b>short</b> one</p>',
    content: `<!-- wp:paragraph --><p>See <a href="${OLD}/about/">us</a> and <a href="${OLD}/2021/03/05/scones/">scones</a>.</p><!-- /wp:paragraph -->[caption id="x"]<img src="${OLD}/wp-content/uploads/2021/03/loaf-300x200.png" srcset="${OLD}/a.png 300w" alt="Loaf"> A loaf[/caption][gallery ids="1,2"]<script>alert(1)</script>`,
    cats: ['news'],
    tags: ['bread'],
    meta: { _thumbnail_id: 10 },
  })}
  ${item({ id: 2, title: 'Scones', slug: 'scones', link: `${OLD}/2021/03/05/scones/`, content: 'First line\nsecond line\n\nNew paragraph', status: 'draft' })}
  ${item({ id: 3, title: 'Secret', slug: 'secret', link: `${OLD}/secret/`, status: 'private' })}
  ${item({ id: 4, title: 'About us', slug: 'about', link: `${OLD}/about/`, type: 'page', content: '<p>We bake.</p>' })}
</channel>
</rss>`;

function uploads(t) {
  const dir = mkdtempSync(join(tmpdir(), 'wp-uploads-'));
  t.after(() => rmSync(dir, { recursive: true }));
  mkdirSync(join(dir, '2021/03'), { recursive: true });
  writeFileSync(join(dir, '2021/03/loaf.png'), PNG);
  writeFileSync(join(dir, '2021/03/logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  return dir;
}

test('reading an export file and converting WordPress HTML', () => {
  const wp = parseWxr(WXR);
  assert.equal(wp.posts.length, 4);
  assert.deepEqual(wp.categories[0], { slug: 'news', name: 'News & notes', description: 'What is new' });
  const post = wp.posts[0];
  assert.deepEqual(
    [post.title, post.excerpt, post.categories, post.tags, post.thumbnail],
    ['Rye & spelt', 'A short one', ['news'], ['bread'], '10'],
  );
  assert.equal(post.date, Date.parse('2021-03-04T10:00:00Z'));
  assert.equal(convertHtml('First line\nsecond\n\nNext'), '<p>First line<br>second</p>\n<p>Next</p>');
  const html = convertHtml(post.content, {
    media: new Map([['old.example/wp-content/uploads/2021/03/loaf.png', '/cms/media/new.png']]),
    links: new Map([['old.example/about', '/about']]),
  });
  assert.match(html, /<img src="\/cms\/media\/new.png" alt="Loaf"> A loaf/);
  assert.match(html, /href="\/about"/);
  assert.doesNotMatch(html, /wp:paragraph|gallery|caption|srcset/);
  assert.throws(() => parseWxr('<rss><channel></channel></rss>'), /not a WordPress export/);
});

test('importing a WordPress export: drafts by default, nothing twice', async (t) => {
  const { cms, api } = await setup(t, { collections: COLLECTIONS, seo: { siteUrl: ORIGIN } });
  const dir = uploads(t);
  const dry = await cms.importWordPress({ xml: WXR }, { as: 'p@x.test', uploads: dir, dryRun: true });
  assert.deepEqual([dry.posts, dry.pages, dry.terms, dry.authors, dry.files], [2, 1, 2, 1, 2]);
  assert.equal((await api('GET', '/collections/posts/items')).data.items.length, 0);

  const report = await cms.importWordPress({ xml: WXR }, { as: 'p@x.test', uploads: dir });
  assert.deepEqual([report.posts, report.pages, report.terms, report.authors, report.files, report.redirects], [2, 1, 2, 1, 1, 0]);
  assert.deepEqual(
    report.skipped.map((s) => [s.kind, s.title]),
    [
      ['post', 'Secret'],
      ['file', 'Logo'],
    ],
  );
  // Drafts, not on the site.
  assert.equal((await cms.find('posts')).items.length, 0);
  const listed = (await api('GET', '/collections/posts/items')).data.items;
  const rye = listed.find((i) => i.slug === 'rye-and-spelt');
  const v = rye.value;
  assert.equal(v.title, 'Rye & spelt');
  assert.equal(v.summary, 'A short one');
  assert.equal(v.date, '2021-03-04');
  assert.match(v.cover.src, /^\/cms\/media\/2021\/03\/loaf\.png$/);
  assert.match(v.body, /<img src="\/cms\/media\/2021\/03\/loaf\.png"/);
  assert.match(v.body, /href="\/blog\/scones"/);
  assert.doesNotMatch(v.body, /<script/);
  assert.equal(v.tags.length, 1);
  assert.ok(v.category && v.author);

  // Again, published: what is already here stays as it is.
  const again = await cms.importWordPress({ xml: WXR }, { as: 'p@x.test', uploads: dir, publish: true });
  assert.deepEqual([again.posts, again.pages, again.files], [0, 0, 0]);
  assert.ok(again.existing >= 6);
});

test('importing published, with redirects from the old addresses', async (t) => {
  const { cms } = await setup(t, { collections: COLLECTIONS, seo: { siteUrl: ORIGIN } });
  const report = await cms.importWordPress({ xml: WXR }, { as: 'p@x.test', uploads: uploads(t), publish: true });
  assert.equal(report.redirects, 2); // the published post, and the old category page (tags keep /tag/...)
  const posts = (await cms.find('posts')).items;
  assert.deepEqual(
    posts.map((p) => p.title),
    ['Rye & spelt'],
  ); // the WordPress draft stays a draft
  assert.equal(posts[0].publishedAt, Date.parse('2021-03-04T10:00:00Z'));
  assert.deepEqual(await cms.redirect(`${ORIGIN}/2021/03/04/rye-and-spelt/`), { to: '/blog/rye-and-spelt', status: 301 });
  assert.equal((await cms.redirect(`${ORIGIN}/category/news`)).to, '/topics/news');
  const page = await cms.handle(new Request(`${ORIGIN}/about`));
  assert.match(await page.text(), /We bake\./);
  assert.equal((await cms.terms('categories'))[0].count, 1);
});

test('importing from the REST API of a live site', async (t) => {
  const { cms } = await setup(t, { collections: COLLECTIONS, seo: { siteUrl: ORIGIN } });
  const asked = [];
  const data = {
    categories: [{ id: 5, slug: 'news', name: 'News', description: '' }],
    tags: [],
    media: [{ id: 9, source_url: `${OLD}/wp-content/uploads/a.png`, alt_text: 'A', title: { rendered: 'A' } }],
    posts: [
      {
        id: 1,
        slug: 'hello',
        status: 'publish',
        date_gmt: '2022-01-01T00:00:00',
        link: `${OLD}/hello/`,
        title: { rendered: 'Hello &#8211; world' },
        content: { rendered: '<p>Hi</p>' },
        excerpt: { rendered: '<p>Short</p>' },
        author: 1,
        categories: [5],
        tags: [],
        featured_media: 9,
      },
    ],
    pages: [],
  };
  const getJson = async (u) => {
    asked.push(u);
    const { pathname, searchParams } = new URL(u);
    if (pathname.endsWith('/users')) throw Object.assign(new Error('401'), { status: 401 });
    return searchParams.get('page') === '1' ? (data[pathname.split('/').pop()] ?? []) : [];
  };
  const report = await cms.importWordPress(
    { url: OLD },
    { as: 'p@x.test', getJson, getFile: async () => PNG, publish: true, fields: { author: null } },
  );
  assert.deepEqual([report.posts, report.terms, report.files], [1, 1, 1]);
  assert.ok(asked.every((u) => u.startsWith(`${OLD}/wp-json/wp/v2/`)));
  const [post] = (await cms.find('posts')).items;
  assert.equal(post.title, 'Hello – world');
  assert.equal(post.summary, 'Short');
});

test('the importer must be a publisher here when people sign in to Contentment', async (t) => {
  const { cms } = await setup(t, { collections: COLLECTIONS, auth: undefined });
  await assert.rejects(cms.importWordPress({ xml: WXR }, { as: 'nobody@x.test' }), /No one signs in as/);
  await assert.rejects(cms.importWordPress({ xml: WXR }, {}), /Say who is importing/);
});
