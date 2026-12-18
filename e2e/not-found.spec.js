// The 404 log: an address visitors ask for that does not exist shows on the Redirects screen, ready to redirect.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

test.use({ storageState: stateFile('publisher') });

test('a missing address shows under Not found, and a redirect from it takes it off the list', async ({ page, browser }) => {
  const missing = `/old-page-${Date.now()}`;
  const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  expect((await (await guest.newPage()).goto(missing)).status()).toBe(404);
  await guest.close();

  await page.goto('/cms/admin/redirects');
  const entry = page.locator('.not-found .item', { hasText: missing });
  await expect(entry).toContainText('1 time');
  await entry.getByRole('button', { name: 'Other address…' }).click();
  await expect(page.getByLabel('Old address')).toHaveValue(missing);
  await page.getByLabel('New address').fill('/');
  await page.getByRole('button', { name: 'Add redirect' }).click();
  await expect(page.getByText('Redirect added.')).toBeVisible();
  await expect(page.locator('.not-found')).not.toContainText(missing);

  // Tidy up.
  await page
    .locator('.item', { hasText: `${missing} → /` })
    .getByRole('button', { name: 'Remove' })
    .click();
  await expect(page.getByText('Redirect removed.')).toBeVisible();
});
