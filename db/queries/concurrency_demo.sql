-- =============================================================================
--  University ERP  ·  concurrency_demo.sql
--  Shows why trg_enrollment_guard locks the section row (SELECT ... FOR UPDATE).
--
--  Open TWO psql terminals connected to the same database and run the
--  statements side by side, in the order of the step numbers.
-- =============================================================================

-- ---------- setup (either terminal) ----------
SET search_path TO erp, public;
-- Make a section with exactly ONE free seat
UPDATE sections s SET capacity = sl.seats_taken + 1
FROM   v_section_load sl
WHERE  sl.section_id = s.section_id
  AND  sl.course_code = 'CSE101' AND sl.section_no = 1
  AND  s.semester_id = (SELECT semester_id FROM semesters WHERE registration_open)
RETURNING s.section_id, s.capacity;           -- note the section_id, e.g. 200

-- Two new students, neither registered yet
SELECT student_id, student_code FROM students
WHERE  admission_semester_id = (SELECT semester_id FROM semesters WHERE registration_open)
  AND  program_id = 1
ORDER  BY student_id LIMIT 2;                 -- note both ids, e.g. 1153 and 1154

-- ---------- terminal A ----------
SET search_path TO erp, public;
BEGIN;                                                       -- step 1
INSERT INTO enrollments (student_id, section_id) VALUES (1153, 200);   -- step 2: succeeds

-- ---------- terminal B ----------
SET search_path TO erp, public;
BEGIN;                                                       -- step 3
INSERT INTO enrollments (student_id, section_id) VALUES (1154, 200);   -- step 4: BLOCKS (waiting for A's row lock)

-- ---------- terminal A ----------
COMMIT;                                                      -- step 5

-- ---------- terminal B ----------
-- step 6: B wakes up, re-counts seats and fails with:
--   ERROR:  Section is full (n of n seats taken)
ROLLBACK;

-- Without FOR UPDATE both transactions would count "1 seat left" at the same
-- time and both would insert -> the section would be over capacity.
