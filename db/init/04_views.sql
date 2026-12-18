-- =============================================================================
--  University ERP  ·  04_views.sql
--  Derived data (grades, GPA, CGPA, dues) is computed in views, never stored,
--  so it can never go out of sync. Heavy aggregates are materialized.
-- =============================================================================
SET search_path TO erp, public;

-- ---------------------------------------------------------------------------
-- Transcript: every graded course with letter grade and grade point.
-- counts_for_cgpa = best attempt of each course (retake policy) via ROW_NUMBER.
-- ---------------------------------------------------------------------------
CREATE VIEW v_transcript AS
SELECT e.enrollment_id,
       st.student_id,
       st.student_code,
       st.full_name,
       sem.semester_id,
       sem.name        AS semester,
       sem.start_date,
       c.course_id,
       c.code          AS course_code,
       c.title         AS course_title,
       c.credits,
       e.marks,
       g.letter,
       g.grade_point,
       (g.grade_point > 0) AS passed,
       row_number() OVER (PARTITION BY st.student_id, c.course_id
                          ORDER BY g.grade_point DESC, sem.start_date DESC) = 1
                       AS counts_for_cgpa
FROM   enrollments e
JOIN   students    st  ON st.student_id  = e.student_id
JOIN   sections    s   ON s.section_id   = e.section_id
JOIN   semesters   sem ON sem.semester_id = s.semester_id
JOIN   courses     c   ON c.course_id    = s.course_id
JOIN   grade_scale g   ON g.marks_range  @> e.marks
WHERE  e.status = 'completed';

-- ---------------------------------------------------------------------------
-- Term GPA per student per semester
-- ---------------------------------------------------------------------------
CREATE VIEW v_semester_gpa AS
SELECT student_id,
       semester_id,
       semester,
       start_date,
       sum(credits)                                   AS attempted_credits,
       coalesce(sum(credits) FILTER (WHERE passed), 0) AS earned_credits,
       round(sum(grade_point * credits) / sum(credits), 2) AS gpa
FROM   v_transcript
GROUP  BY student_id, semester_id, semester, start_date;

-- ---------------------------------------------------------------------------
-- CGPA + academic standing for every student (LEFT JOIN: new students = NULL)
-- ---------------------------------------------------------------------------
CREATE VIEW v_student_cgpa AS
WITH best AS (
    SELECT student_id,
           sum(credits) FILTER (WHERE passed)               AS earned_credits,
           round(sum(grade_point * credits) / sum(credits), 2) AS cgpa
    FROM   v_transcript
    WHERE  counts_for_cgpa
    GROUP  BY student_id
)
SELECT st.student_id,
       st.student_code,
       st.full_name,
       st.gender,
       st.status,
       p.program_id,
       p.code   AS program_code,
       d.dept_id,
       d.code   AS dept_code,
       adm.name AS admitted,
       coalesce(b.earned_credits, 0) AS earned_credits,
       b.cgpa,
       CASE
           WHEN b.cgpa IS NULL  THEN 'New'
           WHEN b.cgpa < 2.00   THEN 'Probation'
           WHEN b.cgpa >= 3.75  THEN 'Dean''s List'
           ELSE 'Good Standing'
       END AS standing
FROM   students    st
JOIN   programs    p   ON p.program_id   = st.program_id
JOIN   departments d   ON d.dept_id      = p.dept_id
JOIN   semesters   adm ON adm.semester_id = st.admission_semester_id
LEFT   JOIN best   b   ON b.student_id   = st.student_id;

-- ---------------------------------------------------------------------------
-- Section seat usage
-- ---------------------------------------------------------------------------
CREATE VIEW v_section_load AS
SELECT s.section_id,
       s.semester_id,
       sem.name AS semester,
       c.course_id,
       c.code   AS course_code,
       c.title  AS course_title,
       c.credits,
       c.dept_id,
       s.section_no,
       s.room,
       f.full_name AS instructor,
       s.capacity,
       count(e.enrollment_id) FILTER (WHERE e.status IN ('enrolled','completed')) AS seats_taken,
       s.capacity - count(e.enrollment_id) FILTER (WHERE e.status IN ('enrolled','completed')) AS seats_left
FROM   sections  s
JOIN   semesters sem ON sem.semester_id = s.semester_id
JOIN   courses   c   ON c.course_id    = s.course_id
LEFT   JOIN faculty     f ON f.faculty_id    = s.faculty_id
LEFT   JOIN enrollments e ON e.section_id    = s.section_id
GROUP  BY s.section_id, sem.name, c.course_id, f.full_name;

-- ---------------------------------------------------------------------------
-- Invoice balance and payment status
-- ---------------------------------------------------------------------------
CREATE VIEW v_invoice_status AS
SELECT i.invoice_id,
       i.student_id,
       st.student_code,
       st.full_name,
       i.semester_id,
       sem.name AS semester,
       i.amount,
       coalesce(pay.paid, 0)            AS paid,
       i.amount - coalesce(pay.paid, 0) AS due,
       i.due_date,
       CASE
           WHEN i.amount = 0                           THEN 'No charge'
           WHEN coalesce(pay.paid, 0) >= i.amount      THEN 'Paid'
           WHEN i.due_date < CURRENT_DATE              THEN 'Overdue'
           WHEN coalesce(pay.paid, 0) > 0              THEN 'Partial'
           ELSE 'Unpaid'
       END AS payment_status
FROM   invoices  i
JOIN   students  st  ON st.student_id  = i.student_id
JOIN   semesters sem ON sem.semester_id = i.semester_id
LEFT   JOIN LATERAL (SELECT sum(p.amount) AS paid
                     FROM payments p WHERE p.invoice_id = i.invoice_id) pay ON true;

-- ---------------------------------------------------------------------------
-- MATERIALIZED VIEWS for the dashboard (refresh with CALL sp_refresh_analytics())
-- Unique indexes allow REFRESH ... CONCURRENTLY (no read lock).
-- ---------------------------------------------------------------------------
CREATE MATERIALIZED VIEW mv_dept_semester_stats AS
SELECT d.dept_id,
       d.code AS dept_code,
       t.semester_id,
       t.semester,
       t.start_date,
       count(DISTINCT t.student_id)                              AS students,
       count(*)                                                  AS results,
       round(sum(t.grade_point * t.credits) / sum(t.credits), 2) AS avg_gpa,
       round(100.0 * avg(t.passed::int), 1)                      AS pass_rate,
       round(avg(t.marks), 1)                                    AS avg_marks
FROM   v_transcript t
JOIN   students    st ON st.student_id = t.student_id
JOIN   programs    p  ON p.program_id  = st.program_id
JOIN   departments d  ON d.dept_id     = p.dept_id
GROUP  BY d.dept_id, d.code, t.semester_id, t.semester, t.start_date
WITH NO DATA;
CREATE UNIQUE INDEX uq_mv_dept_semester ON mv_dept_semester_stats (dept_id, semester_id);

CREATE MATERIALIZED VIEW mv_course_stats AS
SELECT c.course_id,
       c.code,
       c.title,
       d.code                                   AS dept_code,
       count(DISTINCT t.semester_id)            AS times_offered,
       count(t.enrollment_id)                   AS results,
       round(avg(t.marks), 1)                   AS avg_marks,
       round(stddev_samp(t.marks), 1)           AS stddev_marks,
       round(100.0 * avg((NOT t.passed)::int), 1)     AS fail_rate,
       round(100.0 * avg((t.letter = 'A+')::int), 1)  AS a_plus_rate,
       round(percentile_cont(0.5) WITHIN GROUP (ORDER BY t.marks)::numeric, 1) AS median_marks
FROM   courses c
JOIN   departments d ON d.dept_id = c.dept_id
LEFT   JOIN v_transcript t ON t.course_id = c.course_id
GROUP  BY c.course_id, c.code, c.title, d.code
WITH NO DATA;
CREATE UNIQUE INDEX uq_mv_course_stats ON mv_course_stats (course_id);
