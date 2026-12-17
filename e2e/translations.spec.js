// Translating a collection item in the dashboard, and seeing it on the site in that language.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';
import { check } from './axe.js';

test.use({ storageState: stateFile('publisher') });

test('a post is translated in the dashboard and shows in French on the site', async ({ page, browser }) => {
  const english = `Rye loaf ${Date.now()}`;
  const french = `Pain de seigle ${Date.now()}`;
  await page.goto('/cms/admin/posts/new');
  await page.getByLabel('Title').fill(english);
  await page.getByRole('textbox', { name: 'Body' }).fill('Dark and sour.');
  await page.getByRole('button', { name: 'Publish…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Publish now' }).click();
  await expect(page.getByRole('heading', { level: 1 }).getByText('Published', { exact: true })).toBeVisible();

  // One button per language, saying how far each has got.
  const languages = page.getByRole('group', { name: 'Language' });
  await expect(languages.getByRole('button', { name: /English\s*Published/ })).toHaveAttribute('aria-pressed', 'true');
  await languages.getByRole('button', { name: /French\s*Not translated/ }).click();
  await expect(page).toHaveURL(/\?lang=fr$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Not translated yet');

  // Only the translated fields, each with the English beside it; nothing is required.
  await expect(page.getByLabel('Author')).toHaveCount(0);
  await expect(page.getByText(`English: ${english}`)).toBeVisible();
  await expect(page.getByText('English: Dark and sour.')).toBeVisible();
  await expect(page.getByText('Title *')).toHaveCount(0);
  await check(page);

  await page.getByLabel('Title').fill(french);
  await page.getByRole('button', { name: 'Publish…' }).click();
  await expect(page.getByRole('dialog', { name: /\(French\)/ })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Publish now' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(french);
  await expect(languages.getByRole('button', { name: /French\s*Published/ })).toHaveAttribute('aria-pressed', 'true');

  // Opening the address again lands on the translation; English is one click away.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(french);
  await languages.getByRole('button', { name: /English/ }).click();
  await expect(page).not.toHaveURL(/lang=/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(english);

  // The list shows the French translation as published.
  await page.goto('/cms/admin/posts');
  const row = page.locator('.item').filter({ hasText: english });
  await expect(row.getByTitle('French: published')).toHaveText('FR');

  // Visitors to the French site see the French title, with the English body it has not translated.
  const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const site = await guest.newPage();
  await site.goto('/fr/');
  const link = site.getByRole('link', { name: french });
  await expect(link).toHaveAttribute('href', /^\/fr\/post\?slug=pain-de-seigle-/);
  await link.click();
  await expect(site.getByRole('heading', { name: french })).toBeVisible();
  await expect(site.getByText('Dark and sour.')).toBeVisible();
  await site.goto('/');
  await expect(site.getByRole('link', { name: english })).toBeVisible();
  await guest.close();
});
