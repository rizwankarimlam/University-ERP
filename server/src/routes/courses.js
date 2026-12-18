const router = require('express').Router();
const { query, withSql } = require('../db');
const { h, intParam } = require('../util');

// Catalogue with stats from the materialized view
router.get('/', h(async (req, res) => {
  res.json(await query(`
    SELECT c.course_id, c.code, c.title, c.credits, c.suggested_term, d.code AS dept_code,
           ms.results, ms.avg_marks, ms.fail_rate,
           (SELECT count(*) FROM course_prerequisites cp WHERE cp.course_id = c.course_id) AS prereq_count
    FROM   courses c
    JOIN   departments d ON d.dept_id = c.dept_id
    LEFT   JOIN mv_course_stats ms ON ms.course_id = c.course_id
    WHERE  $1::text IS NULL OR d.code = $1
    ORDER  BY d.dept_id, c.suggested_term, c.code`, [req.query.dept || null]));
}));

// Everything a course needs (recursive, downwards) and everything it unlocks (recursive, upwards)
router.get('/:id/graph', h(async (req, res) => {
  const id = intParam(req.params.id, 'id');
  const [course] = await query(`
    SELECT c.course_id, c.code, c.title, c.credits, c.suggested_term, d.name AS department,
           ms.results, ms.avg_marks, ms.median_marks, ms.stddev_marks, ms.fail_rate, ms.a_plus_rate
    FROM   courses c JOIN departments d ON d.dept_id = c.dept_id
    LEFT   JOIN mv_course_stats ms ON ms.course_id = c.course_id
    WHERE  c.course_id = $1`, [id]);
  if (!course) return res.status(404).json({ error: 'Course not found', code: 'NOT_FOUND' });

  const requires = await withSql(`
    SELECT prereq_course_id AS course_id, prereq_code AS code, prereq_title AS title,
           depth, required_by_id, path
    FROM   fn_prerequisite_chain($1)`, [id]);

  const unlocks = await withSql(`
    WITH RECURSIVE unlocks AS (
        SELECT cp.course_id, cp.prereq_id AS unlocked_by, 1 AS depth
        FROM   course_prerequisites cp
        WHERE  cp.prereq_id = $1
      UNION
        SELECT cp.course_id, cp.prereq_id, u.depth + 1
        FROM   unlocks u
        JOIN   course_prerequisites cp ON cp.prereq_id = u.course_id
    )
    SELECT DISTINCT ON (c.course_id) c.course_id, c.code, c.title, u.depth, u.unlocked_by
    FROM   unlocks u JOIN courses c ON c.course_id = u.course_id
    ORDER  BY c.course_id, u.depth`, [id]);

  res.json({ course, requires, unlocks });
}));

module.exports = router;
