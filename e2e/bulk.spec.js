// Collection items several at a time: ticking items to publish them, and adding items from a CSV file.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

test.use({ storageState: stateFile('publisher') });

test('items imported from a CSV file arrive as drafts and are published together', async ({ page }) => {
  const stamp = Date.now();
  const titles = [`Bulk rye ${stamp}`, `Bulk spelt ${stamp}`];
  await page.goto('/cms/admin/posts');
  const csv = `title,date,body\n${titles.map((t) => `${t},2026-01-03,"<p>Made, with care.</p>"`).join('\n')}\n`;
  await page.locator('input[type=file][accept*=csv]').setInputFiles({ name: 'posts.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Add 2 items as drafts of yours?');
  await dialog.getByRole('button', { name: 'Import' }).click();
  await expect(page.getByText('Imported 2 items as drafts.')).toBeVisible();

  for (const t of titles) await page.getByRole('checkbox', { name: `Select ${t}` }).check();
  await expect(page.getByRole('region', { name: 'Selected items' })).toContainText('2 selected');
  await page.getByRole('region', { name: 'Selected items' }).getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByText('Published: 2 items.')).toBeVisible();
  for (const t of titles) await expect(page.locator('.item', { hasText: t }).getByText('Published')).toBeVisible();

  // Tidy up: delete them together.
  for (const t of titles) await page.getByRole('checkbox', { name: `Select ${t}` }).check();
  await page.getByRole('region', { name: 'Selected items' }).getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText(titles[0])).toHaveCount(0);
});
