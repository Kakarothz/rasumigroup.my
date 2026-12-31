/* noc_shell.js: groups the existing top-nav pages into icon groups with tabs.
   Single source of truth for navigation. Does not render page content: every tab calls the existing rNav(route)
   or an existing Settings opener, so pages stay exactly as they are. Remove this file to get the old nav back. */
(function () {
  'use strict';
  var GROUPS = [
    { id: 'dash', icon: 'fa-gauge-high', img: 'store_nav/dashboard', label: 'Dashboard', hint: 'Overview, system health, device fleet',
      tabs: [['r-dashboard', 'Overview', 'img:admin_monitor/house'], ['r-health', 'System Health', 'img:admin/node_health'], ['r-devices', 'Device Fleet', 'img:device_desktop']] },
    { id: 'apps', icon: 'fa-layer-group', img: 'nav/grp_apps', label: 'App Activity', hint: 'Logs per desktop app',
      tabs: [['r-renamer', 'Renamer HQ', 'img:apps/renamer'], ['r-renamer-fv', 'Renamer FV', 'img:apps/renamer_fv'], ['r-splitter', 'PDF Splitter', 'img:apps/splitter'],
             ['r-studio', 'PDF Studio', 'img:apps/pdf_studio'], ['r-quick', 'Quick Rename', 'img:apps/quick_rename'], ['r-scanify', 'Scanify', 'img:apps/scanify']] },
    { id: 'agents', icon: 'fa-robot', img: 'nav/agents', label: 'Agents', hint: 'VIBES & VIMS automation',
      tabs: [['r-vibes', 'VIBES Agent', 'img:apps/vibes'], ['r-vims', 'VIMS Agent', 'img:apps/vims']] },
    { id: 'po', icon: 'fa-envelope-circle-check', img: 'apps/po_mailer', label: 'PO Auto Email', hint: 'Orders, delivery, Gmail, templates',
      tabs: [['r-po-auto-email', 'PO Auto Email', 'img:apps/po_mailer']] },
    { id: 'tender', icon: 'fa-gavel', img: 'apps/tender', label: 'e-Tender', hint: 'Sources, scans, profile, documents',
      tabs: [['r-etender', 'e-Tender', 'img:apps/tender']] },
    /* 28/12/2026: Rasumi Apps "Meetings" app - every staff member's meetings, AI minutes, action items (pages in noc_meetings.js) */
    { id: 'meetings', icon: 'fa-people-group', img: 'apps/meetings', label: 'Meetings', hint: 'Meetings recorded in Rasumi Apps, AI minutes, action items, staff access, audit', superadmin: true,
      tabs: [['r-mt-overview', 'Overview', 'img:admin_monitor/house'], ['r-mt-list', 'All meetings', 'img:admin_monitor/logs'], ['r-mt-items', 'Action items', 'img:admin_monitor/audit'],
             ['r-mt-users', 'Staff with access', 'img:admin_monitor/users'], ['r-mt-audit', 'Audit log', 'img:store_nav/security']] },
    { id: 'store', icon: 'fa-store', img: 'apps/store', label: 'Store & Sales', hint: 'Store Portal automation, Daily Sales report, Special Request, Activity Trail',
      tabs: [['r-store', 'Store Portal', 'img:apps/store'], ['r-dsr', 'Daily Sales', 'img:exec/net_sales'], ['r-sr', 'Special Request', 'img:store_nav/special_request'], ['r-activity', 'Activity Trail', 'img:admin_monitor/audit']] },
    { id: 'ops', icon: 'fa-scroll', img: 'admin_monitor/logs', label: 'Logs & Alerts', hint: 'Log explorer, alerts, remote commands',
      tabs: [['r-logs', 'Log Explorer', 'img:admin_monitor/logs'], ['r-alerts', 'Alerts', 'img:admin_monitor/errors'], ['r-commands', 'Commands', 'img:admin/commands']] },
    /* 14/12/2026: every CloudShare admin task in one place (pages in noc_cloudshare.js) */
    { id: 'cloudshare', icon: 'fa-cloud', img: 'admin_monitor/documents', label: 'CloudShare', hint: 'Homes, cross-home sharing, users, API keys, document storage', superadmin: true,
      tabs: [['r-cs-overview', 'Overview', 'img:admin_monitor/house'], ['r-cs-sharing', 'Cross-home Sharing', 'fa-share-nodes'], ['r-cs-users', 'Users & Groups', 'img:admin_monitor/users'],
             ['r-cs-keys', 'API Keys', 'fa-key'], ['r-cs-security', 'Security', 'img:store_nav/security'], ['r-cs-uploads', 'Upload batches', 'img:admin/publish'], ['r-cs-activity', 'Activity', 'img:admin_monitor/audit']] },
    /* 04/12/2026: everything about security in one place (pages in noc_security.js) */
    { id: 'security', icon: 'fa-shield-halved', img: 'nav/grp_shield', label: 'Security', hint: 'Device access, sign-in activity, web access, audit trail, alerts', superadmin: true,
      tabs: [['r-sec-devices', 'Device Access', 'img:store_nav/security'], ['r-sec-signins', 'Sign-in Activity', 'img:profile/profile_account_lock'],
             ['r-sec-web', 'Web Access', 'img:profile/profile_devices_monitor'],
             ['r-sec-forensics', 'Linux', 'img:admin/commands'], ['r-sec-audit', 'Audit Trail', 'img:admin_monitor/audit'], ['r-sec-alerts', 'Alert Settings', 'img:2fa/authenticator']] },
    { id: 'release', icon: 'fa-rocket', img: 'ui/update', label: 'Release', hint: 'Versions & rollout',
      tabs: [['r-release', 'Release Mgmt', 'img:ui/update']] }
  ];
  /* nav badges that already exist in the old nav (kept hidden, still updated by app.js) */
  var BADGES = { 'r-renamer': 'r-nb-renamer', 'r-vibes': 'r-nb-vibes', 'r-vims': 'r-nb-vims', 'r-alerts': 'r-nb-alerts', 'r-sec-devices': 'r-nb-sec' };

  window.NOC_NAV = GROUPS;
  /* image icons: assets/icons/<folder>/<name>.webp (same names as Rasumi Apps). Font icon is only the fallback. */
  var ICON_BASE = 'assets/icons/';
  function ico(spec, fa, cls) {
    if (spec && spec.indexOf('img:') === 0) spec = spec.slice(4); else if (spec && spec.indexOf('fa-') === 0) return '<i class="fa-solid ' + spec + '"></i>';
    if (!spec) return '<i class="fa-solid ' + fa + '"></i>';
    return '<img class="' + cls + '" src="' + ICON_BASE + spec + '.webp" alt="" draggable="false" onerror="this.outerHTML=\'<i class=&quot;fa-solid ' + fa + '&quot;></i>\'">';
  }
  var nav, iconsEl, titleEl, tabsEl, tip, current = null;

  function groupOf(route) {
    if (!route) return GROUPS[0];
    if (route.indexOf('r-device:') === 0) return GROUPS[0];
    for (var i = 0; i < GROUPS.length; i++)
      for (var j = 0; j < GROUPS[i].tabs.length; j++) if (GROUPS[i].tabs[j][0] === route) return GROUPS[i];
    return null;
  }
  function badgeOf(route) {
    var id = BADGES[route]; if (!id) return null;
    var el = nav.querySelector('#' + id); if (!el) return null;
    var n = parseInt(el.textContent, 10); if (!n || el.style.display === 'none' || el.classList.contains('hidden')) return null;
    return { n: n, warn: el.classList.contains('warn') };
  }
  function go(target) {
    if (target.indexOf('fn:') === 0) {
      var fn = target.slice(3);
      if (fn === 'display') { var p = document.getElementById('r-display-panel'); if (p) p.classList.toggle('hidden'); return; }
      if (typeof window[fn] === 'function') window[fn]();
      return;
    }
    window.rNav(target);
  }
  function renderTabs(g) {
    titleEl.textContent = g.label;
    tabsEl.innerHTML = g.tabs.length < 2 && g.id !== 'settings' ? '' : g.tabs.map(function (t) {
      var b = badgeOf(t[0]);
      return '<div class="ns-tab' + (t[0] === (window.RS_ROUTE || '') ? ' on' : '') + '" data-go="' + t[0] + '">' + ico(t[2], 'fa-circle', 'ns-ti') + t[1] +
        (b ? '<span class="ns-tb' + (b.warn ? ' warn' : '') + '">' + b.n + '</span>' : '') + '</div>';
    }).join('');
  }
  function sync(route, force) {
    window.RS_ROUTE = route;
    var g = force || groupOf(route) || current || GROUPS[0];
    current = g;
    iconsEl.querySelectorAll('.ns-ic').forEach(function (el) { el.classList.toggle('on', el.getAttribute('data-g') === g.id); });
    renderTabs(g);
    refreshBadges();
  }
  function refreshBadges() {
    GROUPS.forEach(function (g) {
      var tot = 0, warn = true;
      g.tabs.forEach(function (t) { var b = badgeOf(t[0]); if (b) { tot += b.n; if (!b.warn) warn = false; } });
      var el = iconsEl.querySelector('[data-g="' + g.id + '"] .ns-b'); if (!el) return;
      el.textContent = tot > 99 ? '99+' : tot; el.classList.toggle('show', tot > 0); el.classList.toggle('warn', tot > 0 && warn);
    });
    if (current) tabsEl.querySelectorAll('.ns-tab').forEach(function (el) {
      var b = badgeOf(el.getAttribute('data-go')), s = el.querySelector('.ns-tb');
      if (b && !s) { s = document.createElement('span'); el.appendChild(s); }
      if (s) { if (b) { s.className = 'ns-tb' + (b.warn ? ' warn' : ''); s.textContent = b.n; } else s.remove(); }
    });
  }
  function showTip(el) {
    var g = GROUPS.filter(function (x) { return x.id === el.getAttribute('data-g'); })[0]; if (!g) return;
    tip.innerHTML = g.label + '<small>' + g.hint + '</small>';
    var r = el.getBoundingClientRect(), w = tip.offsetWidth;
    /* centred under the icon, but kept inside the window (the first icons sit at the left edge) */
    var left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8));
    tip.style.left = left + 'px'; tip.style.top = (r.bottom + 6) + 'px';
    tip.classList.add('show');
  }
  function mount() {
    nav = document.querySelector('#rasumi-container .r-h-nav');
    if (!nav || nav.classList.contains('ns-on') || typeof window.rNav !== 'function') return false;
    var isSA = (window.RS && window.RS.userRole) ? window.RS.userRole === 'superadmin' : !!document.querySelector('#r-settings-modal');
    iconsEl = document.createElement('div'); iconsEl.className = 'ns-icons';
    iconsEl.innerHTML = GROUPS.filter(function (g) { return !g.superadmin || isSA; }).map(function (g) {
      return '<div class="ns-ic" data-g="' + g.id + '" aria-label="' + g.label + '">' + ico(g.img, g.icon, 'ns-ii') + '<span class="ns-b"></span></div>';
    }).join('');
    var div = document.createElement('div'); div.className = 'ns-div';
    titleEl = document.createElement('div'); titleEl.className = 'ns-title';
    tabsEl = document.createElement('div'); tabsEl.className = 'ns-tabs';
    nav.appendChild(iconsEl); nav.appendChild(div); nav.appendChild(titleEl); nav.appendChild(tabsEl);
    nav.classList.add('ns-on'); nav.classList.remove('r-hn-scrollable');
    tip = document.createElement('div'); tip.className = 'ns-tip'; document.body.appendChild(tip);

    iconsEl.addEventListener('click', function (e) {
      var el = e.target.closest('.ns-ic'); if (!el) return;
      var g = GROUPS.filter(function (x) { return x.id === el.getAttribute('data-g'); })[0];
      if (g.id === 'settings') { sync(window.RS_ROUTE, g); var m = document.getElementById('r-settings-modal'); if (m) m.classList.remove('hidden'); return; }
      var last = null; try { last = localStorage.getItem('ns_last_' + g.id); } catch (x) { }
      go(last && groupOf(last) === g ? last : g.tabs[0][0]);
    });
    iconsEl.addEventListener('mouseover', function (e) { var el = e.target.closest('.ns-ic'); if (el) showTip(el); });
    iconsEl.addEventListener('mouseout', function (e) { if (!e.relatedTarget || !e.relatedTarget.closest || !e.relatedTarget.closest('.ns-ic')) tip.classList.remove('show'); });
    tabsEl.addEventListener('click', function (e) { var el = e.target.closest('.ns-tab'); if (el) go(el.getAttribute('data-go')); });

    /* follow every navigation, including ones started by app.js itself (bell, cards, device rows) */
    var orig = window.rNav;
    window.rNav = function (route) {
      var r = orig.apply(this, arguments);
      var g = groupOf(route);
      if (g && g.id !== 'settings') { try { localStorage.setItem('ns_last_' + g.id, route); } catch (x) { } current = g; }
      sync(route);
      return r;
    };
    if (!nav.querySelector('#r-nb-sec')) {               /* pending devices (filled by noc_security.js) */
      var sb = document.createElement('span'); sb.id = 'r-nb-sec'; sb.className = 'warn'; sb.style.cssText = 'display:none;position:absolute;width:0;height:0;overflow:hidden'; nav.appendChild(sb);
    }
    var mo = new MutationObserver(refreshBadges);
    Object.keys(BADGES).forEach(function (k) { var b = nav.querySelector('#' + BADGES[k]); if (b) mo.observe(b, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] }); });
    var act = nav.querySelector('.r-hn-item.active');
    sync(act ? act.id.replace(/^rni-/, '') : 'r-dashboard');
    return true;
  }
  if (!mount()) { var n = 0, t = setInterval(function () { if (mount() || ++n > 600) clearInterval(t); }, 100); }
})();
