// Course registration. The API does NOT re-implement the rules:
// it simply INSERTs, and trg_enrollment_guard in PostgreSQL accepts or rejects.
const router = require('express').Router();
const { query } = require('../db');
const { h, intParam } = require('../util');

// Sections open for registration in the student's department, with eligibility info
router.get('/:studentId/offerings', h(async (req, res) => {
  const id = intParam(req.params.studentId, 'studentId');
  const [summary] = await query(`
    SELECT sem.semester_id, sem.name AS semester, sem.max_credits,
           coalesce((SELECT sum(c.credits)
                     FROM enrollments e JOIN sections s USING (section_id) JOIN courses c USING (course_id)
                     WHERE e.student_id = $1 AND s.semester_id = sem.semester_id
                       AND e.status = 'enrolled'), 0) AS registered_credits
    FROM semesters sem WHERE sem.registration_open`, [id]);

  const offerings = await query(`
    WITH me AS (
        SELECT st.student_id, p.dept_id
        FROM   students st JOIN programs p ON p.program_id = st.program_id
        WHERE  st.student_id = $1
    ), passed AS (
        SELECT DISTINCT s.course_id
        FROM   enrollments e JOIN sections s ON s.section_id = e.section_id
        WHERE  e.student_id = $1 AND e.status = 'completed' AND e.marks >= fn_pass_mark()
    ), mine AS (
        SELECT e.enrollment_id, e.section_id, s.course_id
        FROM   enrollments e
        JOIN   sections  s   ON s.section_id   = e.section_id
        JOIN   semesters sem ON sem.semester_id = s.semester_id
        WHERE  e.student_id = $1 AND sem.registration_open AND e.status = 'enrolled'
    )
    SELECT sl.section_id, sl.course_id, sl.course_code, sl.course_title, sl.credits,
           sl.section_no, sl.instructor, sl.room, sl.capacity, sl.seats_left,
           c.suggested_term,
           mine.enrollment_id,
           EXISTS (SELECT 1 FROM passed WHERE passed.course_id = sl.course_id)  AS already_passed,
           EXISTS (SELECT 1 FROM mine m2 WHERE m2.course_id = sl.course_id)     AS course_taken,
           (SELECT string_agg(pc.code, ', ' ORDER BY pc.code)
            FROM   course_prerequisites cp
            JOIN   courses pc ON pc.course_id = cp.prereq_id
            WHERE  cp.course_id = sl.course_id
              AND  cp.prereq_id NOT IN (SELECT course_id FROM passed))        AS missing_prereqs
    FROM   v_section_load sl
    JOIN   semesters sem ON sem.semester_id = sl.semester_id AND sem.registration_open
    JOIN   courses c     ON c.course_id     = sl.course_id
    JOIN   me            ON me.dept_id      = sl.dept_id
    LEFT   JOIN mine     ON mine.section_id = sl.section_id
    ORDER  BY c.suggested_term, sl.course_code, sl.section_no`, [id]);

  res.json({ summary, offerings });
}));

// Register: one INSERT. Errors from the trigger come back as 409 with a code
// such as PREREQUISITE_MISSING, SECTION_FULL, CREDIT_LIMIT, DUPLICATE_COURSE.
router.post('/enroll', h(async (req, res) => {
  const studentId = intParam(req.body.student_id, 'student_id');
  const sectionId = intParam(req.body.section_id, 'section_id');
  const [row] = await query(`
    INSERT INTO enrollments (student_id, section_id)
    VALUES ($1, $2)
    -- re-registering a previously dropped section re-activates that row
    ON CONFLICT (student_id, section_id) DO UPDATE
       SET status = 'enrolled', enrolled_at = now()
       WHERE enrollments.status = 'dropped'
    RETURNING enrollment_id, status, enrolled_at`, [studentId, sectionId]);
  if (!row) return res.status(409).json({ error: 'Already registered in this section', code: 'DUPLICATE_COURSE' });
  const [invoice] = await query(`
    SELECT v.invoice_id, v.amount, v.paid, v.due FROM v_invoice_status v
    JOIN sections s ON s.semester_id = v.semester_id
    WHERE v.student_id = $1 AND s.section_id = $2`, [studentId, sectionId]);
  res.status(201).json({ enrollment: row, invoice });
}));

// Drop: state change validated by trg_enrollment_state; invoice recalculated by trigger
router.post('/drop/:enrollmentId', h(async (req, res) => {
  const id = intParam(req.params.enrollmentId, 'enrollmentId');
  const [row] = await query(`
    UPDATE enrollments SET status = 'dropped'
    WHERE  enrollment_id = $1
    RETURNING enrollment_id, status`, [id]);
  if (!row) return res.status(404).json({ error: 'Enrollment not found', code: 'NOT_FOUND' });
  res.json(row);
}));

module.exports = router;
