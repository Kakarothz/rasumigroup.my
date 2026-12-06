/* noc_settings.js: Settings panel, two-pane layout (06/12/2026, owner). The old one-column modal ran off the screen.
   Left: categories + search. Right: the settings of that category as rows with a live status on the right.
   The existing setting cards are MOVED here (their click handlers are kept), so every setting opens exactly as before:
   Admins / App users / Store staff (app.js), Supplier portals (app.js), Notifications (noc_notify.js nn-card),
   Controlled items (noc_items.js ni-card), App updates (noc_release.js nr-card), e-Tender (noc_tender.js nt-card).
   A card added later by another file lands in "Other" until it is given a category in DEF below. */
(function () {
  'use strict';
  var DEF = [
    ['admins', '[onclick*="rOpenAdminsFromSettings"]', 'access', 'Manage admins', 'Admin Console access and permissions'],
    ['users', '[onclick*="rOpenAppUsersFromSettings"]', 'access', 'App users', 'Access, apps and settings of every Rasumi Apps user'],
    ['staff', '[onclick*="rOpenStoreStaffFromSettings"]', 'access', 'Store management staff', 'Store Portal login accounts'],
    ['portals', '[onclick*="rOpenPortalsFromSettings"]', 'ops', 'Supplier portals and DocuShare', 'URL, ID and password for delivery status scraping and DocuShare'],
    ['items', '#ni-card', 'ops', 'Controlled items', 'JHEV approval and discontinued items: hidden from Stock Alert, PO rules'],
    ['tender', '#nt-card', 'tender', 'e-Tender settings', 'Final approval limits (BOD), MOF codes, Bumiputera status'],
    ['notify', '#nn-card', 'comms', 'Notifications', 'WhatsApp and e-mail: channels, who gets which alert, send window, delivery log'],
    ['release', '#nr-card', 'system', 'App updates · no reinstall', 'Web patches and app rules: fixes reach every PC without a new installer']];
  var CATS = [['access', 'Access', 'fa-user-shield', 'Users and admins'], ['ops', 'Operations', 'fa-store', 'Store and suppliers'],
    ['tender', 'e-Tender', 'fa-gavel', 'e-Tender'], ['comms', 'Communication', 'fa-bullhorn', 'Notifications'], ['system', 'System', 'fa-rocket', 'App updates'],
    ['other', 'Other', 'fa-ellipsis', 'Other settings']];
  var S = { cat: 'access', q: '', status: {}, warn: {} };
  function esc(v) { return window.rEsc ? window.rEsc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function sb() { return window.rSupa && window.rSupa(); }
  try { S.cat = localStorage.getItem('ns_cat') || 'access'; } catch (e) {}

  function modal() { return document.getElementById('r-settings-modal'); }

  // build the shell once; the original inner box is kept hidden (its cards are moved out of it)
  function build() {
    var m = modal(); if (!m) return null;
    var shell = m.querySelector('#ns-shell'); if (shell) return shell;
    var old = m.firstElementChild; if (!old) return null;
    shell = document.createElement('div'); shell.id = 'ns-shell';
    shell.innerHTML = '<div class="ns-hd"><i class="fa-solid fa-sliders ns-hi"></i><div><div class="ns-ht">Settings</div><div class="ns-hs">Admin Console · Rasumi Apps</div></div>' +
      '<div class="ns-search"><i class="fa-solid fa-magnifying-glass"></i><input id="ns-q" placeholder="Search settings" autocomplete="off"></div><span id="ns-close-slot"></span></div>' +
      '<div class="ns-bd"><nav class="ns-nav" id="ns-nav"></nav><div class="ns-pn" id="ns-pn"></div></div>';
    m.insertBefore(shell, old);
    old.style.display = 'none'; old.id = old.id || 'ns-old';
    var close = m.querySelector('#btn-close-settings'); if (close) { shell.querySelector('#ns-close-slot').appendChild(close); close.className = 'ns-x'; close.setAttribute('aria-label', 'Close'); }
    shell.querySelector('#ns-q').addEventListener('input', function (e) { S.q = e.target.value; render(); });
    shell.addEventListener('click', function (e) { var b = e.target.closest('[data-nscat]'); if (b) { S.cat = b.getAttribute('data-nscat'); S.q = ''; shell.querySelector('#ns-q').value = ''; try { localStorage.setItem('ns_cat', S.cat); } catch (x) {} render(); } });
    return shell;
  }

  // every setting card: known ones by selector, others = clickable cards left in the old box
  function cards() {
    var m = modal(), out = [], seen = [];
    DEF.forEach(function (d) { var el = m.querySelector(d[1]); if (el) { out.push({ key: d[0], el: el, cat: d[2], title: d[3], desc: d[4] }); seen.push(el); } });
    var old = m.querySelector('#ns-old') || m.querySelector('#ns-shell + div');
    m.querySelectorAll('[onclick], [id$="-card"]').forEach(function (el) {
      if (seen.indexOf(el) >= 0 || !(el.onclick || el.getAttribute('onclick')) || el.closest('.ns-hd')) return;
      if (!el.querySelector('img, i') || el.closest('.ns-row') && el.closest('.ns-row') !== el) return;
      if (el.parentElement && (el.parentElement === old || (old && old.contains(el)) || el.classList.contains('ns-row'))) {
        var t = (el.querySelector('div > div') || el).textContent.trim();
        out.push({ key: 'x' + out.length, el: el, cat: 'other', title: t.charAt(0) + t.slice(1).toLowerCase(), desc: '' });
      }
    });
    return out;
  }

  function dress(c) {   // restyle a card into a row (once), keep its own click handler
    var el = c.el;
    if (!el.classList.contains('ns-row')) {
      var img = el.querySelector('img'), ic = img ? img.outerHTML : '<i class="fa-solid fa-gear"></i>';
      el.removeAttribute('style'); el.onmouseover = null; el.onmouseout = null; el.removeAttribute('onmouseover'); el.removeAttribute('onmouseout');
      el.className = 'ns-row'; el.setAttribute('role', 'button'); el.tabIndex = 0;
      el.innerHTML = '<span class="ns-ic">' + ic + '</span><span class="ns-tx"><span class="ns-t">' + esc(c.title) + '</span><span class="ns-d">' + esc(c.desc) + '</span></span>' +
        '<span class="ns-st" data-nsst="' + c.key + '"></span><i class="fa-solid fa-chevron-right ns-ch"></i>';
      el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); } });
    }
    var st = el.querySelector('[data-nsst]'); if (st) { st.innerHTML = S.status[c.key] || ''; st.className = 'ns-st' + (S.warn[c.key] ? ' w' : ''); }
    el.setAttribute('data-nskey', c.key);
    return el;
  }

  function render() {
    var shell = build(); if (!shell) return;
    var all = cards(), q = S.q.trim().toLowerCase();
    var used = CATS.filter(function (k) { return all.some(function (c) { return c.cat === k[0]; }); });
    if (!used.some(function (k) { return k[0] === S.cat; })) S.cat = used.length ? used[0][0] : 'access';
    shell.querySelector('#ns-nav').innerHTML = used.map(function (k) {
      var n = all.filter(function (c) { return c.cat === k[0] && S.warn[c.key]; }).length;
      return '<button class="ns-ni' + (!q && S.cat === k[0] ? ' on' : '') + '" data-nscat="' + k[0] + '"><i class="fa-solid ' + k[2] + '"></i><span>' + esc(k[1]) + '</span>' + (n ? '<em>' + n + '</em>' : '') + '</button>';
    }).join('');
    var pn = shell.querySelector('#ns-pn'); pn.innerHTML = '';
    var list = q ? all.filter(function (c) { return (c.title + ' ' + c.desc).toLowerCase().indexOf(q) >= 0; }) : all.filter(function (c) { return c.cat === S.cat; });
    var head = document.createElement('div'); head.className = 'ns-sec';
    head.textContent = q ? (list.length + ' result' + (list.length === 1 ? '' : 's') + ' for “' + S.q.trim() + '”') : (CATS.filter(function (k) { return k[0] === S.cat; })[0] || [])[3] || '';
    pn.appendChild(head);
    list.forEach(function (c) { pn.appendChild(dress(c)); });
    if (!list.length) { var e = document.createElement('div'); e.className = 'ns-empty'; e.textContent = 'No setting matches.'; pn.appendChild(e); }
    // keep the cards of the other categories in the hidden box, so the mount scripts still find their anchor
    var old = modal().querySelector('#ns-old');
    all.forEach(function (c) { if (list.indexOf(c) < 0 && old && c.el.parentElement !== old) old.appendChild(dress(c)); });
  }

  // live status per row (best effort: a failed read just leaves the status empty)
  function set(k, html, warn) { S.status[k] = html; S.warn[k] = !!warn; render(); }
  function loadStatus() {
    var c = sb(); if (!c) return;
    var ok = function (p, f) { return p.then(function (r) { if (r && !r.error) f(r.data, r); }, function () {}); };
    ok(c.from('admin_users').select('email,role'), function (d) { if (Array.isArray(d)) set('admins', d.length + ' admin' + (d.length === 1 ? '' : 's')); });
    ok(c.rpc('admin_user_settings_list'), function (d) {
      if (!d || !d.ok) return; var u = Object.keys(d.users || {}).map(function (k) { return d.users[k]; }), wk = Date.now() - 7 * 864e5;
      var byU = u.filter(function (x) { return x.last && x.last.by === 'user' && new Date(x.last.at).getTime() > wk; }).length;
      set('users', u.length + ' users' + (byU ? ' · <b>' + byU + ' changed by user (7 days)</b>' : ''), byU > 0);
    });
    ok(c.from('store_user_profiles').select('id,is_active'), function (d) { if (Array.isArray(d)) { var a = d.filter(function (x) { return x.is_active; }).length; set('staff', a + ' active' + (d.length > a ? ' · ' + (d.length - a) + ' inactive' : '')); } });
    ok(c.from('supplier_portals').select('portal_key,last_login_ok'), function (d) {
      if (!Array.isArray(d)) return; var bad = d.filter(function (x) { return x.last_login_ok === false; }).length;
      set('portals', bad ? '<b>' + bad + ' login failing</b> · ' + (d.length - bad) + ' OK' : d.length + ' connected', bad > 0);
    });
    Promise.all(['DISCONT', 'JHEV'].map(function (k) { return c.rpc('admin_item_controls', { p_control: k }).then(function (r) { return r && !r.error && r.data && r.data.items ? r.data.items.filter(function (x) { return x.active !== false; }).length : 0; }, function () { return 0; }); }))
      .then(function (n) { var t = n[0] + n[1]; set('items', t ? t + ' item' + (t === 1 ? '' : 's') + ' controlled' : 'none'); });
    ok(c.rpc('admin_tender_profile_get'), function (d) {
      if (!d || !d.ok) return; var p = d.profile || {}, r = (p.l2_rules || []).length;
      set('tender', p.mof_codes ? 'MOF ' + esc(p.mof_codes) + ' · ' + (r > 1 ? r + ' approval limits' : '1 approval') : '<b>MOF codes not set</b>', !p.mof_codes);
    });
    ok(c.rpc('admin_notify_overview'), function (d) { if (!d) return; var o = (d.wa_optout || []).length; set('notify', o ? '<b>' + o + ' number(s) replied STOP</b>' : 'all channels on', o > 0); });
    ok(c.rpc('admin_web_patches'), function (d) {
      if (!d) return; var p = (d.patches || []).filter(function (x) { return x.active; })[0];
      set('release', p ? 'Patch #' + p.id + ' live · ' + esc(p.app_version) : 'no web patch live' + (d.latest_version ? ' · ' + esc(d.latest_version) : ''));
    });
  }

  // open: watch the modal's "hidden" class (app.js toggles it)
  function hook() {
    var m = modal(); if (!m) return false;
    new MutationObserver(function () { if (!m.classList.contains('hidden')) { render(); loadStatus(); var q = document.getElementById('ns-q'); if (q) setTimeout(function () { q.focus(); }, 50); } })
      .observe(m, { attributes: true, attributeFilter: ['class'] });
    if (!m.classList.contains('hidden')) { render(); loadStatus(); }
    return true;
  }
  if (!hook()) { var n = 0, t = setInterval(function () { if (hook() || ++n > 600) clearInterval(t); }, 100); }

  var css = document.createElement('style');
  css.textContent =
    '#ns-shell{background:var(--rc-bg,#111827);border:1px solid var(--rc-border,#374151);border-radius:14px;width:960px;max-width:96vw;height:min(640px,88vh);display:flex;flex-direction:column;box-shadow:0 20px 60px rgba(0,0,0,.6);overflow:hidden}' +
    '.ns-hd{display:flex;align-items:center;gap:12px;padding:14px 18px;border-bottom:1px solid var(--rc-border,#374151);flex-shrink:0}.ns-hi{font-size:18px;color:var(--rc-cyan,#D97757)}' +
    '.ns-ht{font-size:15px;font-weight:600;color:var(--rc-text,#fff)}.ns-hs{font-size:11px;color:var(--rc-text-dim,#9ca3af)}' +
    '.ns-search{margin-left:auto;display:flex;align-items:center;gap:8px;border:1px solid var(--rc-border,#374151);border-radius:9px;padding:0 10px;height:34px;width:260px;max-width:40vw}' +
    '.ns-search i{font-size:12px;opacity:.6}.ns-search input{background:none;border:0;outline:0;color:var(--rc-text,#fff);font:inherit;font-size:13px;flex:1;min-width:0}' +
    '.ns-x{background:none;border:0;color:var(--rc-text-dim,#9ca3af);cursor:pointer;font-size:17px;padding:4px 6px;border-radius:6px}.ns-x:hover{background:rgba(255,255,255,.06);color:#fff}' +
    '.ns-bd{display:grid;grid-template-columns:210px minmax(0,1fr);flex:1;min-height:0}' +
    '.ns-nav{border-right:1px solid var(--rc-border,#374151);padding:12px 10px;overflow-y:auto;display:flex;flex-direction:column;gap:2px}' +
    '.ns-ni{display:flex;align-items:center;gap:10px;background:none;border:0;color:var(--rc-text-dim,#9ca3af);font:inherit;font-size:13px;padding:9px 10px;border-radius:8px;cursor:pointer;text-align:left}' +
    '.ns-ni i{width:16px;text-align:center;font-size:13px}.ns-ni:hover{background:rgba(255,255,255,.05);color:var(--rc-text,#fff)}' +
    '.ns-ni.on{background:rgba(217,119,87,.14);color:var(--rc-text,#fff);font-weight:600}.ns-ni.on i{color:var(--rc-cyan,#D97757)}' +
    '.ns-ni em{margin-left:auto;font-style:normal;font-size:10.5px;font-weight:600;background:rgba(234,179,8,.18);color:#fcd34d;border-radius:6px;padding:0 6px}' +
    '.ns-pn{padding:16px 20px;overflow-y:auto}.ns-sec{font-size:11px;letter-spacing:.6px;text-transform:uppercase;color:var(--rc-text-dim,#9ca3af);margin:2px 0 12px}' +
    '.ns-row{display:grid;grid-template-columns:44px minmax(0,1fr) auto 14px;gap:14px;align-items:center;padding:12px 14px;border:1px solid var(--rc-border,#374151);border-radius:11px;margin-bottom:10px;cursor:pointer;transition:border-color .15s,background .15s;outline:0}' +
    '.ns-row:hover,.ns-row:focus-visible{border-color:var(--rc-cyan,#D97757);background:rgba(217,119,87,.05)}' +
    '.ns-ic{width:44px;height:44px;display:flex;align-items:center;justify-content:center}.ns-ic img{width:40px;height:40px;object-fit:contain}' +
    '.ns-tx{display:flex;flex-direction:column;min-width:0}.ns-t{font-size:13.5px;font-weight:600;color:var(--rc-text,#fff)}.ns-d{font-size:11.5px;color:var(--rc-text-dim,#9ca3af);margin-top:2px}' +
    '.ns-st{font-size:11.5px;color:var(--rc-text-dim,#9ca3af);text-align:right;max-width:280px}.ns-st b{font-weight:600}.ns-st.w{color:#fcd34d}' +
    '.ns-ch{font-size:11px;color:var(--rc-text-dim,#6b7280)}.ns-empty{font-size:12px;color:var(--rc-text-dim,#9ca3af);padding:20px 0;text-align:center}' +
    '@media(max-width:700px){.ns-bd{grid-template-columns:1fr}.ns-nav{flex-direction:row;overflow-x:auto;border-right:0;border-bottom:1px solid var(--rc-border,#374151)}.ns-st{display:none}}';
  document.head.appendChild(css);
})();
