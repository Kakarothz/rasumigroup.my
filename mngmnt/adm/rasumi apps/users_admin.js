/* App Users - Table view, department templates, bulk actions, access audit (02/12/2026).
 * Adds 3 tabs to the App Users modal (Table, Templates, Audit). The existing Users / Invitation tabs and cards are untouched.
 * DB: admin_users_overview, admin_dept_templates, admin_dept_template_save, admin_dept_template_apply, admin_users_bulk, admin_user_audit
 * (all super-admin only). Every change is written to user_access_audit by DB triggers. */
(function () {
  'use strict';
  var APPS = ['Quick Rename', 'PDF Studio', 'Scanify', 'PDF Splitter', 'Renamer HQ', 'FV Branch', 'Doc Assembler', 'Vibes Automation',
    'Store Mngmnt', 'PO Auto Email', 'AutoCount PO', 'Tender', 'Meetings'];
  var BRANCHES = ['HQ', 'FVKL', 'FVT', 'FVL', 'FVG', 'RSA', 'TNB', 'ALL'];
  var STAGES = [
    ['invited', 'Invited', 'fa-envelope'], ['opened', 'Opened link', 'fa-envelope-open'], ['downloaded', 'Downloaded', 'fa-download'],
    ['signed', 'Signed up', 'fa-user-check'], ['active', 'Active 7 days', 'fa-bolt']];
  var MY_TABS = ['t', 'tp', 'a', 's'];

  function esc(v) { return window.rEsc ? window.rEsc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function sb() { return window.rSupa && window.rSupa(); }
  function toast(m, bad) {
    var t = document.getElementById('ua-toast');
    if (!t) { t = document.createElement('div'); t.id = 'ua-toast'; document.body.appendChild(t); }
    t.textContent = m; t.className = bad ? 'bad on' : 'on';
    clearTimeout(t._h); t._h = setTimeout(function () { t.className = ''; }, bad ? 6000 : 3500);
  }
  function ago(iso) {
    if (!iso) return '-';
    var m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    if (m < 60) return m < 1 ? 'just now' : m + 'm ago';
    var h = Math.round(m / 60); if (h < 48) return h + 'h ago';
    return Math.round(h / 24) + 'd ago';
  }
  function when(t) { if (!t) return '-'; var d = new Date(t); return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
  function stageOf(u) {
    if (u.protected) return 'owner';
    if (u.signed_up) return (u.last_login && Date.now() - new Date(u.last_login).getTime() < 7 * 864e5) ? 'active' : 'signed';
    if (u.invite_status === 'invited') return u.downloads > 0 ? 'downloaded' : (u.opens > 0 ? 'opened' : 'invited');
    return u.team ? 'team' : 'legacy';
  }
  var STAGE_PILL = { owner: ['Owner', 'own'], active: ['Active', 'ok'], signed: ['Signed up', 'ok'], downloaded: ['Downloaded', 'warn'],
    opened: ['Opened link', 'warn'], invited: ['Invited', 'mute'], team: ['Shared ID', 'mute'], legacy: ['Old login', 'mute'] };

  // ---------------- state ----------------
  var S = { users: [], tpl: [], audit: [], sel: {}, f: { q: '', dept: '', branch: '', status: '', stage: '', drift: false, type: '' }, open: null, dirty: false, loading: false };

  // ---------------- styles ----------------
  function style() {
    if (document.getElementById('ua-style')) return;
    var st = document.createElement('style'); st.id = 'ua-style';
    st.textContent = [
      '.ua-pane{padding:14px 22px 20px;gap:12px}.ua-pane>*{flex-shrink:0}',
      '.ua-funnel{display:grid;grid-template-columns:repeat(5,1fr);gap:8px}',
      '.ua-fc{border:1px solid var(--rc-border,#374151);border-radius:11px;padding:9px 12px;background:rgba(255,255,255,.03);cursor:pointer;text-align:left;font-family:inherit;color:inherit}',
      '.ua-fc:hover{border-color:var(--rc-cyan,#D97757)}.ua-fc.on{border-color:var(--rc-cyan,#D97757);background:rgba(217,119,87,.12)}',
      '.ua-fc small{display:flex;align-items:center;gap:6px;font-size:10.5px;color:var(--rc-text-dim,#9ca3af)}.ua-fc b{display:block;font-size:20px;margin-top:2px}',
      '.ua-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}',
      '.ua-bar .rh-in{padding:6px 9px;font-size:11.5px}.ua-bar .rh-search{flex:none;width:230px;max-width:none;min-width:0}.ua-bar .rh-search input{box-sizing:border-box}.ua-tbl.narrow th:nth-child(7),.ua-tbl.narrow td:nth-child(7){display:none}',
      '.ua-chip{display:inline-flex;align-items:center;gap:6px;padding:5px 12px;border-radius:99px;font-size:11px;font-weight:600;border:1px solid var(--rc-border,#374151);color:var(--rc-text-dim,#9ca3af);background:rgba(255,255,255,.03);cursor:pointer;font-family:inherit}',
      '.ua-chip.on{color:#fff;border-color:var(--rc-cyan,#D97757);background:rgba(217,119,87,.18)}',
      '.ua-chip.warn.on{border-color:#fbbf24;background:rgba(251,191,36,.12);color:#fbbf24}',
      '.ua-cnt{margin-left:auto;font-size:11px;color:var(--rc-text-dim,#9ca3af)}',
      '.ua-wrap{display:flex;gap:12px;min-height:0;align-items:flex-start}',
      '.ua-tbl-box{flex:1;min-width:0;border:1px solid var(--rc-border,#374151);border-radius:12px;overflow:auto;max-height:52vh}',
      '.ua-tbl{width:100%;border-collapse:collapse;font-size:12px}',
      '.ua-tbl th{position:sticky;top:0;background:#171a21;text-align:left;font-size:10.5px;font-weight:600;color:var(--rc-text-dim,#9ca3af);padding:8px 10px;border-bottom:1px solid var(--rc-border,#374151);white-space:nowrap;cursor:pointer;user-select:none}',
      '.ua-tbl td{padding:7px 10px;border-bottom:1px solid rgba(255,255,255,.05);vertical-align:middle;white-space:nowrap}',
      '.ua-tbl tr.r:hover td{background:rgba(255,255,255,.035);cursor:pointer}.ua-tbl tr.sel td{background:rgba(217,119,87,.10)}.ua-tbl tr.cur td{background:rgba(124,58,237,.16)}',
      '.ua-tbl tr.off td{opacity:.55}',
      '.ua-tbl input[type=checkbox]{accent-color:#D97757;cursor:pointer}',
      '.ua-nm b{display:block;font-weight:600;max-width:190px;overflow:hidden;text-overflow:ellipsis}.ua-nm small{display:block;font-size:10.5px;color:var(--rc-text-dim,#9ca3af);max-width:190px;overflow:hidden;text-overflow:ellipsis}',
      '.ua-p{display:inline-block;font-size:10px;font-weight:600;padding:2px 9px;border-radius:99px;border:1px solid var(--rc-border,#374151);color:var(--rc-text-dim,#c4c7d0)}',
      '.ua-p.ok{color:#34d399;border-color:rgba(52,211,153,.6)}.ua-p.warn{color:#fbbf24;border-color:rgba(251,191,36,.6)}.ua-p.bad{color:#f87171;border-color:rgba(248,113,113,.6)}.ua-p.own{color:#c4b5fd;border-color:#8b5cf6}',
      '.ua-drift{margin-left:6px;font-size:10px;color:#fbbf24}',
      '.ua-side{width:290px;flex:none;border:1px solid var(--rc-border,#374151);border-radius:12px;background:rgba(255,255,255,.03);padding:14px;max-height:52vh;overflow:auto}',
      '.ua-side h4{margin:0;font-size:15px}.ua-side .sub{font-size:11px;color:var(--rc-text-dim,#9ca3af);margin-top:2px;word-break:break-all}',
      '.ua-sec{margin:12px 0 6px;font-size:10.5px;letter-spacing:.6px;color:var(--rc-text-dim,#9ca3af);font-weight:600;text-transform:uppercase}',
      '.ua-kv{display:grid;grid-template-columns:96px 1fr;gap:4px 8px;font-size:11.5px}.ua-kv span{color:var(--rc-text-dim,#9ca3af)}',
      '.ua-apps{display:flex;flex-wrap:wrap;gap:5px}.ua-app{font-size:10.5px;padding:3px 9px;border-radius:99px;border:1px solid var(--rc-border,#374151);background:rgba(255,255,255,.04)}',
      '.ua-app.miss{border-style:dashed;border-color:#fbbf24;color:#fbbf24}.ua-app.extra{border-color:#8b5cf6;color:#c4b5fd}',
      '.ua-acts{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}',
      '.ua-aud{font-size:11px;border-left:2px solid var(--rc-border,#374151);padding:3px 0 3px 9px;margin-bottom:6px}.ua-aud small{display:block;color:var(--rc-text-dim,#9ca3af);font-size:10px}',
      '.ua-bulk{display:none;align-items:center;gap:8px;flex-wrap:wrap;padding:9px 12px;border:1px solid rgba(217,119,87,.55);border-radius:11px;background:rgba(217,119,87,.08)}',
      '.ua-bulk.on{display:flex}.ua-bulk b{font-size:12px;margin-right:4px}',
      '.ua-pop{display:none;width:100%;padding:8px 0 2px;gap:6px;flex-wrap:wrap;align-items:center}.ua-pop.on{display:flex}',
      '.ua-tpl{border:1px solid var(--rc-border,#374151);border-radius:12px;padding:12px 14px;background:rgba(255,255,255,.03)}',
      '.ua-tpl-h{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.ua-tpl-h b{font-size:14px}.ua-tpl-h .ua-p{margin-left:2px}',
      '.ua-tpl-h .sp{margin-left:auto;display:flex;gap:6px;flex-wrap:wrap}',
      '.ua-tpl .rh-tags{margin-top:10px;gap:6px}.ua-tpl .rh-tag span{padding:4px 11px;font-size:11px}',
      '.ua-tpl-o{display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-top:10px;font-size:11.5px;color:var(--rc-text-dim,#c4c7d0)}',
      '.ua-note{font-size:10.5px;color:var(--rc-text-dim,#6b7280);line-height:1.5}',
      '#ua-toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%) translateY(20px);opacity:0;pointer-events:none;z-index:10050;background:#111827;border:1px solid #10b981;color:#d1fae5;padding:9px 16px;border-radius:10px;font-size:12px;transition:all .2s;max-width:80vw}',
      '#ua-toast.on{opacity:1;transform:translateX(-50%)}#ua-toast.bad{border-color:#ef4444;color:#fecaca}',
      '@media (max-width:860px){.ua-funnel{grid-template-columns:repeat(3,1fr)}.ua-wrap{flex-direction:column}.ua-side{width:auto;max-height:none}}'
    ].join('\n');
    document.head.appendChild(st);
  }

  // ---------------- inject tabs ----------------
  function inject() {
    var modal = document.getElementById('r-husers-modal'); if (!modal) return false;
    if (document.getElementById('r-hu-tab-t')) return true;
    var tabs = modal.querySelector('.rh-tabs'), paneI = document.getElementById('r-hu-pane-i');
    if (!tabs || !paneI) return false;
    style();
    var defs = [['t', 'fa-table-list', 'Table'], ['tp', 'fa-layer-group', 'Department templates'], ['a', 'fa-clock-rotate-left', 'Audit log'], ['s', 'fa-sliders', 'User settings']];   // 's' = noc_usettings.js (06/12/2026)
    defs.forEach(function (d) {
      var b = document.createElement('button'); b.className = 'rh-tab'; b.id = 'r-hu-tab-' + d[0];
      b.innerHTML = '<i class="fa-solid ' + d[1] + '"></i> ' + d[2];
      b.onclick = function () { window.rHuTab(d[0]); };
      tabs.appendChild(b);
      var p = document.createElement('div'); p.className = 'rh-pane ua-pane'; p.id = 'r-hu-pane-' + d[0];
      paneI.parentNode.appendChild(p);
    });
    return true;
  }
  function wrapTab() {
    var orig = window.rHuTab; if (!orig || orig._ua) return !!orig;
    var w = function (t) {
      inject();
      var mine = MY_TABS.indexOf(t) !== -1;
      orig(mine ? '__none__' : t);
      MY_TABS.forEach(function (k) {
        var b = document.getElementById('r-hu-tab-' + k), p = document.getElementById('r-hu-pane-' + k);
        if (b) b.classList.toggle('on', k === t); if (p) p.classList.toggle('on', k === t);
      });
      if (mine) { var sr = document.querySelector('#r-husers-modal .rh-search'); if (sr) sr.style.visibility = 'hidden'; }
      if (t === 't') loadTable(); else if (t === 'tp') loadTemplates(); else if (t === 'a') loadAudit(); else if (t === 's') { if (window.rUsTabLoad) window.rUsTabLoad(); }
      else if (t === 'u' && S.dirty && window.rOpenAppUsersFromSettings) { S.dirty = false; window.rOpenAppUsersFromSettings(); }
    };
    w._ua = true; window.rHuTab = w; return true;
  }
  var tries = 0, iv = setInterval(function () { if ((wrapTab() && inject()) || ++tries > 120) clearInterval(iv); }, 500);

  // ---------------- data ----------------
  function rpc(name, args) {
    var c = sb(); if (!c) return Promise.reject(new Error('Not connected'));
    return c.rpc(name, args || {}).then(function (r) { if (r.error) throw new Error(r.error.message); return r.data; });
  }
  function loadTable(keepOpen) {
    var p = document.getElementById('r-hu-pane-t'); if (!p) return;
    if (!S.users.length) p.innerHTML = '<div class="rh-empty">Loading users…</div>';
    Promise.all([rpc('admin_users_overview'), rpc('admin_dept_templates')]).then(function (r) {
      S.users = (r[0] || []).map(function (u) { u.stage = stageOf(u); return u; });
      S.tpl = r[1] || [];
      var have = {}; S.users.forEach(function (u) { have[u.username] = 1; });
      Object.keys(S.sel).forEach(function (k) { if (!have[k]) delete S.sel[k]; });
      if (!keepOpen && S.open && !have[S.open]) S.open = null;
      renderTable();
    }).catch(function (e) { p.innerHTML = '<div class="rh-empty">Could not load: ' + esc(e.message) + '</div>'; });
  }
  function depts() {
    var m = {}; S.tpl.forEach(function (t) { m[t.department] = t.name || t.department; });
    S.users.forEach(function (u) { if (u.dept && !m[u.dept.toUpperCase()]) m[u.dept.toUpperCase()] = u.dept; });
    return Object.keys(m).sort().map(function (k) { return [k, m[k]]; });
  }
  function filtered() {
    var f = S.f, q = f.q.toLowerCase();
    return S.users.filter(function (u) {
      if (q && ((u.username + ' ' + u.name + ' ' + (u.email || '') + ' ' + (u.dept || '') + ' ' + u.branch).toLowerCase().indexOf(q) === -1)) return false;
      if (f.dept && (u.dept || '').toUpperCase() !== f.dept) return false;
      if (f.branch && u.branch !== f.branch) return false;
      if (f.status && u.status !== f.status) return false;
      if (f.type === 'ind' && u.team) return false;
      if (f.type === 'team' && !u.team) return false;
      if (f.drift && !(u.missing && u.missing.length)) return false;
      if (f.stage) {
        var order = ['invited', 'opened', 'downloaded', 'signed', 'active'];
        if (f.stage === 'signed') { if (!(u.stage === 'signed' || u.stage === 'active')) return false; }
        else if (f.stage !== u.stage) { if (order.indexOf(f.stage) === -1 || u.stage !== f.stage) return false; }
      }
      return true;
    });
  }

  // ---------------- table render ----------------
  function opt(v, label, cur) { return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(label) + '</option>'; }
  function renderTable() {
    var p = document.getElementById('r-hu-pane-t'); if (!p) return;
    var all = S.users.filter(function (u) { return !u.protected && !u.team; });
    var cnt = {}; STAGES.forEach(function (s) { cnt[s[0]] = 0; });
    all.forEach(function (u) {
      if (u.stage === 'active') { cnt.active++; cnt.signed++; } else if (cnt[u.stage] != null) cnt[u.stage]++;
    });
    var drift = S.users.filter(function (u) { return u.missing && u.missing.length && !u.protected && !u.team; }).length;
    var f = S.f, rows = filtered(), nsel = Object.keys(S.sel).length;
    var h = '<div class="ua-funnel">' + STAGES.map(function (s) {
      return '<button class="ua-fc' + (f.stage === s[0] ? ' on' : '') + '" data-stage="' + s[0] + '"><small><i class="fa-solid ' + s[2] + '"></i>' + s[1] + '</small><b>' + cnt[s[0]] + '</b></button>';
    }).join('') + '</div>';
    h += '<div class="ua-bar">' +
      '<div class="rh-search"><i class="fa-solid fa-magnifying-glass"></i><input id="ua-q" type="text" placeholder="Name, ID, e-mail" value="' + esc(f.q) + '" autocomplete="off"></div>' +
      '<select class="rh-in" id="ua-f-dept">' + opt('', 'All departments', f.dept) + depts().map(function (d) { return opt(d[0], d[1], f.dept); }).join('') + '</select>' +
      '<select class="rh-in" id="ua-f-branch">' + opt('', 'All branches', f.branch) + BRANCHES.map(function (b) { return opt(b, b, f.branch); }).join('') + '</select>' +
      '<select class="rh-in" id="ua-f-status">' + opt('', 'Any status', f.status) + opt('ACTIVE', 'Active', f.status) + opt('DISABLED', 'Disabled', f.status) + '</select>' +
      '<select class="rh-in" id="ua-f-type">' + opt('', 'All accounts', f.type) + opt('ind', 'Individual', f.type) + opt('team', 'Shared ID', f.type) + '</select>' +
      '<button class="ua-chip warn' + (f.drift ? ' on' : '') + '" id="ua-f-drift" title="Users missing apps their department template gives"><i class="fa-solid fa-triangle-exclamation"></i> Missing template apps <b>' + drift + '</b></button>' +
      ((f.q || f.dept || f.branch || f.status || f.type || f.drift || f.stage) ? '<button class="ua-chip" id="ua-f-clear"><i class="fa-solid fa-xmark"></i> Clear</button>' : '') +
      '<span class="ua-cnt">' + rows.length + ' of ' + S.users.length + '</span></div>';
    h += '<div class="ua-bulk' + (nsel ? ' on' : '') + '" id="ua-bulk"><b>' + nsel + ' selected</b>' +
      '<button class="rh-btn sm ghost" data-b="add_apps"><i class="fa-solid fa-plus"></i> Add apps</button>' +
      '<button class="rh-btn sm ghost" data-b="remove_apps"><i class="fa-solid fa-minus"></i> Remove apps</button>' +
      '<button class="rh-btn sm ghost" data-b="apply_template"><i class="fa-solid fa-layer-group"></i> Apply template</button>' +
      '<button class="rh-btn sm ghost" data-b="set_department">Department</button>' +
      '<button class="rh-btn sm ghost" data-b="set_branch">Branch</button>' +
      '<button class="rh-btn sm ghost" data-b="store_access">Store Portal</button>' +
      '<button class="rh-btn sm ghost" data-b="resend_invite"><i class="fa-solid fa-paper-plane"></i> Resend invite</button>' +
      '<button class="rh-btn sm danger" data-b="status">Enable / Disable</button>' +
      '<button class="rh-btn sm ghost" data-b="clear" style="margin-left:auto">Clear selection</button>' +
      '<div class="ua-pop" id="ua-pop"></div></div>';
    var allSel = rows.length && rows.every(function (u) { return S.sel[u.username] || u.protected; });
    h += '<div class="ua-wrap"><div class="ua-tbl-box"><table class="ua-tbl' + (S.open ? ' narrow' : '') + '"><thead><tr>' +
      '<th style="width:28px"><input type="checkbox" id="ua-all"' + (allSel ? ' checked' : '') + ' title="Select all shown"></th>' +
      '<th>User</th><th>Department</th><th>Branch</th><th>Apps</th><th>Invitation</th><th>Last sign-in</th><th>Status</th></tr></thead><tbody>';
    if (!rows.length) h += '<tr><td colspan="8" class="rh-empty">No user matches the filters.</td></tr>';
    rows.forEach(function (u) {
      var sp = STAGE_PILL[u.stage] || ['-', 'mute'], cls = 'r' + (S.sel[u.username] ? ' sel' : '') + (S.open === u.username ? ' cur' : '') + (u.status === 'DISABLED' ? ' off' : '');
      h += '<tr class="' + cls + '" data-u="' + esc(u.username) + '">' +
        '<td>' + (u.protected ? '<i class="fa-solid fa-lock" title="Protected" style="color:#6b7280;font-size:10px"></i>' : '<input type="checkbox" class="ua-ck"' + (S.sel[u.username] ? ' checked' : '') + '>') + '</td>' +
        '<td class="ua-nm"><b>' + esc(u.name) + '</b><small>' + esc(u.username) + (u.email ? ' · ' + esc(u.email) : '') + '</small></td>' +
        '<td>' + esc(u.dept || '-') + '</td><td>' + esc(u.branch) + '</td>' +
        '<td>' + (u.apps || []).length + (u.missing && u.missing.length && !u.protected && !u.team ? '<span class="ua-drift" title="Missing: ' + esc(u.missing.join(', ')) + '"><i class="fa-solid fa-triangle-exclamation"></i> ' + u.missing.length + '</span>' : '') + '</td>' +
        '<td><span class="ua-p ' + sp[1] + '">' + sp[0] + '</span></td>' +
        '<td>' + ago(u.last_login) + '</td>' +
        '<td>' + (u.status === 'DISABLED' ? '<span class="ua-p bad">Disabled</span>' : '<span class="ua-p ok">Active</span>') + '</td></tr>';
    });
    h += '</tbody></table></div>' + (S.open ? '<div class="ua-side" id="ua-side"></div>' : '') + '</div>';
    h += '<div class="ua-note">Click a row for details. Protected accounts (owner / super admin) are never changed by bulk actions. Shared IDs keep their apps unless changed one by one.</div>';
    var st = p.scrollTop; p.innerHTML = h; p.scrollTop = st;
    bindTable(p);
    if (S.open) renderSide();
  }
  function bindTable(p) {
    p.querySelectorAll('.ua-fc').forEach(function (b) { b.onclick = function () { var s = b.getAttribute('data-stage'); S.f.stage = S.f.stage === s ? '' : s; renderTable(); }; });
    var q = document.getElementById('ua-q');
    q.oninput = function () { S.f.q = q.value; clearTimeout(q._t); q._t = setTimeout(function () { renderTable(); var n = document.getElementById('ua-q'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
    [['ua-f-dept', 'dept'], ['ua-f-branch', 'branch'], ['ua-f-status', 'status'], ['ua-f-type', 'type']].forEach(function (x) {
      var el = document.getElementById(x[0]); el.onchange = function () { S.f[x[1]] = el.value; renderTable(); };
    });
    document.getElementById('ua-f-drift').onclick = function () { S.f.drift = !S.f.drift; renderTable(); };
    var cl = document.getElementById('ua-f-clear'); if (cl) cl.onclick = function () { S.f = { q: '', dept: '', branch: '', status: '', stage: '', drift: false, type: '' }; renderTable(); };
    document.getElementById('ua-all').onchange = function (e) {
      filtered().forEach(function (u) { if (u.protected) return; if (e.target.checked) S.sel[u.username] = 1; else delete S.sel[u.username]; });
      renderTable();
    };
    p.querySelectorAll('tr.r').forEach(function (tr) {
      tr.onclick = function (e) {
        var un = tr.getAttribute('data-u');
        if (e.target.classList.contains('ua-ck')) { if (e.target.checked) S.sel[un] = 1; else delete S.sel[un]; renderTable(); return; }
        if (e.target.tagName === 'TD' && e.target.cellIndex === 0) return;
        S.open = S.open === un ? null : un; renderTable();
      };
    });
    p.querySelectorAll('#ua-bulk [data-b]').forEach(function (b) { b.onclick = function () { bulkStart(b.getAttribute('data-b')); }; });
  }

  // ---------------- side panel ----------------
  function userBy(un) { for (var i = 0; i < S.users.length; i++) if (S.users[i].username === un) return S.users[i]; return null; }
  function renderSide() {
    var box = document.getElementById('ua-side'), u = userBy(S.open); if (!box || !u) return;
    var miss = u.missing || [], extra = u.extra || [];
    var apps = (u.apps || []).slice().sort();
    var h = '<div style="display:flex;align-items:flex-start;gap:8px"><div style="flex:1;min-width:0"><h4>' + esc(u.name) + '</h4><div class="sub">' + esc(u.username) + (u.email ? ' · ' + esc(u.email) : '') + '</div></div>' +
      '<button class="rh-x" id="ua-side-x" title="Close" style="font-size:14px;padding:2px 4px"><i class="fa-solid fa-xmark"></i></button></div>';
    h += '<div class="ua-sec">Profile</div><div class="ua-kv">' +
      '<span>Department</span><b>' + esc(u.dept || '-') + '</b>' +
      '<span>Branch</span><b>' + esc(u.branch) + '</b>' +
      '<span>Role</span><b>' + esc(u.role || '-') + (u.privilege ? ' · ' + esc(u.privilege) : '') + '</b>' +
      '<span>Account</span><b>' + (u.team ? 'Shared ID' : 'Individual') + (u.purchaser ? ' · Purchaser' : '') + '</b>' +
      '<span>Store Portal</span><b>' + (u.store_role ? esc(u.store_role) + (u.store_branch ? ' · ' + esc(u.store_branch) : '') : (u.store_access ? 'Access on' : 'No')) + '</b>' +
      (u.pic ? '<span>Signs PO as</span><b>' + esc(u.pic) + '</b>' : '') +
      '<span>Invitation</span><b>' + esc((STAGE_PILL[u.stage] || ['-'])[0]) + (u.invited_at ? ' · ' + when(u.invited_at) : '') + '</b>' +
      '<span>Last sign-in</span><b>' + (u.last_login ? when(u.last_login) : '-') + '</b></div>';
    h += '<div class="ua-sec">Apps (' + apps.length + ')</div><div class="ua-apps">' +
      (apps.length ? apps.map(function (a) { return '<span class="ua-app' + (extra.indexOf(a) !== -1 ? ' extra' : '') + '"' + (extra.indexOf(a) !== -1 ? ' title="Not in the department template (exception)"' : '') + '>' + esc(a) + '</span>'; }).join('') : '<span class="ua-note">No apps.</span>') +
      miss.map(function (a) { return '<span class="ua-app miss" title="Department template gives this app">+ ' + esc(a) + '</span>'; }).join('') + '</div>';
    if (u.tpl && (miss.length || extra.length) && !u.protected && !u.team) h += '<div class="ua-note" style="margin-top:6px">Dashed = in the template but missing. Purple = extra (exception, kept).</div>';
    h += '<div class="ua-acts">';
    if (miss.length && !u.protected && !u.team) h += '<button class="rh-btn sm primary" id="ua-side-tpl"><i class="fa-solid fa-layer-group"></i> Add missing apps</button>';
    h += '<button class="rh-btn sm ghost" id="ua-side-card"><i class="fa-solid fa-id-card"></i> Open full card</button></div>';
    h += '<div class="ua-sec">Recent changes</div><div id="ua-side-aud" class="ua-note">Loading…</div>';
    box.innerHTML = h;
    document.getElementById('ua-side-x').onclick = function () { S.open = null; renderTable(); };
    document.getElementById('ua-side-card').onclick = function () {
      window.rHuTab('u');
      var i = document.getElementById('r-hu-search'); if (i) { i.value = u.username; if (window.rHuFilter) window.rHuFilter(); }
    };
    var tb = document.getElementById('ua-side-tpl');
    if (tb) tb.onclick = function () {
      tb.disabled = true;
      rpc('admin_dept_template_apply', { p_department: u.dept.toUpperCase(), p_usernames: [u.username], p_mode: 'add_missing' })
        .then(function () { toast('Added: ' + miss.join(', ')); S.dirty = true; loadTable(true); })
        .catch(function (e) { tb.disabled = false; toast(e.message, true); });
    };
    rpc('admin_user_audit', { p_username: u.username, p_limit: 15 }).then(function (rows) {
      var el = document.getElementById('ua-side-aud'); if (!el) return;
      el.innerHTML = (rows || []).length ? rows.map(audLine).join('') : 'No changes recorded yet (log started 02/12/2026).';
    }).catch(function () { var el = document.getElementById('ua-side-aud'); if (el) el.textContent = '-'; });
  }
  function audLine(a) {
    var ch = a.field === 'apps'
      ? (a.new_value ? '<span style="color:#34d399">+ ' + esc(a.new_value) + '</span> ' : '') + (a.old_value ? '<span style="color:#f87171">− ' + esc(a.old_value) + '</span>' : '')
      : (a.old_value != null ? esc(a.old_value) + ' → ' : '') + esc(a.new_value == null ? '-' : a.new_value);
    return '<div class="ua-aud"><b>' + esc(a.field) + '</b> ' + ch + '<small>' + when(a.at) + ' · ' + esc(a.actor || '-') + (a.source && a.source !== 'users' ? ' · ' + esc(a.source) : '') + '</small></div>';
  }

  // ---------------- bulk ----------------
  function picked() { return Object.keys(S.sel); }
  function bulkStart(act) {
    var pop = document.getElementById('ua-pop'); if (!pop) return;
    if (act === 'clear') { S.sel = {}; renderTable(); return; }
    var n = picked().length, h = '';
    if (act === 'add_apps' || act === 'remove_apps') {
      h = '<span class="ua-note" style="margin-right:4px">' + (act === 'add_apps' ? 'Add' : 'Remove') + ':</span>' + APPS.map(function (a) {
        return '<label class="rh-tag"><input type="checkbox" value="' + esc(a) + '"><span>' + esc(a) + '</span></label>';
      }).join('');
    } else if (act === 'set_department') {
      h = '<select class="rh-in sm" id="ua-pv">' + depts().map(function (d) { return opt(d[0], d[1], ''); }).join('') + '</select>';
    } else if (act === 'set_branch') {
      h = '<select class="rh-in sm" id="ua-pv">' + BRANCHES.map(function (b) { return opt(b, b, ''); }).join('') + '</select>';
    } else if (act === 'store_access') {
      h = '<select class="rh-in sm" id="ua-pv">' + opt('true', 'Store Portal access ON', '') + opt('false', 'Store Portal access OFF', '') + '</select>';
    } else if (act === 'status') {
      h = '<select class="rh-in sm" id="ua-pv">' + opt('DISABLED', 'Disable (cannot sign in)', '') + opt('ACTIVE', 'Enable', '') + '</select>';
    } else if (act === 'apply_template') {
      h = '<select class="rh-in sm" id="ua-pv">' + opt('add_missing', 'Add missing template apps (keep exceptions)', '') + opt('exact', 'Match template exactly (removes extra apps)', '') + '</select>' +
        '<span class="ua-note">Each user gets the template of their own department.</span>';
    } else if (act === 'resend_invite') {
      h = '<span class="ua-note">Sends the invitation e-mail again to picked users who have not signed up yet. Others are skipped.</span>';
    }
    pop.innerHTML = h + '<button class="rh-btn sm primary" id="ua-go">Apply to ' + n + ' user' + (n > 1 ? 's' : '') + '</button><button class="rh-btn sm ghost" id="ua-cancel">Cancel</button>';
    pop.classList.add('on');
    document.getElementById('ua-cancel').onclick = function () { pop.classList.remove('on'); pop.innerHTML = ''; };
    document.getElementById('ua-go').onclick = function () { bulkRun(act, this); };
  }
  async function bulkRun(act, btn) {
    var names = picked(), val = null, label = '';
    var pv = document.getElementById('ua-pv');
    if (act === 'add_apps' || act === 'remove_apps') {
      var apps = Array.prototype.map.call(document.querySelectorAll('#ua-pop input:checked'), function (i) { return i.value; });
      if (!apps.length) { toast('Pick at least one app.', true); return; }
      val = { apps: apps }; label = (act === 'add_apps' ? 'add ' : 'remove ') + apps.join(', ');
    } else if (act === 'set_department') { val = { department: pv.value }; label = 'set department ' + pv.value; }
    else if (act === 'set_branch') { val = { branch: pv.value }; label = 'set branch ' + pv.value; }
    else if (act === 'store_access') { val = { on: pv.value === 'true' }; label = 'Store Portal ' + (pv.value === 'true' ? 'ON' : 'OFF'); }
    else if (act === 'status') { val = { status: pv.value }; label = pv.value === 'DISABLED' ? 'DISABLE' : 'enable'; }
    else if (act === 'apply_template') { label = pv.value === 'exact' ? 'match template exactly' : 'add missing template apps'; }
    else if (act === 'resend_invite') { label = 'resend invitation e-mail'; }
    if (!await rConfirm('Confirm: ' + label + ' for ' + names.length + ' user(s)?\n\nEvery change is saved in the Audit log.')) return;
    btn.disabled = true;
    var job;
    if (act === 'apply_template') {
      var byDept = {};
      names.forEach(function (un) { var u = userBy(un); if (u && u.dept) { var d = u.dept.toUpperCase(); (byDept[d] = byDept[d] || []).push(un); } });
      var mode = pv.value, has = {}; S.tpl.forEach(function (t) { has[t.department] = 1; });
      var noTpl = Object.keys(byDept).filter(function (d) { return !has[d]; });
      job = Promise.all(Object.keys(byDept).filter(function (d) { return has[d]; }).map(function (d) {
        return rpc('admin_dept_template_apply', { p_department: d, p_usernames: byDept[d], p_mode: mode });
      })).then(function (rs) {
        var n = rs.reduce(function (s, r) { return s + ((r && r.updated) || 0); }, 0);
        return { done: n, skipped: noTpl.map(function (d) { return { username: d, reason: 'no template' }; }) };
      });
    } else {
      job = rpc('admin_users_bulk', { p_usernames: names, p_action: act, p_value: val });
    }
    job.then(function (r) {
      var sk = (r && r.skipped) || [];
      toast('Done: ' + ((r && r.done) || 0) + ' updated' + (sk.length ? ' · skipped ' + sk.length + ' (' + sk.slice(0, 4).map(function (s) { return s.username + ': ' + s.reason; }).join('; ') + (sk.length > 4 ? '…' : '') + ')' : ''));
      S.dirty = true; S.sel = {}; loadTable(true);
    }).catch(function (e) { btn.disabled = false; toast(e.message, true); });
  }

  // ---------------- templates ----------------
  function loadTemplates() {
    var p = document.getElementById('r-hu-pane-tp'); if (!p) return;
    p.innerHTML = '<div class="rh-empty">Loading templates…</div>';
    Promise.all([rpc('admin_dept_templates'), rpc('admin_users_overview')]).then(function (r) {
      S.tpl = r[0] || []; S.users = (r[1] || []).map(function (u) { u.stage = stageOf(u); return u; });
      renderTemplates();
    }).catch(function (e) { p.innerHTML = '<div class="rh-empty">Could not load: ' + esc(e.message) + '</div>'; });
  }
  function renderTemplates() {
    var p = document.getElementById('r-hu-pane-tp'); if (!p) return;
    var h = '<div class="ua-note">A template is the normal set of apps for a department. New sign-ups in that department start with it. ' +
      '"Add missing" only gives apps people lack (exceptions stay). "Match exactly" also removes apps not in the template.</div>';
    S.tpl.forEach(function (t) {
      var users = S.users.filter(function (u) { return (u.dept || '').toUpperCase() === t.department && !u.protected && !u.team; });
      var drift = users.filter(function (u) { return u.missing && u.missing.length; }).length;
      var extra = users.filter(function (u) { return u.extra && u.extra.length; }).length;
      h += '<div class="ua-tpl" data-d="' + esc(t.department) + '"><div class="ua-tpl-h"><b>' + esc(t.name || t.department) + '</b>' +
        '<span class="ua-p">' + users.length + ' users</span>' +
        (drift ? '<span class="ua-p warn">' + drift + ' missing apps</span>' : '<span class="ua-p ok">all have template apps</span>') +
        (extra ? '<span class="ua-p own" title="Users with apps outside the template">' + extra + ' with exceptions</span>' : '') +
        '<span class="sp"><button class="rh-btn sm ghost" data-a="save"><i class="fa-solid fa-floppy-disk"></i> Save</button>' +
        '<button class="rh-btn sm primary" data-a="add_missing"' + (drift ? '' : ' disabled') + '>Add missing to ' + drift + '</button>' +
        '<button class="rh-btn sm danger" data-a="exact"' + (users.length ? '' : ' disabled') + '>Match exactly</button></span></div>' +
        '<div class="rh-tags">' + APPS.map(function (a) {
          return '<label class="rh-tag"><input type="checkbox" value="' + esc(a) + '"' + ((t.apps || []).indexOf(a) !== -1 ? ' checked' : '') + '><span><i class="fa-solid fa-check"></i>' + esc(a) + '</span></label>';
        }).join('') + '</div>' +
        '<div class="ua-tpl-o"><label>Privilege <select class="rh-in sm" data-k="priv">' + opt('', 'none', t.privilege || '') + opt('BOD', 'BOD', t.privilege || '') + opt('HR', 'HR', t.privilege || '') + opt('ACCOUNTANT', 'Accounts', t.privilege || '') + '</select></label>' +
        '<label><input type="checkbox" data-k="store"' + (t.store_access ? ' checked' : '') + '> Store Portal access</label>' +
        (t.note ? '<span class="ua-note">' + esc(t.note) + '</span>' : '') +
        '<span class="ua-note" style="margin-left:auto">Updated ' + when(t.updated_at) + ' · ' + esc(t.updated_by || '-') + '</span></div></div>';
    });
    p.innerHTML = h;
    p.querySelectorAll('.ua-tpl').forEach(function (card) {
      var d = card.getAttribute('data-d');
      card.querySelectorAll('[data-a]').forEach(function (b) {
        b.onclick = async function () {
          var a = b.getAttribute('data-a');
          if (a === 'save') {
            var apps = Array.prototype.map.call(card.querySelectorAll('.rh-tags input:checked'), function (i) { return i.value; });
            b.disabled = true;
            rpc('admin_dept_template_save', { p_department: d, p_apps: apps, p_privilege: card.querySelector('[data-k=priv]').value || null, p_store_access: card.querySelector('[data-k=store]').checked, p_note: null })
              .then(function () { toast('Template ' + d + ' saved. Users are not changed until you apply it.'); loadTemplates(); })
              .catch(function (e) { b.disabled = false; toast(e.message, true); });
            return;
          }
          var msg = a === 'exact'
            ? 'Match ' + d + ' exactly?\n\nEvery ' + d + ' user (except owner and shared IDs) gets exactly the SAVED template apps. Apps outside the template are REMOVED.\nSave the template first if you changed it.'
            : 'Add the missing SAVED template apps to ' + d + ' users?\nNothing is removed.';
          if (!await rConfirm(msg)) return;
          b.disabled = true;
          rpc('admin_dept_template_apply', { p_department: d, p_usernames: null, p_mode: a })
            .then(function (r) { toast(d + ': ' + ((r && r.updated) || 0) + ' users updated'); S.dirty = true; loadTemplates(); })
            .catch(function (e) { b.disabled = false; toast(e.message, true); });
        };
      });
    });
  }

  // ---------------- audit ----------------
  var audQ = '';
  function loadAudit() {
    var p = document.getElementById('r-hu-pane-a'); if (!p) return;
    p.innerHTML = '<div class="rh-empty">Loading audit log…</div>';
    rpc('admin_user_audit', { p_username: null, p_limit: 500 }).then(function (rows) { S.audit = rows || []; renderAudit(); })
      .catch(function (e) { p.innerHTML = '<div class="rh-empty">Could not load: ' + esc(e.message) + '</div>'; });
  }
  function renderAudit() {
    var p = document.getElementById('r-hu-pane-a'); if (!p) return;
    var q = audQ.toLowerCase();
    var rows = S.audit.filter(function (a) { return !q || ((a.username + ' ' + a.field + ' ' + (a.actor || '') + ' ' + (a.old_value || '') + ' ' + (a.new_value || '')).toLowerCase().indexOf(q) !== -1); });
    var h = '<div class="ua-bar"><div class="rh-search"><i class="fa-solid fa-magnifying-glass"></i><input id="ua-aq" type="text" placeholder="User, change or who" value="' + esc(audQ) + '" autocomplete="off"></div>' +
      '<button class="rh-btn sm ghost" id="ua-ar"><i class="fa-solid fa-rotate"></i> Refresh</button><span class="ua-cnt">' + rows.length + ' changes (latest 500)</span></div>';
    h += '<div class="ua-tbl-box" style="max-height:60vh"><table class="ua-tbl"><thead><tr><th>When</th><th>User</th><th>Change</th><th>From</th><th>To</th><th>By</th></tr></thead><tbody>';
    if (!rows.length) h += '<tr><td colspan="6" class="rh-empty">No changes recorded yet. Every change to apps, role, department, branch, status, e-mail, Store Portal and PO signing is logged from 02/12/2026.</td></tr>';
    rows.forEach(function (a) {
      var isApps = a.field === 'apps';
      h += '<tr><td>' + when(a.at) + '</td><td><b>' + esc(a.username) + '</b></td><td>' + esc(a.field) + (a.source && a.source !== 'users' ? ' <span class="ua-p">' + esc(a.source) + '</span>' : '') + '</td>' +
        '<td style="white-space:normal;max-width:220px;color:' + (isApps ? '#f87171' : 'inherit') + '">' + (a.old_value == null ? '-' : (isApps ? '− ' : '') + esc(a.old_value)) + '</td>' +
        '<td style="white-space:normal;max-width:220px;color:' + (isApps ? '#34d399' : 'inherit') + '">' + (a.new_value == null ? '-' : (isApps ? '+ ' : '') + esc(a.new_value)) + '</td>' +
        '<td style="color:var(--rc-text-dim,#9ca3af)">' + esc(a.actor || '-') + '</td></tr>';
    });
    p.innerHTML = h + '</tbody></table></div>';
    var aq = document.getElementById('ua-aq');
    aq.oninput = function () { audQ = aq.value; clearTimeout(aq._t); aq._t = setTimeout(function () { renderAudit(); var n = document.getElementById('ua-aq'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
    document.getElementById('ua-ar').onclick = loadAudit;
  }
})();
