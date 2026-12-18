-- =============================================================================
--  University ERP  ·  analytics.sql
--  Showcase queries: window functions, CTEs, recursive CTEs, ROLLUP,
--  FILTER, percentiles, LATERAL joins. Run: psql -f db/queries/analytics.sql
-- =============================================================================
SET search_path TO erp, public;

-- 1. Top 3 students per department by CGPA  (DENSE_RANK + PARTITION BY)
SELECT dept_code, rnk, student_code, full_name, cgpa, earned_credits
FROM (
    SELECT c.*, dense_rank() OVER (PARTITION BY dept_code ORDER BY cgpa DESC) AS rnk
    FROM   v_student_cgpa c
    WHERE  cgpa IS NOT NULL AND earned_credits >= 12
) ranked
WHERE  rnk <= 3
ORDER  BY dept_code, rnk;

-- 2. Semester-over-semester GPA change for each student  (LAG)
SELECT student_id, semester, gpa,
       lag(gpa) OVER w                    AS previous_gpa,
       gpa - lag(gpa) OVER w              AS change,
       round(avg(gpa) OVER (w ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW), 2) AS running_avg
FROM   v_semester_gpa
WINDOW w AS (PARTITION BY student_id ORDER BY start_date)
ORDER  BY student_id, start_date
LIMIT  20;

-- 3. Most improved students between their first and latest semester  (FIRST_VALUE / LAST_VALUE)
SELECT *
FROM (
    SELECT DISTINCT ON (student_id)
           student_id, first_gpa, last_gpa, last_gpa - first_gpa AS improvement
    FROM (
        SELECT student_id,
               first_value(gpa) OVER w AS first_gpa,
               last_value(gpa)  OVER w AS last_gpa,
               count(*)         OVER w AS terms
        FROM   v_semester_gpa
        WINDOW w AS (PARTITION BY student_id ORDER BY start_date
                     ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
    ) t
    WHERE  terms >= 3
    ORDER  BY student_id
) per_student
ORDER  BY improvement DESC
LIMIT  10;

-- 4. CGPA quartiles and percentile rank  (NTILE, PERCENT_RANK)
SELECT student_code, dept_code, cgpa,
       ntile(4)     OVER (ORDER BY cgpa)                                 AS quartile,
       round((percent_rank() OVER (ORDER BY cgpa) * 100)::numeric, 1)    AS percentile
FROM   v_student_cgpa
WHERE  cgpa IS NOT NULL
ORDER  BY cgpa DESC
LIMIT  15;

-- 5. Grade distribution per department with subtotals  (GROUP BY ROLLUP)
SELECT coalesce(d.code, 'ALL')  AS dept,
       coalesce(t.letter, 'ALL') AS letter,
       count(*)                  AS results
FROM   v_transcript t
JOIN   students st ON st.student_id = t.student_id
JOIN   programs p  ON p.program_id  = st.program_id
JOIN   departments d ON d.dept_id   = p.dept_id
GROUP  BY ROLLUP (d.code, t.letter)
ORDER  BY d.code NULLS LAST, t.letter NULLS LAST;

-- 6. Hardest courses: fail rate, median, spread  (materialized view)
SELECT code, title, dept_code, results, avg_marks, median_marks, stddev_marks, fail_rate
FROM   mv_course_stats
ORDER  BY fail_rate DESC
LIMIT  10;

-- 7. Monthly fee collection with running total  (SUM OVER, date_trunc)
SELECT month, collected,
       sum(collected) OVER (ORDER BY month) AS running_total
FROM (
    SELECT date_trunc('month', paid_at)::date AS month, sum(amount) AS collected
    FROM   payments
    GROUP  BY 1
) m
ORDER  BY month;

-- 8. Collection by payment method, per semester  (FILTER + pivot)
SELECT sem.name AS semester,
       sum(p.amount) FILTER (WHERE p.method = 'bKash')  AS bkash,
       sum(p.amount) FILTER (WHERE p.method = 'Nagad')  AS nagad,
       sum(p.amount) FILTER (WHERE p.method = 'Rocket') AS rocket,
       sum(p.amount) FILTER (WHERE p.method = 'Bank')   AS bank,
       sum(p.amount) FILTER (WHERE p.method = 'Cash')   AS cash,
       sum(p.amount)                                     AS total
FROM   payments p
JOIN   invoices i    ON i.invoice_id   = p.invoice_id
JOIN   semesters sem ON sem.semester_id = i.semester_id
GROUP  BY sem.semester_id, sem.name
ORDER  BY sem.semester_id;

-- 9. Students on probation with their advisor and outstanding dues  (multi-join + LATERAL)
SELECT c.student_code, c.full_name, c.dept_code, c.cgpa,
       f.full_name AS advisor, f.email AS advisor_email,
       dues.total_due
FROM   v_student_cgpa c
JOIN   students st ON st.student_id = c.student_id
LEFT   JOIN faculty f ON f.faculty_id = st.advisor_id
CROSS  JOIN LATERAL (SELECT coalesce(sum(due), 0) AS total_due
                     FROM v_invoice_status v WHERE v.student_id = c.student_id) dues
WHERE  c.standing = 'Probation' AND c.status = 'active'
ORDER  BY c.cgpa;

-- 10. Faculty teaching load in the current semester
SELECT f.full_name, f.designation, d.code AS dept,
       count(*)                AS sections,
       sum(sl.seats_taken)     AS students,
       string_agg(sl.course_code || '/' || sl.section_no, ', ' ORDER BY sl.course_code) AS teaching
FROM   v_section_load sl
JOIN   sections s   ON s.section_id = sl.section_id
JOIN   faculty f    ON f.faculty_id = s.faculty_id
JOIN   departments d ON d.dept_id   = f.dept_id
WHERE  sl.semester_id = (SELECT semester_id FROM semesters WHERE registration_open)
GROUP  BY f.faculty_id, f.full_name, f.designation, d.code
ORDER  BY students DESC;

-- 11. Full prerequisite chain of a course  (RECURSIVE CTE, via function)
SELECT * FROM fn_prerequisite_chain((SELECT course_id FROM courses WHERE code = 'CSE401'));

-- 12. Courses a student is eligible to take next  (anti-join with NOT EXISTS)
WITH me AS (SELECT student_id, program_id FROM students WHERE student_code = '243-CSE-001'),
passed AS (
    SELECT DISTINCT t.course_id FROM v_transcript t JOIN me USING (student_id) WHERE t.passed
)
SELECT c.code, c.title, c.suggested_term
FROM   courses c
JOIN   programs p ON p.dept_id = c.dept_id
JOIN   me ON me.program_id = p.program_id
WHERE  c.course_id NOT IN (SELECT course_id FROM passed)
  AND  NOT EXISTS (SELECT 1 FROM course_prerequisites cp
                   WHERE cp.course_id = c.course_id
                     AND cp.prereq_id NOT IN (SELECT course_id FROM passed))
ORDER  BY c.suggested_term, c.code;

-- 13. Retention: how many of each admission cohort are still active  (cohort analysis)
SELECT adm.name AS cohort,
       count(*)                                         AS admitted,
       count(*) FILTER (WHERE st.status = 'active')     AS active,
       round(100.0 * count(*) FILTER (WHERE st.status = 'active') / count(*), 1) AS retention_pct
FROM   students st
JOIN   semesters adm ON adm.semester_id = st.admission_semester_id
GROUP  BY adm.semester_id, adm.name
ORDER  BY adm.semester_id;

-- 14. Query plan: see the covering index at work
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT * FROM v_semester_gpa WHERE student_id = 42;
