// More section blocks: a table and questions added in the section editor, drawn on the page.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

test.use({ storageState: stateFile('publisher') });

test.afterEach(async ({ page }) => {
  // Leave home.sections as published: discard the draft this test made.
  await page.evaluate(async () => {
    const { csrf } = await (await fetch('/cms/api/me')).json();
    const [e] = await (await fetch('/cms/api/entries?keys=home.sections')).json();
    if (e?.mine)
      await fetch('/cms/api/entries/home.sections/discard', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ rev: e.rev }),
      });
  });
});

test('a table and questions added in the section editor show on the page', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('[data-cms="home.sections"]').click();
  const dialog = page.getByRole('dialog', { name: 'Sections' });
  await expect(dialog).toBeVisible();

  const add = dialog.locator('.sec-add');
  await add.getByRole('button', { name: 'Table', exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Row 1, column 1' }).fill('Loaf');
  await dialog.getByRole('textbox', { name: 'Row 1, column 2' }).fill('Price');
  await dialog.getByRole('textbox', { name: 'Row 2, column 1' }).fill('Rye <b>');
  await dialog.getByRole('textbox', { name: 'Row 2, column 2' }).fill('£4');

  await add.getByRole('button', { name: 'Questions', exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Question 1' }).fill('Do you deliver?');
  await dialog.getByRole('textbox', { name: 'Answer 1' }).fill('Every morning.');
  await dialog.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Draft saved')).toBeVisible();

  const area = page.locator('[data-cms="home.sections"]');
  await expect(area.getByRole('columnheader', { name: 'Price' })).toBeVisible();
  await expect(area.getByRole('cell', { name: 'Rye <b>' })).toBeVisible();
  await expect(area.locator('details > summary')).toHaveText('Do you deliver?');
  await expect(area.locator('details .cms-answer')).toHaveText('Every morning.');
});
