#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { readFile, readdir } from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { resolve, join, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { createCMS, storageFromEnv } from '../src/index.js';
import { defineCollections, fieldsOut } from '../src/collections.js';
import { scanHtml } from '../src/scan.js';

const USAGE = `Usage: contentment <command> [options]

  scan <files or folders...>     check HTML markup against the rules (no storage needed)
  describe                       print collections, fields and SEO settings as JSON
  doctor                         check config and storage, report what is set up
  list                           print every content entry (drafts included) as JSON
  check-storage                  test that storage works
  create-user <email> [role]     add a built-in login: admin | publisher | editor
  reset-password <email>         set a new password (signs them out everywhere)
  reset-2fa <email>              turn off two-step sign-in for someone who lost their device
  reset-passkeys <email>         remove someone's passkeys (lost devices); they sign in another way
  disable-code                   switch every code snippet off at once (an admin switches them on again)
  verify-log                     check the activity log has not been changed (exit code 1 if it has)
  export <file|->                write everything (content, uploads, history, accounts) to one file
                                 --without-users leaves out accounts and API tokens
  import <file>                  restore an export into an EMPTY store (--force merges over existing data)
  import-wordpress <file.xml|https://site>
                                 bring in a WordPress site from its export file (Tools → Export) or its
                                 public REST API: posts, pages, categories, tags, pictures, authors, redirects
                                 --as <email>         who is importing (a publisher or admin here; required)
                                 --collection <name>  where posts go (default posts)
                                 --uploads <folder>   a copy of wp-content/uploads, instead of downloading files
                                 --publish            publish what was published there (default: drafts)
                                 --dry-run            report what would be added, change nothing
                                 --no-redirects       do not add redirects from the old addresses

Options:
  --config <file>   a module whose default export is the createCMS options
                    (collections, seo, storage...). Without it, storage comes from the environment.
  --json            machine-readable output for scan and doctor (describe and list always use JSON)

Storage environment (default: files in ./cms-data):
  CONTENTMENT_STORAGE=file  CONTENTMENT_DATA=<folder>
  CONTENTMENT_STORAGE=s3    CONTENTMENT_S3_BUCKET, _REGION, _ENDPOINT,
                            _ACCESS_KEY_ID, _SECRET_ACCESS_KEY, _PREFIX
  CONTENTMENT_STORAGE=mariadb | mysql | postgres
                            CONTENTMENT_DB_URL, or _DB_HOST, _DB_PORT, _DB_SOCKET,
                            _DB_USER, _DB_PASSWORD, _DB_NAME. Optional _DB_TABLE
  CONTENTMENT_STORAGE=sqlite  CONTENTMENT_DB_FILE
  CONTENTMENT_MEDIA=file | s3   keep uploads outside the database
Mail environment (read by mailFromEnv() in your server code):
  CONTENTMENT_MAIL_FROM with CONTENTMENT_RESEND_API_KEY or CONTENTMENT_SMTP_URL
CMS_PASSWORD sets the password for create-user; otherwise you are asked.
CONTENTMENT_AUDIT_KEY is the activity log's key for verify-log when the config does not give audit.key.
Exit code 1 means a problem was found. Output never includes secrets.`;

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  if (i < 0) return undefined;
  return (
    argv
      .splice(
        i,
        i + 1 < argv.length &&
          !argv[i + 1].startsWith('-') &&
          !['--json', '--force', '--without-users', '--help', '-h', '--publish', '--dry-run', '--no-redirects'].includes(name)
          ? 2
          : 1,
      )
      .slice(1)[0] ?? true
  );
};
const asJson = !!flag('--json');
const force = !!flag('--force');
const withoutUsers = !!flag('--without-users');
const configPath = flag('--config');
const help = !!flag('--help') || !!flag('-h');
const wpOptions = {
  as: flag('--as'),
  collection: flag('--collection'),
  uploads: flag('--uploads'),
  publish: !!flag('--publish'),
  dryRun: !!flag('--dry-run'),
  redirects: !flag('--no-redirects'),
};
if (configPath === true) {
  console.error('--config needs a file, for example --config contentment.config.js');
  process.exit(1);
}
const [command, ...rest] = argv;
if (help || command === 'help') {
  console.log(USAGE);
  process.exit(0);
}
const LARGE_COLLECTION = 5000;
const print = (data) => console.log(JSON.stringify(data, null, 2));

async function options() {
  if (!configPath) return { storage: storageFromEnv() };
  const mod = await import(pathToFileURL(resolve(configPath)));
  const o = mod.default ?? mod.options;
  if (!o || typeof o !== 'object') throw new Error(`${configPath} must export the createCMS options as its default export`);
  return o;
}
const safeStorage = (s = {}) => ({ type: s.type ?? 'file', ...(s.media && { media: s.media.type }) });

async function htmlFiles(paths) {
  const found = [];
  const walk = async (p) => {
    const entries = await readdir(p, { withFileTypes: true }).catch(() => null);
    if (!entries) {
      if (['.html', '.htm'].includes(extname(p))) found.push(p);
      return;
    }
    for (const e of entries) {
      if (['node_modules', '.git', 'cms-data'].includes(e.name)) continue;
      await walk(join(p, e.name));
    }
  };
  for (const p of paths) await walk(p);
  return found;
}

if (
  ![
    'scan',
    'describe',
    'doctor',
    'list',
    'check-storage',
    'create-user',
    'reset-password',
    'reset-2fa',
    'reset-passkeys',
    'disable-code',
    'verify-log',
    'export',
    'import',
    'import-wordpress',
  ].includes(command) ||
  (['create-user', 'reset-password', 'reset-2fa', 'reset-passkeys', 'export', 'import', 'import-wordpress'].includes(command) && !rest[0])
) {
  console.log(USAGE);
  process.exit(command ? 1 : 0);
}

let cms;
try {
  if (command === 'scan') {
    const cfg = configPath ? await options() : {};
    const collections = configPath ? defineCollections(cfg.collections) : null;
    const files = await Promise.all(
      (await htmlFiles(rest.length ? rest : ['.'])).map(async (file) => ({ file, html: await readFile(file, 'utf8') })),
    );
    const result = scanHtml(files, collections);
    result.files = files.length;
    if (!files.length) result.problems.push({ level: 'warning', message: 'No .html files found in the given paths' });
    if (!configPath) result.note = 'No --config given, so collection and field names were not checked';
    if (asJson) print(result);
    else {
      for (const p of result.problems)
        console.log(
          `${p.level.toUpperCase()} ${p.file ?? ''}${p.line ? ':' + p.line : ''} ${p.message}${p.fix ? `\n    fix: ${p.fix}` : ''}`,
        );
      console.log(
        `${files.length} file(s), ${result.keys.length} content key(s), ${result.problems.filter((p) => p.level === 'error').length} error(s), ${result.problems.filter((p) => p.level === 'warning').length} warning(s)`,
      );
    }
    process.exitCode = result.ok ? 0 : 1;
  } else if (command === 'describe') {
    const o = await options();
    const collections = defineCollections(o.collections);
    print({
      storage: safeStorage(o.storage),
      basePath: o.basePath ?? '/cms',
      auth: o.auth ? 'host' : 'built-in',
      seo: o.seo ? { siteUrl: o.seo.siteUrl, siteName: o.seo.siteName, pages: o.seo.pages ?? ['/'] } : null,
      collections: [...collections.values()].map((c) => ({
        name: c.name,
        label: c.label,
        titleField: c.titleField,
        sort: c.sort,
        seo: c.seo ?? null,
        fields: fieldsOut(c.fields),
        // Worked out from the content on every read: excerpt (text) and readingTime (minutes).
        derived: c.derived && { ...c.derived, values: ['excerpt', 'readingTime'] },
      })),
    });
  } else {
    const o = await options();
    // The log's key for verify-log, from the environment when the config does not give one.
    if (command === 'verify-log' && process.env.CONTENTMENT_AUDIT_KEY && o.audit !== false && !o.audit?.key)
      o.audit = { ...o.audit, key: process.env.CONTENTMENT_AUDIT_KEY };
    cms = createCMS(o);
    if (command === 'check-storage') {
      await cms.checkStorage();
      console.log('Storage is working');
    } else if (command === 'export') {
      const withUsers = !withoutUsers;
      const out = rest[0] === '-' ? process.stdout : createWriteStream(rest[0], { mode: 0o600 }); // accounts are in here: owner only
      let n = 0;
      for await (const line of cms.exportBundle({ users: withUsers })) {
        if (!out.write(line + '\n')) await new Promise((r) => out.once('drain', r));
        n++;
      }
      if (out !== process.stdout) await new Promise((r) => out.end(r));
      console.error(`Exported ${n - 2} records${withUsers ? ' (including accounts: keep this file private)' : ''}`);
    } else if (command === 'import') {
      const lines = () => createInterface({ input: createReadStream(rest[0]), crlfDelay: Infinity });
      const result = await cms.importBundle(lines, { force });
      console.log(`Imported ${result.records} records. Checked completely before writing.`);
    } else if (command === 'import-wordpress') {
      const source = /^https?:\/\//.test(rest[0]) ? { url: rest[0] } : { xml: await readFile(rest[0], 'utf8') };
      const options = Object.fromEntries(Object.entries(wpOptions).filter(([, v]) => v !== undefined && v !== true));
      for (const k of ['publish', 'dryRun', 'redirects']) options[k] = wpOptions[k];
      const report = await cms.importWordPress(source, options);
      if (asJson) print(report);
      else {
        const verb = report.dryRun ? 'Would add' : 'Added';
        console.log(
          `${verb} ${report.posts} posts, ${report.pages} pages, ${report.terms} categories and tags, ${report.authors} authors, ${report.files} files and ${report.redirects} redirects.`,
        );
        if (report.existing) console.log(`${report.existing} were already here and were left as they are.`);
        for (const s of report.skipped) console.log(`Skipped ${s.kind} "${s.title}": ${s.reason}`);
        if (!report.dryRun && !options.publish)
          console.log('Everything is a draft, shared with everyone who edits: publish from the dashboard.');
      }
    } else if (command === 'list') print(await cms.entries());
    else if (command === 'doctor') {
      const o = await options();
      const report = { storage: safeStorage(o.storage), checks: [] };
      const check = async (name, fn) => {
        try {
          report.checks.push({ name, ok: true, detail: await fn() });
        } catch (e) {
          report.checks.push({ name, ok: false, detail: e.message });
        }
      };
      await check('storage reachable and supports conditional writes', async () => {
        await cms.checkStorage();
      });
      await check('content entries', async () => `${(await cms.entries()).length} entries`);
      if (!o.auth)
        await check('built-in users', async () => {
          const n = await cms.userCount();
          if (!n) throw new Error('No users yet. Run: contentment create-user <email> admin');
          return `${n} user(s)`;
        });
      await check('secure cookies', async () =>
        o.secureCookies === false
          ? (() => {
              throw new Error('secureCookies is off: fine for local http, never for production');
            })()
          : 'on',
      );
      await check('pictures', async () =>
        (await cms.imagesEnabled())
          ? 'sharp found: uploads checked, smaller sizes on demand'
          : 'sharp not installed (optional): pictures are served as uploaded. Run: npm install sharp',
      );
      if (o.sso?.saml)
        await check('SAML single sign-on', async () => {
          try {
            await import('@node-saml/node-saml');
          } catch {
            throw new Error('sso.saml needs the "@node-saml/node-saml" package. Run: npm install @node-saml/node-saml');
          }
          return `give your provider ${(o.origin ?? '').replace(/\/+$/, '')}${(o.basePath ?? '/cms').replace(/\/+$/, '')}/api/sso/metadata`;
        });
      if (o.seo) await check('seo.siteUrl is https', async () => o.seo.siteUrl);
      // File and S3 storage search a collection by going through all of it; a database keeps an index.
      const type = o.storage?.type ?? 'file';
      if (['file', 's3'].includes(type)) {
        for (const name of defineCollections(o.collections).keys()) {
          await check(`collection "${name}" size`, async () => {
            const { total } = await cms.find(name, { limit: 1 });
            return total > LARGE_COLLECTION
              ? `${total} items. With ${type} storage every list or search goes through all of them; above about ${LARGE_COLLECTION} consider sqlite or postgres storage, which keep an index`
              : `${total} items`;
          });
        }
      }
      report.ok = report.checks.every((c) => c.ok);
      if (asJson) print(report);
      else {
        for (const c of report.checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.detail ? ': ' + c.detail : ''}`);
      }
      process.exitCode = report.ok ? 0 : 1;
    } else if (command === 'verify-log') {
      const r = await cms.verifyAudit();
      if (asJson) print(r);
      else {
        console.log(
          `${r.entries} entries checked${r.unchained ? ` (${r.unchained} from before the chain, not checked)` : ''}, ${r.signed ? 'signed with audit.key' : 'hashed without a key'}`,
        );
        for (const p of r.problems) console.log(`  ✗ ${p}`);
        console.log(r.ok ? 'The activity log is intact.' : 'The activity log has been changed.');
        if (r.head) console.log(`Head: #${r.head.seq} ${r.head.hash} (keep a copy elsewhere to catch the newest entries being removed)`);
      }
      process.exitCode = r.ok ? 0 : 1;
    } else if (command === 'disable-code') {
      await cms.disableCode();
      console.log('Code snippets are switched off. They are kept: an admin can switch them on again on the dashboard (Code).');
    } else if (command === 'reset-passkeys') {
      const n = await cms.resetPasskeys(rest[0]);
      console.log(`Removed ${n} passkey${n === 1 ? '' : 's'} from ${rest[0]}`);
    } else if (command === 'reset-2fa') {
      // No password needed: this only removes the second step, so the person can set it up again.
      await cms.resetTotp(rest[0]);
      console.log(`Two-step sign-in turned off for ${rest[0]}`);
    } else if (command === 'create-user' || command === 'reset-password') {
      let password = process.env.CMS_PASSWORD;
      // With password sign-in off, new accounts get a random password nobody knows; they sign in with an email code.
      if (!password && command === 'create-user' && !cms.signInMethods.includes('password'))
        password = randomBytes(24).toString('base64url');
      if (!password) {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        const asking = rl.question(`Password (${cms.passwordHint}, typing is hidden): `);
        rl._writeToOutput = () => {};
        password = await asking;
        rl.close();
        console.log();
      }
      if (command === 'reset-password') {
        await cms.setPassword(rest[0], password);
        console.log(`Password changed for ${rest[0]}`);
      } else {
        await cms.createUser(rest[0], password, rest[1] ?? 'admin');
        console.log(`Created ${rest[1] ?? 'admin'} ${rest[0]}`);
      }
    } else throw new Error(`Unknown command: ${command}`);
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await cms?.close();
}
