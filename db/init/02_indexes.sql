-- =============================================================================
--  University ERP  ·  02_indexes.sql
--  PostgreSQL does NOT index foreign keys automatically. These indexes cover
--  the joins and filters the API and analytics queries actually use.
-- =============================================================================
SET search_path TO erp, public;

-- Foreign-key / join indexes
CREATE INDEX idx_programs_dept          ON programs (dept_id);
CREATE INDEX idx_faculty_dept           ON faculty (dept_id);
CREATE INDEX idx_courses_dept           ON courses (dept_id);
CREATE INDEX idx_prereq_prereq          ON course_prerequisites (prereq_id);
CREATE INDEX idx_students_program       ON students (program_id);
CREATE INDEX idx_students_advisor       ON students (advisor_id);
CREATE INDEX idx_sections_semester      ON sections (semester_id, course_id);
CREATE INDEX idx_sections_faculty       ON sections (faculty_id);
CREATE INDEX idx_enrollments_section    ON enrollments (section_id);
CREATE INDEX idx_invoices_semester      ON invoices (semester_id);
CREATE INDEX idx_payments_invoice       ON payments (invoice_id);

-- Covering index: transcript / GPA queries read marks without touching the heap
CREATE INDEX idx_enrollments_student_cov
    ON enrollments (student_id, section_id) INCLUDE (status, marks);

-- Partial index: only seat-taking rows are counted for section capacity
CREATE INDEX idx_enrollments_active_seats
    ON enrollments (section_id) WHERE status = 'enrolled';

-- Expression index: case-insensitive student search
CREATE INDEX idx_students_name_lower    ON students (lower(full_name) text_pattern_ops);

-- BRIN index: payments are appended in time order, BRIN is tiny and fast here
CREATE INDEX idx_payments_paid_at_brin  ON payments USING brin (paid_at);

-- GIN index: query inside audit snapshots, e.g. new_data @> '{"student_id": 42}'
CREATE INDEX idx_audit_new_data         ON audit_log USING gin (new_data jsonb_path_ops);
CREATE INDEX idx_audit_table_time       ON audit_log (table_name, changed_at DESC);
