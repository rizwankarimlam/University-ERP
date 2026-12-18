// Two ways to run the database:
//  1. DATABASE_URL is set   -> your own PostgreSQL server
//  2. DATABASE_URL is unset -> an embedded PostgreSQL 16 server (the embedded-postgres
//     package ships the real postgres binaries). It is created in a temp folder, the demo
//     data is built from db/init/*.sql, and it is thrown away on exit. This makes free
//     hosting easy: no separate database service and no secrets to configure.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Pool, Client, types } = require('pg');

// NUMERIC and BIGINT as JS numbers; DATE as a plain 'YYYY-MM-DD' string
types.setTypeParser(types.builtins.NUMERIC, (v) => (v === null ? null : parseFloat(v)));
types.setTypeParser(types.builtins.INT8, (v) => (v === null ? null : parseInt(v, 10)));
types.setTypeParser(types.builtins.DATE, (v) => v);

const MODE = process.env.DATABASE_URL ? 'server' : 'embedded';
const INIT_DIR = path.join(__dirname, '..', '..', 'db', 'init');

let pool;
let embedded;
let starting;
let dataDir;

async function startEmbedded() {
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const t0 = Date.now();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'unierp-pg-'));
  const port = Number(process.env.EMBEDDED_PG_PORT) || 54329;
  const password = crypto.randomBytes(18).toString('hex'); // local only, never leaves this process
  embedded = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: 'postgres',
    password,
    port,
    persistent: false,
    // PostgreSQL refuses to run as root; if we are root (some containers), run it as a postgres user
    createPostgresUser: typeof process.getuid === 'function' && process.getuid() === 0,
    onLog: () => {},
    onError: (e) => console.error(String(e).trim()),
    // small footprint, so it fits free hosting plans (512 MB)
    postgresFlags: ['-c', 'shared_buffers=16MB', '-c', 'max_connections=20',
                    '-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off'],
  });
  await embedded.initialise();
  await embedded.start();
  await embedded.createDatabase('university_erp');
  const url = `postgres://postgres:${password}@localhost:${port}/university_erp`;

  const client = new Client({ connectionString: url });
  await client.connect();
  client.on('notice', () => {});
  for (const file of fs.readdirSync(INIT_DIR).filter((f) => f.endsWith('.sql')).sort()) {
    await client.query(fs.readFileSync(path.join(INIT_DIR, file), 'utf8'));
  }
  await client.end();
  console.log(`Embedded PostgreSQL 16 ready with demo data in ${Date.now() - t0} ms`);
  return url;
}

/** Start the database (embedded mode builds and seeds it). Safe to call many times. */
function init() {
  if (!starting) {
    starting = (async () => {
      const url = MODE === 'server' ? process.env.DATABASE_URL : await startEmbedded();
      // search_path (erp schema) is set on the database itself by db/init/01_schema.sql
      pool = new Pool({ connectionString: url, max: 10 });
      // An idle connection dropped by the server (restart, shutdown) must not crash the app
      pool.on('error', (err) => console.error('PostgreSQL connection error:', err.message));
    })();
  }
  return starting;
}

async function end() {
  if (pool) await pool.end();
  if (embedded) await embedded.stop();
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
}

/** Run a query and return rows. */
async function query(sql, params = []) {
  await init();
  return (await pool.query(sql, params)).rows;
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

module.exports = { MODE, init, query, withSql, end };
