// Typing is kept in the browser and saved as a draft after a pause; typing a closed tab left behind is offered back.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

test.use({ storageState: stateFile('publisher') });

// The other tests expect a page with nothing waiting: throw away the drafts made here.
test.afterEach(async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: stateFile('publisher') });
  const page = await ctx.newPage();
  await page.goto('/cms/admin');
  await page.evaluate(async () => {
    const { csrf } = await (await fetch('/cms/api/me')).json();
    const [e] = await (await fetch('/cms/api/entries?keys=home.about')).json();
    if (e?.mine)
      await fetch('/cms/api/entries/home.about/discard', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ rev: e.rev }),
      });
  });
  await ctx.close();
});

const draftOf = (page, key) =>
  page.evaluate(async (key) => (await (await fetch(`/cms/api/entries?keys=${key}`)).json())[0]?.value ?? null, key);

test('page text saves itself as a draft once typing pauses', async ({ page }) => {
  const text = `Paused ${Date.now()}`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const about = page.locator('[data-cms="home.about"]');
  await about.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(text);
  // Still editing (no click away), and saved anyway.
  await expect(about).toHaveAttribute('contenteditable', /.+/);
  await expect.poll(() => draftOf(page, 'home.about'), { timeout: 8000 }).toContain(text);
});

test('typing a closed tab left behind is offered back', async ({ context }) => {
  const text = `Kept ${Date.now()}`;
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('[data-cms="home.about"]').click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(text);
  await page.close(); // before the pause: nothing saved
  const again = await context.newPage();
  await again.goto('/');
  const offer = again.getByRole('dialog', { name: 'Unsaved typing' });
  await expect(offer).toBeVisible();
  await expect(offer).toContainText('home.about');
  await offer.getByRole('button', { name: 'Restore' }).click();
  await expect(again.getByText('Your typing is back, saved as a draft.')).toBeVisible();
  expect(await draftOf(again, 'home.about')).toContain(text);
  // Offered once only.
  await again.reload();
  await expect(again.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  await expect(again.getByRole('dialog', { name: 'Unsaved typing' })).toHaveCount(0);
});

test('the dashboard keeps and saves an item’s typing', async ({ context }) => {
  const page = await context.newPage();
  await page.goto('/cms/admin');
  const id = await page.evaluate(async () => {
    const { csrf } = await (await fetch('/cms/api/me')).json();
    const res = await fetch('/cms/api/collections/posts/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
      body: JSON.stringify({ value: { title: `Autosave ${Date.now()}`, date: '2026-01-02' } }),
    });
    return (await res.json()).id;
  });
  await page.goto(`/cms/admin/posts/${id}`);
  const title = page.getByRole('textbox', { name: /^Title/ });
  await title.fill('Saved by itself');
  await expect(page.getByText(/Draft saved automatically/)).toBeVisible({ timeout: 8000 });

  await title.fill('Left behind');
  await page.close({ runBeforeUnload: false });
  const again = await context.newPage();
  await again.goto(`/cms/admin/posts/${id}`);
  await expect(again.getByText(/This browser kept typing/)).toBeVisible();
  await again.getByRole('button', { name: 'Restore it' }).click();
  await expect(again.getByRole('textbox', { name: /^Title/ })).toHaveValue('Left behind');
  await expect(again.getByText(/Draft saved automatically/)).toBeVisible({ timeout: 8000 });
});
