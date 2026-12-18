const router = require('express').Router();
const { query, withSql } = require('../db');
const { h, intParam } = require('../util');

// Billed / collected / outstanding per semester — GROUPING SETS gives the grand total row too
router.get('/summary', h(async (req, res) => {
  res.json(await withSql(`
    SELECT coalesce(semester, 'All semesters') AS semester,
           sum(amount)                                         AS billed,
           sum(paid)                                           AS collected,
           sum(due)                                            AS outstanding,
           round(100.0 * sum(paid) / nullif(sum(amount), 0), 1) AS collection_rate,
           count(*) FILTER (WHERE payment_status = 'Overdue')  AS overdue
    FROM   v_invoice_status
    GROUP  BY GROUPING SETS ((semester_id, semester), ())
    ORDER  BY semester_id NULLS LAST`));
}));

router.get('/invoices', h(async (req, res) => {
  const page = Math.max(Number(req.query.page) || 1, 1);
  const size = Math.min(Number(req.query.size) || 20, 100);
  const q = (req.query.q || '').trim();
  res.json(await withSql(`
    SELECT invoice_id, student_id, student_code, full_name, semester, amount, paid, due,
           due_date, payment_status, count(*) OVER () AS total
    FROM   v_invoice_status
    WHERE  ($1::text IS NULL OR payment_status = $1)
      AND  ($2::int  IS NULL OR semester_id = $2)
      AND  ($3 = '' OR student_code ILIKE '%' || $3 || '%' OR full_name ILIKE '%' || $3 || '%')
    ORDER  BY due DESC, invoice_id
    LIMIT  $4 OFFSET $5`,
    [req.query.status || null, req.query.semester ? Number(req.query.semester) : null, q, size, (page - 1) * size]));
}));

router.get('/invoices/:id/payments', h(async (req, res) => {
  const id = intParam(req.params.id, 'id');
  res.json(await query(`
    SELECT payment_id, amount, method, txn_ref, paid_at
    FROM payments WHERE invoice_id = $1 ORDER BY paid_at`, [id]));
}));

// Record a payment — trg_payment_guard rejects over-payment (code OVERPAYMENT)
router.post('/payments', h(async (req, res) => {
  const invoiceId = intParam(req.body.invoice_id, 'invoice_id');
  const amount = Number(req.body.amount);
  const method = req.body.method;
  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ error: 'Amount must be a positive number', code: 'INVALID_AMOUNT' });
  }
  const txnRef = req.body.txn_ref?.trim() || null;
  const [row] = await query(`
    INSERT INTO payments (invoice_id, amount, method, txn_ref)
    VALUES ($1, $2, $3, $4)
    RETURNING payment_id, invoice_id, amount, method, txn_ref, paid_at`,
    [invoiceId, amount, method, txnRef]);
  res.status(201).json(row);
}));

module.exports = router;
