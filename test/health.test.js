import test from 'node:test';
import assert from 'node:assert/strict';
import { contentProblems, LONG_PARAGRAPH } from '../src/client/shared/health.js';

test('content health: pictures without alt text, empty links, skipped headings and long paragraphs', () => {
  const found = contentProblems({
    images: [
      { src: '/cms/media/dog.jpg', alt: null, key: 'home.photo' },
      { src: '/line.png', alt: '' }, // decoration, on purpose
      { src: '/cat.jpg', alt: 'A cat' },
    ],
    links: [
      { href: '/about', text: 'About us' },
      { href: 'https://example.com/x', text: '' },
    ],
    headings: [
      { level: 1, text: 'Home' },
      { level: 2, text: 'News' },
      { level: 4, text: 'Deep' },
      { level: 2, text: '' },
    ],
    paragraphs: [
      { words: 20, start: 'Short' },
      { words: LONG_PARAGRAPH + 1, start: 'Once upon a time' },
    ],
  });
  assert.deepEqual(
    found.map((x) => x.id),
    ['alt', 'link', 'heading', 'heading', 'paragraph'],
  );
  assert.match(found[0].text, /\(home\.photo\): dog\.jpg/);
  assert.match(found[1].text, /https:\/\/example\.com\/x/);
  assert.match(found[2].text, /“Deep” is a level 4 heading straight after level 2: level 3 is skipped/);
  assert.match(found[3].text, /empty level 2 heading/);
  assert.match(found[4].text, /151 words \(“Once upon a time”\)/);
  assert.deepEqual(contentProblems({ images: [], links: [], headings: [{ level: 2, text: 'Starts at two' }], paragraphs: [] }), []);
  // Many pictures without descriptions are summed up rather than listed one by one.
  const many = contentProblems({ images: Array.from({ length: 14 }, (_, i) => ({ src: `/p${i}.png`, alt: null })) });
  assert.equal(many.length, 11);
  assert.match(many.at(-1).text, /4 more pictures/);
});
