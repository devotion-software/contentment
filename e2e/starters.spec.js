// Starting a page from a layout, and saving a page as a template others can start from.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

test.use({ storageState: stateFile('publisher') });

test('New page offers layouts; a page saved as a template is offered next time', async ({ page }) => {
  const stamp = Date.now();
  await page.goto('/cms/admin/pages');
  await page.getByRole('button', { name: 'New page' }).click();
  const dialog = page.getByRole('dialog', { name: 'Start a new page' });
  await expect(dialog.getByRole('button', { name: /^Blank page/ })).toBeVisible();
  await dialog.getByRole('button', { name: /^Landing page/ }).click();

  // The editor opens with the layout's sections, not yet saved.
  await expect(page.getByRole('heading', { name: 'New page' })).toBeVisible();
  await expect(page.locator('.editor')).toContainText('6 blocks: text, button, divider, columns, quote');
  await page.getByLabel('Title').fill(`Landing ${stamp}`);
  await page.getByLabel('Address').fill(`/landing-${stamp}`);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Draft saved.')).toBeVisible();

  await page.getByRole('button', { name: 'Save as template…' }).click();
  const save = page.getByRole('dialog', { name: 'Save as template' });
  await save.getByLabel('Name').fill(`Campaign ${stamp}`);
  await save.getByRole('button', { name: 'Save template' }).click();
  await expect(page.getByText('Template saved: it is offered under New page.')).toBeVisible();

  await page.goto('/cms/admin/pages');
  await page.getByRole('button', { name: 'New page' }).click();
  await expect(dialog.getByRole('heading', { name: 'Saved templates' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: new RegExp(`^Campaign ${stamp}`) })).toBeVisible();
  // Tidy up: the template, then the page.
  await dialog.getByRole('button', { name: `Delete template Campaign ${stamp}` }).click();
  await page
    .getByRole('dialog', { name: /Delete the template/ })
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(page.getByText('Template deleted.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: new RegExp(`^Campaign ${stamp}`) })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.evaluate(async (title) => {
    const { csrf } = await (await fetch('/cms/api/me')).json();
    const { items } = await (await fetch(`/cms/api/collections/site-pages/items?search=${encodeURIComponent(title)}`)).json();
    for (const it of items)
      await fetch(`/cms/api/collections/site-pages/items/${it.id}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ rev: it.rev }),
      });
  }, `Landing ${stamp}`);
});
