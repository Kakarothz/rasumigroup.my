/* profile_menu.js (25/12/2026) – one profile chip + menu for the Admin Console side pages (SaaS Clients, Training),
   matching the Admin Console top bar: same photo (admin_users.profile_img), same nickname, same menu items and order.
   Usage: <div class="sx-prof" id="sx-prof" data-page="training">…</div> then AdmProfile.init(supabaseClient, email). */
(function () {
  'use strict';
  var BASE = '../rasumi apps/';
  var ITEMS = [   // same order as the Admin Console menu (rasumi apps/app.js)
    ['main', 'MAIN MENU', 'assets/menu/main_menu.webp?v=1', '../', 1],
    ['apps', 'RASUMI APPS', 'assets/menu/rasumi_apps.webp?v=2', BASE],
    ['sales', 'SALES REPORT', 'assets/menu/sales_report.webp?v=1', '../sales report/'],
    ['cam', 'CAMSCANNER ADMIN', 'assets/menu/camscanner.webp?v=2', '../camscanner/camscanner_admin/'],
    ['sentinel', 'RASUMI SENTINEL', 'assets/menu/sentinel.webp?v=1', 'fn:sentinel'],
    ['agent', 'AGENT OFFICE', 'assets/menu/agent_office.webp?v=1', 'fn:agent'],
    ['saas', 'SAAS CLIENTS', 'assets/icons/app_users.webp', '../saas/'],
    ['training', 'TRAINING', 'assets/menu/training.webp?v=1', '../training/'],
    ['meetings', 'MEETINGS', 'assets/menu/meetings.webp?v=1', '../meetings/', 1],
    ['profile', 'UPDATE PROFILE', 'assets/menu/update_profile.webp?v=1', BASE + '#profile'],
    ['logout', 'LOG OUT', 'assets/menu/log_out.webp?v=1', 'fn:logout']
  ];
  var sb = null;
  function okImg(s) { return typeof s === 'string' && (/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+\/]+=*$/.test(s) || /^https:\/\//.test(s)); }

  function setChip(img, nick) {
    var av = document.querySelector('#sx-prof .sx-av'), who = document.getElementById('sx-mail');
    if (av && okImg(img)) {
      var i = av.querySelector('img');
      if (!i) { av.textContent = ''; i = document.createElement('img'); i.alt = ''; av.appendChild(i); av.classList.add('has-img'); }
      i.src = img;
    }
    if (who && nick) who.textContent = nick;
  }

  function act(key) {
    if (key === 'sentinel') { window.open('https://sentinel.rasumigroup.my/admin', '_blank', 'noopener'); return; }
    if (key === 'agent') {
      var AGENT = 'https://agent.rasumigroup.my', w = window.open('about:blank', '_blank');
      if (w) { try { w.opener = null; } catch (e) { } }
      var go = function (u) { if (w && !w.closed) w.location.replace(u); else window.open(u, '_blank', 'noopener'); };
      if (!sb) { go(AGENT + '/auth/login'); return; }
      sb.rpc('agent_issue_sso_code').then(function (r) {
        go(!r.error && typeof r.data === 'string' && /^[0-9a-f]{64}$/.test(r.data) ? AGENT + '/auth/sso?code=' + r.data : AGENT + '/auth/login');
      }, function () { go(AGENT + '/auth/login'); });
      return;
    }
    if (key === 'logout') {
      var done = function () { location.href = '../'; };
      if (sb) sb.auth.signOut().then(done, done); else done();
    }
  }

  function menu() {
    var prof = document.getElementById('sx-prof'), dd = document.getElementById('sx-dd');
    if (!prof || !dd) return;
    var page = prof.getAttribute('data-page') || '';
    dd.innerHTML = ITEMS.map(function (it) {
      var img = '<img src="' + BASE + it[2] + '" alt=""' + (it[0] === 'training' ? ' onerror="this.onerror=null;this.src=\'' + BASE + 'assets/icons/admin_monitor/users.webp\'"' : '') + '>';
      var cls = (it[0] === page ? 'on' : '') + (it[0] === 'logout' ? ' out' : '');
      var a = it[3].indexOf('fn:') === 0 ? '<a href="#" class="' + cls + '" data-fn="' + it[3].slice(3) + '">' : '<a class="' + cls + '" href="' + it[3] + '">';
      return a + img + it[1] + '</a>' + (it[4] ? '<div class="sep"></div>' : '');
    }).join('');
    dd.querySelectorAll('[data-fn]').forEach(function (e) { e.onclick = function (ev) { ev.preventDefault(); ev.stopPropagation(); dd.classList.add('hidden'); act(e.getAttribute('data-fn')); }; });
  }

  window.AdmProfile = {
    init: function (client, email) {
      sb = client; menu();
      try { setChip(localStorage.getItem('rs_profile_img'), localStorage.getItem('rs_nickname')); } catch (e) { }
      if (sb && email) sb.from('admin_users').select('profile_img,nickname').eq('email', email).single().then(function (r) {
        if (!r.error && r.data) {
          setChip(r.data.profile_img, r.data.nickname);
          try { if (r.data.profile_img) localStorage.setItem('rs_profile_img', r.data.profile_img); if (r.data.nickname) localStorage.setItem('rs_nickname', r.data.nickname); } catch (e) { }
        }
      }, function () { });
    }
  };
})();
