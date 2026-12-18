// The content health check: the Pages screen scans the site and lists what makes pages harder to read.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

test.use({ storageState: stateFile('publisher') });

test('a page with a skipped heading and a long paragraph shows under Content problems', async ({ page }) => {
  const stamp = Date.now();
  const path = `/health-${stamp}`;
  await page.goto('/cms/admin');
  const made = await page.evaluate(
    async ({ path, stamp }) => {
      const { csrf } = await (await fetch('/cms/api/me')).json();
      const send = (url, body, method = 'POST') =>
        fetch(url, { method, headers: { 'content-type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify(body) }).then(
          (r) => r.json(),
        );
      const long = Array.from({ length: 170 }, (_, i) => `word${i}`).join(' ');
      const item = await send('/cms/api/collections/site-pages/items', {
        value: { title: `Health ${stamp}`, path, body: [{ type: 'text', html: `<h2>Intro</h2><h4>Deep ${stamp}</h4><p>${long}</p>` }] },
      });
      return send(`/cms/api/collections/site-pages/items/${item.id}/publish`, { rev: item.rev });
    },
    { path, stamp },
  );
  try {
    await page.goto('/cms/admin/pages');
    await page.getByRole('button', { name: 'Scan again' }).click();
    await page.getByRole('button', { name: /^Content problems/ }).click();
    // The example site has French too: the same page at /fr/... is listed on its own.
    const card = page.locator('.health-page', { has: page.locator('code', { hasText: new RegExp(`^${path}$`) }) });
    await expect(card).toContainText(`“Deep ${stamp}” is a level 4 heading straight after level 2`);
    await expect(card).toContainText('A paragraph of 170 words');
    // The page's own panel lists them too.
    await card.getByRole('button', { name: `Health ${stamp}` }).click();
    await expect(page.locator('.page-detail .problems')).toContainText('level 3 is skipped');
  } finally {
    await page.evaluate(async (item) => {
      const { csrf } = await (await fetch('/cms/api/me')).json();
      await fetch(`/cms/api/collections/site-pages/items/${item.id}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ rev: item.rev }),
      });
    }, made);
  }
});
