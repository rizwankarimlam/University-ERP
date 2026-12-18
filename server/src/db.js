// Two ways to run the database:
//  1. DATABASE_URL is set   -> a real PostgreSQL server through node-postgres (pg)
//  2. DATABASE_URL is unset -> PGlite: the real PostgreSQL engine compiled to WebAssembly,
//     running inside this Node process. Every start re-creates the demo data from
//     db/init/*.sql, which makes free hosting easy (no database service, no passwords).
const fs = require('fs');
const path = require('path');

const MODE = process.env.DATABASE_URL ? 'server' : 'embedded';
const INIT_DIR = path.join(__dirname, '..', '..', 'db', 'init');

let backend; // { query(sql, params) -> rows, end() }

async function init() {
  if (backend) return backend;
  if (MODE === 'server') {
    const { Pool, types } = require('pg');
    // NUMERIC and BIGINT as JS numbers; DATE as a plain 'YYYY-MM-DD' string
    types.setTypeParser(types.builtins.NUMERIC, (v) => (v === null ? null : parseFloat(v)));
    types.setTypeParser(types.builtins.INT8, (v) => (v === null ? null : parseInt(v, 10)));
    types.setTypeParser(types.builtins.DATE, (v) => v);
    // search_path (erp schema) is set on the database itself by db/init/01_schema.sql
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
    backend = {
      query: async (sql, params) => (await pool.query(sql, params)).rows,
      end: () => pool.end(),
    };
  } else {
    const { PGlite, types } = await import('@electric-sql/pglite');
    const t0 = Date.now();
    const db = new PGlite({
      initialMemory: 128 * 1024 * 1024,
      parsers: {
        [types.NUMERIC]: (v) => (v === null ? null : parseFloat(v)),
        [types.INT8]: (v) => (v === null ? null : parseInt(v, 10)),
        [types.DATE]: (v) => v,
      },
    });
    await db.waitReady;
    for (const file of fs.readdirSync(INIT_DIR).filter((f) => f.endsWith('.sql')).sort()) {
      await db.exec(fs.readFileSync(path.join(INIT_DIR, file), 'utf8'));
    }
    await db.exec('SET search_path TO erp, public');
    console.log(`Embedded PostgreSQL (PGlite) ready with demo data in ${Date.now() - t0} ms`);
    backend = {
      query: async (sql, params) => (await db.query(sql, params)).rows,
      end: () => db.close(),
    };
  }
  return backend;
}

/** Run a query and return rows. */
async function query(sql, params = []) {
  return (await init()).query(sql, params);
}

/** Run a query and return { sql, rows } so the UI can show the SQL behind each panel. */
async function withSql(sql, params = []) {
  return { sql: dedent(sql), rows: await query(sql, params) };
}

function dedent(s) {
  const lines = s.replace(/^\n+|\s+$/g, '').split('\n');
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length));
  return lines.map((l) => l.slice(indent)).join('\n');
}

module.exports = { MODE, init, query, withSql, end: () => backend && backend.end() };
