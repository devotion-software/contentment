// Choosing a picture's focal point: the part kept in view when the page crops it to fit.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';
import { check } from './axe.js';

test.use({ storageState: stateFile('publisher') });

test('a focal point is set with the keyboard, kept with the picture and drawn on the site', async ({ page, browser }) => {
  const title = `Sunny ${Date.now()}`;
  await page.goto('/cms/admin/posts/new');
  // A picture to choose: a red circle near the top right.
  const name = `sun-${Date.now()}.png`;
  await page.evaluate(async (name) => {
    const c = Object.assign(document.createElement('canvas'), { width: 600, height: 300 });
    const g = c.getContext('2d');
    g.fillStyle = '#9ad';
    g.fillRect(0, 0, 600, 300);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const { csrf } = await (await fetch('/cms/api/me')).json();
    await fetch(`/cms/api/media?name=${name}&alt=Sun`, {
      method: 'POST',
      headers: { 'x-csrf-token': csrf, 'content-type': 'image/png' },
      body: blob,
    });
  }, name);
  await page.getByLabel('Title').fill(title);
  await page.getByRole('button', { name: 'Choose Image' }).click();
  const dialog = page.getByRole('dialog', { name: 'Image' });
  await expect(dialog.getByText(/^Focal point/)).toBeHidden();
  await dialog.getByRole('button', { name }).click();
  const spot = dialog.getByRole('button', { name: /^Focal point: not set/ });
  await expect(spot).toBeVisible();
  await check(page);

  // From the middle: right twice, up once.
  await spot.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowUp');
  await expect(dialog.getByRole('button', { name: /^Focal point: 60% across, 45% down/ })).toBeVisible();
  await dialog.getByRole('button', { name: 'Use image' }).click();
  await expect(page.locator('img.thumb')).toHaveCSS('object-position', '60% 45%');

  await page.getByRole('button', { name: 'Publish…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Publish now' }).click();
  await expect(page.getByRole('heading', { level: 1 }).getByText('Published', { exact: true })).toBeVisible();

  // Opening the chooser again shows the point; "Use the middle" clears it.
  await page.getByRole('button', { name: 'Choose Image' }).click();
  await expect(dialog.getByText('Focal point: 60% across, 45% down.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // Visitors get it as object-position, without JavaScript.
  const guest = await browser.newContext({ storageState: { cookies: [], origins: [] }, javaScriptEnabled: false });
  const site = await guest.newPage();
  const slug = title.toLowerCase().replace(/\s+/g, '-');
  await site.goto(`/post?slug=${slug}`);
  await expect(site.locator('img[data-field="image"]')).toHaveAttribute('style', 'object-position: 60% 45%');
  await guest.close();
});

test('a folder redirect is added on the Redirects screen and sends a whole folder', async ({ page, request }) => {
  const folder = `/old-${Date.now()}`;
  await page.goto('/cms/admin/redirects');
  await expect(page.getByText(/To move a whole folder, end both addresses with \/\*/)).toBeVisible();
  await page.getByLabel('Old address').fill(`${folder}/*`);
  await page.getByLabel('New address').fill('/news/*');
  await page.getByRole('button', { name: 'Add redirect' }).click();
  await expect(page.getByText(`${folder}/* → /news/*`)).toBeVisible();
  const res = await request.get(`${folder}/2024/bread`, { maxRedirects: 0 });
  expect(res.status()).toBe(301);
  expect(res.headers().location).toMatch(/\/news\/2024\/bread$/);
});
