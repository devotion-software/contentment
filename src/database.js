/*
 * Database storage: the same records as the file and S3 drivers, one row each, in one table.
 * A row changes only if its etag is still the one that was read.
 */
import { randomUUID } from 'node:crypto';
import { Conflict } from './conflict.js';

const load = async (name) => {
  try {
    return await import(name);
  } catch (e) {
    if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e;
    throw new Error(`Install the database driver first: npm install ${name}`, { cause: e });
  }
};

/** Each dialect provides query(sql with ? marks, params) -> {rows, changed}, transaction(fn(query)) and close(). */
const DIALECTS = {
  async mariadb({ pool, url, ...options }) {
    const own = !pool;
    if (own) {
      delete options.type;
      delete options.table;
      delete options.media;
      const driver = await load('mariadb');
      // The connector accepts mariadb:// URLs only.
      const target = url ? url.replace(/^mysql:/, 'mariadb:') : options;
      // One connection first: a pool retries a refused sign-in until it times out, which hides the reason.
      try {
        await (await driver.createConnection(target)).end();
      } catch (e) {
        if (e.code === 'ER_CANNOT_RETRIEVE_RSA_KEY')
          throw new Error(
            'MySQL 8 signs in with caching_sha2_password, which needs an encrypted connection (the ssl option) or, on a network you trust, allowPublicKeyRetrieval: true',
            { cause: e },
          );
        throw e;
      }
      pool = driver.createPool(url ? target : { connectionLimit: 5, ...options });
    }
    const run = async (on, sql, params = []) => {
      const out = await on.query(sql, params);
      return Array.isArray(out) ? { rows: out, changed: 0 } : { rows: [], changed: Number(out.affectedRows) };
    };
    return {
      // utf8mb4_bin so that sorting matches the other databases and file storage.
      text: 'CHARACTER SET utf8mb4 COLLATE utf8mb4_bin',
      long: 'MEDIUMTEXT',
      float: 'DOUBLE',
      key: 'VARBINARY(191)',
      columns: 'k VARBINARY(191) PRIMARY KEY, etag CHAR(36) NOT NULL, body LONGBLOB NOT NULL, modified BIGINT NOT NULL',
      query: (sql, params) => run(pool, sql, params),
      async transaction(fn) {
        const conn = await pool.getConnection();
        try {
          await conn.beginTransaction();
          const result = await fn((sql, params) => run(conn, sql, params));
          await conn.commit();
          return result;
        } catch (e) {
          await conn.rollback().catch(() => {});
          throw e;
        } finally {
          conn.release();
        }
      },
      isDuplicate: (e) => e.code === 'ER_DUP_ENTRY',
      isClash: (e) => ['ER_LOCK_DEADLOCK', 'ER_CHECKREAD', 'ER_LOCK_WAIT_TIMEOUT'].includes(e.code),
      close: () => (own ? pool.end() : undefined),
    };
  },

  async postgres({ pool, url, ...options }) {
    const own = !pool;
    if (own) {
      delete options.type;
      delete options.table;
      delete options.media;
      const { default: pg } = await load('pg');
      pool = new pg.Pool({ max: 5, ...(url ? { connectionString: url } : options) });
      pool.on('error', (e) => console.error('[contentment] database connection lost:', e.message));
    }
    const run = async (on, sql, params = []) => {
      let n = 0;
      const out = await on.query(
        sql.replace(/\?/g, () => `$${++n}`),
        params,
      );
      return { rows: out.rows, changed: out.rowCount };
    };
    return {
      text: 'COLLATE "C"',
      long: 'TEXT',
      float: 'DOUBLE PRECISION',
      key: 'VARCHAR(191) COLLATE "C"',
      columns: 'k VARCHAR(191) COLLATE "C" PRIMARY KEY, etag CHAR(36) NOT NULL, body BYTEA NOT NULL, modified BIGINT NOT NULL',
      query: (sql, params) => run(pool, sql, params),
      async transaction(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await fn((sql, params) => run(client, sql, params));
          await client.query('COMMIT');
          return result;
        } catch (e) {
          await client.query('ROLLBACK').catch(() => {});
          throw e;
        } finally {
          client.release();
        }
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
    const prepared = new Map();
    const query = async (sql, params = []) => {
      // Prepared once per statement text (the queries are built from a small fixed set).
      let statement = prepared.get(sql);
      if (!statement) {
        if (prepared.size > 500) prepared.clear();
        prepared.set(sql, (statement = db.prepare(sql)));
      }
      if (/^SELECT/.test(sql)) return { rows: statement.all(...params), changed: 0 };
      return { rows: [], changed: Number(statement.run(...params).changes) };
    };
    let queue = Promise.resolve();
    return {
      text: '',
      long: 'TEXT',
      float: 'REAL',
      key: 'TEXT',
      columns: 'k TEXT PRIMARY KEY, etag TEXT NOT NULL, body BLOB NOT NULL, modified INTEGER NOT NULL',
      query,
      // One connection, so transactions take turns.
      transaction(fn) {
        const turn = queue.then(async () => {
          db.exec('BEGIN IMMEDIATE');
          try {
            const result = await fn(query);
            db.exec('COMMIT');
            return result;
          } catch (e) {
            db.exec('ROLLBACK');
            throw e;
          }
        });
        queue = turn.catch(() => {});
        return turn;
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

  const connect = () =>
    (ready ??= (async () => {
      const db = await DIALECTS[config.type](config);
      try {
        // Look before creating, so an account without CREATE rights can use a prepared table.
        await db.query(`SELECT k FROM ${table} WHERE 1 = 0`).catch(() => db.query(`CREATE TABLE IF NOT EXISTS ${table} (${db.columns})`));
      } catch (e) {
        await db.close();
        throw e;
      }
      return db;
    })().catch((e) => {
      ready = undefined;
      throw e;
    }));

  async function write(db, sql, params) {
    try {
      return (await db.query(sql, params)).changed;
    } catch (e) {
      if (db.isDuplicate(e) || db.isClash(e)) throw new Conflict();
      throw e;
    }
  }

  // Extra tables holding one column per searchable value, built from the published version. With languages, an item
  // also has rows for each other language under its translation's key (translations/<lang>/<collection>/<id>.json).
  const items = `${table}_items`;
  const fields = `${table}_fields`;
  // One row per related item for relations to several items, so a filter can ask for any of them.
  const links = `${table}_links`;
  let indexReady;
  const indexed = () =>
    (indexReady ??= (async () => {
      const db = await connect();
      const ensure = (name, ...statements) =>
        db.query(`SELECT k FROM ${name} WHERE 1 = 0`).catch(async () => {
          for (const sql of statements) await db.query(sql);
        });
      await ensure(
        items,
        `CREATE TABLE IF NOT EXISTS ${items} (k ${db.key} PRIMARY KEY, coll VARCHAR(40) NOT NULL, visible SMALLINT NOT NULL, next_at BIGINT, q ${db.long} ${db.text} NOT NULL, d ${db.long} ${db.text})`,
        `CREATE INDEX ${items}_coll ON ${items} (coll, visible, next_at)`,
      );
      // Every search asks which scheduled versions have come due (coll and next_at): this answers it from the index
      // alone. A plain index, so MySQL (which has no partial ones) can have it too; like the sort index, an aid only.
      await db.query(`CREATE INDEX ${items}_due ON ${items} (coll, next_at)`).catch(() => {});
      // Tables made before the dashboard searched here lack its column (the index is then rebuilt; see items.js).
      await db.query(`SELECT d FROM ${items} WHERE 1 = 0`).catch(() => db.query(`ALTER TABLE ${items} ADD COLUMN d ${db.long} ${db.text}`));
      // A digest of what the rows were made from, so a write that changes nothing indexed skips them (see sync).
      await db.query(`SELECT h FROM ${items} WHERE 1 = 0`).catch(() => db.query(`ALTER TABLE ${items} ADD COLUMN h VARCHAR(64)`));
      await ensure(
        fields,
        `CREATE TABLE IF NOT EXISTS ${fields} (k ${db.key} NOT NULL, coll VARCHAR(40) NOT NULL, field VARCHAR(40) NOT NULL, s VARCHAR(191) ${db.text}, n ${db.float}, PRIMARY KEY (k, field))`,
        `CREATE INDEX ${fields}_s ON ${fields} (coll, field, s)`,
        `CREATE INDEX ${fields}_n ON ${fields} (coll, field, n)`,
      );
      // Sorting reads pages straight from this one (see query). Added to tables made before it; it is only ever an
      // aid, so a database that has it already (or refuses it) carries on.
      await db.query(`CREATE INDEX ${fields}_sort ON ${fields} (coll, field, n, s, k)`).catch(() => {});
      // Made after the others: an index built without it is rebuilt (see items.js), which fills it.
      await ensure(
        links,
        `CREATE TABLE IF NOT EXISTS ${links} (k ${db.key} NOT NULL, coll VARCHAR(40) NOT NULL, field VARCHAR(40) NOT NULL, s VARCHAR(191) ${db.text} NOT NULL, PRIMARY KEY (k, field, s))`,
        `CREATE INDEX ${links}_s ON ${links} (coll, field, s)`,
      );
      return db;
    })().catch((e) => {
      indexReady = undefined;
      throw e;
    }));

  const index = {
    /** Replaces the rows for one item; doc null removes them. hash: a digest of doc; rows already made from it stay. */
    // In one transaction, so a search never sees the item half-replaced and a crash leaves the old rows. Two syncs
    // of the same item can clash; the later one simply tries again.
    async sync(k, doc, hash = null) {
      const db = await indexed();
      if (hash) {
        const { rows } = await db.query(`SELECT h FROM ${items} WHERE k = ?`, [k]);
        if (doc ? rows[0]?.h === hash : !rows.length) return;
      }
      for (let attempt = 0; ; attempt++) {
        try {
          return await db.transaction(async (query) => {
            const tx = { query, isDuplicate: db.isDuplicate, isClash: db.isClash };
            await write(tx, `DELETE FROM ${fields} WHERE k = ?`, [k]);
            await write(tx, `DELETE FROM ${links} WHERE k = ?`, [k]);
            await write(tx, `DELETE FROM ${items} WHERE k = ?`, [k]);
            if (!doc) return;
            await write(tx, `INSERT INTO ${items} (k, coll, visible, next_at, q, d, h) VALUES (?, ?, ?, ?, ?, ?, ?)`, [
              k,
              doc.collection,
              doc.visible ? 1 : 0,
              doc.nextAt,
              doc.text,
              doc.dashboard ?? '',
              hash,
            ]);
            // Many rows per statement.
            const insert = async (into, columns, rows) => {
              const marks = `(${columns.map(() => '?').join(', ')})`;
              for (let i = 0; i < rows.length; i += 200) {
                const part = rows.slice(i, i + 200);
                await write(tx, `INSERT INTO ${into} (${columns.join(', ')}) VALUES ${part.map(() => marks).join(', ')}`, part.flat());
              }
            };
            await insert(
              fields,
              ['k', 'coll', 'field', 's', 'n'],
              Object.entries(doc.fields).map(([name, v]) => [k, doc.collection, name, v.s, v.n]),
            );
            await insert(
              links,
              ['k', 'coll', 'field', 's'],
              Object.entries(doc.links ?? {}).flatMap(([name, ids]) => ids.map((id) => [k, doc.collection, name, id])),
            );
          });
        } catch (e) {
          if (!(e instanceof Conflict) || attempt >= 4) throw e;
          await new Promise((r) => setTimeout(r, Math.random() * 30 * (attempt + 1)));
        }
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
      await db.query(`DELETE FROM ${links} WHERE coll = ?`, [collection]);
      await db.query(`DELETE FROM ${items} WHERE coll = ?`, [collection]);
    },
    /** The dashboard's search: keys of a collection's items whose text (drafts too) may hold the term (lowercased). */
    async dashboard(collection, term) {
      const db = await indexed();
      const prefix = `items/${collection}/`;
      const { rows } = await db.query(`SELECT k FROM ${items} WHERE coll = ? AND k >= ? AND k < ? AND (d LIKE ? ESCAPE '!' OR d = '*')`, [
        collection,
        prefix,
        `${prefix.slice(0, -1)}0`,
        `%${term.replace(/[!%_]/g, '!$&')}%`,
      ]);
      return rows.map((r) => r.k.toString());
    },
    /** prefix: whose rows to search, the items themselves (default) or one language's (translations/<lang>/<name>/). */
    async query(collection, q, prefix = `items/${collection}/`) {
      const db = await indexed();
      // Everything from the prefix up to, but excluding, the same text ending in '0' ('0' follows '/').
      let where = 'i.coll = ? AND i.visible = 1 AND i.k >= ? AND i.k < ?';
      const params = [collection, prefix, `${prefix.slice(0, -1)}0`];
      // Each filter matches any of its values (parseQuery gives at most 50, all of one kind: text or number).
      for (const w of q.where) {
        const col = w.many || w.values[0].n === null ? 's' : 'n';
        const marks = w.values.map(() => '?').join(', ');
        where += ` AND EXISTS (SELECT 1 FROM ${w.many ? links : fields} w WHERE w.k = i.k AND w.field = ? AND w.${col} IN (${marks}))`;
        params.push(w.field, ...w.values.map((v) => v[col]));
      }
      if (q.search) {
        where += " AND i.q LIKE ? ESCAPE '!'";
        params.push(`%${q.search.replace(/[!%_]/g, '!$&')}%`);
      }
      const [{ total }] = (await db.query(`SELECT COUNT(*) AS total FROM ${items} i WHERE ${where}`, params)).rows;
      const order = q.sort.desc ? 'DESC' : 'ASC';
      // Items with a value come first, walked in the order of the sort index (every column in one direction, so the
      // page is read straight from it instead of sorting the whole collection). limit and offset are checked integers.
      const valued = `FROM ${fields} o JOIN ${items} i ON i.k = o.k WHERE o.coll = ? AND o.field = ? AND ${where}`;
      const first = (
        await db.query(`SELECT o.k AS k ${valued} ORDER BY o.n ${order}, o.s ${order}, o.k ${order} LIMIT ${q.limit} OFFSET ${q.offset}`, [
          collection,
          q.sort.field,
          ...params,
        ])
      ).rows.map((r) => r.k.toString());
      // Then those without one (createdAt and publishedAt always have one), only when the page reaches them.
      if (first.length < q.limit && q.offset + first.length < Number(total)) {
        const before = first.length
          ? q.offset + first.length
          : Number((await db.query(`SELECT COUNT(*) AS n ${valued}`, [collection, q.sort.field, ...params])).rows[0].n);
        const { rows } = await db.query(
          `SELECT i.k AS k FROM ${items} i WHERE ${where} AND NOT EXISTS (SELECT 1 FROM ${fields} o WHERE o.k = i.k AND o.field = ?)
          ORDER BY i.k ${order} LIMIT ${q.limit - first.length} OFFSET ${Math.max(0, q.offset - before)}`,
          [...params, q.sort.field],
        );
        first.push(...rows.map((r) => r.k.toString()));
      }
      return { keys: first, total: Number(total) };
    },
  };

  return {
    index,
    async get(key, { ifNoneMatch } = {}) {
      const db = await connect();
      // The body only comes back when the caller's copy is not current.
      const [row] = (
        await db.query(`SELECT etag, CASE WHEN etag = ? THEN NULL ELSE body END AS body FROM ${table} WHERE k = ?`, [
          ifNoneMatch ?? '',
          check(key),
        ])
      ).rows;
      if (!row) return null;
      return row.etag === ifNoneMatch ? { notModified: true } : { body: Buffer.from(row.body), etag: row.etag };
    },
    /**
     * Many records in two queries: the etags of all of them, then the bodies of those the caller has no current copy
     * of. etags: { key: etag the caller holds }. Returns Map(key -> null | {notModified} | {body, etag}).
     */
    async getMany(keys, etags = {}) {
      const db = await connect();
      const out = new Map();
      for (let i = 0; i < keys.length; i += 500) {
        const part = keys.slice(i, i + 500).map(check);
        const marks = part.map(() => '?').join(', ');
        const { rows } = await db.query(`SELECT k, etag FROM ${table} WHERE k IN (${marks})`, part);
        const found = new Map(rows.map((r) => [r.k.toString(), r.etag]));
        const stale = [];
        for (const k of part) {
          if (!found.has(k)) out.set(k, null);
          else if (found.get(k) === etags[k]) out.set(k, { notModified: true });
          else stale.push(k);
        }
        if (stale.length) {
          const fresh = await db.query(`SELECT k, etag, body FROM ${table} WHERE k IN (${stale.map(() => '?').join(', ')})`, stale);
          for (const r of fresh.rows) out.set(r.k.toString(), { body: Buffer.from(r.body), etag: r.etag });
          for (const k of stale) if (!out.has(k)) out.set(k, null); // removed between the two queries
        }
      }
      return out;
    },
    async put(key, body, { ifMatch, onlyIfNew } = {}) {
      const db = await connect();
      check(key);
      const etag = randomUUID();
      const values = [etag, Buffer.from(body), Date.now()];
      const insert = () => write(db, `INSERT INTO ${table} (etag, body, modified, k) VALUES (?, ?, ?, ?)`, [...values, key]);
      const update = (extra, params) =>
        write(db, `UPDATE ${table} SET etag = ?, body = ?, modified = ? WHERE k = ?${extra}`, [...values, key, ...params]);
      if (onlyIfNew) await insert();
      else if (ifMatch) {
        if (!(await update(' AND etag = ?', [ifMatch]))) throw new Conflict();
      } else if (!(await update('', []))) {
        // Two writers may both find no row and both insert: the one that loses updates instead.
        try {
          await insert();
        } catch (e) {
          if (!(e instanceof Conflict)) throw e;
          await update('', []);
        }
      }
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
    async verify() {
      await connect();
    },
    async close() {
      const open = ready;
      ready = undefined;
      indexReady = undefined;
      if (open) await (await open).close();
    },
  };
}
