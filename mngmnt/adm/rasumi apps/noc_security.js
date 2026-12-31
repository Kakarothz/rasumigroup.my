/* noc_security.js: Security menu (04/12/2026). Super Admin only.
   Device Access   - every PC that signs in to Rasumi Apps: Approved / Pending / Blocked, approve or block (one or many),
                     mode Alert only / Strict. Data: admin_sec_overview, admin_sec_device_set, admin_sec_mode_set.
   Sign-in Activity- every sign-in through the device check (allowed, held, blocked) + devices per ID. admin_sec_signins.
   Web Access      - Rasumi Apps web (19/12/2026): signed in now, trusted browsers, every web sign-in with place, rules. admin_web_access(_act).
   Audit Trail     - who approved / blocked / changed the mode and when (read-only table). admin_sec_audit.
   Alert Settings  - where the security alert goes (owner only, fixed) and the last alerts sent. admin_sec_alert_settings.
   Adds its routes without touching app.js routing (same as noc_sr.js). */
(function () {
  'use strict';
  var ROUTES = { 'r-sec-devices': 'Device Access', 'r-sec-signins': 'Sign-in Activity', 'r-sec-web': 'Web Access', 'r-sec-audit': 'Audit Trail', 'r-sec-alerts': 'Alert Settings' };
  var st = { web: null, wtab: 'sessions', wq: '', wdays: 7, route: null, ov: null, sel: {}, f: 'all', q: '', timer: null, busy: false, signins: null, audit: null, alerts: null, err: null };
  var G = '#22ff88', Y = '#ffb020', R = '#ff3b5c', C = '#22d3ee';

  var CSS = '' +
    '.sec-row{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin:4px 0 14px}' +
    '@media(max-width:900px){.sec-row{grid-template-columns:repeat(2,minmax(0,1fr))}}' +
    '.sec-ta{--c:#22ff88;position:relative;background:#030806;border:1px solid color-mix(in srgb,var(--c) 35%,transparent);padding:12px 14px;font-family:"JetBrains Mono",Consolas,monospace;overflow:hidden;cursor:pointer;' +
      'clip-path:polygon(0 0,calc(100% - 14px) 0,100% 14px,100% 100%,14px 100%,0 calc(100% - 14px))}' +
    '.sec-ta:before{content:"";position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(255,255,255,.035) 0 1px,transparent 1px 3px);pointer-events:none}' +
    '.sec-ta:after{content:"";position:absolute;inset:0;background:radial-gradient(120% 90% at 0 0,color-mix(in srgb,var(--c) 14%,transparent),transparent 60%);pointer-events:none}' +
    '.sec-ta.on{border-color:var(--c)}' +
    '.sec-ta .h{display:flex;justify-content:space-between;gap:6px;font-size:10.5px;color:var(--c);opacity:.85;white-space:nowrap;overflow:hidden}.sec-ta .h i{font-style:normal;color:#5b6b63}' +
    '.sec-ta .v{font-size:34px;font-weight:700;color:var(--c);text-shadow:0 0 12px color-mix(in srgb,var(--c) 70%,transparent);margin:6px 0 2px;line-height:1}' +
    '.sec-ta .v:after{content:"_";animation:secb 1s steps(1) infinite;margin-left:4px}' +
    '.sec-ta .s{font-size:10.5px;color:#7d8b84}.sec-ta .bar{margin-top:8px;font-size:10px;color:var(--c);letter-spacing:1px;opacity:.8;white-space:nowrap;overflow:hidden}' +
    '@keyframes secb{50%{opacity:0}}@media(prefers-reduced-motion:reduce){.sec-ta .v:after{animation:none}}' +
    '.sec-mode{display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:9px 14px;border:1px solid rgba(255,176,32,.35);background:#0a0803;font:12px "JetBrains Mono",Consolas,monospace;color:#d6d3c4;margin-bottom:12px}' +
    '.sec-mode b{color:#ffb020}.sec-mode .sw{margin-left:auto;display:inline-flex;gap:6px}' +
    '.sec-mode .sw .r-btn-sm.act{background:#f97316!important;border-color:#f97316!important;color:#fff!important}' +
    '.sec-sub{font-size:10.5px;color:#8b93a7}.sec-dim{color:#64748b}' +
    '.sec-inst-h{margin:18px 0 8px;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#cbd5e1}' +
    '.sec-bulk{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px;font-size:12px;color:#9ca3af}' +
    '.sec-ib{width:14px;height:14px;vertical-align:-3px;margin-right:5px}' +
    '.sec-btn-g{border-color:#16a34a!important;color:#4ade80!important}.sec-btn-r{border-color:#ef4444!important;color:#f87171!important}' +
    '.sec-term{font:12px "JetBrains Mono",Consolas,monospace}' +
    '@media(max-width:700px){.sec-hide-m{display:none}}';
  function addCss() { if (document.getElementById('sec-css')) return; var s = document.createElement('style'); s.id = 'sec-css'; s.textContent = CSS; document.head.appendChild(s); }

  function esc(v) { return window.rEsc ? window.rEsc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function hm(t) { return t ? new Date(t).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'; }
  function ago(t) {
    if (!t) return ''; var s = Math.max(0, (Date.now() - new Date(t).getTime()) / 1000);
    if (s < 90) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 172800) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' days ago';
  }
  function who(u) { return String(u || '').toLowerCase() === 'mustaqim' ? 'SUPER ADMIN' : String(u || '—'); }
  function view() { return document.getElementById('r-view-area'); }
  function sb() { return window.rSupa && window.rSupa(); }
  function img(p, s) { return '<img class="sec-ib" src="assets/icons/' + p + '.webp" alt=""' + (s ? ' style="width:' + s + 'px;height:' + s + 'px"' : '') + '>'; }
  function bar(n, tot, tail) { var k = tot ? Math.max(n ? 1 : 0, Math.round(12 * n / tot)) : 0; return '[' + '█'.repeat(k) + '░'.repeat(12 - k) + '] ' + tail; }
  function card(c, host, val, sub, b, f) {
    return '<div class="sec-ta' + (st.f === f ? ' on' : '') + '" style="--c:' + c + '" data-secf="' + f + '"><div class="h"><span>root@rasumi:~$ ' + host + '</span><i>[LIVE]</i></div>' +
      '<div class="v">' + esc(String(val)) + '</div><div class="s">// ' + sub + '</div><div class="bar">' + b + '</div></div>';
  }
  var SRC = { seed: 'In use before 04/12', invitation: 'Invitation e-mail', signup_no_invite: 'Sign-up without invitation',
              known_user_new_device: 'Known user, new device', super_admin: 'Super Admin' };
  function badge(d) {
    if (d.status === 'pending') return '<span class="r-badge r-badge-warn">PENDING' + (st.ov && st.ov.mode === 'strict' ? ' · ON HOLD' : ' · ALERT ONLY') + '</span>';
    if (d.status === 'blocked') return '<span class="r-badge r-badge-err">BLOCKED</span>';
    if (d.status === 'expired') return '<span class="r-badge" style="color:#94a3b8;border:1px solid #475569">EXPIRED</span>';
    return '<span class="r-badge r-badge-ok">APPROVED' + (d.source === 'known_user_new_device' && (Date.now() - new Date(d.first_seen).getTime()) < 7 * 864e5 ? ' · ALERT SENT' : '') + '</span>';
  }
  function setBadge() {
    var el = document.getElementById('r-nb-sec'); if (!el || !st.ov) return;
    var n = st.ov.counts ? st.ov.counts.pending : 0;
    el.textContent = n; el.style.display = n ? 'inline' : 'none';
  }

  /* ───────── Device Access ───────── */
  var FILT = { all: function () { return true; }, pending: function (d) { return d.status === 'pending'; }, approved: function (d) { return d.status === 'approved'; },
               blocked: function (d) { return d.status === 'blocked'; }, newd: function (d) { return d.source !== 'seed' && (Date.now() - new Date(d.first_seen).getTime()) < 7 * 864e5; } };
  function renderDevices() {
    var v = view(); if (!v) return;
    var o = st.ov, h = '<div class="r-panel"><div class="r-panel-hdr"><h3><img src="assets/icons/nav/security.webp" alt="" style="width:26px;height:26px;vertical-align:-7px;margin-right:8px">DEVICE ACCESS</h3>';
    if (!o) { v.innerHTML = h + '</div>' + (st.err ? '<div class="r-empty">Could not load: ' + esc(st.err) + '</div>' : '<div class="r-empty"><span class="r-spin"></span> Loading…</div>') + '</div>'; return; }
    var c = o.counts || {}, devs = o.devices || [], tot = devs.length || 1;
    // 06/12/2026 owner: every installed PC, not only the ones that signed in (machine_status: installed / not signed in / retired > 60 days)
    var inst = o.installed || [], uns = inst.filter(function (d) { return !d.signed && !d.retired; }), ret = inst.filter(function (d) { return d.retired; });
    h += '<div class="r-filter-bar">' + [['all', 'All', devs.length + uns.length], ['pending', 'Pending', c.pending], ['approved', 'Approved', c.approved], ['blocked', 'Blocked', c.blocked],
        ['unsigned', 'Not signed in', uns.length], ['retired', 'Retired', ret.length]].map(function (x) {
      return '<button class="r-btn-sm' + (st.f === x[0] ? ' active' : '') + '" data-secf="' + x[0] + '"' + (x[0] === 'pending' && x[2] ? ' style="border-color:#f59e0b;color:#fbbf24"' : '') + '>' + x[1] + ' (' + (x[2] || 0) + ')</button>';
    }).join('') + '<input class="r-filter-input" id="sec-q" placeholder="Filter device, user or IP…" value="' + esc(st.q) + '"></div></div>';
    h += '<div class="sec-row">' +
      card(G, 'approved', c.approved || 0, 'allowed to sign in', bar(c.approved || 0, tot, Math.round(100 * (c.approved || 0) / tot) + '%'), 'approved') +
      card(Y, 'pending', c.pending || 0, o.mode === 'strict' ? 'sign-in on hold' : 'waiting for review', bar(c.pending || 0, tot, c.pending ? 'ACTION NEEDED' : 'CLEAR'), 'pending') +
      card(R, 'blocked', c.blocked || 0, 'sign-in refused', bar(c.blocked || 0, tot, (c.blocked || 0) + ' DEVICE' + (c.blocked === 1 ? '' : 'S')), 'blocked') +
      card(C, 'new_device --7d', c.new_7d || 0, 'first seen in 7 days', bar(c.new_7d || 0, tot, (c.held_7d || 0) + ' REFUSED'), 'newd') + '</div>';
    h += '<div class="sec-mode">' + img('ui/warning', 16) + '<b>MODE:</b>' + (o.mode === 'strict'
      ? ' strict · sign-up without invitation = on hold until approved · branch PC + invitation = auto approved · known user on new device = alert only'
      : ' alert only · nobody is held; sign-up without invitation = alert + waits for your review · blocked devices are always refused') +
      '<span class="sw"><button class="r-btn-sm' + (o.mode !== 'strict' ? ' act' : '') + '" data-secmode="alert">Alert only</button><button class="r-btn-sm' + (o.mode === 'strict' ? ' act' : '') + '" data-secmode="strict">Strict</button></span></div>';
    var q = st.q.trim().toLowerCase(), list = (st.f === 'unsigned' || st.f === 'retired') ? [] : devs.filter(FILT[st.f] || FILT.all).filter(function (d) {
      return !q || [d.host, (d.users || []).join(' '), d.ip, d.geo, d.branch, d.email].join(' ').toLowerCase().indexOf(q) >= 0;
    });
    var qi = function (d) { return !q || [d.host, d.ip, d.geo, d.branch, d.version].join(' ').toLowerCase().indexOf(q) >= 0; };
    var instTable = function (rows, title, note, isRet) {
      if (!rows.length) return '';
      return '<div class="sec-inst-h">' + title + ' <span class="sec-dim">(' + rows.length + ')</span><span class="sec-sub" style="margin-left:10px">' + note + '</span></div>' +
        '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>DEVICE</th><th class="sec-hide-m">BRANCH</th><th>INSTALLED</th><th>LAST SEEN</th><th class="sec-hide-m">IP / LOCATION</th><th>STATUS</th></tr></thead><tbody>' +
        rows.map(function (d) {
          return '<tr' + (isRet ? ' style="opacity:.62"' : '') + '><td class="r-font-mono" style="white-space:nowrap">' + img(/laptop/i.test(d.host) ? 'device_laptop' : 'device_desktop', 18) + esc(String(d.host).toUpperCase()) +
            '<div class="sec-sub" style="margin-left:23px">' + esc(d.version ? 'v' + d.version : '') + (d.os ? ' · ' + esc(String(d.os).slice(0, 24)) : '') + '</div></td>' +
            '<td class="sec-hide-m">' + esc(d.branch || '—') + '</td>' +
            '<td style="white-space:nowrap">' + esc(hm(d.first_seen)) + '</td>' +
            '<td style="white-space:nowrap">' + (d.online ? '<span class="r-badge r-badge-ok">ONLINE</span>' : esc(ago(d.last_seen))) + '</td>' +
            '<td class="r-font-mono sec-hide-m">' + esc(d.ip || '—') + '<div class="sec-sub">' + esc(d.geo || '') + '</div></td>' +
            '<td>' + (isRet ? '<span class="r-badge" style="background:rgba(148,163,184,.12);color:#94a3b8;border-color:rgba(148,163,184,.3)">RETIRED</span><div class="sec-sub">no heartbeat for 60+ days</div>'
              : '<span class="r-badge" style="background:rgba(56,189,248,.12);color:#7dd3fc;border-color:rgba(56,189,248,.35)">INSTALLED</span><div class="sec-sub">nobody signed in yet</div>') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    };
    var extra = '';
    if (st.f === 'all' || st.f === 'unsigned') extra += instTable(uns.filter(qi), 'Installed, not signed in', 'Rasumi Apps is installed and running; it appears above with its user after the first sign-in.', false);
    if (st.f === 'retired') extra += instTable(ret.filter(qi), 'Retired', 'Old installs with no heartbeat for 60 days or more (replaced or unused PCs). Kept for the record.', true);
    else if (st.f === 'all' && ret.length) extra += '<div class="sec-sub" style="margin-top:10px">' + ret.length + ' retired PC(s) hidden (no heartbeat for 60+ days). <a href="#" data-secf2="retired">Show retired</a></div>';
    if (!list.length && (st.f === 'unsigned' || st.f === 'retired')) h += extra || '<div class="r-empty">No device in this view.</div>';
    else if (!list.length) h += '<div class="r-empty">No device in this view.</div>' + extra;
    else {
      h += '<div class="r-table-wrap"><table class="r-table"><thead><tr><th style="width:26px"></th><th>DEVICE</th><th>USER</th><th class="sec-hide-m">BRANCH</th><th class="sec-hide-m">SOURCE</th><th>FIRST SEEN</th><th class="sec-hide-m">IP / LOCATION</th><th>STATUS</th><th style="text-align:right">ACTION</th></tr></thead><tbody>';
      list.forEach(function (d) {
        var us = d.users || [], u1 = us[0] || '—';
        var isOwner = us.some(function (u) { return String(u).toLowerCase() === 'mustaqim'; });
        var act = isOwner && d.status === 'approved' ? '<span class="sec-sub">Super Admin PC</span>' : d.status === 'blocked'
          ? '<button class="r-btn-sm" data-secact="approved" data-h="' + esc(d.host) + '">' + img('ui2/refresh') + 'Unblock</button>'
          : (d.status === 'pending' || d.status === 'expired'
            ? '<button class="r-btn-sm sec-btn-g" data-secact="approved" data-h="' + esc(d.host) + '">' + img('ui/check') + 'Approve</button> '
            : '') + '<button class="r-btn-sm sec-btn-r" data-secact="blocked" data-h="' + esc(d.host) + '">' + img('ui/cross') + 'Block</button>' +
            ' <button class="r-btn-sm" title="Block the device and disable its personal accounts" data-secact="disable" data-h="' + esc(d.host) + '">' + img('ui2/revoke') + '</button>';
        h += '<tr' + (d.status === 'pending' ? ' style="background:rgba(245,158,11,.07)"' : '') + '>' +
          '<td><input type="checkbox" data-secsel="' + esc(d.host) + '"' + (st.sel[d.host] ? ' checked' : '') + '></td>' +
          '<td class="r-font-mono" style="white-space:nowrap">' + img(/laptop/i.test(d.host) ? 'device_laptop' : 'device_desktop', 18) + esc(String(d.host).toUpperCase()) +
            '<div class="sec-sub" style="margin-left:23px">' + esc(d.version ? 'v' + d.version : '') + (d.os ? ' · ' + esc(String(d.os).slice(0, 24)) : '') + '</div></td>' +
          '<td>' + esc(who(u1)) + (us.length > 1 ? ' <span class="sec-dim">+' + (us.length - 1) + '</span>' : '') +
            '<div class="sec-sub">' + [us.length > 1 ? 'Shared PC · ' + esc(us.slice(1, 4).map(who).join(', ')) : (d.email ? esc(d.email) : ''),
              d.user_new_30d > 1 ? d.user_devices + ' devices, ' + d.user_new_30d + ' new in 30 days' : '',
              // 06/12/2026: PC owned by one person (only individual account that signed in here); team-ID work counts for that person
              d.owner && d.owner.status === 'owner' && us.map(function (x) { return String(x).toLowerCase(); }).indexOf(String(d.owner.username).toLowerCase()) !== 0
                ? '<span style="color:#fcd34d">Owner: ' + esc(who(d.owner.username)) + (d.owner.team_logs ? ' · ' + d.owner.team_logs + ' team-ID jobs' : '') + '</span>' : ''].filter(Boolean).join(' · ') + '</div></td>' +
          '<td class="sec-hide-m">' + esc(d.branch || '—') + '</td>' +
          '<td class="sec-hide-m">' + esc(SRC[d.source] || d.source) + '</td>' +
          '<td style="white-space:nowrap">' + esc(hm(d.first_seen)) + '<div class="sec-sub">last ' + esc(ago(d.last_seen)) + '</div></td>' +
          '<td class="r-font-mono sec-hide-m">' + esc(d.ip || '—') + '<div class="sec-sub">' + esc(d.geo || '') + '</div></td>' +
          '<td>' + badge(d) + (d.decided_by && d.status !== 'approved' || (d.decided_by && d.source !== 'seed') ? '<div class="sec-sub">' + esc(who(d.decided_by)) + ' · ' + esc(hm(d.decided_at)) + '</div>' : '') + '</td>' +
          '<td style="text-align:right;white-space:nowrap">' + act + '</td></tr>';
      });
      h += '</tbody></table></div>' + extra;
    }
    var nSel = Object.keys(st.sel).filter(function (k) { return st.sel[k]; }).length;
    h += '<div class="sec-bulk">' + nSel + ' selected ' +
      '<button class="r-btn-sm sec-btn-g" data-secbulk="approved"' + (nSel ? '' : ' disabled') + '>' + img('ui/check') + 'Approve selected</button>' +
      '<button class="r-btn-sm sec-btn-r" data-secbulk="blocked"' + (nSel ? '' : ' disabled') + '>' + img('ui/cross') + 'Block selected</button>' +
      '<button class="r-btn-sm" style="margin-left:auto" data-secbulk="allpending"' + (c.pending ? '' : ' disabled') + '>' + img('ui/check') + 'Approve all pending</button></div>' +
      '<div class="sec-sub" style="margin-top:8px">Refreshes every 30 seconds. Block closes every session on that PC at once and refuses sign-in. Pending devices expire after 7 days.</div></div>';
    v.innerHTML = h;
    wireDevices(v);
  }
  function wireDevices(v) {
    v.querySelectorAll('[data-secf]').forEach(function (b) { b.onclick = function () { var f = b.getAttribute('data-secf'); st.f = st.f === f && f !== 'all' ? 'all' : f; renderDevices(); }; });
    v.querySelectorAll('[data-secf2]').forEach(function (b) { b.onclick = function (e) { e.preventDefault(); st.f = b.getAttribute('data-secf2'); renderDevices(); }; });
    v.querySelectorAll('[data-secsel]').forEach(function (b) { b.onchange = function () { st.sel[b.getAttribute('data-secsel')] = b.checked; renderDevices(); }; });
    v.querySelectorAll('[data-secact]').forEach(function (b) {
      b.onclick = function () { var a = b.getAttribute('data-secact'); decide([b.getAttribute('data-h')], a === 'disable' ? 'blocked' : a, a === 'disable'); };
    });
    v.querySelectorAll('[data-secbulk]').forEach(function (b) {
      b.onclick = function () {
        var a = b.getAttribute('data-secbulk');
        if (a === 'allpending') return decide((st.ov.devices || []).filter(function (d) { return d.status === 'pending'; }).map(function (d) { return d.host; }), 'approved', false);
        decide(Object.keys(st.sel).filter(function (k) { return st.sel[k]; }), a, false);
      };
    });
    v.querySelectorAll('[data-secmode]').forEach(function (b) { b.onclick = function () { setMode(b.getAttribute('data-secmode')); }; });
    var qi = document.getElementById('sec-q');
    if (qi) qi.oninput = function () { st.q = qi.value; clearTimeout(qi._t); qi._t = setTimeout(function () { renderDevices(); var n = document.getElementById('sec-q'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
  }
  async function decide(hosts, status, disable) {
    if (!hosts.length || st.busy) return;
    var names = hosts.map(function (h) { return String(h).toUpperCase(); }).join(', ');
    var msg = status === 'approved' ? 'Approve ' + hosts.length + ' device(s)?\n' + names + '\n\nThey can sign in to Rasumi Apps.'
      : 'Block ' + hosts.length + ' device(s)?\n' + names + '\n\nEvery session on ' + (hosts.length > 1 ? 'these PCs' : 'this PC') + ' is closed now and sign-in is refused.' +
        (disable ? '\nThe personal accounts used on it are disabled too (shared branch IDs are not touched).' : '');
    if (window.rConfirm && !(await window.rConfirm(msg))) return;
    st.busy = true;
    var r = await sb().rpc('admin_sec_device_set', { p_hosts: hosts, p_status: status, p_disable_users: !!disable });
    st.busy = false;
    if (r.error) { if (window.rAlert) window.rAlert('Could not save: ' + r.error.message); return; }
    hosts.forEach(function (h) { delete st.sel[h]; });
    if (window.rToast) window.rToast(status === 'approved' ? 'Approved' : 'Blocked · ' + ((r.data && r.data.sessions_closed) || 0) + ' session(s) closed');
    loadDevices();
  }
  async function setMode(m) {
    if (!st.ov || st.ov.mode === m) return;
    var msg = m === 'strict' ? 'Switch to Strict?\n\nA PC that signs up without an invitation is held until you approve it. Approved PCs and invitation devices are not affected.'
      : 'Switch to Alert only?\n\nNobody is held; you still get the alert and blocked devices stay blocked.';
    if (window.rConfirm && !(await window.rConfirm(msg))) return;
    var r = await sb().rpc('admin_sec_mode_set', { p_mode: m });
    if (r.error) { if (window.rAlert) window.rAlert('Could not save: ' + r.error.message); return; }
    loadDevices();
  }
  function loadDevices() {
    var c = sb(); if (!c) { setTimeout(loadDevices, 500); return; }
    c.rpc('admin_sec_overview').then(function (r) {
      st.err = r.error ? r.error.message : null;
      if (!r.error) st.ov = r.data;
      setBadge();
      if (st.route !== 'r-sec-devices') return;
      var a = document.activeElement; if (a && a.id === 'sec-q') return;
      renderDevices();
    });
  }

  /* ───────── Sign-in Activity ───────── */
  var RES = { allowed: ['ALLOWED', 'r-badge-ok'], allowed_new_device: ['NEW DEVICE · ALLOWED', 'r-badge-warn'], allowed_pending: ['PENDING · ALLOWED', 'r-badge-warn'],
              held: ['HELD', 'r-badge-err'], blocked: ['BLOCKED', 'r-badge-err'] };
  function renderSignins() {
    var v = view(); if (!v) return;
    var d = st.signins, h = '<div class="r-panel"><div class="r-panel-hdr"><h3><img src="assets/icons/profile/profile_account_lock.webp" alt="" style="width:22px;height:22px;vertical-align:-5px;margin-right:8px">SIGN-IN ACTIVITY <span class="sec-dim" style="font-size:12px;font-weight:500">· last 7 days</span></h3></div>';
    if (!d) { v.innerHTML = h + '<div class="r-empty"><span class="r-spin"></span> Loading…</div></div>'; return; }
    var rows = d.rows || [], pu = (d.per_user || []).filter(function (x) { return x.new_30d > 1; });
    h += '<div class="sec-row">' +
      card(G, 'signin --ok', rows.filter(function (x) { return x.result === 'allowed'; }).length, 'normal sign-ins', '', 'x') +
      card(C, 'signin --new-device', rows.filter(function (x) { return x.result === 'allowed_new_device'; }).length, 'known user, new PC', '', 'x') +
      card(Y, 'signin --pending', rows.filter(function (x) { return x.result === 'allowed_pending' || x.result === 'held'; }).length, 'device waiting for review', '', 'x') +
      card(R, 'signin --refused', rows.filter(function (x) { return x.result === 'blocked' || x.result === 'held'; }).length, 'held or blocked', '', 'x') + '</div>';
    if (pu.length) h += '<div class="sec-mode" style="border-color:rgba(34,211,238,.35);background:#03090b">' + img('ui/warning', 16) + '<b style="color:#22d3ee">IDS ON MANY NEW DEVICES (30 DAYS):</b> ' +
      pu.slice(0, 8).map(function (x) { return esc(who(x.username)) + ' ' + x.new_30d + '/' + x.devices; }).join(' · ') + '</div>';
    if (!rows.length) h += '<div class="r-empty">No sign-in recorded yet. Every sign-in from now on is listed here.</div>';
    else {
      h += '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>TIME</th><th>USER</th><th>DEVICE</th><th class="sec-hide-m">IP</th><th class="sec-hide-m">VIA</th><th>RESULT</th></tr></thead><tbody>';
      rows.slice(0, 300).forEach(function (x) {
        var b = RES[x.result] || [x.result, ''];
        h += '<tr><td style="white-space:nowrap">' + esc(hm(x.at)) + '</td><td>' + esc(who(x.username)) + '</td><td class="r-font-mono">' + esc(String(x.host || '').toUpperCase()) +
          '</td><td class="r-font-mono sec-hide-m">' + esc(x.ip || '—') + '</td><td class="sec-hide-m">' + esc(x.via === 'email' ? 'E-mail sign-in' : x.via === 'id' ? 'ID sign-in' : x.via || '') +
          '</td><td><span class="r-badge ' + b[1] + '">' + esc(b[0]) + '</span></td></tr>';
      });
      h += '</tbody></table></div>';
    }
    v.innerHTML = h + '</div>';
  }
  function loadSignins() { sb().rpc('admin_sec_signins', { p_days: 7 }).then(function (r) { st.signins = r.error ? { rows: [], per_user: [] } : r.data; if (st.route === 'r-sec-signins') renderSignins(); }); }


  /* ───────── Web Access (19/12/2026): Rasumi Apps web (apps. / insights. / tender.rasumigroup.my) ─────────
     Who is signed in now, trusted browsers (max per user from Rules), every sign-in attempt with place and IP, and the rules.
     Data: admin_web_access(p_days), admin_web_access_act(...). Rasumi Apps on PC stays under Device Access / Sign-in Activity. */
  var WRES = { signed_in: ['SIGNED IN', 'r-badge-ok'], wrong_password: ['WRONG PASSWORD', 'r-badge-err'], wrong_code: ['WRONG 2-STEP CODE', 'r-badge-err'],
               not_invited: ['NOT INVITED', 'r-badge-err'], locked: ['LOCKED', 'r-badge-err'], blocked_device: ['BLOCKED BROWSER', 'r-badge-err'],
               device_limit: ['DEVICE LIMIT', 'r-badge-warn'], device_removed: ['DEVICE REMOVED', 'r-badge-warn'], device_blocked: ['DEVICE BLOCKED', 'r-badge-err'],
               device_unblocked: ['DEVICE UNBLOCKED', 'r-badge-warn'], denied: ['ACCESS DENIED', 'r-badge-err'], failed: ['FAILED', 'r-badge-err'] };
  function wPlace(x) { var p = esc(x.place || '—'); if (x.gps && x.lat != null) p += ' <a class="sec-sub" target="_blank" rel="noopener" href="https://www.google.com/maps?q=' + x.lat + ',' + x.lng + '">· GPS map</a>'; else if (x.gps) p += ' <span class="sec-sub">· GPS</span>'; return p; }
  function wMatch(o) { var q = st.wq.trim().toLowerCase(); return !q || [o.username, o.email, o.label, o.place, o.ip, o.result, o.method].join(' ').toLowerCase().indexOf(q) >= 0; }
  function renderWeb() {
    var v = view(); if (!v) return;
    var d = st.web, h = '<div class="r-panel"><div class="r-panel-hdr"><h3>' + img('profile/profile_devices_monitor', 22).replace('class="sec-ib"', 'class="sec-ib" style="width:22px;height:22px;vertical-align:-5px;margin-right:8px"') +
      'WEB ACCESS <span class="sec-dim" style="font-size:12px;font-weight:500">· apps. / insights. / tender.rasumigroup.my</span></h3>' +
      '<span style="margin-left:auto;display:flex;gap:8px"><button class="r-btn-sm sec-btn-g" data-winv="1" title="apps. / insights. open only on a browser that used an invitation link (or is already signed in). Anyone else sees 404.">Invitation link</button>' +
      '<button class="r-btn-sm sec-btn-r" data-wrevoke="1" title="Remove web access from every browser of one user (they need a new invitation link)">Revoke web access</button></span></div>';
    if (!d) { v.innerHTML = h + '<div class="r-empty"><span class="r-spin"></span> Loading…</div></div>'; return; }
    var k = d.kpi || {};
    h += '<div class="sec-row" style="grid-template-columns:repeat(5,minmax(0,1fr))">' +
      card(G, 'web --online', k.online || 0, 'signed in now', '', 'sessions') +
      card(C, 'web --devices', k.devices || 0, 'trusted browsers', '', 'devices') +
      card(R, 'web --failed-24h', k.failed24 || 0, 'failed sign-ins · 24 h', '', 'events') +
      card(Y, 'web --new-country', k.newcc7 || 0, 'new country · 7 days', '', 'events') +
      card(R, 'web --not-invited', k.notinvited7 || 0, 'not invited · 7 days', '', 'events') + '</div>';
    var tabs = [['sessions', 'Signed in now'], ['devices', 'Devices'], ['events', 'Sign-in activity'], ['rules', 'Rules']];
    h += '<div class="sec-mode" style="border-color:rgba(34,211,238,.3);background:#03090b">' + tabs.map(function (t) {
      return '<button class="r-btn-sm' + (st.wtab === t[0] ? ' act' : '') + '" data-wtab="' + t[0] + '">' + t[1] + '</button>'; }).join(' ') +
      (st.wtab !== 'rules' ? '<span class="sw"><input id="sec-wq" class="r-input" placeholder="Search user, device, IP or place" value="' + esc(st.wq) + '" style="min-width:220px">' +
        (st.wtab === 'events' ? ' <select id="sec-wdays" class="r-input">' + [1, 7, 30, 90].map(function (n) { return '<option value="' + n + '"' + (st.wdays === n ? ' selected' : '') + '>Last ' + n + (n === 1 ? ' day' : ' days') + '</option>'; }).join('') + '</select>' : '') +
        ' <button class="r-btn-sm" data-wcsv="1">Export CSV</button></span>' : '') + '</div>';
    if (st.wtab === 'sessions') {
      var se = (d.sessions || []).filter(wMatch);
      h += se.length ? '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>USER</th><th>DEVICE</th><th>LOCATION</th><th class="sec-hide-m">IP</th><th>SIGNED IN</th><th>LAST ACTIVE</th><th></th></tr></thead><tbody>' +
        se.map(function (x) { return '<tr><td>' + esc(who(x.username)) + '</td><td>' + esc(x.label || '—') + '</td><td>' + wPlace(x) + '</td><td class="r-font-mono sec-hide-m">' + esc(x.ip || '—') +
          '</td><td style="white-space:nowrap">' + esc(hm(x.created_at)) + '</td><td>' + esc(ago(x.last_seen)) + '</td><td><button class="r-btn-sm sec-btn-r" data-wact="signout_session" data-tok="' + esc(x.token_hash) + '" data-u="' + esc(x.username) + '">Sign out</button></td></tr>'; }).join('') +
        '</tbody></table></div>' : '<div class="r-empty">Nobody is signed in on the web right now.</div>';
    } else if (st.wtab === 'devices') {
      var dv = (d.devices || []).filter(wMatch);
      h += dv.length ? '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>USER</th><th>DEVICE</th><th class="sec-hide-m">ADDED</th><th>LAST USED</th><th>LAST PLACE</th><th>STATUS</th><th></th></tr></thead><tbody>' +
        dv.map(function (x) {
          var b = x.status === 'trusted' ? ['TRUSTED', 'r-badge-ok'] : x.status === 'blocked' ? ['BLOCKED', 'r-badge-err'] : ['REMOVED', 'r-badge-warn'];
          var act = x.status === 'blocked' ? '<button class="r-btn-sm sec-btn-g" data-wact="unblock_device" data-u="' + esc(x.username) + '" data-dev="' + esc(x.device_id) + '">Unblock</button>'
            : (x.status === 'trusted' ? '<button class="r-btn-sm" data-wact="remove_device" data-u="' + esc(x.username) + '" data-dev="' + esc(x.device_id) + '">Remove</button> ' : '') +
              '<button class="r-btn-sm sec-btn-r" data-wact="block_device" data-u="' + esc(x.username) + '" data-dev="' + esc(x.device_id) + '">Block</button>';
          return '<tr><td>' + esc(who(x.username)) + '</td><td>' + esc(x.label || '—') + '</td><td class="sec-hide-m" style="white-space:nowrap">' + esc(hm(x.first_seen)) + '</td><td>' + esc(ago(x.last_seen)) +
            '</td><td>' + wPlace(x) + '</td><td><span class="r-badge ' + b[1] + '">' + b[0] + '</span></td><td style="white-space:nowrap">' + act + '</td></tr>'; }).join('') +
        '</tbody></table></div>' : '<div class="r-empty">No web browser has signed in yet.</div>';
    } else if (st.wtab === 'events') {
      var ev = (d.events || []).filter(wMatch);
      h += ev.length ? '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>TIME</th><th>USER / E-MAIL</th><th>RESULT</th><th>DEVICE</th><th>LOCATION</th><th class="sec-hide-m">IP</th><th class="sec-hide-m">METHOD</th></tr></thead><tbody>' +
        ev.slice(0, 500).map(function (x) { var b = WRES[x.result] || [String(x.result).toUpperCase(), '']; return '<tr><td style="white-space:nowrap">' + esc(hm(x.at)) + '</td><td>' + esc(x.username ? who(x.username) : (x.email || '—')) +
          (x.username && x.email ? '<div class="sec-sub">' + esc(x.email) + '</div>' : '') + '</td><td><span class="r-badge ' + b[1] + '">' + esc(b[0]) + '</span>' + (x.detail ? '<div class="sec-sub">' + esc(x.detail) + '</div>' : '') +
          '</td><td>' + esc(x.label || '—') + '</td><td>' + wPlace(x) + '</td><td class="r-font-mono sec-hide-m">' + esc(x.ip || '—') + '</td><td class="sec-hide-m">' + esc(x.method || '—') + '</td></tr>'; }).join('') +
        '</tbody></table></div>' : '<div class="r-empty">No web sign-in recorded in this period.</div>';
    } else {
      var s = d.settings || {};
      var f = function (key, label, unit, min, max) { return '<tr><td>' + label + '</td><td><input class="r-input" type="number" data-wset="' + key + '" min="' + min + '" max="' + max + '" value="' + esc(s[key]) + '" style="width:90px"> <span class="sec-sub">' + unit + '</span></td></tr>'; };
      h += '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>RULE</th><th>SETTING</th></tr></thead><tbody>' +
        f('max_devices', 'Trusted browsers per user', 'browsers (sign-in on one more asks to remove one)', 1, 10) +
        f('lock_fails', 'Lock after wrong passwords / 2-step codes', 'tries', 3, 20) +
        f('lock_window_min', '…within', 'minutes', 5, 120) +
        f('lock_minutes', 'Lock lasts', 'minutes (the Super Admin is told)', 5, 240) +
        f('keep_days', 'Keep sign-in history', 'days', 30, 730) +
        '</tbody></table></div><div class="sec-bulk"><button class="r-btn-sm sec-btn-g" data-wsave="1">' + img('ui/save', 14) + 'Save rules</button>' +
        '<span>Last changed ' + esc(hm(s.updated_at)) + (s.updated_by ? ' by ' + esc(who(s.updated_by)) : '') + '. Phones ask for location after sign-in; alerts go to the user and the Super Admin.</span></div>';
    }
    v.innerHTML = h + '</div>';
    v.querySelectorAll('[data-wtab]').forEach(function (b) { b.onclick = function () { st.wtab = b.getAttribute('data-wtab'); renderWeb(); }; });
    v.querySelectorAll('.sec-ta').forEach(function (b, i) { b.onclick = function () { st.wtab = ['sessions', 'devices', 'events', 'events', 'events'][i] || 'sessions'; renderWeb(); }; });
    var qi = document.getElementById('sec-wq');
    if (qi) qi.oninput = function () { st.wq = qi.value; clearTimeout(qi._t); qi._t = setTimeout(function () { renderWeb(); var n = document.getElementById('sec-wq'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
    var wd = document.getElementById('sec-wdays'); if (wd) wd.onchange = function () { st.wdays = Number(wd.value) || 7; st.web = null; renderWeb(); loadWeb(); };
    v.querySelectorAll('[data-wact]').forEach(function (b) { b.onclick = function () { webAct(b.getAttribute('data-wact'), b.getAttribute('data-u'), b.getAttribute('data-dev'), b.getAttribute('data-tok')); }; });
    var sv = v.querySelector('[data-wsave]'); if (sv) sv.onclick = function () { var o = {}; v.querySelectorAll('[data-wset]').forEach(function (i) { o[i.getAttribute('data-wset')] = Number(i.value); }); webAct('settings', null, null, null, o); };
    var cs = v.querySelector('[data-wcsv]'); if (cs) cs.onclick = webCsv;
    var wi = v.querySelector('[data-winv]'); if (wi) wi.onclick = function () { webInvite(false); };
    var wr = v.querySelector('[data-wrevoke]'); if (wr) wr.onclick = function () { webInvite(true); };
  }
  function ago(t) { if (!t) return '—'; var s = (Date.now() - new Date(t).getTime()) / 1000; if (s < 90) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago'; return Math.round(s / 86400) + ' days ago'; }
  async function webAct(a, u, dev, tok, settings) {
    var label = { signout_session: 'Sign out this browser now?', remove_device: 'Remove this trusted browser? It is signed out at once.', block_device: 'Block this browser for this user? It is signed out and cannot sign in again until unblocked.', unblock_device: 'Unblock this browser?' }[a];
    if (label && !(window.rConfirm ? await window.rConfirm(label) : confirm(label))) return;
    var r = await sb().rpc('admin_web_access_act', { p_action: a, p_username: u || null, p_device: dev || null, p_token16: tok || null, p_settings: settings || null });
    if (r.error) { if (window.rAlert) window.rAlert('Could not save: ' + r.error.message); return; }
    if (window.rToast) window.rToast(a === 'settings' ? 'Rules saved.' : 'Done.', 'success');
    loadWeb();
  }
  /* 22/12/2026: invitation-only web. A link opens apps. / insights. on one browser (single use, 7 days); revoke = all browsers of the user. */
  function webInvite(revoke) {
    if (!window.rPrompt) return;
    window.rPrompt({ title: revoke ? 'Revoke web access' : 'Web invitation link', icon: revoke ? 'fa-ban' : 'fa-link', label: 'Username or e-mail', placeholder: 'e.g. amalina or name@rasumi.com.my',
      confirmText: revoke ? 'Revoke' : 'Create link', onConfirm: async function (val) {
        val = String(val || '').trim(); if (!val) return;
        var r = await sb().rpc(revoke ? 'admin_web_pass_revoke' : 'admin_web_invite_link', { p_username: val });
        if (r.error) { if (window.rAlert) window.rAlert('Could not do it: ' + r.error.message); return; }
        var d = r.data || {};
        if (revoke) { if (window.rToast) window.rToast('Web access removed from ' + (d.revoked || 0) + ' browser(s).', 'success'); return; }
        if (!d.ok) { if (window.rAlert) window.rAlert(d.error || 'Could not create the link.'); return; }
        try { await navigator.clipboard.writeText(d.url); } catch (e) { }
        if (window.rAlert) window.rAlert('Invitation link for ' + d.username + ' (copied to the clipboard). One browser only, valid until ' + d.expires + ':\n\n' + d.url);
      } });
  }
  function webCsv() {
    var d = st.web || {}, rows, head;
    if (st.wtab === 'sessions') { head = ['user', 'device', 'location', 'ip', 'signed_in']; rows = (d.sessions || []).filter(wMatch).map(function (x) { return [x.username, x.label, x.place, x.ip, x.created_at]; }); }
    else if (st.wtab === 'devices') { head = ['user', 'device', 'status', 'added', 'last_used', 'last_place', 'ip']; rows = (d.devices || []).filter(wMatch).map(function (x) { return [x.username, x.label, x.status, x.first_seen, x.last_seen, x.place, x.ip]; }); }
    else { head = ['time', 'user', 'email', 'result', 'device', 'location', 'ip', 'method', 'detail', 'lat', 'lng']; rows = (d.events || []).filter(wMatch).map(function (x) { return [x.at, x.username, x.email, x.result, x.label, x.place, x.ip, x.method, x.detail, x.lat, x.lng]; }); }
    var q = function (v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var blob = new Blob([[head].concat(rows).map(function (r) { return r.map(q).join(','); }).join('\n')], { type: 'text/csv' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'web_access_' + st.wtab + '_' + new Date().toISOString().slice(0, 10) + '.csv'; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
  }
  function loadWeb() { var c = sb(); if (!c) { setTimeout(loadWeb, 500); return; } c.rpc('admin_web_access', { p_days: st.wdays }).then(function (r) {
    st.web = r.error ? { kpi: {}, sessions: [], devices: [], events: [], settings: {}, err: r.error.message } : r.data;
    if (st.route !== 'r-sec-web') return; var a = document.activeElement; if (a && (a.id === 'sec-wq' || a.getAttribute('data-wset'))) return; renderWeb(); }); }

  /* ───────── Audit Trail ───────── */
  var ACT = { approve: ['APPROVE', G], unblock: ['UNBLOCK', G], block: ['BLOCK', R], block_disable: ['BLOCK + DISABLE', R], mode: ['MODE', Y], fx_case_open: ['CASE OPEN', C], fx_case_close: ['CASE CLOSED', C], fx_run: ['FORENSIC CHECK', Y], fx_cancel: ['CHECK CANCELLED', C], fx_archive: ['CASE FILED', C], fx_unlock: ['TERMINAL OPEN', C], fx_unlock_fail: ['WRONG PASSWORD', R], fx_password: ['TERMINAL PASSWORD', Y], seed: ['START', C],
              device_registered: ['NEW DEVICE', C], expire: ['EXPIRED', '#94a3b8'], wa_wrong_code: ['WRONG REF NO.', R] };
  function renderAudit() {
    var v = view(); if (!v) return;
    var d = st.audit, h = '<div class="r-panel"><div class="r-panel-hdr"><h3><img src="assets/icons/admin_monitor/audit.webp" alt="" style="width:22px;height:22px;vertical-align:-5px;margin-right:8px">AUDIT TRAIL <span class="sec-dim" style="font-size:12px;font-weight:500">· last 30 days · read-only</span></h3></div>';
    if (!d) { v.innerHTML = h + '<div class="r-empty"><span class="r-spin"></span> Loading…</div></div>'; return; }
    if (!d.length) h += '<div class="r-empty">Nothing recorded yet.</div>';
    else {
      h += '<div class="r-table-wrap"><table class="r-table sec-term"><thead><tr><th>TIME</th><th>WHO</th><th>ACTION</th><th>TARGET</th><th>DETAIL</th></tr></thead><tbody>';
      d.forEach(function (x) {
        var a = ACT[x.action] || [String(x.action).toUpperCase(), '#94a3b8'];
        h += '<tr><td style="white-space:nowrap">' + esc(hm(x.at)) + '</td><td>' + esc(String(x.actor || '').indexOf('@') > 0 ? 'SUPER ADMIN' : who(x.actor)) +
          '</td><td><span style="color:' + a[1] + ';font-weight:700">' + esc(a[0]) + '</span></td><td>' + esc(String(x.target || '').toUpperCase()) + '</td><td class="sec-sub" style="font-size:11px">' + esc(x.detail || '') + '</td></tr>';
      });
      h += '</tbody></table></div>';
    }
    v.innerHTML = h + '<div class="sec-sub" style="margin-top:8px">Rows cannot be changed or deleted, not even from the database console.</div></div>';
  }
  function loadAudit() { sb().rpc('admin_sec_audit', { p_days: 30 }).then(function (r) { st.audit = r.error ? [] : (r.data || []); if (st.route === 'r-sec-audit') renderAudit(); }); }

  /* ───────── Alert Settings ───────── */
  var KIND = { SEC_NEW_DEVICE: 'New device', SEC_KNOWN_DEVICE: 'Known user, new device', SEC_DIGEST: 'Daily digest' };
  function renderAlerts() {
    var v = view(); if (!v) return;
    var d = st.alerts, h = '<div class="r-panel"><div class="r-panel-hdr"><h3><img src="assets/icons/2fa/authenticator.webp" alt="" style="width:22px;height:22px;vertical-align:-5px;margin-right:8px">ALERT SETTINGS</h3></div>';
    if (!d) { v.innerHTML = h + '<div class="r-empty"><span class="r-spin"></span> Loading…</div></div>'; return; }
    h += '<div class="sec-row" style="grid-template-columns:repeat(3,minmax(0,1fr))">' +
      card(G, 'route --whatsapp', d.wa || 'not set', d.wa_opt_in ? 'super admin only · fixed' : 'WhatsApp not enabled for this account', '[TEMPLATES WAITING FOR META APPROVAL]', 'x') +
      card(C, 'route --email', d.email || 'not set', 'only when WhatsApp fails', '[FALLBACK]', 'x') +
      card(Y, 'digest --daily', '08:30', 'devices still pending', '[PENDING > 7 DAYS = EXPIRED]', 'x') + '</div>';
    h += '<div class="sec-mode" style="border-color:rgba(34,255,136,.3);background:#030806">' + img('ui/whatsapp', 16) + '<b style="color:#22ff88">REPLY ON WHATSAPP:</b> BLOCK &lt;reference no.&gt; or APPROVE &lt;reference no.&gt; · only from the Super Admin number · reference lasts 24 hours · 5 wrong replies in an hour stop WhatsApp decisions</div>';
    var rec = d.recent || [];
    if (!rec.length) h += '<div class="r-empty">No security alert sent yet.</div>';
    else {
      h += '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>TIME</th><th>ALERT</th><th>WHATSAPP</th><th>E-MAIL</th></tr></thead><tbody>';
      rec.forEach(function (x) {
        h += '<tr><td style="white-space:nowrap">' + esc(hm(x.at)) + '</td><td>' + esc(KIND[x.kind] || x.kind) + '<div class="sec-sub">' + esc(x.title || '') + '</div></td>' +
          '<td>' + (x.wa_error ? '<span class="r-badge r-badge-err">FAILED</span><div class="sec-sub">' + esc(x.wa_error) + '</div>' : x.wa_at ? '<span class="r-badge r-badge-ok">SENT</span>' : '<span class="r-badge r-badge-warn">QUEUED</span>') + '</td>' +
          '<td>' + (x.email_at ? '<span class="r-badge r-badge-ok">SENT</span>' : x.email_error ? '<span class="r-badge r-badge-err">FAILED</span><div class="sec-sub">' + esc(x.email_error) + '</div>' : '<span class="sec-dim">—</span>') + '</td></tr>';
      });
      h += '</tbody></table></div>';
    }
    v.innerHTML = h + '<div class="sec-sub" style="margin-top:8px">The alert goes to the Super Admin account only. No other person can be added.</div></div>';
  }
  function loadAlerts() { sb().rpc('admin_sec_alert_settings').then(function (r) { st.alerts = r.error ? { recent: [] } : r.data; if (st.route === 'r-sec-alerts') renderAlerts(); }); }

  /* ───────── routing ───────── */
  function open(route) {
    addCss(); st.route = route;
    if (st.timer) { clearInterval(st.timer); st.timer = null; }
    var fn = { 'r-sec-devices': [renderDevices, loadDevices], 'r-sec-signins': [renderSignins, loadSignins], 'r-sec-web': [renderWeb, loadWeb], 'r-sec-audit': [renderAudit, loadAudit], 'r-sec-alerts': [renderAlerts, loadAlerts] }[route];
    fn[0](); fn[1]();
    st.timer = setInterval(function () { if (window.RS_ROUTE !== route) { clearInterval(st.timer); st.timer = null; st.route = null; return; } fn[1](); }, 30000);
  }
  function hook() {
    if (typeof window.rNav !== 'function' || typeof window.rSupa !== 'function') return false;
    var orig = window.rNav;
    window.rNav = function (route) {
      if (!ROUTES[route]) { st.route = null; if (st.timer) { clearInterval(st.timer); st.timer = null; } return orig.apply(this, arguments); }
      orig.apply(this, arguments);
      window.RS_ROUTE = route;
      var lbl = document.getElementById('r-route-name'); if (lbl) lbl.textContent = ROUTES[route];
      open(route);
    };
    /* nav badge: pending devices, checked every 2 minutes in the background */
    var bg = function () { var c = sb(); if (c && c.rpc) c.rpc('admin_sec_overview').then(function (r) { if (!r.error) { st.ov = r.data; setBadge(); } }); };
    setTimeout(bg, 4000); setInterval(bg, 120000);
    return true;
  }
  if (!hook()) { var n = 0, t = setInterval(function () { if (hook() || ++n > 200) clearInterval(t); }, 50); }
})();
