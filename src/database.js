/*
 * Database storage: the same records as the file and S3 drivers, one row each, in one table.
 * A row changes only if its etag is still the one that was read.
 */
import { randomUUID } from 'node:crypto';
import { Conflict } from './conflict.js';

const load = async (name) => {
  try { return await import(name); }
  catch (e) {
    if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e;
    throw new Error(`Install the database driver first: npm install ${name}`);
  }
};

/** Each dialect provides query(sql with ? marks, params) -> {rows, changed} and close(). */
const DIALECTS = {
  async mariadb({ pool, url, ...options }) {
    const own = !pool;
    if (own) {
      delete options.type; delete options.table; delete options.media;
      const driver = await load('mariadb');
      // The connector accepts mariadb:// URLs only.
      pool = driver.createPool(url ? url.replace(/^mysql:/, 'mariadb:') : { connectionLimit: 5, ...options });
    }
    return {
      // utf8mb4_bin so that sorting matches the other databases and file storage.
      text: 'CHARACTER SET utf8mb4 COLLATE utf8mb4_bin', long: 'MEDIUMTEXT', float: 'DOUBLE', key: 'VARBINARY(191)',
      columns: 'k VARBINARY(191) PRIMARY KEY, etag CHAR(36) NOT NULL, body LONGBLOB NOT NULL, modified BIGINT NOT NULL',
      async query(sql, params = []) {
        const out = await pool.query(sql, params);
        return Array.isArray(out) ? { rows: out, changed: 0 } : { rows: [], changed: Number(out.affectedRows) };
      },
      isDuplicate: (e) => e.code === 'ER_DUP_ENTRY',
      isClash: (e) => ['ER_LOCK_DEADLOCK', 'ER_CHECKREAD', 'ER_LOCK_WAIT_TIMEOUT'].includes(e.code),
      close: () => (own ? pool.end() : undefined),
    };
  },

  async postgres({ pool, url, ...options }) {
    const own = !pool;
    if (own) {
      delete options.type; delete options.table; delete options.media;
      const { default: pg } = await load('pg');
      pool = new pg.Pool({ max: 5, ...(url ? { connectionString: url } : options) });
      pool.on('error', (e) => console.error('[contentment] database connection lost:', e.message));
    }
    return {
      text: 'COLLATE "C"', long: 'TEXT', float: 'DOUBLE PRECISION', key: 'VARCHAR(191) COLLATE "C"',
      columns: 'k VARCHAR(191) COLLATE "C" PRIMARY KEY, etag CHAR(36) NOT NULL, body BYTEA NOT NULL, modified BIGINT NOT NULL',
      async query(sql, params = []) {
        let n = 0;
        const out = await pool.query(sql.replace(/\?/g, () => `$${++n}`), params);
        return { rows: out.rows, changed: out.rowCount };
      },
      isDuplicate: (e) => e.code === '23505',
      isClash: (e) => ['40001', '40P01'].includes(e.code),
      close: () => (own ? pool.end() : undefined),
    };
  },

  async sqlite({ file = './cms-data/contentment.db' }) {
    const { DatabaseSync } = await load('node:sqlite');
    const { mkdirSync } = await import('node:fs');
    const { dirname } = await import('node:path');
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    return {
      text: '', long: 'TEXT', float: 'REAL', key: 'TEXT',
      columns: 'k TEXT PRIMARY KEY, etag TEXT NOT NULL, body BLOB NOT NULL, modified INTEGER NOT NULL',
      async query(sql, params = []) {
        const statement = db.prepare(sql);
        if (/^SELECT/.test(sql)) return { rows: statement.all(...params), changed: 0 };
        return { rows: [], changed: Number(statement.run(...params).changes) };
      },
      isDuplicate: (e) => /UNIQUE constraint/.test(e.message),
      isClash: () => false,
      close: () => db.close(),
    };
  },
};
DIALECTS.mysql = DIALECTS.mariadb;
export const DATABASE_TYPES = Object.keys(DIALECTS);

export function databaseStorage(config, check, checkPrefix) {
  const table = config.table ?? 'contentment';
  // Table names cannot be query parameters, so allow only plain identifiers.
  if (!/^[a-zA-Z_]\w{0,62}$/.test(table)) throw new TypeError('storage.table must be letters, numbers and underscores');
  let ready;

  const connect = () => (ready ??= (async () => {
    const db = await DIALECTS[config.type](config);
    try {
      // Look before creating, so an account without CREATE rights can use a prepared table.
      await db.query(`SELECT k FROM ${table} WHERE 1 = 0`).catch(() =>
        db.query(`CREATE TABLE IF NOT EXISTS ${table} (${db.columns})`));
    } catch (e) { await db.close(); throw e; }
    return db;
  })().catch((e) => { ready = undefined; throw e; }));

  async function write(db, sql, params) {
    try { return (await db.query(sql, params)).changed; }
    catch (e) { if (db.isDuplicate(e) || db.isClash(e)) throw new Conflict(); throw e; }
  }

  // Extra tables holding one column per searchable value, built from the published version.
  const items = `${table}_items`;
  const fields = `${table}_fields`;
  let indexReady;
  const indexed = () => (indexReady ??= (async () => {
    const db = await connect();
    const ensure = (name, ...statements) => db.query(`SELECT k FROM ${name} WHERE 1 = 0`)
      .catch(async () => { for (const sql of statements) await db.query(sql); });
    await ensure(items,
      `CREATE TABLE IF NOT EXISTS ${items} (k ${db.key} PRIMARY KEY, coll VARCHAR(40) NOT NULL, visible SMALLINT NOT NULL, next_at BIGINT, q ${db.long} ${db.text} NOT NULL)`,
      `CREATE INDEX ${items}_coll ON ${items} (coll, visible, next_at)`);
    await ensure(fields,
      `CREATE TABLE IF NOT EXISTS ${fields} (k ${db.key} NOT NULL, coll VARCHAR(40) NOT NULL, field VARCHAR(40) NOT NULL, s VARCHAR(191) ${db.text}, n ${db.float}, PRIMARY KEY (k, field))`,
      `CREATE INDEX ${fields}_s ON ${fields} (coll, field, s)`,
      `CREATE INDEX ${fields}_n ON ${fields} (coll, field, n)`);
    return db;
  })().catch((e) => { indexReady = undefined; throw e; }));

  const index = {
    /** Replaces the rows for one item; doc null removes them. */
    async sync(k, doc) {
      const db = await indexed();
      await write(db, `DELETE FROM ${fields} WHERE k = ?`, [k]);
      await write(db, `DELETE FROM ${items} WHERE k = ?`, [k]);
      if (!doc) return;
      await write(db, `INSERT INTO ${items} (k, coll, visible, next_at, q) VALUES (?, ?, ?, ?, ?)`, [k, doc.collection, doc.visible ? 1 : 0, doc.nextAt, doc.text]);
      for (const [name, v] of Object.entries(doc.fields)) {
        await write(db, `INSERT INTO ${fields} (k, coll, field, s, n) VALUES (?, ?, ?, ?, ?)`, [k, doc.collection, name, v.s, v.n]);
      }
    },
    /** Items whose scheduled time has passed since they were indexed. */
    async due(collection, now) {
      const db = await indexed();
      return (await db.query(`SELECT k FROM ${items} WHERE coll = ? AND next_at <= ?`, [collection, now])).rows.map((r) => r.k.toString());
    },
    async clear(collection) {
      const db = await indexed();
      await db.query(`DELETE FROM ${fields} WHERE coll = ?`, [collection]);
      await db.query(`DELETE FROM ${items} WHERE coll = ?`, [collection]);
    },
    async query(collection, q) {
      const db = await indexed();
      let where = 'i.coll = ? AND i.visible = 1';
      const params = [collection];
      for (const w of q.where) {
        where += ` AND EXISTS (SELECT 1 FROM ${fields} w WHERE w.k = i.k AND w.field = ? AND w.${w.n === null ? 's' : 'n'} = ?)`;
        params.push(w.field, w.n === null ? w.s : w.n);
      }
      if (q.search) {
        where += " AND i.q LIKE ? ESCAPE '!'";
        params.push(`%${q.search.replace(/[!%_]/g, '!$&')}%`);
      }
      const [{ total }] = (await db.query(`SELECT COUNT(*) AS total FROM ${items} i WHERE ${where}`, params)).rows;
      const order = q.sort.desc ? 'DESC' : 'ASC';
      // limit and offset are checked integers.
      const { rows } = await db.query(`SELECT i.k AS k FROM ${items} i LEFT JOIN ${fields} o ON o.k = i.k AND o.field = ?
        WHERE ${where} ORDER BY CASE WHEN o.k IS NULL THEN 1 ELSE 0 END, o.n ${order}, o.s ${order}, i.k ASC
        LIMIT ${q.limit} OFFSET ${q.offset}`, [q.sort.field, ...params]);
      return { keys: rows.map((r) => r.k.toString()), total: Number(total) };
    },
  };

  return {
    index,
    async get(key, { ifNoneMatch } = {}) {
      const db = await connect();
      const [row] = (await db.query(`SELECT etag, body FROM ${table} WHERE k = ?`, [check(key)])).rows;
      if (!row) return null;
      return row.etag === ifNoneMatch ? { notModified: true } : { body: Buffer.from(row.body), etag: row.etag };
    },
    async put(key, body, { ifMatch, onlyIfNew } = {}) {
      const db = await connect();
      check(key);
      const etag = randomUUID();
      const values = [etag, Buffer.from(body), Date.now()];
      const insert = () => write(db, `INSERT INTO ${table} (etag, body, modified, k) VALUES (?, ?, ?, ?)`, [...values, key]);
      const update = (extra, params) => write(db, `UPDATE ${table} SET etag = ?, body = ?, modified = ? WHERE k = ?${extra}`, [...values, key, ...params]);
      if (onlyIfNew) await insert();
      else if (ifMatch) { if (!(await update(' AND etag = ?', [ifMatch]))) throw new Conflict(); }
      else if (!(await update('', []))) await insert();
      return etag;
    },
    async delete(key) {
      const db = await connect();
      await db.query(`DELETE FROM ${table} WHERE k = ?`, [check(key)]);
    },
    async list(prefix) {
      checkPrefix(prefix);
      const db = await connect();
      // Everything from "users/" up to, but excluding, "users0" ('0' follows '/').
      const { rows } = await db.query(`SELECT k, etag, modified FROM ${table} WHERE k >= ? AND k < ?`, [prefix, `${prefix.slice(0, -1)}0`]);
      return rows.map((r) => ({ key: r.k.toString(), etag: r.etag, modified: Number(r.modified) }));
    },
    async verify() { await connect(); },
    async close() {
      const open = ready;
      ready = undefined;
      indexReady = undefined;
      if (open) await (await open).close();
    },
  };
}
