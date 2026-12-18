// Visitor comments: a visitor comments on a post, a publisher approves it, and it shows on the post.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

test.use({ storageState: stateFile('publisher') });

test('a visitor comments, a publisher approves it on the Comments screen, and it shows', async ({ page, browser }) => {
  const stamp = Date.now();
  await page.goto('/cms/admin');
  const made = await page.evaluate(async (title) => {
    const { csrf } = await (await fetch('/cms/api/me')).json();
    const send = (url, body) =>
      fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify(body),
      }).then((r) => r.json());
    const item = await send('/cms/api/collections/posts/items', { value: { title, date: '2026-01-04', body: '<p>Hi</p>' } });
    await send(`/cms/api/collections/posts/items/${item.id}/publish`, { rev: item.rev });
    return item;
  }, `Comment me ${stamp}`);

  const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const visitor = await guest.newPage();
  await visitor.goto(`/post?slug=${made.slug}`);
  const box = visitor.locator('[data-cms-comments]');
  await expect(box).toContainText('0 comments');
  // A person takes a few seconds to write: the server refuses anything quicker without saying so.
  await visitor.waitForTimeout(3200);
  await box.getByLabel('Name').fill('Ann');
  await box.getByLabel('Email (not shown)').fill('ann@example.test');
  await box.getByLabel('Comment').fill(`Lovely loaf ${stamp}`);
  await box.getByRole('button', { name: 'Post comment' }).click();
  await expect(box.getByRole('status')).toContainText('once it has been approved');

  await page.goto('/cms/admin/comments');
  const entry = page.locator('.item', { hasText: `Lovely loaf ${stamp}` });
  await expect(entry).toContainText('ann@example.test');
  await entry.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Approved: it is on the page.')).toBeVisible();

  await visitor.reload();
  await expect(box.locator('.cms-comment')).toContainText(`Lovely loaf ${stamp}`);
  await expect(box).not.toContainText('ann@example.test');
  await guest.close();

  // Tidy up.
  await page.getByRole('button', { name: /Approved/ }).click();
  await page
    .locator('.item', { hasText: `Lovely loaf ${stamp}` })
    .getByRole('button', { name: 'Delete' })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Deleted.')).toBeVisible();
});
