require('dotenv').config({ quiet: true });
const path = require('path');
const express = require('express');
const db = require('./db');

const app = express();
app.use(express.json());

// Front-end (plain HTML/CSS/JS) and Chart.js served locally — no CDN needed
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/vendor', express.static(path.join(__dirname, '..', 'node_modules', 'chart.js', 'dist')));

// Health check for hosting platforms (Render, Railway, ...)
app.get('/api/health', async (req, res) => {
  try { await db.query('SELECT 1'); res.json({ ok: true, mode: db.MODE }); }
  catch (e) { res.status(503).json({ ok: false, error: e.message }); }
});

app.use('/api', require('./routes/meta'));
app.use('/api/analytics', require('./routes/analytics'));
app.use('/api/students', require('./routes/students'));
app.use('/api/registration', require('./routes/registration'));
app.use('/api/courses', require('./routes/courses'));
app.use('/api/finance', require('./routes/finance'));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Map PostgreSQL errors to HTTP responses.
// Business rules raised by triggers use SQLSTATE P0001 and put a machine code in HINT.
app.use((err, req, res, next) => {
  const map = { P0001: 409, 23505: 409, 23503: 409, 23514: 400, '22P02': 400, 23502: 400 };
  const status = err.status || map[err.code] || 500;
  if (status === 500) console.error(err);
  res.status(status).json({
    error: err.message,
    code: err.hint || err.code || 'ERROR',
    constraint: err.constraint,
  });
});

const port = process.env.PORT || 3000;
let server;
// Prepare the database first (embedded mode builds and seeds it), then accept requests
db.init().then(() => {
  server = app.listen(port, () => {
    console.log(`University ERP running at http://localhost:${port} (database: ${db.MODE})`);
  });
}).catch((err) => {
  console.error('Database start-up failed:', err.message);
  process.exit(1);
});

// Stop the embedded database cleanly too
const shutdown = () => {
  const done = () => db.end().catch(() => {}).finally(() => process.exit(0));
  server ? server.close(done) : done();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
