/* noc_activity.js: Store & Sales > Activity Trail (16/12/2026, owner).
   Proof of what each user did in the Store Portal Special Request screen, so nobody can blame the app:
   Store Portal login, SR screen opened / closed, item added / removed, Submit pressed, blocked (and why),
   sent (SR no.) or failed (real error), drafts left unsent, 30-min reminders, and every SR the purchaser received.
   The log is append-only in Supabase (app_activity): it cannot be edited or deleted, not even by an admin.
   Data: admin_activity_trail (super admin). Adds the route without touching app.js routing (same as noc_sr.js). */
(function () {
  'use strict';
  var ROUTE = 'r-activity';
  var st = { on: false, data: null, err: null, user: '', branch: '', days: 7, timer: null };
  var ACT = {
    login:            ['Logged in to Store Portal', '#60a5fa'],
    sr_open:          ['Opened Special Request', '#94a3b8'],
    sr_close:         ['Closed Special Request (nothing added)', '#94a3b8'],
    sr_leave_unsent:  ['Left Special Request with items NOT sent', '#f59e0b'],
    sr_add_item:      ['Added item', '#c9d4e3'],
    sr_remove_item:   ['Removed item', '#c9d4e3'],
    sr_draft_restored:['Unsent draft shown again', '#f59e0b'],
    sr_submit_click:  ['Pressed Submit', '#e2e8f0'],
    sr_submit_blocked:['Submit stopped by the form', '#f59e0b'],
    sr_submit:        ['Submit result', '#2ee59d'],
    sr_received:      ['Request received by purchaser', '#2ee59d'],
    sr_draft_reminder:['Reminder sent: draft not submitted (30 min)', '#f59e0b'],
    dsr_sent_auto:    ['Daily Sales sent (automatic schedule)', '#2ee59d'],
    dsr_sent_manual:  ['Daily Sales sent again (Resend by admin)', '#2ee59d'],
    dsr_resend_click: ['Pressed Resend: Daily Sales', '#e2e8f0'],
    dsr_rebuild_click:['Pressed Rebuild: Daily Sales', '#e2e8f0']
  };

  function esc(v) { return window.rEsc ? window.rEsc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function tm(t) { return t ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : ''; }
  function dy(t) { return t ? new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }) : ''; }
  function view() { return document.getElementById('r-view-area'); }
  function sb() { return window.rSupa && window.rSupa(); }

  /* activity rows + Store Portal logins + SR requests -> one timeline, newest first */
  function events(d) {
    var ev = [];
    (d.rows || []).forEach(function (a) {
      var meta = ACT[a.action] || [a.action, '#94a3b8'], det = a.detail || {}, txt = meta[0], color = meta[1], extra = [];
      if (a.action === 'sr_submit') {
        if (a.result === 'ok') { txt = 'SENT to purchaser'; color = '#2ee59d'; }
        else { txt = 'Submit FAILED: request NOT sent'; color = '#ff5c6c'; if (det.error) extra.push('Error: ' + det.error); }
      }
      if (a.action === 'sr_add_item' || a.action === 'sr_remove_item') extra.push((a.ref || '') + (det.description ? ' ' + det.description : '') + (det.qty ? ' × ' + det.qty : ''));
      if (a.action === 'sr_submit_blocked' && det.reason) extra.push('Reason: ' + det.reason);
      if (det.items != null && a.action !== 'sr_add_item' && a.action !== 'sr_remove_item') extra.push(det.items + ' item' + (det.items === 1 ? '' : 's'));
      if (det.seconds != null) extra.push('on screen ' + (det.seconds >= 60 ? Math.round(det.seconds / 60) + ' min' : det.seconds + ' s'));
      if (det.how) extra.push(det.how);
      if (det.lines && det.lines.length && /submit|leave|restored/.test(a.action)) extra.push(det.lines.join(' · '));
      if (a.ref && /submit|received/.test(a.action) && a.result === 'ok') extra.push(a.ref);
      if (/^dsr_/.test(a.action)) { extra.push('report ' + (a.ref || '')); if (det.sent_to) extra.push('to ' + det.sent_to); if (det.result) extra.push([].concat(det.result).join(', ')); if (det.do != null) extra.push(det.do + ' DO'); }
      if (a.result === 'fail' && /^dsr_sent/.test(a.action)) { txt = 'Daily Sales send FAILED'; color = '#ff5c6c'; }
      if (a.queued) extra.push('sent late (PC was offline)');
      if (a.session_state === 'expired') extra.push('session had expired');
      ev.push({ t: a.ts, ct: a.client_ts, user: a.username, name: a.full_name, branch: a.branch, pc: a.hostname, ver: a.version,
                txt: txt, color: color, extra: extra, key: a.action === 'sr_add_item' || a.action === 'sr_remove_item' ? 0 : 1 });
    });
    (d.sessions || []).forEach(function (s) {
      ev.push({ t: s.login, user: s.user, name: s.name, branch: s.branch, txt: ACT.login[0], color: ACT.login[1],
                extra: ['session until ' + tm(s.expires)], key: 1 });
    });
    (d.requests || []).forEach(function (r) {
      var have = (d.rows || []).some(function (a) { return a.action === 'sr_received' && a.ref === r.sr_no; });
      if (have) return;
      ev.push({ t: r.at, user: r.by, name: r.name, branch: r.branch, pc: r.device, txt: 'Request in the system: ' + r.sr_no, color: '#2ee59d',
                extra: [r.status], key: 1 });
    });
    ev.sort(function (a, b) { return new Date(b.t) - new Date(a.t); });
    return ev;
  }

  function render() {
    var v = view(); if (!v || !st.on) return;
    var d = st.data || {}, ev = st.data ? events(d) : [], drafts = d.drafts || [];
    var sent = ev.filter(function (e) { return e.txt === 'SENT to purchaser'; }).length;
    var fail = ev.filter(function (e) { return /FAILED/.test(e.txt); }).length;
    var left = ev.filter(function (e) { return /NOT sent/.test(e.txt) && !/FAILED/.test(e.txt); }).length;
    var h = '<div class="r-panel nh-panel"><div class="r-panel-hdr"><h3><img class="nh-ic" src="assets/icons/admin_monitor/audit.webp" alt="" style="width:22px;height:22px;vertical-align:-5px;margin-right:6px">Activity Trail <span style="font-weight:500;color:var(--rc-text-dim);font-size:12px">· Special Request &amp; Daily Sales · cannot be edited or deleted</span></h3>' +
      '<div class="r-filter-bar"><input class="r-filter-input" id="act-user" placeholder="User or name…" value="' + esc(st.user) + '">' +
      '<input class="r-filter-input" id="act-branch" placeholder="Branch (FVKL)" style="max-width:120px" value="' + esc(st.branch) + '">' +
      '<select class="r-filter-sel" id="act-days">' + [1, 7, 30, 90].map(function (n) { return '<option value="' + n + '"' + (n === st.days ? ' selected' : '') + '>Last ' + (n === 1 ? '24 hours' : n + ' days') + '</option>'; }).join('') + '</select></div></div>';
    h += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px;font-size:12px">' +
      chip('Sent to purchaser', sent, '#2ee59d') + chip('Submit failed', fail, '#ff5c6c') + chip('Left with items not sent', left, '#f59e0b') + chip('Unsent drafts now', drafts.length, '#f59e0b') + '</div>';
    if (drafts.length) {
      h += '<div style="margin:0 0 12px;padding:9px 14px;border-radius:10px;background:rgba(245,158,11,.08);border:1px solid rgba(245,158,11,.3);font-size:12px;color:#fde4a8"><b style="color:#fff">Unsent drafts</b> (items added, Submit never pressed): ' +
        drafts.map(function (x) { return esc(x.store_user) + ' · ' + esc(x.branch) + ' · ' + x.items + ' item' + (x.items === 1 ? '' : 's') + ' · since ' + esc(dy(x.updated_at)) + ' ' + esc(tm(x.updated_at)) + (x.reminded_at ? ' · reminded' : ''); }).join(' &nbsp;|&nbsp; ') + '</div>';
    }
    if (st.err) h += '<div class="r-empty">Could not load: ' + esc(st.err) + '</div>';
    else if (!st.data) h += '<div class="r-empty"><span class="r-spin"></span> Loading…</div>';
    else if (!ev.length) h += '<div class="r-empty">No activity for this filter. ' + (st.user ? 'This user did not log in to the Store Portal in this period.' : '') + '</div>';
    else {
      var lastDay = '';
      h += '<div class="r-table-wrap"><table class="r-table"><thead><tr><th style="width:84px">Time</th><th>User</th><th>Branch</th><th>What happened</th><th>PC</th></tr></thead><tbody>';
      ev.slice(0, 1500).forEach(function (e) {
        var day = dy(e.t);
        if (day !== lastDay) { lastDay = day; h += '<tr><td colspan="5" style="background:rgba(255,255,255,.03);font-weight:700;font-size:11px;color:#c9d4e3;letter-spacing:.04em">' + esc(day.toUpperCase()) + '</td></tr>'; }
        h += '<tr><td class="r-font-mono" style="font-size:11px;color:#c9d4e3" title="Server time' + (e.ct ? ' · PC time ' + esc(tm(e.ct)) : '') + '">' + esc(tm(e.t)) + '</td>' +
          '<td>' + esc(e.name || e.user) + '<div class="r-font-mono" style="font-size:10px;color:#64748b">' + esc(e.user || '') + '</div></td>' +
          '<td>' + esc(e.branch || '—') + '</td>' +
          '<td><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:' + e.color + ';margin-right:7px;vertical-align:1px"></span><b style="color:' + (e.color === '#94a3b8' || e.color === '#c9d4e3' ? '#e2e8f0' : e.color) + ';font-weight:' + (e.key ? 700 : 500) + '">' + esc(e.txt) + '</b>' +
            (e.extra.length ? '<div style="font-size:11px;color:#94a3b8;margin-top:2px">' + esc(e.extra.join(' · ')) + '</div>' : '') + '</td>' +
          '<td class="r-font-mono" style="font-size:10.5px;color:#94a3b8">' + esc(e.pc || '—') + (e.ver ? '<div>v' + esc(e.ver) + '</div>' : '') + '</td></tr>';
      });
      h += '</tbody></table></div>';
    }
    h += '<div style="font-size:10.5px;color:var(--rc-text-dim);margin-top:8px">Refreshes every 30 seconds. Times are server time (hover for the PC time). Activity is recorded from Rasumi Apps 15.6; Store Portal logins and requests go back further.</div></div>';
    v.innerHTML = h;
    var u = document.getElementById('act-user'), b = document.getElementById('act-branch'), ds = document.getElementById('act-days');
    if (u) u.oninput = function () { st.user = u.value; clearTimeout(u._t); u._t = setTimeout(function () { reload('act-user'); }, 450); };
    if (b) b.oninput = function () { st.branch = b.value; clearTimeout(b._t); b._t = setTimeout(function () { reload('act-branch'); }, 450); };
    if (ds) ds.onchange = function () { st.days = Number(ds.value) || 7; reload(); };
  }
  function chip(label, n, c) {
    return '<span style="padding:5px 11px;border-radius:999px;border:1px solid ' + c + '55;background:' + c + '14;color:' + (n ? c : '#94a3b8') + '"><b>' + n + '</b> ' + esc(label) + '</span>';
  }
  function reload(focusId) { st.data = null; render(); load(focusId); }
  function load(focusId) {
    var c = sb(); if (!c) { setTimeout(function () { load(focusId); }, 500); return; }
    var from = new Date(Date.now() - st.days * 86400000).toISOString();
    c.rpc('admin_activity_trail', { p_user: st.user.trim() || null, p_branch: st.branch.trim().toUpperCase() || null, p_from: from, p_to: new Date().toISOString(), p_limit: 2000 })
      .then(function (r) {
        if (!st.on) return;
        st.err = r.error ? r.error.message : null;
        if (!r.error) st.data = r.data || {};
        var a = document.activeElement;
        if (!focusId && a && (a.id === 'act-user' || a.id === 'act-branch')) return;   // do not redraw while typing
        render();
        if (focusId) { var n = document.getElementById(focusId); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }
      });
  }
  function open() {
    st.on = true; render(); load();
    if (st.timer) clearInterval(st.timer);
    st.timer = setInterval(function () {
      if (!st.on || window.RS_ROUTE !== ROUTE) { clearInterval(st.timer); st.timer = null; st.on = false; return; }
      load();
    }, 30000);
  }
  function hook() {
    if (typeof window.rNav !== 'function') return false;
    var orig = window.rNav;
    window.rNav = function (route) {
      if (route !== ROUTE) { st.on = false; if (st.timer) { clearInterval(st.timer); st.timer = null; } return orig.apply(this, arguments); }
      orig.apply(this, arguments);
      window.RS_ROUTE = route;
      var lbl = document.getElementById('r-route-name'); if (lbl) lbl.textContent = 'Activity Trail';
      open();
    };
    return true;
  }
  if (!hook()) { var n = 0, t = setInterval(function () { if (hook() || ++n > 100) clearInterval(t); }, 50); }
})();
