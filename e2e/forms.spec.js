// Forms on pages: fields shown after an answer, and files sent with a response.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

test.use({ storageState: stateFile('publisher') });

// A 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('a field shows after the answer it depends on, and a file goes with the response', async ({ page, browser }) => {
  const stamp = Date.now();
  const slug = `volunteer-${stamp}`;
  const path = `/volunteer-${stamp}`;
  await page.goto('/');
  const formId = await page.evaluate(
    async ({ slug, path }) => {
      const { csrf } = await (await fetch('/cms/api/me')).json();
      const send = (url, body) =>
        fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
          body: JSON.stringify(body),
        }).then((r) => r.json());
      const form = await send('/cms/api/forms', {
        name: 'Volunteer',
        slug,
        fields: [
          { type: 'text', name: 'name', label: 'Your name', required: true },
          { type: 'radio', name: 'role', label: 'Role', options: ['Walker', 'Driver'], required: true },
          {
            type: 'file',
            name: 'licence',
            label: 'Driving licence',
            accept: ['images'],
            required: true,
            showIf: { field: 'role', values: ['Driver'] },
          },
        ],
      });
      const made = await send('/cms/api/collections/site-pages/items', {
        value: { title: 'Volunteer', path, body: [{ type: 'form', form: slug }] },
      });
      await send(`/cms/api/collections/site-pages/items/${made.id}/publish`, { rev: made.rev });
      return form.id;
    },
    { slug, path },
  );

  const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const site = await guest.newPage();
  await site.goto(path);
  const licence = site.getByLabel('Driving licence');
  await site.getByLabel('Your name').fill('Sam');
  await expect(licence).toBeHidden();
  await site.getByLabel('Driver').check();
  await expect(licence).toBeVisible();
  await site.getByLabel('Walker').check();
  await expect(licence).toBeHidden();
  await site.getByLabel('Driver').check();
  await licence.setInputFiles({ name: 'licence.png', mimeType: 'image/png', buffer: PNG });
  await site.waitForTimeout(3100); // people take a few seconds; quicker is taken for a bot
  await site.getByRole('button', { name: 'Send' }).click();
  await expect(site.getByText('Thank you. Your message has been sent.')).toBeVisible();
  await guest.close();

  // The response has the file, downloaded from the dashboard.
  await page.goto(`/cms/admin/forms/${formId}`);
  await page.getByRole('button', { name: 'Open' }).first().click();
  const link = page.getByRole('link', { name: /^licence\.png/ });
  await expect(link).toBeVisible();
  const download = page.waitForEvent('download');
  await link.click();
  expect((await download).suggestedFilename()).toBe('licence.png');
});
