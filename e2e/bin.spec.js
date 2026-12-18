// The Bin screen: something deleted waits there and comes back as it was.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

test.use({ storageState: stateFile('publisher') });

test('a deleted post waits in the bin and is restored live', async ({ page, browser }) => {
  const title = `Sourdough ${Date.now()}`;
  await page.goto('/cms/admin');
  const slug = await page.evaluate(async (title) => {
    const { csrf } = await (await fetch('/cms/api/me')).json();
    const send = (url, body, method = 'POST') =>
      fetch(url, { method, headers: { 'content-type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify(body) }).then((r) =>
        r.json(),
      );
    const base = '/cms/api/collections/posts/items';
    const made = await send(base, { value: { title, date: '2026-01-02' } });
    const pub = await send(`${base}/${made.id}/publish`, { rev: made.rev });
    await send(`${base}/${made.id}`, { rev: pub.rev }, 'DELETE');
    return made.slug;
  }, title);
  const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const site = await guest.newPage();
  expect((await site.goto(`/cms/api/public/posts/${slug}`)).status()).toBe(404);

  await page.goto('/cms/admin/bin');
  await expect(page.getByRole('heading', { name: 'Bin' })).toBeVisible();
  const entry = page.locator('.item').filter({ hasText: title });
  await expect(entry).toContainText('erased in 30 days');
  await entry.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Restored, and live again as it was.')).toBeVisible();
  await expect(page.locator('.item').filter({ hasText: title })).toHaveCount(0);
  expect((await site.goto(`/cms/api/public/posts/${slug}`)).status()).toBe(200);
  await guest.close();
});
