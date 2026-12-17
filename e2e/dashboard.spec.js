// The dashboard: its addresses, the browser's back button, collection items and who sees what.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

const nav = (page, name) => page.getByRole('button', { name, exact: true });

test.describe('as a publisher', () => {
  test.use({ storageState: stateFile('publisher') });

  test('each screen has its own address, and back and forward move between them', async ({ page }) => {
    await page.goto('/cms/admin');
    await expect(page).toHaveURL(/\/cms\/admin\/home$/);
    await nav(page, 'Pages').click();
    await expect(page).toHaveURL(/\/cms\/admin\/pages$/);
    await nav(page, 'Media').click();
    await expect(page).toHaveURL(/\/cms\/admin\/media$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/cms\/admin\/pages$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Pages/);
    await page.goForward();
    await expect(page).toHaveURL(/\/cms\/admin\/media$/);
    // An address opened directly shows that screen.
    await page.goto('/cms/admin/posts');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Blog posts/);
  });

  test('a blog post published in the dashboard appears on the site', async ({ page, browser }) => {
    const title = `Fresh rye ${Date.now()}`;
    await page.goto('/cms/admin/posts/new');
    await page.getByLabel('Title').fill(title);
    await page.getByRole('textbox', { name: 'Body' }).fill('Out of the oven at seven.');
    await page.getByRole('button', { name: 'Publish…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Publish now' }).click();
    // The item's heading gets a Published badge.
    await expect(page.getByRole('heading', { level: 1 }).getByText('Published', { exact: true })).toBeVisible();

    // A visitor finds it in the public list and reads its page. (The home page shows only the five newest posts, which
    // after repeated runs need not include this one.)
    const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const site = await guest.newPage();
    const found = await (await site.request.get(`/cms/api/public/posts?where.title=${encodeURIComponent(title)}`)).json();
    expect(found.items.map((i) => i.title)).toEqual([title]);
    await site.goto(`/post?slug=${found.items[0].slug}`);
    await expect(site.getByRole('heading', { name: title })).toBeVisible();
    await expect(site.getByText('Out of the oven at seven.')).toBeVisible();
    await guest.close();
  });

  test('publishers do not see admin screens', async ({ page }) => {
    await page.goto('/cms/admin');
    await expect(nav(page, 'Home')).toBeVisible();
    await expect(nav(page, 'Settings')).toHaveCount(0);
    await expect(nav(page, 'People')).toHaveCount(0);
  });
});

test.describe('as an admin', () => {
  test.use({ storageState: stateFile('admin') });

  test('admins see the Settings screen', async ({ page }) => {
    await page.goto('/cms/admin');
    await nav(page, 'Settings').click();
    await expect(page).toHaveURL(/\/cms\/admin\/settings$/);
  });
});

test('signing in with a wrong password is refused', async ({ browser }) => {
  const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await guest.newPage();
  await page.goto('/cms/admin');
  await page.getByLabel('Email').fill('publisher@e2e.test');
  await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(page.getByText(/wrong|incorrect|not right/i)).toBeVisible();
  await guest.close();
});
