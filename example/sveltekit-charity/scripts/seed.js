// Fills the empty collections of a site with made-up animals, appeals, news, events and a menu, published, so the example
// looks alive.
//   npm run seed
// It goes through Contentment's own HTTP API in this process (no server needed), as a one-off "seed script" publisher
// given by the `auth` option: there is no other way to write content, by design. Collections that already have items are
// left as they are.
import { createCMS } from 'contentment';
import config from '../contentment.config.js';

const origin = 'http://localhost';
const cms = createCMS({
  ...config,
  secureCookies: false,
  auth: { getUser: () => ({ id: 'seed-script', email: 'seed script', role: 'publisher' }) },
});

async function api(method, path, body, csrf) {
  const res = await cms.handle(
    new Request(`${origin}/cms/api${path}`, {
      method,
      headers: { origin, 'content-type': 'application/json', ...(csrf && { 'x-csrf-token': csrf }) },
      body: body && JSON.stringify(body),
    }),
  );
  const data = await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${data.error ?? res.status}`);
  return data;
}

/** YYYY-MM-DD, `days` from today. */
const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

// The menu: each entry's `children` become a drop-down under it.
const menu = [
  {
    label: 'Adopt',
    href: '/adopt',
    children: [
      { label: 'Dogs', href: '/adopt?species=dog' },
      { label: 'Cats', href: '/adopt?species=cat' },
      { label: 'Rabbits', href: '/adopt?species=rabbit' },
      { label: 'All animals', href: '/adopt' },
    ],
  },
  { label: 'Appeals', href: '/appeals' },
  {
    label: 'What’s on',
    href: '/events',
    children: [
      { label: 'Events', href: '/events' },
      { label: 'News', href: '/news' },
    ],
  },
  {
    label: 'Get involved',
    href: '/get-involved',
    children: [
      { label: 'Volunteer', href: '/get-involved#volunteer' },
      { label: 'Foster', href: '/get-involved#foster' },
      { label: 'Fundraise', href: '/get-involved#fundraise' },
    ],
  },
  { label: 'About us', href: '/about' },
];

const content = {
  animals: [
    {
      name: 'Bramble',
      species: 'dog',
      breed: 'Lurcher',
      age: '6 years',
      sex: 'female',
      status: 'available',
      featured: true,
      summary: 'A gentle, sofa-loving lurcher who will lean on your legs until you stroke her.',
      goodWith: 'Older children, calm dogs',
      story:
        '<p>Bramble came to us after her owner went into a care home. She was nervous at first, but it turned out she just needed a quiet corner and a soft blanket.</p><p>She loves two short walks a day and a long nap in between. She would suit a calm home without cats.</p>',
    },
    {
      name: 'Pip',
      species: 'cat',
      breed: 'Domestic shorthair',
      age: '2 years',
      sex: 'male',
      status: 'available',
      featured: true,
      summary: 'Chatty, curious and a little bit greedy. Pip will supervise everything you do.',
      goodWith: 'Children, other cats',
      story:
        '<p>Pip was found living in a barn with his brother Pop, who has already found a home. He wants a family who will talk back.</p>',
    },
    {
      name: 'Hazel and Nutmeg',
      species: 'rabbit',
      breed: 'Lionhead cross',
      age: '1 year',
      sex: 'female',
      status: 'available',
      featured: true,
      summary: 'A bonded pair of sisters who must go together. Expert diggers.',
      goodWith: 'Calm children',
      story:
        '<p>Rabbits are sociable and need company of their own kind. Hazel and Nutmeg need a large hutch with a run attached, or a rabbit-proofed room.</p>',
    },
    {
      name: 'Otis',
      species: 'dog',
      breed: 'Staffordshire bull terrier',
      age: '4 years',
      sex: 'male',
      status: 'reserved',
      featured: true,
      summary: 'Big smile, bigger heart. Otis has met his new family and goes home next week.',
      goodWith: 'Adults, children over 10',
      story:
        '<p>Otis has been with us for eight months and has charmed every volunteer. We are delighted that he has found his people.</p>',
    },
    {
      name: 'Mabel',
      species: 'cat',
      breed: 'Tabby',
      age: '12 years',
      sex: 'female',
      status: 'available',
      summary: 'A dignified older lady who wants a warm windowsill and a quiet life.',
      goodWith: 'Adults',
      story:
        '<p>Mabel has a thyroid condition that is managed with one small tablet a day, which she takes in a treat without fuss. We cover her medication costs for life.</p>',
    },
    {
      name: 'Dolly',
      species: 'farm animal',
      breed: 'Pygmy goat',
      age: '3 years',
      sex: 'female',
      status: 'available',
      summary: 'Part goat, part escape artist. Must go with another goat and a very good fence.',
      goodWith: 'Other goats',
      story: '<p>Dolly needs a smallholding with secure fencing, shelter and a companion. Our farm team will visit to help you set up.</p>',
    },
    {
      name: 'Scout',
      species: 'dog',
      breed: 'Border collie',
      age: '18 months',
      sex: 'male',
      status: 'available',
      summary: 'Clever, bouncy and always busy. Scout needs an active home and a job to do.',
      goodWith: 'Active adults, other dogs',
      story: '<p>Scout is learning agility with our volunteers and is already better at it than most of them.</p>',
    },
    {
      name: 'Biscuit',
      species: 'small pet',
      breed: 'Guinea pig',
      age: '2 years',
      sex: 'male',
      status: 'available',
      summary: 'Will squeak loudly whenever the fridge door opens.',
      goodWith: 'Children, other guinea pigs',
    },
    {
      name: 'Juniper',
      species: 'cat',
      breed: 'Black and white',
      age: '5 years',
      sex: 'female',
      status: 'adopted',
      summary: 'Now living her best life in Little Hollowmere.',
    },
  ],
  appeals: [
    {
      title: 'A new roof for the cattery',
      summary: 'Last winter the cattery roof leaked in four places. We need to replace it before the frosts.',
      goal: 18000,
      raised: 11240,
      status: 'open',
      body: '<p>The cattery was built by volunteers in 2009 and has done us proud, but the felt roof is beyond patching. A new insulated roof will keep up to 40 cats warm and dry and cut our heating bill by a third.</p><h3>Where your money goes</h3><ul><li>£25 buys a square metre of insulation</li><li>£100 pays for a new skylight</li><li>£500 covers a day of a roofer’s time</li></ul>',
    },
    {
      title: 'Emergency vet fund',
      summary: 'Some animals arrive needing surgery straight away. This fund means we never have to say no.',
      goal: 10000,
      raised: 3820,
      status: 'open',
      body: '<p>In the last year the fund paid for 31 operations, from a broken leg to the removal of a swallowed sock (twice, same dog).</p>',
    },
    {
      title: 'Paddock fencing for the goats',
      summary: 'New stock fencing so our goats stay where they are meant to.',
      goal: 4500,
      raised: 4500,
      status: 'funded',
      body: '<p>Thank you! The new fence went up in May. Dolly has been studying it ever since.</p>',
    },
  ],
  news: [
    {
      title: 'Record year for rehoming',
      date: day(-6),
      summary: '412 animals went to new homes this year, our highest number ever.',
      body: '<p>Thank you to every adopter, fosterer and volunteer. Special mention to the 37 cats who left in a single month during our summer open days.</p>',
    },
    {
      title: 'Meet our new vet nurse',
      date: day(-21),
      summary: 'Priya joins the team after twelve years in practice.',
      body: '<p>Priya will run our clinic three days a week, which means fewer trips to the town surgery for our animals and quicker recovery for those who need it.</p>',
    },
    {
      title: 'Winter appeal: blankets and towels wanted',
      date: day(-34),
      summary: 'We get through around 200 towels a week. Please drop old ones at reception.',
      body: '<p>Clean towels, blankets and duvets (no feathers, please) are always welcome. We cannot take pillows or anything with stuffing that could be eaten.</p>',
    },
    {
      title: 'Hollowmere fun dog show raises £6,200',
      date: day(-90),
      summary: 'Waggiest tail, best veteran and a very competitive sausage race.',
      body: '<p>Over 300 dogs and their humans came along. The sausage race was won, for the third year running, by a spaniel named Gerald.</p>',
    },
  ],
  events: [
    {
      title: 'Winter open day',
      date: day(4),
      time: '11:00 to 15:00',
      place: 'Hollowmere Animal Rescue, Mill Lane',
      kind: 'open day',
      details: '<p>Meet the animals, talk to the rehoming team and warm up with mulled apple juice by the barn.</p>',
    },
    {
      title: 'Volunteer dog walker training',
      date: day(11),
      time: '10:00 to 12:00',
      place: 'Training barn',
      kind: 'volunteer training',
      signup: { text: 'Book a place', href: 'mailto:volunteers@example.org' },
      details: '<p>Two hours of practical training, then you can start walking dogs the same week.</p>',
    },
    {
      title: 'Christmas quiz night',
      date: day(18),
      time: '19:30',
      place: 'The Plough, Hollowmere',
      kind: 'fundraiser',
      signup: { text: 'Book a team', href: 'mailto:fundraising@example.org' },
      details: '<p>Teams of up to six, £5 a head. There is a picture round of animals you might have met.</p>',
    },
    {
      title: 'Spring fun dog show',
      date: day(120),
      time: '10:00 to 16:00',
      place: 'Hollowmere village green',
      kind: 'dog show',
      details: '<p>Fourteen classes, from best rescue to the dog the judge would most like to take home.</p>',
    },
    {
      title: 'Autumn open day',
      date: day(-60),
      time: '11:00 to 15:00',
      place: 'Hollowmere Animal Rescue, Mill Lane',
      kind: 'open day',
    },
  ],
};

const add = async (name, value, csrf) => {
  const created = await api('POST', `/collections/${name}/items`, { value }, csrf);
  await api('POST', `/collections/${name}/items/${created.id}/publish`, { rev: created.rev }, csrf);
  return created.id;
};
// Only collections that are still empty are filled, so running it again (after an update adds the menu) is safe.

try {
  const { csrf } = await api('GET', '/me');
  for (const [name, items] of Object.entries(content)) {
    if ((await cms.find(name, { limit: 1 }, { draft: true })).total > 0) {
      console.log(`"${name}" already has items: left as it is.`);
      continue;
    }
    for (const value of items) await add(name, value, csrf);
    console.log(`Published ${items.length} ${name}`);
  }
  if ((await api('GET', '/collections/menu/tree')).items.length) console.log('"menu" already has items: left as it is.');
  else {
    const nodes = [];
    for (const { label, href, children = [] } of menu) {
      const id = await add('menu', { label, link: { href, text: '' } }, csrf);
      nodes.push({ id, parent: null });
      for (const kid of children)
        nodes.push({ id: await add('menu', { label: kid.label, link: { href: kid.href, text: '' } }, csrf), parent: id });
    }
    await api('PUT', '/collections/menu/tree', { nodes, rev: 0 }, csrf);
    console.log(`Published the menu (${nodes.length} entries)`);
  }
  // A volunteer sign-up form (dashboard → Forms), shown on the Get involved page.
  if ((await api('GET', '/forms')).some((f) => f.slug === 'volunteer')) console.log('The "volunteer" form exists: left as it is.');
  else {
    await api(
      'POST',
      '/forms',
      {
        name: 'Volunteer with us',
        slug: 'volunteer',
        submitLabel: 'Send',
        successMessage: 'Thank you! Our volunteer coordinator will be in touch within a week.',
        fields: [
          { type: 'text', name: 'name', label: 'Your name', required: true, width: 'half' },
          { type: 'email', name: 'email', label: 'Email address', required: true, width: 'half' },
          { type: 'tel', name: 'phone', label: 'Phone number', width: 'half' },
          { type: 'select', name: 'age', label: 'Age', options: ['16 to 17', '18 to 25', '26 to 64', '65 or over'], width: 'half' },
          {
            type: 'checkboxes',
            name: 'roles',
            label: 'What would you like to do?',
            options: ['Dog walking', 'Cat care', 'Driving', 'Charity shop', 'Fundraising events'],
          },
          { type: 'radio', name: 'when', label: 'When are you free?', options: ['Weekdays', 'Weekends', 'Either'], required: true },
          { type: 'textarea', name: 'about', label: 'Anything else we should know?', maxLength: 2000 },
          { type: 'checkbox', name: 'consent', label: 'You may keep my details to arrange volunteering', required: true },
        ],
        retentionDays: 365,
      },
      csrf,
    );
    console.log('Made the "volunteer" form');
  }
  console.log('Done. Start the site with: npm run dev');
} finally {
  await cms.close();
}
