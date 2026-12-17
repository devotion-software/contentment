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
  // The home page lists the five posts with the latest dates: a far-off date (later on each run) keeps this one there
  // however many posts other tests have made.
  await page.getByLabel('Date').fill(`${2100 + (Math.floor(Date.now() / 1000) % 7000)}-01-01`);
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

test('a page made on the Pages screen is translated by editing it under /fr/', async ({ page, browser }) => {
  const path = `/bakery-${Date.now()}`;
  const french = `Notre boulangerie ${Date.now()}`;
  await page.goto('/');
  // Make and publish the page through the dashboard's API, as the Pages screen does.
  await page.evaluate(async (path) => {
    const { csrf } = await (await fetch('/cms/api/me')).json();
    const send = (url, body) =>
      fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify(body),
      }).then((r) => r.json());
    const made = await send('/cms/api/collections/site-pages/items', {
      value: { title: 'Our bakery', path, body: [{ type: 'text', html: '<p>Baked daily.</p>' }] },
    });
    await send(`/cms/api/collections/site-pages/items/${made.id}/publish`, { rev: made.rev });
  }, path);

  // Not translated: the French address shows the English page, and editing starts from it.
  await page.goto(`/fr${path}`);
  const h1 = page.locator('h1[data-field="title"]');
  await expect(h1).toHaveText('Our bakery');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await h1.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(french);
  await h1.blur();
  await expect(page.getByText('Draft saved')).toBeVisible();
  await page.getByRole('button', { name: 'Publish…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Changes on this page' });
  await expect(dialog.getByText(french)).toBeVisible();
  await dialog.getByRole('button', { name: /^Publish 1 change/ }).click();
  await expect(page.getByRole('button', { name: 'All published' })).toBeVisible();

  // Visitors, without JavaScript: French under /fr/, with the English body; English unchanged.
  const guest = await browser.newContext({ storageState: { cookies: [], origins: [] }, javaScriptEnabled: false });
  const site = await guest.newPage();
  await site.goto(`/fr${path}`);
  await expect(site.locator('h1')).toHaveText(french);
  await expect(site).toHaveTitle(new RegExp(`^${french}`));
  await expect(site.getByText('Baked daily.')).toBeVisible();
  await site.goto(path);
  await expect(site.locator('h1')).toHaveText('Our bakery');
  await guest.close();

  // The dashboard has it as the page's French translation.
  await page.goto('/cms/admin/pages');
  await expect(page.getByRole('listitem').filter({ hasText: path }).getByTitle('French: published')).toBeVisible();
});
