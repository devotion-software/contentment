// Everything a person can do with a mouse in these flows, done with the keyboard alone.
import { test, expect } from '@playwright/test';
import { stateFile, USERS, PASSWORD } from './users.js';

const focused = (page) =>
  page.evaluate(() => {
    let a = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    return {
      tag: a?.tagName.toLowerCase(),
      text: a?.textContent.trim().slice(0, 60),
      key: a?.getAttribute('data-cms'),
      inDialog: !!a?.closest('dialog'),
    };
  });

test('signing in with the keyboard alone', async ({ browser }) => {
  const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await guest.newPage();
  await page.goto('/cms/admin');
  await expect(page.getByLabel('Email')).toBeFocused();
  await page.keyboard.type(USERS.publisher);
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Password')).toBeFocused();
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/cms\/admin\/home$/);
  await guest.close();
});

test.describe('as a publisher', () => {
  test.use({ storageState: stateFile('publisher') });

  test('the dashboard menu works from the keyboard', async ({ page }) => {
    await page.goto('/cms/admin');
    await page.getByRole('button', { name: 'Pages', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/cms\/admin\/pages$/);
    await page.getByRole('button', { name: 'Media', exact: true }).focus();
    await page.keyboard.press('Space');
    await expect(page).toHaveURL(/\/cms\/admin\/media$/);
  });

  test('page content: Tab reaches each part, Enter edits, Escape puts it back, Enter finishes', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Edit', exact: true }).focus();
    await page.keyboard.press('Enter');
    const h1 = page.locator('h1[data-cms]');
    const original = await h1.innerText();

    // Editable parts join the tab order in Edit, in page order.
    await h1.focus();
    await expect(h1).toBeFocused();
    await page.keyboard.press('Tab');
    expect((await focused(page)).key).toBe('home.photo');

    // Escape leaves the text as it was and saves nothing (not even the page's own text as a first draft).
    const saves = [];
    const onRequest = (r) => r.method() === 'PUT' && saves.push(r.url());
    page.on('request', onRequest);
    await h1.focus();
    await page.keyboard.press('Enter');
    await expect(h1).toHaveAttribute('contenteditable', /true|plaintext-only/);
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Thrown away');
    await page.keyboard.press('Escape');
    await expect(h1).toHaveText(original);
    // Leaving a field without changing it saves nothing either.
    await h1.click();
    await page.locator('[data-cms="home.about"]').click();
    await page.keyboard.press('Escape');
    await page.waitForLoadState('networkidle');
    page.off('request', onRequest);
    expect(saves).toEqual([]);
    await expect(page.getByRole('button', { name: 'All published' })).toBeVisible();

    // Enter ends a one-line text and keeps the change as a draft.
    await h1.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('Typed with keys');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: '1 unpublished change' })).toBeVisible();

    // The changes dialog opens from the status, takes focus, and gives it back when closed with Escape.
    const status = page.getByRole('button', { name: '1 unpublished change' });
    await status.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Changes on this page' });
    await expect(dialog).toBeVisible();
    expect((await focused(page)).inDialog).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(status).toBeFocused();

    // Undo with the keyboard, so nothing is left for the other tests.
    await status.focus();
    await page.keyboard.press('Enter');
    await dialog.getByRole('button', { name: 'Undo change' }).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'All published' })).toBeVisible();
    await expect(h1).toHaveText(original);
  });

  test('dashboard dialogs take focus and give it back', async ({ page }) => {
    await page.goto('/cms/admin/posts/new');
    await page.getByLabel('Title').fill('Keyboard post');
    const publish = page.getByRole('button', { name: 'Publish…' });
    await publish.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Publish this new item' });
    await expect(dialog).toBeVisible();
    expect((await focused(page)).inDialog).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(publish).toBeFocused();
  });
});
