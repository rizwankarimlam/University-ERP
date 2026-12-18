// Every analytics endpoint returns { sql, rows } — the dashboard shows the SQL behind each chart.
const router = require('express').Router();
const { withSql } = require('../db');
const { h } = require('../util');

// Average GPA per department per semester (materialized view)
router.get('/gpa-trend', h(async (req, res) => {
  res.json(await withSql(`
    SELECT dept_code, semester, start_date, avg_gpa, pass_rate, students
    FROM   mv_dept_semester_stats
    ORDER  BY start_date, dept_code`));
}));

// Grade distribution, optionally for one department
router.get('/grade-distribution', h(async (req, res) => {
  res.json(await withSql(`
    SELECT g.letter, g.grade_point, count(t.enrollment_id) AS results
    FROM   grade_scale g
    LEFT   JOIN (
        SELECT t.letter, t.enrollment_id
        FROM   v_transcript t
        JOIN   students st ON st.student_id = t.student_id
        JOIN   programs p  ON p.program_id  = st.program_id
        JOIN   departments d ON d.dept_id   = p.dept_id
        WHERE  $1::text IS NULL OR d.code = $1
    ) t ON t.letter = g.letter
    GROUP  BY g.letter, g.grade_point
    ORDER  BY g.grade_point DESC`, [req.query.dept || null]));
}));

// Top N students per department — DENSE_RANK() OVER (PARTITION BY ...)
router.get('/top-students', h(async (req, res) => {
  const n = Math.min(Number(req.query.n) || 3, 10);
  res.json(await withSql(`
    SELECT dept_code, rnk, student_id, student_code, full_name, cgpa, earned_credits
    FROM (
        SELECT c.*,
               dense_rank() OVER (PARTITION BY dept_code ORDER BY cgpa DESC) AS rnk
        FROM   v_student_cgpa c
        WHERE  cgpa IS NOT NULL AND earned_credits >= 12 AND status = 'active'
    ) ranked
    WHERE  rnk <= $1
    ORDER  BY dept_code, rnk, student_code`, [n]));
}));

// Hardest courses by fail rate (materialized view)
router.get('/hardest-courses', h(async (req, res) => {
  res.json(await withSql(`
    SELECT course_id, code, title, dept_code, results, avg_marks, median_marks, fail_rate
    FROM   mv_course_stats
    WHERE  results >= 30
    ORDER  BY fail_rate DESC, avg_marks
    LIMIT  8`));
}));

// Monthly collections with a running total — SUM() OVER (ORDER BY ...)
router.get('/fee-collection', h(async (req, res) => {
  res.json(await withSql(`
    SELECT to_char(month, 'Mon YY') AS label, month, collected,
           sum(collected) OVER (ORDER BY month) AS running_total
    FROM (
        SELECT date_trunc('month', paid_at)::date AS month, sum(amount) AS collected
        FROM   payments
        GROUP  BY 1
    ) m
    ORDER  BY month`));
}));

// Collection by payment method — FILTER-based pivot
router.get('/payment-methods', h(async (req, res) => {
  res.json(await withSql(`
    SELECT method, count(*) AS payments, sum(amount) AS amount,
           round(100.0 * sum(amount) / sum(sum(amount)) OVER (), 1) AS share
    FROM   payments
    GROUP  BY method
    ORDER  BY amount DESC`));
}));

// Cohort retention
router.get('/retention', h(async (req, res) => {
  res.json(await withSql(`
    SELECT adm.name AS cohort,
           count(*)                                       AS admitted,
           count(*) FILTER (WHERE st.status = 'active')   AS active,
           round(100.0 * count(*) FILTER (WHERE st.status = 'active') / count(*), 1) AS retention_pct
    FROM   students st
    JOIN   semesters adm ON adm.semester_id = st.admission_semester_id
    GROUP  BY adm.semester_id, adm.name
    ORDER  BY adm.semester_id`));
}));

// Active students on probation, with advisor and outstanding dues — LATERAL join
router.get('/probation', h(async (req, res) => {
  res.json(await withSql(`
    SELECT c.student_id, c.student_code, c.full_name, c.dept_code, c.cgpa,
           f.full_name AS advisor, dues.total_due
    FROM   v_student_cgpa c
    JOIN   students st ON st.student_id = c.student_id
    LEFT   JOIN faculty f ON f.faculty_id = st.advisor_id
    CROSS  JOIN LATERAL (
        SELECT coalesce(sum(v.due), 0) AS total_due
        FROM   v_invoice_status v
        WHERE  v.student_id = c.student_id
    ) dues
    WHERE  c.standing = 'Probation' AND c.status = 'active'
    ORDER  BY c.cgpa
    LIMIT  15`));
}));

module.exports = router;
