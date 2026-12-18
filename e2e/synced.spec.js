// Synced blocks: made on the Blocks screen, placed in a page's sections, and shown with what is published.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

test.use({ storageState: stateFile('publisher') });

test('a synced block made on the Blocks screen shows on the page that places it', async ({ page, browser }) => {
  const name = `hours-${Date.now()}`;
  const words = `Open late ${Date.now()}`;
  await page.goto('/cms/admin/blocks');
  await page.getByRole('button', { name: 'New synced block' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Text', exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Text' }).fill(words);
  await dialog.getByRole('button', { name: 'Next' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByRole('button', { name: 'Make synced block' }).click();
  await expect(page.locator('.item', { hasText: name })).toContainText('Not placed on any page yet');

  // Place it on the home page through the API, as the section editor would, and publish that.
  const api = (path, method, body) =>
    page.evaluate(
      async ({ path, method, body }) => {
        const { csrf } = await (await fetch('/cms/api/me')).json();
        const r = await fetch(`/cms/api${path}`, {
          method,
          headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
          body: JSON.stringify(body),
        });
        return r.json();
      },
      { path, method, body },
    );
  const entry = await page.evaluate(async () => (await fetch('/cms/api/entries?keys=home.sections')).json());
  const old = entry[0];
  const saved = await api('/entries/home.sections', 'PUT', {
    type: 'sections',
    value: [{ type: 'synced', block: name }],
    rev: old?.rev ?? 0,
  });
  await api('/entries/home.sections/publish', 'POST', { rev: saved.rev });
  try {
    const guest = await browser.newContext({ storageState: { cookies: [], origins: [] }, javaScriptEnabled: false });
    const visitor = await guest.newPage();
    await visitor.goto('/');
    await expect(visitor.locator('[data-cms-synced]')).toContainText(words);
    await guest.close();
    await page.goto('/cms/admin/blocks');
    await expect(page.locator('.item', { hasText: name })).toContainText('Used on: home.sections');
  } finally {
    // Put the home page back as it was.
    const now = (await page.evaluate(async () => (await fetch('/cms/api/entries?keys=home.sections')).json()))[0];
    const back = await api('/entries/home.sections', 'PUT', { type: 'sections', value: old?.value ?? [], rev: now.rev });
    if (old?.status === 'published' || old?.live) await api('/entries/home.sections/publish', 'POST', { rev: back.rev });
    else await api('/entries/home.sections/unpublish', 'POST', { rev: back.rev });
    await api(`/entries/${encodeURIComponent(`block:${name}`)}`, 'DELETE');
  }
});
