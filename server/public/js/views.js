/* One function per screen. Each receives <main> and route params. */
const Views = (() => {
  const { api, esc, num, taka, takaShort, gpa, date, dateTime, DEPT_ORDER, DEPT_COLOR, deptDot, badge, grade,
          table, bindRows, dataCard, chart, noXGrid, yGrid, toast, errorToast, pager } = UI;
  const $ = (sel, root = document) => root.querySelector(sel);
  const go = (hash) => { location.hash = hash; };
  const head = (title, sub, right = '') =>
    `<div class="page-head"><div><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${right}</div>`;
  const chips = (items, active, attr = 'data-v') => `<div class="chips">${items.map(([v, l]) =>
    `<button type="button" class="chip" ${attr}="${esc(v)}" aria-pressed="${v === active}">${esc(l)}</button>`).join('')}</div>`;
  const deptChips = (active) => chips([['', 'All'], ...DEPT_ORDER.map((d) => [d, d])], active);

  // ======================================================================
  // DASHBOARD
  // ======================================================================
  async function dashboard(main) {
    main.innerHTML = head('Dashboard', 'Academic and financial health at a glance. Every panel can show the SQL that produced it.') + `
      <div class="kpis" id="kpis"></div>
      <div class="grid grid-2">
        <section id="c-gpa" class="span-2"></section>
        <section id="c-grades"></section>
        <section id="c-retention"></section>
        <section id="c-fees" class="span-2"></section>
        <section id="c-hard"></section>
        <section id="c-methods"></section>
        <section id="c-top"></section>
        <section id="c-probation"></section>
      </div>`;

    const [ov, trend, grades, retention, fees, top, hard, methods, probation] = await Promise.all([
      api('/overview'), api('/analytics/gpa-trend'), api('/analytics/grade-distribution'),
      api('/analytics/retention'), api('/analytics/fee-collection'), api('/analytics/top-students?n=3'),
      api('/analytics/hardest-courses'), api('/analytics/payment-methods'), api('/analytics/probation'),
    ]);

    $('#kpis').innerHTML = [
      ['Active students', num(ov.active_students), `${num(ov.faculty)} faculty · ${num(ov.courses)} courses`],
      ['Average CGPA', gpa(ov.avg_cgpa), 'active students, best attempts'],
      ['On probation', num(ov.on_probation), 'CGPA below 2.00'],
      [`${esc(ov.current_semester)} registrations`, num(ov.current_registrations), 'course enrollments so far'],
      ['Fees collected', takaShort(ov.total_collected), 'all semesters'],
      ['Outstanding dues', takaShort(ov.total_outstanding), `${num(ov.overdue_invoices)} invoices overdue`],
    ].map(([l, v, s]) => `<div class="kpi"><div class="label">${l}</div><div class="value">${v}</div><div class="sub">${s}</div></div>`).join('');

    // GPA trend: one line per department, fixed department colors
    dataCard($('#c-gpa'), {
      title: 'Average GPA by department',
      subtitle: 'Credit-weighted term GPA · materialized view <code>mv_dept_semester_stats</code>',
      data: trend,
      render(body, d) {
        const sems = [...new Set(d.rows.map((r) => r.semester))];
        chart(body, {
          type: 'line',
          data: {
            labels: sems,
            datasets: DEPT_ORDER.map((dept) => ({
              label: dept,
              data: sems.map((s) => d.rows.find((r) => r.semester === s && r.dept_code === dept)?.avg_gpa ?? null),
              borderColor: DEPT_COLOR[dept], backgroundColor: DEPT_COLOR[dept], tension: 0.25,
            })),
          },
          options: {
            interaction: { mode: 'index', intersect: false },
            plugins: { legend: { position: 'top', align: 'end' },
                       tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${gpa(c.parsed.y)}` } } },
            scales: { x: noXGrid, y: { ...yGrid, title: { display: true, text: 'GPA' }, ticks: { callback: (v) => v.toFixed(2) } } },
          },
        });
      },
    });

    // Grade distribution, filterable by department
    const gradeCard = dataCard($('#c-grades'), {
      title: 'Grade distribution',
      subtitle: 'All graded results · UGC grading scale',
      controls: deptChips(''),
      data: grades,
      render(body, d) {
        chart(body, {
          type: 'bar',
          data: { labels: d.rows.map((r) => r.letter),
                  datasets: [{ label: 'Results', data: d.rows.map((r) => r.results), backgroundColor: '#257de0', maxBarThickness: 34 }] },
          options: { plugins: { legend: { display: false } }, scales: { x: noXGrid, y: { ...yGrid, title: { display: true, text: 'Results' } } } },
        });
      },
    });
    $('#c-grades').querySelectorAll('.chip').forEach((b) => b.addEventListener('click', async () => {
      $('#c-grades').querySelectorAll('.chip').forEach((x) => x.setAttribute('aria-pressed', x === b));
      gradeCard.update(await api('/analytics/grade-distribution' + (b.dataset.v ? `?dept=${b.dataset.v}` : '')));
    }));

    dataCard($('#c-retention'), {
      title: 'Cohort retention',
      subtitle: 'Share of each admission cohort still active',
      data: retention,
      render(body, d) {
        chart(body, {
          type: 'bar',
          data: { labels: d.rows.map((r) => r.cohort),
                  datasets: [{ label: 'Retention %', data: d.rows.map((r) => r.retention_pct), backgroundColor: '#257de0', maxBarThickness: 34 }] },
          options: {
            plugins: { legend: { display: false },
                       tooltip: { callbacks: { label: (c) => { const r = d.rows[c.dataIndex]; return ` ${r.retention_pct}% (${r.active} of ${r.admitted})`; } } } },
            scales: { x: noXGrid, y: { ...yGrid, min: 0, max: 100, ticks: { callback: (v) => v + '%' } } },
          },
        });
      },
    });

    // Fee collection: monthly bars, or cumulative line (one measure at a time — no dual axis)
    let feeMode = 'monthly';
    const feeCard = dataCard($('#c-fees'), {
      title: 'Fee collection',
      subtitle: 'Payments per month · running total via <code>SUM() OVER (ORDER BY month)</code>',
      controls: chips([['monthly', 'Monthly'], ['cumulative', 'Cumulative']], 'monthly'),
      data: fees,
      render(body, d) {
        const cum = feeMode === 'cumulative';
        chart(body, {
          type: cum ? 'line' : 'bar',
          data: { labels: d.rows.map((r) => r.label),
                  datasets: [{ label: cum ? 'Collected to date' : 'Collected', data: d.rows.map((r) => (cum ? r.running_total : r.collected)),
                               backgroundColor: '#257de0', borderColor: '#257de0', fill: false, maxBarThickness: 26, pointRadius: cum ? 2 : 3 }] },
          options: {
            plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ' ' + taka(c.parsed.y) } } },
            scales: { x: { ...noXGrid, ticks: { autoSkip: true, maxRotation: 0 } },
                      y: { ...yGrid, beginAtZero: true, ticks: { callback: (v) => takaShort(v) } } },
          },
        });
      },
    });
    $('#c-fees').querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => {
      feeMode = b.dataset.v;
      $('#c-fees').querySelectorAll('.chip').forEach((x) => x.setAttribute('aria-pressed', x === b));
      feeCard.update(fees);
    }));

    dataCard($('#c-top'), {
      title: 'Top students per department',
      subtitle: '<code>DENSE_RANK() OVER (PARTITION BY dept ORDER BY cgpa DESC)</code>',
      chart: false,
      data: top,
      render(body, d) {
        body.innerHTML = table(d.rows, [
          { key: 'rnk', label: '#', num: true },
          { key: 'dept_code', label: 'Dept', fmt: deptDot },
          { key: 'full_name', label: 'Student', fmt: (v, r) => `${esc(v)} <span class="muted small">${esc(r.student_code)}</span>` },
          { key: 'earned_credits', label: 'Credits', num: true },
          { key: 'cgpa', label: 'CGPA', num: true, fmt: (v) => `<b>${gpa(v)}</b>` },
        ], { onRow: true });
        bindRows(body, d.rows, (r) => go(`#/students/${r.student_id}`));
      },
    });

    dataCard($('#c-hard'), {
      title: 'Hardest courses',
      subtitle: 'Fail rate across all offerings · <code>mv_course_stats</code>',
      data: hard,
      render(body, d) {
        chart(body, {
          type: 'bar',
          data: { labels: d.rows.map((r) => r.code),
                  datasets: [{ label: 'Fail rate', data: d.rows.map((r) => r.fail_rate), backgroundColor: '#257de0', maxBarThickness: 20 }] },
          options: {
            indexAxis: 'y',
            onClick: (e, els) => els.length && go(`#/courses/${d.rows[els[0].index].course_id}`),
            plugins: { legend: { display: false },
                       tooltip: { callbacks: { title: (c) => `${d.rows[c[0].dataIndex].code} · ${d.rows[c[0].dataIndex].title}`,
                                               label: (c) => { const r = d.rows[c.dataIndex]; return ` ${r.fail_rate}% fail · median ${r.median_marks} · n=${r.results}`; } } } },
            scales: { y: noXGrid, x: { ...yGrid, beginAtZero: true, ticks: { callback: (v) => v + '%' } } },
          },
        });
      },
    });

    dataCard($('#c-methods'), {
      title: 'Payments by method',
      subtitle: 'Share of all money collected · window over aggregate',
      data: methods,
      render(body, d) {
        chart(body, {
          type: 'bar',
          data: { labels: d.rows.map((r) => r.method),
                  datasets: [{ label: 'Amount', data: d.rows.map((r) => r.amount), backgroundColor: '#257de0', maxBarThickness: 24 }] },
          options: {
            indexAxis: 'y',
            plugins: { legend: { display: false },
                       tooltip: { callbacks: { label: (c) => { const r = d.rows[c.dataIndex]; return ` ${taka(r.amount)} · ${r.share}% · ${num(r.payments)} payments`; } } } },
            scales: { y: noXGrid, x: { ...yGrid, beginAtZero: true, ticks: { callback: (v) => takaShort(v) } } },
          },
        });
      },
    });

    dataCard($('#c-probation'), {
      title: 'Students on probation',
      subtitle: 'Lowest CGPA first, with advisor and dues · <code>LATERAL</code> join',
      chart: false,
      data: probation,
      render(body, d) {
        body.innerHTML = table(d.rows, [
          { key: 'full_name', label: 'Student', fmt: (v, r) => `${esc(v)} <span class="muted small">${esc(r.student_code)}</span>` },
          { key: 'dept_code', label: 'Dept', fmt: deptDot },
          { key: 'cgpa', label: 'CGPA', num: true, fmt: gpa },
          { key: 'advisor', label: 'Advisor' },
          { key: 'total_due', label: 'Dues', num: true, fmt: taka },
        ], { onRow: true });
        bindRows(body, d.rows, (r) => go(`#/students/${r.student_id}`));
      },
    });
  }

  // ======================================================================
  // STUDENTS — list
  // ======================================================================
  async function students(main) {
    const state = { q: '', dept: '', standing: '', page: 1 };
    main.innerHTML = head('Students', 'Search by name or student ID. Click a row for the full academic record.') + `
      <div class="toolbar">
        <input id="q" type="search" placeholder="Name or ID, e.g. 241-CSE" style="width:260px">
        <select id="dept"><option value="">All departments</option>${DEPT_ORDER.map((d) => `<option>${d}</option>`).join('')}</select>
        <select id="standing"><option value="">Any standing</option>
          ${["Dean's List", 'Good Standing', 'Probation', 'New'].map((s) => `<option>${esc(s)}</option>`).join('')}</select>
      </div>
      <section id="list"></section>`;
    let card;
    async function load() {
      const qs = new URLSearchParams({ q: state.q, page: state.page, size: 20 });
      if (state.dept) qs.set('dept', state.dept);
      if (state.standing) qs.set('standing', state.standing);
      const data = await api('/students?' + qs);
      const render = (body, d) => {
        body.innerHTML = table(d.rows, [
          { key: 'student_code', label: 'ID' },
          { key: 'full_name', label: 'Name' },
          { key: 'dept_code', label: 'Dept', fmt: deptDot },
          { key: 'admitted', label: 'Admitted' },
          { key: 'earned_credits', label: 'Credits', num: true },
          { key: 'cgpa', label: 'CGPA', num: true, fmt: (v) => `<b>${gpa(v)}</b>` },
          { key: 'standing', label: 'Standing', fmt: badge },
          { key: 'status', label: 'Status', fmt: badge },
        ], { onRow: true, empty: 'No students match these filters' });
        bindRows(body, d.rows, (r) => go(`#/students/${r.student_id}`));
        body.append(pager(state.page, 20, d.rows[0]?.total || 0, (p) => { state.page = p; load(); }));
      };
      if (!card) card = dataCard($('#list'), { title: 'All students', subtitle: 'View <code>v_student_cgpa</code> · total via <code>count(*) OVER ()</code>', chart: false, data, render });
      else card.update(data);
    }
    let t;
    $('#q').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { state.q = e.target.value; state.page = 1; load(); }, 250); });
    $('#dept').addEventListener('change', (e) => { state.dept = e.target.value; state.page = 1; load(); });
    $('#standing').addEventListener('change', (e) => { state.standing = e.target.value; state.page = 1; load(); });
    await load();
  }

  // ======================================================================
  // STUDENT — profile
  // ======================================================================
  async function student(main, id) {
    const d = await api(`/students/${id}`);
    const p = d.profile;
    const pct = Math.min(100, (100 * p.earned_credits) / p.total_credits);
    main.innerHTML = head(esc(p.full_name),
      `${esc(p.student_code)} · ${esc(p.program_name)} · admitted ${esc(p.admitted)}`,
      `<div class="toolbar" style="margin:0"><a class="btn btn-ghost" href="#/students">All students</a>
       <a class="btn" href="#/registration/${p.student_id}">Course registration</a></div>`) + `
      <div class="grid grid-3" style="margin-bottom:16px">
        <div class="card"><div class="card-body profile-head">
          <div><h3>CGPA</h3><div class="big-number" style="margin-top:8px">${gpa(p.cgpa)}</div>
          <div style="margin-top:10px">${badge(p.standing)} ${badge(p.status)}</div></div>
        </div></div>
        <div class="card"><div class="card-body">
          <h3>Credits earned</h3>
          <div style="font-size:22px;font-weight:650;margin:8px 0">${num(p.earned_credits, 1)} <span class="muted" style="font-size:14px">of ${num(p.total_credits)}</span></div>
          <div class="meter"><span style="width:${pct}%"></span></div>
          <p class="muted small" style="margin:8px 0 0">${pct.toFixed(0)}% of the programme completed</p>
        </div></div>
        <div class="card"><div class="card-body">
          <h3>Details</h3>
          <dl class="kv" style="margin-top:10px">
            <dt>Department</dt><dd>${deptDot(p.dept_code)}</dd>
            <dt>Email</dt><dd>${esc(p.email)}</dd>
            <dt>Advisor</dt><dd>${esc(p.advisor || '—')}</dd>
            <dt>Born</dt><dd>${date(p.date_of_birth)}</dd>
          </dl>
        </div></div>
      </div>
      <div class="grid grid-2">
        <section id="s-gpa"></section>
        <section id="s-current"></section>
        <section id="s-transcript" class="span-2"></section>
        <section id="s-invoices" class="span-2"></section>
      </div>`;

    const gpaEl = $('#s-gpa');
    gpaEl.className = 'card';
    gpaEl.innerHTML = `<div class="card-head"><div><h2>GPA by semester</h2><p>Term GPA and cumulative GPA (window function)</p></div>
      <div class="legend"><span><i style="background:#257de0"></i>Term GPA</span><span><i style="background:#f47230"></i>Cumulative</span></div></div><div class="card-body"></div>`;
    if (d.semesters.length) {
      chart($('.card-body', gpaEl), {
        type: 'line',
        data: { labels: d.semesters.map((s) => s.semester), datasets: [
          { label: 'Term GPA', data: d.semesters.map((s) => s.gpa), borderColor: '#257de0', backgroundColor: '#257de0' },
          { label: 'Cumulative', data: d.semesters.map((s) => s.cumulative), borderColor: '#f47230', backgroundColor: '#f47230', borderDash: [5, 4] },
        ] },
        options: { interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: false } },
                   scales: { x: noXGrid, y: { ...yGrid, min: 0, max: 4, ticks: { stepSize: 1 } } } },
      });
    } else $('.card-body', gpaEl).innerHTML = '<div class="empty">No graded semesters yet</div>';

    const cur = $('#s-current');
    cur.className = 'card';
    cur.innerHTML = `<div class="card-head"><div><h2>This semester</h2><p>Current registrations</p></div></div>
      <div class="card-body flush">${table(d.current, [
        { key: 'course_code', label: 'Course', fmt: (v, r) => `<b>${esc(v)}</b> <span class="muted small">${esc(r.course_title)}</span>` },
        { key: 'section_no', label: 'Sec', num: true },
        { key: 'instructor', label: 'Instructor' },
        { key: 'status', label: 'Status', fmt: badge },
      ], { empty: 'Not registered for any course yet', rowClass: (r) => (r.status === 'dropped' ? 'muted-row' : '') })}</div>`;

    // Transcript grouped by semester
    const tr = $('#s-transcript');
    tr.className = 'card';
    const bySem = d.semesters.map((s) => ({ s, rows: d.transcript.filter((t) => t.semester === s.semester) }));
    tr.innerHTML = `<div class="card-head"><div><h2>Transcript</h2>
      <p>Letter grades come from <code>grade_scale</code> by range lookup; for retaken courses only the best attempt counts toward CGPA.</p></div></div>
      <div class="card-body flush"><div class="table-wrap"><table>
      <thead><tr><th>Course</th><th>Title</th><th class="num">Credits</th><th class="num">Marks</th><th>Grade</th><th class="num">Point</th><th></th></tr></thead>
      <tbody>${bySem.map(({ s, rows }) => `
        <tr class="group-row"><td colspan="7">${esc(s.semester)} · GPA ${gpa(s.gpa)} · ${num(s.earned_credits, 1)}/${num(s.attempted_credits, 1)} credits earned</td></tr>
        ${rows.map((r) => `<tr class="${r.counts_for_cgpa ? '' : 'muted-row'}">
          <td><b>${esc(r.course_code)}</b></td><td>${esc(r.course_title)}</td>
          <td class="num">${num(r.credits, 1)}</td><td class="num">${num(r.marks, 2)}</td>
          <td>${grade(r.letter)}</td><td class="num">${num(r.grade_point, 2)}</td>
          <td class="small muted">${r.counts_for_cgpa ? '' : 'superseded by retake'}</td></tr>`).join('')}`).join('') ||
        '<tr><td colspan="7" class="empty">No graded courses yet</td></tr>'}
      </tbody></table></div></div>`;

    const inv = $('#s-invoices');
    inv.className = 'card';
    inv.innerHTML = `<div class="card-head"><div><h2>Invoices</h2><p>Amounts are kept in sync with registrations by a statement-level trigger</p></div></div>
      <div class="card-body flush">${table(d.invoices, [
        { key: 'semester', label: 'Semester' },
        { key: 'amount', label: 'Amount', num: true, fmt: taka },
        { key: 'paid', label: 'Paid', num: true, fmt: taka },
        { key: 'due', label: 'Due', num: true, fmt: taka },
        { key: 'due_date', label: 'Due date', fmt: date },
        { key: 'payment_status', label: 'Status', fmt: badge },
      ], { empty: 'No invoices' })}</div>`;
  }

  // ======================================================================
  // REGISTRATION
  // ======================================================================
  async function registration(main, id) {
    main.innerHTML = head('Course registration',
      'The browser only sends an INSERT. Every rule below is enforced inside PostgreSQL by <code>trg_enrollment_guard</code>.') + `
      <div class="toolbar">
        <input id="code" placeholder="Student ID, e.g. 271-CSE-005" style="width:240px">
        <button class="btn" id="load">Load student</button>
        <span class="muted small">Try: <a href="#" data-code="271-CSE-005">271-CSE-005</a> (new student) ·
          <a href="#" data-code="253-CSE-010">253-CSE-010</a> (3rd year) ·
          <a href="#" data-code="261-EEE-007">261-EEE-007</a></span>
      </div>
      <div class="callout" style="margin-bottom:16px">Rules checked by the trigger:
        student is <b>active</b> · registration is <b>open</b> · not already in another section ·
        course not already <b>passed</b> · all <b>prerequisites</b> passed · a <b>seat</b> is free (row lock: <code>SELECT … FOR UPDATE</code>) ·
        within the <b>credit limit</b>. Ineligible sections still have a button, so you can watch the database say no.</div>
      <div id="reg"></div>`;

    async function loadByCode(code) {
      try {
        const { student_id } = await api(`/students/by-code/${encodeURIComponent(code.trim())}`);
        go(`#/registration/${student_id}`);
      } catch (e) { errorToast(e); }
    }
    $('#load').onclick = () => loadByCode($('#code').value);
    $('#code').addEventListener('keydown', (e) => e.key === 'Enter' && loadByCode(e.target.value));
    main.querySelectorAll('[data-code]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); loadByCode(a.dataset.code); }));
    if (!id) {
      $('#reg').innerHTML = '<div class="card"><div class="empty">Load a student to see the sections open for registration.</div></div>';
      return;
    }

    const render = async () => {
      const [{ profile: p }, { summary: s, offerings }] = await Promise.all([api(`/students/${id}`), api(`/registration/${id}/offerings`)]);
      $('#code').value = p.student_code;
      const mine = offerings.filter((o) => o.enrollment_id);
      const pct = Math.min(100, (100 * s.registered_credits) / s.max_credits);
      const statusOf = (o) => {
        if (o.enrollment_id) return ['Registered', 'good'];
        if (o.already_passed) return ['Already passed', 'plain'];
        if (o.course_taken) return ['Other section taken', 'plain'];
        if (o.missing_prereqs) return ['Needs ' + o.missing_prereqs, 'warn'];
        if (o.seats_left <= 0) return ['Full', 'bad'];
        return ['Eligible', 'info'];
      };
      $('#reg').innerHTML = `
        <div class="grid grid-3" style="margin-bottom:16px">
          <div class="card"><div class="card-body"><h3>Student</h3>
            <div style="font-size:17px;font-weight:650;margin-top:8px"><a href="#/students/${p.student_id}">${esc(p.full_name)}</a></div>
            <div class="muted small">${esc(p.student_code)} · ${deptDot(p.dept_code)} · CGPA ${gpa(p.cgpa)}</div>
            <div style="margin-top:8px">${badge(p.status)} ${badge(p.standing)}</div></div></div>
          <div class="card"><div class="card-body"><h3>${esc(s.semester)} credits</h3>
            <div style="font-size:22px;font-weight:650;margin:8px 0">${num(s.registered_credits, 1)} <span class="muted" style="font-size:14px">of ${num(s.max_credits)} max</span></div>
            <div class="meter"><span style="width:${pct}%"></span></div></div></div>
          <div class="card"><div class="card-body"><h3>Registered courses</h3>
            ${mine.length ? mine.map((o) => `<div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px">
              <span><b>${esc(o.course_code)}</b> <span class="muted small">sec ${o.section_no}</span></span>
              <button class="btn btn-danger btn-sm" data-drop="${o.enrollment_id}">Drop</button></div>`).join('')
              : '<p class="muted" style="margin:8px 0 0">None yet</p>'}</div></div>
        </div>
        <section id="offers"></section>`;

      const offersEl = $('#offers');
      offersEl.className = 'card';
      let lastTerm = null;
      const rows = offerings.map((o) => {
        const [label, kind] = statusOf(o);
        const group = o.suggested_term !== lastTerm ? `<tr class="group-row"><td colspan="7">Term ${o.suggested_term} courses</td></tr>` : '';
        lastTerm = o.suggested_term;
        const ok = kind === 'info';
        const btn = o.enrollment_id ? ''
          : `<button class="btn btn-sm ${ok ? '' : 'btn-ghost'}" data-enroll="${o.section_id}">${ok ? 'Register' : 'Try anyway'}</button>`;
        return `${group}<tr>
          <td><b>${esc(o.course_code)}</b> <span class="muted small">${esc(o.course_title)}</span></td>
          <td class="num">${o.section_no}</td><td>${esc(o.instructor || '—')}</td><td>${esc(o.room || '')}</td>
          <td class="num">${o.seats_left} / ${o.capacity}</td>
          <td><span class="badge ${kind}">${esc(label)}</span></td><td class="num">${btn}</td></tr>`;
      }).join('');
      offersEl.innerHTML = `<div class="card-head"><div><h2>Sections open in ${esc(s.semester)}</h2>
        <p>${deptDot(p.dept_code)} department · seats from <code>v_section_load</code></p></div></div>
        <div class="card-body flush"><div class="table-wrap"><table>
        <thead><tr><th>Course</th><th class="num">Sec</th><th>Instructor</th><th>Room</th><th class="num">Seats left</th><th>Eligibility</th><th></th></tr></thead>
        <tbody>${rows}</tbody></table></div></div>`;

      main.querySelectorAll('[data-enroll]').forEach((b) => b.addEventListener('click', async () => {
        b.disabled = true;
        try {
          const r = await api('/registration/enroll', { method: 'POST', body: { student_id: Number(id), section_id: Number(b.dataset.enroll) } });
          toast('Registered', `Invoice updated by trigger: ${taka(r.invoice?.amount)}`);
          await render();
        } catch (e) { errorToast(e); b.disabled = false; }
      }));
      main.querySelectorAll('[data-drop]').forEach((b) => b.addEventListener('click', async () => {
        b.disabled = true;
        try {
          await api(`/registration/drop/${b.dataset.drop}`, { method: 'POST' });
          toast('Course dropped', 'Seat released and invoice recalculated');
          await render();
        } catch (e) { errorToast(e); b.disabled = false; }
      }));
    };
    await render();
  }

  // ======================================================================
  // COURSES — catalogue
  // ======================================================================
  async function courses(main) {
    main.innerHTML = head('Courses', 'Course catalogue with results from <code>mv_course_stats</code>. Open a course to see its prerequisite chain.') +
      `<div class="toolbar" id="filter">${deptChips('')}</div><div id="cat"></div>`;
    const load = async (dept) => {
      const list = await api('/courses' + (dept ? `?dept=${dept}` : ''));
      $('#cat').innerHTML = DEPT_ORDER.filter((dc) => list.some((c) => c.dept_code === dc)).map((dc) => `
        <h3 style="margin:18px 0 10px">${deptDot(dc)}</h3>
        <div class="course-grid">${list.filter((c) => c.dept_code === dc).map((c) => `
          <a class="card node" href="#/courses/${c.course_id}" style="color:inherit;text-decoration:none">
            <b>${esc(c.code)} · ${esc(c.title)}</b>
            <span>Term ${c.suggested_term} · ${num(c.credits, 1)} cr · ${c.prereq_count} prerequisite${c.prereq_count === 1 ? '' : 's'}</span><br>
            <span>${c.results ? `avg ${num(c.avg_marks, 1)} · fail ${num(c.fail_rate, 1)}%` : 'no results yet'}</span>
          </a>`).join('')}</div>`).join('');
    };
    $('#filter').querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => {
      $('#filter').querySelectorAll('.chip').forEach((x) => x.setAttribute('aria-pressed', x === b));
      load(b.dataset.v);
    }));
    await load('');
  }

  // ======================================================================
  // COURSE — prerequisite graph (recursive CTEs both directions)
  // ======================================================================
  async function course(main, id) {
    const { course: c, requires, unlocks } = await api(`/courses/${id}/graph`);
    main.innerHTML = head(`${esc(c.code)} · ${esc(c.title)}`, `${esc(c.department)} · term ${c.suggested_term} · ${num(c.credits, 1)} credits`,
      '<a class="btn btn-ghost" href="#/courses">All courses</a>') + `
      <div class="kpis" style="grid-template-columns:repeat(5,minmax(0,1fr))">
        ${[['Results', num(c.results)], ['Average marks', num(c.avg_marks, 1)], ['Median marks', num(c.median_marks, 1)],
           ['Fail rate', c.fail_rate == null ? '—' : num(c.fail_rate, 1) + '%'], ['A+ rate', c.a_plus_rate == null ? '—' : num(c.a_plus_rate, 1) + '%']]
          .map(([l, v]) => `<div class="kpi"><div class="label">${l}</div><div class="value">${v}</div></div>`).join('')}
      </div>
      <section id="graph"></section>`;

    const maxReq = Math.max(0, ...requires.rows.map((r) => r.depth));
    const maxUn = Math.max(0, ...unlocks.rows.map((r) => r.depth));
    const node = (r) => `<a class="node" href="#/courses/${r.course_id}" style="color:inherit;text-decoration:none"><b>${esc(r.code)}</b><span>${esc(r.title)}</span></a>`;
    const col = (title, items) => `<div class="chain-col"><h3>${title}</h3>${items.join('') || '<span class="muted small">—</span>'}</div>`;
    const cols = [];
    for (let d = maxReq; d >= 1; d--) cols.push(col(d === 1 ? 'Direct prerequisite' : `Prerequisite · level ${d}`, requires.rows.filter((r) => r.depth === d).map(node)));
    cols.push(col('This course', [`<div class="node self"><b>${esc(c.code)}</b><span>${esc(c.title)}</span></div>`]));
    for (let d = 1; d <= maxUn; d++) cols.push(col(d === 1 ? 'Unlocks directly' : `Unlocks · level ${d}`, unlocks.rows.filter((r) => r.depth === d).map(node)));

    dataCard($('#graph'), {
      title: 'Prerequisite chain',
      subtitle: 'Left: everything required before this course (<code>fn_prerequisite_chain</code>). Right: everything it unlocks. Both are <code>WITH RECURSIVE</code> queries.',
      data: {
        sql: '-- What this course requires\n' + requires.sql + '\n\n-- What this course unlocks\n' + unlocks.sql,
        rows: [...requires.rows.map((r) => ({ direction: 'requires', code: r.code, title: r.title, depth: r.depth, path: r.path })),
               ...unlocks.rows.map((r) => ({ direction: 'unlocks', code: r.code, title: r.title, depth: r.depth, path: '' }))],
      },
      render(body) {
        body.innerHTML = `<div class="chain">${cols.join('<span class="arrow" aria-hidden="true">→</span>')}</div>
          ${requires.rows.length ? `<p class="muted small" style="margin:8px 0 0">Longest path: <code>${esc(requires.rows.filter((r) => r.depth === maxReq)[0].path)}</code></p>` : ''}`;
      },
    });
  }

  // ======================================================================
  // FINANCE
  // ======================================================================
  async function finance(main) {
    const state = { status: '', semester: '', q: '', page: 1 };
    const [summary, semesters] = await Promise.all([api('/finance/summary'), api('/semesters')]);
    const total = summary.rows.find((r) => r.semester === 'All semesters');
    main.innerHTML = head('Finance', 'Invoices are generated and updated by triggers; over-payments are rejected by the database.') + `
      <div class="kpis" style="grid-template-columns:repeat(4,minmax(0,1fr))">
        <div class="kpi"><div class="label">Billed</div><div class="value">${takaShort(total.billed)}</div></div>
        <div class="kpi"><div class="label">Collected</div><div class="value">${takaShort(total.collected)}</div><div class="sub">${total.collection_rate}% collection rate</div></div>
        <div class="kpi"><div class="label">Outstanding</div><div class="value">${takaShort(total.outstanding)}</div></div>
        <div class="kpi"><div class="label">Overdue invoices</div><div class="value">${num(total.overdue)}</div></div>
      </div>
      <div class="grid" style="margin-bottom:16px"><section id="f-sum"></section></div>
      <div class="toolbar">
        <input id="fq" type="search" placeholder="Student name or ID" style="width:220px">
        <select id="fsem"><option value="">All semesters</option>${semesters.map((s) => `<option value="${s.semester_id}">${esc(s.name)}</option>`).join('')}</select>
        ${chips([['', 'All'], ['Unpaid', 'Unpaid'], ['Partial', 'Partial'], ['Overdue', 'Overdue'], ['Paid', 'Paid']], '')}
      </div>
      <div id="payform"></div>
      <section id="f-inv"></section>`;

    dataCard($('#f-sum'), {
      title: 'Billed vs collected per semester',
      subtitle: '<code>GROUP BY GROUPING SETS</code> adds the all-semester total row (see Table)',
      data: summary,
      render(body, d) {
        const rows = d.rows.filter((r) => r.semester !== 'All semesters');
        chart(body, {
          type: 'bar',
          data: { labels: rows.map((r) => r.semester), datasets: [
            { label: 'Billed', data: rows.map((r) => r.billed), backgroundColor: '#257de0', maxBarThickness: 28 },
            { label: 'Collected', data: rows.map((r) => r.collected), backgroundColor: '#f47230', maxBarThickness: 28 },
          ] },
          options: { plugins: { legend: { position: 'top', align: 'end' }, tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${taka(c.parsed.y)}` } } },
                     scales: { x: noXGrid, y: { ...yGrid, beginAtZero: true, ticks: { callback: (v) => takaShort(v) } } } },
        });
      },
    });

    let card;
    async function load() {
      const qs = new URLSearchParams({ page: state.page, size: 15, q: state.q });
      if (state.status) qs.set('status', state.status);
      if (state.semester) qs.set('semester', state.semester);
      const data = await api('/finance/invoices?' + qs);
      const render = (body, d) => {
        body.innerHTML = table(d.rows, [
          { key: 'invoice_id', label: 'Invoice', num: true },
          { key: 'full_name', label: 'Student', fmt: (v, r) => `<a href="#/students/${r.student_id}">${esc(v)}</a> <span class="muted small">${esc(r.student_code)}</span>` },
          { key: 'semester', label: 'Semester' },
          { key: 'amount', label: 'Amount', num: true, fmt: taka },
          { key: 'paid', label: 'Paid', num: true, fmt: taka },
          { key: 'due', label: 'Due', num: true, fmt: (v) => `<b>${taka(v)}</b>` },
          { key: 'payment_status', label: 'Status', fmt: badge },
          { key: 'invoice_id', label: '', fmt: (v, r) => (r.due > 0 ? `<button class="btn btn-ghost btn-sm" data-pay="${v}">Record payment</button>` : '') },
        ], { empty: 'No invoices match' });
        body.querySelectorAll('[data-pay]').forEach((b) => b.addEventListener('click', () =>
          payForm(d.rows.find((r) => r.invoice_id === Number(b.dataset.pay)))));
        body.append(pager(state.page, 15, d.rows[0]?.total || 0, (p) => { state.page = p; load(); }));
      };
      if (!card) card = dataCard($('#f-inv'), { title: 'Invoices', subtitle: 'View <code>v_invoice_status</code>', chart: false, data, render });
      else card.update(data);
    }

    function payForm(inv) {
      const el = $('#payform');
      el.innerHTML = `<div class="card" style="margin-bottom:16px"><div class="card-head"><div>
          <h2>Record payment · invoice #${inv.invoice_id}</h2>
          <p>${esc(inv.full_name)} · ${esc(inv.semester)} · outstanding ${taka(inv.due)}</p></div></div>
        <div class="inline-form" style="border-radius:0 0 10px 10px">
          <label>Amount <input id="pa" type="number" min="1" step="0.01" value="${inv.due}"></label>
          <select id="pm">${['bKash', 'Nagad', 'Rocket', 'Bank', 'Cash'].map((m) => `<option>${m}</option>`).join('')}</select>
          <input id="pr" placeholder="Transaction ref (optional)" style="width:200px">
          <button class="btn" id="psave">Save payment</button>
          <button class="btn btn-ghost" id="pcancel">Cancel</button>
          <span class="muted small">Tip: enter more than the due amount to see <code>trg_payment_guard</code> reject it.</span>
        </div></div>`;
      $('#pcancel').onclick = () => { el.innerHTML = ''; };
      $('#psave').onclick = async () => {
        try {
          const r = await api('/finance/payments', { method: 'POST', body: { invoice_id: inv.invoice_id, amount: Number($('#pa').value), method: $('#pm').value, txn_ref: $('#pr').value } });
          toast('Payment saved', `${taka(r.amount)} via ${esc(r.method)} · logged in audit trail`);
          el.innerHTML = '';
          await load();
        } catch (e) { errorToast(e); }
      };
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    let t;
    $('#fq').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { state.q = e.target.value; state.page = 1; load(); }, 250); });
    $('#fsem').addEventListener('change', (e) => { state.semester = e.target.value; state.page = 1; load(); });
    main.querySelectorAll('.toolbar .chip').forEach((b) => b.addEventListener('click', () => {
      main.querySelectorAll('.toolbar .chip').forEach((x) => x.setAttribute('aria-pressed', x === b));
      state.status = b.dataset.v; state.page = 1; load();
    }));
    await load();
  }

  // ======================================================================
  // AUDIT LOG
  // ======================================================================
  async function audit(main) {
    const data = await api('/audit?limit=100');
    main.innerHTML = head('Audit log', 'Every insert, update and delete on enrollments, payments and students is captured by one generic trigger as JSONB.') +
      '<section id="a-list"></section>';
    const changes = (r) => {
      if (r.operation === 'U') {
        const keys = Object.keys(r.new_data).filter((k) => JSON.stringify(r.new_data[k]) !== JSON.stringify(r.old_data[k]));
        return keys.map((k) => `<code>${esc(k)}</code>: ${esc(r.old_data[k] ?? 'null')} → <b>${esc(r.new_data[k] ?? 'null')}</b>`).join('<br>');
      }
      const row = r.new_data || r.old_data;
      return Object.entries(row).filter(([k]) => !/_at$/.test(k)).slice(0, 5)
        .map(([k, v]) => `<code>${esc(k)}</code>=${esc(v ?? 'null')}`).join(' · ');
    };
    dataCard($('#a-list'), {
      title: 'Latest changes', subtitle: 'Table <code>audit_log</code> · GIN index on <code>new_data</code>', chart: false, data,
      render(body, d) {
        body.innerHTML = table(d.rows, [
          { key: 'changed_at', label: 'When', fmt: dateTime },
          { key: 'operation', label: 'Operation', fmt: badge },
          { key: 'table_name', label: 'Table', fmt: (v) => `<code>${esc(v)}</code>` },
          { key: 'row_id', label: 'Row', num: true },
          { key: 'new_data', label: 'Change', fmt: (v, r) => changes(r) },
          { key: 'changed_by', label: 'By' },
        ], { empty: 'Nothing yet. Register a course, drop one or record a payment, then come back here.' });
      },
    });
  }

  return { dashboard, students, student, registration, courses, course, finance, audit };
})();
