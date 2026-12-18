// Media folders: files are moved into folders on the Media screen and narrowed to one folder.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

test.use({ storageState: stateFile('publisher') });

test('files move into a new folder and the library shows one folder at a time', async ({ page }) => {
  const name = `folder-test-${Date.now()}.png`;
  const folder = `Shop ${Date.now()}`;
  await page.goto('/cms/admin');
  await page.evaluate(async (name) => {
    const { csrf } = await (await fetch('/cms/api/me')).json();
    const canvas = Object.assign(document.createElement('canvas'), { width: 4, height: 4 });
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    await fetch(`/cms/api/media?name=${name}`, { method: 'POST', headers: { 'x-csrf-token': csrf }, body: blob });
  }, name);
  await page.goto('/cms/admin/media');
  await page.getByRole('checkbox', { name: `Select ${name}` }).check();
  await page.getByRole('button', { name: 'Move to folder…' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox').selectOption({ label: 'New folder…' });
  await dialog.getByRole('textbox').fill(folder);
  await dialog.getByRole('button', { name: 'Move' }).click();
  await expect(page.getByText(`Moved 1 file to ${folder}.`)).toBeVisible();

  const pick = page.getByRole('combobox', { name: 'Folder' });
  await pick.selectOption({ label: `${folder} (1)` });
  await expect(page.locator('.media-grid .tile')).toHaveCount(1);
  await expect(page.getByRole('button', { name: `${name}: details` })).toBeVisible();
  await pick.selectOption({ value: '' });
  await expect(page.getByRole('button', { name: `${name}: details` })).toHaveCount(0);
});
