# 🎓 UniERP: University ERP + Analytics Dashboard

A **database-first** university management system built as my lab project for the Database Management Systems (DBMS) Lab.
PostgreSQL enforces the business rules (registration, prerequisites, seat limits, fees, auditing),
and a small Express + Chart.js app sits on top to show it working.

> **Design rule:** the API never re-checks business rules. It sends a plain `INSERT` and the
> database accepts or rejects it, so the rules hold for every client: the web app, `psql` or any script.

**🌐 Live demo: [university-erp-bdew.onrender.com](https://university-erp-bdew.onrender.com)**
<sub>Free hosting: the first visit after a quiet period takes about a minute to wake up. Demo data resets on every restart.</sub>

![Dashboard](docs/screenshots/dashboard.png)

---

## Highlights

| DBMS concept | Where to look |
|---|---|
| **3NF schema**, 13 tables, domains, `CHECK` / `UNIQUE` / FK constraints | [`01_schema.sql`](db/init/01_schema.sql) |
| **Exclusion constraints** (no overlapping semesters or grade ranges, using `gist` + range types) | `semesters`, `grade_scale` |
| **Partial unique index** (only one semester can have registration open) | `uq_one_open_registration` |
| **Circular FK with `DEFERRABLE`** (a department head is a faculty member of that department) | `fk_department_head` |
| **Indexes**: B-tree, covering (`INCLUDE`), partial, expression, **BRIN**, **GIN on JSONB** | [`02_indexes.sql`](db/init/02_indexes.sql) |
| **Row triggers** for registration rules, plus a state machine for enrollments | `trg_enrollment_guard`, `trg_enrollment_state` |
| **Concurrency control**: `SELECT … FOR UPDATE` row lock, so the last seat can't be sold twice | [`concurrency_demo.sql`](db/queries/concurrency_demo.sql) |
| **Statement-level trigger with transition tables** that keeps invoices in sync | `trg_fn_sync_invoices` |
| **Generic audit trigger** that stores JSONB snapshots | `trg_fn_audit` → `audit_log` |
| **Recursive CTEs** for prerequisite chains and cycle detection | `fn_prerequisite_chain`, `trg_prereq_no_cycle` |
| **Views and materialized views** (`REFRESH … CONCURRENTLY`) | [`04_views.sql`](db/init/04_views.sql) |
| **Window functions**: `DENSE_RANK`, `LAG`, `NTILE`, `PERCENT_RANK`, running `SUM`, `FIRST_VALUE` | [`analytics.sql`](db/queries/analytics.sql) |
| `ROLLUP`, `GROUPING SETS`, `FILTER`, `LATERAL`, `percentile_cont` | `analytics.sql`, finance API |
| **Stored procedures** | `sp_open_registration`, `sp_refresh_analytics` |
| **Security**: roles, `GRANT`/`REVOKE`, **Row-Level Security** | [`05_security.sql`](db/init/05_security.sql) |
| Reproducible **seed data** (~1,350 students, ~9,700 enrollments, ~5,100 payments) | [`06_seed.sql`](db/init/06_seed.sql) |

Each chart in the dashboard has **Chart / Table / SQL** buttons, so you can see the exact query behind it.

---

## ER diagram

```mermaid
erDiagram
    DEPARTMENTS ||--o{ PROGRAMS : offers
    DEPARTMENTS ||--o{ FACULTY : employs
    DEPARTMENTS ||--o{ COURSES : owns
    DEPARTMENTS |o--o| FACULTY : "headed by"
    PROGRAMS ||--o{ STUDENTS : enrolls
    FACULTY |o--o{ STUDENTS : advises
    SEMESTERS ||--o{ STUDENTS : "admits (cohort)"
    COURSES ||--o{ COURSE_PREREQUISITES : requires
    COURSES ||--o{ COURSE_PREREQUISITES : "is required by"
    COURSES ||--o{ SECTIONS : "offered as"
    SEMESTERS ||--o{ SECTIONS : schedules
    FACULTY |o--o{ SECTIONS : teaches
    STUDENTS ||--o{ ENROLLMENTS : registers
    SECTIONS ||--o{ ENROLLMENTS : contains
    GRADE_SCALE ||..o{ ENROLLMENTS : "grades (range lookup)"
    STUDENTS ||--o{ INVOICES : billed
    SEMESTERS ||--o{ INVOICES : "billing period"
    INVOICES ||--o{ PAYMENTS : "paid by"

    STUDENTS {
        int student_id PK
        varchar student_code UK
        smallint program_id FK
        smallint admission_semester_id FK
        int advisor_id FK
        varchar status "active|graduated|dropped|suspended"
    }
    COURSES {
        int course_id PK
        varchar code UK
        numeric credits
        smallint suggested_term
    }
    SECTIONS {
        int section_id PK
        int course_id FK
        smallint semester_id FK
        int faculty_id FK
        smallint capacity
    }
    ENROLLMENTS {
        bigint enrollment_id PK
        int student_id FK
        int section_id FK
        varchar status "enrolled|dropped|completed"
        numeric marks "NULL until graded"
    }
    GRADE_SCALE {
        varchar letter PK
        numrange marks_range "EXCLUDE overlap"
        numeric grade_point
    }
    INVOICES {
        bigint invoice_id PK
        int student_id FK
        smallint semester_id FK
        numeric amount "maintained by trigger"
    }
    PAYMENTS {
        bigint payment_id PK
        bigint invoice_id FK
        numeric amount
        varchar method "bKash|Nagad|Rocket|Bank|Cash"
    }
```

A PNG of this diagram for reports and slides: [`docs/er-diagram.png`](docs/er-diagram.png)

**Normalization notes**
- Letter grades, GPA and CGPA are **never stored**. They come from `marks` plus a `grade_scale`
  lookup in views, so they can't get out of sync.
- Semester names are a `GENERATED ALWAYS … STORED` column, so `term` and `year` stay the single source of truth.
- `invoices.amount` is the one stored derived value: an invoice is a real document that
  needs its own identity and payments. A trigger maintains it, so no application code can forget to.

---

## Business rules enforced by PostgreSQL

When someone registers for a course, `trg_enrollment_guard` checks these rules in order and raises
an error with a machine-readable `HINT`. The API turns that into a `409` response:

| # | Rule | Error code |
|---|---|---|
| 1 | Student must be `active` | `STUDENT_INACTIVE` |
| 2 | The semester's registration must be open | `REGISTRATION_CLOSED` |
| 3 | Not already in another section of the same course | `DUPLICATE_COURSE` |
| 4 | Course not already passed | `ALREADY_PASSED` |
| 5 | All direct prerequisites passed (marks ≥ 40) | `PREREQUISITE_MISSING` |
| 6 | A seat is free. The section row is locked first, so this is safe under concurrency | `SECTION_FULL` |
| 7 | Semester credit limit not exceeded | `CREDIT_LIMIT` |

Other triggers:
- **No over-payment** (`OVERPAYMENT`). The invoice row is locked, so two payments at once can't both pass the check.
- **No prerequisite cycles**. A recursive query refuses a link like `CSE103 → … → CSE401 → CSE103`.
- **Enrollment state machine**. Only `enrolled` courses can be dropped, and a dropped course can't be graded.
- **Audit**. Every change to enrollments, payments and student records goes into `audit_log`.

![Registration](docs/screenshots/registration.png)

---

## Quick start

The app runs in two modes:

- **Embedded:** no `DATABASE_URL`. The app starts its own PostgreSQL 16 server in a temp folder
  ([embedded-postgres](https://github.com/leinelissen/embedded-postgres) ships the real binaries),
  runs `db/init/*.sql` to build fresh demo data and deletes it on exit. Nothing else needs to be installed.
- **Server:** `DATABASE_URL` is set. The app connects to your own PostgreSQL 13+ server. Use this for
  `psql`, the concurrency and security demos, or to keep data between restarts.

### Option A: just Node.js (fastest)

```bash
cd server
npm install
npm start                     # http://localhost:3000 (embedded PostgreSQL 16, Linux/macOS/Windows)
```

### Option B: your own PostgreSQL server

```bash
cd server
cp .env.example .env          # uncomment DATABASE_URL and set your password
npm install
npm run db:setup              # creates the database and runs db/init/*.sql in order
npm start
```
`npm run db:setup` can be re-run at any time to reset the data.
To use plain `psql` instead: `for f in db/init/*.sql; do psql -d university_erp -f "$f"; done`

### Option C: Docker

```bash
docker compose up --build     # PostgreSQL 16 + the app, http://localhost:3000
```

### Option D: deploy online for free (Render)

*New → Web Service* on [Render](https://render.com) → pick this repository, then set:

| Setting | Value |
|---|---|
| Build Command | `cd server && npm install` |
| Start Command | `cd server && npm start` |
| Health Check Path | `/api/health` |
| Instance Type | Free |

No database service or secret is needed: the embedded PostgreSQL server builds the demo data at
start-up in a few seconds and stays well inside the free plan's 512 MB.
The free plan sleeps after 15 minutes without visitors. The next visit wakes it in about a minute with fresh demo data.

---

## Try it yourself

1. **Registration**: open *Registration*, load `271-CSE-005` (a new student) and register for `CSE101`.
   Then click **Try anyway** on `CSE203` and watch PostgreSQL reject it.
2. **Invoices update by trigger**: after registering, open the student's profile. The Spring 2027 invoice has changed.
3. **Over-payment guard**: in *Finance*, record a payment larger than the amount due.
4. **Audit trail**: open *Audit log* to see the JSONB before/after for everything you just did.
5. **Concurrency**: follow [`db/queries/concurrency_demo.sql`](db/queries/concurrency_demo.sql) in two `psql` windows.
6. **Security / RLS**: `psql -d university_erp -f db/queries/security_demo.sql`
7. **Analytics**: `psql -d university_erp -f db/queries/analytics.sql` runs 14 showcase queries, including an `EXPLAIN ANALYZE`.

---

## Screens

| Student profile | Prerequisite chain (recursive CTE) |
|---|---|
| ![Student](docs/screenshots/student-profile.png) | ![Prerequisites](docs/screenshots/prerequisite-chain.png) |

![Finance](docs/screenshots/finance.png)

---

## API

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/overview` | Dashboard KPIs |
| GET | `/api/analytics/{gpa-trend, grade-distribution, top-students, hardest-courses, fee-collection, payment-methods, retention, probation}` | Analytics (each returns `{ sql, rows }`) |
| GET | `/api/students?q=&dept=&standing=&page=` | Search students |
| GET | `/api/students/:id` | Profile, term GPAs, transcript, current courses, invoices |
| GET | `/api/registration/:studentId/offerings` | Open sections with eligibility |
| POST | `/api/registration/enroll` `{student_id, section_id}` | Register (rules checked by the trigger) |
| POST | `/api/registration/drop/:enrollmentId` | Drop a course |
| GET | `/api/courses`, `/api/courses/:id/graph` | Catalogue, and prerequisites/unlocks (recursive) |
| GET | `/api/finance/summary`, `/api/finance/invoices` | Billing summary (`GROUPING SETS`), invoices |
| POST | `/api/finance/payments` `{invoice_id, amount, method}` | Record a payment |
| GET | `/api/audit` | Latest audit entries |
| POST | `/api/admin/refresh-analytics` | `CALL sp_refresh_analytics()` |

---

## Project structure

```
university-erp/
├── db/
│   ├── init/                      # run in order: schema → data
│   │   ├── 01_schema.sql          # tables, domains, constraints
│   │   ├── 02_indexes.sql         # B-tree, covering, partial, expression, BRIN, GIN
│   │   ├── 03_functions_triggers.sql
│   │   ├── 04_views.sql           # views + materialized views
│   │   ├── 05_security.sql        # roles, grants, row-level security
│   │   └── 06_seed.sql            # deterministic demo data
│   └── queries/
│       ├── analytics.sql          # 14 showcase queries
│       ├── concurrency_demo.sql   # two-terminal row-locking demo
│       └── security_demo.sql      # RBAC + RLS demo
├── server/
│   ├── src/                       # Express API (routes/, db.js, index.js)
│   ├── public/                    # dashboard: HTML, CSS, vanilla JS + Chart.js
│   └── scripts/setup-db.js        # npm run db:setup
├── docs/screenshots/
└── docker-compose.yml
```

## Tech stack

**PostgreSQL 16** · **embedded-postgres** · **Node.js / Express** · **node-postgres (pg)** · **Chart.js** · vanilla JS (no build step) · Docker

## Data note

All people, emails and payments in the seed data are **fictional** and generated with
`setseed(0.42)`, so every run gives the same data. The grading scale follows the UGC Bangladesh uniform grading system.

## License

[MIT](LICENSE) © 2026 Md. Rizwan Karim Lam
