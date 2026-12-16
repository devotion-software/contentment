import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCMS } from '../src/index.js';
import * as totp from '../src/totp.js';

const cli = (args, cwd, env = {}) =>
  spawnSync('node', [new URL('../bin/cli.js', import.meta.url).pathname, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });

test('scan finds markup mistakes and doctor reports state', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cms-cli-'));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(
    join(dir, 'contentment.config.js'),
    `export default { storage: { type: 'file', dir: ${JSON.stringify(join(dir, 'data'))} },
    collections: { posts: { fields: { title: 'text', date: 'date', body: 'rich' } } } };`,
  );
  writeFileSync(
    join(dir, 'good.html'),
    `<h1 data-cms="a.b">x</h1><img data-cms="pic" src="x"><script src="/cms/client.js"></script>
    <ul data-cms-collection="posts" data-cms-sort="-date" data-cms-where="date=2026-01-01"><template><li data-field="title"></li></template></ul>`,
  );
  const good = cli(['scan', 'good.html', '--config', 'contentment.config.js', '--json'], dir);
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.deepEqual(
    JSON.parse(good.stdout).keys.map((k) => k.key),
    ['a.b', 'pic'],
  );

  writeFileSync(
    join(dir, 'bad.html'),
    `<div data-cms="seo:x">a</div><div data-cms="a.b" data-cms-type="rich">b</div><span data-cms="p" data-cms-type="image">c</span>
    <p data-cms="n"><b>x</b></p><ul data-cms-collection="posts"></ul><ul data-cms-collection="nope"><template></template></ul>
    <ul data-cms-collection="posts" data-cms-sort="body"><template><li data-field="missing"></li></template></ul><div data-cms="o"><i data-cms="inner">z</i></div>`,
  );
  const bad = cli(['scan', 'good.html', 'bad.html', '--config', 'contentment.config.js', '--json'], dir);
  assert.equal(bad.status, 1);
  const messages = JSON.parse(bad.stdout)
    .problems.map((p) => p.message)
    .join('\n');
  for (const expected of [
    /reserved/,
    /used as rich here but text in/,
    /needs an <img>/,
    /plain text but contains markup/,
    /no <template>/,
    /Unknown collection "nope"/,
    /Cannot sort "posts" by "body"/,
    /no field "missing"/,
    /contains another data-cms/,
  ]) {
    assert.match(messages, expected);
  }
  assert.match(cli(['scan', 'good.html'], dir).stdout, /0 error/);

  const doctor = cli(['doctor', '--config', 'contentment.config.js', '--json'], dir);
  assert.equal(doctor.status, 1); // no users yet
  assert.match(doctor.stdout, /No users yet/);
  assert.equal(JSON.parse(cli(['describe', '--config', 'contentment.config.js'], dir).stdout).collections[0].fields.length, 3);
  assert.deepEqual(JSON.parse(cli(['list', '--config', 'contentment.config.js'], dir).stdout), []);
  assert.equal(cli(['bogus'], dir).status, 1);
});

test('scan understands relations and repeatable blocks', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cms-cli-'));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(
    join(dir, 'contentment.config.js'),
    `export default { storage: { type: 'file', dir: ${JSON.stringify(join(dir, 'data'))} },
    collections: { authors: { fields: { name: 'text' } },
      posts: { fields: { title: 'text', author: { type: 'relation', collection: 'authors' }, blocks: { type: 'list', fields: { heading: 'text', text: 'rich' } } } } } };`,
  );
  writeFileSync(
    join(dir, 'ok.html'),
    `<ul data-cms-collection="posts" data-cms-expand="author"><template><li><b data-field="author.name"></b>
    <div data-field="blocks"><template><h2 data-field="heading"></h2></template></div></li></template></ul>`,
  );
  const ok = cli(['scan', 'ok.html', '--config', 'contentment.config.js', '--json'], dir);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  writeFileSync(
    join(dir, 'bad.html'),
    `<ul data-cms-collection="posts"><template><b data-field="author.name"></b><i data-field="title.x"></i>
    <div data-field="blocks"><template><h2 data-field="title"></h2></template></div></template></ul>`,
  );
  const bad = cli(['scan', 'bad.html', '--config', 'contentment.config.js', '--json'], dir);
  const messages = JSON.parse(bad.stdout)
    .problems.map((p) => p.message)
    .join('\n');
  assert.match(messages, /needs data-cms-expand="author"/);
  assert.match(messages, /"title.x" reaches into "title", which is not a relation/);
  assert.match(messages, /List "blocks" has no field "title"/);
});

test('reset-2fa turns off two-step sign-in and never creates an account', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cms-cli-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const ORIGIN = 'https://site.test',
    PASS = 'correct horse battery';
  const storage = { type: 'file', dir: join(dir, 'data') };
  writeFileSync(join(dir, 'contentment.config.js'), `export default { storage: ${JSON.stringify(storage)} };`);
  const call = async (cms, path, { body, cookie, csrf, method = 'POST' } = {}) => {
    const res = await cms.handle(
      new Request(ORIGIN + '/cms/api' + path, {
        method,
        headers: { origin: ORIGIN, 'content-type': 'application/json', ...(cookie && { cookie }), ...(csrf && { 'x-csrf-token': csrf }) },
        body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
      }),
      { ip: '1.1.1.1' },
    );
    return {
      status: res.status,
      data: await res.json(),
      cookie: res.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; '),
    };
  };
  // Set up an admin with two-step sign-in turned on.
  let cms = createCMS({ storage, origin: ORIGIN });
  await cms.createUser('a@x.test', PASS, 'admin');
  const login = await call(cms, '/login', { body: { email: 'a@x.test', password: PASS } });
  const { csrf } = (await call(cms, '/me', { method: 'GET', cookie: login.cookie })).data;
  const { secret } = (await call(cms, '/2fa/setup', { cookie: login.cookie, csrf })).data;
  assert.equal(
    (await call(cms, '/2fa/enable', { cookie: login.cookie, csrf, body: { code: totp.code(secret, Math.floor(Date.now() / 30000)) } }))
      .status,
    200,
  );
  assert.equal((await call(cms, '/login', { body: { email: 'a@x.test', password: PASS } })).data.needs2fa, true);
  await cms.close();

  // A mistyped address fails and adds nobody, even with CMS_PASSWORD set.
  const typo = cli(['reset-2fa', 'typo@x.test', '--config', 'contentment.config.js'], dir, { CMS_PASSWORD: 'a long enough password' });
  assert.equal(typo.status, 1, typo.stdout + typo.stderr);
  assert.doesNotMatch(typo.stdout, /Created/);
  const ok = cli(['reset-2fa', 'a@x.test', '--config', 'contentment.config.js'], dir);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);

  cms = createCMS({ storage, origin: ORIGIN });
  t.after(() => cms.close());
  assert.equal(await cms.userCount(), 1);
  const after = await call(cms, '/login', { body: { email: 'a@x.test', password: PASS } });
  assert.equal(after.status, 200);
  assert.ok(!after.data.needs2fa, 'second step is gone');
});

test('--help succeeds, and --config without a file is a clear error', () => {
  const dir = tmpdir();
  for (const args of [['--help'], ['-h'], ['help'], ['scan', '--help'], []]) {
    const r = cli(args, dir);
    assert.equal(r.status, 0, args.join(' '));
    assert.match(r.stdout, /Usage: contentment/);
  }
  const bad = cli(['scan', 'x.html', '--config'], dir);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /--config needs a file/);
  assert.equal(cli(['bogus'], dir).status, 1);
});
