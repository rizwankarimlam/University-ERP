// Creates the database (if missing) and runs every file in db/init in order.
// Usage: npm run db:setup         (uses DATABASE_URL from .env)
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const url = new URL(process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/university_erp');
const dbName = url.pathname.slice(1) || 'university_erp';

// Creates the database if it is missing. Hosted providers (Neon, Supabase, Render)
// create it for you and may not allow this, so any failure here is ignored.
async function ensureDatabase() {
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new Client({ connectionString: admin.toString() });
  try { await client.connect(); } catch { return; }
  const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (!rowCount) {
    await client.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
    console.log(`✔ created database ${dbName}`);
  }
  await client.end();
}

// Role-based security needs CREATE ROLE, which some hosted plans don't allow.
// The app does not depend on it, so that one file may fail with a warning.
const OPTIONAL = new Set(['05_security.sql']);

async function run() {
  await ensureDatabase().catch(() => {});
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  client.on('notice', () => {}); // hide "schema does not exist, skipping" notices

  const dir = path.join(__dirname, '..', '..', 'db', 'init');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const t0 = Date.now();
    try {
      await client.query(fs.readFileSync(path.join(dir, file), 'utf8'));
      console.log(`✔ ${file.padEnd(28)} ${Date.now() - t0} ms`);
    } catch (err) {
      if (!OPTIONAL.has(file)) throw new Error(`${file}: ${err.message}`);
      await client.query('ROLLBACK').catch(() => {});
      console.warn(`⚠ ${file.padEnd(28)} skipped (${err.message})`);
    }
  }

  const { rows } = await client.query(`
    SELECT (SELECT count(*) FROM erp.students)    AS students,
           (SELECT count(*) FROM erp.enrollments) AS enrollments,
           (SELECT count(*) FROM erp.payments)    AS payments`);
  console.log('Done:', rows[0]);
  await client.end();
}

run().catch((err) => {
  console.error('✖ Setup failed:', err.message);
  process.exit(1);
});
