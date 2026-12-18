// The cookie consent banner: a marketing snippet runs only once the visitor accepts, and the choice is remembered.
import { test, expect } from '@playwright/test';
import { stateFile } from './users.js';

test.use({ storageState: stateFile('admin') });

test('a marketing snippet waits for consent, and the banner can be opened again', async ({ page, browser }) => {
  await page.goto('/cms/admin');
  const send = (body) =>
    page.evaluate(async (body) => {
      const { csrf } = await (await fetch('/cms/api/me')).json();
      const r = await fetch('/cms/api/code', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify(body),
      });
      return r.json();
    }, body);
  const before = await page.evaluate(async () => (await fetch('/cms/api/code')).json());
  const saved = await send({
    rev: before.rev,
    snippets: [
      ...before.snippets,
      {
        id: 'e2eads',
        name: 'E2E ads',
        place: 'bodyEnd',
        pages: ['/'],
        category: 'marketing',
        code: '<script>window.e2eAds = (window.e2eAds || 0) + 1</script>',
        on: true,
      },
    ],
    consent: { ...before.consent, on: true },
  });
  try {
    const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const visitor = await guest.newPage();
    await visitor.goto('/');
    const banner = visitor.getByRole('dialog', { name: 'Cookies' });
    await expect(banner).toBeVisible();
    expect(await visitor.evaluate(() => window.e2eAds)).toBeUndefined();
    await banner.getByRole('button', { name: 'Reject all' }).click();
    await expect(banner).toBeHidden();
    expect(await visitor.evaluate(() => window.e2eAds)).toBeUndefined();

    // Changing one's mind: the banner opens again from a cookie-settings link.
    await visitor.evaluate(() =>
      document.body.append(Object.assign(document.createElement('a'), { href: '#cookie-settings', textContent: 'Cookie settings' })),
    );
    await visitor.getByRole('link', { name: 'Cookie settings' }).click();
    await banner.getByRole('button', { name: 'Choose' }).click();
    await banner.getByLabel(/Marketing/).check();
    await banner.getByRole('button', { name: 'Save choices' }).click();
    await expect.poll(() => visitor.evaluate(() => window.e2eAds)).toBe(1);
    await visitor.reload();
    await expect(banner).toBeHidden();
    await expect.poll(() => visitor.evaluate(() => window.e2eAds)).toBe(1);
    await guest.close();
  } finally {
    await send({ rev: saved.rev, snippets: before.snippets, consent: before.consent });
  }
});
