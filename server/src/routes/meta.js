const router = require('express').Router();
const { query, withSql } = require('../db');
const { h } = require('../util');

// Headline numbers for the dashboard
router.get('/overview', h(async (req, res) => {
  const [row] = await query(`
    SELECT
      (SELECT name FROM semesters WHERE registration_open)                    AS current_semester,
      (SELECT count(*) FROM students WHERE status = 'active')                 AS active_students,
      (SELECT count(*) FROM faculty)                                          AS faculty,
      (SELECT count(*) FROM courses)                                          AS courses,
      (SELECT round(avg(cgpa), 2) FROM v_student_cgpa WHERE status = 'active') AS avg_cgpa,
      (SELECT count(*) FROM v_student_cgpa
        WHERE standing = 'Probation' AND status = 'active')                   AS on_probation,
      (SELECT count(*) FROM enrollments e JOIN sections s USING (section_id)
         JOIN semesters sem USING (semester_id)
        WHERE sem.registration_open AND e.status = 'enrolled')                AS current_registrations,
      (SELECT coalesce(sum(amount), 0) FROM payments)                         AS total_collected,
      (SELECT coalesce(sum(due), 0) FROM v_invoice_status)                    AS total_outstanding,
      (SELECT count(*) FROM v_invoice_status WHERE payment_status = 'Overdue') AS overdue_invoices
  `);
  res.json(row);
}));

router.get('/departments', h(async (req, res) => {
  res.json(await query(`
    SELECT d.dept_id, d.code, d.name, d.established, f.full_name AS head
    FROM departments d LEFT JOIN faculty f ON f.faculty_id = d.head_faculty_id
    ORDER BY d.dept_id`));
}));

router.get('/semesters', h(async (req, res) => {
  res.json(await query(`
    SELECT semester_id, name, start_date, end_date, registration_open, max_credits
    FROM semesters ORDER BY start_date`));
}));

// Latest changes captured by the audit trigger
router.get('/audit', h(async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  res.json(await withSql(`
    SELECT audit_id, table_name, operation, row_id, old_data, new_data, changed_by, changed_at
    FROM   audit_log
    ORDER  BY audit_id DESC
    LIMIT  $1`, [limit]));
}));

// Re-compute the materialized views (REFRESH ... CONCURRENTLY inside a procedure)
router.post('/admin/refresh-analytics', h(async (req, res) => {
  const t0 = Date.now();
  await query('CALL sp_refresh_analytics()');
  res.json({ ok: true, ms: Date.now() - t0 });
}));

module.exports = router;
