/* Meetings (28/12/2026) – Admin Console page for the Rasumi Apps "Meetings" app: every staff member's meetings,
   transcripts, AI draft minutes, action items, who has the app, and the audit trail. Read-only except Delete / Restore.
   Every read and change: admin_mt(action, data), Super Admin only (checked in the database).
   Restricted (BOD) meetings stay on the PC that recorded them and are never listed here. */
(function () {
  'use strict';
  var SB_URL = 'https://seqlkwdghibmsfkbuwqq.supabase.co', SB_KEY = 'sb_publishable_BotuzQAIly3eTShpQ_Lmtg_Y9_QlyDp';
  var IC = '../rasumi apps/assets/icons/';
  var sb = window.supabase.createClient(SB_URL, SB_KEY);     // same browser sign-in as the Admin Console
  var $ = function (id) { return document.getElementById(id); };
  var st = { view: 'dashboard', q: '', ov: null, audit: null, mf: 'all' };
  var NAV = [
    ['OVERVIEW', [['dashboard', 'Dashboard', 'store_nav/dashboard']]],
    ['MEETINGS', [['meetings', 'All meetings', 'admin_monitor/logs'], ['items', 'Action items', 'admin_monitor/audit']]],
    ['CONTROL', [['users', 'Staff with access', 'admin_monitor/users'], ['audit', 'Audit log', 'store_nav/security']]]
  ];
  var CLS = { public: ['b-ok', 'PUBLIC'], internal: ['b-v', 'INTERNAL'], confidential: ['b-w', 'CONFIDENTIAL'] };
  var STAT = { recording: ['b-e', 'RECORDING'], recorded: ['b-n', 'NEEDS TRANSCRIPT'], transcribed: ['b-v', 'READY FOR MINUTES'], review: ['b-w', 'NEEDS REVIEW'], approved: ['b-ok', 'APPROVED'] };
  var CHK = { verified: ['b-ok', 'VERIFIED'], needs_review: ['b-w', 'NEEDS REVIEW'], rejected: ['b-e', 'REJECTED'] };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function img(p, w) { return '<img src="' + IC + p + '.webp" alt="" style="width:' + (w || 15) + 'px;height:' + (w || 15) + 'px" onerror="this.remove()">'; }
  function bd(a) { return a ? '<span class="bd ' + a[0] + '">' + esc(a[1]) + '</span>' : ''; }
  function dt(t, withTime) {
    if (!t) return '—'; var d = new Date(t); if (isNaN(d)) return '—';
    var s = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
    return withTime ? s + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : s;
  }
  function ago(t) { if (!t) return 'Never'; var s = (Date.now() - new Date(t).getTime()) / 1000; if (s < 90) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' days ago'; }
  function len(s) { s = +s || 0; if (!s) return '—'; var h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? h + 'h ' + m + 'm' : m + 'm'; }
  function clock(s) { if (s == null) return ''; s = Math.floor(s); return [s / 3600, (s % 3600) / 60, s % 60].map(function (v) { return String(Math.floor(v)).padStart(2, '0'); }).join(':'); }
  function toast(msg, bad) { var t = $('sx-toast'); t.textContent = msg; t.className = 'sx-toast' + (bad ? ' bad' : ''); clearTimeout(t._t); t._t = setTimeout(function () { t.className = 'sx-toast hidden'; }, 3200); }
  function initials(n) { return String(n || '?').split(/\s+/).map(function (x) { return x[0] || ''; }).slice(0, 2).join('').toUpperCase(); }
  function matchQ() { var q = st.q; if (!q) return true; var s = [].slice.call(arguments).join(' ').toLowerCase(); return s.indexOf(q) >= 0; }
  function today() { return new Date().toISOString().slice(0, 10); }
  function ring(p, c, s, w) {
    var r = (s - w) / 2, C = 2 * Math.PI * r, h = s / 2;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 ' + s + ' ' + s + '"><circle cx="' + h + '" cy="' + h + '" r="' + r + '" stroke="#f1f2f6" stroke-width="' + w + '" fill="none"/>' +
      (p > 0 ? '<circle cx="' + h + '" cy="' + h + '" r="' + r + '" stroke="' + c + '" stroke-width="' + w + '" fill="none" stroke-linecap="round" stroke-dasharray="' + (C * Math.min(p, 100) / 100).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 ' + h + ' ' + h + ')"/>' : '') + '</svg>';
  }

  async function call(action, data) {
    var r = await sb.rpc('admin_mt', { p_action: action, p_data: data || {} });
    if (r.error) throw new Error(r.error.message.replace(/^.*?:\s/, ''));
    return r.data;
  }
  async function load() { st.ov = await call('OVERVIEW'); return st.ov; }

  /* ---------- shell ---------- */
  function side() {
    var rev = st.ov ? (st.ov.kpi || {}).review || 0 : 0;
    $('sx-side').innerHTML = NAV.map(function (g) {
      return '<h6>' + esc(g[0]) + '</h6>' + g[1].map(function (n) {
        var cnt = n[0] === 'meetings' && rev ? '<span class="cnt">' + rev + '</span>' : '';
        return '<div class="sx-nv' + (st.view === n[0] ? ' on' : '') + '" data-v="' + n[0] + '" title="' + esc(n[1]) + '">' + img(n[2], 22) + '<span class="lbl">' + esc(n[1]) + '</span>' + cnt + '</div>';
      }).join('');
    }).join('');
    $('sx-side').querySelectorAll('[data-v]').forEach(function (e) { e.onclick = function () { go(e.getAttribute('data-v')); }; });
    var cur = ''; NAV.forEach(function (g) { g[1].forEach(function (n) { if (n[0] === st.view) cur = n[1]; }); });
    $('sx-crumb').textContent = cur;
  }
  function go(v) { st.view = v; try { history.replaceState(null, '', '#' + v); } catch (e) { } side(); render(); }
  function main(h) { $('sx-main').innerHTML = h; wire(); }
  function hd(title, sub, right) { return '<div class="sx-hd"><h2>' + esc(title) + '</h2>' + (sub ? '<span class="sub">· ' + esc(sub) + '</span>' : '') + '<span class="sp"></span>' + (right || '') + '</div>'; }
  function fail(e) { main('<div class="sx-empty">Could not load: ' + esc(e.message || e) + ' <button class="btn sm" id="sx-retry">Try again</button></div>'); var b = $('sx-retry'); if (b) b.onclick = refresh; }
  async function refresh() { try { await load(); side(); render(); } catch (e) { fail(e); } }
  async function render() {
    try {
      if (!st.ov) await load();
      var v = st.view;
      if (v === 'dashboard') return vDash();
      if (v === 'meetings') return vMeetings();
      if (v === 'items') return vItems();
      if (v === 'users') return vUsers();
      if (v === 'audit') return await vAudit();
    } catch (e) { fail(e); }
  }

  /* ---------- modal ---------- */
  function modal(title, body, buttons, wide) {
    $('sx-box').className = 'sx-box' + (wide ? ' wide' : '');
    $('sx-box').innerHTML = '<h3>' + esc(title) + '<img class="x" src="' + IC + 'ui/close.webp" onerror="this.src=\'' + IC + 'ui/cross.webp\'" alt="Close" id="sx-x"></h3>' + body +
      '<div class="err" id="sx-err"></div><div class="acts">' + (buttons || '') + '</div>';
    $('sx-modal').classList.remove('hidden');
    $('sx-x').onclick = close;
  }
  function close() { $('sx-modal').classList.add('hidden'); }

  /* ---------- tables ---------- */
  function meetRows(list, compact) {
    if (!list.length) return '<div class="sx-empty">No meetings yet. Staff with the Meetings app record them in Rasumi Apps.</div>';
    return '<div class="tw"><table><thead><tr><th>DATE</th><th>MEETING</th>' + (compact ? '' : '<th>BY</th>') + '<th>CLASS</th>' + (compact ? '' : '<th>LENGTH</th>') + '<th>STATUS</th><th>ITEMS</th></tr></thead><tbody>' +
      list.map(function (m) {
        return '<tr class="click' + (m.deleted_at ? ' del' : '') + '" data-m="' + m.id + '"><td>' + dt(m.started_at, true) + '</td><td><b>' + esc(m.title) + '</b>' + (m.chair ? '<div class="sub2">Chair: ' + esc(m.chair) + '</div>' : '') + '</td>' +
          (compact ? '' : '<td><div class="co"><span class="lgc" style="background:linear-gradient(135deg,#c21aa8,#7c3aed)">' + esc(initials(m.by_name)) + '</span><div>' + esc(m.by_name) + '<div class="sub2">' + esc(m.host || '') + '</div></div></div></td>') +
          '<td>' + bd(CLS[m.classification]) + '</td>' + (compact ? '' : '<td>' + len(m.duration_s) + '</td>') +
          '<td>' + (m.deleted_at ? '<span class="bd b-n">DELETED</span>' : bd(STAT[m.status])) + '</td><td>' + (m.items || 0) + (m.open_actions ? ' <span class="sub2">· ' + m.open_actions + ' open</span>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function itemRows(list, compact) {
    if (!list.length) return '<div class="sx-empty">No open action items.</div>';
    var t = today();
    return '<div class="tw"><table><thead><tr><th>TASK</th><th>PIC</th><th>DEADLINE</th>' + (compact ? '' : '<th>MEETING</th><th>RECORDED BY</th>') + '</tr></thead><tbody>' +
      list.map(function (i) {
        var dl = !i.deadline ? '<span class="bd b-n">NOT SPECIFIED</span>' : '<span class="bd ' + (i.deadline_date && i.deadline_date < t ? 'b-e' : 'b-w') + '">' + esc(i.deadline) + '</span>';
        return '<tr class="click" data-m="' + i.meeting_id + '"><td>' + esc(i.text) + '</td><td>' + (i.pic ? esc(i.pic) : '<span class="sub2">Not specified</span>') + '</td><td>' + dl + '</td>' +
          (compact ? '' : '<td>' + esc(i.meeting) + '</td><td>' + esc(i.by) + '</td>') + '</tr>';
      }).join('') + '</tbody></table></div>';
  }

  /* ---------- views ---------- */
  function vDash() {
    var o = st.ov, k = o.kpi || {}, it = o.items || {}, ai = o.ai || {};
    var users = o.users || [], active = users.filter(function (u) { return u.meetings > 0; }).length;
    var R = function (icon, lab, v, sub, p, col, go) {
      return '<div class="t3 click" data-go="' + go + '"><div class="ring">' + ring(p, col, 64, 7) + img(icon, 32).replace('style="', 'style="position:absolute;inset:16px;') + '</div>' +
        '<div class="txt"><div class="lab">' + esc(lab) + '</div><div class="v">' + v + '</div><div class="s">' + esc(sub) + '</div></div></div>';
    };
    var done = (it.done || 0), all = done + (it.open || 0), pc = all ? Math.round(100 * done / all) : 0;
    var h = '<div class="sx-hello"><h1>Meetings</h1><p>Recorded in Rasumi Apps · Claude draft minutes · ' + esc(k.total || 0) + ' meetings in total</p><span style="flex:1"></span>' +
      '<button class="btn" id="m-ref">' + img('ui/update') + 'Refresh</button></div>';
    h += '<div class="rg mt-rg">' + R('ui/check', 'Action items done', done + ' / ' + all, (it.open || 0) + ' open · ' + (it.overdue || 0) + ' overdue', pc, '#c21aa8', 'items') +
      R('admin_monitor/logs', 'This month', k.month || 0, len(k.month_seconds) === '—' ? 'nothing recorded' : len(k.month_seconds) + ' recorded', Math.min(100, (k.month || 0) * 10), '#7c3aed', 'meetings') +
      R('admin_monitor/audit', 'Needs review', k.review || 0, (k.no_transcript || 0) + ' still without a transcript', k.review ? 100 : 0, '#f59e0b', 'meetings') +
      R('admin_monitor/users', 'Staff with access', users.length, active + ' have recorded a meeting', users.length ? 100 * active / users.length : 0, '#0ea5a4', 'users') +
      R('store_nav/security', 'AI minutes this month', ai.runs || 0, Math.round(((ai.in || 0) + (ai.out || 0)) / 1000) + 'K tokens', Math.min(100, (ai.runs || 0) * 10), '#e2456b', 'audit') + '</div>';
    var list = (o.meetings || []).filter(function (m) { return !m.deleted_at && matchQ(m.title, m.chair, m.by_name); }).slice(0, 8);
    h += '<div class="g2"><div class="pn"><h3>Latest meetings</h3>' + meetRows(list, true) + '</div>' +
      '<div class="pn"><h3>Open action items</h3>' + itemRows((o.open_items || []).slice(0, 8), true) + '</div></div>';
    main(h);
    $('m-ref').onclick = refresh;
  }
  function vMeetings() {
    var f = st.mf, list = (st.ov.meetings || []).filter(function (m) {
      if (f === 'deleted' ? !m.deleted_at : m.deleted_at) return false;
      if (f === 'review' && ['transcribed', 'review'].indexOf(m.status) < 0) return false;
      if (f === 'approved' && m.status !== 'approved') return false;
      return matchQ(m.title, m.chair, m.by_name, m.created_by);
    });
    var F = [['all', 'All'], ['review', 'Needs review'], ['approved', 'Approved'], ['deleted', 'Deleted']];
    main(hd('All meetings', 'every staff member, newest first', F.map(function (x) { return '<button class="btn sm' + (f === x[0] ? ' p' : '') + '" data-mf="' + x[0] + '">' + esc(x[1]) + '</button>'; }).join('')) +
      '<div class="pn">' + meetRows(list, false) + '<div class="note">Restricted (BOD) meetings stay on the PC that recorded them and never reach the cloud, so they are not listed here.</div></div>');
  }
  function vItems() {
    var list = (st.ov.open_items || []).filter(function (i) { return matchQ(i.text, i.pic, i.meeting, i.by); });
    main(hd('Action items', 'open items from every meeting, by deadline') + '<div class="pn">' + itemRows(list, false) + '</div>');
  }
  function vUsers() {
    var list = (st.ov.users || []).filter(function (u) { return matchQ(u.name, u.username, u.dept); });
    main(hd('Staff with access', 'turn the app on or off in App Users › App Access › Meetings', '<a class="btn" href="../rasumi apps/">Open App Users</a>') +
      '<div class="pn"><div class="tw"><table><thead><tr><th>STAFF</th><th>DEPARTMENT</th><th>ROLE</th><th>MEETINGS</th><th>LAST MEETING</th></tr></thead><tbody>' +
      list.map(function (u) {
        return '<tr><td><div class="co"><span class="lgc" style="background:linear-gradient(135deg,#c21aa8,#7c3aed)">' + esc(initials(u.name)) + '</span><div><b>' + esc(u.name) + '</b><div class="sub2">' + esc(u.username) + '</div></div></div></td>' +
          '<td>' + esc(u.dept || '—') + '</td><td>' + esc(u.role || '') + '</td><td>' + (u.meetings || 0) + '</td><td>' + esc(ago(u.last)) + '</td></tr>';
      }).join('') + '</tbody></table></div></div>');
  }
  var ACT = { create: 'Started recording', finish: 'Stopped recording', transcript: 'Added transcript', ai: 'Draft minutes (AI)', item: 'Reviewed item', approve: 'Approved minutes', delete: 'Deleted', restore: 'Restored' };
  async function vAudit() {
    if (!st.audit) st.audit = await call('AUDIT');
    var list = st.audit.filter(function (a) { return matchQ(a.by, a.meeting, a.action); });
    main(hd('Audit log', 'every step on every meeting, newest first', '<button class="btn" id="m-aref">' + img('ui/update') + 'Refresh</button>') +
      '<div class="pn"><div class="tw"><table><thead><tr><th>WHEN</th><th>WHO</th><th>WHAT</th><th>MEETING</th><th>DETAIL</th></tr></thead><tbody>' +
      list.map(function (a) {
        var d = a.detail || {}, det = a.action === 'ai' ? (d.model || '') + ' · ' + ((d.usage || {}).input_tokens || 0) + '+' + ((d.usage || {}).output_tokens || 0) + ' tokens · ' + (d.items || 0) + ' items'
          : a.action === 'transcript' ? 'v' + d.version + ' · ' + (d.segments || 0) + ' turns' : a.action === 'finish' ? len(d.duration_s) : a.action === 'item' ? Object.keys(d.patch || {}).join(', ') : '';
        return '<tr' + (a.meeting_id ? ' class="click" data-m="' + a.meeting_id + '"' : '') + '><td>' + dt(a.at, true) + '</td><td>' + esc(a.by) + '</td><td>' + esc(ACT[a.action] || a.action) + '</td><td>' + esc(a.meeting || '—') + '</td><td class="sub2">' + esc(det) + '</td></tr>';
      }).join('') + '</tbody></table></div>' + (list.length ? '' : '<div class="sx-empty">Nothing yet.</div>') + '</div>');
    $('m-aref').onclick = function () { st.audit = null; vAudit().catch(fail); };
  }

  /* ---------- one meeting ---------- */
  async function openMeeting(id) {
    modal('Meeting', '<div class="sx-empty"><span class="sx-spin"></span> Loading…</div>', '', true);
    try {
      var d = await call('MEETING', { id: +id }), m = d.meeting, tr = d.transcript, items = d.items || [], mi = m.minutes || {};
      var off = {}; (mi.off_topic_segments || []).forEach(function (x) { off[x] = 1; });
      var trH = tr ? (tr.segments || []).map(function (s) { return '<div class="seg' + (off[s.id] ? ' off' : '') + '"><span class="ts">' + clock(s.start) + '</span><b>' + esc(s.label || s.speaker) + '</b> ' + esc(s.text) + '</div>'; }).join('')
        : '<div class="sx-empty">No transcript yet.</div>';
      var li = function (i, head) {
        var st2 = i.review_state ? '<span class="bd ' + (i.review_state === 'rejected' ? 'b-e' : 'b-ok') + '">' + esc(i.review_state.toUpperCase()) + '</span>' : bd(CHK[i.status_check]);
        var ev = (i.evidence || [])[0]; return '<div class="mt-li">' + head + ' ' + st2 + (ev ? '<div class="ev">"' + esc(ev.quote) + '"</div>' : '') + '</div>';
      };
      var D = items.filter(function (i) { return i.kind === 'decision'; }), C = items.filter(function (i) { return i.kind === 'change'; }), A = items.filter(function (i) { return i.kind === 'action'; });
      var minH = !m.minutes ? '<div class="sx-empty">No draft minutes yet.</div>' :
        ((mi.summary || []).length ? '<div class="mt-h">Summary</div>' + mi.summary.map(function (s) { return '<div class="mt-li">' + esc(s) + '</div>'; }).join('') : '') +
        (D.length ? '<div class="mt-h">Decisions</div>' + D.map(function (i) { return li(i, '<b>' + esc(i.code || '') + '</b> ' + esc(i.text) + ' <span class="sub2">(' + esc(i.decision_status || '') + ')</span>'); }).join('') : '') +
        (C.length ? '<div class="mt-h">Possible changes</div>' + C.map(function (i) { return li(i, esc(i.decision_ref || '') + ' ' + esc(i.text)); }).join('') : '') +
        (A.length ? '<div class="mt-h">Action items</div>' + A.map(function (i) { return li(i, '<b>' + esc(i.code || '') + '</b> ' + esc(i.text) + '<div class="sub2">PIC: ' + esc(i.pic || 'Not specified') + ' · Deadline: ' + esc(i.deadline || 'Not specified') + (i.done ? ' · DONE' : '') + '</div>'); }).join('') : '');
      var meta = dt(m.started_at, true) + ' · ' + len(m.duration_s) + (m.chair ? ' · Chair: ' + esc(m.chair) : '') + ' · by ' + esc(m.created_by) + (m.host ? ' (' + esc(m.host) + ')' : '') +
        (m.minutes_model ? ' · ' + esc(m.minutes_model) : '') + (m.approved_by ? ' · approved by ' + esc(m.approved_by) + ' ' + dt(m.approved_at, true) : '');
      modal(m.title, '<p class="sub2">' + meta + ' ' + bd(CLS[m.classification]) + ' ' + (m.deleted_at ? '<span class="bd b-n">DELETED</span>' : bd(STAT[m.status])) + '</p>' +
        '<div class="g2"><div class="pn"><h3>Transcript' + (tr ? ' <span class="sub2">v' + tr.version + '</span>' : '') + '</h3><div class="mt-scroll">' + trH + '</div></div>' +
        '<div class="pn"><h3>Draft minutes</h3><div class="mt-scroll">' + minH + '</div></div></div>',
        m.deleted_at ? '<button class="btn g" id="m-restore">Restore</button>' : '<button class="btn r" id="m-del">Delete meeting</button>', true);
      var b = $('m-del') || $('m-restore');
      b.onclick = async function () {
        var del = b.id === 'm-del'; b.disabled = true;
        try { await call(del ? 'DELETE' : 'RESTORE', { id: m.id }); close(); toast(del ? 'Deleted. It can be restored from All meetings › Deleted.' : 'Restored.'); st.audit = null; await refresh(); }
        catch (e) { $('sx-err').textContent = e.message; b.disabled = false; }
      };
    } catch (e) { $('sx-box').innerHTML = '<h3>Meeting<img class="x" src="' + IC + 'ui/close.webp" alt="Close" id="sx-x"></h3><div class="sx-empty">' + esc(e.message) + '</div>'; $('sx-x').onclick = close; }
  }

  function wire() {
    var m = $('sx-main');
    m.querySelectorAll('[data-go]').forEach(function (e) { e.onclick = function () { go(e.getAttribute('data-go')); }; });
    m.querySelectorAll('[data-m]').forEach(function (e) { e.onclick = function () { openMeeting(e.getAttribute('data-m')); }; });
    m.querySelectorAll('[data-mf]').forEach(function (e) { e.onclick = function () { st.mf = e.getAttribute('data-mf'); vMeetings(); }; });
  }

  /* ---------- start ---------- */
  function setMini(on) {
    document.body.classList.toggle('sx-mini', on);
    var b = $('sx-collapse'); b.title = on ? 'Expand menu' : 'Collapse menu'; b.setAttribute('aria-label', b.title);
    try { localStorage.setItem('tr_side_mini', on ? '1' : '0'); } catch (e) { }
  }
  async function start() {
    try { if (localStorage.getItem('tr_side_mini') === '1') setMini(true); } catch (e) { }
    $('sx-collapse').onclick = function () { setMini(!document.body.classList.contains('sx-mini')); };
    $('sx-prof').onclick = function (e) { e.stopPropagation(); $('sx-dd').classList.toggle('hidden'); };
    document.addEventListener('click', function () { $('sx-dd').classList.add('hidden'); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    $('sx-modal').onclick = function (e) { if (e.target === $('sx-modal')) close(); };
    var qi = $('sx-q'); qi.oninput = function () { clearTimeout(qi._t); qi._t = setTimeout(function () { st.q = qi.value.trim().toLowerCase(); if (st.view === 'dashboard') go('meetings'); else render(); }, 250); };
    var s = (await sb.auth.getSession()).data.session;
    if (!s) { $('sx-side').innerHTML = ''; main('<div class="sx-lock"><h2>Sign in first</h2><p class="sub2">Meetings uses your Admin Console sign-in.</p><a class="btn p" href="../rasumi apps/">Open Admin Console</a></div>'); return; }
    $('sx-mail').textContent = s.user.email || '';
    if (window.AdmProfile) window.AdmProfile.init(sb, s.user.email);
    try { await load(); } catch (e) {
      $('sx-side').innerHTML = ''; main('<div class="sx-lock"><h2>Super Admin only</h2><p class="sub2">' + esc(e.message) + '</p><a class="btn" href="../rasumi apps/">Back to Admin Console</a></div>'); return;
    }
    var h = (location.hash || '').slice(1); if (h && NAV.some(function (g) { return g[1].some(function (n) { return n[0] === h; }); })) st.view = h;
    side(); render();
  }
  start();
})();
