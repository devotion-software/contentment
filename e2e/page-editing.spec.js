// Click-to-edit on the site's own pages: the editing bar, drafts, publishing, and what visitors see.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

const visitor = { storageState: { cookies: [], origins: [] } };
const bar = (page) => page.getByRole('group', { name: 'Mode' });
const changes = (page) => page.getByRole('dialog', { name: 'Changes on this page' });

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

  test('clicking the status lists the changes, and undoing one puts the published value back', async ({ page }) => {
    await page.goto('/');
    const about = page.locator('[data-cms="home.about"]');
    const original = await about.innerText();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await about.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Extra words.');
    await about.blur();

    await page.getByRole('button', { name: '1 unpublished change' }).click();
    const dialog = changes(page);
    await expect(dialog.getByText(original, { exact: true })).toBeVisible();
    await expect(dialog.getByText(`${original} Extra words.`, { exact: true })).toBeVisible();
    // Undo throws the draft away, so it takes a second click.
    await dialog.getByRole('button', { name: 'Undo change' }).click();
    await dialog.getByRole('button', { name: 'Click again to undo' }).click();
    await expect(page.getByRole('button', { name: 'All published' })).toBeVisible();
    await expect(about).toHaveText(original);
  });

  // On the French page, whose entries are separate, so the scheduled change stays out of the other tests' way.
  test('a scheduled change shows in the status and stays hidden from visitors', async ({ page, browser }) => {
    const heading = `Pain chaud ${Date.now()}`;
    await page.goto('/fr/');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const h1 = page.locator('h1[data-cms]');
    await h1.click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type(heading);
    await h1.blur();
    await expect(page.getByText('Draft saved')).toBeVisible();

    await page.getByRole('button', { name: 'Publish…' }).click();
    const dialog = changes(page);
    await dialog.getByRole('checkbox', { name: 'Publish later, at' }).check();
    const tomorrow = new Date(Date.now() + 86_400_000);
    const local = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    await dialog.getByLabel('Publish at (your local time)').fill(local);
    await dialog.getByRole('button', { name: 'Schedule 1 change' }).click();
    await expect(page.getByRole('button', { name: /^scheduled / })).toBeVisible();

    const guest = await browser.newContext(visitor);
    const site = await guest.newPage();
    await site.goto('/fr/');
    await expect(site.locator('h1')).not.toHaveText(heading);
    await guest.close();
  });

  test('a collection item is edited where it is shown, as a draft, and published from the page', async ({ page, browser }) => {
    const stamp = Date.now();
    const slug = `crusty-${stamp}`;
    const title = `Crusty loaves ${stamp}`;
    await page.goto('/');
    await page.evaluate(
      async ({ slug }) => {
        const { csrf } = await (await fetch('/cms/api/me')).json();
        const send = (url, body) =>
          fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
            body: JSON.stringify(body),
          }).then((r) => r.json());
        const made = await send('/cms/api/collections/posts/items', {
          slug,
          value: { title: 'Plain loaves', date: '2026-01-02', body: '<p>Baked at dawn.</p>' },
        });
        await send(`/cms/api/collections/posts/items/${made.id}/publish`, { rev: made.rev });
      },
      { slug },
    );

    await page.goto(`/post?slug=${slug}`);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const h1 = page.locator('article h1[data-field="title"]');
    await expect(h1).toHaveText('Plain loaves');
    await h1.click();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type(title);
    await h1.blur();
    await expect(page.getByText('Draft saved')).toBeVisible();
    await expect(page.getByRole('button', { name: '1 unpublished change' })).toBeVisible();

    // Visitors still see what is live.
    const guest = await browser.newContext({ ...visitor, javaScriptEnabled: false });
    const site = await guest.newPage();
    await site.goto(`/post?slug=${slug}`);
    await expect(site.locator('h1')).toHaveText('Plain loaves');

    // The draft shows on the page after a reload, and in the publish list as the item's change.
    await page.reload();
    await expect(h1).toHaveText(title);
    await page.getByRole('button', { name: 'Publish…' }).click();
    const dialog = changes(page);
    await expect(dialog.getByText(`Blog posts: ${title}`)).toBeVisible();
    await dialog.getByRole('button', { name: 'Publish 1 change' }).click();
    await expect(page.getByRole('button', { name: 'All published' })).toBeVisible();
    await site.goto(`/post?slug=${slug}`);
    await expect(site.locator('h1')).toHaveText(title);
    await guest.close();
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
