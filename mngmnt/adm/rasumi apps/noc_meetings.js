/* noc_meetings.js: Admin Console > Meetings (28/12/2026, owner). Monitor and manage the Rasumi Apps "Meetings" app:
   every staff member's meetings, transcripts, AI draft minutes (Claude), action items, who has the app, audit trail.
   Read-only except Delete / Restore (soft delete). Restricted (BOD) meetings stay on the PC that recorded them and are
   never in the cloud, so they are not listed. Data: admin_mt(action, data) - Super Admin only (checked in the database).
   Adds its routes without touching app.js routing (same as noc_activity.js / noc_cloudshare.js). */
(function () {
  'use strict';
  var ROUTES = { 'r-mt-overview': 'Meetings · Overview', 'r-mt-list': 'Meetings · All meetings', 'r-mt-items': 'Meetings · Action items',
    'r-mt-users': 'Meetings · Staff with access', 'r-mt-audit': 'Meetings · Audit log' };
  var st = { route: null, ov: null, audit: null, err: null, q: '', f: 'all', open: null, detail: null };
  var CLS = { public: ['Public', 'ok'], internal: ['Internal', 'info'], confidential: ['Confidential', 'warn'] };
  var STAT = { recording: ['Recording', 'err'], recorded: ['Needs transcript', 'muted'], transcribed: ['Ready for minutes', 'info'], review: ['Needs review', 'warn'], approved: ['Approved', 'ok'] };
  var CHK = { verified: ['Verified', 'ok'], needs_review: ['Needs review', 'warn'], rejected: ['Rejected', 'err'] };
  var ACT = { create: 'Started recording', finish: 'Stopped recording', transcript: 'Added transcript', ai: 'Draft minutes (AI)', item: 'Reviewed item', approve: 'Approved minutes', delete: 'Deleted', restore: 'Restored' };

  var CSS = '' +
    '.mt-seg{padding:6px 0;border-bottom:1px solid rgba(255,255,255,.06);font-size:12.5px;line-height:1.45}.mt-seg.off{opacity:.45}' +
    '.mt-ts{font-family:Consolas,monospace;font-size:11px;color:#8b98ab;margin-right:6px}' +
    '.mt-two{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:14px}' +
    '.mt-box{border:1px solid rgba(255,255,255,.08);border-radius:10px;padding:12px 14px;background:rgba(255,255,255,.02);max-height:58vh;overflow-y:auto}' +
    '.mt-box h4{margin:0 0 6px;font-size:13px;font-weight:700;color:var(--rc-text,#e2e8f0)}' +
    '.mt-h{font-size:10.5px;font-weight:800;letter-spacing:.06em;color:#8b98ab;margin:10px 0 2px;text-transform:uppercase}' +
    '.mt-li{padding:6px 0;border-bottom:1px solid rgba(255,255,255,.06);font-size:12.5px}.mt-ev{font-size:11px;color:#8b98ab;font-style:italic;margin-top:2px}' +
    '.mt-sub{font-size:11px;color:#8b98ab}.mt-click{cursor:pointer}.mt-click:hover td{background:rgba(255,255,255,.03)}.mt-del td{opacity:.5}' +
    '.mt-kpi-ic{position:absolute;right:12px;top:12px;width:30px;height:30px;object-fit:contain;opacity:.95}' +
    '@media(max-width:1100px){.mt-two{grid-template-columns:1fr}}';
  function addCss() { if (document.getElementById('mt-css')) return; var s = document.createElement('style'); s.id = 'mt-css'; s.textContent = CSS; document.head.appendChild(s); }
  function esc(v) { return window.rEsc ? window.rEsc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function view() { return document.getElementById('r-view-area'); }
  function sb() { return window.rSupa && window.rSupa(); }
  function badge(a) { return a ? '<span class="r-badge r-badge-' + a[1] + '">' + esc(a[0]) + '</span>' : ''; }
  function dt(ts) { if (!ts) return '—'; var d = new Date(ts); return d.toLocaleDateString('en-GB') + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
  function ago(t) { if (!t) return 'Never'; var s = (Date.now() - new Date(t).getTime()) / 1000; if (s < 90) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' days ago'; }
  function len(s) { s = +s || 0; if (!s) return '—'; var h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? h + 'h ' + m + 'm' : m + 'm'; }
  function clock(s) { if (s == null) return ''; s = Math.floor(s); return [s / 3600, (s % 3600) / 60, s % 60].map(function (v) { return String(Math.floor(v)).padStart(2, '0'); }).join(':'); }
  function today() { return new Date().toISOString().slice(0, 10); }
  function q() { var a = [].slice.call(arguments).join(' ').toLowerCase(); return !st.q || a.indexOf(st.q.toLowerCase()) >= 0; }
  function ask(msg) { return window.rConfirm ? window.rConfirm(msg) : Promise.resolve(confirm(msg)); }
  function ic(p) { return '<img src="assets/icons/' + p + '.webp" alt="" style="width:22px;height:22px;vertical-align:-5px;margin-right:6px" onerror="this.remove()">'; }
  function panel(title, icon, sub, right) {
    return '<div class="r-panel"><div class="r-panel-hdr"><h3>' + ic(icon) + esc(title) + (sub ? ' <span style="font-weight:500;color:var(--rc-text-dim);font-size:12px">· ' + esc(sub) + '</span>' : '') + '</h3>' +
      (right ? '<div class="r-filter-bar">' + right + '</div>' : '') + '</div>';
  }
  function kpi(cls, val, lbl, sub, icon, go) {
    return '<div class="r-kpi ' + cls + (go ? ' mt-click' : '') + '"' + (go ? ' data-mtgo="' + go + '"' : '') + ' style="position:relative"><div class="r-kpi-val">' + val + '</div><div class="r-kpi-lbl">' + esc(lbl) +
      '</div><div class="mt-sub" style="margin-top:2px">' + esc(sub) + '</div><img class="mt-kpi-ic" src="assets/icons/' + icon + '.webp" alt="" onerror="this.remove()"></div>';
  }
  /* line icons for the neon cards (same style as the Dashboard neon cards in app.js) */
  var IC = {
    cal: '<rect x="3.5" y="5" width="17" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="2.1"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>',
    clip: '<rect x="5" y="4.5" width="14" height="16.5" rx="2" fill="none" stroke="currentColor" stroke-width="2.1"/><path d="M9 3.5h6v3H9z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.5 13.5l2.4 2.4 4.6-4.8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
    check: '<circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M7.8 12.3l2.8 2.8 5.6-5.8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
    users: '<circle cx="9" cy="8.5" r="3.2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 19.5c.6-3.4 3-5.2 6-5.2s5.4 1.8 6 5.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="16.8" cy="9.4" r="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M17 14.4c2.2.3 3.6 1.8 4 4.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    ai: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" fill="currentColor"/><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" fill="currentColor"/>'
  };
  function neon(n, val, lbl, sub, icon, go) {
    if (typeof window.rNeonCard === 'function') return window.rNeonCard(n, val, lbl, esc(sub), icon, ' data-mtgo="' + go + '"', 'mt' + n);
    return kpi('info', val, lbl, sub, 'admin_monitor/logs', go);   // older app.js still cached: plain card
  }
  function search(ph) { return '<input class="r-filter-input" id="mt-q" placeholder="' + esc(ph) + '" value="' + esc(st.q) + '">'; }

  function call(action, data) {
    var c = sb(); if (!c) return Promise.reject(new Error('Not connected'));
    return c.rpc('admin_mt', { p_action: action, p_data: data || {} }).then(function (r) {
      if (r.error) throw new Error(String(r.error.message || r.error).replace(/^.*?:\s/, '')); return r.data;
    });
  }
  function loadOv(force) {
    if (st.ov && !force) return Promise.resolve(st.ov);
    return call('OVERVIEW').then(function (d) { st.ov = d; st.err = null; return d; }, function (e) { st.err = e.message; return null; });
  }

  /* ───────── tables ───────── */
  function meetTable(list, compact) {
    if (!list.length) return '<div class="r-empty">No meetings yet. Staff with the Meetings app record them in Rasumi Apps.</div>';
    return '<div class="r-table-wrap"><table class="r-table"><thead><tr><th style="width:120px">Date</th><th>Meeting</th>' + (compact ? '' : '<th>By</th>') +
      '<th>Class</th>' + (compact ? '' : '<th>Length</th>') + '<th>Status</th><th>Items</th></tr></thead><tbody>' +
      list.map(function (m) {
        return '<tr class="mt-click' + (m.deleted_at ? ' mt-del' : '') + '" data-mtm="' + m.id + '"><td class="r-font-mono" style="font-size:11px">' + esc(dt(m.started_at)) + '</td>' +
          '<td><b>' + esc(m.title) + '</b>' + (m.chair ? '<div class="mt-sub">Chair: ' + esc(m.chair) + '</div>' : '') + '</td>' +
          (compact ? '' : '<td>' + esc(m.by_name || m.created_by) + '<div class="r-font-mono" style="font-size:10px;color:#64748b">' + esc(m.host || '') + '</div></td>') +
          '<td>' + badge(CLS[m.classification]) + '</td>' + (compact ? '' : '<td class="r-font-mono" style="font-size:11px">' + len(m.duration_s) + '</td>') +
          '<td>' + (m.deleted_at ? badge(['Deleted', 'muted']) : badge(STAT[m.status])) + '</td><td>' + (m.items || 0) + (m.open_actions ? ' <span class="mt-sub">· ' + m.open_actions + ' open</span>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function itemTable(list, compact) {
    if (!list.length) return '<div class="r-empty">No open action items.</div>';
    var t = today();
    return '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>Task</th><th>PIC</th><th>Deadline</th>' + (compact ? '' : '<th>Meeting</th><th>Recorded by</th>') + '</tr></thead><tbody>' +
      list.map(function (i) {
        var dl = !i.deadline ? badge(['Not specified', 'muted']) : badge([i.deadline, i.deadline_date && i.deadline_date < t ? 'err' : 'warn']);
        return '<tr class="mt-click" data-mtm="' + i.meeting_id + '"><td>' + esc(i.text) + '</td><td>' + (i.pic ? esc(i.pic) : '<span class="mt-sub">Not specified</span>') + '</td><td>' + dl + '</td>' +
          (compact ? '' : '<td>' + esc(i.meeting) + '</td><td>' + esc(i.by) + '</td>') + '</tr>';
      }).join('') + '</tbody></table></div>';
  }

  /* ───────── pages ───────── */
  function vOverview() {
    var o = st.ov, k = o.kpi || {}, it = o.items || {}, ai = o.ai || {}, users = o.users || [];
    var active = users.filter(function (u) { return u.meetings > 0; }).length, done = it.done || 0, all = done + (it.open || 0);
    var h = panel('Meetings', 'apps/meetings', 'recorded in Rasumi Apps, Claude draft minutes', '<button class="r-btn-sm" data-mtref="1">Refresh</button>');
    var pc = all ? Math.round(100 * done / all) : 0;
    h += '<div class="r-metric-row r-neon-row" style="grid-template-columns:repeat(5,minmax(0,1fr))">' +
      neon(3, k.month || 0, 'MEETINGS THIS MONTH', len(k.month_seconds) === '—' ? 'Nothing recorded' : len(k.month_seconds) + ' recorded', IC.cal, 'r-mt-list') +
      neon(4, k.review || 0, 'NEEDS REVIEW', (k.no_transcript || 0) + ' without a transcript', IC.clip, 'r-mt-list') +
      neon(1, all ? pc + '%' : 0, 'ACTION ITEMS DONE', done + ' of ' + all + ' · ' + (it.overdue || 0) + ' overdue', IC.check, 'r-mt-items') +
      neon(6, users.length, 'STAFF WITH ACCESS', active + ' have recorded', IC.users, 'r-mt-users') +
      neon(5, ai.runs || 0, 'AI MINUTES THIS MONTH', Math.round(((ai.in || 0) + (ai.out || 0)) / 1000) + 'K tokens', IC.ai, 'r-mt-audit') + '</div>';
    h += '<div class="mt-two"><div><div class="mt-h">Latest meetings</div>' + meetTable((o.meetings || []).filter(function (m) { return !m.deleted_at; }).slice(0, 8), true) + '</div>' +
      '<div><div class="mt-h">Open action items</div>' + itemTable((o.open_items || []).slice(0, 8), true) + '</div></div></div>';
    return h;
  }
  function vList() {
    if (st.open) return vDetail();
    var f = st.f, list = (st.ov.meetings || []).filter(function (m) {
      if (f === 'deleted' ? !m.deleted_at : m.deleted_at) return false;
      if (f === 'review' && ['transcribed', 'review'].indexOf(m.status) < 0) return false;
      if (f === 'approved' && m.status !== 'approved') return false;
      return q(m.title, m.chair, m.by_name, m.created_by, m.host);
    });
    var F = [['all', 'All'], ['review', 'Needs review'], ['approved', 'Approved'], ['deleted', 'Deleted']];
    return panel('All meetings', 'admin_monitor/logs', 'every staff member, newest first',
      search('Meeting, chair, staff or PC…') + '<select class="r-filter-sel" id="mt-f">' + F.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === f ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>') +
      meetTable(list, false) + '<div style="font-size:10.5px;color:var(--rc-text-dim);margin-top:8px">Restricted (BOD) meetings stay on the PC that recorded them and never reach the cloud, so they are not listed here.</div></div>';
  }
  function vDetail() {
    var d = st.detail;
    if (!d) return panel('Meeting', 'admin_monitor/logs', '', '<button class="r-btn-sm" data-mtback="1">All meetings</button>') + '<div class="r-empty"><span class="r-spin"></span> Loading…</div></div>';
    var m = d.meeting, tr = d.transcript, items = d.items || [], mi = m.minutes || {}, off = {};
    (mi.off_topic_segments || []).forEach(function (x) { off[x] = 1; });
    var li = function (i, head) {
      var s = i.review_state ? badge([i.review_state === 'rejected' ? 'Rejected' : i.review_state === 'edited' ? 'Edited' : 'Accepted', i.review_state === 'rejected' ? 'err' : 'ok']) : badge(CHK[i.status_check]);
      var ev = (i.evidence || [])[0]; return '<div class="mt-li">' + head + ' ' + s + (ev ? '<div class="mt-ev">"' + esc(ev.quote) + '"</div>' : '') + '</div>';
    };
    var D = items.filter(function (i) { return i.kind === 'decision'; }), C = items.filter(function (i) { return i.kind === 'change'; }), A = items.filter(function (i) { return i.kind === 'action'; });
    var minH = !m.minutes ? '<div class="r-empty">No draft minutes yet.</div>' :
      ((mi.summary || []).length ? '<div class="mt-h">Summary</div>' + mi.summary.map(function (s) { return '<div class="mt-li">' + esc(s) + '</div>'; }).join('') : '') +
      (D.length ? '<div class="mt-h">Decisions</div>' + D.map(function (i) { return li(i, '<b>' + esc(i.code || '') + '</b> ' + esc(i.text) + ' <span class="mt-sub">(' + esc(i.decision_status || '') + ')</span>'); }).join('') : '') +
      (C.length ? '<div class="mt-h">Possible changes</div>' + C.map(function (i) { return li(i, esc(i.decision_ref || '') + ' ' + esc(i.text)); }).join('') : '') +
      (A.length ? '<div class="mt-h">Action items</div>' + A.map(function (i) { return li(i, '<b>' + esc(i.code || '') + '</b> ' + esc(i.text) + '<div class="mt-sub">PIC: ' + esc(i.pic || 'Not specified') + ' · Deadline: ' + esc(i.deadline || 'Not specified') + (i.done ? ' · DONE' : '') + '</div>'); }).join('') : '');
    var trH = tr ? (tr.segments || []).map(function (s) { return '<div class="mt-seg' + (off[s.id] ? ' off' : '') + '"><span class="mt-ts">' + clock(s.start) + '</span><b>' + esc(s.label || s.speaker) + '</b> ' + esc(s.text) + '</div>'; }).join('') : '<div class="r-empty">No transcript yet.</div>';
    var meta = dt(m.started_at) + ' · ' + len(m.duration_s) + (m.chair ? ' · Chair: ' + m.chair : '') + ' · by ' + m.created_by + (m.host ? ' (' + m.host + ')' : '') + (m.minutes_model ? ' · ' + m.minutes_model : '') + (m.approved_by ? ' · approved by ' + m.approved_by + ' ' + dt(m.approved_at) : '');
    return panel(m.title, 'apps/meetings', '', '<button class="r-btn-sm" data-mtback="1">All meetings</button>' + (m.deleted_at ? '<button class="r-btn-sm" data-mtrestore="' + m.id + '">Restore</button>' : '<button class="r-btn-sm" style="color:#f87171;border-color:rgba(248,113,113,.35)" data-mtdel="' + m.id + '">Delete meeting</button>')) +
      '<div class="mt-sub" style="margin:-4px 0 10px">' + esc(meta) + ' &nbsp;' + badge(CLS[m.classification]) + ' ' + (m.deleted_at ? badge(['Deleted', 'muted']) : badge(STAT[m.status])) + '</div>' +
      '<div class="mt-two"><div class="mt-box"><h4>Transcript' + (tr ? ' <span class="mt-sub">v' + tr.version + '</span>' : '') + '</h4>' + trH + '</div><div class="mt-box"><h4>Draft minutes</h4>' + minH + '</div></div></div>';
  }
  function vItems() {
    var list = (st.ov.open_items || []).filter(function (i) { return q(i.text, i.pic, i.meeting, i.by); });
    return panel('Action items', 'admin_monitor/audit', 'open items from every meeting, by deadline', search('Task, PIC or meeting…')) + itemTable(list, false) + '</div>';
  }
  function vUsers() {
    var list = (st.ov.users || []).filter(function (u) { return q(u.name, u.username, u.dept); });
    return panel('Staff with access', 'admin_monitor/users', 'turn Meetings on or off in App Users › App Access', search('Staff or department…')) +
      (list.length ? '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>Staff</th><th>Department</th><th>Role</th><th>Meetings</th><th>Last meeting</th></tr></thead><tbody>' +
        list.map(function (u) { return '<tr><td>' + esc(u.name) + '<div class="r-font-mono" style="font-size:10px;color:#64748b">' + esc(u.username) + '</div></td><td>' + esc(u.dept || '—') + '</td><td>' + esc(u.role || '') + '</td><td>' + (u.meetings || 0) + '</td><td>' + esc(ago(u.last)) + '</td></tr>'; }).join('') +
        '</tbody></table></div>' : '<div class="r-empty">Nobody has the Meetings app yet.</div>') + '</div>';
  }
  function vAudit() {
    if (!st.audit) return panel('Audit log', 'store_nav/security', 'every step on every meeting') + '<div class="r-empty"><span class="r-spin"></span> Loading…</div></div>';
    var list = st.audit.filter(function (a) { return q(a.by, a.meeting, a.action); });
    return panel('Audit log', 'store_nav/security', 'every step on every meeting, newest first', search('Staff or meeting…') + '<button class="r-btn-sm" data-mtaref="1">Refresh</button>') +
      (list.length ? '<div class="r-table-wrap"><table class="r-table"><thead><tr><th style="width:120px">When</th><th>Who</th><th>What</th><th>Meeting</th><th>Detail</th></tr></thead><tbody>' +
        list.map(function (a) {
          var d = a.detail || {}, det = a.action === 'ai' ? (d.model || '') + ' · ' + ((d.usage || {}).input_tokens || 0) + '+' + ((d.usage || {}).output_tokens || 0) + ' tokens · ' + (d.items || 0) + ' items'
            : a.action === 'transcript' ? 'v' + d.version + ' · ' + (d.segments || 0) + ' turns' : a.action === 'finish' ? len(d.duration_s) : a.action === 'item' ? Object.keys(d.patch || {}).join(', ') : '';
          return '<tr' + (a.meeting_id ? ' class="mt-click" data-mtm="' + a.meeting_id + '"' : '') + '><td class="r-font-mono" style="font-size:11px">' + esc(dt(a.at)) + '</td><td>' + esc(a.by) + '</td><td>' + esc(ACT[a.action] || a.action) + '</td><td>' + esc(a.meeting || '—') + '</td><td class="mt-sub">' + esc(det) + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<div class="r-empty">Nothing yet.</div>') + '</div>';
  }

  /* ───────── render + events ───────── */
  function render() {
    var v = view(); if (!v || !st.route) return;
    if (st.err) { v.innerHTML = panel('Meetings', 'apps/meetings') + '<div class="r-empty">Could not load: ' + esc(st.err) + '</div></div>'; return; }
    if (!st.ov) { v.innerHTML = panel('Meetings', 'apps/meetings') + '<div class="r-empty"><span class="r-spin"></span> Loading…</div></div>'; return; }
    v.innerHTML = { 'r-mt-overview': vOverview, 'r-mt-list': vList, 'r-mt-items': vItems, 'r-mt-users': vUsers, 'r-mt-audit': vAudit }[st.route]();
    wire(v);
  }
  function openMeeting(id) {
    st.open = id; st.detail = null;
    if (st.route !== 'r-mt-list') { window.rNav('r-mt-list'); return; }
    render();
    call('MEETING', { id: +id }).then(function (d) { if (st.open === id) { st.detail = d; render(); } }, function (e) { st.open = null; render(); if (window.rAlert) window.rAlert(e.message); });
  }
  function wire(v) {
    v.querySelectorAll('[data-mtgo]').forEach(function (e) { e.onclick = function () { window.rNav(e.getAttribute('data-mtgo')); }; });
    v.querySelectorAll('[data-mtm]').forEach(function (e) { e.onclick = function () { openMeeting(e.getAttribute('data-mtm')); }; });
    v.querySelectorAll('[data-mtback]').forEach(function (e) { e.onclick = function () { st.open = null; st.detail = null; render(); }; });
    v.querySelectorAll('[data-mtref]').forEach(function (e) { e.onclick = function () { st.ov = null; render(); loadOv(true).then(render); }; });
    v.querySelectorAll('[data-mtaref]').forEach(function (e) { e.onclick = function () { st.audit = null; render(); call('AUDIT').then(function (d) { st.audit = d || []; render(); }); }; });
    v.querySelectorAll('[data-mtdel],[data-mtrestore]').forEach(function (e) {
      e.onclick = function () {
        var del = e.hasAttribute('data-mtdel'), id = +(e.getAttribute('data-mtdel') || e.getAttribute('data-mtrestore'));
        ask(del ? 'Delete this meeting? It disappears from the staff member\'s list. You can restore it from All meetings › Deleted.' : 'Restore this meeting?').then(function (ok) {
          if (!ok) return;
          call(del ? 'DELETE' : 'RESTORE', { id: id }).then(function () { st.audit = null; return loadOv(true); }).then(function () { openMeeting(String(id)); });
        });
      };
    });
    var qi = document.getElementById('mt-q');
    if (qi) qi.oninput = function () { st.q = qi.value; clearTimeout(qi._t); qi._t = setTimeout(function () { var p = qi.selectionStart; render(); var n = document.getElementById('mt-q'); if (n) { n.focus(); n.setSelectionRange(p, p); } }, 250); };
    var fs = document.getElementById('mt-f'); if (fs) fs.onchange = function () { st.f = fs.value; render(); };
  }
  function open(route) {
    addCss(); st.route = route;
    if (route !== 'r-mt-list') { st.open = null; st.detail = null; }
    render();
    loadOv(false).then(function () {
      render();
      if (route === 'r-mt-list' && st.open && !st.detail) call('MEETING', { id: +st.open }).then(function (d) { st.detail = d; render(); });
      if (route === 'r-mt-audit' && !st.audit) call('AUDIT').then(function (d) { st.audit = d || []; render(); }, function (e) { st.err = e.message; render(); });
    });
  }
  function hook() {
    if (typeof window.rNav !== 'function' || typeof window.rSupa !== 'function') return false;
    var orig = window.rNav;
    window.rNav = function (route) {
      if (!ROUTES[route]) { st.route = null; return orig.apply(this, arguments); }
      orig.apply(this, arguments);
      window.RS_ROUTE = route;
      var lbl = document.getElementById('r-route-name'); if (lbl) lbl.textContent = ROUTES[route];
      open(route);
    };
    return true;
  }
  if (!hook()) { var n = 0, t = setInterval(function () { if (hook() || ++n > 200) clearInterval(t); }, 50); }
})();
