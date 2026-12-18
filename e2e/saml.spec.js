// SAML single sign-on in a real browser: the provider (on another site) posts its answer back, and the browser
// must still carry its own sign-in cookie to the last step. Runs its own small site and provider, not the example.
import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { createCMS, toNode } from '../src/index.js';
import { samlKeys, samlAnswer } from '../test/saml-idp.js';

const SITE = 'http://localhost:3131';
const IDP = 'http://127.0.0.1:3132'; // another site as far as the browser is concerned
const keys = samlKeys();
let dir, cms, site, idp;
const who = { email: 'ana@acme.test' };

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'contentment-saml-'));
  cms = createCMS({
    storage: { type: 'file', dir },
    origin: SITE,
    secureCookies: false,
    sso: {
      saml: { entryPoint: `${IDP}/sso`, idpIssuer: `${IDP}/entity`, idpCert: keys.publicKey },
      label: 'Acme',
      defaultRole: 'editor',
      allowedDomains: ['acme.test'],
    },
  });
  site = createServer(toNode(cms));
  idp = createServer((req, res) => {
    const url = new URL(req.url, IDP);
    const request = inflateRawSync(Buffer.from(url.searchParams.get('SAMLRequest') ?? '', 'base64')).toString();
    const acs = /AssertionConsumerServiceURL="([^"]+)"/.exec(request)[1];
    const answer = samlAnswer({
      acs,
      issuer: `${IDP}/entity`,
      audience: `${SITE}/cms/api/sso/metadata`,
      key: keys.privateKey,
      inResponseTo: /\bID="([^"]+)"/.exec(request)[1],
      nameID: who.email,
    });
    res.setHeader('content-type', 'text/html');
    res.end(
      `<!doctype html><title>Acme sign-in</title><form method="post" action="${acs}"><input type="hidden" name="SAMLResponse" value="${answer}">` +
        `<button>Continue</button></form>`,
    );
  });
  await Promise.all([new Promise((r) => site.listen(3131, 'localhost', r)), new Promise((r) => idp.listen(3132, '127.0.0.1', r))]);
});

test.afterAll(async () => {
  await Promise.all([new Promise((r) => site.close(r)), new Promise((r) => idp.close(r))]);
  await cms.close();
  rmSync(dir, { recursive: true, force: true });
});

test('signing in through a SAML provider', async ({ page }) => {
  await page.goto(`${SITE}/cms/admin`);
  await page.getByRole('link', { name: 'Sign in with Acme' }).click();
  await expect(page).toHaveTitle('Acme sign-in');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(`${SITE}/cms/admin`);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeHidden();
  const me = await page.evaluate(() => fetch('/cms/api/me').then((r) => r.json()));
  expect(me.user).toMatchObject({ email: 'ana@acme.test', role: 'editor' });
});

test('someone the site does not know is turned away', async ({ page }) => {
  who.email = 'eve@elsewhere.test';
  await page.goto(`${SITE}/cms/admin`);
  await page.getByRole('link', { name: 'Sign in with Acme' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('There is no account for you here.')).toBeVisible();
  who.email = 'ana@acme.test';
});
