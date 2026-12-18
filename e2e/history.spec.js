// History: what changed between versions.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

test.use({ storageState: stateFile('publisher') });

test('history shows what changed between two versions of an item, word by word', async ({ page }) => {
  await page.goto('/cms/admin');
  const id = await page.evaluate(async () => {
    const { csrf } = await (await fetch('/cms/api/me')).json();
    const send = (url, body, method = 'POST') =>
      fetch(url, { method, headers: { 'content-type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify(body) }).then((r) =>
        r.json(),
      );
    const base = '/cms/api/collections/posts/items';
    const made = await send(base, { value: { title: 'Plain loaves', date: '2026-01-02', body: '<p>Baked at dawn every day.</p>' } });
    await send(`${base}/${made.id}/publish`, { rev: made.rev });
    const live = await (await fetch(`${base}/${made.id}`)).json();
    const changed = await send(
      `${base}/${made.id}`,
      { value: { ...live.value, title: 'Crusty loaves', body: '<p>Baked at noon every day.</p>' }, rev: live.rev },
      'PUT',
    );
    await send(`${base}/${made.id}/publish`, { rev: changed.rev });
    return made.id;
  });
  await page.goto(`/cms/admin/posts/${id}`);
  await page.getByRole('button', { name: 'History' }).click();
  const dialog = page.getByRole('dialog');
  const changes = dialog.getByRole('region', { name: 'What changed' });
  await expect(changes.locator('del', { hasText: 'Plain' })).toBeVisible();
  await expect(changes.locator('ins', { hasText: 'Crusty' })).toBeVisible();
  await expect(changes.locator('del', { hasText: 'dawn' })).toBeVisible();
  await expect(changes.locator('ins', { hasText: 'noon' })).toBeVisible();
  // Fields that did not change are not listed.
  await expect(changes.getByText('Date')).toHaveCount(0);
  await expect(changes).toContainText('every day.');
});
