/* Shared helpers: API calls, formatting, tables, charts, toasts. No framework. */
const UI = (() => {
  // ---------- API ----------
  async function api(path, opts = {}) {
    const res = await fetch('/api' + path, {
      headers: { 'Content-Type': 'application/json' },
      ...opts,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || res.statusText);
      err.code = data.code;
      throw err;
    }
    return data;
  }

  // ---------- formatting ----------
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('en-IN');
  const num = (v, d = 0) => (v == null ? '—' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const taka = (v) => (v == null ? '—' : '৳' + nf.format(Math.round(v)));
  const takaShort = (v) => {
    if (v == null) return '—';
    if (Math.abs(v) >= 1e7) return '৳' + (v / 1e7).toFixed(2) + ' Cr';
    if (Math.abs(v) >= 1e5) return '৳' + (v / 1e5).toFixed(1) + ' L';
    return taka(v);
  };
  const gpa = (v) => (v == null ? '—' : Number(v).toFixed(2));
  const date = (v) => (v ? new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
  const dateTime = (v) => (v ? new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

  // Departments keep one color everywhere (fixed categorical order)
  const DEPT_ORDER = ['CSE', 'EEE', 'BBA', 'ENG'];
  const DEPT_COLOR = { CSE: '#257de0', EEE: '#f47230', BBA: '#00b894', ENG: '#f2a600' };
  const deptDot = (code) => `<span style="white-space:nowrap"><span class="dept-dot" style="background:${DEPT_COLOR[code] || '#999'}"></span>${esc(code)}</span>`;

  // Status badges always carry a text label, never color alone
  function badge(text) {
    const kind = {
      Paid: 'good', 'Good Standing': 'good', "Dean's List": 'info', active: 'good', enrolled: 'info', completed: 'good',
      Partial: 'warn', Unpaid: 'warn', Probation: 'bad', Overdue: 'bad', dropped: 'bad', New: 'plain', 'No charge': 'plain',
      I: 'good', U: 'info', D: 'bad',
    }[text] || 'plain';
    const label = { I: 'INSERT', U: 'UPDATE', D: 'DELETE' }[text] || text;
    return `<span class="badge ${kind}">${esc(label)}</span>`;
  }
  const grade = (letter) => `<span class="grade ${letter === 'F' ? 'F' : ''}">${esc(letter)}</span>`;

  // ---------- SQL highlighting ----------
  const KW = /\b(SELECT|FROM|WHERE|JOIN|LEFT|CROSS|LATERAL|ON|AND|OR|NOT|IN|EXISTS|GROUP|BY|ORDER|LIMIT|OFFSET|AS|WITH|RECURSIVE|UNION|ALL|OVER|PARTITION|WINDOW|ROWS|BETWEEN|UNBOUNDED|PRECEDING|FOLLOWING|CURRENT|ROW|FILTER|DISTINCT|CASE|WHEN|THEN|ELSE|END|IS|NULL|NULLS|LAST|DESC|ASC|INSERT|INTO|VALUES|RETURNING|UPDATE|SET|GROUPING|SETS|LIKE|ILIKE|WITHIN|USING|CALL)\b/g;
  const FN = /\b(count|sum|avg|round|coalesce|nullif|dense_rank|rank|row_number|lag|lead|ntile|percent_rank|string_agg|date_trunc|to_char|percentile_cont|first_value|last_value|lower|fn_[a-z_]+)\b(?=\()/g;
  function highlight(sql) {
    return esc(sql)
      .replace(/(--[^\n]*)/g, '\u0001$1\u0002')
      .replace(/(&#39;.*?&#39;)/g, '<span class="str">$1</span>')
      .replace(KW, '<span class="kw">$1</span>')
      .replace(FN, '<span class="fn">$1</span>')
      .replace(/\u0001([^\u0002]*)\u0002/g, (m, c) => `<span class="cm">${c.replace(/<[^>]+>/g, '')}</span>`);
  }

  // ---------- tables ----------
  // cols: [{ key, label, num?, fmt?(value,row) }]
  function table(rows, cols, { onRow, rowClass, empty = 'No rows' } = {}) {
    if (!rows.length) return `<div class="empty">${esc(empty)}</div>`;
    const head = cols.map((c) => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('');
    const body = rows.map((r, i) => {
      const cls = [onRow ? 'clickable' : '', rowClass ? rowClass(r) : ''].join(' ');
      const tds = cols.map((c) => {
        const v = r[c.key];
        const out = c.fmt ? c.fmt(v, r) : esc(v ?? '—');
        return `<td class="${c.num ? 'num' : ''}">${out}</td>`;
      }).join('');
      return `<tr class="${cls}" data-i="${i}">${tds}</tr>`;
    }).join('');
    return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  }
  function bindRows(container, rows, onRow) {
    container.querySelectorAll('tbody tr[data-i]').forEach((tr) =>
      tr.addEventListener('click', () => onRow(rows[Number(tr.dataset.i)])));
  }
  // Generic table straight from rows (used for the "Table" view of every chart)
  function autoTable(rows) {
    if (!rows.length) return '<div class="empty">No rows</div>';
    const cols = Object.keys(rows[0]).map((k) => ({
      key: k, label: k, num: typeof rows[0][k] === 'number',
      fmt: (v) => (typeof v === 'number' ? num(v, Number.isInteger(v) ? 0 : 2) : esc(v ?? '—')),
    }));
    return table(rows, cols);
  }

  // ---------- data card with Chart / Table / SQL switch ----------
  // render(body, data) draws the default view; data = { sql, rows }
  function dataCard(el, { title, subtitle, data, render, chart = true, controls = '' }) {
    const modes = chart ? ['Chart', 'Table', 'SQL'] : ['Table', 'SQL'];
    el.classList.add('card');
    el.innerHTML = `
      <div class="card-head">
        <div><h2>${esc(title)}</h2>${subtitle ? `<p>${subtitle}</p>` : ''}</div>
        <div class="toolbar" style="margin:0">${controls}
          <div class="seg" role="group" aria-label="View">${modes.map((m, i) =>
            `<button type="button" data-mode="${m}" aria-pressed="${i === 0}">${m}</button>`).join('')}</div>
        </div>
      </div>
      <div class="card-body"></div>`;
    const body = el.querySelector('.card-body');
    const show = (mode) => {
      el.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === mode));
      body.classList.toggle('flush', mode === 'Table' && !chart);
      if (mode === 'SQL') body.innerHTML = `<pre class="sql">${highlight(data.sql)}</pre>`;
      else if (mode === 'Table' && chart) body.innerHTML = autoTable(data.rows);
      else render(body, data);
    };
    el.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => show(b.dataset.mode)));
    show(modes[0]);
    return { update(newData) { data = newData; show(modes[0]); } };
  }

  // ---------- charts ----------
  const charts = new Set();
  function destroyCharts() { charts.forEach((c) => c.destroy()); charts.clear(); }
  function chart(container, config, tall = false) {
    container.innerHTML = `<div class="chart-box ${tall ? 'tall' : ''}"><canvas></canvas></div>`;
    const c = new Chart(container.querySelector('canvas'), config);
    charts.add(c);
    return c;
  }
  if (window.Chart) {
    Chart.defaults.font.family = getComputedStyle(document.documentElement).getPropertyValue('--font');
    Chart.defaults.font.size = 12;
    Chart.defaults.color = '#6b7280';
    Chart.defaults.borderColor = '#eef0f3';
    Chart.defaults.plugins.legend.labels.usePointStyle = true;
    Chart.defaults.plugins.legend.labels.boxHeight = 7;
    Chart.defaults.plugins.tooltip.backgroundColor = '#111827';
    Chart.defaults.plugins.tooltip.padding = 10;
    Chart.defaults.plugins.tooltip.cornerRadius = 6;
    Chart.defaults.elements.line.borderWidth = 2;
    Chart.defaults.elements.point.radius = 3;
    Chart.defaults.elements.point.hoverRadius = 6;
    Chart.defaults.elements.point.hitRadius = 12;
    Chart.defaults.elements.bar.borderRadius = 4;
    Chart.defaults.maintainAspectRatio = false;
  }
  const noXGrid = { grid: { display: false }, border: { display: false } };
  const yGrid = { border: { display: false }, grid: { color: '#eef0f3' } };

  // ---------- toast ----------
  function toast(title, detail = '', error = false) {
    const t = document.createElement('div');
    t.className = 'toast' + (error ? ' error' : '');
    t.innerHTML = `<b>${esc(title)}</b>${detail}`;
    document.getElementById('toasts').append(t);
    setTimeout(() => t.remove(), error ? 6500 : 3500);
  }
  function errorToast(err) {
    toast(err.message, err.code ? `<code>${esc(err.code)} — rejected by PostgreSQL</code>` : '', true);
  }

  function pager(page, size, total, onPage) {
    const pages = Math.max(1, Math.ceil(total / size));
    const div = document.createElement('div');
    div.className = 'pager';
    div.innerHTML = `<span>${num(total)} rows · page ${page} of ${pages}</span>
      <span class="btns"><button class="btn btn-ghost btn-sm" ${page <= 1 ? 'disabled' : ''}>Previous</button>
      <button class="btn btn-ghost btn-sm" ${page >= pages ? 'disabled' : ''}>Next</button></span>`;
    const [prev, next] = div.querySelectorAll('button');
    prev.onclick = () => onPage(page - 1);
    next.onclick = () => onPage(page + 1);
    return div;
  }

  return { api, esc, num, taka, takaShort, gpa, date, dateTime, DEPT_ORDER, DEPT_COLOR, deptDot, badge, grade,
           highlight, table, bindRows, autoTable, dataCard, chart, destroyCharts, noXGrid, yGrid, toast, errorToast, pager };
})();
