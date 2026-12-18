-- =============================================================================
--  University ERP  ·  05_security.sql
--  Role-based access control (GRANT/REVOKE) and Row-Level Security.
--  Try it out with db/queries/security_demo.sql
-- =============================================================================
SET search_path TO erp, public;

DO $$
DECLARE r TEXT;
BEGIN
    FOREACH r IN ARRAY ARRAY['erp_readonly','erp_registrar','erp_accountant','erp_student'] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
            EXECUTE format('CREATE ROLE %I NOLOGIN', r);
        END IF;
    END LOOP;
END $$;

GRANT USAGE ON SCHEMA erp TO erp_readonly, erp_registrar, erp_accountant, erp_student;

-- Read-only analyst: every table and view, nothing else
GRANT SELECT ON ALL TABLES IN SCHEMA erp TO erp_readonly;

-- Registrar: manages students, sections and registrations, but not money
GRANT SELECT ON ALL TABLES IN SCHEMA erp TO erp_registrar;
GRANT INSERT, UPDATE ON students, sections, enrollments, course_prerequisites TO erp_registrar;
REVOKE ALL ON payments FROM erp_registrar;

-- Accountant: finance tables only
GRANT SELECT ON invoices, payments, students, semesters, programs, v_invoice_status TO erp_accountant;
GRANT INSERT ON payments TO erp_accountant;

-- Student: only their own invoices (row-level security below)
GRANT SELECT ON invoices, semesters TO erp_student;

-- Row-Level Security: a student session can only see rows where
-- student_id matches the session variable erp.current_student.
-- (Table owners bypass RLS, so the app's own connection is unaffected.)
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;

CREATE POLICY pol_invoices_student_own ON invoices
    FOR SELECT TO erp_student
    USING (student_id = nullif(current_setting('erp.current_student', true), '')::INT);

CREATE POLICY pol_invoices_staff ON invoices
    FOR ALL TO erp_readonly, erp_registrar, erp_accountant
    USING (true);
