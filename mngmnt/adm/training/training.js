/* Training (25/12/2026) – Finance AI: personal Claude connector links for the Account team, live access per book,
   books and document kinds, audit, settings. Every read and change: admin_fin(action, data), Super Admin only
   (checked in the database). The trainee link is shown once, when it is made; the database keeps only a hash. */
(function () {
  'use strict';
  var SB_URL = 'https://seqlkwdghibmsfkbuwqq.supabase.co', SB_KEY = 'sb_publishable_BotuzQAIly3eTShpQ_Lmtg_Y9_QlyDp';
  var IC = '../rasumi apps/assets/icons/';
  var sb = window.supabase.createClient(SB_URL, SB_KEY);     // same browser sign-in as the Admin Console
  var $ = function (id) { return document.getElementById(id); };
  var st = { view: 'dashboard', q: '', ov: null, audit: null, af: 'all' };
  var NAV = [
    ['OVERVIEW', [['dashboard', 'Dashboard', 'store_nav/dashboard']]],
    ['PEOPLE', [['trainees', 'Personal links', 'admin_monitor/users'], ['access', 'Live access', 'store_nav/security']]],
    ['DATA', [['books', 'Books & documents', 'stock_alert/ac'], ['tools', 'Connector tools', 'admin_monitor/logs']]],
    ['CONTROL', [['audit', 'Audit log', 'admin_monitor/audit'], ['settings', 'Settings', 'apps/settings']]]
  ];
  var TOOLS = [
    ['whoami', 'Who is connected and the rules'], ['list_books', 'Books, live/staging, who can write'], ['list_doc_kinds', 'Document types + example payload'],
    ['ar_outstanding', 'Unpaid AR invoices'], ['ap_outstanding', 'Unpaid supplier invoices'], ['ar_aging', 'AR aging by debtor'], ['ap_aging', 'AP aging by creditor'],
    ['party_find', 'Find debtor / creditor'], ['party_statement', 'Statement for one party'], ['payments_list', 'Receipts / payments'], ['knockoff_list', 'AR knock-offs'],
    ['documents_search', 'Search IV, CS, DO, SO, PO, GR, PI, CN…'], ['document_get', 'One document with lines'], ['items_find', 'Stock items'],
    ['sales_summary', 'Sales by month / day / debtor / agent / item'], ['collections_summary', 'Receipts & payments per month'],
    ['duplicate_invoices', 'Possible duplicate invoices'], ['unusual_transactions', 'Unusual amounts, weekend dates, new parties'],
    ['vims_claims', 'VIMS / VIBES claim per DO'], ['vims_claims_summary', 'Claim totals by branch & state'], ['patient_find', 'VIMS patient lookup'],
    ['ac_submit', 'Create AutoCount document (staging only unless IT opens live)'], ['request_status', 'Status of a created document'],
    ['my_requests', 'Trainee\'s own requests'], ['request_live_access', 'Ask IT to open a live book']
  ];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function img(p, w) { return '<img src="' + IC + p + '.webp" alt="" style="width:' + (w || 15) + 'px;height:' + (w || 15) + 'px" onerror="this.remove()">'; }
  function dt(t, withTime) {
    if (!t) return '—'; var d = new Date(t); if (isNaN(d)) return '—';
    var s = d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
    return withTime ? s + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : s;
  }
  function ago(t) { if (!t) return 'Never'; var s = (Date.now() - new Date(t).getTime()) / 1000; if (s < 90) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' days ago'; }
  function toast(msg, bad) { var t = $('sx-toast'); t.textContent = msg; t.className = 'sx-toast' + (bad ? ' bad' : ''); clearTimeout(t._t); t._t = setTimeout(function () { t.className = 'sx-toast hidden'; }, 3200); }
  function initials(n) { return String(n || '?').split(/\s+/).map(function (x) { return x[0] || ''; }).slice(0, 2).join('').toUpperCase(); }
  function matchQ() { var q = st.q; if (!q) return true; var s = [].slice.call(arguments).join(' ').toLowerCase(); return s.indexOf(q) >= 0; }
  function ring(p, c, s, w) {
    var r = (s - w) / 2, C = 2 * Math.PI * r, h = s / 2;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 ' + s + ' ' + s + '"><circle cx="' + h + '" cy="' + h + '" r="' + r + '" stroke="#f1f2f6" stroke-width="' + w + '" fill="none"/>' +
      (p > 0 ? '<circle cx="' + h + '" cy="' + h + '" r="' + r + '" stroke="' + c + '" stroke-width="' + w + '" fill="none" stroke-linecap="round" stroke-dasharray="' + (C * Math.min(p, 100) / 100).toFixed(1) + ' ' + C.toFixed(1) + '" transform="rotate(-90 ' + h + ' ' + h + ')"/>' : '') + '</svg>';
  }

  async function call(action, data) {
    var r = await sb.rpc('admin_fin', { p_action: action, p_data: data || {} });
    if (r.error) throw new Error(r.error.message.replace(/^.*?:\s/, ''));
    return r.data;
  }
  async function load() { st.ov = await call('OVERVIEW'); return st.ov; }

  /* ---------- shell ---------- */
  function side() {
    var pend = st.ov ? (st.ov.requests || []).filter(function (r) { return r.status === 'pending'; }).length : 0;
    $('sx-side').innerHTML = NAV.map(function (g) {
      return '<h6>' + esc(g[0]) + '</h6>' + g[1].map(function (n) {
        var cnt = n[0] === 'access' && pend ? '<span class="cnt">' + pend + '</span>' : '';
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
      if (v === 'trainees') return vTrainees();
      if (v === 'access') return vAccess();
      if (v === 'books') return vBooks();
      if (v === 'tools') return vTools();
      if (v === 'audit') return await vAudit();
      if (v === 'settings') return vSettings();
    } catch (e) { fail(e); }
  }

  /* ---------- modal ---------- */
  function modal(title, body, buttons, onOpen) {
    $('sx-box').innerHTML = '<h3>' + esc(title) + '<img class="x" src="' + IC + 'ui/close.webp" onerror="this.src=\'' + IC + 'ui/cross.webp\'" alt="Close" id="sx-x"></h3>' + body +
      '<div class="err" id="sx-err"></div><div class="acts">' + (buttons || '') + '</div>';
    $('sx-modal').classList.remove('hidden');
    $('sx-x').onclick = close;
    if (onOpen) onOpen();
  }
  function close() { $('sx-modal').classList.add('hidden'); }
  async function run(btn, fn, keepOpen) {
    var e = $('sx-err'); if (e) e.textContent = ''; btn.disabled = true;
    try { var r = await fn(); if (!keepOpen) close(); return r; } catch (x) { if (e) e.textContent = x.message || String(x); } finally { btn.disabled = false; }
  }
  function confirmBox(title, text, okLabel, fn, danger) {
    modal(title, '<p>' + text + '</p>', '<button class="btn ' + (danger ? 'r' : 'g') + '" id="sx-ok">' + esc(okLabel) + '</button>', function () {
      $('sx-ok').onclick = function () { run(this, async function () { await fn(); await refresh(); }); };
    });
  }
  function showLink(name, token) {
    var url = st.ov.endpoint + token;
    modal('Connector link for ' + name,
      '<p class="sub2">Shown once. Copy it now and give it to ' + esc(name) + ' only. If it is lost, make a new link.</p><div class="url" id="t-url">' + esc(url) + '</div>' +
      '<ol class="steps"><li>Claude Desktop › Settings › Connectors › <b>Add custom connector</b>.</li><li>Name: <b>Rasumi Finance</b>. URL: the link above. Save.</li>' +
      '<li>In a new chat, turn on Rasumi Finance and ask: <i>"whoami on Rasumi Finance"</i>.</li></ol>',
      '<button class="btn p" id="t-copy">Copy link</button>', function () {
        $('t-copy').onclick = function () { navigator.clipboard.writeText(url).then(function () { toast('Link copied.'); }, function () { toast('Copy failed: select the link and copy it.', true); }); };
      });
  }

  /* ---------- views ---------- */
  function staffRows(list, compact) {
    if (!list.length) return '<div class="sx-empty">No trainee yet. Add the first trainee.</div>';
    return '<div class="tw"><table><thead><tr><th>TRAINEE</th><th>BRANCH</th>' + (compact ? '' : '<th>LINK</th><th>EXPIRES</th>') + '<th>LAST USED</th><th>ACCESS</th>' + (compact ? '' : '<th>WRITES 7D</th>') + '<th></th></tr></thead><tbody>' +
      list.map(function (s) {
        var exp = s.expires_at && new Date(s.expires_at) < new Date();
        var acc = !s.active ? '<span class="bd b-n">DISABLED</span>' : !s.has_token ? '<span class="bd b-n">NO LINK</span>' : exp ? '<span class="bd b-e">EXPIRED</span>' :
          (s.live_books && s.live_books.length ? s.live_books.map(function (b) { return '<span class="bd b-v">LIVE: ' + esc(b) + '</span>'; }).join(' ') :
            s.last_used_at ? '<span class="bd b-ok">STAGING</span>' : '<span class="bd b-w">LINK NOT USED</span>');
        var acts = !s.active ? '<button class="btn sm" data-en="' + s.id + '">Enable</button>' :
          (s.has_token ? '<button class="btn sm" data-nl="' + s.id + '">New link</button>' : '<button class="btn sm p" data-nl="' + s.id + '">Create link</button>') +
          (compact ? '' : '<button class="btn sm" data-lb="' + s.id + '">Live books</button><button class="btn sm r" data-dis="' + s.id + '">Disable</button>');
        return '<tr><td><div class="co"><span class="lgc" style="background:linear-gradient(135deg,#c21aa8,#7c3aed)">' + esc(initials(s.name)) + '</span><div><b>' + esc(s.name) + '</b><div class="sub2">' + esc(s.email) + '</div></div></div></td>' +
          '<td>' + esc(s.branch || '—') + '</td>' + (compact ? '' : '<td class="mono">' + (s.has_token ? '••••' + esc(s.token_hint || '') : '—') + '</td><td>' + (s.expires_at ? dt(s.expires_at) : 'No expiry') + '</td>') +
          '<td>' + esc(ago(s.last_used_at)) + '</td><td>' + acc + '</td>' + (compact ? '' : '<td>' + (s.writes_7d || 0) + '</td>') +
          '<td style="text-align:right;white-space:nowrap">' + acts + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function reqRows(list) {
    if (!list.length) return '<div class="sx-empty">No request waiting.</div>';
    return list.map(function (r) {
      return '<div class="rq' + (r.status === 'pending' ? '' : ' plain') + '"><div><b>' + esc(r.staff) + ' · ' + esc(r.book) + '</b><div class="sub2">' + (r.reason ? '"' + esc(r.reason) + '" · ' : '') + dt(r.created_at, true) +
        (r.status !== 'pending' ? ' · ' + esc(r.status.toUpperCase()) + ' by ' + esc(r.decided_by || '—') : '') + '</div></div><span class="sp"></span>' +
        (r.status === 'pending' ? '<button class="btn sm g" data-ap="' + r.id + '">Approve</button><button class="btn sm r" data-rj="' + r.id + '">Reject</button>' : '') + '</div>';
    }).join('');
  }
  function liveBox() {
    var on = st.ov.settings.live_writes_open;
    return '<div class="rq plain"><div><b>Live writes: ' + (on ? 'ON' : 'OFF') + '</b><div class="sub2">' + (on ? 'Trainees can write to the live books IT approved for them.' :
      'Every trainee writes to staging only. Turn on after training, then approve per book.') + '</div></div><span class="sp"></span>' +
      '<button class="btn sm' + (on ? ' r' : '') + '" data-live="' + (on ? '0' : '1') + '">' + (on ? 'Turn off' : 'Turn on') + '</button></div>';
  }

  /* shared training link: one link for everyone (staging only), no per-person setup */
  function linkUrl() { var sh = st.ov.shared; return sh && sh.token ? st.ov.endpoint + sh.token : ''; }
  var SETUP_MSG = function (url) { return 'Assalamualaikum semua. Untuk training AI for Finance & Accounting (Claude):\n\n' +
    '1. Buka Claude Desktop (akaun Claude berbayar: Pro / Max / Team).\n' +
    '2. Settings > Connectors > Add custom connector.\n' +
    '3. Name: Rasumi Finance\n   URL: ' + url + '\n   Tekan Add / Save.\n' +
    '4. Buka chat baru, tekan ikon + (atau Search and tools) dan pastikan Rasumi Finance ON.\n' +
    '5. Taip: "Hai, saya <nama penuh>. Tunjuk akses saya di Rasumi Finance."\n\n' +
    'Data adalah data sebenar syarikat. Semua kerja cipta dokumen hanya masuk ke book STAGING (latihan), bukan book sebenar.\n' +
    'Link ini untuk staff Rasumi sahaja, jangan kongsi ke luar.'; };
  var PROJECT_PROMPT = 'You are my finance assistant at Rasumi Medipharma Sdn Bhd (pharmacy group, Malaysia). Reply in Bahasa Melayu unless I write in English.\n' +
    'Use the Rasumi Finance connector for every number. Never guess figures, codes or names; look them up.\n' +
    'Start by asking my full name and call whoami with it.\n' +
    'Main books: AED_FVKL (FV Kuala Lumpur), AED_FVL, AED_FVT, AED_FVG, AED_EP, AED_RSA. Training sandbox: AED_Staging_FVKL.\n' +
    'Our biggest debtor is JHEV (Jabatan Hal Ehwal Veteran, 1-2-J001); claims go through VIMS / VIBES.\n' +
    'When you create a document, use the staging book, show me the full details first and wait for my yes.\n' +
    'For reports: give a short summary first, then a table, and say the date range and book you used.\n' +
    'If something needs a live book, tell me to ask IT; do not work around it.';
  function copy(text, msg) { navigator.clipboard.writeText(text).then(function () { toast(msg || 'Copied.'); }, function () { toast('Copy failed: select the text and copy it.', true); }); }
  function linkPanel() {
    var url = linkUrl(), sh = st.ov.shared || {};
    if (!url) return '<div class="pn"><h3>Training link (for everyone)</h3><p class="sub2">One link for all trainees: no names to add, writes go to staging only.</p><div class="acts" style="justify-content:flex-start"><button class="btn p" id="t-mklink">Create training link</button></div></div>';
    return '<div class="pn"><h3>Training link (for everyone)<span class="sp"></span><span class="bd ' + (sh.active ? 'b-ok">ACTIVE' : 'b-e">OFF') + '</span></h3>' +
      '<div class="url">' + esc(url) + '</div><div class="note">Works for everyone in the training, no names to add. Always writes to staging only. Valid until ' + dt(sh.expires_at) + '. Last used: ' + esc(ago(sh.last_used_at)) + '.</div>' +
      '<div class="acts" style="justify-content:flex-start"><button class="btn p" id="t-cplink">Copy link</button><button class="btn" id="t-cpmsg">Copy message for staff</button><button class="btn" id="t-cpprompt">Copy Claude instructions</button><span class="sp"></span><button class="btn r" id="t-newlink">New link</button></div></div>';
  }
  function wireLink() {
    var u = linkUrl();
    if ($('t-mklink')) $('t-mklink').onclick = function () { quick(function () { return call('SHARED_LINK', {}); }, 'Training link created.'); };
    if ($('t-cplink')) $('t-cplink').onclick = function () { copy(u, 'Link copied.'); };
    if ($('t-cpmsg')) $('t-cpmsg').onclick = function () { copy(SETUP_MSG(u), 'Message copied. Paste it to the Account WhatsApp group or e-mail.'); };
    if ($('t-cpprompt')) $('t-cpprompt').onclick = function () { copy(PROJECT_PROMPT, 'Instructions copied. Paste into Claude: Projects › New project › Instructions.'); };
    if ($('t-newlink')) $('t-newlink').onclick = function () { confirmBox('New training link', 'The current link stops working at once. Everyone must replace it in Claude Desktop.', 'Make new link', function () { return call('SHARED_LINK', {}); }, true); };
  }
  function readiness() {
    var o = st.ov, s = o.stats || {}, tr = (o.settings && o.settings.training) || {}, exp = +tr.expected || 7, seen = s.trainees_seen || 0;
    var stg = (o.books || []).filter(function (b) { return b.mode === 'staging' && b.ready; }).map(function (b) { return b.book; });
    var srv = s.bridge_seen && (Date.now() - new Date(s.bridge_seen)) < 15 * 60000;
    var it = [
      [true, 'Claude connector live (' + (s.tools || 25) + ' tools)', 'OK'],
      [!!linkUrl(), 'Training link ready', linkUrl() ? 'OK' : 'Create it'],
      [stg.length > 0, 'Staging book ' + (stg.join(', ') || 'not set'), stg.length ? 'OK' : 'Missing'],
      [srv, 'AutoCount server online (creates staging documents)', srv ? 'OK' : 'Offline since ' + (s.bridge_seen ? dt(s.bridge_seen, true) : '—')],
      [!!s.gl_ready, 'GL data for financial statements (TB, P&L, BS)', s.gl_ready ? 'OK' : 'Needs server'],
      [seen >= exp, 'Trainees connected from Claude Desktop (laptop + paid Claude)', seen + ' / ' + exp]
    ];
    var sig = tr.signals || {};
    Object.keys(sig).forEach(function (k) { var x = sig[k]; it.push([!!x.done, x.label, x.done ? 'Done' + (x.at ? ' ' + dt(x.at) : '') : (x.note || 'Watching e-mail'), x.src]); });
    (tr.checklist || []).forEach(function (c) { it.push([!!c.done, c.label, c.done ? 'Done' : 'To do']); });
    return '<div class="pn"><h3>Training readiness<span class="sp"></span><span class="sub2" style="font-weight:500;font-size:11px">updates by itself</span></h3>' + it.map(function (c) {
      return '<div class="ck" title="' + esc(c[3] || '') + '">' + img(c[0] ? 'ui/check' : 'ui/warning', 18) + '<span>' + esc(c[1]) + '</span><span class="sp"></span><span class="bd ' + (c[0] ? 'b-ok' : 'b-w') + '">' + esc(c[2]) + '</span></div>';
    }).join('') + '<div class="note">E-mail items are checked every morning from account@ (forwarded to it@).</div></div>';
  }

  function vDash() {
    var o = st.ov, s = o.stats || {}, tr = (o.settings && o.settings.training) || {};
    var exp = +tr.expected || 7, seen = s.trainees_seen || 0, names = s.trainee_names || [];
    var pend = (o.requests || []).filter(function (r) { return r.status === 'pending'; });
    var days = tr.start ? Math.ceil((new Date(tr.start + 'T00:00:00') - new Date()) / 864e5) : null;
    var pc = Math.min(100, Math.round(100 * seen / exp));
    var R = function (icon, lab, v, sub, p, col, go) {
      return '<div class="t3 click" data-go="' + go + '"><div class="ring">' + ring(p, col, 64, 7) + img(icon, 32).replace('style="', 'style="position:absolute;inset:16px;') + '</div>' +
        '<div class="txt"><div class="lab">' + esc(lab) + '</div><div class="v">' + v + '</div><div class="s">' + esc(sub) + '</div></div></div>';
    };
    var h = '<div class="sx-hello"><h1>Finance AI Training</h1><p>' + esc([tr.title, tr.dates, tr.vendor].filter(Boolean).join(' · ')) +
      (days != null ? ' · ' + (days > 0 ? days + ' days to go' : days === 0 ? 'today' : 'done') : '') + '</p><span style="flex:1"></span>' +
      '<button class="btn" id="t-ref">' + img('ui/update') + 'Refresh</button>' + (linkUrl() ? '<button class="btn p" id="t-cplink2">Copy training link</button>' : '<button class="btn p" id="t-mklink">Create training link</button>') + '</div>';
    h += '<div class="rg"><div class="t3 big3 click" data-go="tools"><div class="txt"><div class="lab">Trainees connected</div><div class="v">' + seen + ' / ' + exp + '</div></div>' +
      '<div class="ring">' + ring(pc, '#c21aa8', 160, 14) + '<div class="c"><div><b>' + pc + '%</b>said hello in Claude</div></div></div>' +
      '<div class="ft"><span>' + (names.length ? esc(names.slice(0, 3).map(function (n) { return n.name.split(' ')[0]; }).join(', ')) + (names.length > 3 ? ' +' + (names.length - 3) : '') : 'nobody yet') + '</span><span>' + Math.max(0, exp - seen) + ' to go</span></div></div>' +
      R('admin_monitor/users', 'Used in 24 h', s.used24 ? (names.filter(function (n) { return Date.now() - new Date(n.last) < 864e5; }).length || s.used24) : 0, 'trainees active today', 100 * Math.min(1, (names.filter(function (n) { return Date.now() - new Date(n.last) < 864e5; }).length) / exp), '#14b8a6', 'audit') +
      R('stock_alert/ac', 'Staging documents', s.writes24 || 0, 'last 24 h', Math.min(100, (s.writes24 || 0) * 5), '#7c3aed', 'audit') +
      R('store_nav/security', 'Live access requests', pend.length, pend.length ? 'waiting for you' : 'nothing waiting', pend.length ? 100 : 0, '#e2456b', 'access') +
      R('admin_monitor/audit', 'Connector calls', s.calls24 || 0, 'last 24 h · ' + (s.errors24 || 0) + ' errors', s.calls24 ? 100 - Math.min(100, 100 * (s.errors24 || 0) / s.calls24) : 0, '#f59e0b', 'audit') + '</div>';
    var nm = names.filter(function (n) { return matchQ(n.name); });
    h += '<div class="g2"><div>' + linkPanel() + '<div class="pn"><h3>Who has connected</h3>' + (nm.length ? '<div class="tw"><table><thead><tr><th>NAME (AS TOLD TO CLAUDE)</th><th>LAST USED</th></tr></thead><tbody>' +
        nm.map(function (n) { return '<tr><td><div class="co"><span class="lgc" style="background:linear-gradient(135deg,#c21aa8,#7c3aed)">' + esc(initials(n.name)) + '</span><b>' + esc(n.name) + '</b></div></td><td>' + esc(ago(n.last)) + '</td></tr>'; }).join('') + '</tbody></table></div>'
        : '<div class="sx-empty">Nobody yet. Send the training link to the Account team (Copy message for staff).</div>') + '</div></div>' +
      '<div><div class="pn"><h3>Live access requests</h3>' + reqRows(pend) + liveBox() + '</div>' + readiness() + '</div></div>';
    main(h);
    $('t-ref').onclick = refresh; if ($('t-cplink2')) $('t-cplink2').onclick = function () { copy(linkUrl(), 'Link copied.'); };
    wireLink();
  }

  function vTrainees() {
    var list = (st.ov.staff || []).filter(function (x) { return x.email !== 'training-shared@rasumi.com.my' && matchQ(x.name, x.email, x.branch); });
    main(hd('Personal links', 'only needed after training, for staff who will work in live books', '<button class="btn" id="t-add">Add person</button>') +
      '<div class="pn">' + staffRows(list, false) + '<div class="note">For the training itself use the one training link (Dashboard or Connector tools): nobody needs to be added. A personal link is shown once; New link stops the old one at once.</div></div>');
    $('t-add').onclick = addTrainee;
  }

  function vAccess() {
    var o = st.ov, reqs = o.requests || [];
    var live = (o.books || []).filter(function (b) { return b.mode === 'live'; });
    var who = function (book) { return (o.staff || []).filter(function (s) { return (s.live_books || []).indexOf(book) >= 0; }).map(function (s) { return s.name; }); };
    main(hd('Live access', 'trainees write to live books only when IT opens them') +
      '<div class="pn"><h3>Master switch</h3>' + liveBox() + '<div class="note">Even when ON, a trainee can only write to the live books ticked for them, and only the document kinds RasumiBridge allows on that book.</div></div>' +
      '<div class="pn"><h3>Requests</h3>' + reqRows(reqs) + '</div>' +
      '<div class="pn"><h3>Live books</h3><div class="tw"><table><thead><tr><th>BOOK</th><th>BRANCH</th><th>OPEN FOR</th><th>BRIDGE ALLOWS</th><th>BRIDGE SEEN</th></tr></thead><tbody>' +
      live.map(function (b) { var w = who(b.book); return '<tr><td class="mono">' + esc(b.book) + '</td><td>' + esc(b.branch) + '</td><td>' + (w.length ? esc(w.join(', ')) : '<span class="sub2">nobody</span>') + '</td><td class="sub2">' + esc((b.allowed_kinds || []).join(', ')) + '</td><td>' + esc(ago(b.bridge_seen)) + '</td></tr>'; }).join('') +
      '</tbody></table></div></div>');
  }

  function vBooks() {
    var o = st.ov;
    main(hd('Books & documents', 'what trainees can read and create', '<button class="btn" id="t-addbook">Add staging book</button>') +
      '<div class="pn"><h3>Books</h3><div class="tw"><table><thead><tr><th>BOOK</th><th>BRANCH</th><th>MODE</th><th>STAGING FOR</th><th>READY</th><th>BRIDGE SEEN</th><th></th></tr></thead><tbody>' +
      (o.books || []).filter(function (b) { return matchQ(b.book, b.branch); }).map(function (b) {
        return '<tr><td class="mono">' + esc(b.book) + '</td><td>' + esc(b.branch) + '</td><td>' + (b.mode === 'staging' ? '<span class="bd b-ok">STAGING</span>' : '<span class="bd b-v">LIVE</span>') + '</td>' +
          '<td class="mono">' + esc(b.staging_for || '—') + '</td><td>' + (b.ready ? 'Yes' : 'No') + '</td><td>' + esc(ago(b.bridge_seen)) + '</td>' +
          '<td style="text-align:right">' + (b.mode === 'staging' ? '<button class="btn sm" data-rdy="' + esc(b.book) + '" data-v="' + (b.ready ? '0' : '1') + '">' + (b.ready ? 'Pause' : 'Mark ready') + '</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div><div class="note">Reads work on every book. Writes go to staging books; a staging book must also exist on the AutoCount server and in RasumiBridge.</div></div>' +
      '<div class="pn"><h3>Document kinds (ac_submit)</h3><div class="tw"><table><thead><tr><th>KIND</th><th>DOCUMENT</th><th>BRIDGE</th><th>ON</th><th>NOTE</th><th></th></tr></thead><tbody>' +
      (o.kinds || []).map(function (k) {
        return '<tr><td class="mono">' + esc(k.kind) + '</td><td>' + esc(k.label) + '</td><td>' + (k.bridge_supported ? '<span class="bd b-ok">SUPPORTED</span>' : '<span class="bd b-n">NOT YET</span>') + '</td>' +
          '<td>' + (k.enabled ? 'Yes' : 'No') + '</td><td class="sub2">' + esc(k.help || '') + '</td><td style="text-align:right;white-space:nowrap">' +
          '<button class="btn sm" data-kon="' + esc(k.kind) + '" data-v="' + (k.enabled ? '0' : '1') + '">' + (k.enabled ? 'Turn off' : 'Turn on') + '</button>' +
          (k.bridge_supported ? '' : ' <button class="btn sm" data-kbr="' + esc(k.kind) + '">Bridge ready</button>') + '</td></tr>';
      }).join('') + '</tbody></table></div><div class="note">Press "Bridge ready" only after RasumiBridge can create that document.</div></div>');
    $('t-addbook').onclick = addBook;
  }

  function vTools() {
    main(hd('Connector tools', TOOLS.length + ' tools · server ' + (st.ov.endpoint || '').replace(/\/$/, '')) + linkPanel() +
      '<div class="g2"><div class="pn"><h3>Tools Claude can use</h3><div class="tw"><table><thead><tr><th>TOOL</th><th>WHAT IT DOES</th><th>TYPE</th></tr></thead><tbody>' +
      TOOLS.filter(function (t) { return matchQ(t[0], t[1]); }).map(function (t) {
        var w = /^(ac_submit|request_live_access)$/.test(t[0]);
        return '<tr><td class="mono">' + t[0] + '</td><td>' + esc(t[1]) + '</td><td>' + (w ? '<span class="bd b-w">WRITE</span>' : '<span class="bd b-n">READ</span>') + '</td></tr>';
      }).join('') + '</tbody></table></div></div>' +
      '<div class="pn"><h3>Set up on a trainee\'s PC</h3><ol class="steps"><li>Trainee needs Claude Pro, Max or Team.</li><li>Copy the training link above (or send "Copy message for staff").</li>' +
      '<li>Claude Desktop › Settings › Connectors › Add custom connector.</li><li>Name: <b>Rasumi Finance</b>, URL: the link. Save.</li>' +
      '<li>New chat › turn on Rasumi Finance › say <i>"Hai, saya &lt;nama&gt;. Tunjuk akses saya."</i></li><li>Optional: Claude › Projects › New project › paste "Copy Claude instructions".</li></ol>' +
      '<h3 style="margin-top:16px">Rules Claude follows</h3><ol class="steps"><li>Reads every book; data is real.</li><li>Writes only to staging unless IT opened the live book.</li>' +
      '<li>Locked live book: Claude tells the trainee to ask IT and can send the request.</li><li>Shows the full payload and waits for a yes before creating.</li><li>Never deletes; mistakes are cancelled in AutoCount.</li></ol></div></div>');
    wireLink();
  }

  async function vAudit() {
    main(hd('Audit log', 'every connector call') + '<div class="sx-empty"><span class="sx-spin"></span> Loading…</div>');
    var rows = await call('AUDIT', { limit: 500, writes_only: st.af === 'writes' });
    var list = (rows || []).filter(function (r) { return matchQ(r.name, r.email, r.tool, JSON.stringify(r.args || {})); });
    main(hd('Audit log', list.length + ' rows', '<button class="btn sm' + (st.af === 'all' ? ' on' : '') + '" data-af="all">All calls</button><button class="btn sm' + (st.af === 'writes' ? ' on' : '') + '" data-af="writes">Writes & requests</button>') +
      '<div class="pn">' + (list.length ? '<div class="tw"><table><thead><tr><th>TIME</th><th>TRAINEE</th><th>TOOL</th><th>DETAILS</th><th>RESULT</th></tr></thead><tbody>' +
      list.map(function (r) {
        var a = r.args || {}; var det = [a.book, a.kind, a.party_code, a.query, a.doc_no, a.date_from && (a.date_from + ' → ' + (a.date_to || 'today'))].filter(Boolean).join(' · ');
        return '<tr><td style="white-space:nowrap">' + dt(r.at, true) + '</td><td>' + esc(r.name || '—') + '</td><td class="mono">' + esc(r.tool) + '</td><td class="sub2">' + esc(det || '—') + '</td>' +
          '<td>' + (r.ok ? '<span class="bd b-ok">OK' + (r.rows != null ? ' · ' + r.rows : '') + '</span>' : '<span class="bd b-e" title="' + esc(r.error || '') + '">' + esc((r.error || 'Failed').slice(0, 60)) + '</span>') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<div class="sx-empty">No call yet.</div>') + '</div>');
  }

  function vSettings() {
    var s = st.ov.settings || {}, tr = s.training || {};
    main(hd('Settings') + '<div class="g2"><div class="pn"><h3>Training</h3>' +
      '<div class="fl"><label>TITLE</label><input class="in" id="f-ti" value="' + esc(tr.title || '') + '"></div>' +
      '<div class="row2"><div class="fl"><label>DATES (SHOWN)</label><input class="in" id="f-da" value="' + esc(tr.dates || '') + '"></div>' +
      '<div class="fl"><label>FIRST DAY</label><input class="in" type="date" id="f-st" value="' + esc(tr.start || '') + '"></div></div>' +
      '<div class="row2"><div class="fl"><label>TRAINER / VENDOR</label><input class="in" id="f-ve" value="' + esc(tr.vendor || '') + '"></div>' +
      '<div class="fl"><label>EXPECTED TRAINEES</label><input class="in" type="number" min="1" max="50" id="f-ex" value="' + esc(tr.expected || 7) + '"></div></div>' +
      '<div class="fl"><label>EXTRA CHECKLIST ITEMS (OPTIONAL, ONE PER LINE)</label><textarea class="in" id="f-ck">' + esc((tr.checklist || []).map(function (c) { return c.label; }).join('\n')) + '</textarea></div></div>' +
      '<div class="pn"><h3>Connector</h3><div class="fl"><label>IT CONTACT (CLAUDE TELLS TRAINEES TO ASK)</label><input class="in" id="f-it" value="' + esc(s.it_contact || '') + '"></div>' +
      '<div class="fl"><label>DOCUMENTS PER TRAINEE PER DAY</label><input class="in" type="number" min="1" max="5000" id="f-dl" value="' + esc(s.daily_write_limit || 300) + '"></div>' +
      '<div class="note">Live writes are switched on and off in Live access.</div></div></div>' +
      '<div class="acts"><button class="btn p" id="f-save">' + img('ui/save') + 'Save settings</button></div>');
    $('f-save').onclick = async function () {
      var old = {}; (tr.checklist || []).forEach(function (c) { old[c.label] = c.done; });
      var ck = $('f-ck').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean).map(function (l) { return { label: l, done: !!old[l] }; });
      try {
        await call('SETTINGS_SET', { it_contact: $('f-it').value.trim(), daily_write_limit: parseInt($('f-dl').value, 10) || 300,
          training: Object.assign({}, tr, { title: $('f-ti').value.trim(), dates: $('f-da').value.trim(), start: $('f-st').value, vendor: $('f-ve').value.trim(), expected: parseInt($('f-ex').value, 10) || 7, checklist: ck }) });
        await load(); toast('Settings saved.'); vSettings();
      } catch (e) { toast(e.message, true); }
    };
  }

  /* ---------- actions ---------- */
  function staffById(id) { return (st.ov.staff || []).filter(function (s) { return String(s.id) === String(id); })[0]; }
  function addTrainee() {
    var br = ['HQ'].concat((st.ov.books || []).filter(function (b) { return b.mode === 'live'; }).map(function (b) { return b.branch; }));
    modal('Add trainee', '<div class="fl"><label>NAME</label><input class="in" id="a-nm" placeholder="Full name"></div>' +
      '<div class="fl"><label>E-MAIL</label><input class="in" id="a-em" placeholder="name@rasumi.com.my"></div>' +
      '<div class="row2"><div class="fl"><label>BRANCH</label><select class="in" id="a-br">' + br.map(function (b) { return '<option>' + esc(b) + '</option>'; }).join('') + '</select></div>' +
      '<div class="fl"><label>LINK VALID FOR</label><select class="in" id="a-dy"><option value="45">45 days</option><option value="90">90 days</option><option value="365">1 year</option><option value="">No expiry</option></select></div></div>' +
      '<div class="note">Writes stay in staging. Open live books later in Live access.</div>',
      '<button class="btn p" id="a-ok" style="display:none">Create link</button>', function () {
        var chk = function () { var ok = $('a-nm').value.trim() && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test($('a-em').value.trim()); $('a-ok').style.display = ok ? '' : 'none'; };
        $('a-nm').oninput = chk; $('a-em').oninput = chk; $('a-nm').focus();
        $('a-ok').onclick = function () {
          var nm = $('a-nm').value.trim(), d = { name: nm, email: $('a-em').value.trim(), branch: $('a-br').value };
          if ($('a-dy').value) d.days = parseInt($('a-dy').value, 10);
          run(this, async function () { var r = await call('STAFF_ADD', d); await load(); side(); render(); showLink(nm, r.token); }, true);
        };
      });
  }
  function newLink(id) {
    var s = staffById(id); if (!s) return;
    var go2 = async function () { var r = await call('STAFF_TOKEN_RESET', { id: s.id }); await load(); side(); render(); showLink(s.name, r.token); };
    if (!s.has_token) { go2().catch(function (e) { toast(e.message, true); }); return; }
    modal('New link for ' + s.name, '<p>The old link stops working at once. ' + esc(s.name) + ' must replace it in Claude Desktop.</p>',
      '<button class="btn g" id="sx-ok">Make new link</button>', function () { $('sx-ok').onclick = function () { run(this, go2, true); }; });
  }
  function liveBooks(id) {
    var s = staffById(id); if (!s) return;
    var live = (st.ov.books || []).filter(function (b) { return b.mode === 'live'; });
    modal('Live books for ' + s.name, live.map(function (b) {
      return '<label class="lbk"><input type="checkbox" value="' + esc(b.book) + '"' + ((s.live_books || []).indexOf(b.book) >= 0 ? ' checked' : '') + '><span class="mono">' + esc(b.book) + '</span><span class="sub2">' + esc(b.branch) + '</span></label>';
    }).join('') + '<div class="note">' + (st.ov.settings.live_writes_open ? 'Live writes are ON.' : 'Live writes are OFF: ticked books open only after you turn them on in Live access.') + '</div>',
      '<button class="btn p" id="sx-ok">' + img('ui/save') + 'Save</button>', function () {
        $('sx-ok').onclick = function () {
          var pick = [].slice.call($('sx-box').querySelectorAll('input[type=checkbox]:checked')).map(function (i) { return i.value; });
          run(this, async function () { await call('STAFF_SET', { id: s.id, live_books: pick }); await refresh(); toast('Live books saved.'); });
        };
      });
  }
  function addBook() {
    var live = (st.ov.books || []).filter(function (b) { return b.mode === 'live'; });
    modal('Add staging book', '<div class="fl"><label>STAGING BOOK NAME (AS IN AUTOCOUNT)</label><input class="in" id="b-bk" placeholder="AED_Staging_FVL"></div>' +
      '<div class="fl"><label>COPY OF LIVE BOOK</label><select class="in" id="b-lv">' + live.map(function (b) { return '<option value="' + esc(b.book) + '" data-br="' + esc(b.branch) + '">' + esc(b.book) + '</option>'; }).join('') + '</select></div>' +
      '<div class="note">The book must already exist on the AutoCount server and be added to RasumiBridge.</div>',
      '<button class="btn p" id="b-ok" style="display:none">' + img('ui/save') + 'Save book</button>', function () {
        $('b-bk').oninput = function () { $('b-ok').style.display = /^[A-Za-z0-9_]{3,}$/.test($('b-bk').value.trim()) ? '' : 'none'; };
        $('b-ok').onclick = function () {
          var o = $('b-lv').selectedOptions[0];
          run(this, async function () { await call('BOOK_SET', { book: $('b-bk').value.trim(), branch: o.getAttribute('data-br'), mode: 'staging', staging_for: o.value, ready: true }); await refresh(); toast('Staging book saved.'); });
        };
      });
  }
  async function quick(fn, msg) { try { await fn(); await refresh(); if (msg) toast(msg); } catch (e) { toast(e.message, true); } }

  function wire() {
    var m = $('sx-main');
    m.querySelectorAll('[data-go]').forEach(function (e) { e.onclick = function (ev) { ev.preventDefault(); go(e.getAttribute('data-go')); }; });
    m.querySelectorAll('[data-nl]').forEach(function (e) { e.onclick = function () { newLink(e.getAttribute('data-nl')); }; });
    m.querySelectorAll('[data-lb]').forEach(function (e) { e.onclick = function () { liveBooks(e.getAttribute('data-lb')); }; });
    m.querySelectorAll('[data-dis]').forEach(function (e) { e.onclick = function () { var s = staffById(e.getAttribute('data-dis'));
      confirmBox('Disable ' + s.name, 'The link stops working at once. You can enable the trainee later with a new link.', 'Disable', function () { return call('STAFF_SET', { id: s.id, active: false, revoke: true }); }, true); }; });
    m.querySelectorAll('[data-en]').forEach(function (e) { e.onclick = function () { quick(function () { return call('STAFF_SET', { id: e.getAttribute('data-en'), active: true }); }, 'Enabled. Make a new link for this trainee.'); }; });
    m.querySelectorAll('[data-ap]').forEach(function (e) { e.onclick = function () { quick(function () { return call('ACCESS_DECIDE', { id: e.getAttribute('data-ap'), approve: true }); }, 'Approved.'); }; });
    m.querySelectorAll('[data-rj]').forEach(function (e) { e.onclick = function () { quick(function () { return call('ACCESS_DECIDE', { id: e.getAttribute('data-rj'), approve: false }); }, 'Rejected.'); }; });
    m.querySelectorAll('[data-live]').forEach(function (e) { e.onclick = function () {
      var on = e.getAttribute('data-live') === '1';
      if (on) confirmBox('Turn on live writes', 'Trainees can then write to the live books ticked for them (AutoCount documents in the real books). Continue?', 'Turn on', function () { return call('SETTINGS_SET', { live_writes_open: true }); });
      else quick(function () { return call('SETTINGS_SET', { live_writes_open: false }); }, 'Live writes are off.');
    }; });
    m.querySelectorAll('[data-ck]').forEach(function (e) { e.onchange = function () {
      var tr = JSON.parse(JSON.stringify(st.ov.settings.training || {})); tr.checklist[+e.getAttribute('data-ck')].done = e.checked;
      quick(function () { return call('SETTINGS_SET', { training: tr }); });
    }; });
    m.querySelectorAll('[data-rdy]').forEach(function (e) { e.onclick = function () {
      var b = (st.ov.books || []).filter(function (x) { return x.book === e.getAttribute('data-rdy'); })[0];
      quick(function () { return call('BOOK_SET', { book: b.book, branch: b.branch, mode: b.mode, staging_for: b.staging_for, ready: e.getAttribute('data-v') === '1', note: b.note }); });
    }; });
    m.querySelectorAll('[data-kon]').forEach(function (e) { e.onclick = function () { quick(function () { return call('KIND_SET', { kind: e.getAttribute('data-kon'), enabled: e.getAttribute('data-v') === '1' }); }); }; });
    m.querySelectorAll('[data-kbr]').forEach(function (e) { e.onclick = function () { var k = e.getAttribute('data-kbr');
      confirmBox('Bridge ready: ' + k, 'Only do this after RasumiBridge can create this document. Trainees can then create it in staging books.', 'Mark ready', function () { return call('KIND_SET', { kind: k, bridge_supported: true }); }); }; });
    m.querySelectorAll('[data-af]').forEach(function (e) { e.onclick = function () { st.af = e.getAttribute('data-af'); vAudit().catch(fail); }; });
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
    var qi = $('sx-q'); qi.oninput = function () { clearTimeout(qi._t); qi._t = setTimeout(function () { st.q = qi.value.trim().toLowerCase(); if (st.view === 'dashboard') go('trainees'); else render(); }, 250); };
    var s = (await sb.auth.getSession()).data.session;
    if (!s) { $('sx-side').innerHTML = ''; main('<div class="sx-lock"><h2>Sign in first</h2><p class="sub2">Training uses your Admin Console sign-in.</p><a class="btn p" href="../rasumi apps/">Open Admin Console</a></div>'); return; }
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
