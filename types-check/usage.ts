// Not under test/, so node --test does not run it. Checked with `npm run types`: the README examples must type-check, and common mistakes must not.
import { createServer } from 'node:http';
import { createCMS, toNode, storageFromEnv, type CMS, type CMSOptions, type Item } from 'contentment';

const options: CMSOptions = {
  storage: { type: 'file', dir: './cms-data' },
  origin: 'https://example.com',
  trustProxy: 1,
  seo: { siteUrl: 'https://example.com', siteName: 'Example', pages: ['/', '/about'] },
  languages: ['en', 'fr'],
  richText: { embeds: true },
  collections: {
    authors: { fields: { name: { type: 'text', required: true }, bio: 'text' } },
    posts: {
      label: 'Blog posts',
      fields: {
        title: { type: 'text', required: true },
        body: 'rich',
        cover: 'image',
        category: { type: 'select', options: ['news', 'recipes'] },
        author: { type: 'relation', collection: 'authors' },
        steps: { type: 'list', fields: { text: 'text', photo: 'image' } },
      },
      seo: { url: '/blog/{slug}', schemaType: 'BlogPosting', author: 'author' },
    },
  },
  webhooks: [{ url: 'https://example.com/hook', secret: 'a-long-enough-secret', events: ['published'] }],
  onPublish: (e) => {
    if (e.kind === 'item') console.log(e.collection, e.slug);
    else console.log(e.key);
  },
  sso: { issuer: 'https://accounts.google.com', clientId: 'id', clientSecret: 'secret', admins: false },
  mcp: { redirectHosts: ['claude.ai'] },
};

const cms: CMS = createCMS(options);
createCMS({ storage: storageFromEnv() });
createCMS({ storage: { type: 's3', bucket: 'b', accessKeyId: 'k', secretAccessKey: 's', media: { type: 'file' } } });
createCMS({ storage: { type: 'postgres', url: 'postgres://localhost/site' } });
createCMS({ storage: { type: 'sqlite', file: './cms-data/cms.db' } });
createCMS({ auth: { getUser: async () => ({ id: 1, role: 'editor', scope: { collections: ['posts'] } }) } });

createServer(toNode(cms, { onError: (err, req) => console.error(req.url, err) })).listen(3000);
createServer((req, res) => toNode(cms)(req, res, () => res.end('page')));

async function pages() {
  const response = await cms.handle(new Request('https://example.com/cms/api/content'), { ip: '127.0.0.1' });
  if (response) console.log(response.status);
  const { html, status } = await cms.renderPage('<h1 data-cms="home.title">Hi</h1>', { url: '/' });
  console.log(html.length, status);
  const content = await cms.getContent(['home.title', 'home.photo']);
  const photo = content['home.photo'];
  if (photo?.type === 'image') console.log(photo.value.src, photo.value.alt);
  const { items, total } = await cms.find('posts', { where: { category: 'news' }, sort: '-publishedAt', limit: 10, expand: 'author' });
  const first: Item | undefined = items[0];
  console.log(first?.slug, total);
  interface Post extends Item {
    title: string;
  }
  const post = await cms.findBySlug<Post>('posts', 'hello');
  console.log(post?.title.toUpperCase());
  const meta = await cms.metadata('/blog/hello', { title: 'Fallback' });
  console.log(meta.title, meta.canonical, meta.status);
  const moved = await cms.redirect('/old');
  if (moved) console.log(moved.to, moved.status);
  await cms.close();
}
void pages();

// Mistakes the types should catch.
// @ts-expect-error unknown storage type
createCMS({ storage: { type: 'memory' } });
// @ts-expect-error select needs options
createCMS({ collections: { c: { fields: { kind: { type: 'select' } } } } });
// @ts-expect-error admin is never a default role for single sign-on
createCMS({ sso: { issuer: 'https://i.example', clientId: 'a', clientSecret: 'b', defaultRole: 'admin' } });
// @ts-expect-error relations cannot sit inside a list
createCMS({ collections: { c: { fields: { l: { type: 'list', fields: { r: { type: 'relation', collection: 'c' } } } } } } });
// @ts-expect-error renderPage needs the HTML
void cms.renderPage();
