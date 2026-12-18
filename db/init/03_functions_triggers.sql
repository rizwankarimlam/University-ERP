-- =============================================================================
--  University ERP  ·  03_functions_triggers.sql
--  Business rules live in the database, so every client (API, psql, scripts)
--  gets the same guarantees.
-- =============================================================================
SET search_path TO erp, public;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Lowest mark that earns a non-zero grade point (40 under the UGC scale)
CREATE OR REPLACE FUNCTION fn_pass_mark() RETURNS NUMERIC
LANGUAGE sql STABLE AS $$
    SELECT min(lower(marks_range)) FROM grade_scale WHERE grade_point > 0;
$$;

-- Marks -> letter grade + grade point (lookup with range containment)
CREATE OR REPLACE FUNCTION fn_grade(p_marks NUMERIC)
RETURNS TABLE (letter VARCHAR, grade_point NUMERIC)
LANGUAGE sql STABLE AS $$
    SELECT g.letter, g.grade_point FROM grade_scale g WHERE g.marks_range @> p_marks;
$$;

-- True while seed scripts run: lets historic data bypass "registration open" rules
CREATE OR REPLACE FUNCTION fn_is_seeding() RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$
    SELECT coalesce(current_setting('erp.seeding', true), 'off') = 'on';
$$;

-- ---------------------------------------------------------------------------
-- RECURSIVE CTE: the full prerequisite chain of a course, with depth and path
--   SELECT * FROM fn_prerequisite_chain((SELECT course_id FROM courses WHERE code='CSE401'));
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_prerequisite_chain(p_course_id INT)
RETURNS TABLE (prereq_course_id INT, prereq_code VARCHAR, prereq_title VARCHAR,
               depth INT, required_by_id INT, path TEXT)
LANGUAGE sql STABLE AS $$
    WITH RECURSIVE chain AS (
        SELECT cp.prereq_id, cp.course_id AS required_by, 1 AS depth,
               ARRAY[cp.course_id, cp.prereq_id] AS trail
        FROM   course_prerequisites cp
        WHERE  cp.course_id = p_course_id
      UNION ALL
        SELECT cp.prereq_id, cp.course_id, ch.depth + 1, ch.trail || cp.prereq_id
        FROM   chain ch
        JOIN   course_prerequisites cp ON cp.course_id = ch.prereq_id
        WHERE  NOT cp.prereq_id = ANY (ch.trail)          -- cycle guard
    )
    SELECT c.course_id, c.code, c.title, ch.depth, ch.required_by,
           (SELECT string_agg(x.code, ' → ' ORDER BY t.ord DESC)
              FROM unnest(ch.trail) WITH ORDINALITY AS t(id, ord)
              JOIN courses x ON x.course_id = t.id)
    FROM   chain ch
    JOIN   courses c ON c.course_id = ch.prereq_id
    ORDER  BY ch.depth, c.code;
$$;

-- ---------------------------------------------------------------------------
-- TRIGGER: refuse prerequisite links that would create a cycle
--   (A needs B, B needs C, C needs A  →  nobody could ever register)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_fn_prereq_no_cycle() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM fn_prerequisite_chain(NEW.prereq_id)
               WHERE prereq_course_id = NEW.course_id) THEN
        RAISE EXCEPTION 'Prerequisite cycle: % already (indirectly) requires %',
            (SELECT code FROM courses WHERE course_id = NEW.prereq_id),
            (SELECT code FROM courses WHERE course_id = NEW.course_id);
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER trg_prereq_no_cycle
    BEFORE INSERT OR UPDATE ON course_prerequisites
    FOR EACH ROW EXECUTE FUNCTION trg_fn_prereq_no_cycle();

-- ---------------------------------------------------------------------------
-- TRIGGER: course registration rules
--   1. student must be active          4. course not already passed
--   2. registration must be open       5. all prerequisites passed
--   3. no second section of same course 6. seat available (row lock!)
--                                       7. semester credit limit
-- The SELECT ... FOR UPDATE on the section row serialises concurrent
-- registrations, so two students can never both take the last seat.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_fn_enrollment_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_sec      sections%ROWTYPE;
    v_sem      semesters%ROWTYPE;
    v_status   VARCHAR;
    v_credits  NUMERIC;
    v_taken    INT;
    v_missing  TEXT;
BEGIN
    IF fn_is_seeding() THEN
        RETURN NEW;
    END IF;

    SELECT status INTO v_status FROM students WHERE student_id = NEW.student_id;
    IF v_status IS DISTINCT FROM 'active' THEN
        RAISE EXCEPTION 'Student is % and cannot register', coalesce(v_status, 'unknown')
              USING HINT = 'STUDENT_INACTIVE';
    END IF;

    -- Row lock: concurrent registrations for this section wait here
    SELECT * INTO v_sec FROM sections WHERE section_id = NEW.section_id FOR UPDATE;
    SELECT * INTO v_sem FROM semesters WHERE semester_id = v_sec.semester_id;

    IF NOT v_sem.registration_open THEN
        RAISE EXCEPTION 'Registration for % is closed', v_sem.name
              USING HINT = 'REGISTRATION_CLOSED';
    END IF;

    IF EXISTS (SELECT 1 FROM enrollments e JOIN sections s USING (section_id)
               WHERE e.student_id = NEW.student_id AND s.course_id = v_sec.course_id
                 AND s.semester_id = v_sec.semester_id AND e.status <> 'dropped') THEN
        RAISE EXCEPTION 'Already registered in another section of this course'
              USING HINT = 'DUPLICATE_COURSE';
    END IF;

    IF EXISTS (SELECT 1 FROM enrollments e JOIN sections s USING (section_id)
               WHERE e.student_id = NEW.student_id AND s.course_id = v_sec.course_id
                 AND e.status = 'completed' AND e.marks >= fn_pass_mark()) THEN
        RAISE EXCEPTION 'Course already passed' USING HINT = 'ALREADY_PASSED';
    END IF;

    SELECT string_agg(c.code, ', ' ORDER BY c.code) INTO v_missing
    FROM   course_prerequisites cp
    JOIN   courses c ON c.course_id = cp.prereq_id
    WHERE  cp.course_id = v_sec.course_id
      AND  NOT EXISTS (
             SELECT 1 FROM enrollments e JOIN sections s USING (section_id)
             WHERE  e.student_id = NEW.student_id AND s.course_id = cp.prereq_id
               AND  e.status = 'completed' AND e.marks >= fn_pass_mark());
    IF v_missing IS NOT NULL THEN
        RAISE EXCEPTION 'Prerequisite not satisfied: %', v_missing
              USING HINT = 'PREREQUISITE_MISSING';
    END IF;

    SELECT count(*) INTO v_taken FROM enrollments
    WHERE  section_id = NEW.section_id AND status = 'enrolled';
    IF v_taken >= v_sec.capacity THEN
        RAISE EXCEPTION 'Section is full (% of % seats taken)', v_taken, v_sec.capacity
              USING HINT = 'SECTION_FULL';
    END IF;

    SELECT coalesce(sum(c.credits), 0) INTO v_credits
    FROM   enrollments e JOIN sections s USING (section_id) JOIN courses c USING (course_id)
    WHERE  e.student_id = NEW.student_id AND s.semester_id = v_sec.semester_id
      AND  e.status = 'enrolled';
    IF v_credits + (SELECT credits FROM courses WHERE course_id = v_sec.course_id) > v_sem.max_credits THEN
        RAISE EXCEPTION 'Credit limit exceeded: % credits already taken, limit is %',
              v_credits, v_sem.max_credits
              USING HINT = 'CREDIT_LIMIT';
    END IF;

    NEW.status := 'enrolled';
    NEW.marks  := NULL;
    RETURN NEW;
END $$;

CREATE TRIGGER trg_enrollment_guard
    BEFORE INSERT ON enrollments
    FOR EACH ROW EXECUTE FUNCTION trg_fn_enrollment_guard();

-- ---------------------------------------------------------------------------
-- TRIGGER: grading / dropping state machine
--   enrolled -> completed (when marks are entered)   enrolled -> dropped
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_fn_enrollment_state() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.marks IS NOT NULL AND OLD.marks IS DISTINCT FROM NEW.marks THEN
        IF OLD.status = 'dropped' THEN
            RAISE EXCEPTION 'Cannot grade a dropped enrollment' USING HINT = 'INVALID_STATE';
        END IF;
        NEW.status := 'completed';
    END IF;
    IF NEW.status = 'dropped' AND OLD.status <> 'enrolled' THEN
        RAISE EXCEPTION 'Only an active (enrolled) course can be dropped' USING HINT = 'INVALID_STATE';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER trg_enrollment_state
    BEFORE UPDATE ON enrollments
    FOR EACH ROW EXECUTE FUNCTION trg_fn_enrollment_state();

-- ---------------------------------------------------------------------------
-- STATEMENT-LEVEL TRIGGER with TRANSITION TABLES: keep invoices in sync.
-- Fires once per statement (not once per row), so a bulk insert of 10,000
-- enrollments recalculates each affected invoice exactly once.
-- ---------------------------------------------------------------------------
-- SECURITY DEFINER: callers need no direct write access to the target table
CREATE OR REPLACE FUNCTION trg_fn_sync_invoices() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = erp, public AS $$
BEGIN
    WITH affected AS (
        SELECT DISTINCT ch.student_id, s.semester_id
        FROM   changed ch JOIN sections s ON s.section_id = ch.section_id
    )
    INSERT INTO invoices (student_id, semester_id, amount, due_date)
    SELECT a.student_id, a.semester_id, coalesce(t.total, 0), sem.start_date + 30
    FROM   affected a
    JOIN   semesters sem ON sem.semester_id = a.semester_id
    LEFT JOIN LATERAL (
        SELECT sum(crs.credits * p.fee_per_credit) AS total
        FROM   enrollments e
        JOIN   sections  sx  ON sx.section_id  = e.section_id
        JOIN   courses   crs ON crs.course_id  = sx.course_id
        JOIN   students  st  ON st.student_id  = e.student_id
        JOIN   programs  p   ON p.program_id   = st.program_id
        WHERE  e.student_id = a.student_id
          AND  sx.semester_id = a.semester_id
          AND  e.status <> 'dropped'
    ) t ON true
    ON CONFLICT (student_id, semester_id) DO UPDATE SET amount = EXCLUDED.amount;
    RETURN NULL;
END $$;

CREATE TRIGGER trg_sync_invoices_ins AFTER INSERT ON enrollments
    REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION trg_fn_sync_invoices();
CREATE TRIGGER trg_sync_invoices_upd AFTER UPDATE ON enrollments
    REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION trg_fn_sync_invoices();
CREATE TRIGGER trg_sync_invoices_del AFTER DELETE ON enrollments
    REFERENCING OLD TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION trg_fn_sync_invoices();

-- ---------------------------------------------------------------------------
-- TRIGGER: no over-payment. Locks the invoice row so two simultaneous
-- payments cannot both pass the check.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_fn_payment_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_amount NUMERIC;
    v_paid   NUMERIC;
BEGIN
    SELECT amount INTO v_amount FROM invoices WHERE invoice_id = NEW.invoice_id FOR UPDATE;
    SELECT coalesce(sum(amount), 0) INTO v_paid FROM payments WHERE invoice_id = NEW.invoice_id;
    IF v_paid + NEW.amount > v_amount THEN
        RAISE EXCEPTION 'Over-payment: invoice total %, already paid %, outstanding %',
              v_amount, v_paid, v_amount - v_paid
              USING HINT = 'OVERPAYMENT';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER trg_payment_guard
    BEFORE INSERT ON payments
    FOR EACH ROW EXECUTE FUNCTION trg_fn_payment_guard();

-- ---------------------------------------------------------------------------
-- Generic AUDIT trigger: one function, attached to many tables.
-- TG_ARGV[0] = name of the primary-key column.
-- ---------------------------------------------------------------------------
-- SECURITY DEFINER: callers need no direct write access to the target table
CREATE OR REPLACE FUNCTION trg_fn_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = erp, public AS $$
DECLARE
    v_old JSONB := CASE WHEN TG_OP IN ('UPDATE','DELETE') THEN to_jsonb(OLD) END;
    v_new JSONB := CASE WHEN TG_OP IN ('INSERT','UPDATE') THEN to_jsonb(NEW) END;
BEGIN
    IF fn_is_seeding() OR (TG_OP = 'UPDATE' AND v_old = v_new) THEN
        RETURN NULL;
    END IF;
    INSERT INTO audit_log (table_name, operation, row_id, old_data, new_data)
    VALUES (TG_TABLE_NAME, left(TG_OP, 1),
            (coalesce(v_new, v_old) ->> TG_ARGV[0])::BIGINT, v_old, v_new);
    RETURN NULL;
END $$;

CREATE TRIGGER trg_audit_enrollments AFTER INSERT OR UPDATE OR DELETE ON enrollments
    FOR EACH ROW EXECUTE FUNCTION trg_fn_audit('enrollment_id');
CREATE TRIGGER trg_audit_payments    AFTER INSERT OR UPDATE OR DELETE ON payments
    FOR EACH ROW EXECUTE FUNCTION trg_fn_audit('payment_id');
CREATE TRIGGER trg_audit_students    AFTER UPDATE OR DELETE ON students
    FOR EACH ROW EXECUTE FUNCTION trg_fn_audit('student_id');

-- ---------------------------------------------------------------------------
-- STORED PROCEDURES (transaction control inside the procedure)
-- ---------------------------------------------------------------------------

-- Open registration for one semester, closing any other, atomically.
-- (The partial unique index forbids two open semesters at once.)
CREATE OR REPLACE PROCEDURE sp_open_registration(p_semester_id SMALLINT)
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE semesters SET registration_open = false WHERE registration_open;
    UPDATE semesters SET registration_open = true  WHERE semester_id = p_semester_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Semester % does not exist', p_semester_id;
    END IF;
END $$;

-- Refresh all analytics snapshots without blocking readers.
CREATE OR REPLACE PROCEDURE sp_refresh_analytics()
LANGUAGE plpgsql AS $$
BEGIN
    REFRESH MATERIALIZED VIEW CONCURRENTLY mv_dept_semester_stats;
    REFRESH MATERIALIZED VIEW CONCURRENTLY mv_course_stats;
END $$;
