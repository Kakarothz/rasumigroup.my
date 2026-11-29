/* noc_health.js: Dashboard › System Health.
   One board for every service Rasumi Apps depends on (workers, AutoCount, VIMS, Store auto-sync, portals, DocuShare,
   WhatsApp, e-mail, e-Tender scanner, devices, database jobs). Data: admin_health_board() (read only, superadmin).
   The same checks raise alerts automatically every 5–10 minutes (_sys_health_scan, _sys_health_scan_extra),
   so this page is for looking; nothing here writes. Adds the route 'r-health' without touching app.js routing. */
(function () {
  'use strict';
  var ROUTE = 'r-health', timer = null, data = null;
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
      '<button class="r-btn-sm" id="nh-refresh">' + ico('ui2/refresh') + ' Refresh</button></div></div>';

    var alerts = data.alerts || [];
    if (alerts.length) {
      h += '<div class="nh-sec"><div class="nh-sec-t">' + ico('ui/warning') + ' Open issues <span>' + alerts.length + '</span></div><div class="nh-alerts">' +
        alerts.map(function (a) {
          return '<div class="nh-al nh-' + esc(a.severity) + '"><b>' + esc(a.severity).toUpperCase() + '</b><div><div class="nh-al-t">' + esc(a.title) + '</div>' +
            '<div class="nh-al-b">' + esc(a.body || '') + '</div>' + (a.action ? '<div class="nh-al-a">Fix: ' + esc(a.action) + '</div>' : '') + '</div>' +
            '<span class="nh-al-w">' + ago(a.created_at) + '</span></div>';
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
    var b = document.getElementById('nh-refresh'); if (b) b.onclick = function () { load(true); };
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
