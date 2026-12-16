// Click-to-edit on the site's own pages: the editing bar, drafts, publishing, and what visitors see.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

const visitor = { storageState: { cookies: [], origins: [] } };
const bar = (page) => page.getByRole('group', { name: 'Mode' });
// The dialog has no accessible name yet (its heading is not linked to it), so it is found by its text.
const changes = (page) => page.getByRole('dialog').filter({ hasText: 'Changes on this page' });

test.describe('as a publisher', () => {
  test.use({ storageState: stateFile('publisher') });

  test('the editing bar starts in View with nothing to publish', async ({ page }) => {
    await page.goto('/');
    await expect(bar(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'View', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'All published' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Publish…' })).toBeDisabled();
  });

  test('a change is a draft until published, then visitors see it on the server-rendered page', async ({ page, browser }) => {
    const heading = `Hot bread ${Date.now()}`;
    const guest = await browser.newContext(visitor);
    const before = await (await guest.newPage()).goto('/').then((r) => r.text());

    await page.goto('/');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const h1 = page.locator('h1[data-cms="home.title"]');
    await h1.click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type(heading);
    await h1.blur();
    await expect(page.getByText('Draft saved')).toBeVisible();
    await expect(page.getByRole('button', { name: '1 unpublished change' })).toBeVisible();

    // Visitors still get the published heading.
    const draftTime = await (await guest.newPage()).goto('/').then((r) => r.text());
    expect(draftTime).not.toContain(heading);
    expect(draftTime).toBe(before);

    // The publish dialog lists the change with what is live now and the new value.
    await page.getByRole('button', { name: 'Publish…' }).click();
    const dialog = changes(page);
    await expect(dialog.getByText('home.title')).toBeVisible();
    await expect(dialog.getByText(heading)).toBeVisible();
    await dialog.getByRole('button', { name: 'Publish 1 change' }).click();
    await expect(page.getByRole('button', { name: 'All published' })).toBeVisible();
    // Publishing turns editing off.
    await expect(page.getByRole('button', { name: 'View', exact: true })).toHaveAttribute('aria-pressed', 'true');

    // Server-rendered for visitors, with JavaScript off.
    const noScript = await browser.newContext({ ...visitor, javaScriptEnabled: false });
    const plain = await noScript.newPage();
    await plain.goto('/');
    await expect(plain.locator('h1')).toHaveText(heading);
    await noScript.close();
    await guest.close();
  });

  test('undoing a change from the dialog puts the published value back', async ({ page }) => {
    await page.goto('/');
    const cta = page.locator('[data-cms="home.about"]');
    const original = await cta.innerText();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await cta.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Extra words.');
    await cta.blur();
    await expect(page.getByRole('button', { name: '1 unpublished change' })).toBeVisible();

    await page.getByRole('button', { name: 'Publish…' }).click();
    const dialog = changes(page);
    // Undo throws the draft away, so it takes a second click.
    await dialog.getByRole('button', { name: 'Undo change' }).click();
    await dialog.getByRole('button', { name: 'Click again to undo' }).click();
    await expect(page.getByRole('button', { name: 'All published' })).toBeVisible();
    await expect(cta).toHaveText(original);
  });
});

test.describe('as an editor', () => {
  test.use({ storageState: stateFile('editor') });

  test('editors ask for review instead of publishing', async ({ page }) => {
    await page.goto('/');
    await expect(bar(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ask for review…' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Publish…' })).toHaveCount(0);
  });
});

test('visitors get no editing bar', async ({ browser }) => {
  const guest = await browser.newContext(visitor);
  const page = await guest.newPage();
  await page.goto('/');
  await expect(page.locator('h1')).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  await guest.close();
});
