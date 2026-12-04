/* noc_sr.js: Store & Sales > Special Request (04/12/2026). Every Special Request of every branch, newest first:
   status (Waiting for PO / PO created / Sent / Rejected / Cancelled), who requested, pharmacist on the PO, items,
   PO numbers, reject reason. Filters by status and branch, search. Refreshes every 30 s while open.
   Data: admin_sr_list (super admin). Adds the route without touching app.js routing (same as noc_ops.js). */
(function () {
  'use strict';
  var ROUTE = 'r-sr';
  var st = { on: false, rows: null, f: 'all', br: '', q: '', open: {}, timer: null, err: null };
  var ST = { SUBMITTED: ['Waiting for PO', '#f59e0b'], PO_CREATED: ['PO created', '#60a5fa'], SENT: ['Sent', '#2ee59d'],
             REJECTED: ['Rejected', '#ff5c6c'], CANCELLED: ['Cancelled', '#8996ab'] };
  var FILTERS = [['all', 'All', function () { return true; }], ['wait', 'Waiting for PO', function (x) { return x.status === 'SUBMITTED'; }],
                 ['po', 'PO created / Sent', function (x) { return x.status === 'PO_CREATED' || x.status === 'SENT'; }],
                 ['rej', 'Rejected / Cancelled', function (x) { return x.status === 'REJECTED' || x.status === 'CANCELLED'; }]];

  function esc(v) { return window.rEsc ? window.rEsc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function hm(t) { return t ? new Date(t).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'; }
  function ago(t) {
    if (!t) return ''; var s = Math.max(0, (Date.now() - new Date(t).getTime()) / 1000);
    if (s < 90) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 172800) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' days ago';
  }
  function rm(v) { return v == null ? '' : 'RM ' + Number(v).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function who(u, n) { return String(u || '').toLowerCase() === 'mustaqim' ? 'SUPER ADMIN' : String(n || u || '—').toUpperCase(); }
  function view() { return document.getElementById('r-view-area'); }
  function sb() { return window.rSupa && window.rSupa(); }

  function render() {
    var v = view(); if (!v || !st.on) return;
    var rows = st.rows || [];
    var brs = []; rows.forEach(function (x) { if (brs.indexOf(x.branch) < 0) brs.push(x.branch); }); brs.sort();
    var flt = FILTERS.filter(function (f) { return f[0] === st.f; })[0] || FILTERS[0];
    var q = st.q.trim().toLowerCase();
    var list = rows.filter(function (x) {
      if (!flt[2](x)) return false;
      if (st.br && x.branch !== st.br) return false;
      if (!q) return true;
      var blob = [x.sr_no, x.branch, x.requested_by, x.requested_name, x.pic_name, x.ref, (x.po_nos || []).join(' ')]
        .concat((x.lines || []).map(function (l) { return (l.code || '') + ' ' + (l.desc || '') + ' ' + (l.sup || ''); })).join(' ').toLowerCase();
      return blob.indexOf(q) >= 0;
    });
    var nWait = rows.filter(FILTERS[1][2]).length, oldWait = rows.filter(function (x) { return x.status === 'SUBMITTED' && (Date.now() - new Date(x.created_at).getTime()) > 86400000; }).length;
    var h = '<div class="r-panel nh-panel"><div class="r-panel-hdr"><h3><img class="nh-ic" src="assets/icons/store_nav/special_request.webp" alt="" style="width:22px;height:22px;vertical-align:-5px;margin-right:6px">Special Request <span style="font-weight:500;color:var(--rc-text-dim);font-size:12px">· last 60 days · ' + rows.length + '</span></h3>' +
      '<div class="r-filter-bar"><input class="r-filter-input" id="sr-q" placeholder="SR no, item, pharmacist, PO…" value="' + esc(st.q) + '">' +
      '<select class="r-filter-sel" id="sr-br"><option value="">All branches</option>' + brs.map(function (b) { return '<option' + (b === st.br ? ' selected' : '') + '>' + esc(b) + '</option>'; }).join('') + '</select></div></div>';
    if (oldWait) h += '<div style="margin:0 0 12px;padding:9px 14px;border-radius:10px;background:rgba(245,158,11,.08);border:1px solid rgba(245,158,11,.3);font-size:12px;color:#fde4a8"><b style="color:#fff">' + oldWait + ' request' + (oldWait > 1 ? 's' : '') + ' waiting more than 24 hours</b> for a PO.</div>';
    h += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin:0 0 12px">' + FILTERS.map(function (f) {
      var n = rows.filter(f[2]).length, on = f[0] === st.f;
      return '<button type="button" class="r-btn-sm" data-srf="' + f[0] + '"' + (on ? ' style="border-color:#D97757;color:#D97757"' : '') + '>' + f[1] + ' (' + n + ')</button>';
    }).join('') + '</div>';
    if (st.err) h += '<div class="r-empty">Could not load: ' + esc(st.err) + '</div>';
    else if (st.rows === null) h += '<div class="r-empty"><span class="r-spin"></span> Loading…</div>';
    else if (!list.length) h += '<div class="r-empty">' + (rows.length ? 'No request in this view.' : 'No Special Request in the last 60 days.') + '</div>';
    else {
      h += '<div class="r-table-wrap"><table class="r-table"><thead><tr><th style="width:24px"></th><th>SR</th><th>Branch</th><th>Requested</th><th>Pharmacist (PO)</th><th>Items</th><th>Status</th><th>PO</th></tr></thead><tbody>';
      list.forEach(function (x) {
        var s = ST[x.status] || [x.status, '#8996ab'], lines = x.lines || [], op = !!st.open[x.id];
        var tot = lines.reduce(function (a, l) { return a + (Number(l.price) || 0) * (Number(l.qty) || 0); }, 0);
        h += '<tr data-sr="' + esc(x.id) + '" style="cursor:pointer"><td><i class="fa-solid fa-chevron-' + (op ? 'down' : 'right') + '" style="font-size:9px;color:#64748b"></i></td>' +
          '<td class="r-font-mono" style="color:#e2e8f0">' + esc(x.sr_no) + '<div style="font-size:10px;color:#64748b;font-family:var(--rc-font)">' + esc(hm(x.created_at)) + ' · ' + esc(ago(x.created_at)) + '</div></td>' +
          '<td>' + esc(x.branch) + '</td>' +
          '<td>' + esc(who(x.requested_by, x.requested_name)) + '</td>' +
          '<td>' + (x.pic_name ? esc(x.pic_name) + (x.signed ? ' <span class="r-badge r-badge-ok" style="font-size:9px">SIGNED</span>' : '') : '<span style="color:#64748b">—</span>') + '</td>' +
          '<td>' + lines.length + ' item' + (lines.length === 1 ? '' : 's') + (tot ? '<div style="font-size:10px;color:#94a3b8">' + esc(rm(tot)) + '</div>' : '') + '</td>' +
          '<td><span class="r-badge" style="background:' + s[1] + '22;color:' + s[1] + ';border:1px solid ' + s[1] + '66">' + esc(s[0]) + '</span>' +
            (x.decided_at ? '<div style="font-size:10px;color:#64748b">' + esc(hm(x.decided_at)) + (x.decided_by ? ' · ' + esc(who(x.decided_by)) : '') + '</div>' : '') + '</td>' +
          '<td class="r-font-mono" style="font-size:11px">' + esc((x.po_nos || []).join(', ') || '—') + '</td></tr>';
        if (op) {
          h += '<tr><td></td><td colspan="7" style="padding:6px 10px 12px;background:rgba(255,255,255,.015)">' +
            '<table class="r-table" style="margin:0"><thead><tr><th>Item</th><th>Supplier</th><th style="text-align:right">Qty</th><th style="text-align:right">Price</th></tr></thead><tbody>' +
            lines.map(function (l) {
              return '<tr><td>' + esc(l.desc || l.code) + '<div style="font-size:10px;color:#64748b" class="r-font-mono">' + esc(l.code || '') + '</div></td><td style="font-size:11px">' + esc(l.sup || '—') +
                '</td><td style="text-align:right">' + esc(l.qty) + ' ' + esc(l.uom || '') + '</td><td style="text-align:right">' + esc(rm(l.price)) + '</td></tr>';
            }).join('') + '</tbody></table>' +
            (x.ref ? '<div style="margin-top:8px;font-size:11.5px;color:#c9d4e3">Reference: ' + esc(x.ref) + '</div>' : '') +
            (x.reject_reason ? '<div style="margin-top:6px;font-size:11.5px;color:#ff8f9c">Reason: ' + esc(x.reject_reason) + '</div>' : '') +
            (x.device ? '<div style="margin-top:6px;font-size:10.5px;color:#64748b">PC: ' + esc(x.device) + (x.seen_at ? ' · seen by purchaser ' + esc(hm(x.seen_at)) : '') + '</div>' : '') +
            '</td></tr>';
        }
      });
      h += '</tbody></table></div>';
    }
    h += '<div style="font-size:10.5px;color:var(--rc-text-dim);margin-top:8px">Refreshes every 30 seconds · ' + nWait + ' waiting for PO. Every submit and status change is also in Live logs (app "Special Request").</div></div>';
    v.innerHTML = h;
    v.querySelectorAll('[data-srf]').forEach(function (b) { b.onclick = function () { st.f = b.getAttribute('data-srf'); render(); }; });
    v.querySelectorAll('tr[data-sr]').forEach(function (tr) { tr.onclick = function () { var id = tr.getAttribute('data-sr'); st.open[id] = !st.open[id]; render(); }; });
    var qi = document.getElementById('sr-q');
    if (qi) qi.oninput = function () { st.q = qi.value; clearTimeout(qi._t); qi._t = setTimeout(function () { render(); var n = document.getElementById('sr-q'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
    var bs = document.getElementById('sr-br'); if (bs) bs.onchange = function () { st.br = bs.value; render(); };
  }
  function load() {
    var c = sb(); if (!c) { setTimeout(load, 500); return; }
    c.rpc('admin_sr_list', { p_days: 60 }).then(function (r) {
      if (!st.on) return;
      st.err = r.error ? r.error.message : null;
      if (!r.error) st.rows = Array.isArray(r.data) ? r.data : [];
      var a = document.activeElement;
      if (a && a.id === 'sr-q') return;               // do not redraw while typing
      render();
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
      var lbl = document.getElementById('r-route-name'); if (lbl) lbl.textContent = 'Special Request';
      open();
    };
    return true;
  }
  if (!hook()) { var n = 0, t = setInterval(function () { if (hook() || ++n > 100) clearInterval(t); }, 50); }
})();
