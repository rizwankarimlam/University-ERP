-- =============================================================================
--  University ERP  ·  01_schema.sql
--  Tables, domains and integrity constraints (3NF).
-- =============================================================================
DROP SCHEMA IF EXISTS erp CASCADE;
CREATE SCHEMA erp;
SET search_path TO erp, public;

-- Every new connection to this database starts in the erp schema, so the app
-- needs no special connection options (works with cloud poolers like Neon's).
DO $$
BEGIN
    EXECUTE format('ALTER DATABASE %I SET search_path TO erp, public', current_database());
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Not the database owner: set search_path=erp,public on the connection instead';
END $$;

-- ---------------------------------------------------------------------------
-- Domains: reusable, self-validating column types
-- ---------------------------------------------------------------------------
CREATE DOMAIN email_t AS VARCHAR(120)
    CHECK (VALUE ~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$');

CREATE DOMAIN money_bdt AS NUMERIC(12,2)
    CHECK (VALUE >= 0);

-- ---------------------------------------------------------------------------
-- Academic structure
-- ---------------------------------------------------------------------------
CREATE TABLE departments (
    dept_id          SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code             VARCHAR(10)  NOT NULL UNIQUE,
    name             VARCHAR(100) NOT NULL UNIQUE,
    established      SMALLINT     CHECK (established BETWEEN 1900 AND 2100),
    head_faculty_id  INT          -- FK added after faculty (circular reference)
);

CREATE TABLE programs (
    program_id       SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dept_id          SMALLINT     NOT NULL REFERENCES departments ON DELETE RESTRICT,
    code             VARCHAR(20)  NOT NULL UNIQUE,
    name             VARCHAR(120) NOT NULL,
    total_credits    NUMERIC(5,1) NOT NULL CHECK (total_credits > 0),
    fee_per_credit   money_bdt    NOT NULL
);

CREATE TABLE faculty (
    faculty_id       INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dept_id          SMALLINT     NOT NULL REFERENCES departments ON DELETE RESTRICT,
    full_name        VARCHAR(100) NOT NULL,
    email            email_t      NOT NULL UNIQUE,
    designation      VARCHAR(30)  NOT NULL CHECK (designation IN
                        ('Professor','Associate Professor','Assistant Professor','Lecturer')),
    joined_on        DATE         NOT NULL
);

-- Circular FK: a department's head is one of its faculty members.
-- DEFERRABLE lets both rows be inserted inside one transaction.
ALTER TABLE departments
    ADD CONSTRAINT fk_department_head
    FOREIGN KEY (head_faculty_id) REFERENCES faculty (faculty_id)
    ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE semesters (
    semester_id       SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    year              SMALLINT    NOT NULL CHECK (year BETWEEN 2000 AND 2100),
    term              VARCHAR(6)  NOT NULL CHECK (term IN ('Spring','Summer','Fall')),
    name              VARCHAR(12) GENERATED ALWAYS AS (term || ' ' || year::text) STORED,
    start_date        DATE        NOT NULL,
    end_date          DATE        NOT NULL,
    registration_open BOOLEAN     NOT NULL DEFAULT false,
    max_credits       NUMERIC(4,1) NOT NULL DEFAULT 15 CHECK (max_credits > 0),
    UNIQUE (year, term),
    CHECK (end_date > start_date),
    -- Exclusion constraint: two semesters can never overlap in time
    EXCLUDE USING gist (daterange(start_date, end_date, '[]') WITH &&)
);
-- At most ONE semester may have registration open (partial unique index)
CREATE UNIQUE INDEX uq_one_open_registration
    ON semesters (registration_open) WHERE registration_open;

CREATE TABLE courses (
    course_id        INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dept_id          SMALLINT     NOT NULL REFERENCES departments ON DELETE RESTRICT,
    code             VARCHAR(10)  NOT NULL UNIQUE CHECK (code ~ '^[A-Z]{2,4}[0-9]{3}$'),
    title            VARCHAR(120) NOT NULL,
    credits          NUMERIC(3,1) NOT NULL CHECK (credits IN (1.0, 1.5, 2.0, 3.0, 4.0)),
    suggested_term   SMALLINT     CHECK (suggested_term BETWEEN 1 AND 12)
);

-- Self-referencing many-to-many: course -> its prerequisite courses
CREATE TABLE course_prerequisites (
    course_id        INT NOT NULL REFERENCES courses ON DELETE CASCADE,
    prereq_id        INT NOT NULL REFERENCES courses ON DELETE RESTRICT,
    PRIMARY KEY (course_id, prereq_id),
    CHECK (course_id <> prereq_id)
);

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------
CREATE TABLE students (
    student_id            INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    student_code          VARCHAR(12)  NOT NULL UNIQUE,
    program_id            SMALLINT     NOT NULL REFERENCES programs ON DELETE RESTRICT,
    admission_semester_id SMALLINT     NOT NULL REFERENCES semesters ON DELETE RESTRICT,
    advisor_id            INT          REFERENCES faculty ON DELETE SET NULL,
    full_name             VARCHAR(100) NOT NULL,
    email                 email_t      NOT NULL UNIQUE,
    gender                CHAR(1)      NOT NULL CHECK (gender IN ('M','F','O')),
    date_of_birth         DATE         NOT NULL CHECK (date_of_birth > DATE '1950-01-01'),
    status                VARCHAR(10)  NOT NULL DEFAULT 'active'
                             CHECK (status IN ('active','graduated','dropped','suspended')),
    created_at            TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Teaching & registration
-- ---------------------------------------------------------------------------
CREATE TABLE sections (
    section_id       INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    course_id        INT       NOT NULL REFERENCES courses   ON DELETE RESTRICT,
    semester_id      SMALLINT  NOT NULL REFERENCES semesters ON DELETE RESTRICT,
    faculty_id       INT       REFERENCES faculty ON DELETE SET NULL,
    section_no       SMALLINT  NOT NULL CHECK (section_no > 0),
    capacity         SMALLINT  NOT NULL CHECK (capacity BETWEEN 1 AND 200),
    room             VARCHAR(20),
    UNIQUE (course_id, semester_id, section_no)
);

CREATE TABLE enrollments (
    enrollment_id    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    student_id       INT          NOT NULL REFERENCES students ON DELETE CASCADE,
    section_id       INT          NOT NULL REFERENCES sections ON DELETE RESTRICT,
    status           VARCHAR(10)  NOT NULL DEFAULT 'enrolled'
                        CHECK (status IN ('enrolled','dropped','completed')),
    marks            NUMERIC(5,2) CHECK (marks BETWEEN 0 AND 100),
    enrolled_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    UNIQUE (student_id, section_id),
    -- marks exist if and only if the course is completed
    CONSTRAINT chk_marks_only_when_completed CHECK ((status = 'completed') = (marks IS NOT NULL))
);

-- Grade lookup table (UGC Bangladesh uniform grading). Ranges may not overlap.
CREATE TABLE grade_scale (
    letter           VARCHAR(2)   PRIMARY KEY,
    marks_range      NUMRANGE     NOT NULL,
    grade_point      NUMERIC(3,2) NOT NULL CHECK (grade_point BETWEEN 0 AND 4),
    EXCLUDE USING gist (marks_range WITH &&)
);

-- ---------------------------------------------------------------------------
-- Finance
-- ---------------------------------------------------------------------------
CREATE TABLE invoices (
    invoice_id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    student_id       INT         NOT NULL REFERENCES students  ON DELETE CASCADE,
    semester_id      SMALLINT    NOT NULL REFERENCES semesters ON DELETE RESTRICT,
    amount           money_bdt   NOT NULL DEFAULT 0,
    due_date         DATE        NOT NULL,
    issued_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (student_id, semester_id)
);

CREATE TABLE payments (
    payment_id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    invoice_id       BIGINT       NOT NULL REFERENCES invoices ON DELETE RESTRICT,
    amount           NUMERIC(12,2) NOT NULL CHECK (amount > 0 AND amount <> 'NaN'),
    method           VARCHAR(10)  NOT NULL CHECK (method IN ('bKash','Nagad','Rocket','Bank','Cash')),
    txn_ref          VARCHAR(40)  UNIQUE,
    paid_at          TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Audit trail (filled by triggers, stores row snapshots as JSONB)
-- ---------------------------------------------------------------------------
CREATE TABLE audit_log (
    audit_id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    table_name       TEXT        NOT NULL,
    operation        CHAR(1)     NOT NULL CHECK (operation IN ('I','U','D')),
    row_id           BIGINT,
    old_data         JSONB,
    new_data         JSONB,
    changed_by       TEXT        NOT NULL DEFAULT current_user,
    changed_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE enrollments IS 'One row per student per section. Business rules enforced by trg_enrollment_guard.';
COMMENT ON TABLE grade_scale IS 'Lookup table; letter grades are derived at query time, never stored (no redundancy).';
COMMENT ON TABLE invoices    IS 'Kept in sync with enrollments by a statement-level trigger using transition tables.';
