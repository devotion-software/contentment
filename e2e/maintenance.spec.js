// Maintenance mode: an admin closes the site to visitors on the Settings screen; signed-in people still see it.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

test.use({ storageState: stateFile('admin') });

test('an admin turns on maintenance mode: visitors get the page, the dashboard says so, and it turns off again', async ({
  page,
  browser,
}) => {
  await page.goto('/cms/admin/settings');
  await page.getByLabel('Visitors see').selectOption('maintenance');
  await page.getByLabel('Title', { exact: true }).fill('Baking new pages');
  await page.getByLabel('Message', { exact: true }).fill('Back after lunch.');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();

  try {
    const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const visitor = await guest.newPage();
    const res = await visitor.goto('/');
    expect(res.status()).toBe(503);
    await expect(visitor.getByRole('heading', { name: 'Baking new pages' })).toBeVisible();
    await expect(visitor.getByText('Back after lunch.')).toBeVisible();
    await guest.close();

    // Signed in: the site as usual, and a reminder on the dashboard's home.
    expect((await page.goto('/')).status()).toBe(200);
    await page.goto('/cms/admin');
    await expect(page.locator('.home-closed')).toContainText('Visitors see a “back soon” page.');
  } finally {
    await page.goto('/cms/admin/settings');
    await page.getByLabel('Visitors see').selectOption('off');
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByText('Settings saved.')).toBeVisible();
  }
  const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  expect((await (await guest.newPage()).goto('/')).status()).toBe(200);
  await guest.close();
});
