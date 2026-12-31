/* noc_cloudshare.js: CloudShare menu (14/12/2026). Super Admin only. Every CloudShare admin task in one place.
   Overview      - homes (Rasumi, SNS, ...): login/sync status, Shared drives, storage; Rasumi Apps key + admin key; document storage switch.
   Sharing       - cross-home grants, both directions: create (group <- Shared drive, read-only or read + upload, expiry, reason),
                   extend, revoke, revoke all (emergency).
   Users         - users per home, groups, add user, suspend / reactivate, change groups.
   API Keys      - CloudShare API keys (create app key, revoke).
   Security      - banned IPs (unban) and recent security events from the CloudShare Shield.
   Upload batches- (30/12/2026) every upload: CloudShare web drag-and-drop batches and Rasumi Apps automatic filing
                   (PO Mailer, TNB, JHEV, Store, Meetings) with files sent / uploaded / failed + reason and folders auto-created.
   Activity      - every change made from this menu (cloudshare_admin_log).
   All calls go to the Supabase edge function cloudshare-admin (Super Admin JWT). It decrypts the admin key server-side and
   forwards to CloudShare /api/v1/admin/*. CloudShare stays the source of truth: if it cannot be reached nothing changes.
   Adds its routes without touching app.js routing (same pattern as noc_security.js). */
(function () {
  'use strict';
  var ROUTES = { 'r-cs-overview': 'CloudShare · Overview', 'r-cs-sharing': 'CloudShare · Cross-home Sharing', 'r-cs-users': 'CloudShare · Users & Groups',
    'r-cs-keys': 'CloudShare · API Keys', 'r-cs-security': 'CloudShare · Security', 'r-cs-uploads': 'CloudShare · Upload batches', 'r-cs-activity': 'CloudShare · Activity' };
  var st = { route: null, ov: null, grants: null, users: null, groups: null, keys: null, sec: null, log: null, err: null, keyInfo: null, appKey: null, tenant: '', q: '',
    up: null, upF: { source: '', hours: 24, email: '', failed: false }, upOpen: {}, upItems: {} };
  var G = '#34d399', Y = '#fbbf24', R = '#f87171', DIM = '#6B7A8F';

  var CSS = '' +
    '.cs-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px;margin:4px 0 14px}' +
    '.cs-card{border:1px solid rgba(255,255,255,.08);border-radius:10px;padding:14px 16px;background:rgba(255,255,255,.02)}' +
    '.cs-card h4{margin:0;font-size:14px;font-weight:700;color:var(--rc-text,#e2e8f0);display:flex;align-items:center;gap:8px}' +
    '.cs-sub{font-size:11.5px;color:#8b98ab}.cs-dim{color:#6B7A8F}' +
    '.cs-bar{height:6px;background:rgba(255,255,255,.08);border-radius:3px;margin:10px 0 4px;overflow:hidden}.cs-bar>i{display:block;height:6px;border-radius:3px;background:var(--rc-cyan,#D97757)}' +
    '.cs-kv{display:grid;grid-template-columns:140px 1fr;gap:4px 10px;font-size:12px;margin-top:8px}.cs-kv b{font-weight:500;color:#8b98ab}' +
    '.cs-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;align-items:end}' +
    '.cs-form label{display:block;font-size:11px;color:#8b98ab;margin-bottom:4px}.cs-form .r-filter-input,.cs-form select{width:100%;box-sizing:border-box}' +
    '.cs-acts{display:flex;gap:6px;flex-wrap:wrap}.cs-danger{color:#f87171!important;border-color:rgba(248,113,113,.35)!important}' +
    '.cs-pill{display:inline-block;font-size:10.5px;font-weight:600;padding:2px 8px;border-radius:999px;background:rgba(217,119,87,.14);color:var(--rc-cyan,#D97757)}' +
    '.cs-msg{font-size:12px;margin-top:8px}.cs-tenant{display:inline-flex;gap:6px;margin-left:auto}' +
    '.cs-kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin:4px 0 14px}.cs-kpis .cs-card{padding:10px 14px}.cs-kpis b{display:block;font-size:22px;font-weight:700;margin-top:2px}' +
    '.cs-src{display:inline-flex;align-items:center;gap:5px;font-size:10.5px;font-weight:600;padding:2px 8px;border-radius:999px;white-space:nowrap}' +
    '.cs-src img{width:12px;height:12px}.cs-src-web{background:rgba(217,119,87,.14);color:var(--rc-cyan,#D97757)}.cs-src-app{background:rgba(52,211,153,.12);color:#34d399}' +
    '.cs-path{max-width:460px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.cs-num{text-align:right;font-variant-numeric:tabular-nums}' +
    '.cs-det td{background:rgba(255,255,255,.02)}.cs-upf{display:flex;gap:8px;align-items:center;flex-wrap:wrap}' +
    '@media (max-width:900px){.cs-kpis{grid-template-columns:repeat(2,1fr)}.cs-path{max-width:220px}}';

  function addCss() { if (document.getElementById('cs-css')) return; var s = document.createElement('style'); s.id = 'cs-css'; s.textContent = CSS; document.head.appendChild(s); }
  function esc(v) { return window.rEsc ? window.rEsc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function view() { return document.getElementById('r-view-area'); }
  function sb() { return window.rSupa && window.rSupa(); }
  function isSA() { return typeof window.rRole === 'function' && window.rRole() === 'superadmin'; }
  function dt(ts) { if (!ts) return '—'; var d = new Date(ts); return d.toLocaleDateString('en-GB') + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
  function day(ts) { return ts ? new Date(ts).toLocaleDateString('en-GB') : '—'; }
  function tb(n) { n = Number(n || 0); if (n >= 1e12) return (n / 1e12).toFixed(2) + ' TB'; if (n >= 1e9) return (n / 1e9).toFixed(1) + ' GB'; if (n >= 1e6) return (n / 1e6).toFixed(0) + ' MB'; return n ? (n / 1e3).toFixed(0) + ' KB' : '0'; }
  function badge(txt, kind) { return '<span class="r-badge r-badge-' + kind + '">' + esc(txt) + '</span>'; }
  function tenantName(id) { var t = st.ov && (st.ov.tenants || []).filter(function (x) { return x.id === id; })[0]; return t ? t.name : String(id || '').toUpperCase(); }
  function say(msg) { if (window.rAlert) window.rAlert(msg); else alert(msg); }
  function ask(msg) { return window.rConfirm ? window.rConfirm(msg) : Promise.resolve(confirm(msg)); }
  function panel(title, icon, right) {
    return '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid ' + icon + '"></i> ' + title + '</h3>' + (right ? '<div class="r-filter-bar">' + right + '</div>' : '') + '</div>';
  }
  function loading() { return '<div class="r-empty"><span class="r-spin"></span> Loading…</div>'; }

  /* one call path: edge function cloudshare-admin */
  function call(action, params) {
    var c = sb(); if (!c) return Promise.resolve({ ok: false, error: 'Not connected' });
    return c.auth.getSession().then(function (r) {
      var tok = r && r.data && r.data.session ? r.data.session.access_token : '';
      return fetch(window.RASUMI_SUPABASE_URL_CS + '/functions/v1/cloudshare-admin', {
        method: 'POST', headers: { 'Content-Type': 'application/json', apikey: window.RASUMI_SUPABASE_ANON_CS, Authorization: 'Bearer ' + tok },
        body: JSON.stringify(Object.assign({ action: action }, params || {}))
      }).then(function (x) { return x.json(); });
    }).catch(function (e) { return { ok: false, unreachable: true, error: e.message }; });
  }
  function act(action, params, done) {
    return call(action, params).then(function (d) {
      if (!d.ok) { say((d.unreachable ? 'CloudShare unreachable. Nothing was changed.\n\n' : '') + (d.error || 'Action failed')); return d; }
      if (done) done(d);
      return d;
    });
  }
  function errBox(d) {
    if (d && d.needKey) return '<div class="r-info-box"><i class="fa-solid fa-key"></i><div>No CloudShare admin key yet. Open <b>Overview</b> and paste an <b>Admin</b> key (CloudShare → Admin → API Keys → Scope: Admin).</div></div>';
    return '<div class="r-empty">' + (d && d.unreachable ? 'CloudShare unreachable: ' : 'Could not load: ') + esc((d && d.error) || 'unknown error') + '</div>';
  }
  function guard(v) { if (isSA()) return true; v.innerHTML = panel('CLOUDSHARE', 'fa-cloud') + '<div class="r-empty">Super Admin only.</div></div>'; return false; }

  /* ───────── Overview ───────── */
  function renderOverview() {
    var v = view(); if (!v || !guard(v)) return;
    var o = st.ov, h = panel('CLOUDSHARE · HOMES', 'fa-house-flag', '<button class="r-btn-sm" onclick="rCsLoad()"><i class="fa-solid fa-rotate"></i> Refresh</button>');
    if (!o) h += loading();
    else if (!o.ok) h += errBox(o);
    else {
      h += '<div class="cs-row">' + (o.tenants || []).map(function (t) {
        var used = Number(t.usedBytes || 0), cap = Number(t.storageTb || 0) * 1e12, pct = cap ? Math.min(100, Math.max(0.5, used / cap * 100)) : 0;
        var drives = (t.drives || []).map(function (d) {
          return '<tr><td>' + esc(d.name) + '<div class="cs-sub mono">' + esc(d.driveId) + '</div></td><td style="text-align:right">' + Number(d.docs || 0).toLocaleString() + '</td><td style="text-align:right">' + tb(d.bytes) +
            '</td><td>' + (d.syncedAt ? esc(dt(d.syncedAt)) : '<span class="cs-dim">never</span>') + '</td><td><button class="r-btn-sm" onclick="rCsSync(\'' + esc(d.id) + '\')">Sync</button></td></tr>';
        }).join('');
        var pend = (t.unregisteredDrives || []).map(function (id) {
          return '<tr><td colspan="4"><span class="cs-pill">NOT REGISTERED</span> <span class="mono cs-sub">' + esc(id) + '</span></td><td><button class="r-btn-sm" onclick="rCsRegDrive(\'' + esc(t.id) + '\',\'' + esc(id) + '\')">Register</button></td></tr>';
        }).join('');
        return '<div class="cs-card"><h4><i class="fa-solid fa-house"></i> ' + esc(t.name) + ' <span class="cs-tenant">' +
          (t.loginReady ? badge('LOGIN READY', 'ok') : badge('LOGIN NOT SET UP', 'warn')) + ' ' + (t.syncConnected ? badge('SYNC OK', 'ok') : badge('SYNC NOT SIGNED IN', 'warn')) + '</span></h4>' +
          '<div class="cs-kv"><b>Domains</b><span>' + esc((t.domains || []).join(', ') || '—') + '</span><b>Sync user</b><span>' + esc(t.syncUser || '—') + '</span><b>Active users</b><span>' + Number(t.users || 0) + '</span></div>' +
          '<div class="cs-bar"><i style="width:' + pct.toFixed(1) + '%"></i></div><div class="cs-sub">' + tb(used) + ' indexed in CloudShare of ' + (t.storageTb ? t.storageTb + ' TB' : '— TB') + ' Google storage</div>' +
          '<div class="r-table-wrap" style="margin-top:10px"><table class="r-table"><thead><tr><th>Shared drive</th><th style="text-align:right">Docs</th><th style="text-align:right">Size</th><th>Last sync</th><th></th></tr></thead><tbody>' +
          (drives + pend || '<tr><td colspan="5" class="cs-dim">No Shared drives configured for this home.</td></tr>') + '</tbody></table></div></div>';
      }).join('') + '</div>';
    }
    h += '</div>';
    h += connPanel();
    h += panel('DOCUMENT STORAGE', 'fa-right-left') + '<div id="r-docstore-card"></div></div>';
    v.innerHTML = h;
    if (window.rLoadDocStore) window.rLoadDocStore();
  }
  function connPanel() {
    var k = st.keyInfo || {}, a = st.appKey || {};
    var adm = k.has_key ? (k.last_at ? '<span style="color:' + (k.last_ok ? G : R) + '">' + (k.last_ok ? 'Connected' : 'Failed') + '</span> <span class="cs-dim">' + esc(dt(k.last_at)) + ' — ' + esc(k.last_msg || '') + '</span>' : '<span class="cs-dim">Saved ' + esc(dt(k.updated_at)) + ', not tested yet</span>') : '<span style="color:' + Y + '">Not saved</span>';
    var app = a.has_password ? (a.last_login_at ? '<span style="color:' + (a.last_login_ok ? G : R) + '">' + (a.last_login_ok ? 'Connected' : 'Failed') + '</span> <span class="cs-dim">' + esc(dt(a.last_login_at)) + ' — ' + esc(a.last_login_msg || '') + '</span>' : '<span class="cs-dim">Saved, not tested yet</span>') : '<span style="color:' + Y + '">Not saved</span>';
    return panel('CONNECTION', 'fa-plug') +
      '<div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div>Keys come from CloudShare → Admin → API Keys. They are encrypted in Supabase and never shown again. The <b>Rasumi Apps key</b> (scope App) is used by every PC. The <b>Admin key</b> (scope Admin) is used only by this menu, server-side.</div></div>' +
      '<div class="cs-form" style="margin-top:12px">' +
      '<div><label>CloudShare URL</label><input class="r-filter-input" id="cs-url" value="' + esc(a.url || 'https://cloudshare.rasumigroup.my') + '"></div>' +
      '<div><label>Rasumi Apps key (scope App)</label><input class="r-filter-input" id="cs-appkey" type="password" autocomplete="new-password" placeholder="' + (a.has_password ? '•••••••• (saved)' : 'cs_…') + '"></div>' +
      '<div class="cs-acts"><button class="r-btn-sm" onclick="rCsSaveApp()">Save</button><button class="r-btn-sm" onclick="rCsTestApp()">Test</button></div></div>' +
      '<div class="cs-msg">' + app + '</div>' +
      '<div class="cs-form" style="margin-top:14px">' +
      '<div><label>Admin key (scope Admin)</label><input class="r-filter-input" id="cs-admkey" type="password" autocomplete="new-password" placeholder="' + (k.has_key ? '•••••••• (saved)' : 'cs_…') + '"></div>' +
      '<div class="cs-acts"><button class="r-btn-sm" onclick="rCsSaveAdmin()">Save</button><button class="r-btn-sm" onclick="rCsTestAdmin()">Test</button></div></div>' +
      '<div class="cs-msg">' + adm + '</div></div>';
  }
  function loadOverview() {
    var c = sb();
    var p1 = c.rpc('cloudshare_admin_key_info').then(function (r) { st.keyInfo = r.error ? {} : (r.data || [])[0] || {}; });
    var p2 = c.rpc('supplier_portal_list', {}).then(function (r) {
      var row = (r.data || []).filter(function (p) { return p.portal_key === 'cloudshare'; })[0] || {};
      st.appKey = row; window._rCsKeySaved = !!row.has_password;
    });
    var p3 = call('overview').then(function (d) { st.ov = d; });
    renderOverview();
    return Promise.all([p1, p2, p3]).then(function () { if (st.route === 'r-cs-overview') renderOverview(); });
  }
  window.rCsLoad = function () { st.ov = null; open(st.route || 'r-cs-overview'); };
  window.rCsSaveApp = function () {
    var key = (document.getElementById('cs-appkey') || {}).value || '', url = (document.getElementById('cs-url') || {}).value || '';
    sb().rpc('supplier_portal_set', { p_portal_key: 'cloudshare', p_url: url, p_username: (st.appKey && st.appKey.username) || 'Rasumi Apps', p_password: key || null })
      .then(function (r) { if (r.error) return say('Save failed: ' + r.error.message); loadOverview(); });
  };
  window.rCsTestApp = function () {
    sb().auth.getSession().then(function (r) {
      var tok = r && r.data && r.data.session ? r.data.session.access_token : '';
      return fetch(window.RASUMI_SUPABASE_URL_CS + '/functions/v1/cloudshare-test', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: window.RASUMI_SUPABASE_ANON_CS, Authorization: 'Bearer ' + tok }, body: '{}' }).then(function (x) { return x.json(); });
    }).then(function (d) { if (!d.ok) say(d.message || 'Test failed'); loadOverview(); }).catch(function (e) { say('Test failed: ' + e.message); });
  };
  window.rCsSaveAdmin = function () {
    var key = (document.getElementById('cs-admkey') || {}).value || '';
    if (!key) return say('Paste the Admin key first.');
    sb().rpc('cloudshare_admin_key_set', { p_key: key }).then(function (r) { if (r.error) return say('Save failed: ' + r.error.message); window.rCsTestAdmin(); });
  };
  window.rCsTestAdmin = function () { call('test').then(function (d) { if (!d.ok) say((d.unreachable ? 'CloudShare unreachable: ' : '') + (d.error || 'Test failed')); loadOverview(); }); };
  window.rCsSync = function (id) { act('drive_sync', { id: id }, function () { say('Sync scheduled. It runs within a few minutes.'); }); };
  window.rCsRegDrive = function (tenant, driveId) {
    (window.rAsk ? window.rAsk('Name for this Shared drive (as shown in CloudShare):', '') : Promise.resolve(prompt('Name for this Shared drive:'))).then(function (name) {
      if (!name) return;
      act('drive_register', { tenant: tenant, driveId: driveId, name: name }, function () { say('Registered. First sync is running.'); loadOverview(); });
    });
  };

  /* ───────── Cross-home sharing ───────── */
  function renderSharing() {
    var v = view(); if (!v || !guard(v)) return;
    var h = panel('CROSS-HOME SHARING', 'fa-share-nodes', '<button class="r-btn-sm" onclick="rCsLoad()"><i class="fa-solid fa-rotate"></i> Refresh</button><button class="r-btn-sm cs-danger" onclick="rCsRevokeAll()"><i class="fa-solid fa-ban"></i> Revoke all</button>');
    h += '<div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div>A grant lets a <b>group from one home</b> open a <b>Shared drive of the other home</b> inside CloudShare. Both directions are allowed. Every grant needs a reason and an expiry date, and every access is logged and sent to Sentinel. Users keep logging in to their own home only.</div></div>';
    var g = st.grants;
    if (!g) h += loading();
    else if (!g.ok) h += errBox(g);
    else {
      var rows = g.grants || [];
      if (!rows.length) h += '<div class="r-empty">No cross-home grants yet.</div>';
      else {
        h += '<div class="r-table-wrap" style="margin-top:10px"><table class="r-table"><thead><tr><th>Shared drive (owner)</th><th>Shared with (group)</th><th>Access</th><th>Expires</th><th>Status</th><th>Reason</th><th></th></tr></thead><tbody>';
        rows.forEach(function (x) {
          var exp = new Date(x.expires_at), soon = x.status === 'ACTIVE' && exp - Date.now() < 14 * 864e5;
          var stB = x.status === 'ACTIVE' ? (soon ? badge('EXPIRES SOON', 'warn') : badge('ACTIVE', 'ok')) : x.status === 'EXPIRED' ? badge('EXPIRED', 'warn') : badge(x.status, 'err');
          h += '<tr><td>' + esc(x.repository_name) + '<div class="cs-sub">' + esc(tenantName(x.source_tenant)) + '</div></td>' +
            '<td>' + esc(x.group_name) + '<div class="cs-sub">' + esc(tenantName(x.target_tenant)) + ' · ' + Number(x.members || 0) + ' member(s)</div></td>' +
            '<td>' + (x.access === 'CONTRIBUTOR' ? 'Read + upload' : 'Read-only') + '</td><td>' + esc(day(x.expires_at)) + '</td><td>' + stB + '</td>' +
            '<td class="cs-sub" style="max-width:240px">' + esc(x.reason) + '<div class="cs-dim">by ' + esc(x.created_by_email) + ' · ' + esc(day(x.created_at)) + '</div></td>' +
            '<td>' + (x.status === 'ACTIVE' ? '<div class="cs-acts"><button class="r-btn-sm" onclick="rCsExtend(\'' + x.id + '\')">Extend</button><button class="r-btn-sm cs-danger" onclick="rCsRevoke(\'' + x.id + '\')">Revoke</button></div>' : '') + '</td></tr>';
        });
        h += '</tbody></table></div>';
      }
    }
    h += '</div>' + grantForm();
    v.innerHTML = h;
  }
  function grantForm() {
    var o = st.ov, gs = st.groups;
    if (!o || !o.ok || !gs) return panel('NEW GRANT', 'fa-plus') + loading() + '</div>';
    var ts = o.tenants || [];
    if (ts.length < 2) return panel('NEW GRANT', 'fa-plus') + '<div class="r-empty">Only one home is configured. Add the second home (SNS) on the server first.</div></div>';
    var drives = [], grp = [];
    ts.forEach(function (t) { (t.drives || []).forEach(function (d) { drives.push('<option value="' + esc(d.id) + '" data-t="' + esc(t.id) + '">' + esc(t.name + ' · ' + d.name) + '</option>'); }); });
    gs.forEach(function (g) { grp.push('<option value="' + esc(g.id) + '" data-t="' + esc(g.tenant_id) + '">' + esc(tenantName(g.tenant_id) + ' · ' + g.name) + ' (' + Number(g.members || 0) + ')</option>'); });
    return panel('NEW GRANT', 'fa-plus') + '<div class="cs-form">' +
      '<div><label>Shared drive (source home)</label><select class="r-filter-input" id="cs-g-drive">' + drives.join('') + '</select></div>' +
      '<div><label>Shared with group (other home)</label><select class="r-filter-input" id="cs-g-group">' + grp.join('') + '</select></div>' +
      '<div><label>Access</label><select class="r-filter-input" id="cs-g-access"><option value="VIEWER">Read-only</option><option value="CONTRIBUTOR">Read + upload</option></select></div>' +
      '<div><label>Expires after</label><select class="r-filter-input" id="cs-g-days"><option value="30">30 days</option><option value="90" selected>90 days</option><option value="180">180 days</option><option value="365">365 days</option></select></div></div>' +
      '<div style="margin-top:10px"><label class="cs-sub">Reason (saved to the audit log)</label><input class="r-filter-input" id="cs-g-reason" style="width:100%;box-sizing:border-box" maxlength="300" placeholder="Monthly consolidated report review"></div>' +
      '<div class="cs-acts" style="justify-content:flex-end;margin-top:10px"><button class="r-btn-sm" style="background:var(--rc-cyan,#D97757);border-color:var(--rc-cyan,#D97757);color:#fff" onclick="rCsGrant()">Create grant</button></div></div>';
  }
  function loadSharing() {
    var p = [call('grants').then(function (d) { st.grants = d; }), call('users').then(function (d) { if (d.ok) { st.users = d.users; st.groups = d.groups; } })];
    if (!st.ov) p.push(call('overview').then(function (d) { st.ov = d; }));
    renderSharing();
    return Promise.all(p).then(function () { if (st.route === 'r-cs-sharing') renderSharing(); });
  }
  window.rCsGrant = function () {
    var g = function (id) { var e = document.getElementById(id); return e ? e.value : ''; };
    var dSel = document.getElementById('cs-g-drive'), gSel = document.getElementById('cs-g-group');
    var dT = dSel && dSel.selectedOptions[0] ? dSel.selectedOptions[0].getAttribute('data-t') : '', gT = gSel && gSel.selectedOptions[0] ? gSel.selectedOptions[0].getAttribute('data-t') : '';
    if (dT && dT === gT) return say('The group and the Shared drive are in the same home. Choose a group from the other home.');
    var reason = g('cs-g-reason').trim();
    if (reason.length < 5) return say('Enter a reason (at least 5 characters).');
    var access = g('cs-g-access');
    var msg = 'Give ' + (gSel.selectedOptions[0] || {}).textContent + '\n' + (access === 'CONTRIBUTOR' ? 'READ + UPLOAD' : 'read-only') + ' access to ' + (dSel.selectedOptions[0] || {}).textContent + '\nfor ' + g('cs-g-days') + ' days?';
    ask(msg).then(function (yes) {
      if (!yes) return;
      act('grant_create', { repositoryId: g('cs-g-drive'), groupId: g('cs-g-group'), access: access, days: Number(g('cs-g-days')), reason: reason }, function () { st.grants = null; loadSharing(); });
    });
  };
  window.rCsExtend = function (id) {
    (window.rAsk ? window.rAsk('Extend by how many days? (1-365)', '90') : Promise.resolve(prompt('Extend by days', '90'))).then(function (v) {
      if (!v) return; act('grant_extend', { id: id, days: Number(v) }, function () { loadSharing(); });
    });
  };
  window.rCsRevoke = function (id) {
    ask('Revoke this grant now? Members lose access immediately.').then(function (yes) { if (yes) act('grant_revoke', { id: id }, function () { loadSharing(); }); });
  };
  window.rCsRevokeAll = function () {
    (window.rAsk ? window.rAsk('Emergency: revoke ALL cross-home access now.\nType REVOKE ALL to confirm.', '') : Promise.resolve(prompt('Type REVOKE ALL'))).then(function (v) {
      if (v !== 'REVOKE ALL') return;
      act('grant_revoke_all', { confirm: 'REVOKE ALL' }, function (d) { say('Revoked ' + (d.revoked || 0) + ' grant(s).'); loadSharing(); });
    });
  };

  /* ───────── Users & groups ───────── */
  function renderUsers() {
    var v = view(); if (!v || !guard(v)) return;
    var ts = (st.ov && st.ov.ok && st.ov.tenants) || [];
    var tabs = '<select class="r-filter-input" onchange="rCsTenant(this.value)" style="width:auto"><option value="">All homes</option>' + ts.map(function (t) { return '<option value="' + esc(t.id) + '"' + (st.tenant === t.id ? ' selected' : '') + '>' + esc(t.name) + '</option>'; }).join('') + '</select>' +
      '<input class="r-filter-input" placeholder="Search name or email" value="' + esc(st.q) + '" oninput="rCsQ(this.value)" style="width:200px">';
    var h = panel('USERS', 'fa-users', tabs + '<button class="r-btn-sm" onclick="rCsLoad()"><i class="fa-solid fa-rotate"></i> Refresh</button>');
    if (!st.users) h += st.err ? errBox(st.err) : loading();
    else {
      var q = st.q.toLowerCase();
      var list = st.users.filter(function (u) { return (!st.tenant || u.tenant_id === st.tenant) && (!q || (u.display_name + ' ' + u.email).toLowerCase().indexOf(q) >= 0); });
      h += '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>User</th><th>Home</th><th>Groups</th><th>Role</th><th>Status</th><th>Last login</th><th></th></tr></thead><tbody>' +
        list.map(function (u) {
          var grp = (u.groups || []).map(function (g) { return esc(g.name); }).join(', ') || '<span class="cs-dim">—</span>';
          return '<tr><td>' + esc(u.display_name) + '<div class="cs-sub">' + esc(u.email) + '</div></td><td>' + esc(tenantName(u.tenant_id)) + '</td><td class="cs-sub">' + grp + '</td><td>' + esc(u.portal_role) + '</td>' +
            '<td>' + (u.status === 'ACTIVE' ? badge('ACTIVE', 'ok') : badge(u.status, 'warn')) + '</td><td class="cs-sub">' + esc(dt(u.last_login)) + '</td>' +
            '<td><div class="cs-acts"><button class="r-btn-sm" onclick="rCsGroups(\'' + u.id + '\')">Groups</button>' +
            (u.status === 'ACTIVE' ? '<button class="r-btn-sm cs-danger" onclick="rCsStatus(\'' + u.id + '\',\'SUSPENDED\')">Suspend</button>' : '<button class="r-btn-sm" onclick="rCsStatus(\'' + u.id + '\',\'ACTIVE\')">Reactivate</button>') + '</div></td></tr>';
        }).join('') + '</tbody></table></div><div class="cs-sub" style="margin-top:6px">' + list.length + ' user(s)</div>';
    }
    h += '</div>';
    var gs = st.groups || [];
    h += panel('GROUPS', 'fa-people-group') + '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>Group</th><th>ID</th><th>Home</th><th style="text-align:right">Members</th></tr></thead><tbody>' +
      gs.filter(function (g) { return !st.tenant || g.tenant_id === st.tenant; }).map(function (g) { return '<tr><td>' + esc(g.name) + '</td><td class="mono cs-sub">' + esc(g.id) + '</td><td>' + esc(tenantName(g.tenant_id)) + '</td><td style="text-align:right">' + Number(g.members || 0) + '</td></tr>'; }).join('') +
      '</tbody></table></div>' +
      '<div class="cs-form" style="margin-top:12px"><div><label>Home</label><select class="r-filter-input" id="cs-ng-t">' + ts.map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(t.name) + '</option>'; }).join('') + '</select></div>' +
      '<div><label>Group ID (a-z 0-9 . _ -)</label><input class="r-filter-input" id="cs-ng-id" placeholder="sns-finance"></div><div><label>Group name</label><input class="r-filter-input" id="cs-ng-name" placeholder="SNS Finance"></div>' +
      '<div class="cs-acts"><button class="r-btn-sm" onclick="rCsNewGroup()">Add group</button></div></div></div>';
    h += panel('ADD USER', 'fa-user-plus') + '<div class="cs-form">' +
      '<div><label>Company email (home follows the domain)</label><input class="r-filter-input" id="cs-nu-email" placeholder="name@sns-domain.com.my"></div>' +
      '<div><label>Display name</label><input class="r-filter-input" id="cs-nu-name"></div>' +
      '<div><label>Clearance</label><select class="r-filter-input" id="cs-nu-cl"><option value="1">1 Internal</option><option value="2">2 Confidential</option><option value="3">3 Patient</option></select></div>' +
      '<div><label>Group</label><select class="r-filter-input" id="cs-nu-g"><option value="">(none)</option>' + gs.map(function (g) { return '<option value="' + esc(g.id) + '">' + esc(tenantName(g.tenant_id) + ' · ' + g.name) + '</option>'; }).join('') + '</select></div>' +
      '<div class="cs-acts"><button class="r-btn-sm" onclick="rCsNewUser()">Add user</button></div></div>' +
      '<div class="cs-sub" style="margin-top:6px">The user signs in with their own Google account. A user can only join groups of their own home; use Cross-home Sharing to give access to the other home.</div></div>';
    v.innerHTML = h;
  }
  function loadUsers() {
    var p = [call('users').then(function (d) { if (d.ok) { st.users = d.users; st.groups = d.groups; st.err = null; } else st.err = d; })];
    if (!st.ov) p.push(call('overview').then(function (d) { st.ov = d; }));
    renderUsers();
    return Promise.all(p).then(function () { if (st.route === 'r-cs-users') renderUsers(); });
  }
  window.rCsTenant = function (t) { st.tenant = t; renderUsers(); };
  window.rCsQ = function (q) { st.q = q; clearTimeout(st._qt); st._qt = setTimeout(function () { renderUsers(); var e = document.querySelector('[oninput="rCsQ(this.value)"]'); if (e) { e.focus(); e.setSelectionRange(q.length, q.length); } }, 250); };
  window.rCsStatus = function (id, s) {
    ask(s === 'SUSPENDED' ? 'Suspend this user? They are signed out and lose access immediately.' : 'Reactivate this user?').then(function (yes) { if (yes) act('user_update', { id: id, status: s }, function () { loadUsers(); }); });
  };
  window.rCsGroups = function (id) {
    var u = (st.users || []).filter(function (x) { return x.id === id; })[0]; if (!u) return;
    var own = (st.groups || []).filter(function (g) { return g.tenant_id === u.tenant_id; });
    var cur = (u.groups || []).map(function (g) { return g.id; }).join(', ');
    (window.rAsk ? window.rAsk('Groups for ' + u.display_name + ' (comma separated IDs).\nAvailable in ' + tenantName(u.tenant_id) + ': ' + own.map(function (g) { return g.id; }).join(', '), cur) : Promise.resolve(prompt('Groups', cur))).then(function (v) {
      if (v === null || v === undefined) return;
      var ids = String(v).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      act('user_update', { id: id, groups: ids }, function () { loadUsers(); });
    });
  };
  window.rCsNewGroup = function () {
    var g = function (id) { var e = document.getElementById(id); return e ? e.value.trim() : ''; };
    act('group_create', { tenant: g('cs-ng-t'), id: g('cs-ng-id'), name: g('cs-ng-name') }, function () { loadUsers(); });
  };
  window.rCsNewUser = function () {
    var g = function (id) { var e = document.getElementById(id); return e ? e.value.trim() : ''; };
    act('user_create', { email: g('cs-nu-email'), displayName: g('cs-nu-name'), clearance: Number(g('cs-nu-cl')), groups: g('cs-nu-g') ? [g('cs-nu-g')] : [] }, function () { loadUsers(); });
  };

  /* ───────── API keys ───────── */
  function renderKeys() {
    var v = view(); if (!v || !guard(v)) return;
    var h = panel('CLOUDSHARE API KEYS', 'fa-key', '<button class="r-btn-sm" onclick="rCsLoad()"><i class="fa-solid fa-rotate"></i> Refresh</button>');
    var k = st.keys;
    if (!k) h += loading();
    else if (!k.ok) h += errBox(k);
    else h += '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>Name</th><th>Scope</th><th>Acts as</th><th>Created</th><th>Last used</th><th>Status</th><th></th></tr></thead><tbody>' +
      (k.keys || []).map(function (x) {
        return '<tr><td>' + esc(x.name) + '</td><td>' + (x.scope === 'admin' ? '<span class="cs-pill">ADMIN</span>' : 'App') + '</td><td class="cs-sub">' + esc(x.acting_as) + '</td><td class="cs-sub">' + esc(dt(x.created_at)) + '</td><td class="cs-sub">' + esc(dt(x.last_used_at)) + '</td>' +
          '<td>' + (x.active ? badge('ACTIVE', 'ok') : badge('REVOKED', 'err')) + '</td><td>' + (x.active ? '<button class="r-btn-sm cs-danger" onclick="rCsKeyRevoke(' + Number(x.id) + ')">Revoke</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<div class="cs-form" style="margin-top:12px"><div><label>New App key name</label><input class="r-filter-input" id="cs-nk" placeholder="Rasumi Apps (all PCs)"></div><div class="cs-acts"><button class="r-btn-sm" onclick="rCsKeyNew()">Create App key</button></div></div>' +
      '<div class="cs-sub" style="margin-top:6px">Admin-scope keys are created in CloudShare itself (Admin → API Keys) so a stolen Admin Console session cannot mint new admin keys.</div>';
    v.innerHTML = h + '</div>';
  }
  function loadKeys() { renderKeys(); return call('keys').then(function (d) { st.keys = d; if (st.route === 'r-cs-keys') renderKeys(); }); }
  window.rCsKeyRevoke = function (id) { ask('Revoke API key #' + id + '? Anything using it stops working immediately.').then(function (y) { if (y) act('key_revoke', { id: id }, function () { loadKeys(); }); }); };
  window.rCsKeyNew = function () {
    var n = (document.getElementById('cs-nk') || {}).value || '';
    if (!n.trim()) return say('Enter a name for the key.');
    act('key_create', { name: n.trim() }, function (d) {
      ask('New App key created. It is shown only once:\n\n' + d.key + '\n\nUse it as the Rasumi Apps key now? (saved encrypted; all PCs follow within a minute)').then(function (use) {
        if (!use) { loadKeys(); return; }
        sb().rpc('supplier_portal_set', { p_portal_key: 'cloudshare', p_url: (st.appKey && st.appKey.url) || 'https://cloudshare.rasumigroup.my', p_username: (st.appKey && st.appKey.username) || 'Rasumi Apps', p_password: d.key })
          .then(function (r) { say(r.error ? 'Save failed: ' + r.error.message : 'Saved as the Rasumi Apps key.'); loadKeys(); });
      });
    });
  };

  /* ───────── Security ───────── */
  function renderSecurity() {
    var v = view(); if (!v || !guard(v)) return;
    var h = panel('CLOUDSHARE SHIELD', 'fa-shield-halved', '<button class="r-btn-sm" onclick="rCsLoad()"><i class="fa-solid fa-rotate"></i> Refresh</button>');
    var s = st.sec;
    if (!s) h += loading();
    else if (!s.ok) h += errBox(s);
    else {
      h += '<div class="cs-sub" style="margin:4px 0 8px">Banned IPs (staff IPs are never banned automatically)</div>';
      h += (s.banned || []).length ? '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>IP</th><th>Banned until</th><th>Bans</th><th>Reason</th><th></th></tr></thead><tbody>' +
        s.banned.map(function (b) { return '<tr><td class="mono">' + esc(b.ip) + '</td><td>' + esc(dt(b.banned_until)) + '</td><td>' + Number(b.ban_count || 0) + '</td><td class="cs-sub">' + esc(b.ban_reason || '') + '</td><td><button class="r-btn-sm" onclick="rCsUnban(\'' + esc(b.ip) + '\')">Unban</button></td></tr>'; }).join('') +
        '</tbody></table></div>' : '<div class="r-empty">No banned IPs.</div>';
      h += '<div class="cs-sub" style="margin:14px 0 8px">Recent security events</div><div class="r-table-wrap"><table class="r-table"><thead><tr><th>Time</th><th>Kind</th><th>Severity</th><th>IP</th><th>Path</th><th>User</th></tr></thead><tbody>' +
        (s.events || []).map(function (e) { return '<tr><td class="cs-sub">' + esc(dt(e.ts)) + '</td><td>' + esc(e.kind) + '</td><td>' + badge(String(e.severity).toUpperCase(), e.severity === 'high' ? 'err' : 'warn') + '</td><td class="mono">' + esc(e.ip) + '</td><td class="mono cs-sub">' + esc(e.path || '') + '</td><td class="cs-sub">' + esc(e.email || '') + '</td></tr>'; }).join('') +
        '</tbody></table></div>';
    }
    v.innerHTML = h + '</div>';
  }
  function loadSecurity() { renderSecurity(); return call('security').then(function (d) { st.sec = d; if (st.route === 'r-cs-security') renderSecurity(); }); }
  window.rCsUnban = function (ip) { ask('Unban ' + ip + '?').then(function (y) { if (y) act('unban', { ip: ip }, function () { loadSecurity(); }); }); };

  /* ───────── Upload batches (30/12/2026) ───────── */
  var UP_ST = { ok: ['UPLOADED', 'ok'], updated: ['NEW VERSION', 'ok'], skipped: ['SKIPPED', 'warn'], failed: ['FAILED', 'err'], created: ['FOLDER CREATED', 'warn'], existing: ['FOLDER', 'ok'] };
  function srcPill(s) {
    return s === 'app' ? '<span class="cs-src cs-src-app"><img src="assets/icons/apps/po_mailer.webp" alt="">Rasumi Apps</span>'
      : '<span class="cs-src cs-src-web"><img src="assets/icons/admin_monitor/documents.webp" alt="">CloudShare web</span>';
  }
  function upItemsTable(items) {
    if (!items) return '<div class="r-empty"><span class="r-spin"></span> Loading…</div>';
    if (!items.length) return '<div class="cs-sub">No file list was saved for this batch.</div>';
    return '<table class="r-table"><thead><tr><th>File</th><th>Folder</th><th>Status</th><th>Reason</th><th class="cs-num">Tries</th></tr></thead><tbody>' +
      items.map(function (x) {
        var m = UP_ST[x.status] || [String(x.status || '').toUpperCase(), 'warn'];
        return '<tr><td>' + esc(x.name) + '</td><td class="cs-sub cs-path" title="' + esc(x.dir || '') + '">' + esc(x.dir || '—') + '</td><td>' + badge(m[0], m[1]) +
          '</td><td' + (x.status === 'failed' ? ' style="color:' + R + '"' : ' class="cs-sub"') + '>' + esc(x.reason || '—') + '</td><td class="cs-num">' + (x.tries ? Number(x.tries) : '—') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  function renderUploads() {
    var v = view(); if (!v || !guard(v)) return;
    var f = st.upF, d = st.up;
    var sel = function (id, opts, cur) { return '<select class="r-filter-input" id="' + id + '" onchange="rCsUpFilter()">' + opts.map(function (o) { return '<option value="' + o[0] + '"' + (String(o[0]) === String(cur) ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>'; };
    var right = '<div class="cs-upf">' + sel('cs-up-src', [['', 'All sources'], ['web', 'CloudShare web'], ['app', 'Rasumi Apps']], f.source) +
      sel('cs-up-h', [[24, 'Last 24 hours'], [168, 'Last 7 days'], [720, 'Last 30 days']], f.hours) +
      '<input class="r-filter-input" id="cs-up-who" placeholder="Staff e-mail or name" value="' + esc(f.email) + '" onkeydown="if(event.key===\'Enter\')rCsUpFilter()">' +
      '<label class="cs-sub" style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="cs-up-fail"' + (f.failed ? ' checked' : '') + ' onchange="rCsUpFilter()"> Failed only</label>' +
      '<button class="r-btn-sm" onclick="rCsLoad()"><img src="assets/icons/ui2/refresh.webp" alt="" style="width:13px;height:13px;vertical-align:-2px"> Refresh</button></div>';
    var h = '<div class="r-panel"><div class="r-panel-hdr"><h3><img src="assets/icons/admin/publish.webp" alt="" style="width:16px;height:16px;vertical-align:-2px"> CLOUDSHARE UPLOAD BATCHES</h3>' + right + '</div>';
    if (!d) h += loading();
    else if (!d.ok) h += errBox(d);
    else {
      var b = d.batches || [], sum = function (k) { return b.reduce(function (a, x) { return a + Number((x.summary || {})[k] || 0); }, 0); };
      var failed = sum('failed'), fc = sum('foldersCreated');
      var hl = f.hours >= 720 ? '30 days' : f.hours >= 168 ? '7 days' : '24h';
      h += '<div class="cs-kpis"><div class="cs-card"><span class="cs-sub">Batches (' + hl + ')</span><b>' + b.length + '</b></div>' +
        '<div class="cs-card"><span class="cs-sub">Files sent</span><b>' + sum('total').toLocaleString() + '</b></div>' +
        '<div class="cs-card"><span class="cs-sub">Uploaded</span><b style="color:' + G + '">' + (sum('ok') + sum('updated')).toLocaleString() + '</b></div>' +
        '<div class="cs-card"><span class="cs-sub">Failed</span><b style="color:' + (failed ? R : DIM) + '">' + failed.toLocaleString() + '</b></div>' +
        '<div class="cs-card"><span class="cs-sub">Folders auto-created</span><b style="color:' + (fc ? Y : DIM) + '">' + fc.toLocaleString() + '</b></div></div>';
      if (!b.length) h += '<div class="r-empty">No uploads in this period.</div>';
      else h += '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>Time</th><th>Source</th><th>Staff</th><th>Folder</th><th class="cs-num">Files</th><th class="cs-num">Uploaded</th><th class="cs-num">Failed</th><th>Result</th><th></th></tr></thead><tbody>' +
        b.map(function (x) {
          var s = x.summary || {}, src = x.source === 'app' ? 'app' : 'web', open = !!st.upOpen[x.id];
          var nf = Number(s.failed || 0), folder = String(x.title || '').replace(/^(Upload|Rasumi Apps) · /, '');
          var res = nf ? badge(nf + ' FAILED', 'err') : Number(s.total || 0) ? badge('ALL OK', 'ok') : badge('FOLDERS ONLY', 'warn');
          var r = '<tr><td class="cs-sub" style="white-space:nowrap">' + esc(dt(x.created_at)) + '</td><td>' + srcPill(src) + '</td><td>' + esc(x.display_name || '') +
            '<div class="cs-sub">' + esc(src === 'app' ? (x.key_name || 'Rasumi Apps') : (x.email || '')) + '</div></td><td><b>' + esc(folder) + '</b><div class="cs-sub cs-path" title="' + esc(s.path || '') + '">' + esc(s.path || '') + '</div>' +
            (Number(s.foldersCreated || 0) ? '<div class="cs-sub" style="color:' + Y + '">' + Number(s.foldersCreated) + ' new folder(s) created</div>' : '') + '</td>' +
            '<td class="cs-num">' + Number(s.total || 0) + '</td><td class="cs-num" style="color:' + G + '">' + (Number(s.ok || 0) + Number(s.updated || 0)) + '</td><td class="cs-num" style="color:' + (nf ? R : DIM) + '">' + nf + '</td>' +
            '<td>' + res + '</td><td><button class="r-btn-sm" onclick="rCsUpDet(\'' + esc(x.id) + '\')">' + (open ? 'Hide' : 'Details') + '</button></td></tr>';
          if (open) r += '<tr class="cs-det"><td colspan="9">' + upItemsTable(src === 'app' ? (x.items || []) : st.upItems[x.id]) + '</td></tr>';
          return r;
        }).join('') + '</tbody></table></div>';
    }
    v.innerHTML = h + '<div class="cs-sub" style="margin-top:8px">CloudShare web = drag-and-drop by staff (failed files are retried up to 3 times before they are listed). Rasumi Apps = automatic filing (PO Mailer, TNB, JHEV, Store invoices, Meetings), one batch per person per job (files within 10 minutes), including folders it had to create.</div></div>';
  }
  function loadUploads() {
    renderUploads();
    var f = st.upF;
    return call('uploads', { hours: f.hours, source: f.source || undefined, email: f.email || undefined, failed: f.failed || undefined }).then(function (d) {
      st.up = d; if (st.route === 'r-cs-uploads') renderUploads();
    });
  }
  window.rCsUpFilter = function () {
    var g = function (id) { return document.getElementById(id); };
    st.upF = { source: (g('cs-up-src') || {}).value || '', hours: Number((g('cs-up-h') || {}).value) || 24, email: ((g('cs-up-who') || {}).value || '').trim(), failed: !!(g('cs-up-fail') || {}).checked };
    st.up = null; st.upOpen = {}; loadUploads();
  };
  window.rCsUpDet = function (id) {
    st.upOpen[id] = !st.upOpen[id];
    var x = ((st.up && st.up.batches) || []).filter(function (b) { return b.id === id; })[0];
    if (st.upOpen[id] && x && x.source !== 'app' && !st.upItems[id]) {
      if (x.items) st.upItems[id] = x.items;
      else call('upload_items', { id: id }).then(function (d) { st.upItems[id] = d && d.ok ? (d.items || []) : []; if (st.route === 'r-cs-uploads') renderUploads(); });
    }
    renderUploads();
  };

  /* ───────── Activity ───────── */
  function renderActivity() {
    var v = view(); if (!v || !guard(v)) return;
    var h = panel('CLOUDSHARE ADMIN ACTIVITY', 'fa-clock-rotate-left', '<button class="r-btn-sm" onclick="rCsLoad()"><i class="fa-solid fa-rotate"></i> Refresh</button>');
    var l = st.log;
    if (!l) h += loading();
    else if (!l.length) h += '<div class="r-empty">No changes made from this menu yet.</div>';
    else h += '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>Time</th><th>By</th><th>Action</th><th>Result</th><th>Detail</th></tr></thead><tbody>' +
      l.map(function (x) {
        var d = x.detail || {}, parts = [];
        Object.keys(d).forEach(function (k) { if (k !== 'ms') parts.push(k + ': ' + (typeof d[k] === 'object' ? JSON.stringify(d[k]) : d[k])); });
        return '<tr><td class="cs-sub" style="white-space:nowrap">' + esc(dt(x.at)) + '</td><td class="cs-sub">' + esc(x.actor_email || '') + '</td><td>' + esc(String(x.action).replace(/_/g, ' ')) + '</td><td>' + (x.ok ? badge('OK', 'ok') : badge('FAILED', 'err')) + '</td><td class="cs-sub" style="max-width:420px">' + esc(parts.join(' · ')) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    v.innerHTML = h + '<div class="cs-sub" style="margin-top:8px">CloudShare keeps its own audit log of every file opened; this list shows changes made from the Admin Console.</div></div>';
  }
  function loadActivity() { renderActivity(); return sb().rpc('cloudshare_admin_log_list', { p_limit: 200 }).then(function (r) { st.log = r.error ? [] : (r.data || []); if (st.route === 'r-cs-activity') renderActivity(); }); }

  /* ───────── routing ───────── */
  function open(route) {
    addCss(); st.route = route;
    ({ 'r-cs-overview': loadOverview, 'r-cs-sharing': loadSharing, 'r-cs-users': loadUsers, 'r-cs-keys': loadKeys, 'r-cs-security': loadSecurity, 'r-cs-uploads': loadUploads, 'r-cs-activity': loadActivity }[route])();
  }
  function hook() {
    if (typeof window.rNav !== 'function' || typeof window.rSupa !== 'function' || !window.RASUMI_SUPABASE_URL_CS) return false;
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
