// Signs each test account in through the dashboard's own form, once, and keeps the session for the other tests.
import { test as setup, expect } from '@playwright/test';
import { USERS, PASSWORD, stateFile } from './users.js';

for (const [role, email] of Object.entries(USERS)) {
  setup(`sign in as ${role}`, async ({ page }) => {
    await page.goto('/cms/admin');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeHidden();
    await page.context().storageState({ path: stateFile(role) });
  });
}
