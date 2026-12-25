/* SaaS Clients (20/12/2026, owner-approved phase 1) – manage the e-Tender companies that sign up (Free / VIP).
   Reads: saas_admin(fn, args). Changes: saas_admin_act(action, data). Both refuse anyone who is not the Admin Console
   Super Admin (_is_admin_console_superadmin). Every change is written to saas_audit by the database. */
(function () {
  'use strict';
  var SB_URL = 'https://seqlkwdghibmsfkbuwqq.supabase.co', SB_KEY = 'sb_publishable_BotuzQAIly3eTShpQ_Lmtg_Y9_QlyDp';
  var IC = '../rasumi apps/assets/icons/';
  var sb = window.supabase.createClient(SB_URL, SB_KEY);     // same browser sign-in as the Admin Console (same address)
  var $ = function (id) { return document.getElementById(id); };
  var st = { view: 'dashboard', q: '', cache: {}, client: null, ctab: 'overview', reqf: 'new' };
  var NAV = [
    ['MANAGE', [['dashboard', 'Dashboard', 'admin_monitor/house'], ['clients', 'Clients (companies)', 'admin_monitor/users'], ['users', 'Client users', 'app_users'],
                ['plans', 'Plans & features', 'apps/settings'], ['subs', 'Subscriptions', 'admin_monitor/report']]],
    ['GROW & SUPPORT', [['requests', 'Requests', 'send'], ['announcements', 'Announcements', 'admin/announcement'], ['usage', 'Usage & analytics', 'exec/net_sales']]],
    ['MONEY', [['billing', 'Billing', 'admin_monitor/documents', 'Phase 2']]],
    ['CONTROL', [['security', 'Security', 'store_nav/security'], ['audit', 'Audit log', 'admin_monitor/audit'], ['settings', 'SaaS settings', 'apps/settings']]]
  ];
  var PLAN_B = { vvip: 'b-v', vip: 'b-ok', free: 'b-w', guest: 'b-n' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function img(p, w) { return '<img src="' + IC + p + '.webp" alt="" style="width:' + (w || 15) + 'px;height:' + (w || 15) + 'px" onerror="this.remove()">'; }
  function dt(t, withTime) {
    if (!t) return '—'; var d = new Date(t); if (isNaN(d)) return '—';
    var s = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
    return withTime ? s + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : s;
  }
  function ago(t) { if (!t) return 'Never'; var s = (Date.now() - new Date(t).getTime()) / 1000; if (s < 90) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' days ago'; }
  function rm(n) { return 'RM ' + Number(n || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function plan(p) { return '<span class="bd ' + (PLAN_B[p] || 'b-n') + '">' + esc(String(p || '').toUpperCase()) + '</span>'; }
  function toast(msg, bad) { var t = $('sx-toast'); t.textContent = msg; t.className = 'sx-toast' + (bad ? ' bad' : ''); clearTimeout(t._t); t._t = setTimeout(function () { t.className = 'sx-toast hidden'; }, 3200); }

  async function get(fn, args) {
    var r = await sb.rpc('saas_admin', { p_fn: fn, p_args: args || {} });
    if (r.error) throw new Error(r.error.message);
    return r.data && r.data.data;
  }
  async function act(action, data) {
    var r = await sb.rpc('saas_admin_act', { p_action: action, p_data: data || {} });
    if (r.error) throw new Error(r.error.message.replace(/^.*?:\s/, ''));
    return r.data;
  }

  /* ---------- shell ---------- */
  function side() {     // sidebar menu, same shell as the e-Tender portal
    var badge = st.cache.dashboard ? st.cache.dashboard.requests : 0;
    $('sx-side').innerHTML = NAV.map(function (g) {   // e-Tender portal style menu: group label + icon + name
      return '<h6>' + esc(g[0]) + '</h6>' + g[1].map(function (n) {
        var cnt = n[0] === 'requests' && badge ? '<span class="cnt">' + badge + '</span>' : '';
        return '<div class="sx-nv' + (st.view === n[0] ? ' on' : '') + (n[3] ? ' dim' : '') + '" data-v="' + n[0] + '" title="' + esc(n[1]) + '">' + img(n[2], 22) +
          '<span class="lbl">' + esc(n[1]) + '</span>' + cnt + (n[3] ? '<span class="soon">' + esc(n[3]) + '</span>' : '') + '</div>';
      }).join('');
    }).join('');
    $('sx-side').querySelectorAll('[data-v]').forEach(function (e) { e.onclick = function () { go(e.getAttribute('data-v')); }; });
    var cur = null; NAV.forEach(function (g) { g[1].forEach(function (n) { if (n[0] === st.view) cur = n[1]; }); });
    if ($('sx-crumb')) $('sx-crumb').textContent = st.client ? 'Client' : (cur || '');
  }
  function go(v, keepClient) { st.view = v; if (!keepClient) st.client = null; side(); render(); try { history.replaceState(null, '', '#' + v); } catch (e) { } }
  function main(h) { $('sx-main').innerHTML = h; }
  function tc(t) { return String(t).toLowerCase().replace(/(^|[\s(&·])([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); }).replace(/\bSaas\b/, 'SaaS'); }
  function hd(title, sub, right) { return '<div class="sx-hd"><h2>' + esc(tc(title)) + '</h2>' + (sub ? '<span class="sub">· ' + esc(sub) + '</span>' : '') + '<span class="sp"></span>' + (right || '') + '</div>'; }
  function loading(title) { main(hd(title) + '<div class="sx-empty"><span class="sx-spin"></span> Loading…</div>'); }
  function fail(title, e) { main(hd(title) + '<div class="sx-empty">Could not load: ' + esc(e.message || e) + ' <button class="btn sm" id="sx-retry">Try again</button></div>');
    var b = $('sx-retry'); if (b) b.onclick = render; }
  function matchQ(s) { return !st.q || String(s || '').toLowerCase().indexOf(st.q) >= 0; }

  async function render() {
    var v = st.view;
    try {
      if (v === 'dashboard') return await vDash();
      if (v === 'clients') return st.client ? await vClient() : await vClients();
      if (v === 'users') return await vUsers();
      if (v === 'plans') return await vPlans();
      if (v === 'subs') return await vSubs();
      if (v === 'requests') return await vRequests();
      if (v === 'announcements') return await vAnn();
      if (v === 'usage') return await vUsage();
      if (v === 'billing') return vBilling();
      if (v === 'security') return await vSecurity();
      if (v === 'audit') return await vAudit();
      if (v === 'settings') return await vSettings();
    } catch (e) { fail(v.toUpperCase(), e); }
  }

  /* ---------- modal ---------- */
  function modal(title, body, buttons, onOpen) {
    $('sx-box').innerHTML = '<h3>' + esc(title) + '<img class="x" src="' + IC + 'ui/cross.webp" alt="Close" id="sx-x"></h3>' + body +
      '<div class="err" id="sx-err"></div><div class="acts">' + buttons + '</div>';
    $('sx-modal').classList.remove('hidden');
    $('sx-x').onclick = close;
    if (onOpen) onOpen();
  }
  function close() { $('sx-modal').classList.add('hidden'); }
  async function run(btn, fn) {
    var e = $('sx-err'); if (e) e.textContent = ''; btn.disabled = true;
    try { await fn(); close(); } catch (x) { if (e) e.textContent = x.message || String(x); } finally { btn.disabled = false; }
  }
  function confirmBox(title, text, okLabel, fn, danger) {
    modal(title, '<p>' + text + '</p>', '<button class="btn ' + (danger ? 'r' : 'g') + '" id="sx-ok">' + esc(okLabel) + '</button>', function () {
      $('sx-ok').onclick = function () { run(this, fn); };
    });
  }

  /* ---------- Dashboard ---------- */
  async function vDash() {
    loading('DASHBOARD');
    var d = await get('dashboard'); st.cache.dashboard = d; side();
    var pc = function (a, b) { return b ? Math.max(0, Math.min(100, Math.round(100 * a / b))) : 0; };
    var healthy = d.health && d.health.last_scan && (Date.now() - new Date(d.health.last_scan)) < 864e5;
    // ring cards (owner choice #3): the ring shows the share / progress of each figure
    var R = function (icon, lab, v, s, p, col, go) {
      return '<div class="t3' + (go ? ' click" data-go="' + go : '') + '"><div class="ring">' + ring(p, col, 64, 7) + img(icon, 32).replace('style="', 'style="position:absolute;inset:16px;') + '</div>' +
        '<div class="txt"><div class="lab">' + esc(lab) + '</div><div class="v">' + v + '</div><div class="s">' + esc(s) + '</div></div></div>';
    };
    var target = Number((st.settings && st.settings.mrr_target) || 500), mp = pc(Number(d.mrr || 0), target);
    var hour = new Date().getHours(), greet = hour < 12 ? 'Good morning' : hour < 19 ? 'Good afternoon' : 'Good evening';
    var todo = []; if (d.requests) todo.push(d.requests + ' request' + (d.requests > 1 ? 's' : '') + ' waiting for you');
    if (d.vip_ending30) todo.push(d.vip_ending30 + ' VIP ending in 30 days'); if (d.locked) todo.push(d.locked + ' locked account' + (d.locked > 1 ? 's' : ''));
    var h = '<div class="sx-hello"><h1>' + greet + '</h1><p>' + esc(todo.length ? todo.join(' · ') : 'Nothing is waiting for you.') + '</p><span style="flex:1"></span>' +
      '<button class="btn" id="sx-ref">' + img('ui/update') + 'Refresh</button><button class="btn p" id="sx-add">Add client</button></div>';
    h += '<div class="rg"><div class="t3 big3 click" data-go="subs"><div class="txt"><div class="lab">Monthly recurring revenue</div><div class="v">' + rm(d.mrr).replace('.00', '') + '</div>' +
      '<div class="s">ARR ' + rm(12 * Number(d.mrr || 0)).replace('.00', '') + ' · ' + d.vip + ' paying client' + (d.vip === 1 ? '' : 's') + '</div></div>' +
      '<div class="ring">' + ring(mp, '#c21aa8', 160, 14) + '<div class="c"><div><b>' + mp + '%</b>of ' + rm(target).replace('.00', '') + ' target</div></div></div>' +
      '<div class="ft"><span>Target set in SaaS settings</span><a href="#" data-go="settings">Change</a></div></div>' +
      R('admin_monitor/users', 'Clients', d.clients, d.external + ' outside · ' + (d.clients - d.external) + ' Rasumi', 100, '#6d28d9', 'clients') +
      R('apps/store', 'Paid VIP', d.vip, (d.external ? pc(d.vip, d.external) : 0) + '% of outside clients', pc(d.vip, d.external), '#0f9d58', 'clients') +
      R('app_users', 'Free', d.free, 'on the free plan', pc(d.free, d.external), '#f59e0b', 'clients') +
      R('admin_monitor/house', 'Active 30 days', d.active30 + ' / ' + d.clients, 'used it in 30 days', pc(d.active30, d.clients), '#0ea5e9', 'usage') +
      R('admin_monitor/report', 'Conversion', d.conv90 + '%', 'Free → VIP · 90 days', d.conv90, '#14b8a6', 'subs') +
      R('admin_monitor/errors', 'Churn', d.churn30, 'VIP ended · 30 days', pc(d.churn30, Math.max(d.vip + d.churn30, 1)), '#64748b', 'subs') +
      R('admin/publish', 'New sign-ups', d.signups_month, 'this month', pc(d.signups_month, Math.max(d.external, 1)), '#c21aa8', 'clients') +
      R('admin/history', 'VIP ending', d.vip_ending30, 'within 30 days', pc(d.vip_ending30, Math.max(d.vip, 1)), '#f59e0b', 'subs') +
      R('send', 'Requests waiting', d.requests, 'upgrade and support', d.requests ? 100 : 0, '#c21aa8', 'requests') +
      R('store_nav/security', 'Failed sign-ins', d.failed24, '24 h · ' + d.locked + ' locked', Math.min(100, d.failed24 * 10), '#d93060', 'security') +
      R('admin/live_stream', 'Active users', d.dau + ' / ' + d.mau, 'today / 30 days · ' + d.users + ' accounts', pc(d.dau, Math.max(d.mau, 1)), '#0ea5e9', 'users') +
      R('admin/node_health', 'Health', healthy ? 'OK' : 'CHECK', 'last scan ' + ago(d.health && d.health.last_scan) + ' · ' + ((d.health && d.health.open_notices) || 0) + ' open', healthy ? 100 : 50, healthy ? '#0f9d58' : '#f59e0b') +
      '</div>';
    var max = Math.max.apply(null, (d.signups6 || []).map(function (x) { return x.n; }).concat([1]));
    h += '<div class="g2"><div class="pn" id="sx-dcl"><h3>Clients</h3><div class="sx-empty"><span class="sx-spin"></span></div></div><div>';
    h += '<div class="pn"><h3>Waiting for you<span class="sp"></span>' + (d.requests ? '<span class="bd b-e">' + d.requests + '</span>' : '') + '</h3>' +
      ((d.req_list || []).length ? d.req_list.map(reqRow).join('') : '<div class="sx-empty">No request waiting.</div>') + '</div>';
    h += '<div class="pn"><h3>Sign-ups · 6 months</h3><div class="chart">' + (d.signups6 || []).map(function (x, i, a) {
      return '<div class="bar' + (i === a.length - 1 ? ' h' : '') + '" style="height:' + Math.max(3, Math.round(100 * x.n / max)) + '%"><i>' + x.n + '</i><span>' + esc(x.m) + '</span></div>'; }).join('') + '</div></div>';
    h += '<div class="pn"><h3>VIP ending in 30 days</h3>' + ((d.ending_list || []).length ? d.ending_list.map(function (x) {
      return '<div class="rq plain"><div><b>' + esc(x.name) + '</b><div class="sub2">ends ' + dt(x.vip_until) + '</div></div><span class="sp"></span><button class="btn sm" data-cl="' + x.id + '">Open</button></div>'; }).join('')
      : '<div class="sx-empty">None.</div>') + '</div></div></div>';
    main(h); wire();
    $('sx-ref').onclick = render; $('sx-add').onclick = addClient;
    var cl = await get('clients'); st.cache.clients = cl;
    var box = $('sx-dcl'); if (box) { box.innerHTML = '<h3>Clients<span class="sp"></span><a href="#" data-go="clients">View all →</a></h3>' + clientTable(cl.slice(0, 10)); wire(); }
  }
  function ring(p, c, s, w) {
    var r = (s - w) / 2, C = 2 * Math.PI * r, h = s / 2;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 ' + s + ' ' + s + '"><circle cx="' + h + '" cy="' + h + '" r="' + r + '" stroke="#f1f2f6" stroke-width="' + w + '" fill="none"/>' +
      (p > 0 ? '<circle cx="' + h + '" cy="' + h + '" r="' + r + '" stroke="' + c + '" stroke-width="' + w + '" fill="none" stroke-linecap="round" stroke-dasharray="' + (C * Math.min(p, 100) / 100).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 ' + h + ' ' + h + ')"/>' : '') + '</svg>';
  }
  function reqRow(x) {
    return '<div class="rq"><div><b>' + esc(x.tenant || '—') + '</b><div class="sub2">' + esc(x.kind === 'support' ? 'Support' : 'Wants ' + (x.feature || 'VIP')) +
      (x.message ? ' · "' + esc(x.message) + '"' : '') + ' · ' + esc(x.email || '') + ' · ' + dt(x.at || x.created_at, true) + '</div></div><span class="sp"></span>' +
      '<button class="btn sm g" data-rqa="' + x.id + '">Give VIP…</button><button class="btn sm" data-rqr="' + x.id + '">Reply</button><button class="btn sm r" data-rqd="' + x.id + '">Decline</button></div>';
  }
  function wire() {
    var m = $('sx-main');
    m.querySelectorAll('[data-go]').forEach(function (e) { e.onclick = function () { go(e.getAttribute('data-go')); }; });
    m.querySelectorAll('[data-cl]').forEach(function (e) { e.onclick = function (ev) { if (ev.target.closest('button') && ev.target.closest('button') !== e) return; openClient(Number(e.getAttribute('data-cl'))); }; });
    m.querySelectorAll('[data-rqa]').forEach(function (e) { e.onclick = function () { approveReq(Number(e.getAttribute('data-rqa'))); }; });
    m.querySelectorAll('[data-rqr]').forEach(function (e) { e.onclick = function () { replyReq(Number(e.getAttribute('data-rqr')), false); }; });
    m.querySelectorAll('[data-rqd]').forEach(function (e) { e.onclick = function () { replyReq(Number(e.getAttribute('data-rqd')), true); }; });
  }

  /* ---------- Clients ---------- */
  function clientTable(rows) {
    if (!rows.length) return '<div class="sx-empty">No client matches.</div>';
    var COL = ['#14b8a6', '#f59e0b', '#6d28d9', '#0ea5e9', '#c21aa8', '#64748b'];
    var top = Math.max.apply(null, rows.map(function (c) { return c.use30 || 0; }).concat([1]));
    return '<div class="tw"><table><thead><tr><th>Company</th><th>Plan</th><th>VIP until</th><th>Users</th><th>Last sign-in</th><th>Use · 30 days</th><th>Status</th></tr></thead><tbody>' +
      rows.map(function (c) {
        var col = c.internal ? '#c21aa8' : COL[c.id % COL.length];
        return '<tr class="click" data-cl="' + c.id + '"><td><div class="co"><span class="lgc" style="background:' + col + '">' + esc((c.name || '?').charAt(0)) + '</span><div><b>' + esc(c.name) + '</b><div class="sub2">' +
          (c.internal ? 'Rasumi (internal)' : esc(c.contact_email || '—')) + '</div></div></div></td><td>' + plan(c.plan_eff) +
          (c.plan === 'vip' && c.plan_eff === 'free' ? ' <span class="sub2">VIP lapsed</span>' : '') + '</td><td>' + (c.plan === 'vip' ? dt(c.vip_until) : '—') + '</td><td>' + c.users + '</td><td>' +
          (c.internal ? 'Rasumi Apps' : ago(c.last_login)) + '</td><td><div class="meter" title="' + c.use30 + ' actions"><i style="width:' + Math.round(100 * (c.use30 || 0) / top) + '%"></i></div></td><td><span class="bd ' +
          (c.active ? 'b-ok">Active' : 'b-e">Disabled') + '</span></td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  async function vClients() {
    loading('CLIENTS');
    var cl = await get('clients'); st.cache.clients = cl;
    var rows = cl.filter(function (c) { return matchQ([c.name, c.contact_email, c.phone, c.plan_eff].join(' ')); });
    var f = { all: rows.length, vip: rows.filter(function (c) { return c.plan_eff === 'vip'; }).length, free: rows.filter(function (c) { return c.plan_eff === 'free'; }).length, off: rows.filter(function (c) { return !c.active; }).length };
    st.cf = st.cf || 'all';
    var shown = rows.filter(function (c) { return st.cf === 'all' || (st.cf === 'off' ? !c.active : c.plan_eff === st.cf); });
    main(hd('CLIENTS (COMPANIES)', cl.length + ' companies', '<button class="btn" id="sx-csv">' + img('csv/csv') + 'Export CSV</button><button class="btn p" id="sx-add">Add client</button>') +
      '<div class="sx-tabs">' + [['all', 'All'], ['vip', 'VIP'], ['free', 'Free'], ['off', 'Disabled']].map(function (t) {
        return '<button class="btn' + (st.cf === t[0] ? ' on' : '') + '" data-cf="' + t[0] + '">' + t[1] + ' (' + f[t[0]] + ')</button>'; }).join('') + '</div><div class="pn">' + clientTable(shown) + '</div>');
    wire();
    $('sx-main').querySelectorAll('[data-cf]').forEach(function (b) { b.onclick = function () { st.cf = b.getAttribute('data-cf'); vClients(); }; });
    $('sx-add').onclick = addClient;
    $('sx-csv').onclick = function () { csv('saas_clients', ['id', 'name', 'plan', 'vip_until', 'users', 'contact_email', 'phone', 'last_login', 'use30', 'active', 'created_at'],
      shown.map(function (c) { return [c.id, c.name, c.plan_eff, c.vip_until, c.users, c.contact_email, c.phone, c.last_login, c.use30, c.active, c.created_at]; })); };
  }
  function openClient(id) { st.view = 'clients'; st.client = id; st.ctab = 'overview'; side(); render(); }
  // 24/12/2026: the MOF field codes the client gave at sign-up step 2 (et_tenants.profile.mof_codes, comma list) or "Skipped"
  function mofRow(p) {
    p = p || {};
    var codes = String(p.mof_codes || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    var v = codes.length ? codes.map(function (c) { return '<span class="bd b-n" style="margin:0 4px 3px 0">' + esc(c) + '</span>'; }).join('')
      : (p.mof_skipped ? 'Skipped at sign-up' : '—');
    return '<b>MOF field codes</b><span>' + v + '</span>';
  }
  async function vClient() {
    loading('CLIENT');
    var d = await get('client', { id: st.client }), t = d.tenant;
    if (!t) { main(hd('CLIENT') + '<div class="sx-empty">This client no longer exists.</div>'); return; }
    var internal = t.plan === 'vvip';
    var h = hd(t.name, internal ? 'Rasumi (internal, VVIP)' : 'client #' + t.id, '<button class="btn" id="sx-back">← All clients</button>' + (internal ? '' :
      (d.accounts.length ? '<button class="btn" id="sx-view">View as client</button>' : '') + '<button class="btn g" id="sx-plan">Change plan</button><button class="btn" id="sx-edit">Edit</button><button class="btn ' + (t.active ? 'r" id="sx-tog">Disable' : 'g" id="sx-tog">Enable') + '</button>'));
    h += '<div class="sx-tabs">' + [['overview', 'Overview'], ['users', 'Users (' + d.accounts.length + ')'], ['plan', 'Plan history (' + d.subs.length + ')'], ['usage', 'Usage'],
      ['requests', 'Requests (' + d.requests.length + ')'], ['notes', 'Notes (' + d.notes.length + ')'], ['activity', 'Activity']].map(function (x) {
      return '<button class="btn' + (st.ctab === x[0] ? ' on' : '') + '" data-ct="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>';
    var c = st.ctab, body = '';
    if (c === 'overview') {
      var maxd = Math.max.apply(null, d.daily.map(function (x) { return x.n; }).concat([1]));
      body = '<div class="g2"><div class="pn"><h3>PROFILE</h3><div class="kv"><b>Plan</b><span>' + plan(t.plan_eff) + (t.plan === 'vip' ? ' until ' + dt(t.vip_until) : '') + '</span>' +
        '<b>Status</b><span>' + (t.active ? 'Active' : 'Disabled') + '</span><b>Contact</b><span>' + esc(t.contact_email || '—') + '</span><b>Phone</b><span>' + esc(t.phone || '—') + '</span>' +
        '<b>Signed up</b><span>' + dt(t.created_at, true) + '</span><b>Workspace items</b><span>' + d.workspace + ' tenders followed</span>' + mofRow(t.profile) + '<b>Note</b><span>' + esc(t.note || '—') + '</span></div></div>' +
        '<div class="pn"><h3>USE · LAST 30 DAYS</h3><div class="mini">' + d.daily.map(function (x) { return '<div title="' + esc(x.d) + ': ' + x.n + '" style="height:' + Math.round(100 * x.n / maxd) + '%"></div>'; }).join('') +
        '</div><div class="note">' + d.usage.map(function (u) { return esc(u.action) + ' ' + u.n; }).join(' · ') + (d.usage.length ? '' : 'No use recorded yet.') + '</div></div></div>' +
        (internal ? '' : '<div class="pn"><h3>DANGER ZONE</h3><p class="sub2">Deleting removes the company, its users, their sessions, its workspace and its requests. It cannot be undone.</p><button class="btn r" id="sx-del">Delete client…</button></div>');
    } else if (c === 'users') {
      body = '<div class="pn">' + (internal ? '<div class="sx-empty">Rasumi staff sign in with their Rasumi Apps account. Manage them in Rasumi Apps › Settings › User Management.</div>' : userTable(d.accounts, true)) + '</div>';
    } else if (c === 'plan') {
      body = '<div class="pn">' + (d.subs.length ? '<div class="tw"><table><thead><tr><th>PLAN</th><th>FROM</th><th>UNTIL</th><th>AMOUNT</th><th>STATUS</th><th>NOTE</th><th>BY</th></tr></thead><tbody>' + d.subs.map(function (s) {
        return '<tr><td>' + plan(s.plan) + '</td><td>' + dt(s.starts_at) + '</td><td>' + dt(s.ends_at) + '</td><td>' + (Number(s.amount) ? rm(s.amount) + ' / ' + esc(s.period) : '—') + '</td><td>' + esc(s.status) +
          '</td><td>' + esc(s.note || '') + '</td><td class="sub2">' + esc(s.created_by || '') + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<div class="sx-empty">No plan change yet.</div>') + '</div>';
    } else if (c === 'usage') {
      body = '<div class="pn">' + (d.usage.length ? '<table><thead><tr><th>ACTION</th><th>TIMES · 30 DAYS</th></tr></thead><tbody>' + d.usage.map(function (u) { return '<tr><td>' + esc(u.action) + '</td><td>' + u.n + '</td></tr>'; }).join('') + '</tbody></table>'
        : '<div class="sx-empty">No use recorded yet.</div>') + '</div>';
    } else if (c === 'requests') {
      body = '<div class="pn">' + (d.requests.length ? d.requests.map(function (r) {
        return '<div class="rq"><div><b>' + esc(r.kind === 'support' ? 'Support' : 'Upgrade: ' + (r.feature || 'VIP')) + '</b> <span class="bd ' + (r.status === 'new' ? 'b-w' : r.status === 'approved' ? 'b-ok' : 'b-n') + '">' + esc(String(r.status).toUpperCase()) +
          '</span><div class="sub2">' + esc(r.message || '') + ' · ' + dt(r.created_at, true) + (r.reply ? '<br>Reply: ' + esc(r.reply) : '') + '</div></div><span class="sp"></span>' +
          (r.status === 'new' ? '<button class="btn sm g" data-rqa="' + r.id + '">Give VIP…</button><button class="btn sm" data-rqr="' + r.id + '">Reply</button><button class="btn sm r" data-rqd="' + r.id + '">Decline</button>' : '') + '</div>';
      }).join('') : '<div class="sx-empty">No request from this client.</div>') + '</div>';
    } else if (c === 'notes') {
      body = '<div class="pn"><div class="fl"><label>NEW NOTE (only admins see notes)</label><textarea class="in" id="sx-note"></textarea></div><div class="acts"><button class="btn p" id="sx-nadd">Add note</button></div>' +
        d.notes.map(function (n) { return '<div class="rq"><div>' + esc(n.body) + '<div class="sub2">' + esc(n.by_email || '') + ' · ' + dt(n.at, true) + '</div></div></div>'; }).join('') + '</div>';
    } else {
      body = '<div class="pn">' + auditTable(d.audit) + '</div>';
    }
    main(h + body); wire();
    $('sx-back').onclick = function () { st.client = null; render(); };
    $('sx-main').querySelectorAll('[data-ct]').forEach(function (b) { b.onclick = function () { st.ctab = b.getAttribute('data-ct'); vClient(); }; });
    if (!internal) {
      $('sx-plan').onclick = function () { changePlan(t); };
      var vb = $('sx-view'); if (vb) vb.onclick = function () {       // the owner who is active first, else any user
        var a = d.accounts.filter(function (x) { return x.status === 'active' && x.role === 'owner'; })[0] || d.accounts.filter(function (x) { return x.status === 'active'; })[0] || d.accounts[0];
        viewAs(a.id); };
      $('sx-edit').onclick = function () { editClient(t); };
      $('sx-tog').onclick = function () { confirmBox(t.active ? 'Disable client' : 'Enable client', t.active ? 'Disable <b>' + esc(t.name) + '</b>? Its users are signed out and cannot sign in until you enable it again.' : 'Enable <b>' + esc(t.name) + '</b> again?',
        t.active ? 'Disable' : 'Enable', async function () { await act('tenant_active', { tenant_id: t.id, active: !t.active }); toast('Saved.'); vClient(); }, t.active); };
      var del = $('sx-del'); if (del) del.onclick = function () { deleteClient(t); };
    }
    var na = $('sx-nadd'); if (na) na.onclick = async function () { try { await act('note_add', { tenant_id: t.id, body: $('sx-note').value }); toast('Note added.'); vClient(); } catch (e) { toast(e.message, true); } };
    wireUsers();
  }
  function addClient() {
    modal('Add client', '<div class="fl"><label>COMPANY NAME</label><input class="in" id="f-n"></div><div class="row2"><div class="fl"><label>CONTACT E-MAIL</label><input class="in" id="f-e"></div>' +
      '<div class="fl"><label>PHONE</label><input class="in" id="f-p"></div></div><div class="fl"><label>NOTE</label><input class="in" id="f-no"></div>' +
      '<div class="note">Starts on the Free plan. Their staff sign up themselves at tender.rasumigroup.my with this e-mail.</div>', '<button class="btn p" id="sx-ok">Add</button>', function () {
      $('sx-ok').onclick = function () { run(this, async function () { var r = await act('tenant_add', { name: $('f-n').value, contact_email: $('f-e').value, phone: $('f-p').value, note: $('f-no').value });
        toast('Client added.'); openClient(r.tenant_id); }); };
    });
  }
  function editClient(t) {
    modal('Edit client', '<div class="fl"><label>COMPANY NAME</label><input class="in" id="f-n" value="' + esc(t.name) + '"></div><div class="row2"><div class="fl"><label>CONTACT E-MAIL</label><input class="in" id="f-e" value="' + esc(t.contact_email || '') + '"></div>' +
      '<div class="fl"><label>PHONE</label><input class="in" id="f-p" value="' + esc(t.phone || '') + '"></div></div><div class="fl"><label>NOTE</label><input class="in" id="f-no" value="' + esc(t.note || '') + '"></div>',
      '<button class="btn p" id="sx-ok">Save</button>', function () {
      $('sx-ok').onclick = function () { run(this, async function () { await act('tenant_update', { tenant_id: t.id, name: $('f-n').value, contact_email: $('f-e').value, phone: $('f-p').value, note: $('f-no').value }); toast('Saved.'); vClient(); }); };
    });
  }
  function changePlan(t, onDone) {
    var d30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    modal('Change plan · ' + t.name, '<div class="row2"><div class="fl"><label>PLAN</label><select class="in" id="f-pl"><option value="free"' + (t.plan === 'free' ? ' selected' : '') + '>Free</option><option value="vip"' + (t.plan === 'vip' ? ' selected' : '') + '>VIP</option></select></div>' +
      '<div class="fl"><label>VIP UNTIL (empty = no end)</label><input class="in" type="date" id="f-un" value="' + (t.vip_until ? String(t.vip_until).slice(0, 10) : d30) + '"></div></div>' +
      '<div class="row2"><div class="fl"><label>AMOUNT (RM, 0 = free trial / complimentary)</label><input class="in" type="number" min="0" step="0.01" id="f-am" value="0"></div><div class="fl"><label>PER</label><select class="in" id="f-pe"><option value="month">Month</option><option value="year">Year</option></select></div></div>' +
      '<div class="fl"><label>NOTE</label><input class="in" id="f-no" placeholder="Reason, invoice no., promo…"></div><div class="note">The current subscription ends now and a new one starts. Users see the new plan at their next page load.</div>',
      '<button class="btn p" id="sx-ok">Save plan</button>', function () {
      $('sx-ok').onclick = function () { run(this, async function () {
        var p = $('f-pl').value, u = $('f-un').value;
        await act('set_plan', { tenant_id: t.id, plan: p, until: p === 'vip' && u ? u + 'T23:59:59+08:00' : '', amount: $('f-am').value, period: $('f-pe').value, note: $('f-no').value });
        toast('Plan saved.'); if (onDone) onDone(); else vClient(); }); };
    });
  }
  function deleteClient(t) {
    modal('Delete client', '<p>This removes <b>' + esc(t.name) + '</b>, its users, sessions, workspace and requests. It cannot be undone.</p><div class="fl"><label>TYPE THE COMPANY NAME TO CONFIRM</label><input class="in" id="f-c"></div>',
      '<button class="btn r" id="sx-ok">Delete for good</button>', function () {
      $('sx-ok').onclick = function () { run(this, async function () { await act('tenant_delete', { tenant_id: t.id, confirm: $('f-c').value }); toast('Client deleted.'); st.client = null; render(); }); };
    });
  }

  /* ---------- Users ---------- */
  function userTable(rows, inClient) {
    if (!rows.length) return '<div class="sx-empty">No user.</div>';
    return '<div class="tw"><table><thead><tr><th>USER</th>' + (inClient ? '' : '<th>COMPANY</th>') + '<th>ROLE</th><th>E-MAIL</th><th>LAST SIGN-IN</th><th>SESSIONS</th><th>STATUS</th><th></th></tr></thead><tbody>' +
      rows.map(function (u) {
        var locked = u.locked_until && new Date(u.locked_until) > new Date();
        var s = u.status !== 'active' ? '<span class="bd b-e">DISABLED</span>' : locked ? '<span class="bd b-e">LOCKED</span>' : '<span class="bd b-ok">ACTIVE</span>';
        return '<tr><td><b>' + esc(u.name || '—') + '</b><div class="sub2">' + esc(u.phone || '') + '</div></td>' + (inClient ? '' : '<td><a href="#" data-cl="' + u.tenant_id + '">' + esc(u.tenant || '—') + '</a> ' + plan(u.plan) + '</td>') +
          '<td>' + esc(u.role) + '</td><td>' + esc(u.email) + ' ' + (u.email_verified || u.verified ? '' : '<span class="bd b-w">NOT VERIFIED</span>') + '</td><td>' + ago(u.last_login) + '</td><td>' + (u.sessions || 0) + '</td><td>' + s + '</td>' +
          '<td style="white-space:nowrap">' +
          '<button class="btn sm g" data-va="' + u.id + '" title="Open the e-Tender portal as this user sees it (read only, 30 minutes)">View as</button> ' +
          (locked ? '<button class="btn sm" data-ua="acct_unlock" data-id="' + u.id + '">Unlock</button> ' : '') +
          (!(u.email_verified || u.verified) ? '<button class="btn sm" data-ua="acct_verify" data-id="' + u.id + '">Mark verified</button> ' : '') +
          '<button class="btn sm" data-ua="acct_role" data-id="' + u.id + '" data-role="' + (u.role === 'owner' ? 'member' : 'owner') + '">Make ' + (u.role === 'owner' ? 'member' : 'owner') + '</button> ' +
          (u.sessions ? '<button class="btn sm" data-ua="acct_end_sessions" data-id="' + u.id + '">Sign out</button> ' : '') +
          (u.status === 'active' ? '<button class="btn sm r" data-ua="acct_status" data-st="disabled" data-id="' + u.id + '">Disable</button>' : '<button class="btn sm g" data-ua="acct_status" data-st="active" data-id="' + u.id + '">Enable</button>') +
          '</td></tr>';
      }).join('') + '</tbody></table></div><div class="note">Password resets: the user presses "Forgot password?" on the portal sign-in page and gets a 6-digit code by e-mail (no password is ever shown to admins). "View as" opens the portal as that user sees it, read only, for 30 minutes.</div>';
  }
  /* 20/12/2026 "View as client": opens tender.rasumigroup.my in a new tab as this client user, read only, for 30 minutes
     (the client is not signed out and cannot see it; every view is written to the Audit log) */
  async function viewAs(accountId) {
    var w = window.open('about:blank', '_blank');            // opened on the click itself so the browser does not block it
    try {
      var r = await act('view_as', { account_id: accountId });
      if (w) { w.opener = null; w.location.href = r.url; } else location.href = r.url;
      toast('Opened in a new tab · read only · 30 minutes.');
    } catch (e) { if (w) w.close(); toast(e.message, true); }
  }
  function wireUsers() {
    $('sx-main').querySelectorAll('[data-va]').forEach(function (b) { b.onclick = function () { viewAs(Number(b.getAttribute('data-va'))); }; });
    $('sx-main').querySelectorAll('[data-ua]').forEach(function (b) {
      b.onclick = function () {
        var a = b.getAttribute('data-ua'), id = Number(b.getAttribute('data-id'));
        var label = { acct_unlock: 'Unlock this user?', acct_verify: 'Mark this e-mail as verified?', acct_role: 'Change this user\'s role?', acct_end_sessions: 'Sign this user out everywhere?',
          acct_status: b.getAttribute('data-st') === 'disabled' ? 'Disable this user? They are signed out at once.' : 'Enable this user again?' }[a];
        confirmBox('Client user', label, 'Yes', async function () { await act(a, { account_id: id, role: b.getAttribute('data-role'), status: b.getAttribute('data-st') }); toast('Saved.'); render(); }, a === 'acct_status' && b.getAttribute('data-st') === 'disabled');
      };
    });
  }
  async function vUsers() {
    loading('CLIENT USERS');
    var rows = (await get('users')).filter(function (u) { return matchQ([u.email, u.name, u.phone, u.tenant].join(' ')); });
    main(hd('CLIENT USERS', rows.length + ' accounts of outside companies', '<button class="btn" id="sx-csv">Export CSV</button>') + '<div class="pn">' + userTable(rows, false) + '</div>');
    wire(); wireUsers();
    $('sx-csv').onclick = function () { csv('saas_users', ['id', 'email', 'name', 'company', 'plan', 'role', 'status', 'verified', 'last_login', 'created_at'],
      rows.map(function (u) { return [u.id, u.email, u.name, u.tenant, u.plan, u.role, u.status, u.verified, u.last_login, u.created_at]; })); };
  }

  /* ---------- Plans & features ---------- */
  async function vPlans() {
    loading('PLANS & FEATURES');
    var d = await get('plans');
    var h = hd('PLANS & FEATURES', 'what each plan costs and opens');
    h += '<div class="pn"><h3>PLANS</h3><div class="tw"><table><thead><tr><th>PLAN</th><th>PRICE / MONTH</th><th>PRICE / YEAR</th><th>MAX USERS</th><th>TRIAL DAYS</th><th>ON SALE</th><th>CLIENTS</th><th></th></tr></thead><tbody>' +
      d.plans.map(function (p) {
        return '<tr><td>' + plan(p.key) + ' ' + esc(p.label) + '</td><td>' + rm(p.price_month) + '</td><td>' + rm(p.price_year) + '</td><td>' + (p.max_users == null ? 'No limit' : p.max_users) + '</td><td>' + p.trial_days +
          '</td><td>' + (p.public ? 'Yes' : 'No') + '</td><td>' + p.clients + '</td><td>' + (p.key === 'vvip' || p.key === 'guest' ? '' : '<button class="btn sm" data-pe="' + p.key + '">Edit</button>') + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';
    h += '<div class="pn"><h3>FEATURES · LOWEST PLAN THAT OPENS EACH ONE</h3><div class="tw"><table><thead><tr><th>FEATURE</th><th>KEY</th><th>OPEN FROM</th></tr></thead><tbody>' +
      d.features.map(function (f) {
        return '<tr><td>' + esc(f.label) + '</td><td class="sub2">' + esc(f.key) + '</td><td><select class="in" style="width:auto" data-fk="' + esc(f.key) + '">' + ['guest', 'free', 'vip', 'vvip'].map(function (p) {
          return '<option value="' + p + '"' + (f.min_plan === p ? ' selected' : '') + '>' + p.toUpperCase() + '</option>'; }).join('') + '</select></td></tr>';
      }).join('') + '</tbody></table></div><div class="note">A change applies at once on the portal (the next page each user opens).</div></div>';
    main(h);
    $('sx-main').querySelectorAll('[data-fk]').forEach(function (s) { s.onchange = async function () { try { await act('feature_set', { key: s.getAttribute('data-fk'), min_plan: s.value }); toast('Feature updated.'); } catch (e) { toast(e.message, true); vPlans(); } }; });
    $('sx-main').querySelectorAll('[data-pe]').forEach(function (b) { b.onclick = function () {
      var p = d.plans.filter(function (x) { return x.key === b.getAttribute('data-pe'); })[0];
      modal('Edit plan · ' + p.label, '<div class="fl"><label>NAME</label><input class="in" id="f-l" value="' + esc(p.label) + '"></div><div class="row2"><div class="fl"><label>PRICE / MONTH (RM)</label><input class="in" type="number" step="0.01" id="f-m" value="' + p.price_month + '"></div>' +
        '<div class="fl"><label>PRICE / YEAR (RM)</label><input class="in" type="number" step="0.01" id="f-y" value="' + p.price_year + '"></div></div><div class="row2"><div class="fl"><label>MAX USERS (empty = no limit)</label><input class="in" type="number" id="f-u" value="' + (p.max_users == null ? '' : p.max_users) + '"></div>' +
        '<div class="fl"><label>TRIAL DAYS</label><input class="in" type="number" id="f-t" value="' + p.trial_days + '"></div></div><div class="fl"><label><input type="checkbox" id="f-pub"' + (p.public ? ' checked' : '') + '> On sale (shown on the portal)</label></div>',
        '<button class="btn p" id="sx-ok">Save</button>', function () {
        $('sx-ok').onclick = function () { run(this, async function () { await act('plan_save', { key: p.key, label: $('f-l').value, price_month: $('f-m').value, price_year: $('f-y').value, max_users: $('f-u').value, trial_days: $('f-t').value, public: $('f-pub').checked });
          toast('Plan saved.'); vPlans(); }); };
      });
    }; });
  }

  /* ---------- Subscriptions ---------- */
  async function vSubs() {
    loading('SUBSCRIPTIONS');
    var rows = await get('subs'), cl = await get('clients');
    var now = Date.now(), active = rows.filter(function (s) { return s.status === 'active' && (!s.ends_at || new Date(s.ends_at) > now); });
    var ending = cl.filter(function (c) { return c.plan === 'vip' && c.vip_until && new Date(c.vip_until) > now && new Date(c.vip_until) - now < 30 * 864e5; });
    var h = hd('SUBSCRIPTIONS', active.length + ' active');
    h += '<div class="pn"><h3>VIP ENDING IN 30 DAYS</h3>' + (ending.length ? ending.map(function (c) {
      return '<div class="rq"><div><b>' + esc(c.name) + '</b><div class="sub2">ends ' + dt(c.vip_until) + ' · ' + esc(c.contact_email || '') + '</div></div><span class="sp"></span><button class="btn sm g" data-renew="' + c.id + '">Renew…</button><button class="btn sm" data-cl="' + c.id + '">Open</button></div>';
    }).join('') : '<div class="sx-empty">None.</div>') + '</div>';
    h += '<div class="pn"><h3>ALL SUBSCRIPTIONS</h3>' + (rows.length ? '<div class="tw"><table><thead><tr><th>COMPANY</th><th>PLAN</th><th>FROM</th><th>UNTIL</th><th>AMOUNT</th><th>STATUS</th><th>NOTE</th></tr></thead><tbody>' + rows.map(function (s) {
      return '<tr class="click" data-cl="' + s.tenant_id + '"><td>' + esc(s.tenant) + '</td><td>' + plan(s.plan) + '</td><td>' + dt(s.starts_at) + '</td><td>' + dt(s.ends_at) + '</td><td>' + (Number(s.amount) ? rm(s.amount) + ' / ' + esc(s.period) : '—') +
        '</td><td>' + esc(s.status) + '</td><td>' + esc(s.note || '') + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<div class="sx-empty">No plan has been given yet. Use Clients › Change plan.</div>') + '</div>';
    main(h); wire();
    $('sx-main').querySelectorAll('[data-renew]').forEach(function (b) { b.onclick = function () {
      var c = cl.filter(function (x) { return x.id === Number(b.getAttribute('data-renew')); })[0]; changePlan({ id: c.id, name: c.name, plan: 'vip', vip_until: null }, vSubs); }; });
  }

  /* ---------- Requests ---------- */
  async function vRequests() {
    loading('REQUESTS & SUPPORT');
    var rows = await get('requests');
    var shown = rows.filter(function (r) { return (st.reqf === 'all' || (st.reqf === 'new' ? r.status === 'new' : r.status !== 'new')) && matchQ([r.tenant, r.email, r.message].join(' ')); });
    var n = rows.filter(function (r) { return r.status === 'new'; }).length;
    main(hd('REQUESTS & SUPPORT', n + ' waiting') + '<div class="sx-tabs">' + [['new', 'Waiting (' + n + ')'], ['done', 'Handled'], ['all', 'All']].map(function (t) {
      return '<button class="btn' + (st.reqf === t[0] ? ' on' : '') + '" data-rf="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div><div class="pn">' + (shown.length ? shown.map(function (r) {
      return r.status === 'new' ? reqRow(r) : '<div class="rq"><div><b>' + esc(r.tenant || '—') + '</b> <span class="bd ' + (r.status === 'approved' ? 'b-ok' : 'b-n') + '">' + esc(String(r.status).toUpperCase()) + '</span><div class="sub2">' +
        esc(r.message || '') + ' · ' + esc(r.email || '') + ' · ' + dt(r.created_at, true) + (r.reply ? '<br>Reply: ' + esc(r.reply) : '') + ' · by ' + esc(r.handled_by || '') + '</div></div></div>';
    }).join('') : '<div class="sx-empty">Nothing here.</div>') + '</div>');
    wire();
    $('sx-main').querySelectorAll('[data-rf]').forEach(function (b) { b.onclick = function () { st.reqf = b.getAttribute('data-rf'); vRequests(); }; });
  }
  function approveReq(id) {
    var d30 = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    modal('Give VIP', '<div class="row2"><div class="fl"><label>VIP UNTIL</label><input class="in" type="date" id="f-un" value="' + d30 + '"></div><div class="fl"><label>AMOUNT (RM, 0 = trial)</label><input class="in" type="number" min="0" step="0.01" id="f-am" value="0"></div></div>' +
      '<div class="fl"><label>MESSAGE TO THE CLIENT (shown in the portal)</label><textarea class="in" id="f-r">Your VIP access is active. Thank you.</textarea></div>', '<button class="btn g" id="sx-ok">Give VIP</button>', function () {
      $('sx-ok').onclick = function () { run(this, async function () { await act('request_approve', { id: id, until: $('f-un').value ? $('f-un').value + 'T23:59:59+08:00' : '', amount: $('f-am').value, reply: $('f-r').value }); toast('VIP given.'); render(); }); };
    });
  }
  function replyReq(id, decline) {
    modal(decline ? 'Decline request' : 'Reply', '<div class="fl"><label>MESSAGE TO THE CLIENT (shown in the portal)</label><textarea class="in" id="f-r"></textarea></div>', '<button class="btn ' + (decline ? 'r' : 'p') + '" id="sx-ok">' + (decline ? 'Decline' : 'Save reply') + '</button>', function () {
      $('sx-ok').onclick = function () { run(this, async function () { await act(decline ? 'request_decline' : 'request_reply', { id: id, reply: $('f-r').value }); toast('Saved.'); render(); }); };
    });
  }

  /* ---------- Announcements ---------- */
  async function vAnn() {
    loading('ANNOUNCEMENTS');
    var rows = await get('announcements');
    main(hd('ANNOUNCEMENTS', 'banner on the portal', '<button class="btn p" id="sx-new">New announcement</button>') + '<div class="pn">' + (rows.length ? '<div class="tw"><table><thead><tr><th>TITLE</th><th>FOR</th><th>FROM</th><th>UNTIL</th><th>STATUS</th><th></th></tr></thead><tbody>' + rows.map(function (a) {
      return '<tr><td><b>' + esc(a.title) + '</b><div class="sub2">' + esc(a.body || '') + '</div></td><td>' + esc(a.target === 'all' ? 'Everyone' : a.target.toUpperCase()) + '</td><td>' + dt(a.starts_at, true) + '</td><td>' + dt(a.ends_at, true) + '</td><td>' +
        (a.live ? '<span class="bd b-ok">LIVE</span>' : '<span class="bd b-n">' + (a.active ? 'SCHEDULED' : 'ENDED') + '</span>') + '</td><td style="white-space:nowrap"><button class="btn sm" data-ae="' + a.id + '">Edit</button> ' + (a.active ? '<button class="btn sm r" data-ax="' + a.id + '">End</button>' : '') + '</td></tr>';
    }).join('') + '</tbody></table></div>' : '<div class="sx-empty">No announcement yet.</div>') + '<div class="note">Shown as a banner when a client opens tender.rasumigroup.my. E-mail to clients is a separate step that needs your "hantar".</div></div>');
    $('sx-new').onclick = function () { annForm({}); };
    $('sx-main').querySelectorAll('[data-ae]').forEach(function (b) { b.onclick = function () { annForm(rows.filter(function (a) { return a.id === Number(b.getAttribute('data-ae')); })[0]); }; });
    $('sx-main').querySelectorAll('[data-ax]').forEach(function (b) { b.onclick = function () { confirmBox('End announcement', 'Take this banner down now?', 'End now', async function () { await act('ann_end', { id: Number(b.getAttribute('data-ax')) }); toast('Ended.'); vAnn(); }, true); }; });
  }
  function annForm(a) {
    var loc = function (t) { if (!t) return ''; var d = new Date(t); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
    modal(a.id ? 'Edit announcement' : 'New announcement', '<div class="fl"><label>TITLE</label><input class="in" id="f-t" value="' + esc(a.title || '') + '"></div><div class="fl"><label>MESSAGE</label><textarea class="in" id="f-b">' + esc(a.body || '') + '</textarea></div>' +
      '<div class="row2"><div class="fl"><label>FOR</label><select class="in" id="f-g">' + [['all', 'Everyone'], ['guest', 'Guests'], ['free', 'Free clients'], ['vip', 'VIP clients']].map(function (o) {
        return '<option value="' + o[0] + '"' + ((a.target || 'all') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div><div class="fl"><label>TYPE</label><select class="in" id="f-lv">' +
      [['info', 'Info'], ['warning', 'Warning'], ['success', 'Good news']].map(function (o) { return '<option value="' + o[0] + '"' + ((a.level || 'info') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="row2"><div class="fl"><label>FROM</label><input class="in" type="datetime-local" id="f-s" value="' + loc(a.starts_at || new Date()) + '"></div><div class="fl"><label>UNTIL (empty = until ended)</label><input class="in" type="datetime-local" id="f-e" value="' + loc(a.ends_at) + '"></div></div>',
      '<button class="btn p" id="sx-ok">Save</button>', function () {
      $('sx-ok').onclick = function () { run(this, async function () {
        var iso = function (v) { return v ? new Date(v).toISOString() : ''; };
        await act('ann_save', { id: a.id || '', title: $('f-t').value, body: $('f-b').value, target: $('f-g').value, level: $('f-lv').value, starts_at: iso($('f-s').value), ends_at: iso($('f-e').value), active: true });
        toast('Saved.'); vAnn(); }); };
    });
  }

  /* ---------- Usage ---------- */
  async function vUsage() {
    loading('USAGE & ANALYTICS');
    var d = await get('usage'), max = Math.max.apply(null, d.daily.map(function (x) { return x.n; }).concat([1]));
    var h = hd('USAGE & ANALYTICS', 'last 30 days');
    h += '<div class="pn"><h3>DAILY USE (PAGES / ACTIONS)</h3><div class="chart" style="height:120px">' + d.daily.map(function (x, i) {
      return '<div class="bar" title="' + esc(x.d) + ': ' + x.n + ' actions, ' + x.logins + ' sign-ins" style="height:' + Math.max(1, Math.round(100 * x.n / max)) + '%">' + (i % 5 === 0 ? '<span>' + esc(String(x.d).slice(5, 10)) + '</span>' : '') + '</div>'; }).join('') + '</div></div>';
    h += '<div class="g2"><div class="pn"><h3>MOST USED</h3>' + (d.by_action.length ? '<table><thead><tr><th>ACTION</th><th>TIMES</th><th>CLIENTS</th></tr></thead><tbody>' + d.by_action.map(function (a) {
      return '<tr><td>' + esc(a.action) + '</td><td>' + a.n + '</td><td>' + a.clients + '</td></tr>'; }).join('') + '</tbody></table>' : '<div class="sx-empty">No use recorded yet (counting started 20/12/2026).</div>') + '</div>';
    h += '<div><div class="pn"><h3>MOST ACTIVE CLIENTS</h3>' + (d.by_client.length ? '<table><thead><tr><th>COMPANY</th><th>PLAN</th><th>ACTIONS</th><th>LAST</th></tr></thead><tbody>' + d.by_client.map(function (c) {
      return '<tr class="click" data-cl="' + c.id + '"><td>' + esc(c.name) + '</td><td>' + plan(c.plan) + '</td><td>' + c.n + '</td><td>' + dt(c.last) + '</td></tr>'; }).join('') + '</tbody></table>' : '<div class="sx-empty">None yet.</div>') + '</div>';
    h += '<div class="pn"><h3>AT RISK · NO USE FOR 14 DAYS</h3>' + (d.at_risk.length ? d.at_risk.map(function (c) {
      return '<div class="rq"><div><b>' + esc(c.name) + '</b> ' + plan(c.plan) + '<div class="sub2">last use ' + dt(c.last) + '</div></div><span class="sp"></span><button class="btn sm" data-cl="' + c.id + '">Open</button></div>'; }).join('')
      : '<div class="sx-empty">None.</div>') + '</div></div></div>';
    main(h); wire();
  }

  /* ---------- Billing (phase 2) ---------- */
  function vBilling() {
    main(hd('BILLING & INVOICES', 'phase 2') + '<div class="pn"><div class="sx-empty">Invoices, payments, receipts and overdue reminders come in phase 2, when the first paying client signs up.<br>' +
      'Until then, record what a client paid in Clients › Change plan (amount and note), and it shows in Subscriptions and MRR.</div></div>');
  }

  /* ---------- Security ---------- */
  async function vSecurity() {
    loading('SECURITY');
    var d = await get('security');
    var att = d.attempts.filter(function (a) { return matchQ([a.email, a.ip, a.kind].join(' ')); });
    var h = hd('SECURITY', 'outside users of the portal');
    h += '<div class="g2"><div class="pn"><h3>LOCKED ACCOUNTS</h3>' + (d.locked.length ? d.locked.map(function (u) {
      return '<div class="rq"><div><b>' + esc(u.email) + '</b><div class="sub2">until ' + dt(u.locked_until, true) + ' · ' + u.failed + ' wrong tries</div></div><span class="sp"></span><button class="btn sm" data-ua="acct_unlock" data-id="' + u.id + '">Unlock</button></div>'; }).join('')
      : '<div class="sx-empty">No locked account.</div>') + '</div>';
    h += '<div class="pn"><h3>SIGNED IN NOW (' + d.sessions.length + ')</h3>' + (d.sessions.length ? '<div class="tw"><table><thead><tr><th>USER</th><th>COMPANY</th><th>SINCE</th><th>IP</th><th></th></tr></thead><tbody>' + d.sessions.map(function (s) {
      return '<tr><td>' + esc(s.email) + '<div class="sub2">' + esc(s.ua || '') + '</div></td><td>' + esc(s.tenant || '—') + '</td><td>' + dt(s.created_at, true) + '</td><td class="sub2">' + esc(s.ip || '—') + '</td><td><button class="btn sm r" data-ua="acct_end_sessions" data-id="' + s.account_id + '">Sign out</button></td></tr>'; }).join('') + '</tbody></table></div>'
      : '<div class="sx-empty">Nobody is signed in.</div>') + '</div></div>';
    h += '<div class="pn"><h3>SIGN-IN AND SIGN-UP ATTEMPTS · 7 DAYS<span class="sp"></span><button class="btn sm" id="sx-csv">Export CSV</button></h3>' + (att.length ? '<div class="tw"><table><thead><tr><th>TIME</th><th>KIND</th><th>E-MAIL</th><th>IP</th><th>RESULT</th></tr></thead><tbody>' + att.map(function (a) {
      return '<tr><td>' + dt(a.at, true) + '</td><td>' + esc(a.kind) + '</td><td>' + esc(a.email || '—') + '</td><td class="sub2">' + esc(a.ip || '—') + '</td><td><span class="bd ' + (a.ok ? 'b-ok">OK' : 'b-e">FAILED') + '</span></td></tr>'; }).join('') + '</tbody></table></div>'
      : '<div class="sx-empty">No attempt in 7 days.</div>') + '</div>';
    main(h); wire(); wireUsers();
    $('sx-csv').onclick = function () { csv('saas_attempts', ['at', 'kind', 'email', 'ip', 'ok'], att.map(function (a) { return [a.at, a.kind, a.email, a.ip, a.ok]; })); };
  }

  /* ---------- Audit ---------- */
  function auditTable(rows) {
    if (!rows.length) return '<div class="sx-empty">No change recorded yet.</div>';
    return '<div class="tw"><table><thead><tr><th>TIME</th><th>BY</th><th>ACTION</th><th>CLIENT</th><th>DETAIL</th></tr></thead><tbody>' + rows.map(function (a) {
      var det = a.detail ? Object.keys(a.detail).filter(function (k) { return k !== 'tenant_id' && k !== 'account_id'; }).map(function (k) { return k + ': ' + (typeof a.detail[k] === 'object' ? JSON.stringify(a.detail[k]) : a.detail[k]); }).join(' · ') : '';
      return '<tr><td style="white-space:nowrap">' + dt(a.at, true) + '</td><td class="sub2">' + esc(a.by_email || '') + '</td><td>' + esc(a.action) + '</td><td>' + (a.tenant_id ? '<a href="#" data-cl="' + a.tenant_id + '">' + esc(a.tenant || ('#' + a.tenant_id)) + '</a>' : '—') +
        '</td><td class="sub2">' + esc(det.slice(0, 220)) + '</td></tr>'; }).join('') + '</tbody></table></div>';
  }
  async function vAudit() {
    loading('AUDIT LOG');
    var rows = (await get('audit')).filter(function (a) { return matchQ([a.by_email, a.action, a.tenant, JSON.stringify(a.detail || {})].join(' ')); });
    main(hd('AUDIT LOG', 'every change made here', '<button class="btn" id="sx-csv">Export CSV</button>') + '<div class="pn">' + auditTable(rows) + '</div>');
    wire();
    $('sx-csv').onclick = function () { csv('saas_audit', ['at', 'by', 'action', 'client', 'detail'], rows.map(function (a) { return [a.at, a.by_email, a.action, a.tenant, JSON.stringify(a.detail || {})]; })); };
  }

  /* ---------- Settings ---------- */
  async function vSettings() {
    loading('SAAS SETTINGS');
    var s = await get('settings'), c = s.company || {}, t = s.templates || {};
    main(hd('SAAS SETTINGS', 'last changed ' + dt(s.updated_at, true) + (s.updated_by ? ' by ' + s.updated_by : '')) +
      '<div class="g2"><div class="pn"><h3>GENERAL</h3><div class="row2"><div class="fl"><label>DEFAULT VIP TRIAL (DAYS)</label><input class="in" type="number" id="f-td" value="' + s.trial_days + '"></div>' +
      '<div class="fl"><label>CURRENCY</label><input class="in" id="f-cu" value="' + esc(s.currency) + '"></div></div>' +
      '<div class="fl"><label>MRR TARGET PER MONTH (RM) · the ring on the dashboard</label><input class="in" type="number" min="0" step="1" id="f-mt" value="' + (s.mrr_target == null ? 500 : s.mrr_target) + '"></div>' +
      '<h3 style="margin-top:12px">COMPANY ON INVOICES (PHASE 2)</h3>' + ['name', 'reg_no', 'sst_no', 'address', 'email', 'phone', 'bank'].map(function (k) {
        return '<div class="fl"><label>' + k.replace('_', ' ').toUpperCase() + '</label><input class="in" data-co="' + k + '" value="' + esc(c[k] || '') + '"></div>'; }).join('') + '</div>' +
      '<div class="pn"><h3>MESSAGES TO CLIENTS</h3>' + [['welcome', 'Welcome (after sign-up)'], ['vip_given', 'VIP given'], ['vip_ending', 'VIP ending soon'], ['declined', 'Request declined']].map(function (k) {
        return '<div class="fl"><label>' + k[1].toUpperCase() + '</label><textarea class="in" data-tp="' + k[0] + '">' + esc(t[k[0]] || '') + '</textarea></div>'; }).join('') +
      '<div class="note">Use {company}, {name}, {until} in the text.</div></div></div><div class="acts"><button class="btn p" id="sx-save">' + img('ui/save') + 'Save settings</button></div>');
    $('sx-save').onclick = async function () {
      var co = {}, tp = {};
      $('sx-main').querySelectorAll('[data-co]').forEach(function (i) { co[i.getAttribute('data-co')] = i.value; });
      $('sx-main').querySelectorAll('[data-tp]').forEach(function (i) { tp[i.getAttribute('data-tp')] = i.value; });
      try { await act('settings_save', { trial_days: $('f-td').value, currency: $('f-cu').value, mrr_target: $('f-mt').value, company: co, templates: tp });
        st.settings = await get('settings'); toast('Settings saved.'); vSettings(); } catch (e) { toast(e.message, true); }
    };
  }

  function csv(name, head, rows) {
    var q = function (v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var blob = new Blob(['\ufeff' + [head].concat(rows).map(function (r) { return r.map(q).join(','); }).join('\n')], { type: 'text/csv' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name + '_' + new Date().toISOString().slice(0, 10) + '.csv'; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  /* ---------- start ---------- */
  async function start() {
    $('sx-prof').onclick = function (e) { e.stopPropagation(); $('sx-dd').classList.toggle('hidden'); };
    document.addEventListener('click', function () { $('sx-dd').classList.add('hidden'); });
    $('sx-modal').onclick = function (e) { if (e.target === $('sx-modal')) close(); };
    var qi = $('sx-q'); qi.oninput = function () { clearTimeout(qi._t); qi._t = setTimeout(function () { st.q = qi.value.trim().toLowerCase(); if (st.view === 'dashboard') go('clients'); else render(); }, 250); };
    var s = (await sb.auth.getSession()).data.session;
    if (!s) { $('sx-side').innerHTML = ''; main('<div class="sx-lock"><h2>Sign in first</h2><p class="sub2">SaaS Clients uses your Admin Console sign-in.</p><a class="btn p" href="../rasumi apps/">Open Admin Console</a></div>'); return; }
    $('sx-mail').textContent = s.user.email || '';
    if (window.AdmProfile) window.AdmProfile.init(sb, s.user.email);   // 25/12/2026: same photo, nickname and menu as the Admin Console
    try { st.settings = await get('settings'); } catch (e) {
      $('sx-side').innerHTML = ''; main('<div class="sx-lock"><h2>Super Admin only</h2><p class="sub2">' + esc(e.message) + '</p><a class="btn" href="../rasumi apps/">Back to Admin Console</a></div>'); return;
    }
    var h = (location.hash || '').slice(1); if (h && NAV.some(function (g) { return g[1].some(function (n) { return n[0] === h; }); })) st.view = h;
    side(); render();
  }
  start();
})();
