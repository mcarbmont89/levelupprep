// Minimal Cloudflare D1 stand-in on top of node:sqlite, so the API can be tested with no network and no wrangler.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

export function createD1(migrationsDir = new URL('../migrations/', import.meta.url)) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const f of readdirSync(migrationsDir).filter((x) => x.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(f, migrationsDir), 'utf8'));

  const prepare = (sql) => {
    const stmt = db.prepare(sql);
    let args = [];
    const self = {
      bind(...a) { args = a; return self; },
      async first(col) { const r = stmt.get(...args); return r === undefined ? null : col ? r[col] : { ...r }; },
      async all() { return { results: stmt.all(...args).map((r) => ({ ...r })), meta: {} }; },
      async run() { const r = stmt.run(...args); return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    };
    return self;
  };
  return {
    prepare,
    async batch(stmts) { // atomic, like D1
      db.exec('BEGIN');
      try { const out = []; for (const s of stmts) out.push(await s.run()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    raw: db,
  };
}
