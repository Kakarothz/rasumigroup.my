/* noc_usettings.js: App Users › "User settings" tab (06/12/2026, owner).
   One collapsed row per user, latest settings change first (user-made changes flagged). Click a row: recent changes, Rasumi Apps
   (bell, per-alert receive / show, WhatsApp summary), Store Portal (if the user has a profile), Tender Portal (if the user has Tender).
   Editable here: bell scope, per-alert receive / show, e-Tender alerts. Store Portal and WhatsApp are edited in the Users tab
   (button "Edit in Users"). Changes are recorded in user_access_audit (DB triggers); a change made in the user's own app is
   recorded under the user's name, so "Changed by user" is real.
   Data: admin_user_settings_list / admin_user_settings_save (super admin only). Mounted by users_admin.js (tab 's'). */
(function () {
  'use strict';
  var DATA = null, KINDS = [], WA_TENDER = false, S = { q: '', f: 'all', open: {}, sub: {} };
  var GROUPS = [['Stock and purchasing', /^(delivered|sr_|stock_|transfer_|grn_|inv_|tnb_)/], ['Daily Sales and finance', /^(dsr_|fin_|claim_|do_)/],
    ['e-Tender', /^tender_/], ['VIBES', /^vibes_/], ['Account and support', /^(sec_|ticket_)/]];
  var SRC = { 'rasumi apps': 'Rasumi Apps', notifications: 'Rasumi Apps', whatsapp: 'WhatsApp', users: 'Rasumi Apps', 'store portal': 'Store Portal', 'tender portal': 'Tender Portal' };
  function esc(v) { return window.rEsc ? window.rEsc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function sb() { return window.rSupa && window.rSupa(); }
  function toast(m, t) { if (window.rToast) window.rToast(m, t, t === 'error' ? 5000 : 3000); }
  function ago(t) {
    if (!t) return ''; var m = Math.max(0, Math.round((Date.now() - new Date(t).getTime()) / 60000));
    if (m < 60) return m < 1 ? 'just now' : m + ' min ago'; var h = Math.round(m / 60); if (h < 24) return h + ' h ago';
    var d = Math.round(h / 24); return d === 1 ? 'yesterday' : d < 30 ? d + ' days ago' : new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  function when(t) { var d = new Date(t); return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
  function q(x) { return String(x).replace(/\\/g, '\\\\').replace(/'/g, "\\'"); }
  function b2s(v) { return v === true ? 'on' : v === false ? 'off' : ''; }
  function sel(name, val, opts) {
    return '<select class="rh-in sm us-sel" data-us="' + name + '">' + opts.map(function (o) { return '<option value="' + o[0] + '"' + (String(val) === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>';
  }
  function sw(name, on) { return '<span class="rh-sw"><input type="checkbox" data-us="' + name + '"' + (on ? ' checked' : '') + '><span class="rh-sw-k"></span></span>'; }
  function custom(u) { return u.notif_all || Object.keys(u.rules || {}).length || Object.keys(u.popup || {}).length || (u.tprefs && (u.tprefs.email_digest || u.tprefs.email_remind || u.tprefs.wa_digest)); }
  function recentByUser(u, field) {   // field changed by the user himself in the last 7 days -> highlight
    return (u.changes || []).some(function (c) { return c.by === 'user' && c.field === field && Date.now() - new Date(c.at).getTime() < 7 * 864e5; });
  }
  function initials(n) { return String(n || '?').split(/[\s._]+/).filter(Boolean).slice(0, 2).map(function (x) { return x[0]; }).join('').toUpperCase(); }

  function list() {
    var all = Object.keys(DATA || {}).map(function (k) { return DATA[k]; });
    var qq = S.q.trim().toLowerCase(), week = Date.now() - 7 * 864e5;
    var cnt = { all: all.length, user: 0, week: 0, custom: 0 };
    all.forEach(function (u) { if (u.last && u.last.by === 'user') cnt.user++; if (u.last && new Date(u.last.at).getTime() > week) cnt.week++; if (custom(u)) cnt.custom++; });
    var l = all.filter(function (u) {
      if (qq && (u.name + ' ' + u.username + ' ' + (u.email || '')).toLowerCase().indexOf(qq) < 0) return false;
      if (S.f === 'user') return u.last && u.last.by === 'user';
      if (S.f === 'week') return u.last && new Date(u.last.at).getTime() > week;
      if (S.f === 'custom') return custom(u);
      return true;
    }).sort(function (a, b) {
      var ta = a.last ? new Date(a.last.at).getTime() : 0, tb = b.last ? new Date(b.last.at).getTime() : 0;
      return tb - ta || String(a.name).localeCompare(String(b.name));
    });
    return { l: l, cnt: cnt };
  }

  function rowHtml(u) {
    var k = u.username.toLowerCase(), open = !!S.open[k], last = u.last;
    var chips = '<span class="us-chip">Rasumi Apps</span>' + (u.store ? '<span class="us-chip">Store Portal</span>' : '') + (u.tender ? '<span class="us-chip">Tender Portal</span>' : '') +
      (u.privilege === 'BOD' ? '<span class="us-chip us-bod">BOD</span>' : '') + (u.role === 'SUPER_ADMIN' ? '<span class="us-chip us-bod">Super Admin</span>' : '') +
      (u.status && u.status !== 'ACTIVE' ? '<span class="us-chip us-off">' + esc(u.status) + '</span>' : '');
    var right = last ? '<span class="us-by us-by-' + last.by + '">' + (last.by === 'user' ? 'Changed by user' : last.by === 'admin' ? 'Changed by admin' : 'Changed by system') + '</span>' +
      '<div class="us-last">' + esc(ago(last.at)) + ' · ' + esc(SRC[last.source] || last.source || '') + ': ' + esc(last.field) + '</div>'
      : '<div class="us-last us-none">No change yet · ' + (custom(u) ? 'custom' : 'defaults') + '</div>';
    var av = u.avatar ? '<img src="' + esc(u.avatar) + '" alt="">' : esc(initials(u.name));
    var h = '<div class="us-row' + (open ? ' open' : '') + '" data-usrow="' + esc(k) + '"><div class="us-av">' + av + '</div>' +
      '<div class="us-who"><div class="us-n">' + esc(u.name) + (u.name !== u.username ? ' <span>· ' + esc(u.username) + '</span>' : '') + '</div><div class="us-chips">' + chips + '</div></div>' +
      '<div class="us-right">' + right + '</div><i class="fa-solid fa-chevron-down us-car"></i></div>';
    if (open) h += '<div class="us-body" data-usbody="' + esc(k) + '">' + bodyHtml(u) + '</div>';
    return h;
  }

  function sec(k, id, icon, title, meta, inner, defOpen) {
    var key = k + ':' + id, o = S.sub[key] === undefined ? !!defOpen : S.sub[key];
    return '<div class="us-sec' + (o ? ' o' : '') + '"><div class="us-sh" data-ussub="' + esc(key) + '"><i class="' + icon + '"></i>' + title + '<small>' + meta + '</small><i class="fa-solid fa-chevron-down us-car2"></i></div>' +
      '<div class="us-sb">' + inner + '</div></div>';
  }

  function bodyHtml(u) {
    var k = u.username.toLowerCase(), t = u.tprefs || {}, h = '';
    // recent changes
    var ch = u.changes || [];
    h += sec(k, 'chg', 'fa-solid fa-clock-rotate-left', 'Recent changes', ch.length ? ch.length + ' latest' : 'none',
      ch.length ? ch.map(function (c) {
        return '<div class="us-chg"><span>' + esc(when(c.at)) + '</span><span><b>' + esc(SRC[c.source] || c.source) + '</b> · ' + esc(c.field) + ': ' +
          '<span class="us-old">' + esc(c.old_value == null ? '–' : String(c.old_value).slice(0, 120)) + '</span> → <span class="us-new">' + esc(c.new_value == null ? '–' : String(c.new_value).slice(0, 120)) + '</span></span>' +
          '<span class="us-by us-by-' + c.by + '" title="' + esc(c.actor) + '">' + (c.by === 'user' ? 'user' : c.by === 'admin' ? 'admin' : 'system') + '</span></div>';
      }).join('') : '<div class="us-note">No settings change recorded yet.</div>', true);
    // Rasumi Apps
    var nOver = Object.keys(u.rules || {}).length + Object.keys(u.popup || {}).filter(function (x) { return x !== '*'; }).length;
    var ra = '<div class="us-r"><span>Receive every alert kind <em>overrides the alert routes</em></span>' + sw('notif_all', u.notif_all) + '</div>' +
      '<div class="us-r"><span>Store notifications for the own branch</span>' + sw('notif_store', u.notif_store) + '</div>' +
      '<div class="us-r"><span>Default for every alert</span>' + sel('popup:*', b2s((u.popup || {})['*']), [['', 'Slide-in + sound (default)'], ['on', 'Slide-in + sound'], ['off', 'Bell only, silent']]) + '</div>';
    var per = '';
    GROUPS.forEach(function (g) {
      var ks = KINDS.filter(function (x) { return g[1].test(x.kind); }); if (!ks.length) return;
      per += '<div class="us-g">' + esc(g[0]) + '</div><table class="us-t"><tbody>' + ks.map(function (x) {
        return '<tr><td>' + esc(x.label || x.kind) + '<small>' + esc(x.kind) + '</small></td>' +
          '<td>' + sel('rule:' + x.kind, b2s((u.rules || {})[x.kind]), [['', 'Receive: default'], ['on', 'Receive: always'], ['off', 'Receive: never']]) + '</td>' +
          '<td>' + sel('popup:' + x.kind, b2s((u.popup || {})[x.kind]), [['', 'Show: default'], ['on', 'Show: slide-in + sound'], ['off', 'Show: bell only']]) + '</td></tr>';
      }).join('') + '</tbody></table>';
    });
    if (u.branch_rules) per += '<div class="us-note">' + u.branch_rules + ' branch-only rule(s) are kept as they are.</div>';
    ra += sec(k, 'per', 'fa-regular fa-bell', 'Per alert', KINDS.length + ' kinds · ' + (nOver ? nOver + ' custom' : 'all default'),
      '<div class="us-note" style="margin-top:0">Receive: default follows the alert route (department / branch / team). Show: default follows the line above.</div>' + per, false);
    var wa = u.wa || {}, kinds = (wa.on && wa.kinds) ? wa.kinds : [];
    ra += '<div class="us-r"><span><i class="fa-brands fa-whatsapp" style="color:' + (kinds.length ? '#25d366' : 'inherit') + '"></i> WhatsApp alerts <em>' +
      (kinds.length ? kinds.length + ' on · ' + esc(wa.phone || '') + ' · ' + esc((wa.branches || []).join(', ') || 'all branches') : 'off' + (wa.phone ? ' · ' + esc(wa.phone) : ' · no number')) +
      '</em></span><button class="rh-btn sm" data-usedit="' + esc(u.username) + '">Edit in Users</button></div>';
    h += sec(k, 'ra', 'fa-solid fa-desktop', 'Rasumi Apps', (u.notif_all ? 'all alerts · ' : '') + (nOver ? nOver + ' custom' : 'defaults'), ra, true);
    // Store Portal
    if (u.store) {
      var st = u.store, caps = Object.keys(st.caps || {}).filter(function (c) { return st.caps[c] === true; });
      h += sec(k, 'sp', 'fa-solid fa-store', 'Store Portal', esc((st.role || '-') + ' · ' + (st.branch || '-')) + (st.totp ? ' · 2FA on' : ''),
        '<div class="us-kv"><span>Role / branch</span><b' + (recentByUser(u, 'role / branch') ? ' class="us-hl"' : '') + '>' + esc((st.role || '-') + ' · ' + (st.branch || '-')) + '</b></div>' +
        '<div class="us-kv"><span>Status</span><b>' + (st.active ? 'Active' : 'Inactive') + '</b></div>' +
        '<div class="us-kv"><span>Permissions</span><b' + (recentByUser(u, 'permissions') ? ' class="us-hl"' : '') + '>' + esc(caps.join(', ').replace(/_/g, ' ') || 'role default') + '</b></div>' +
        '<div class="us-kv"><span>WhatsApp (Store Portal)</span><b' + (recentByUser(u, 'whatsapp') ? ' class="us-hl"' : '') + '>' + (st.wa ? 'On · ' + esc(st.wa_phone || '') : 'Off') + '</b></div>' +
        '<div class="us-kv"><span>2FA</span><b' + (recentByUser(u, '2FA') ? ' class="us-hl"' : '') + '>' + (st.totp ? 'On' : 'Off') + '</b></div>' +
        '<div style="text-align:right;margin-top:6px"><button class="rh-btn sm" data-usedit="' + esc(u.username) + '">Edit in Users</button></div>', false);
    }
    // Tender Portal
    if (u.tender) {
      var on = (t.email_digest ? 1 : 0) + (t.email_remind ? 1 : 0) + (t.wa_digest ? 1 : 0);
      var row = function (f, field, label, extra) {
        return '<div class="us-r' + (recentByUser(u, field) ? ' us-hlr' : '') + '"><span>' + label + (extra ? ' <em>' + extra + '</em>' : '') + (recentByUser(u, field) ? ' <span class="us-by us-by-user">changed by user</span>' : '') + '</span>' + sw('tender:' + f, t[f]) + '</div>';
      };
      h += sec(k, 'tp', 'fa-solid fa-gavel', 'Tender Portal', (on ? on + ' on' : 'all off') + (t.updated_at ? ' · changed ' + esc(ago(t.updated_at)) : ''),
        row('email_digest', 'e-mail scan digest', 'E-mail the scan digest', u.has_email ? '' : 'no e-mail on the account') +
        row('email_remind', 'e-mail deadline reminders', 'E-mail deadline reminders', 'My Opportunities') +
        row('wa_digest', 'WhatsApp digest', 'WhatsApp the digest', WA_TENDER && u.wa_ready ? '' : 'needs WhatsApp on for this user and the TENDER route'), true);
    }
    h += '<div class="us-foot"><span class="us-note">The user sees the change at the next alert or the next portal refresh.</span><button class="rh-btn primary sm" data-ussave="' + esc(u.username) + '"><i class="fa-solid fa-floppy-disk"></i> Save settings</button></div>';
    return h;
  }

  function render() {
    var p = document.getElementById('r-hu-pane-s'); if (!p) return;
    if (!DATA) { p.innerHTML = '<div class="us-note" style="padding:20px">Loading…</div>'; return; }
    var r = list(), F = [['all', 'All', r.cnt.all], ['user', 'Changed by user', r.cnt.user], ['week', 'Last 7 days', r.cnt.week], ['custom', 'Custom', r.cnt.custom]];
    var keep = document.activeElement && document.activeElement.id === 'us-q', pos = keep ? document.activeElement.selectionStart : 0;
    p.innerHTML = '<div class="us-top"><div class="us-search"><i class="fa-solid fa-magnifying-glass"></i><input id="us-q" placeholder="Name, username or e-mail" value="' + esc(S.q) + '"></div>' +
      F.map(function (f) { return '<button class="us-f' + (S.f === f[0] ? ' on' : '') + '" data-usf="' + f[0] + '">' + f[1] + ' <span>' + f[2] + '</span></button>'; }).join('') +
      '<button class="rh-btn sm" id="us-refresh" style="margin-left:auto"><i class="fa-solid fa-rotate"></i> Refresh</button></div>' +
      '<div class="us-sort">Latest change first · click a user to open the settings</div>' +
      '<div class="us-list">' + (r.l.length ? r.l.map(rowHtml).join('') : '<div class="us-note" style="padding:20px;text-align:center">No user matches.</div>') + '</div>';
    if (keep) { var i = document.getElementById('us-q'); i.focus(); try { i.setSelectionRange(pos, pos); } catch (e) {} }
  }

  function load() {
    var c = sb(); if (!c) return;
    DATA = DATA || null; render();
    c.rpc('admin_user_settings_list').then(function (r) {
      var d = r && r.data || {};
      if (r.error || !d.ok) { var p = document.getElementById('r-hu-pane-s'); if (p) p.innerHTML = '<div class="us-note" style="padding:20px">' + esc((r.error && r.error.message) || d.message || 'Not allowed') + '</div>'; return; }
      DATA = d.users || {}; KINDS = d.kinds || []; WA_TENDER = !!d.wa_tender_on; render();
    });
  }
  window.rUsTabLoad = load;

  function save(uname) {
    var k = uname.toLowerCase(), box = document.querySelector('[data-usbody="' + k + '"]'), u = DATA[k]; if (!box || !u) return;
    var p = { rules: {}, popup: {}, tender: {} }, val = function (s) { return s === 'on' ? true : s === 'off' ? false : null; };
    box.querySelectorAll('[data-us]').forEach(function (el) {
      var key = el.getAttribute('data-us'), v = el.type === 'checkbox' ? el.checked : val(el.value);
      if (key === 'notif_all' || key === 'notif_store') { if (v !== u[key]) p[key] = v; return; }
      var i = key.indexOf(':'), g = key.slice(0, i), n = key.slice(i + 1);
      if (g === 'rule') { var o = (u.rules || {})[n]; if ((o === undefined ? null : o) !== v) p.rules[n] = v; }
      else if (g === 'popup') { var o2 = (u.popup || {})[n]; if ((o2 === undefined ? null : o2) !== v) p.popup[n] = v; }
      else if (g === 'tender') { if (!!(u.tprefs || {})[n] !== v) p.tender[n] = v; }
    });
    if (!Object.keys(p.tender).length) delete p.tender;
    var n = Object.keys(p.rules).length + Object.keys(p.popup).length + (p.tender ? Object.keys(p.tender).length : 0) + ('notif_all' in p) + ('notif_store' in p);
    if (!n) { toast('Nothing changed for ' + uname); return; }
    var btn = box.querySelector('[data-ussave]'); if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving…'; }
    sb().rpc('admin_user_settings_save', { p_username: uname, p_patch: p }).then(function (r) {
      var d = r.data || {};
      if (r.error || !d.ok) throw new Error((r.error && r.error.message) || d.message || 'Not saved');
      delete d.ok; DATA[k] = d; render(); toast(n + ' setting' + (n > 1 ? 's' : '') + ' saved for ' + uname, 'success');
    }).catch(function (e) { toast('Settings: ' + (e.message || e), 'error'); if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save settings'; } });
  }

  document.addEventListener('click', function (e) {
    var pane = e.target.closest('#r-hu-pane-s'); if (!pane) return;
    var t = e.target, el;
    if ((el = t.closest('[data-usf]'))) { S.f = el.getAttribute('data-usf'); render(); return; }
    if (t.closest('#us-refresh')) { load(); return; }
    if ((el = t.closest('[data-ussave]'))) { save(el.getAttribute('data-ussave')); return; }
    if ((el = t.closest('[data-usedit]'))) {   // open the Users tab on this user (Store Portal / WhatsApp are edited there)
      var name = el.getAttribute('data-usedit');
      if (window.rHuTab) window.rHuTab('u');
      setTimeout(function () { var sr = document.getElementById('r-hu-search'); if (sr) { sr.value = name; if (window.rHuFilter) window.rHuFilter(); else sr.dispatchEvent(new Event('input', { bubbles: true })); } }, 150);
      return;
    }
    if ((el = t.closest('[data-ussub]'))) { var key = el.getAttribute('data-ussub'), s2 = el.parentNode; s2.classList.toggle('o'); S.sub[key] = s2.classList.contains('o'); return; }
    if (t.closest('.us-body')) return;
    if ((el = t.closest('[data-usrow]'))) { var k = el.getAttribute('data-usrow'); S.open[k] = !S.open[k]; render(); }
  });
  document.addEventListener('input', function (e) { if (e.target.id === 'us-q') { S.q = e.target.value; clearTimeout(S._t); S._t = setTimeout(render, 200); } });

  var css = document.createElement('style');
  css.textContent =
    '#r-hu-pane-s{padding:14px 22px 20px}' +
    '.us-top{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.us-search{display:flex;align-items:center;gap:8px;flex:1;min-width:220px;max-width:340px;border:1px solid var(--rc-border,#374151);border-radius:10px;padding:0 10px;height:36px}' +
    '.us-search input{background:none;border:0;outline:0;color:inherit;flex:1;font:inherit;font-size:13px}.us-search i{opacity:.6;font-size:12px}' +
    '.us-f{background:none;border:1px solid var(--rc-border,#374151);color:var(--rc-text-dim,#9ca3af);border-radius:999px;padding:5px 11px;font:inherit;font-size:12px;cursor:pointer}' +
    '.us-f span{opacity:.75;margin-left:3px}.us-f.on{color:var(--rc-text,#fff);border-color:var(--rc-cyan,#D97757);background:rgba(217,119,87,.12)}' +
    '.us-sort{font-size:11px;color:var(--rc-text-dim,#9ca3af);margin:10px 0 6px}.us-list{border:1px solid var(--rc-border,#374151);border-radius:12px;overflow:hidden}' +
    '.us-row{display:grid;grid-template-columns:34px minmax(0,1fr) auto 16px;gap:12px;align-items:center;padding:10px 14px;border-top:1px solid var(--rc-border,#2a2f3a);cursor:pointer}' +
    '.us-list>.us-row:first-child{border-top:0}.us-row:hover{background:rgba(255,255,255,.03)}.us-row.open{background:rgba(217,119,87,.06)}' +
    '.us-av{width:32px;height:32px;border-radius:50%;background:rgba(255,255,255,.08);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:600;overflow:hidden}.us-av img{width:100%;height:100%;object-fit:cover}' +
    '.us-n{font-size:13px;font-weight:600}.us-n span{font-weight:400;color:var(--rc-text-dim,#9ca3af)}.us-chips{margin-top:3px;display:flex;gap:4px;flex-wrap:wrap}' +
    '.us-chip{font-size:10.5px;padding:1px 7px;border-radius:6px;background:rgba(255,255,255,.07);color:var(--rc-text-dim,#9ca3af)}.us-bod{background:rgba(168,85,247,.16);color:#d8b4fe}.us-off{background:rgba(239,68,68,.15);color:#fca5a5}' +
    '.us-right{text-align:right;font-size:11.5px}.us-last{color:var(--rc-text-dim,#9ca3af);margin-top:3px;max-width:320px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.us-none{margin:0}' +
    '.us-by{font-size:10.5px;padding:1px 7px;border-radius:6px;white-space:nowrap}.us-by-user{background:rgba(234,179,8,.16);color:#fcd34d}.us-by-admin{background:rgba(59,130,246,.16);color:#93c5fd}.us-by-system{background:rgba(255,255,255,.07);color:var(--rc-text-dim,#9ca3af)}' +
    '.us-car{font-size:10px;opacity:.55;transition:transform .15s}.us-row.open .us-car{transform:rotate(180deg)}' +
    '.us-body{padding:6px 14px 14px 60px;border-top:1px dashed var(--rc-border,#374151)}' +
    '.us-sec{border:1px solid var(--rc-border,#374151);border-radius:10px;margin-top:8px}.us-sh{display:flex;align-items:center;gap:8px;padding:9px 12px;font-size:12.5px;font-weight:600;cursor:pointer}' +
    '.us-sh small{margin-left:auto;font-weight:400;color:var(--rc-text-dim,#9ca3af);font-size:11px}.us-car2{font-size:9px;opacity:.5;transition:transform .15s}.us-sec.o>.us-sh .us-car2{transform:rotate(180deg)}' +
    '.us-sb{display:none;padding:0 12px 10px;font-size:12px}.us-sec.o>.us-sb{display:block}.us-sb .us-sec{margin-top:8px}' +
    '.us-r{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid var(--rc-border,#2a2f3a)}.us-r:last-child{border-bottom:0}' +
    '.us-r em,.us-note em{font-style:normal;color:var(--rc-text-dim,#9ca3af);font-size:11px;margin-left:4px}.us-hlr{background:rgba(234,179,8,.07);margin:0 -12px;padding:6px 12px}' +
    '.us-kv{display:flex;justify-content:space-between;gap:12px;padding:5px 0;border-bottom:1px solid var(--rc-border,#2a2f3a)}.us-kv b{font-weight:500;text-align:right}.us-hl{background:rgba(234,179,8,.16);color:#fcd34d;border-radius:4px;padding:0 5px}' +
    '.us-chg{display:grid;grid-template-columns:96px minmax(0,1fr) 52px;gap:10px;padding:5px 0;border-bottom:1px solid var(--rc-border,#2a2f3a);font-size:11.5px}.us-chg:last-child{border-bottom:0}.us-chg b{font-weight:600}' +
    '.us-old{color:var(--rc-text-dim,#9ca3af);text-decoration:line-through}.us-new{color:var(--rc-text,#fff)}.us-chg .us-by{justify-self:end;align-self:start}' +
    '.us-g{font-size:10.5px;text-transform:uppercase;letter-spacing:.6px;color:var(--rc-text-dim,#9ca3af);margin:10px 0 4px}.us-t{width:100%;border-collapse:collapse}' +
    '.us-t td{padding:4px 6px;border-bottom:1px solid var(--rc-border,#2a2f3a)}.us-t td:first-child{width:50%}.us-t small{display:block;color:var(--rc-text-dim,#9ca3af);font-size:10px}.us-sel{min-width:160px}' +
    '.us-note{font-size:11px;color:var(--rc-text-dim,#9ca3af);margin-top:6px}.us-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:12px}' +
    '.rh-wad>summary{list-style:none;cursor:pointer}.rh-wad>summary::-webkit-details-marker{display:none}.rh-wad-h{font-size:11px;font-weight:400;color:var(--rc-text-dim,#9ca3af);margin-left:8px;text-transform:none;letter-spacing:0}' +
    '.rh-wad-c{margin-left:auto;font-size:10px;opacity:.55;transition:transform .15s}.rh-wad[open] .rh-wad-c{transform:rotate(180deg)}.rh-wad:not([open]){margin-bottom:4px}';
  document.head.appendChild(css);
})();
