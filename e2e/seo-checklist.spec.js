// The SEO checklist: every page checked on the SEO screen, and one page's checks as its settings are typed.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

test.use({ storageState: stateFile('publisher') });

test('the SEO screen checks every page, and the settings dialog checks as you type', async ({ page }) => {
  await page.goto('/cms/admin/seo');
  await page.getByRole('button', { name: 'Check every page' }).click();
  await expect(page.locator('.seo-checklist').getByRole('status')).toContainText(/\d+ pages: /);
  const home = page.locator('.seo-page', { has: page.locator('code', { hasText: /^\/$/ }) });
  await home.locator('summary').click();
  await expect(home.locator('.seo-check').first()).toBeVisible();

  // The dialog for a page's settings: its checklist follows what is typed.
  await page.getByRole('textbox', { name: 'Page address' }).fill('/');
  await page.getByRole('button', { name: 'Add page' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.seo-report')).toContainText('Checklist');
  await dialog.getByRole('textbox').first().fill('Hi');
  await expect(dialog.locator('.seo-check', { hasText: 'The title is short (2 characters)' })).toBeVisible();
  await dialog.getByLabel(/Focus keyword/).fill('zebra muffins');
  await expect(dialog.locator('.seo-check', { hasText: '“zebra muffins” is missing from' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
});
