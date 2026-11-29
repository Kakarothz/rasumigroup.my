/* noc_health.js: Dashboard › System Health.
   One board for every service Rasumi Apps depends on (workers, AutoCount, VIMS, Store auto-sync, portals, DocuShare,
   WhatsApp, e-mail, e-Tender scanner, devices, database jobs). Data: admin_health_board() (read only, superadmin).
   The same checks raise alerts automatically every 5–10 minutes (_sys_health_scan, _sys_health_scan_extra),
   so this page is for looking; nothing here writes. Adds the route 'r-health' without touching app.js routing. */
(function () {
  'use strict';
  var ROUTE = 'r-health', timer = null, data = null, lastMsg = '';
  var GROUPS = ['Workers', 'Data sync', 'Integrations', 'Notifications', 'Apps', 'Database'];
  var ST = { ok: ['OK', 'nh-ok'], warn: ['Check', 'nh-warn'], bad: ['Failing', 'nh-bad'], idle: ['Stopped', 'nh-idle'] };

  function esc(v) { return window.rEsc ? window.rEsc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function ico(n) { return '<img class="nh-ic" src="assets/icons/' + n + '.webp" alt="" draggable="false" onerror="this.style.visibility=\'hidden\'">'; }
  function ago(t) {
    if (!t) return '—';
    var s = Math.max(0, (Date.now() - new Date(t).getTime()) / 1000);
    if (s < 90) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400 * 2) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' days ago';
  }
  function view() { return document.getElementById('r-view-area'); }

  function render() {
    var v = view(); if (!v || window.RS_ROUTE !== ROUTE && !v.querySelector('#nh-root')) return;
    if (!data) { v.innerHTML = '<div class="r-loading"><span class="r-spin"></span> Loading…</div>'; return; }
    var comps = data.components || [], n = { ok: 0, warn: 0, bad: 0, idle: 0 };
    comps.forEach(function (c) { n[c.status] = (n[c.status] || 0) + 1; });
    var overall = n.bad ? 'bad' : n.warn ? 'warn' : 'ok';
    var h = '<div id="nh-root" class="r-panel nh-panel">' +
      '<div class="r-panel-hdr"><h3>' + ico('admin/node_health') + ' System Health</h3>' +
      '<div class="nh-sum"><span class="nh-pill ' + ST[overall][1] + '">' + (overall === 'ok' ? 'All systems OK' : overall === 'warn' ? 'Needs a look' : 'Attention needed') + '</span>' +
      '<span class="nh-cnt nh-ok">' + n.ok + ' OK</span><span class="nh-cnt nh-warn">' + n.warn + ' check</span><span class="nh-cnt nh-bad">' + n.bad + ' failing</span>' +
      (n.idle ? '<span class="nh-cnt nh-idle">' + n.idle + ' stopped</span>' : '') +
      '<span class="nh-time">Updated ' + ago(data.generated_at) + (data.work_hours ? '' : ' · outside work hours') + '</span>' +
      '<button class="r-btn-sm" id="nh-refresh" title="Run every check now (normally every 5–10 minutes)">' + ico('ui2/refresh') + ' Re-check now</button></div></div>' +
      (lastMsg ? '<div class="nh-msg">' + esc(lastMsg) + '</div>' : '');

    var alerts = data.alerts || [];
    if (alerts.length) {
      h += '<div class="nh-sec"><div class="nh-sec-t">' + ico('ui/warning') + ' Open issues <span>' + alerts.length + '</span></div><div class="nh-alerts">' +
        alerts.map(function (a) {
          var why = hint(a);
          return '<div class="nh-al nh-' + esc(a.severity) + '"><b>' + esc(a.severity).toUpperCase() + '</b><div><div class="nh-al-t">' + esc(a.title) + '</div>' +
            '<div class="nh-al-b">' + esc(tidy(a.body)) + '</div>' +
            (why ? '<div class="nh-al-why">' + esc(why) + '</div>' : '') +
            (a.action ? '<div class="nh-al-a">Fix: ' + esc(a.action) + '</div>' : '') + '</div>' +
            '<div class="nh-al-r"><span class="nh-al-w">' + ago(a.created_at) + '</span>' +
            (a.id ? '<button class="r-btn-sm nh-res" data-id="' + esc(a.id) + '" title="Close this alert after you fixed it. If the check still fails it comes back after 4 hours.">' + ico('ui/check') + ' Mark resolved</button>' : '') +
            '</div></div>';
        }).join('') + '</div></div>';
    }

    GROUPS.forEach(function (g) {
      var list = comps.filter(function (c) { return c.grp === g; });
      if (!list.length) return;
      list.sort(function (a, b) { var o = { bad: 0, warn: 1, idle: 2, ok: 3 }; return o[a.status] - o[b.status] || String(a.label).localeCompare(b.label); });
      h += '<div class="nh-sec"><div class="nh-sec-t">' + esc(g) + ' <span>' + list.length + '</span></div><div class="nh-grid">' +
        list.map(function (c) {
          var s = ST[c.status] || ST.ok;
          return '<div class="nh-card ' + s[1] + '" title="' + esc(c.action || '') + '">' +
            '<div class="nh-card-h">' + ico(c.icon || 'admin/node_health') + '<div class="nh-card-l">' + esc(c.label) + '</div><span class="nh-dot ' + s[1] + '">' + s[0] + '</span></div>' +
            '<div class="nh-card-d">' + esc(c.detail || '') + '</div>' +
            '<div class="nh-card-f"><span>Last OK: ' + ago(c.last_ok) + '</span>' + (c.status !== 'ok' && c.action ? '<span class="nh-fix">' + esc(c.action) + '</span>' : '') + '</div></div>';
        }).join('') + '</div></div>';
    });
    h += '<div class="nh-foot">Checked automatically every 5–10 minutes; problems are sent to Alerts and WhatsApp and clear themselves when fixed.</div></div>';
    v.innerHTML = h;
    var b = document.getElementById('nh-refresh'); if (b) b.onclick = recheck;
    v.querySelectorAll('.nh-res').forEach(function (btn) { btn.onclick = function () { resolve(btn); }; });
  }

  /* turn the raw run summary ({"errors": ["flag X: msg", ...]}) into one readable line */
  function tidy(body) {
    body = String(body || '');
    if (body.charAt(0) !== '{') return body;
    var items = body.match(/"([^"]{3,240})"/g) || [], msgs = {}, n = 0;
    items.forEach(function (q) { q = q.slice(1, -1); var m = q.match(/^[^:]{1,40}: (.+)$/); if (m && !/^(errors|balances|synced|source)$/.test(q)) { n++; msgs[m[1]] = (msgs[m[1]] || 0) + 1; } });
    var keys = Object.keys(msgs);
    return keys.length ? n + (n === 1 ? ' item failed: ' : ' items failed: ') + keys.slice(0, 2).join(' · ') : body.slice(0, 200);
  }
  /* known causes, so the admin knows what to do */
  function hint(a) {
    var b = String(a.body || ''), k = String(a.key || '');
    if (b.indexOf("Unknown format code 'd'") >= 0) return 'Cause: a bug in Rasumi Apps (fixed 29/11/2026). Install the new Rasumi Apps build, then run the sync once for this branch. The alert closes by itself after a successful run.';
    if (k === 'conn:oldver') return 'Those PCs update when Rasumi Apps restarts, or push it from Release > Targeted Release.';
    if (k.indexOf('conn:tender:') === 0) return 'The RasumiWorker on MYOB-SVR01 runs the scans at 08:00 and 14:00.';
    return '';
  }
  function toast(m, t) { if (window.rToast) window.rToast(m, t); }
  function recheck() {
    var sb = window.rSupa && window.rSupa(), b = document.getElementById('nh-refresh');
    if (!sb) return;
    if (b) { b.disabled = true; b.innerHTML = '<span class="r-spin"></span> Checking…'; }
    sb.rpc('admin_health_recheck').then(function (r) {
      if (r.error) { lastMsg = 'Re-check failed: ' + r.error.message; toast(lastMsg, 'error'); }
      else {
        data = r.data;
        var bad = (data.components || []).filter(function (c) { return c.status === 'bad'; }).length;
        lastMsg = 'Checked at ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + ': ' + (bad ? bad + ' still failing' : 'everything OK') + ', ' + (data.alerts || []).length + ' open issue(s).';
        toast(lastMsg, bad ? 'warn' : 'success');
      }
      render();
    });
  }
  function resolve(btn) {
    var sb = window.rSupa && window.rSupa(); if (!sb) return;
    btn.disabled = true; btn.innerHTML = '<span class="r-spin"></span>';
    sb.rpc('rpc_notif_resolve', { p_ids: [Number(btn.getAttribute('data-id'))] }).then(function (r) {
      if (r.error || (r.data && r.data.success === false)) { btn.disabled = false; btn.textContent = 'Mark resolved'; toast('Could not resolve: ' + ((r.error && r.error.message) || r.data.reason), 'error'); return; }
      toast('Alert closed', 'success'); lastMsg = ''; load();
    });
  }

  function load(manual) {
    var sb = window.rSupa && window.rSupa();
    if (!sb) { setTimeout(load, 500); return; }
    if (manual) { var b = document.getElementById('nh-refresh'); if (b) b.disabled = true; }
    sb.rpc('admin_health_board').then(function (r) {
      if (window.RS_ROUTE !== ROUTE) return;
      if (r.error) { var v = view(); if (v) v.innerHTML = '<div class="r-panel"><div class="r-panel-hdr"><h3>' + ico('admin/node_health') + ' System Health</h3></div><div class="r-empty">Could not load: ' + esc(r.error.message) + '</div></div>'; return; }
      data = r.data; render();
    });
  }

  function open() {
    window.RS_ROUTE = ROUTE;
    render(); load();
    if (timer) clearInterval(timer);
    timer = setInterval(function () { if (window.RS_ROUTE === ROUTE) load(); else { clearInterval(timer); timer = null; } }, 60000);
  }

  function hook() {
    if (typeof window.rNav !== 'function') return false;
    var orig = window.rNav;
    window.rNav = function (route) {
      if (route !== ROUTE) { if (timer) { clearInterval(timer); timer = null; } return orig.apply(this, arguments); }
      orig.apply(this, arguments);           /* clears the active tab, stops other timers, sets the label */
      var lbl = document.getElementById('r-route-name'); if (lbl) lbl.textContent = 'System Health';
      open();
    };
    return true;
  }
  if (!hook()) { var n = 0, t = setInterval(function () { if (hook() || ++n > 100) clearInterval(t); }, 50); }
})();
