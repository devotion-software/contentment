// Site search for visitors: the page Contentment serves, and a search box drawn by the page script.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

test.use({ storageState: stateFile('publisher') });

test('visitors search published posts, on the search page and in a box on any page', async ({ page, browser }) => {
  const word = `pumpernickel${Date.now()}`;
  await page.goto('/cms/admin');
  await page.evaluate(async (word) => {
    const { csrf } = await (await fetch('/cms/api/me')).json();
    const send = (url, body) =>
      fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify(body),
      }).then((r) => r.json());
    const made = await send('/cms/api/collections/posts/items', {
      value: { title: `Dark ${word}`, date: '2026-01-02', body: `<p>Rye and ${word}.</p>` },
    });
    await send(`/cms/api/collections/posts/items/${made.id}/publish`, { rev: made.rev });
  }, word);

  const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const visitor = await guest.newPage();
  await visitor.goto('/search');
  await visitor.getByRole('searchbox', { name: 'Search' }).fill(word);
  await visitor.getByRole('button', { name: 'Search' }).click();
  await expect(visitor.getByRole('status')).toHaveText(`1 result for “${word}”`);
  await visitor.getByRole('link', { name: `Dark ${word}` }).click();
  await expect(visitor).toHaveURL(/slug=dark-/);

  // A data-cms-search element on a page the server did not fill: the page script draws it.
  await visitor.goto(`/?q=${word}`);
  await visitor.evaluate(() => document.body.append(Object.assign(document.createElement('div'), { id: 'box' })));
  await visitor.evaluate(() => document.getElementById('box').setAttribute('data-cms-search', ''));
  await visitor.evaluate(() => document.getElementById('box').replaceWith(document.getElementById('box').cloneNode()));
  await expect(visitor.locator('#box').getByRole('link', { name: `Dark ${word}` })).toBeVisible();
  await guest.close();
});
