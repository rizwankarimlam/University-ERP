-- =============================================================================
--  University ERP  ·  06_seed.sql
--  Realistic, reproducible demo data (~1,400 students, ~12,000 results,
--  7 semesters). Deterministic thanks to setseed().
-- =============================================================================
SET search_path TO erp, public;
SET erp.seeding = 'on';          -- historic semesters bypass "registration open" rules
SELECT setseed(0.42);

BEGIN;

-- ---------------------------------------------------------------------------
-- Grade scale (UGC Bangladesh)
-- ---------------------------------------------------------------------------
INSERT INTO grade_scale (letter, marks_range, grade_point) VALUES
    ('A+', '[80,100]', 4.00), ('A',  '[75,80)', 3.75), ('A-', '[70,75)', 3.50),
    ('B+', '[65,70)',  3.25), ('B',  '[60,65)', 3.00), ('B-', '[55,60)', 2.75),
    ('C+', '[50,55)',  2.50), ('C',  '[45,50)', 2.25), ('D',  '[40,45)', 2.00),
    ('F',  '[0,40)',   0.00);

-- ---------------------------------------------------------------------------
-- Departments & programs
-- ---------------------------------------------------------------------------
INSERT INTO departments (code, name, established) VALUES
    ('CSE', 'Computer Science and Engineering',        2003),
    ('EEE', 'Electrical and Electronic Engineering',   2004),
    ('BBA', 'Business Administration',                 2003),
    ('ENG', 'English',                                 2006);

INSERT INTO programs (dept_id, code, name, total_credits, fee_per_credit)
SELECT d.dept_id, v.code, v.name, v.credits, v.fee
FROM (VALUES
    ('CSE', 'BSc-CSE', 'BSc in Computer Science and Engineering',     148, 5500),
    ('EEE', 'BSc-EEE', 'BSc in Electrical and Electronic Engineering', 148, 5000),
    ('BBA', 'BBA',     'Bachelor of Business Administration',          130, 4500),
    ('ENG', 'BA-ENG',  'BA (Hons) in English',                         126, 3500)
) v(dept, code, name, credits, fee)
JOIN departments d ON d.code = v.dept;

-- ---------------------------------------------------------------------------
-- Semesters (Spring 2027 is the current registration window)
-- ---------------------------------------------------------------------------
INSERT INTO semesters (year, term, start_date, end_date, registration_open) VALUES
    (2024, 'Spring', '2024-01-15', '2024-05-20', false),
    (2024, 'Fall',   '2024-08-15', '2024-12-15', false),
    (2025, 'Spring', '2025-01-15', '2025-05-20', false),
    (2025, 'Fall',   '2025-08-15', '2025-12-15', false),
    (2026, 'Spring', '2026-01-15', '2026-05-20', false),
    (2026, 'Fall',   '2026-08-15', '2026-12-15', false),
    (2027, 'Spring', '2027-01-15', '2027-05-20', true);

-- ---------------------------------------------------------------------------
-- Faculty (8 per department)
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE name_pool AS
SELECT ARRAY['Rahim','Tanvir','Shakib','Arif','Fahim','Nafis','Rafiq','Imran','Sabbir','Mahmud',
             'Hasan','Rakib','Tamim','Mehedi','Sajid','Zubair','Ashik','Nayeem','Rifat','Sakib',
             'Towhid','Mashrafe','Ehsan','Junaid','Shuvo','Anik','Ridwan','Tahsin','Farhan','Sami'] AS male,
       ARRAY['Nusrat','Farhana','Sadia','Tasnim','Jannat','Sumaiya','Anika','Mim','Raisa','Tahmina',
             'Lamia','Sharmin','Afsana','Nabila','Fariha','Ishrat','Maliha','Tania','Rumana','Shirin',
             'Nowshin','Sabrina','Mehjabin','Tasfia','Orin','Puja','Riya','Adiba','Samiha','Zarin'] AS female,
       ARRAY['Ahmed','Hossain','Rahman','Islam','Chowdhury','Khan','Uddin','Sarker','Das','Roy',
             'Talukder','Mia','Bhuiyan','Haque','Siddique','Kabir','Alam','Majumder','Biswas','Karim',
             'Ahsan','Shikder','Mollah','Hasan','Saha','Paul','Faruque','Mahmud','Mridha','Ali'] AS last;

INSERT INTO faculty (dept_id, full_name, email, designation, joined_on)
SELECT d.dept_id,
       CASE WHEN g.n % 3 = 0 THEN 'Dr. ' ELSE '' END ||
       CASE WHEN g.n % 2 = 0 THEN np.male[1 + (d.dept_id * 7 + g.n * 3) % 30]
                             ELSE np.female[1 + (d.dept_id * 5 + g.n * 7) % 30] END
       || ' ' || np.last[1 + (d.dept_id * 11 + g.n * 13) % 30],
       lower(d.code) || '.faculty' || g.n || '@uni-erp.example.edu',
       (ARRAY['Professor','Associate Professor','Assistant Professor','Assistant Professor',
              'Lecturer','Lecturer','Associate Professor','Lecturer'])[g.n],
       DATE '2008-01-01' + (g.n * 400 + d.dept_id * 90)
FROM departments d CROSS JOIN generate_series(1, 8) g(n) CROSS JOIN name_pool np;

-- Department head = most senior professor (deferred circular FK)
UPDATE departments d SET head_faculty_id = (
    SELECT faculty_id FROM faculty f
    WHERE f.dept_id = d.dept_id AND f.designation = 'Professor'
    ORDER BY joined_on LIMIT 1);

-- ---------------------------------------------------------------------------
-- Courses (12 per department, 2 per term) and prerequisites
-- ---------------------------------------------------------------------------
INSERT INTO courses (dept_id, code, title, credits, suggested_term)
SELECT d.dept_id, v.code, v.title, 3.0, v.term
FROM (VALUES
    ('CSE','CSE101','Structured Programming',1),       ('CSE','CSE103','Discrete Mathematics',1),
    ('CSE','CSE201','Object Oriented Programming',2),  ('CSE','CSE203','Data Structures',2),
    ('CSE','CSE205','Digital Logic Design',3),         ('CSE','CSE207','Algorithms',3),
    ('CSE','CSE301','Database Management Systems',4),  ('CSE','CSE303','Computer Architecture',4),
    ('CSE','CSE305','Operating Systems',5),            ('CSE','CSE307','Software Engineering',5),
    ('CSE','CSE401','Computer Networks',6),            ('CSE','CSE403','Artificial Intelligence',6),
    ('EEE','EEE101','Electrical Circuits I',1),        ('EEE','EEE103','Engineering Mathematics',1),
    ('EEE','EEE105','Electrical Circuits II',2),       ('EEE','EEE107','Electronics I',2),
    ('EEE','EEE201','Signals and Systems',3),          ('EEE','EEE203','Electronics II',3),
    ('EEE','EEE205','Electrical Machines I',4),        ('EEE','EEE207','Digital Electronics',4),
    ('EEE','EEE301','Power Systems I',5),              ('EEE','EEE303','Control Systems',5),
    ('EEE','EEE305','Communication Engineering',6),    ('EEE','EEE307','Power Electronics',6),
    ('BBA','BUS101','Principles of Management',1),     ('BBA','BUS103','Principles of Accounting',1),
    ('BBA','BUS105','Business Mathematics',2),         ('BBA','BUS107','Microeconomics',2),
    ('BBA','BUS201','Financial Accounting',3),         ('BBA','BUS203','Business Statistics',3),
    ('BBA','BUS205','Marketing Management',4),         ('BBA','BUS207','Organizational Behaviour',4),
    ('BBA','BUS301','Corporate Finance',5),            ('BBA','BUS303','Human Resource Management',5),
    ('BBA','BUS305','Management Information Systems',6),('BBA','BUS307','Strategic Management',6),
    ('ENG','ENG101','Introduction to Literature',1),   ('ENG','ENG103','English Phonetics and Phonology',1),
    ('ENG','ENG105','Advanced English Grammar',2),     ('ENG','ENG107','Poetry: Chaucer to Milton',2),
    ('ENG','ENG201','Elizabethan Drama',3),            ('ENG','ENG203','Introduction to Linguistics',3),
    ('ENG','ENG205','Romantic Poetry',4),              ('ENG','ENG207','Sociolinguistics',4),
    ('ENG','ENG301','Victorian Literature',5),         ('ENG','ENG303','ELT Methods and Approaches',5),
    ('ENG','ENG305','The Modern Novel',6),             ('ENG','ENG307','Postcolonial Literature',6)
) v(dept, code, title, term)
JOIN departments d ON d.code = v.dept
ORDER BY d.dept_id, v.code;

INSERT INTO course_prerequisites (course_id, prereq_id)
SELECT c.course_id, p.course_id
FROM (VALUES
    ('CSE201','CSE101'), ('CSE203','CSE101'), ('CSE205','CSE103'), ('CSE207','CSE203'),
    ('CSE207','CSE103'), ('CSE301','CSE203'), ('CSE303','CSE205'), ('CSE305','CSE303'),
    ('CSE305','CSE203'), ('CSE307','CSE201'), ('CSE401','CSE305'), ('CSE403','CSE207'),
    ('EEE105','EEE101'), ('EEE107','EEE101'), ('EEE201','EEE103'), ('EEE201','EEE105'),
    ('EEE203','EEE107'), ('EEE205','EEE105'), ('EEE207','EEE203'), ('EEE301','EEE205'),
    ('EEE303','EEE201'), ('EEE305','EEE201'), ('EEE307','EEE203'), ('EEE307','EEE205'),
    ('BUS201','BUS103'), ('BUS203','BUS105'), ('BUS205','BUS101'), ('BUS207','BUS101'),
    ('BUS301','BUS201'), ('BUS303','BUS207'), ('BUS305','BUS101'), ('BUS307','BUS205'),
    ('BUS307','BUS301'),
    ('ENG107','ENG101'), ('ENG201','ENG101'), ('ENG203','ENG103'), ('ENG205','ENG107'),
    ('ENG207','ENG203'), ('ENG301','ENG205'), ('ENG303','ENG105'), ('ENG303','ENG203'),
    ('ENG305','ENG301'), ('ENG307','ENG201')
) v(course, prereq)
JOIN courses c ON c.code = v.course
JOIN courses p ON p.code = v.prereq;

-- Per-course difficulty (hidden, only used to generate marks)
CREATE TEMP TABLE course_difficulty AS
SELECT course_id, round((random() * 10)::numeric, 1) AS difficulty FROM courses;
UPDATE course_difficulty SET difficulty = difficulty + 6
WHERE course_id IN (SELECT course_id FROM courses
                    WHERE code IN ('CSE207','EEE201','BUS203','CSE305','EEE303'));

-- ---------------------------------------------------------------------------
-- Students: 6 graded cohorts + 1 new cohort (Spring 2027), ~50 per program
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE seed_students AS
SELECT p.program_id, p.dept_id, d.code AS dept_code,
       sem.semester_id AS cohort_sem, sem.year, sem.term,
       row_number() OVER (ORDER BY sem.semester_id, p.program_id) AS cohort_no,
       g.n,
       -- Box-Muller: a normally distributed "ability" score per student
       sqrt(-2 * ln(1 - random())) * cos(2 * pi() * random()) AS ability,
       random() AS r_gender, random() AS r_first, random() AS r_last, random() AS r_drop
FROM programs p
JOIN departments d ON d.dept_id = p.dept_id
CROSS JOIN semesters sem
CROSS JOIN LATERAL generate_series(1, 44 + (random() * 12)::int) g(n);

ALTER TABLE seed_students ADD COLUMN student_id INT, ADD COLUMN dropout_after INT;
-- ~5% of students drop out after 1-4 semesters
UPDATE seed_students SET dropout_after = 1 + (r_drop * 1000)::int % 4 WHERE r_drop < 0.05;

INSERT INTO students (student_code, program_id, admission_semester_id, advisor_id,
                      full_name, email, gender, date_of_birth, status)
SELECT code, s.program_id, s.cohort_sem,
       (SELECT faculty_id FROM faculty f WHERE f.dept_id = s.dept_id
        ORDER BY faculty_id OFFSET (s.n % 8) LIMIT 1),
       CASE WHEN s.r_gender < 0.55 THEN np.male[1 + floor(s.r_first * 30)::int]
                                   ELSE np.female[1 + floor(s.r_first * 30)::int] END
       || ' ' || np.last[1 + floor(s.r_last * 30)::int],
       lower(replace(code, '-', '')) || '@students.uni-erp.example.edu',
       CASE WHEN s.r_gender < 0.55 THEN 'M' ELSE 'F' END,
       make_date(s.year - 19, 1 + (s.n % 12), 1 + (s.n * 7) % 28),
       CASE WHEN s.dropout_after IS NOT NULL THEN 'dropped' ELSE 'active' END
FROM seed_students s
CROSS JOIN name_pool np
CROSS JOIN LATERAL (SELECT (s.year % 100)::text || CASE s.term WHEN 'Spring' THEN '1' ELSE '3' END
                           || '-' || s.dept_code || '-' || lpad(s.n::text, 3, '0') AS code) c
ORDER BY s.cohort_sem, s.program_id, s.n;

UPDATE seed_students ss SET student_id = st.student_id
FROM students st
WHERE st.program_id = ss.program_id AND st.admission_semester_id = ss.cohort_sem
  AND st.student_code LIKE '%-' || lpad(ss.n::text, 3, '0');

-- ---------------------------------------------------------------------------
-- Sections: graded semesters get 2 sections per offered course;
-- Spring 2027 gets 2 sections of every course (capacity 35 / 30)
-- ---------------------------------------------------------------------------
INSERT INTO sections (course_id, semester_id, faculty_id, section_no, capacity, room)
SELECT c.course_id, sem.semester_id,
       (SELECT faculty_id FROM faculty f WHERE f.dept_id = c.dept_id
        ORDER BY faculty_id OFFSET ((c.course_id + sec) % 8) LIMIT 1),
       sec,
       CASE WHEN sem.registration_open THEN (CASE sec WHEN 1 THEN 35 ELSE 30 END) ELSE 45 END,
       (ARRAY['A','B','C','D'])[1 + c.dept_id % 4] || (100 + (c.course_id * 7 + sec * 3) % 400)
FROM courses c
CROSS JOIN semesters sem
CROSS JOIN generate_series(1, 2) sec
WHERE c.suggested_term <= sem.semester_id OR sem.registration_open;

-- ---------------------------------------------------------------------------
-- Enrollments + marks, semester by semester, so prerequisites and
-- retakes of failed courses follow a believable academic history.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_sem  RECORD;
    v_pass NUMERIC := fn_pass_mark();
BEGIN
    FOR v_sem IN SELECT semester_id, registration_open, start_date
                 FROM semesters ORDER BY start_date LOOP

        -- Regular courses for the student's current term (if prerequisites passed)
        INSERT INTO enrollments (student_id, section_id, status, enrolled_at)
        SELECT ss.student_id, sec.section_id, 'enrolled',
               v_sem.start_date - 10 + (ss.n % 9)
        FROM   seed_students ss
        JOIN   courses c   ON c.dept_id = ss.dept_id
                          AND c.suggested_term = v_sem.semester_id - ss.cohort_sem + 1
        JOIN   sections sec ON sec.course_id = c.course_id
                           AND sec.semester_id = v_sem.semester_id
                           AND sec.section_no = 1 + ss.n % 2
        WHERE  ss.cohort_sem <= v_sem.semester_id
          -- the brand-new cohort registers itself through the app
          AND  NOT (v_sem.registration_open AND ss.cohort_sem = v_sem.semester_id)
          AND  (ss.dropout_after IS NULL OR v_sem.semester_id - ss.cohort_sem < ss.dropout_after)
          AND  NOT EXISTS (
                 SELECT 1 FROM course_prerequisites cp
                 WHERE  cp.course_id = c.course_id
                   AND  NOT EXISTS (
                          SELECT 1 FROM enrollments e JOIN sections s2 ON s2.section_id = e.section_id
                          WHERE  e.student_id = ss.student_id AND s2.course_id = cp.prereq_id
                            AND  e.marks >= v_pass));

        -- Retake every course failed and not yet passed
        INSERT INTO enrollments (student_id, section_id, status, enrolled_at)
        SELECT DISTINCT ON (f.student_id, f.course_id) f.student_id, sec.section_id, 'enrolled',
               v_sem.start_date - 5
        FROM  (SELECT e.student_id, s.course_id
               FROM   enrollments e JOIN sections s ON s.section_id = e.section_id
               WHERE  e.status = 'completed'
               GROUP  BY e.student_id, s.course_id
               HAVING max(e.marks) < v_pass) f
        JOIN   seed_students ss ON ss.student_id = f.student_id
        JOIN   sections sec ON sec.course_id = f.course_id AND sec.semester_id = v_sem.semester_id
        WHERE  (ss.dropout_after IS NULL OR v_sem.semester_id - ss.cohort_sem < ss.dropout_after)
          AND  NOT EXISTS (SELECT 1 FROM enrollments e2
                           WHERE e2.student_id = f.student_id AND e2.section_id = sec.section_id)
        ORDER  BY f.student_id, f.course_id, sec.section_no;

        -- Grade the semester (except the one currently open for registration)
        IF NOT v_sem.registration_open THEN
            UPDATE enrollments e
            SET    marks = greatest(0, least(100, round((
                        66 + 9 * ss.ability
                           + 8 * sqrt(-2 * ln(1 - random())) * cos(2 * pi() * random())
                           - cd.difficulty
                           + CASE WHEN EXISTS (SELECT 1 FROM enrollments p
                                               JOIN sections ps ON ps.section_id = p.section_id
                                               WHERE p.student_id = e.student_id
                                                 AND ps.course_id = s.course_id
                                                 AND p.status = 'completed') THEN 8 ELSE 0 END
                       )::numeric, 2))),
                   status = 'completed'
            FROM   sections s, seed_students ss, course_difficulty cd
            WHERE  s.section_id = e.section_id
              AND  s.semester_id = v_sem.semester_id
              AND  ss.student_id = e.student_id
              AND  cd.course_id = s.course_id
              AND  e.status = 'enrolled';
        END IF;
    END LOOP;
END $$;

-- A few students dropped a course in the current semester
UPDATE enrollments SET status = 'dropped'
WHERE  enrollment_id IN (
    SELECT e.enrollment_id FROM enrollments e
    JOIN sections s ON s.section_id = e.section_id
    JOIN semesters sem ON sem.semester_id = s.semester_id
    WHERE sem.registration_open ORDER BY e.enrollment_id LIMIT 15);

-- Make one current section exactly full, to demo the SECTION_FULL rule
UPDATE sections s SET capacity = sl.seats_taken
FROM   v_section_load sl
WHERE  sl.section_id = s.section_id AND sl.course_code = 'CSE301'
  AND  sl.section_no = 2 AND s.semester_id = (SELECT semester_id FROM semesters WHERE registration_open);

-- ---------------------------------------------------------------------------
-- Payments: most invoices paid (some in two installments), some partial,
-- some unpaid -> gives the dues / defaulter reports something to find.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE pay_plan AS
SELECT i.invoice_id, i.amount, sem.start_date, sem.registration_open, random() AS r, random() AS r2
FROM invoices i JOIN semesters sem ON sem.semester_id = i.semester_id
WHERE i.amount > 0;

INSERT INTO payments (invoice_id, amount, method, txn_ref, paid_at)
SELECT invoice_id, amt, method,
       upper(left(method, 2)) || '-' || upper(left(md5(invoice_id::text || part::text), 10)),
       paid_at
FROM (
    -- installment 1 (or full payment)
    SELECT invoice_id, 1 AS part,
           CASE WHEN r < 0.55 THEN amount
                WHEN r < 0.90 THEN round(amount / 2, 2)
                ELSE round(amount * 0.4, 2) END AS amt,
           (ARRAY['bKash','bKash','Nagad','Bank','Rocket','Cash'])[1 + floor(r2 * 6)::int] AS method,
           CASE WHEN registration_open THEN TIMESTAMPTZ '2026-11-20' + (r2 * 20) * INTERVAL '1 day'
                ELSE start_date - 7 + (r2 * 30) * INTERVAL '1 day' END AS paid_at
    FROM pay_plan
    WHERE r < 0.95 AND (NOT registration_open OR r < 0.30)
  UNION ALL
    -- installment 2
    SELECT invoice_id, 2,
           amount - round(amount / 2, 2),
           (ARRAY['bKash','Nagad','Bank','Rocket'])[1 + floor(r * 4)::int],
           start_date + 45 + (r2 * 30) * INTERVAL '1 day'
    FROM pay_plan
    WHERE r >= 0.55 AND r < 0.86 AND NOT registration_open
) x
ORDER BY paid_at;

COMMIT;

RESET erp.seeding;

REFRESH MATERIALIZED VIEW mv_dept_semester_stats;
REFRESH MATERIALIZED VIEW mv_course_stats;
ANALYZE;
