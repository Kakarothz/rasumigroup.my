/* noc_notify.js: Settings › Notifications.
   One place for WhatsApp + e-mail alerts: channel status with test sends, who gets which alert type, the WhatsApp
   send window, and the delivery log. Data: admin_notify_overview / admin_notify_save / admin_notify_test (superadmin).
   Per-user PO / Store WhatsApp switches stay where they are (Settings › App Users); this page shows them read only. */
(function () {
  'use strict';
  var data = null, tab = 'ch', draft = null, logFilter = { failed: false, q: '' };
  var TYPES = [
    ['SYS_P1', 'P1', 's1', 'System critical', 'Worker down, AutoCount stopped, WhatsApp / e-mail failing. Repeats every 4 h while open; a "back to normal" message follows.'],
    ['SYS_P2', 'P2', 's2', 'System warnings', 'Store auto-sync failed, scanner silent, DocuShare, queues. Sent once when it starts.'],
    ['TENDER', 'TD', 's0', 'e-Tender', 'Closing in 3 / 1 / 0 days, briefing / site visit tomorrow, company document expiry. Empty list = every user with the Tender app.']
  ];
  var KIND_NAME = { SYS_ALERT: 'System alert', SYS_OK: 'System back to normal', SYS_TEST: 'Test', TENDER_NEW: 'New tenders', TENDER_REMIND: 'Tender reminder',
    TENDER_DOC: 'Company document expiry', GRN_CHECK: 'GRN ready', GRN_APPROVE: 'GRN approval', GRN_HELD: 'Delivery on hold', GRN_FAILED: 'GRN failed',
    GRN_REJECT: 'Items rejected', GRN_DONE: 'GRN done', STOCK_ALERT: 'Stock alert', STOCK_DAILY: 'Daily stock alert', STOCK_PO_DONE: 'PO created',
    STOCK_READY: 'Stock list', STOCK_MIN: 'Minimum order', TNB_GRN: 'TNB GRN', TNB_GRN_DONE: 'TNB GRN done', TNB_GRN_RESULT: 'TNB GRN result' };
  var NEED_TEMPLATE = ['SYS_ALERT', 'SYS_OK', 'TENDER_REMIND', 'TENDER_DOC'];

  function esc(v) { return window.rEsc ? window.rEsc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function I(n, s) { return '<img class="nn-ic" src="assets/icons/' + n + '.webp" alt="" style="width:' + (s || 18) + 'px;height:' + (s || 18) + 'px" onerror="this.style.visibility=\'hidden\'">'; }
  function sb() { return window.rSupa && window.rSupa(); }
  function toast(m, t) { if (window.rToast) window.rToast(m, t); }
  function when(t) {
    if (!t) return 'never';
    var d = new Date(t), s = (Date.now() - d) / 1000;
    if (s < 90) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' }) + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }
  function user(u) { return (data.users || []).filter(function (x) { return x.username.toLowerCase() === String(u).toLowerCase(); })[0]; }
  function initials(n) { return String(n || '?').replace(/[^A-Za-z0-9 ]/g, '').split(' ').map(function (w) { return w[0]; }).join('').slice(0, 2).toUpperCase() || '?'; }
  var COL = ['#7c3aed', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#ef4444', '#14b8a6', '#8b5cf6'];
  var TYPE_CAT = { SYS_P1: ['system'], SYS_P2: ['system'], TENDER: ['tender'], PO: ['grn', 'stock'], ST: ['grn', 'stock'] };
  var CAT_LABEL = { tender: 'e-Tender', stock: 'Stock', grn: 'GRN', system: 'System', other: 'Other' };
  function unsubOf(u, type) {
    var cats = TYPE_CAT[type] || [];
    return (data.unsubscribed || []).filter(function (r) { return r.subject === String(u).toLowerCase() && cats.indexOf(r.category) >= 0; });
  }
  function chip(u, removable, type) {
    var x = user(u) || { username: u, name: u };
    var un = type ? unsubOf(u, type) : [];
    var waOff = type ? (data.wa_optout || []).filter(function (r) { return String(r.username || '').toLowerCase() === String(u).toLowerCase() && (r.category === 'all' || (TYPE_CAT[type] || []).indexOf(r.category) >= 0); }) : [];
    var c = COL[Math.abs(String(u).split('').reduce(function (a, ch) { return a + ch.charCodeAt(0); }, 0)) % COL.length];
    var miss = [];
    if (!x.wa) miss.push('no WhatsApp number');
    if (!x.email) miss.push('no e-mail');
    return '<span class="nn-chip" title="' + esc(x.username + (miss.length ? ' · ' + miss.join(', ') : '')) + '"><span class="nn-av" style="background:' + c + '">' + esc(initials(x.name)) + '</span>' + esc(x.name) +
      (miss.length ? ' <span class="nn-dotw">•</span>' : '') + (un.length ? ' <span class="nn-unsub" title="Unsubscribed from ' + esc(un.map(function (r) { return CAT_LABEL[r.category]; }).join(', ')) + ' e-mails on ' + esc(when(r0(un).at)) + '">UNSUBSCRIBED</span>' : '') +
      (waOff.length ? ' <span class="nn-unsub" title="Replied STOP on WhatsApp ' + esc(when(r0(waOff).at)) + '">WA STOPPED</span>' : '') + (removable ? '<button class="nn-x" data-rm="' + esc(type + '|' + u) + '" aria-label="Remove">×</button>' : '') + '</span>';
  }
  function tg(on, attr) { return '<button class="nn-tg' + (on ? ' on' : '') + '" ' + attr + ' role="switch" aria-checked="' + (on ? 'true' : 'false') + '"></button>'; }

  function paneChannels() {
    var s = data.smtp || {}, w = data.wa || {};
    var st = function (ok, fail) { return ok ? (fail ? '<span class="nn-pill nn-warn">CHECK</span>' : '<span class="nn-pill nn-ok">WORKING</span>') : '<span class="nn-pill nn-bad">NOT SET</span>'; };
    var users = (data.users || []).filter(function (u) { return u.email || u.wa; });
    var opts = users.map(function (u) { return '<option value="' + esc(u.username) + '">' + esc(u.name) + ' (' + esc(u.username) + ')</option>'; }).join('');
    var tpl = (data.templates || []).filter(function (t) { return t.kind !== 'SYS_TEST'; }).map(function (t) {
      return '<div class="nn-kv"><span>' + esc(KIND_NAME[t.kind] || t.kind) + '</span><b class="' + (t.failed ? 'nn-bad' : t.sent_ok ? 'nn-ok' : '') + '">' +
        (t.failed ? t.failed + ' failed' : t.sent_ok ? t.sent_ok + ' sent' : 'e-mail / in app only') + '</b></div>';
    }).join('');
    var seen = (data.templates || []).map(function (t) { return t.kind; });
    var never = NEED_TEMPLATE.filter(function (k) { return seen.indexOf(k) < 0; });
    return '<div class="nn-grid">' +
      '<div class="nn-card"><h4>' + I('po/email_status', 22) + 'E-mail (SMTP)' + st(s.configured, s.failed_24h) + '</h4>' +
        '<div class="nn-kv"><span>Sender</span><b>' + esc(s.sender || '-') + '</b></div><div class="nn-kv"><span>Last sent</span><b>' + when(s.last_ok) + '</b></div>' +
        '<div class="nn-kv"><span>Failed (24 h)</span><b class="' + (s.failed_24h ? 'nn-bad' : '') + '">' + (s.failed_24h || 0) + '</b></div>' +
        '<div class="nn-note">Change the sender in Release › SMTP config.</div></div>' +
      '<div class="nn-card"><h4>' + I('ui/whatsapp', 22) + 'WhatsApp (SMS360)' + st(true, w.failed_24h) + '</h4>' +
        '<div class="nn-kv"><span>Account</span><b>kept on the server</b></div><div class="nn-kv"><span>Last sent</span><b>' + when(w.last_ok) + '</b></div>' +
        '<div class="nn-kv"><span>Failed (24 h)</span><b class="' + (w.failed_24h ? 'nn-bad' : '') + '">' + (w.failed_24h || 0) + '</b></div>' +
        '<div class="nn-kv"><span>System alerts by WhatsApp</span><b class="' + (w.on ? 'nn-ok' : 'nn-warn') + '">' + (w.on ? 'on' : 'off') + '</b></div></div>' +
      '<div class="nn-card"><h4>' + I('po/email_template', 22) + 'Messages (30 days)</h4>' + (tpl || '<div class="nn-note">Nothing sent yet.</div>') +
        (never.length ? '<div class="nn-note">Not sent yet: ' + never.map(function (k) { return esc(KIND_NAME[k] || k); }).join(', ') + '. Their WhatsApp templates must be approved in SMS360 for messages outside a 24-hour chat.</div>' : '') + '</div>' +
      '</div>' +
      '<div class="nn-card nn-test"><h4>' + I('send', 20) + 'Send a test</h4><div class="nn-row">' +
        '<select id="nn-test-user" class="nn-sel">' + opts + '</select>' +
        '<button class="nn-btn p" data-test="email">' + I('po/email_status', 14) + 'Test e-mail</button>' +
        '<button class="nn-btn p" data-test="wa">' + I('ui/whatsapp', 14) + 'Test WhatsApp</button>' +
        '<span id="nn-test-res" class="nn-muted"></span></div>' +
        '<div class="nn-note">Goes out within a minute through the same queue as real alerts; the result shows in the Delivery log.</div></div>';
  }

  function paneRecipients() {
    var rows = TYPES.map(function (t) {
      var r = draft[t[0]];
      var free = (data.users || []).filter(function (u) { return r.usernames.map(function (x) { return x.toLowerCase(); }).indexOf(u.username.toLowerCase()) < 0; });
      return '<tr><td><span class="nn-sev ' + t[2] + '">' + t[1] + '</span> <b>' + esc(t[3]) + '</b><div class="nn-desc">' + esc(t[4]) + '</div></td>' +
        '<td>' + r.usernames.map(function (u) { return chip(u, true, t[0]); }).join('') +
        '<select class="nn-add" data-add="' + t[0] + '"><option value="">+ add</option>' + free.map(function (u) { return '<option value="' + esc(u.username) + '">' + esc(u.name) + '</option>'; }).join('') + '</select>' +
        (!r.usernames.length && t[0] === 'TENDER' ? '<div class="nn-desc">Default: every user with the Tender app (or the tender PIC).</div>' : '') +
        (!r.usernames.length && t[0] !== 'TENDER' ? '<div class="nn-desc nn-warn">Nobody gets this type.</div>' : '') + '</td>' +
        '<td>' + tg(r.wa, 'data-sw="' + t[0] + '|wa"') + '</td><td>' + tg(r.email, 'data-sw="' + t[0] + '|email"') + '</td></tr>';
    }).join('');
    var pur = (data.users || []).filter(function (u) { return u.wa_purchaser; }), sto = (data.users || []).filter(function (u) { return u.wa_store; });
    var ro = function (code, name, desc, list) {
      return '<tr class="nn-ro"><td><span class="nn-sev s0">' + code + '</span> <b>' + name + '</b><div class="nn-desc">' + desc + '</div></td>' +
        '<td>' + (list.length ? list.map(function (u) { return chip(u.username, false, code); }).join('') : '<span class="nn-muted">nobody switched on</span>') +
        '<div class="nn-desc">Set per user in Settings › App Users (WhatsApp column).</div></td><td colspan="2"><button class="nn-btn" data-open="users">Open App Users</button></td></tr>';
    };
    return '<table class="nn-t"><thead><tr><th style="width:30%">Alert type</th><th>Who gets it</th><th style="width:9%">WhatsApp</th><th style="width:8%">E-mail</th></tr></thead><tbody>' + rows +
      ro('PO', 'Purchasing', 'GRN ready / approval, delivery on hold, stock alerts, PO created.', pur) +
      ro('ST', 'Store', 'Store receiving and stock messages.', sto) + '</tbody></table>' + unsubList() +
      '<div class="nn-note"><span class="nn-dotw">•</span> = missing WhatsApp number or e-mail: that person only gets the channels they have. Numbers are set in Settings › App Users. In-app alerts (Alerts, System Health) always show.</div>';
  }

  function r0(a) { return a[0] || {}; }
  function unsubList() {
    var u = data.unsubscribed || [];
    return '<div class="nn-unsub-box"><div class="nn-sec-h">' + I('po/email_status', 16) + ' Unsubscribed from e-mail <span>' + u.length + '</span></div>' +
      (u.length ? '<table class="nn-t"><tbody>' + u.map(function (r) {
        var x = user(r.subject);
        return '<tr><td><b>' + esc(x ? x.name : r.subject) + '</b> <span class="nn-muted">' + esc(r.email || r.subject) + '</span></td><td><span class="nn-unsub">' + esc(CAT_LABEL[r.category] || r.category) + '</span></td>' +
          '<td class="nn-muted">' + esc(when(r.at)) + ' · ' + esc(r.via === 'one-click' ? 'Gmail unsubscribe button' : r.via === 'admin' ? 'admin' : 'link in the e-mail') + '</td>' +
          '<td style="text-align:right"><button class="nn-btn" data-resub="' + esc(r.subject + '|' + r.category) + '">Subscribe again</button></td></tr>';
      }).join('') + '</tbody></table>' : '<div class="nn-muted" style="padding:6px 0">Nobody has unsubscribed. Every alert e-mail has an unsubscribe link at the bottom.</div>') + '</div>' + waOptList();
  }
  /* WhatsApp: numbers that replied STOP / UNSUBSCRIBE (wa_optout) */
  var WA_CAT = { all: 'All WhatsApp alerts', tender: 'e-Tender', stock: 'Stock', grn: 'GRN', system: 'System' };
  function waOptList() {
    var w = data.wa_optout || [];
    return '<div class="nn-unsub-box"><div class="nn-sec-h">' + I('admin/announcement', 16) + ' Stopped WhatsApp <span>' + w.length + '</span></div>' +
      (w.length ? '<table class="nn-t"><tbody>' + w.map(function (r) {
        var x = r.username ? user(r.username) : null;
        return '<tr><td><b>' + esc(x ? x.name : (r.username || 'Unknown number')) + '</b> <span class="nn-muted">+' + esc(r.phone) + '</span></td><td><span class="nn-unsub">' + esc(WA_CAT[r.category] || r.category) + '</span></td>' +
          '<td class="nn-muted">' + esc(when(r.at)) + ' · ' + esc(r.via === 'admin' ? 'admin' : 'replied STOP on WhatsApp') + '</td>' +
          '<td style="text-align:right"><button class="nn-btn" data-resub="wa|' + esc(r.phone + '|' + r.category) + '">Turn on again</button></td></tr>';
      }).join('') + '</tbody></table>' : '<div class="nn-muted" style="padding:6px 0">Nobody has stopped WhatsApp alerts. People can reply STOP (or STOP TENDER / STOCK / GRN / SYSTEM) and START to turn them on again.</div>') + '</div>';
  }
  function resub(btn) {
    var c = sb(), p = btn.getAttribute('data-resub').split('|'); if (!c) return;
    btn.disabled = true; btn.innerHTML = '<span class="r-spin"></span>';
    var call = p[0] === 'wa' ? c.rpc('admin_wa_resubscribe', { p_phone: p[1], p_category: p[2] }) : c.rpc('admin_notify_resubscribe', { p_subject: p[0], p_category: p[1] });
    call.then(function (r) {
      if (r.error) { toast('Failed: ' + r.error.message, 'error'); btn.disabled = false; btn.textContent = p[0] === 'wa' ? 'Turn on again' : 'Subscribe again'; return; }
      toast(p[0] === 'wa' ? 'WhatsApp alerts on again' : 'Subscribed again', 'success'); load(true);
    });
  }

  function paneRules() {
    var w = draft._window, on = draft._wa_on;
    var opt = function (v, t, d) { return '<label class="nn-radio' + (w === v ? ' on' : '') + '"><input type="radio" name="nn-win" value="' + v + '"' + (w === v ? ' checked' : '') + '><b>' + t + '</b><span>' + d + '</span></label>'; };
    return '<div class="nn-grid nn-g2">' +
      '<div class="nn-card"><h4>' + I('day/night', 22) + 'WhatsApp send window</h4><div class="nn-muted">Outside the window WhatsApp messages wait and go out when it opens. E-mail and in-app are not held.</div>' +
        opt('24h', 'Any time', 'Send as soon as an alert happens.') + opt('12h', '08:00 – 20:00', 'Quiet at night.') + opt('9h', '08:00 – 17:00', 'Working hours only.') +
        '<div class="nn-note">System alerts (P1 / P2) always go immediately.</div></div>' +
      '<div class="nn-card"><h4>' + I('ui/warning', 22) + 'System alerts</h4>' +
        '<div class="nn-kv"><span>Send system alerts by WhatsApp</span>' + tg(on, 'data-wa-on="1"') + '</div>' +
        '<div class="nn-kv"><span>Repeat an open P1</span><b>every 4 h (work hours)</b></div>' +
        '<div class="nn-kv"><span>"Back to normal" message</span><b>automatic</b></div>' +
        '<div class="nn-kv"><span>Closed by hand</span><b>quiet for 4 h</b></div>' +
        '<div class="nn-note">With WhatsApp off, system alerts still show in Alerts and System Health, and by e-mail where it is switched on.</div></div></div>';
  }

  function paneLog() {
    var q = logFilter.q.toLowerCase();
    var rows = (data.log || []).filter(function (r) {
      var waFail = String(r.error || '').indexOf('WA ') === 0, emFail = !r.email_at && r.attempts > 0;
      if (logFilter.failed && !waFail && !emFail) return false;
      return !q || (String(r.title) + ' ' + (r.to || '') + ' ' + (KIND_NAME[r.kind] || r.kind)).toLowerCase().indexOf(q) >= 0;
    });
    var wa = function (r) {
      if (!r.has_wa) return '<span class="nn-muted">—</span>';
      if (String(r.error || '').indexOf('WA ') === 0) return '<span class="nn-bad" title="' + esc(r.error) + '">failed</span>';
      return r.wa_at ? '<span class="nn-ok">sent</span>' : '<span class="nn-warn">waiting</span>';
    };
    var em = function (r) {
      if (!r.has_email) return '<span class="nn-muted">—</span>';
      if (r.error === 'all recipients unsubscribed') return '<span class="nn-unsub">unsubscribed</span>';
      if (r.email_at && r.attempts > 0) return '<span class="nn-ok">sent</span>';
      if (!r.email_at && r.attempts > 0) return '<span class="nn-bad" title="' + esc(r.error || '') + '">retrying (' + r.attempts + ')</span>';
      return r.email_at ? '<span class="nn-muted">—</span>' : '<span class="nn-warn">waiting</span>';
    };
    return '<div class="nn-row nn-filt"><label class="nn-check"><input type="checkbox" id="nn-failed"' + (logFilter.failed ? ' checked' : '') + '> Failed only</label>' +
      '<input id="nn-q" class="nn-sel" style="flex:1" placeholder="Search title, person, type…" value="' + esc(logFilter.q) + '"><span class="nn-muted">' + rows.length + ' of ' + (data.log || []).length + '</span></div>' +
      '<table class="nn-t nn-log"><thead><tr><th style="width:110px">When</th><th style="width:150px">Type</th><th>Title</th><th style="width:150px">To</th><th style="width:80px">WhatsApp</th><th style="width:90px">E-mail</th></tr></thead><tbody>' +
      (rows.map(function (r) {
        return '<tr data-key="log' + esc(r.id) + '"><td class="nn-muted">' + when(r.at) + '</td><td>' + esc(KIND_NAME[r.kind] || r.kind) + '</td><td>' + esc(r.title) + (r.branch ? ' <span class="nn-muted">· ' + esc(r.branch) + '</span>' : '') + '</td>' +
          '<td class="nn-muted">' + esc(r.to || '-') + '</td><td>' + wa(r) + '</td><td>' + em(r) + '</td></tr>';
      }).join('') || '<tr><td colspan="6" class="nn-muted" style="text-align:center;padding:18px">Nothing here.</td></tr>') + '</tbody></table>';
  }

  function render() {
    var box = document.getElementById('nn-body'); if (!box) return;
    if (!data) { box.innerHTML = '<div class="r-loading"><span class="r-spin"></span> Loading…</div>'; return; }
    document.querySelectorAll('#nn .nn-tab').forEach(function (t) { t.classList.toggle('on', t.getAttribute('data-tab') === tab); });
    var snapL = window.LiveList && box.getAttribute('data-ll-tab') === tab ? LiveList.snap(box) : null;
    box.innerHTML = tab === 'ch' ? paneChannels() : tab === 'rc' ? paneRecipients() : tab === 'qh' ? paneRules() : paneLog();
    box.setAttribute('data-ll-tab', tab);
    if (snapL) LiveList.apply(box, snapL);
    var dirty = JSON.stringify(draft) !== JSON.stringify(base());
    var sv = document.getElementById('nn-save'); if (sv) sv.disabled = !dirty;
    var hint = document.getElementById('nn-hint'); if (hint) hint.textContent = dirty ? 'Unsaved changes' : 'Changes apply to the next alert.';
  }
  function base() {
    var d = {};
    TYPES.forEach(function (t) { var r = (data.routes || {})[t[0]] || { usernames: [], wa: true, email: true }; d[t[0]] = { usernames: (r.usernames || []).slice(), wa: !!r.wa, email: !!r.email }; });
    d._window = (data.wa && data.wa.window) || '24h'; d._wa_on = !(data.wa && data.wa.on === false);
    return d;
  }
  function load(keepDraft) {
    var c = sb(); if (!c) { setTimeout(function () { load(keepDraft); }, 400); return; }
    c.rpc('admin_notify_overview').then(function (r) {
      if (r.error) { var b = document.getElementById('nn-body'); if (b) b.innerHTML = '<div class="r-empty">Could not load: ' + esc(r.error.message) + '</div>'; return; }
      data = r.data; if (!keepDraft || !draft) draft = base(); render();
    });
  }
  function save() {
    var c = sb(), btn = document.getElementById('nn-save'); if (!c || !draft) return;
    btn.disabled = true; btn.innerHTML = '<span class="r-spin"></span> Saving';
    var routes = {}; TYPES.forEach(function (t) { routes[t[0]] = draft[t[0]]; });
    c.rpc('admin_notify_save', { p_routes: routes, p_window: draft._window, p_wa_on: draft._wa_on }).then(function (r) {
      btn.innerHTML = 'Save';
      if (r.error) { toast('Save failed: ' + r.error.message, 'error'); btn.disabled = false; return; }
      toast('Notification settings saved', 'success'); load(false);
    });
  }
  function test(ch) {
    var c = sb(), u = document.getElementById('nn-test-user'), res = document.getElementById('nn-test-res'); if (!c || !u) return;
    res.textContent = 'Queuing…';
    c.rpc('admin_notify_test', { p_channel: ch, p_username: u.value }).then(function (r) {
      if (r.error) { res.textContent = r.error.message; res.className = 'nn-bad'; return; }
      res.className = 'nn-ok'; res.textContent = 'Queued. It arrives within a minute; check the Delivery log.';
      setTimeout(function () { load(true); }, 70000);
    });
  }

  function open() {
    var m = document.getElementById('r-settings-modal'); if (m) m.classList.add('hidden');
    var o = document.getElementById('nn-back'); if (o) o.remove();
    o = document.createElement('div'); o.id = 'nn-back';
    o.innerHTML = '<div id="nn" role="dialog" aria-label="Notifications"><div class="nn-h">' + I('admin/announcement', 34) +
      '<div><h2>Notifications</h2><p>Who gets WhatsApp and e-mail for each kind of alert, and whether the channels work.</p></div><button class="nn-close" aria-label="Close">×</button></div>' +
      '<div class="nn-tabs">' + [['ch', 'Channels', 'admin/live_stream'], ['rc', 'Recipients', 'app_users'], ['qh', 'Send window & rules', 'admin/history'], ['lg', 'Delivery log', 'po/email_status']]
        .map(function (t) { return '<button class="nn-tab" data-tab="' + t[0] + '">' + I(t[2], 16) + t[1] + '</button>'; }).join('') + '</div>' +
      '<div class="nn-b" id="nn-body"></div><div class="nn-ftr"><span id="nn-hint" class="nn-muted"></span><button class="nn-btn" id="nn-cancel">Close</button><button class="nn-btn p" id="nn-save" disabled>Save</button></div></div>';
    document.body.appendChild(o);
    o.addEventListener('click', async function (e) {
      var t = e.target;
      if (t === o || t.closest('.nn-close') || t.id === 'nn-cancel') {
        if (draft && data && JSON.stringify(draft) !== JSON.stringify(base()) && !await rConfirm('Close without saving?')) return;
        o.remove(); return;
      }
      var b;
      if ((b = t.closest('.nn-tab'))) { tab = b.getAttribute('data-tab'); render(); return; }
      if ((b = t.closest('[data-rm]'))) { var p = b.getAttribute('data-rm').split('|'); draft[p[0]].usernames = draft[p[0]].usernames.filter(function (x) { return x !== p[1]; }); render(); return; }
      if ((b = t.closest('[data-sw]'))) { var q = b.getAttribute('data-sw').split('|'); draft[q[0]][q[1]] = !draft[q[0]][q[1]]; render(); return; }
      if (t.closest('[data-wa-on]')) { draft._wa_on = !draft._wa_on; render(); return; }
      if ((b = t.closest('[data-test]'))) { test(b.getAttribute('data-test')); return; }
      if ((b = t.closest('[data-resub]'))) { resub(b); return; }
      if (t.closest('[data-open="users"]')) { o.remove(); if (window.rOpenAppUsersFromSettings) window.rOpenAppUsersFromSettings(); return; }
      if (t.id === 'nn-save') { save(); return; }
    });
    o.addEventListener('change', function (e) {
      var t = e.target;
      if (t.matches('[data-add]') && t.value) { var k = t.getAttribute('data-add'); draft[k].usernames.push(t.value); render(); return; }
      if (t.name === 'nn-win') { draft._window = t.value; render(); return; }
      if (t.id === 'nn-failed') { logFilter.failed = t.checked; render(); return; }
    });
    o.addEventListener('input', function (e) { if (e.target.id === 'nn-q') { logFilter.q = e.target.value; var pos = e.target.selectionStart; render(); var q = document.getElementById('nn-q'); if (q) { q.focus(); q.setSelectionRange(pos, pos); } } });
    data = null; draft = null; tab = 'ch'; render(); load(false);
  }
  window.rOpenNotifications = open;

  /* add the card to the Settings modal (gear icon) */
  function mount() {
    var m = document.getElementById('r-settings-modal');
    var list = m && m.querySelector('[onclick*="rOpenPortalsFromSettings"]');
    if (!list) return false;
    if (m.querySelector('#nn-card')) return true;
    var c = document.createElement('div');
    c.id = 'nn-card'; c.setAttribute('style', list.getAttribute('style') || ''); c.onclick = open;
    c.innerHTML = '<img src="assets/icons/admin/announcement.webp" alt="" style="width:40px;height:40px;object-fit:contain;flex-shrink:0;">' +
      '<div><div style="font-size:12px;color:var(--rc-text,#fff);font-weight:600;letter-spacing:0.5px;">NOTIFICATIONS</div>' +
      '<div style="font-size:10px;color:var(--rc-text-dim,#6b7280);margin-top:2px;">WhatsApp &amp; e-mail: channels, who gets which alert, send window, delivery log</div></div>' +
      '<i class="fa-solid fa-chevron-right" style="margin-left:auto;color:var(--rc-text-dim,#6b7280);font-size:11px;"></i>';
    list.parentNode.appendChild(c);
    return true;
  }
  if (!mount()) { var n = 0, t = setInterval(function () { if (mount() || ++n > 600) clearInterval(t); }, 100); }
})();
