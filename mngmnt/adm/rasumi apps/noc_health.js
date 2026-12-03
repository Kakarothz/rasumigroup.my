/* noc_health.js: Dashboard › System Health.
   One board for every service Rasumi Apps depends on (workers, AutoCount, VIMS, Store auto-sync, portals, DocuShare,
   WhatsApp, e-mail, e-Tender scanner, devices, database jobs). Data: admin_health_board() (read only, superadmin).
   The same checks raise alerts automatically every 5–10 minutes (_sys_health_scan, _sys_health_scan_extra),
   so this page is for looking; nothing here writes. Adds the route 'r-health' without touching app.js routing. */
(function () {
  'use strict';
  var ROUTE = 'r-health', timer = null, data = null, lastMsg = '', fast = null;
  var GROUPS = ['Workers', 'Data sync', 'Integrations', 'Notifications', 'Apps', 'Database'];
  var ST = { ok: ['OK', 'nh-ok'], warn: ['Check', 'nh-warn'], bad: ['Failing', 'nh-bad'], idle: ['Stopped', 'nh-idle'] };

  function esc(v) { return window.rEsc ? window.rEsc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  // Card style B (03/12/2026): a detail like "a: on | b: standby" or "running · user · PC" shows as chips; "on / ok / running" chips are green.
  function chips(t) {
    t = String(t || '').trim();
    var parts = t.split(/\s+\|\s+|\s+·\s+/).filter(Boolean);
    if (parts.length < 2) return '<div class="nh-card-d">' + esc(t) + '</div>';
    return '<div class="nh-chips">' + parts.map(function (p) {
      var on = /(:\s*(on|ok|yes|running|connected)\b)|^(on|ok|running|connected|active)$/i.test(p.trim());
      return '<span class="nh-chip' + (on ? ' on' : '') + '">' + esc(p.trim()) + '</span>';
    }).join('') + '</div>';
  }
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
          return '<div class="nh-al nh-' + esc(a.severity) + '" data-key="al' + esc(a.id || a.key || a.title) + '"><b>' + esc(a.severity).toUpperCase() + '</b><div><div class="nh-al-t">' + esc(a.title) + '</div>' +
            '<div class="nh-al-b">' + esc(tidy(a.body)) + '</div>' +
            (why ? '<div class="nh-al-why">' + esc(why) + '</div>' : '') +
            (a.action ? '<div class="nh-al-a">Fix: ' + esc(a.action) + '</div>' : '') + '</div>' +
            '<div class="nh-al-r"><span class="nh-al-w">' + ago(a.created_at) + '</span>' +
            (/^conn:autosync:(FV|RSA)/.test(a.key || '') ? '<button class="r-btn-sm nh-sync no-ib" data-b="' + esc(String(a.key).split(':')[2]) + '" data-tip="Sync now: run this branch\'s Bin Card sync" aria-label="Sync now">' + ico('ui2/refresh') + '</button>' : '') +
            (a.id ? '<button class="r-btn-sm nh-res no-ib" data-id="' + esc(a.id) + '" data-tip="Mark resolved: close this alert after you fixed it (it comes back in 4 hours if the check still fails)" aria-label="Mark resolved">' + ico('ui/check') + '</button>' : '') +
            '</div></div>';
        }).join('') + '</div></div>';
    }

    h += syncPanel();

    GROUPS.forEach(function (g) {
      var list = comps.filter(function (c) { return c.grp === g; });
      if (!list.length) return;
      list.sort(function (a, b) { var o = { bad: 0, warn: 1, idle: 2, ok: 3 }; return o[a.status] - o[b.status] || String(a.label).localeCompare(b.label); });
      h += '<div class="nh-sec"><div class="nh-sec-t">' + esc(g) + ' <span>' + list.length + '</span></div><div class="nh-grid">' +
        list.map(function (c) {
          var s = ST[c.status] || ST.ok;
          return '<div class="nh-card ' + s[1] + '" data-key="c' + esc(c.key) + '" title="' + esc(c.action || '') + '">' +
            '<div class="nh-card-h">' + ico(c.icon || 'admin/node_health') + '<div class="nh-card-l">' + esc(c.label) + '</div><span class="nh-dot ' + s[1] + '">' + s[0] + '</span></div>' +
            chips(c.detail) +
            '<div class="nh-card-f"><span>Last OK: ' + ago(c.last_ok) + '</span>' + (c.status !== 'ok' && c.action ? '<span class="nh-fix">' + esc(c.action) + '</span>' : '') + '</div></div>';
        }).join('') + '</div></div>';
    });
    h += '<div class="nh-foot">Checked automatically every 5–10 minutes; problems are sent to Alerts and WhatsApp and clear themselves when fixed.</div></div>';
    var snapL = window.LiveList && v.querySelector('#nh-root') ? LiveList.snap(v) : null;   // same page refreshed: animate changes
    v.innerHTML = h;
    if (snapL) LiveList.apply(v, snapL);
    var b = document.getElementById('nh-refresh'); if (b) b.onclick = recheck;
    v.querySelectorAll('.nh-res').forEach(function (btn) { btn.onclick = function () { resolve(btn); }; });
    v.querySelectorAll('.nh-sync').forEach(function (btn) { btn.onclick = function () { syncNow(btn.getAttribute('data-b'), btn); }; });
    v.querySelectorAll('.nh-sync-more').forEach(function (btn) { btn.onclick = function () { var b = btn.getAttribute('data-b'); syncOpen[b] = !syncOpen[b]; render(); }; });
    var anyOpen = (data.sync_requests || []).some(function (q) { return q.status === 'PENDING' || q.status === 'RUNNING'; });
    if (anyOpen && !fast) fast = setTimeout(function () { fast = null; if (window.RS_ROUTE === ROUTE) load(); }, 15000);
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
    if (b.indexOf("Unknown format code 'd'") >= 0) return 'Cause: a bug in Rasumi Apps (fixed 29/11/2026). Install the new Rasumi Apps build (PC) and RasumiWorker server.8 (MYOB-SVR01), then press Sync now. The alert closes by itself after a successful run.';
    if (k === 'conn:oldver') return 'Those PCs update when Rasumi Apps restarts, or push it from Release > Targeted Release.';
    if (k.indexOf('conn:tender:') === 0) return 'The RasumiWorker on MYOB-SVR01 runs the scans at 08:00 and 14:00.';
    return '';
  }
  var SYNC_ST = { PENDING: ['Waiting for a PC / server', 'nh-warn'], RUNNING: ['Running', 'nh-warn'], DONE: ['Done', 'nh-ok'], FAILED: ['Failed', 'nh-bad'], EXPIRED: ['Not picked up', 'nh-idle'] };
  function syncPanel() {
    var q = data.sync_requests || [];
    var h = '<div class="nh-sec"><div class="nh-sec-t">' + ico('store_nav/delivery') + ' Store auto-sync (VIMS / AutoCount)</div>' +
      '<div class="nh-sync-bar"><span>Runs by itself Mon–Fri 16:40. Run it now:</span>' +
      ['ALL', 'FVKL', 'FVT', 'FVL', 'FVG', 'RSA'].map(function (b) { return '<button class="r-btn-sm nh-sync" data-b="' + b + '">' + (b === 'ALL' ? 'All branches' : b) + '</button>'; }).join('') +
      '</div><div class="nh-sync-note">Picked up within a minute by any PC with the new Rasumi Apps open, or by the RasumiWorker on MYOB-SVR01.</div>';
    // One row per branch (latest request only), so pressing Sync now again updates the row instead of adding one.
    // Earlier attempts stay behind "n earlier" and open on click.
    if (q.length) {
      var by = {};
      q.slice().sort(function (a, b) { return String(b.requested_at || '').localeCompare(String(a.requested_at || '')) || (b.id - a.id); })
        .forEach(function (r) { (by[r.branch] = by[r.branch] || []).push(r); });
      var line = function (r) {
        var s = SYNC_ST[r.status] || [r.status, ''];
        return '<span class="nh-dot ' + s[1] + '">' + esc(s[0]) + '</span>' +
          '<span class="nh-sync-m">' + esc(r.summary || (r.errors && r.errors[0]) || '') + (r.picked_by ? ' · ' + esc(r.picked_by) : '') + '</span>' +
          '<span class="nh-al-w">' + ago(r.done_at || r.requested_at) + '</span>';
      };
      h += '<div class="nh-sync-list">' + ['FVKL', 'FVT', 'FVL', 'FVG', 'RSA'].filter(function (b) { return by[b]; }).map(function (b) {
        var rs = by[b], last = rs[0], old = rs.slice(1), open = !!syncOpen[b];
        var nf = old.filter(function (r) { return r.status === 'FAILED'; }).length;
        return '<div class="nh-sync-row" data-key="br' + b + '"><b>' + b + '</b>' + line(last) +
          (old.length ? '<button class="nh-sync-more" data-b="' + b + '" title="Earlier attempts">' + old.length + ' earlier' + (nf ? ' (' + nf + ' failed)' : '') + ' ' + (open ? '▴' : '▾') + '</button>' : '') +
          '</div>' +
          (open ? old.map(function (r) { return '<div class="nh-sync-row nh-sync-old"><b></b>' + line(r) + '</div>'; }).join('') : '');
      }).join('') + '</div>';
    }
    return h + '</div>';
  }
  var syncOpen = {};
  function syncNow(b, btn) {
    var sb = window.rSupa && window.rSupa(); if (!sb) return;
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="r-spin"></span>'; }
    sb.rpc('admin_autosync_request', { p_branch: b }).then(function (r) {
      if (r.error) { toast('Sync request failed: ' + r.error.message, 'error'); if (btn) { btn.disabled = false; btn.innerHTML = ico('ui2/refresh'); } return; }
      var n = (r.data && r.data.queued) || 0;
      toast(n ? 'Sync queued for ' + (b === 'ALL' ? n + ' branch(es)' : b) : 'Already queued', 'success');
      load();
    });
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
      if (r.error || (r.data && r.data.success === false)) { btn.disabled = false; btn.innerHTML = ico('ui/check'); toast('Could not resolve: ' + ((r.error && r.error.message) || r.data.reason), 'error'); return; }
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
