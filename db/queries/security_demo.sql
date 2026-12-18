-- =============================================================================
--  University ERP  ·  security_demo.sql
--  Role-based access + Row-Level Security. Run as a superuser (e.g. postgres).
-- =============================================================================
SET search_path TO erp, public;

-- 1. A student session only sees their own invoices (RLS)
BEGIN;
SET LOCAL ROLE erp_student;
SET LOCAL erp.current_student = '42';
SELECT invoice_id, student_id, semester_id, amount FROM invoices;   -- only student 42's rows
ROLLBACK;

-- 2. Without the session variable a student sees nothing
BEGIN;
SET LOCAL ROLE erp_student;
SELECT count(*) AS visible_invoices FROM invoices;                   -- 0
ROLLBACK;

-- 3. The registrar can register students but cannot touch payments
BEGIN;
SET LOCAL ROLE erp_registrar;
SELECT count(*) FROM students;                                       -- works
SELECT count(*) FROM payments;                                       -- ERROR: permission denied
ROLLBACK;

-- 4. The accountant can record a payment but cannot change grades
BEGIN;
SET LOCAL ROLE erp_accountant;
UPDATE enrollments SET marks = 100 WHERE enrollment_id = 1;          -- ERROR: permission denied
ROLLBACK;

-- 5. Who can do what? (catalog query)
SELECT grantee, table_name, string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM   information_schema.role_table_grants
WHERE  table_schema = 'erp' AND grantee LIKE 'erp_%'
  AND  table_name IN ('students','enrollments','payments','invoices')
GROUP  BY grantee, table_name
ORDER  BY grantee, table_name;
