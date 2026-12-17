// Automated WCAG 2.2 AA and best-practice checks (axe-core) on every dashboard screen and on the editing bar. They catch the problems a
// machine can find (names, labels, contrast, roles); the keyboard tests in keyboard.spec.js cover some of the rest.
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { stateFile } from './users.js';

// WCAG 2.0 to 2.2 A and AA, and axe's best practices (such as heading order and named dialogs).
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

/** Scans the page (or a part of it) and fails with a short list of what is wrong and where. */
async function check(page, { include, skip = [] } = {}) {
  let axe = new AxeBuilder({ page }).withTags(TAGS);
  if (include) axe = axe.include(include);
  if (skip.length) axe = axe.disableRules(skip);
  const { violations } = await axe.analyze();
  const summary = violations.map((v) => ({
    rule: v.id,
    impact: v.impact,
    help: v.help,
    count: v.nodes.length,
    where: v.nodes.slice(0, 4).map((n) => n.target.join(' >> ')),
    why: v.nodes[0]?.failureSummary,
  }));
  expect(summary, JSON.stringify(summary, null, 2)).toEqual([]);
}

const SCREENS = [
  'home',
  'pages',
  'text',
  'seo',
  'media',
  'review',
  'redirects',
  'people',
  'activity',
  'backup',
  'settings',
  'code',
  'forms',
  'account',
  'posts',
  'posts/new',
  'authors',
];

test.describe('dashboard', () => {
  test.use({ storageState: stateFile('admin') });
  for (const screen of SCREENS) {
    test(`${screen} screen`, async ({ page }) => {
      await page.goto(`/cms/admin/${screen}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.waitForLoadState('networkidle');
      await check(page);
    });
  }
});

test('sign-in screen', async ({ browser }) => {
  const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await guest.newPage();
  await page.goto('/cms/admin');
  await expect(page.getByLabel('Email')).toBeVisible();
  await check(page);
  await guest.close();
});

test.describe('editing bar', () => {
  test.use({ storageState: stateFile('publisher') });
  const bar = '#contentment-root';

  // A published post puts the news list on the home page, and with it the editing bar's "Edit in dashboard" buttons.
  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext({ storageState: stateFile('publisher') });
    const page = await context.newPage();
    await page.goto('/cms/admin/posts/new');
    await page.getByLabel('Title').fill(`Accessible loaf ${Date.now()}`);
    await page.getByRole('button', { name: 'Publish…' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Publish now' }).click();
    await expect(page.getByRole('heading', { level: 1 }).getByText('Published', { exact: true })).toBeVisible();
    await context.close();
  });

  test('in View', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('group', { name: 'Mode' })).toBeVisible();
    await check(page, { include: bar });
  });

  test('in Edit, with a field selected', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('[data-cms="home.about"]').click();
    await expect(page.getByRole('button', { name: /^Edit in dashboard: Accessible loaf/ }).first()).toBeVisible();
    await check(page, { include: bar });
  });

  test('with the changes dialog open', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const about = page.locator('[data-cms="home.about"]');
    await about.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' More.');
    await about.blur();
    await page.getByRole('button', { name: 'Publish…' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    try {
      // target-size is skipped here: axe counts the "Edit in dashboard" buttons behind the modal as covering its
      // buttons, but a modal dialog sits above the whole page (the browser finds its buttons at every point), and its
      // buttons are 34px tall, over the 24px minimum.
      await check(page, { include: bar, skip: ['target-size'] });
    } finally {
      // Leave nothing behind for the other tests, even when the check fails.
      await page.getByRole('button', { name: 'Undo change' }).click();
      await page.getByRole('button', { name: 'Click again to undo' }).click();
      await expect(page.getByRole('button', { name: 'All published' })).toBeVisible();
    }
  });
});
