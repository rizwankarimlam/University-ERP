const router = require('express').Router();
const { query, withSql } = require('../db');
const { h, intParam } = require('../util');

// Search + filter + paginate. count(*) OVER () returns the total in the same query.
router.get('/', h(async (req, res) => {
  const page = Math.max(Number(req.query.page) || 1, 1);
  const size = Math.min(Number(req.query.size) || 20, 100);
  const q = (req.query.q || '').trim();
  res.json(await withSql(`
    SELECT student_id, student_code, full_name, dept_code, program_code, admitted,
           status, earned_credits, cgpa, standing,
           count(*) OVER () AS total
    FROM   v_student_cgpa
    WHERE  ($1 = '' OR lower(full_name) LIKE lower($1) || '%' OR student_code ILIKE '%' || $1 || '%')
      AND  ($2::text IS NULL OR dept_code = $2)
      AND  ($3::text IS NULL OR standing  = $3)
    ORDER  BY cgpa DESC NULLS LAST, student_code
    LIMIT  $4 OFFSET $5`,
    [q, req.query.dept || null, req.query.standing || null, size, (page - 1) * size]));
}));

// Look a student up by code (used by the registration screen)
router.get('/by-code/:code', h(async (req, res) => {
  const [row] = await query('SELECT student_id FROM students WHERE student_code = $1', [req.params.code.trim()]);
  if (!row) return res.status(404).json({ error: 'No student with that ID', code: 'NOT_FOUND' });
  res.json(row);
}));

// Full profile: CGPA, term GPAs, transcript, current courses and invoices
router.get('/:id', h(async (req, res) => {
  const id = intParam(req.params.id, 'id');
  const [profile] = await query(`
    SELECT c.*, st.email, st.gender, st.date_of_birth, p.name AS program_name,
           p.total_credits, f.full_name AS advisor, f.email AS advisor_email
    FROM   v_student_cgpa c
    JOIN   students st ON st.student_id = c.student_id
    JOIN   programs p  ON p.program_id  = st.program_id
    LEFT   JOIN faculty f ON f.faculty_id = st.advisor_id
    WHERE  c.student_id = $1`, [id]);
  if (!profile) return res.status(404).json({ error: 'Student not found', code: 'NOT_FOUND' });

  const [semesters, transcript, current, invoices] = await Promise.all([
    query(`SELECT semester, gpa, attempted_credits, earned_credits,
                  round(sum(gpa * attempted_credits) OVER w / sum(attempted_credits) OVER w, 2) AS cumulative
           FROM   v_semester_gpa WHERE student_id = $1
           WINDOW w AS (ORDER BY start_date)
           ORDER  BY start_date`, [id]),
    query(`SELECT semester, course_code, course_title, credits, marks, letter, grade_point,
                  passed, counts_for_cgpa
           FROM   v_transcript WHERE student_id = $1
           ORDER  BY start_date, course_code`, [id]),
    query(`SELECT e.enrollment_id, sl.course_code, sl.course_title, sl.credits, sl.section_no,
                  sl.instructor, sl.room, e.status, e.enrolled_at
           FROM   enrollments e
           JOIN   v_section_load sl ON sl.section_id = e.section_id
           JOIN   semesters sem ON sem.semester_id = sl.semester_id
           WHERE  e.student_id = $1 AND sem.registration_open
           ORDER  BY e.status, sl.course_code`, [id]),
    query(`SELECT invoice_id, semester, amount, paid, due, due_date, payment_status
           FROM   v_invoice_status WHERE student_id = $1
           ORDER  BY semester_id DESC`, [id]),
  ]);
  res.json({ profile, semesters, transcript, current, invoices });
}));

module.exports = router;
