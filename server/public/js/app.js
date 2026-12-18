/* Tiny hash router: #/students/42 -> Views.student(main, '42') */
(() => {
  const main = document.getElementById('app');
  const routes = [
    [/^#?\/?$/, 'dashboard', Views.dashboard],
    [/^#\/students\/?$/, 'students', Views.students],
    [/^#\/students\/(\d+)$/, 'students', Views.student],
    [/^#\/registration\/?$/, 'registration', Views.registration],
    [/^#\/registration\/(\d+)$/, 'registration', Views.registration],
    [/^#\/courses\/?$/, 'courses', Views.courses],
    [/^#\/courses\/(\d+)$/, 'courses', Views.course],
    [/^#\/finance\/?$/, 'finance', Views.finance],
    [/^#\/audit\/?$/, 'audit', Views.audit],
  ];

  async function route() {
    const hash = location.hash || '#/';
    const match = routes.find(([re]) => re.test(hash));
    UI.destroyCharts();
    if (!match) { main.innerHTML = '<div class="empty">Page not found. <a href="#/">Go to the dashboard</a></div>'; return; }
    const [re, nav, view] = match;
    document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === nav));
    main.innerHTML = '<div class="skeleton">Loading…</div>';
    try {
      await view(main, ...hash.match(re).slice(1));
      window.scrollTo(0, 0);
    } catch (err) {
      main.innerHTML = `<div class="card"><div class="empty"><b>${UI.esc(err.message)}</b><br>
        Is PostgreSQL running and was <code>npm run db:setup</code> executed?</div></div>`;
      console.error(err);
    }
  }

  window.addEventListener('hashchange', route);
  route();

  UI.api('/semesters').then((s) => {
    const open = s.find((x) => x.registration_open);
    document.getElementById('semester-pill').textContent = open ? `Registration open · ${open.name}` : 'Registration closed';
  }).catch(() => {});

  // In embedded (demo) mode the database is rebuilt on every start: say so
  UI.api('/health').then((h) => {
    if (h.mode !== 'embedded') return;
    const note = document.createElement('p');
    note.className = 'muted small';
    note.style.margin = '0';
    note.textContent = 'Live demo: data resets when the server restarts. Feel free to try anything.';
    document.querySelector('.sidebar-foot').prepend(note);
  }).catch(() => {});

  document.getElementById('refresh-mv').addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      const r = await UI.api('/admin/refresh-analytics', { method: 'POST' });
      UI.toast('Analytics refreshed', `REFRESH MATERIALIZED VIEW CONCURRENTLY · ${r.ms} ms`);
      if (!location.hash || location.hash === '#/') route();
    } catch (err) { UI.errorToast(err); }
    e.target.disabled = false;
  });
})();
