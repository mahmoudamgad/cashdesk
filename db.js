// DB adapter: real Postgres (Neon) when DATABASE_URL is set, embedded PGlite for local dev/tests.
const url = process.env.DATABASE_URL;
let impl;
if (url) {
  const { Pool, types } = require('pg');
  types.setTypeParser(1700, parseFloat);
  types.setTypeParser(20, (v) => parseInt(v, 10));
  const pool = new Pool({ connectionString: url.replace(/([?&])sslmode=[^&]*&?/, '$1').replace(/[?&]$/, ''), ssl: { rejectUnauthorized: false }, max: 5 });
  impl = {
    query: (s, p) => pool.query(s, p).then((r) => r.rows),
    tx: async (fn) => {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const r = await fn((s, p) => c.query(s, p).then((x) => x.rows));
        await c.query('COMMIT');
        return r;
      } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
    },
  };
} else {
  const { PGlite } = require('@electric-sql/pglite');
  const lite = new PGlite(process.env.PGLITE_DIR || undefined);
  const O = { parsers: { 1700: parseFloat, 20: (v) => parseInt(v, 10) } };
  let chain = Promise.resolve();
  const lock = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
  impl = {
    query: (s, p) => lock(() => lite.query(s, p, O).then((r) => r.rows)),
    tx: (fn) => lock(async () => {
      await lite.query('BEGIN');
      try {
        const r = await fn((s, p) => lite.query(s, p, O).then((x) => x.rows));
        await lite.query('COMMIT');
        return r;
      } catch (e) { await lite.query('ROLLBACK'); throw e; }
    }),
  };
}
module.exports = impl;
