/* noc_ops.js: Store & Sales (03/12/2026). Two pages in the System Health style:
   r-store  Store Portal automation per branch: last sync, AutoCount GRN / transfer documents not yet in the Bin Card,
            mismatch count, errors, switches (auto receive, Bin Card from AutoCount, transfers, Bin Card from VIMS),
            the AutoCount interval and Sync now.        Data: admin_store_board / admin_store_switch / admin_autosync_request
   r-dsr    Daily Sales report per branch: today's report and PIC message, last 14 days, missing / failed days,
            on/off, send time, PIC, Resend and Rebuild.  Data: admin_dsr_board / admin_dsr_set / admin_dsr_action
   Branches with a problem are listed first. Adds the routes without touching app.js routing (same as noc_health.js). */
(function () {
  'use strict';
  var ROUTES = { 'r-store': 'Store Portal', 'r-dsr': 'Daily Sales' };
  var st = { route: null, store: null, dsr: null, timer: null, open: {} };

  function esc(v) { return window.rEsc ? window.rEsc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function ico(n) { return '<img class="nh-ic" src="assets/icons/' + n + '.webp" alt="" draggable="false" onerror="this.style.visibility=\'hidden\'">'; }
  function ago(t) {
    if (!t) return '—';
    var s = Math.max(0, (Date.now() - new Date(t).getTime()) / 1000);
    if (s < 90) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400 * 2) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' days ago';
  }
  function hm(t) { return t ? new Date(t).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'; }
  function rm(v) { return v == null ? '—' : 'RM ' + Number(v).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function dmy(s) { var p = String(s || '').slice(0, 10).split('-'); return p.length === 3 ? p[2] + '.' + p[1] + '.' + p[0] : '—'; }
  function view() { return document.getElementById('r-view-area'); }
  function sb() { return window.rSupa && window.rSupa(); }
  function toast(m, t) { if (window.rToast) window.rToast(m, t); }
  function sw(on, attrs, title) {
    return '<button type="button" class="no-sw' + (on ? ' on' : '') + '" ' + attrs + ' title="' + esc(title || '') + '" aria-pressed="' + (on ? 'true' : 'false') + '"><span></span></button>';
  }

  /* ------------------------------------------------------------------ Store Portal */
  var SW = [['auto_receive', 'Auto receive (GRN)', 'Creates the GRN in AutoCount from the delivered invoice (grn_auto_branches)'],
            ['bincard_ac', 'Bin Card from AutoCount', 'GRN, sales, returns, adjustments from AutoCount go into the Bin Card'],
            ['transfer', 'Transfers', 'AutoCount transfers (XFER) and stock receive (RCV) go into the Bin Card'],
            ['bincard_vims', 'Bin Card from VIMS', 'Approved VIMS Stock In / Stock Out documents go into the Bin Card']];
  function storeState(b) {
    var r = b.last_run || {}, pend = (b.pending || []).length, err = (r.errors || []).length;
    if (err || r.status === 'FAILED') return 'bad';
    if (pend || (r.at && (Date.now() - new Date(r.at).getTime()) > 30 * 3600 * 1000)) return 'warn';
    return 'ok';
  }
  function renderStore() {
    var v = view(); if (!v) return;
    var d = st.store;
    if (!d) { v.innerHTML = '<div class="r-loading"><span class="r-spin"></span> Loading…</div>'; return; }
    var s = d.settings || {}, every = String(s.store_ac_sync_every_min || '0');
    var list = (d.branches || []).slice().sort(function (a, b) { var o = { bad: 0, warn: 1, ok: 2 }; return o[storeState(a)] - o[storeState(b)]; });
    var n = { ok: 0, warn: 0, bad: 0 }; list.forEach(function (b) { n[storeState(b)]++; });
    var h = '<div id="no-root" class="r-panel nh-panel"><div class="r-panel-hdr"><h3>' + ico('apps/store') + ' Store Portal</h3>' +
      '<div class="nh-sum"><span class="nh-cnt nh-ok">' + n.ok + ' tally</span><span class="nh-cnt nh-warn">' + n.warn + ' check</span><span class="nh-cnt nh-bad">' + n.bad + ' failing</span>' +
      '<span class="nh-time">AutoCount Bin Card every <select class="r-filter-sel sm" id="no-every">' +
      [['0', 'day (4:40 pm)'], ['5', '5 min'], ['10', '10 min'], ['15', '15 min'], ['30', '30 min'], ['60', '60 min']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === every ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
      '</select> · 8 am - 6:30 pm, Mon-Fri · GRN mode ' + esc(s.grn_mode || 'off') + '</span>' +
      '<span class="nh-time">Updated ' + ago(d.generated_at) + '</span>' +
      '<button class="r-btn-sm" id="no-sync-all">' + ico('ui2/refresh') + ' Sync all</button></div></div>';
    h += '<div class="nh-sec"><div class="no-grid">' + list.map(function (b) {
      var r = b.last_run || {}, pend = b.pending || [], cls = storeState(b), q = b.request || {};
      var tag = cls === 'bad' ? 'Failing' : pend.length ? pend.length + ' not in Bin Card' : cls === 'warn' ? 'No recent sync' : 'Tally';
      var sws = SW.map(function (x) {
        var dis = (x[0] === 'bincard_ac' && b.source !== 'AutoCount') || (x[0] === 'bincard_vims' && b.source === 'AutoCount');
        return '<div class="no-swr' + (dis ? ' dis' : '') + '"><span title="' + esc(x[2]) + '">' + x[1] + '</span>' +
          (dis ? '<i>n/a</i>' : sw(b.switches[x[0]], 'data-sw="' + x[0] + '" data-b="' + b.branch + '"', x[2])) + '</div>';
      }).join('');
      var errs = (r.errors || []).slice(0, 3).map(function (e) { return '<div class="no-err">' + esc(String(e).slice(0, 160)) + '</div>'; }).join('');
      var pendL = pend.length ? '<details class="no-det"' + (st.open['p' + b.branch] ? ' open' : '') + ' data-k="p' + b.branch + '"><summary>' + pend.length + ' AutoCount document' + (pend.length > 1 ? 's' : '') + ' not in the Bin Card yet</summary>' +
        pend.slice(0, 25).map(function (p) { return '<div class="no-li"><b>' + esc(p.type) + ' ' + esc(p.doc) + '</b><span>' + esc(p.supplier || '') + '</span><span>saved ' + hm(p.created) + '</span></div>'; }).join('') + '</details>' : '';
      var mis = (r.mismatch_items || []).length ? '<details class="no-det"' + (st.open['m' + b.branch] ? ' open' : '') + ' data-k="m' + b.branch + '"><summary>' + esc(r.mismatch) + ' item(s) differ from ' + esc(b.source) + ' (flagged, no adjustment)</summary>' +
        (r.mismatch_items || []).slice(0, 25).map(function (m) { return '<div class="no-li"><b>' + esc(m.sku) + '</b><span>app ' + esc(m.app) + '</span><span>' + esc(b.source) + ' ' + esc(m.vims) + '</span></div>'; }).join('') + '</details>' : '';
      return '<div class="nh-card nh-' + cls + ' no-card"><div class="nh-card-h">' + ico('apps/store') + '<span class="nh-card-l">' + esc(b.branch) + ' <small>' + esc(b.source) + (b.book ? ' · ' + esc(b.book) : '') + '</small></span>' +
        '<span class="nh-pill nh-' + cls + '">' + esc(tag) + '</span></div>' +
        '<div class="nh-card-d">Last sync ' + ago(r.at) + (r.by ? ' by ' + esc(r.by) : '') + ' · ' + esc(r.status || 'never') + ' · in ' + esc(r.in == null ? '—' : r.in) + ' / out ' + esc(r.out == null ? '—' : r.out) +
        (b.ac_docs_7d != null ? ' · ' + b.ac_docs_7d + ' GRN/transfer docs in 7 days' : '') + (q.status === 'PENDING' || q.status === 'RUNNING' ? ' · <b>sync ' + esc(q.status.toLowerCase()) + '</b>' : '') + '</div>' +
        '<div class="no-sws">' + sws + '</div>' + errs + pendL + mis +
        '<div class="no-acts"><button class="r-btn-sm no-sync no-ib" data-b="' + b.branch + '" data-tip="Sync now: post this branch\'s AutoCount / VIMS documents to the Bin Card" aria-label="Sync now">' + ico('ui2/refresh') + '</button></div></div>';
    }).join('') + '</div></div></div>';
    v.innerHTML = h;
    bindCommon(v);
    var ev = document.getElementById('no-every'); if (ev) ev.onchange = function () { storeSwitch('', 'interval', true, ev.value); };
    var sa = document.getElementById('no-sync-all'); if (sa) sa.onclick = function () { syncNow('ALL', sa); };
    v.querySelectorAll('.no-sync').forEach(function (b) { b.onclick = function () { syncNow(b.getAttribute('data-b'), b); }; });
    v.querySelectorAll('[data-sw]').forEach(function (b) {
      b.onclick = async function () {
        var on = !b.classList.contains('on'), name = b.getAttribute('data-sw'), br = b.getAttribute('data-b');
        var lbl = (SW.filter(function (x) { return x[0] === name; })[0] || [])[1];
        if (!await rConfirm(br + ': turn ' + lbl + ' ' + (on ? 'ON' : 'OFF') + '?')) return;
        storeSwitch(br, name, on);
      };
    });
  }
  function storeSwitch(br, name, on, value) {
    var c = sb(); if (!c) return;
    c.rpc('admin_store_switch', { p_branch: br || null, p_switch: name, p_on: on, p_value: value || null }).then(function (r) {
      if (r.error) { toast('Could not save: ' + r.error.message, 'error'); return; }
      toast(name === 'interval' ? 'AutoCount Bin Card: every ' + (value === '0' ? 'day' : value + ' min') : br + ': ' + name.replace('_', ' ') + ' ' + (on ? 'ON' : 'OFF'), 'success');
      loadStore();
    });
  }
  function syncNow(b, btn) {
    var c = sb(); if (!c) return;
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="r-spin"></span>'; }
    c.rpc('admin_autosync_request', { p_branch: b }).then(function (r) {
      if (r.error) { toast('Sync request failed: ' + r.error.message, 'error'); }
      else toast((r.data && r.data.queued) ? 'Sync queued for ' + (b === 'ALL' ? r.data.queued + ' branch(es)' : b) : 'Already queued', 'success');
      loadStore();
    });
  }
  function loadStore() {
    var c = sb(); if (!c) { setTimeout(loadStore, 500); return; }
    c.rpc('admin_store_board').then(function (r) {
      if (st.route !== 'r-store') return;
      if (r.error) { var v = view(); if (v) v.innerHTML = '<div class="r-panel"><div class="r-empty">Could not load: ' + esc(r.error.message) + '</div></div>'; return; }
      st.store = r.data; renderStore();
    });
  }

  /* ------------------------------------------------------------------ Daily Sales */
  var DOT = { sent: ['#2ee59d', 'Sent to PIC'], ok: ['#38bdf8', 'Built, not sent yet'], unsent: ['#f59e0b', 'Built, message failed'], pending: ['#3b3450', 'Waiting for the server (backfill)'],
              no_data: ['#475569', 'No sales'], failed: ['#ff5c6c', 'Failed'], none: ['transparent', 'No report'] };
  function dsrState(b) {
    if (!b.enabled) return 'idle';
    if (b.failed_7d || (b.today && b.today.status === 'failed')) return 'bad';
    if (b.missing_month || (b.today && b.today.send_result && /^not sent/.test(b.today.send_result)) || !b.pic_email) return 'warn';
    return 'ok';
  }
  function renderDsr() {
    var v = view(); if (!v) return;
    var d = st.dsr;
    if (!d) { v.innerHTML = '<div class="r-loading"><span class="r-spin"></span> Loading…</div>'; return; }
    var list = (d.branches || []).slice().sort(function (a, b) { var o = { bad: 0, warn: 1, ok: 2, idle: 3 }; return o[dsrState(a)] - o[dsrState(b)]; });
    var n = { ok: 0, warn: 0, bad: 0, idle: 0 }; list.forEach(function (b) { n[dsrState(b)]++; });
    var srv = d.server || {};
    var h = '<div id="no-root" class="r-panel nh-panel"><div class="r-panel-hdr"><h3>' + ico('exec/net_sales') + ' Daily Sales</h3>' +
      '<div class="nh-sum"><span class="nh-cnt nh-ok">' + n.ok + ' OK</span><span class="nh-cnt nh-warn">' + n.warn + ' check</span><span class="nh-cnt nh-bad">' + n.bad + ' failing</span>' +
      (n.idle ? '<span class="nh-cnt nh-idle">' + n.idle + ' off</span>' : '') +
      '<span class="nh-time">Server last built ' + ago(srv.last_built) + (srv.host ? ' on ' + esc(srv.host) : '') + ' · WhatsApp template ' + (d.wa_template_approved === 'yes' ? 'approved' : 'not approved (e-mail only)') + '</span>' +
      '<span class="nh-time">Updated ' + ago(d.generated_at) + '</span></div></div>';
    h += '<div class="nh-sec"><div class="no-legend">' + ['sent', 'ok', 'unsent', 'pending', 'no_data', 'failed', 'none'].map(function (k) { return '<span><i style="background:' + DOT[k][0] + (k === 'none' ? ';border:1px dashed #64748b' : '') + '"></i>' + DOT[k][1] + '</span>'; }).join('') + '</div>' +
      '<div class="no-grid">' + list.map(function (b) {
        var cls = dsrState(b), t = b.today || null, q = b.request || {};
        var days = (b.days || []).map(function (x) {
          var k = x.st || null;
          if (!k) return '<i class="no-day we" title="' + dmy(x.d) + ' (not a working day)"></i>';
          return '<i class="no-day" style="background:' + DOT[k][0] + (k === 'none' ? ';border:1px dashed #ff5c6c' : k === 'pending' ? ';border:1px dashed #6b6188' : '') + '" title="' + dmy(x.d) + ': ' + DOT[k][1] + '"></i>';
        }).join('');
        var todayTxt = !t ? 'Today: not built yet (report ' + esc(b.send_at) + ')' : t.status === 'failed' ? 'Today: FAILED · ' + esc(t.error || '') :
          t.status === 'no_data' ? 'Today: no sales' : 'Today: ' + rm(t.total) + ' · ' + esc(t.do) + ' DO' + (t.version > 1 ? ' · v' + t.version : '') +
          ' · ' + (t.sent_at ? 'sent ' + hm(t.sent_at) : esc(t.send_result || (t.source === 'legacy_pc' ? 'old app' : 'not sent')));
        return '<div class="nh-card nh-' + cls + ' no-card"><div class="nh-card-h">' + ico('exec/net_sales') + '<span class="nh-card-l">' + esc(b.branch) + ' <small>' + esc(b.name) + '</small></span>' +
          sw(b.enabled, 'data-dsr-on="' + b.branch + '"', 'Build and send this branch\'s report') + '</div>' +
          '<div class="nh-card-d">' + todayTxt + '</div>' +
          '<div class="no-days">' + days + '</div>' +
          '<div class="no-path" title="Private cloud storage (bucket daily-sales), same folder structure as the old app">' + ico('ui2/preview') + ' <code>' + esc(b.folder || '') + '</code></div>' +
          (b.last_file ? '<div class="no-path">Last file: <code>' + esc(String(b.last_file.pdf_path || '').split('/').pop()) + '</code> + Excel · built ' + hm(b.last_file.built_at) + (b.last_file.host ? ' on ' + esc(b.last_file.host) : '') + '</div>'
                       : '<div class="no-path no-w">No server file yet (the server builds the first report after its task runs)</div>') +
          '<div class="no-meta"><span>' + (b.missing_month ? '<b class="no-r">' + b.missing_month + ' day(s) missing this month</b>'
            : b.pending_month ? '<span class="no-w" title="The server builds old days first (backfill from 01/04/2026), then runs daily at the report time">' + b.pending_month + ' day(s) this month waiting for the server' + (b.backfill && b.backfill.to ? ' · built up to ' + dmy(b.backfill.to) : '') + '</span>'
            : 'No day missing this month') + '</span>' +
          (b.failed_7d ? '<span class="no-r">' + b.failed_7d + ' failed in 7 days</span>' : '') + '</div>' +
          '<div class="no-form"><label>Report time <input type="time" class="r-filter-sel sm" data-dsr-time="' + b.branch + '" value="' + esc(b.send_at) + '"></label>' +
          '<label>PIC <select class="r-filter-sel sm" data-dsr-pic="' + b.branch + '">' + (b.pics || []).map(function (p) { return '<option value="' + esc(p.u) + '"' + (p.u === b.pic ? ' selected' : '') + '>' + esc(p.n) + '</option>'; }).join('') +
          ((b.pics || []).some(function (p) { return p.u === b.pic; }) ? '' : '<option value="' + esc(b.pic || '') + '" selected>' + esc(b.pic_name || b.pic || '—') + '</option>') + '</select></label>' +
          '<span class="no-pic">' + (b.pic_wa ? ico('ui/whatsapp') + ' WhatsApp' : '<span class="no-w">no WhatsApp</span>') + ' · ' + (b.pic_email ? 'e-mail' : '<span class="no-r">no e-mail</span>') + '</span></div>' +
          '<div class="no-acts"><input type="date" class="r-filter-sel sm" data-dsr-date="' + b.branch + '" value="' + esc(d.today) + '" max="' + esc(d.today) + '">' +
          '<button class="r-btn-sm no-ib" data-dsr-act="resend" data-b="' + b.branch + '" data-tip="Resend: send the chosen day\'s report to the PIC again" aria-label="Resend">' + ico('ui2/resend') + '</button>' +
          '<button class="r-btn-sm no-ib" data-dsr-act="rebuild" data-b="' + b.branch + '" data-tip="Rebuild: the server builds the chosen day again from VIMS" aria-label="Rebuild">' + ico('ui2/rebuild') + '</button>' +
          (q.status ? '<span class="nh-time">Rebuild ' + dmy(q.date) + ': ' + esc(q.status.toLowerCase()) + (q.result ? ' · ' + esc(String(q.result).slice(0, 60)) : '') + '</span>' : '') + '</div></div>';
      }).join('') + '</div></div></div>';
    v.innerHTML = h;
    bindCommon(v);
    v.querySelectorAll('[data-dsr-on]').forEach(function (b) { b.onclick = async function () {
      var on = !b.classList.contains('on'), br = b.getAttribute('data-dsr-on');
      if (!await rConfirm('Daily Sales ' + br + ': turn ' + (on ? 'ON' : 'OFF') + '?')) return;
      dsrSet(br, { p_enabled: on }, 'Daily Sales ' + br + ' ' + (on ? 'ON' : 'OFF'));
    }; });
    v.querySelectorAll('[data-dsr-time]').forEach(function (i) { i.onchange = function () { if (i.value) dsrSet(i.getAttribute('data-dsr-time'), { p_send_at: i.value }, 'Report time ' + i.value); }; });
    v.querySelectorAll('[data-dsr-pic]').forEach(function (s) { s.onchange = function () { dsrSet(s.getAttribute('data-dsr-pic'), { p_pic: s.value }, 'PIC changed'); }; });
    v.querySelectorAll('[data-dsr-act]').forEach(function (b) { b.onclick = async function () {
      var br = b.getAttribute('data-b'), act = b.getAttribute('data-dsr-act'), di = v.querySelector('[data-dsr-date="' + br + '"]'), dt = di && di.value;
      if (!dt) return;
      if (!await rConfirm((act === 'resend' ? 'Send the ' : 'Build again the ') + br + ' report of ' + dmy(dt) + '?')) return;
      var c = sb(); b.disabled = true;
      c.rpc('admin_dsr_action', { p_branch: br, p_date: dt, p_action: act }).then(function (r) {
        b.disabled = false;
        if (r.error) { toast(r.error.message, 'error'); return; }
        if (r.data && r.data.success === false) { toast(r.data.reason, 'warn'); return; }
        toast(act === 'resend' ? 'Message queued for ' + br : (r.data && r.data.already ? 'Already queued' : 'Rebuild queued on the server'), 'success');
        loadDsr();
      });
    }; });
  }
  function dsrSet(br, args, msg) {
    var c = sb(); if (!c) return;
    c.rpc('admin_dsr_set', Object.assign({ p_branch: br }, args)).then(function (r) {
      if (r.error) { toast('Could not save: ' + r.error.message, 'error'); return; }
      toast(msg, 'success'); loadDsr();
    });
  }
  function loadDsr() {
    var c = sb(); if (!c) { setTimeout(loadDsr, 500); return; }
    c.rpc('admin_dsr_board').then(function (r) {
      if (st.route !== 'r-dsr') return;
      if (r.error) { var v = view(); if (v) v.innerHTML = '<div class="r-panel"><div class="r-empty">Could not load: ' + esc(r.error.message) + '</div></div>'; return; }
      st.dsr = r.data; renderDsr();
    });
  }

  /* ------------------------------------------------------------------ shared */
  function bindCommon(v) {      // remember which lists are open across the 60 s refresh
    v.querySelectorAll('details.no-det').forEach(function (d) { d.addEventListener('toggle', function () { st.open[d.getAttribute('data-k')] = d.open; }); });
  }
  function open(route) {
    st.route = route;
    if (route === 'r-store') { renderStore(); loadStore(); } else { renderDsr(); loadDsr(); }
    if (st.timer) clearInterval(st.timer);
    st.timer = setInterval(function () {
      if (st.route !== route || window.RS_ROUTE !== route) { clearInterval(st.timer); st.timer = null; return; }
      if (document.activeElement && /INPUT|SELECT/.test(document.activeElement.tagName) && view() && view().contains(document.activeElement)) return;   // do not redraw while editing
      if (route === 'r-store') loadStore(); else loadDsr();
    }, 60000);
  }
  function hook() {
    if (typeof window.rNav !== 'function') return false;
    var orig = window.rNav;
    window.rNav = function (route) {
      if (!ROUTES[route]) { st.route = null; if (st.timer) { clearInterval(st.timer); st.timer = null; } return orig.apply(this, arguments); }
      orig.apply(this, arguments);
      window.RS_ROUTE = route;
      var lbl = document.getElementById('r-route-name'); if (lbl) lbl.textContent = ROUTES[route];
      open(route);
    };
    return true;
  }
  if (!hook()) { var n = 0, t = setInterval(function () { if (hook() || ++n > 100) clearInterval(t); }, 50); }
})();
