const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/university_erp',
  max: 10,
  // search_path (erp schema) is set on the database itself by db/init/01_schema.sql
});

// NUMERIC comes back as string by default; the API wants numbers
const { types } = require('pg');
types.setTypeParser(types.builtins.NUMERIC, (v) => (v === null ? null : parseFloat(v)));
// DATE stays a plain 'YYYY-MM-DD' string (no timezone shifting)
types.setTypeParser(types.builtins.DATE, (v) => v);
types.setTypeParser(types.builtins.INT8, (v) => (v === null ? null : parseInt(v, 10)));

/** Run a query and return rows. */
async function query(sql, params = []) {
  const { rows } = await pool.query(sql, params);
  return rows;
}

/** Run a query and return { sql, rows } so the UI can show the SQL behind each panel. */
async function withSql(sql, params = []) {
  return { sql: dedent(sql), rows: await query(sql, params) };
}

/** Run fn(client) inside a transaction. */
async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

function dedent(s) {
  const lines = s.replace(/^\n+|\s+$/g, '').split('\n');
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length));
  return lines.map((l) => l.slice(indent)).join('\n');
}

module.exports = { pool, query, withSql, tx };
