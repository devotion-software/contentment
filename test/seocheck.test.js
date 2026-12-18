import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPage, grade, problems } from '../src/client/shared/seocheck.js';

const good = {
  path: '/rye-bread',
  title: 'Rye bread: how we bake it every morning',
  description: 'Our dark rye bread is made with sourdough, caraway and a long slow bake. Here is how, and where to buy it.',
  noindex: false,
  headings: [
    { level: 1, text: 'Rye bread' },
    { level: 2, text: 'Ingredients' },
    { level: 2, text: 'Method' },
  ],
  images: [{ src: '/a.jpg', alt: 'A loaf' }],
  firstParagraph: 'Rye bread is our oldest recipe.',
  words: 400,
};
const by = (checks) => Object.fromEntries(checks.map((c) => [c.id, c.level]));

test('a well-made page passes every check, the focus keyword included', () => {
  const checks = checkPage(good, { keyword: 'Rye bread' });
  assert.equal(grade(checks), 'good', JSON.stringify(problems(checks)));
  assert.equal(by(checks).keyword, 'good');
});

test('the checklist finds the usual problems', () => {
  const page = {
    ...good,
    path: '/x',
    title: 'Hi',
    description: '',
    noindex: true,
    headings: [
      { level: 1, text: 'One' },
      { level: 1, text: 'Two' },
      { level: 3, text: '' },
      { level: 2, text: 'Same' },
      { level: 2, text: 'same' },
    ],
    images: [
      { src: '/a.jpg', alt: null },
      { src: '/b.jpg', alt: '' },
    ],
    words: 20,
  };
  const checks = by(checkPage(page, { keyword: 'rye', others: [{ path: '/y', title: 'Hi' }] }));
  assert.deepEqual(checks, {
    noindex: 'bad',
    title: 'warn',
    description: 'bad',
    'title-twice': 'warn',
    h1: 'warn',
    'headings-empty': 'warn',
    'headings-order': 'warn',
    'headings-twice': 'warn',
    alt: 'bad',
    'alt-empty': 'warn',
    words: 'warn',
    keyword: 'bad',
  });
  assert.equal(by(checkPage({ ...good, headings: [] })).h1, 'bad');
  assert.equal(by(checkPage({ ...good, title: 'x'.repeat(70) })).title, 'warn');
});
