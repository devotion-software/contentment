// One source of truth for Contentment: the site (src/lib/server/cms.js) and the CLI
// (`npx contentment describe|doctor --config contentment.config.js`) both read this file.
// Collections are declared here, in code. Editors fill them in from the dashboard at /cms/admin.
const siteUrl = process.env.ORIGIN || 'http://localhost:5173';

export default {
  storage: { type: 'file', dir: './cms-data' },
  seo: {
    siteUrl,
    siteName: 'Hollowmere Animal Rescue',
    description: 'Hollowmere Animal Rescue takes in lost, unwanted and mistreated animals, cares for them and finds them homes.',
    pages: ['/', '/about', '/adopt', '/appeals', '/news', '/events', '/get-involved'],
    organization: { name: 'Hollowmere Animal Rescue' },
  },
  // Pages editors create on the Pages screen are on by default (pages: false turns them off). SvelteKit draws them in
  // the site's own layout (src/routes/[...path]), so Contentment does not answer for their addresses itself.
  pages: { serve: false },
  collections: {
    // The main menu. Nested: an item can hold others, which show as a drop-down. Publishers arrange it on the
    // dashboard (Menu → Arrange); the layout reads it with cms.tree('menu').
    menu: {
      label: 'Menu',
      icon: 'folder',
      nested: { maxDepth: 2 },
      titleField: 'label',
      fields: {
        label: { type: 'text', required: true, label: 'Label in the menu' },
        link: { type: 'link', label: 'Goes to (the link text is not used)' },
      },
    },
    animals: {
      label: 'Animals for adoption',
      icon: 'paw',
      fields: {
        name: { type: 'text', required: true },
        species: { type: 'select', options: ['dog', 'cat', 'rabbit', 'small pet', 'farm animal'], required: true },
        breed: { type: 'text', label: 'Breed or type' },
        age: { type: 'text', label: 'Age, e.g. 3 years' },
        sex: { type: 'select', options: ['female', 'male'] },
        status: { type: 'select', options: ['available', 'reserved', 'adopted'], required: true },
        featured: { type: 'boolean', label: 'Show on the home page' },
        photo: 'image',
        summary: { type: 'text', label: 'One-line summary' },
        goodWith: { type: 'text', label: 'Good with (children, dogs, cats…)' },
        story: 'rich',
      },
      sort: '-createdAt',
      seo: { url: '/adopt/{slug}', description: 'summary', image: 'photo', schemaType: 'WebPage' },
    },
    appeals: {
      label: 'Appeals',
      icon: 'heart',
      fields: {
        title: { type: 'text', required: true },
        summary: { type: 'text', label: 'One-line summary' },
        image: 'image',
        goal: { type: 'number', label: 'Target (£)' },
        raised: { type: 'number', label: 'Raised so far (£)' },
        status: { type: 'select', options: ['open', 'funded', 'closed'] },
        body: 'rich',
      },
      sort: '-createdAt',
      seo: { url: '/appeals/{slug}', description: 'summary', image: 'image' },
    },
    news: {
      label: 'News',
      icon: 'megaphone',
      fields: {
        title: { type: 'text', required: true },
        date: 'date',
        summary: 'text',
        image: 'image',
        body: 'rich',
      },
      sort: '-date',
      seo: { url: '/news/{slug}', description: 'summary', image: 'image', schemaType: 'NewsArticle' },
    },
    events: {
      label: 'Events',
      icon: 'calendar',
      fields: {
        title: { type: 'text', required: true },
        date: { type: 'date', required: true },
        time: { type: 'text', label: 'Time, e.g. 10:00 to 13:00' },
        place: { type: 'text', label: 'Where' },
        kind: { type: 'select', options: ['open day', 'fundraiser', 'dog show', 'volunteer training'] },
        signup: { type: 'link', label: 'Sign-up link' },
        details: 'rich',
      },
      sort: 'date',
    },
  },
};
