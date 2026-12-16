// The example site with a fresh, throwaway store, for the browser tests. Run by playwright.config.js.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCMS } from '../src/index.js';
import { USERS, PASSWORD } from './users.js';

const dir = mkdtempSync(join(tmpdir(), 'contentment-e2e-'));
process.env.CONTENTMENT_STORAGE = 'file';
process.env.CONTENTMENT_DATA = dir;
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  });

const seed = createCMS({ storage: { type: 'file', dir } });
for (const [role, email] of Object.entries(USERS)) await seed.createUser(email, PASSWORD, role);
await seed.close?.();

await import('../example/server.js');
