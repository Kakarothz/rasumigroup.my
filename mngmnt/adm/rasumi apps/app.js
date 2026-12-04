/* ==========================================================
   rasumi.js — Rasumi Apps Admin Mode
   Integrated into VIMS Admin Console as a switchable mode.

   FIREBASE SETUP:
   ─ Rasumi Apps backend writes to a SEPARATE Firebase project
     (project: rasumi-apps), different from the VIMS project.
   ─ This file initialises a SECOND Firebase app for that project.
   ─ FILL IN rasumiFirebaseConfig below with your rasumi-apps
     web SDK config from:
     Firebase Console → rasumi-apps → Project Settings →
     General → Your apps → Web app → Config
   ========================================================== */

(function () {
  'use strict';

  // ── Supabase config (Fasa 3) ──────────────────────────────
  // Machine_status reads migrate to Supabase Realtime.
  // Uses publishable (anon) key — RLS allows read on machine_status only.
  var RASUMI_SUPABASE_URL = 'https://seqlkwdghibmsfkbuwqq.supabase.co';
  var RASUMI_SUPABASE_ANON_KEY = 'sb_publishable_BotuzQAIly3eTShpQ_Lmtg_Y9_QlyDp';
  // ──────────────────────────────────────────────────────────

  // ── ⚠️  FILL THIS IN ──────────────────────────────────────
  // Get from: Firebase Console → rasumi-apps project →
  // Project Settings → General → Your apps → Web app → Config
  var RASUMI_FIREBASE_CONFIG = {
    apiKey: "AIzaSyBf526r_J0EfpIm-2bYYoSUnCkgNNwXnpo",
    authDomain: "rasumi-apps.firebaseapp.com",
    projectId: "rasumi-apps",
    storageBucket: "rasumi-apps.firebasestorage.app",
    messagingSenderId: "946661064873",
    appId: "1:946661064873:web:4a080de1b0be87290229b8",
    measurementId: "G-XC6MRD7QJ5"
  };
  // ──────────────────────────────────────────────────────────

  // All apps in the Rasumi Apps ecosystem
  var RASUMI_APPS = [
    { key: 'renamer_hq', label: 'Renamer HQ', icon: 'fa-file-signature', firebaseNames: ['Renamer HQ'] },
    { key: 'fv_branch', label: 'Renamer FV', icon: 'fa-code-branch', firebaseNames: ['FV Branch'] },
    { key: 'quick_rename', label: 'Quick Rename', icon: 'fa-bolt', firebaseNames: ['Quick Rename'] },
    { key: 'vibes', label: 'VIBES Agent', icon: 'fa-file-arrow-up', firebaseNames: ['VIBES', 'Vibes Agent'] },
    { key: 'vims', label: 'VIMS Scraper', icon: 'fa-magnifying-glass-chart', firebaseNames: ['VIMS', 'Vims Scraper'] },
    { key: 'scanify', label: 'Scanify', icon: 'fa-scanner', firebaseNames: ['Scanify'] },
    { key: 'pdf_splitter', label: 'PDF Splitter', icon: 'fa-file-pdf', firebaseNames: ['PDF Splitter', 'pdf_studio'] },
    // store_manager_controller.py's send_live_log("Store Mngmt", ...) calls
    // (perform_stock_transfer / save_transfer_voucher / post_stock_receive,
    // plus store_offline_queue.py's failed-item logging) — adding this one
    // entry is everything needed for Store Mngmt to show up in the App
    // Overview cards, Log Explorer's app filter, and per-app today/error
    // counts, since all three are purely data-driven off this array.
    { key: 'store_mngmt', label: 'Store Mngmt', icon: 'fa-store', firebaseNames: ['Store Mngmt'] },
    // main.py's po_extract_pdfs/po_create_draft/po_gmail_connect/
    // po_gmail_disconnect all send_live_log() under this one app_name now
    // (normalized from the old "PO Mailer (Extract)"/"(Draft)"/... split),
    // with per-PO detail (po_no/patient/hospital/action) riding in job_info
    // — same convention VIBES uses for tuntutan_no/invoice_no. This entry
    // alone gives PO Auto Email its App Overview card + Log Explorer
    // filter; the dedicated r-po-auto-email route below adds the
    // access-control toggle list and the daily-volume chart.
    { key: 'po_auto_email', label: 'PO Auto Email', icon: 'fa-envelope-circle-check', firebaseNames: ['PO Auto Email'] },
  ];

  // ── State ──────────────────────────────────────────────────
  var RS = {
    db: null,   // rasumi-apps Firestore (Firebase)
    supa: null,   // Supabase client (Fasa 3+)
    auth: null,   // shared auth from app.js
    fbApp: null,   // second Firebase app instance
    route: 'r-dashboard',
    listeners: [],
    devices: {},
    unresolvedVibes: 0,
    vibesRealErrCount: 0,     // unresolved vibes_errors excluding batch_incomplete_no_file (genuine app/bot errors)
    vibesNoFileActionCount: 0,  // unresolved batch_incomplete_no_file only (missing local folder — pending admin action, not an app bug)
    unresolvedRenamer: 0,
    unresolvedVims: 0,
    unresolvedAppErrors: 0,
    appStats: {},     // keyed by app key → { today: N, errors: N, last_seen: ts }
    runsToday: 0,     // global session count today (same logic as Log Explorer)
    failedToday: 0,     // global failed-session count today
    clockTick: null,
    initialized: false,
    configOk: false,
    userRole: 'admin',    // 'superadmin' | 'admin'
    canWrite: false,      // true = write allowed for this session
    // New: telemetry state
    _selectedDevice: null,   // hostname of selected node in dashboard
    _terminal: [],         // live stream lines
    _charts: {},         // Chart.js instances
    _logCache: [],         // log entries for modal
    _recentLogs: [],         // recent logs for activity feed
    _onlineFrom: {}          // hostname → ms timestamp when device entered 'online'
  };

  // ── Helpers ────────────────────────────────────────────────
  var $r = function (id) { return document.getElementById(id); };
  var qra = function (sel) { return [].slice.call(document.querySelectorAll('#rasumi-container ' + sel)); };

  function _rBeep(type) {
    try {
      var ctx = new (window.AudioContext || window.webkitAudioContext)();
      var gain = ctx.createGain();
      gain.connect(ctx.destination);
      gain.gain.setValueAtTime(0, ctx.currentTime);

      function _tone(freq, start, dur, vol) {
        var osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
        osc.connect(gain);
        gain.gain.setValueAtTime(0, ctx.currentTime + start);
        gain.gain.linearRampToValueAtTime(vol, ctx.currentTime + start + 0.01);
        gain.gain.setValueAtTime(vol, ctx.currentTime + start + dur - 0.03);
        gain.gain.linearRampToValueAtTime(0, ctx.currentTime + start + dur);
        osc.start(ctx.currentTime + start);
        osc.stop(ctx.currentTime + start + dur);
      }

      if (type === 'warn') {
        // Two short ascending pings
        _tone(660, 0, 0.10, 0.18);
        _tone(880, 0.13, 0.10, 0.15);
      } else if (type === 'error') {
        // Low descending double thud
        _tone(220, 0, 0.14, 0.22);
        _tone(160, 0.18, 0.18, 0.18);
      }

      setTimeout(function () { ctx.close(); }, 1000);
    } catch (e) { }
  }

  /* Image icon from assets/icons/<folder>/<name>.webp (same library as Rasumi Apps). */
  function _ico(n) { return '<img class="r-ico" src="assets/icons/' + n + '.webp" alt="" draggable="false">'; }
  window.rIco = _ico;
  /* read-only accessors for add-on pages (noc_*.js) */
  window.rSupa = function () { return RS.supa; };
  window.rRole = function () { return RS.userRole; };
  window.rEsc = function (v) { return esc(v); };
  var _TOAST_EMOJI = { '\uD83D\uDD34': 'ui/warning', '\u26A0': 'ui/warning', '\uD83D\uDCE2': 'admin/announcement', '\uD83D\uDCE3': 'admin/announcement' };

  function rToast(msg, type, dur) {
    type = type || 'info'; dur = dur || 3500;
    if (type === 'warn' || type === 'error') _rBeep(type);
    var wrap = document.getElementById('r-cmd-fb');
    if (!wrap) return;
    var colors = { success: '#22c55e', error: '#ef4444', warn: '#f59e0b', info: '#D97757' };
    var color = colors[type] || colors.info;
    var el = document.createElement('div');
    var _tm = String(msg), _ti = null;
    Object.keys(_TOAST_EMOJI).forEach(function (k) { if (!_ti && _tm.indexOf(k) === 0) { _ti = _TOAST_EMOJI[k]; _tm = _tm.slice(k.length).replace(/^\uFE0F?\s*/, ''); } });
    el.textContent = '› ' + _tm;
    if (_ti) el.insertAdjacentHTML('afterbegin', _ico(_ti) + ' ');
    el.style.cssText = [
      'color:' + color,
      'font-size:11.5px',
      'font-family:var(--rc-mono,"JetBrains Mono",monospace)',
      'font-weight:500',
      'letter-spacing:0.04em',
      'opacity:0',
      'transform:translateX(32px)',
      'transition:opacity 0.22s ease,transform 0.22s ease',
      'text-shadow:0 0 12px ' + color + '55'
    ].join(';');
    wrap.appendChild(el);
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        el.style.opacity = '1';
        el.style.transform = 'translateX(0)';
      });
    });
    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transform = 'translateX(20px)';
      setTimeout(function () { if (el.parentNode) el.remove(); }, 280);
    }, dur - 280);
  }

  // ── Command feedback — pure floating text, slides in from bottom-right ──────
  // No box, no border, no background. Just green monospace text over the page.
  (function _initCmdFb() {
    var wrap = document.createElement('div');
    wrap.id = 'r-cmd-fb';
    wrap.style.cssText = [
      'position:fixed', 'bottom:28px', 'right:24px',
      'display:flex', 'flex-direction:column-reverse', 'gap:4px',
      'pointer-events:none', 'z-index:99999'
    ].join(';');
    document.body.appendChild(wrap);
  })();

  function rCmdFeedback(msg) {
    var wrap = document.getElementById('r-cmd-fb');
    if (!wrap) return;
    var el = document.createElement('div');
    el.textContent = '› ' + msg;
    el.style.cssText = [
      'color:#22c55e',
      'font-size:11.5px',
      'font-family:var(--rc-mono,"JetBrains Mono",monospace)',
      'font-weight:500',
      'letter-spacing:0.04em',
      'opacity:0',
      'transform:translateX(32px)',
      'transition:opacity 0.22s ease, transform 0.22s ease',
      'text-shadow:0 0 12px rgba(34,197,94,0.4)'
    ].join(';');
    wrap.appendChild(el);
    // Trigger slide-in (double rAF ensures transition fires)
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        el.style.opacity = '1';
        el.style.transform = 'translateX(0)';
      });
    });
    // Slide out + remove
    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transform = 'translateX(20px)';
      setTimeout(function () { if (el.parentNode) el.remove(); }, 280);
    }, 2400);
  }

  // ── Modal open/close (r-modal-overlay) ───────────────────────
  window.rModalOpen = function () {
    var o = $r('r-modal-overlay');
    if (o) o.classList.remove('hidden');
  };
  window.rModalClose = function (e) {
    if (e && e.target !== $r('r-modal-overlay')) return;
    var o = $r('r-modal-overlay');
    if (o) o.classList.add('hidden');
  };

  // ── Custom prompt dialog — ganti window.prompt() ───────────────
  // rPrompt({ title, label, placeholder, icon, confirmText, onConfirm, onCancel })
  // onConfirm(value) dipanggil dengan nilai input; onCancel() bila cancel/escape.
  window.rPrompt = function (opts) {
    var ov = $r('r-prompt-overlay');
    var inp = $r('r-prompt-input');
    var title = $r('r-prompt-title');
    var label = $r('r-prompt-label');
    var icon = $r('r-prompt-icon');
    var btn = $r('r-prompt-confirm-btn');
    if (!ov || !inp) return;
    if (title) title.textContent = opts.title || '';
    if (label) label.textContent = opts.label || 'Note (optional)';
    if (icon) icon.innerHTML = opts.icon ? '<i class="fa-solid ' + opts.icon + '"></i>' : '';
    if (btn) btn.textContent = opts.confirmText || 'Confirm';
    inp.placeholder = opts.placeholder || '';
    inp.value = '';
    inp.style.display = opts.hideInput ? 'none' : '';
    ov.style.display = 'flex';
    if (!opts.hideInput) setTimeout(function () { inp.focus(); }, 80);

    window._rPromptConfirm = function () {
      ov.style.display = 'none';
      inp.style.display = '';
      if (opts.onConfirm) opts.onConfirm(inp.value.trim());
    };
    window._rPromptCancel = function () {
      ov.style.display = 'none';
      inp.style.display = '';
      if (opts.onCancel) opts.onCancel();
    };
  };

  // Cache for detail modal lookups (populated by rLoadAppErrors)
  var _appErrorCache = {};

  function fmtTs(ts) {
    if (!ts) return '—';
    var d;
    if (ts && ts.toDate) d = ts.toDate();
    else if (ts && ts.seconds) d = new Date(ts.seconds * 1000);
    else if (typeof ts === 'string') d = new Date(ts);   // ISO string e.g. "2026-05-05T08:44:16.839636"
    else d = new Date(ts);
    if (isNaN(d.getTime())) return String(ts).substring(0, 19).replace('T', ' ');
    return d.toLocaleString('ms-MY', {
      day: '2-digit', month: 'short',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
    });
  }

  // Maps login/branch IDs → human display name used in Log Explorer + Device Fleet
  var _BRANCH_MAP = {
    'rasumihq': 'HQ',
    'rasumifvkl': 'FVKL',
    'rasumifvt': 'FVT',
    'rasumifvl': 'FVL',
    'rasumifvg': 'FVG',
    'rasumirsa': 'RSA',
    'admin': 'ADMIN',
    'mustaqim': 'SUPER ADMIN',
    'super admin': 'SUPER ADMIN'   // agent may log display name instead of login id
  };
  function _branchName(id) {
    if (!id) return '—';
    return _BRANCH_MAP[(id || '').toLowerCase()] || id;
  }
  // Branch of a device (03/12/2026): machine_status.branch_id is the login ID, so look up that user's branch
  // (FVKL / FVT / FVL / FVG / RSA, HQ when none). Team IDs keep their mapping; the owner shows HQ.
  function _devBranch(id) {
    var k = String(id || '').trim().toLowerCase();
    if (!k) return '—';
    if (k === 'mustaqim' || k === 'super admin') return 'EVERYWHERE';   // Super Admin covers every branch
    var m = RS._userBranch || {};
    if (m[k]) return m[k];
    var t = _BRANCH_MAP[k];
    return t && t !== 'ADMIN' ? t : (t || id);
  }
  function _loadUserBranches() {
    if (!RS.supa || RS.userRole !== 'superadmin' || (RS._ubAt && Date.now() - RS._ubAt < 300000)) return;
    RS._ubAt = Date.now();
    RS.supa.rpc('admin_user_branches').then(function (r) { if (r && !r.error && r.data) { RS._userBranch = r.data; RS._sideHash = null; } }, function () { });
  }

  // Format elapsed ms as counting-up uptime: 0s → 59s → 1m 0s → 59m 59s → 1h 0m 0s …
  function fmtUptime(ms) {
    var s = Math.floor(Math.max(ms, 0) / 1000);
    if (s < 60) return s + 's';
    var m = Math.floor(s / 60), rs = s % 60;
    if (m < 60) return m + 'm ' + rs + 's';
    var h = Math.floor(m / 60), rm = m % 60;
    return h + 'h ' + rm + 'm ' + (s % 60) + 's';
  }

  function fmtElapsed(ts) {
    if (!ts) return 'never';
    var d;
    if (ts && ts.toDate) d = ts.toDate();
    else if (ts && ts.seconds) d = new Date(ts.seconds * 1000);
    else d = new Date(ts);
    var s = (Date.now() - d.getTime()) / 1000;
    if (s < 60) return Math.floor(s) + 's ago';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  }

  // Rasumi Apps status: check is_online/status field first, then timestamp.
  // is_online=false or status=OFFLINE means the app explicitly marked itself offline —
  // trust that regardless of how recent the timestamp is (avoids false ONLINE on exit).
  function deviceStatus(data) {
    if (data.is_online === false || data.status === 'OFFLINE') return 'offline';
    var ts = data.last_heartbeat || data.last_seen;
    if (!ts) return 'offline';
    var d;
    if (ts.toDate) d = ts.toDate();
    else if (ts.seconds) d = new Date(ts.seconds * 1000);
    else d = new Date(ts);
    var mins = (Date.now() - d.getTime()) / 60000;
    if (mins < 5) return 'online';
    if (mins < 15) return 'stale';
    return 'offline';
  }

  // Record when a device first entered 'online' state; reset on offline/stale.
  // Priority 1: sessionStorage — survives page refresh within same tab, so the timer
  //             continues from where it was (e.g. "1h 20m 54s" stays after F5).
  // Priority 2: last_heartbeat timestamp — fallback on first ever page load.
  // On offline: clears both in-memory and sessionStorage so next online cycle starts fresh.
  function _trackOnlineFrom(hostname, status, heartbeatTs) {
    if (status === 'online') {
      if (!RS._onlineFrom[hostname]) {
        // Try sessionStorage first (preserves timer across F5 refresh)
        var savedMs = null;
        try { savedMs = parseInt(sessionStorage.getItem('rs_on_' + hostname), 10); } catch (e) { }
        if (savedMs && !isNaN(savedMs) && savedMs > 0) {
          RS._onlineFrom[hostname] = savedMs;
        } else {
          // First page load or new online session: use last_heartbeat as approximation
          var refMs = Date.now();
          if (heartbeatTs) {
            try {
              var hbd = heartbeatTs.toDate ? heartbeatTs.toDate()
                : heartbeatTs.seconds ? new Date(heartbeatTs.seconds * 1000)
                  : new Date(heartbeatTs);
              if (!isNaN(hbd.getTime())) refMs = hbd.getTime();
            } catch (e) { }
          }
          RS._onlineFrom[hostname] = refMs;
        }
        // Persist to sessionStorage so next refresh picks it up
        try { sessionStorage.setItem('rs_on_' + hostname, RS._onlineFrom[hostname].toString()); } catch (e) { }
      }
    } else {
      // Device went offline — clear timer so next online session starts fresh
      delete RS._onlineFrom[hostname];
      try { sessionStorage.removeItem('rs_on_' + hostname); } catch (e) { }
      // Clear dedup SYSTEM_ALERT entries for this device from Live Data Stream
      _clearSysAlerts(hostname);
    }
  }

  function errBadge(t) {
    var m = {
      guard_exhausted: 'r-badge-err',
      upload_retry_exhausted: 'r-badge-err',
      panic: 'r-badge-err',
      completion_failed: 'r-badge-err',
      batch_incomplete: 'r-badge-warn',
      reconciliation_incomplete: 'r-badge-warn',
      preflight_warn: 'r-badge-warn',
      batch_skip: 'r-badge-muted',
      FAILED: 'r-badge-err',
      ERROR: 'r-badge-err'
    };
    return m[t] || 'r-badge-muted';
  }

  function renameBadge(s) {
    var m = { success: 'r-badge-ok', COMPLETED: 'r-badge-ok', wrong_read: 'r-badge-warn', failed: 'r-badge-err', FAILED: 'r-badge-err', ERROR: 'r-badge-err', skipped: 'r-badge-muted' };
    return m[s] || 'r-badge-muted';
  }

  function logBadge(l) {
    var m = { error: 'r-badge-err', FAILED: 'r-badge-err', warn: 'r-badge-warn', warning: 'r-badge-warn', info: 'r-badge-info', COMPLETED: 'r-badge-ok', debug: 'r-badge-muted' };
    return m[(l || '').toUpperCase()] || m[l] || 'r-badge-muted';
  }

  function _appLabel(name) {
    var n = (name || '').trim();
    if (/^vibes$/i.test(n) || /^vibes\s+agent$/i.test(n)) return 'VIBES AGENT';
    if (/^fv[\s._-]branch$/i.test(n))                      return 'Renamer FV';
    if (/^vims$/i.test(n) || /^vims\s+scraper$/i.test(n))  return 'VIMS AGENT';
    return n;
  }

  function _appBadge(name) {
    var n = (name || '').toLowerCase();
    if (/vibes/i.test(n))                              return 'r-badge-blue';
    if (/renamer[\s_-]?hq/i.test(n))                  return 'r-badge-magenta';
    if (/fv[\s._-]branch|renamer[\s_-]?fv/i.test(n))  return 'r-badge-purple';
    if (/pdf[\s._-]?split/i.test(n))                              return 'r-badge-rainbow';
    if (/pdf[\s._-]?studio|pdf_studio/i.test(n))                  return 'r-badge-rose';
    if (/quick[\s._-]?rename/i.test(n))               return 'r-badge-indigo';
    if (/scanify/i.test(n))                            return 'r-badge-sky';
    if (/vims/i.test(n))                               return 'r-badge-teal';
    return 'r-badge-purple';
  }

  function esc(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function tableWrap(headers, rows) {
    return '<div class="r-table-wrap"><table class="r-table"><thead><tr>' +
      headers.map(function (h) { return '<th>' + h + '</th>'; }).join('') +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  function errBox(msg) {
    return '<div class="r-alert-item err"><i class="fa-solid fa-circle-xmark"></i> Error: ' + esc(msg) + '</div>';
  }

  // ── Firebase Init ──────────────────────────────────────────
  function initRasumiFirebase() {
    if (RS.db) return true;

    // Detect if config is still placeholder
    if (RASUMI_FIREBASE_CONFIG.apiKey === 'YOUR_RASUMI_APPS_API_KEY') {
      RS.configOk = false;
      return false;
    }

    try {
      // Check if already initialized under this name
      try {
        RS.fbApp = firebase.app('rasumi-apps-admin');
      } catch (e) {
        RS.fbApp = firebase.initializeApp(RASUMI_FIREBASE_CONFIG, 'rasumi-apps-admin');
      }
      RS.db = RS.fbApp.firestore();
      RS.currentUser = null;    // Populated by Supabase auth listener
      RS.configOk = true;
      return true;
    } catch (e) {
      RS.configOk = false;
      return false;
    }
  }

  // ── Supabase Init (Fasa 3) ────────────────────────────────
  function initRasumiSupabase() {
    if (RS.supa) return true;
    try {
      if (typeof supabase === 'undefined' || !supabase.createClient) {
        console.warn('[Rasumi] Supabase SDK not loaded.');
        return false;
      }
      RS.supa = supabase.createClient(RASUMI_SUPABASE_URL, RASUMI_SUPABASE_ANON_KEY);
      console.log('[Rasumi] Supabase client ready.');

      // Pre-fetch app_settings for zero-latency tab loading
      RS.appSettingsCache = null;
      RS.supa.from('app_settings').select('*').order('id', { ascending: true }).limit(1).then(function (res) {
        if (!res.error && res.data) {
          RS.appSettingsCache = res.data[0] || {};
        }
      });

      // Background prefetch all app log tabs 2s after page load.
      // Results stored in window._rsLogCache so every tab opens instantly (no spinner).
      setTimeout(function () {
        if (!RS.supa) return;
        ['Renamer HQ', 'FV Branch', 'PDF Splitter', 'PDF Studio', 'Quick Rename', 'Scanify', 'VIBES'].forEach(function (app) {
          _fetchAndCacheAppLogs(app);
        });
      }, 2000);

      return true;
    } catch (e) {
      console.warn('[Rasumi] Supabase init failed:', e.message);
      return false;
    }
  }

  // ── Display Preferences (theme + background) ─────────────────
  var _BG_MAP = {
    'photo': null,   // special — image file
    'dark': "url('../assets/background_2.jpg') center/cover no-repeat",
    'navy': "url('../assets/background_3.jpg') center/cover no-repeat",
    'purple': "url('../assets/background_4.jpg') center/cover no-repeat",
    'forest': "url('../assets/background_5.jpeg') center/cover no-repeat",
    'ember': "url('../assets/background_6.jpg') center/cover no-repeat"
  };

  window.rSetTheme = function (theme) {
    var c = $r('rasumi-container');
    if (c) {
      if (theme === 'light') c.setAttribute('data-theme', 'light');
      else c.removeAttribute('data-theme');
    }
    var darkBtn = $r('r-mode-dark-btn');
    var lightBtn = $r('r-mode-light-btn');
    if (darkBtn) {
      darkBtn.style.background = theme === 'dark' ? 'rgba(217,119,87,0.1)' : 'none';
      darkBtn.style.color = theme === 'dark' ? '#D97757' : '#6b7a8f';
      darkBtn.style.borderColor = theme === 'dark' ? 'rgba(217,119,87,0.35)' : 'rgba(255,255,255,0.1)';
    }
    if (lightBtn) {
      lightBtn.style.background = theme === 'light' ? 'rgba(255,255,255,0.1)' : 'none';
      lightBtn.style.color = theme === 'light' ? '#e2e8f0' : '#6b7a8f';
      lightBtn.style.borderColor = theme === 'light' ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.1)';
    }
    try { localStorage.setItem('rs_theme', theme); } catch (e) { }
    if (RS.supa) {
      RS.supa.from('app_settings').update({ ui_theme: theme }).eq('id', 1)
        .then(function () { }).catch(function () { });
    }
  };

  window.rSetBackground = function (bg) {
    var bgLayer = document.getElementById('r-bg-layer');
    if (!bgLayer) return;
    if (bg === 'photo') {
      bgLayer.style.background = "url('../assets/background.jpg') center/cover no-repeat";
    } else if (bg === 'custom') {
      var customUrl = localStorage.getItem('rs_bg_custom') || sessionStorage.getItem('rs_bg_custom');
      if (customUrl) bgLayer.style.background = 'url(' + customUrl + ') center/cover no-repeat';
    } else if (_BG_MAP[bg]) {
      bgLayer.style.background = _BG_MAP[bg];
    }
    var opts = document.querySelectorAll('.r-bg-opt');
    for (var i = 0; i < opts.length; i++) {
      opts[i].style.border = opts[i].getAttribute('data-bg') === bg
        ? '2px solid rgba(217,119,87,0.5)' : '2px solid transparent';
    }
    try { localStorage.setItem('rs_bg', bg); } catch (e) { }
    if (RS.supa && bg !== 'custom') {
      RS.supa.from('app_settings').update({ ui_background: bg }).eq('id', 1)
        .then(function () { }).catch(function () { });
    }
  };

  window.rPickCustomBg = function () {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = function (e) {
      var file = e.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function (ev) {
        // Compress imej guna canvas sebelum simpan ke localStorage
        var img = new Image();
        img.onload = function () {
          var maxW = 1920, maxH = 1080;
          var w = img.width, h = img.height;
          if (w > maxW) { h = Math.round(h * maxW / w); w = maxW; }
          if (h > maxH) { w = Math.round(w * maxH / h); h = maxH; }
          var canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          var url = canvas.toDataURL('image/jpeg', 0.75);
          var bgLayer = document.getElementById('r-bg-layer');
          if (bgLayer) bgLayer.style.background = 'url(' + url + ') center/cover no-repeat';
          try {
            localStorage.setItem('rs_bg', 'custom');
            localStorage.setItem('rs_bg_custom', url);
          } catch (e) {
            // Cuba kualiti lebih rendah jika masih terlalu besar
            try {
              url = canvas.toDataURL('image/jpeg', 0.4);
              localStorage.setItem('rs_bg_custom', url);
              if (bgLayer) bgLayer.style.background = 'url(' + url + ') center/cover no-repeat';
            } catch (e2) { }
          }
          var opts = document.querySelectorAll('.r-bg-opt');
          for (var i = 0; i < opts.length; i++) {
            opts[i].style.border = opts[i].getAttribute('data-bg') === 'custom'
              ? '2px solid rgba(217,119,87,0.5)' : '2px solid transparent';
          }
          var customEl = document.querySelector('.r-bg-opt[data-bg="custom"]');
          if (customEl) customEl.style.backgroundImage = 'url(' + url + ')';
          try { localStorage.setItem('rs_bg', 'custom'); } catch (e) { }
          // Sync ke Supabase — semua PC/mobile akan guna wallpaper yang sama
          if (RS.supa) {
            RS.supa.from('app_settings')
              .update({ ui_background: 'custom', ui_custom_bg: url })
              .eq('id', 1)
              .then(function () { }).catch(function () { });
          }
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    };
    inp.click();
  };

  window.rToggleDisplayPanel = function (ev) {
    if (ev) ev.stopPropagation();
    var nd = document.getElementById('notif-dropdown');
    var pd = document.getElementById('r-nav-dropdown');
    if (nd) nd.classList.add('hidden');
    if (pd) pd.classList.add('hidden');
    var p = document.getElementById('r-display-panel');
    if (!p) return;
    p.classList.toggle('hidden');
  };

  function _restoreDisplayPrefs() {
    try {
      var theme = localStorage.getItem('rs_theme') || 'dark';
      var bg = localStorage.getItem('rs_bg') || 'photo';
      window.rSetTheme(theme);
      if (bg === 'custom') {
        var customUrl = localStorage.getItem('rs_bg_custom') || sessionStorage.getItem('rs_bg_custom');
        if (customUrl) {
          var bl = document.getElementById('r-bg-layer');
          if (bl) bl.style.background = 'url(' + customUrl + ') center/cover no-repeat';
        }
        // Kalau tiada dalam localStorage: biar dark bg (#0a0f1a) kekal
        // _loadDisplayPrefsFromSupabase akan apply custom bg selepas 300ms
      } else if (bg !== 'photo' || localStorage.getItem('rs_bg') === 'photo') {
        window.rSetBackground(bg);
      }
      // Kalau rs_bg = null/default = 'photo' tapi tiada key dalam localStorage,
      // biar dark bg — elak flash photo.jpg sebelum Supabase load
    } catch (e) { }
  }

  function _loadDisplayPrefsFromSupabase() {
    if (!RS.supa) return;
    RS.supa.from('app_settings')
      .select('ui_theme,ui_background,ui_custom_bg')
      .eq('id', 1)
      .single()
      .then(function (res) {
        if (res.error || !res.data) return;
        var d = res.data;
        // Apply tema
        if (d.ui_theme) {
          window.rSetTheme(d.ui_theme);
          try { localStorage.setItem('rs_theme', d.ui_theme); } catch (e) { }
        }
        // Apply wallpaper
        if (d.ui_background === 'custom' && d.ui_custom_bg) {
          // Hanya apply ke screen kalau tiada cache — elak "resize" bila full quality load
          var _hasBgCache = localStorage.getItem('rs_bg_custom') || sessionStorage.getItem('rs_bg_custom');
          if (!_hasBgCache) {
            var bgLayer = document.getElementById('r-bg-layer');
            if (bgLayer) bgLayer.style.background = 'url(' + d.ui_custom_bg + ') center/cover no-repeat';
          }
          // Cache full quality ke sessionStorage (quota berasingan dari localStorage)
          localStorage.setItem('rs_bg', 'custom');
          try {
            // Cuba simpan terus tanpa compress — full quality
            sessionStorage.setItem('rs_bg_custom', d.ui_custom_bg);
          } catch (e) {
            // sessionStorage penuh — compress sekali sahaja ke 1920x1080 @ 0.85
            (function (srcUrl) {
              var img = new Image();
              img.onload = function () {
                var maxW = 1920, maxH = 1080;
                var w = img.width, h = img.height;
                if (w > maxW) { h = Math.round(h * maxW / w); w = maxW; }
                if (h > maxH) { w = Math.round(w * maxH / h); h = maxH; }
                var cv = document.createElement('canvas');
                cv.width = w; cv.height = h;
                cv.getContext('2d').drawImage(img, 0, 0, w, h);
                try { sessionStorage.setItem('rs_bg_custom', cv.toDataURL('image/jpeg', 0.85)); } catch (e2) { }
              };
              img.src = srcUrl;
            })(d.ui_custom_bg);
          }
          try { localStorage.setItem('rs_bg_custom', d.ui_custom_bg); } catch (e) { }
          // Update custom thumbnail dalam panel
          var customEl = document.querySelector('.r-bg-opt[data-bg="custom"]');
          if (customEl) customEl.style.backgroundImage = 'url(' + d.ui_custom_bg + ')';
          var opts = document.querySelectorAll('.r-bg-opt');
          for (var i = 0; i < opts.length; i++) {
            opts[i].style.border = opts[i].getAttribute('data-bg') === 'custom'
              ? '2px solid rgba(217,119,87,0.5)' : '2px solid transparent';
          }
        } else if (d.ui_background && d.ui_background !== 'custom') {
          window.rSetBackground(d.ui_background);
          try {
            localStorage.setItem('rs_bg', d.ui_background);
            localStorage.removeItem('rs_bg_custom'); // Bersih custom jika dah tukar ke lain
          } catch (e) { }
        }
      }).catch(function () { });
  }

  // ── Container HTML ─────────────────────────────────────────
  function injectHTML() {
    if ($r('rasumi-container')) return;
    var el = document.createElement('div');
    el.id = 'rasumi-container';
    el.className = 'hidden';
    // Baca dari localStorage SYNCHRONOUSLY — wallpaper instant tanpa flash
    var _initBgStyle = (function () {
      try {
        var _sb = localStorage.getItem('rs_bg');
        // Check localStorage dulu, kemudian sessionStorage (quota berasingan)
        var _sc = localStorage.getItem('rs_bg_custom') || sessionStorage.getItem('rs_bg_custom');
        if (_sb === 'custom' && _sc) return 'url(' + _sc + ') center/cover no-repeat';
        if (_sb && _sb !== 'custom' && _sb !== 'photo' && _BG_MAP[_sb]) return _BG_MAP[_sb];
        if (_sb === 'photo') return "url('../assets/background.jpg') center/cover no-repeat";
      } catch (e) { }
      return '#0a0f1a';
    })();
    var _HINV_INP = 'padding:9px 12px;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;outline:none;font-size:12px;font-family:inherit;';
    var _HINV_SEL = 'padding:9px 10px;background:#1f2937;border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;font-size:11px;font-family:inherit;cursor:pointer;';
    el.innerHTML = [
      // ── BACKGROUND LAYER (controlled via JS for dynamic bg switching) ──
      '<div id="r-bg-layer" style="position:absolute;inset:0;z-index:0;pointer-events:none;background:' + _initBgStyle + ';transition:background 0.4s ease"></div>',

      // ── TOP NAVIGATION (Identical to VIMS) ──
      '<nav class="top-nav" style="z-index: 9999;">',
      '  <div class="nav-brand">',
      '    <div class="brand-text">',
      '      <h1 class="r-wordmark" aria-label="Rasumi Apps"><img src="assets/rasumi_wordmark.png?v=1" alt="Rasumi"><b>apps</b></h1>',
      '      <span>ADMIN CONSOLE</span>',
      '    </div>',
      '    <div class="nav-status-chips">',
      '      <span id="r-chip-on" class="chip success">0 ONLINE</span>',
      '      <span id="r-chip-st" class="chip neutral" style="display:none">0 STALE</span>',
      '      <span id="r-chip-off" class="chip error">0 OFFLINE</span>',
      '    </div>',
      '  </div>',
      '  <div class="nav-search">',
      '    <i class="fa-solid fa-magnifying-glass"></i>',
      '    <input type="text" id="r-tb-search-inp" placeholder="Search devices…" oninput="rGlobalSearch(this.value)">',
      '    <span class="hotkey">Ctrl + K</span>',
      '  </div>',
      '  <div class="nav-actions">',
      '    <button class="icon-btn notif-btn" onclick="var p=document.getElementById(\'r-nav-dropdown\'); if(p) p.classList.add(\'hidden\'); var dp=document.getElementById(\'r-display-panel\'); if(dp) dp.classList.add(\'hidden\'); document.getElementById(\'notif-dropdown\').classList.toggle(\'hidden\'); window._rBellClick(); event.stopPropagation();"><i class="fa-regular fa-bell"></i><span id="r-nb-alerts" class="badge hidden">0</span></button>',
      '    <button class="icon-btn"><i class="fa-regular fa-circle-question"></i></button>',
      '    <button class="icon-btn" id="r-gear-btn" onclick="window.rToggleDisplayPanel(event)"><i class="fa-solid fa-gear"></i></button>',
      '    <div class="user-profile" id="r-profile-trigger" style="cursor:pointer" onclick="var n=document.getElementById(\'notif-dropdown\'); if(n) n.classList.add(\'hidden\'); var dp=document.getElementById(\'r-display-panel\'); if(dp) dp.classList.add(\'hidden\'); document.getElementById(\'r-nav-dropdown\').classList.toggle(\'hidden\'); event.stopPropagation();">',
      '      <img src="https://ui-avatars.com/api/?name=Super+Admin&background=8b5cf6&color=fff" alt="User">',
      '      <div class="user-info">',
      '        <span class="name">SUPER ADMIN</span>',
      '        <span class="role">Super Admin</span>',
      '      </div>',
      '    </div>',
      '    <div id="r-nav-dropdown" class="nav-dropdown hidden" style="top:60px; right:20px; position:absolute; z-index:9999;">',
      '      <div class="dropdown-item" onclick="window.location.href=\'../\'"><img class="r-menu-ic" src="assets/menu/main_menu.webp?v=1" alt=""> MAIN MENU</div>',
      '      <div class="dropdown-sep"></div>',
      '      <div class="dropdown-item" onclick="window.location.href=\'./\'"><img class="r-menu-ic" src="assets/menu/rasumi_apps.webp?v=2" alt=""> RASUMI APPS</div>',
      '      <div class="dropdown-item" onclick="window.location.href=\'../sales report/\'"><img class="r-menu-ic" src="assets/menu/sales_report.webp?v=1" alt=""> SALES REPORT</div>',
      '      <div class="dropdown-item" onclick="window.location.href=\'../camscanner/camscanner_admin/\'"><img class="r-menu-ic" src="assets/menu/camscanner.webp?v=2" alt=""> CAMSCANNER ADMIN</div>',
      // Rasumi Sentinel: separate service with its own login - opened in a new tab,
      // never proxied through this console (no Sentinel credentials in this JS).
      '      <div class="dropdown-item" onclick="window.open(\'https://sentinel.rasumigroup.my/admin\',\'_blank\',\'noopener\')"><img class="r-menu-ic" src="assets/menu/sentinel.webp?v=1" alt=""> RASUMI SENTINEL</div>',
      // Pixel AI Office: SSO via a one-time code (60 s, single use) - no second login.
      '      <div class="dropdown-item" onclick="window.rOpenAgentOffice()"><img class="r-menu-ic" src="assets/menu/agent_office.webp?v=1" alt=""> AGENT OFFICE</div>',
      '      <div class="dropdown-sep"></div>',
      '      <div class="dropdown-item" id="r-menu-profile" onclick="window.rOpenProfile()"><img class="r-menu-ic" src="assets/menu/update_profile.webp?v=1" alt=""> UPDATE PROFILE</div>',
      '      <div class="dropdown-item" id="r-menu-settings" style="display:none" onclick="window.rOpenSettings()"><img class="r-menu-ic" src="assets/menu/settings.webp?v=1" alt=""> SETTINGS</div>',
      '      <div class="dropdown-item" style="color: #ff008c" onclick="window.rLogout()"><img class="r-menu-ic" src="assets/menu/log_out.webp?v=1" alt=""> LOG OUT</div>',
      '    </div>',
      '    <!-- NOTIFICATION DROPDOWN -->',
      '    <div id="notif-dropdown" class="nav-dropdown hidden" style="top: 46px; right: 100px; min-width: 300px; padding-bottom: 5px; position:absolute; z-index:9999;">',
      '        <div style="padding:8px 12px;border-bottom:1px solid var(--glass-border-hi);display:flex;align-items:center;justify-content:space-between">',
      '          <span style="font-size:10px;color:var(--text-muted);font-weight:600;letter-spacing:0.5px">RECENT ALERTS</span>',
      '          <div style="display:flex;gap:4px">',
      '            <button class="no-ib no-ib-dd" onclick="event.stopPropagation();window._rAlReadAll()" data-tip="Mark all as read" aria-label="Mark all as read"><img class="nh-ic" src="assets/icons/ui2/read_all.webp" alt="" draggable="false"></button>',
      '            <button class="no-ib no-ib-dd" onclick="event.stopPropagation();window._rClearSysAlerts()" data-tip="Clear this list (errors stay open in Alerts)" aria-label="Clear this list"><img class="nh-ic" src="assets/icons/ui2/revoke.webp" alt="" draggable="false"></button>',
      '          </div>',
      '        </div>',
      '        <div id="notif-dropdown-list" style="min-height:155px;max-height:min(420px,60vh);overflow-y:auto;font-size:11px;">No new alerts</div>',
      '        <div class="dropdown-sep"></div>',
      '        <div class="dropdown-item" onclick="rNav(\'r-alerts\')" style="justify-content:center;color:var(--cyan);font-size:10px;padding:5px 15px"><i class="fa-solid fa-arrow-right"></i> View All Alerts</div>',
      '    </div>',
      '  </div>',
      '</nav>',

      // ── HORIZONTAL NAV ── centered pill strip. Each item carries both a
      // short label (.r-hn-short, always there) and the full name
      // (.r-hn-full) — CSS shows only the short one normally and swaps to
      // the full name once .active is applied by rNav(), so the tab the
      // admin is actually on reads clearly while the rest stay compact.
      '<nav class="r-h-nav r-h-nav-compact">',
      '  <div class="r-hn-item" id="rni-r-dashboard" onclick="rNav(\'r-dashboard\')"><i class="fa-solid fa-gauge-high"></i><span class="r-hn-short">Dash</span><span class="r-hn-full">Dashboard</span></div>',
      '  <div class="r-hn-item" id="rni-r-devices"   onclick="rNav(\'r-devices\')"><i class="fa-solid fa-server"></i><span class="r-hn-short">Devices</span><span class="r-hn-full">Device Fleet</span></div>',
      '  <div class="r-hn-sep"></div>',
      '  <div class="r-hn-item" id="rni-r-renamer"    onclick="rNav(\'r-renamer\')"><i class="fa-solid fa-file-signature"></i><span class="r-hn-short">Renamer</span><span class="r-hn-full">Renamer HQ</span> <span class="r-nb warn" id="r-nb-renamer" style="display:none"></span></div>',
      '  <div class="r-hn-item" id="rni-r-renamer-fv" onclick="rNav(\'r-renamer-fv\')"><i class="fa-solid fa-file-invoice"></i><span class="r-hn-short">Ren. FV</span><span class="r-hn-full">Renamer FV</span></div>',
      '  <div class="r-hn-item" id="rni-r-splitter"   onclick="rNav(\'r-splitter\')"><i class="fa-solid fa-scissors"></i><span class="r-hn-short">Splitter</span><span class="r-hn-full">PDF Splitter</span></div>',
      '  <div class="r-hn-item" id="rni-r-studio"     onclick="rNav(\'r-studio\')"><i class="fa-solid fa-file-pdf"></i><span class="r-hn-short">Studio</span><span class="r-hn-full">PDF Studio</span></div>',
      '  <div class="r-hn-item" id="rni-r-quick"      onclick="rNav(\'r-quick\')"><i class="fa-solid fa-bolt"></i><span class="r-hn-short">Q.Rename</span><span class="r-hn-full">Quick Rename</span></div>',
      '  <div class="r-hn-item" id="rni-r-scanify"    onclick="rNav(\'r-scanify\')"><i class="fa-solid fa-camera"></i><span class="r-hn-short">Scanify</span><span class="r-hn-full">Scanify</span></div>',
      '  <div class="r-hn-item" id="rni-r-vibes"      onclick="rNav(\'r-vibes\')"><i class="fa-solid fa-file-arrow-up"></i><span class="r-hn-short">VIBES</span><span class="r-hn-full">VIBES Agent</span> <span class="r-nb err" id="r-nb-vibes" style="display:none"></span></div>',
      '  <div class="r-hn-item" id="rni-r-vims"       onclick="rNav(\'r-vims\')"><i class="fa-solid fa-magnifying-glass-chart"></i><span class="r-hn-short">VIMS</span><span class="r-hn-full">VIMS Agent</span> <span class="r-nb warn" id="r-nb-vims" style="display:none"></span></div>',
      '  <div class="r-hn-item" id="rni-r-etender" onclick="rNav(\'r-etender\')"><i class="fa-solid fa-gavel"></i><span class="r-hn-short">e-Tender</span><span class="r-hn-full">e-Tender</span></div>',
      '  <div class="r-hn-item" id="rni-r-po-auto-email" onclick="rNav(\'r-po-auto-email\')"><i class="fa-solid fa-envelope-circle-check"></i><span class="r-hn-short">PO Mail</span><span class="r-hn-full">PO Auto Email</span></div>',
      '  <div class="r-hn-sep"></div>',
      '  <div class="r-hn-item" id="rni-r-logs"      onclick="rNav(\'r-logs\')"><i class="fa-solid fa-scroll"></i><span class="r-hn-short">Logs</span><span class="r-hn-full">Log Explorer</span></div>',
      '  <div class="r-hn-item" id="rni-r-commands"  onclick="rNav(\'r-commands\')"><i class="fa-solid fa-terminal"></i><span class="r-hn-short">Commands</span><span class="r-hn-full">Commands</span></div>',
      '  <div class="r-hn-item" id="rni-r-alerts"    onclick="rNav(\'r-alerts\')"><i class="fa-solid fa-triangle-exclamation"></i><span class="r-hn-short">Alerts</span><span class="r-hn-full">Alerts</span> <span class="r-nb err" id="r-nb-alerts" style="display:none"></span></div>',
      '  <div class="r-hn-item" id="rni-r-release"   onclick="rNav(\'r-release\')"><i class="fa-solid fa-rocket"></i><span class="r-hn-short">Release</span><span class="r-hn-full">Release Mgmt</span></div>',
      // (Rasumi Sentinel link moved from this tab bar into the profile dropdown menu.)
      '</nav>',

      // ── BODY (nodes-panel + main) ──
      '<div class="r-body-wrap">',
      '  <div class="r-nodes-panel">',
      '    <div class="r-np-title">',
      '      <i class="fa-solid fa-satellite-dish"></i> ATTACHED NODES',
      '      <span class="r-np-count" id="r-np-count">0</span>',
      '    </div>',
      '    <div class="r-np-scroll"><div class="r-node-list" id="r-side-node-list">',
      '      <div class="r-empty" style="padding:20px 10px;font-size:11px"><i class="fa-solid fa-satellite-dish"></i><br>No devices</div>',
      '    </div></div>',
      '    <div class="r-np-foot"><div class="r-fb-status" id="r-fb-status"></div></div>',
      '  </div>',
      '  <div class="r-main-wrap">',
      '    <div class="r-view-area" id="r-view-area">',
      '      <div class="r-loading"><span class="r-spin"></span> Connecting to rasumi-apps…</div>',
      '    </div>',
      '  </div>',
      '</div>',

      // ── CUSTOM PROMPT DIALOG ──
      '<div id="r-prompt-overlay" style="display:none;position:fixed;inset:0;z-index:20000;background:rgba(0,0,0,0.75);backdrop-filter:blur(6px);align-items:center;justify-content:center;">',
      '  <div id="r-prompt-box" style="background:rgba(8,12,19,0.98);border:1px solid rgba(217,119,87,0.25);border-radius:12px;width:420px;max-width:94vw;box-shadow:0 0 40px rgba(217,119,87,0.08),0 24px 60px rgba(0,0,0,0.7);font-family:var(--rc-font);">',
      '    <div style="padding:14px 18px 12px;border-bottom:1px solid rgba(255,255,255,0.06);display:flex;align-items:center;gap:10px;">',
      '      <span id="r-prompt-icon" style="color:var(--rc-cyan,#D97757);font-size:14px"></span>',
      '      <span id="r-prompt-title" style="font-size:13px;font-weight:700;color:var(--rc-text,#e2e8f0);letter-spacing:0.05em;flex:1"></span>',
      '      <button onclick="window._rPromptCancel()" style="background:none;border:none;color:rgba(255,255,255,0.3);cursor:pointer;font-size:15px;padding:2px 4px;line-height:1;transition:color 0.12s" onmouseover="this.style.color=\'#ef4444\'" onmouseout="this.style.color=\'rgba(255,255,255,0.3)\'"><i class="fa-solid fa-xmark"></i></button>',
      '    </div>',
      '    <div style="padding:16px 18px 14px;">',
      '      <label id="r-prompt-label" style="display:block;font-size:11px;color:rgba(255,255,255,0.45);letter-spacing:0.06em;text-transform:uppercase;margin-bottom:8px"></label>',
      '      <input id="r-prompt-input" type="text" autocomplete="off" style="width:100%;box-sizing:border-box;background:rgba(255,255,255,0.04);border:1px solid rgba(217,119,87,0.18);border-radius:6px;color:#e2e8f0;padding:9px 12px;font-size:13px;font-family:var(--rc-font);outline:none;transition:border-color 0.15s,box-shadow 0.15s" onfocus="this.style.borderColor=\'rgba(217,119,87,0.5)\';this.style.boxShadow=\'0 0 0 3px rgba(217,119,87,0.08)\'" onblur="this.style.borderColor=\'rgba(217,119,87,0.18)\';this.style.boxShadow=\'none\'" onkeydown="if(event.key===\'Enter\')window._rPromptConfirm();if(event.key===\'Escape\')window._rPromptCancel()" placeholder="" />',
      '    </div>',
      '    <div style="padding:10px 18px 16px;display:flex;gap:8px;justify-content:flex-end;">',
      '      <button onclick="window._rPromptCancel()" style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);color:rgba(255,255,255,0.5);border-radius:6px;padding:7px 18px;font-size:12px;font-family:var(--rc-font);cursor:pointer;transition:background 0.12s" onmouseover="this.style.background=\'rgba(255,255,255,0.08)\'" onmouseout="this.style.background=\'rgba(255,255,255,0.04)\'">Cancel</button>',
      '      <button id="r-prompt-confirm-btn" onclick="window._rPromptConfirm()" style="background:rgba(217,119,87,0.1);border:1px solid rgba(217,119,87,0.35);color:var(--rc-cyan,#D97757);border-radius:6px;padding:7px 20px;font-size:12px;font-weight:700;font-family:var(--rc-font);cursor:pointer;letter-spacing:0.04em;transition:background 0.12s,box-shadow 0.12s" onmouseover="this.style.background=\'rgba(217,119,87,0.2)\';this.style.boxShadow=\'0 0 12px rgba(217,119,87,0.15)\'" onmouseout="this.style.background=\'rgba(217,119,87,0.1)\';this.style.boxShadow=\'none\'">Confirm</button>',
      '    </div>',
      '  </div>',
      '</div>',

      // ── MODAL ──
      '<div class="r-modal-overlay hidden" id="r-modal-overlay" onclick="rModalClose(event)">',
      '  <div class="r-modal-box" id="r-modal-box">',
      '    <div class="r-modal-hdr">',
      '      <span id="r-modal-title">Detail</span>',
      '      <button onclick="rModalClose()" class="r-modal-x"><i class="fa-solid fa-xmark"></i></button>',
      '    </div>',
      '    <div id="r-modal-body" class="r-modal-body"></div>',
      '    <div id="r-modal-footer" class="r-modal-footer"></div>',
      '  </div>',
      '</div>',

      '    <!-- PROFILE MODAL -->',
      '    <div id="r-profile-modal" class="hidden" style="position:fixed; top:0; left:0; right:0; bottom:0; background:rgba(0,0,0,0.8); z-index:10000; display:flex; align-items:center; justify-content:center;">',
      '        <div style="background:var(--rc-bg, #111827); border:1px solid var(--rc-border, #374151); border-radius:8px; width:400px; padding:20px; box-shadow:0 10px 30px rgba(0,0,0,0.5); max-height:90vh; overflow-y:auto;">',
      '            <div style="display:flex; justify-content:space-between; margin-bottom:20px; border-bottom:1px solid var(--rc-border, #374151); padding-bottom:10px;">',
      '                <h3 style="margin:0; font-size:14px; color:var(--rc-cyan, #D97757);"><i class="fa-solid fa-user-shield"></i> PROFILE COMMAND</h3>',
      '                <button id="btn-close-r-profile" style="background:none; border:none; color:var(--rc-text-dim, #9ca3af); cursor:pointer;"><i class="fa-solid fa-xmark"></i></button>',
      '            </div>',
      '            <div style="text-align:center;position:relative;">',
      '                <button onclick="rToggleProfileEdit()" title="Edit profile" style="position:absolute;top:0;right:0;background:none;border:none;color:var(--rc-text-dim,#9ca3af);cursor:pointer;font-size:13px;padding:3px 5px;line-height:1;transition:color 0.15s;" onmouseover="this.style.color=\'#D97757\'" onmouseout="this.style.color=\'var(--rc-text-dim,#9ca3af)\'"><i class="fa-solid fa-pen-to-square"></i></button>',
      '                <input type="file" id="r-profile-upload" class="hidden" accept="image/*">',
      '                <div style="position:relative;display:inline-block;margin-bottom:14px;">',
      '                    <img id="r-profile-img-display" src="https://ui-avatars.com/api/?name=SA&background=0d1117&color=06b6d4" style="width:88px;height:88px;border-radius:50%;cursor:pointer;border:2px solid var(--rc-cyan,#D97757);display:block;object-fit:cover;" title="Click to change photo">',
      '                    <div id="r-avatar-spinner" style="display:none;position:absolute;inset:0;background:rgba(0,0,0,0.6);border-radius:50%;align-items:center;justify-content:center;font-size:18px;color:#fff"><i class="fa-solid fa-circle-notch fa-spin"></i></div>',
      '                </div>',
      '                <div id="r-p-displayname" style="font-weight:bold;color:var(--rc-text,#fff);letter-spacing:1px;font-size:13px;">—</div>',
      '                <div id="r-p-email" style="font-size:11px;color:var(--rc-text-dim,#9ca3af);margin-top:3px;">—</div>',
      '                <div id="r-p-role-badge" style="display:inline-block;margin-top:6px;font-size:9px;font-weight:700;letter-spacing:1.5px;padding:2px 8px;border-radius:10px;background:rgba(217,119,87,0.1);color:var(--rc-cyan,#D97757);border:1px solid rgba(217,119,87,0.25);">—</div>',
      '                <div id="r-p-edit-panel" style="display:none;text-align:left;margin-top:14px;padding:12px 14px;background:rgba(255,255,255,0.03);border:1px solid var(--rc-border,#374151);border-radius:6px;">',
      '                    <div style="font-size:10px;color:var(--rc-text-dim,#9ca3af);letter-spacing:1px;margin-bottom:6px;">NICKNAME</div>',
      '                    <input type="text" id="r-p-nickname" placeholder="Display name (e.g. Kakar0th)" style="width:100%;box-sizing:border-box;padding:9px 12px;margin-bottom:10px;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;outline:none;font-family:inherit;font-size:12px;">',
      '                    <div style="font-size:10px;color:var(--rc-text-dim,#9ca3af);letter-spacing:1px;margin-bottom:6px;">EMAIL</div>',
      '                    <input type="email" id="r-p-edit-email" placeholder="New email address" style="width:100%;box-sizing:border-box;padding:9px 12px;margin-bottom:10px;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;outline:none;font-family:inherit;font-size:12px;">',
      '                    <div id="r-p-email-note" style="font-size:10px;color:var(--rc-text-dim,#9ca3af);margin-bottom:10px;display:none;">Supabase will send a verification to the new email. Login email updates after confirmation.</div>',
      '                    <button onclick="rSaveProfile()" style="width:100%;padding:9px;background:rgba(217,119,87,0.12);border:1px solid rgba(217,119,87,0.35);color:var(--rc-cyan,#D97757);border-radius:4px;cursor:pointer;font-size:11px;font-weight:700;font-family:inherit;">Save Changes</button>',
      '                </div>',
      '                <div style="text-align:left;margin-top:14px;border-top:1px solid var(--rc-border,#374151);padding-top:16px;">',
      '                    <div style="font-size:10px;color:var(--rc-text-dim,#9ca3af);letter-spacing:1px;margin-bottom:8px;">CHANGE PASSWORD</div>',
      '                    <input type="password" id="r-p-curr-pass" placeholder="Current password" style="width:100%;box-sizing:border-box;padding:10px 12px;margin-bottom:8px;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;outline:none;font-family:inherit;">',
      '                    <input type="password" id="r-p-new-pass" placeholder="New password (min 6 chars)" style="width:100%;box-sizing:border-box;padding:10px 12px;margin-bottom:8px;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;outline:none;font-family:inherit;">',
      '                    <input type="password" id="r-p-confirm-pass" placeholder="Confirm new password" style="width:100%;box-sizing:border-box;padding:10px 12px;margin-bottom:12px;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;outline:none;font-family:inherit;">',
      '                    <button id="btn-update-r-profile" style="width:100%;padding:12px;background:var(--rc-cyan,#D97757);color:#000;font-weight:bold;border:none;border-radius:4px;cursor:pointer;letter-spacing:1px;font-family:inherit;">CHANGE PASSWORD</button>',
      '                    <div id="r-p-pass-status" style="font-size:10px;margin-top:8px;text-align:center;min-height:14px;"></div>',
      '                </div>',
      '                <!-- 2FA SECTION -->',
      '                <div style="text-align:left;margin-top:14px;border-top:1px solid var(--rc-border,#374151);padding-top:16px;">',
      '                    <div style="font-size:10px;color:var(--rc-text-dim,#9ca3af);letter-spacing:1px;margin-bottom:8px;">TWO-FACTOR AUTHENTICATION</div>',
      '                    <div id="r-2fa-status" style="font-size:11px;color:#9ca3af;margin-bottom:10px;"><i class="fa-solid fa-circle-notch fa-spin"></i> Checking…</div>',
      '                    <button id="btn-r-setup-2fa" onclick="rSetup2FA()" style="display:none;width:100%;padding:10px;background:rgba(217,119,87,0.1);border:1px solid rgba(217,119,87,0.35);color:var(--rc-cyan,#D97757);border-radius:4px;cursor:pointer;font-size:11px;font-weight:700;font-family:inherit;letter-spacing:0.5px;">ENABLE 2FA (TOTP)</button>',
      '                    <button id="btn-r-remove-2fa" onclick="rRemove2FA()" style="display:none;width:100%;padding:10px;background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.3);color:#ef4444;border-radius:4px;cursor:pointer;font-size:11px;font-weight:700;font-family:inherit;letter-spacing:0.5px;">DISABLE 2FA</button>',
      '                    <div id="r-2fa-enroll" style="display:none;margin-top:14px;text-align:center;">',
      '                        <div style="font-size:10px;color:#9ca3af;margin-bottom:10px;line-height:1.5;">Scan with <strong style="color:#fff">Google Authenticator</strong> or <strong style="color:#fff">Authy</strong>, then enter the 6-digit code below to confirm.</div>',
      '                        <img id="r-2fa-qr" src="" style="width:156px;height:156px;background:#fff;padding:8px;border-radius:6px;margin-bottom:10px;display:block;margin-left:auto;margin-right:auto;">',
      '                        <div style="font-size:9px;color:#6b7280;margin-bottom:6px;letter-spacing:0.5px;">OR ENTER KEY MANUALLY:</div>',
      '                        <code id="r-2fa-secret" style="font-size:11px;color:var(--rc-cyan,#D97757);background:rgba(0,0,0,0.35);padding:6px 10px;border-radius:3px;word-break:break-all;display:block;margin-bottom:14px;text-align:left;"></code>',
      '                        <input type="text" id="r-2fa-verify-code" placeholder="Enter 6-digit code" maxlength="6" inputmode="numeric"',
      '                          style="width:100%;box-sizing:border-box;padding:11px 12px;margin-bottom:8px;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;outline:none;font-family:inherit;font-size:16px;text-align:center;letter-spacing:6px;">',
      '                        <button onclick="rVerify2FA()" style="width:100%;padding:10px;background:rgba(217,119,87,0.12);border:1px solid rgba(217,119,87,0.35);color:var(--rc-cyan,#D97757);border-radius:4px;cursor:pointer;font-size:11px;font-weight:700;font-family:inherit;margin-bottom:6px;">CONFIRM &amp; ACTIVATE</button>',
      '                        <button onclick="rCancel2FA()" style="width:100%;padding:8px;background:none;border:1px solid var(--rc-border,#374151);color:#6b7280;border-radius:4px;cursor:pointer;font-size:10px;font-family:inherit;">Cancel</button>',
      '                    </div>',
      '                </div>',
      '            </div>',
      '        </div>',
      '    </div>',

      '    <!-- SETTINGS GATEWAY MODAL -->',
      '    <div id="r-settings-modal" class="hidden" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.82);z-index:10001;display:flex;align-items:center;justify-content:center;">',
      '      <div style="background:var(--rc-bg,#111827);border:1px solid var(--rc-border,#374151);border-radius:8px;width:420px;max-width:95vw;box-shadow:0 10px 30px rgba(0,0,0,0.6);">',
      '        <div style="display:flex;justify-content:space-between;align-items:center;padding:16px 20px;border-bottom:1px solid var(--rc-border,#374151);">',
      '          <h3 style="margin:0;font-size:13px;color:var(--rc-cyan,#D97757);letter-spacing:1px;"><i class="fa-solid fa-sliders"></i> SETTINGS</h3>',
      '          <button id="btn-close-settings" style="background:none;border:none;color:var(--rc-text-dim,#9ca3af);cursor:pointer;font-size:16px;"><i class="fa-solid fa-xmark"></i></button>',
      '        </div>',
      '        <div style="padding:16px 20px;display:flex;flex-direction:column;gap:10px;">',
      '          <div onclick="window.rOpenAdminsFromSettings()" style="display:flex;align-items:center;gap:14px;padding:14px 16px;border:1px solid var(--rc-border,#374151);border-radius:6px;cursor:pointer;transition:border-color 0.15s;" onmouseover="this.style.borderColor=\'#D97757\'" onmouseout="this.style.borderColor=\'var(--rc-border,#374151)\'">',
      '            <img src="assets/set_admins.webp?v=1" alt="" style="width:40px;height:40px;object-fit:contain;flex-shrink:0;">',
      '            <div>',
      '              <div style="font-size:12px;color:var(--rc-text,#fff);font-weight:600;letter-spacing:0.5px;">MANAGE ADMINS</div>',
      '              <div style="font-size:10px;color:var(--rc-text-dim,#6b7280);margin-top:2px;">Manage admin console access &amp; permissions</div>',
      '            </div>',
      '            <i class="fa-solid fa-chevron-right" style="margin-left:auto;color:var(--rc-text-dim,#6b7280);font-size:11px;"></i>',
      '          </div>',
      '          <div onclick="window.rOpenAppUsersFromSettings()" style="display:flex;align-items:center;gap:14px;padding:14px 16px;border:1px solid var(--rc-border,#374151);border-radius:6px;cursor:pointer;transition:border-color 0.15s;" onmouseover="this.style.borderColor=\'#D97757\'" onmouseout="this.style.borderColor=\'var(--rc-border,#374151)\'">',
      '            <img src="assets/app_users.webp?v=1" alt="" style="width:40px;height:40px;object-fit:contain;flex-shrink:0;">',
      '            <div>',
      '              <div style="font-size:12px;color:var(--rc-text,#fff);font-weight:600;letter-spacing:0.5px;">APP USERS</div>',
      '              <div style="font-size:10px;color:var(--rc-text-dim,#6b7280);margin-top:2px;">Manage access &amp; allowed apps for each Rasumi user</div>',
      '            </div>',
      '            <i class="fa-solid fa-chevron-right" style="margin-left:auto;color:var(--rc-text-dim,#6b7280);font-size:11px;"></i>',
      '          </div>',
      '          <div onclick="window.rOpenStoreStaffFromSettings()" style="display:flex;align-items:center;gap:14px;padding:14px 16px;border:1px solid var(--rc-border,#374151);border-radius:6px;cursor:pointer;transition:border-color 0.15s;" onmouseover="this.style.borderColor=\'#D97757\'" onmouseout="this.style.borderColor=\'var(--rc-border,#374151)\'">',
      '            <img src="assets/set_store_staff.webp?v=1" alt="" style="width:40px;height:40px;object-fit:contain;flex-shrink:0;">',
      '            <div>',
      '              <div style="font-size:12px;color:var(--rc-text,#fff);font-weight:600;letter-spacing:0.5px;">STORE MANAGEMENT STAFF</div>',
      '              <div style="font-size:10px;color:var(--rc-text-dim,#6b7280);margin-top:2px;">Create, edit &amp; deactivate Store Portal login accounts</div>',
      '            </div>',
      '            <i class="fa-solid fa-chevron-right" style="margin-left:auto;color:var(--rc-text-dim,#6b7280);font-size:11px;"></i>',
      '          </div>',
      '          <div onclick="window.rOpenPortalsFromSettings()" style="display:flex;align-items:center;gap:14px;padding:14px 16px;border:1px solid var(--rc-border,#374151);border-radius:6px;cursor:pointer;transition:border-color 0.15s;" onmouseover="this.style.borderColor=\'#D97757\'" onmouseout="this.style.borderColor=\'var(--rc-border,#374151)\'">',
      '            <img src="assets/set_portals.webp?v=1" alt="" style="width:40px;height:40px;object-fit:contain;flex-shrink:0;">',
      '            <div>',
      '              <div style="font-size:12px;color:var(--rc-text,#fff);font-weight:600;letter-spacing:0.5px;">SUPPLIER PORTALS &amp; DOCUSHARE</div>',
      '              <div style="font-size:10px;color:var(--rc-text-dim,#6b7280);margin-top:2px;">URL, ID &amp; password for Delivery Status scraping and DocuShare</div>',
      '            </div>',
      '            <i class="fa-solid fa-chevron-right" style="margin-left:auto;color:var(--rc-text-dim,#6b7280);font-size:11px;"></i>',
      '          </div>',
      '        </div>',
      '      </div>',
      '    </div>',

      '    <!-- SUPPLIER PORTALS MODAL (supplier_portals — credentials encrypted in Supabase) -->',
      '    <div id="r-portals-modal" class="hidden" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.82);z-index:10001;display:flex;align-items:center;justify-content:center;">',
      '      <div style="background:var(--rc-bg,#111827);border:1px solid var(--rc-border,#374151);border-radius:8px;width:900px;max-width:95vw;max-height:82vh;display:flex;flex-direction:column;box-shadow:0 10px 30px rgba(0,0,0,0.6);">',
      '        <div style="display:flex;justify-content:space-between;align-items:center;padding:16px 20px;border-bottom:1px solid var(--rc-border,#374151);flex-shrink:0;">',
      '          <h3 style="margin:0;font-size:13px;color:var(--rc-cyan,#D97757);letter-spacing:1px;"><i class="fa-solid fa-key"></i> SUPPLIER PORTALS &amp; DOCUSHARE</h3>',
      '          <button id="btn-close-portals" style="background:none;border:none;color:var(--rc-text-dim,#9ca3af);cursor:pointer;font-size:16px;"><i class="fa-solid fa-xmark"></i></button>',
      '        </div>',
      '        <div style="padding:14px 20px;overflow-y:auto;flex:1;">',
      '          <div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div>Set the portal URL, ID and password once — users need no setup. Passwords are encrypted in Supabase and are write-only here (never shown again). Leave the password blank to keep the saved one. Saving a new password clears the cached session.</div></div>',
      '          <div id="r-supplier-portals" style="margin-top:12px"><div class="r-loading"><span class="r-spin"></span> Loading…</div></div>',
      '        </div>',
      '      </div>',
      '    </div>',

      '    <!-- DISPLAY SETTINGS PANEL (superadmin only) -->',
      '    <div id="r-display-panel" class="hidden" style="position:fixed;top:62px;right:116px;z-index:10002;background:rgba(8,12,19,0.97);border:1px solid rgba(217,119,87,0.18);border-radius:10px;padding:18px;width:230px;backdrop-filter:blur(20px);box-shadow:0 8px 32px rgba(0,0,0,0.6);">',
      '      <div style="font-size:10px;color:#6b7a8f;text-transform:uppercase;letter-spacing:0.1em;margin-bottom:14px"><i class="fa-solid fa-display" style="margin-right:5px"></i>Display Settings</div>',
      '      <div style="font-size:11px;color:#9ca3af;margin-bottom:8px">Mode</div>',
      '      <div style="display:flex;gap:8px;margin-bottom:16px">',
      '        <button id="r-mode-dark-btn" onclick="window.rSetTheme(\'dark\')" style="flex:1;padding:7px 0;border-radius:6px;border:1px solid rgba(217,119,87,0.35);background:rgba(217,119,87,0.1);color:#D97757;font-size:11px;cursor:pointer;transition:all 0.15s"><i class="fa-solid fa-moon"></i> Dark</button>',
      '        <button id="r-mode-light-btn" onclick="window.rSetTheme(\'light\')" style="flex:1;padding:7px 0;border-radius:6px;border:1px solid rgba(255,255,255,0.1);background:none;color:#6b7a8f;font-size:11px;cursor:pointer;transition:all 0.15s"><i class="fa-solid fa-sun"></i> Light</button>',
      '      </div>',
      '      <div style="font-size:11px;color:#9ca3af;margin-bottom:8px">Background</div>',
      '      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px">',
      '        <div class="r-bg-opt" data-bg="photo" onclick="window.rSetBackground(\'photo\')" title="Default Photo" style="height:40px;border-radius:6px;border:2px solid rgba(217,119,87,0.5);background:url(\'../assets/background.jpg\') center/cover;cursor:pointer"></div>',
      '        <div class="r-bg-opt" data-bg="dark" onclick="window.rSetBackground(\'dark\')" title="Background 2" style="height:40px;border-radius:6px;border:2px solid transparent;background:url(\'../assets/background_2.jpg\') center/cover;cursor:pointer"></div>',
      '        <div class="r-bg-opt" data-bg="navy" onclick="window.rSetBackground(\'navy\')" title="Background 3" style="height:40px;border-radius:6px;border:2px solid transparent;background:url(\'../assets/background_3.jpg\') center/cover;cursor:pointer"></div>',
      '        <div class="r-bg-opt" data-bg="purple" onclick="window.rSetBackground(\'purple\')" title="Background 4" style="height:40px;border-radius:6px;border:2px solid transparent;background:url(\'../assets/background_4.jpg\') center/cover;cursor:pointer"></div>',
      '        <div class="r-bg-opt" data-bg="forest" onclick="window.rSetBackground(\'forest\')" title="Background 5" style="height:40px;border-radius:6px;border:2px solid transparent;background:url(\'../assets/background_5.jpeg\') center/cover;cursor:pointer"></div>',
      '        <div class="r-bg-opt" data-bg="ember" onclick="window.rSetBackground(\'ember\')" title="Background 6" style="height:40px;border-radius:6px;border:2px solid transparent;background:url(\'../assets/background_6.jpg\') center/cover;cursor:pointer"></div>',
      '        <div class="r-bg-opt" data-bg="custom" onclick="window.rPickCustomBg()" title="Custom Photo" style="height:40px;border-radius:6px;border:2px dashed rgba(255,255,255,0.2);background:rgba(255,255,255,0.04) center/cover no-repeat;cursor:pointer;display:flex;align-items:center;justify-content:center;color:#6b7a8f;font-size:13px;gap:4px"><i class="fa-solid fa-folder-open"></i></div>',
      '      </div>',
      '    </div>',

      '    <!-- MANAGE ADMINS MODAL -->',
      '    <div id="r-admins-modal" class="hidden" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.82);z-index:10001;display:flex;align-items:center;justify-content:center;">',
      '      <div style="background:var(--rc-bg,#111827);border:1px solid var(--rc-border,#374151);border-radius:8px;width:500px;max-height:78vh;display:flex;flex-direction:column;box-shadow:0 10px 30px rgba(0,0,0,0.6);">',
      '        <div style="display:flex;justify-content:space-between;align-items:center;padding:16px 20px;border-bottom:1px solid var(--rc-border,#374151);flex-shrink:0;">',
      '          <h3 style="margin:0;font-size:13px;color:var(--rc-cyan,#D97757);letter-spacing:1px;"><i class="fa-solid fa-users-gear"></i> MANAGE ADMINS</h3>',
      '          <button id="btn-close-admins" style="background:none;border:none;color:var(--rc-text-dim,#9ca3af);cursor:pointer;font-size:16px;"><i class="fa-solid fa-xmark"></i></button>',
      '        </div>',
      '        <div style="padding:16px 20px;border-bottom:1px solid var(--rc-border,#374151);flex-shrink:0;">',
      '          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">',
      '            <div style="font-size:10px;color:var(--rc-text-dim,#9ca3af);letter-spacing:1px;">ADD NEW ADMIN</div>',
      '            <div style="display:flex;gap:8px;">',
      '              <button id="r-admin-cancel-btn" onclick="rAddPanelClose(\'admin\')" style="display:none;padding:7px 14px;background:transparent;color:var(--rc-text-dim,#9ca3af);font-weight:700;border:1px solid var(--rc-border,#374151);border-radius:4px;cursor:pointer;font-size:11px;white-space:nowrap;font-family:inherit;">CANCEL</button>',
      '              <button id="r-admin-add-btn" onclick="rAddPanelClick(\'admin\')" style="padding:7px 16px;background:var(--rc-cyan,#D97757);color:#000;font-weight:700;border:none;border-radius:4px;cursor:pointer;font-size:11px;white-space:nowrap;font-family:inherit;">ADD</button>',
      '            </div>',
      '          </div>',
      '          <div id="r-admin-form" style="display:none;margin-top:10px;">',
      '          <div style="display:flex;gap:8px;margin-bottom:8px;">',
      '            <input id="r-admin-new-email" type="email" placeholder="admin@email.com" style="flex:1;padding:9px 12px;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;outline:none;font-size:12px;font-family:inherit;">',
      '            <input id="r-admin-new-nick" type="text" placeholder="Nickname" style="width:110px;padding:9px 12px;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;outline:none;font-size:12px;font-family:inherit;">',
      '          </div>',
      '          <div style="display:flex;gap:8px;align-items:center;">',
      '            <input id="r-admin-new-pass" type="password" placeholder="Password" style="flex:1;padding:9px 12px;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;outline:none;font-size:12px;font-family:inherit;">',
      '            <select id="r-admin-new-perm" onchange="rUpdatePermIndicator(this)" style="padding:9px 10px;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;outline:none;font-size:11px;font-family:inherit;cursor:pointer;">',
      '              <option value="read">Read</option>',
      '              <option value="write">Read &amp; Write</option>',
      '            </select>',
      '            <span id="r-admin-perm-tick" style="font-size:13px;color:#22c55e;display:inline;flex-shrink:0;">' + _ico('ui/check') + '</span>',
      '          </div>',
      '          </div>',
      '        </div>',
      '        <div id="r-admins-list" style="overflow-y:auto;padding:0 20px;flex:1;"></div>',
      '        <div style="border-top:1px solid var(--rc-border,#374151);padding:10px 20px;flex-shrink:0;max-height:150px;overflow-y:auto;">',
      '          <div style="font-size:10px;color:var(--rc-text-dim,#9ca3af);letter-spacing:1px;margin-bottom:6px;"><i class="fa-solid fa-clock-rotate-left" style="margin-right:4px"></i>RECENT ADMIN ACTIONS</div>',
      '          <div id="r-admin-audit-list" style="font-size:11px;color:var(--rc-text-dim,#9ca3af);">Loading…</div>',
      '        </div>',
      '      </div>',
      '    </div>',

      '    <!-- HOSPITAL USERS MODAL -->',
      '    <div id="r-husers-modal" class="hidden" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.82);z-index:10001;display:flex;align-items:center;justify-content:center;">',
      '      <div class="rh-modal">',
      '        <div class="rh-head">',
      '          <div class="rh-ic" style="width:46px;height:46px"><img src="assets/app_users.webp?v=1" alt="" style="width:46px;height:46px;object-fit:contain;display:block"></div>',
      '          <div class="rh-ttl"><h3>App Users</h3><p>Manage users, invitations and application access.</p></div>',
      '          <div class="rh-search"><i class="fa-solid fa-magnifying-glass"></i><input id="r-hu-search" type="text" placeholder="Search user ID, name, e-mail or device" autocomplete="off" oninput="rHuFilter()"><button type="button" class="rh-search-x" id="r-hu-search-x" title="Clear" onclick="rHuClearSearch()" style="display:none;"><i class="fa-solid fa-xmark"></i></button></div>',
      '          <div class="rh-head-btns">',
      '            <button id="r-huser-cancel-btn" class="rh-btn ghost" onclick="rHuserFormClose()" style="display:none;">Cancel</button>',
      '            <button id="r-huser-invite-btn" class="rh-btn ghost" onclick="rHuserInviteClick()"><i class="fa-solid fa-envelope"></i> Invite User</button>',
      '            <button id="r-huser-add-btn" class="rh-btn primary" onclick="rHuserAddClick()"><i class="fa-solid fa-plus"></i> Add User</button>',
      '            <button id="btn-close-husers" class="rh-x" title="Close"><i class="fa-solid fa-xmark"></i></button>',
      '          </div>',
      '        </div>',
      '        <div id="r-huser-form" class="rh-form" style="display:none;">',
      '          <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">',
      '            <input id="r-huser-new-username" type="text" placeholder="Username / User ID" class="rh-in" style="flex:1 1 180px;min-width:0;">',
      '            <select id="r-huser-new-role" class="rh-in"><option value="BRANCH_USER">BRANCH_USER</option><option value="ADMIN">ADMIN</option><option value="VIEWER">VIEWER</option></select>',
      '            <select id="r-huser-new-type" class="rh-in"><option value="team">Team (shared ID)</option><option value="individual">Individual (one person)</option></select>',
      '          </div>',
      '          <div class="rh-hint">Team = one ID shared by a branch (greeting: "Good morning, team"). Individual = one person (greeting uses the ID as their name, e.g. farhan → "Good morning, Farhan").</div>',
      '        </div>',
      '        <div id="r-huser-invite-form" class="rh-form" style="display:none;">',
      '          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;"><span style="font-size:10px;color:var(--rc-text-dim,#9ca3af);letter-spacing:1px;">INVITE BY E-MAIL (they sign up with this exact e-mail)</span><span class="rh-hb-mode"><button type="button" id="r-hinv-m-single" class="on" onclick="rHinvMode(false)">Single</button><button type="button" id="r-hinv-m-bulk" onclick="rHinvMode(true)"><i class="fa-solid fa-users"></i> Bulk</button></span></div>',
      '          <div id="r-hinv-bulk" style="display:none;margin-bottom:8px;"><div id="r-hinv-chips" class="rh-hb-box"></div><div id="r-hinv-bcount" class="rh-hb-count"></div></div>',
      '          <div style="display:flex;flex-wrap:wrap;gap:8px;">',
      '            <select id="r-hinv-legacy" onchange="rHinvLegacyPick()" title="Link an existing individual ID (keeps its history)" style="flex:1 1 100%;' + _HINV_SEL + '"><option value="">New user (no existing ID)</option></select>',
      '            <input id="r-hinv-name" type="text" placeholder="Full name" style="flex:1 1 200px;min-width:0;' + _HINV_INP + '">',
      '            <input id="r-hinv-un" type="text" placeholder="Username" maxlength="24" dir="auto" autocomplete="off" spellcheck="false" oninput="this.dataset.touched=\'1\'" style="flex:1 1 160px;min-width:0;' + _HINV_INP + '">',
      '            <input id="r-hinv-email" type="email" placeholder="E-mail" autocomplete="off" oninput="rHinvSuggest()" style="flex:1 1 220px;min-width:0;' + _HINV_INP + '">',
      '            <input id="r-hinv-email2" type="email" placeholder="Confirm e-mail" autocomplete="off" style="flex:1 1 220px;min-width:0;' + _HINV_INP + '">',
      '            <select id="r-hinv-role" onchange="rHinvRolePick()" style="' + _HINV_SEL + '"><option value="VIEWER">VIEWER</option><option value="OPERATOR">OPERATOR</option><option value="BRANCH_USER">BRANCH_USER</option><option value="DEPT_ADMIN">DEPT_ADMIN</option><option value="BOD">BOD (read-only overview)</option><option value="ADMIN">ADMIN</option><option value="SUPER_ADMIN">SUPER_ADMIN</option><option value="PHARMACIST">Pharmacist</option></select>',
      '            <select id="r-hinv-pharm" onchange="rHinvPharmPick()" style="display:none;flex:1 1 100%;' + _HINV_SEL + '"><option value="">- pharmacist -</option></select>',
      '            <select id="r-hinv-dept" style="' + _HINV_SEL + '"><option value="">- department -</option></select>',
      '            <select id="r-hinv-priv" title="Privilege: opens Insights (BOD / HR / Accounts)" style="' + _HINV_SEL + '"><option value="">- no privilege -</option><option value="BOD">BOD</option><option value="HR">HR</option><option value="ACCOUNTANT">Accounts</option></select>',
      '          </div>',
      '          <div style="display:flex;flex-wrap:wrap;gap:14px;margin-top:8px;font-size:10px;color:var(--rc-text-dim,#d1d5db);">',
      '            <label id="r-hinv-store-lbl"><input id="r-hinv-store" type="checkbox"> Store access (Authenticator code)</label>',
      '            <label id="r-hinv-pur-lbl" title="PO Mailer notifications (Delivered, PO ready, stock lists) and WhatsApp purchaser alerts once a number is added. Off = not a purchaser."><input id="r-hinv-pur" type="checkbox"> Purchaser (PO notifications)</label>',
      '            <label><input id="r-hinv-google" type="checkbox" checked> Google sign-in</label>',
      '            <label><input id="r-hinv-ms" type="checkbox" checked> Microsoft sign-in</label>',
      '          </div>',
      '          <div id="r-hinv-apps-ttl" style="margin-top:10px;font-size:10px;color:var(--rc-text-dim,#9ca3af);letter-spacing:1px;">APPS (ready the moment they sign up)</div>',
      '          <div id="r-hinv-apps" class="rh-tags" style="margin-top:6px;"></div>',
      '          <div id="r-hinv-branch-row" style="display:none;margin-top:6px;font-size:11px;color:var(--rc-text-dim,#d1d5db);"><i class="fa-solid fa-store"></i> Store Branch <select id="r-hinv-branch" style="' + _HINV_SEL + 'margin-left:6px;"></select></div>',
      '          <div id="r-hinv-btable" style="display:none;margin-top:12px;"></div>',
      '          <div style="display:flex;gap:8px;margin-top:10px;"><button id="r-hinv-send" onclick="rHuserInviteSend()" style="padding:7px 16px;background:var(--rc-cyan,#D97757);color:#000;font-weight:700;border:none;border-radius:4px;cursor:pointer;font-size:11px;font-family:inherit;">SEND INVITE</button><button onclick="rHuserInviteClose()" style="padding:7px 14px;background:transparent;color:var(--rc-text-dim,#9ca3af);font-weight:700;border:1px solid var(--rc-border,#374151);border-radius:4px;cursor:pointer;font-size:11px;font-family:inherit;">CANCEL</button></div>',
      '        </div>',
      '        <div class="rh-tabs">',
      '          <button class="rh-tab on" id="r-hu-tab-u" onclick="rHuTab(\'u\')"><i class="fa-solid fa-user-group"></i> Users <span class="cnt" id="r-hu-cnt">0</span></button>',
      '          <button class="rh-tab" id="r-hu-tab-i" onclick="rHuTab(\'i\')"><i class="fa-solid fa-paper-plane"></i> Invitation and sign-in <span class="dot" id="r-hu-dot" style="display:none;"></span></button>',
      '        </div>',
      '        <div class="rh-pane on" id="r-hu-pane-u">',
      '          <div id="r-hu-sum" class="rh-sum" style="display:none;" onclick="rHuTab(\'i\')"></div>',
      '          <div id="r-husers-list" class="rh-list"></div>',
      '        </div>',
      '        <div class="rh-pane" id="r-hu-pane-i"><div id="r-rollout-card" style="display:none;"></div></div>',
      '      </div>',
      '    </div>',

      '    <!-- STORE MANAGEMENT STAFF MODAL (store_user_profiles — actual Store Portal login accounts) -->',
      '    <div id="r-store-staff-modal" class="hidden" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.82);z-index:10001;display:flex;align-items:center;justify-content:center;">',
      '      <div style="background:var(--rc-bg,#111827);border:1px solid var(--rc-border,#374151);border-radius:8px;width:760px;max-width:95vw;max-height:82vh;display:flex;flex-direction:column;box-shadow:0 10px 30px rgba(0,0,0,0.6);">',
      '        <div style="display:flex;justify-content:space-between;align-items:center;padding:16px 20px;border-bottom:1px solid var(--rc-border,#374151);flex-shrink:0;">',
      '          <h3 style="margin:0;font-size:13px;color:var(--rc-cyan,#D97757);letter-spacing:1px;"><i class="fa-solid fa-store"></i> STORE MANAGEMENT STAFF</h3>',
      '          <button id="btn-close-store-staff" style="background:none;border:none;color:var(--rc-text-dim,#9ca3af);cursor:pointer;font-size:16px;"><i class="fa-solid fa-xmark"></i></button>',
      '        </div>',
      '        <div style="padding:12px 20px;border-bottom:1px solid var(--rc-border,#374151);flex-shrink:0;">',
      '          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">',
      '            <div style="font-size:10px;color:var(--rc-text-dim,#9ca3af);letter-spacing:1px;">ADD NEW STAFF</div>',
      '            <div style="display:flex;gap:8px;">',
      '              <button id="r-sstaff-cancel-btn" onclick="rAddPanelClose(\'sstaff\')" style="display:none;padding:7px 14px;background:transparent;color:var(--rc-text-dim,#9ca3af);font-weight:700;border:1px solid var(--rc-border,#374151);border-radius:4px;cursor:pointer;font-size:11px;white-space:nowrap;font-family:inherit;">CANCEL</button>',
      '              <button id="r-sstaff-add-btn" onclick="rAddPanelClick(\'sstaff\')" style="padding:7px 16px;background:var(--rc-cyan,#D97757);color:#000;font-weight:700;border:none;border-radius:4px;cursor:pointer;font-size:11px;white-space:nowrap;font-family:inherit;">ADD</button>',
      '            </div>',
      '          </div>',
      '          <div id="r-sstaff-form" style="display:none;margin-top:10px;">',
      '          <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px;flex-wrap:wrap;">',
      '            <input id="r-sstaff-new-id" type="text" placeholder="Staff ID" style="flex:1;min-width:110px;padding:9px 12px;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;outline:none;font-size:12px;font-family:inherit;">',
      '            <input id="r-sstaff-new-name" type="text" placeholder="Full Name" style="flex:1;min-width:130px;padding:9px 12px;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;outline:none;font-size:12px;font-family:inherit;">',
      '            <select id="r-sstaff-new-role" style="padding:9px 10px;background:#1f2937;border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;font-size:11px;font-family:inherit;cursor:pointer;">',
      '              <option value="STOREKEEPER">STOREKEEPER</option>',
      '              <option value="STORE_ADMIN">STORE_ADMIN</option>',
      '              <option value="ADMIN">ADMIN</option>',
      '            </select>',
      '            <select id="r-sstaff-new-pic" style="display:none !important;padding:9px 10px;background:#1f2937;border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;font-size:11px;font-family:inherit;cursor:pointer;min-width:180px;"><option value="">Link to PIC…</option></select>',
      '            <select id="r-sstaff-new-branch" style="padding:9px 10px;background:#1f2937;border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;font-size:11px;font-family:inherit;cursor:pointer;min-width:110px;">',
      '              <option value="ALL">ALL — HQ/ADMIN</option>',
      '            </select>',
      '          </div>',
      '          <div style="display:flex;gap:8px;align-items:center;">',
      '            <input id="r-sstaff-new-pass" type="password" placeholder="Initial password (min 6 chars)" style="flex:1;padding:9px 12px;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;outline:none;font-size:12px;font-family:inherit;">',
      '          </div>',
      '          <div style="font-size:10px;color:var(--rc-text-dim,#6b7280);margin-top:6px;letter-spacing:0.3px;">This is the actual login used on the Store Management Portal (desktop app) — separate from Admin Console access above.</div>',
      '          </div>',
      '        </div>',
      '        <div id="r-sstaff-list" style="overflow-y:auto;padding:0 20px;flex:1;"></div>',
      '      </div>',
      '    </div>',

      '<div id="r-toasts" class="r-toasts"></div>'
    ].join('\n');
    document.body.appendChild(el);
    _restoreDisplayPrefs();
    // Fetch global display prefs from Supabase early (app_settings is public)
    setTimeout(function () { _loadDisplayPrefsFromSupabase(); }, 0);

    // Ctrl+K / Cmd+K — focus the top search box from anywhere in the console
    // (the "Ctrl + K" hint next to the search box was previously decorative
    // only — no listener was ever wired to it).
    document.addEventListener('keydown', function (ev) {
      if ((ev.ctrlKey || ev.metaKey) && (ev.key === 'k' || ev.key === 'K')) {
        var inp = $r('r-tb-search-inp');
        if (inp) { ev.preventDefault(); inp.focus(); inp.select(); }
      }
    });

    // Horizontal nav (13 tabs) hides its scrollbar via CSS so it can overflow
    // silently on narrower windows with zero indication more tabs exist
    // off-screen. Fade both edges (via a CSS mask) only when the tab strip
    // actually overflows its container — purely visual, doesn't touch the
    // existing click/active-state logic on .r-hn-item at all.
    function _rUpdateNavOverflow() {
      var nav = document.querySelector('#rasumi-container .r-h-nav');
      if (!nav) return;
      nav.classList.toggle('r-hn-scrollable', nav.scrollWidth > nav.clientWidth + 2);
    }
    _rUpdateNavOverflow();
    window.addEventListener('resize', _rUpdateNavOverflow);

    // Close all nav dropdowns when clicking anywhere outside
    document.addEventListener('click', function (ev) {
      var d = document.getElementById('r-nav-dropdown');
      var n = document.getElementById('notif-dropdown');
      var p = document.getElementById('r-display-panel');
      var g = document.getElementById('r-gear-btn');
      if (d && !d.classList.contains('hidden')) d.classList.add('hidden');
      // clicks inside the bell panel (Resolve, Unlock...) keep it open; a target that was re-rendered away (no longer in the page) counts as inside
      if (n && !n.classList.contains('hidden') && !n.contains(ev.target) && document.documentElement.contains(ev.target)) n.classList.add('hidden');
      if (p && !p.classList.contains('hidden') && g && !g.contains(ev.target) && !p.contains(ev.target)) {
        p.classList.add('hidden');
      }
    });
  }

  // ── Config missing banner ──────────────────────────────────
  function showConfigBanner() {
    var view = $r('r-view-area');
    if (!view) return;
    view.innerHTML =
      '<div class="r-panel">' +
      '<div class="r-panel-hdr"><h3><i class="fa-solid fa-triangle-exclamation" style="color:var(--rc-orange)"></i> Firebase Config Required</h3></div>' +
      '<div class="r-info-box warn">' +
      '<i class="fa-solid fa-circle-info"></i>' +
      '<div>' +
      '<strong>rasumi-apps Firebase web config not set.</strong><br>' +
      'Open <code>../sales report/rasumi.js</code> and fill in <code>RASUMI_FIREBASE_CONFIG</code> at the top of the file.<br><br>' +
      'Get the config from:<br>' +
      '<strong>Firebase Console → rasumi-apps project → Project Settings → General → Your apps → Web app → Config</strong><br><br>' +
      'The config looks like:<br>' +
      '<code style="display:block;white-space:pre;margin-top:8px;padding:10px;background:rgba(0,0,0,0.3);border-radius:4px">' +
      'apiKey: "AIzaSy...",\n' +
      'authDomain: "rasumi-apps.firebaseapp.com",\n' +
      'projectId: "rasumi-apps",\n' +
      'storageBucket: "rasumi-apps.appspot.com",\n' +
      'messagingSenderId: "123...",\n' +
      'appId: "1:123...:web:abc..."' +
      '</code>' +
      '</div>' +
      '</div>' +
      '</div>';

    var fbStatus = $r('r-fb-status');
    if (fbStatus) fbStatus.innerHTML = '<span style="color:var(--rc-orange);font-size:10px;padding:0 21px;display:block"><i class="fa-solid fa-triangle-exclamation"></i> Config missing</span>';
  }

  // ── Enter / Exit ───────────────────────────────────────────
  window.enterRasumiMode = function () {
    injectHTML();

    // Restore cached profile image + nickname immediately (prevents flash)
    try {
      var _cachedImg = localStorage.getItem('rs_profile_img');
      if (_cachedImg) {
        var _hImg = document.querySelector('#r-profile-trigger img');
        if (_hImg) _hImg.src = _cachedImg;
      }
      var _cachedNick = localStorage.getItem('rs_nickname');
      if (_cachedNick) {
        RS.userNickname = _cachedNick;
        var _hRole = document.querySelector('#r-profile-trigger .role');
        if (_hRole) _hRole.textContent = _cachedNick;
      }
    } catch (e) { }

    // Restore cached dashboard counts immediately (prevents 0-flash on cards)
    try {
      var _cr = parseInt(localStorage.getItem('rs_cache_runs_today'), 10);
      var _cf = parseInt(localStorage.getItem('rs_cache_failed_today'), 10);
      if (!isNaN(_cr)) RS.runsToday = _cr;
      if (!isNaN(_cf)) RS.failedToday = _cf;
    } catch (e) { }

    // Attach profile modal and header button listeners to the newly injected HTML
    if (typeof window.initProfileHandlers === 'function') {
      window.initProfileHandlers();
    }

    var dc = document.getElementById('dashboard-container');
    if (dc) dc.classList.add('hidden');
    $r('rasumi-container').classList.remove('hidden');
    startClock();

    var ok = initRasumiFirebase();
    if (!ok) {
      showConfigBanner();
      return;
    }

    // Fasa 3: init Supabase client alongside Firebase
    initRasumiSupabase();

    var fbStatus = $r('r-fb-status');
    if (fbStatus) fbStatus.innerHTML = '<span style="color:var(--rc-green);font-size:10px;padding:0 21px;display:block">Rasumi Apps <span class="r-live-blink">● LIVE</span></span>';

    startGlobalListeners();
    // Restore the page the user was on before a refresh (device-detail routes
    // need live data, so those fall back to the dashboard).
    var _startRoute = 'r-dashboard';
    try {
      var _saved = localStorage.getItem('rs_last_route');
      if (_saved && _saved.indexOf('r-device:') !== 0 && $r('rni-' + _saved)) _startRoute = _saved;
    } catch (e) { }
    rNav(_startRoute);
  }

  window.exitRasumiMode = function () {
    clearRListeners();
    stopClock();
    var rc = $r('rasumi-container');
    if (rc) rc.classList.add('hidden');
    var dc = document.getElementById('dashboard-container');
    if (dc) dc.classList.remove('hidden');
    var ms = document.getElementById('mode-submenu');
    if (ms) ms.classList.add('hidden');
  };

  // ── Clock ──────────────────────────────────────────────────
  function startClock() {
    function tick() {
      var el = $r('r-clock');
      if (el) el.textContent = new Date().toLocaleTimeString('ms-MY', { hour12: false });
      // Update online device uptime counters directly in the sidebar — no DOM rebuild
      var now = Date.now();
      document.querySelectorAll('.r-nc-time[data-online]').forEach(function (te) {
        var from = RS._onlineFrom[te.getAttribute('data-online')];
        te.textContent = fmtUptime(from ? now - from : 0);
      });
    }
    tick();
    RS.clockTick = setInterval(tick, 1000);
  }
  function stopClock() {
    if (RS.clockTick) { clearInterval(RS.clockTick); RS.clockTick = null; }
  }

  // ── Listeners ──────────────────────────────────────────────
  function addL(unsub) { RS.listeners.push(unsub); }
  function clearRListeners() { RS.listeners.forEach(function (u) { u(); }); RS.listeners = []; }

  // ── Role helpers ──────────────────────────────────────────────
  var _SUPER_ADMIN_EMAIL = 'musqhaishah@gmail.com';

  function _canWrite() { return RS.canWrite || RS.userRole === 'superadmin'; }

  function _applyRoleUI() {
    // Topbar name + role chips
    var tbName = document.querySelector('#r-profile-trigger .name');
    var tbRole = document.querySelector('#r-profile-trigger .role');
    if (tbName) tbName.textContent = RS.userRole === 'superadmin' ? 'SUPER ADMIN' : 'ADMIN';
    if (tbRole) tbRole.textContent = RS.userNickname || (RS.userRole === 'superadmin' ? 'Super Admin' : (_canWrite() ? 'Admin (Write)' : 'Admin (Read)'));
    // Show "Settings" only for super admin
    var settBtn = document.getElementById('r-menu-settings');
    if (settBtn) settBtn.style.display = RS.userRole === 'superadmin' ? '' : 'none';
    if (RS.userRole === 'superadmin' && window._rCheckProviderExpiry) window._rCheckProviderExpiry();
    // Read-only banner
    var banner = document.getElementById('r-readonly-banner');
    if (!banner && !_canWrite()) {
      var nav = document.querySelector('.r-topbar');
      if (nav) {
        var b = document.createElement('div');
        b.id = 'r-readonly-banner';
        b.style.cssText = 'position:fixed;bottom:0;left:0;right:0;background:rgba(239,68,68,0.12);border-top:1px solid rgba(239,68,68,0.4);color:#ef4444;font-size:10px;text-align:center;padding:4px;z-index:9998;letter-spacing:1px;';
        b.textContent = 'READ-ONLY MODE — Contact Super Admin for write access';
        b.insertAdjacentHTML('afterbegin', _ico('ui/warning') + ' ');
        document.body.appendChild(b);
      }
    } else if (banner && _canWrite()) {
      banner.remove();
    }
  }

  function _syncProfileAvatar(email) {
    if (!RS.supa || !email) return;
    var isSA = (email.toLowerCase() === _SUPER_ADMIN_EMAIL);
    // Ensure row exists in Supabase admin_users
    RS.supa.from('admin_users').upsert(
      { email: email, role: isSA ? 'superadmin' : 'admin', can_write: isSA },
      { onConflict: 'email', ignoreDuplicates: true }
    ).then(function () { }).catch(function () { });
    // Fetch avatar once on login
    RS.supa.from('admin_users').select('profile_img,nickname').eq('email', email).single().then(function (res) {
      if (res.error || !res.data) return;
      if (res.data.profile_img) {
        var src = res.data.profile_img;
        try { localStorage.setItem('rs_profile_img', src); } catch (e) { }
        var hImg = document.querySelector('#r-profile-trigger img');
        if (hImg) hImg.src = src;
        var sp = document.getElementById('r-avatar-spinner');
        if (!sp || sp.style.display === 'none') {
          var mImg = document.getElementById('r-profile-img-display');
          if (mImg) mImg.src = src;
        }
      }
      if (res.data.nickname) {
        RS.userNickname = res.data.nickname;
        try { localStorage.setItem('rs_nickname', res.data.nickname); } catch (e) { }
        var tbRole = document.querySelector('#r-profile-trigger .role');
        if (tbRole) tbRole.textContent = res.data.nickname;
      }
    }).catch(function () { });
  }

  // ── Admin action audit trail ──────────────────────────────────
  // admin_users only ever stores CURRENT state (upsert/update/delete) — a
  // removed admin or a write-access toggle left zero trace of who did it or
  // when. Best-effort insert into admin_audit_log; never blocks or surfaces
  // an error for the primary action if this fails (secondary concern only).
  function _logAdminAction(action, targetEmail, detail) {
    if (!RS.supa) return;
    var performedBy = RS.currentUser ? RS.currentUser.email : 'admin';
    RS.supa.from('admin_audit_log').insert({
      action: action,
      target_email: targetEmail || null,
      performed_by: performedBy,
      detail: detail || null
    }).catch(function () { });
  }

  function _fmtAuditAction(a) {
    var map = { admin_added: 'Added', admin_removed: 'Removed', write_access_changed: 'Write access changed' };
    return map[a] || a;
  }

  function _loadAdminAuditLog() {
    var list = document.getElementById('r-admin-audit-list');
    if (!list || !RS.supa) return;
    list.innerHTML = '<span class="r-spin" style="display:inline-block"></span> Loading…';
    RS.supa.from('admin_audit_log').select('action,target_email,performed_by,detail,created_at')
      .order('created_at', { ascending: false }).limit(20)
      .then(function (res) {
        if (res.error) throw new Error(res.error.message);
        var rows = res.data || [];
        if (!rows.length) { list.innerHTML = 'No admin actions recorded yet.'; return; }
        list.innerHTML = rows.map(function (r) {
          var extra = '';
          if (r.action === 'write_access_changed' && r.detail) {
            extra = ' → ' + (r.detail.can_write ? 'Read & Write' : 'Read');
          }
          return '<div style="padding:4px 0;border-bottom:1px solid rgba(255,255,255,0.04);display:flex;justify-content:space-between;gap:8px;">' +
            '<span>' + esc(_fmtAuditAction(r.action)) + ' <strong style="color:var(--rc-text,#e2e8f0)">' + esc(r.target_email || '—') + '</strong>' + esc(extra) +
            ' <span style="opacity:0.6">by ' + esc(r.performed_by || '?') + '</span></span>' +
            '<span style="white-space:nowrap;opacity:0.55">' + _fmtTime(r.created_at) + '</span>' +
            '</div>';
        }).join('');
      }).catch(function (e) { list.innerHTML = '<span style="color:#ef4444">Error: ' + esc(e.message) + '</span>'; });
  }

  // Collapsible "ADD NEW ..." panels (admins, store staff — same concept as APP USERS):
  // collapsed = one ADD button; ADD opens the form (button -> SAVE, CANCEL appears);
  // SAVE submits and collapses it again; CANCEL collapses and clears it.
  var _ADD_PANELS = {
    admin:  { inputs: ['r-admin-new-email', 'r-admin-new-nick', 'r-admin-new-pass'], selects: ['r-admin-new-perm'], submit: function () { rAddAdmin(); }, onClose: function () { var p = document.getElementById('r-admin-new-perm'); if (p) { p.value = 'read'; if (window.rUpdatePermIndicator) rUpdatePermIndicator(p); } } },
    sstaff: { inputs: ['r-sstaff-new-id', 'r-sstaff-new-name', 'r-sstaff-new-pass'], selects: ['r-sstaff-new-role', 'r-sstaff-new-branch'], submit: function () { rAddStoreStaff(); } }
  };
  window.rAddPanelClick = function (key) {
    var cfg = _ADD_PANELS[key], form = document.getElementById('r-' + key + '-form');
    if (!cfg || !form) return;
    if (form.style.display === 'none') {
      form.style.display = 'block';
      var btn = document.getElementById('r-' + key + '-add-btn');
      var cancel = document.getElementById('r-' + key + '-cancel-btn');
      if (btn) btn.innerHTML = '<i class="fa-solid fa-check"></i> Save';
      if (cancel) cancel.style.display = 'inline-block';
      var first = document.getElementById(cfg.inputs[0]);
      if (first) first.focus();
    } else {
      cfg.submit();
    }
  };
  window.rAddPanelClose = function (key) {
    var cfg = _ADD_PANELS[key];
    var form = document.getElementById('r-' + key + '-form');
    if (!cfg || !form) return;
    form.style.display = 'none';
    var btn = document.getElementById('r-' + key + '-add-btn');
    var cancel = document.getElementById('r-' + key + '-cancel-btn');
    if (btn) btn.innerHTML = '<i class="fa-solid fa-plus"></i> Add User';
    if (cancel) cancel.style.display = 'none';
    cfg.inputs.forEach(function (id) { var el = document.getElementById(id); if (el) el.value = ''; });
    cfg.selects.forEach(function (id) { var el = document.getElementById(id); if (el) el.selectedIndex = 0; });
    if (cfg.onClose) cfg.onClose();
  };

  // ── Admin Management (Super Admin only) ──────────────────────
  window.rAddAdmin = function () {
    var emailInp = document.getElementById('r-admin-new-email');
    var nickInp = document.getElementById('r-admin-new-nick');
    var passInp = document.getElementById('r-admin-new-pass');
    var permSel = document.getElementById('r-admin-new-perm');
    var email = (emailInp ? emailInp.value.trim().toLowerCase() : '');
    var password = (passInp ? passInp.value.trim() : '');
    var nickname = (nickInp ? nickInp.value.trim() : '');
    if (!email || !email.includes('@')) { rToast('Enter valid email', 'warn'); return; }
    if (email === _SUPER_ADMIN_EMAIL) { rToast('Super admin already exists', 'warn'); return; }
    if (!password) { rToast('Password is required', 'warn'); return; }
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }

    var canWrite = permSel ? permSel.value === 'write' : false;
    var addedBy = RS.currentUser ? RS.currentUser.email : '';

    rToast('Creating account…', 'info');

    // Save current session before signUp (in case Supabase email confirm is OFF — restores superadmin session)
    var _savedToken = null;
    RS.supa.auth.getSession().then(function (sr) {
      if (sr.data && sr.data.session) {
        _savedToken = { access: sr.data.session.access_token, refresh: sr.data.session.refresh_token };
      }
      // Step 1: Create Supabase Auth account
      return RS.supa.auth.signUp({ email: email, password: password });
    })
      .then(function (r) {
        // "User already registered" is OK — just update the Supabase record
        if (r.error && r.error.message && !r.error.message.toLowerCase().includes('already registered')) {
          throw new Error(r.error.message);
        }
        // If signUp signed us in (email confirm disabled), restore superadmin session
        return RS.supa.auth.getSession().then(function (sr2) {
          var nowEmail = sr2.data && sr2.data.session && sr2.data.session.user ? sr2.data.session.user.email : null;
          if (nowEmail && nowEmail !== addedBy && _savedToken) {
            return RS.supa.auth.setSession({ access_token: _savedToken.access, refresh_token: _savedToken.refresh });
          }
        });
      })
      .then(function () {
        // Step 2: Save to Supabase admin_users
        return RS.supa.from('admin_users').upsert({
          email: email,
          nickname: nickname || null,
          role: 'admin',
          can_write: canWrite,
          is_active: true,
          added_at: new Date().toISOString(),
          added_by: addedBy
        }, { onConflict: 'email' });
      })
      .then(function (res) {
        if (res.error) throw new Error(res.error.message);
        rToast('Admin added: ' + email, 'success');
        _logAdminAction('admin_added', email, { can_write: canWrite, nickname: nickname || null });
        rAddPanelClose('admin');
        _loadAdminUsers();
        _loadAdminAuditLog();
      })
      .catch(function (e) { rToast('Error: ' + e.message, 'error'); });
  };

  window.rRemoveAdmin = async function (email) {
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    // Hard delete — admin_users only stores current state, so once removed
    // there's no undo. Confirm first; this was previously a single click
    // with zero confirmation for an unrecoverable action.
    if (!await rConfirm('Remove admin access for ' + email + '? This cannot be undone.')) return;
    RS.supa.from('admin_users').delete().eq('email', email).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      rToast('Removed: ' + email, 'success');
      _logAdminAction('admin_removed', email, null);
      _loadAdminUsers();
      _loadAdminAuditLog();
    }).catch(function (e) { rToast('Error: ' + e.message, 'error'); });
  };

  window.rToggleAdminPw = function (inputId) {
    var inp = document.getElementById(inputId);
    if (!inp) return;
    var btn = inp.nextElementSibling;
    if (inp.type === 'password') {
      inp.type = 'text';
      if (btn) btn.innerHTML = '<i class="fa-solid fa-eye-slash"></i>';
    } else {
      inp.type = 'password';
      if (btn) btn.innerHTML = '<i class="fa-solid fa-eye"></i>';
    }
  };

  // rUpdateAdminPassword removed — passwords managed via Supabase Auth only (reset email flow)
  window.rUpdateAdminPassword = function () { };

  window.rSendAdminResetEmail = function (email) {
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    // redirectTo: main login page of admin console (works for http:// deployments)
    var _base = (window.location.href || '').replace(/rasumi apps[\/\\].*$/, '');
    var redirectTo = _base ? _base + 'index.html' : window.location.origin;
    RS.supa.auth.resetPasswordForEmail(email, { redirectTo: redirectTo })
      .then(function (r) {
        if (r.error) throw r.error;
        rToast('Reset email sent to: ' + email, 'success');
      })
      .catch(function (err) { rToast('Error: ' + ((err && err.message) || String(err)), 'error'); });
  };

  // ── Permission indicator helpers ────────────────────────────────
  window.rUpdatePermIndicator = function (sel) {
    var tick = document.getElementById('r-admin-perm-tick');
    if (tick) tick.style.display = (sel.value === 'read') ? 'inline' : 'none';
  };

  window.rUpdateListPermIndicator = function (sel) {
    var permId = sel.id;
    var tick = document.getElementById('tick_' + permId);
    if (tick) tick.style.display = (sel.value === 'read') ? 'inline' : 'none';
  };

  window.rToggleAdminWrite = function (email, val) {
    if (!RS.supa) return;
    RS.supa.from('admin_users').update({ can_write: val }).eq('email', email).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      rToast((val ? 'Write enabled' : 'Write disabled') + ': ' + email, 'success');
      _logAdminAction('write_access_changed', email, { can_write: val });
      _loadAdminAuditLog();
    }).catch(function (e) { rToast('Error: ' + e.message, 'error'); });
  };

  function _loadAdminUsers() {
    var list = document.getElementById('r-admins-list');
    if (!list || !RS.supa) return;
    list.innerHTML = '<div style="padding:20px;text-align:center;color:var(--rc-text-dim,#9ca3af);font-size:12px;"><span class="r-spin"></span> Loading…</div>';
    RS.supa.from('admin_users').select('email,role,can_write,nickname').order('email').then(function (res) {
      if (res.error) throw new Error(res.error.message);
      var rows = [];
      if (!res.data || !res.data.length) { list.innerHTML = '<div style="padding:20px;text-align:center;color:var(--rc-text-dim,#9ca3af);font-size:12px;">No admin users</div>'; return; }
      res.data.forEach(function (d) {
        var em = d.email;
        var isSA = (em.toLowerCase() === _SUPER_ADMIN_EMAIL);
        var canW = d.can_write === true;
        var nick = d.nickname || '';
        var pwId = 'apw_' + em.replace(/[^a-z0-9]/gi, '_');
        var permId = 'prm_' + em.replace(/[^a-z0-9]/gi, '_');
        var safeEm = em.replace(/'/g, "\\'");

        var row = '<div style="padding:12px 0;border-bottom:1px solid var(--rc-border,#1f2937);">';
        // Line 1: email + nickname + role + controls
        row += '<div style="display:flex;align-items:center;justify-content:space-between;">';
        row += '<div>';
        row += '<div style="font-size:12px;color:var(--rc-text,#fff);">' + esc(em) + (nick ? ' <span style="font-size:10px;color:var(--rc-cyan,#D97757);">(' + esc(nick) + ')</span>' : '') + '</div>';
        row += '<div style="font-size:10px;color:var(--rc-text-dim,#6b7280);margin-top:2px;">' + (isSA ? 'SUPER ADMIN' : (canW ? 'ADMIN · Read & Write' : 'ADMIN · Read')) + '</div>';
        row += '</div>';
        if (isSA) {
          row += '<span style="font-size:10px;color:var(--rc-cyan,#D97757);padding:3px 8px;border:1px solid rgba(217,119,87,0.3);border-radius:10px;">Owner</span>';
        } else {
          row += '<div style="display:flex;gap:10px;align-items:center;">';
          row += '<select id="' + permId + '" onchange="rToggleAdminWrite(\'' + safeEm + '\',this.value===\'write\');rUpdateListPermIndicator(this)" style="padding:5px 8px;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;font-size:11px;font-family:inherit;cursor:pointer;">';
          row += '<option value="read"' + (!canW ? ' selected' : '') + '>Read</option>';
          row += '<option value="write"' + (canW ? ' selected' : '') + '>Read &amp; Write</option>';
          row += '</select>';
          row += '<span style="font-size:13px;color:#22c55e;' + (canW ? 'display:none' : 'display:inline') + ';" id="tick_' + permId + '">' + _ico('ui/check') + '</span>';
          row += '<button onclick="rSendAdminResetEmail(\'' + safeEm + '\')" title="Send reset email" style="background:none;border:1px solid rgba(217,119,87,0.4);color:var(--rc-cyan,#D97757);padding:3px 8px;border-radius:4px;font-size:10px;cursor:pointer;font-family:inherit;"><i class="fa-solid fa-envelope-circle-check"></i></button>';
          row += '<button onclick="rRemoveAdmin(\'' + safeEm + '\')" style="background:none;border:1px solid rgba(239,68,68,0.5);color:#ef4444;padding:3px 10px;border-radius:4px;font-size:10px;cursor:pointer;font-family:inherit;">Remove</button>';
          row += '</div>';
        }
        row += '</div>';
        // Password managed via Supabase Auth reset email only (no plaintext stored)
        if (!isSA) {
          row += '<div style="margin-top:6px;font-size:10px;color:var(--rc-text-dim,#6b7280);">';
          row += '<i class="fa-solid fa-lock" style="margin-right:4px;"></i>Password managed via Supabase Auth — use <strong>Send Reset</strong> to change.';
          row += '</div>';
        }
        row += '</div>';
        rows.push(row);
      });
      list.innerHTML = rows.join('');
    }).catch(function (e) {
      list.innerHTML = '<div style="padding:20px;color:#ef4444;font-size:12px;">Error: ' + esc(e.message) + '</div>';
    });
  }


  function updateFleetBadges() {
    var devs = Object.values(RS.devices);
    var on = devs.filter(function (d) { return d._status === 'online'; }).length;
    var st = devs.filter(function (d) { return d._status === 'stale'; }).length;
    var off = devs.filter(function (d) { return d._status === 'offline'; }).length;
    var el;
    // New chip elements in topbar
    el = $r('r-chip-on'); if (el) el.textContent = on + ' ONLINE';
    el = $r('r-chip-st'); if (el) el.textContent = st + ' STALE';
    el = $r('r-chip-off'); if (el) el.textContent = off + ' OFFLINE';
    // Update side panel + dashboard telemetry
    updateSideNodeList();
    updateDashTelemetry();
  }

  // Shared helper: pull js_diag.multi_doc out of a vibes_errors row's
  // detail JSON. detail.js_diag is itself a JSON-encoded STRING (as written
  // by the Rust bot), not nested jsonb, so it needs its own parse pass after
  // parsing detail. Returns 0 on any missing/malformed data — callers treat
  // "0" as "no confirmed progress on this claim yet", the conservative/safe
  // default (stays hidden) if parsing fails. Used by both _pollBadgeCounts()
  // (badge count) and rLoadVibes() (Error Monitor list) so a claim's
  // batch_incomplete_no_file record is only treated as truly no-action when
  // NOTHING in that claim has uploaded yet — if some rows already succeeded
  // (multi_doc > 0) but 1+ are stuck, that's a real partial failure.
  function _vibesMultiDoc(e) {
    var det = e && e.detail;
    try { det = typeof det === 'string' ? JSON.parse(det) : (det || {}); } catch (x) { det = {}; }
    var jd = det.js_diag;
    try {
      var jdObj = typeof jd === 'string' ? JSON.parse(jd) : jd;
      return (jdObj && typeof jdObj.multi_doc === 'number') ? jdObj.multi_doc : 0;
    } catch (x) { return 0; }
  }

  // detail.total_rows for a vibes_errors row — the claim's true portal total
  // at the time this alert fired. Used together with _vibesTnoUploadedMap()
  // below to detect claims finished off by a later run the same day.
  function _vibesDetailTotal(e) {
    var det = e && e.detail;
    try { det = typeof det === 'string' ? JSON.parse(det) : (det || {}); } catch (x) { det = {}; }
    return (typeof det.total_rows === 'number') ? det.total_rows : null;
  }

  // Cumulative COMPLETED-upload count per "tuntutan_no|date" across ALL runs
  // that day, built from a `logs` fetch (job_info, status, timestamp
  // selected). Shared by _pollBadgeCounts() and rLoadVibes() so both agree
  // on whether a claim has since been finished off.
  function _vibesTnoUploadedMap(logsData) {
    var map = {};
    (logsData || []).forEach(function (l) {
      var ji = l.job_info;
      if (typeof ji === 'string') { try { ji = JSON.parse(ji); } catch (x) { ji = null; } }
      var tNo = ji && ji.tuntutan_no;
      if (!tNo) return;
      var st = (l.status || '').toUpperCase();
      if (st === 'FAILED' || st === 'ERROR') return; // only count real uploads
      var dateKey = (l.timestamp || '').substring(0, 10);
      if (!dateKey) return;
      var key = tNo + '|' + dateKey;
      map[key] = (map[key] || 0) + 1;
    });
    return map;
  }

  // Date-aware running total per tuntutan_no — unlike _vibesTnoUploadedMap
  // above (bucketed "tuntutan_no|date", used in isolation, one day at a
  // time), this keeps every day's own count SEPARATELY (sorted ascending)
  // so a caller can ask "how many had this claim uploaded AS OF date X"
  // via _vibesCumulativeAsOf() below. Used by the Log Explorer /
  // Upload Activity / device drill-down (_vibesSessionTotals) so a claim
  // finished across multiple separate day-sessions (e.g. 45 uploaded
  // yesterday, 55 today, 100 total) reads as fully COMPLETED on TODAY's
  // row once the last run finishes it off — while YESTERDAY's row keeps
  // showing its own true point-in-time state (45/100, PARTIAL), since
  // crediting a later day's work onto an earlier, already-final session
  // would misrepresent what actually happened that day.
  function _vibesTnoDailyBuckets(logsData) {
    var byTno = {};
    (logsData || []).forEach(function (l) {
      var ji = l.job_info;
      if (typeof ji === 'string') { try { ji = JSON.parse(ji); } catch (x) { ji = null; } }
      var tNo = ji && ji.tuntutan_no;
      if (!tNo) return;
      var st = (l.status || '').toUpperCase();
      if (st === 'FAILED' || st === 'ERROR') return;
      var dateKey = (l.timestamp || '').substring(0, 10);
      if (!dateKey) return;
      if (!byTno[tNo]) byTno[tNo] = {};
      byTno[tNo][dateKey] = (byTno[tNo][dateKey] || 0) + 1;
    });
    var out = {};
    Object.keys(byTno).forEach(function (tNo) {
      out[tNo] = Object.keys(byTno[tNo]).sort().map(function (d) { return { date: d, count: byTno[tNo][d] }; });
    });
    return out;
  }

  // Sum every daily bucket for `tNo` with date <= `asOfDate` — i.e. the
  // claim's true cumulative upload count as of the end of that specific
  // day, not including any LATER day's work. Returns null if this tNo has
  // no buckets at all (caller should fall back to session-local counting).
  function _vibesCumulativeAsOf(dailyBuckets, tNo, asOfDate) {
    var buckets = dailyBuckets && dailyBuckets[tNo];
    if (!buckets || !buckets.length) return null;
    var sum = 0, found = false;
    for (var i = 0; i < buckets.length; i++) {
      if (buckets[i].date <= asOfDate) { sum += buckets[i].count; found = true; }
    }
    return found ? sum : null;
  }

  // Is this batch_incomplete_no_file row "expected, no action"? The
  // portal's own "already completed" figure (js_diag.multi_doc) is NOT
  // trustworthy for this decision — it can reflect progress from sources
  // other than the bot (or a stale DOM scan), so a claim can show e.g.
  // "64 already completed" while the bot ITSELF has never successfully
  // uploaded a single row of it. The real signal is the bot's own upload
  // log: cumulative COMPLETED rows for this tuntutan+date, across every
  // run that day (tnoUploadedMap, from _vibesTnoUploadedMap).
  //   - Bot's own contribution is 0 → nothing the bot did wrong → expected.
  //   - Bot genuinely uploaded 1+ rows but claim still isn't fully done →
  //     real anomaly, stays open.
  //   - Bot's cumulative uploads have since reached the claim's total → a
  //     later run finished it off → expected.
  // Only applies to batch_incomplete_no_file — real batch_incomplete
  // (bot_error) always needs manual resolution and never auto-clears.
  //
  // ADMIN-CONSOLE-ONLY WORKAROUND: some vibes_errors rows carry the wrong
  // category — either legacy rows written before the agent's own
  // verified_no_folder cross-check existed, or rows from an agent build
  // old enough that it never attempted the distinction at all. Either way
  // the row's own (already-normalized, see _normBatchMsg) message text is
  // still honest about what actually happened: "{up}/{attempted} rows
  // uploaded — {skip} skipped (no local folder)[, {n} unfinished — bot
  // error]." If that text says every still-open row is a no-folder skip
  // (no "bot error" remainder), there was genuinely nothing for the bot to
  // do — same conclusion the category check is trying to reach, just
  // re-derived here from the message instead of trusting a possibly-stale
  // stored string. This never flips an EXPECTED row to OPEN, only the
  // reverse, so it's safe regardless of which case caused the bad category.
  // Parses this SPECIFIC event's own "{up}/{attempted} rows uploaded —
  // {skip} skipped (no local folder)[, {n} unfinished — bot error]" text
  // (see _normBatchMsg). up===0 here is a stronger, per-event signal than
  // the day-level cumulative tnoUploadedMap check below — it's this exact
  // run's own reported upload count, not an aggregate that can be muddied
  // by a DIFFERENT earlier run of the same tuntutan having made real
  // progress (e.g. "45 already completed" from a past run, while THIS
  // run's remaining 55 rows are 100% no-folder skips with nothing left
  // for the bot to do). When present and clean, trust it directly instead
  // of falling through to the day-level cum/totalRows heuristic, which was
  // designed for the case where no per-event upload count exists at all.
  // Hoisted here (was previously a local function nested inside rLoadVibes's
  // fetch callback, line ~5799) so it's shared scope — _pollBadgeCounts()
  // needs it too, to normalize e.message BEFORE calling _msgNoFileEvent()
  // below, exactly like rLoadVibes already does. Without this, the badge/
  // KPI count's raw (un-normalized) message text never matches
  // _msgNoFileEvent's pattern and rows fall through to the weaker
  // day-level cumulative check, producing a different (higher) open count
  // than the VIBES Agent tab shows for the same data.
  function _normBatchMsg(msg, errorType) {
    if (!msg) return msg;
    var up, pend, total, skip;
    // Malay format: 'Batch incomplete: dari {total} baris — {uploaded} berjaya diupload, {pending} masih belum selesai dalam portal ({skipped} tiada folder tempatan).'
    var m = msg.match(/dari (\d+) baris.*?(\d+) berjaya diupload.*?(\d+) masih belum selesai.*?\((\d+) tiada/);
    if (m) { total = +m[1]; up = +m[2]; pend = +m[3]; skip = +m[4]; }
    // New English format: 'Batch incomplete: {uploaded} row(s) uploaded this run — {pending} still unfinished in portal | {total} total rows in claim ({skipped} skipped, no local folder).'
    if (!m) {
      var m2 = msg.match(/(\d+) row.*?uploaded this run.*?(\d+) still unfinished.*?(\d+) total rows.*?\((\d+) skipped/);
      if (m2) { up = +m2[1]; pend = +m2[2]; total = +m2[3]; skip = +m2[4]; }
    }
    // Old English format: 'bot uploaded {uploaded} row(s) but {pending} row(s) still unfinished in portal.'
    if (up !== undefined) {
      var attempted = up + pend;
      var alreadyDone = total !== undefined ? (total - attempted) : null;
      var skipNote;
      if (skip > 0) {
        skipNote = skip + ' skipped (no local folder)';
        if (pend > skip) skipNote += ', ' + (pend - skip) + ' unfinished — bot error';
      } else {
        var _et = (errorType || '').toLowerCase();
        var _reason = _et === 'batch_incomplete_no_file' ? 'no local folder' : 'bot error (upload failed)';
        skipNote = pend + ' row(s) still unfinished — ' + _reason;
      }
      var out = up + '/' + attempted + ' rows uploaded — ' + skipNote + '.';
      if (total !== undefined) out += ' Claim: ' + total + ' rows' + (alreadyDone > 0 ? ' (' + alreadyDone + ' already completed)' : '') + '.';
      return out;
    }
    var m3 = msg.match(/bot uploaded (\d+) row.*?but (\d+) row.*?still unfinished/);
    if (m3) { return m3[1] + ' rows uploaded this run — unfinished count unreliable (legacy record, pre-scoped logging).'; }
    return msg;
  }

  // Vibes Agent (Rust) reads its own hostname via Windows' COMPUTERNAME env
  // var, which is the legacy NetBIOS name — truncated to 15 characters. The
  // Python side of the app uses socket.gethostname() (untruncated DNS name)
  // for machine_status/logins. Result: any PC whose real name exceeds 15
  // chars gets written into `logs`/`vibes_errors` under a SHORTER string
  // than the one in RS.devices (machine_status), so it silently renders as
  // a second, phantom device everywhere VIBES-sourced rows are grouped.
  //
  // Resolve by prefix match against known full hostnames — but ONLY when
  // unambiguous. Vibes Agent can only ever be launched from an already-
  // logged-in Rasumi Apps session on that same physical PC (see
  // run_vibes_agent() gating in main.py), so in practice a short/truncated
  // name maps to exactly one real device. If two known full hostnames
  // happen to share the same 15-char prefix, don't guess — return the raw
  // string unchanged rather than risk merging two different machines.
  var _hostCanonCache = {};
  function _canonHost(raw) {
    if (!raw) return raw;
    if (_hostCanonCache.hasOwnProperty(raw)) return _hostCanonCache[raw];
    var out = raw;
    if (RS.devices && !RS.devices[raw]) {
      var rawUp = raw.toUpperCase();
      var candidates = Object.keys(RS.devices).filter(function (full) {
        return full.length > raw.length && full.toUpperCase().indexOf(rawUp) === 0;
      });
      if (candidates.length === 1) out = candidates[0];
    }
    _hostCanonCache[raw] = out;
    return out;
  }
  function _msgNoFileEvent(msg) {
    if (!msg) return false;
    var m = msg.match(/^(\d+)\/\d+ rows uploaded/i);
    if (!m) return false;
    if (+m[1] !== 0) return false;
    if (/bot error/i.test(msg)) return false;
    return /skipped \(no local folder\)/i.test(msg);
  }
  function _isVibesNoFileExpected(e, tnoUploadedMap) {
    if (_msgNoFileEvent(e.message)) return true;
    var _etype = e.error_type || e.category;
    if (_etype !== 'batch_incomplete_no_file') return false;
    var tNo = e.patient_ic || e.tuntutan_no;
    var dateKey = (e.timestamp || '').substring(0, 10);
    var cum = (tNo && dateKey && tnoUploadedMap) ? (tnoUploadedMap[tNo + '|' + dateKey] || 0) : 0;
    if (cum === 0) return true;
    var totalRows = _vibesDetailTotal(e);
    if (totalRows && cum >= totalRows) return true;
    return false;
  }

  // Dashboard KPI card: prioritize genuine app/bot errors when any exist —
  // no-local-folder items are dropped from the number entirely in that case
  // (they're still visible/actionable inside the Error Monitor list, just
  // not competing with real errors for attention on the dashboard). Only
  // when there are ZERO real errors does the card relabel itself to
  // "VIBES ACTION" and surface the no-local-folder count instead, so admins
  // don't mistake a pending-folder item for an app bug.
  function _vibesCardDisplay() {
    if (RS.vibesRealErrCount > 0) {
      return { label: 'VIBES ERRORS', val: RS.vibesRealErrCount };
    }
    if (RS.vibesNoFileActionCount > 0) {
      return { label: 'VIBES ACTION', val: RS.vibesNoFileActionCount };
    }
    return { label: 'VIBES ERRORS', val: 0 };
  }

  // Error Monitor's 3-level accordion (error-type → device → claim) uses
  // stable ids (vetg-<etKey>, vmdd-<devKey2>, vcgd-<cKey>, all derived from
  // error type / hostname / tuntutan_no — not array index), so an
  // expanded panel's id means the same thing before and after a refresh.
  // Used to keep whatever the admin has open, open, across auto-refresh
  // instead of collapsing everything back to default on every re-render.
  function _snapshotOpenPanels(container) {
    if (!container) return [];
    var ids = [];
    container.querySelectorAll('[id^="vetg-"], [id^="vmdd-"], [id^="vcgd-"]').forEach(function (el) {
      if (el.style.display !== 'none') ids.push(el.id);
    });
    return ids;
  }
  function _restoreOpenPanels(container, ids) {
    if (!container || !ids || !ids.length) return;
    ids.forEach(function (id) {
      var el = container.querySelector('#' + (window.CSS && CSS.escape ? CSS.escape(id) : id));
      if (!el) return;
      el.style.display = '';
      var arrCls = id.indexOf('vetg-') === 0 ? 'vet-arr' : id.indexOf('vmdd-') === 0 ? 'vmd-arr' : id.indexOf('vcgd-') === 0 ? 'vcg-arr' : null;
      if (arrCls && el.parentElement) {
        var arr = el.parentElement.querySelector('.' + arrCls);
        if (arr) arr.textContent = '▲';
      }
    });
  }

  // Same idea as _snapshotOpenPanels/_restoreOpenPanels above, but for
  // _processAndRenderLogs's per-session "View" detail rows (rld-<gKey>,
  // used by Upload Activity / Log Explorer / Renamer / per-app log tabs /
  // Device Detail Activity). Relies on gKey now being a stable
  // job_group_id+date key (see _processAndRenderLogs), not an array index,
  // so the same id keeps meaning the same session across a refresh.
  function _snapshotOpenRows(container) {
    if (!container) return [];
    var ids = [];
    container.querySelectorAll('[id^="rld-"]').forEach(function (el) {
      if (el.style.display !== 'none') ids.push(el.id);
    });
    return ids;
  }
  function _restoreOpenRows(container, ids) {
    if (!container || !ids || !ids.length) return;
    ids.forEach(function (id) {
      var el = container.querySelector('#' + (window.CSS && CSS.escape ? CSS.escape(id) : id));
      if (!el) return;
      el.style.display = '';
      var gidKey = id.replace(/^rld-/, '');
      var arr = container.querySelector('#' + (window.CSS && CSS.escape ? CSS.escape('rla-' + gidKey) : 'rla-' + gidKey));
      if (arr) arr.textContent = '▲';
      // Mirror rToggleLogDetail's lazy-load: the pending-section div inside
      // is a fresh element after the innerHTML rebuild, so its "already
      // loaded" flag reset — reload it so the reopened row isn't stuck on
      // "Memuat data pending…".
      if (el.dataset && el.dataset.vibesGid && window.rLoadVibesPending) {
        window.rLoadVibesPending(gidKey, el.dataset.vibesGid);
      }
    });
  }

  function startGlobalListeners() {
    clearRListeners();

    // ── User Auth, Role & Write Permission (Supabase Auth) ──────────
    var _SUPER_ADMIN = 'musqhaishah@gmail.com';
    if (RS.supa) {
      var _authResult = RS.supa.auth.onAuthStateChange(function (event, session) {
        var user = session ? session.user : null;
        if (!user || !user.email) { RS.currentUser = null; return; }
        RS.currentUser = user;
        var email = user.email.toLowerCase();
        var isSA = (email === _SUPER_ADMIN);

        if (isSA) {
          // Super admin — always allowed, full write
          RS.userRole = 'superadmin';
          RS.canWrite = true;
          _applyRoleUI();
          _syncProfileAvatar(user.email);
          _loadDisplayPrefsFromSupabase();
          // Update last_login for super admin
          RS.supa.from('admin_users').update({
            last_login: new Date().toISOString(),
            last_active: new Date().toISOString(),
            is_active: true
          }).eq('email', email).then(function () { }).catch(function () { });
        } else {
          // Check Supabase admin_users — dynamic whitelist
          RS.supa.from('admin_users').select('email,role,can_write,nickname,pending_email')
            .or('email.eq.' + user.email + ',pending_email.eq.' + user.email)
            .single().then(function (res) {
              if (res.error || !res.data) {
                // Not in admin_users — kick out
                RS.supa.auth.signOut();
                window.location.href = '../';
                return;
              }
              // Resolve pending_email — email confirmed, update the row
              if (res.data.pending_email === user.email) {
                RS.supa.from('admin_users')
                  .update({ email: user.email, pending_email: null })
                  .eq('pending_email', user.email)
                  .then(function () { }).catch(function () { });
              }
              var dbRole = res.data.role || 'admin';
              RS.userRole = dbRole;
              RS.canWrite = dbRole === 'superadmin' || res.data.can_write === true;
              RS.userNickname = res.data.nickname || '';
              _applyRoleUI();
              _syncProfileAvatar(user.email);
              _loadDisplayPrefsFromSupabase();
              // Update last_login for this admin
              RS.supa.from('admin_users').update({
                last_login: new Date().toISOString(),
                last_active: new Date().toISOString(),
                is_active: true
              }).eq('email', user.email).then(function () { }).catch(function () { });
            }).catch(function () {
              RS.supa.auth.signOut();
              window.location.href = '../';
            });
        }
      });
      addL(function () { _authResult.data.subscription.unsubscribe(); });
    }

    // ── machine_status — Supabase Realtime + Firebase bridge for v9.3 ──────────
    // Primary: Supabase (v9.4+ machines with dual-write).
    // Bridge: Firebase onSnapshot fills in v9.3 machines that don't dual-write yet.
    // Supabase always wins on conflict (same hostname in both).
    if (RS.supa) {
      // Normalize Supabase column names → field names expected by renderDevices/renderDashboard
      function _normSupa(d) {
        d.id = d.hostname;
        d._source = 'supa';
        // app_version → version
        if (d.app_version !== undefined && d.version === undefined) d.version = d.app_version;
        // cpu/ram/disk pct
        if (d.cpu_usage_pct !== undefined && d.cpu_pct === undefined) d.cpu_pct = d.cpu_usage_pct;
        if (d.ram_usage_pct !== undefined && d.ram_pct === undefined) d.ram_pct = d.ram_usage_pct;
        if (d.disk_usage_pct !== undefined && d.disk_pct === undefined) d.disk_pct = d.disk_usage_pct;
        // ram MB → GB (1 d.p.)
        if (d.ram_used_mb !== undefined && d.ram_used_gb === undefined) d.ram_used_gb = Math.round(d.ram_used_mb / 1024 * 10) / 10;
        if (d.ram_total_mb !== undefined && d.ram_total_gb === undefined) d.ram_total_gb = Math.round(d.ram_total_mb / 1024 * 10) / 10;
        d._status = deviceStatus(d);
        return d;
      }

      // Initial full fetch from Supabase
      RS.supa.from('machine_status').select('*').then(function (res) {
        if (res.error) { console.warn('[Supa] machine_status fetch:', res.error.message); }
        RS.devices = {};
        _hostCanonCache = {}; // device list changed — stale prefix-match results invalid
        (res.data || []).forEach(function (d) {
          RS.devices[d.hostname] = _normSupa(d);
          _trackOnlineFrom(d.hostname, RS.devices[d.hostname]._status, d.last_heartbeat || d.last_seen);
        });
        updateFleetBadges();
        if (RS.route === 'r-dashboard') renderDashboard();
        if (RS.route === 'r-alerts') renderAlerts();

        // Build machine→branch_id map.
        // Primary: machine_status.branch_id already in RS.devices (zero extra queries).
        // Fallback: query logs table for any device that still has no branch_id.
        RS._devBranchMap = {};
        var _hostnames = Object.keys(RS.devices);

        // Step 1 — populate from machine_status (already fetched above)
        _hostnames.forEach(function (h) {
          var bid = RS.devices[h] && RS.devices[h].branch_id;
          if (bid) RS._devBranchMap[h.toLowerCase()] = bid.toLowerCase();
        });

        // Step 2 — fallback: query logs for devices still missing a branch_id
        var _missing = _hostnames.filter(function (h) { return !RS._devBranchMap[h.toLowerCase()]; });
        if (!RS.supa || !_missing.length) {
          if (RS.route === 'r-devices') renderDevices();
        } else {
          var _pending = _missing.length;
          _missing.forEach(function (h) {
            RS.supa.from('logs').select('branch_id')
              .eq('machine', h)      // exact match uses idx_logs_machine_timestamp (ilike timed out: 500)
              .not('branch_id', 'is', null)
              .order('timestamp', { ascending: false })
              .limit(1)
              .then(function (r) {
                if (r.data && r.data[0] && r.data[0].branch_id) {
                  RS._devBranchMap[h.toLowerCase()] = r.data[0].branch_id.toLowerCase();
                }
              })
              .catch(function () { })
              .finally(function () {
                _pending--;
                if (_pending === 0 && RS.route === 'r-devices') renderDevices();
              });
          });
        }

        // Auto-restore: re-select previously viewed device (or first online) and reload chart.
        // Fixes empty chart on page refresh — RS._selectedDevice is lost on page reload.
        if (RS.route === 'r-dashboard' && !RS._selectedDevice) {
          var savedDev = null;
          try { savedDev = sessionStorage.getItem('rs_sel_dev'); } catch (e) { }
          var autoHost = (savedDev && RS.devices[savedDev]) ? savedDev
            : (Object.values(RS.devices).filter(function (dv) { return dv._status === 'online'; })[0] || {}).id || null;
          if (autoHost) {
            RS._selectedDevice = autoHost;
            try { sessionStorage.setItem('rs_sel_dev', autoHost); } catch (e) { }
            updateSideNodeList();
            updateDashTelemetry();
            updateChartFromDevice(); // draws RAM/DISK donuts + triggers fetchCpuChart internally
          }
        }

        // Firebase bridge: covers v9.3 machines that don't dual-write to Supabase.
        // Compares timestamps — whichever source is more recent wins.
        // Once a machine upgrades to v9.4 and writes to Supabase, Supabase naturally wins.
        if (RS.db) {
          addL(RS.db.collection('machine_status').onSnapshot(function (snap) {
            snap.forEach(function (doc) {
              var fbData = doc.data();
              var fbTs = fbData.last_heartbeat;
              // Firestore SERVER_TIMESTAMP comes back as a Timestamp object
              var fbDate = fbTs ? (fbTs.toDate ? fbTs.toDate()
                : new Date(fbTs.seconds ? fbTs.seconds * 1000 : fbTs))
                : null;
              var existing = RS.devices[doc.id];
              if (existing && existing._source === 'supa') {
                // Only override Supabase entry if Firebase has a NEWER timestamp
                var supTs = existing.last_heartbeat;
                var supDate = supTs ? new Date(supTs) : null;
                if (!fbDate || (supDate && fbDate <= supDate)) return; // Supabase is fresher
              }
              var d = Object.assign({ id: doc.id, _source: 'firebase' }, fbData);
              d._status = deviceStatus(d);
              RS.devices[doc.id] = d;
              _trackOnlineFrom(doc.id, d._status, d.last_heartbeat || d.last_seen);
            });
            updateFleetBadges();
            if (RS.route === 'r-dashboard') renderDashboard();
            if (RS.route === 'r-devices') renderDevices();
            // Alerts tab not refreshed on heartbeat — user refreshes manually via "Refresh Errors"
          }, function (err) {
            console.warn('[Rasumi] Firebase machine_status bridge error:', err.message);
          }));
        }
      });

      // Realtime: fires only on change — no read cost between updates
      var supaChannel = RS.supa.channel('supa-machine-status')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'machine_status' },
          function (payload) {
            var d = Object.assign({}, payload.new || payload.old || {});
            if (!d.hostname) return;
            // Merge with cached entry — without REPLICA IDENTITY FULL, UPDATE events
            // only include the primary key in payload.new, so we must preserve existing fields.
            var existing = RS.devices[d.hostname] || {};
            RS.devices[d.hostname] = _normSupa(Object.assign({}, existing, d));
            _trackOnlineFrom(d.hostname, RS.devices[d.hostname]._status, RS.devices[d.hostname].last_heartbeat || RS.devices[d.hostname].last_seen);
            updateFleetBadges();
            if (RS.route === 'r-dashboard') renderDashboard();
            if (RS.route === 'r-devices') renderDevices();
            if (RS.route === 'r-release') rRefreshFleetStatus();
            // Alerts tab not refreshed on heartbeat — avoids ~5s re-render loop
          }
        ).subscribe(function (status) {
          if (status === 'SUBSCRIBED') {
            var fbStatus = document.getElementById('r-fb-status');
            if (fbStatus) fbStatus.innerHTML =
              '<span style="color:var(--rc-green);font-size:10px;padding:0 21px;display:block">' +
              'Rasumi Apps <span class="r-live-blink">● LIVE</span></span>';
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            console.warn('[Supa] machine_status realtime ' + status + ' - polling fallback active');
            _pollMachineStatus();
          }
        });

      // Safety net: realtime can silently stall (expired token / dropped socket), which left the
      // device list stale until a manual page refresh. Re-read machine_status every 30s and merge
      // it in (no reset of RS.devices), so newly-online devices always appear.
      function _pollMachineStatus() {
        if (!RS.supa || document.hidden) return;
        RS.supa.from('machine_status').select('*').then(function (res) {
          if (res.error || !res.data) return;
          var changed = false;
          res.data.forEach(function (row) {
            if (!row.hostname) return;
            var prev = RS.devices[row.hostname];
            var prevStatus = prev && prev._status;
            var prevHb = prev && prev.last_heartbeat;
            var merged = _normSupa(Object.assign({}, prev || {}, row));
            RS.devices[row.hostname] = merged;
            _trackOnlineFrom(row.hostname, merged._status, merged.last_heartbeat || merged.last_seen);
            if (merged._status !== prevStatus || merged.last_heartbeat !== prevHb) changed = true;
          });
          if (!changed) return;
          updateFleetBadges();
          if (RS.route === 'r-dashboard') renderDashboard();
          if (RS.route === 'r-devices') renderDevices();
          if (RS.route === 'r-release') rRefreshFleetStatus();
        }).catch(function () { });
      }
      var _msPollTimer = setInterval(_pollMachineStatus, 30000);
      addL(function () { clearInterval(_msPollTimer); });

      addL(function () { if (RS.supa) RS.supa.removeChannel(supaChannel); });

      // Realtime: device_releases — fires when agent marks override installed
      var drChannel = RS.supa.channel('supa-device-releases')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'device_releases' },
          function () {
            if (RS.route === 'r-release') rRefreshFleetStatus();
          }
        ).subscribe();
      addL(function () { if (RS.supa) RS.supa.removeChannel(drChannel); });

    } else {
      // Fallback: Firebase onSnapshot only (no Supabase connection)
      addL(RS.db.collection('machine_status').onSnapshot(function (snap) {
        RS.devices = {};
        snap.forEach(function (doc) {
          var d = Object.assign({ id: doc.id }, doc.data());
          d._status = deviceStatus(d);
          RS.devices[doc.id] = d;
          _trackOnlineFrom(doc.id, d._status, d.last_heartbeat || d.last_seen);
        });
        updateFleetBadges();
        if (RS.route === 'r-dashboard') renderDashboard();
        if (RS.route === 'r-devices') renderDevices();
        // Alerts tab not refreshed on heartbeat
      }, function (err) {
        console.warn('[Rasumi] machine_status listener error:', err.message);
      }));
    }

    // ── Badge counts — Supabase (Fasa 6) ─────────────────────────────
    // Switched from Firebase collectionGroup polling → Supabase SELECT COUNT.
    // Zero Firestore reads per poll cycle.
    function _pollBadgeCounts() {
      if (document.visibilityState !== 'visible') return;
      if (!RS.supa) return; // no Supabase yet

      // batch_incomplete_no_file is only genuinely "no action needed" when the
      // claim never made any progress, OR a later run that same day has
      // since finished it off entirely — see _isVibesNoFileExpected() /
      // _vibesTnoUploadedMap() (shared with rLoadVibes's Error Monitor
      // list, so both agree). Needs a parallel `logs` fetch for the
      // cumulative uploaded count.
      // `message` IS needed here, not just detail/timestamp — _isVibesNoFileExpected's
      // primary check (_msgNoFileEvent) reads the normalized message text to catch
      // per-event "0 uploaded, all skipped (no local folder)" rows. Without it this
      // count silently falls back to the weaker day-level cumulative check only, and
      // disagrees with the VIBES Agent tab (which fetches full rows via select('*')).
      var _errQ = RS.supa.from('vibes_errors').select('id, error_type, detail, patient_ic, tuntutan_no, timestamp, message')
        .eq('resolved', false)
        .not('error_type', 'in', '("batch_skip","amount_unresolved","folder_not_found","row_skip_portal_lag")')
        .or('error_type.neq.batch_incomplete,detail->>still_unfinished.gt.0')
        .limit(500);
      var _logsQ = RS.supa.from('logs').select('job_info,status,timestamp')
        .eq('app_name', 'VIBES').not('job_group_id', 'is', null)
        .order('timestamp', { ascending: false }).limit(2000);

      Promise.all([_errQ, _logsQ]).then(function (results) {
          var res = results[0], logRes = results[1];
          var rows = (res && res.data) || [];
          var tnoUploadedMap = _vibesTnoUploadedMap((logRes && logRes.data) || []);
          var cnt = 0, realCnt = 0, noFileCnt = 0;
          for (var i = 0; i < rows.length; i++) {
            var r = rows[i];
            // Same normalization rLoadVibes applies before classifying — raw
            // (pre-normalization) message text won't match _msgNoFileEvent's pattern.
            var _rt = (r.error_type || r.category || '').toLowerCase();
            if (_rt === 'batch_incomplete' || _rt === 'batch_incomplete_no_file') {
              r = Object.assign({}, r, { message: _normBatchMsg(r.message, _rt) });
            }
            if (_isVibesNoFileExpected(r, tnoUploadedMap)) continue;
            cnt++;
            // Split for the dashboard KPI card: batch_incomplete_no_file rows
            // that reach here are genuinely stuck (partial upload, missing
            // local folder, no later run finished them off) — that's a
            // pending admin ACTION, not an app/bot bug. Everything else is a
            // real error. See _vibesCardDisplay() for how the split is used.
            if (_rt === 'batch_incomplete_no_file') { noFileCnt++; } else { realCnt++; }
          }
          cnt = Math.min(cnt, 51);
          RS.unresolvedVibes = cnt;
          RS.vibesRealErrCount = Math.min(realCnt, 51);
          RS.vibesNoFileActionCount = Math.min(noFileCnt, 51);
          var nb = $r('r-nb-vibes');
          var display = cnt > 50 ? '50+' : (cnt || '');
          if (nb) { nb.textContent = display; nb.style.display = cnt ? '' : 'none'; }
          updateAlertBadge();
          if (RS.route === 'r-dashboard') renderDashboard();
          // Note: do NOT call renderAlerts() here — it collapses expanded rows.
          // Badge number already updated via updateAlertBadge() above.
        }).catch(function () { });

      RS.supa.from('renamer_docs').select('id', { count: 'exact', head: true })
        .in('status', ['wrong_read', 'failed', 'skipped']).limit(51)
        .then(function (res) {
          var cnt = Math.min(res.count || 0, 51);
          RS.unresolvedRenamer = cnt;
          var nb = $r('r-nb-renamer');
          var display = cnt > 50 ? '50+' : (cnt || '');
          if (nb) { nb.textContent = display; nb.style.display = cnt ? '' : 'none'; }
          updateAlertBadge();
        }).catch(function () { });

      RS.supa.from('vims_results').select('id', { count: 'exact', head: true })
        .eq('status', 'skipped').limit(51)
        .then(function (res) {
          var cnt = Math.min(res.count || 0, 51);
          RS.unresolvedVims = cnt;
          var nb = $r('r-nb-vims');
          var display = cnt > 50 ? '50+' : (cnt || '');
          if (nb) { nb.textContent = display; nb.style.display = cnt ? '' : 'none'; }
          updateAlertBadge();
        }).catch(function () { });

      RS.supa.from('app_errors').select('id', { count: 'exact', head: true })
        .eq('fix_status', 'unfixed').limit(51)
        .then(function (res) {
          var cnt = Math.min(res.count || 0, 51);
          RS.unresolvedAppErrors = cnt;
          updateAlertBadge();
          // Note: do NOT call renderAlerts() here — it collapses expanded rows.
        }).catch(function () { });
    }
    _pollBadgeCounts(); // immediate first load
    _ntStart();
    RS._badgePollTimer = setInterval(_pollBadgeCounts, 5 * 60 * 1000); // every 5 min
    document.addEventListener('visibilitychange', _pollBadgeCounts);   // refresh on tab focus
    addL(function () {
      if (RS._badgePollTimer) { clearInterval(RS._badgePollTimer); RS._badgePollTimer = null; }
      document.removeEventListener('visibilitychange', _pollBadgeCounts);
    });

    // ── Periodic app stats refresh (every 60s) ──
    loadAppStats();
    loadGlobalTodayStats();
    RS._appStatsInterval = setInterval(function () { loadAppStats(); loadGlobalTodayStats(); }, 60000);

    // ── Seed recent logs for activity feed (Supabase, Fasa 6) ──
    if (RS.supa) {
      RS.supa.from('logs').select('*').order('timestamp', { ascending: false }).limit(60)
        .then(function (res) {
          var filtered = (res.data || []).filter(function (x) {
            var st = (x.status || '').toUpperCase();
            return st !== 'FINISH' && st !== 'FINISHED';
          });
          var seen = {};
          RS._recentLogs = filtered.filter(function (x) {
            var key = (x.machine || '') + '|' + (x.app_name || '?') + '|' + (x.file_name || x.activity_name || '');
            if (seen[key]) return false;
            seen[key] = true;
            return true;
          });
        }).catch(function () { });
    }
  }

  // ── SYSTEM ALERT in-memory store (proactive monitoring alerts) ──────────────
  var _sysAlerts = [];         // [{ts, machine, lvl, msg}] — latest first, max 50
  var _sysAlertUnread = 0;          // unread count; reset when bell dropdown opened
  var _lastAlertKey = {};         // dedup: "machine|msg" → epoch ms of last push
  var _sysAlertInitMs = Date.now() + 3000; // suppress toasts during 3s init replay window
  var _sysAlertMap = {};   // dedup: "machine|TYPE" → {el, count} for live terminal entries
  var _appLogMap = {};     // dedup: "machine|App" or "machine|App|File" → {el} for live terminal entries

  function _pushSystemAlert(e) {
    var lvl = (e.status || '').toUpperCase();   // 'CRITICAL' | 'WARNING'
    var machine = e.machine || e.branch_id || '?';
    var msg = e.file_name || e.status || 'System Alert';
    var ts = e.timestamp || new Date().toISOString();

    // Age check — events older than 5 min are historical replay, not live
    var evtMs = 0;
    try { evtMs = ts ? new Date(ts).getTime() : 0; } catch (ex) { evtMs = 0; }
    var isStale = evtMs > 0 && (Date.now() - evtMs) > 5 * 60 * 1000;

    // Dedup — same machine + message within 90 s treated as one event
    var key = machine + '|' + msg;
    var now = Date.now();
    var isNew = !_lastAlertKey[key] || (now - _lastAlertKey[key]) >= 90000;
    _lastAlertKey[key] = now;

    // Push to store (always, so bell shows running history)
    // One row per device + level: a repeat only bumps its counter, refreshes the time/message and moves it to the top
    var prev = null;
    for (var si = 0; si < _sysAlerts.length; si++) { if (_sysAlerts[si].machine === machine && _sysAlerts[si].lvl === lvl) { prev = _sysAlerts.splice(si, 1)[0]; break; } }
    _sysAlerts.unshift({ ts: ts, machine: machine, lvl: lvl, msg: msg, count: (prev ? (prev.count || 1) : 0) + 1 });
    if (_sysAlerts.length > 50) _sysAlerts.pop();

    // Toast only for genuinely new, non-stale, post-init events
    var withinInitWindow = Date.now() < _sysAlertInitMs;
    if (isNew && !isStale && !withinInitWindow) {
      _sysAlertUnread++;
      updateAlertBadge();
      if (lvl === 'CRITICAL') {
        rToast('🔴 CRITICAL — ' + machine + ': ' + msg, 'error', 8000);
      } else {
        rToast('⚠️ WARNING — ' + machine + ': ' + msg, 'warn', 5000);
      }
    } else if (isNew && !isStale && withinInitWindow) {
      // Still count as unread even during init window — just no toast
      _sysAlertUnread++;
      updateAlertBadge();
    }

    _updateNotifDropdown();
  }

  // Remove all live terminal entries belonging to a device (call on offline)
  function _clearSysAlerts(hostname) {
    var term = $r('r-terminal');
    Object.keys(_sysAlertMap).forEach(function (key) {
      if (key.indexOf(hostname + '|') === 0) {
        var entry = _sysAlertMap[key];
        if (entry && entry.el && term && term.contains(entry.el)) entry.el.remove();
        delete _sysAlertMap[key];
      }
    });
    // Clear app log map for this host
    Object.keys(_appLogMap).forEach(function (key) {
      if (key.indexOf(hostname + '|') === 0) {
        var entry = _appLogMap[key];
        if (entry && entry.el && term && term.contains(entry.el)) entry.el.remove();
        delete _appLogMap[key];
      }
    });
  }

  // ── PERSISTENT ADMIN NOTIFICATIONS (admin_notifications table) ──────────────
  // Server-side alerts (lockouts, secret expiry, failed invites, device offline,
  // admin role changes…) survive refresh and are written even while the console
  // is closed. P1 = red, P2 = amber, P3 = info.
  var _nt = { items: [], unread: 0, p1: 0, started: false, seen: null, ch: null, timer: null };
  var _NT_ICON = { security: 'fa-user-lock', provider: 'fa-key', system: 'fa-envelope-circle-check', device: 'fa-desktop', account: 'fa-user-plus', connection: 'fa-plug-circle-exclamation' };

  function _ntAgo(ts) {
    var s = Math.max(0, (Date.now() - new Date(ts).getTime()) / 1000);
    if (s < 60) return 'now';
    if (s < 3600) return Math.floor(s / 60) + 'm';
    if (s < 86400) return Math.floor(s / 3600) + 'h';
    return Math.floor(s / 86400) + 'd';
  }
  function _ntCol(sev) { return sev === 'p1' ? 'var(--rc-red,#ef4444)' : sev === 'p2' ? 'var(--rc-warn,#f59e0b)' : 'var(--text-muted)'; }

  function _ntLoad(notify) {
    if (!RS.supa) return Promise.resolve();
    return RS.supa.rpc('rpc_notif_list', { p_limit: 60 }).then(function (r) {
      var d = r && r.data;
      if (!d || !d.success) return;
      var firstLoad = _nt.seen === null;
      var prev = _nt.seen || {};
      var seen = {};
      d.items.forEach(function (it) {
        seen[it.id] = 1;
        if (!firstLoad && !prev[it.id] && it.severity !== 'p3') {
          rToast((it.severity === 'p1' ? '🔴 ' : '⚠️ ') + it.title, it.severity === 'p1' ? 'error' : 'warn', it.severity === 'p1' ? 10000 : 6000);
        }
      });
      _nt.seen = seen;
      _nt.items = d.items; _nt.unread = d.unread || 0; _nt.p1 = d.open_p1 || 0;
      updateAlertBadge();
      _ntPagePaint();
    }).catch(function () { });
  }

  // Alerts page list + its "(n open)" title. While a resolved row is sliding out, a realtime reload must not replace the
  // list under it (that cut the animation off): the repaint waits until the slide has finished.
  function _ntTitleHtml() {
    return _nt.items.length + ' open' + (_nt.p1 ? ', ' + _nt.p1 + ' critical' : '');
  }
  function _ntPagePaint() {
    if (RS.route !== 'r-alerts') return;
    if (_nt.sliding) { _nt.repaint = true; return; }
    var el = document.getElementById('r-nt-page'); if (el) _llSet(el, _ntRows(30, true));
    var t = document.getElementById('r-nt-count'); if (t) t.textContent = _ntTitleHtml();
  }

  function _ntStart() {
    if (_nt.started || !RS.supa) return;
    _nt.started = true;
    _ntLoad();
    try {
      _nt.ch = RS.supa.channel('supa-admin-notifications')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'admin_notifications' }, function () { _ntLoad(); })
        .subscribe();
    } catch (e) { }
    _nt.timer = setInterval(_ntLoad, 60 * 1000);   // fallback if realtime drops
    _ntWaLoad();
  }

  // WhatsApp on/off for the system (connection) alerts — store_app_settings.sys_alert_wa
  function _ntWaHtml() {
    if (_nt.wa === undefined || _nt.wa === null) return '';
    var on = !!_nt.wa;
    return '<span style="margin-left:auto;display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:500;color:var(--text-muted)" title="WhatsApp for system alerts. Off: alerts still show here, no WhatsApp is sent.">' +
      '<i class="fa-brands fa-whatsapp" style="font-size:13px;color:' + (on ? '#25d366' : 'var(--text-muted)') + '"></i>' +
      'WhatsApp ' + (on ? 'on' : 'off') +
      '<button type="button" onclick="event.stopPropagation();window._rNtWaToggle()" aria-label="WhatsApp system alerts" style="width:32px;height:18px;border-radius:9px;border:none;padding:0;cursor:pointer;position:relative;background:' + (on ? '#22c55e' : 'rgba(148,163,184,.45)') + '">' +
      '<span style="position:absolute;top:2px;left:' + (on ? '16px' : '2px') + ';width:14px;height:14px;border-radius:50%;background:#fff;transition:left .15s"></span></button></span>';
  }
  // Store auto settings (owner 27/11/2026): WhatsApp send window + branches with auto key-in of receipts OFF
  function _ntAutoHtml() {
    if (!_nt.auto) return '';
    var off = (_nt.auto.autokeyin_off || '').toUpperCase().split(/[,; ]+/).filter(Boolean);
    var chips = ['FVKL', 'FVL', 'FVT', 'FVG', 'RSA'].map(function (b) {
      var on = off.indexOf(b) < 0;
      return '<button type="button" onclick="event.stopPropagation();window._rAutoKey(\'' + b + '\')" title="Auto key-in receive at ' + b + ': ' + (on ? 'on' : 'off') + '" style="border:none;border-radius:8px;padding:1px 6px;margin-left:3px;font-size:10px;font-weight:700;cursor:pointer;background:' + (on ? 'rgba(34,197,94,.22)' : 'rgba(148,163,184,.25)') + ';color:' + (on ? '#16a34a' : 'var(--text-muted)') + '">' + b + '</button>';
    }).join('');
    var w = _nt.auto.wa_window || '24h';
    return '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px;color:var(--text-muted);padding:4px 10px">' +
      '<span title="4:40 pm, Mon-Fri. Off = the store staff key in their own receipts">Auto key-in</span>' + chips +
      '<span style="margin-left:auto">WhatsApp window</span><select class="r-filter-sel sm" onclick="event.stopPropagation()" onchange="window._rWaWin(this.value)">' +
      [['24h', '24 hours'], ['12h', '12 h (8am-8pm)'], ['9h', '9 h (8am-5pm)']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === w ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div>';
  }
  function _ntAutoPaint() { var el = document.getElementById('r-nt-auto'); if (el) el.innerHTML = _ntAutoHtml(); }
  function _ntAutoLoad() {
    if (!RS.supa) return;
    RS.supa.rpc('rpc_store_auto_settings_get').then(function (r) { var d = r && r.data; if (d && d.success) { _nt.auto = d; _ntAutoPaint(); } }).catch(function () { });
  }
  function _ntAutoSave(args, msg) {
    RS.supa.rpc('rpc_store_auto_settings_set', args).then(function (r) {
      var d = r && r.data;
      if (d && d.success) { _nt.auto = d; _ntAutoPaint(); rToast(msg, 'success', 2500); } else rToast('Could not save: ' + ((d && d.reason) || 'error'), 'error', 4000);
    }).catch(function () { rToast('Could not save the setting', 'error', 4000); });
  }
  window._rAutoKey = function (b) {
    if (!_nt.auto) return;
    var off = (_nt.auto.autokeyin_off || '').toUpperCase().split(/[,; ]+/).filter(Boolean);
    var i = off.indexOf(b); if (i >= 0) off.splice(i, 1); else off.push(b);
    _ntAutoSave({ p_autokeyin_off: off }, 'Auto key-in ' + b + ' ' + (i >= 0 ? 'on' : 'off'));
  };
  window._rWaWin = function (w) { _ntAutoSave({ p_wa_window: w }, 'WhatsApp window: ' + w); };

  function _ntWaPaint() { var el = document.getElementById('r-nt-wa'); if (el) el.innerHTML = _ntWaHtml(); }
  function _ntWaLoad() {
    if (!RS.supa) return;
    _ntAutoLoad();
    RS.supa.rpc('rpc_sys_alert_wa_get').then(function (r) {
      var d = r && r.data; if (d && d.success) { _nt.wa = !!d.on; _ntWaPaint(); }
    }).catch(function () { });
  }
  window._rNtWaToggle = function () {
    if (!RS.supa || _nt.wa === undefined || _nt.wa === null) return;
    var want = !_nt.wa;
    RS.supa.rpc('rpc_sys_alert_wa_set', { p_on: want }).then(function (r) {
      var d = r && r.data;
      if (d && d.success) { _nt.wa = !!d.on; _ntWaPaint(); rToast(want ? 'WhatsApp system alerts on' : 'WhatsApp system alerts off', want ? 'success' : 'warn', 3000); }
      else rToast('Could not change the WhatsApp setting', 'error', 4000);
    }).catch(function () { rToast('Could not change the WhatsApp setting', 'error', 4000); });
  };

  function _llSet(el, html) { if (window.LiveList) LiveList.render(el, html); else el.innerHTML = html; }

  function _ntRows(max, big) {
    if (!_nt.items.length) return '<div style="padding:10px;text-align:center;font-size:11px;color:var(--text-muted)">No open notifications</div>';
    return _nt.items.slice(0, max).map(function (it) {
      var col = _ntCol(it.severity);
      var ic = _NT_ICON[it.category] || 'fa-bell';
      var unread = !it.read_at;
      return '<div data-nt="' + it.id + '" data-key="nt' + it.id + '" onclick="window._rNtRead(' + it.id + ')" ondblclick="window._rNtResolve(' + it.id + ')" title="Double-click to dismiss" style="user-select:none;cursor:default;overflow:hidden;padding:6px 10px;border-bottom:1px solid var(--glass-border);display:flex;gap:8px;align-items:flex-start;' +
        (unread ? 'background:rgba(239,68,68,.06);border-left:3px solid ' + col : 'border-left:3px solid transparent') + '">' +
        '<i class="fa-solid ' + ic + '" style="color:' + col + ';margin-top:2px;font-size:11px;flex-shrink:0"></i>' +
        '<div style="flex:1;min-width:0">' +
        '<div style="font-size:' + (big ? 12 : 10.5) + 'px;font-weight:' + (unread ? 700 : 500) + ';color:' + col + '">' + esc(it.title) + '</div>' +
        (it.body ? '<div style="font-size:' + (big ? 11 : 9.5) + 'px;color:var(--text-muted);margin-top:1px;' + (big ? '' : 'white-space:normal') + '">' + esc(it.body) + '</div>' : '') +
        '<div style="display:flex;gap:6px;margin-top:4px;align-items:center">' +
        // only real actions (unlock_* / revoke_signup:) get a button; system alerts carry a hint text in "action"
        (_ntDoable(it.action) ? '<button onclick="event.stopPropagation();window._rNtAction(' + it.id + ')" style="background:' + col + ';color:#fff;border:0;border-radius:4px;padding:2px 9px;font-size:9.5px;font-weight:600;cursor:pointer">' + (String(it.action).indexOf('revoke_signup:') === 0 ? '<i class="fa-solid fa-user-xmark"></i> Revoke' : '<i class="fa-solid fa-lock-open"></i> Unlock') + '</button>'
          : (it.action ? '<span style="font-size:9.5px;color:var(--text-muted);flex:1;min-width:0" title="' + esc(it.action) + '"><i class="fa-solid fa-wrench"></i> ' + esc(it.action) + '</span>' : '')) +
        '<button onclick="event.stopPropagation();window._rNtResolve(' + it.id + ')" style="background:none;border:1px solid var(--glass-border);color:var(--text-muted);border-radius:4px;padding:2px 8px;font-size:9.5px;cursor:pointer">Resolve</button>' +
        '</div></div>' +
        '<span style="font-size:9px;color:var(--text-muted);opacity:.7;flex-shrink:0">' + _ntAgo(it.created_at) + '</span></div>';
    }).join('');
  }

  // Row slides out to the right, then collapses; the bell panel stays open.
  function _ntSlideOut(id, done) {
    _nt.sliding = (_nt.sliding || 0) + 1;
    _rowSlide('[data-nt="' + id + '"]', function () {
      // the slid rows stay collapsed (0 height) until the list is repainted below, so nothing jumps back
      _nt.sliding = Math.max(0, _nt.sliding - 1);
      done();
      if (!_nt.sliding && _nt.repaint) { _nt.repaint = false; _ntPagePaint(); }
    });
  }
  function _rowSlide(sel, done) {
    var rows = document.querySelectorAll(sel);
    if (!rows.length) { done(); return; }
    Array.prototype.forEach.call(rows, function (el) {
      el.style.maxHeight = el.offsetHeight + 'px';
      el.style.transition = 'transform .3s ease, opacity .3s ease, max-height .3s ease .12s, padding .3s ease .12s, border-width .3s ease .12s';
      void el.offsetHeight;
      el.style.transform = 'translateX(110%)'; el.style.opacity = '0';
      el.style.maxHeight = '0'; el.style.paddingTop = '0'; el.style.paddingBottom = '0'; el.style.borderBottomWidth = '0';
    });
    setTimeout(done, 460);
  }
  function _ntDropLocal(id) {
    var it = _nt.items.filter(function (x) { return x.id === id; })[0];
    if (it && !it.read_at) _nt.unread = Math.max(0, (_nt.unread || 0) - 1);
    _nt.items = _nt.items.filter(function (x) { return x.id !== id; });
    updateAlertBadge();
  }
  function _ntDoable(a) { return /^(unlock_store|unlock_po2fa|unlock_user|unlock_mfa|revoke_signup)(:|$)/.test(String(a || '')); }
  window._rNtAction = function (id) {
    RS.supa.rpc('rpc_notif_action', { p_id: id }).then(function (r) {
      if (r.data && r.data.success) { rToast('Unlocked', 'ok'); _ntSlideOut(id, function () { _ntDropLocal(id); _ntLoad(); }); }
      else { rToast('Action failed', 'error'); _ntLoad(); }
    });
  };
  window._rNtRead = function (id) {                      // clicking a notification marks just that one as read
    var it = _nt.items.filter(function (x) { return x.id === id; })[0];
    if (!it || it.read_at) return;
    it.read_at = new Date().toISOString(); _nt.unread = Math.max(0, (_nt.unread || 0) - 1); updateAlertBadge();
    RS.supa.rpc('rpc_notif_mark_read', { p_ids: [id] }).then(function () { _ntLoad(); });
  };
  // Double-click a warning row: it slides out of the panel (the device/level counter starts again if it comes back)
  window._rSysDismiss = function (key) {
    _rowSlide('[data-sys="' + String(key).replace(/"/g, '\\"') + '"]', function () {
      _sysAlerts = _sysAlerts.filter(function (a) { return (a.machine + '|' + a.lvl) !== key; });
      _sysAlertUnread = Math.min(_sysAlertUnread, _sysAlerts.length);
      updateAlertBadge();
    });
  };
  window._rNtResolve = function (id) {
    var req = RS.supa.rpc('rpc_notif_resolve', { p_ids: [id] });
    _ntSlideOut(id, function () {
      _ntDropLocal(id);
      var t = document.getElementById('r-nt-count'); if (t) t.textContent = _ntTitleHtml();
      req.then(function (r) {
        if (r && r.error) rToast('Could not resolve: ' + r.error.message, 'error', 4000);
        _ntLoad();
      }, function () { rToast('Could not resolve the notification', 'error', 4000); _ntLoad(); });
    });
  };
  window._rNtReadAll = function () { RS.supa.rpc('rpc_notif_mark_read', { p_ids: null }).then(function () { _ntLoad(); }); };
  window._rNtResolveAll = async function () {
    if (!await rConfirm('Resolve all open notifications?')) return;
    var ids = _nt.items.map(function (x) { return x.id; });
    var req = RS.supa.rpc('rpc_notif_resolve', { p_ids: null });
    _nt.sliding = (_nt.sliding || 0) + 1;                // every open row slides out together, then the list repaints
    _rowSlide(ids.map(function (i) { return '[data-nt="' + i + '"]'; }).join(',') || '[data-nt="-"]', function () {
      _nt.sliding = Math.max(0, _nt.sliding - 1); _nt.repaint = false;
      req.then(function () { _ntLoad(); }, function () { _ntLoad(); });
    });
  };

  // Read All / Clear All for the per-category counts (03/12/2026). The counts are open errors in the database, so the
  // menu keeps a per-browser baseline: "read" stops them counting in the bell, "cleared" hides them from this list.
  // Only NEW errors above the baseline show again. Nothing is resolved in the database here.
  function _alBase(k) { try { return JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) { return {}; } }
  function _alSave(k, o) { try { localStorage.setItem(k, JSON.stringify(o)); } catch (e) { } }
  function _alNow() { return { vibes: RS.unresolvedVibes || 0, renamer: RS.unresolvedRenamer || 0, vims: RS.unresolvedVims || 0, app: RS.unresolvedAppErrors || 0 }; }
  function _alAdj(k) {   // a baseline never stays above the real count (errors fixed -> new ones count again)
    var b = _alBase(k), n = _alNow(), ch = false;
    Object.keys(b).forEach(function (x) { if ((b[x] || 0) > (n[x] || 0)) { b[x] = n[x] || 0; ch = true; } });
    if (ch) _alSave(k, b); return b;
  }
  window._rAlReadAll = function () {
    _alSave('rs_alert_read', _alNow());
    _sysAlertUnread = 0;
    if (RS.supa && _nt.unread) RS.supa.rpc('rpc_notif_mark_read', { p_ids: null }).then(function () { _ntLoad(); });
    updateAlertBadge();
    rToast('All alerts marked as read', 'success', 1800);
  };

  function _updateNotifDropdown() {
    var list = document.getElementById('notif-dropdown-list');
    if (!list) return;
    var _clr = _alAdj('rs_alert_cleared'), _rd = _alAdj('rs_alert_read');
    // Per-category unresolved counts — the SAME numbers updateAlertBadge()
    // sums into the bell's total badge. Previously this dropdown only ever
    // rendered _sysAlerts, so the badge could show a nonzero total (e.g. 12
    // open VIBES errors) while the dropdown said "No new alerts". Surfacing
    // them here reuses the counts _pollBadgeCounts() already fetched — no
    // extra query needed.
    var cats = [
      { k: 'vibes', n: RS.unresolvedVibes, label: 'VIBES Agent', route: 'r-vibes', icon: 'fa-file-arrow-up' },
      { k: 'renamer', n: RS.unresolvedRenamer, label: 'Renamer', route: 'r-renamer', icon: 'fa-file-signature' },
      { k: 'vims', n: RS.unresolvedVims, label: 'VIMS Agent', route: 'r-vims', icon: 'fa-magnifying-glass-chart' },
      { k: 'app', n: RS.unresolvedAppErrors, label: 'App Errors', route: 'r-alerts', icon: 'fa-triangle-exclamation' }
    ].filter(function (c) { return c.n > (_clr[c.k] || 0); });
    var summaryHtml = cats.map(function (c) {
      return '<div class="dropdown-item" onclick="rNav(\'' + c.route + '\');document.getElementById(\'notif-dropdown\').classList.add(\'hidden\')" ' +
        'style="display:flex;align-items:center;gap:7px;padding:5px 12px;cursor:pointer">' +
        '<i class="fa-solid ' + c.icon + '" style="color:var(--rc-warn,#f59e0b);flex-shrink:0;font-size:11px"></i>' +
        '<span style="flex:1;font-size:10px;color:var(--rc-text,#e2e8f0)">' + esc(c.label) + '</span>' +
        '<span style="font-size:10px;font-weight:700;color:' + (c.n > (_rd[c.k] || 0) ? 'var(--rc-warn,#f59e0b)' : 'var(--text-muted)') + '" title="' + (c.n > (_rd[c.k] || 0) ? 'New since you last read' : 'Read') + '">' + (c.n > 50 ? '50+' : c.n) + '</span>' +
        '</div>';
    }).join('');

    if (!cats.length && !_sysAlerts.length && !_nt.items.length) {
      list.innerHTML = '<div style="padding:10px;text-align:center;font-size:11px;color:var(--text-muted)">No new alerts</div>';
      return;
    }
    var ntHtml = _nt.items.length ? _ntRows(8, false) : '';
    summaryHtml = ntHtml + (ntHtml && summaryHtml ? '<div class="dropdown-sep"></div>' : '') + summaryHtml;
    var html = summaryHtml + (summaryHtml && _sysAlerts.length ? '<div class="dropdown-sep"></div>' : '');
    var recent = _sysAlerts.slice(0, 5);
    for (var i = 0; i < recent.length; i++) {
      var a = recent[i];
      var isCrit = a.lvl === 'CRITICAL';
      var col = isCrit ? 'var(--rc-red,#ef4444)' : 'var(--rc-warn,#f59e0b)';
      var icon = isCrit ? 'fa-circle-exclamation' : 'fa-triangle-exclamation';
      html +=
        '<div data-sys="' + esc(a.machine + '|' + a.lvl) + '" data-key="sys' + esc(a.machine + '|' + a.lvl) + '" ondblclick="window._rSysDismiss(this.getAttribute(\'data-sys\'))" title="Double-click to dismiss" style="user-select:none;overflow:hidden;padding:4px 10px;border-bottom:1px solid var(--glass-border);display:flex;align-items:center;gap:7px">' +
        '<i class="fa-solid ' + icon + '" style="color:' + col + ';flex-shrink:0;font-size:11px"></i>' +
        '<div style="flex:1;min-width:0">' +
        '<div style="font-size:10px;color:' + col + ';font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
        esc(a.lvl) + ' — ' + esc(a.machine) +
        ((a.count || 1) > 1 ? ' <span style="background:' + col + ';color:#fff;border-radius:8px;padding:0 6px;font-size:9px;margin-left:4px">&times;' + a.count + '</span>' : '') +
        '</div>' +
        '<div style="font-size:9px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
        esc(a.msg) +
        '</div>' +
        '</div>' +
        '<div style="font-size:9px;color:var(--text-muted);opacity:0.55;flex-shrink:0">' + _fmtTime(a.ts) + '</div>' +
        '</div>';
    }
    _llSet(list, html);   // new alerts slide in, gone ones slide out (live_list.js)
  }

  function updateAlertBadge() {
    var _rd = _alAdj('rs_alert_read'), _n = _alNow();
    var tot = Object.keys(_n).reduce(function (t, k) { return t + Math.max(0, _n[k] - (_rd[k] || 0)); }, 0) + _sysAlertUnread + (_nt.unread || 0);
    var na = $r('r-nb-alerts');
    if (na) { na.textContent = tot > 99 ? '99+' : (tot || ''); na.classList.toggle('hidden', !tot); na.style.display = tot ? '' : 'none'; }
    // Keep the dropdown's per-category summary in sync with the badge total
    // it's built from — every caller of updateAlertBadge() (the 4 badge-count
    // callbacks in _pollBadgeCounts, plus system alert pushes) now also
    // refreshes what the dropdown shows, reusing the same RS.unresolved*
    // numbers rather than issuing any new query.
    _updateNotifDropdown();
  }

  // Expose alert helpers to global scope (needed by inline onclick attributes)
  window._rBellClick = function () {
    _sysAlertUnread = 0;
    if (RS.supa) _ntLoad();
    updateAlertBadge();
  };
  window._rClearSysAlerts = function () {
    if (_nt.items.length) window._rNtResolveAll();
    _alSave('rs_alert_cleared', _alNow()); _alSave('rs_alert_read', _alNow());
    _sysAlerts = [];
    _sysAlertUnread = 0;
    updateAlertBadge();
    _updateNotifDropdown();
    renderAlerts();
    rToast('List cleared. Open errors are still in Alerts.', 'success', 2200);
  };

  // ── Client-side sort helper ───────────────────────────────
  function sortByTs(docs, field) {
    field = field || 'timestamp';
    return docs.slice().sort(function (a, b) {
      var ta = a[field]; var tb = b[field];
      var da = ta ? (ta.toDate ? ta.toDate() : new Date(ta.seconds ? ta.seconds * 1000 : ta)) : new Date(0);
      var db2 = tb ? (tb.toDate ? tb.toDate() : new Date(tb.seconds ? tb.seconds * 1000 : tb)) : new Date(0);
      return db2 - da; // desc
    });
  }

  // ── Global today stats — same grouping logic as Log Explorer ──
  function loadGlobalTodayStats() {
    if (!RS.supa) return;
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var todayIso = today.toISOString();
    var todayDateStr = today.getFullYear() + '-' +
      String(today.getMonth() + 1).padStart(2, '0') + '-' +
      String(today.getDate()).padStart(2, '0');

    function _isToday(ts) {
      if (!ts) return false;
      var d = new Date(ts);
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' +
        String(d.getDate()).padStart(2, '0') === todayDateStr;
    }

    function _commit(logMap, machineSet) {
      var groups = {};
      Object.values(logMap).forEach(function (d) {
        if (d.machine) d.machine = _canonHost(d.machine); // resolve NetBIOS-truncated Vibes hostname
        var gid = d.job_group_id ||
          ((d.machine || '') + '|' + (d.app_name || '') + '|' + (d.branch_id || '') + '|' + (d.timestamp || '').substring(0, 13));
        if (!groups[gid]) groups[gid] = {
          hasFail: false, hasCancelled: false, hasNonProc: false, hasTodayRow: false,
          hasCompleted: false, hasFinishWork: false, _machine: d.machine || ''
        };
        var st = (d.status || '').toUpperCase();
        if (st === 'FAILED' || st === 'ERROR') groups[gid].hasFail = true;
        if (st === 'CANCELLED') groups[gid].hasCancelled = true;
        if (st !== 'PROCESSING') groups[gid].hasNonProc = true;
        if (st === 'COMPLETED') groups[gid].hasCompleted = true;
        // Same "FINISH log reporting actual work" carve-out Log Explorer's
        // own phantom-session filter uses (_processAndRenderLogs) — a
        // FINISH status row whose job_info.total_files > 0 counts as real
        // work even with no separate COMPLETED row.
        if (st === 'FINISH' && d.job_info && d.job_info.total_files > 0) groups[gid].hasFinishWork = true;
        // A job_group_id can be REUSED across different calendar days (e.g.
        // a VIBES claim retried days apart keeps the same gid — confirmed
        // via SQL: "09/26 (BALQIS) KL" has rows on both 02/09 and 03/09).
        // P2 below deliberately fetches every row ever logged under a
        // gid seen today, with no date bound (needed to catch null-ts
        // FAILED rows sharing that gid). That means logMap can contain
        // OLD rows for a gid alongside today's — tracking a single
        // earliest "_start" timestamp let an old row silently win and
        // make a session that DID run today look like it didn't, since
        // _isToday(_start) tested the wrong (older) date. Tracking
        // "does this gid have AT LEAST ONE row dated today" instead is
        // immune to older rows mixed into the same group.
        if (d.timestamp && _isToday(d.timestamp)) groups[gid].hasTodayRow = true;
      });
      // A session counts as a real run once it has ANY non-PROCESSING row
      // (hasNonProc) — matching Log Explorer's own definition of "done"
      // (_processAndRenderLogs: g._st defaults to COMPLETED unless the
      // session is allProcessing/hasFail/hasCancelled). This used to ALSO
      // require an explicit COMPLETED/FAILED/ERROR/CANCELLED status row
      // (hasCompFail), which silently dropped any session whose only
      // non-PROCESSING row uses a different terminal status string (e.g.
      // "FINISH", which Log Explorer already special-cases elsewhere as
      // finishReportsWork) — exactly why "Runs Today" could read 3 while
      // Log Explorer's own session list for the same day showed 4.
      //
      // BUG FIX: the inverse drift — Log Explorer ALSO drops (and deletes)
      // "phantom" sessions: no FAILED/CANCELLED, not still PROCESSING, but
      // zero real COMPLETED rows and no FINISH-with-work either (stray
      // logs sent after a real job ends, with no actual file outcomes).
      // This function never applied that same filter, so it could count
      // phantom sessions Log Explorer had already dropped — exactly why
      // "Runs Today" read 4 while Log Explorer's own list for the same
      // day showed only 2. A session with any fail/cancel is still always
      // kept regardless (matches Log Explorer: `hasFail || hasCancelled
      // || allProcessing` always survives its phantom filter).
      var sessions = Object.values(groups).filter(function (s) {
        if (!s.hasNonProc) return false;
        if (!s.hasFail && !s.hasCancelled && !s.hasCompleted && !s.hasFinishWork) return false;
        if (s.hasTodayRow) return true;
        // No dated row at all (every row for this gid has a null
        // timestamp) — keep counting a genuine failure tied to a machine
        // that's active today, same fallback as before.
        return (s.hasFail || s.hasCancelled) && !!machineSet[s._machine];
      });
      RS.runsToday = sessions.length;
      RS.failedToday = sessions.filter(function (s) { return s.hasFail || s.hasCancelled; }).length;
      try {
        localStorage.setItem('rs_cache_runs_today', RS.runsToday);
        localStorage.setItem('rs_cache_failed_today', RS.failedToday);
      } catch (e) { }
      if (RS.route === 'r-dashboard') renderDashboard();
    }

    // P1 — today's valid-timestamp logs
    RS.supa.from('logs')
      .select('id,status,job_group_id,machine,app_name,branch_id,timestamp,job_info')
      .gte('timestamp', todayIso)
      .order('timestamp', { ascending: false }).limit(1000)
      .then(function (r1) {
        var logMap = {}, machineSet = {}, gidSet = {}, gids = [], machines = [];
        (r1.data || []).forEach(function (d) {
          if (d.id) logMap[d.id] = d;
          if (d.machine && !machineSet[d.machine]) { machineSet[d.machine] = true; machines.push(d.machine); }
          if (d.job_group_id && !gidSet[d.job_group_id]) { gidSet[d.job_group_id] = true; gids.push(d.job_group_id); }
        });

        if (!machines.length) { _commit(logMap, machineSet); return; }

        // P3 — null-ts logs for today's machines (catches null-ts + null-gid FAILED)
        function doP3() {
          RS.supa.from('logs')
            .select('id,status,job_group_id,machine,app_name,branch_id,timestamp,job_info')
            .is('timestamp', null).in('machine', machines).limit(500)
            .then(function (r3) {
              (r3.data || []).forEach(function (d) { if (d.id) logMap[d.id] = d; });
              _commit(logMap, machineSet);
            })
            .catch(function () { _commit(logMap, machineSet); });
        }

        // P2 — all logs sharing gids from P1 (catches null-ts FAILED with valid gid)
        if (!gids.length) { doP3(); return; }

        RS.supa.from('logs')
          .select('id,status,job_group_id,machine,app_name,branch_id,timestamp,job_info')
          .in('job_group_id', gids).limit(1000)
          .then(function (r2) {
            (r2.data || []).forEach(function (d) { if (d.id) logMap[d.id] = d; });
            doP3();
          })
          .catch(function () { doP3(); });
      }).catch(function () { });
  }

  // ── App Stats (Supabase, Fasa 6) ─────────────────────────
  function loadAppStats() {
    if (!RS.supa) return;
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var todayIso = today.toISOString();

    var pending = RASUMI_APPS.length;
    RASUMI_APPS.forEach(function (app) {
      var names = app.firebaseNames;
      // Fetch last_ts separately (no date filter, just latest 1 record)
      var lastTsPromise = RS.supa.from('logs').select('timestamp')
        .in('app_name', names).order('timestamp', { ascending: false }).limit(1);
      // Count today's runs and errors with server-side date filter — avoids limit(200) truncation
      var todayPromise = RS.supa.from('logs').select('id,status,job_info', { count: 'exact' })
        .in('app_name', names).gte('timestamp', todayIso);
      Promise.all([lastTsPromise, todayPromise]).then(function (results) {
        var lastRow = (results[0].data || [])[0];
        var todayData = results[1].data || [];
        var lastTs = lastRow ? lastRow.timestamp : null;
        // Count sessions (by job_group_id or fallback key) — not individual log entries
        var sessionMap = {};
        todayData.forEach(function (d) {
          if (d.machine) d.machine = _canonHost(d.machine); // resolve NetBIOS-truncated Vibes hostname
          var gid = d.job_group_id ||
            ((d.machine || '') + '|' + (d.app_name || '') + '|' + (d.branch_id || '') + '|' + (d.timestamp || '').substring(0, 13));
          if (!sessionMap[gid]) sessionMap[gid] = { hasFail: false, hasNonProc: false, hasCompleted: false, hasFinishWork: false };
          var st = (d.status || '').toUpperCase();
          if (st === 'FAILED' || st === 'ERROR') sessionMap[gid].hasFail = true;
          if (st !== 'PROCESSING') sessionMap[gid].hasNonProc = true;
          if (st === 'COMPLETED') sessionMap[gid].hasCompleted = true;
          if (st === 'FINISH' && d.job_info && d.job_info.total_files > 0) sessionMap[gid].hasFinishWork = true;
        });
        var allSessions = Object.values(sessionMap);
        // A session counts once it has any non-PROCESSING row — see the
        // matching comment in loadGlobalTodayStats()'s _commit() for why
        // this no longer also requires an explicit COMPLETED/FAILED/ERROR
        // row (that extra gate silently dropped sessions whose terminal
        // status log used a different string, e.g. "FINISH"). It ALSO now
        // excludes phantom sessions (no fail, no real COMPLETED/FINISH-work
        // row) the same way loadGlobalTodayStats()/_commit() does, so this
        // per-app widget doesn't drift from Log Explorer either.
        var todayCnt = allSessions.filter(function (s) {
          if (!s.hasNonProc) return false;
          return s.hasFail || s.hasCompleted || s.hasFinishWork;
        }).length;
        var errCnt = allSessions.filter(function (s) { return s.hasFail; }).length;
        RS.appStats[app.key] = { today: todayCnt, errors: errCnt, last_ts: lastTs };
        pending--;
        if (pending === 0 && RS.route === 'r-dashboard') renderDashboard();
      }).catch(function () { pending--; });
    });
  }

  // ── Router ─────────────────────────────────────────────────
  var LABELS = {
    'r-dashboard': 'Dashboard',
    'r-devices': 'Device Fleet',
    'r-renamer': 'Renamer HQ Trace',
    'r-renamer-fv': 'Renamer FV Logs',
    'r-splitter': 'PDF Splitter Logs',
    'r-studio': 'PDF Studio Logs',
    'r-quick': 'Quick Rename Logs',
    'r-scanify': 'Scanify Logs',
    'r-vibes': 'VIBES Agent',
    'r-vims': 'VIMS Scrape',
    'r-po-auto-email': 'PO Auto Email',
    'r-etender': 'e-Tender',
    'r-logs': 'Log Explorer',
    'r-commands': 'Commands',
    'r-alerts': 'Alerts',
    'r-release': 'Release Management'
  };

  // Data-table tabs that should auto-refresh (same 60s cadence as
  // Dashboard) so RUNNING sessions visibly progress — FILES climbing,
  // END/DURATION filling in, STATUS flipping RUNNING → COMPLETED — without
  // a manual page refresh. Dashboard has its own dedicated interval
  // already (RS._appStatsInterval) and isn't included here.
  function _appSafeId(name) { return name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, ''); }
  var _R_TAB_REFRESH = {
    'r-renamer': function () { window.rLoadRenamer(); },
    'r-renamer-fv': function () { window.rLoadAppLogs(_appSafeId('FV Branch')); },
    'r-splitter': function () { window.rLoadAppLogs(_appSafeId('PDF Splitter')); },
    'r-studio': function () { window.rLoadAppLogs(_appSafeId('PDF Studio')); },
    'r-quick': function () { window.rLoadAppLogs(_appSafeId('Quick Rename')); },
    'r-scanify': function () { window.rLoadAppLogs(_appSafeId('Scanify')); },
    'r-vibes': function () { window.rLoadVibesActivity(); window.rLoadVibes(); },
    'r-po-auto-email': function () { window.rLoadPoAutoEmailActivity(); },
    'r-logs': function () { window.rLoadLogs(); }
  };

  window.rNav = function (route) {
    _stopECG();
    // Only one tab-refresh timer is ever active — clear the previous tab's
    // before setting up (or skipping) one for the newly-navigated route.
    if (RS._tabRefreshTimer) { clearInterval(RS._tabRefreshTimer); RS._tabRefreshTimer = null; }
    RS.route = route;
    try { localStorage.setItem('rs_last_route', route); } catch (e) { }
    // Update horizontal nav active state
    qra('.r-hn-item').forEach(function (el) { el.classList.remove('active'); });
    var activeEl = $r('rni-' + route);
    if (activeEl) activeEl.classList.add('active');
    var lbl = $r('r-route-name');
    if (lbl) lbl.textContent = LABELS[route] || route;
    var view = $r('r-view-area');
    if (!view) return;

    if (!RS.configOk) { showConfigBanner(); return; }

    view.innerHTML = '<div class="r-loading"><span class="r-spin"></span> Loading…</div>';

    if (route.indexOf('r-device:') === 0) {
      renderDeviceDetail(route.replace('r-device:', ''));
      return;
    }
    switch (route) {
      case 'r-dashboard': renderDashboard(); break;
      case 'r-devices': renderDevices(); break;
      case 'r-renamer': renderRenamer(); break;
      case 'r-renamer-fv': renderAppLogs('FV Branch', 'Renamer FV', 'fa-file-invoice'); break;
      case 'r-splitter': renderAppLogs('PDF Splitter', 'PDF Splitter', 'fa-scissors'); break;
      case 'r-studio': renderAppLogs('PDF Studio', 'PDF Studio', 'fa-file-pdf'); break;
      case 'r-quick': renderAppLogs('Quick Rename', 'Quick Rename', 'fa-bolt'); break;
      case 'r-scanify': renderAppLogs('Scanify', 'Scanify', 'fa-camera'); break;
      case 'r-vibes': renderVibes(); break;
      case 'r-vims': renderVims(); break;
      case 'r-po-auto-email': renderPoAutoEmail(); break;
      case 'r-etender': renderEtender(); break;
      case 'r-logs': renderLogs(); break;
      case 'r-commands': renderCommands(); break;
      case 'r-alerts': renderAlerts(); break;
      case 'r-release': renderReleaseMgmt(); break;
    }
    if (_R_TAB_REFRESH[route]) {
      RS._tabRefreshTimer = setInterval(_R_TAB_REFRESH[route], 60000);
    }
  };

  // ── Global Search ──────────────────────────────────────────
  // Debounced so a zero-match "no results" hint doesn't fire on every single
  // keystroke while the user is still mid-typing — only after a short pause.
  var _rSearchNoMatchTimer = null;
  window.rGlobalSearch = function (q) {
    clearTimeout(_rSearchNoMatchTimer);
    if (!q || q.length < 2) return;
    var lq = q.toLowerCase();
    var matches = Object.keys(RS.devices).filter(function (h) { return h.toLowerCase().indexOf(lq) !== -1; });
    if (matches.length === 1) { rNav('r-device:' + matches[0]); return; }
    if (matches.length > 1) { rNav('r-devices'); return; }
    // Zero matches — previously silent (no feedback at all). Search is
    // scoped to device hostnames only (Log Explorer / Commands already have
    // their own dedicated filter UIs for logs/commands), so give an honest
    // "no device found" hint instead of doing nothing.
    _rSearchNoMatchTimer = setTimeout(function () {
      rToast('No device matches "' + q + '"', 'warn', 2500);
    }, 500);
  };

  // ── ECG Heartbeat Animation ──────────────────────────────
  var _ecgAnim = null;
  var _ecgOff = 0;
  var _ECG_PTS = (function () {
    var N = 300, a = [];
    for (var i = 0; i < N; i++) {
      var t = i / N, y = 0;
      // P wave (smooth, small)
      if (t > 0.08 && t < 0.16) y += 0.14 * Math.sin(Math.PI * (t - 0.08) / 0.08);
      // Q (sharp narrow dip)
      if (t > 0.20 && t < 0.218) y -= 0.14 * Math.sin(Math.PI * (t - 0.20) / 0.018);
      // R spike (sharp pointy — narrow window + power 0.3)
      if (t > 0.218 && t < 0.242) {
        var rp = (t - 0.218) / 0.024;
        y += Math.pow(Math.sin(Math.PI * rp), 0.3);
      }
      // S (sharp downward spike — pronounced)
      if (t > 0.242 && t < 0.262) y -= 0.55 * Math.sin(Math.PI * (t - 0.242) / 0.020);
      // T wave (pointy peak — sin^4 narrows the tip)
      if (t > 0.35 && t < 0.50) { var tp = (t - 0.35) / 0.15; y += 0.30 * Math.pow(Math.sin(Math.PI * tp), 4); }
      // Additional P-wave in the middle of the flatline gap (between current beat's T and next beat's P)
      if (t > 0.75 && t < 0.83) y += 0.14 * Math.sin(Math.PI * (t - 0.75) / 0.08);
      a.push(y);
    }
    return a;
  })();

  function _stopECG() {
    if (_ecgAnim) { cancelAnimationFrame(_ecgAnim); _ecgAnim = null; }
  }

  function _startECG() {
    _stopECG();
    function frame() {
      var cv = document.getElementById('r-ecg-canvas');
      if (!cv) { _ecgAnim = null; return; }
      var W = cv.offsetWidth, H = cv.offsetHeight;
      if (!W || !H) { _ecgAnim = requestAnimationFrame(frame); return; }
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      var ctx = cv.getContext('2d');
      var d = RS._selectedDevice ? RS.devices[RS._selectedDevice] : null;
      var online = d && (d.status === 'ONLINE' || d._status === 'online');
      ctx.clearRect(0, 0, W, H);
      // two-level grid: fine (5px) + major (25px) — ECG paper style
      ctx.shadowBlur = 0;
      ctx.lineWidth = 0.5;
      ctx.strokeStyle = 'rgba(255,255,255,0.04)';
      for (var gx = 0; gx <= W; gx += 5) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H); ctx.stroke(); }
      for (var gy = 0; gy <= H; gy += 5) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke(); }
      ctx.strokeStyle = 'rgba(255,255,255,0.10)';
      for (var gx2 = 0; gx2 <= W; gx2 += 25) { ctx.beginPath(); ctx.moveTo(gx2, 0); ctx.lineTo(gx2, H); ctx.stroke(); }
      for (var gy2 = 0; gy2 <= H; gy2 += 25) { ctx.beginPath(); ctx.moveTo(0, gy2); ctx.lineTo(W, gy2); ctx.stroke(); }
      var mid = H * 0.50;
      var amp = H * 0.35;
      var N = _ECG_PTS.length;
      var pps = (N * 1.6) / W;
      if (online) {
        var now = Date.now();
        // baseline wander (slow breathing ~3.2s cycle)
        var wander = amp * 0.06 * Math.sin(now / 3200);
        // beat-to-beat amplitude variation (±9%)
        var beatAmp = amp * (1 + 0.09 * Math.sin(now / 950 + 1.1));
        var dynMid = mid + wander;
        var midX = Math.floor(W * 0.7);
        // pass 1: outer soft glow
        ctx.beginPath();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(34,197,94,0.18)';
        ctx.lineWidth = 8;
        for (var x = 0; x <= W; x++) {
          var yy = dynMid;
          if (x <= midX) {
            var si = Math.floor((_ecgOff + x * pps) % N);
            yy = dynMid - beatAmp * _ECG_PTS[si];
          }
          x === 0 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy);
        }
        ctx.stroke();
        // pass 2: bright inner line with shadow glow
        ctx.beginPath();
        ctx.shadowBlur = 14;
        ctx.shadowColor = '#22c55e';
        ctx.strokeStyle = '#86efac';
        ctx.lineWidth = 1.5;
        for (var x2 = 0; x2 <= W; x2++) {
          var yy2 = dynMid;
          if (x2 <= midX) {
            var si2 = Math.floor((_ecgOff + x2 * pps) % N);
            yy2 = dynMid - beatAmp * _ECG_PTS[si2];
          }
          x2 === 0 ? ctx.moveTo(x2, yy2) : ctx.lineTo(x2, yy2);
        }
        ctx.stroke();
        // blinking dot at lead edge (centered)
        var dotVisible = Math.floor(Date.now() / 400) % 2 === 0;
        if (dotVisible) {
          var dotY = dynMid - beatAmp * _ECG_PTS[Math.floor((_ecgOff + midX * pps) % N)];
          ctx.shadowBlur = 16; ctx.shadowColor = '#22c55e'; ctx.fillStyle = '#4ade80';
          ctx.beginPath(); ctx.arc(midX, dotY, 3, 0, Math.PI * 2); ctx.fill();
        }
        _ecgOff = (_ecgOff + 2) % N;
      } else {
        // flatline (offline) — dim green, still visible
        ctx.shadowBlur = 0;
        ctx.beginPath();
        ctx.strokeStyle = 'rgba(34,197,94,0.35)';
        ctx.lineWidth = 1;
        ctx.moveTo(0, mid); ctx.lineTo(W, mid);
        ctx.stroke();
      }
      _ecgAnim = requestAnimationFrame(frame);
    }
    _ecgAnim = requestAnimationFrame(frame);
  }

  // ── DASHBOARD ──────────────────────────────────────────────
  function renderDashboard() {
    var devs = Object.values(RS.devices);
    var on = devs.filter(function (d) { return d._status === 'online'; }).length;
    var st = devs.filter(function (d) { return d._status === 'stale'; }).length;
    var off = devs.filter(function (d) { return d._status === 'offline'; }).length;

    // Use global session-based counts (same logic as Log Explorer)
    var runsToday = RS.runsToday || 0;
    var errToday = RS.failedToday || 0;

    // Last sync from most recently active device
    var lastSync = '—';
    var allDevs = devs.slice().sort(function (a, b) {
      var ta = a.last_heartbeat || a.last_seen;
      var tb = b.last_heartbeat || b.last_seen;
      var da = ta ? (ta.toDate ? ta.toDate() : new Date(ta.seconds ? ta.seconds * 1000 : ta)) : new Date(0);
      var db2 = tb ? (tb.toDate ? tb.toDate() : new Date(tb.seconds ? tb.seconds * 1000 : tb)) : new Date(0);
      return db2 - da;
    });
    if (allDevs.length) lastSync = fmtElapsed(allDevs[0].last_heartbeat || allDevs[0].last_seen);

    var selId = RS._selectedDevice;
    var selDev = selId ? RS.devices[selId] : null;

    // ── Patch-only update when dashboard DOM already exists (no flicker) ──
    if ($r('r-dash-metrics')) {
      _patchMetric('mc-on', on, 'Online now');
      _patchMetric('mc-off', off, off > 0 ? off + ' need attention' : 'All clear');
      _patchMetric('mc-runs', runsToday, 'Across all apps');
      _patchMetric('mc-err', errToday, 'Check log explorer');
      var _vd = _vibesCardDisplay();
      _patchMetric('mc-vibes', _vd.val, 'Unresolved', _vd.label);
      _patchMetric('mc-total', devs.length, 'Last sync: ' + lastSync);
      // Telemetry title
      var tt = $r('r-tele-title');
      if (tt) tt.innerHTML = '<i class="fa-solid fa-microchip"></i> ACTIVE TELEMETRY' +
        (selId ? ' &mdash; ' + selId : '');
      // Telemetry + health panels
      var tb = $r('r-tele-body'); if (tb) tb.innerHTML = buildTelemetryHTML(selDev);
      var hb = $r('r-health-body'); if (hb) hb.innerHTML = buildHealthHTML(selDev);
      // Recent activity
      var ra = $r('r-recent-act'); if (ra) ra.innerHTML = buildRecentActHTML();
      // App overview inner list
      var ao = $r('r-app-ov-list');
      if (ao) ao.innerHTML = RASUMI_APPS.map(function (app) {
        var stats = RS.appStats[app.key] || {};
        return '<div class="r-app-row" onclick="rNav(\'r-logs\')">' +
          '<i class="fa-solid ' + app.icon + ' r-app-ico"></i>' +
          '<span class="r-app-name">' + app.label + '</span>' +
          '<span class="r-app-cnt">Today: ' + (stats.today || 0) + '</span>' +
          ((stats.errors || 0) > 0 ? '<span class="r-app-err">' + stats.errors + ' err</span>' : '') +
          '</div>';
      }).join('');
      updateSideNodeList();
      return;  // ← skip full DOM rebuild
    }

    // ── Row 1: Metric cards (first full render only) ──
    var _vd0 = _vibesCardDisplay();
    var metricRow =
      '<div class="r-metric-row r-neon-row" id="r-dash-metrics">' +
      neonCard(1, on, 'TOTAL ACTIVE NODES', 'Online now', 'rCardClick(\'mc-on\')', 'mc-on') +
      neonCard(2, off, 'OFFLINE NODES', off > 0 ? off + ' need attention' : 'All clear', 'rCardClick(\'mc-off\')', 'mc-off') +
      neonCard(3, runsToday, 'RUNS TODAY', 'Across all apps', 'rCardClick(\'mc-runs\')', 'mc-runs') +
      neonCard(4, errToday, 'ISSUES TODAY', 'Failed, partial & skipped', 'rCardClick(\'mc-err\')', 'mc-err') +
      neonCard(5, _vd0.val, _vd0.label, 'Unresolved', 'rCardClick(\'mc-vibes\')', 'mc-vibes') +
      neonCard(6, devs.length, 'MACHINES TOTAL', 'Last sync: ' + lastSync, 'rCardClick(\'mc-total\')', 'mc-total') +
      '</div>';

    // ── Active Telemetry panel HTML ──
    var teleHTML = buildTelemetryHTML(selDev);

    // ── Node Health + Live Stream panel ──
    var healthHTML = buildHealthHTML(selDev);

    // ── Row 3 panels ──
    // Recent Activity from RS._recentLogs
    var actHTML = buildRecentActHTML();

    // Command History (last 8)
    var cmdHistHTML = '<div class="r-cmd-hist-feed" id="r-cmd-hist-dash"><div class="r-loading"><span class="r-spin"></span></div></div>';

    // App Overview
    var appOvHTML = '<div id="r-app-ov-list" class="r-app-list">' + RASUMI_APPS.map(function (app) {
      var stats = RS.appStats[app.key] || {};
      return '<div class="r-app-row" onclick="rNav(\'r-logs\')">' +
        '<i class="fa-solid ' + app.icon + ' r-app-ico"></i>' +
        '<span class="r-app-name">' + app.label + '</span>' +
        '<span class="r-app-cnt">Today: ' + (stats.today || 0) + '</span>' +
        ((stats.errors || 0) > 0 ? '<span class="r-app-err">' + stats.errors + ' err</span>' : '') +
        '</div>';
    }).join('') + '</div>';

    var view = $r('r-view-area');
    if (!view) return;
    view.innerHTML =
      metricRow +

      // ── Row 2: 3 columns (Telemetry | Health+ECG | Stream) ──
      '<div class="r-mid-row">' +
      '<div class="r-panel" id="r-tele-panel" style="margin:0">' +
      '<div class="r-panel-title" id="r-tele-title"><i class="fa-solid fa-microchip"></i> ACTIVE TELEMETRY' +
      (selId ? ' &mdash; ' + selId : '') +
      '</div>' +
      '<div id="r-tele-body">' + teleHTML + '</div>' +
      '</div>' +
      '<div style="display:flex;flex-direction:column;min-height:0;overflow:hidden">' +
      '<div class="r-panel" style="margin:0;flex:1;display:flex;flex-direction:column;min-height:0;overflow:hidden">' +
      '<div class="r-panel-title"><i class="fa-solid fa-heart-pulse"></i> NODE HEALTH</div>' +
      '<div id="r-health-body">' + healthHTML + '</div>' +
      '<div class="r-ecg-wrap">' +
      '<canvas id="r-ecg-canvas"></canvas>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="r-panel" style="margin:0;display:flex;flex-direction:column">' +
      '<div class="r-panel-title"><i class="fa-solid fa-terminal"></i> LIVE DATA STREAM<span class="r-live"><i></i>LIVE</span></div>' +
      '<div class="r-flt" id="r-term-flt"><span class="r-f on" data-f="" onclick="rTermFilter(this)">ALL</span><span class="r-f e" data-f="err" onclick="rTermFilter(this)">ERROR</span><span class="r-f w" data-f="warn" onclick="rTermFilter(this)">WARN</span><span class="r-f k" data-f="ok" onclick="rTermFilter(this)">OK</span></div>' +
      '<div class="r-terminal" id="r-terminal" style="flex:1;height:0;min-height:80px"><p class="r-term-line info">Waiting for log events…<span class="r-term-cursor"></span></p></div>' +
      '</div>' +
      '</div>' +

      // ── Row 3: 3 columns (Activity | Command History | App Overview) ──
      '<div class="r-bot-row">' +
      '<div class="r-panel" style="margin:0">' +
      '<div class="r-panel-title"><i class="fa-solid fa-list-check"></i> RECENT ACTIVITY</div>' +
      '<div id="r-recent-act">' + actHTML + '</div>' +
      '</div>' +
      '<div class="r-panel" style="margin:0">' +
      '<div class="r-panel-title"><i class="fa-solid fa-terminal"></i> COMMAND HISTORY</div>' +
      cmdHistHTML +
      '</div>' +
      '<div class="r-panel" style="margin:0">' +
      '<div class="r-panel-title"><i class="fa-solid fa-robot"></i> APP OVERVIEW</div>' +
      appOvHTML +
      '</div>' +
      '</div>' +

      // ── Row 4: 3 Charts ──
      '<div class="r-charts-row">' +
      '<div class="r-chart-box r-chart-cpu-box">' +
      '<div class="r-chart-hdr">' +
      '<div class="r-panel-title" style="border:none;padding:0;margin:0"><i class="fa-solid fa-microchip"></i> CPU USAGE</div>' +
      '<div class="r-chart-tabs">' +
      '<button class="r-ctab" onclick="rCpuRange(\'1H\',this)">1H</button>' +
      '<button class="r-ctab r-ctab-active" onclick="rCpuRange(\'24H\',this)">24H</button>' +
      '<button class="r-ctab" onclick="rCpuRange(\'7D\',this)">7D</button>' +
      '<button class="r-ctab" onclick="rCpuRange(\'1M\',this)">1M</button>' +
      '</div>' +
      '</div>' +
      '<div class="r-cpu-wrap"><canvas id="r-chart-cpu"></canvas><div id="r-cpu-live" class="r-cpu-live" style="display:none"></div></div>' +
      '</div>' +
      '<div class="r-chart-box"><div class="r-panel-title" style="margin-bottom:6px;border:none;padding:0"><i class="fa-solid fa-memory"></i> RAM USAGE 24H</div><canvas id="r-chart-ram"></canvas></div>' +
      '<div class="r-chart-box"><div class="r-panel-title" style="margin-bottom:6px;border:none;padding:0"><i class="fa-solid fa-hard-drive"></i> DISK USAGE 24H</div><canvas id="r-chart-disk"></canvas></div>' +
      '</div>' +

      // ── Row 5: Usage Analytics Chart ──
      '<div class="r-bot-row" style="margin-top:12px">' +
      '<div class="r-panel" style="margin:0;grid-column: 1 / -1">' +
      '<div class="r-panel-title" style="display:flex;align-items:center;gap:8px">' +
      '<i class="fa-solid fa-chart-line"></i> USAGE ANALYTICS' +
      '<div style="margin-left:auto;display:flex;gap:4px;align-items:center">' +
      '<div style="background:rgba(0,0,0,0.3);border-radius:4px;display:flex;padding:2px;margin-right:12px">' +
      '<button class="r-btn-sm" id="d-chart-by-app" style="background:rgba(217,119,87,0.2);border:none" onclick="window.rToggleDashChartType(\'app\')">By App</button>' +
      '<button class="r-btn-sm" id="d-chart-by-dev" style="background:transparent;border:none;opacity:0.6;font-weight:400" onclick="window.rToggleDashChartType(\'dev\')">By Device</button>' +
      '</div>' +
      '<button class="r-btn-sm" id="d-chart-day" style="opacity:0.45;font-weight:400" onclick="window.rToggleDashChartView(\'day\')">Day</button>' +
      '<button class="r-btn-sm" id="d-chart-week" onclick="window.rToggleDashChartView(\'week\')">Week</button>' +
      '<button class="r-btn-sm" id="d-chart-month" style="opacity:0.45;font-weight:400" onclick="window.rToggleDashChartView(\'month\')">Month</button>' +
      '</div>' +
      '</div>' +
      '<div id="d-chart-wrap" style="position:relative;height:220px;margin-top:8px">' +
      '<canvas id="d-usage-canvas" style="display:block"></canvas>' +
      '<div id="d-chart-tooltip" style="display:none;position:absolute;background:rgba(8,12,19,0.97);border:1px solid rgba(255,255,255,0.1);border-radius:6px;padding:8px 12px;font-size:11px;pointer-events:none;z-index:10;line-height:1.9;min-width:140px"></div>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:8px;margin-top:12px">' +
      '<div id="d-chart-legend" style="display:flex;gap:12px;flex-wrap:wrap;flex:1"></div>' +
      '<button class="r-btn-sm" style="background:rgba(255,255,255,0.05);color:var(--rc-text);border-color:var(--rc-border)" onclick="window.rExportDashChart()"><i class="fa-solid fa-file-excel" style="color:#22c55e"></i> Export</button>' +
      '<button class="r-btn-sm" style="background:rgba(255,255,255,0.05);color:var(--rc-text);border-color:var(--rc-border)" onclick="window.rOpenFullReport()"><i class="fa-solid fa-file-lines" style="color:#C4623F"></i> Full Report</button>' +
      '</div>' +
      '</div>' +
      '</div>';

    // Load async: command history + charts
    loadDashCmdHist();
    initDashCharts();
    window.loadDashUsageChart(); // Load the new usage chart

    // Start live stream listener
    startLiveStream();

    // Start ECG animation
    setTimeout(_startECG, 50);
  }

  // Navigate to Log Explorer with a pre-set status filter (no flash — flag set before render)
  window.rOpenFailedLogs = function () {
    RS._pendingLogFilter = 'ISSUE';
    rNav('r-logs');
  };

  // ── Metric card builder ────────────────────────────────────
  function metricCard(cls, val, lbl, icon, sub, route, customOnclick, mid) {
    var hasAction = !!(route || customOnclick);
    var disabled = hasAction && (parseInt(val, 10) || 0) === 0;
    var click = customOnclick ? ' onclick="' + customOnclick + '"'
      : route ? ' onclick="rNav(\'' + route + '\')"' : '';
    var cursor = hasAction ? ' r-metric-card-link' : '';
    var midAttr = mid ? ' data-mid="' + mid + '"' : '';
    var disStyle = disabled ? ' style="opacity:0.4;cursor:not-allowed"' : '';
    return '<div class="r-metric-card ' + cls + cursor + '"' + click + midAttr + disStyle + '>' +
      '<div class="r-metric-label">' + lbl + '</div>' +
      '<div class="r-metric-val">' + val + '</div>' +
      '<div class="r-metric-sub">' + (sub || '') + '</div>' +
      '<i class="fa-solid ' + icon + ' r-metric-icon"></i>' +
      '</div>';
  }

  // ── Neon KPI cards: pure SVG (HD at any DPI, no image files), 260x112 = same height as the old cards ──

  // Inline icons (viewBox 24), drawn in the ring: monitor, cross, play, bug, bolt, server
  var NEON_ICONS = [
    '<rect x="3" y="4" width="18" height="12" rx="1.6" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M8 20h8M12 16v4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
    '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>',
    '<path d="M8 5.5v13l11-6.5z" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/>',
    '<ellipse cx="12" cy="13.5" rx="4.6" ry="6" fill="currentColor"/><circle cx="12" cy="6.2" r="2.4" fill="currentColor"/><path d="M7 11H3.5M7 15H3.5M17 11h3.5M17 15h3.5M8 19l-2 2.4M16 19l2 2.4M9.5 4.5L8 2.5M14.5 4.5L16 2.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    '<path d="M13.5 2L5 13.5h6L9.8 22 19 10h-6z" fill="currentColor"/>',
    '<rect x="4" y="3.5" width="16" height="5.2" rx="1.4" fill="none" stroke="currentColor" stroke-width="2"/><rect x="4" y="9.4" width="16" height="5.2" rx="1.4" fill="none" stroke="currentColor" stroke-width="2"/><rect x="4" y="15.3" width="16" height="5.2" rx="1.4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="7.6" cy="6.1" r=".9" fill="currentColor"/><circle cx="7.6" cy="12" r=".9" fill="currentColor"/><circle cx="7.6" cy="17.9" r=".9" fill="currentColor"/>'
  ];
  // Vector Neon card (viewBox 260x112 = same height as the old dashboard cards). Pure SVG: HD at any DPI, ~2 KB.
  function neonCardSvg(id, c) {
    var col = c.main, hi = c.hi, uid = 'nc' + id;
    return '' +
    '<svg class="nc-svg" viewBox="0 0 260 112" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<defs>' +
      '<radialGradient id="bg' + uid + '" cx="30%" cy="35%" r="85%"><stop offset="0" stop-color="#03060c" stop-opacity=".72"/><stop offset=".55" stop-color="' + col + '" stop-opacity=".07"/><stop offset="1" stop-color="' + col + '" stop-opacity=".34"/></radialGradient>' +
      '<linearGradient id="gl' + uid + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + hi + '" stop-opacity=".75"/><stop offset=".6" stop-color="' + col + '" stop-opacity=".18"/><stop offset="1" stop-color="' + col + '" stop-opacity="0"/></linearGradient>' +
      '<linearGradient id="tl' + uid + '" x1="0" x2="1"><stop offset="0" stop-color="' + hi + '" stop-opacity="0"/><stop offset=".25" stop-color="' + hi + '" stop-opacity=".95"/><stop offset=".8" stop-color="' + hi + '" stop-opacity=".9"/><stop offset="1" stop-color="' + hi + '" stop-opacity="0"/></linearGradient>' +
      '<linearGradient id="wv' + uid + '" x1="0" x2="1"><stop offset="0" stop-color="' + hi + '"/><stop offset="1" stop-color="' + col + '"/></linearGradient>' +
      '<clipPath id="cp' + uid + '"><rect x="4" y="4" width="252" height="104" rx="15"/></clipPath>' +
      '<filter id="g' + uid + '" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="2.6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>' +
      '<filter id="gs' + uid + '" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="1.3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>' +
      '<filter id="gb' + uid + '" x="-30%" y="-60%" width="160%" height="220%"><feGaussianBlur stdDeviation="6"/></filter>' +
    '</defs>' +
    // outer bloom
    '<rect x="4" y="4" width="252" height="104" rx="15" fill="none" stroke="' + col + '" stroke-width="5" opacity=".38" filter="url(#gb' + uid + ')"/>' +
    // body
    '<rect x="4" y="4" width="252" height="104" rx="15" fill="url(#bg' + uid + ')"/>' +
    '<g clip-path="url(#cp' + uid + ')">' +
      // background swooshes
      '<path d="M-10 72 C 40 38, 96 52, 138 76 S 214 98, 270 62" fill="none" stroke="' + col + '" stroke-opacity=".22" stroke-width="1.2"/>' +
      '<path d="M-10 84 C 50 54, 104 66, 146 88 S 220 104, 270 78" fill="none" stroke="' + col + '" stroke-opacity=".16" stroke-width="1"/>' +
      '<path d="M70 112 C 110 80, 150 74, 200 66 L 270 40 L 270 112 Z" fill="' + col + '" fill-opacity=".16"/>' +
      '<path d="M120 112 C 150 92, 190 82, 270 56 L270 112 Z" fill="' + hi + '" fill-opacity=".10"/>' +
      // glass corner top-right
      '<path d="M196 0 H 270 V 62 Z" fill="url(#gl' + uid + ')"/>' +
      '<path d="M196 0 L 270 62" stroke="' + hi + '" stroke-opacity=".55" stroke-width=".8" fill="none"/>' +
      // inner top highlight line
      '<rect x="16" y="9.2" width="190" height="1.5" rx=".75" fill="url(#tl' + uid + ')" filter="url(#gs' + uid + ')"/>' +
      // diagonal edge lower-right
      '<path d="M150 112 L 270 60" stroke="#fff" stroke-opacity=".55" stroke-width=".9" fill="none"/>' +
    '</g>' +
    // neon wave + node
    '<g filter="url(#g' + uid + ')">' +
      '<path d="M14 90 C 20 80, 28 80, 34 88 S 48 100, 58 90 S 76 78, 92 88 S 118 98, 140 86 S 176 74, 206 80" fill="none" stroke="url(#wv' + uid + ')" stroke-width="2.2" stroke-linecap="round"/>' +
      '<circle cx="212" cy="80" r="3.6" fill="none" stroke="' + hi + '" stroke-width="1.8"/>' +
    '</g>' +
    // ring + disc
    '<circle cx="210" cy="44" r="24" fill="none" stroke="' + col + '" stroke-width="5" opacity=".5" filter="url(#gb' + uid + ')"/>' +
    '<circle cx="210" cy="44" r="21.5" fill="#04060b" stroke="' + col + '" stroke-width="4" filter="url(#gs' + uid + ')"/>' +
    '<circle cx="210" cy="44" r="18.3" fill="none" stroke="' + hi + '" stroke-opacity=".55" stroke-width=".8"/>' +
    '<svg x="198" y="32" width="24" height="24" viewBox="0 0 24 24" style="color:' + hi + '" filter="url(#gs' + uid + ')">' + NEON_ICONS[id - 1] + '</svg>' +
    // border
    '<rect x="4" y="4" width="252" height="104" rx="15" fill="none" stroke="' + col + '" stroke-width="2" filter="url(#gs' + uid + ')"/>' +
    '<rect x="6.2" y="6.2" width="247.6" height="99.6" rx="13" fill="none" stroke="' + hi + '" stroke-opacity=".35" stroke-width=".8"/>' +
    '</svg>';
  }
  var NEON = [
    { main: '#14e3b4', hi: '#7dffe3' },
    { main: '#ff2f57', hi: '#ff9fb0' },
    { main: '#1f7bff', hi: '#8fc1ff' },
    { main: '#ffa51a', hi: '#ffd98a' },
    { main: '#b13cff', hi: '#e0a8ff' },
    { main: '#c9d6e8', hi: '#ffffff' }
  ];

  // Same inner classes as metricCard so _patchMetric / rCardClick keep working. No data (0) = dim, data = lit.
  function neonCard(n, val, lbl, sub, customOnclick, mid) {
    var dim = (parseInt(val, 10) || 0) === 0 ? ' dim' : '';
    return '<div class="r-neon n' + n + dim + '" onclick="' + customOnclick + '" data-mid="' + mid + '">' +
      neonCardSvg(n, NEON[n - 1]) +
      '<div class="r-neon-t">' +
      '<div class="r-metric-label">' + lbl + '</div>' +
      '<div class="r-metric-val">' + val + '</div>' +
      '<div class="r-metric-sub">' + (sub || '') + '</div>' +
      '</div></div>';
  }

  // Patch a single metric card value/sub in-place without rebuilding the DOM
  function _patchMetric(mid, val, sub, lbl) {
    var card = document.querySelector('[data-mid="' + mid + '"]');
    if (!card) return;
    var v = card.querySelector('.r-metric-val');
    var s = card.querySelector('.r-metric-sub');
    if (v) v.textContent = String(val);
    if (s && sub !== undefined) s.textContent = sub;
    if (lbl !== undefined) {
      var l = card.querySelector('.r-metric-label');
      if (l) l.textContent = lbl;
    }
    // Neon cards: no data = dim, data = lit
    if (card.classList.contains('r-neon')) {
      card.classList.toggle('dim', (parseInt(val, 10) || 0) === 0);
      return;
    }
    // Sync disabled state for actionable cards
    if (card.classList.contains('r-metric-card-link')) {
      var disabled = (parseInt(val, 10) || 0) === 0;
      card.style.opacity = disabled ? '0.4' : '';
      card.style.cursor = disabled ? 'not-allowed' : '';
    }
  }

  function kpi(cls, val, lbl, icon, extra) {
    return '<div class="r-kpi ' + cls + '" ' + (extra || '') + '>' +
      '<div class="r-kpi-val">' + val + '</div>' +
      '<div class="r-kpi-lbl">' + lbl + '</div>' +
      '<i class="fa-solid ' + icon + ' r-kpi-ico"></i>' +
      '</div>';
  }

  // ── Metric card click handler ───────────────────────────────
  // Reads current val from DOM at click time — works with patch-only updates.
  // Returns early (no-op) if val === 0 so disabled cards don't navigate.
  window.rNavDevicesFiltered = function (status) {
    rNav('r-devices'); // renderDevices() is sync, DOM ready immediately
    var sel = $r('r-dev-stat');
    if (sel && status) { sel.value = status; rFilterDevices(''); }
  };

  window.rCardClick = function (mid) {
    var card = document.querySelector('[data-mid="' + mid + '"]');
    if (!card) return;
    var val = parseInt((card.querySelector('.r-metric-val') || {}).textContent, 10) || 0;
    if (val === 0) return;
    switch (mid) {
      case 'mc-on': rNavDevicesFiltered('online'); break;
      case 'mc-off': rNavDevicesFiltered('offline'); break;
      case 'mc-runs': rNav('r-logs'); break;
      case 'mc-err': window.rOpenFailedLogs && window.rOpenFailedLogs(); break;
      case 'mc-vibes': rNav('r-vibes'); break;
      case 'mc-total': rNav('r-devices'); break;
    }
  };

  // ── Node selection ─────────────────────────────────────────
  window.rSelectNode = function (hostname) {
    RS._selectedDevice = hostname;
    try { sessionStorage.setItem('rs_sel_dev', hostname); } catch (e) { }
    updateSideNodeList();
    if (RS.route === 'r-dashboard') updateDashTelemetry();
    else renderDashboard();
  };

  // ── Build Telemetry HTML ───────────────────────────────────
  function _fmtNetSpeed(bps) {
    if (bps === null || bps === undefined) return '—';
    if (bps >= 1048576) return (bps / 1048576).toFixed(1) + ' MB/s';
    if (bps >= 1024) return Math.round(bps / 1024) + ' KB/s';
    return Math.round(bps) + ' B/s';
  }

  function buildTelemetryHTML(d) {
    if (!d) {
      return '<div class="r-tele-empty"><i class="fa-solid fa-satellite-dish"></i>Select a node from the list</div>';
    }
    var netVal = (d.net_up_bps !== undefined || d.net_down_bps !== undefined)
      ? '<span style="color:#4ade80">↑' + _fmtNetSpeed(d.net_up_bps) + '</span> <span style="color:#D97757">↓' + _fmtNetSpeed(d.net_down_bps) + '</span>'
      : '—';
    var rows = [
      ['STATUS', '<span class="r-badge ' + ({ online: 'r-badge-ok', stale: 'r-badge-warn', offline: 'r-badge-err' }[d._status] || 'r-badge-muted') + '">' + d._status.toUpperCase() + '</span>'],
      ['HOSTNAME', '<span class="r-font-mono">' + esc(d.id || d.hostname || '—') + '</span>'],
      ['OS', esc(d.os_name || d.os_version || d.sys_info || '—')],
      ['OCR', _ocrCell(d)],
      ['CURRENT JOB', esc(d.current_job || 'IDLE')],
      ['PENDING', (d.pending_files !== undefined ? d.pending_files : '—') + ' files'],
      ['VERSION', esc(d.version || '—')],
      ['UPTIME', esc(d.uptime || '—')],
      ['HEARTBEAT', fmtTs(d.last_heartbeat || d.last_seen)],
    ];
    var extraRows = [
      ['NETWORK', netVal],
      ['IP ADDRESS', esc(d.ip_address || '—')],
      ['PUBLIC IP', esc(d.public_ip || '—')],
      ['BRANCH', esc(_devBranch(d.branch_id || (RS._devBranchMap && RS._devBranchMap[(d.hostname || '').toLowerCase()]) || null))],
    ];
    var rowsHTML = rows.map(function (r) {
      return '<div class="r-tele-row r-tele-row-sm"><span class="r-tele-key">' + r[0] + '</span><span class="r-tele-val">' + r[1] + '</span></div>';
    }).join('') + extraRows.map(function (r) {
      return '<div class="r-tele-row r-tele-row-sm"><span class="r-tele-key">' + r[0] + '</span><span class="r-tele-val">' + r[1] + '</span></div>';
    }).join('');
    function _tc(cmd, color, label) {
      return '<button class="r-tele-chip" style="border-color:' + color + ';color:' + color + ';background:rgba(0,0,0,0.15)" ' +
        'onclick="rSendTeleCmd(\'' + esc(d.id) + '\',\'' + cmd + '\')" title="' + cmd + '">' + (label || cmd) + '</button>';
    }
    var cmds =
      '<div class="r-tele-cmds">' +
      _tc('PING', '#C4623F', 'PING') +
      _tc('RESTART', '#f59e0b', 'RESTART') +
      _tc('KILL', '#ef4444', 'KILL') +
      _tc('VERSION_CHECK', '#a78bfa', 'VERSION') +
      _tc('CHECK_DISK', '#fb923c', 'DISK') +
      _tc('GET_LOGS', '#4ade80', 'LOGS') +
      _tc('CAPTURE_PUBLIC_IP', '#E8956F', 'LOCATION') +
      '<button class="r-tele-chip r-tele-chip-nav" onclick="rNav(\'r-device:' + esc(d.id) + '\')"><i class="fa-solid fa-eye"></i> View Details</button>' +
      '</div>';
    return '<div style="flex:1;overflow-y:auto;min-height:0">' + rowsHTML + '</div>' + cmds;
  }

  // ── Signed commands (Phase 2) ───────────────────────────────
  // Commands are no longer inserted into `commands` directly: the Edge Function `send-command` checks the
  // caller is an admin, stamps created_by with the verified identity and signs the command (Ed25519).
  // Returns a promise resolving to { data:[{id}], error } (same shape as insert(...).select('id')).
  function rInsertCmd(rows) {
    var arr = Array.isArray(rows) ? rows : [rows];
    var body = { commands: arr.map(function (r) {
      return { target_machine: r.target_machine, type: r.type, payload: r.payload || null,
               is_broadcast: !!r.is_broadcast, job_id: r.job_id || null };
    }) };
    var p = Promise.resolve().then(function () {
      return RS.supa.functions.invoke('send-command', { body: body });
    }).then(function (res) {
      if (res && res.error) {
        var ctx = res.error.context;
        if (ctx && typeof ctx.json === 'function') {
          return ctx.json().then(function (j) { return { data: null, error: { message: (j && j.error) || res.error.message } }; },
                                 function () { return { data: null, error: { message: res.error.message } }; });
        }
        return { data: null, error: { message: res.error.message || 'send-command failed' } };
      }
      var ids = (res && res.data && res.data.ids) || [];
      return { data: ids.map(function (id) { return { id: id }; }), error: null };
    }).catch(function (e) { return { data: null, error: { message: (e && e.message) || String(e) } }; });
    p.select = function () { return p; };
    return p;
  }
  function rCmdFail(r) {
    if (r && r.error) { rToast('Command not sent: ' + r.error.message, 'error'); return true; }
    return false;
  }

  window.rSendTeleCmd = function (hostname, cmd) {
    if (!RS.supa) { rToast('Supabase not ready', 'error'); return; }
    var user = RS.currentUser;
    rInsertCmd({
      target_machine: hostname, type: cmd, status: 'PENDING',
      created_at: new Date().toISOString(),
      created_by: user ? user.email : 'admin'
    }).then(function (r) { if (rCmdFail(r)) return; rCmdFeedback(cmd + ' sent to ' + hostname); })
      .catch(function (e) { rToast('Error: ' + e.message, 'error'); });
  };

  function formatHealthCheckResult(rawResult) {
    try {
      var data = JSON.parse(rawResult);
      var diskLines = [];
      if (data.disks && data.disks.length) {
        data.disks.forEach(function (d) {
          var usedGB = (d.used / (1024 * 1024 * 1024)).toFixed(1);
          var totalGB = (d.total / (1024 * 1024 * 1024)).toFixed(1);
          diskLines.push('Drive ' + d.device + ' (' + d.percent + '% used, ' + usedGB + '/' + totalGB + ' GB)');
        });
      }
      var sizes = [];
      if (data.temp_size !== undefined) sizes.push('Temp: ' + (data.temp_size / (1024 * 1024)).toFixed(1) + ' MB');
      if (data.win_temp_size !== undefined) sizes.push('Win Temp: ' + (data.win_temp_size / (1024 * 1024)).toFixed(1) + ' MB');
      if (data.cache_size !== undefined) sizes.push('Cache: ' + (data.cache_size / (1024 * 1024)).toFixed(1) + ' MB');
      var healthLines = [];
      if (data.disk_health && data.disk_health.length) {
        data.disk_health.forEach(function (h) {
          healthLines.push(h.name + ': ' + h.health + '% (' + h.status + ')');
        });
      }
      var bat = (data.battery !== null && data.battery !== undefined) ? 'Battery: ' + data.battery + '%' : 'Battery: N/A (Desktop)';

      var html = '<div class="r-health-expandable" onclick="this.classList.toggle(\'expanded\')" style="cursor:pointer;">' +
        '  <div class="r-health-collapsed-view" style="color:var(--rc-cyan,#D97757);font-size:11px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:320px;">' +
        '    <i class="fa-solid fa-chevron-right" style="margin-right:6px;"></i>Health Summary' +
        '  </div>' +
        '  <div class="r-health-expanded-view">' +
        '    <div style="color:var(--rc-muted,#9ca3af);font-size:11px;font-weight:600;margin-bottom:6px;border-bottom:1px dashed rgba(255,255,255,0.1);padding-bottom:4px;">' +
        '      <i class="fa-solid fa-chevron-down" style="margin-right:6px;"></i>Health Summary' +
        '    </div>' +
        '    <div style="font-size:11px;line-height:1.6;color:var(--rc-text-dim,#9ca3af)">' +
        '      <div style="font-weight:bold;color:var(--rc-cyan,#D97757);margin-bottom:3px;"><i class="fa-solid fa-hard-drive"></i> Disks:</div>' +
        '      <div style="margin-left:8px;margin-bottom:6px;">' + diskLines.map(function (l) { return '• ' + esc(l); }).join('<br>') + '</div>' +
        '      <div style="font-weight:bold;color:var(--rc-cyan,#D97757);margin-bottom:3px;"><i class="fa-solid fa-server"></i> System Cache & Temps:</div>' +
        '      <div style="margin-left:8px;margin-bottom:6px;">' + esc(sizes.join(' | ')) + '</div>' +
        '      <div style="font-weight:bold;color:var(--rc-cyan,#D97757);margin-bottom:3px;"><i class="fa-solid fa-heartpulse"></i> Disk Health & Battery:</div>' +
        '      <div style="margin-left:8px;">' + healthLines.map(function (l) { return '• ' + esc(l); }).join('<br>') + '<br>• ' + esc(bat) + '</div>';

      if (data.junk_processes && data.junk_processes.length) {
        html += '      <div style="font-weight:bold;color:#ef4444;margin-top:6px;"><i class="fa-solid fa-bug"></i> Junk Processes:</div>' +
          '      <div style="margin-left:8px;">' + esc(data.junk_processes.join(', ')) + '</div>';
      }

      html += '    </div>' +
        '  </div>' +
        '</div>';

      return html;
    } catch (err) {
      return '<pre style="margin:0;font-size:10px;font-family:monospace;white-space:pre-wrap;max-height:120px;overflow:auto;background:rgba(0,0,0,0.25);padding:6px;border-radius:4px;">' + esc(rawResult) + '</pre>';
    }
  }

  // ── View Full Log (GET_LOGS command output) ───────────────────────────────
  window.rViewFullLog = function (cmdId) {
    if (!RS.supa) { rToast('Supabase not ready', 'error'); return; }
    // Create or reuse a floating log viewer overlay
    var ovId = 'r-fulllog-overlay';
    var existing = $r(ovId);
    if (existing) existing.remove();
    var ov = document.createElement('div');
    ov.id = ovId;
    ov.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.75);display:flex;align-items:center;justify-content:center;padding:24px;';
    ov.innerHTML =
      '<div style="background:var(--rc-surface,#0d1117);border:1px solid var(--rc-border,#1e293b);border-radius:12px;' +
      'width:100%;max-width:820px;max-height:80vh;display:flex;flex-direction:column;overflow:hidden;">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--rc-border,#1e293b)">' +
      '<span style="font-size:13px;font-weight:600;color:var(--rc-cyan,#D97757)"><i class="fa-solid fa-scroll" style="margin-right:8px"></i>Full Log Output</span>' +
      '<button onclick="document.getElementById(\'' + ovId + '\').remove()" style="background:none;border:none;color:var(--rc-muted);cursor:pointer;font-size:16px;"><i class="fa-solid fa-xmark"></i></button>' +
      '</div>' +
      '<pre id="r-fulllog-pre" style="margin:0;padding:16px;overflow:auto;font-size:11px;font-family:\'JetBrains Mono\',monospace;color:var(--rc-text);line-height:1.6;flex:1;">' +
      '<span style="color:var(--rc-muted)">Loading…</span></pre>' +
      '</div>';
    ov.addEventListener('click', function (ev) { if (ev.target === ov) ov.remove(); });
    document.body.appendChild(ov);

    RS.supa.from('command_outputs').select('content,created_at').eq('cmd_id', cmdId).limit(1)
      .then(function (res) {
        var pre = $r('r-fulllog-pre');
        if (!pre) return;
        var row = (res.data || [])[0];
        if (!row || !row.content) {
          pre.textContent = 'No log content stored for this command.';
          return;
        }
        pre.textContent = row.content;
        pre.scrollTop = pre.scrollHeight;
      })
      .catch(function (e) {
        var pre = $r('r-fulllog-pre');
        if (pre) pre.textContent = 'Error loading log: ' + (e.message || e);
      });
  };

  // ── Build Health Bars HTML ─────────────────────────────────
  function buildHealthHTML(d) {
    if (!d) return '<div class="r-tele-empty" style="height:120px"><i class="fa-solid fa-heart-pulse"></i>Select a node to see health</div>';
    var cpu = d.cpu_pct !== undefined ? d.cpu_pct : null;
    var ram = d.ram_pct !== undefined ? d.ram_pct : null;
    var disk = d.disk_pct !== undefined ? d.disk_pct : null;
    var lat = d.net_latency_ms !== undefined ? d.net_latency_ms : null;
    function gauge(label, pct, sub) {
      var has = pct !== null && pct !== undefined;
      var p = has ? Math.min(100, Math.max(0, pct)) : 0;
      var col = !has ? '#475569' : p < 60 ? '#34d399' : p < 85 ? '#ffa51a' : '#ff3b5c';
      var r = 27, circ = 2 * Math.PI * r, arc = circ * 0.75, val = Math.max(arc * p / 100, 0.1);
      var fid = 'rgf' + label;
      return '<div class="r-gg">' +
        '<svg viewBox="0 0 72 72"><defs><filter id="' + fid + '" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.8" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>' +
        '<circle cx="36" cy="36" r="' + r + '" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="5" stroke-linecap="round" stroke-dasharray="' + arc.toFixed(1) + ' ' + circ.toFixed(1) + '" transform="rotate(135 36 36)"/>' +
        (has ? '<circle cx="36" cy="36" r="' + r + '" fill="none" stroke="' + col + '" stroke-width="5" stroke-linecap="round" stroke-dasharray="' + val.toFixed(1) + ' ' + circ.toFixed(1) + '" transform="rotate(135 36 36)" filter="url(#' + fid + ')" style="transition:stroke-dasharray .5s ease"/>' : '') +
        '<text x="36" y="40" text-anchor="middle" class="r-gv" fill="' + col + '">' + (has ? Math.round(p) + '%' : 'N/A') + '</text></svg>' +
        '<div class="r-gl">' + label + '</div><div class="r-gs">' + (sub || '&nbsp;') + '</div></div>';
    }
    var ramGB = (d.ram_used_gb !== undefined && d.ram_total_gb !== undefined)
      ? (d.ram_used_gb + ' / ' + d.ram_total_gb + ' GB') : '';
    var diskGB = (d.disk_used_gb !== undefined && d.disk_total_gb !== undefined)
      ? (d.disk_used_gb + ' / ' + d.disk_total_gb + ' GB') : '';
    return '<div class="r-gauges">' + gauge('CPU', cpu, '') + gauge('RAM', ram, ramGB) + gauge('DISK', disk, diskGB) + '</div>' +
      '<div class="r-health-stats">' +
      '<div class="r-hs-item"><div class="r-hs-lbl">LATENCY</div><div class="r-hs-val">' + (lat !== null ? lat + ' ms' : 'N/A') + '</div></div>' +
      '<div class="r-hs-item"><div class="r-hs-lbl">UPTIME</div><div class="r-hs-val">' + esc(d.uptime || '—') + '</div></div>' +
      '</div>';
  }

  // ── Build System Telemetry HTML ───────────────────────────
  function buildSysTeleHTML(d) {
    if (!d) return '<div class="r-tele-empty" style="height:100px"><i class="fa-solid fa-server"></i>Select a node</div>';
    function stBar(pct, cls, label, nums) {
      var p = pct !== null && pct !== undefined ? Math.min(100, Math.max(0, pct)) : 0;
      return '<div class="r-sys-tele-item">' +
        '<div class="r-st-header"><span class="r-st-label">' + label + '</span><span class="r-st-nums">' + (nums || '') + '</span></div>' +
        '<div class="r-st-track"><div class="r-st-fill ' + cls + '" style="width:' + p + '%"></div></div>' +
        '</div>';
    }
    var cpu = d.cpu_pct;
    var ram = d.ram_pct;
    var disk = d.disk_pct;
    var ramNums = (d.ram_used_gb !== undefined && d.ram_total_gb) ? d.ram_used_gb + '/' + d.ram_total_gb + ' GB' : (cpu !== undefined ? cpu + '%' : 'N/A');
    var diskNums = (d.disk_used_gb !== undefined && d.disk_total_gb) ? d.disk_used_gb + '/' + d.disk_total_gb + ' GB' : (disk !== undefined ? disk + '%' : 'N/A');
    var latMs = d.net_latency_ms !== undefined ? d.net_latency_ms : null;
    var latPct = latMs !== null ? Math.min(100, latMs / 2) : 0; // 200ms = 100%
    return stBar(cpu, 'cpu-fill', 'CPU', cpu !== undefined ? cpu + '%' : 'N/A') +
      stBar(ram, 'ram-fill', 'MEMORY', ramNums) +
      stBar(disk, 'disk-fill', 'DISK C:', diskNums) +
      stBar(latPct, 'net-fill', 'LATENCY', latMs !== null ? latMs + 'ms' : 'N/A') +
      '<div class="r-tele-row r-tele-row-sm"><span class="r-tele-key">OS</span><span class="r-tele-val">' + esc(d.os_name || d.os_version || d.sys_info || '—') + '</span></div>' +
      '<div class="r-tele-row r-tele-row-sm"><span class="r-tele-key">OCR</span><span class="r-tele-val">' + _ocrCell(d) + '</span></div>' +
      '<div class="r-tele-row r-tele-row-sm"><span class="r-tele-key">IP Address</span><span class="r-tele-val">' + esc(d.ip_address || '—') + '</span></div>' +
      '<div class="r-tele-row r-tele-row-sm"><span class="r-tele-key">Public IP</span><span class="r-tele-val">' + esc(d.public_ip || '—') + '</span></div>' +
      '<div class="r-tele-row r-tele-row-sm"><span class="r-tele-key">Branch</span><span class="r-tele-val">' + esc(_devBranch(d.branch_id || (RS._devBranchMap && RS._devBranchMap[(d.hostname || '').toLowerCase()]) || null)) + '</span></div>';
  }

  function _pushRecentLog(e) {
    var rawSt = e.status || '';
    var isMsg = rawSt.length > 30;
    var stCode = isMsg ? 'DEBUG' : (rawSt.toUpperCase() || 'INFO');
    var isF = stCode === 'FINISH' || stCode === 'FINISHED';
    if (isF) return;

    var matchIdx = RS._recentLogs.findIndex(function (x) {
      return (x.machine || '') === (e.machine || '') &&
        (x.app_name || '?') === (e.app_name || '?') &&
        (x.file_name || x.activity_name || '') === (e.file_name || e.activity_name || '');
    });
    if (matchIdx !== -1) {
      RS._recentLogs.splice(matchIdx, 1);
    }
    RS._recentLogs.unshift(e);
    if (RS._recentLogs.length > 50) RS._recentLogs.pop();
    var ra = $r('r-recent-act');
    if (ra) ra.innerHTML = buildRecentActHTML();
  }

  // ── Build Recent Activity HTML ────────────────────────────
  function buildRecentActHTML() {
    if (!RS._recentLogs.length) {
      return '<div class="r-act-feed"><div class="r-empty" style="padding:16px">No recent logs</div></div>';
    }
    return '<div class="r-act-feed">' + RS._recentLogs.slice(0, 12).map(function (e) {
      var rawStatus = e.status || '';
      var isMsg = rawStatus.length > 30;
      var stCode = isMsg ? 'DEBUG' : (rawStatus.toUpperCase() || 'INFO');
      var isFail = stCode === 'FAILED';
      var icon = isFail ? 'fa-circle-xmark' : (stCode === 'COMPLETED' ? 'fa-circle-check' : 'fa-circle-info');
      var fileDetail = e.file_name || e.activity_name || e.details || '—';
      return '<div class="r-act-item">' +
        '<i class="fa-solid ' + icon + ' r-act-icon" style="color:' + (isFail ? 'var(--rc-red)' : stCode === 'COMPLETED' ? 'var(--rc-green)' : 'var(--rc-cyan)') + '"></i>' +
        '<div class="r-act-body">' +
        '<div class="r-act-title">' + esc(e.app_name || '?') + ' · ' + esc(fileDetail) + '</div>' +
        '<div class="r-act-meta">' + esc(e.machine || '') + ' · ' + fmtElapsed(e.timestamp || e.created_at) + '</div>' +
        '</div>' +
        '<span class="r-badge ' + logBadge(stCode) + '" style="font-size:8px">' + esc(stCode) + '</span>' +
        '</div>';
    }).join('') + '</div>';
  }

  // ── Update side nodes panel (always-visible) ──────────────
  function updateSideNodeList() {
    var panel = $r('r-side-node-list');
    if (!panel) return;
    var devs = Object.values(RS.devices);
    var selId = RS._selectedDevice;
    var cnt = $r('r-np-count');
    if (cnt) cnt.textContent = devs.length;
    if (devs.length === 0) {
      panel.innerHTML = '<div class="r-empty" style="padding:20px 10px;font-size:11px"><i class="fa-solid fa-satellite-dish"></i><br>No devices</div>';
      return;
    }
    // Sort: online → stale → offline.
    // Within offline: most recently seen first; tie-break by version desc (oldest/lowest version sinks to bottom).
    var _statusOrder = { online: 0, stale: 1, offline: 2 };
    var _parseVer = function (d) { var v = d.version || d.app_version; return v ? parseFloat(v) : 0; };
    var _tsMs = function (d) {
      var ts = d.last_heartbeat || d.last_seen;
      if (!ts) return 0;
      if (ts.toDate) return ts.toDate().getTime();
      if (ts.seconds) return ts.seconds * 1000;
      return new Date(ts).getTime();
    };
    devs.sort(function (a, b) {
      var sa = _statusOrder[a._status] !== undefined ? _statusOrder[a._status] : 2;
      var sb = _statusOrder[b._status] !== undefined ? _statusOrder[b._status] : 2;
      if (sa !== sb) return sa - sb;
      // Same status tier: more recently seen first
      var ta = _tsMs(a), tb = _tsMs(b);
      if (ta !== tb) return tb - ta;
      // Same timestamp: higher version first (lower version sinks to bottom)
      return _parseVer(b) - _parseVer(a);
    });
    // Hash check — skip full rebuild if device list and statuses haven't changed.
    // The tick() function handles the online uptime counter updates each second.
    // Signed-up person logged in on the device (03/12/2026). Team IDs / not signed up keep the device name.
    _loadUserBranches();
    if (RS.supa && RS.userRole === 'superadmin' && (!RS._lblAt || Date.now() - RS._lblAt > 60000)) {
      RS._lblAt = Date.now();
      RS.supa.rpc('admin_device_labels').then(function (r) {
        if (r && !r.error && r.data && typeof r.data === 'object') { RS._devLabels = r.data; RS._sideHash = null; updateSideNodeList(); }
      }, function () { });
    }
    // Owner 03/12/2026: show the login ID (username), the full name only in the tooltip.
    var _lbl = function (d) {
      var x = (RS._devLabels || {})[d.id];
      if (!x || !x.username) return '';
      if (x.short) return String(x.short).trim().toUpperCase();   // optional short name set for the user
      var u = String(x.username).trim().toLowerCase();
      return u === 'mustaqim' ? 'SUPER ADMIN' : u.toUpperCase();   // owner ID stays concealed; capitals like the PC names
    };
    var _lblName = function (d) { var x = (RS._devLabels || {})[d.id]; return x && x.label ? String(x.label).trim() : ''; };
    var newHash = devs.map(function (d) { return d.id + '|' + d._status + '|' + (d.id === selId ? '1' : '0') + '|' + _lbl(d); }).join(',');
    if (panel.innerHTML && RS._sideHash === newHash) return;
    RS._sideHash = newHash;

    panel.innerHTML = devs.map(function (d) {
      var onlineAttr = d._status === 'online' ? ' data-online="' + esc(d.id) + '"' : '';
      var timeText = d._status === 'online'
        ? fmtUptime(Date.now() - (RS._onlineFrom[d.id] || Date.now()))
        : fmtElapsed(d.last_heartbeat || d.last_seen);
      return '<div class="r-node-card' + (d.id === selId ? ' active' : '') + '" onclick="rSelectNode(\'' + esc(d.id) + '\')">' +
        '<span class="r-nc-dot ' + d._status + '"></span>' +
        '<div class="r-nc-info">' +
        (_lbl(d) ? '<div class="r-nc-host r-nc-person" title="' + esc(_lblName(d) || _lbl(d)) + ' · ' + esc(d.id) + '">' + esc(_lbl(d)) + '</div>'
                 : '<div class="r-nc-host">' + esc(d.id) + '</div>') +
        '<div class="r-nc-time"' + onlineAttr + '>' + timeText + '</div>' +
        '</div>' +
        '<span class="r-nc-badge ' + d._status + '">' + d._status.toUpperCase() + '</span>' +
        '</div>';
    }).join('');
  }

  // ── Update telemetry panels in-place (no full re-render) ──
  function updateDashTelemetry() {
    updateSideNodeList();
    if (RS.route !== 'r-dashboard') return;
    var d = RS._selectedDevice ? RS.devices[RS._selectedDevice] : null;
    var tb = $r('r-tele-body'); if (tb) tb.innerHTML = buildTelemetryHTML(d);
    var hb = $r('r-health-body'); if (hb) hb.innerHTML = buildHealthHTML(d);
    updateChartFromDevice();
  }

  // ── Dashboard command history (Supabase, Fasa 6) ────────────
  function loadDashCmdHist() {
    var box = $r('r-cmd-hist-dash');
    if (!box || !RS.supa) return;
    RS.supa.from('commands').select('*').order('created_at', { ascending: false }).limit(8)
      .then(function (res) {
        var cmds = res.data || [];
        if (!cmds.length) { box.innerHTML = '<div class="r-empty" style="padding:14px">No commands yet</div>'; return; }
        box.innerHTML = '<div class="r-cmd-hist-feed">' + cmds.map(function (c) {
          return '<div class="r-ch-item">' +
            '<span class="r-badge ' + logBadge(c.status) + '" style="font-size:8px">' + esc(c.status || 'PEND') + '</span>' +
            '<span class="r-ch-cmd">' + esc(c.type || c.command || c.action || '?') + ' → ' + esc(c.target_machine || 'all') + '</span>' +
            '<span class="r-ch-time">' + fmtElapsed(c.created_at) + '</span>' +
            '</div>';
        }).join('') + '</div>';
      }).catch(function () { });
  }

  // ── Live Data Stream (Supabase Realtime, Fasa 6) ─────────
  var _liveChannel = null;
  var _usageChartRefreshTimer = null;
  // Debounced trigger — coalesces bursts of INSERTs (e.g. a batch job logging
  // many files in a row) into a single chart refresh instead of one per row.
  function _scheduleUsageChartRefresh() {
    if (_usageChartRefreshTimer) return;
    _usageChartRefreshTimer = setTimeout(function () {
      _usageChartRefreshTimer = null;
      if (typeof window.loadDashUsageChart === 'function') window.loadDashUsageChart();
    }, 2500);
  }
  function startLiveStream() {
    if (_liveChannel) { RS.supa.removeChannel(_liveChannel); _liveChannel = null; }
    if (!RS.supa) return;
    RS._terminal = [];

    // Seed last 20 logs on open
    RS.supa.from('logs').select('*').order('timestamp', { ascending: false }).limit(20)
      .then(function (res) {
        var rows = (res.data || []).reverse(); // oldest first for terminal display
        rows.forEach(function (e) { appendTerminalLine(e); });
      }).catch(function () { });

    // Subscribe to new INSERT + UPDATE events — zero polling cost.
    // UPDATE matters too: bots INSERT a row (often PROCESSING) then UPDATE it
    // to status=COMPLETED once done — and the Usage chart only counts COMPLETED
    // rows, so without listening to UPDATE the chart would miss that transition.
    _liveChannel = RS.supa.channel('supa-logs-live')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'logs' },
        function (payload) {
          appendTerminalLine(payload.new);
          // Keep Usage Analytics (Day/Week/Month) in sync with new log data.
          // loadDashUsageChart() no-ops safely if the dashboard canvas isn't mounted.
          _scheduleUsageChartRefresh();
        }
      )
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'logs' },
        function (payload) {
          _scheduleUsageChartRefresh();
        }
      ).subscribe();

    addL(function () {
      if (_liveChannel) { RS.supa.removeChannel(_liveChannel); _liveChannel = null; }
      if (_usageChartRefreshTimer) { clearTimeout(_usageChartRefreshTimer); _usageChartRefreshTimer = null; }
    });
  }

  window.rTermFilter = function (el) {
    var term = $r('r-terminal'); if (!term) return;
    term.setAttribute('data-f', el.getAttribute('data-f') || '');
    var all = document.querySelectorAll('#r-term-flt .r-f');
    for (var i = 0; i < all.length; i++) all[i].classList.toggle('on', all[i] === el);
  };

  function appendTerminalLine(e) {
    var term = $r('r-terminal');
    if (!term) return;

    // ── PROACTIVE ALERT — route to bell dropdown (deduped), NOT toast flood ──
    if ((e.app_name || '').toUpperCase() === 'SYSTEM_ALERT') {
      _pushSystemAlert(e);
      // Fall through — still render in Live Data Stream terminal below
    }

    var ts = fmtTs(e.timestamp || e.created_at);
    var rawSt = e.status || '';
    var isMsg = rawSt.length > 30;
    var stCode = isMsg ? 'DEBUG' : (rawSt.toUpperCase() || 'INFO');
    var file = e.file_name || e.activity_name || '';
    var cls = stCode === 'FAILED' ? 'err' : stCode === 'COMPLETED' ? 'ok' : stCode === 'DEBUG' ? 'debug' : 'info';
    if ((e.app_name || '').toUpperCase() === 'SYSTEM_ALERT') cls = stCode === 'CRITICAL' ? 'err' : 'warn';
    var _streamApp = (e.app_name || '?');
    if (_streamApp === 'FV Branch') _streamApp = 'Renamer FV';
    var line = '[' + ts + '] [' + _streamApp + '] ' + stCode + (file ? ' · ' + file : '');

    var isSysAlert = (e.app_name || '').toUpperCase() === 'SYSTEM_ALERT';
    if (!isSysAlert && stCode === 'COMPLETED') {
      line = line.replace('COMPLETED', 'COMPLETED!');
    }

    var _isF = stCode === 'FINISH' || stCode === 'FINISHED';
    var _lvl = (!isSysAlert && stCode === 'COMPLETED') ? 'COMPLETED!' : stCode;
    var lineH = '<em class="tm">' + esc(ts) + '</em><span class="lv">' + esc(_lvl) + '</span><span class="ap">' + esc(_streamApp) + '</span>' +
      (file ? '<span class="ms">' + esc(file) + '</span>' : '');

    // ── Generic app dedup — update in-place ──
    var _aMachine = e.machine || e.branch_id || '?';
    var _aKey = _aMachine + '|' + _streamApp + (file ? '|' + file : '');
    if (!isSysAlert) {
      var _aEntry = _appLogMap[_aKey];
      if (_aEntry && _aEntry.el && term.contains(_aEntry.el)) {
        _aEntry.el.className = 'r-term-line ' + cls;
        var lineHtml = lineH;
        if (stCode === 'PROCESSING') {
          lineHtml += '<span class="r-dots"></span>';
        }
        var _hadCursor = !!_aEntry.el.querySelector('.r-term-cursor');
        _aEntry.el.innerHTML = lineHtml;
        if (_hadCursor) {
          var _rc = document.createElement('span');
          _rc.className = 'r-term-cursor';
          _aEntry.el.appendChild(_rc);
        }
        term.scrollTop = term.scrollHeight;

        _pushRecentLog(e);
        return; // no new DOM element
      }
    }

    // ── SYSTEM_ALERT dedup — collapse repeated WARNING/CRITICAL from same device ──
    if (isSysAlert && (stCode === 'WARNING' || stCode === 'CRITICAL')) {
      var _alertType = /cpu/i.test(file) ? 'CPU' : /ram/i.test(file) ? 'RAM' : 'SYS';
      var _sysKey = _aMachine + '|' + _alertType;
      var _sysEntry = _sysAlertMap[_sysKey];
      if (_sysEntry && _sysEntry.el && term.contains(_sysEntry.el)) {
        // Update existing entry in-place — bump counter + refresh timestamp
        _sysEntry.count++;
        var _hadCursor = !!_sysEntry.el.querySelector('.r-term-cursor');
        _sysEntry.el.innerHTML = lineH + '<span class="cnt">×' + _sysEntry.count + '</span>';
        if (_hadCursor) {
          var _rc = document.createElement('span');
          _rc.className = 'r-term-cursor';
          _sysEntry.el.appendChild(_rc);
        }
        term.scrollTop = term.scrollHeight;
        _pushRecentLog(e);
        return; // no new DOM element
      }
    }

    // Remove cursor from last line
    var last = term.querySelector('.r-term-cursor');
    if (last) last.remove();

    var p = document.createElement('p');
    p.className = 'r-term-line ' + cls;
    if (!isSysAlert && stCode === 'PROCESSING') {
      p.innerHTML = lineH + '<span class="r-dots"></span>';
    } else {
      p.innerHTML = lineH;
    }
    term.appendChild(p);

    // Add cursor to new last line
    var cursor = document.createElement('span');
    cursor.className = 'r-term-cursor';
    p.appendChild(cursor);

    // Register new SYSTEM_ALERT WARNING/CRITICAL element in dedup map
    if (isSysAlert && (stCode === 'WARNING' || stCode === 'CRITICAL')) {
      var _alertType = /cpu/i.test(file) ? 'CPU' : /ram/i.test(file) ? 'RAM' : 'SYS';
      _sysAlertMap[_aMachine + '|' + _alertType] = { el: p, count: 1 };
    }

    // Register new app line in dedup map
    if (!isSysAlert) {
      _appLogMap[_aKey] = { el: p };
    }

    // Keep only last 80 lines
    var lines = term.querySelectorAll('.r-term-line');
    if (lines.length > 80) lines[0].remove();

    term.scrollTop = term.scrollHeight;

    // Also update recent activity
    _pushRecentLog(e);
  }

  // ── Dashboard Usage Analytics Chart ──
  var DASH_APPS = [
    { label: 'Renamer HQ', color: '#a855f7', re: /renamer\s*hq/i },
    { label: 'Renamer FV', color: '#8b5cf6', re: /fv[\s._-]branch|renamer\s*fv/i },
    { label: 'PDF Splitter', color: '#22c55e', re: /pdf[\s._-]?split/i },
    { label: 'Scanify', color: '#D97757', re: /scanify/i },
    { label: 'PDF Studio', color: '#eab308', re: /pdf[\s._-]?studio/i },
    { label: 'Quick Rename', color: '#f97316', re: /quick[\s._-]?rename/i },
    { label: 'Vibes Agent', color: '#ef4444', re: /vibes|vims/i },
  ];

  window.dashChartState = { view: 'week', type: 'app' }; // view: day|week|month, type: app|dev

  function _ddIsoDate(d) { return d.getFullYear() + '-' + (d.getMonth() < 9 ? '0' : '') + (d.getMonth() + 1) + '-' + (d.getDate() < 10 ? '0' : '') + d.getDate(); }
  function _ddIsoHour(d) { return _ddIsoDate(d) + 'T' + (d.getHours() < 10 ? '0' : '') + d.getHours() + ':00:00'; }

  window.rToggleDashChartView = function (view) {
    if (window.dashChartState.view === view) return;
    window.dashChartState.view = view;
    ['day', 'week', 'month'].forEach(function (v) {
      var btn = $r('d-chart-' + v);
      if (btn) { btn.style.opacity = view === v ? '1' : '0.45'; btn.style.fontWeight = view === v ? '600' : '400'; }
    });
    window.loadDashUsageChart();
  };

  window.rToggleDashChartType = function (type) {
    if (window.dashChartState.type === type) return;
    window.dashChartState.type = type;
    var ab = $r('d-chart-by-app'), db = $r('d-chart-by-dev');
    if (ab) { ab.style.background = type === 'app' ? 'rgba(217,119,87,0.2)' : 'transparent'; ab.style.opacity = type === 'app' ? '1' : '0.6'; ab.style.fontWeight = type === 'app' ? '600' : '400'; }
    if (db) { db.style.background = type === 'dev' ? 'rgba(217,119,87,0.2)' : 'transparent'; db.style.opacity = type === 'dev' ? '1' : '0.6'; db.style.fontWeight = type === 'dev' ? '600' : '400'; }
    window.loadDashUsageChart();
  };

  window.loadDashUsageChart = function () {
    var canvas = $r('d-usage-canvas'); if (!canvas || !RS.supa) return;
    var view = window.dashChartState.view;
    var type = window.dashChartState.type;

    var now = new Date(), labels = [], starts = [], ends = [];
    if (view === 'day') {
      var dStart = new Date(now); dStart.setHours(0, 0, 0, 0);
      for (var i = 0; i < 24; i++) {
        var dh = new Date(dStart); dh.setHours(i);
        var localHour = (i + 8) % 24;
        var labelTime = localHour === 0 ? '12 AM' : localHour < 12 ? localHour + ' AM' : localHour === 12 ? '12 PM' : (localHour - 12) + ' PM';
        labels.push(labelTime);
        starts.push(_ddIsoHour(dh));
        var dhe = new Date(dh); dhe.setHours(i, 59, 59);
        ends.push(_ddIsoDate(dhe) + 'T' + (dhe.getHours() < 10 ? '0' : '') + dhe.getHours() + ':59:59');
      }
    } else if (view === 'week') {
      var dow = now.getDay();
      var mon = new Date(now); mon.setDate(now.getDate() - (dow === 0 ? 6 : dow - 1)); mon.setHours(0, 0, 0, 0);
      ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach(function (n, i) {
        var d = new Date(mon); d.setDate(mon.getDate() + i);
        labels.push(n); starts.push(_ddIsoDate(d) + 'T00:00:00'); ends.push(_ddIsoDate(d) + 'T23:59:59');
      });
    } else { // month
      var yr = now.getFullYear(), mo = now.getMonth();
      var dim = new Date(yr, mo + 1, 0).getDate();
      for (var i = 1; i <= dim; i++) {
        var d = new Date(yr, mo, i);
        labels.push(String(i)); starts.push(_ddIsoDate(d) + 'T00:00:00'); ends.push(_ddIsoDate(d) + 'T23:59:59');
      }
    }

    canvas.style.opacity = '0.35';
    // Fetch COMPLETED logs for the full range
    RS.supa.from('logs').select('app_name,machine,timestamp')
      .gte('timestamp', starts[0]).lte('timestamp', ends[ends.length - 1]).eq('status', 'COMPLETED')
      .limit(2000)
      .then(function (res) {
        canvas.style.opacity = '1';
        var data = res.data || [];
        var datasets = [];

        if (type === 'app') {
          datasets = DASH_APPS.map(function (grp) {
            return {
              label: grp.label, color: grp.color,
              data: starts.map(function (s, i) {
                return data.filter(function (e) {
                  return grp.re.test(e.app_name || '') && (e.timestamp || '') >= s && (e.timestamp || '') <= ends[i];
                }).length;
              })
            };
          }).filter(function (ds) { return ds.data.some(function (v) { return v > 0; }); });
        } else {
          // Dynamic Devices
          var devMap = {};
          data.forEach(function (e) {
            var m = e.machine || 'Unknown';
            if (!devMap[m]) devMap[m] = { label: m, color: _hashColors(m), data: new Array(starts.length).fill(0) };
          });
          data.forEach(function (e) {
            var m = e.machine || 'Unknown';
            for (var i = 0; i < starts.length; i++) {
              if ((e.timestamp || '') >= starts[i] && (e.timestamp || '') <= ends[i]) {
                devMap[m].data[i]++;
                break;
              }
            }
          });
          datasets = Object.keys(devMap).map(function (k) { return devMap[k]; })
            .filter(function (ds) { return ds.data.some(function (v) { return v > 0; }); });
        }

        canvas._exportData = { datasets: datasets, labels: labels, title: 'Dash Usage ' + (type === 'app' ? 'By App' : 'By Device') };
        window.dashDrawUsageChart(canvas, datasets, labels);
        _renderDashLegend(datasets);
      }).catch(function () { canvas.style.opacity = '1'; });
  };

  function _hashColors(str) {
    if ((str || '').toLowerCase() === 'kakaroth') return ['#facc15', '#f97316', '#ef4444'];
    var h1 = 0, h2 = 0, h3 = 0;
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      h1 = c + ((h1 << 5) - h1);
      h2 = (c * 31) + ((h2 << 4) - h2);
      h3 = (c * 17) + ((h3 << 6) - h3);
    }
    function hex(h) { var x = (h & 0x00FFFFFF).toString(16).toUpperCase(); return '#' + ('00000'.substring(0, 6 - x.length) + x); }
    return [hex(h1), hex(h2), hex(h3)];
  }

  function _renderDashLegend(datasets) {
    var lg = $r('d-chart-legend'); if (!lg) return;
    lg.innerHTML = datasets.map(function (ds) {
      var cStyle = Array.isArray(ds.color) ? 'background:linear-gradient(135deg,' + ds.color.join(',') + ')' : 'background:' + ds.color;
      return '<div style="display:flex;align-items:center;gap:4px;font-size:11px">' +
        '<div style="width:8px;height:8px;border-radius:50%;' + cStyle + '"></div>' + esc(ds.label) + '</div>';
    }).join('');
  }

  // ── Corporate Excel report builder (shared by Dashboard + Device Usage exports) ──
  // Produces a branded, print-ready .xlsx: letterhead banner, KPI summary cards,
  // an embedded chart image (rendered fresh on white bg — the on-screen canvas is
  // dark-themed and would look wrong printed), and a fully-bordered data table
  // with per-row + grand totals. Replaces the old bare aoa_to_sheet dump.
  var _exceljsLoading = null;
  function _loadExcelJS(cb) {
    if (window.ExcelJS) { cb(window.ExcelJS); return; }
    if (_exceljsLoading) { _exceljsLoading.push(cb); return; }
    _exceljsLoading = [cb];
    var s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js';
    s.onload = function () {
      var cbs = _exceljsLoading; _exceljsLoading = null;
      cbs.forEach(function (fn) { fn(window.ExcelJS); });
    };
    s.onerror = function () {
      _exceljsLoading = null;
      rToast('Export library failed to load — check your connection', 'err');
    };
    document.head.appendChild(s);
  }

  function _fmtNum(n) { return (n || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function _tsCompact() {
    var d = new Date();
    function p(n) { return n < 10 ? '0' + n : String(n); }
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }
  function _hexToRgba(hex, a) {
    var h = (hex || '#64748B').replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    var r = parseInt(h.substring(0, 2), 16) || 0, g = parseInt(h.substring(2, 4), 16) || 0, b = parseInt(h.substring(4, 6), 16) || 0;
    return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
  }

  // Renders a clean, white-background version of the usage chart purely for
  // embedding in the report (same bezier-area style as the live dashboard
  // canvas, but with print-friendly colors/contrast instead of the dark UI theme).
  function _renderCorpChartPNG(datasets, labels) {
    var scale = 2, W = 900, H = 380;
    var canvas = document.createElement('canvas');
    canvas.width = W * scale; canvas.height = H * scale;
    var ctx = canvas.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, W, H);

    var pL = 50, pR = 20, pT = 20, pB = 70;
    var chartB = H - pB;
    var cW = W - pL - pR, cH = chartB - pT, n = labels.length || 1;

    var maxVal = 0;
    datasets.forEach(function (ds) { ds.data.forEach(function (v) { if (v > maxVal) maxVal = v; }); });
    if (!maxVal) maxVal = 10;
    var nice = Math.pow(10, Math.floor(Math.log10(maxVal)));
    maxVal = Math.ceil(maxVal / nice) * nice;

    function xP(i) { return pL + (n > 1 ? i / (n - 1) : 0.5) * cW; }
    function yP(v) { return pT + cH - (v / maxVal) * cH; }

    for (var g = 0; g <= 4; g++) {
      var gy = pT + g / 4 * cH;
      ctx.strokeStyle = '#E2E8F0'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pL, gy); ctx.lineTo(W - pR, gy); ctx.stroke();
      ctx.fillStyle = '#64748B'; ctx.font = '11px Arial'; ctx.textAlign = 'right';
      ctx.fillText(_fmtNum(Math.round(maxVal * (1 - g / 4))), pL - 8, gy + 4);
    }
    ctx.strokeStyle = '#CBD5E1'; ctx.beginPath(); ctx.moveTo(pL, chartB); ctx.lineTo(W - pR, chartB); ctx.stroke();

    ctx.fillStyle = '#334155'; ctx.textAlign = 'center'; ctx.font = '11px Arial';
    var skip = n > 20 ? 3 : n > 10 ? 2 : 1;
    labels.forEach(function (l, i) { if (i % skip === 0) ctx.fillText(String(l), xP(i), chartB + 18); });

    datasets.forEach(function (ds) {
      var mainC = Array.isArray(ds.color) ? ds.color[0] : ds.color;
      var pts = ds.data.map(function (v, i) { return { x: xP(i), y: yP(v) }; });
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      for (var i = 1; i < pts.length; i++) {
        var cx = (pts[i - 1].x + pts[i].x) / 2;
        ctx.bezierCurveTo(cx, pts[i - 1].y, cx, pts[i].y, pts[i].x, pts[i].y);
      }
      ctx.lineTo(pts[pts.length - 1].x, chartB); ctx.lineTo(pts[0].x, chartB); ctx.closePath();
      ctx.fillStyle = _hexToRgba(mainC, 0.10); ctx.fill();

      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      for (var i = 1; i < pts.length; i++) {
        var cx = (pts[i - 1].x + pts[i].x) / 2;
        ctx.bezierCurveTo(cx, pts[i - 1].y, cx, pts[i].y, pts[i].x, pts[i].y);
      }
      ctx.strokeStyle = mainC; ctx.lineWidth = 2.25; ctx.stroke();

      pts.forEach(function (p, i) {
        if (!ds.data[i]) return;
        ctx.beginPath(); ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF'; ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = mainC; ctx.stroke();
      });
    });

    var legY = H - 20;
    ctx.font = '600 11px Arial';
    var itemWidths = datasets.map(function (ds) { return 18 + ctx.measureText(ds.label).width + 22; });
    var totalW = itemWidths.reduce(function (a, b) { return a + b; }, 0);
    var lx = Math.max(pL, (W - totalW) / 2);
    datasets.forEach(function (ds, i) {
      var mainC = Array.isArray(ds.color) ? ds.color[0] : ds.color;
      ctx.beginPath(); ctx.arc(lx + 5, legY, 5, 0, Math.PI * 2); ctx.fillStyle = mainC; ctx.fill();
      ctx.fillStyle = '#334155'; ctx.textAlign = 'left'; ctx.font = '11px Arial';
      ctx.fillText(ds.label, lx + 16, legY + 4);
      lx += itemWidths[i];
    });

    return { dataUrl: canvas.toDataURL('image/png'), width: W, height: H };
  }

  // Perimeter (box) border across a merged/rectangular cell range — ExcelJS
  // requires setting borders per individual cell, there's no single "box" API.
  function _excelBoxBorder(ws, r1, c1, r2, c2, argb, weight) {
    var style = { style: weight || 'thin', color: { argb: argb } };
    for (var r = r1; r <= r2; r++) {
      for (var c = c1; c <= c2; c++) {
        var cell = ws.getCell(r, c);
        var b = cell.border ? Object.assign({}, cell.border) : {};
        if (r === r1) b.top = style;
        if (r === r2) b.bottom = style;
        if (c === c1) b.left = style;
        if (c === c2) b.right = style;
        cell.border = b;
      }
    }
  }

  var _CORP = {
    navy: 'FF0B1220', navy2: 'FF111827', cyan: 'FF0EA5E9', purple: 'FF7C3AED',
    green: 'FF10B981', orange: 'FFF59E0B', textDark: 'FF0F172A', textMute: 'FF64748B',
    cardBg: 'FFF8FAFC', border: 'FFE2E8F0', white: 'FFFFFFFF', pink: 'FFEC4899'
  };

  // Writes the full bordered/banded usage data table (header → per-category rows
  // → grand total, with real SUM formulas) starting at startRow. Shared by the
  // Summary sheet (sits under the chart, columns already fixed at 9.2 to match
  // the letterhead's 12-col grid — wrapText instead of resizing so nothing drifts
  // out of alignment with the banner above it) and the standalone Data sheet
  // (gets its own wider, purpose-sized columns since it's not constrained by
  // anything else on that sheet). Returns { lastCol, totalRow } so the caller
  // knows where the table ended (for placing a footer, etc).
  function _writeUsageTable(ws, startRow, datasets, labels, opts) {
    opts = opts || {};
    var lastCol = 1 + labels.length + 1; // Category + labels + Total

    if (opts.setColumnWidths) {
      ws.getColumn(1).width = 24;
      for (var c = 2; c <= lastCol - 1; c++) ws.getColumn(c).width = 11;
      ws.getColumn(lastCol).width = 13;
    } else {
      // Sheet already has a fixed grid (Summary's 12-col letterhead) — only size
      // columns past what's already defined, and keep them consistent with it.
      for (var c = 1; c <= lastCol; c++) { if (!ws.getColumn(c).width) ws.getColumn(c).width = 9.2; }
    }

    var hRow = startRow;
    ws.getCell(hRow, 1).value = 'Category';
    labels.forEach(function (l, i) { ws.getCell(hRow, 2 + i).value = l; });
    ws.getCell(hRow, lastCol).value = 'Total';
    for (var c = 1; c <= lastCol; c++) {
      var cell = ws.getCell(hRow, c);
      cell.font = { bold: true, size: 10, color: { argb: _CORP.white }, name: 'Calibri' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: _CORP.navy2 } };
      cell.alignment = { vertical: 'middle', horizontal: c === 1 ? 'left' : 'center', indent: c === 1 ? 1 : 0 };
    }
    ws.getRow(hRow).height = 20;

    datasets.forEach(function (ds, ri) {
      var r = hRow + 1 + ri;
      var mainC = Array.isArray(ds.color) ? ds.color[0] : ds.color;
      ws.getCell(r, 1).value = ds.label;
      ws.getCell(r, 1).font = { bold: true, size: 9.5, color: { argb: _CORP.textDark }, name: 'Calibri' };
      ws.getCell(r, 1).alignment = opts.wrapCategory
        ? { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true }
        : { vertical: 'middle', horizontal: 'left', indent: 1 };
      var swatch = mainC.replace('#', 'FF');
      ws.getCell(r, 1).border = { left: { style: 'medium', color: { argb: swatch.length === 8 ? swatch : 'FF64748B' } } };
      ds.data.forEach(function (v, i) {
        var cell = ws.getCell(r, 2 + i);
        cell.value = v || 0;
        cell.numFmt = '#,##0';
        cell.alignment = { horizontal: 'center' };
        cell.font = { size: 9.5, color: { argb: _CORP.textDark }, name: 'Calibri' };
      });
      var totalCell = ws.getCell(r, lastCol);
      totalCell.value = { formula: 'SUM(' + ws.getCell(r, 2).address + ':' + ws.getCell(r, lastCol - 1).address + ')' };
      totalCell.numFmt = '#,##0';
      totalCell.font = { bold: true, size: 9.5, color: { argb: _CORP.textDark }, name: 'Calibri' };
      totalCell.alignment = { horizontal: 'center' };
      var rowFill = ri % 2 === 1 ? _CORP.cardBg : _CORP.white;
      for (var c = 2; c <= lastCol; c++) ws.getCell(r, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFill } };
      if (opts.wrapCategory) ws.getRow(r).height = 18;
      _excelBoxBorder(ws, r, 1, r, lastCol, _CORP.border, 'thin');
    });

    var totalRow = hRow + 1 + datasets.length;
    ws.getCell(totalRow, 1).value = 'GRAND TOTAL';
    ws.getCell(totalRow, 1).font = { bold: true, size: 10, color: { argb: _CORP.textDark }, name: 'Calibri' };
    ws.getCell(totalRow, 1).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    for (var i = 0; i < labels.length; i++) {
      var c = 2 + i;
      var cell = ws.getCell(totalRow, c);
      cell.value = { formula: 'SUM(' + ws.getCell(hRow + 1, c).address + ':' + ws.getCell(totalRow - 1, c).address + ')' };
      cell.numFmt = '#,##0'; cell.font = { bold: true, size: 9.5, color: { argb: _CORP.textDark }, name: 'Calibri' };
      cell.alignment = { horizontal: 'center' };
    }
    var grandCell = ws.getCell(totalRow, lastCol);
    grandCell.value = { formula: 'SUM(' + ws.getCell(totalRow, 2).address + ':' + ws.getCell(totalRow, lastCol - 1).address + ')' };
    grandCell.numFmt = '#,##0'; grandCell.font = { bold: true, size: 10, color: { argb: _CORP.cyan }, name: 'Calibri' };
    grandCell.alignment = { horizontal: 'center' };
    for (var c = 1; c <= lastCol; c++) {
      ws.getCell(totalRow, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: _CORP.border } };
      ws.getCell(totalRow, c).border = Object.assign({}, ws.getCell(totalRow, c).border, { top: { style: 'medium', color: { argb: _CORP.textDark } } });
    }

    return { lastCol: lastCol, totalRow: totalRow };
  }

  // exportData: { datasets:[{label,color,data:[]}], labels:[] }
  // opts: { context: string subtitle, fileBase: string, generatedFor: string (optional extra line) }
  function _buildUsageExcelReport(exportData, opts) {
    var datasets = exportData.datasets || [], labels = exportData.labels || [];
    if (!datasets.length) { rToast('No data to export', 'warn'); return; }
    opts = opts || {};

    _loadExcelJS(function (ExcelJS) {
      var totalEvents = 0;
      datasets.forEach(function (ds) { totalEvents += ds.data.reduce(function (a, b) { return a + b; }, 0); });
      var topCat = datasets[0], topCatSum = -1;
      datasets.forEach(function (ds) {
        var s = ds.data.reduce(function (a, b) { return a + b; }, 0);
        if (s > topCatSum) { topCatSum = s; topCat = ds; }
      });
      var peakIdx = 0, peakVal = -1;
      labels.forEach(function (l, i) {
        var s = 0; datasets.forEach(function (ds) { s += ds.data[i] || 0; });
        if (s > peakVal) { peakVal = s; peakIdx = i; }
      });
      var chart = _renderCorpChartPNG(datasets, labels);
      var now = new Date();
      var genStamp = now.toLocaleDateString('en-MY', { day: '2-digit', month: 'short', year: 'numeric' }) +
        ' ' + now.toLocaleTimeString('en-MY', { hour: '2-digit', minute: '2-digit' });
      var genBy = (RS.currentUser && RS.currentUser.email) || 'admin';

      var wb = new ExcelJS.Workbook();
      wb.creator = 'Rasumi Apps Admin Console';
      wb.created = now;
      wb.title = 'Usage Analytics Report';

      // ═══ Sheet 1: Summary ═══
      var s1 = wb.addWorksheet('Summary', { views: [{ showGridLines: false }] });
      for (var c = 1; c <= 12; c++) s1.getColumn(c).width = 9.2;

      // Letterhead banner
      s1.mergeCells(1, 1, 1, 7);
      s1.getCell(1, 1).value = { richText: [
        { font: { bold: true, size: 20, color: { argb: _CORP.pink }, name: 'Calibri' }, text: 'R' },
        { font: { bold: true, size: 20, color: { argb: _CORP.white }, name: 'Calibri' }, text: 'asumi Apps' }
      ] };
      s1.getCell(1, 1).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      s1.mergeCells(1, 8, 1, 12);
      s1.getCell(1, 8).value = 'USAGE ANALYTICS REPORT';
      s1.getCell(1, 8).font = { bold: true, size: 11, color: { argb: _CORP.white }, name: 'Calibri' };
      s1.getCell(1, 8).alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };
      s1.getRow(1).height = 32;
      for (var c = 1; c <= 12; c++) s1.getCell(1, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: _CORP.navy } };

      s1.mergeCells(2, 1, 2, 12);
      var metaLine = 'Generated ' + genStamp + '   ·   Period: ' + (opts.context || 'Usage Summary') + '   ·   By: ' + genBy;
      s1.getCell(2, 1).value = metaLine;
      s1.getCell(2, 1).font = { size: 9.5, italic: true, color: { argb: 'FFCBD5E1' }, name: 'Calibri' };
      s1.getCell(2, 1).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      s1.getRow(2).height = 18;
      for (var c = 1; c <= 12; c++) s1.getCell(2, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: _CORP.navy2 } };

      s1.getRow(3).height = 10;

      s1.getCell(4, 1).value = 'KEY METRICS';
      s1.getCell(4, 1).font = { bold: true, size: 9, color: { argb: _CORP.textMute }, name: 'Calibri' };
      s1.getRow(4).height = 16;

      var kpis = [
        { c1: 1, c2: 3, label: 'TOTAL EVENTS', value: _fmtNum(totalEvents), color: _CORP.cyan, size: 18 },
        { c1: 4, c2: 6, label: 'TOP CATEGORY', value: topCat.label + '  (' + _fmtNum(topCatSum) + ')', color: _CORP.purple, size: 12 },
        { c1: 7, c2: 9, label: 'PEAK PERIOD', value: (labels[peakIdx] || '—') + '  (' + _fmtNum(peakVal < 0 ? 0 : peakVal) + ')', color: _CORP.green, size: 12 },
        { c1: 10, c2: 12, label: 'ACTIVE CATEGORIES', value: String(datasets.length), color: _CORP.orange, size: 18 }
      ];
      s1.getRow(5).height = 15;
      s1.getRow(6).height = 30;
      kpis.forEach(function (k) {
        s1.mergeCells(5, k.c1, 5, k.c2);
        s1.getCell(5, k.c1).value = k.label;
        s1.getCell(5, k.c1).font = { bold: true, size: 8, color: { argb: _CORP.textMute }, name: 'Calibri' };
        s1.getCell(5, k.c1).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

        s1.mergeCells(6, k.c1, 6, k.c2);
        s1.getCell(6, k.c1).value = k.value;
        s1.getCell(6, k.c1).font = { bold: true, size: k.size, color: { argb: k.color }, name: 'Calibri' };
        s1.getCell(6, k.c1).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

        for (var r = 5; r <= 6; r++) for (var cc = k.c1; cc <= k.c2; cc++) {
          s1.getCell(r, cc).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: _CORP.cardBg } };
        }
        _excelBoxBorder(s1, 5, k.c1, 6, k.c2, _CORP.border, 'thin');
        var bStyle = { style: 'medium', color: { argb: k.color } };
        for (var cc = k.c1; cc <= k.c2; cc++) s1.getCell(6, cc).border = Object.assign({}, s1.getCell(6, cc).border, { bottom: bStyle });
      });

      s1.getRow(7).height = 12;
      s1.getCell(8, 1).value = 'USAGE TREND';
      s1.getCell(8, 1).font = { bold: true, size: 10, color: { argb: _CORP.textDark }, name: 'Calibri' };
      s1.getRow(8).height = 16;

      // Chart is displayed narrower than it's rendered (900px) so its right
      // edge lands inside column L — 12 columns × 9.2 width ≈ 768px at Calibri
      // 11's ~7px/unit, so 756px display + a small left inset stays clear of
      // that boundary and keeps the chart visually aligned under the banner.
      var chartDispW = 756;
      var chartDispH = Math.round(chartDispW * chart.height / chart.width);
      var imgId = wb.addImage({ base64: chart.dataUrl, extension: 'png' });
      s1.addImage(imgId, { tl: { col: 0.1, row: 8.25 }, ext: { width: chartDispW, height: chartDispH } });
      var chartRows = Math.ceil(chartDispH / 20) + 1; // ~20px per default row
      var chartEndRow = 9 + chartRows;
      for (var r = 9; r < chartEndRow; r++) s1.getRow(r).height = 15;

      // ── Usage data table, right under the chart — same sheet, so the
      // report is a single self-contained page (chart + full figures together).
      var dataTitleRow = chartEndRow + 1;
      s1.getCell(dataTitleRow, 1).value = 'USAGE DATA';
      s1.getCell(dataTitleRow, 1).font = { bold: true, size: 10, color: { argb: _CORP.textDark }, name: 'Calibri' };
      s1.getRow(dataTitleRow).height = 16;

      var tbl1 = _writeUsageTable(s1, dataTitleRow + 1, datasets, labels, { setColumnWidths: false, wrapCategory: true });

      var footerRow1 = tbl1.totalRow + 2;
      s1.mergeCells(footerRow1, 1, footerRow1, Math.max(12, tbl1.lastCol));
      s1.getCell(footerRow1, 1).value = 'Rasumi Apps Admin Console   ·   Confidential — Internal Use Only   ·   Generated ' + genStamp;
      s1.getCell(footerRow1, 1).font = { italic: true, size: 8, color: { argb: _CORP.textMute }, name: 'Calibri' };
      s1.getCell(footerRow1, 1).alignment = { horizontal: 'center' };
      s1.getCell(footerRow1, 1).border = { top: { style: 'thin', color: { argb: _CORP.border } } };

      // ═══ Sheet 2: Data (same table, standalone — frozen header + autofilter
      // for admins who want to pivot/filter without scrolling past the chart) ═══
      var s2 = wb.addWorksheet('Data');
      var tbl2 = _writeUsageTable(s2, 1, datasets, labels, { setColumnWidths: true, wrapCategory: false });
      s2.views = [{ state: 'frozen', ySplit: 1 }];
      s2.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: tbl2.lastCol } };

      s2.mergeCells(tbl2.totalRow + 2, 1, tbl2.totalRow + 2, tbl2.lastCol);
      s2.getCell(tbl2.totalRow + 2, 1).value = 'Rasumi Apps Admin Console   ·   Confidential — Internal Use Only   ·   Generated ' + genStamp;
      s2.getCell(tbl2.totalRow + 2, 1).font = { italic: true, size: 8, color: { argb: _CORP.textMute }, name: 'Calibri' };

      wb.xlsx.writeBuffer().then(function (buffer) {
        var blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = (opts.fileBase || 'Rasumi_Usage_Report') + '_' + _tsCompact() + '.xlsx';
        document.body.appendChild(a); a.click();
        setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 150);
        rToast('Exported', 'ok');
      }).catch(function (err) { rToast('Export failed: ' + err.message, 'err'); });
    });
  }

  window.rExportDashChart = function () {
    var canvas = $r('d-usage-canvas');
    if (!canvas || !canvas._exportData) { rToast('No data to export', 'warn'); return; }
    var data = canvas._exportData;
    var viewLabel = { day: 'Daily', week: 'Weekly', month: 'Monthly' }[window.dashChartState.view] || 'Weekly';
    var typeLabel = window.dashChartState.type === 'dev' ? 'By Device' : 'By App';
    _buildUsageExcelReport(data, {
      context: viewLabel + ' Breakdown · ' + typeLabel,
      fileBase: 'Rasumi_Usage_' + typeLabel.replace(/\s+/g, '') + '_' + viewLabel
    });
  };

  // Opens the standalone printable Full Report page (report/index.html) in a
  // new tab. That page pulls its own live data straight from Supabase — no
  // params to pass, it always renders the current Mon–Sun week.
  window.rOpenFullReport = function () {
    var view = (window.dashChartState && window.dashChartState.view) || 'week';
    window.open('report/?view=' + encodeURIComponent(view), '_blank');
  };

  window.dashDrawUsageChart = function (canvas, datasets, labels) {
    var dpr = window.devicePixelRatio || 1;
    var wrap = canvas.parentElement;
    var W = wrap ? (wrap.offsetWidth || 800) : 800;
    var H = 220;
    canvas.width = W * dpr; canvas.height = H * dpr;
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    var pL = 46, pR = 16, pT = 14, pB = 32;
    var cW = W - pL - pR, cH = H - pT - pB, n = labels.length;
    var maxVal = 0;
    datasets.forEach(function (ds) { ds.data.forEach(function (v) { if (v > maxVal) maxVal = v; }); });
    if (!maxVal) maxVal = 10;
    var nice = Math.pow(10, Math.floor(Math.log10(maxVal)));
    maxVal = Math.ceil(maxVal / nice) * nice;

    function xP(i) { return pL + (n > 1 ? i / (n - 1) : 0.5) * cW; }
    function yP(v) { return pT + cH - (v / maxVal) * cH; }

    // Grid lines + Y labels
    for (var g = 0; g <= 4; g++) {
      var gy = pT + g / 4 * cH;
      ctx.strokeStyle = 'rgba(255,255,255,0.05)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pL, gy); ctx.lineTo(W - pR, gy); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.28)'; ctx.font = '10px var(--rc-font)'; ctx.textAlign = 'right';
      ctx.fillText(Math.round(maxVal * (1 - g / 4)), pL - 5, gy + 3);
    }
    // X labels
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.font = '10px sans-serif'; ctx.textAlign = 'center';
    var skip = n > 20 ? 3 : n > 10 ? 2 : 1;
    labels.forEach(function (l, i) { if (i % skip === 0) ctx.fillText(l, xP(i), H - pB + 14); });

    // Lines + area fills
    datasets.forEach(function (ds) {
      var isArr = Array.isArray(ds.color);
      var mainC = isArr ? ds.color[0] : ds.color;
      var pts = ds.data.map(function (v, i) { return { x: xP(i), y: yP(v) }; });
      // Area
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      for (var i = 1; i < pts.length; i++) {
        var cx = (pts[i - 1].x + pts[i].x) / 2;
        ctx.bezierCurveTo(cx, pts[i - 1].y, cx, pts[i].y, pts[i].x, pts[i].y);
      }
      ctx.lineTo(pts[pts.length - 1].x, pT + cH); ctx.lineTo(pts[0].x, pT + cH); ctx.closePath();
      var grad = ctx.createLinearGradient(0, pT, 0, pT + cH);
      grad.addColorStop(0, mainC + '2e'); grad.addColorStop(1, mainC + '00');
      ctx.fillStyle = grad; ctx.fill();
      // Line
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      for (var i = 1; i < pts.length; i++) {
        var cx = (pts[i - 1].x + pts[i].x) / 2;
        ctx.bezierCurveTo(cx, pts[i - 1].y, cx, pts[i].y, pts[i].x, pts[i].y);
      }
      if (isArr) {
        var lineGrad = ctx.createLinearGradient(pL, 0, W - pR, 0);
        lineGrad.addColorStop(0, ds.color[0]);
        lineGrad.addColorStop(0.5, ds.color[1]);
        lineGrad.addColorStop(1, ds.color[2]);
        ctx.strokeStyle = lineGrad;
      } else {
        ctx.strokeStyle = mainC;
      }
      ctx.lineWidth = 1; ctx.stroke();
      // Dots
      pts.forEach(function (p, i) {
        if (!ds.data[i]) return;
        ctx.beginPath(); ctx.arc(p.x, p.y, 3, 0, Math.PI * 2); ctx.fillStyle = mainC; ctx.fill();
      });
    });

    canvas._base = ctx.getImageData(0, 0, canvas.width, canvas.height);
    canvas._chart = { datasets: datasets, labels: labels, xP: xP, yP: yP, pL: pL, pR: pR, pT: pT, pB: pB, cW: cW, cH: cH, W: W, H: H, n: n };

    canvas.onmousemove = function (e) {
      var cd = canvas._chart; if (!cd) return;
      var rect = canvas.getBoundingClientRect();
      var mx = e.clientX - rect.left;
      if (mx < cd.pL) mx = cd.pL; if (mx > cd.W - cd.pR) mx = cd.W - cd.pR;
      var ratio = (mx - cd.pL) / cd.cW;
      var idx = Math.round(ratio * (cd.n - 1));
      if (idx < 0) idx = 0; if (idx >= cd.n) idx = cd.n - 1;

      var snapX = cd.xP(idx);
      ctx.putImageData(canvas._base, 0, 0);

      ctx.beginPath(); ctx.moveTo(snapX, cd.pT); ctx.lineTo(snapX, cd.pT + cd.cH);
      ctx.strokeStyle = 'rgba(255,255,255,0.15)'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]); ctx.stroke(); ctx.setLineDash([]);

      var tt = $r('d-chart-tooltip');
      var lines = ['<div style="color:var(--rc-text-dim);font-size:10px;margin-bottom:6px">' + cd.labels[idx] + '</div>'];
      var total = 0;
      cd.datasets.forEach(function (ds) {
        var v = ds.data[idx];
        if (!v) return;
        total += v;
        var mainC = Array.isArray(ds.color) ? ds.color[0] : ds.color;
        var cStyle = Array.isArray(ds.color) ? 'background:linear-gradient(135deg,' + ds.color.join(',') + ')' : 'background:' + ds.color;
        ctx.beginPath(); ctx.arc(snapX, cd.yP(v), 5, 0, Math.PI * 2);
        ctx.fillStyle = mainC; ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = '#080c13'; ctx.stroke();
        lines.push('<div style="display:flex;justify-content:space-between;gap:12px">' +
          '<span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;' + cStyle + ';margin-right:6px"></span>' + esc(ds.label) + '</span>' +
          '<span style="font-weight:600">' + v + '</span></div>');
      });
      if (total === 0) lines.push('<div style="color:#64748b">No data</div>');

      if (tt) {
        tt.innerHTML = lines.join('');
        tt.style.display = 'block';
        tt.style.left = (snapX > cd.W / 2 ? snapX - tt.offsetWidth - 15 : snapX + 15) + 'px';
        tt.style.top = (cd.pT + 10) + 'px';
      }
    };
    canvas.onmouseleave = function () {
      var tt = $r('d-chart-tooltip');
      if (tt) tt.style.display = 'none';
      if (canvas._base) ctx.putImageData(canvas._base, 0, 0);
    };
  };

  // ── Dashboard Charts ──
  // ── DISK: Animated gradient donut — breathing glow + rotating shimmer + tip pulse ──
  function _drawDiskDonut(canvas, pct, usedLabel) {
    if (canvas._animFrame) { cancelAnimationFrame(canvas._animFrame); canvas._animFrame = null; }

    var dpr = window.devicePixelRatio || 1;
    var cssW = canvas.clientWidth || 220;
    var cssH = canvas.clientHeight || 155;
    canvas.width = cssW * dpr;
    canvas.height = cssH * dpr;
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';

    var ctx = canvas.getContext('2d');
    var W = cssW, H = cssH, cx = W / 2, cy = H / 2;
    var R = Math.min(W, H) * 0.40;
    var lw = R * 0.30;
    var startA = -Math.PI / 2;
    var endA = startA + Math.PI * 2 * Math.min(Math.max(pct, 0), 100) / 100;
    var t0 = null;

    function frame(ts) {
      if (!t0) t0 = ts;
      var elapsed = ts - t0;

      // Breathing: 0→1→0 over 2s
      var breathe = (1 - Math.cos((elapsed % 2000) / 2000 * Math.PI * 2)) / 2;
      // Shimmer: highlight point sweeps along the filled arc over 3s
      var shimmerAngle = startA + ((elapsed % 3000) / 3000) * (endA - startA);

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.scale(dpr, dpr);

      // ── Track ring ──
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      ctx.lineWidth = lw;
      ctx.lineCap = 'butt';
      ctx.stroke();

      if (pct > 0.5) {
        var g = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
        g.addColorStop(0, '#D97757');
        g.addColorStop(0.45, '#b200ff');
        g.addColorStop(1, '#ff00aa');

        // Effect 1 — Breathing outer glow: spread and opacity oscillate with breathe
        ctx.beginPath();
        ctx.arc(cx, cy, R, startA, endA);
        ctx.strokeStyle = 'rgba(217,119,87,' + (0.08 + 0.14 * breathe).toFixed(2) + ')';
        ctx.lineWidth = lw + 6 + 10 * breathe;
        ctx.lineCap = 'round';
        ctx.stroke();

        // ── Main arc ──
        ctx.beginPath();
        ctx.arc(cx, cy, R, startA, endA);
        ctx.strokeStyle = g;
        ctx.lineWidth = lw;
        ctx.lineCap = 'round';
        ctx.stroke();

        // Effect 2 — Rotating shimmer: white radial highlight sweeps the arc every 3s
        if (shimmerAngle >= startA && shimmerAngle <= endA) {
          var shimX = cx + R * Math.cos(shimmerAngle);
          var shimY = cy + R * Math.sin(shimmerAngle);
          var shimR = lw * 0.55;
          var sg = ctx.createRadialGradient(shimX, shimY, 0, shimX, shimY, shimR);
          sg.addColorStop(0, 'rgba(255,255,255,0.55)');
          sg.addColorStop(0.4, 'rgba(255,255,255,0.15)');
          sg.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.beginPath();
          ctx.arc(shimX, shimY, shimR, 0, Math.PI * 2);
          ctx.fillStyle = sg;
          ctx.fill();
        }

        // Effect 3 — Tip pulse: glowing spot at the leading edge beats with breathe
        var tipX = cx + R * Math.cos(endA);
        var tipY = cy + R * Math.sin(endA);
        var tipR = lw * (0.45 + 0.25 * breathe);
        var tg = ctx.createRadialGradient(tipX, tipY, 0, tipX, tipY, tipR);
        tg.addColorStop(0, 'rgba(255,255,255,' + (0.7 + 0.3 * breathe).toFixed(2) + ')');
        tg.addColorStop(0.35, 'rgba(255,0,170,0.5)');
        tg.addColorStop(1, 'rgba(255,0,170,0)');
        ctx.beginPath();
        ctx.arc(tipX, tipY, tipR, 0, Math.PI * 2);
        ctx.fillStyle = tg;
        ctx.fill();
      }

      // ── Centre text ──
      ctx.shadowBlur = 0;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold ' + Math.round(H * 0.23) + 'px Inter,sans-serif';
      ctx.fillText(Math.round(pct) + '%', cx, cy - H * 0.05);
      ctx.fillStyle = '#6B7A8F';
      ctx.font = Math.round(H * 0.075) + 'px Inter,sans-serif';
      ctx.fillText(usedLabel + ' used', cx, cy + H * 0.13);

      ctx.restore();
      canvas._animFrame = requestAnimationFrame(frame);
    }

    canvas._animFrame = requestAnimationFrame(frame);
  }

  // ── RAM: Animated capsule ring — breathing glow + tip pulse via rAF ──
  function _drawRamDots(canvas, pct, usedLabel) {
    // Cancel previous animation loop on this canvas before redrawing
    if (canvas._animFrame) { cancelAnimationFrame(canvas._animFrame); canvas._animFrame = null; }

    var dpr = window.devicePixelRatio || 1;
    var cssW = canvas.clientWidth || 220;
    var cssH = canvas.clientHeight || 155;
    canvas.width = cssW * dpr;
    canvas.height = cssH * dpr;
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';

    var ctx = canvas.getContext('2d');
    var W = cssW, H = cssH, cx = W / 2, cy = H / 2;
    var base = Math.min(W, H);
    var ringR = base * 0.39;
    var dotW = base * 0.038;          // capsule narrow axis
    var dotH = base * 0.120;          // capsule tall axis — matches disk donut thickness
    var N = 36;                    // fewer dots = visible gap between each capsule
    var filled = Math.round(N * Math.min(Math.max(pct, 0), 100) / 100);
    var hw = dotW / 2, hh = dotH / 2, cr = hw;

    function lerpC(c1, c2, t) {
      var r1 = parseInt(c1.slice(1, 3), 16), g1 = parseInt(c1.slice(3, 5), 16), b1 = parseInt(c1.slice(5, 7), 16);
      var r2 = parseInt(c2.slice(1, 3), 16), g2 = parseInt(c2.slice(3, 5), 16), b2 = parseInt(c2.slice(5, 7), 16);
      return 'rgb(' + Math.round(r1 + (r2 - r1) * t) + ',' + Math.round(g1 + (g2 - g1) * t) + ',' + Math.round(b1 + (b2 - b1) * t) + ')';
    }

    // Draw a rounded-rect capsule centred at (0,0) in local space
    function pill(ctx) {
      ctx.beginPath();
      ctx.moveTo(-hw + cr, -hh);
      ctx.lineTo(hw - cr, -hh);
      ctx.arcTo(hw, -hh, hw, -hh + cr, cr);
      ctx.lineTo(hw, hh - cr);
      ctx.arcTo(hw, hh, hw - cr, hh, cr);
      ctx.lineTo(-hw + cr, hh);
      ctx.arcTo(-hw, hh, -hw, hh - cr, cr);
      ctx.lineTo(-hw, -hh + cr);
      ctx.arcTo(-hw, -hh, -hw + cr, -hh, cr);
      ctx.closePath();
    }

    var t0 = null;

    function frame(ts) {
      if (!t0) t0 = ts;
      // Breathing: smooth sine 0→1→0 over 2 seconds
      var phase = ((ts - t0) % 2000) / 2000;
      var breathe = (1 - Math.cos(phase * Math.PI * 2)) / 2;
      // glow ranges 7–18 for body dots, tip gets 2.2× at peak
      var glow = 7 + 11 * breathe;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.scale(dpr, dpr);

      for (var i = 0; i < N; i++) {
        var a = (i / N) * Math.PI * 2 - Math.PI / 2;
        var x = cx + ringR * Math.cos(a);
        var y = cy + ringR * Math.sin(a);
        var t = i / N;
        var isTip = (i === filled - 1);

        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(a - Math.PI / 2);  // long axis → radial direction

        if (i < filled) {
          var col = t < 0.33 ? lerpC('#b200ff', '#D97757', t / 0.33)
            : t < 0.66 ? lerpC('#D97757', '#ff00aa', (t - 0.33) / 0.33)
              : lerpC('#ff00aa', '#b200ff', (t - 0.66) / 0.34);

          // Effect 1 — Breathing glow on all filled capsules
          pill(ctx);
          ctx.fillStyle = col;
          ctx.shadowColor = col;
          ctx.shadowBlur = isTip ? glow * 2.2 : glow;
          ctx.fill();

          // Effect 2 — Tip pulse: second fill pass doubles the brightness at the leading edge
          if (isTip) {
            pill(ctx);
            ctx.shadowBlur = glow * 1.5;
            ctx.fill();
          }
          ctx.shadowBlur = 0;
        } else {
          pill(ctx);
          ctx.fillStyle = 'rgba(255,255,255,0.06)';
          ctx.fill();
        }
        ctx.restore();
      }

      // Centre text — clear shadow before drawing
      ctx.shadowBlur = 0;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold ' + Math.round(H * 0.23) + 'px Inter,sans-serif';
      ctx.fillText(Math.round(pct) + '%', cx, cy - H * 0.05);
      ctx.fillStyle = '#6B7A8F';
      ctx.font = Math.round(H * 0.075) + 'px Inter,sans-serif';
      ctx.fillText(usedLabel + ' used', cx, cy + H * 0.13);

      ctx.restore();
      canvas._animFrame = requestAnimationFrame(frame);
    }

    canvas._animFrame = requestAnimationFrame(frame);
  }

  function initDashCharts() {
    if (typeof Chart === 'undefined') return;

    // ── CPU: Gradient line chart with 24H/7D/1M range ──
    var cpuCanvas = $r('r-chart-cpu');
    if (cpuCanvas) {
      if (RS._charts.cpu) { RS._charts.cpu.destroy(); delete RS._charts.cpu; }
      // Build blue→green 5-stop gradient along X axis
      var cpuCtx = cpuCanvas.getContext('2d');
      var cpuGrad = cpuCtx.createLinearGradient(0, 0, cpuCanvas.offsetWidth || 400, 0);
      cpuGrad.addColorStop(0, '#1a7fff');
      cpuGrad.addColorStop(0.25, '#00ccdd');
      cpuGrad.addColorStop(0.5, '#00e5aa');
      cpuGrad.addColorStop(0.75, '#00ef80');
      cpuGrad.addColorStop(1, '#39ff6e');
      // Vertical fill gradient (transparent under the line)
      var cpuFill = cpuCtx.createLinearGradient(0, 0, 0, cpuCanvas.offsetHeight || 180);
      cpuFill.addColorStop(0, 'rgba(0,220,140,0.18)');
      cpuFill.addColorStop(1, 'rgba(0,220,140,0)');
      RS._charts.cpu = new Chart(cpuCanvas, {
        type: 'line',
        data: {
          labels: [],
          datasets: [{
            data: [],
            borderColor: cpuGrad,
            backgroundColor: cpuFill,
            borderWidth: 2,
            pointRadius: 3,
            pointBackgroundColor: cpuGrad,
            pointBorderColor: 'transparent',
            pointHoverRadius: 5,
            tension: 0.45,
            fill: true,
            spanGaps: false   // gaps = offline periods
          }]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          animation: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: { label: function (ctx) { return ' ' + ctx.parsed.y + '%'; } },
              backgroundColor: 'rgba(10,14,26,0.9)',
              titleColor: '#aaa', bodyColor: '#00e887',
              borderColor: 'rgba(0,220,140,0.3)', borderWidth: 1
            },
          },
          scales: {
            x: {
              grid: { color: 'rgba(255,255,255,0.04)' },
              ticks: { color: '#6B7A8F', font: { size: 8 }, maxTicksLimit: 8, maxRotation: 0 }
            },
            y: {
              grid: { color: 'rgba(255,255,255,0.04)' },
              ticks: { color: '#6B7A8F', font: { size: 8 }, stepSize: 20, callback: function (v) { return v + '%'; } },
              beginAtZero: true, max: 100
            }
          }
        }
      });
      // Custom drag-to-pan (no external plugin needed)
      _initCpuPan(RS._charts.cpu, cpuCanvas);
    }
    if (!RS._cpuRange) RS._cpuRange = '24H';

    // ── RAM: Custom dots circle — no Chart.js, drawn via _drawRamDots ──
    var ramCanvas = $r('r-chart-ram');
    if (ramCanvas) {
      if (RS._charts.ram) { RS._charts.ram.destroy(); delete RS._charts.ram; }
      RS._charts.ram = null;
      _drawRamDots(ramCanvas, 0, '0 GB');
    }

    // ── DISK: Custom gradient donut — no Chart.js, drawn via _drawDiskDonut ──
    var diskCanvas = $r('r-chart-disk');
    if (diskCanvas) {
      if (RS._charts.disk) { RS._charts.disk.destroy(); delete RS._charts.disk; }
      RS._charts.disk = null;
      _drawDiskDonut(diskCanvas, 0, '0 GB');
    }

    updateChartFromDevice();
  }

  function updateChartFromDevice() {
    var d = RS._selectedDevice ? RS.devices[RS._selectedDevice] : null;
    if (!d || typeof Chart === 'undefined') return;

    // RAM — custom dots circle
    var ramCanvas = $r('r-chart-ram');
    if (ramCanvas && d.ram_pct !== undefined) {
      var ramUsed = Math.round(d.ram_pct);
      var ramLabelUsed = d.ram_used_gb !== undefined ? d.ram_used_gb + ' GB' : ramUsed + '%';
      _drawRamDots(ramCanvas, ramUsed, ramLabelUsed);
    }

    // DISK — custom gradient donut
    var diskCanvas = $r('r-chart-disk');
    if (diskCanvas && d.disk_pct !== undefined) {
      var diskUsed = Math.round(d.disk_pct);
      var diskLabelUsed = d.disk_used_gb !== undefined ? d.disk_used_gb + ' GB' : diskUsed + '%';
      _drawDiskDonut(diskCanvas, diskUsed, diskLabelUsed);
    }

    // CPU — fetch based on current range
    if (RS.supa && d.id) fetchCpuChart(d.id, RS._cpuRange || '24H');
  }

  // ── CPU chart range toggle (called by 24H / 7D / 1M buttons) ──
  window.rCpuRange = function (range, btn) {
    RS._cpuRange = range;
    RS._cpuUserPanning = false;
    if (RS._charts.cpu && typeof RS._charts.cpu.resetZoom === 'function') {
      RS._charts.cpu.resetZoom('none');
    }
    document.querySelectorAll('.r-ctab').forEach(function (b) { b.classList.remove('r-ctab-active'); });
    if (btn) btn.classList.add('r-ctab-active');
    var d = RS._selectedDevice ? RS.devices[RS._selectedDevice] : null;
    if (d && d.id) fetchCpuChart(d.id, range);
  };

  // ── Fetch + render CPU chart for given hostname and range ──
  function fetchCpuChart(hostname, range) {
    if (!RS.supa || !hostname) return;
    var now = Date.now();
    var groupByDay = range === '7D' || range === '1M';
    var since;
    if (range === '1H') {
      // From 8am today — enough to fill full pan range
      var startDt = new Date(); startDt.setHours(8, 0, 0, 0);
      since = startDt.toISOString();
    } else if (range === '24H') {
      var startDt = new Date(); startDt.setDate(startDt.getDate() - 3); startDt.setHours(0, 0, 0, 0);
      since = startDt.toISOString();
    } else {
      var msBack = range === '7D' ? 7 * 864e5 : 30 * 864e5;
      since = new Date(now - msBack).toISOString();
    }

    RS.supa.from('machine_telemetry')
      .select('cpu_pct,recorded_at')
      .eq('hostname', hostname)
      .gte('recorded_at', since)
      .order('recorded_at', { ascending: true })
      .limit(2000)
      .then(function (res) {
        var rows = res.data || [];
        var labels = [], data = [];

        var minLabel = null, maxLabel = null;
        if (range === '1H') {
          // 1H: 1-minute slots from 8am today.
          // maxLabel = CEILING 5-min mark of now → axis always ends on a gridline, no trailing empty canvas.
          // Forward-fill between telemetry writes → continuous line when panning to historical data.
          var nowDt1H = new Date(); nowDt1H.setSeconds(0, 0); // actual current minute (for live pin)
          var ceilMins1H = Math.ceil(nowDt1H.getMinutes() / 5) * 5;
          var maxDt1H = new Date(nowDt1H.getTime());
          if (ceilMins1H >= 60) {
            maxDt1H.setHours(maxDt1H.getHours() + 1, 0, 0, 0);
          } else {
            maxDt1H.setMinutes(ceilMins1H, 0, 0);
          }
          var minDt1H = new Date(maxDt1H.getTime() - 45 * 60000); // 9×5min intervals = 10 gridlines
          var eightAm1H = new Date(); eightAm1H.setHours(8, 0, 0, 0);
          if (minDt1H < eightAm1H) minDt1H = eightAm1H;

          var slotStart = new Date(); slotStart.setHours(8, 0, 0, 0);
          var slotEnd = new Date(maxDt1H); // extend to ceil mark so maxLabel is in the labels array
          var slotMap1H = {};
          var cur1H = new Date(slotStart.getTime());
          while (cur1H.getTime() <= slotEnd.getTime()) {
            var lbl1H = String(cur1H.getHours()).padStart(2, '0') + ':' + String(cur1H.getMinutes()).padStart(2, '0');
            labels.push(lbl1H);
            data.push(null);
            slotMap1H[lbl1H] = data.length - 1;
            cur1H = new Date(cur1H.getTime() + 60000); // +1 min
          }
          rows.forEach(function (r) {
            var dt = new Date(r.recorded_at);
            dt.setSeconds(0, 0);
            var lbl = String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0');
            var idx = slotMap1H[lbl];
            if (idx !== undefined) data[idx] = r.cpu_pct != null ? Math.round(r.cpu_pct * 10) / 10 : null;
          });
          // Pin actual current-minute slot to live CPU (before forward-fill so it propagates forward)
          var _liveDev = RS.devices && RS.devices[hostname];
          if (_liveDev && _liveDev.cpu_pct != null) {
            var _nowLbl = String(nowDt1H.getHours()).padStart(2, '0') + ':' + String(nowDt1H.getMinutes()).padStart(2, '0');
            var _nowIdx = slotMap1H[_nowLbl];
            if (_nowIdx !== undefined) data[_nowIdx] = Math.round(_liveDev.cpu_pct * 10) / 10;
          }
          // Forward-fill: carry each non-null value forward through null gaps between 10-min writes.
          // Ensures the line is continuous across ALL panned viewports.
          // Slots before the very first telemetry write remain null (machine was offline).
          var _ffVal = null;
          for (var _fi = 0; _fi < data.length; _fi++) {
            if (data[_fi] !== null) { _ffVal = data[_fi]; }
            else if (_ffVal !== null) { data[_fi] = _ffVal; }
          }
          minLabel = String(minDt1H.getHours()).padStart(2, '0') + ':' + String(minDt1H.getMinutes()).padStart(2, '0');
          maxLabel = String(maxDt1H.getHours()).padStart(2, '0') + ':' + String(maxDt1H.getMinutes()).padStart(2, '0');
        } else if (!groupByDay) {
          // 24H: Fetch last 3 days to allow panning (30-min intervals)
          var startDt = new Date(); startDt.setDate(startDt.getDate() - 3); startDt.setHours(0, 0, 0, 0);
          var endDt = new Date(); endDt.setHours(23, 30, 0, 0);
          var slotMap = {};
          var current = new Date(startDt.getTime());
          while (current.getTime() <= endDt.getTime()) {
            var label = String(current.getDate()).padStart(2, '0') + '/' +
              String(current.getMonth() + 1).padStart(2, '0') + ' ' +
              String(current.getHours()).padStart(2, '0') + ':' +
              String(current.getMinutes()).padStart(2, '0');
            labels.push(label);
            data.push(0);
            slotMap[label] = data.length - 1;
            current = new Date(current.getTime() + 1800000); // add 30 mins
          }

          rows.forEach(function (r) {
            var dt = new Date(r.recorded_at);
            dt.setMinutes(Math.floor(dt.getMinutes() / 30) * 30, 0, 0);
            var label = String(dt.getDate()).padStart(2, '0') + '/' +
              String(dt.getMonth() + 1).padStart(2, '0') + ' ' +
              String(dt.getHours()).padStart(2, '0') + ':' +
              String(dt.getMinutes()).padStart(2, '0');
            var idx = slotMap[label];
            if (idx !== undefined) {
              data[idx] = r.cpu_pct != null ? Math.round(r.cpu_pct * 10) / 10 : 0;
            }
          });

          // 4-hour sliding window from now
          var nowDt = new Date();
          nowDt.setMinutes(Math.floor(nowDt.getMinutes() / 30) * 30, 0, 0);
          var minDt = new Date(nowDt.getTime() - 4 * 3600000); // 4 hours ago

          minLabel = String(minDt.getDate()).padStart(2, '0') + '/' +
            String(minDt.getMonth() + 1).padStart(2, '0') + ' ' +
            String(minDt.getHours()).padStart(2, '0') + ':' +
            String(minDt.getMinutes()).padStart(2, '0');
          maxLabel = String(nowDt.getDate()).padStart(2, '0') + '/' +
            String(nowDt.getMonth() + 1).padStart(2, '0') + ' ' +
            String(nowDt.getHours()).padStart(2, '0') + ':' +
            String(nowDt.getMinutes()).padStart(2, '0');
        } else {
          // 7D / 1M — group by calendar day, average per day
          var days = range === '7D' ? 7 : 30;
          var dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
          var dayMap = {};
          rows.forEach(function (r) {
            if (r.cpu_pct == null) return;
            var dt = new Date(r.recorded_at);
            var key = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
            if (!dayMap[key]) dayMap[key] = { sum: 0, n: 0 };
            dayMap[key].sum += r.cpu_pct; dayMap[key].n++;
          });
          for (var i = days - 1; i >= 0; i--) {
            var dt = new Date(now - i * 864e5);
            var key = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
            labels.push(range === '7D' ? dayNames[dt.getDay()] : (dt.getDate() + '/' + (dt.getMonth() + 1)));
            var s = dayMap[key];
            data.push(s && s.n ? Math.round(s.sum / s.n * 10) / 10 : 0);
          }
        }

        var cpuChart = RS._charts.cpu;
        if (!cpuChart) return;

        var cpuCanvas = $r('r-chart-cpu');
        var colors = _hashColors(hostname);
        if (cpuCanvas) {
          var cpuCtx = cpuCanvas.getContext('2d');
          var cpuGrad = cpuCtx.createLinearGradient(0, 0, cpuCanvas.offsetWidth || 400, 0);
          cpuGrad.addColorStop(0, colors[0]);
          cpuGrad.addColorStop(0.5, colors[1]);
          cpuGrad.addColorStop(1, colors[2]);
          var cpuFill = cpuCtx.createLinearGradient(0, 0, 0, 180);
          cpuFill.addColorStop(0, colors[0] + '40');
          cpuFill.addColorStop(1, colors[0] + '00');
          cpuChart.data.datasets[0].borderColor = cpuGrad;
          cpuChart.data.datasets[0].backgroundColor = cpuFill;
          if (cpuChart.options.plugins.tooltip) {
            cpuChart.options.plugins.tooltip.bodyColor = colors[0];
            cpuChart.options.plugins.tooltip.borderColor = colors[0] + '40';
          }
        }

        cpuChart.data.labels = labels;
        cpuChart.data.datasets[0].data = data;

        // Force array of colors for points so Chart.js clears old gradient cache
        cpuChart.data.datasets[0].pointBackgroundColor = data.map(function () { return colors[2]; });
        cpuChart.data.datasets[0].pointBorderColor = data.map(function () { return colors[2]; });
        cpuChart.data.datasets[0].pointHoverBackgroundColor = data.map(function () { return colors[2]; });
        cpuChart.data.datasets[0].borderWidth = 1;

        // Keep continuous line to show smooth bukit shape
        cpuChart.data.datasets[0].spanGaps = true;

        // All views: explicit label-lookup callback so Chart.js never falls back to raw indices
        cpuChart.options.scales.x.ticks.callback = function (val) {
          var lbl = cpuChart.data.labels[val];
          return lbl !== undefined ? lbl : '';
        };

        if (range === '1H') {
          // 1H: no dots on line — only live overlay dot at current time
          cpuChart.data.datasets[0].pointRadius = 0;
          cpuChart.data.datasets[0].pointHoverRadius = 3;
          // afterBuildTicks: physically removes non-5-min ticks → exactly 10 gridlines
          // t.value is the index at this stage — use labels array for lookup
          var _1hLabels = labels;
          cpuChart.options.scales.x.afterBuildTicks = function (axis) {
            axis.ticks = axis.ticks.filter(function (t) {
              var lbl = _1hLabels[t.value] || '';
              var parts = lbl.split(':');
              if (parts.length < 2) return false;
              return parseInt(parts[1], 10) % 5 === 0;
            });
          };
          cpuChart.options.scales.x.ticks.autoSkip = false;
          cpuChart.options.scales.x.ticks.maxTicksLimit = 200;
        } else {
          cpuChart.data.datasets[0].pointRadius = 1;
          // Restore default tick behaviour for 24H / 7D / 1M
          cpuChart.options.scales.x.afterBuildTicks = undefined;
          cpuChart.options.scales.x.ticks.autoSkip = true;
          cpuChart.options.scales.x.ticks.maxTicksLimit = 8;
        }

        if (groupByDay) {
          // 7D/1M: clear any x-axis window so full range is visible
          cpuChart.options.scales.x.min = undefined;
          cpuChart.options.scales.x.max = undefined;
        } else if (!RS._cpuUserPanning) {
          cpuChart.options.scales.x.min = minLabel;
          cpuChart.options.scales.x.max = maxLabel;
        }
        cpuChart.update('none');

        // Live blinking dot — for 24H and 1H when device is currently online
        var dev = RS._selectedDevice ? RS.devices[RS._selectedDevice] : null;
        var isLive = !groupByDay && dev && deviceStatus(dev) === 'online';
        RS._cpuLiveDotParams = { isLive: isLive, data: data.slice(), color: colors[2] };
        _updateCpuLiveDot(cpuChart, isLive, data, colors[2]);
      }).catch(function () { });
  }

  // Position the blinking overlay dot on the last non-null point within the visible viewport
  function _updateCpuLiveDot(chart, isLive, data, color) {
    var dot = document.getElementById('r-cpu-live');
    if (!dot) return;
    if (!isLive) { dot.style.display = 'none'; return; }
    // Apply device-matched color via CSS variable
    if (color) {
      dot.style.setProperty('--cpu-dot-color', color);
      // Convert hex to rgba for glow — works for 6-char hex
      var r = parseInt(color.slice(1, 3), 16) || 0;
      var g = parseInt(color.slice(3, 5), 16) || 0;
      var b = parseInt(color.slice(5, 7), 16) || 0;
      dot.style.setProperty('--cpu-dot-glow', 'rgba(' + r + ',' + g + ',' + b + ',0.7)');
    }
    // Find actual last non-null data point across the full dataset
    var lastIdx = data.length - 1;
    while (lastIdx >= 0 && data[lastIdx] == null) lastIdx--;
    if (lastIdx < 0) { dot.style.display = 'none'; return; }
    // Hide dot if user has panned the live point outside the visible viewport
    var lbls = chart.data.labels;
    var maxLabel = chart.options.scales.x.max;
    var minLabel = chart.options.scales.x.min;
    var viewMaxIdx = maxLabel !== undefined ? lbls.indexOf(maxLabel) : lbls.length - 1;
    var viewMinIdx = minLabel !== undefined ? lbls.indexOf(minLabel) : 0;
    if (viewMaxIdx < 0) viewMaxIdx = lbls.length - 1;
    if (viewMinIdx < 0) viewMinIdx = 0;
    if (lastIdx > viewMaxIdx || lastIdx < viewMinIdx) { dot.style.display = 'none'; return; }
    try {
      var meta = chart.getDatasetMeta(0);
      var point = meta.data[lastIdx];
      if (!point) { dot.style.display = 'none'; return; }
      dot.style.display = 'block';
      dot.style.left = point.x + 'px';
      dot.style.top = point.y + 'px';
    } catch (e) { dot.style.display = 'none'; }
  }

  // Custom drag-to-pan for CPU chart (replaces chartjs-plugin-zoom on category axes).
  // Admin drags left/right to scroll the 3-hour window; no scrollbar shown.
  function _initCpuPan(chart, canvas) {
    var dragX = null;

    function doPan(dx) {
      var lbls = chart.data.labels;
      if (!lbls || lbls.length < 2) return;
      try {
        var xScale = chart.scales.x;
        var chartPx = xScale.right - xScale.left;
        var curMin = chart.options.scales.x.min;
        var curMax = chart.options.scales.x.max;
        var minIdx = curMin !== undefined ? lbls.indexOf(curMin) : 0;
        var maxIdx = curMax !== undefined ? lbls.indexOf(curMax) : lbls.length - 1;
        if (minIdx < 0) minIdx = 0;
        if (maxIdx < 0) maxIdx = lbls.length - 1;
        var visSlots = maxIdx - minIdx + 1;
        var slotDelta = Math.round(-dx * visSlots / chartPx);
        if (slotDelta === 0) return;
        var newMin = Math.max(0, minIdx + slotDelta);
        var newMax = newMin + visSlots - 1;
        if (newMax >= lbls.length) { newMax = lbls.length - 1; newMin = Math.max(0, newMax - visSlots + 1); }
        chart.options.scales.x.min = lbls[newMin];
        chart.options.scales.x.max = lbls[newMax];
        chart.update('none');
        // Re-position / hide live dot after viewport shift
        if (RS._cpuLiveDotParams) {
          _updateCpuLiveDot(chart, RS._cpuLiveDotParams.isLive, RS._cpuLiveDotParams.data, RS._cpuLiveDotParams.color);
        }
      } catch (e) { }
    }

    // Mouse
    canvas.addEventListener('mousedown', function (e) {
      dragX = e.clientX;
      RS._cpuUserPanning = true;
      clearTimeout(RS._cpuPanTimer);
      canvas.style.cursor = 'grabbing';
    });
    canvas.addEventListener('mousemove', function (e) {
      if (dragX === null) return;
      doPan(e.clientX - dragX);
      dragX = e.clientX;
    });
    function endDrag() {
      if (dragX !== null) {
        RS._cpuPanTimer = setTimeout(function () { RS._cpuUserPanning = false; }, 8000);
      }
      dragX = null;
      canvas.style.cursor = 'grab';
    }
    canvas.addEventListener('mouseup', endDrag);
    canvas.addEventListener('mouseleave', endDrag);
    canvas.style.cursor = 'grab';

    // Touch
    canvas.addEventListener('touchstart', function (e) {
      if (e.touches.length === 1) {
        dragX = e.touches[0].clientX;
        RS._cpuUserPanning = true;
        clearTimeout(RS._cpuPanTimer);
      }
    }, { passive: true });
    canvas.addEventListener('touchmove', function (e) {
      if (e.touches.length === 1 && dragX !== null) {
        e.preventDefault();
        doPan(e.touches[0].clientX - dragX);
        dragX = e.touches[0].clientX;
      }
    }, { passive: false });
    canvas.addEventListener('touchend', function () {
      if (dragX !== null) RS._cpuPanTimer = setTimeout(function () { RS._cpuUserPanning = false; }, 8000);
      dragX = null;
    });
  }

  // Set CPU chart x-axis to show ~3 hours ending at current time.
  // Uses direct Chart.js options (no plugin) — avoids the silent-fail of zoomScale on category axes.
  function _cpuScrollToNow(chart) {
    try {
      var lbls = chart.data.labels;
      if (!lbls || !lbls.length) return;
      var now = new Date();
      var nowLabel = String(now.getHours()).padStart(2, '0') + ':' +
        String(Math.floor(now.getMinutes() / 10) * 10).padStart(2, '0');
      // Find closest label to current time
      var nowIdx = lbls.indexOf(nowLabel);
      if (nowIdx < 0) nowIdx = lbls.length - 1;
      var visible = 18;                                          // 18 × 10 min = ~3 hours
      var maxIdx = Math.min(nowIdx + 2, lbls.length - 1);     // slight right padding
      var minIdx = Math.max(maxIdx - visible + 1, 0);
      chart.options.scales.x.min = lbls[minIdx];
      chart.options.scales.x.max = lbls[maxIdx];
      chart.update('none');
    } catch (e) { }
  }

  // ── DEVICES ────────────────────────────────────────────────
  // Sort state for Device Fleet table
  RS._devSort = RS._devSort || { col: null, dir: 1 };

  function _devSortedDevs(devs) {
    var col = RS._devSort.col;
    var dir = RS._devSort.dir;
    if (!col) return devs;
    return devs.slice().sort(function (a, b) {
      var av, bv;
      switch (col) {
        case 'hostname': av = (a.hostname || '').toLowerCase(); bv = (b.hostname || '').toLowerCase(); break;
        case 'id': av = (RS._devBranchMap && RS._devBranchMap[(a.hostname || '').toLowerCase()] || '').toLowerCase(); bv = (RS._devBranchMap && RS._devBranchMap[(b.hostname || '').toLowerCase()] || '').toLowerCase(); break;
        case 'branch': av = _branchName((RS._devBranchMap && RS._devBranchMap[(a.hostname || '').toLowerCase()]) || '').toLowerCase(); bv = _branchName((RS._devBranchMap && RS._devBranchMap[(b.hostname || '').toLowerCase()]) || '').toLowerCase(); break;
        case 'status': av = a._status || ''; bv = b._status || ''; break;
        case 'users': av = (_devU(a) || {}).n_users || 0; bv = (_devU(b) || {}).n_users || 0; break;
        case 'job': av = (a.current_job || '').toLowerCase(); bv = (b.current_job || '').toLowerCase(); break;
        case 'version': av = parseFloat(a.version) || 0; bv = parseFloat(b.version) || 0; break;
        case 'heartbeat': av = (a.last_heartbeat || a.last_seen || '').toString(); bv = (b.last_heartbeat || b.last_seen || '').toString(); break;
        default: return 0;
      }
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return 0;
    });
  }

  function _devThStyle() { return 'cursor:pointer;user-select:none;white-space:nowrap'; }

  function _devTh(label, col, width) {
    var active = RS._devSort.col === col;
    var arrow = active ? (RS._devSort.dir === 1 ? ' ↑' : ' ↓') : ' <span style="opacity:0.25">↕</span>';
    var style = _devThStyle() + (active ? ';color:#D97757' : '') + (width ? ';width:' + width : '');
    return '<th style="' + style + '" onclick="rSortDevices(\'' + col + '\')">' + label + arrow + '</th>';
  }

  // Map full app names → short display labels for Current Job column
  var _JOB_LABEL = {
    'renamer hq': 'RENAMER',
    'fv branch': 'RENAMER FV',
    'pdf splitter': 'SPLITTER',
    'pdf studio': 'PDF STUDIO',
    'quick rename': 'QUICK RENAME',
    'vibes automation': 'VIBES',
    'scanify': 'SCANIFY'
  };
  function _fmtJob(raw) {
    if (!raw) return null;
    var lower = raw.toLowerCase().trim();
    if (lower === 'idle' || lower === 'offline' || lower === '') return null;
    return _JOB_LABEL[lower] || raw.toUpperCase();
  }

  // ── Shared PCs (03/12/2026): which login IDs use each PC, from app_user_sessions (admin_device_users) ──
  RS._devView = RS._devView || 'all';
  RS._devOpen = RS._devOpen || {};
  function _devU(d) { return (RS._devUsers || {})[String((d && d.id) || '').trim().toLowerCase()] || null; }
  function _devLoadUsers() {
    if (!RS.supa || RS.userRole !== 'superadmin') return;
    if (RS._devUsersAt && Date.now() - RS._devUsersAt < 60000) return;
    RS._devUsersAt = Date.now();
    RS.supa.rpc('admin_device_users', { p_days: 30 }).then(function (r) {
      if (!r || r.error || !r.data || typeof r.data !== 'object') return;
      RS._devUsers = r.data;
      if (RS.route === 'r-devices') rFilterDevices(($r('r-dev-filter') || {}).value || '');
    }, function () { });
  }
  function _devViewOk(d) {
    var u = _devU(d), n = u ? u.n_users : 0;
    return RS._devView === 'all' || (RS._devView === 'shared' ? n > 1 : n <= 1);
  }
  function _devUid(u) { return u === 'mustaqim' ? 'Super Admin' : u; }
  function _devUsersRow(d, host) {
    var u = _devU(d); if (!u || !(u.users || []).length) return '';
    var tot = u.logins || 1;
    var rows = u.users.map(function (x) {
      var pc = Math.round((x.n || 0) / tot * 100);
      return '<tr><td class="r-font-mono" style="color:#e2e8f0">' + esc(_devUid(x.u)) +
        (x.team ? ' <span class="r-badge r-badge-warn" style="font-size:9px;margin-left:4px" title="Team / old shared ID, not a personal sign-up">TEAM ID</span>' : '') +
        (x.name && x.u !== 'mustaqim' ? '<div style="font-size:10px;color:#64748b;font-family:var(--rc-font)">' + esc(x.name) + '</div>' : '') + '</td>' +
        '<td style="font-size:11px;color:#94a3b8">' + esc(x.dept || '—') + '</td>' +
        '<td style="font-size:11px;color:#94a3b8">' + esc(x.branch || 'HQ') + '</td>' +
        '<td style="text-align:right;color:#e2e8f0">' + (x.n || 0) + '</td>' +
        '<td><div style="display:flex;align-items:center;gap:8px"><div style="flex:1;height:5px;border-radius:3px;background:rgba(255,255,255,.07);overflow:hidden"><div style="height:100%;width:' + pc + '%;background:#D97757"></div></div><span style="font-size:10px;color:#94a3b8;width:30px;text-align:right">' + pc + '%</span></div></td>' +
        '<td style="font-size:11px">' + fmtTs(x.last) + '</td></tr>';
    }).join('');
    return '<tr class="r-dev-users" data-dev-users="' + host + '"' + (RS._devOpen[d.id] ? '' : ' style="display:none"') + '><td></td><td colspan="9" style="padding:6px 10px 12px;background:rgba(255,255,255,.015)">' +
      '<div style="font-size:10px;letter-spacing:.08em;color:#64748b;margin:2px 0 6px">IDS ON THIS PC · LAST 30 DAYS · ' + u.n_users + ' ID' + (u.n_users > 1 ? 'S' : '') + ' · ' + tot + ' LOGINS</div>' +
      '<table class="r-table" style="margin:0"><thead><tr><th style="width:230px">ID</th><th style="width:110px">Department</th><th style="width:70px">Branch</th><th style="width:60px;text-align:right">Logins</th><th>Share</th><th style="width:150px">Last login</th></tr></thead><tbody>' + rows + '</tbody></table></td></tr>';
  }
  window.rDevToggleUsers = function (host) {
    RS._devOpen[host] = !RS._devOpen[host];
    var tr = document.querySelector('tr[data-dev-users="' + (window.CSS && CSS.escape ? CSS.escape(host) : host) + '"]');
    if (tr) tr.style.display = RS._devOpen[host] ? '' : 'none';
    var ic = document.getElementById('devcaret-' + host);
    if (ic) ic.className = 'fa-solid fa-chevron-' + (RS._devOpen[host] ? 'down' : 'right');
  };
  window.rDevView = function (v) {
    RS._devView = v;
    document.querySelectorAll('[data-dev-view]').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-dev-view') === v); });
    rFilterDevices(($r('r-dev-filter') || {}).value || '');
  };
  function _devViewChips() {
    var all = Object.values(RS.devices), sh = all.filter(function (d) { var u = _devU(d); return u && u.n_users > 1; }).length;
    var b = function (v, t) { return '<button class="r-btn-sm' + (RS._devView === v ? ' active' : '') + '" data-dev-view="' + v + '" onclick="rDevView(\'' + v + '\')"' + (RS._devView === v ? ' style="border-color:#D97757;color:#D97757"' : '') + '>' + t + '</button>'; };
    return '<span id="r-dev-views" style="display:inline-flex;gap:6px;margin-right:8px">' + b('all', 'All (' + all.length + ')') + b('shared', 'Shared PCs (' + sh + ')') + b('personal', 'Personal (' + (all.length - sh) + ')') + '</span>';
  }

  function renderDevices() {
    _devLoadUsers();
    var devs = _devSortedDevs(Object.values(RS.devices).filter(_devViewOk));
    var view = $r('r-view-area');
    if (!view) return;
    view.innerHTML =
      '<div class="r-panel">' +
      '<div class="r-panel-hdr">' +
      '<h3><i class="fa-solid fa-server"></i> All Machines (' + devs.length + ')</h3>' +
      '<div class="r-filter-bar">' + _devViewChips() +
      '<input class="r-filter-input" id="r-dev-filter" placeholder="Filter hostname or ID…" oninput="rFilterDevices(this.value)">' +
      '<select class="r-filter-sel" id="r-dev-stat" onchange="rFilterDevices($r(\'r-dev-filter\').value)">' +
      '<option value="">All Status</option>' +
      '<option value="online">Online</option>' +
      '<option value="stale">Stale</option>' +
      '<option value="offline">Offline</option>' +
      '</select>' +
      '</div>' +
      '</div>' +
      '<div class="r-table-wrap">' +
      '<table class="r-table">' +
      '<thead><tr>' +
      '<th style="width:32px"></th>' +
      _devTh('Hostname', 'hostname', '200px') +
      _devTh('ID', 'id', '110px') +
      _devTh('Branch', 'branch', '80px') +
      _devTh('Users (30 days)', 'users', '130px') +
      _devTh('Status', 'status', '90px') +
      _devTh('Current Job', 'job', '130px') +
      _devTh('Version', 'version', '75px') +
      _devTh('Last Heartbeat', 'heartbeat', '155px') +
      '<th style="width:90px">Action</th>' +
      '</tr></thead>' +
      '<tbody id="r-dev-tbody">' + devRows(devs) + '</tbody>' +
      '</table>' +
      '</div>' +
      '</div>';
  }

  window.rSortDevices = function (col) {
    if (RS._devSort.col === col) {
      RS._devSort.dir *= -1;
    } else {
      RS._devSort.col = col;
      RS._devSort.dir = 1;
    }
    renderDevices();
    // re-apply active filter if any
    var fq = ($r('r-dev-filter') || {}).value || '';
    var stat = ($r('r-dev-stat') || {}).value || '';
    if (fq || stat) rFilterDevices(fq);
  };

  function devRows(devs) {
    if (!devs.length) return '<tr><td colspan="10" class="r-empty-td">' + (RS._devView === 'all' ? 'No machines reporting. Ensure Rasumi Apps is running.' : 'No machines in this view.') + '</td></tr>';
    var isSuperAdmin = RS.userRole === 'superadmin';
    return devs.map(function (d) {
      var sc = { online: 'r-badge-ok', stale: 'r-badge-warn', offline: 'r-badge-err' }[d._status] || 'r-badge-muted';
      var branchId = (d.branch_id || (RS._devBranchMap && RS._devBranchMap[(d.hostname || '').toLowerCase()]) || '').toLowerCase();
      var branchDisp = _branchName(branchId);
      var isOwner = branchDisp === 'SUPER ADMIN';  // covers 'mustaqim' OR 'super admin' in logs
      var du = _devU(d), shared = du && du.n_users > 1;
      var brCell = isOwner ? 'EVERYWHERE' : (du && du.branch ? du.branch : _devBranch(branchId));
      var safeHost = esc(d.id);

      // ID column — mustaqim masked for non-superadmins; permanently concealed
      var idCell;
      if (isOwner) {
        if (isSuperAdmin) {
          // Superadmin: masked by default, clickable eye to toggle reveal
          idCell = '<td class="r-font-mono" style="white-space:nowrap">' +
            '<span id="devid-' + safeHost + '" data-real="' + esc(branchId) + '" data-hidden="1" ' +
            'style="letter-spacing:2px;color:#64748b">••••••••</span>' +
            '<button onclick="event.stopPropagation();rToggleDevId(\'' + safeHost + '\')" ' +
            'id="devid-btn-' + safeHost + '" title="Reveal ID" ' +
            'style="background:none;border:none;color:rgba(255,255,255,0.25);cursor:pointer;font-size:11px;margin-left:5px;padding:0">' +
            '<i class="fa-solid fa-eye"></i></button>' +
            '</td>';
        } else {
          // Non-superadmin: permanently hidden, dimmed eye, no click
          idCell = '<td class="r-font-mono" style="white-space:nowrap">' +
            '<span style="letter-spacing:2px;color:#334155">••••••••</span>' +
            '<span title="Access restricted" style="color:rgba(255,255,255,0.1);font-size:11px;margin-left:5px">' +
            '<i class="fa-solid fa-eye-slash"></i></span>' +
            '</td>';
        }
      } else {
        idCell = '<td class="r-font-mono" style="font-size:11px;color:#94a3b8">' + esc(branchId || '—') + '</td>';
      }

      var jobLabel = _fmtJob(d.current_job);
      var jobCell = jobLabel
        ? '<span style="color:#D97757;font-size:11px;font-weight:600;letter-spacing:.5px">' + esc(jobLabel) + '</span>'
        : d._status === 'offline'
          ? '<span style="color:#334155">—</span>'
          : '<span style="color:#475569;font-size:11px">IDLE</span>';

      var usersCell = !du ? '<span style="color:#334155">—</span>'
        : shared ? '<button class="r-badge r-badge-warn" style="cursor:pointer;border:none;font-family:inherit" title="Show the IDs that use this PC" onclick="event.stopPropagation();rDevToggleUsers(\'' + safeHost + '\')">Shared · ' + du.n_users + ' IDs</button>'
        : '<span style="font-size:11px;color:#64748b;cursor:pointer" title="Show logins" onclick="event.stopPropagation();rDevToggleUsers(\'' + safeHost + '\')">1 ID · ' + (du.logins || 0) + ' logins</span>';
      return '<tr onclick="rNav(\'r-device:' + safeHost + '\')" style="cursor:pointer">' +
        '<td><span class="r-status-dot ' + d._status + '"></span></td>' +
        '<td class="r-font-mono">' + (du ? '<i id="devcaret-' + safeHost + '" class="fa-solid fa-chevron-' + (RS._devOpen[d.id] ? 'down' : 'right') + '" style="font-size:9px;color:#64748b;margin-right:6px;cursor:pointer;width:9px" onclick="event.stopPropagation();rDevToggleUsers(\'' + safeHost + '\')"></i>' : '<i style="display:inline-block;width:15px"></i>') + safeHost + '</td>' +
        idCell +
        '<td style="font-size:11px;color:#94a3b8">' + esc(brCell) + '</td>' +
        '<td>' + usersCell + '</td>' +
        '<td><span class="r-badge ' + sc + '">' + d._status.toUpperCase() + '</span></td>' +
        '<td>' + jobCell + '</td>' +
        '<td style="color:#94a3b8">' + esc(d.version || '—') + '</td>' +
        '<td>' + fmtTs(d.last_heartbeat || d.last_seen) + '</td>' +
        '<td><button class="r-btn-sm" onclick="event.stopPropagation();rNav(\'r-device:' + safeHost + '\')">Detail →</button></td>' +
        '</tr>' + _devUsersRow(d, safeHost);
    }).join('');
  }

  // Toggle masked ID visibility — superadmin only
  window.rToggleDevId = function (hostname) {
    if (RS.userRole !== 'superadmin') return;
    var span = document.getElementById('devid-' + hostname);
    var btn = document.getElementById('devid-btn-' + hostname);
    if (!span) return;
    var hidden = span.getAttribute('data-hidden') === '1';
    if (hidden) {
      span.textContent = span.getAttribute('data-real');
      span.style.letterSpacing = '';
      span.style.color = '#e2e8f0';
      span.setAttribute('data-hidden', '0');
      if (btn) btn.innerHTML = '<i class="fa-solid fa-eye-slash"></i>';
    } else {
      span.textContent = '••••••••';
      span.style.letterSpacing = '2px';
      span.style.color = '#64748b';
      span.setAttribute('data-hidden', '1');
      if (btn) btn.innerHTML = '<i class="fa-solid fa-eye"></i>';
    }
  };

  window.rFilterDevices = function (q) {
    var stat = ($r('r-dev-stat') || {}).value || '';
    var lq = (q || '').toLowerCase();
    var devs = _devSortedDevs(Object.values(RS.devices).filter(function (d) {
      var u = _devU(d), ids = u ? (u.users || []).map(function (x) { return x.u; }).join(' ') : '';
      return (!lq || d.id.toLowerCase().indexOf(lq) !== -1 || ids.indexOf(lq) !== -1) && (!stat || d._status === stat) && _devViewOk(d);
    }));
    var tbody = $r('r-dev-tbody');
    if (tbody) tbody.innerHTML = devRows(devs);
    var vw = $r('r-dev-views'); if (vw) vw.outerHTML = _devViewChips();
  };

  // ── DEVICE DETAIL ──────────────────────────────────────────
  function renderDeviceDetail(hostname) {
    var d = RS.devices[hostname];
    var view = $r('r-view-area');
    if (!view) return;

    var metaHTML = d
      ? '<div class="r-detail-meta">' +
      '<span><b>Status:</b> ' + esc((d.status || 'IDLE').toUpperCase()) + '</span>' +
      '<span><b>Current Job:</b> ' + esc(d.current_job || '—') + '</span>' +
      '<span><b>Pending Files:</b> ' + (d.pending_files !== undefined ? d.pending_files : '—') + '</span>' +
      '<span><b>Version:</b> ' + esc(d.version || '—') + '</span>' +
      '<span><b>Last Heartbeat:</b> ' + fmtTs(d.last_heartbeat || d.last_seen) + '</span>' +
      '</div>'
      : '<div class="r-alert-item warn">Machine not in live snapshot — may be offline</div>';

    // Health panel (if telemetry data exists)
    var healthPanel = d ? (
      '<div class="r-dev-mid-row" style="margin-bottom:12px">' +
      '<div class="r-panel" style="margin:0;grid-column:span 2;min-width:0">' +
      '<div class="r-panel-title" style="display:flex;align-items:center;gap:8px">' +
      '<i class="fa-solid fa-chart-line"></i> APP USAGE' +
      '<div style="margin-left:auto;display:flex;gap:4px">' +
      '<button class="r-btn-sm" id="dd-chart-week" onclick="rDdChartView(\'week\',\'' + esc(hostname) + '\')">Week</button>' +
      '<button class="r-btn-sm" id="dd-chart-month" onclick="rDdChartView(\'month\',\'' + esc(hostname) + '\')">Month</button>' +
      '</div>' +
      '</div>' +
      '<div id="dd-chart-wrap" style="position:relative;height:230px;margin-top:8px">' +
      '<canvas id="dd-usage-canvas" style="display:block"></canvas>' +
      '<div id="dd-chart-tooltip" style="display:none;position:absolute;background:rgba(8,12,19,0.97);border:1px solid rgba(255,255,255,0.1);border-radius:6px;padding:8px 12px;font-size:11px;pointer-events:none;z-index:10;line-height:1.9;min-width:140px"></div>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:8px;margin-top:8px">' +
      '<div id="dd-chart-legend" style="display:flex;gap:14px;flex-wrap:wrap;font-size:11px;flex:1"></div>' +
      '<button class="r-btn-sm" onclick="rDdExportUsage(\'' + esc(hostname) + '\')" title="Export XLS"><i class="fa-solid fa-file-excel"></i> Export</button>' +
      '</div>' +
      '</div>' +
      '<div class="r-panel" style="margin:0">' +
      '<div class="r-panel-title"><i class="fa-solid fa-server"></i> SYSTEM TELEMETRY</div>' +
      buildSysTeleHTML(d) +
      '</div>' +
      '<div class="r-panel" style="margin:0;display:flex;flex-direction:column;">' +
      '<div class="r-panel-title" style="display:flex;align-items:center;justify-content:space-between;">' +
      '<span><i class="fa-solid fa-map-location-dot"></i> DEVICE LOCATION</span>' +
      '<span style="font-size:10px;color:#64748b;font-weight:normal;letter-spacing:0.5px">' + (d.geo_region ? 'LOCATION: ' + esc(([d.geo_region, d.geo_country].filter(Boolean).join(', ')).toUpperCase()) : 'IP: ' + esc(d.public_ip || d.ip_address || 'Unknown')) + '</span>' +
      '</div>' +
      '<div style="flex:1;position:relative;border-radius:6px;overflow:hidden;background:#0f172a;min-height:200px;">' +
      '<iframe width="100%" height="100%" frameborder="0" style="border:0;position:absolute;top:0;left:0;" src="https://maps.google.com/maps?q=' + (d.geo_manual ? esc([d.geo_region, d.geo_country].filter(Boolean).join(', ')) : (d.geo_lat && d.geo_lon ? (d.geo_lat + ',' + d.geo_lon) : esc(d.public_ip || d.location || 'Kuala Lumpur, Malaysia'))) + '&t=k&z=13&ie=UTF8&iwloc=&output=embed" allowfullscreen></iframe>' +
      '</div>' +
      '</div>' +
      '<div class="r-panel" style="margin:0">' +
      '<div class="r-panel-title" style="display:flex;align-items:center;gap:8px">' +
      '<i class="fa-solid fa-heart-pulse"></i> DEVICE HEALTH' +
      '<div style="margin-left:auto;display:flex;gap:6px;align-items:center">' +
      '<div style="position:relative">' +
      '<button class="r-btn-sm" onclick="rDdDiskSettingsToggle(this)" title="Select disks to clean"><i class="fa-solid fa-gear"></i></button>' +
      '<div id="dd-disk-menu" class="r-health-disk-menu" style="display:none">' +
      '<div style="font-size:10px;color:#94a3b8;margin-bottom:6px;letter-spacing:0.5px;font-weight:600">SELECT DISKS TO CLEAN</div>' +
      '<div id="dd-disk-list" style="color:#475569;font-size:11px">— Run health check first —</div>' +
      '</div>' +
      '</div>' +
      '<button class="r-btn-sm" id="dd-cleanup-btn" onclick="rDdDiskCleanup(\'' + esc(hostname) + '\')">' +
      '<i class="fa-solid fa-broom"></i> Disk Clean Up</button>' +
      '<button class="r-btn-sm" id="dd-health-refresh-btn" onclick="rDdHealthRefresh(\'' + esc(hostname) + '\')">' +
      '<i class="fa-solid fa-rotate"></i> Refresh</button>' +
      '</div>' +
      '</div>' +
      '<div id="dd-health-body" style="margin-top:10px">' +
      '<div class="r-health-placeholder">' +
      '<i class="fa-solid fa-heart-pulse" style="font-size:22px;opacity:0.3;margin-bottom:8px"></i>' +
      '<span>Loading last known health snapshot…</span>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="r-panel" style="margin:0;display:flex;flex-direction:column;">' +
      '<div class="r-panel-title"><i class="fa-solid fa-terminal"></i> LIVE STREAM</div>' +
      '<div class="r-terminal" id="r-terminal" style="height:270px;overflow-y:auto"><p class="r-term-line info">Showing device logs…<span class="r-term-cursor"></span></p></div>' +
      '</div>' +
      '</div>'
    ) : '';

    view.innerHTML =
      '<div class="r-panel">' +
      '<div class="r-panel-hdr">' +
      '<h3>' + (d ? '<span class="r-status-dot ' + d._status + '"></span> ' : '') + esc(hostname) + '</h3>' +
      '<button class="r-btn-sm" onclick="rNav(\'r-devices\')">← Fleet</button>' +
      '<button class="r-btn-sm" onclick="rNav(\'r-dashboard\');rSelectNode(\'' + esc(hostname) + '\')">Dashboard View</button>' +
      '</div>' +
      metaHTML +
      '<div class="r-tab-bar">' +
      '<div class="r-tab active" id="rtab-activity" onclick="rDdTab(\'activity\',\'' + esc(hostname) + '\')">Activity Log</div>' +
      '<div class="r-tab"        id="rtab-jobs"     onclick="rDdTab(\'jobs\',\'' + esc(hostname) + '\')">Jobs</div>' +
      '<div class="r-tab"        id="rtab-errors"   onclick="rDdTab(\'errors\',\'' + esc(hostname) + '\')">Errors</div>' +
      '<div class="r-tab"        id="rtab-cmds"     onclick="rDdTab(\'cmds\',\'' + esc(hostname) + '\')">Commands</div>' +
      '</div>' +
      '<div id="r-dd-content" class="r-dd-content"></div>' +
      '</div>' +
      healthPanel;

    RS._currentDdHostname = hostname;
    rDdTab('activity', hostname);
    setTimeout(function () { if (window.rDdChartView) window.rDdChartView('week', hostname); }, 80);
    setTimeout(function () {
      var cached = RS._healthCache && RS._healthCache[hostname];
      if (cached) {
        _rDdRenderHealth(cached, hostname);
        return;
      }
      if (!RS.supa) return;
      // Prefer the persisted device_health_status snapshot — this is what
      // both the once-a-day auto-sync AND a manual Refresh write to, so it
      // shows the latest known health the moment the panel opens, without
      // waiting on a fresh live round-trip. Falls back to the legacy
      // commands-table lookup (pre-auto-sync devices / migration not yet
      // run) if the RPC comes back empty.
      RS.supa.rpc('device_health_get', { p_hostname: hostname }).then(function (res) {
        var row = res.data && res.data[0];
        if (row && row.health_json) {
          _rDdRenderHealth(row.health_json, hostname, row.synced_at, row.source);
          return;
        }
        RS.supa.from('commands')
          .select('result,created_at')
          .eq('target_machine', hostname)
          .eq('type', 'HEALTH_CHECK')
          .in('status', ['COMPLETED', 'EXECUTED'])
          .order('created_at', { ascending: false })
          .limit(1)
          .then(function (res2) {
            if (res2.data && res2.data[0] && res2.data[0].result) {
              try { _rDdRenderHealth(JSON.parse(res2.data[0].result), hostname, res2.data[0].created_at); } catch (e) { }
            }
          });
      });
    }, 50);
  }

  window.rDdTab = function (tab, hostname) {
    qra('.r-tab').forEach(function (t) { t.classList.remove('active'); });
    var t = $r('rtab-' + tab); if (t) t.classList.add('active');
    var box = $r('r-dd-content');
    if (!box) return;
    box.innerHTML = '<div class="r-loading"><span class="r-spin"></span> Loading…</div>';
    switch (tab) {
      case 'activity': ddActivity(hostname, box); break;
      case 'jobs': ddJobs(hostname, box); break;
      case 'errors': ddErrors(hostname, box); break;
      case 'cmds': ddCmds(hostname, box); break;
    }
  };

  // _logCache and _recentLogs are initialized in RS state above

  function ddActivity(hostname, box) {
    if (!RS.supa) { box.innerHTML = '<div class="r-empty">Supabase not ready</div>'; return; }
    RS.supa.from('logs').select('*').eq('machine', hostname)
      .order('timestamp', { ascending: false }).limit(5000)
      .then(function (res) {
        var data = res.data || [];
        // Single machine, no date filter (last 5000, newest-first) — already
        // spans multiple calendar days, so build the same cross-day
        // cumulative map used elsewhere (see rLoadVibesActivity/rLoadLogs)
        // straight from it, no extra query needed.
        var cumulativeMap = _vibesTnoDailyBuckets(data);
        _processAndRenderLogs(data, box, '', undefined, undefined, cumulativeMap);
        if (data.length >= 5000) _showTruncNotice(box);
      }).catch(function (err) { box.innerHTML = errBox(err.message); });
  }

  // ── Device Detail: App Usage Chart ────────────────────────────────────────
  var _DD_APPS = [
    { label: 'Renamer', color: '#a855f7', re: /renamer|fv[\s._-]branch/i },
    { label: 'PDF Splitter', color: '#22c55e', re: /pdf[\s._-]?split/i },
    { label: 'Scanify', color: '#D97757', re: /scanify/i },
    { label: 'PDF Studio', color: '#eab308', re: /pdf[\s._-]?studio/i },
    { label: 'Quick Rename', color: '#f97316', re: /quick[\s._-]?rename/i },
    { label: 'Vibes Agent', color: '#ef4444', re: /vibes/i },
  ];

  function _dd2(n) { return n < 10 ? '0' + n : String(n); }
  function _ddIsoDate(d) { return d.getFullYear() + '-' + _dd2(d.getMonth() + 1) + '-' + _dd2(d.getDate()); }

  window.rDdChartView = function (view, hostname) {
    var wb = $r('dd-chart-week'), mb = $r('dd-chart-month');
    if (wb) { wb.style.opacity = view === 'week' ? '1' : '0.45'; wb.style.fontWeight = view === 'week' ? '600' : '400'; }
    if (mb) { mb.style.opacity = view === 'month' ? '1' : '0.45'; mb.style.fontWeight = view === 'month' ? '600' : '400'; }
    var canvas = $r('dd-usage-canvas'); if (!canvas) return;

    var now = new Date(), labels = [], starts = [], ends = [];
    if (view === 'week') {
      var dow = now.getDay();
      var mon = new Date(now); mon.setDate(now.getDate() - (dow === 0 ? 6 : dow - 1)); mon.setHours(0, 0, 0, 0);
      ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach(function (n, i) {
        var d = new Date(mon); d.setDate(mon.getDate() + i);
        labels.push(n); starts.push(_ddIsoDate(d) + 'T00:00:00'); ends.push(_ddIsoDate(d) + 'T23:59:59');
      });
    } else {
      var yr = now.getFullYear(), mo = now.getMonth();
      var dim = new Date(yr, mo + 1, 0).getDate();
      for (var i = 1; i <= dim; i++) {
        var d = new Date(yr, mo, i);
        labels.push(String(i)); starts.push(_ddIsoDate(d) + 'T00:00:00'); ends.push(_ddIsoDate(d) + 'T23:59:59');
      }
    }

    if (!RS.supa) return;
    canvas.style.opacity = '0.35';
    RS.supa.from('logs').select('app_name,timestamp,status')
      .eq('machine', hostname).gte('timestamp', starts[0]).lte('timestamp', ends[ends.length - 1])
      .limit(2000)
      .then(function (res) {
        canvas.style.opacity = '1';
        var data = res.data || [];
        var datasets = _DD_APPS.map(function (grp) {
          return {
            label: grp.label, color: grp.color,
            data: starts.map(function (s, i) {
              return data.filter(function (e) {
                return grp.re.test(e.app_name || '') &&
                  (e.timestamp || '') >= s && (e.timestamp || '') <= ends[i] &&
                  (e.status || '').toUpperCase() === 'COMPLETED';
              }).length;
            })
          };
        }).filter(function (ds) { return ds.data.some(function (v) { return v > 0; }); });

        canvas._exportData = { datasets: datasets, labels: labels, hostname: hostname };
        _ddDraw(canvas, datasets, labels);
        _ddLegend(datasets);
      }).catch(function () { canvas.style.opacity = '1'; });
  };

  function _ddDraw(canvas, datasets, labels) {
    var dpr = window.devicePixelRatio || 1;
    var wrap = canvas.parentElement;
    var W = wrap ? (wrap.offsetWidth || 640) : 640;
    var H = 200;
    canvas.width = W * dpr; canvas.height = H * dpr;
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    var pL = 46, pR = 16, pT = 14, pB = 32;
    var cW = W - pL - pR, cH = H - pT - pB, n = labels.length;
    var maxVal = 0;
    datasets.forEach(function (ds) { ds.data.forEach(function (v) { if (v > maxVal) maxVal = v; }); });
    if (!maxVal) maxVal = 10;
    var nice = Math.pow(10, Math.floor(Math.log10(maxVal)));
    maxVal = Math.ceil(maxVal / nice) * nice;

    function xP(i) { return pL + (n > 1 ? i / (n - 1) : 0.5) * cW; }
    function yP(v) { return pT + cH - (v / maxVal) * cH; }

    // Grid lines + Y labels
    for (var g = 0; g <= 4; g++) {
      var gy = pT + g / 4 * cH;
      ctx.strokeStyle = 'rgba(255,255,255,0.05)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pL, gy); ctx.lineTo(W - pR, gy); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.28)'; ctx.font = '10px monospace'; ctx.textAlign = 'right';
      ctx.fillText(Math.round(maxVal * (1 - g / 4)), pL - 5, gy + 3);
    }
    // X labels
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.font = '10px sans-serif'; ctx.textAlign = 'center';
    var skip = n > 20 ? 3 : n > 10 ? 2 : 1;
    labels.forEach(function (l, i) { if (i % skip === 0) ctx.fillText(l, xP(i), H - pB + 14); });

    // Lines + area fills
    datasets.forEach(function (ds) {
      var isArr = Array.isArray(ds.color);
      var mainC = isArr ? ds.color[0] : ds.color;
      var pts = ds.data.map(function (v, i) { return { x: xP(i), y: yP(v) }; });
      // Area
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      for (var i = 1; i < pts.length; i++) {
        var cx = (pts[i - 1].x + pts[i].x) / 2;
        ctx.bezierCurveTo(cx, pts[i - 1].y, cx, pts[i].y, pts[i].x, pts[i].y);
      }
      ctx.lineTo(pts[pts.length - 1].x, pT + cH); ctx.lineTo(pts[0].x, pT + cH); ctx.closePath();
      var grad = ctx.createLinearGradient(0, pT, 0, pT + cH);
      grad.addColorStop(0, mainC + '2e'); grad.addColorStop(1, mainC + '00');
      ctx.fillStyle = grad; ctx.fill();
      // Line
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      for (var i = 1; i < pts.length; i++) {
        var cx = (pts[i - 1].x + pts[i].x) / 2;
        ctx.bezierCurveTo(cx, pts[i - 1].y, cx, pts[i].y, pts[i].x, pts[i].y);
      }
      if (isArr) {
        var lineGrad = ctx.createLinearGradient(pL, 0, W - pR, 0);
        lineGrad.addColorStop(0, ds.color[0]);
        lineGrad.addColorStop(0.5, ds.color[1]);
        lineGrad.addColorStop(1, ds.color[2]);
        ctx.strokeStyle = lineGrad;
      } else {
        ctx.strokeStyle = mainC;
      }
      ctx.lineWidth = 1; ctx.stroke();
      // Dots
      pts.forEach(function (p, i) {
        if (!ds.data[i]) return;
        ctx.beginPath(); ctx.arc(p.x, p.y, 3, 0, Math.PI * 2); ctx.fillStyle = mainC; ctx.fill();
      });
    });

    // Snapshot base for hover overlay
    canvas._base = ctx.getImageData(0, 0, canvas.width, canvas.height);
    canvas._chart = { datasets: datasets, labels: labels, xP: xP, yP: yP, pL: pL, pR: pR, pT: pT, pB: pB, cW: cW, cH: cH, W: W, H: H, n: n };

    canvas.onmousemove = function (e) {
      var cd = canvas._chart; if (!cd) return;
      var rect = canvas.getBoundingClientRect();
      var mx = e.clientX - rect.left;
      var idx = Math.round((mx - cd.pL) / cd.cW * (cd.n - 1));
      idx = Math.max(0, Math.min(cd.n - 1, idx));

      var c2 = canvas.getContext('2d');
      if (canvas._base) c2.putImageData(canvas._base, 0, 0);
      var dp = window.devicePixelRatio || 1;
      c2.setTransform(dp, 0, 0, dp, 0, 0);
      // Crosshair
      var lx = cd.xP(idx);
      c2.beginPath(); c2.moveTo(lx, cd.pT); c2.lineTo(lx, cd.pT + cd.cH);
      c2.strokeStyle = 'rgba(255,255,255,0.18)'; c2.lineWidth = 1; c2.stroke();
      // Highlight dots
      cd.datasets.forEach(function (ds) {
        var p = { x: cd.xP(idx), y: cd.yP(ds.data[idx] || 0) };
        c2.beginPath(); c2.arc(p.x, p.y, 5, 0, Math.PI * 2);
        c2.fillStyle = ds.color; c2.fill();
        c2.strokeStyle = 'rgba(255,255,255,0.75)'; c2.lineWidth = 1.5; c2.stroke();
      });

      // Tooltip
      var tip = $r('dd-chart-tooltip'); if (!tip) return;
      var html = '<div style="font-weight:600;margin-bottom:4px;color:rgba(255,255,255,0.9);font-size:12px">' + cd.labels[idx] + '</div>';
      cd.datasets.forEach(function (ds) {
        var val = ds.data[idx] || 0;
        html += '<div style="white-space:nowrap"><span style="color:' + ds.color + '">●</span> ' + ds.label + ': <b style="color:#fff">' + val + ' doc' + (val !== 1 ? 's' : '') + '</b></div>';
      });
      tip.innerHTML = html; tip.style.display = 'block';
      var tw = tip.offsetWidth || 160;
      var tx = lx + 14; if (tx + tw > cd.W - cd.pR) tx = lx - tw - 10;
      tip.style.left = tx + 'px'; tip.style.top = '8px';
    };
    canvas.onmouseleave = function () {
      var tip = $r('dd-chart-tooltip'); if (tip) tip.style.display = 'none';
      if (canvas._base) canvas.getContext('2d').putImageData(canvas._base, 0, 0);
    };
  }

  function _ddLegend(datasets) {
    var leg = $r('dd-chart-legend'); if (!leg) return;
    leg.innerHTML = !datasets.length
      ? '<span style="color:rgba(255,255,255,0.3)">No activity this period</span>'
      : datasets.map(function (ds) {
        return '<span style="display:flex;align-items:center;gap:5px">' +
          '<span style="width:9px;height:9px;border-radius:50%;background:' + ds.color + '"></span>' +
          '<span style="color:rgba(255,255,255,0.55)">' + ds.label + '</span></span>';
      }).join('');
  }

  window.rDdExportUsage = function (hostname) {
    var canvas = $r('dd-usage-canvas');
    var ed = canvas && canvas._exportData;
    if (!ed || !ed.datasets.length) { rToast('No data to export', 'warn'); return; }
    var viewBtn = $r('dd-chart-month');
    var isMonth = viewBtn && viewBtn.style.opacity === '1';
    _buildUsageExcelReport(ed, {
      context: (isMonth ? 'Monthly' : 'Weekly') + ' Breakdown · ' + hostname,
      fileBase: 'Rasumi_Usage_' + hostname.replace(/[^a-z0-9]+/ig, '') + '_' + (isMonth ? 'Monthly' : 'Weekly')
    });
  };
  // ── End App Usage Chart ────────────────────────────────────────────────

  // ── Device Health Card ─────────────────────────────────────────────────

  function _fmtBytes(b) {
    if (!b || b === 0) return '0 B';
    var u = ['B', 'KB', 'MB', 'GB', 'TB'], i = Math.floor(Math.log(b) / Math.log(1024));
    return (b / Math.pow(1024, i)).toFixed(1) + ' ' + u[i];
  }

  function _healthRow(label, val) {
    return '<div class="r-health-row"><span class="r-health-label">' + label + '</span><span class="r-health-val">' + val + '</span></div>';
  }

  window.rDdHealthRefresh = function (hostname) {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    var body = $r('dd-health-body');
    var btn = $r('dd-health-refresh-btn');
    if (!body) return;
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-rotate fa-spin"></i> Refreshing'; }
    body.innerHTML = '<div class="r-health-placeholder"><i class="fa-solid fa-rotate fa-spin" style="font-size:22px;opacity:0.5;display:block;margin-bottom:8px"></i>Sending HEALTH_CHECK to device…</div>';
    if (!RS.supa) {
      body.innerHTML = '<div class="r-health-placeholder" style="color:#ef4444">Supabase not ready</div>';
      if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-rotate"></i> Refresh'; }
      return;
    }
    var user = RS.currentUser;
    rInsertCmd({
      target_machine: hostname,
      type: 'HEALTH_CHECK',
      status: 'PENDING',
      created_at: new Date().toISOString(),
      created_by: user ? user.email : 'admin'
    }).select('id').then(function (res) {
      if (res.error || !res.data || !res.data[0]) {
        body.innerHTML = '<div class="r-health-placeholder" style="color:#ef4444">Failed to send command</div>';
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-rotate"></i> Refresh'; }
        return;
      }
      var cmdId = res.data[0].id;
      body.innerHTML = '<div class="r-health-placeholder"><i class="fa-solid fa-rotate fa-spin" style="font-size:22px;opacity:0.5;display:block;margin-bottom:8px"></i>Waiting for device response…</div>';
      var attempts = 0;
      var poll = setInterval(function () {
        attempts++;
        if (attempts > 30) {
          clearInterval(poll);
          body.innerHTML = '<div class="r-health-placeholder" style="color:#f59e0b"><i class="fa-solid fa-clock"></i> Timeout — device did not respond (60s)</div>';
          if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-rotate"></i> Refresh'; }
          return;
        }
        RS.supa.from('commands').select('status,result').eq('id', cmdId).single().then(function (r) {
          if (!r.data) return;
          if (r.data.status === 'COMPLETED' || r.data.status === 'EXECUTED') {
            clearInterval(poll);
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-rotate"></i> Refresh'; }
            try {
              _rDdRenderHealth(JSON.parse(r.data.result), hostname);
            } catch (e) {
              body.innerHTML = '<div class="r-health-placeholder" style="color:#ef4444">Invalid data from device</div>';
            }
          } else if (r.data.status === 'FAILED') {
            clearInterval(poll);
            body.innerHTML = '<div class="r-health-placeholder" style="color:#ef4444">Health check failed on device</div>';
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-rotate"></i> Refresh'; }
          }
        });
      }, 2000);
    }).catch(function (e) {
      body.innerHTML = '<div class="r-health-placeholder" style="color:#ef4444">' + esc(e.message || 'Error') + '</div>';
      if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-rotate"></i> Refresh'; }
    });
  };

  function _rDdRenderHealth(data, hostname, syncedAt, source) {
    var body = $r('dd-health-body');
    if (!body) return;
    var html = '<div class="r-health-grid">';

    // Storage
    if (data.disks && data.disks.length) {
      var diskHtml = data.disks.map(function (d) {
        var c = d.percent > 90 ? '#ef4444' : d.percent > 75 ? '#f59e0b' : '#22c55e';
        return '<div style="margin-bottom:5px">' +
          '<span style="color:#94a3b8;font-size:10px">' + esc(d.device) + '</span>' +
          '<span style="color:#e2e8f0;margin-left:6px">' + _fmtBytes(d.free) + ' free / ' + _fmtBytes(d.total) + '</span>' +
          '<div style="height:3px;background:#1e293b;border-radius:2px;margin-top:3px">' +
          '<div style="height:100%;width:' + d.percent + '%;background:' + c + ';border-radius:2px;transition:width 0.4s"></div>' +
          '</div></div>';
      }).join('');
      html += _healthRow('STORAGE', diskHtml);
      var dl = $r('dd-disk-list');
      if (dl) {
        dl.innerHTML = data.disks.map(function (d) {
          return '<label style="display:flex;align-items:center;gap:6px;margin-bottom:4px;cursor:pointer">' +
            '<input type="checkbox" class="dd-disk-check" value="' + esc(d.device) + '" checked>' +
            '<span style="color:#e2e8f0">' + esc(d.device) + '</span>' +
            '<span style="color:#475569;font-size:10px">' + _fmtBytes(d.total) + '</span>' +
            '</label>';
        }).join('');
      }
    }

    // Temp files
    var tempTotal = (data.temp_size || 0) + (data.win_temp_size || 0);
    var tempClr = tempTotal > 500 * 1024 * 1024 ? '#f59e0b' : '#64748b';
    html += _healthRow('TEMP FILES',
      '<span style="color:' + tempClr + '">' + _fmtBytes(tempTotal) + '</span>' +
      (tempTotal > 500 * 1024 * 1024 ? ' <span style="font-size:10px;color:#f59e0b">' + _ico('ui/warning') + ' High</span>' : ''));

    // Cache
    var cacheClr = (data.cache_size || 0) > 300 * 1024 * 1024 ? '#f59e0b' : '#64748b';
    html += _healthRow('CACHE',
      '<span style="color:' + cacheClr + '">' + _fmtBytes(data.cache_size || 0) + '</span>' +
      ((data.cache_size || 0) > 300 * 1024 * 1024 ? ' <span style="font-size:10px;color:#f59e0b">' + _ico('ui/warning') + ' High</span>' : ''));

    // Battery (hidden if null = desktop)
    if (data.battery) {
      var bat = data.battery;
      var batClr = bat.percent < 20 ? '#ef4444' : bat.percent < 50 ? '#f59e0b' : '#22c55e';
      html += _healthRow('BATTERY',
        '<span style="color:' + batClr + '">' + Math.round(bat.percent) + '%</span>' +
        (bat.plugged ? ' <span style="color:#D97757;font-size:10px">' + _ico('metric/battery') + ' Charging</span>' : '') +
        '<div style="height:3px;background:#1e293b;border-radius:2px;margin-top:3px;width:100px">' +
        '<div style="height:100%;width:' + Math.min(100, bat.percent) + '%;background:' + batClr + ';border-radius:2px"></div></div>');
    }

    // Disk type
    if (data.disk_types && data.disk_types.length) {
      html += _healthRow('DISK TYPE', data.disk_types.map(function (t) {
        var c = t.type === 'NVMe' ? '#D97757' : t.type === 'SSD' ? '#22c55e' : t.type === 'HDD' ? '#f59e0b' : '#64748b';
        // Strip redundant type prefix from friendly name (e.g. "NVMe KINGSTON..." → "KINGSTON...")
        var dispName = t.name.replace(/^(NVMe|SSD|HDD)\s+/i, '');
        return '<span style="margin-right:14px"><span style="color:#94a3b8;font-size:10px">' + esc(dispName) + '</span> <span style="color:' + c + '">' + esc(t.type) + '</span></span>';
      }).join(''));
    } else {
      html += _healthRow('DISK TYPE', '<span style="color:#334155">N/A</span>');
    }

    // Disk health
    if (data.disk_health && data.disk_health.length) {
      html += _healthRow('DISK HEALTH', data.disk_health.map(function (h) {
        var c = h.health < 70 ? '#ef4444' : h.health < 90 ? '#f59e0b' : '#22c55e';
        return '<span style="margin-right:14px"><span style="color:#94a3b8;font-size:10px">' + esc(h.name) + '</span> <span style="color:' + c + '">' + h.health + '%</span> <span style="color:#334155;font-size:10px">(' + esc(h.status || '') + ')</span></span>';
      }).join(''));
    } else {
      html += _healthRow('DISK HEALTH', '<span style="color:#334155">N/A</span>');
    }

    // Junk processes
    if (data.junk_processes && data.junk_processes.length) {
      var procs = data.junk_processes;
      html += _healthRow('JUNK PROCESSES',
        '<div><span style="color:#ef4444;font-size:10px;display:block;margin-bottom:4px">' + procs.length + ' running</span>' +
        procs.map(function (p) {
          return '<span class="r-health-pill">' + esc(p.name) + ' <span style="color:#94a3b8">' + p.memory_mb + ' MB</span></span>';
        }).join('') + '</div>');
    } else {
      html += _healthRow('JUNK PROCESSES', '<span style="color:#22c55e">' + _ico('ui/check') + ' None detected</span>');
    }

    html += '</div>';
    var _ts = syncedAt ? new Date(syncedAt) : new Date();
    var _srcLabel = source === 'auto' ? ' (auto-synced)' : source === 'manual' ? ' (manual refresh)' : '';
    html += '<div style="font-size:10px;color:#1e293b;text-align:right;margin-top:6px">Last refreshed ' + _ts.toLocaleTimeString() + _srcLabel + '</div>';
    body.innerHTML = html;
    RS._healthCache = RS._healthCache || {};
    RS._healthCache[hostname] = data;
  }

  window.rDdDiskSettingsToggle = function (btn) {
    var menu = $r('dd-disk-menu');
    if (!menu) return;
    var isOpen = menu.style.display !== 'none';
    menu.style.display = isOpen ? 'none' : 'block';
    if (!isOpen) {
      setTimeout(function () {
        function _closeMenu(e) {
          if (!menu.contains(e.target) && e.target !== btn) {
            menu.style.display = 'none';
            document.removeEventListener('click', _closeMenu);
          }
        }
        document.addEventListener('click', _closeMenu);
      }, 0);
    }
  };

  // ── Disk Cleanup checklist modal ───────────────────────────────────────────
  window.rDiskCleanModal = function (hostname, disks) {
    var _TARGETS = [
      { key: 'temp_user',    label: 'User Temp (%TEMP%)',        icon: 'fa-folder-open' },
      { key: 'temp_win',     label: 'Windows Temp',              icon: 'fa-folder' },
      { key: 'prefetch',     label: 'Windows Prefetch',          icon: 'fa-bolt' },
      { key: 'chrome_cache', label: 'Chrome Cache',              icon: 'fa-database' },
      { key: 'chrome_code',  label: 'Chrome Code Cache',         icon: 'fa-code' },
      { key: 'edge_cache',   label: 'Edge Cache',                icon: 'fa-database' },
      { key: 'edge_code',    label: 'Edge Code Cache',           icon: 'fa-code' },
      { key: 'firefox',      label: 'Firefox Cache',             icon: 'fa-database' },
      { key: 'recycle',      label: 'Recycle Bin (All Drives)',  icon: 'fa-trash' },
      { key: 'junk_procs',   label: 'Kill Junk Processes',       icon: 'fa-ban' },
    ];
    var ex = document.getElementById('r-diskclean-ov');
    if (ex) ex.remove();
    var items = _TARGETS.map(function (t) {
      return '<label class="r-dc-item">' +
        '<input type="checkbox" class="r-dc-chk" value="' + t.key + '" checked>' +
        '<i class="fa-solid ' + t.icon + '" style="width:14px;text-align:center;color:#6b7280;font-size:11px"></i>' +
        '<span>' + t.label + '</span>' +
        '</label>';
    }).join('');
    var ov = document.createElement('div');
    ov.id = 'r-diskclean-ov';
    ov.style.cssText = 'position:fixed;inset:0;z-index:20000;background:rgba(0,0,0,0.75);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;';
    ov.innerHTML =
      '<div style="background:rgba(8,12,19,0.98);border:1px solid rgba(217,119,87,0.2);border-radius:12px;width:400px;max-width:94vw;max-height:85vh;display:flex;flex-direction:column;box-shadow:0 24px 60px rgba(0,0,0,0.7);font-family:inherit;">' +
        '<div style="padding:14px 18px 12px;border-bottom:1px solid rgba(255,255,255,0.06);display:flex;align-items:center;gap:10px;">' +
          '<i class="fa-solid fa-trash-can" style="color:#D97757;font-size:14px"></i>' +
          '<span style="font-size:13px;font-weight:600;color:#f9fafb">DISK CLEAN UP — ' + esc(hostname) + '</span>' +
          '<button onclick="window._rDcClose()" style="margin-left:auto;background:none;border:none;color:#6b7280;cursor:pointer;font-size:22px;line-height:1;padding:0 2px">×</button>' +
        '</div>' +
        '<div style="padding:8px 18px;font-size:11px;color:#6b7280;border-bottom:1px solid rgba(255,255,255,0.04)">Disks: ' + esc(disks.join(', ')) + ' · Untick item untuk skip. Cannot be undone.</div>' +
        '<div style="overflow-y:auto;padding:10px 18px;flex:1;">' +
          '<label style="display:flex;align-items:center;gap:8px;padding:5px 4px;cursor:pointer;">' +
            '<input type="checkbox" id="r-dc-all" checked onchange="window._rDcToggleAll(this.checked)">' +
            '<span style="font-size:11px;color:#6b7280">Pilih / Nyahpilih Semua</span>' +
          '</label>' +
          '<div style="height:1px;background:rgba(255,255,255,0.06);margin:4px 0 6px"></div>' +
          items +
        '</div>' +
        '<div style="padding:12px 18px;border-top:1px solid rgba(255,255,255,0.06);display:flex;justify-content:flex-end;gap:8px;">' +
          '<button onclick="window._rDcClose()" class="r-btn">Cancel</button>' +
          '<button onclick="window._rDcConfirm()" class="r-btn r-btn-primary"><i class="fa-solid fa-broom" style="margin-right:6px"></i>Clean Up</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(ov);
    window._rDcClose = function () {
      var o = document.getElementById('r-diskclean-ov'); if (o) o.remove();
    };
    window._rDcToggleAll = function (v) {
      document.querySelectorAll('#r-diskclean-ov .r-dc-chk').forEach(function (c) { c.checked = v; });
    };
    window._rDcConfirm = function () {
      if (!RS.supa) { rToast('Supabase not ready', 'error'); return; }
      var targets = Array.from(document.querySelectorAll('#r-diskclean-ov .r-dc-chk:checked')).map(function (c) { return c.value; });
      if (!targets.length) { rToast('Pilih sekurang-kurangnya satu target', 'warn'); return; }
      window._rDcClose();
      var user = RS.currentUser;
      rInsertCmd({
        target_machine: hostname,
        type: 'DISK_CLEANUP',
        status: 'PENDING',
        payload: { disks: disks, targets: targets },
        created_at: new Date().toISOString(),
        created_by: user ? user.email : 'admin'
      }).select('id').then(function (res) {
        if (rCmdFail(res)) return;
        rCmdFeedback('Disk Clean Up sent to ' + hostname + ' — ' + disks.join(', '));
        var menu = $r('dd-disk-menu'); if (menu) menu.style.display = 'none';
        // Auto-refresh Device Health when cleanup completes
        var cmdId = res.data && res.data[0] && res.data[0].id;
        if (cmdId && window.rDdHealthRefresh) {
          var _polls = 0, _maxPolls = 40; // poll every 3s, max 2 min
          var _iv = setInterval(function () {
            _polls++;
            if (_polls > _maxPolls) { clearInterval(_iv); return; }
            RS.supa.from('commands').select('status').eq('id', cmdId).single()
              .then(function (r) {
                var st = r.data && r.data.status;
                if (st === 'COMPLETED' || st === 'FAILED') {
                  clearInterval(_iv);
                  rDdHealthRefresh(hostname);
                  if (st === 'COMPLETED') rToast('Device Health refreshed selepas cleanup', 'info');
                }
              }).catch(function () { clearInterval(_iv); });
          }, 3000);
        }
      }).catch(function (e) { rToast('Error: ' + (e.message || e), 'error'); });
    };
  };

  window.rDdDiskCleanup = function (hostname) {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    var checks = document.querySelectorAll('.dd-disk-check:checked');
    if (!checks.length) { rToast('Select at least one disk from Settings', 'warn'); return; }
    var disks = Array.from(checks).map(function (c) { return c.value; });
    rDiskCleanModal(hostname, disks);
  };

  // ── End Device Health ──────────────────────────────────────────────────

  window.rShowLogDetail = function (idx) {
    var e = RS._logCache[idx];
    if (!e) return;
    var title = $r('r-modal-title');
    var body = $r('r-modal-body');
    var footer = $r('r-modal-footer');
    if (title) title.textContent = (e.app_name || 'Log') + ' — ' + fmtTs(e.timestamp || e.created_at);
    if (body) {
      var rawStatus = e.status || e.state || '';
      var isMsg = rawStatus.length > 30;
      var stCode = isMsg ? 'DEBUG' : (rawStatus.toUpperCase() || 'INFO');
      var isFailed = stCode === 'FAILED' || (e.state || '').toUpperCase() === 'FAILED';

      // Build field list — show everything non-null
      var SKIP = {};  // no fields to skip — show all
      var fieldRows = Object.keys(e).map(function (k) {
        var v = e[k];
        if (v === null || v === undefined) return '';
        var display;
        if (v && v.toDate) display = '<span class="r-muted-sm">' + fmtTs(v) + '</span>';
        else if (v && v.seconds) display = '<span class="r-muted-sm">' + fmtTs(v) + '</span>';
        else if (typeof v === 'boolean') display = v
          ? '<span class="r-badge r-badge-warn">true</span>'
          : '<span class="r-badge r-badge-muted">false</span>';
        else display = '<span class="r-font-mono" style="word-break:break-all">' + esc(String(v)) + '</span>';
        return '<tr><td style="color:var(--rc-blue);font-size:11px;padding:5px 8px;width:140px;white-space:nowrap"><code>' + esc(k) + '</code></td><td style="padding:5px 8px">' + display + '</td></tr>';
      }).filter(Boolean).join('');

      body.innerHTML =
        '<div class="r-detail-meta" style="margin-bottom:14px">' +
        '<span><b>App:</b> ' + esc(e.app_name || '—') + '</span>' +
        '<span><b>Machine:</b> ' + esc(e.machine || '—') + '</span>' +
        '<span><b>Status:</b> <span class="r-badge ' + logBadge(stCode) + '">' + esc(stCode) + '</span>' +
        (e.state ? ' / <span class="r-muted-sm">' + esc(e.state) + '</span>' : '') + '</span>' +
        (e.sla_breach ? '<span class="r-badge r-badge-warn">' + _ico('ui/warning') + ' SLA BREACH</span>' : '') +
        '</div>' +
        (isFailed
          ? '<div class="r-alert-item err" style="margin-bottom:12px"><i class="fa-solid fa-circle-xmark"></i> ' +
          esc(e.error_msg || e.error || e.message || e.details || e.reason || 'No error message in this log — check vibes_errors subcollection') +
          '</div>'
          : '') +
        '<table style="width:100%;border-collapse:collapse">' + fieldRows + '</table>';
    }
    if (footer) footer.innerHTML = '<button class="r-btn-sm" onclick="rModalClose()">Close</button>';
    rModalOpen();
  };


  // ── TAB: JOBS ──────────────────────────────────────────────────
  var _DD_JOBS_FEATS = [
    { val: 'renamer', label: 'Renamer' },
    { val: 'splitter', label: 'PDF Splitter' },
    { val: 'scanify', label: 'Scanify' },
    { val: 'vibes', label: 'Vibes Agent' },
    { val: 'pdfstudio', label: 'PDF Studio' },
    { val: 'quickrename', label: 'Quick Rename' },
    { val: 'vims', label: 'VIMS Scrape' }
  ];

  function ddJobs(hostname, box) {
    var opts = _DD_JOBS_FEATS.map(function (f) {
      return '<option value="' + f.val + '">' + f.label + '</option>';
    }).join('');
    box.innerHTML =
      '<div class="r-filter-bar" style="margin-bottom:14px">' +
      '<label style="color:var(--rc-muted);font-size:12px;margin-right:8px">Feature:</label>' +
      '<select class="r-filter-sel" id="r-jobs-feat" onchange="rDdJobsLoad(\'' + esc(hostname) + '\')">' + opts + '</select>' +
      '</div>' +
      '<div id="r-jobs-content"><div class="r-loading"><span class="r-spin"></span> Loading…</div></div>';
    rDdJobsLoad(hostname);
    _enrichJobsSelect(hostname);
  }

  function _enrichJobsSelect(hostname) {
    if (!RS.supa) return;
    var appNameMap = { splitter: 'PDF Splitter', scanify: 'Scanify', vibes: 'Vibes', pdfstudio: 'PDF Studio', quickrename: 'Quick Rename' };
    _DD_JOBS_FEATS.forEach(function (f) {
      var q;
      if (f.val === 'renamer') q = RS.supa.from('renamer_docs').select('*', { count: 'exact', head: true }).eq('hostname', hostname);
      else if (f.val === 'vims') q = RS.supa.from('vims_results').select('*', { count: 'exact', head: true }).eq('hostname', hostname);
      else q = RS.supa.from('logs').select('*', { count: 'exact', head: true }).eq('machine', hostname).ilike('app_name', '%' + (appNameMap[f.val] || f.val) + '%');
      q.then(function (res) {
        var cnt = res.count || 0;
        var sel = document.getElementById('r-jobs-feat');
        if (!sel) return;
        var opt = sel.querySelector('option[value="' + f.val + '"]');
        if (!opt) return;
        opt.textContent = cnt > 0 ? f.label + ' (' + cnt + ')' : f.label;
        opt.style.color = cnt === 0 ? 'rgba(156,163,175,0.45)' : '';
      }).catch(function () { });
    });
  }

  window.rDdJobsLoad = function (hostname) {
    var feat = (document.getElementById('r-jobs-feat') || {}).value || 'renamer';
    var box = document.getElementById('r-jobs-content');
    if (!box) return;
    box.innerHTML = '<div class="r-loading"><span class="r-spin"></span> Loading…</div>';

    // Renamer — dedicated table
    if (feat === 'renamer') {
      if (!RS.supa) { box.innerHTML = '<div class="r-empty">Supabase not ready</div>'; return; }
      RS.supa.from('renamer_docs').select('*').eq('hostname', hostname)
        .order('timestamp', { ascending: false }).limit(200)
        .then(function (res) {
          var docs = res.data || [];
          if (!docs.length) { box.innerHTML = '<div class="r-empty">No Renamer records for this machine</div>'; return; }
          var rows = docs.map(function (e) {
            return '<tr>' +
              '<td>' + fmtTs(e.timestamp) + '</td>' +
              '<td class="r-font-mono r-cell-trunc" title="' + esc(e.original_name || '') + '">' + esc(e.original_name || '—') + '</td>' +
              '<td class="r-font-mono r-cell-trunc" title="' + esc(e.renamed_to || '') + '">' + esc(e.renamed_to || '—') + '</td>' +
              '<td><span class="r-badge ' + renameBadge(e.status) + '">' + esc(e.status || '?') + '</span></td>' +
              '<td>' + esc(e.error_reason || '—') + '</td>' +
              '</tr>';
          }).join('');
          box.innerHTML = tableWrap(['Time', 'Original Name', 'Renamed To', 'Status', 'Reason'], rows);
        }).catch(function (err) { box.innerHTML = errBox(err.message); });
      return;
    }

    // VIMS — dedicated table
    if (feat === 'vims') {
      if (!RS.supa) { box.innerHTML = '<div class="r-empty">Supabase not ready</div>'; return; }
      RS.supa.from('vims_results').select('*').eq('hostname', hostname)
        .order('timestamp', { ascending: false }).limit(200)
        .then(function (res) {
          var docs = res.data || [];
          if (!docs.length) { box.innerHTML = '<div class="r-empty">No VIMS records for this machine</div>'; return; }
          var rows = docs.map(function (e) {
            var bc = e.status === 'success' ? 'r-badge-ok' : e.status === 'not_found' ? 'r-badge-info' : 'r-badge-warn';
            return '<tr>' +
              '<td>' + fmtTs(e.timestamp) + '</td>' +
              '<td class="r-font-mono">' + esc(e.no_do || '—') + '</td>' +
              '<td>' + esc(e.patient_name || '—') + '</td>' +
              '<td>' + (e.amount != null ? 'RM ' + Number(e.amount).toFixed(2) : '—') + '</td>' +
              '<td><span class="r-badge ' + bc + '">' + esc(e.status || '?') + '</span></td>' +
              '<td>' + esc(e.skip_reason || e.error || '—') + '</td>' +
              '</tr>';
          }).join('');
          box.innerHTML =
            '<div class="r-vims-legend">' +
            '<span class="r-badge r-badge-ok">success</span> Scraped &nbsp;' +
            '<span class="r-badge r-badge-warn">skipped</span> Bot issue &nbsp;' +
            '<span class="r-badge r-badge-info">not_found</span> DO not found in portal' +
            '</div>' +
            tableWrap(['Time', 'No. DO', 'Patient', 'Amount', 'Status', 'Reason'], rows);
        }).catch(function (err) { box.innerHTML = errBox(err.message); });
      return;
    }

    // Other features — filter logs table by app_name
    if (!RS.supa) { box.innerHTML = '<div class="r-empty">Supabase not ready</div>'; return; }
    var appNameMap = {
      splitter: 'PDF Splitter',
      scanify: 'Scanify',
      vibes: 'Vibes',
      pdfstudio: 'PDF Studio',
      quickrename: 'Quick Rename'
    };
    var appName = appNameMap[feat] || feat;
    RS.supa.from('logs').select('*').eq('machine', hostname).ilike('app_name', '%' + appName + '%')
      .order('timestamp', { ascending: false }).limit(200)
      .then(function (res) {
        var data = res.data || [];
        if (!data.length) { box.innerHTML = '<div class="r-empty">No ' + appName + ' logs for this machine</div>'; return; }
        var rows = data.map(function (e) {
          var st = e.status || e.state || 'INFO';
          return '<tr>' +
            '<td>' + fmtTs(e.timestamp || e.created_at) + '</td>' +
            '<td><span class="r-badge ' + logBadge(st) + '">' + esc(st) + '</span></td>' +
            '<td class="r-cell-trunc">' + esc(e.file_name || e.activity_name || e.details || e.message || '—') + '</td>' +
            '<td class="r-font-mono r-muted-sm">' + esc(e.job_group_id ? e.job_group_id.substring(0, 8) + '…' : '—') + '</td>' +
            '</tr>';
        }).join('');
        box.innerHTML = '<div class="r-log-summary"><span class="r-badge r-badge-muted">' + data.length + ' records</span></div>' +
          tableWrap(['Time', 'Status', 'Detail', 'Job ID'], rows);
      }).catch(function (err) { box.innerHTML = errBox(err.message); });
  };

  // ── TAB: ERRORS ────────────────────────────────────────────────
  var _DD_ERR_FEATS = [
    { val: 'All', label: 'All' },
    { val: 'Renamer', label: 'Renamer' },
    { val: 'PDF Splitter', label: 'PDF Splitter' },
    { val: 'Scanify', label: 'Scanify' },
    { val: 'Vibes', label: 'Vibes' },
    { val: 'PDF Studio', label: 'PDF Studio' },
    { val: 'Quick Rename', label: 'Quick Rename' },
    { val: 'VIMS', label: 'VIMS' }
  ];

  function ddErrors(hostname, box) {
    var opts = _DD_ERR_FEATS.map(function (f) {
      return '<option value="' + f.val + '">' + f.label + '</option>';
    }).join('');
    box.innerHTML =
      '<div class="r-filter-bar" style="margin-bottom:14px">' +
      '<label style="color:var(--rc-muted);font-size:12px;margin-right:8px">Feature:</label>' +
      '<select class="r-filter-sel" id="r-errors-feat" onchange="rDdErrorsLoad(\'' + esc(hostname) + '\')">' + opts + '</select>' +
      '</div>' +
      '<div id="r-errors-content"><div class="r-loading"><span class="r-spin"></span> Loading…</div></div>';
    rDdErrorsLoad(hostname);
    _enrichErrorsSelect(hostname);
  }

  function _enrichErrorsSelect(hostname) {
    if (!RS.supa) return;
    _DD_ERR_FEATS.forEach(function (f) {
      var q = RS.supa.from('app_errors').select('*', { count: 'exact', head: true }).eq('hostname', hostname);
      if (f.val !== 'All') q = q.ilike('app_name', '%' + f.val + '%');
      q.then(function (res) {
        var cnt = res.count || 0;
        var sel = document.getElementById('r-errors-feat');
        if (!sel) return;
        var opt = sel.querySelector('option[value="' + f.val + '"]');
        if (!opt) return;
        opt.textContent = cnt > 0 ? f.label + ' (' + cnt + ')' : f.label;
        opt.style.color = cnt === 0 ? 'rgba(156,163,175,0.45)' : '';
      }).catch(function () { });
    });
  }

  window.rDdErrorsLoad = function (hostname) {
    var feat = (document.getElementById('r-errors-feat') || {}).value || 'All';
    var box = document.getElementById('r-errors-content');
    if (!box) return;
    if (!RS.supa) { box.innerHTML = '<div class="r-empty">Supabase not ready</div>'; return; }
    box.innerHTML = '<div class="r-loading"><span class="r-spin"></span> Loading…</div>';

    var q = RS.supa.from('app_errors').select('*').eq('hostname', hostname);
    if (feat !== 'All') q = q.ilike('app_name', '%' + feat + '%');
    q.order('created_at', { ascending: false }).limit(200)
      .then(function (res) {
        var errs = res.data || [];
        if (!errs.length) {
          box.innerHTML = '<div class="r-empty">No errors' + (feat !== 'All' ? ' for ' + feat : '') + ' on this machine</div>';
          return;
        }
        var openCnt = errs.filter(function (e) { return e.fix_status !== 'fixed'; }).length;
        var fixedCnt = errs.length - openCnt;
        var summary = '<div class="r-log-summary">' +
          '<span class="r-badge r-badge-err">' + openCnt + ' open</span>' +
          '<span class="r-badge r-badge-ok">' + fixedCnt + ' fixed</span>' +
          '</div>';
        var rows = errs.map(function (e) {
          var isFixed = e.fix_status === 'fixed';
          return '<tr>' +
            '<td>' + fmtTs(e.created_at || e.first_seen) + '</td>' +
            '<td><span class="r-badge r-badge-app ' + _appBadge(e.app_name) + '">' + esc(_appLabel(e.app_name) || '—') + '</span></td>' +
            '<td><span class="r-badge ' + errBadge(e.error_type) + '">' + esc(e.error_type || 'error') + '</span></td>' +
            '<td class="r-cell-trunc">' + esc(e.message || e.error_msg || '—') + '</td>' +
            '<td>' + fmtTs(e.last_seen) + '</td>' +
            '<td><span class="r-badge ' + (isFixed ? 'r-badge-ok' : 'r-badge-err') + '">' + (isFixed ? 'FIXED' : 'OPEN') + '</span></td>' +
            '<td>' + (!isFixed
              ? '<button class="r-btn-sm" onclick="rMarkFixed(\'' + esc(String(e.id)) + '\')">Fix</button>'
              : '<span class="r-muted-sm">' + (e.fix_note ? esc(e.fix_note) : _ico('ui/check')) + '</span>') +
            '</td>' +
            '</tr>';
        }).join('');
        box.innerHTML = summary + tableWrap(['First Seen', 'Feature', 'Type', 'Message', 'Last Seen', 'Status', ''], rows);
      }).catch(function (err) { box.innerHTML = errBox(err.message); });
  };

  window.rMarkFixed = function (errorId) {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    if (!RS.supa) return;
    RS.supa.from('app_errors')
      .update({ fix_status: 'fixed', fixed_at: new Date().toISOString() })
      .eq('id', errorId)
      .then(function () {
        rToast('Marked as fixed', 'success');
        var hostname = RS._currentDdHostname;
        if (hostname) rDdErrorsLoad(hostname);
      }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  // ── TAB: COMMANDS ──────────────────────────────────────────────
  function ddCmds(hostname, box) {
    var _chip = function (cmd, color) {
      return '<button style="border:none;background:none;color:' + color + ';font-size:11px;cursor:pointer;padding:3px 6px;white-space:nowrap" ' +
        'onclick="document.getElementById(\'r-cmd-inp\').value=\'' + cmd + '\'">' + cmd + '</button>';
    };
    var grp1 =
      _chip('PING', '#C4623F') +
      _chip('KILL', 'var(--rc-red)') +
      _chip('RESTART', '#f59e0b') +
      _chip('REFRESH_STATUS', '#10b981') +
      _chip('PAUSE', '#8b5cf6') +
      _chip('RESUME', '#84cc16') +
      _chip('RERUN', '#ec4899') +
      _chip('UPDATE_AGENT', '#facc15');
    var grp2 =
      _chip('VERSION_CHECK', '#a78bfa') +
      _chip('CHECK_DISK', '#fb923c') +
      _chip('GET_LOGS', '#4ade80') +
      _chip('SPEED_TEST', '#e879f9') +
      _chip('CAPTURE_PUBLIC_IP', '#E8956F') +
      _chip('CLEAR_CACHE', '#94a3b8') +
      _chip('CLEAR_LOGS', '#64748b') +
      _chip('RUN_SCRIPT', '#f97316');

    box.innerHTML =
      '<div style="margin-bottom:10px;padding:8px 10px;background:var(--rc-bg2);border-radius:6px">' +
      '<div style="display:flex;flex-wrap:wrap;gap:2px">' + grp1 + '</div>' +
      '<div style="height:1px;background:var(--rc-border);margin:6px 0"></div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:2px">' + grp2 + '</div>' +
      '</div>' +
      '<div class="r-cmd-send">' +
      '<input class="r-filter-input" id="r-cmd-inp" placeholder="Click chip above or type custom command…" style="flex:1">' +
      '<button class="r-btn-primary" onclick="rSendCmd(\'' + esc(hostname) + '\')">Send</button>' +
      '</div>' +
      '<div id="r-cmd-hist" style="margin-top:14px"><div class="r-loading"><span class="r-spin"></span> Loading history…</div></div>';

    if (!RS.supa) return;
    RS.supa.from('commands').select('*').eq('target_machine', hostname)
      .order('created_at', { ascending: false }).limit(50)
      .then(function (res) {
        var hist = document.getElementById('r-cmd-hist');
        if (!hist) return;
        var cmds = res.data || [];
        if (!cmds.length) { hist.innerHTML = '<div class="r-empty">No commands sent to this machine</div>'; return; }
        var rows = cmds.map(function (c) {
          return '<tr>' +
            '<td>' + fmtTs(c.created_at) + '</td>' +
            '<td class="r-font-mono">' + esc(c.type || c.command || c.action || '—') + '</td>' +
            '<td><span class="r-badge ' + logBadge(c.status) + '">' + esc(c.status || 'PENDING') + '</span></td>' +
            '<td>' + esc(c.result_msg || '—') + '</td>' +
            '<td>' + esc(c.created_by || '—') + '</td>' +
            '</tr>';
        }).join('');
        hist.innerHTML = tableWrap(['Time', 'Command', 'Status', 'Result', 'By'], rows);
      }).catch(function (err) {
        var hist = document.getElementById('r-cmd-hist');
        if (hist) hist.innerHTML = errBox(err.message);
      });
  }

  // ── UTILITY: enrich <select> options with record counts ────────
  // table: supabase table name, hostField: column that holds hostname
  window.rEnrichSelect = function (selectId, table, hostField) {
    var sel = document.getElementById(selectId);
    if (!sel || !RS.supa) return;
    Array.prototype.forEach.call(sel.options, function (opt) {
      var val = opt.value;
      if (!val) return; // skip "All Machines" empty option
      var origLabel = opt.dataset.orig || opt.textContent.split(' (')[0];
      opt.dataset.orig = origLabel;
      var q = RS.supa.from(table).select('*', { count: 'exact', head: true });
      q = q.eq(hostField, val);
      q.then(function (res) {
        var cnt = res.count || 0;
        opt.textContent = cnt > 0 ? origLabel + ' (' + cnt + ')' : origLabel;
        opt.style.color = cnt === 0 ? 'rgba(156,163,175,0.45)' : '';
      }).catch(function () { });
    });
  };

  // ── App logs in-memory cache (keyed by app_name) ──────────
  // Avoids re-fetching Supabase on every tab switch.
  // First open: fetch + cache. Subsequent opens: instant render from cache + silent background refresh.
  window._rsLogCache = window._rsLogCache || {};

  function _fetchAndCacheAppLogs(appName, onDone) {
    if (!RS.supa) { if (onDone) onDone([]); return; }
    RS.supa.from('logs').select('*').eq('app_name', appName)
      .order('timestamp', { ascending: false }).limit(5000)
      .then(function (res) {
        var data = res.data || [];
        // Hard-capped at 5000 with no pagination for these per-app tabs —
        // hitting the cap exactly is the strong signal that older rows exist
        // but were left out silently. Log Explorer already has its own real
        // "Load More" pagination (see rLoadLogs/_rLogLoadMore); these per-app
        // tabs don't, so a visible notice is the safe, low-risk fix here
        // rather than building 3x duplicate cursor-pagination UI.
        var truncated = data.length >= 5000;
        if (!window._rsLogCache) window._rsLogCache = {};
        window._rsLogCache[appName] = { data: data, ts: Date.now(), truncated: truncated };
        if (onDone) onDone(data, truncated);
      })
      .catch(function () { if (onDone) onDone([]); });
  }

  // Shared truncation notice for _fetchAndCacheAppLogs consumers (Renamer HQ,
  // FV Branch/Splitter/Studio/Quick/Scanify, VIBES Upload Activity).
  function _showTruncNotice(box) {
    if (!box || box.querySelector('.r-trunc-notice')) return;
    var b = document.createElement('div');
    b.className = 'r-trunc-notice';
    b.style.cssText = 'padding:6px 14px;background:rgba(245,158,11,0.07);border-bottom:1px solid rgba(245,158,11,0.18);font-size:11px;color:#f59e0b;display:flex;align-items:center;gap:8px;';
    b.innerHTML = '<i class="fa-solid fa-triangle-exclamation" style="font-size:10px"></i>' +
      '<span>Showing the most recent 5000 log entries — older entries exist but aren\'t loaded. Narrow the Machine/Status filter to see more.</span>';
    box.insertBefore(b, box.firstChild);
  }

  // ── VIBES: true claim-row totals (persisted) ─────────────────────
  // The `logs` table only records COMPLETED/FAILED per invoice the bot
  // actually attempted to push — it never stores "N rows found matching
  // local folder" (the real portal-scan total). That number IS captured
  // once, though: when a claim finishes with unfinished rows, the Rust
  // agent emits a batch_incomplete / batch_incomplete_no_file row to
  // vibes_errors with detail.total_rows + detail.uploaded.
  //
  // vibes_errors is subject to a server-side pg_cron TTL cleanup, so it
  // isn't a safe long-term source — once purged, the total is lost.
  // `vibes_claim_totals` is a small dedicated table with no TTL: the
  // first time a claim's total is seen in vibes_errors, we write it here
  // permanently, then always prefer reading from here afterward. Clear/
  // Fix-ing the Error Monitor entry never affects this (soft-update only,
  // doesn't touch vibes_claim_totals).
  function _fetchVibesClaimTotalsMap(onDone) {
    if (!RS.supa) { if (onDone) onDone({}); return; }
    Promise.all([
      RS.supa.from('vibes_claim_totals').select('*'),
      RS.supa.from('vibes_errors').select('*')
        .in('error_type', ['batch_incomplete', 'batch_incomplete_no_file'])
        .order('timestamp', { ascending: false })
        .limit(2000)
    ]).then(function (results) {
      var persistedRes = results[0], errRes = results[1];
      var map = {};
      (persistedRes.data || []).forEach(function (row) {
        var key = row.tuntutan_no + '|' + row.claim_date;
        map[key] = { total: row.total_rows, uploaded: row.uploaded };
      });

      // Anything found in vibes_errors that isn't persisted yet → cache it
      // for this render AND queue a write so it survives future TTL purges.
      var toUpsert = [];
      (errRes.data || []).forEach(function (e) {
        var tNo = e.patient_ic || e.tuntutan_no;
        if (!tNo) return;
        var det = e.detail || {};
        if (typeof det === 'string') { try { det = JSON.parse(det); } catch (x) { det = {}; } }
        if (det.total_rows == null) return;
        var dateKey = (e.timestamp || '').substring(0, 10);
        var key = tNo + '|' + dateKey;
        if (map[key]) return; // already persisted — nothing to do
        map[key] = { total: det.total_rows, uploaded: det.uploaded };
        toUpsert.push({
          tuntutan_no: tNo, claim_date: dateKey,
          total_rows: det.total_rows, uploaded: det.uploaded
        });
      });

      if (toUpsert.length) {
        RS.supa.from('vibes_claim_totals')
          .upsert(toUpsert, { onConflict: 'tuntutan_no,claim_date' })
          .then(function () { })
          .catch(function () { }); // best-effort — next load will retry
      }

      if (onDone) onDone(map);
    }).catch(function () { if (onDone) onDone({}); });
  }

  // ── RENAMER TRACE ──────────────────────────────────────────
  function renderRenamer() {
    var devOpts = Object.keys(RS.devices).map(function (h) { return '<option value="' + esc(h) + '">' + esc(h) + '</option>'; }).join('');
    var view = $r('r-view-area');
    if (!view) return;
    view.innerHTML =
      '<div class="r-panel">' +
      '<div class="r-panel-hdr">' +
      '<h3><i class="fa-solid fa-file-signature"></i> Renamer Bot Trace</h3>' +
      '<div class="r-filter-bar">' +
      '<select class="r-filter-sel" id="r-ren-dev"><option value="">All Machines</option>' + devOpts + '</select>' +
      '<select class="r-filter-sel" id="r-ren-stat">' +
      '<option value="">All Status</option>' +
      '<option value="COMPLETED">Completed</option>' +
      '<option value="PARTIAL">Partial</option>' +
      '<option value="FAILED">Failed</option>' +
      '<option value="RUNNING">Running</option>' +
      '</select>' +
      '<button class="r-btn-sm" onclick="rLoadRenamer()">Search</button>' +
      '</div>' +
      '</div>' +
      '<div class="r-legend">' +
      '<span class="r-badge r-badge-ok">COMPLETED</span> Done &nbsp;' +
      '<span class="r-badge r-badge-err">FAILED / ERROR</span> Issue occurred &nbsp;' +
      '<span class="r-badge r-badge-warn">PROCESSING</span> In progress' +
      '</div>' +
      '<div id="r-ren-results"><div class="r-empty">Select filter and click Search</div></div>' +
      '</div>';
    rLoadRenamer();
  }

  window.rLoadRenamer = function () {
    var machine = ($r('r-ren-dev') || {}).value || '';
    var statusFilter = ($r('r-ren-stat') || {}).value || '';
    var box = $r('r-ren-results');
    if (!box) return;
    if (!RS.supa) { box.innerHTML = '<div class="r-empty">Supabase not ready</div>'; return; }

    function _render(data, truncated) {
      var d = machine ? data.filter(function (l) { return l.machine === machine; }) : data;
      _processAndRenderLogs(d, box, statusFilter, 'global');
      if (truncated) _showTruncNotice(box);
    }

    var cached = (window._rsLogCache || {})['Renamer HQ'];
    if (cached) {
      _render(cached.data, cached.truncated);
      _fetchAndCacheAppLogs('Renamer HQ', function (fresh, truncated) {
        if ($r('r-ren-results') === box) _render(fresh, truncated);
      });
    } else {
      box.innerHTML = '<div class="r-loading"><span class="r-spin"></span> Querying…</div>';
      _fetchAndCacheAppLogs('Renamer HQ', _render);
    }
  };

  // ── PO AUTO EMAIL ──────────────────────────────────────────────
  // Three parts: (1) Access Control — grant/revoke po_auto_email_access
  // per legacy branch login (sql/po_auto_email_admin_v1.sql), replacing
  // the old hardcoded "rasumihq only" check in main.py; (2) a daily
  // volume chart built from logs.job_info.action='extract' rows; (3) a
  // flat recent-activity table pulled straight from logs.job_info (po_no /
  // patient / hospital_name / action), rather than the generic grouped
  // session view renderAppLogs() below uses — a purchaser cares about
  // "which PO, which patient, which hospital", not session grouping.
  var _poTab = 'overview';
  try {
    var _poSaved = localStorage.getItem('rs_po_tab');
    if (['overview', 'orders', 'delivery', 'gmail', 'ref', 'tpl', 'send', 'activity'].indexOf(_poSaved) !== -1) _poTab = _poSaved;
  } catch (e) { }
  var _poOrdersCache = [];
  var _poDeliveryCache = [];

  // ── e-Tender (28/11/2026) ───────────────────────────────────
  // Admin side of the e-Tender portal (Rasumi Apps > Tender > e-Tender Portal). Everything an admin controls lives here,
  // not in the portal: public sources on/off, scan runs + "Scan now", the company profile used for eligibility checks,
  // who has the Tender app, the audit trail of portal actions and the integrations status. RPCs: etender_admin_data /
  // etender_admin_action (Admin Console Super Admin only).
  var _etTab = 'sources';
  try { var _etSaved = localStorage.getItem('rs_et_tab'); if (['sources', 'runs', 'profile', 'docs', 'users', 'audit', 'integ'].indexOf(_etSaved) !== -1) _etTab = _etSaved; } catch (e) { }
  var _etData = null;
  function _etDt(ts) { return ts ? esc(_fmtDate(ts)) + ' ' + esc(_fmtTime(ts)) : '—'; }
  function _etAgo(ts) { if (!ts) return 'never'; var m = Math.round((Date.now() - new Date(ts)) / 60000); if (m < 1) return 'just now'; if (m < 60) return m + ' min ago'; if (m < 1440) return Math.round(m / 60) + ' h ago'; return Math.round(m / 1440) + ' d ago'; }
  function _etB(cls, t, title) { return '<span class="r-badge ' + cls + '"' + (title ? ' title="' + esc(title) + '"' : '') + '>' + esc(t) + '</span>'; }

  function renderEtender() {
    var view = $r('r-view-area'); if (!view) return;
    var tabs = [['sources', 'Sources'], ['runs', 'Scan Runs'], ['profile', 'Company Profile'], ['docs', 'Company Documents'], ['users', 'Users & Access'], ['audit', 'Audit Trail'], ['integ', 'Integrations']];
    view.innerHTML = '<div class="r-tab-bar" id="r-et-tabs">' +
      tabs.map(function (t) { return '<div class="r-tab" id="rettab-' + t[0] + '" onclick="rEtTab(\'' + t[0] + '\')">' + t[1] + '</div>'; }).join('') +
      '<div style="margin-left:auto;display:flex;gap:6px;align-items:center"><button class="r-btn-sm" onclick="rEtScan()" id="r-et-scan"><i class="fa-solid fa-satellite-dish"></i> Scan now</button>' +
      '<button class="r-btn-sm" onclick="rEtLoad()"><i class="fa-solid fa-rotate"></i> Refresh</button></div></div>' +
      '<div id="r-et-sum" style="margin:10px 0"></div><div id="r-et-body" class="r-dd-content">' + _poLoading() + '</div>';
    window.rEtLoad();
  }
  window.rEtLoad = function () {
    RS.supa.rpc('etender_admin_data', {}).then(function (res) {
      var b = $r('r-et-body'); if (!b) return;
      if (res.error) return _poErr(b, res.error);
      _etData = res.data || {};
      if (_etData.error) return _poErr(b, { message: _etData.error });
      _etSummary();
      window.rEtTab(_etTab);
    }).catch(function (e) { _poErr($r('r-et-body'), e); });
  };
  function _etSummary() {
    var s = _etData.stats || {}, src = _etData.sources || [], r = (_etData.runs || [])[0];
    var act = src.filter(function (x) { return x.active; }).length, bad = src.filter(function (x) { return x.active && x.last_error; }).length;
    var chip = function (v, l, c) { return '<div class="et-kpi"><b' + (c ? ' style="color:' + c + '"' : '') + '>' + v + '</b><span>' + l + '</span></div>'; };
    $r('r-et-sum').innerHTML = '<div class="et-kpis">' +
      chip(s.open || 0, 'open notices') + chip(s.relevant || 0, 'pharma / medical open') +
      chip(act + ' / ' + src.length, 'active sources') + chip(bad, 'failed last scan', bad ? '#f87171' : '') +
      chip(r ? _etAgo(r.finished_at || r.started_at) : 'never', 'last scan' + (r && r.host ? ' · ' + esc(r.host) : '')) +
      chip(s.detail_read || 0, 'notice pages read' + (s.detail_err ? ' · ' + s.detail_err + ' failed' : '')) +
      chip(s.catalog_words || 0, 'catalog words') + '</div>';
    var sb = $r('r-et-scan'); if (sb) { sb.disabled = !!_etData.pending_request; sb.innerHTML = _etData.pending_request ? '<span class="r-spin"></span> Scan queued' : '<i class="fa-solid fa-satellite-dish"></i> Scan now'; }
  }
  window.rEtTab = function (t) {
    _etTab = t; try { localStorage.setItem('rs_et_tab', t); } catch (e) { }
    ['sources', 'runs', 'profile', 'docs', 'users', 'audit', 'integ'].forEach(function (k) { var el = $r('rettab-' + k); if (el) el.classList.toggle('active', k === t); });
    var b = $r('r-et-body'); if (!b || !_etData) return;
    if (t === 'sources') return _etSources(b);
    if (t === 'runs') return _etRuns(b);
    if (t === 'profile') return _etProfile(b);
    if (t === 'docs') return _etDocs(b);
    if (t === 'users') return _etUsers(b);
    if (t === 'audit') return _etAudit(b);
    return _etInteg(b);
  };
  window.rEtScan = function () {
    RS.supa.rpc('etender_admin_action', { p_action: 'SCAN', p_data: {} }).then(function (res) {
      if (res.error) { rToast('Scan request failed: ' + res.error.message, 'error'); return; }
      rToast('Scan queued — the RasumiWorker picks it up within a minute', 'success'); window.rEtLoad();
    });
  };
  function _etSources(b) {
    var h = '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-globe"></i> Public tender sources</h3></div>' +
      '<div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div>Only public notice pages are read (robots.txt respected, no log-in). A source that blocks automated readers is switched off, never bypassed. Turning a source off skips it from the next scan.</div></div>' +
      '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>Source</th><th>Sector</th><th>Method</th><th>Open</th><th>Stored</th><th>Last result</th><th>Last run</th><th style="text-align:center">Active</th></tr></thead><tbody>';
    (_etData.sources || []).forEach(function (s) {
      var res = !s.active ? _etB('r-badge-muted', 'Disabled', s.disabled_reason || '') + (s.disabled_reason ? '<div style="font-size:10px;opacity:.7;max-width:260px">' + esc(s.disabled_reason) + '</div>' : '')
        : s.last_error ? _etB('r-badge-err', 'Failed') + '<div style="font-size:10px;color:#f87171;max-width:260px;word-break:break-word">' + esc(s.last_error) + '</div>'
        : s.last_ok_at ? _etB('r-badge-ok', 'OK · ' + (s.last_count || 0) + ' rows') : _etB('r-badge-warn', 'Not scanned');
      h += '<tr><td><strong>' + esc(s.name) + '</strong><div style="font-size:10px;opacity:.7"><a href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(s.url) + '</a></div></td>' +
        '<td>' + esc(s.sector || '—') + (s.state ? '<div style="font-size:10px;opacity:.7">' + esc(s.state) + '</div>' : '') + '</td>' +
        '<td>' + _etB(s.render === 'browser' ? 'r-badge-warn' : 'r-badge-info', s.render === 'browser' ? 'Browser' : 'HTML') + '</td>' +
        '<td>' + (s.open_count || 0) + '</td><td>' + (s.total_count || 0) + '</td><td>' + res + '</td><td>' + _etDt(s.last_run_at) + '</td>' +
        '<td style="text-align:center"><input type="checkbox" ' + (s.active ? 'checked' : '') + ' onchange="rEtSource(\'' + esc(s.code) + '\',this.checked)" style="width:18px;height:18px;cursor:pointer"></td></tr>';
    });
    b.innerHTML = h + '</tbody></table></div></div>';
  }
  window.rEtSource = async function (code, on) {
    var reason = on ? null : await rAsk('Reason for turning ' + code + ' off (shown in the portal):', 'Turned off by admin');
    if (!on && reason === null) { window.rEtLoad(); return; }
    RS.supa.rpc('etender_admin_action', { p_action: 'SOURCE', p_data: on ? { code: code, active: true } : { code: code, active: false, reason: reason } }).then(function (res) {
      if (res.error) { rToast('Save failed: ' + res.error.message, 'error'); return; }
      rToast(code + (on ? ' enabled' : ' disabled'), 'success'); window.rEtLoad();
    });
  };
  function _etRuns(b) {
    var h = '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-satellite-dish"></i> Scan runs</h3></div>' +
      '<div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div>Automatic scans at 08:00 and 14:00 MYT on the RasumiWorker (MYOB-SVR01). "Scan now" from here or from the portal queues an extra run.</div></div>' +
      '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>#</th><th>Started</th><th>Duration</th><th>Host</th><th>Trigger</th><th>Sources</th><th>Found</th><th>New</th><th>Changed</th><th>Errors</th></tr></thead><tbody>';
    (_etData.runs || []).forEach(function (r) {
      var dur = r.finished_at ? Math.max(0, Math.round((new Date(r.finished_at) - new Date(r.started_at)) / 1000)) + ' s' : '<span class="r-spin"></span> running';
      var errs = r.errors || [];
      h += '<tr><td>' + r.id + '</td><td>' + _etDt(r.started_at) + '</td><td>' + dur + '</td><td>' + esc(r.host || '—') + '</td><td>' + esc(r.trigger || '—') + '</td><td>' + (r.sources || 0) + '</td><td>' + (r.found || 0) + '</td><td>' + (r.new_count || 0) + '</td><td>' + (r.changed || 0) + '</td>' +
        '<td>' + (errs.length ? _etB('r-badge-err', errs.length + ' failed', errs.map(function (e) { return e.source + ': ' + e.error; }).join('\n')) : _etB('r-badge-ok', '0')) + '</td></tr>';
    });
    if (!(_etData.runs || []).length) h += '<tr><td colspan="10" class="r-empty">No scan has run yet</td></tr>';
    b.innerHTML = h + '</tbody></table></div></div>';
  }
  var _ET_PROF = [['mof_codes', 'MOF field codes held', 'text', '220101, 220102 …'], ['cidb', 'CIDB grade (if any)', 'text', 'G1 … G7'], ['states', 'Delivery states (comma separated)', 'text', 'Selangor, WP Kuala Lumpur …'],
    ['min_days', 'Minimum days needed to prepare a bid', 'number', '5'], ['bumi', 'Bumiputera company', 'bool'], ['spkk', 'SPKK held', 'bool'], ['npra', 'Products PBKD / NPRA registered', 'bool'], ['gdp', 'GDP / poison licence Type A', 'bool'], ['sst', 'SST registered', 'bool']];
  function _etProfile(b) {
    var p = (_etData.profile || {}).data || {}, pr = _etData.profile || {};
    var h = '<div class="r-panel" style="max-width:760px"><div class="r-panel-hdr"><h3><i class="fa-solid fa-building-shield"></i> Company profile</h3></div>' +
      '<div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div>Every tender\'s requirements (read from the notice page) are checked against this profile in the portal\'s Eligibility page and bid score. ' + (pr.updated_by ? 'Last updated by <strong>' + esc(pr.updated_by) + '</strong> · ' + _etDt(pr.updated_at) : 'Not filled in yet.') + '</div></div><div style="display:grid;grid-template-columns:1fr 1fr;gap:12px 18px;padding:6px 2px">';
    _ET_PROF.forEach(function (f) {
      if (f[2] === 'bool') h += '<label style="display:flex;gap:8px;align-items:center;font-size:13px"><input type="checkbox" id="et-p-' + f[0] + '" ' + (p[f[0]] ? 'checked' : '') + ' style="width:17px;height:17px"> ' + esc(f[1]) + '</label>';
      else h += '<div><div style="font-size:11px;opacity:.75;margin-bottom:4px">' + esc(f[1]) + '</div><input class="r-filter-input" id="et-p-' + f[0] + '" type="' + f[2] + '" value="' + esc(p[f[0]] == null ? '' : p[f[0]]) + '" placeholder="' + esc(f[3] || '') + '" style="width:100%;box-sizing:border-box"></div>';
    });
    b.innerHTML = h + '</div><div style="padding:10px 2px"><button class="r-btn-sm" onclick="rEtProfileSave()" style="background:rgba(52,211,153,.2)"><i class="fa-solid fa-floppy-disk"></i> Save profile</button></div></div>';
  }
  window.rEtProfileSave = function () {
    var p = {};
    _ET_PROF.forEach(function (f) { var el = $r('et-p-' + f[0]); if (!el) return; if (f[2] === 'bool') p[f[0]] = el.checked; else if (el.value.trim() !== '') p[f[0]] = el.value.trim(); });
    RS.supa.rpc('etender_admin_action', { p_action: 'PROFILE', p_data: { profile: p } }).then(function (res) {
      if (res.error) { rToast('Save failed: ' + res.error.message, 'error'); return; }
      rToast('Company profile saved', 'success'); window.rEtLoad();
    });
  };
  // Company documents (MOF / SSM / Bumiputera / licences) with expiry: alerts at 60 / 30 / 7 days and on the day,
  // and the portal's eligibility check fails a requirement whose certificate has expired.
  var _ET_DT = [['MOF', 'MOF registration (Kementerian Kewangan)'], ['SSM', 'SSM company registration'], ['BUMI', 'Bumiputera status certificate'], ['GDP', 'Poison licence / GDP'],
    ['CIDB', 'CIDB / SPKK'], ['NPRA', 'NPRA / PBKD product registration'], ['SST', 'SST registration'], ['OTHER', 'Other']];
  function _etDocs(b) {
    var docs = _etData.company_docs || [];
    var st = function (d) { var n = d.days_left; if (n == null) return _etB('r-badge-muted', 'No expiry'); if (n < 0) return _etB('r-badge-err', 'Expired ' + (-n) + ' d ago'); if (n <= 30) return _etB('r-badge-err', n + ' days left'); if (n <= 60) return _etB('r-badge-warn', n + ' days left'); return _etB('r-badge-ok', n + ' days left'); };
    var h = '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-folder-open"></i> Company documents</h3></div>' +
      '<div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div>Reminders go to every Tender user (in-app, e-mail, WhatsApp) at 60, 30 and 7 days before expiry and on the day. In the e-Tender portal a tender that needs an expired certificate shows <b>NOT ELIGIBLE</b>.</div></div>' +
      '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>Type</th><th>Document</th><th>Ref no</th><th>Issued</th><th>Expires</th><th>Status</th><th>Note</th><th></th></tr></thead><tbody>';
    docs.forEach(function (d) {
      h += '<tr><td>' + esc(d.doc_type) + '</td><td><strong>' + esc(d.title) + '</strong></td><td>' + esc(d.ref_no || '—') + '</td><td>' + (d.issued ? esc(_fmtDate(d.issued)) : '—') + '</td><td>' + (d.expires ? esc(_fmtDate(d.expires)) : '—') + '</td><td>' + st(d) + '</td><td style="font-size:11px">' + esc(d.note || '') + '</td>' +
        '<td style="white-space:nowrap"><button class="r-ico-btn" title="Edit" onclick="rEtDocEdit(' + d.id + ')"><i class="fa-solid fa-pen"></i></button> <button class="r-ico-btn" title="Delete" style="color:#f87171" onclick="rEtDocDel(' + d.id + ')"><i class="fa-solid fa-trash"></i></button></td></tr>';
    });
    if (!docs.length) h += '<tr><td colspan="8" class="r-empty">No document yet — add the MOF, SSM and licence certificates below.</td></tr>';
    h += '</tbody></table></div></div><div class="r-panel" id="et-doc-form"></div>';
    b.innerHTML = h; window.rEtDocEdit(0);
  }
  window.rEtDocEdit = function (id) {
    var d = (_etData.company_docs || []).filter(function (x) { return x.id === id; })[0] || {};
    var f = $r('et-doc-form'); if (!f) return;
    var inp = function (k, l, type, v) { return '<div><div style="font-size:11px;opacity:.75;margin-bottom:4px">' + l + '</div><input class="r-filter-input" id="et-d-' + k + '" type="' + type + '" value="' + esc(v == null ? '' : v) + '" style="width:100%;box-sizing:border-box"></div>'; };
    f.innerHTML = '<div class="r-panel-hdr"><h3><i class="fa-solid fa-' + (d.id ? 'pen' : 'plus') + '"></i> ' + (d.id ? 'Edit document' : 'Add document') + '</h3></div>' +
      '<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 16px;padding:6px 2px">' +
      '<div><div style="font-size:11px;opacity:.75;margin-bottom:4px">Type</div><select class="r-filter-input" id="et-d-type" style="width:100%">' + _ET_DT.map(function (t) { return '<option value="' + t[0] + '"' + (d.doc_type === t[0] ? ' selected' : '') + '>' + esc(t[1]) + '</option>'; }).join('') + '</select></div>' +
      inp('title', 'Document name', 'text', d.title) + inp('ref', 'Reference / certificate no', 'text', d.ref_no) + inp('issued', 'Issued', 'date', d.issued) + inp('expires', 'Expires', 'date', d.expires) + inp('note', 'Note', 'text', d.note) +
      '</div><div style="padding:8px 2px;display:flex;gap:8px"><button class="r-btn-sm" style="background:rgba(52,211,153,.2)" onclick="rEtDocSave(' + (d.id || 0) + ')"><i class="fa-solid fa-floppy-disk"></i> Save</button>' + (d.id ? '<button class="r-btn-sm" onclick="rEtDocEdit(0)">Cancel</button>' : '') + '</div>';
  };
  window.rEtDocSave = function (id) {
    var v = function (k) { var e = $r('et-d-' + k); return e ? e.value.trim() : ''; };
    var data = { id: id || '', doc_type: v('type'), title: v('title'), ref_no: v('ref'), issued: v('issued'), expires: v('expires'), note: v('note') };
    if (!data.title) { rToast('Enter the document name', 'error'); return; }
    RS.supa.rpc('etender_admin_action', { p_action: 'DOC_SAVE', p_data: data }).then(function (res) {
      if (res.error || (res.data && res.data.ok === false)) { rToast('Save failed: ' + ((res.error && res.error.message) || res.data.error), 'error'); return; }
      rToast('Document saved', 'success'); window.rEtLoad();
    });
  };
  window.rEtDocDel = async function (id) {
    if (!await rConfirm('Delete this document?')) return;
    RS.supa.rpc('etender_admin_action', { p_action: 'DOC_DEL', p_data: { id: id } }).then(function (res) { if (res.error) { rToast(res.error.message, 'error'); return; } rToast('Document deleted', 'success'); window.rEtLoad(); });
  };
  function _etUsers(b) {
    var h = '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-users"></i> Users & access</h3></div>' +
      '<div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div>Access to Tender (dashboard + e-Tender portal) is the <strong>Tender</strong> app tick on each user in Users. Super Admin always has it. New-tender digests are e-mailed to every user with access. Level 1 bid approval: any user with access; Level 2 (final): Super Admin.</div></div>' +
      '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>User</th><th>Role</th><th>Tender access</th><th>Last login</th></tr></thead><tbody>';
    (_etData.users || []).forEach(function (u) {
      h += '<tr><td><strong>' + esc(u.full_name || u.username) + '</strong><div style="font-size:10px;opacity:.7">' + esc(u.username) + '</div></td><td>' + esc(u.role || '') + '</td><td>' +
        (u.has_access ? _etB('r-badge-ok', u.role === 'SUPER_ADMIN' ? 'Yes (Super Admin)' : 'Yes') : _etB('r-badge-muted', 'No')) + '</td><td>' + _etDt(u.last_login_utc) + '</td></tr>';
    });
    b.innerHTML = h + '</tbody></table></div></div>';
  }
  function _etAudit(b) {
    var h = '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-clipboard-list"></i> Audit trail (last 500)</h3></div><div class="r-table-wrap"><table class="r-table"><thead><tr><th>When</th><th>User</th><th>Action</th><th>Tender</th><th>Detail</th></tr></thead><tbody>';
    (_etData.activity || []).forEach(function (a) {
      var d = a.detail || {}; var txt = Object.keys(d).map(function (k) { var v = d[k]; return k + ': ' + (typeof v === 'object' ? JSON.stringify(v) : v); }).join(' · ');
      h += '<tr><td>' + _etDt(a.at) + '</td><td>' + esc(a.username || '') + '</td><td>' + _etB(/^ADMIN_/.test(a.action) ? 'r-badge-warn' : 'r-badge-info', a.action) + '</td><td>' + esc(a.title || (a.notice_id ? '#' + a.notice_id : '—')) + '</td><td style="font-size:11px;word-break:break-word">' + esc(txt) + '</td></tr>';
    });
    if (!(_etData.activity || []).length) h += '<tr><td colspan="5" class="r-empty">No activity yet</td></tr>';
    b.innerHTML = h + '</tbody></table></div></div>';
  }
  function _etInteg(b) {
    var i = _etData.integrations || {}, w = i.worker || {}, s = _etData.stats || {}, r = (_etData.runs || [])[0];
    var row = function (n, p, st, d) { return '<tr><td><strong>' + esc(n) + '</strong></td><td>' + esc(p) + '</td><td>' + st + '</td><td style="font-size:11px">' + d + '</td></tr>'; };
    var h = '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-plug"></i> Integrations</h3></div><div class="r-table-wrap"><table class="r-table"><thead><tr><th>Integration</th><th>Purpose</th><th>Status</th><th>Detail</th></tr></thead><tbody>' +
      row('RasumiWorker (MYOB-SVR01)', 'Runs the scans 08:00 / 14:00', w.ok ? _etB('r-badge-ok', 'Running') : _etB('r-badge-err', 'Not reporting'), w.checked_at ? 'Heartbeat ' + _etAgo(w.checked_at) + ' · ' + esc(w.host || '') : '—') +
      row('Public tender portals', 'Notice pages', r ? ((r.errors || []).length ? _etB('r-badge-warn', 'Partial') : _etB('r-badge-ok', 'Connected')) : _etB('r-badge-warn', 'Awaiting scan'), r ? 'Last run ' + _etDt(r.finished_at || r.started_at) : '—') +
      row('AutoCount', 'Prices, suppliers, GRN / DO for matching & costing', i.ac_last_ok ? _etB('r-badge-ok', 'Connected') : _etB('r-badge-warn', 'Unknown'), i.ac_last_ok ? 'Last sync ' + _etDt(i.ac_last_ok) + (i.ac_errors ? ' · ' + i.ac_errors + ' entity errors' : '') : '—') +
      row('E-mail (send-alert-emails)', 'New-tender / change digests', i.mail_last_sent ? _etB('r-badge-ok', 'Sending') : _etB('r-badge-muted', 'No digest yet'), (i.mail_last_sent ? 'Last sent ' + _etDt(i.mail_last_sent) : '') + (i.mail_pending ? ' · ' + i.mail_pending + ' waiting' : '')) +
      row('Medicine catalog', 'Words used to flag pharma tenders', _etB('r-badge-ok', (s.catalog_words || 0) + ' words'), 'Built ' + _etDt(s.catalog_built) + ' · <a href="#" onclick="rEtCatalog();return false">rebuild now</a>') +
      '</tbody></table></div></div>';
    var rules = _etData.rules || [];
    h += '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-bell"></i> Alert keywords (added by users in the portal)</h3></div>' +
      (rules.length ? '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>Keyword</th><th>Added by</th><th>When</th><th></th></tr></thead><tbody>' + rules.map(function (k) {
        return '<tr><td><strong>' + esc(k.keyword) + '</strong></td><td>' + esc(k.created_by || '') + '</td><td>' + _etDt(k.created_at) + '</td><td style="text-align:center"><button class="r-ico-btn" title="Remove" style="color:#f87171" onclick="rEtRuleDel(' + k.id + ')"><i class="fa-solid fa-trash"></i></button></td></tr>';
      }).join('') + '</tbody></table></div>' : '<div class="r-empty">No extra keywords</div>') + '</div>';
    b.innerHTML = h;
  }
  window.rEtCatalog = function () { RS.supa.rpc('etender_admin_action', { p_action: 'CATALOG', p_data: {} }).then(function (res) { if (res.error) { rToast(res.error.message, 'error'); return; } rToast('Catalog rebuilt', 'success'); window.rEtLoad(); }); };
  window.rEtRuleDel = async function (id) { if (!await rConfirm('Remove this keyword?')) return; RS.supa.rpc('etender_admin_action', { p_action: 'RULE_DEL', p_data: { id: id } }).then(function (res) { if (res.error) { rToast(res.error.message, 'error'); return; } rToast('Keyword removed', 'success'); window.rEtLoad(); }); };

  function renderPoAutoEmail() {
    var view = $r('r-view-area');
    if (!view) return;
    var tabs = [['overview', 'Overview'], ['orders', 'Orders'], ['delivery', 'Delivery / DO'], ['gmail', 'Gmail & 2FA'], ['ref', 'Reference Data'], ['tpl', 'Email Templates'], ['send', 'Email Status'], ['activity', 'Activity']];
    view.innerHTML =
      '<div class="r-tab-bar" id="r-po-tabs">' +
      tabs.map(function (t) { return '<div class="r-tab" id="rpotab-' + t[0] + '" onclick="rPoTab(\'' + t[0] + '\')">' + t[1] + '</div>'; }).join('') +
      '</div><div id="r-po-body" class="r-dd-content"></div>';
    window.rPoTab(_poTab);
  }

  window.rPoTab = function (t) {
    _poTab = t;
    try { localStorage.setItem('rs_po_tab', t); } catch (e) { }
    ['overview', 'orders', 'delivery', 'gmail', 'ref', 'tpl', 'send', 'activity'].forEach(function (k) {
      var el = $r('rpotab-' + k); if (el) el.classList.toggle('active', k === t);
    });
    var body = $r('r-po-body'); if (!body) return;
    if (t === 'overview') return _poOverview(body);
    if (t === 'orders') return _poOrders(body);
    if (t === 'delivery') return _poDelivery(body);
    if (t === 'gmail') return _poGmail(body);
    if (t === 'ref') return _poRef(body);
    if (t === 'tpl') return _poTemplates(body);
    if (t === 'send') return _poSendStatus(body);
    return _poActivity(body);
  };

  function _poLoading() { return '<div class="r-loading"><span class="r-spin"></span> Loading…</div>'; }
  function _poErr(box, e) { if (box) box.innerHTML = '<div class="r-empty">' + esc((e && e.message) || String(e)) + '</div>'; }
  function _poDt(ts) { return ts ? esc(_fmtDate(ts)) + ' ' + esc(_fmtTime(ts)) : '—'; }
  function _poDtPlain(ts) { try { return new Date(ts).toLocaleString(); } catch (e) { return String(ts); } }
  function _poBadge(cls, txt, title) { return '<span class="r-badge ' + cls + '"' + (title ? ' title="' + esc(title) + '"' : '') + '>' + esc(txt) + '</span>'; }

  // ── Overview ──────────────────────────────────────────────
  function _poOverview(body) {
    body.innerHTML = _poLoading();
    RS.supa.rpc('po_admin_overview', {}).then(function (res) {
      if (res.error) return _poErr(body, res.error);
      var o = res.data || {};
      var n = function (k) { return o[k] == null ? 0 : o[k]; };
      body.innerHTML = _poPortalPanel() +
        '<div class="r-metric-row">' +
        metricCard('', n('orders_total'), 'Orders', 'fa-file-invoice', n('orders_branch') + ' branch · ' + n('orders_tender') + ' tender', null, "rPoTab('orders')") +
        metricCard('', n('orders_failed'), 'Draft Failures', 'fa-triangle-exclamation', 'orders with last error', null, "rPoTab('orders')") +
        metricCard('', n('ds_ok'), 'Filed in DocuShare', 'fa-folder-closed', n('ds_failed') + ' failed · ' + n('ds_none') + ' not filed', null, "rPoTab('orders')") +
        metricCard('', n('delivery_open'), 'Open Deliveries', 'fa-truck', n('delivery_total') + ' tracked lines', null, "rPoTab('delivery')") +
        metricCard('', n('do_requested'), 'DO Requested', 'fa-file-signature', n('do_sent') + ' sent to TNB', null, "rPoTab('delivery')") +
        metricCard('', n('gmail_connections'), 'Gmail Connected', 'fa-envelope-circle-check', n('tfa_enabled') + ' with 2FA', null, "rPoTab('gmail')") +
        '</div>' +
        '<div class="r-metric-row">' +
        metricCard('', n('loa_expiring_90d'), 'LOA Expiring ≤ 90d', 'fa-hourglass-half', 'active tender LOAs', null, null) +
        metricCard('', n('static_attachments'), 'Static Attachments', 'fa-paperclip', 'LOA / supporting docs', null, null) +
        metricCard('', n('orders_incomplete'), 'Incomplete Extractions', 'fa-circle-exclamation', 'needs review', null, "rPoTab('orders')") +
        '</div>' +
        '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-chart-column"></i> POs Processed — Last 14 Days</h3></div>' +
        '<div style="position:relative;height:180px;"><canvas id="r-po-chart"></canvas></div></div>';
      window.rPoLoadPortalStatus();
      window.rLoadPoAutoEmailActivity(true);
    }).catch(function (e) { _poErr(body, e); });
  }

  // ── Orders (incl. DocuShare filing trace) ────────────────────────────────────
  function _poDsCell(ds) {
    if (!ds) return '<span style="color:#6B7A8F">—</span>';
    var up = (ds.uploaded || []).length, sk = (ds.skipped || []).length, cr = (ds.created || []).length;
    var tip = (ds.at ? 'At ' + ds.at + '\n' : '') + (up ? 'Uploaded: ' + ds.uploaded.join(', ') + '\n' : '') +
      (sk ? 'Skipped: ' + ds.skipped.join(', ') + '\n' : '') + (cr ? 'Created folders: ' + ds.created.join(', ') : '');
    if (ds.ok) {
      var label = up ? up + ' uploaded' : (sk ? 'already filed' : 'OK');
      var b = _poBadge('r-badge-ok', label, tip);
      return ds.folder_url ? '<a href="' + esc(ds.folder_url) + '" target="_blank" rel="noopener" style="text-decoration:none">' + b + '</a>' : b;
    }
    return _poBadge('r-badge-err', 'FAILED', ds.error || tip) + '<div style="font-size:10px;color:#f87171;max-width:220px;white-space:normal">' + esc(ds.error || '') + '</div>';
  }

  function _poOrderHasIssue(o) {
    return !!(o.last_error || (o.fail_count || 0) > 0 || (o.docushare && !o.docushare.ok) ||
      (o.completeness && ['complete', 'ok', 'full'].indexOf(String(o.completeness).toLowerCase()) < 0));
  }

  // One order = one row. Click a row for the full trace: draft attempts (logs), DocuShare filing per document, ping.
  var _poDsLogCache = [];
  var _poDsPingCache = [];
  var _poDraftLogCache = {};

  function _poOrders(body) {
    body.innerHTML =
      '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-file-invoice"></i> Orders</h3>' +
      '<div class="r-filter-bar">' +
      '<input id="po-o-q" class="r-filter-input" placeholder="Search PO / LPO / supplier / machine" oninput="rPoOrdersRender()" style="width:220px">' +
      '<select id="po-o-br" class="r-filter-input" onchange="rPoOrdersRender()"><option value="">All branches</option><option>TNB</option><option>FVKL</option><option>FVT</option><option>FVL</option><option>FVG</option><option>RSA</option></select>' +
      '<select id="po-o-ds" class="r-filter-input" onchange="rPoOrdersRender()"><option value="">DocuShare: all</option><option value="ok">Filed OK</option><option value="failed">Failed</option><option value="none">Not filed</option></select>' +
      '<select id="po-o-iss" class="r-filter-input" onchange="rPoOrdersRender()"><option value="">All orders</option><option value="issues">Issues only</option></select>' +
      '<button class="r-btn-sm" onclick="rPoTab(\'orders\')"><i class="fa-solid fa-rotate"></i> Refresh</button></div></div>' +
      '<div id="po-o-kpi"></div>' +
      '<div id="po-o-count" style="font-size:11px;color:#6B7A8F;margin:6px 0 8px"></div>' +
      '<div id="po-o-tbl">' + _poLoading() + '</div>' +
      '<details style="margin-top:16px"><summary style="cursor:pointer;font-size:12px;color:#9fb0c6"><i class="fa-solid fa-network-wired"></i> DocuShare connection pings (reported by app machines)</summary>' +
      '<div id="po-ds-ping" style="margin-top:8px"></div></details></div>';
    var since = new Date(Date.now() - 90 * 86400000).toISOString();
    var logsQ = RS.supa.from('logs').select('id,machine,branch_id,status,timestamp,error_msg,job_info')
      .eq('app_name', 'PO Auto Email').eq('job_info->>action', 'draft').gte('timestamp', since)
      .order('timestamp', { ascending: false }).limit(1500);
    Promise.all([
      RS.supa.rpc('po_admin_orders', { p_search: null, p_type: null, p_limit: 1000 }),
      RS.supa.rpc('po_admin_docushare_log', { p_since: since, p_limit: 3000 }),
      RS.supa.rpc('po_admin_docushare_ping', { p_limit: 100 }),
      logsQ
    ]).then(function (arr) {
      if (arr[0].error) return _poErr($r('po-o-tbl'), arr[0].error);
      _poOrdersCache = arr[0].data || [];
      _poDsLogCache = (arr[1] && arr[1].data) || [];
      _poDsPingCache = (arr[2] && arr[2].data) || [];
      _poDraftLogCache = {};
      ((arr[3] && arr[3].data) || []).forEach(function (l) {
        var k = String((l.job_info || {}).po_no || '').toUpperCase(); if (!k) return;
        (_poDraftLogCache[k] = _poDraftLogCache[k] || []).push(l);
      });
      window.rPoOrdersRender();
    }).catch(function (e) { _poErr($r('po-o-tbl'), e); });
  }

  function _poOrdBranch(o) {
    if (o.order_type === 'TENDER') return 'TNB';
    var b = String(o.branch_name || '').toUpperCase();
    return /^(FVKL|FVT|FVL|FVG|RSA)$/.test(b) ? b : (o.branch_name || '—');
  }

  function _poOrdDs(o) {
    // Audit rows for this order (newest attempt wins); fall back to the docushare record kept on the order.
    var po = String(o.po_no || '').toUpperCase();
    var docs = _poDsLogCache.filter(function (x) { return String(x.po_no || '').toUpperCase() === po && (o.order_type !== 'TENDER' || !x.lpo_no || x.lpo_no === o.lpo_no); });
    if (docs.length) {
      var att = docs[0].attempt_id;
      var last = docs.filter(function (x) { return x.attempt_id === att; });
      return { audit: true, docs: last, all: docs, latest: last[0] };
    }
    var ds = o.docushare; if (!ds) return null;
    var h = [];
    (ds.uploaded || []).forEach(function (n) { h.push({ id: 'ord-' + o.id, result: 'UPLOADED', kind: 'PO', file_name: n }); });
    (ds.skipped || []).forEach(function (n) { h.push({ id: 'ord-' + o.id, result: 'ALREADY_EXISTS', kind: 'PO', file_name: n }); });
    if (ds.ok === false || ds.error) h.push({ id: 'ord-' + o.id, result: 'FAILED', kind: 'ORDER', reason: ds.error || 'Filing failed' });
    if (!h.length) h.push({ id: 'ord-' + o.id, result: 'ALREADY_EXISTS', kind: 'PO', file_name: null });
    return { audit: false, docs: h, all: h, latest: { at: ds.at, folder_url: ds.folder_url, machine: o.machine, by_user: o.drafted_by } };
  }

  function _poOrdDsBadge(d) {
    if (!d) return _poBadge('r-badge-muted', 'NOT FILED');
    var failN = d.docs.filter(function (x) { return x.result === 'FAILED'; }).length;
    var upN = d.docs.filter(function (x) { return x.result === 'UPLOADED'; }).length;
    var skN = d.docs.filter(function (x) { return x.result === 'SKIPPED'; }).length;
    var n = d.docs.length, cnt = n > 1 ? ' ' + (n - failN) + '/' + n : '';
    if (failN) return _poBadge('r-badge-err', 'FAILED' + cnt, (d.docs.filter(function (x) { return x.reason; })[0] || {}).reason || '');
    if (skN && !upN) return _poBadge('r-badge-muted', 'SKIPPED', (d.docs[0] || {}).reason || '');
    return _poBadge(upN ? 'r-badge-ok' : 'r-badge-info', (upN ? 'UPLOADED' : 'EXISTS') + (n > 1 ? cnt : ''));
  }

  window.rPoOrdersRender = function () {
    var box = $r('po-o-tbl'); if (!box) return;
    var q = (($r('po-o-q') || {}).value || '').toLowerCase().trim();
    var br = ($r('po-o-br') || {}).value || '';
    var dsf = ($r('po-o-ds') || {}).value || '';
    var iss = ($r('po-o-iss') || {}).value || '';
    var cache = _poOrdersCache.map(function (o) { return { o: o, d: _poOrdDs(o), br: _poOrdBranch(o) }; });
    var failedOf = function (r) { return !!(r.d && r.d.docs.some(function (x) { return x.result === 'FAILED'; })); };
    var rows = cache.filter(function (r) {
      var o = r.o;
      if (br && r.br !== br) return false;
      if (q && [o.po_no, o.lpo_no, o.branch_name, o.main_supplier, o.brand, o.hospital_name, o.machine, o.drafted_by].join(' ').toLowerCase().indexOf(q) < 0) return false;
      if (dsf === 'ok' && !(r.d && !failedOf(r))) return false;
      if (dsf === 'failed' && !failedOf(r)) return false;
      if (dsf === 'none' && r.d) return false;
      if (iss === 'issues' && !(_poOrderHasIssue(o) || failedOf(r))) return false;
      return true;
    });
    var kpi = $r('po-o-kpi');
    if (kpi) {
      var nFailDraft = cache.filter(function (r) { return r.o.status === 'FAILED' || r.o.last_error; }).length;
      var nFailDs = cache.filter(failedOf).length;
      var nNone = cache.filter(function (r) { return !r.d; }).length;
      var lp = _poDsPingCache[0];
      var pTxt = lp ? (lp.ok ? 'UP' + (lp.ms != null ? ' · ' + lp.ms + 'ms' : '') : 'DOWN') : 'No data';
      kpi.innerHTML = '<div class="r-metric-row">' +
        metricCard('', cache.length, 'Orders', 'fa-file-invoice', 'all branches + tender', null, null) +
        metricCard('', nFailDraft, 'Draft issues', 'fa-triangle-exclamation', 'failed or has error', null, null) +
        metricCard('', nFailDs, 'DocuShare failed', 'fa-folder-closed', nNone + ' not filed', null, null) +
        metricCard('', pTxt, 'DocuShare connection', 'fa-network-wired', lp ? esc(_canonHost(lp.machine || '') || '') + ' · ' + esc(_poDtPlain(lp.at)) : 'no ping reported yet', null, null) +
        '</div>';
    }
    var cnt = $r('po-o-count'); if (cnt) cnt.textContent = rows.length + ' of ' + cache.length + ' orders';
    if (!rows.length) { box.innerHTML = '<div class="r-empty">No orders match</div>'; }
    else {
      var h = '<div class="r-table-wrap"><table class="r-table"><thead><tr><th style="width:22px"></th><th>Updated</th><th>PO No</th><th>Branch</th><th>Supplier</th><th>Draft</th><th>DocuShare</th><th>Ping</th><th>By</th></tr></thead><tbody>';
      rows.forEach(function (r, i) {
        var o = r.o, d = r.d;
        var st = (o.status || '').toUpperCase();
        var stCls = /FAIL|ERR/.test(st) ? 'r-badge-err' : (/DRAFT|OK|DONE|SENT/.test(st) ? 'r-badge-ok' : 'r-badge-muted');
        var dc = o.draft_count || 0;
        var warn = (o.warnings && o.warnings.length) ? ' <i class="fa-solid fa-triangle-exclamation" style="color:#f59e0b" title="' + esc(o.warnings.join(' | ')) + '"></i>' : '';
        var lat = (d && d.latest) || {};
        var ping = lat.ping_ok == null ? '<span style="color:#6B7A8F">—</span>' : (lat.ping_ok ? '<span style="color:#4ade80">UP</span> ' + (lat.ping_ms != null ? lat.ping_ms + 'ms' : '') : '<span style="color:#f87171">DOWN</span>');
        h += '<tr style="cursor:pointer" onclick="rPoOrdToggle(' + i + ')">' +
          '<td><i id="po-o-ic-' + i + '" class="fa-solid fa-chevron-right" style="font-size:10px;color:#6B7A8F"></i></td>' +
          '<td>' + _poDt(o.updated_at) + '</td>' +
          '<td>' + esc(o.po_no || '—') + (o.lpo_no ? '<div style="font-size:10px;color:#6B7A8F">LPO ' + esc(o.lpo_no) + '</div>' : '') + warn + '</td>' +
          '<td>' + _poBadge(r.br === 'TNB' ? 'r-badge-blue' : 'r-badge-info', r.br) + '</td>' +
          '<td>' + esc(o.main_supplier || o.brand || '—') + '</td>' +
          '<td>' + _poBadge(stCls, o.status || '—', o.last_error || '') + (dc > 1 ? ' <span class="r-badge r-badge-warn" title="Drafted ' + dc + ' times">×' + dc + '</span>' : '') + (o.last_error ? ' <i class="fa-solid fa-circle" style="color:#f87171;font-size:7px" title="' + esc(o.last_error) + '"></i>' : '') + '</td>' +
          '<td>' + _poOrdDsBadge(d) + '</td>' +
          '<td>' + ping + '</td>' +
          '<td>' + esc(_branchName(o.drafted_by) || '—') + '<div style="font-size:10px;color:#6B7A8F">' + esc(_canonHost(o.machine || '') || '') + '</div></td></tr>';
        // Details: only what the main row does not already show — job id(s), the order's items (documents) and errors.
        var po = String(o.po_no || '').toUpperCase();
        var att = (_poDraftLogCache[po] || []);
        var sid = function (v) { return String(v || '').substring(0, 8); };
        var isFail = function (l) { return /^(FAILED|ERROR)\b/.test((l.status || '').toUpperCase()) || !!(l.job_info || {}).error_msg; };
        var jobs = att.length ? att.map(function (l) {
          return '<span title="Click to copy full ID" style="cursor:copy;font-family:monospace;font-size:11px;margin-right:10px;color:' + (isFail(l) ? '#f87171' : '#9fb0c6') + '" onclick="event.stopPropagation();navigator.clipboard&&navigator.clipboard.writeText(\'' + esc(l.id || '') + '\');rToast(\'Job ID copied\',\'success\')">' + esc(sid(l.id)) + '</span>';
        }).join('') : '<span style="color:#6B7A8F;font-size:11px">—</span>';
        var itemRows = d ? d.docs.filter(function (x) { return x.file_name; }) : [];
        var items = itemRows.length ? itemRows.map(function (x) {
          var ic = x.result === 'FAILED' ? '<i class="fa-solid fa-xmark" style="color:#f87171"></i>' : (x.result === 'SKIPPED' ? '<i class="fa-solid fa-minus" style="color:#6B7A8F"></i>' : '<i class="fa-solid fa-check" style="color:#4ade80"></i>');
          return '<div style="font-size:12px;padding:1px 0">' + ic + ' <span style="margin-left:6px">' + esc(x.file_name) + '</span>' + (x.kind && x.kind !== 'PO' ? ' <span style="color:#6B7A8F;font-size:10px">' + esc(x.kind) + '</span>' : '') + '</div>';
        }).join('') : '<span style="color:#6B7A8F;font-size:11px">No documents recorded</span>';
        var errs = [];
        if (o.last_error) errs.push('Draft: ' + o.last_error);
        att.forEach(function (l) { var m = l.error_msg || (l.job_info || {}).error_msg; if (m && errs.indexOf('Draft: ' + m) < 0) errs.push('Draft: ' + m); });
        if (d) d.docs.forEach(function (x) { if (x.reason && x.result !== 'ALREADY_EXISTS') errs.push('DocuShare' + (x.file_name ? ' (' + x.file_name + ')' : '') + ': ' + x.reason); });
        var folderLnk = (lat.folder_url) ? ' <a href="' + esc(lat.folder_url) + '" target="_blank" rel="noopener" onclick="event.stopPropagation()" style="font-size:11px;margin-left:10px"><i class="fa-solid fa-folder-open"></i> DocuShare folder</a>' : '';
        h += '<tr class="po-o-sub po-o-sub-' + i + '" style="display:none"><td colspan="9" style="padding:8px 10px 12px 28px;background:rgba(255,255,255,.03)">' +
          '<div style="margin-bottom:6px"><span style="font-size:11px;color:#6B7A8F;margin-right:8px">Job ID</span>' + jobs + folderLnk + '</div>' +
          '<div style="font-size:11px;color:#6B7A8F;margin-bottom:2px">Items</div>' + items +
          (errs.length ? '<div style="margin-top:8px;font-size:11px;color:#f87171;white-space:normal">' + errs.map(function (e) { return '<div>' + esc(e) + '</div>'; }).join('') + '</div>' : '') +
          '</td></tr>';
      });
      box.innerHTML = h + '</tbody></table></div>';
    }
    var pb = $r('po-ds-ping');
    if (pb) {
      if (!_poDsPingCache.length) pb.innerHTML = '<div class="r-empty">No pings yet</div>';
      else {
        var p = '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>Time</th><th>Status</th><th>Latency</th><th>HTTP</th><th>Machine</th><th>User</th><th>Error</th></tr></thead><tbody>';
        _poDsPingCache.slice(0, 30).forEach(function (x) {
          p += '<tr><td>' + _poDt(x.at) + '</td><td>' + _poBadge(x.ok ? 'r-badge-ok' : 'r-badge-err', x.ok ? 'UP' : 'DOWN') + '</td>' +
            '<td>' + (x.ms != null ? x.ms + ' ms' : '—') + '</td><td>' + esc(x.http_code == null ? '—' : x.http_code) + '</td>' +
            '<td>' + esc(_canonHost(x.machine || '') || '—') + '</td><td>' + esc(_branchName(x.by_user) || '') + '</td>' +
            '<td style="color:#f87171;font-size:11px;white-space:normal">' + esc(x.error || '') + '</td></tr>';
        });
        pb.innerHTML = p + '</tbody></table></div>';
      }
    }
  };

  window.rPoOrdToggle = function (i) {
    var tr = document.querySelector('.po-o-sub-' + i); if (!tr) return;
    var open = tr.style.display === 'none';
    tr.style.display = open ? '' : 'none';
    var ic = document.getElementById('po-o-ic-' + i);
    if (ic) ic.className = 'fa-solid fa-chevron-' + (open ? 'down' : 'right');
  };

  // ── Delivery / DO ─────────────────────────────────────────
  function _poDelivery(body) {
    body.innerHTML =
      '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-truck"></i> Delivery Status &amp; DO Tracking</h3>' +
      '<div class="r-filter-bar">' +
      '<input id="po-d-q" class="r-filter-input" placeholder="Search PO / branch / item" oninput="rPoDeliveryRender()" style="width:220px">' +
      '<select id="po-d-kind" class="r-filter-input" onchange="rPoDeliveryRender()"><option value="">All</option><option value="open">Open only</option><option value="do_pending">DO requested, not sent</option><option value="no_do">TNB delivered, no DO requested</option><option value="completed">Completed (invoice downloaded)</option><option value="inv_wait">DKSH delivered, invoice not downloaded</option><option value="inv_bad">Invoice rejected / not verified</option></select>' +
      '<button class="r-btn-sm" onclick="rPoTab(\'delivery\')"><i class="fa-solid fa-rotate"></i> Refresh</button></div></div>' +
      '<div id="po-d-count" style="font-size:11px;color:#6B7A8F;margin-bottom:8px"></div><div id="po-d-tbl">' + _poLoading() + '</div></div>';
    RS.supa.rpc('po_admin_delivery', { p_limit: 2000 }).then(function (res) {
      if (res.error) return _poErr($r('po-d-tbl'), res.error);
      _poDeliveryCache = res.data || [];
      window.rPoDeliveryRender();
    }).catch(function (e) { _poErr($r('po-d-tbl'), e); });
  }

  window.rPoDeliveryRender = function () {
    var box = $r('po-d-tbl'); if (!box) return;
    var q = (($r('po-d-q') || {}).value || '').toLowerCase().trim();
    var k = ($r('po-d-kind') || {}).value || '';
    var done = function (d) { return /deliver|cancel/.test(String(d.portal_status || '').toLowerCase()); };
    var rows = _poDeliveryCache.filter(function (d) {
      if (q && [d.po_no, d.branch_name, d.description, d.supplier, d.invoice_no, d.rasumi_do_no].join(' ').toLowerCase().indexOf(q) < 0) return false;
      if (k === 'open' && done(d)) return false;
      if (k === 'do_pending' && !(d.do_requested_at && !d.do_sent_at)) return false;
      if (k === 'no_do' && !(done(d) && !d.do_requested_at && d.order_kind === 'TENDER')) return false;
      if (k === 'completed' && !d.inv_dl_at) return false;
      if (k === 'inv_wait' && !(/deliver/i.test(d.portal_status || '') && /dksh/i.test(d.supplier || '') && !d.inv_dl_at)) return false;
      if (k === 'inv_bad' && !((d.inv_dl_log || []).some(function (e) { return e.event === 'rejected'; }) || (d.inv_dl_at && d.inv_dl_check !== 'verified'))) return false;
      return true;
    });
    var cnt = $r('po-d-count'); if (cnt) cnt.textContent = rows.length + ' of ' + _poDeliveryCache.length + ' lines';
    if (!rows.length) { box.innerHTML = '<div class="r-empty">No delivery lines match</div>'; return; }
    var h = '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>Kind</th><th>PO No</th><th>Branch</th><th>Item</th><th>Qty</th><th>Portal</th><th>Status</th><th>Invoice</th><th>Delivery</th><th>DO</th><th>Checked</th></tr></thead><tbody>';
    var rid = 0;
    rows.forEach(function (d) {
      var stCls = /deliver/i.test(d.portal_status || '') ? 'r-badge-ok' : (/cancel|reject/i.test(d.portal_status || '') ? 'r-badge-err' : 'r-badge-warn');
      var doNo = d.rasumi_do_no ? '<div style="font-size:10px">' + esc(d.rasumi_do_no) + '</div>' : '';
      var isDone = /deliver/i.test(d.portal_status || '') && !!d.inv_dl_at;
      var hasInv = !!(d.inv_dl_at || (d.inv_dl_log && d.inv_dl_log.length));
      var doCell = isDone ? _poBadge(d.inv_dl_check === 'verified' ? 'r-badge-ok' : 'r-badge-warn', 'Completed', _poDtPlain(d.inv_dl_at) + (d.inv_dl_check === 'verified' ? ' · verified' : ' · not verified'))
        : d.do_sent_at ? _poBadge('r-badge-ok', 'Sent', _poDtPlain(d.do_sent_at)) + doNo
        : d.do_requested_at ? _poBadge('r-badge-warn', 'Requested', _poDtPlain(d.do_requested_at) + ' by ' + (d.do_requested_by ? _branchName(d.do_requested_by) : '')) + doNo
          : (hasInv ? _poBadge('r-badge-err', 'Rejected', 'Invoice download rejected - see details') : '<span style="color:#6B7A8F">—</span>');
      var ri = 'pod-' + (rid++);
      h += '<tr' + (hasInv ? ' style="cursor:pointer" onclick="rPoDeliveryToggle(\'' + ri + '\')"' : '') + '><td>' + _poBadge(d.order_kind === 'TENDER' ? 'r-badge-blue' : 'r-badge-info', d.order_kind === 'TENDER' ? 'TNB' : 'FV') + '</td>' +
        '<td>' + esc(d.po_no || '—') + '</td><td>' + esc(d.branch_name || '—') + '</td>' +
        '<td style="max-width:240px;white-space:normal">' + esc(d.description || '—') + '</td>' +
        '<td style="text-align:right">' + (d.qty != null ? esc(d.qty) : '—') + '</td>' +
        '<td>' + esc(d.portal_key || '—') + (d.portal_order_no ? '<div style="font-size:10px;color:#6B7A8F">' + esc(d.portal_order_no) + '</div>' : '') + '</td>' +
        '<td>' + _poBadge(stCls, d.portal_status || 'Awaiting supplier') + '</td>' +
        '<td>' + esc(d.invoice_no || '—') + '</td><td>' + esc(d.delivery_date || '—') + '</td>' +
        '<td>' + doCell + '</td><td>' + _poDt(d.last_checked_at) + '</td></tr>';
      if (hasInv) {
        var kv = function (k, v) { return '<div><span style="color:#6B7A8F">' + k + '</span> ' + (v == null || v === '' ? '—' : esc(v)) + '</div>'; };
        var log = (d.inv_dl_log || []).slice().reverse().map(function (e) {
          var ok = e.event === 'ok';
          return '<div style="margin-top:3px;font-size:11px"><span style="color:' + (ok ? '#34d399' : '#f87171') + '">' + (ok ? 'Downloaded' : 'Rejected') + '</span> ' +
            esc(_poDtPlain(e.at)) + ' · ' + esc(e.by ? _branchName(e.by) : '—') + ' · ' + esc(e.device || '—') + (e.version ? ' · v' + esc(e.version) : '') +
            (e.file ? ' · ' + esc(e.file) : '') + (e.check ? ' · ' + esc(e.check === 'verified' ? 'verified vs PO' : 'not verified') : '') +
            (e.note ? '<div style="color:#f87171">' + esc(e.note) + '</div>' : '') + '</div>';
        }).join('');
        h += '<tr id="' + ri + '" style="display:none"><td colspan="11" style="background:rgba(255,255,255,.03);padding:10px 16px"><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:4px 24px;font-size:12px">' +
          kv('Invoice no', d.invoice_no) + kv('Portal order (SO)', d.portal_order_no) + kv('Invoice amount', d.inv_dl_amount) +
          kv('Downloaded at', d.inv_dl_at ? _poDtPlain(d.inv_dl_at) : '') + kv('Downloaded by', d.inv_dl_by ? _branchName(d.inv_dl_by) : '') + kv('Device', d.inv_dl_device) +
          kv('File', d.inv_dl_file) + kv('Check vs PO', d.inv_dl_check === 'verified' ? 'Verified (PO no. + item qty found on invoice)' : (d.inv_dl_check ? 'Not verified (PDF text unreadable)' : '')) +
          kv('Times downloaded', d.inv_dl_count) + kv('Delivered on', d.delivery_date) + '</div>' +
          (log ? '<div style="margin-top:8px;border-top:1px solid rgba(255,255,255,.08);padding-top:6px"><b style="font-size:11px">Activity</b>' + log + '</div>' : '') + '</td></tr>';
      }
    });
    box.innerHTML = h + '</tbody></table></div>';
  };
  window.rPoDeliveryToggle = function (id) { var t = document.getElementById(id); if (t) t.style.display = t.style.display === 'none' ? '' : 'none'; };

  // ── Email Status (PO Mailer Send All queue, sql/po_send_queue_v1.sql) ─────────
  var _poSendMeta = { overridden: false };
  function _poSendStatus(body) {
    body.innerHTML = _poLoading();
    Promise.all([
      RS.supa.from('po_send_batches').select('*, po_send_items(id,seq,po_label,supplier,status,attempts,last_error,sent_at,to_addr)').order('created_at', { ascending: false }).limit(80),
      RS.supa.from('po_send_settings').select('*').eq('id', 1).limit(1)
    ]).then(function (rs) {
      if (rs[0].error) return _poErr(body, rs[0].error);
      var batches = rs[0].data || [], st = (rs[1].data || [])[0] || { min_delay_s: 60, max_delay_s: 90, hourly_cap: 25, max_retries: 3, block_pause_min: 30, retention_days: 365 };
      var bad = function (i) { return ['failed', 'blocked', 'needs_attention'].indexOf(i.status) >= 0; };
      var statusBadge = function (b) {
        var it = b.po_send_items || [], sent = it.filter(function (i) { return i.status === 'sent'; }).length, total = it.length || b.total;
        if (b.status === 'verified') return _poBadge('r-badge-ok', sent + '/' + total + ' Sent · Verified');
        if (b.status === 'running') return _poBadge('r-badge-info', 'Sending ' + sent + '/' + total);
        if (b.status === 'paused') return _poBadge('r-badge-warn', 'Paused ' + sent + '/' + total);
        if (b.status === 'blocked') return _poBadge('r-badge-err', 'Blocked ' + sent + '/' + total);
        if (b.status === 'cancelled') return _poBadge('r-badge-muted', 'Cancelled ' + sent + '/' + total);
        return _poBadge('r-badge-err', sent + '/' + total + ' · Needs attention');
      };
      var needs = batches.filter(function (b) { return b.status !== 'cancelled' && (b.po_send_items || []).some(bad); }).length;
      var active = batches.filter(function (b) { return ['running', 'paused', 'blocked'].indexOf(b.status) >= 0; }).length;
      var rows = batches.map(function (b) {
        var it = (b.po_send_items || []).slice().sort(function (a, c) { return a.seq - c.seq; });
        var problems = it.filter(bad).map(function (i) { return esc(i.po_label || '') + ' — ' + esc(i.last_error || i.status); }).join('<br>');
        return '<tr><td>' + _poDt(b.created_at) + '</td><td>' + esc(b.hostname || '—') + '</td><td>' + esc(b.created_by || '—') + '</td><td>' + statusBadge(b) +
          (b.auto_resent ? ' <span class="r-muted-sm">' + b.auto_resent + ' auto re-sent</span>' : '') + '</td><td>' +
          (b.note ? '<div class="r-muted-sm">' + esc(b.note) + '</div>' : '') + (problems ? '<div style="color:#ff8a8a;font-size:11px">' + problems + '</div>' : '') + '</td></tr>';
      }).join('');
      var num = function (id, label, v, min, max) {
        return '<label class="r-muted-sm" style="display:flex;flex-direction:column;gap:3px">' + label + '<input id="' + id + '" type="number" min="' + min + '" max="' + max + '" value="' + v + '" style="width:110px" class="r-input"></label>';
      };
      body.innerHTML =
        '<div class="r-metric-row">' +
        metricCard('', active, 'Active Batches', 'fa-paper-plane', 'across all devices', null, null) +
        metricCard('', needs, 'Need Attention', 'fa-triangle-exclamation', 'failed or blocked emails', null, null) +
        metricCard('', batches.length, 'Batches Shown', 'fa-clock-rotate-left', 'history kept ' + st.retention_days + ' days', null, null) + '</div>' +
        '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-sliders"></i> Send settings (apply to every device)</h3></div>' +
        '<div style="display:flex;gap:14px;flex-wrap:wrap;align-items:flex-end;padding:6px 2px 10px">' +
        num('r-sd-min', 'Min pause between emails (s)', st.min_delay_s, 0, 3600) + num('r-sd-max', 'Max pause (s)', st.max_delay_s, 0, 3600) +
        num('r-sd-cap', 'Max emails per hour', st.hourly_cap, 1, 500) + num('r-sd-try', 'Auto-retry attempts', st.max_retries, 1, 10) +
        num('r-sd-blk', 'Wait after Gmail block (min)', st.block_pause_min, 1, 240) + num('r-sd-ret', 'Keep history (days)', st.retention_days, 30, 3650) +
        (_canWrite() ? '<button class="r-btn-sm" onclick="rPoSaveSendSettings()">Save</button>' : '') + '</div></div>' +
        '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-envelope-circle-check"></i> Send All batches</h3>' +
        '<button class="r-btn-sm" onclick="rPoTab(\'send\')"><i class="fa-solid fa-rotate"></i> Refresh</button></div>' +
        (rows ? '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>Started</th><th>Device</th><th>User</th><th>Status</th><th>Details</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
              : '<div class="r-empty">No Send All batch yet.</div>') + '</div>';
    }).catch(function (e) { _poErr(body, e); });
  }
  window.rPoSaveSendSettings = function () {
    var g = function (id) { return parseInt(($r(id) || {}).value, 10); };
    var v = { id: 1, min_delay_s: g('r-sd-min'), max_delay_s: g('r-sd-max'), hourly_cap: g('r-sd-cap'), max_retries: g('r-sd-try'), block_pause_min: g('r-sd-blk'), retention_days: g('r-sd-ret'), updated_at: new Date().toISOString() };
    for (var k in v) { if (typeof v[k] === 'number' && isNaN(v[k])) { rToast('Enter a number in every field', 'error'); return; } }
    if (v.max_delay_s < v.min_delay_s) { rToast('Max pause must be at least the min pause', 'error'); return; }
    RS.supa.from('po_send_settings').upsert(v).then(function (res) {
      if (res.error) return rToast('Error: ' + res.error.message, 'error');
      rToast('Send settings saved (devices pick them up within a minute)', 'success');
    });
  };

  // ── Gmail & 2FA ───────────────────────────────────────────
  var _poGOpen = {}, _poGGroups = {};
  function _poGmail(body) {
    body.innerHTML = '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-envelope-circle-check"></i> Gmail Connections &amp; 2FA</h3>' +
      '<div class="r-filter-bar"><button class="r-btn-sm" onclick="rPoTab(\'gmail\')"><i class="fa-solid fa-rotate"></i> Refresh</button></div></div>' +
      '<div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div><strong>Unlock</strong> clears an email-code lockout. <strong>Reset 2FA</strong> disables TOTP/email 2FA and deletes recovery codes so the purchaser can set it up again. <strong>Revoke</strong> removes the Gmail link; the purchaser must reconnect. Secrets and tokens are never shown here.</div></div>' +
      '<div id="po-g-tbl">' + _poLoading() + '</div></div>';
    RS.supa.rpc('po_admin_gmail_list', {}).then(function (res) {
      var box = $r('po-g-tbl'); if (!box) return;
      if (res.error) return _poErr(box, res.error);
      var rows = res.data || [];
      if (!rows.length) { box.innerHTML = '<div class="r-empty">No Gmail connections</div>'; return; }
      var now = Date.now();
      var IDLE_MS = 7 * 86400000;
      var groups = {}, order = [];
      rows.forEach(function (g) {
        var k = String(g.gmail_email || '—').toLowerCase();
        if (!groups[k]) { groups[k] = []; order.push(k); }
        groups[k].push(g);
      });
      order.sort(function (a, b) {
        var la = Math.max.apply(null, groups[a].map(function (x) { return x.last_used_at ? new Date(x.last_used_at).getTime() : 0; }));
        var lb = Math.max.apply(null, groups[b].map(function (x) { return x.last_used_at ? new Date(x.last_used_at).getTime() : 0; }));
        return lb - la;
      });
      var cleanId = function (s) { return String(s || '').replace(/[^A-Za-z0-9_.\-]/g, ''); };
      var sw = function (on, title, click) {
        return '<button type="button" role="switch" aria-checked="' + (on ? 'true' : 'false') + '" title="' + title + '" onclick="' + click + '" style="' + _poSwitchStyle(on) + '"><span style="' + _poKnobStyle(on) + '"></span></button>';
      };
      var cnt = function (n, t) { return '<div class="r-muted-sm" style="margin-top:2px">' + n + '/' + t + '</div>'; };
      var tfOf = function (g, locked) {
        return (g.totp_enabled ? _poBadge('r-badge-ok', 'TOTP') + ' ' : '') + (g.email_enabled ? _poBadge('r-badge-ok', 'Email', g.fallback_email || '') + ' ' : '') +
          (!g.totp_enabled && !g.email_enabled ? _poBadge('r-badge-warn', 'OFF') : '') +
          (locked ? ' ' + _poBadge('r-badge-err', 'LOCKED', 'until ' + _poDtPlain(g.locked_until)) : '') +
          (g.failed_attempts ? ' <span style="font-size:10px;color:#f59e0b">' + g.failed_attempts + ' failed</span>' : '');
      };
      var deviceRow = function (g, nested) {
        var locked = g.locked_until && new Date(g.locked_until).getTime() > now;
        var m = cleanId(g.machine_id);
        var idle = !g.last_used_at || (now - new Date(g.last_used_at).getTime() > IDLE_MS);
        return '<tr' + (nested ? ' class="po-g-child" data-grp="' + esc(nested) + '" style="' + (_poGOpen[nested] ? '' : 'display:none;') + 'background:rgba(255,255,255,.025)"' : '') + '>' +
          '<td style="' + (nested ? 'padding-left:34px' : '') + '">' + esc(_canonHost(g.machine_id || '') || g.machine_id) + (idle ? ' ' + _poBadge('r-badge-warn', 'idle', 'Not used for 7+ days') : '') + '</td>' +
          '<td>' + (nested ? '<span class="r-muted-sm">same Gmail</span>' : esc(g.gmail_email || '—')) + '</td><td>' + esc(_branchName(g.purchaser_name)) + '</td><td>' + esc(g.role || '—') + '</td>' +
          '<td>' + tfOf(g, locked) + '</td><td>' + _poDt(g.connected_at) + '</td><td>' + _poDt(g.last_used_at) + '</td>' +
          '<td>' + sw(g.can_draft !== false, 'Draft', "rPoGmailDraft('" + m + "',this)") + '</td>' +
          '<td>' + sw(!!g.can_send, 'Direct send', "rPoGmailSend('" + m + "',this)") + '</td>' +
          '<td style="white-space:nowrap">' +
          (locked || g.failed_attempts ? '<button class="r-btn-sm" onclick="rPoGmailAct(\'unlock\',\'' + m + '\')">Unlock</button> ' : '') +
          ((g.totp_enabled || g.email_enabled) ? '<button class="r-btn-sm" onclick="rPoGmailAct(\'reset\',\'' + m + '\')">Reset 2FA</button> ' : '') +
          '<button class="r-btn-sm" style="color:#f87171" onclick="rPoGmailAct(\'revoke\',\'' + m + '\')">Revoke</button></td></tr>';
      };
      var h = '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>Machine</th><th>Gmail</th><th>Purchaser</th><th>Role</th><th>2FA</th><th>Connected</th><th>Last used</th><th title="Show the Draft all button in PO Mailer for this Gmail connection">Draft</th><th title="Show the Send All button and Send tab in PO Mailer for this Gmail connection">Direct send</th><th></th></tr></thead><tbody>';
      _poGGroups = {};
      order.forEach(function (k, gi) {
        var list = groups[k];
        if (list.length === 1) { h += deviceRow(list[0], null); return; }
        var gid = 'g' + gi;
        _poGGroups[gid] = list.map(function (x) { return cleanId(x.machine_id); });
        var open = !!_poGOpen[gid];
        var last = Math.max.apply(null, list.map(function (x) { return x.last_used_at ? new Date(x.last_used_at).getTime() : 0; }));
        var idleN = list.filter(function (x) { return !x.last_used_at || (now - new Date(x.last_used_at).getTime() > IDLE_MS); }).length;
        var lastConn = Math.max.apply(null, list.map(function (x) { return x.connected_at ? new Date(x.connected_at).getTime() : 0; }));
        var nDraft = list.filter(function (x) { return x.can_draft !== false; }).length;
        var nSend = list.filter(function (x) { return !!x.can_send; }).length;
        var purch = {}; list.forEach(function (x) { var pk = String(x.purchaser_name || '').trim().toLowerCase(); if (!purch[pk]) purch[pk] = x.purchaser_name; });
        var pn = Object.keys(purch);
        var anyTf = list.some(function (x) { return x.totp_enabled; }), anyEm = list.some(function (x) { return x.email_enabled; });
        var anyLock = list.some(function (x) { return x.locked_until && new Date(x.locked_until).getTime() > now; });
        var tf = (anyTf ? _poBadge('r-badge-ok', 'TOTP') + ' ' : '') + (anyEm ? _poBadge('r-badge-ok', 'Email') + ' ' : '') + (!anyTf && !anyEm ? _poBadge('r-badge-warn', 'OFF') : '') + (anyLock ? ' ' + _poBadge('r-badge-err', 'LOCKED') : '');
        h += '<tr class="po-g-head" style="cursor:pointer;background:rgba(255,255,255,.05)" onclick="rPoGmailToggleGroup(\'' + gid + '\')">' +
          '<td><i class="fa-solid fa-chevron-' + (open ? 'down' : 'right') + '" id="po-gch-' + gid + '" style="width:12px"></i> ' + list.length + ' devices ' + _poBadge('r-badge-info', String(list.length)) + (idleN ? ' ' + _poBadge('r-badge-warn', idleN + ' idle') : '') + '</td>' +
          '<td>' + esc(list[0].gmail_email || '—') + '</td><td>' + (pn.length > 1 ? _poBadge('r-badge-warn', 'Mixed', pn.map(function (p) { return _branchName(purch[p]); }).join(', ')) : esc(_branchName(purch[pn[0]]))) + '</td><td>' + (function () { var r = {}; list.forEach(function (x) { r[x.role || '—'] = 1; }); return esc(Object.keys(r).join(', ')); })() + '</td>' +
          '<td>' + tf + '</td><td>' + (lastConn ? _poDt(new Date(lastConn).toISOString()) : '—') + '</td><td>' + (last ? _poDt(new Date(last).toISOString()) : '—') + '</td>' +
          '<td onclick="event.stopPropagation()">' + sw(nDraft === list.length, 'Draft (all devices)', "rPoGmailGroupSet('draft','" + gid + "',this)") + cnt(nDraft, list.length) + '</td>' +
          '<td onclick="event.stopPropagation()">' + sw(nSend === list.length, 'Direct send (all devices)', "rPoGmailGroupSet('send','" + gid + "',this)") + cnt(nSend, list.length) + '</td>' +
          '<td style="white-space:nowrap" onclick="event.stopPropagation()"><button class="r-btn-sm" style="color:#f87171" onclick="rPoGmailGroupRevoke(\'' + gid + '\')">Revoke all</button></td></tr>';
        list.slice().sort(function (a, b) { return (b.last_used_at ? new Date(b.last_used_at).getTime() : 0) - (a.last_used_at ? new Date(a.last_used_at).getTime() : 0); })
          .forEach(function (g) { h += deviceRow(g, gid); });
      });
      box.innerHTML = h + '</tbody></table></div>';
    }).catch(function (e) { _poErr($r('po-g-tbl'), e); });
  }

  window.rPoGmailToggleGroup = function (gid) {
    _poGOpen[gid] = !_poGOpen[gid];
    var open = _poGOpen[gid];
    document.querySelectorAll('tr.po-g-child[data-grp="' + gid + '"]').forEach(function (tr) { tr.style.display = open ? '' : 'none'; });
    var ch = $r('po-gch-' + gid); if (ch) ch.className = 'fa-solid fa-chevron-' + (open ? 'down' : 'right');
  };
  window.rPoGmailGroupSet = function (kind, gid, el) {
    var ms = _poGGroups[gid] || []; if (!ms.length) return;
    var on = el.getAttribute('aria-checked') !== 'true';
    var rpc = kind === 'send' ? 'po_admin_gmail_set_send' : 'po_admin_gmail_set_draft';
    var key = kind === 'send' ? 'p_can_send' : 'p_can_draft';
    el.disabled = true;
    Promise.all(ms.map(function (m) { var a = { p_machine_id: m }; a[key] = on; return RS.supa.rpc(rpc, a); })).then(function (rs) {
      var bad = rs.filter(function (r) { return r.error; });
      if (bad.length) rToast('Failed on ' + bad.length + ' device(s): ' + bad[0].error.message, 'error');
      else rToast((kind === 'send' ? 'Direct send ' : 'Draft ') + (on ? 'enabled' : 'disabled') + ' for ' + ms.length + ' devices', 'success');
      _poGmail($r('r-po-body'));
    });
  };
  window.rPoGmailGroupRevoke = async function (gid) {
    var ms = _poGGroups[gid] || []; if (!ms.length) return;
    if (!await rConfirm('REVOKE the Gmail connection on ALL ' + ms.length + ' devices?\n\n' + ms.join('\n') + '\n\nEach purchaser must reconnect Gmail.')) return;
    Promise.all(ms.map(function (m) { return RS.supa.rpc('po_admin_gmail_revoke', { p_machine_id: m }); })).then(function (rs) {
      var bad = rs.filter(function (r) { return r.error; });
      if (bad.length) rToast('Failed on ' + bad.length + ' device(s): ' + bad[0].error.message, 'error');
      else rToast('Revoked ' + ms.length + ' devices', 'success');
      _poGmail($r('r-po-body'));
    });
  };

  function _poSwitchStyle(on) {
    return 'position:relative;width:42px;height:22px;border-radius:11px;border:1px solid ' + (on ? '#2fbf7a' : '#3a4558') +
      ';background:' + (on ? '#1f7a4d' : '#1b2433') + ';cursor:pointer;padding:0;transition:background .2s,border-color .2s;vertical-align:middle';
  }
  function _poKnobStyle(on) {
    return 'position:absolute;top:2px;left:' + (on ? '22px' : '2px') + ';width:16px;height:16px;border-radius:50%;background:' +
      (on ? '#fff' : '#8794a8') + ';transition:left .2s,background .2s';
  }
  window.rPoGmailSend = function (machine, el) {
    var on = el.getAttribute('aria-checked') !== 'true';
    el.disabled = true;
    RS.supa.rpc('po_admin_gmail_set_send', { p_machine_id: machine, p_can_send: on }).then(function (res) {
      el.disabled = false;
      if (res.error) { rToast('Failed: ' + res.error.message, 'error'); return; }
      el.setAttribute('aria-checked', on ? 'true' : 'false');
      el.style.cssText = _poSwitchStyle(on);
      if (el.firstChild) el.firstChild.style.cssText = _poKnobStyle(on);
      rToast('Direct send ' + (on ? 'enabled' : 'disabled') + ' for ' + machine, 'success');
    });
  };

  window.rPoGmailDraft = function (machine, el) {
    var on = el.getAttribute('aria-checked') !== 'true';
    el.disabled = true;
    RS.supa.rpc('po_admin_gmail_set_draft', { p_machine_id: machine, p_can_draft: on }).then(function (res) {
      el.disabled = false;
      if (res.error) { rToast('Failed: ' + res.error.message, 'error'); return; }
      el.setAttribute('aria-checked', on ? 'true' : 'false');
      el.style.cssText = _poSwitchStyle(on);
      if (el.firstChild) el.firstChild.style.cssText = _poKnobStyle(on);
      rToast('Draft ' + (on ? 'enabled' : 'disabled') + ' for ' + machine, 'success');
    });
  };

  window.rPoGmailAct = async function (act, machine) {
    var map = {
      unlock: ['po_admin_2fa_unlock', 'Clear the 2FA lockout for ' + machine + '?'],
      reset: ['po_admin_2fa_reset', 'RESET 2FA for ' + machine + '? TOTP/email 2FA and recovery codes will be deleted; the purchaser must set it up again.'],
      revoke: ['po_admin_gmail_revoke', 'REVOKE the Gmail connection for ' + machine + '? The purchaser must reconnect Gmail.']
    };
    var a = map[act]; if (!a || !await rConfirm(a[1])) return;
    RS.supa.rpc(a[0], { p_machine_id: machine }).then(function (res) {
      if (res.error) { rToast('Failed: ' + res.error.message, 'error'); return; }
      rToast('Done', 'success');
      _poGmail($r('r-po-body'));
    });
  };

  // ── Supplier portals panel (Overview): edit URL / ID / password + test connection ──
  var _ppRows = {};
  var _ppMachine = '';
  function _poPortalPanel() {
    return '<div class="r-panel" style="margin-bottom:14px"><div class="r-panel-hdr"><h3><i class="fa-solid fa-plug-circle-check"></i> Supplier Portals</h3>' +
      '<div class="r-filter-bar"><button class="r-btn-sm" onclick="rPoLoadPortalStatus()"><i class="fa-solid fa-rotate"></i> Refresh</button></div></div>' +
      '<div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div>Connection overview. Use the plug icon to test a login on the admin PC (app must be open). To add a portal or change URL / ID / password, go to Settings → Supplier Portals.</div></div>' +
      '<div id="po-portal-status" style="margin-top:10px">' + _poLoading() + '</div></div>';
  }

  var _PP_TITLES = {
    ezrx: ['Zuellig Pharma (EZ Rx)', 'TNB Tender'], ezrx_fv: ['Zuellig Pharma (EZ Rx)', 'Farmasi Veteran'],
    dksh: ['DKSH', 'TNB Tender (public tracking)'], dksh_fv: ['DKSH', 'Farmasi Veteran'],
    docushare: ['DocuShare', 'Document filing']
  };

  window.rPoLoadPortalStatus = function () {
    var box = $r('po-portal-status'); if (!box) return;
    Promise.all([RS.supa.rpc('supplier_portal_list', {}), RS.supa.rpc('po_admin_portal_status', {})]).then(function (rs) {
      if (!$r('po-portal-status')) return;
      if (rs[0].error) return _poErr(box, rs[0].error);
      var poll = {}; ((rs[1] && rs[1].data) || []).forEach(function (p) { poll[p.portal_key] = p; if (p.machine) _ppMachine = p.machine; });
      var rows = rs[0].data || [];
      if (!rows.length) { box.innerHTML = '<div class="r-empty" style="width:100%">No portals configured.</div>'; return; }
      var order = ['ezrx_fv', 'ezrx', 'dksh_fv', 'dksh', 'docushare'];
      rows.sort(function (a, b) { var x = order.indexOf(a.portal_key), y = order.indexOf(b.portal_key); return (x < 0 ? 99 : x) - (y < 0 ? 99 : y); });
      var canTest = RS.userRole === 'superadmin';
      var h = '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>Portal</th><th>URL</th><th>Last sync</th><th>Latency</th><th>Connection</th><th></th></tr></thead><tbody>';
      rows.forEach(function (p) {
        var k = esc(p.portal_key), t = _PP_TITLES[p.portal_key] || [p.label || p.portal_key, ''];
        var pl = poll[p.portal_key];
        var bad = (p.last_login_ok === false) || (pl && !pl.ok);
        var good = !bad && (p.last_login_ok === true || (pl && pl.ok));
        var badge = bad ? _poBadge('r-badge-err', 'FAILED') : (good ? _poBadge('r-badge-ok', 'OK') : _poBadge('r-badge-muted', 'NOT TESTED'));
        var when = pl ? pl.checked_at : p.last_login_at;
        var msg = (pl && !pl.ok && pl.error) ? pl.error : (p.last_login_ok === false ? p.last_login_msg : '');
        h += '<tr><td><strong>' + esc(t[0]) + '</strong>' + (t[1] ? '<div style="font-size:10px;color:#6B7A8F">' + esc(t[1]) + '</div>' : '') + '</td>' +
          '<td style="font-size:11px;word-break:break-all">' + esc(p.url || '—') + '</td>' +
          '<td style="white-space:nowrap">' + _poDt(when) + '</td>' +
          '<td style="white-space:nowrap">' + (p.latency_ms != null
              ? '<span style="color:' + (p.latency_ms < 800 ? '#2ee59d' : (p.latency_ms < 2500 ? '#f59e0b' : '#ff5c6c')) + '">' + p.latency_ms + ' ms</span>'
              : (p.latency_err ? '<span style="color:#ff5c6c" title="' + esc(p.latency_err) + '">unreachable</span>' : '<span style="color:#6B7A8F">—</span>')) +
            (p.latency_at ? '<div style="font-size:10px;color:#6B7A8F">' + _poDt(p.latency_at) + '</div>' : '') + '</td>' +
          '<td>' + badge + (msg ? '<div style="font-size:10px;color:#f87171;white-space:normal;max-width:260px">' + esc(msg) + '</div>' : '') + '<div id="pp-res-' + k + '" style="font-size:11px;white-space:normal;max-width:260px"></div></td>' +
          '<td>' + (canTest ? '<button class="r-ico-btn" id="pp-test-' + k + '" title="Test connection" onclick="rPpTest(\'' + k + '\')"><i class="fa-solid fa-plug-circle-bolt"></i></button>' : '') + '</td></tr>';
      });
      box.innerHTML = h + '</tbody></table></div>';
    }).catch(function (e) { _poErr($r('po-portal-status'), e); });
  };

  window.rPpTest = function (k) {
    if (RS.userRole !== 'superadmin') return;
    var btn = $r('pp-test-' + k), res = $r('pp-res-' + k);
    if (!_ppMachine) { rToast('No admin PC reported yet — open the desktop app on the admin PC first', 'error'); return; }
    var busy = function (m, c) { if (res) { res.style.color = c || '#6B7A8F'; res.textContent = m; } };
    if (btn) btn.disabled = true;
    Promise.resolve().then(function () {
      busy('Waiting for ' + (_canonHost(_ppMachine) || _ppMachine) + '…');
      return rInsertCmd({
        target_machine: _ppMachine, type: 'PORTAL_TEST', payload: { portal_key: k }, status: 'PENDING',
        created_at: new Date().toISOString(), created_by: RS.currentUser ? RS.currentUser.email : 'admin'
      }).select('id');
    }).then(function (r) {
      if (!r || r.error || !r.data || !r.data[0]) throw new Error((r && r.error && r.error.message) || 'could not send command');
      var id = r.data[0].id, n = 0;
      var iv = setInterval(function () {
        n++;
        if (n > 30) { clearInterval(iv); if (btn) btn.disabled = false; busy('Timeout — admin PC did not answer (is the app open?)', '#f59e0b'); return; }
        RS.supa.from('commands').select('status,result').eq('id', id).single().then(function (q) {
          if (!q.data || (q.data.status !== 'EXECUTED' && q.data.status !== 'COMPLETED' && q.data.status !== 'FAILED')) return;
          clearInterval(iv); if (btn) btn.disabled = false;
          var ok = q.data.status !== 'FAILED';
          busy(q.data.result || (ok ? 'OK' : 'Failed'), ok ? '#2ee59d' : '#ff5c6c'); if (res) res.insertAdjacentHTML('afterbegin', _ico(ok ? 'ui/check' : 'ui/cross') + ' ');
        });
      }, 2000);
    }).catch(function (e) { if (btn) btn.disabled = false; busy('Failed: ' + e.message, '#ff5c6c'); });
  };

  // ── Reference data tab ────────────────────────────────────
  var _poRefSec = 'branches';
  var _poBranchCache = [];
  var _poStaticCache = [];

  function _poRef(body) {
    var secs = [['branches', 'Branch Contacts'], ['loa', 'Tender LOA'], ['static', 'Static Attachments'], ['items', 'Item Lookup']];
    body.innerHTML =
      '<div class="r-filter-bar" style="margin-bottom:12px;gap:6px">' +
      secs.map(function (s) { return '<button class="r-btn-sm" id="po-ref-b-' + s[0] + '" onclick="rPoRefSec(\'' + s[0] + '\')">' + s[1] + '</button>'; }).join('') +
      '</div><div id="po-ref-body"></div>';
    window.rPoRefSec(_poRefSec);
  }

  window.rPoRefSec = function (sec) {
    _poRefSec = sec;
    ['branches', 'loa', 'static', 'items'].forEach(function (k) {
      var b = $r('po-ref-b-' + k); if (b) b.style.background = (k === sec) ? 'rgba(217,119,87,0.28)' : '';
    });
    var box = $r('po-ref-body'); if (!box) return;
    if (sec === 'branches') return _poRefBranches(box);
    if (sec === 'loa') return _poRefLoa(box);
    if (sec === 'static') return _poRefStatic(box);
    return _poRefItems(box);
  };

  // Branch contacts (editable) --------------------------------
  function _poRefBranches(box) {
    box.innerHTML = '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-address-book"></i> Branch Contacts</h3></div>' +
      '<div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div>Used when drafting emails and requesting DO. <strong>TNB PIC</strong> and <strong>Email To</strong> are the clinic recipients (several addresses: separate with comma). Supplier bill-to / ship-to codes are read-only here.</div></div>' +
      '<div id="po-br-tbl">' + _poLoading() + '</div></div>';
    RS.supa.rpc('po_admin_branch_list', {}).then(function (res) {
      var t = $r('po-br-tbl'); if (!t) return;
      if (res.error) return _poErr(t, res.error);
      _poBranchCache = res.data || [];
      var h = '<div class="r-table-wrap"><table class="r-table" style="table-layout:fixed;width:100%"><thead><tr><th style="width:6%">Group</th><th style="width:12%">Branch</th><th style="width:14%">Attention</th><th style="width:13%">Phone</th><th style="width:14%">TNB PIC</th><th style="width:19%">Email To</th><th style="width:17%">Supplier codes</th><th style="width:5%"></th></tr></thead><tbody>';
      _poBranchCache.forEach(function (b) {
        var isT = b.group_code === 'TNB';
        var sc = b.supplier_codes || {};
        var codes = Object.keys(sc).map(function (k) { return esc(k) + ': ' + esc((sc[k] || {}).bill_to || '—') + ' / ' + esc((sc[k] || {}).ship_to || '—'); }).join('<br>');
        var inp = function (f, v, w) { return '<input class="r-filter-input" id="po-br-' + f + '-' + b.id + '" value="' + esc(v || '') + '" style="width:100%;min-width:0;box-sizing:border-box">'; };
        var emptyWarn = isT && !b.email_to ? ' <i class="fa-solid fa-triangle-exclamation" style="color:#f59e0b" title="No recipient email set"></i>' : '';
        h += '<tr><td>' + _poBadge(isT ? 'r-badge-blue' : 'r-badge-info', b.group_code) + '</td><td>' + esc(b.branch_name) + emptyWarn + '</td>' +
          '<td>' + inp('att', b.attention_name, 130) + '</td><td>' + inp('ph', b.attention_phone, 140) + '</td>' +
          '<td>' + (isT ? inp('pic', b.tnb_pic, 130) : '<span style="color:#6B7A8F">—</span>') + '</td>' +
          '<td>' + (isT ? inp('em', b.email_to, 230) : '<span style="color:#6B7A8F">—</span>') + '</td>' +
          '<td style="font-size:10px;color:#6B7A8F;word-break:break-word">' + codes + '</td>' +
          '<td style="text-align:center"><button class="r-ico-btn" title="Save" style="color:#34d399" onclick="rPoBranchSave(' + b.id + ')"><i class="fa-solid fa-floppy-disk"></i></button></td></tr>';
      });
      t.innerHTML = h + '</tbody></table></div>';
    }).catch(function (e) { _poErr($r('po-br-tbl'), e); });
  }

  window.rPoBranchSave = function (id) {
    var v = function (f) { var e = $r('po-br-' + f + '-' + id); return e ? e.value : null; };
    var b = _poBranchCache.filter(function (x) { return x.id === id; })[0] || {};
    var isT = b.group_code === 'TNB';
    RS.supa.rpc('po_admin_branch_update', {
      p_id: id, p_attention_name: v('att'), p_attention_phone: v('ph'),
      p_tnb_pic: isT ? v('pic') : b.tnb_pic, p_email_to: isT ? v('em') : b.email_to
    }).then(function (res) {
      if (res.error) { rToast('Save failed: ' + res.error.message, 'error'); return; }
      rToast('Saved ' + (b.branch_name || ''), 'success');
      _poRefBranches($r('po-ref-body'));
    });
  };

  // Tender LOA -------------------------------------------------
  function _poRefLoa(box) {
    box.innerHTML = '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-file-contract"></i> Tender LOA Validity</h3></div>' +
      '<div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div>Read-only. To renew, upload the new LOA in the desktop app (PO Mailer); it sets valid-from / valid-to automatically.</div></div>' +
      '<div id="po-loa-tbl">' + _poLoading() + '</div></div>';
    RS.supa.rpc('po_admin_loa_list', {}).then(function (res) {
      var t = $r('po-loa-tbl'); if (!t) return;
      if (res.error) return _poErr(t, res.error);
      var rows = res.data || [];
      if (!rows.length) { t.innerHTML = '<div class="r-empty">No LOA registered</div>'; return; }
      var h = '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>Tender</th><th>Supplier</th><th>LOA Ref</th><th>LOA Date</th><th>Valid From</th><th>Valid To</th><th>Extension</th><th>Remaining</th><th>Active</th><th>File</th></tr></thead><tbody>';
      rows.forEach(function (l) {
        var d = l.days_left;
        var cls = d == null ? 'r-badge-muted' : (d < 0 ? 'r-badge-err' : (d <= 90 ? 'r-badge-warn' : 'r-badge-ok'));
        var txt = d == null ? '—' : (d < 0 ? 'Expired ' + (-d) + ' d ago' : d + ' days');
        h += '<tr><td>' + esc(l.display_name || l.tender_code || '—') + '</td><td>' + esc(l.supplier || '—') + '</td><td>' + esc(l.loa_ref || '—') + '</td>' +
          '<td>' + esc(l.loa_date || '—') + '</td><td>' + esc(l.valid_from || '—') + '</td><td>' + esc(l.valid_to || '—') + '</td>' +
          '<td>' + (l.extension_to ? esc(l.extension_to) : '—') + '</td><td>' + (l.active ? _poBadge(cls, txt) : '<span style="color:#6B7A8F">—</span>') + '</td>' +
          '<td>' + (l.active ? _poBadge('r-badge-ok', 'Active') : _poBadge('r-badge-muted', 'Superseded')) + '</td>' +
          '<td style="font-size:11px;color:#6B7A8F;max-width:240px;white-space:normal">' + esc(l.file_name || '') + '</td></tr>';
      });
      t.innerHTML = h + '</tbody></table></div>';
    }).catch(function (e) { _poErr($r('po-loa-tbl'), e); });
  }

  // Static attachments ----------------------------------------
  function _poRefStatic(box) {
    box.innerHTML = '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-paperclip"></i> Static Attachments</h3></div>' +
      '<div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div>Supporting documents (LOA etc.) auto-attached to drafts by group and match key. <strong>Item keyword</strong> limits an attachment to POs containing that item. <strong>Remove</strong> only detaches it from drafts; the stored file is kept. New files are added from the desktop app / script.</div></div>' +
      '<div id="po-st-tbl">' + _poLoading() + '</div></div>';
    RS.supa.rpc('po_admin_static_list', {}).then(function (res) {
      var t = $r('po-st-tbl'); if (!t) return;
      if (res.error) return _poErr(t, res.error);
      _poStaticCache = res.data || [];
      if (!_poStaticCache.length) { t.innerHTML = '<div class="r-empty">No static attachments</div>'; return; }
      var h = '<div class="r-table-wrap"><table class="r-table"><thead><tr><th>Group</th><th>Match key</th><th>File</th><th>Short label</th><th>Item keyword</th><th>Order</th><th>Uploaded</th><th></th></tr></thead><tbody>';
      _poStaticCache.forEach(function (a) {
        h += '<tr><td>' + esc(a.group_code || '—') + '</td><td>' + esc(a.match_key || '—') + '</td>' +
          '<td style="max-width:260px;white-space:normal;font-size:11px">' + esc(a.file_name) + '</td>' +
          '<td><input class="r-filter-input" id="po-st-l-' + a.id + '" value="' + esc(a.short_label || '') + '" style="width:130px"></td>' +
          '<td><input class="r-filter-input" id="po-st-k-' + a.id + '" value="' + esc(a.item_keyword || '') + '" style="width:130px"></td>' +
          '<td><input class="r-filter-input" id="po-st-o-' + a.id + '" type="number" value="' + (a.sort_order == null ? 0 : a.sort_order) + '" style="width:60px"></td>' +
          '<td style="font-size:11px">' + _poDt(a.uploaded_at) + '<div style="color:#6B7A8F">' + esc(_branchName(a.uploaded_by)) + '</div></td>' +
          '<td style="white-space:nowrap"><button class="r-btn-sm" onclick="rPoStaticSave(' + a.id + ')">Save</button> ' +
          '<button class="r-btn-sm" style="color:#f87171" onclick="rPoStaticDel(' + a.id + ')">Remove</button></td></tr>';
      });
      t.innerHTML = h + '</tbody></table></div>';
    }).catch(function (e) { _poErr($r('po-st-tbl'), e); });
  }

  window.rPoStaticSave = function (id) {
    var v = function (f) { var e = $r('po-st-' + f + '-' + id); return e ? e.value : null; };
    var o = parseInt(v('o'), 10);
    RS.supa.rpc('po_admin_static_update', { p_id: id, p_short_label: v('l'), p_item_keyword: v('k'), p_sort_order: isNaN(o) ? null : o })
      .then(function (res) {
        if (res.error) { rToast('Save failed: ' + res.error.message, 'error'); return; }
        rToast('Saved', 'success');
      });
  };

  window.rPoStaticDel = async function (id) {
    var a = _poStaticCache.filter(function (x) { return x.id === id; })[0] || {};
    if (!await rConfirm('Remove "' + (a.file_name || id) + '" from automatic attachments? Drafts will no longer include it.')) return;
    RS.supa.rpc('po_admin_static_delete', { p_id: id }).then(function (res) {
      if (res.error) { rToast('Remove failed: ' + res.error.message, 'error'); return; }
      rToast('Removed', 'success');
      _poRefStatic($r('po-ref-body'));
    });
  };

  // Item lookup (read-only) -----------------------------------
  function _poRefItems(box) {
    box.innerHTML = '<div class="r-panel" style="margin-bottom:16px"><div class="r-panel-hdr"><h3><i class="fa-solid fa-user-tag"></i> Zuellig Sales-Rep CC</h3></div>' +
      '<div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div>Current Zuellig sales rep CC. Saving replaces the old rep email on all Zuellig items that use it; other CCs stay as they are. Leave empty for no rep CC.</div></div>' +
      '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">' +
      '<input id="po-repcc-in" class="r-filter-input" placeholder="rep1@zuelligpharma.com, rep2@zuelligpharma.com" style="flex:1;min-width:320px">' +
      '<button class="r-btn-sm" onclick="rPoRepCcSave()">Save &amp; apply</button></div>' +
      '<div id="po-repcc-st" style="font-size:11px;color:#6B7A8F;margin-top:6px">Loading…</div></div>' +
      '<div class="r-panel" style="margin-bottom:16px"><div class="r-panel-hdr"><h3><i class="fa-solid fa-envelopes-bulk"></i> Bulk CC by Supplier / Brand</h3></div>' +
      '<div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div>Add or remove CC emails on many items at once. Pick at least one filter (Group / Supplier / Brand). Existing CCs not listed here stay as they are.</div></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">' +
      '<select id="po-bk-grp" class="r-filter-sel" style="min-width:120px;padding:6px 10px;font-size:12px"></select>' +
      '<select id="po-bk-sup" class="r-filter-sel" style="min-width:200px;padding:6px 10px;font-size:12px"></select>' +
      '<select id="po-bk-brd" class="r-filter-sel" style="min-width:200px;padding:6px 10px;font-size:12px"></select></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">' +
      '<input id="po-bk-add" class="r-filter-input" placeholder="Add CC: a@x.com, b@x.com" style="flex:1;min-width:260px">' +
      '<input id="po-bk-rm" class="r-filter-input" placeholder="Remove CC: old@x.com" style="flex:1;min-width:260px">' +
      '<button class="r-btn-sm" onclick="rPoBulkApply()">Apply</button></div></div>' +
      '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-pills"></i> Item Lookup</h3>' +
      '<div class="r-filter-bar"><input id="po-it-q" class="r-filter-input" placeholder="Search code / description / brand / supplier" style="width:300px" onkeydown="if(event.key===\'Enter\')rPoItemSearch()">' +
      '<button class="r-btn-sm" onclick="rPoItemSearch()">Search</button></div></div>' +
      '<div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div>Item → supplier / recipient mapping used to build draft emails (up to 500 rows per search). Use <strong>Edit</strong> to change Email To / CC of one item.</div></div>' +
      '<div id="po-it-tbl"></div></div>';
    window.rPoItemSearch();
    window.rPoRepCcLoad();
    window.rPoBulkInit();
  }

  var _poItemRows = {};
  function _poEmails(s) { return String(s || '').split(/[,;\s]+/).map(function (x) { return x.trim(); }).filter(Boolean); }
  function _poBadEmails(l) { return l.filter(function (x) { return !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x); }); }

  window.rPoBulkInit = function () {
    RS.supa.rpc('po_admin_item_lookup', { p_search: null, p_limit: 1000 }).then(function (res) {
      if (res.error || !$r('po-bk-grp')) return;
      var g = {}, s = {}, b = {};
      (res.data || []).forEach(function (i) { if (i.group_code) g[i.group_code] = 1; if (i.main_supplier) s[i.main_supplier] = 1; if (i.brand) b[i.brand] = 1; });
      function fill(id, label, o) {
        $r(id).innerHTML = '<option value="">' + label + '</option>' + Object.keys(o).sort().map(function (k) { return '<option value="' + esc(k) + '">' + esc(k) + '</option>'; }).join('');
      }
      fill('po-bk-grp', 'Group: any', g); fill('po-bk-sup', 'Supplier: any', s); fill('po-bk-brd', 'Brand: any', b);
    });
  };

  window.rPoBulkApply = function () {
    var grp = $r('po-bk-grp').value, sup = $r('po-bk-sup').value, brd = $r('po-bk-brd').value;
    var add = _poEmails($r('po-bk-add').value), rm = _poEmails($r('po-bk-rm').value);
    if (!grp && !sup && !brd) { rToast('Pick at least one filter', 'error'); return; }
    if (!add.length && !rm.length) { rToast('Enter emails to add and/or remove', 'error'); return; }
    var bad = _poBadEmails(add.concat(rm));
    if (bad.length) { rToast('Invalid email: ' + bad.join(', '), 'error'); return; }
    var args = { p_group: grp || null, p_supplier: sup || null, p_brand: brd || null, p_add: add, p_remove: rm };
    RS.supa.rpc('po_admin_item_bulk_cc', Object.assign({ p_dry_run: true }, args)).then(async function (r1) {
      if (r1.error) { rToast(r1.error.message, 'error'); return; }
      var msg = 'Matches ' + r1.data + ' item(s) [' + [grp, sup, brd].filter(Boolean).join(' / ') + ']\n' +
        (add.length ? '\nADD CC: ' + add.join(', ') : '') + (rm.length ? '\nREMOVE CC: ' + rm.join(', ') : '') + '\n\nApply?';
      if (!r1.data || !await rConfirm(msg)) return;
      RS.supa.rpc('po_admin_item_bulk_cc', Object.assign({ p_dry_run: false }, args)).then(function (r2) {
        if (r2.error) { rToast('Failed: ' + r2.error.message, 'error'); return; }
        rToast('Updated ' + r2.data + ' item(s)', 'success');
        $r('po-bk-add').value = ''; $r('po-bk-rm').value = '';
        window.rPoItemSearch();
      });
    });
  };

  var _poEd = {};   // id -> { to, cc[] } while a row is being edited
  function _poChip(e, id, idx) {
    return '<span class="r-mail">' + esc(e) + (id != null ? '<button type="button" class="r-mail-x" title="Remove" onclick="rPoChipDel(' + id + ',' + idx + ')">&times;</button>' : '') + '</span>';
  }
  function _poItemTr(i, editing) {
    var id = Number(i.id), h = '<tr id="po-it-r-' + id + '"><td>' + esc(i.group_code || '—') + '</td><td>' + esc(i.item_code || '—') + '</td>' +
      '<td style="max-width:300px;white-space:normal">' + esc(i.description || '') + (i.description2 ? '<div style="font-size:10px;color:#6B7A8F">' + esc(i.description2) + '</div>' : '') + '</td>' +
      '<td>' + esc(i.brand || '—') + '</td><td>' + esc(i.main_supplier || '—') + '</td>';
    if (editing) {
      var st = _poEd[id];
      h += '<td><input id="po-ed-to-' + id + '" class="r-filter-input" style="min-width:200px;width:100%" value="' + esc(st.to) + '" placeholder="email to"></td>' +
        '<td><div class="r-mails">' + st.cc.map(function (e, k) { return _poChip(e, id, k); }).join('') +
        '<input id="po-ed-add-' + id + '" class="r-mail-in" placeholder="add email" onkeydown="rPoChipKey(event,' + id + ')" onblur="rPoChipAdd(' + id + ')"></div></td>' +
        '<td style="white-space:nowrap"><button class="r-ico-btn" title="Save" style="color:#34d399" onmousedown="event.preventDefault()" onclick="rPoItemSave(' + id + ')"><i class="fa-solid fa-check"></i></button>' +
        '<button class="r-ico-btn" title="Cancel" onmousedown="event.preventDefault()" onclick="rPoItemCancel(' + id + ')"><i class="fa-solid fa-xmark"></i></button></td></tr>';
    } else {
      h += '<td style="font-size:11px">' + esc(i.email_to || '—') + '</td><td><div class="r-mails">' +
        _poEmails(i.email_cc).map(function (e) { return _poChip(e, null); }).join('') + '</div></td>' +
        '<td><button class="r-ico-btn" title="Edit" onclick="rPoItemEdit(' + id + ')"><i class="fa-solid fa-pen"></i></button></td></tr>';
    }
    return h;
  }
  function _poRowRedraw(id, editing) {
    var tr = $r('po-it-r-' + id); if (!tr) return;
    var t = document.createElement('tbody'); t.innerHTML = _poItemTr(_poItemRows[id], editing);
    tr.replaceWith(t.firstChild);
    if (editing) { var a = $r('po-ed-add-' + id); if (a) a.focus(); }
  }
  window.rPoItemEdit = function (id) {
    var i = _poItemRows[id]; if (!i) return;
    _poEd[id] = { to: i.email_to || '', cc: _poEmails(i.email_cc) };
    _poRowRedraw(id, true);
  };
  window.rPoItemCancel = function (id) { delete _poEd[id]; _poRowRedraw(id, false); };
  window.rPoChipDel = function (id, idx) {
    var st = _poEd[id]; if (!st) return;
    st.to = ($r('po-ed-to-' + id) || {}).value || st.to;
    st.cc.splice(idx, 1); _poRowRedraw(id, true);
  };
  window.rPoChipAdd = function (id) {
    var st = _poEd[id], inp = $r('po-ed-add-' + id); if (!st || !inp) return;
    var v = _poEmails(inp.value); if (!v.length) return;
    var bad = _poBadEmails(v);
    if (bad.length) { rToast('Invalid email: ' + bad.join(', '), 'error'); return; }
    st.to = ($r('po-ed-to-' + id) || {}).value || st.to;
    v.forEach(function (e) { if (st.cc.map(function (x) { return x.toLowerCase(); }).indexOf(e.toLowerCase()) < 0) st.cc.push(e); });
    _poRowRedraw(id, true);
  };
  window.rPoChipKey = function (ev, id) {
    if (ev.key === 'Enter' || ev.key === ',' || ev.key === ' ' || ev.key === ';') { ev.preventDefault(); window.rPoChipAdd(id); }
    else if (ev.key === 'Backspace' && !ev.target.value && _poEd[id] && _poEd[id].cc.length) { _poEd[id].cc.pop(); _poRowRedraw(id, true); }
  };
  window.rPoItemSave = function (id) {
    var st = _poEd[id]; if (!st) return;
    var inp = $r('po-ed-add-' + id);
    if (inp && inp.value.trim()) { var v = _poEmails(inp.value); if (_poBadEmails(v).length) { rToast('Invalid email: ' + _poBadEmails(v).join(', '), 'error'); return; } st.cc = st.cc.concat(v); }
    var to = (($r('po-ed-to-' + id) || {}).value || '').trim();
    if (to && _poBadEmails(_poEmails(to)).length) { rToast('Invalid Email To', 'error'); return; }
    RS.supa.rpc('po_admin_item_update', { p_id: id, p_email_to: to, p_email_cc: st.cc }).then(function (res) {
      if (res.error) { rToast('Save failed: ' + res.error.message, 'error'); return; }
      var r = _poItemRows[id]; r.email_to = to || null; r.email_cc = st.cc.join(', ');
      delete _poEd[id]; _poRowRedraw(id, false); rToast('Saved', 'success');
    });
  };

  window.rPoRepCcLoad = function () {
    RS.supa.rpc('po_admin_rep_cc_get').then(function (res) {
      var st = $r('po-repcc-st'), inp = $r('po-repcc-in'); if (!st) return;
      if (res.error) { st.textContent = 'Failed to load: ' + res.error.message; return; }
      var d = (res.data && res.data[0]) || { emails: [], item_count: 0 };
      if (inp) inp.value = (d.emails || []).join(', ');
      st.textContent = (d.emails && d.emails.length ? d.emails.length + ' email(s) active' : 'No rep CC set') +
        ' · applies to ' + d.item_count + ' item(s)' + (d.updated_at ? ' · last saved ' + new Date(d.updated_at).toLocaleString() : '');
    });
  };

  window.rPoRepCcSave = async function () {
    var inp = $r('po-repcc-in'); if (!inp) return;
    var list = inp.value.split(/[,;\s]+/).map(function (x) { return x.trim(); }).filter(Boolean);
    var bad = list.filter(function (x) { return !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x); });
    if (bad.length) { rToast('Invalid email: ' + bad.join(', '), 'error'); return; }
    if (!await rConfirm((list.length ? 'Set rep CC to:\n' + list.join('\n') : 'Clear rep CC (no rep CC)') + '\n\nApply to all marked items now?')) return;
    RS.supa.rpc('po_admin_rep_cc_set', { p_emails: list }).then(function (res) {
      if (res.error) { rToast('Save failed: ' + res.error.message, 'error'); return; }
      rToast('Applied to ' + res.data + ' item(s)', 'success');
      window.rPoRepCcLoad(); window.rPoItemSearch();
    });
  };

  window.rPoItemSearch = function () {
    var t = $r('po-it-tbl'); if (!t) return;
    t.innerHTML = _poLoading();
    var q = (($r('po-it-q') || {}).value || '').trim();
    RS.supa.rpc('po_admin_item_lookup', { p_search: q || null, p_limit: 500 }).then(function (res) {
      if (!$r('po-it-tbl')) return;
      if (res.error) return _poErr(t, res.error);
      var rows = res.data || [];
      if (!rows.length) { t.innerHTML = '<div class="r-empty">No items</div>'; return; }
      var h = '<div style="font-size:11px;color:#6B7A8F;margin-bottom:8px">' + rows.length + ' row(s)</div><div class="r-table-wrap"><table class="r-table"><thead><tr><th>Group</th><th>Code</th><th>Description</th><th>Brand</th><th>Main supplier</th><th>Email To</th><th>CC</th><th></th></tr></thead><tbody>';
      rows.forEach(function (i) { _poItemRows[i.id] = i; h += _poItemTr(i, false); });
      t.innerHTML = h + '</tbody></table></div>';
    }).catch(function (e) { _poErr($r('po-it-tbl'), e); });
  };

  // ── Email Templates (sql: po_email_templates_v1) ───────────
  // Editable subject/body for PO Mailer drafts. Desktop app reads these via
  // po_email_templates_get (cached ~10 min) and falls back to built-in text
  // if missing/invalid. UI: read-only view of the current template; Edit
  // unlocks the text; {placeholders} are locked chips that cannot be edited;
  // Preview appears only once something changed.
  var _poTplRows = {};
  var _poTplKey = 'generic_fv';
  var _poTplEdit = false;
  var _poTplOrig = { s: '', b: '' };
  var _poTplSample = {
    po_no: 'PO-111378', items: 'FORXIGA 10MG TAB', supplier: 'Zuellig Pharma', hospital: 'Farmasi Veteran',
    po_nos: 'PO-111378, PO-111402', count: '2', po_word: 'POs', recipient: 'Nik', department: 'Hospital Sample', address: 'Jalan 1, KL', phone: '03-1234 5678', pic: 'Puan Nik,', branch: 'Sri Petaling', lpo: '12345'
  };

  function _poTplBlockHtml(name) {
    var tbl = function (head, rows) {
      return '<table style="border-collapse:collapse;margin:4px 0"><tr>' + head.map(function (h) { return '<th style="border:1px solid #bbb;padding:2px 8px;background:#eee">' + h + '</th>'; }).join('') + '</tr>' +
        rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td style="border:1px solid #bbb;padding:2px 8px">' + c + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>';
    };
    if (name === 'po_header') return 'Sold to : 70012345, RASUMI MEDIPHARMA<br>Ship to : Farmasi Veteran (AC No: 70012345)<br>Ship To No : 70048530<br>Attn to : Nik 03-1234 5678';
    if (name === 'item_table') return tbl(['NO', 'ITEM', 'QTY'], [['1', 'FORXIGA 10MG TAB', '20']]);
    if (name === 'supporting_docs') return 'We have provided supporting document:<br>1) TNB LPO<br>2) Rasumi PO';
    if (name === 'tnb_trailing') return '<br>Please send DO only to TNB without any price revealed<br>Please send the original INVOICE copy to Rasumi Medipharma';
    if (name === 'items_block') return 'LENS A (RM10)<br>description line';
    if (name === 'patient_block') return 'Pt: Ali<br>Hospital Sample';
    if (name === 'order_list') return '1. PO 111378 – Order No.: #123456<br>2. PO 111402 – Order No.: #123789';
    if (name === 'do_sections') return 'Berikut adalah salinan Delivery Order (DO) bagi ubat-ubatan daripada Sanofi untuk rujukan pihak Puan.<br><br>' + tbl(['NO', 'DO NO. (RASUMI)', 'INVOICE NO. (SUPPLIER)', 'ITEM NAME'], [['1', 'DO1', 'INV1', 'ITEM X']]);
    if (name === 'do_table') return tbl(['NO', 'DO NO. (RASUMI)', 'INVOICE NO. (SUPPLIER)', 'ITEM NAME'], [['1', 'DO1', 'INV1', 'ITEM X']]);
    if (name === 'po_sections') return '===== PO 1 of 2 =====<br>PO No: PO-111378<br>Sold to : 70012345, RASUMI MEDIPHARMA<br>' + tbl(['NO', 'ITEM', 'QTY'], [['1', 'FORXIGA 10MG TAB', '20']]) + '<br>===== PO 2 of 2 =====<br>…';
    return null;
  }

  function _poTplValidate(t, text) {
    var allowed = (t.scalars || []).concat(t.blocks || []);
    var bad = [];
    (String(text).match(/\{[^{}]*\}/g) || []).forEach(function (m) {
      var n = m.slice(1, -1); if (allowed.indexOf(n) < 0 && bad.indexOf(m) < 0) bad.push(m);
    });
    return bad;
  }

  function _poTplRender(t, text) {
    var h = esc(text).replace(/\{([a-z_]+)\}/g, function (m, n) {
      var b = _poTplBlockHtml(n);
      if (b != null && (t.blocks || []).indexOf(n) >= 0) return b;
      if (_poTplSample[n] != null && (t.scalars || []).indexOf(n) >= 0) return esc(_poTplSample[n]);
      return '<span style="color:#dc2626">' + m + '</span>';
    });
    return h.replace(/\n/g, '<br>');
  }

  // text <-> contenteditable (placeholders become locked chips)
  function _poTplChip(n, isBlock) {
    return '<span class="po-tpl-chip" contenteditable="false" data-ph="' + esc(n) + '" style="display:inline-block;padding:0 7px;margin:0 1px;border-radius:5px;font-size:12px;cursor:default;user-select:none;' +
      (isBlock ? 'background:rgba(217,119,87,.18);color:#D97757;border:1px solid rgba(217,119,87,.45)' : 'background:rgba(255,255,255,.1);color:#cbd5e1;border:1px solid rgba(255,255,255,.25)') + '">{' + esc(n) + '}</span>';
  }
  function _poTplToHtml(t, text) {
    return esc(text).replace(/\{([a-z_]+)\}/g, function (m, n) {
      var isBlock = (t.blocks || []).indexOf(n) >= 0, ok = isBlock || (t.scalars || []).indexOf(n) >= 0;
      return ok ? _poTplChip(n, isBlock) : m;
    });
  }
  function _poTplFromEl(el) {
    var out = '';
    (function walk(n, first) {
      for (var c = n.firstChild, i = 0; c; c = c.nextSibling, i++) {
        if (c.nodeType === 3) out += c.nodeValue;
        else if (c.nodeType === 1) {
          if (c.getAttribute && c.getAttribute('data-ph')) out += '{' + c.getAttribute('data-ph') + '}';
          else if (c.tagName === 'BR') out += '\n';
          else { if (out && out.slice(-1) !== '\n' && (c.tagName === 'DIV' || c.tagName === 'P')) out += '\n'; walk(c); }
        }
      }
    })(el);
    return out.replace(/ /g, ' ');
  }
  function _poTplCur() { return { s: _poTplFromEl($r('po-tpl-subj')).replace(/\n/g, ' ').trim(), b: _poTplFromEl($r('po-tpl-body')).replace(/\s+$/, '') }; }

  function _poTemplates(body) {
    body.innerHTML = _poLoading();
    RS.supa.rpc('po_email_templates_get', {}).then(function (res) {
      if (res.error) return _poErr(body, res.error);
      _poTplRows = {}; (res.data || []).forEach(function (r) { _poTplRows[r.template_key] = r; });
      if (!_poTplRows[_poTplKey]) _poTplKey = Object.keys(_poTplRows)[0];
      var canWrite = RS.userRole === 'superadmin';
      var opts = Object.keys(_poTplRows).map(function (k) { return '<option value="' + esc(k) + '"' + (k === _poTplKey ? ' selected' : '') + '>' + esc(_poTplRows[k].label) + '</option>'; }).join('');
      var boxCss = 'width:100%;box-sizing:border-box;font-family:monospace;font-size:13px;white-space:pre-wrap;word-break:break-word;outline:none;border-radius:8px;padding:10px 12px;';
      body.innerHTML =
        '<div class="r-panel"><div class="r-panel-hdr"><h3><i class="fa-solid fa-envelope-open-text"></i> Email Templates</h3>' +
        '<div class="r-filter-bar"><select id="po-tpl-sel" class="r-filter-sel" onchange="rPoTplPick(this.value)">' + opts + '</select>' +
        (canWrite ? '<button id="po-tpl-editbtn" onclick="rPoTplEdit(true)" title="Edit template" aria-label="Edit template" style="flex:0 0 auto;background:none;border:none;color:var(--rc-cyan);cursor:pointer;padding:4px 8px;font-size:15px"><i class="fa-solid fa-pen"></i></button>' : '') + '</div></div>' +
        '<div class="r-info-box"><i class="fa-solid fa-info-circle"></i><div>Changes reach the desktop app within ~10 minutes (or next login). No rebuild needed. Placeholders in <span style="color:#D97757">{blue}</span> / grey boxes are filled in by the app and are locked; edit only the wording around them. Octopus, Req DO and DO→TNB (email and per-supplier paragraph) are included.</div></div>' +
        '<div id="po-tpl-meta" style="font-size:11px;color:#6B7A8F;margin:8px 0"></div>' +
        '<div id="po-tpl-subjlbl" style="font-size:11px;color:#6B7A8F;margin-bottom:3px">Subject</div>' +
        '<div id="po-tpl-subj" class="r-filter-input" style="' + boxCss + '" oninput="rPoTplChanged()" onkeydown="if(event.key===\'Enter\')event.preventDefault()"></div>' +
        '<div style="font-size:11px;color:#6B7A8F;margin:10px 0 3px">Body</div>' +
        '<div id="po-tpl-body" class="r-filter-input" style="' + boxCss + 'min-height:280px;line-height:1.6" oninput="rPoTplChanged()"></div>' +
        '<div id="po-tpl-chipbar" style="display:none;margin-top:8px"><div style="font-size:11px;color:#6B7A8F;margin-bottom:4px">Add a placeholder at the cursor</div><div id="po-tpl-chips"></div></div>' +
        '<div style="display:flex;gap:8px;align-items:center;justify-content:space-between;margin-top:12px;flex-wrap:wrap">' +
        '<div style="display:flex;gap:8px"><button class="r-btn-sm" onclick="rPoTplHistory()"><i class="fa-solid fa-clock-rotate-left"></i> Version history</button>' +
        '<button class="r-btn-sm" id="po-tpl-restore" style="display:none" onclick="rPoTplRestore()"><i class="fa-solid fa-rotate-left"></i> Restore default</button></div>' +
        '<div style="display:flex;gap:8px;align-items:center"><span id="po-tpl-status" style="font-size:12px"></span>' +
        '<button class="r-btn-sm" id="po-tpl-prevbtn" style="display:none" onclick="rPoTplPreview()"><i class="fa-solid fa-eye"></i> Preview</button>' +
        '<button class="r-btn-sm" id="po-tpl-cancel" style="display:none" onclick="rPoTplEdit(false)">Cancel</button>' +
        '<button class="r-btn-sm" id="po-tpl-save" style="display:none" onclick="rPoTplSave()">Save</button></div></div>' +
        '<div id="po-tpl-prev" style="display:none;background:#fff;color:#222;border-radius:8px;padding:12px;margin-top:12px;font:12px/1.6 Arial,sans-serif"></div>' +
        '<div id="po-tpl-hist"></div></div>';
      window.rPoTplPick(_poTplKey);
      _poRcpLoad(body);
    }).catch(function (e) { _poErr(body, e); });
  }

  // ── Default recipients (sql: po_default_recipients_v1) ─────
  function _poRcpLoad(body) {
    var box = document.createElement('div'); box.id = 'po-rcp-box'; body.appendChild(box);
    RS.supa.rpc('po_default_recipients_get', {}).then(function (res) {
      if (res.error) { box.innerHTML = ''; return; }
      var canWrite = RS.userRole === 'superadmin', h = '';
      (res.data || []).forEach(function (r) {
        var k = esc(r.key), ro = canWrite ? '' : ' disabled';
        var fcss = 'width:100%;box-sizing:border-box;font-family:monospace;font-size:13px;border-radius:8px;padding:8px 10px;';
        h += '<div class="r-panel" style="margin-top:14px"><div class="r-panel-hdr"><h3><i class="fa-solid fa-address-book"></i> Default recipients - ' + esc(r.label) + '</h3></div>' +
          '<div class="r-info-box"><i class="fa-solid fa-info-circle"></i><div>Used when a PO is a lens order with no supplier match. Changes reach the desktop app within ~10 minutes (or next login). Users can still edit To/Cc on each card before Draft or Send.</div></div>' +
          '<div style="font-size:11px;color:#6B7A8F;margin:10px 0 3px">To</div>' +
          '<input id="po-rcp-to-' + k + '" class="r-filter-input" style="' + fcss + '" value="' + esc(r.to_addr || '') + '"' + ro + '>' +
          '<div style="font-size:11px;color:#6B7A8F;margin:10px 0 3px">Cc (one address per line)</div>' +
          '<textarea id="po-rcp-cc-' + k + '" class="r-filter-input" rows="9" style="' + fcss + 'resize:vertical"' + ro + '>' + esc((r.cc_addrs || []).join('\n')) + '</textarea>' +
          '<div style="display:flex;gap:8px;align-items:center;justify-content:flex-end;margin-top:10px"><span id="po-rcp-st-' + k + '" style="font-size:12px"></span>' +
          (canWrite ? '<button class="r-btn-sm" onclick="rPoRcpSave(\'' + k + '\')">Save</button>' : '') + '</div>' +
          '<div style="font-size:11px;color:#6B7A8F;margin-top:6px">Last edit: ' + esc(r.updated_by || 'built-in default') + (r.updated_at ? ' · ' + esc(String(r.updated_at).replace('T', ' ').slice(0, 16)) : '') + '</div></div>';
      });
      box.innerHTML = h;
    }).catch(function () { box.innerHTML = ''; });
  }

  window.rPoRcpSave = function (k) {
    var to = ($r('po-rcp-to-' + k).value || '').trim();
    var cc = ($r('po-rcp-cc-' + k).value || '').split(/[\s,;]+/).map(function (x) { return x.trim(); }).filter(Boolean);
    var st = $r('po-rcp-st-' + k);
    if (!to) { st.style.color = '#f87171'; st.textContent = 'To is required'; return; }
    st.style.color = ''; st.textContent = 'Saving...';
    RS.supa.rpc('po_default_recipients_set', { p_key: k, p_to: to, p_cc: cc }).then(function (res) {
      if (res.error) { st.style.color = '#f87171'; st.textContent = res.error.message; return; }
      st.style.color = '#2fbf7a'; st.textContent = 'Saved';
      rToast('Default recipients saved', 'success');
    });
  };

  window.rPoTplPick = function (k) {
    var t = _poTplRows[k]; if (!t) return; _poTplKey = k;
    var sel = $r('po-tpl-sel'); if (sel) sel.value = k;
    $r('po-tpl-subj').innerHTML = _poTplToHtml(t, t.subject_tpl);
    $r('po-tpl-body').innerHTML = _poTplToHtml(t, t.body_tpl);
    var _su = t.uses_subject !== false;
    $r('po-tpl-subj').style.display = _su ? '' : 'none'; $r('po-tpl-subjlbl').style.display = _su ? '' : 'none';
    _poTplOrig = _poTplCur();
    $r('po-tpl-meta').textContent = 'Current template · version ' + t.version + (t.updated_by ? ' · edited by ' + t.updated_by : ' · built-in default') + (t.updated_at ? ' · ' + _poDtPlain(t.updated_at) : '');
    $r('po-tpl-chips').innerHTML =
      (t.scalars || []).map(function (n) { return '<span style="cursor:pointer" onclick="rPoTplInsert(\'' + n + '\')">' + _poTplChip(n, false).replace('contenteditable="false"', '').replace('cursor:default', 'cursor:pointer') + '</span>'; }).join(' ') + ' ' +
      (t.blocks || []).map(function (n) { return '<span style="cursor:pointer" onclick="rPoTplInsert(\'' + n + '\')">' + _poTplChip(n, true).replace('contenteditable="false"', '').replace('cursor:default', 'cursor:pointer') + '</span>'; }).join(' ');
    $r('po-tpl-hist').innerHTML = '';
    window.rPoTplEdit(false);
  };

  window.rPoTplEdit = function (on) {
    _poTplEdit = !!on;
    var t = _poTplRows[_poTplKey];
    if (!on && t) { $r('po-tpl-subj').innerHTML = _poTplToHtml(t, t.subject_tpl); $r('po-tpl-body').innerHTML = _poTplToHtml(t, t.body_tpl); _poTplOrig = _poTplCur(); }
    ['po-tpl-subj', 'po-tpl-body'].forEach(function (id) {
      var el = $r(id); el.setAttribute('contenteditable', on ? 'true' : 'false');
      el.style.opacity = on ? '1' : '.85'; el.style.cursor = on ? 'text' : 'default';
      el.style.borderColor = on ? '#D97757' : '';
    });
    var show = function (id, v) { var e = $r(id); if (e) e.style.display = v ? '' : 'none'; };
    show('po-tpl-editbtn', !on); show('po-tpl-cancel', on); show('po-tpl-chipbar', on); show('po-tpl-restore', on);
    show('po-tpl-save', false); show('po-tpl-prevbtn', false); show('po-tpl-prev', false);
    $r('po-tpl-status').textContent = '';
    if (on) $r('po-tpl-body').focus();
  };

  window.rPoTplInsert = function (n) {
    if (!_poTplEdit) return;
    var t = _poTplRows[_poTplKey], el = $r('po-tpl-body');
    var sel = window.getSelection(), inSubj = sel.rangeCount && $r('po-tpl-subj').contains(sel.anchorNode);
    el = inSubj ? $r('po-tpl-subj') : $r('po-tpl-body');
    if (!(sel.rangeCount && el.contains(sel.anchorNode))) { el.focus(); var r0 = document.createRange(); r0.selectNodeContents(el); r0.collapse(false); sel.removeAllRanges(); sel.addRange(r0); }
    var isBlock = (t.blocks || []).indexOf(n) >= 0;
    document.execCommand('insertHTML', false, _poTplChip(n, isBlock) + '&nbsp;');
    window.rPoTplChanged();
  };

  window.rPoTplChanged = function () {
    if (!_poTplEdit) return;
    var t = _poTplRows[_poTplKey]; if (!t) return;
    var c = _poTplCur();
    var dirty = c.s !== _poTplOrig.s || c.b !== _poTplOrig.b;
    var bad = _poTplValidate(t, c.s + '\n' + c.b);
    var st = $r('po-tpl-status');
    if (bad.length) { st.style.color = '#ef4444'; st.textContent = 'Unknown placeholder: ' + bad.join(', '); }
    else if (dirty) { st.style.color = '#f59e0b'; st.textContent = 'Unsaved changes'; }
    else st.textContent = '';
    $r('po-tpl-prevbtn').style.display = dirty ? '' : 'none';
    $r('po-tpl-save').style.display = dirty && !bad.length ? '' : 'none';
    if (!dirty) $r('po-tpl-prev').style.display = 'none';
    else if ($r('po-tpl-prev').style.display !== 'none') window.rPoTplPreview();
  };

  window.rPoTplPreview = function () {
    var t = _poTplRows[_poTplKey]; if (!t) return;
    var c = _poTplCur(), box = $r('po-tpl-prev');
    box.style.display = '';
    box.innerHTML = (t.uses_subject === false ? '' : '<div style="color:#666;margin-bottom:6px"><b>Subject:</b> ' + _poTplRender(t, c.s).replace(/<br>/g, ' ') + '</div>') + _poTplRender(t, c.b) +
      '<div style="margin-top:8px;color:#888;font-size:11px">Sample data. Real emails use the actual PO.</div>';
  };

  window.rPoTplSave = function () {
    var t = _poTplRows[_poTplKey]; if (!t) return;
    var c = _poTplCur();
    var bad = _poTplValidate(t, c.s + '\n' + c.b);
    if (bad.length) { rToast('Unknown placeholder: ' + bad.join(', '), 'error'); return; }
    if (!c.s || !c.b.trim()) { rToast('Subject and body are required', 'error'); return; }
    RS.supa.rpc('rpc_save_po_email_template', { p_key: _poTplKey, p_subject: c.s, p_body: c.b }).then(function (res) {
      if (res.error) { rToast(res.error.message, 'error'); return; }
      rToast('Template saved (v' + res.data + ')', 'success');
      window.rPoTab('tpl');
    });
  };

  window.rPoTplRestore = async function () {
    if (!await rConfirm('Restore the built-in default for this template? Current text stays in version history.')) return;
    RS.supa.rpc('rpc_restore_po_email_default', { p_key: _poTplKey }).then(function (res) {
      if (res.error) { rToast(res.error.message, 'error'); return; }
      rToast('Default restored (v' + res.data + ')', 'success');
      window.rPoTab('tpl');
    });
  };

  window.rPoTplHistory = function () {
    var box = $r('po-tpl-hist'); box.innerHTML = _poLoading();
    RS.supa.rpc('rpc_po_email_template_history', { p_key: _poTplKey }).then(function (res) {
      if (res.error) return _poErr(box, res.error);
      var rows = res.data || [];
      if (!rows.length) { box.innerHTML = '<div class="r-empty">No earlier versions</div>'; return; }
      window._poTplHist = rows;
      var canWrite = RS.userRole === 'superadmin';
      box.innerHTML = '<div class="r-table-wrap" style="margin-top:12px"><table class="r-table"><thead><tr><th>Version</th><th>Saved</th><th>By</th><th></th></tr></thead><tbody>' +
        rows.map(function (r, i) { return '<tr><td>v' + r.version + '</td><td>' + _poDt(r.saved_at) + '</td><td>' + esc(r.saved_by || '—') + '</td><td>' + (canWrite ? '<button class="r-btn-sm" onclick="rPoTplLoadHist(' + i + ')">Load into editor</button>' : '') + '</td></tr>'; }).join('') +
        '</tbody></table></div>';
    });
  };

  window.rPoTplLoadHist = function (i) {
    var r = (window._poTplHist || [])[i], t = _poTplRows[_poTplKey]; if (!r || !t) return;
    window.rPoTplEdit(true);
    $r('po-tpl-subj').innerHTML = _poTplToHtml(t, r.subject_tpl);
    $r('po-tpl-body').innerHTML = _poTplToHtml(t, r.body_tpl);
    window.rPoTplChanged();
    rToast('Loaded v' + r.version + ' into editor. Press Save to apply.', 'info');
  };

  // ── Activity (original panel) ─────────────────────────────
  function _poActivity(body) {
    body.innerHTML =
      '<div class="r-panel" style="margin-bottom:16px">' +
      '<div class="r-panel-hdr"><h3><i class="fa-solid fa-user-lock"></i> Access Control</h3></div>' +
      '<div class="r-info-box"><i class="fa-solid fa-circle-info"></i><div>Who can open PO Auto Email is managed the same way as every other app — go to <strong>Devices → App Users</strong> and check "PO Auto Email" for that login.</div></div>' +
      '</div>' +
      '<div class="r-panel" style="margin-bottom:16px">' +
      '<div class="r-panel-hdr"><h3><i class="fa-solid fa-chart-column"></i> POs Processed — Last 14 Days</h3></div>' +
      '<div style="position:relative;height:180px;"><canvas id="r-po-chart"></canvas></div>' +
      '</div>' +
      '<div class="r-panel">' +
      '<div class="r-panel-hdr"><h3><i class="fa-solid fa-envelope-circle-check"></i> Recent Activity</h3>' +
      '<div class="r-filter-bar"><button class="r-btn-sm" onclick="rLoadPoAutoEmailActivity()"><i class="fa-solid fa-rotate"></i> Refresh</button></div></div>' +
      '<div id="r-po-activity"><div class="r-loading"><span class="r-spin"></span> Loading…</div></div>' +
      '</div>';
    window.rLoadPoAutoEmailActivity();
  }

  // ── Supplier portal credentials (sql/supplier_portal_credentials_v1.sql) ──
  window.rLoadSupplierPortals = function () {
    var box = $r('r-supplier-portals');
    if (!box || !RS.supa) return;
    RS.supa.rpc('supplier_portal_list', {}).then(function (res) {
      if (res.error) { box.innerHTML = '<div class="r-empty">' + esc(res.error.message) + '</div>'; return; }
      var canWrite = RS.userRole === 'superadmin';
      // One card per supplier; each card holds one row per login. A row is either the
      // TNB Tender login or the Farmasi Veteran login (portal_key suffix _fv).
      var GROUPS = [
        { id: 'ezrx', title: 'Zuellig Pharma (EZ Rx)' },
        { id: 'dksh', title: 'DKSH' },
        { id: 'zuellig_mail', title: 'Zuellig invoice mailbox (company e-mail, read-only)' },
        { id: 'workspace_mail', title: 'account@rasumi.com.my invoice mailbox (Google Workspace, read-only)' },
        { id: 'docushare', title: 'DocuShare' }
      ];
      var rows = res.data || [];
      function rowHtml(p, showRole) {
        var k = esc(p.portal_key);
        if (p.portal_key === 'workspace_mail') return _wsMailRow(p, canWrite);
        var role = /_fv$/.test(p.portal_key) ? 'Farmasi Veteran (FV branches)' : 'TNB Tender';
        var st = p.last_login_at
          ? '<span style="color:' + (p.last_login_ok ? '#34d399' : '#f87171') + '">' + (p.last_login_ok ? 'Last login OK' : 'Last login FAILED') +
            '</span> <span style="color:#6B7A8F">' + esc(new Date(p.last_login_at).toLocaleString()) + ' — ' + esc(p.last_login_msg || '') + '</span>'
          : '<span style="color:#6B7A8F">Never logged in</span>';
        return '<div style="padding:10px 0;border-top:1px solid rgba(255,255,255,0.06)">' +
          (showRole ? '<div style="font-size:11px;letter-spacing:0.6px;text-transform:uppercase;color:#D97757;margin-bottom:6px"><i class="fa-solid fa-user-lock"></i> ' + role + ' login <span style="color:#6B7A8F;text-transform:none">— shows ' + (/_fv$/.test(p.portal_key) ? 'Farmasi Veteran branch orders' : 'TNB tender orders') + '</span></div>' : '') +
          '<div style="display:grid;grid-template-columns:2fr 1fr 1fr auto;gap:8px;align-items:center">' +
          '<input class="r-filter-input" id="sp-url-' + k + '" placeholder="Portal URL" value="' + esc(p.url || '') + '"' + (canWrite ? '' : ' disabled') + '>' +
          '<input class="r-filter-input" id="sp-user-' + k + '" placeholder="ID / username" autocomplete="off" value="' + esc(p.username || '') + '"' + (canWrite ? '' : ' disabled') + '>' +
          '<input class="r-filter-input" id="sp-pass-' + k + '" type="password" autocomplete="new-password" placeholder="' + (p.has_password ? '•••••••• (saved)' : 'Password') + '"' + (canWrite ? '' : ' disabled') + '>' +
          (canWrite ? '<button class="r-btn-sm" onclick="rSaveSupplierPortal(\'' + k + '\')">Save</button>' : '') +
          '</div><div style="margin-top:6px;font-size:12px">' + st + '</div></div>';
      }
      box.innerHTML = GROUPS.map(function (g) {
        var members = rows.filter(function (p) { return p.portal_key === g.id || p.portal_key === g.id + '_fv'; })
          .sort(function (a, b) { return /_fv$/.test(a.portal_key) - /_fv$/.test(b.portal_key); });
        if (!members.length) return '';
        var multi = members.length > 1;
        return '<div style="border:1px solid rgba(255,255,255,0.07);border-radius:8px;padding:12px 14px;margin-bottom:10px">' +
          '<div style="font-weight:600;margin-bottom:2px">' + esc(g.title) + '</div>' +
          members.map(function (p) { return rowHtml(p, multi); }).join('') + '</div>';
      }).join('') || '<div class="r-empty">No portals configured.</div>';
    });
  };

  // Invoice mailbox account@rasumi.com.my: "Sign in with Google" (Gmail read-only), token kept server-side
  // (edge function gmail-mailbox-oauth, sql/po_mailer/workspace_mail_oauth_v1.sql).
  function _wsMailRow(p, canWrite) {
    var st = p.last_login_at
      ? '<span style="color:' + (p.last_login_ok ? '#34d399' : '#f87171') + '">' + (p.last_login_ok ? 'Connected' : 'Not connected') +
        '</span> <span style="color:#6B7A8F">' + esc(new Date(p.last_login_at).toLocaleString()) + ' — ' + esc(p.last_login_msg || '') + '</span>'
      : '<span style="color:#fbbf24">Not connected</span>';
    return '<div style="padding:10px 0;border-top:1px solid rgba(255,255,255,0.06)">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">' +
      '<div><div style="font-weight:600">' + esc(p.username || 'account@rasumi.com.my') + '</div>' +
      '<div style="font-size:11px;color:#6B7A8F;margin-top:2px">Gmail read-only. Searched for supplier invoice PDFs by every Rasumi Apps PC.</div></div>' +
      (canWrite ? '<button class="r-btn-sm" id="ws-mail-btn" onclick="rWsMailSignIn()" style="display:inline-flex;align-items:center;gap:8px">' +
        '<svg width="14" height="14" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.3-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.2-.1-2.3-.4-3.5z"/></svg>' +
        (p.last_login_ok ? 'Reconnect' : 'Sign in with Google') + '</button>' : '') +
      '</div><div style="margin-top:6px;font-size:12px" id="ws-mail-st">' + st + '</div></div>';
  }
  window.rWsMailSignIn = function () {
    if (RS.userRole !== 'superadmin' || !RS.supa) return;
    var btn = document.getElementById('ws-mail-btn'), st = document.getElementById('ws-mail-st');
    var win = window.open('', 'rasumiWsMail', 'width=520,height=680');
    if (btn) btn.disabled = true;
    RS.supa.auth.getSession().then(function (r) {
      var tok = r && r.data && r.data.session ? r.data.session.access_token : '';
      return fetch(RASUMI_SUPABASE_URL + '/functions/v1/gmail-mailbox-oauth?action=start', {
        method: 'POST', headers: { 'Content-Type': 'application/json', apikey: RASUMI_SUPABASE_ANON_KEY, Authorization: 'Bearer ' + tok },
        body: JSON.stringify({ return_to: location.origin + location.pathname })
      }).then(function (x) { return x.json(); });
    }).then(function (d) {
      if (!d || !d.url) throw new Error((d && d.error) || 'Could not start the Google sign-in.');
      if (win) win.location = d.url; else window.location = d.url;
      if (st) st.innerHTML = '<span style="color:#9ca3af">Sign in as account@rasumi.com.my in the Google window…</span>';
    }).catch(function (e) {
      if (win) win.close();
      rToast(e.message || String(e), 'error');
    }).then(function () { if (btn) btn.disabled = false; });
  };
  // The Google sign-in popup comes back to this page with ?wsmail=ok|fail: hand the result to the opener and close.
  (function () {
    try {
      var q = new URLSearchParams(location.search);
      if (!q.get('wsmail')) return;
      var ok = q.get('wsmail') === 'ok', msg = q.get('wsmsg') || '';
      if (window.opener) {
        window.opener.postMessage({ rasumiMailbox: ok, msg: msg }, location.origin);
        document.documentElement.innerHTML = '<body style="background:#0f1115;color:#fff;font-family:Segoe UI,Arial;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="text-align:center"><h2>' + (ok ? 'Invoice mailbox connected' : 'Not connected') + '</h2><p style="color:#9ca3af">' + msg.replace(/[<>&]/g, '') + '</p></div></body>';
        setTimeout(function () { window.close(); }, ok ? 1500 : 6000);
      } else {
        history.replaceState(null, '', location.pathname);
      }
    } catch (e) { }
  })();
  window.addEventListener('message', function (ev) {
    if (!ev || !ev.data || typeof ev.data.rasumiMailbox === 'undefined') return;
    rToast(ev.data.msg || (ev.data.rasumiMailbox ? 'Invoice mailbox connected' : 'Not connected'), ev.data.rasumiMailbox ? 'success' : 'error');
    if (window.rLoadSupplierPortals) window.rLoadSupplierPortals();
  });

  window.rSaveSupplierPortal = function (key) {
    if (RS.userRole !== 'superadmin') return;
    var g = function (id) { var e = document.getElementById(id); return e ? e.value : ''; };
    var pass = g('sp-pass-' + key);
    RS.supa.rpc('supplier_portal_set', {
      p_portal_key: key, p_url: g('sp-url-' + key), p_username: g('sp-user-' + key), p_password: pass || null
    }).then(function (res) {
      if (res.error) { rToast('Save failed: ' + res.error.message, 'error'); return; }
      rToast('Saved ' + key + (pass ? ' (password updated)' : ''), 'success');
      var e = document.getElementById('sp-pass-' + key); if (e) e.value = '';
      window.rLoadSupplierPortals();
    });
  };

  window.rLoadPoAutoEmailActivity = function () {
    if (!RS.supa) return;
    var since = new Date(); since.setDate(since.getDate() - 14); since.setHours(0, 0, 0, 0);
    // PO no -> order (type + branch) so the Branch column can be resolved for older log rows too.
    var ordP = RS.supa.rpc('po_admin_orders', { p_search: null, p_type: null, p_limit: 1000 })
      .then(function (r) {
        var m = {};
        // A PO can have several order rows (e.g. an old mis-parsed one) — prefer the one with a valid branch.
        var good = function (o) { return o.order_type === 'TENDER' || /^(FVKL|FVT|FVL|FVG)$/i.test(String(o.branch_name || '')); };
        ((r && r.data) || []).forEach(function (o) {
          if (!o.po_no) return;
          var k = String(o.po_no).toUpperCase();
          if (!m[k] || (good(o) && !good(m[k]))) m[k] = o;
        });
        return m;
      }).catch(function () { return {}; });
    var logP = RS.supa.from('logs').select('id,machine,branch_id,status,timestamp,job_info,error_msg')
      .eq('app_name', 'PO Auto Email').gte('timestamp', since.toISOString())
      .order('timestamp', { ascending: false }).limit(500);
    Promise.all([logP, ordP])
      .then(function (arr) {
        var rows = (arr[0] && arr[0].data) || [];
        _poOrdMap = arr[1] || {};
        _renderPoChart(rows);
        _renderPoActivityTable(rows);
      })
      .catch(function (e) {
        var box = $r('r-po-activity');
        if (box) box.innerHTML = '<div class="r-empty">Failed to load: ' + esc(e.message) + '</div>';
      });
  };

  function _renderPoChart(rows) {
    var canvas = $r('r-po-chart');
    if (!canvas || typeof Chart === 'undefined') return;
    // Bucket per-PO 'extract' rows (one per PDF, not the batch-summary row) by day
    var days = [];
    for (var i = 13; i >= 0; i--) {
      var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i);
      days.push(d.toISOString().substring(0, 10));
    }
    var counts = {}; days.forEach(function (d) { counts[d] = 0; });
    rows.forEach(function (l) {
      var ji = l.job_info;
      if (!ji || ji.action !== 'extract') return;
      var day = (l.timestamp || '').substring(0, 10);
      if (counts.hasOwnProperty(day)) counts[day]++;
    });
    var labels = days.map(function (d) { return d.substring(5); }); // MM-DD
    var data = days.map(function (d) { return counts[d]; });

    if (RS._charts && RS._charts.poVolume) { RS._charts.poVolume.destroy(); }
    if (!RS._charts) RS._charts = {};
    RS._charts.poVolume = new Chart(canvas, {
      type: 'bar',
      data: { labels: labels, datasets: [{ data: data, backgroundColor: 'rgba(217,119,87,0.55)', borderRadius: 3, maxBarThickness: 22 }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { backgroundColor: 'rgba(10,14,26,0.9)', titleColor: '#aaa', bodyColor: '#D97757' } },
        scales: {
          x: { grid: { color: 'rgba(255,255,255,0.04)' }, ticks: { color: '#6B7A8F', font: { size: 9 } } },
          y: { grid: { color: 'rgba(255,255,255,0.04)' }, ticks: { color: '#6B7A8F', font: { size: 9 }, precision: 0 }, beginAtZero: true }
        }
      }
    });
  }

  var _PO_ACTION_LABEL = {
    extract: 'Extracted', extract_batch: 'Batch Summary', draft: 'Draft Created',
    gmail_connect: 'Gmail Connect', gmail_disconnect: 'Gmail Disconnect'
  };
  var _PO_ACTION_BADGE = {
    extract: 'r-badge-info', extract_batch: 'r-badge-muted', draft: 'r-badge-ok',
    gmail_connect: 'r-badge-blue', gmail_disconnect: 'r-badge-warn'
  };

  var _poOrdMap = {};

  // Branch label for a PO log row: TNB for tender POs, FVKL / FVT / FVL / FVG for Farmasi Veteran branches.
  function _poBranchOf(l) {
    var ji = l.job_info || {};
    if (ji.branch_code) return ji.branch_code;
    var o = ji.po_no ? _poOrdMap[String(ji.po_no).toUpperCase()] : null;
    if (o) {
      if (o.order_type === 'TENDER') return 'TNB';
      var b = String(o.branch_name || '').toUpperCase();
      if (/^(FVKL|FVT|FVL|FVG)$/.test(b)) return b;
    }
    var t = (String(ji.hospital_name || '') + ' ' + String(ji.main_supplier || '')).toUpperCase();
    if (/\bTNB\b|TENAGA/.test(t)) return 'TNB';
    if (/HATT|MIZAN|KUALA LUMPUR/.test(t)) return 'FVKL';
    if (/TERENDAK/.test(t)) return 'FVT';
    if (/LUMUT/.test(t)) return 'FVL';
    if (/GEMAS/.test(t)) return 'FVG';
    return '—';
  }

  function _renderPoActivityTable(rows) {
    var box = $r('r-po-activity');
    if (!box) return;
    // Show per-PO detail rows (extract / draft) — skip the batch-summary
    // and connect/disconnect rows here since they carry no PO No/Patient;
    // those are still visible in full via Log Explorer's app filter.
    var detailRows = rows.filter(function (l) { return l.job_info && (l.job_info.action === 'extract' || l.job_info.action === 'draft'); });
    if (!detailRows.length) { box.innerHTML = '<div class="r-empty">No PO activity in the last 14 days</div>'; return; }

    // Group repeated processing of the same PO + action; newest entry is the group header.
    var groups = [], gmap = {};
    detailRows.forEach(function (l) {
      var ji = l.job_info || {};
      var key = ji.po_no ? (String(ji.po_no).toUpperCase() + '|' + ji.action) : ('_' + (l.id || Math.random()));
      if (!gmap[key]) { gmap[key] = { key: key, items: [] }; groups.push(gmap[key]); }
      gmap[key].items.push(l);
    });
    window._poActGroups = {};
    var html = '<table class="r-table"><thead><tr>' +
      '<th style="width:22px"></th><th>ID</th><th>Time</th><th>Action</th><th>PO No</th><th>Patient</th><th>Hospital</th><th>Branch</th><th>Machine</th><th>Status</th>' +
      '</tr></thead><tbody>';
    groups.forEach(function (g, gi) {
      var items = g.items;           // already newest-first
      var multi = items.length > 1;
      window._poActGroups[gi] = true;
      html += _poActRow(items[0], { multi: multi, gi: gi, n: items.length });
      if (multi) {
        html += '<tr class="po-act-sub po-act-sub-' + gi + '" style="display:none"><td colspan="10" style="padding:0 0 0 28px;background:rgba(255,255,255,.03)">' +
          '<div style="font-size:11px;color:#6B7A8F;padding:6px 0">Processed ' + items.length + '× — each attempt:</div>' +
          '<table class="r-table" style="margin:0"><thead><tr><th>Log ID</th><th>Time</th><th>Machine</th><th>User</th><th>Status</th><th>Error</th></tr></thead><tbody>' +
          items.map(function (l) {
            var ji = l.job_info || {};
            var st = (l.status || '').toUpperCase();
            var fail = /^(FAILED|ERROR)\b/.test(st) || !!ji.error_msg;
            return '<tr><td style="font-family:monospace;font-size:11px;cursor:copy" title="Click to copy full ID" onclick="navigator.clipboard&&navigator.clipboard.writeText(\'' + esc(l.id || '') + '\');rToast(\'Log ID copied\',\'success\')">' + esc(l.id || '—') + '</td>' +
              '<td>' + esc(_fmtDate(l.timestamp)) + ' ' + esc(_fmtTime(l.timestamp)) + '</td>' +
              '<td>' + esc(_canonHost(l.machine || '') || '—') + '</td>' +
              '<td>' + esc(_branchName(l.branch_id) || l.branch_id || '—') + '</td>' +
              '<td><span class="r-badge ' + (fail ? 'r-badge-err' : 'r-badge-ok') + '">' + (fail ? 'FAILED' : 'OK') + '</span></td>' +
              '<td style="color:#f87171;font-size:11px;white-space:normal">' + esc(l.error_msg || ji.error_msg || '') + '</td></tr>';
          }).join('') + '</tbody></table></td></tr>';
      }
    });
    html += '</tbody></table>';
    box.innerHTML = html;
  }

  window.rPoActToggle = function (gi) {
    var tr = document.querySelector('.po-act-sub-' + gi); if (!tr) return;
    var open = tr.style.display === 'none';
    tr.style.display = open ? '' : 'none';
    var ic = document.getElementById('po-act-ic-' + gi);
    if (ic) ic.className = 'fa-solid fa-chevron-' + (open ? 'down' : 'right');
  };

  function _poActRow(l, opt) {
    var html = '';
    [l].forEach(function (l) {
      var ji = l.job_info || {};
      var act = ji.action || '';
      var st = (l.status || '').toUpperCase();
      // status is free text ("Failed: Could not create the Gmail draft: ..."), so match by prefix, not equality
      var isFail = /^(FAILED|ERROR)\b/.test(st) || !!ji.error_msg;
      var okBadge = act === 'extract' ? (ji.extraction_ok ? 'r-badge-ok' : 'r-badge-warn') : (isFail ? 'r-badge-err' : 'r-badge-ok');
      var okText = act === 'extract' ? (ji.extraction_ok ? 'OK' : 'NEEDS REVIEW') : (isFail ? 'FAILED' : 'OK');
      var actLabel = (act === 'draft' && isFail) ? 'Draft Failed' : (_PO_ACTION_LABEL[act] || act);
      var actBadge = (act === 'draft' && isFail) ? 'r-badge-err' : (_PO_ACTION_BADGE[act] || 'r-badge-muted');
      var br = _poBranchOf(l);
      var brBadge = br === 'TNB' ? 'r-badge-blue' : (br === '—' ? 'r-badge-muted' : 'r-badge-info');
      var cntBadge = opt.multi ? ' <span class="r-badge r-badge-warn" title="Processed ' + opt.n + ' times — click row to expand">×' + opt.n + '</span>' : '';
      html += '<tr' + (opt.multi ? ' style="cursor:pointer" onclick="rPoActToggle(' + opt.gi + ')"' : '') + '>' +
        '<td>' + (opt.multi ? '<i id="po-act-ic-' + opt.gi + '" class="fa-solid fa-chevron-right" style="font-size:10px;color:#6B7A8F"></i>' : '') + '</td>' +
        '<td title="' + esc(l.id || '') + '" style="font-family:monospace;font-size:11px;color:#6B7A8F;cursor:copy" ' +
        'onclick="navigator.clipboard&&navigator.clipboard.writeText(\'' + esc(l.id || '') + '\');rToast(\'Log ID copied\',\'success\')">' +
        esc(String(l.id || '').substring(0, 8) || '—') + '</td>' +
        '<td>' + esc(_fmtDate(l.timestamp)) + ' ' + esc(_fmtTime(l.timestamp)) + '</td>' +
        '<td><span class="r-badge ' + actBadge + '">' + esc(actLabel) + '</span></td>' +
        '<td>' + esc(ji.po_no || '—') + cntBadge + '</td>' +
        '<td>' + esc(ji.patient || '—') + '</td>' +
        '<td>' + esc(ji.hospital_name || '—') + '</td>' +
        '<td><span class="r-badge ' + brBadge + '">' + esc(br) + '</span></td>' +
        '<td>' + esc(_canonHost(l.machine || '') || '—') + '</td>' +
        '<td><span class="r-badge ' + okBadge + '">' + okText + '</span></td>' +
        '</tr>';
    });
    return html;
  }

  // ── APP LOG VIEWS (shared renderer for FV Branch / Splitter / Studio / Quick / Scanify) ──
  function renderAppLogs(appName, label, icon) {
    var devOpts = Object.keys(RS.devices).map(function (h) {
      return '<option value="' + esc(h) + '">' + esc(h) + '</option>';
    }).join('');
    var view = $r('r-view-area');
    if (!view) return;
    var safeId = appName.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
    // Store appName supaya onclick guna safeId sahaja (elak double-quote dalam attribute)
    if (!window._appNameMap) window._appNameMap = {};
    window._appNameMap[safeId] = appName;
    view.innerHTML =
      '<div class="r-panel">' +
      '<div class="r-panel-hdr">' +
      '<h3><i class="fa-solid ' + esc(icon) + '"></i> ' + esc(label) + ' Logs</h3>' +
      '<div class="r-filter-bar">' +
      '<select class="r-filter-sel" id="al-dev-' + safeId + '"><option value="">All Machines</option>' + devOpts + '</select>' +
      '<select class="r-filter-sel" id="al-stat-' + safeId + '">' +
      '<option value="">All Status</option>' +
      '<option value="COMPLETED">Completed</option>' +
      '<option value="PARTIAL">Partial</option>' +
      '<option value="FAILED">Failed</option>' +
      '<option value="RUNNING">Running</option>' +
      '</select>' +
      '<button class="r-btn-sm" onclick="rLoadAppLogs(\'' + safeId + '\')">Search</button>' +
      '</div>' +
      '</div>' +
      '<div class="r-legend">' +
      '<span class="r-badge r-badge-ok">COMPLETED</span> Done &nbsp;' +
      '<span class="r-badge r-badge-err">FAILED / ERROR</span> Issue occurred &nbsp;' +
      '<span class="r-badge r-badge-warn">PROCESSING</span> In progress' +
      '</div>' +
      '<div id="al-results-' + safeId + '"><div class="r-empty">Select filter and click Search</div></div>' +
      '</div>';
    rLoadAppLogs(safeId);
  }

  window.rLoadAppLogs = function (safeId) {
    var appName = (window._appNameMap || {})[safeId] || safeId;
    var machine = ($r('al-dev-' + safeId) || {}).value || '';
    var statusFilter = ($r('al-stat-' + safeId) || {}).value || '';
    var box = $r('al-results-' + safeId);
    if (!box) return;
    if (!RS.supa) { box.innerHTML = '<div class="r-empty">Supabase not ready</div>'; return; }

    function _render(data, truncated) {
      var d = machine ? data.filter(function (l) { return l.machine === machine; }) : data;
      _processAndRenderLogs(d, box, statusFilter, 'global');
      if (truncated) _showTruncNotice(box);
    }

    var cached = (window._rsLogCache || {})[appName];
    if (cached) {
      _render(cached.data, cached.truncated);
      _fetchAndCacheAppLogs(appName, function (fresh, truncated) {
        if ($r('al-results-' + safeId) === box) _render(fresh, truncated);
      });
    } else {
      box.innerHTML = '<div class="r-loading"><span class="r-spin"></span> Querying…</div>';
      _fetchAndCacheAppLogs(appName, _render);
    }
  };

  // ── VIBES AGENT (Section 1: Upload Activity + Section 2: Error Monitor) ──
  function renderVibes() {
    var devOpts = Object.keys(RS.devices).map(function (h) { return '<option value="' + esc(h) + '">' + esc(h) + '</option>'; }).join('');
    var view = $r('r-view-area');
    if (!view) return;
    view.innerHTML =
      // ── SECTION 1: Upload Activity ───────────────────────────
      '<div class="r-panel" style="margin-bottom:16px">' +
      '<div class="r-panel-hdr">' +
      '<h3><i class="fa-solid fa-cloud-arrow-up"></i> Upload Activity</h3>' +
      '<div class="r-filter-bar">' +
      '<select class="r-filter-sel" id="r-vact-dev"><option value="">All Machines</option>' + devOpts + '</select>' +
      '<select class="r-filter-sel" id="r-vact-stat">' +
      '<option value="">All Status</option>' +
      '<option value="COMPLETED">Completed</option>' +
      '<option value="FAILED">Failed</option>' +
      '</select>' +
      '<button class="r-btn-sm" onclick="rLoadVibesActivity()">Search</button>' +
      '</div>' +
      '</div>' +
      '<div id="r-vact-results"><div class="r-loading"><span class="r-spin"></span> Loading…</div></div>' +
      '</div>' +
      // ── SECTION 2: Error Monitor ─────────────────────────────
      '<div class="r-panel">' +
      '<div class="r-panel-hdr">' +
      '<h3><i class="fa-solid fa-triangle-exclamation"></i> Error Monitor</h3>' +
      '<div class="r-filter-bar">' +
      '<select class="r-filter-sel" id="r-vib-dev"><option value="">All Machines</option>' + devOpts + '</select>' +
      '<select class="r-filter-sel" id="r-vib-res">' +
      '<option value="">All</option>' +
      '<option value="open">Open Only</option>' +
      '<option value="resolved">Resolved Only</option>' +
      '</select>' +
      '<button class="r-btn-sm" onclick="rLoadVibes()">Search</button>' +
      '</div>' +
      '</div>' +
      '<div class="r-legend">' +
      '<span class="r-badge r-badge-err">GUARD_EXHAUSTED</span> Batch aborted &nbsp;' +
      '<span class="r-badge r-badge-warn">UPLOAD_RETRY_EXHAUSTED</span> Max retries &nbsp;' +
      '<span class="r-badge r-badge-warn">BATCH_INCOMPLETE</span> Partial batch &nbsp;' +
      '<span class="r-badge r-badge-info">RECONCILIATION_INCOMPLETE</span> Recon failed' +
      '</div>' +
      '<div class="r-info-box">' +
      '<i class="fa-solid fa-circle-info"></i>' +
      '<div><strong>Root Cause (15+3 pattern):</strong> <code>batch_retry_guard</code> accumulates across rows. ' +
      'Hits 5 → batch aborts. Claim pre-inserted → not retried same session. Next run picks up remaining.</div>' +
      '</div>' +
      '<div id="r-vib-results"><div class="r-empty">Select filter and click Search</div></div>' +
      '</div>';

    // Auto-load both sections
    rLoadVibesActivity();
    rLoadVibes();
  }

  window.rLoadVibesActivity = function () {
    var machine = ($r('r-vact-dev') || {}).value || '';
    var statusFilter = ($r('r-vact-stat') || {}).value || '';
    var box = $r('r-vact-results');
    if (!box) return;
    if (!RS.supa) { box.innerHTML = '<div class="r-empty">Supabase not ready</div>'; return; }

    function _render(data, incompleteMap, truncated) {
      var d = machine ? data.filter(function (l) { return l.machine === machine; }) : data;
      // `data` here is already the last 5000 VIBES logs across ALL dates
      // (see _fetchAndCacheAppLogs) — no extra query needed to get a true
      // cross-day cumulative count per tuntutan_no, unlike Log Explorer
      // which fetches one calendar day at a time. Build it from the
      // UNFILTERED `data` (not `d`) so a claim's total isn't undercounted
      // when a machine filter is active.
      var cumulativeMap = _vibesTnoDailyBuckets(data);
      _processAndRenderLogs(d, box, statusFilter, 'global', incompleteMap, cumulativeMap);
      if (truncated) _showTruncNotice(box);
      // Constrain to ~10 rows with sticky header + scroll
      var tw = box.querySelector('.r-table-wrap');
      if (tw) {
        tw.style.maxHeight = '490px';
        tw.style.overflowY = 'auto';
        tw.querySelectorAll('thead th').forEach(function (th) {
          th.style.position = 'sticky';
          th.style.top = '0';
          th.style.zIndex = '2';
          th.style.background = '#080d18';
        });
      }
    }

    var cached = (window._rsLogCache || {})['VIBES'];
    var cachedMap = window._rsVibesClaimTotalsMap;
    if (cached && cachedMap) {
      _render(cached.data, cachedMap, cached.truncated);
      _fetchAndCacheAppLogs('VIBES', function (fresh, truncated) {
        _fetchVibesClaimTotalsMap(function (freshMap) {
          window._rsVibesClaimTotalsMap = freshMap;
          if ($r('r-vact-results') === box) _render(fresh, freshMap, truncated);
        });
      });
    } else {
      box.innerHTML = '<div class="r-loading"><span class="r-spin"></span> Querying…</div>';
      _fetchAndCacheAppLogs('VIBES', function (fresh, truncated) {
        _fetchVibesClaimTotalsMap(function (freshMap) {
          window._rsVibesClaimTotalsMap = freshMap;
          _render(fresh, freshMap, truncated);
        });
      });
    }
  };

  window.rLoadVibes = function () {
    var hostname = ($r('r-vib-dev') || {}).value || '';
    var resolved = ($r('r-vib-res') || {}).value || '';
    var box = $r('r-vib-results');
    if (!box) return;
    // Preserve whatever accordion panels are currently expanded (and scroll
    // position) across this load — matters most for the 60s auto-refresh,
    // so watching an expanded group doesn't get yanked back to collapsed.
    var _openIds = _snapshotOpenPanels(box);
    var _scrollTop = box.scrollTop;
    var _hadContent = !!box.querySelector('.r-results-count');
    if (!_hadContent) box.innerHTML = '<div class="r-loading"><span class="r-spin"></span> Querying…</div>';

    if (!RS.supa) { box.innerHTML = '<div class="r-empty">Supabase not ready</div>'; return; }

    // Exclude skipped-doc error types at DB level (not client-side) so limit is not polluted.
    // batch_incomplete_no_file is deliberately NOT excluded here — some of those records
    // represent a real partial failure (the bot's OWN logged uploads for this claim are > 0
    // but the rest are stuck) and must stay visible. The per-row "genuinely no action
    // needed" rows (bot never uploaded anything for this claim) are suppressed further
    // down via _isVibesRowExpected() / _isVibesNoFileExpected(), which needs the parallel
    // logs fetch below — portal-reported progress (js_diag.multi_doc) isn't used for this
    // decision since it can reflect non-bot progress or a stale scan.
    var _skipTypeFilter = '(batch_skip,amount_unresolved,folder_not_found,row_skip_portal_lag)';
    var supaQ = RS.supa.from('vibes_errors').select('*')
      .not('error_type', 'in', _skipTypeFilter)
      .order('timestamp', { ascending: false })
      .limit(500);
    if (resolved === 'open') supaQ = supaQ.eq('resolved', false);
    else if (resolved === 'resolved') supaQ = supaQ.eq('resolved', true);
    if (hostname) supaQ = supaQ.eq('hostname', hostname);

    // Parallel fetch: VIBES logs for batch cross-reference — also used to
    // detect claims that were incomplete when an alert fired but have since
    // been finished off by a LATER run (status + timestamp needed for that).
    var logsQ = RS.supa.from('logs').select('job_group_id,job_info,status,timestamp')
      .eq('app_name', 'VIBES').not('job_group_id', 'is', null)
      .order('timestamp', { ascending: false }).limit(2000);

    Promise.all([supaQ, logsQ]).then(function (results) {
      var res = results[0]; var logRes = results[1];
      if (res.error) { box.innerHTML = errBox(res.error.message); return; }
      var docs = (res.data || []).map(function (d) {
        // Vibes Agent reports a NetBIOS-truncated hostname (see _canonHost) —
        // resolve to the real device so it doesn't render as a phantom
        // second machine in the device grouping below.
        return Object.assign({ id: d.id, _host: _canonHost(d.hostname) }, d);
      }).filter(function (d) {
        // Suppress false-positive batch_incomplete from old builds where still_unfinished=0
        var etype = (d.error_type || d.category || '').toLowerCase();
        if (etype === 'batch_incomplete') {
          var det = d.detail || {};
          if (typeof det === 'string') { try { det = JSON.parse(det); } catch (e) { det = {}; } }
          var su = det.still_unfinished;
          if (su === 0 || su === '0' || su === null) return false;
        }
        return true;
      });
      if (!docs.length) { box.innerHTML = '<div class="r-empty">No VIBES errors match</div>'; return; }

      // ── Normalize legacy batch_incomplete messages ─────────────
      // (_normBatchMsg itself now lives in shared scope near
      // _isVibesNoFileExpected, ~line 1510 — _pollBadgeCounts() needs it too.)
      docs = docs.map(function (d) {
        var _det = (d.error_type || d.category || '').toLowerCase();
        if (_det === 'batch_incomplete' || _det === 'batch_incomplete_no_file') {
          d = Object.assign({}, d, { message: _normBatchMsg(d.message, _det) });
        }
        return d;
      });

      // ── Build tuntutan_no → job_group_id map from the parallel logs fetch.
      var _tnoJobMap = {};
      (logRes.data || []).forEach(function (l) {
        var ji = l.job_info;
        if (typeof ji === 'string') { try { ji = JSON.parse(ji); } catch (x) { ji = null; } }
        var tNo = ji && ji.tuntutan_no;
        if (tNo && l.job_group_id && !_tnoJobMap[tNo]) _tnoJobMap[tNo] = l.job_group_id;
      });
      // Cumulative COMPLETED-upload count per tuntutan+date (across ALL
      // runs/job_group_ids that day) — shared with _pollBadgeCounts() via
      // _vibesTnoUploadedMap(), so both agree on when a stale "partial"
      // alert has since been finished off by a later run.
      var _tnoUploadedMap = _vibesTnoUploadedMap(logRes.data || []);

      // ── Admin action guidance per error type ────────────────────
      var _VIBES_META = {
        BATCH_INCOMPLETE: { badge: 'r-badge-warn', action: 'Bot terminated mid-batch — partial payload injected to portal. Unfinished rows remain. REQUEUE bot. Audit portal for duplicate entries before re-run to avoid double-insert.' },
        GUARD_EXHAUSTED: { badge: 'r-badge-err', action: 'batch_retry_guard threshold breached (15-doc abort). Bot self-terminated to prevent runaway loop. Claims pre-inserted in portal. Next run auto-resumes remaining rows — no manual intervention needed unless count mismatch.' },
        SAVE_TIMEOUT_PORTAL_LAG: { badge: 'r-badge-err', action: 'Portal ACK timeout on save sequence — bot exhausted retry window before server acknowledgment. Suspected: portal congestion or session drop. REQUEUE affected claims after portal stabilises.' },
        UPLOAD_RETRY_EXHAUSTED: { badge: 'r-badge-warn', action: 'Max retry quota exhausted for invoice upload. Portal failed to return success ACK within threshold. CHECK portal for ghost entries before REQUEUE to prevent duplicate upload.' },
        RECONCILIATION_INCOMPLETE: { badge: 'r-badge-info', action: 'Post-upload reconciliation failed — bot could not verify portal record matches local payload. DO NOT CLEAR until operator manually cross-checks portal vs local record. Flag for audit if persistent.' },
        BATCH_SKIP: { badge: 'r-badge-muted', action: 'Zero uploadable rows found in bot execution context. Vectors: [1] operator manual upload already completed, [2] AJAX hydration failed, [3] session retry quota exhausted. Verify portal state. CLEAR only if portal confirmed populated.' }
      };

      // Group: error_type → hostname → [rows]
      var etypeMap2 = {}, etypeOrder = [];
      docs.forEach(function (e) {
        var etype = e.error_type || e.category || 'unknown';
        var host = e._host || '—';
        if (!etypeMap2[etype]) { etypeMap2[etype] = {}; etypeOrder.push(etype); }
        if (!etypeMap2[etype][host]) etypeMap2[etype][host] = [];
        etypeMap2[etype][host].push(e);
      });

      // Shared with _pollBadgeCounts() via _isVibesNoFileExpected() /
      // _vibesTnoUploadedMap() (outer scope) — see comments there. Keeps
      // this list and the top-nav badge count in agreement.
      function _isVibesRowExpected(e) {
        return _isVibesNoFileExpected(e, _tnoUploadedMap);
      }
      var totalOpen = docs.filter(function (e) { return !_isVibesRowExpected(e) && !e.resolved; }).length;
      var allDevices = {};
      docs.forEach(function (e) { allDevices[e._host || '—'] = 1; });
      var html = '<div class="r-results-count">' + docs.length + ' error(s) — ' + totalOpen + ' open | ' +
        etypeOrder.length + ' error type(s) | ' + Object.keys(allDevices).length + ' device(s)</div>';

      etypeOrder.forEach(function (etype) {
        var hostMap = etypeMap2[etype];
        var etAllRows = [];
        Object.values(hostMap).forEach(function (arr) { etAllRows = etAllRows.concat(arr); });
        // Whole group still purely "expected/no action" only if EVERY row in
        // it is (i.e. the bot's own logged uploads are 0 for every
        // batch_incomplete_no_file claim here). A single row where the bot
        // genuinely uploaded something flips this group to behave like a
        // normal error type — real OPEN count, Fix buttons, etc.
        var _isNoFile = etype === 'batch_incomplete_no_file' && etAllRows.every(_isVibesRowExpected);
        var etTotalOpen = etAllRows.filter(function (e) { return !_isVibesRowExpected(e) && !e.resolved; }).length;
        var etLastTs = etAllRows.reduce(function (mx, e) { return (!mx || e.timestamp > mx) ? e.timestamp : mx; }, null);
        var etDevCount = Object.keys(hostMap).length;
        var etKey = etype.replace(/[^a-z0-9]/gi, '_');
        var meta = _VIBES_META[etype] || null;
        var badgeCls = errBadge(etype) || (meta ? meta.badge : 'r-badge-muted');

        // ── Level 1: Error Type header ───────────────────────────
        html +=
          '<div style="margin-bottom:10px;border:1px solid rgba(255,255,255,0.08);border-radius:6px;overflow:hidden">' +
          // Header row — always visible, clickable to expand
          '<div style="display:flex;align-items:center;gap:8px;padding:8px 14px;background:rgba(255,255,255,0.04);cursor:pointer;flex-wrap:wrap" ' +
          'onclick="(function(el){var d=document.getElementById(\'vetg-' + etKey + '\');var o=d.style.display!==\'none\';d.style.display=o?\'none\':\'\';var a=el.querySelector(\'.vet-arr\');if(a)a.textContent=o?\'▼\':\'▲\';})(this)">' +
          '<span class="r-badge ' + badgeCls + '" style="font-size:11px;min-width:auto">' + esc(etype) + '</span>' +
          (_isNoFile
            ? '<span class="r-badge r-badge-muted" style="font-size:10px">EXPECTED — NO ACTION</span>'
            : etTotalOpen > 0
              ? '<span class="r-badge r-badge-err" style="font-size:10px">' + etTotalOpen + ' OPEN</span>'
              : '<span class="r-badge r-badge-ok" style="font-size:10px">ALL FIXED</span>') +
          '<span style="font-size:11px;color:var(--text-muted)"><i class="fa-solid fa-server" style="font-size:9px"></i> ' + etDevCount + ' device(s)</span>' +
          '<span style="font-size:10px;color:rgba(255,255,255,0.3)">Last: ' + (etLastTs ? fmtTs(etLastTs) : '—') + '</span>' +
          '<span class="vet-arr" style="margin-left:auto;color:var(--text-muted);font-size:11px">▼</span>' +
          (etTotalOpen > 0
            ? '<button class="r-btn-sm warn" style="font-size:10px" onclick="event.stopPropagation();rClearVibesEtypeAll(\'' + esc(etype) + '\',this)">' + _ico('ui/clear') + ' Clear All</button>'
            : '') +
          '<button class="r-btn-sm" style="font-size:10px" onclick="event.stopPropagation();rDownloadVibesEtype(\'' + esc(etype) + '\')">↓ JSONL</button>' +
          '</div>' +
          // Admin action note — only if meta defined for this error type
          (meta ? '<div style="padding:5px 14px 6px;font-size:10px;font-family:\'JetBrains Mono\',Consolas,monospace;' +
            'color:var(--neon-amber,#f59e0b);opacity:0.85;background:rgba(0,0,0,0.15);line-height:1.5">' +
            '// ADMIN: ' + esc(meta.action) + '</div>' : '') +
          // Expandable device list
          '<div id="vetg-' + etKey + '" style="display:none;padding:6px 8px">';

        // ── Level 2: Device sub-headers ──────────────────────────
        Object.keys(hostMap).forEach(function (host) {
          var devRows = hostMap[host];
          var devOpen = devRows.filter(function (e) { return !_isVibesRowExpected(e) && !e.resolved; }).length;
          // Declutter: hide a device ONLY when every one of its rows was
          // actually fixed by an admin (.resolved === true) — that's pure
          // noise, nothing left to look at. Previously this checked
          // devOpen === 0, which ALSO hides a device whose rows are merely
          // auto-classified "expected/no action" (_isVibesRowExpected) —
          // for the whole "batch_incomplete_no_file" EXPECTED — NO ACTION
          // group, EVERY row in EVERY device is expected by definition, so
          // devOpen was always 0 there and every device got dropped: the
          // header would honestly say "1 device(s)" but expanding the
          // group showed nothing at all. Gating on .resolved instead keeps
          // expected-but-unresolved rows visible (they render with the
          // muted "EXPECTED" badge below), so the header count and the
          // expanded content actually agree.
          var devAllResolved = devRows.every(function (e) { return !!e.resolved; });
          if (devAllResolved) return;
          var devKey2 = (etKey + '_' + host).replace(/[^a-z0-9]/gi, '_');

          // ── Level 3: group this device's rows by claim (No. Tuntutan) ──
          // Repeated same-claim/same-message rows (e.g. 28 consecutive
          // portal-timeout hits on one claim) are almost always ONE
          // underlying incident, not 28 independent failures. Collapse
          // them under one claim header with a scoped "Fix All" instead
          // of a flat wall of near-identical rows.
          var claimMap = {}, claimOrder = [];
          devRows.forEach(function (e) {
            var cNo = e.patient_ic || e.tuntutan_no || '—';
            if (!claimMap[cNo]) { claimMap[cNo] = []; claimOrder.push(cNo); }
            claimMap[cNo].push(e);
          });

          // Best-effort invoice number for one row — column first, then detail
          // JSON, then parsed off the "Row {invoice} — ..." message prefix
          // (save_timeout_portal_lag messages are formatted that way).
          function _rowInvoice(e) {
            if (e.invoice_no) return e.invoice_no;
            var det = {};
            try { det = typeof e.detail === 'string' ? JSON.parse(e.detail) : (e.detail || {}); } catch (x) { }
            if (det.invoice_no) return det.invoice_no;
            var m = (e.message || '').match(/^Row\s+(\S+)/i);
            return m ? m[1] : null;
          }

          var claimBlocks = claimOrder.map(function (cNo) {
            var cRows = claimMap[cNo];
            var cOpenIds = cRows.filter(function (e) { return !_isVibesRowExpected(e) && !e.resolved; }).map(function (e) { return String(e.id); });
            // Same declutter as the device level, one level down — a claim
            // group with zero open rows (all EXPECTED/FIXED) doesn't need to
            // occupy a row in the list; the device-level "N OPEN"/"ALL FIXED"
            // badge above already reflects the true remaining count.
            if (cOpenIds.length === 0) return null;
            var cKey = (devKey2 + '_' + cNo).replace(/[^a-z0-9]/gi, '_');
            var det0 = {};
            try { det0 = typeof cRows[0].detail === 'string' ? JSON.parse(cRows[0].detail) : (cRows[0].detail || {}); } catch (x) { }
            var batch0 = _tnoJobMap[cNo] || det0.batch_no || cRows[0].run_id || '—';
            var batch0Short = String(batch0).length > 24 ? String(batch0).substring(0, 24) + '…' : batch0;

            // All rows in a claim group share the same message TEMPLATE — only
            // the invoice number differs ("Row {invoice} — Kemaskini Invois
            // save timed out..."). Strip that per-row prefix once and show the
            // shared text a single time in the group header instead of
            // repeating it identically on every row in the expanded table.
            var latestTs = cRows.reduce(function (m, e) { return (e.timestamp || '') > m ? e.timestamp : m; }, '');
            var groupDate = '—';
            if (latestTs) {
              var _gd = new Date(latestTs);
              if (!isNaN(_gd)) groupDate = String(_gd.getDate()).padStart(2, '0') + '/' + String(_gd.getMonth() + 1).padStart(2, '0') + '/' + _gd.getFullYear();
            }
            var sharedDetails = (cRows[0].message || '').replace(/^Row\s+\S+\s*—\s*/i, '');

            // batch_incomplete / batch_incomplete_no_file are claim-level
            // batch-exit events (one DB row = one whole batch run), but the
            // agent build that captures single_doc_details snapshots the JS
            // `invoices` context at exit time, so detail.single_doc_details
            // carries one entry per still-unfinished invoice
            // (bil/inv/militaryInfo/name) — same shape as save_timeout_portal_lag's
            // per-row fields, so both render through the SAME Row/Invoice/Army
            // ID/Patients table below. Events logged by an agent build older
            // than that capture (pre-upgrade) fall back to one summary row
            // with '—' placeholders in those columns.
            var _isBatchAgg = (etype === 'batch_incomplete' || etype === 'batch_incomplete_no_file');

            var rowsHtml = cRows.map(function (e) {
              var _rowExpected = _isVibesRowExpected(e) && !e.resolved;
              var det = {};
              try { det = typeof e.detail === 'string' ? JSON.parse(e.detail) : (e.detail || {}); } catch (x) { }
              var statusCell = '<td style="padding:3px 8px"><span class="r-badge ' + (_rowExpected ? 'r-badge-muted' : e.resolved ? 'r-badge-ok' : 'r-badge-err') + '" style="font-size:9px">' + (_rowExpected ? 'EXPECTED' : e.resolved ? 'FIXED' : 'OPEN') + '</span></td>';
              var actionCell = '<td style="padding:3px 8px;text-align:right;width:220px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + (_rowExpected
                ? '<span style="opacity:0.3;font-size:10px">—</span>'
                : !e.resolved
                  ? '<button class="r-btn-sm" style="font-size:10px" onclick="rOpenFix(\'' + esc(String(e.id)) + '\',\'' + esc(e._host) + '\',\'vibes_errors\')">Fix</button>'
                  : '<span class="r-muted-sm" style="font-size:10px" title="' + esc(e.fix_note || '') + '">' + (e.fix_note ? esc(e.fix_note.substring(0, 60)) : _ico('ui/check')) + '</span>') +
                '</td>';
              var trOpen = '<tr style="border-top:1px solid rgba(255,255,255,0.03)' + (_rowExpected ? ';opacity:0.55' : '') + '">';

              if (_isBatchAgg) {
                var rowDetails = Array.isArray(det.single_doc_details) ? det.single_doc_details.filter(function (d) { return d && d.inv; }) : [];
                if (rowDetails.length) {
                  return rowDetails.map(function (d) {
                    return trOpen +
                      '<td style="padding:3px 8px;color:var(--text-muted);font-size:10px;white-space:nowrap;width:70px">' + _fmtTime(e.timestamp) + '</td>' +
                      '<td style="padding:3px 8px;font-size:11px;font-family:monospace;width:40px">' + esc(d.bil != null ? String(d.bil) : '—') + '</td>' +
                      '<td style="padding:3px 8px;font-size:11px;font-family:monospace;width:80px">' + esc(d.inv || '—') + '</td>' +
                      '<td style="padding:3px 8px;font-size:11px;font-family:monospace;white-space:nowrap">' + esc(d.militaryInfo || '—') + '</td>' +
                      '<td style="padding:3px 8px;font-size:11px">' + esc(d.name || '—') + '</td>' +
                      statusCell + actionCell + '</tr>';
                  }).join('');
                }
                // Pre-upgrade agent build — no per-row detail captured for this
                // event, only the aggregate counts. One summary row, same
                // column layout as the rich case so the table never jumps shape.
                var unfinVal = det.still_unfinished != null ? det.still_unfinished : '—';
                return trOpen +
                  '<td style="padding:3px 8px;color:var(--text-muted);font-size:10px;white-space:nowrap;width:70px">' + _fmtTime(e.timestamp) + '</td>' +
                  '<td style="padding:3px 8px;font-size:11px;font-family:monospace;width:40px">—</td>' +
                  '<td style="padding:3px 8px;font-size:11px;font-family:monospace;width:80px">—</td>' +
                  '<td style="padding:3px 8px;font-size:11px;font-family:monospace;white-space:nowrap">—</td>' +
                  '<td style="padding:3px 8px;font-size:11px;opacity:0.6">' + esc(String(unfinVal)) + ' row(s) unfinished — upgrade agent for detail</td>' +
                  statusCell + actionCell + '</tr>';
              }

              // bil / military_info / patient_name only exist on rows logged by
              // an agent build that captures them (see vibes_agent.rs). Older
              // rows simply show '—' for these — no backfill possible.
              var inv = _rowInvoice(e) || '—';
              var bilVal = det.bil != null ? det.bil : '—';
              var armyId = det.military_info || '—';
              var patientNm = det.patient_name || '—';
              return trOpen +
                '<td style="padding:3px 8px;color:var(--text-muted);font-size:10px;white-space:nowrap;width:70px">' + _fmtTime(e.timestamp) + '</td>' +
                '<td style="padding:3px 8px;font-size:11px;font-family:monospace;width:40px">' + esc(String(bilVal)) + '</td>' +
                '<td style="padding:3px 8px;font-size:11px;font-family:monospace;width:80px">' + esc(inv) + '</td>' +
                '<td style="padding:3px 8px;font-size:11px;font-family:monospace;white-space:nowrap">' + esc(armyId) + '</td>' +
                '<td style="padding:3px 8px;font-size:11px">' + esc(patientNm) + '</td>' +
                statusCell + actionCell + '</tr>';
            }).join('');

            return '<div style="padding:5px 8px;background:rgba(255,255,255,0.02);border-radius:4px;margin-bottom:3px;cursor:pointer" ' +
              'onclick="(function(el){var d=document.getElementById(\'vcgd-' + cKey + '\');var o=d.style.display!==\'none\';d.style.display=o?\'none\':\'\';var a=el.querySelector(\'.vcg-arr\');if(a)a.textContent=o?\'▼\':\'▲\';})(this)">' +
              '<div style="display:flex;align-items:center;gap:10px;font-size:11px">' +
              // Left group — claim identity + shared details, free to wrap/grow.
              '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex:1;min-width:0">' +
              '<span style="color:var(--text-muted)">No. Tuntutan:</span>' +
              '<span style="font-family:monospace;color:var(--neon-cyan,#E8956F)">' + esc(cNo) + '</span>' +
              '<span style="color:rgba(255,255,255,0.2)">|</span>' +
              '<span style="color:var(--text-muted)">Batch:</span>' +
              '<span style="font-family:monospace;color:var(--rc-text,#f9fafb)">' + esc(batch0Short) + '</span>' +
              '<span style="color:rgba(255,255,255,0.2)">|</span>' +
              '<span style="color:var(--text-muted)">Date:</span>' +
              '<span style="color:var(--rc-text,#f9fafb)">' + esc(groupDate) + '</span>' +
              '<span style="color:rgba(255,255,255,0.2)">|</span>' +
              '<span style="color:var(--text-muted)">Details:</span>' +
              '<span style="color:var(--rc-text,#f9fafb)" title="' + esc(sharedDetails) + '">' + esc(sharedDetails) + '</span>' +
              '</div>' +
              // Right group — status + action, always in the same spot
              // regardless of how long the left group's text is.
              '<div style="display:flex;align-items:center;gap:8px;flex-shrink:0">' +
              '<span class="r-badge ' + (cOpenIds.length ? 'r-badge-err' : 'r-badge-ok') + '" style="font-size:9px">' + (cOpenIds.length ? cOpenIds.length + ' OPEN' : 'FIXED') + '</span>' +
              (cOpenIds.length > 1
                ? '<button class="r-btn-sm" style="font-size:10px" onclick="event.stopPropagation();rOpenFixGroup(' + JSON.stringify(cOpenIds) + ',\'' + esc(host) + '\',\'' + esc(cNo) + '\')">Fix All ' + cOpenIds.length + '</button>'
                : '') +
              '<span class="vcg-arr" style="color:var(--text-muted);font-size:10px">▼</span>' +
              '</div>' +
              '</div>' +
              '</div>' +
              // NOTE: the claim-header div (clickable, toggles vcgd-<cKey>) is
              // closed above, BEFORE this detail div opens — they are siblings,
              // not parent/child. If the detail div were nested inside the
              // header div, any click landing inside the (now-open) detail
              // table would bubble up and re-fire the header's own toggle,
              // instantly collapsing it again (needed 2 clicks to "stick").
              '<div id="vcgd-' + cKey + '" style="display:none;margin-top:5px">' +
              '<table style="width:100%;font-size:11px;border-collapse:collapse">' +
              '<thead><tr style="color:var(--text-muted);font-size:10px;border-bottom:1px solid rgba(255,255,255,0.07)">' +
              '<th style="text-align:left;padding:2px 8px;font-weight:500;white-space:nowrap;width:70px">Time</th>' +
              '<th style="text-align:left;padding:2px 8px;font-weight:500;width:40px">Row</th>' +
              '<th style="text-align:left;padding:2px 8px;font-weight:500;width:80px">Invoice</th>' +
              '<th style="text-align:left;padding:2px 8px;font-weight:500">Army ID / MyKad</th>' +
              '<th style="text-align:left;padding:2px 8px;font-weight:500">Patients</th>' +
              '<th style="text-align:left;padding:2px 8px;font-weight:500;width:62px">Status</th>' +
              '<th style="text-align:left;padding:2px 8px;font-weight:500;width:220px">Action</th>' +
              '</tr></thead><tbody>' +
              rowsHtml +
              '</tbody></table></div>';
          }).filter(Boolean).join('');

          // Device sub-header — clickable (Level 2)
          html +=
            '<div style="padding:5px 8px;background:rgba(255,255,255,0.025);border-radius:4px;margin-bottom:4px;cursor:pointer" ' +
            'onclick="(function(el){var d=document.getElementById(\'vmdd-' + devKey2 + '\');var o=d.style.display!==\'none\';d.style.display=o?\'none\':\'\';var a=el.querySelector(\'.vmd-arr\');if(a)a.textContent=o?\'▼\':\'▲\';})(this)">' +
            '<div style="display:flex;align-items:center;gap:10px;font-size:11px">' +
            '<div style="display:flex;align-items:center;gap:6px;flex:1;min-width:0">' +
            '<i class="fa-solid fa-server" style="font-size:9px;color:var(--neon-cyan,#E8956F)"></i>' +
            '<span style="font-family:monospace;color:var(--neon-cyan,#E8956F);font-weight:600">' + esc(host) + '</span>' +
            '</div>' +
            '<div style="display:flex;align-items:center;gap:8px;flex-shrink:0">' +
            '<span class="r-badge ' + (devOpen ? 'r-badge-err' : _isNoFile ? 'r-badge-muted' : 'r-badge-ok') + '" style="font-size:9px">' + (devOpen ? devOpen + ' OPEN' : _isNoFile ? 'EXPECTED' : 'ALL FIXED') + '</span>' +
            '<span style="font-size:10px;color:rgba(255,255,255,0.3);white-space:nowrap">' + claimOrder.length + ' claim(s)</span>' +
            (devOpen > 0
              ? '<button class="r-btn-sm" style="font-size:10px" onclick="event.stopPropagation();rClearVibesEtype(\'' + esc(host) + '\',\'' + esc(etype) + '\',\'' + devKey2 + '\',this)">' + _ico('ui/clear') + ' Clear</button>'
              : '') +
            '<span class="vmd-arr" style="color:var(--text-muted);font-size:10px">▼</span>' +
            '</div>' +
            '</div>' +
            '</div>' +
            // NOTE: same sibling-not-child fix as the claim-level block below —
            // the device header (clickable, toggles vmdd-<devKey2>) is closed
            // above BEFORE this detail div opens. Otherwise a click on any
            // claim row inside here bubbles up and re-fires the device
            // header's own toggle, collapsing the whole claim list it just
            // opened.
            // Detail (Level 3: per-claim groups)
            '<div id="vmdd-' + devKey2 + '" style="display:none;margin-top:5px">' +
            claimBlocks +
            '</div>';
        });

        html += '</div></div>'; // close vetg + error-type card
      });
      box.innerHTML = html;
      _restoreOpenPanels(box, _openIds);
      box.scrollTop = _scrollTop;
    }).catch(function (err) { box.innerHTML = errBox(err.message); });
  };

  // ── VIBES: Fix single error ────────────────────────────────
  window.rOpenFix = function (docId, hostname, table) {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    var title = $r('r-modal-title');
    var body = $r('r-modal-body');
    var footer = $r('r-modal-footer');
    if (!body) return;
    if (title) title.innerHTML = '<i class="fa-solid fa-circle-check" style="color:var(--rc-green,#10b981)"></i> Mark Error as Fixed';
    body.innerHTML =
      '<div class="r-fix-form">' +
      '<div class="r-fix-field">' +
      '<label style="font-size:11px;color:var(--rc-text-dim,#9ca3af);letter-spacing:0.5px">FIX NOTE <span style="color:#ef4444">*</span> <span style="opacity:0.6">(min 5 chars)</span></label>' +
      '<textarea id="r-vibes-fix-note" rows="4" class="r-textarea" placeholder="Describe the resolution…" style="width:100%;box-sizing:border-box;margin-top:6px"></textarea>' +
      '</div>' +
      '<div style="margin-top:10px;padding:8px 10px;background:rgba(255,255,255,0.03);border-radius:4px;font-size:11px;color:var(--rc-text-dim,#9ca3af)">' +
      '<div><i class="fa-solid fa-server"></i> Device: <code>' + esc(hostname) + '</code></div>' +
      '<div style="margin-top:4px"><i class="fa-solid fa-fingerprint"></i> ID: <code style="font-size:10px">' + esc(docId) + '</code></div>' +
      '</div>' +
      '</div>';
    if (footer) footer.innerHTML =
      '<button class="r-btn-primary" onclick="rSubmitVibesFix(\'' + esc(docId) + '\',\'' + esc(table || 'vibes_errors') + '\')"><i class="fa-solid fa-circle-check"></i> Confirm Fixed</button>' +
      '<button class="r-btn-sm" onclick="rModalClose()">Cancel</button>';
    rModalOpen();
  };

  window.rSubmitVibesFix = function (docId, table) {
    var note = ($r('r-vibes-fix-note') || {}).value || '';
    if (note.trim().length < 5) { rToast('Fix note must be at least 5 characters', 'warn'); return; }
    if (!RS.supa) { rToast('Supabase not ready', 'error'); return; }
    var user = RS.currentUser;
    RS.supa.from(table || 'vibes_errors').update({
      resolved: true,
      fix_note: note.trim(),
      fix_by: user ? user.email : 'admin',
      fixed_at: new Date().toISOString()
    }).eq('id', docId).then(function (res) {
      if (res.error) { rToast('Error: ' + res.error.message, 'error'); return; }
      rToast('Error marked as fixed', 'success');
      rModalClose();
      rLoadVibes();
    }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  // ── VIBES: bulk-fix all OPEN rows for one claim (No. Tuntutan) ──
  // Same fix-note requirement as the single-row rOpenFix, applied once to
  // every id in the group — for claims with many repeated same-message
  // errors (e.g. 28 consecutive portal timeouts) that are really ONE
  // incident, not 28 separate ones needing 28 separate notes.
  window.rOpenFixGroup = function (ids, hostname, tuntutan) {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    if (!ids || !ids.length) return;
    var title = $r('r-modal-title');
    var body = $r('r-modal-body');
    var footer = $r('r-modal-footer');
    if (!body) return;
    if (title) title.innerHTML = '<i class="fa-solid fa-circle-check" style="color:var(--rc-green,#10b981)"></i> Mark ' + ids.length + ' Error(s) as Fixed';
    body.innerHTML =
      '<div class="r-fix-form">' +
      '<div class="r-fix-field">' +
      '<label style="font-size:11px;color:var(--rc-text-dim,#9ca3af);letter-spacing:0.5px">FIX NOTE <span style="color:#ef4444">*</span> <span style="opacity:0.6">(min 5 chars — applied to all ' + ids.length + ')</span></label>' +
      '<textarea id="r-vibes-fix-note" rows="4" class="r-textarea" placeholder="Describe the resolution…" style="width:100%;box-sizing:border-box;margin-top:6px"></textarea>' +
      '</div>' +
      '<div style="margin-top:10px;padding:8px 10px;background:rgba(255,255,255,0.03);border-radius:4px;font-size:11px;color:var(--rc-text-dim,#9ca3af)">' +
      '<div><i class="fa-solid fa-server"></i> Device: <code>' + esc(hostname) + '</code></div>' +
      '<div style="margin-top:4px"><i class="fa-solid fa-id-card"></i> No. Tuntutan: <code>' + esc(tuntutan) + '</code></div>' +
      '<div style="margin-top:4px"><i class="fa-solid fa-list-check"></i> ' + ids.length + ' row(s) selected</div>' +
      '</div>' +
      '</div>';
    if (footer) footer.innerHTML =
      '<button class="r-btn-primary" onclick="rSubmitVibesFixGroup(' + JSON.stringify(ids) + ')"><i class="fa-solid fa-circle-check"></i> Confirm Fixed (' + ids.length + ')</button>' +
      '<button class="r-btn-sm" onclick="rModalClose()">Cancel</button>';
    rModalOpen();
  };

  window.rSubmitVibesFixGroup = function (ids) {
    var note = ($r('r-vibes-fix-note') || {}).value || '';
    if (note.trim().length < 5) { rToast('Fix note must be at least 5 characters', 'warn'); return; }
    if (!RS.supa || !ids || !ids.length) { rToast('Supabase not ready', 'error'); return; }
    var user = RS.currentUser;
    RS.supa.from('vibes_errors').update({
      resolved: true,
      fix_note: note.trim(),
      fix_by: user ? user.email : 'admin',
      fixed_at: new Date().toISOString()
    }).in('id', ids.map(Number)).then(function (res) {
      if (res.error) { rToast('Error: ' + res.error.message, 'error'); return; }
      rToast(ids.length + ' error(s) marked as fixed', 'success');
      rModalClose();
      rLoadVibes();
    }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  // ── VIBES: Clear all open errors for a run ─────────────────
  window.rClearErrors = function (runId, hostname) {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    var title = $r('r-modal-title');
    var body = $r('r-modal-body');
    var footer = $r('r-modal-footer');
    if (!body) return;
    if (title) title.innerHTML = '<i class="fa-solid fa-broom" style="color:var(--rc-orange,#f59e0b)"></i> Clear All Open Errors';
    body.innerHTML =
      '<div style="padding:4px 0">' +
      '<div style="margin-bottom:12px;color:var(--rc-text,#f9fafb);font-size:13px">Mark <strong>all OPEN</strong> errors in this run as fixed?</div>' +
      '<div style="margin-bottom:12px;padding:8px 10px;background:rgba(255,255,255,0.03);border-radius:4px;font-size:11px;color:var(--rc-text-dim,#9ca3af)">' +
      '<div><i class="fa-solid fa-layer-group"></i> Run: <code>' + esc(runId) + '</code></div>' +
      '<div style="margin-top:4px"><i class="fa-solid fa-server"></i> Device: <code>' + esc(hostname) + '</code></div>' +
      '</div>' +
      '<div class="r-fix-field">' +
      '<label style="font-size:11px;color:var(--rc-text-dim,#9ca3af);letter-spacing:0.5px">FIX NOTE <span style="color:#ef4444">*</span></label>' +
      '<textarea id="r-vibes-clear-note" rows="3" class="r-textarea" placeholder="e.g. Batch re-run cleared all errors…" style="width:100%;box-sizing:border-box;margin-top:6px"></textarea>' +
      '</div>' +
      '</div>';
    if (footer) footer.innerHTML =
      '<button style="background:rgba(245,158,11,0.18);border:1px solid rgba(245,158,11,0.5);color:#fcd34d;border-radius:4px;padding:8px 18px;font-size:12px;font-weight:700;cursor:pointer;font-family:inherit" onclick="rSubmitClearErrors(\'' + esc(runId) + '\')"><i class="fa-solid fa-broom"></i> Clear All</button>' +
      '<button class="r-btn-sm" onclick="rModalClose()">Cancel</button>';
    rModalOpen();
  };

  window.rSubmitClearErrors = function (runId) {
    var note = ($r('r-vibes-clear-note') || {}).value || '';
    if (note.trim().length < 5) { rToast('Fix note required (min 5 chars)', 'warn'); return; }
    if (!RS.supa) { rToast('Supabase not ready', 'error'); return; }
    var user = RS.currentUser;
    RS.supa.from('vibes_errors').update({
      resolved: true,
      fix_note: note.trim(),
      fix_by: user ? user.email : 'admin',
      fixed_at: new Date().toISOString()
    }).eq('run_id', runId).eq('resolved', false).then(function (res) {
      if (res.error) { rToast('Error: ' + res.error.message, 'error'); return; }
      rToast('All open errors in run cleared', 'success');
      rModalClose();
      rLoadVibes();
    }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  // ── VIBES: Download errors as JSONL (by hostname; runId unused but kept for compat) ──
  window.rDownloadLog = function (runId, hostname) {
    if (!RS.supa) { rToast('Supabase not ready', 'error'); return; }
    rToast('Preparing JSONL download…', 'info');
    var q = RS.supa.from('vibes_errors').select('*').order('timestamp', { ascending: true }).limit(5000);
    if (hostname) q = q.eq('hostname', hostname);
    else if (runId) q = q.eq('run_id', runId);
    q.then(function (res) {
      if (res.error) { rToast('Query error: ' + res.error.message, 'error'); return; }
      var rows = (res.data || []);
      if (!rows.length) { rToast('No records found', 'warn'); return; }
      if (rows.length >= 5000) rToast('Capped at 5000 records (oldest first) — the most recent entries may be missing from this export', 'warn', 6000);
      var jsonl = rows.map(function (r) { return JSON.stringify(r); }).join('\n');
      var blob = new Blob([jsonl], { type: 'application/jsonl' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      var safeName = (hostname || runId || 'device').replace(/[^a-zA-Z0-9_-]/g, '_');
      a.href = url;
      a.download = 'vibes_' + safeName + '.jsonl';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1000);
      rToast('Downloaded ' + rows.length + ' error records', 'success');
    }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  // ── VIBES: Clear all open errors for a device ──────────────
  window.rClearVibesDevice = function (hostname, btn) {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    var title = $r('r-modal-title');
    var body = $r('r-modal-body');
    var footer = $r('r-modal-footer');
    if (!body) return;
    if (title) title.innerHTML = '<i class="fa-solid fa-broom" style="color:var(--rc-orange,#f59e0b)"></i> Clear All Open Errors';
    body.innerHTML =
      '<div style="padding:4px 0">' +
      '<div style="margin-bottom:12px;color:var(--rc-text,#f9fafb);font-size:13px">Mark <strong>all OPEN</strong> errors for this device as fixed?</div>' +
      '<div style="margin-bottom:12px;padding:8px 10px;background:rgba(255,255,255,0.03);border-radius:4px;font-size:11px;color:var(--rc-text-dim,#9ca3af)">' +
      '<div><i class="fa-solid fa-server"></i> Device: <code>' + esc(hostname) + '</code></div>' +
      '</div>' +
      '<div class="r-fix-field">' +
      '<label style="font-size:11px;color:var(--rc-text-dim,#9ca3af);letter-spacing:0.5px">FIX NOTE <span style="color:#ef4444">*</span></label>' +
      '<textarea id="r-vibes-clear-note" rows="3" class="r-textarea" placeholder="e.g. Batch re-run cleared all errors…" style="width:100%;box-sizing:border-box;margin-top:6px"></textarea>' +
      '</div></div>';
    if (footer) footer.innerHTML =
      '<button style="background:rgba(245,158,11,0.18);border:1px solid rgba(245,158,11,0.5);color:#fcd34d;border-radius:4px;padding:8px 18px;font-size:12px;font-weight:700;cursor:pointer;font-family:inherit" ' +
      'onclick="rSubmitClearVibesDevice(\'' + esc(hostname) + '\')"><i class="fa-solid fa-broom"></i> Clear All</button>' +
      '<button class="r-btn-sm" onclick="rModalClose()">Cancel</button>';
    rModalOpen();
  };

  window.rSubmitClearVibesDevice = function (hostname) {
    var note = ($r('r-vibes-clear-note') || {}).value || '';
    if (note.trim().length < 5) { rToast('Fix note required (min 5 chars)', 'warn'); return; }
    if (!RS.supa) return;
    var user = RS.currentUser;
    RS.supa.from('vibes_errors').update({
      resolved: true, fix_note: note.trim(),
      fix_by: user ? user.email : 'admin',
      fixed_at: new Date().toISOString()
    }).eq('hostname', hostname).eq('resolved', false)
      .then(function (res) {
        if (res.error) { rToast('Error: ' + res.error.message, 'error'); return; }
        rToast('All open errors for ' + hostname + ' cleared', 'success');
        rModalClose();
        rLoadVibes();
      }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  // ── VIBES: Clear open errors for a specific error type on a device ──
  window.rClearVibesEtype = function (hostname, etype, etKey, btn) {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    var title = $r('r-modal-title');
    var body = $r('r-modal-body');
    var footer = $r('r-modal-footer');
    if (!body) return;
    if (title) title.innerHTML = '<i class="fa-solid fa-broom" style="color:var(--rc-orange,#f59e0b)"></i> Clear Open Errors';
    body.innerHTML =
      '<div style="padding:4px 0">' +
      '<div style="margin-bottom:12px;color:var(--rc-text,#f9fafb);font-size:13px">Mark all <strong>' + esc(etype) + '</strong> OPEN errors as fixed?</div>' +
      '<div style="margin-bottom:12px;padding:8px 10px;background:rgba(255,255,255,0.03);border-radius:4px;font-size:11px;color:var(--rc-text-dim,#9ca3af)">' +
      '<div><i class="fa-solid fa-server"></i> Device: <code>' + esc(hostname) + '</code></div>' +
      '<div style="margin-top:4px"><i class="fa-solid fa-triangle-exclamation"></i> Type: <code>' + esc(etype) + '</code></div>' +
      '</div>' +
      '<div class="r-fix-field">' +
      '<label style="font-size:11px;color:var(--rc-text-dim,#9ca3af);letter-spacing:0.5px">FIX NOTE <span style="color:#ef4444">*</span></label>' +
      '<textarea id="r-vibes-clear-note" rows="3" class="r-textarea" placeholder="e.g. Re-queued batch, errors cleared…" style="width:100%;box-sizing:border-box;margin-top:6px"></textarea>' +
      '</div></div>';
    if (footer) footer.innerHTML =
      '<button style="background:rgba(245,158,11,0.18);border:1px solid rgba(245,158,11,0.5);color:#fcd34d;border-radius:4px;padding:8px 18px;font-size:12px;font-weight:700;cursor:pointer;font-family:inherit" ' +
      'onclick="rSubmitClearVibesEtype(\'' + esc(hostname) + '\',\'' + esc(etype) + '\',\'' + etKey + '\')"><i class="fa-solid fa-broom"></i> Clear</button>' +
      '<button class="r-btn-sm" onclick="rModalClose()">Cancel</button>';
    rModalOpen();
  };

  // ── VIBES: Clear ALL open errors of one error type across all devices ──
  window.rClearVibesEtypeAll = function (etype, btn) {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    var title = $r('r-modal-title');
    var body = $r('r-modal-body');
    var footer = $r('r-modal-footer');
    if (!body) return;
    if (title) title.innerHTML = '<i class="fa-solid fa-broom" style="color:var(--rc-orange,#f59e0b)"></i> Clear All — ' + esc(etype);
    body.innerHTML =
      '<div style="padding:4px 0">' +
      '<div style="margin-bottom:12px;color:var(--rc-text,#f9fafb);font-size:13px">Purge all <code>' + esc(etype) + '</code> exceptions from telemetry database <strong>globally across all active nodes</strong>?</div>' +
      '<div class="r-fix-field">' +
      '<label style="font-size:11px;color:var(--rc-text-dim,#9ca3af);letter-spacing:0.5px">FIX NOTE <span style="color:#ef4444">*</span></label>' +
      '<textarea id="r-vibes-clear-note" rows="3" class="r-textarea" placeholder="e.g. Ingestion loop resolved, all Tuntutan synced to database…" style="width:100%;box-sizing:border-box;margin-top:6px"></textarea>' +
      '</div></div>';
    if (footer) footer.innerHTML =
      '<button style="background:rgba(245,158,11,0.18);border:1px solid rgba(245,158,11,0.5);color:#fcd34d;border-radius:4px;padding:8px 18px;font-size:12px;font-weight:700;cursor:pointer;font-family:inherit" ' +
      'onclick="rSubmitClearVibesEtypeAll(\'' + esc(etype) + '\')"><i class="fa-solid fa-broom"></i> Clear All</button>' +
      '<button class="r-btn-sm" onclick="rModalClose()">Cancel</button>';
    rModalOpen();
  };

  window.rSubmitClearVibesEtypeAll = function (etype) {
    var note = ($r('r-vibes-clear-note') || {}).value || '';
    if (note.trim().length < 5) { rToast('Fix note required (min 5 chars)', 'warn'); return; }
    if (!RS.supa) return;
    var user = RS.currentUser;
    RS.supa.from('vibes_errors').update({
      resolved: true, fix_note: note.trim(),
      fix_by: user ? user.email : 'admin',
      fixed_at: new Date().toISOString()
    }).eq('error_type', etype).eq('resolved', false)
      .then(function (res) {
        if (res.error) { rToast('Error: ' + res.error.message, 'error'); return; }
        rToast('All ' + etype + ' exceptions successfully purged from registry', 'success');
        rModalClose();
        rLoadVibes();
      }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  // ── VIBES: Download JSONL for one error type across all devices ──
  window.rDownloadVibesEtype = function (etype) {
    if (!RS.supa) { rToast('Supabase not ready', 'error'); return; }
    rToast('Preparing JSONL download…', 'info');
    RS.supa.from('vibes_errors').select('*').eq('error_type', etype)
      .order('timestamp', { ascending: true })
      .then(function (res) {
        if (res.error) { rToast('Query error: ' + res.error.message, 'error'); return; }
        var rows = res.data || [];
        if (!rows.length) { rToast('No records found', 'warn'); return; }
        var jsonl = rows.map(function (r) { return JSON.stringify(r); }).join('\n');
        var blob = new Blob([jsonl], { type: 'application/jsonl' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'vibes_' + etype.replace(/[^a-zA-Z0-9_-]/g, '_') + '.jsonl';
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1000);
        rToast('Downloaded ' + rows.length + ' records', 'success');
      }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  window.rSubmitClearVibesEtype = function (hostname, etype, etKey) {
    var note = ($r('r-vibes-clear-note') || {}).value || '';
    if (note.trim().length < 5) { rToast('Fix note required (min 5 chars)', 'warn'); return; }
    if (!RS.supa) return;
    var user = RS.currentUser;
    RS.supa.from('vibes_errors').update({
      resolved: true, fix_note: note.trim(),
      fix_by: user ? user.email : 'admin',
      fixed_at: new Date().toISOString()
    }).eq('hostname', hostname).eq('error_type', etype).eq('resolved', false)
      .then(function (res) {
        if (res.error) { rToast('Error: ' + res.error.message, 'error'); return; }
        rToast('Cleared all ' + etype + ' errors for ' + hostname, 'success');
        rModalClose();
        rLoadVibes();
      }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  // ── VIMS SCRAPE ────────────────────────────────────────────
  function renderVims() {
    var devOpts = Object.keys(RS.devices).map(function (h) { return '<option value="' + esc(h) + '">' + esc(h) + '</option>'; }).join('');
    var view = $r('r-view-area');
    if (!view) return;
    view.innerHTML =
      '<div class="r-panel">' +
      '<div class="r-panel-hdr">' +
      '<h3><i class="fa-solid fa-magnifying-glass-chart"></i> VIMS Scrape Results</h3>' +
      '<div class="r-filter-bar">' +
      '<select class="r-filter-sel" id="r-vims-dev"><option value="">All Machines</option>' + devOpts + '</select>' +
      '<select class="r-filter-sel" id="r-vims-stat">' +
      '<option value="">All Status</option>' +
      '<option value="success">Success</option>' +
      '<option value="skipped">Skipped (Bot Issue)</option>' +
      '<option value="not_found">Not Found (Portal)</option>' +
      '</select>' +
      '<button class="r-btn-sm" onclick="rLoadVims()">Search</button>' +
      '</div>' +
      '</div>' +
      '<div class="r-legend">' +
      '<span class="r-badge r-badge-ok">success</span> Amount scraped &nbsp;' +
      '<span class="r-badge r-badge-warn">skipped</span> Bot skip — technical issue &nbsp;' +
      '<span class="r-badge r-badge-info">not_found</span> DO not found in VIMS portal' +
      '</div>' +
      '<div class="r-info-box warn">' +
      '<i class="fa-solid fa-triangle-exclamation"></i>' +
      '<div><strong>Proof:</strong> <code>skipped</code> = bot issue (apps problem). ' +
      '<code>not_found</code> = DO not found in portal (not a bot fault). ' +
      'Use this as evidence to verify user reports.</div>' +
      '</div>' +
      '<div id="r-vims-results"><div class="r-empty">Select filter and click Search</div></div>' +
      '</div>';
    rEnrichSelect('r-vims-dev', 'vims_results', 'hostname');
  }

  window.rLoadVims = function () {
    var hostname = ($r('r-vims-dev') || {}).value || '';
    var status = ($r('r-vims-stat') || {}).value || '';
    var box = $r('r-vims-results');
    if (!box) return;
    box.innerHTML = '<div class="r-loading"><span class="r-spin"></span> Querying…</div>';

    if (!RS.supa) { box.innerHTML = '<div class="r-empty">Supabase not ready</div>'; return; }
    var q = RS.supa.from('vims_results').select('*')
      .order('timestamp', { ascending: false }).limit(200);
    if (status) q = q.eq('status', status);
    if (hostname) q = q.eq('hostname', hostname);

    q.then(function (res) {
      var docs = (res.data || []).map(function (e) {
        return Object.assign({ _host: e.hostname }, e);
      });
      if (!docs.length) { box.innerHTML = '<div class="r-empty">No VIMS records match</div>'; return; }

      var successCnt = docs.filter(function (d) { return d.status === 'success'; }).length;
      var skipCnt = docs.filter(function (d) { return d.status === 'skipped'; }).length;
      var nfCnt = docs.filter(function (d) { return d.status === 'not_found'; }).length;

      var rows = docs.map(function (e) {
        var bc = e.status === 'success' ? 'r-badge-ok' : e.status === 'not_found' ? 'r-badge-info' : 'r-badge-warn';
        return '<tr>' +
          '<td>' + fmtTs(e.timestamp) + '</td>' +
          '<td class="r-font-mono">' + esc(e._host) + '</td>' +
          '<td class="r-font-mono">' + esc(e.no_do || '—') + '</td>' +
          '<td>' + esc(e.patient_name || '—') + '</td>' +
          '<td>' + (e.amount !== undefined && e.amount !== null ? 'RM ' + Number(e.amount).toFixed(2) : '—') + '</td>' +
          '<td><span class="r-badge ' + bc + '">' + esc(e.status || '?') + '</span></td>' +
          '<td>' + esc(e.skip_reason || e.error || '—') + '</td>' +
          '</tr>';
      }).join('');

      box.innerHTML =
        '<div class="r-summary-row">' +
        '<span class="r-badge r-badge-ok">' + _ico('ui/check') + ' ' + successCnt + ' success</span>' +
        '<span class="r-badge r-badge-warn">' + _ico('ui/warning') + ' ' + skipCnt + ' bot skipped</span>' +
        '<span class="r-badge r-badge-info">○ ' + nfCnt + ' not found</span>' +
        '<span class="r-muted-sm">' + docs.length + ' total</span>' +
        '</div>' +
        tableWrap(['Time', 'Machine', 'No. DO', 'Patient', 'Amount', 'Status', 'Reason'], rows);
    }).catch(function (err) { box.innerHTML = errBox(err.message); });
  };

  // ── LOG EXPLORER ───────────────────────────────────────────
  function renderLogs() {
    var devOpts = Object.keys(RS.devices).map(function (h) { return '<option value="' + esc(h) + '">' + esc(h) + '</option>'; }).join('');
    var appOpts = RASUMI_APPS.map(function (a) {
      // Use firebaseNames[0] as the canonical Supabase app_name value, label for display
      return '<option value="' + esc(a.firebaseNames[0]) + '">' + esc(a.label) + '</option>';
    }).join('');
    var now = new Date();
    var todayStr = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    var view = $r('r-view-area');
    if (!view) return;
    view.innerHTML =
      '<div class="r-panel">' +
      '<div class="r-panel-hdr">' +
      '<h3><i class="fa-solid fa-scroll"></i> Log Explorer</h3>' +
      '<div class="r-filter-bar">' +
      '<input type="date" class="r-filter-sel" id="r-log-date" value="' + todayStr + '" title="Filter by date (clear to show all)">' +
      '<select class="r-filter-sel" id="r-log-dev"><option value="">All Machines</option>' + devOpts + '</select>' +
      '<select class="r-filter-sel" id="r-log-app"><option value="">All Apps</option>' + appOpts + '</select>' +
      '<select class="r-filter-sel" id="r-log-stat">' +
      '<option value="">All Status</option>' +
      '<option value="COMPLETED">Completed</option>' +
      '<option value="PARTIAL">Partial</option>' +
      '<option value="FAILED">Failed</option>' +
      '<option value="CANCELLED">Cancelled</option>' +
      '<option value="RUNNING">Running</option>' +
      '</select>' +
      '<button class="r-btn-sm" onclick="window.rSearchAllLogs()">Search</button>' +
      '</div>' +
      '</div>' +
      '<div id="r-log-results"><div class="r-empty">Loading today\'s logs…</div></div>' +
      '</div>';
    setTimeout(function () {
      // Apply any pending filter set before navigation (e.g. from dashboard cards)
      if (RS._pendingLogFilter) {
        if (RS._pendingLogFilter === 'ISSUE') {
          // ISSUE is a dashboard-only combined filter — not in the dropdown
          RS._issueMode = true;
        } else {
          var sel = document.getElementById('r-log-stat');
          if (sel) sel.value = RS._pendingLogFilter;
        }
        RS._pendingLogFilter = null;
      }
      window.rLoadLogs();
    }, 100);
  }

  function _fmtDate(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    if (isNaN(d)) return '—';
    return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + String(d.getFullYear()).slice(2);
  }
  function _fmtTime(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    if (isNaN(d)) return '—';
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0');
  }
  function _fmtDur(startTs, endTs) {
    if (!startTs || !endTs) return '—';
    var ms = new Date(endTs) - new Date(startTs);
    if (ms <= 0) return '—';
    return _fmtSecDur(Math.floor(ms / 1000));
  }
  function _fmtSecDur(totalSec) {
    totalSec = Math.round(totalSec);
    if (totalSec <= 0) return '—';
    var days = Math.floor(totalSec / 86400);
    var hours = Math.floor((totalSec % 86400) / 3600);
    var min = Math.floor((totalSec % 3600) / 60);
    var sec = totalSec % 60;
    if (days > 0) return days + 'd ' + hours + 'h ' + min + 'm ' + sec + 's';
    if (hours > 0) return hours + 'h ' + min + 'm ' + sec + 's';
    return min > 0 ? min + 'm ' + sec + 's' : sec + 's';
  }

  window.rToggleLogDetail = function (gidKey) {
    var el = document.getElementById('rld-' + gidKey);
    if (!el) return;
    var wasHidden = el.style.display === 'none';
    el.style.display = wasHidden ? '' : 'none';
    var arr = document.getElementById('rla-' + gidKey);
    if (arr) arr.textContent = wasHidden ? '▲' : '▼';
    // Lazy-load VIBES pending section on first expand
    if (wasHidden && el.dataset && el.dataset.vibesGid && !el.dataset.vibesPendLoaded) {
      el.dataset.vibesPendLoaded = '1';
      rLoadVibesPending(gidKey, el.dataset.vibesGid);
    }
  };

  // ── VIBES: load pending (not-uploaded) entries for a batch ───────
  function _vibesPendingAction(errorType) {
    var map = {
      'batch_skip': 'Inspect the VIMS DO/IC directory — payload missing or PDF stream unreadable.',
      'upload_retry_exhausted': 'Analyze the VIBES host logs — execute the manual re-injection protocol.',
      'validation_fail': 'Invalid payload schema — verify the required document registry.',
      'upload_error': 'VIMS gateway handshake timed out — retry the session later.',
    };
    return map[errorType] || 'Analyze local VIBES host logs for detailed debugger';
  }

  window.rLoadVibesPending = function (gKey, runId) {
    var box = document.getElementById('r-vibes-pend-' + gKey);
    if (!box || !RS.supa || !runId || runId.indexOf('|') !== -1) {
      // runId contains '|' = fallback bucket key, not a real batch ID
      if (box) box.innerHTML = '';
      return;
    }
    RS.supa.from('vibes_errors')
      .select('patient_ic,error_type,category,message,detail,fix_status,timestamp')
      .eq('run_id', runId)
      .neq('fix_status', 'fixed')
      .order('timestamp', { ascending: true })
      .limit(200)
      .then(function (res) {
        var rows = (res.data || []);
        if (!rows.length) {
          box.innerHTML = '';   // no pending — hide section silently
          return;
        }
        var pendRows = rows.map(function (r) {
          var tNo = r.patient_ic || '—';
          var errT = r.error_type || '—';
          var reason = r.message || (r.detail && (r.detail.error || r.detail.summary)) || '—';
          var action = _vibesPendingAction(r.error_type);
          var isAck = r.fix_status === 'acknowledged';
          return '<tr>' +
            '<td class="r-font-mono" style="font-size:11px;vertical-align:top;padding-top:5px">' + esc(tNo) + '</td>' +
            '<td style="vertical-align:top;padding-top:5px">' +
            '<span class="r-badge r-badge-err" style="font-size:10px">' + esc(errT) + '</span>' +
            '</td>' +
            '<td class="r-cell-trunc" style="max-width:220px;font-size:11px;color:#94a3b8;vertical-align:top;padding-top:5px">' + esc(String(reason)) + '</td>' +
            '<td style="font-size:11px;color:#fbbf24;vertical-align:top;padding-top:5px">' + esc(action) + '</td>' +
            '<td style="vertical-align:top;padding-top:5px;white-space:nowrap">' +
            (isAck
              ? '<span style="font-size:11px;color:#D97757">Acknowledged</span>'
              : '<span style="font-size:11px;color:#64748b">—</span>') +
            '</td>' +
            '</tr>';
        }).join('');
        box.innerHTML =
          '<div style="margin-top:4px;padding:8px 0 6px;border-top:1px solid rgba(255,255,255,0.06)">' +
          '<div style="font-size:11px;font-weight:700;color:#f87171;margin-bottom:8px;letter-spacing:0.04em">' +
          '<i class="fa-solid fa-triangle-exclamation" style="margin-right:6px;opacity:0.85"></i>' +
          rows.length + ' PENDING — Stalled Transmission</div>' +
          tableWrap(['No. Tuntutan', 'Exception Class', 'Root Cause', 'Override Vector', 'State'], pendRows) +
          '</div>';
      })
      .catch(function () {
        if (box) box.innerHTML = '<div style="color:#ef4444;font-size:11px;padding:4px 0">Unable to process the pending payload stream.</div>';
      });
  };

  // ── Enterprise error normalizer ───────────────────────────────
  // Maps raw Python exceptions → professional error profile
  // confirmed:true  → rootCause is definitive, rendered as "Root Cause"
  // confirmed:false → causes[] are possibilities, rendered as "Possible Causes"
  // status taxonomy: file_missing = User/File Action (not a system/app failure)
  function _normalizeError(errMsg) {
    var m = (errMsg || '').toLowerCase();
    var raw = errMsg || '';

    // ── DOCUMENT VALIDATION — "Missing: SURAT X, SURAT Y" — checked FIRST ──
    // Bukan ralat teknikal. App berfungsi betul — ia detect jenis surat tidak ada
    // dalam dokumen dan diskip secara sengaja. Tiada processing dilakukan.
    if (/^missing:/i.test(raw.trim())) {
      var missingList = raw.replace(/^missing:\s*/i, '').trim();
      return {
        code: 'VAL-1001', title: 'INCOMPLETE DOCUMENT',
        description: 'File skipped — the following document types were not found in this file.',
        rootCause: missingList,
        confirmed: true,
        type: 'validation', action: 'dismiss',
        icon: 'fa-file-circle-question', color: '#f59e0b'
      };
    }

    // ── FILE MISSING — checked FIRST (takes priority over WorkerCrash wrapper) ──
    // Pattern: WorkerCrash: no such file: 'C:/path/to/file.pdf'
    if (m.indexOf('no such file') >= 0 || m.indexOf('filenotfounderror') >= 0 ||
      m.indexOf('filenotfound') >= 0 || m.indexOf('missing file') >= 0 ||
      (m.indexOf('not found') >= 0 && (m.indexOf('file') >= 0 || m.indexOf('path') >= 0))) {
      // Extract quoted path from raw error if present
      var pathMatch = raw.match(/['"]((?:[A-Za-z]:[\\/]|\/)[^'"]+)['"]/);
      var missingPath = pathMatch ? pathMatch[1] : null;
      var desc = missingPath
        ? 'Source artifact absent at dispatch path: ' + missingPath
        : 'Source artifact absent from the declared dispatch path.';
      return {
        code: 'IO-1001', title: 'FILE MISSING',
        description: desc,
        rootCause: 'File was relocated, renamed, or purged externally after being queued — no processing was attempted by the worker.',
        confirmed: true,
        type: 'file_missing', action: 'dismiss', icon: 'fa-file-circle-xmark', color: '#f59e0b'
      };
    }

    // ── WORKER CRASH — generic, cause ambiguous ──
    if (m.indexOf('workercrash') >= 0 || m.indexOf('process pool') >= 0 ||
      m.indexOf('terminated abruptly') >= 0 || m.indexOf('killed') >= 0) {
      return {
        code: 'WRK-5001', title: 'EXECUTION FAILURE',
        description: 'Worker process terminated unexpectedly while executing task.',
        causes: ['Application crash', 'Insufficient system memory', 'Forced termination by OS', 'Unhandled exception in worker'],
        confirmed: false,
        type: 'system', action: 'acknowledge', icon: 'fa-server', color: '#94a3b8'
      };
    }

    if (m.indexOf('out of memory') >= 0 || m.indexOf('oom') >= 0 ||
      (m.indexOf('memory') >= 0 && m.indexOf('error') >= 0)) {
      return {
        code: 'SYS-3001', title: 'MEMORY EXHAUSTION',
        description: 'System exhausted available memory during task execution.',
        rootCause: 'OS-level OOM condition — kernel terminated the worker process due to insufficient physical or virtual memory.',
        confirmed: true,
        type: 'system', action: 'acknowledge', icon: 'fa-memory', color: '#94a3b8'
      };
    }
    if (m.indexOf('no space left') >= 0 || m.indexOf('disk full') >= 0 ||
      (m.indexOf('disk') >= 0 && m.indexOf('space') >= 0)) {
      return {
        code: 'SYS-3002', title: 'STORAGE FAILURE',
        description: 'Insufficient disk space available for write operation.',
        rootCause: 'Target volume exhausted — filesystem returned ENOSPC. Output directory or temp path has no remaining capacity.',
        confirmed: true,
        type: 'resource', action: 'restart', icon: 'fa-hard-drive', color: '#f59e0b'
      };
    }
    if (m.indexOf('storage') >= 0 || m.indexOf('disk') >= 0) {
      return {
        code: 'SYS-3002', title: 'STORAGE FAILURE',
        description: 'Storage-related error during operation.',
        causes: ['Target disk is full', 'Output directory quota exceeded', 'Temp file accumulation'],
        confirmed: false,
        type: 'resource', action: 'restart', icon: 'fa-hard-drive', color: '#f59e0b'
      };
    }
    if (m.indexOf('network') >= 0 || m.indexOf('connection') >= 0 || m.indexOf('timeout') >= 0 ||
      m.indexOf('socket') >= 0 || m.indexOf('offline') >= 0 || m.indexOf('unreachable') >= 0) {
      return {
        code: 'NET-4001', title: 'CONNECTIVITY FAILURE',
        description: 'Network connection lost or timed out during operation.',
        causes: ['Network instability', 'VPN disconnected', 'Remote server unreachable', 'Firewall blocking connection'],
        confirmed: false,
        type: 'network', action: 'restart', icon: 'fa-wifi', color: '#f59e0b'
      };
    }
    if (m.indexOf('permission') >= 0 || m.indexOf('access denied') >= 0 ||
      m.indexOf('unauthorized') >= 0 || m.indexOf('forbidden') >= 0) {
      return {
        code: 'SEC-2001', title: 'ACCESS DENIED',
        description: 'Operation blocked due to insufficient privileges on target path.',
        rootCause: 'Process lacks read/write privileges — OS-level ACL or UAC restriction blocked execution. Verify folder permissions and antivirus exclusion rules on this node.',
        confirmed: true,
        type: 'config', action: 'config', icon: 'fa-lock', color: '#a855f7'
      };
    }
    if (m.indexOf('segfault') >= 0 || m.indexOf('segmentation fault') >= 0 || m.indexOf('assertion') >= 0) {
      return {
        code: 'ENG-5002', title: 'RUNTIME FAULT',
        description: 'Internal engine raised a low-level fault during processing.',
        rootCause: 'Segmentation fault or assertion failure in native code — likely triggered by a corrupted or malformed input file, or a library incompatibility.',
        confirmed: true,
        type: 'bug', action: 'fix', icon: 'fa-bug', color: '#ef4444'
      };
    }
    if (m.indexOf('typeerror') >= 0 || m.indexOf('attributeerror') >= 0 ||
      m.indexOf('valueerror') >= 0 || m.indexOf('nameerror') >= 0) {
      return {
        code: 'ENG-5003', title: 'CODE EXCEPTION',
        description: 'Unhandled exception raised in application logic.',
        rootCause: 'Python exception intercepted by worker runtime — indicates a software defect, unexpected input format, or version mismatch in application code.',
        confirmed: true,
        type: 'bug', action: 'fix', icon: 'fa-bug', color: '#ef4444'
      };
    }
    // ── RENAMER FV — OCR: invoice number not found ──
    if (m.indexOf('no inv') >= 0 || m.indexOf('invoice number not found') >= 0 ||
      m.indexOf('ocr failed: no inv') >= 0 || m.indexOf('no invoice') >= 0) {
      return {
        code: 'RNM-1001', title: 'OCR: INVOICE NOT FOUND',
        description: 'Renamer could not extract a valid Invoice/DO number from this file.',
        rootCause: 'Scan quality too low, barcode interference, or document layout not recognised by OCR engine. File was skipped — manual renaming required.',
        confirmed: true,
        type: 'ocr_fail', action: 'ocr_fail', icon: 'fa-magnifying-glass', color: '#f59e0b'
      };
    }
    // ── RENAMER FV — OS rename failure (file locked, duplicate, permission) ──
    if (m.indexOf('winerror') >= 0 || m.indexOf('file exists') >= 0 ||
      m.indexOf('already exists') >= 0 || m.indexOf('cannot rename') >= 0 ||
      (m.indexOf('rename') >= 0 && (m.indexOf('error') >= 0 || m.indexOf('fail') >= 0))) {
      return {
        code: 'RNM-2001', title: 'RENAME FAILED',
        description: 'OCR extracted the invoice number but the OS refused to rename the file.',
        rootCause: 'File already exists at target path, target folder is read-only, or file is locked by another process. Manual intervention required on the node.',
        confirmed: true,
        type: 'rename_fail', action: 'acknowledge', icon: 'fa-file-pen', color: '#a855f7'
      };
    }
    if (!errMsg) {
      return {
        code: 'ERR-0000', title: 'UNKNOWN ERROR',
        description: 'An unspecified error occurred during processing.',
        causes: ['No error message captured — review system logs on the node'],
        confirmed: false,
        type: 'unknown', action: 'acknowledge', icon: 'fa-circle-xmark', color: '#64748b'
      };
    }
    return {
      code: 'ERR-9999', title: 'PROCESSING ERROR',
      description: 'An unexpected error occurred during task execution.',
      causes: ['Unknown cause — review raw error details below', 'Corrupted file', 'System instability'],
      confirmed: false,
      type: 'unknown', action: 'acknowledge', icon: 'fa-circle-xmark', color: '#64748b'
    };
  }
  // Backwards-compat alias used by session banner counts
  function _classifyErrType(errMsg) { return _normalizeError(errMsg); }

  // Toggle expanded error detail block — called from onclick in log rows
  window.rToggleErrDetail = function (id) {
    var d = document.getElementById(id);
    if (!d) return;
    var open = d.style.display !== 'none';
    d.style.display = open ? 'none' : 'block';
    var btn = document.getElementById('erdbtn_' + id);
    if (btn) btn.innerHTML = open
      ? '<i class="fa-solid fa-chevron-down"></i> Details'
      : '<i class="fa-solid fa-chevron-up"></i> Hide';
  };

  // Acknowledge a system/resource failure — admin has reviewed, punca sistem bukan kod
  window.rAcknowledgeLog = function (logId, btn) {
    if (!RS.supa || !logId || logId === 'undefined') { rToast('Log ID missing', 'warn'); return; }
    if (!_canWrite()) { rToast('Read-only — request write access', 'warn'); return; }
    rPrompt({
      title: 'Acknowledge Failure',
      icon: 'fa-eye',
      label: 'Note (optional)',
      placeholder: 'e.g. low memory, worker terminated by OS — user notified…',
      confirmText: 'Acknowledge',
      onCancel: function () { },
      onConfirm: function (note) {
        var user = RS.currentUser;
        var displayName = RS.userNickname || (user && user.email) || 'admin';
        var email = (RS.userRole === 'superadmin' ? 'SUPER ADMIN ' : 'ADMIN ') + displayName;
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>'; }
        RS.supa.from('logs').update({
          fix_status: 'acknowledged',
          fixed_by: email,
          fixed_at: new Date().toISOString(),
          fix_note: note || null
        }).eq('id', logId).select('id').then(function (res) {
          if (res.error) {
            rToast('Update failed: ' + res.error.message, 'error');
            console.error('[rAcknowledgeLog] Supabase error:', res.error);
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-eye"></i> Acknowledge'; }
            return;
          }
          if (!res.data || !res.data.length) {
            rToast('No rows updated — check Supabase RLS policy for logs table', 'warn');
            console.warn('[rAcknowledgeLog] 0 rows affected for id:', logId);
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-eye"></i> Acknowledge'; }
            return;
          }
          rToast('Acknowledged', 'success');
          window.rLoadLogs();
        }).catch(function (e) {
          rToast('Update failed: ' + e.message, 'error');
          console.error('[rAcknowledgeLog] catch:', e);
          if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-eye"></i> Acknowledge'; }
        });
      }
    });
  };

  // ── Checkbox multi-select for bulk acknowledge ─────────────────
  window.rSelectAllFailed = function (gKey, checked) {
    var chks = document.querySelectorAll('.r-fail-chk-' + gKey);
    chks.forEach(function (c) { c.checked = checked; });
    rUpdateFailSelection(gKey);
  };

  window.rUpdateFailSelection = function (gKey) {
    var checked = document.querySelectorAll('.r-fail-chk-' + gKey + ':checked');
    var btn = document.getElementById('r-ack-sel-' + gKey);
    var allChk = document.getElementById('chk-all-' + gKey);
    var total = document.querySelectorAll('.r-fail-chk-' + gKey);
    if (allChk) allChk.indeterminate = checked.length > 0 && checked.length < total.length;
    if (allChk) allChk.checked = checked.length === total.length && total.length > 0;
    if (btn) {
      var n = checked.length;
      btn.style.display = n > 0 ? 'inline-flex' : 'none';
      btn.innerHTML = '<i class="fa-solid fa-eye" style="margin-right:5px"></i>Acknowledge Selected (' + n + ')';
    }
  };

  window.rAcknowledgeSelected = function (gKey) {
    if (!RS.supa) return;
    if (!_canWrite()) { rToast('Read-only — request write access', 'warn'); return; }
    var chks = document.querySelectorAll('.r-fail-chk-' + gKey + ':checked');
    var ids = Array.prototype.slice.call(chks).map(function (c) { return c.dataset.id; }).filter(Boolean);
    if (!ids.length) { rToast('Nothing selected', 'warn'); return; }
    rPrompt({
      title: 'Acknowledge Selected (' + ids.length + ')',
      icon: 'fa-eye',
      label: 'Note (optional)',
      placeholder: 'e.g. low memory, worker terminated by OS — user notified…',
      confirmText: 'Acknowledge',
      onCancel: function () { },
      onConfirm: function (note) {
        var user = RS.currentUser;
        var displayName = RS.userNickname || (user && user.email) || 'admin';
        var email = (RS.userRole === 'superadmin' ? 'SUPER ADMIN ' : 'ADMIN ') + displayName;
        RS.supa.from('logs').update({
          fix_status: 'acknowledged',
          fixed_by: email,
          fixed_at: new Date().toISOString(),
          fix_note: note || null
        }).in('id', ids).select('id').then(function (res) {
          if (res.error) { rToast('Update failed: ' + res.error.message, 'error'); console.error('[rAcknowledgeSelected]', res.error); return; }
          var n = (res.data || []).length;
          if (!n) { rToast('No rows updated — check Supabase RLS policy for logs table', 'warn'); console.warn('[rAcknowledgeSelected] 0 rows affected, ids:', ids); return; }
          rToast('Acknowledged ' + n + ' records', 'success');
          window.rLoadLogs();
        }).catch(function (e) { rToast('Update failed: ' + e.message, 'error'); console.error('[rAcknowledgeSelected]', e); });
      }
    });
  };

  // Acknowledge ALL system-type failures in a session at once
  window.rAcknowledgeAll = function (gKey) {
    if (!RS.supa) return;
    if (!_canWrite()) { rToast('Read-only — request write access', 'warn'); return; }
    var data = window._rFailedLogs && window._rFailedLogs[gKey];
    if (!data || !data.logs || !data.logs.length) { rToast('No failed records', 'warn'); return; }
    var ids = data.logs.filter(function (l) { return !l.fix_status && l.id; }).map(function (l) { return l.id; });
    if (!ids.length) { rToast('All records already acknowledged', 'info'); return; }
    rPrompt({
      title: 'Acknowledge All (' + ids.length + ' failures)',
      icon: 'fa-eye',
      label: 'Note (optional)',
      placeholder: 'e.g. all low memory events — users notified…',
      confirmText: 'Acknowledge All',
      onCancel: function () { },
      onConfirm: function (note) {
        var user = RS.currentUser;
        var displayName = RS.userNickname || (user && user.email) || 'admin';
        var email = (RS.userRole === 'superadmin' ? 'SUPER ADMIN ' : 'ADMIN ') + displayName;
        RS.supa.from('logs').update({
          fix_status: 'acknowledged',
          fixed_by: email,
          fixed_at: new Date().toISOString(),
          fix_note: note || null
        }).in('id', ids).select('id').then(function (res) {
          if (res.error) { rToast('Update failed: ' + res.error.message, 'error'); console.error('[rAcknowledgeAll]', res.error); return; }
          var n = (res.data || []).length;
          if (!n) { rToast('No rows updated — check Supabase RLS policy for logs table', 'warn'); console.warn('[rAcknowledgeAll] 0 rows affected, ids:', ids); return; }
          rToast('Acknowledged ' + n + ' records', 'success');
          window.rLoadLogs();
        }).catch(function (e) { rToast('Update failed: ' + e.message, 'error'); console.error('[rAcknowledgeAll]', e); });
      }
    });
  };

  // Mark a single failed log row as fixed in Supabase
  window.rMarkLogFixed = function (logId, btn) {
    if (!RS.supa || !logId || logId === 'undefined') { rToast('Log ID missing — cannot update', 'warn'); return; }
    if (!_canWrite()) { rToast('Read-only — request write access', 'warn'); return; }
    rPrompt({
      title: 'Mark as Fixed',
      icon: 'fa-circle-check',
      label: 'Fix Note (optional)',
      placeholder: 'e.g. Updated ke v9.9.1, bug telah dipatch…',
      confirmText: 'Mark Fixed',
      onCancel: function () { },
      onConfirm: function (note) {
        var user = RS.currentUser;
        var displayName = RS.userNickname || (user && user.email) || 'admin';
        var email = (RS.userRole === 'superadmin' ? 'SUPER ADMIN ' : 'ADMIN ') + displayName;
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>'; }
        RS.supa.from('logs').update({
          fix_status: 'fixed',
          fixed_by: email,
          fixed_at: new Date().toISOString(),
          fix_note: note || null
        }).eq('id', logId).select('id').then(function (res) {
          if (res.error) {
            rToast('Update failed: ' + res.error.message, 'error');
            console.error('[rMarkLogFixed] Supabase error:', res.error);
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-circle-check"></i> Mark Fixed'; }
            return;
          }
          if (!res.data || !res.data.length) {
            rToast('No rows updated — check Supabase RLS policy for logs table', 'warn');
            console.warn('[rMarkLogFixed] 0 rows affected for id:', logId);
            if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-circle-check"></i> Mark Fixed'; }
            return;
          }
          rToast('Marked as fixed', 'success');
          window.rLoadLogs();
        }).catch(function (e) {
          rToast('Update failed: ' + e.message, 'error');
          console.error('[rMarkLogFixed] catch:', e);
          if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-circle-check"></i> Mark Fixed'; }
        });
      }
    });
  };

  // Mark ALL unfixed bug-type failed logs in a session as fixed
  window.rMarkAllLogFixed = function (gKey) {
    if (!RS.supa) return;
    if (!_canWrite()) { rToast('Read-only — request write access', 'warn'); return; }
    var data = window._rFailedLogs && window._rFailedLogs[gKey];
    if (!data || !data.logs || !data.logs.length) { rToast('No failed records', 'warn'); return; }
    var ids = data.logs.filter(function (l) { return l.fix_status !== 'fixed' && l.id; }).map(function (l) { return l.id; });
    if (!ids.length) { rToast('All already marked fixed', 'info'); return; }
    rPrompt({
      title: 'Mark All Fixed (' + ids.length + ' failures)',
      icon: 'fa-circle-check',
      label: 'Fix Note (optional)',
      placeholder: 'e.g. patched in v9.9.1 — all affected workers updated…',
      confirmText: 'Mark All Fixed',
      onCancel: function () { },
      onConfirm: function (note) {
        var user = RS.currentUser;
        var displayName = RS.userNickname || (user && user.email) || 'admin';
        var email = (RS.userRole === 'superadmin' ? 'SUPER ADMIN ' : 'ADMIN ') + displayName;
        RS.supa.from('logs').update({
          fix_status: 'fixed',
          fixed_by: email,
          fixed_at: new Date().toISOString(),
          fix_note: note || null
        }).in('id', ids).select('id').then(function (res) {
          if (res.error) { rToast('Update failed: ' + res.error.message, 'error'); console.error('[rMarkAllLogFixed]', res.error); return; }
          var n = (res.data || []).length;
          if (!n) { rToast('No rows updated — check Supabase RLS policy for logs table', 'warn'); console.warn('[rMarkAllLogFixed] 0 rows affected, ids:', ids); return; }
          rToast('Marked ' + n + ' records as fixed', 'success');
          window.rLoadLogs();
        }).catch(function (e) { rToast('Update failed: ' + e.message, 'error'); console.error('[rMarkAllLogFixed]', e); });
      }
    });
  };

  // Copy a stored error message to clipboard
  window.rCopyLogErr = function (key) {
    var msg = window._rErrStore && window._rErrStore[key];
    if (!msg) { rToast('No error text', 'warn'); return; }
    navigator.clipboard.writeText(msg)
      .then(function () { rToast('Error copied to clipboard', 'success'); })
      .catch(function () { rToast('Copy failed — check browser permissions', 'error'); });
  };

  // Export failed logs for a session as CSV download
  window.rExportFailCsv = function (gKey) {
    var data = window._rFailedLogs && window._rFailedLogs[gKey];
    if (!data || !data.logs || !data.logs.length) { rToast('No failed records to export', 'warn'); return; }
    var lines = ['"Time","Machine","App","File","Status","Error","Duration"'];
    data.logs.forEach(function (l) {
      var row = [
        l.timestamp || '',
        data.machine,
        data.app,
        l.file_name || (l.job_info && l.job_info.file_name) || '',
        l.status || 'FAILED',
        l.error_msg || (l.job_info && (l.job_info.error || l.job_info.state)) || '',
        l.duration != null ? parseFloat(l.duration).toFixed(2) + 's' : ''
      ].map(function (v) { return '"' + String(v).replace(/"/g, '""') + '"'; });
      lines.push(row.join(','));
    });
    var blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'failed_' + (data.machine || 'session') + '_' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    rToast('Exported ' + data.logs.length + ' failed record(s)', 'success');
  };

  window.rSearchAllLogs = function () {
    var d = document.getElementById('r-log-date');
    if (d) d.value = '';
    window.rLoadLogs(true); // force refresh — user explicitly clicked Search/Clear
  };

  // ── Shared session renderer — used by Log Explorer + per-app log tabs ──
  function _processAndRenderLogs(data, box, statusFilter, context, incompleteMap, cumulativeMap) {
    // context: 'global' (Log Explorer) → show Machine + Branch
    //          'device' or undefined   → hide Machine (already known), hide Branch
    // incompleteMap: optional, VIBES only — tuntutan_no+date -> {total, uploaded},
    // persisted in vibes_claim_totals (see _fetchVibesClaimTotalsMap for why
    // this can't come from `logs` alone, or safely from vibes_errors long-term).
    // cumulativeMap: optional, VIBES only — tuntutan_no -> [{date, count}, ...]
    // per-day buckets (see _vibesTnoDailyBuckets / _vibesCumulativeAsOf), so
    // a claim finished across multiple separate day-sessions reads as fully
    // COMPLETED on the day it actually finished, while an earlier day's row
    // keeps showing its own true point-in-time state instead of every day
    // scoring independently against the same fixed lifetime total forever.
    incompleteMap = incompleteMap || {};
    cumulativeMap = cumulativeMap || {};
    var showMachine = context === 'global';
    var showBranch = context === 'global';
    if (!data.length) { box.innerHTML = '<div class="r-empty">No logs match</div>'; return; }

    // Resolve NetBIOS-truncated Vibes Agent hostnames to the real device
    // (see _canonHost) BEFORE grouping — covers Log Explorer, Upload
    // Activity, and the per-device drill-down, since they all share this
    // one render function.
    data.forEach(function (log) { if (log && log.machine) log.machine = _canonHost(log.machine); });

    // Preserve which "View" detail rows are currently expanded (and scroll
    // position) across this render — matters most for the 60s auto-refresh,
    // so a row you're watching doesn't snap shut every minute.
    var _openRowIds = _snapshotOpenRows(box);
    var _scrollTop = box.scrollTop;

    // ── Group logs into sessions ──
    var groups = {};
    var gOrder = [];
    data.forEach(function (log) {
      // Use job_group_id if present; fallback: machine+app+branch+hour bucket
      var baseGid = log.job_group_id ||
        ((log.machine || '') + '|' + (log.app_name || '') + '|' + (log.branch_id || '') + '|' + (log.timestamp || '').substring(0, 13));
      // Never merge activity from different calendar dates into one session,
      // even when job_group_id is identical (e.g. a claim retried days apart
      // keeps the same job_group_id). Date is appended only to the grouping
      // KEY, not to g.gid itself, so Job ID display / vibesRunId lookups
      // (which key off g.gid) are unaffected.
      var logDate = (log.timestamp || '').substring(0, 10);
      var gid = baseGid + '|' + logDate;
      if (!groups[gid]) {
        groups[gid] = {
          gid: baseGid, logs: [], start: null, end: null,
          machine: log.machine, app: log.app_name,
          branch: log.branch_id || (RS._devBranchMap && RS._devBranchMap[(log.machine || '').toLowerCase()]) || null,
          hasFail: false, hasCancelled: false, allProcessing: true
        };
        gOrder.push(gid);
      }
      var g = groups[gid];
      g.logs.push(log);
      var ts = log.timestamp || '';
      if (!g.start || ts < g.start) g.start = ts;
      if (!g.end || ts > g.end) g.end = ts;
      var st = (log.status || '').toUpperCase();
      if (st === 'FAILED' || st === 'ERROR') g.hasFail = true;
      if (st === 'CANCELLED') g.hasCancelled = true;
      if (st !== 'PROCESSING') g.allProcessing = false;
    });

    // Sort sessions newest-first
    var sessions = gOrder.map(function (k) { return groups[k]; })
      .sort(function (a, b) { return (b.end || '') > (a.end || '') ? 1 : -1; });

    // Auto-clean: cap at 100 sessions (unfiltered full-load only) and delete older COMPLETED rows from DB
    // NEVER delete sessions with any failures — those stay until admin takes action
    // Apps whose log rows use FREE-TEXT statuses ("Extracted PO…", "Draft created: …", "Failed: …") and never
    // emit COMPLETED/FAILED rows. The auto-clean below would classify every such session as a "phantom"
    // and DELETE it from the logs table just by opening this view (this wiped all PO Mailer activity logs).
    // These apps are never auto-deleted from here (the 30-day DB cron still expires them).
    function _noAutoClean(app) {
      return /^(PO Auto Email|SYSTEM_ALERT|Store Mngmt)$/i.test(String(app || ''));
    }
    var MAX_SESSIONS = 100;
    if (!statusFilter && sessions.length > MAX_SESSIONS) {
      var oldSessions = sessions.slice(MAX_SESSIONS);
      sessions = sessions.slice(0, MAX_SESSIONS);
      var idsToDelete = [];
      oldSessions.forEach(function (s) {
        if (!s.hasFail && !_noAutoClean(s.app)) { // Only delete fully-completed sessions
          s.logs.forEach(function (l) { if (l.id) idsToDelete.push(l.id); });
        }
      });
      if (idsToDelete.length && RS.supa) {
        RS.supa.from('logs').delete().in('id', idsToDelete).then(function () { });
      }
    }

    // Remove phantom sessions: COMPLETED but zero actual processed docs
    // (stray logs sent after a real job ends — no file COMPLETED/FAILED entries)
    var phantomIds = [];
    sessions = sessions.filter(function (s) {
      if (s.hasFail || s.hasCancelled || s.allProcessing) return true; // keep failures, cancels + still-running
      if (_noAutoClean(s.app)) return true; // free-text-status apps (PO Mailer…) — never treat as phantom
      var cCount = s.logs.filter(function (l) { return (l.status || '').toUpperCase() === 'COMPLETED'; }).length;
      var fCount = s.logs.filter(function (l) { var st = (l.status || '').toUpperCase(); return st === 'FAILED' || st === 'ERROR'; }).length;
      // Keep sessions that have a FINISH log reporting actual work (total_files > 0)
      // even when individual FAILED log rows are absent from Supabase.
      var finishLog = s.logs.find(function (l) { return (l.status || '').toUpperCase() === 'FINISH'; });
      var finishReportsWork = finishLog && finishLog.job_info && (finishLog.job_info.total_files > 0);
      if (cCount === 0 && fCount === 0 && !finishReportsWork) {
        s.logs.forEach(function (l) { if (l.id) phantomIds.push(l.id); });
        return false;
      }
      return true;
    });
    if (phantomIds.length && RS.supa) {
      RS.supa.from('logs').delete().in('id', phantomIds).then(function () { });
    }

    // Shared VIBES claim totals for a session — computed once, cached on the
    // session object (g._vTotals), reused by the phantom-drop filter below,
    // the STATUS pre-compute, and the FILES column render so all three agree.
    function _vibesSessionTotals(g) {
      if (g._vTotals) return g._vTotals;
      var vTno = {}, vOrder = [];
      g.logs.forEach(function (l) {
        var tNo = (l.job_info && l.job_info.tuntutan_no) || '—';
        if (!vTno[tNo]) { vTno[tNo] = []; vOrder.push(tNo); }
        vTno[tNo].push(l);
      });
      var tDocs = 0, tUploaded = 0;
      if (g.logs.length === 1 && g.logs[0].job_info && g.logs[0].job_info.doc_count) {
        tDocs = g.logs[0].job_info.doc_count; tUploaded = tDocs;
      } else if (vOrder.length) {
        vOrder.forEach(function (tNo) {
          var invLogs = vTno[tNo];
          var loggedUploaded = invLogs.filter(function (l) {
            var st = (l.status || '').toUpperCase();
            return st !== 'FAILED' && st !== 'ERROR';
          }).length;
          var dateKey = invLogs.reduce(function (m, l) { return (l.timestamp || '') > m ? (l.timestamp || '') : m; }, '').substring(0, 10);
          var rep = incompleteMap[tNo + '|' + dateKey];
          var claimTotal = rep ? rep.total : invLogs.length;
          tDocs += claimTotal;
          // vibes_claim_totals/vibes_errors "uploaded" can be a stale snapshot
          // frozen mid-run (write-once cache) — the bot may have kept
          // uploading after that snapshot was taken. loggedUploaded (this
          // session's own COMPLETED logs) is ground truth for "at least this
          // many succeeded THIS SESSION," so trust whichever source reports
          // more. _vibesCumulativeAsOf, when available, is stronger still —
          // the TRUE running total as of THIS session's own date (e.g. 45
          // yesterday + today's own count, on TODAY's row), not just this
          // session in isolation. It deliberately does NOT look past this
          // row's date — yesterday's row must keep showing 45/100 PARTIAL
          // even after today's run finishes the claim off, since crediting
          // a later day's work onto an earlier, already-final session would
          // misrepresent what actually happened that day. Clamp to
          // claimTotal so a scan artifact can't push the ratio past 100%.
          var sessionUploaded = (rep && rep.uploaded != null) ? Math.max(rep.uploaded, loggedUploaded) : loggedUploaded;
          var cumAsOf = _vibesCumulativeAsOf(cumulativeMap, tNo, dateKey);
          var trueUploaded = cumAsOf != null ? Math.max(cumAsOf, sessionUploaded) : sessionUploaded;
          if (claimTotal > 0) trueUploaded = Math.min(trueUploaded, claimTotal);
          tUploaded += trueUploaded;
        });
      }
      g._vTotals = { docs: tDocs, uploaded: tUploaded };
      return g._vTotals;
    }

    // Silently drop VIBES sessions where the bot made zero upload attempts
    // (every row skipped — no matching local folder for any of them). These
    // survive the phantom-session filter above because a FINISH log with
    // total_files > 0 still gets written, but FILES honestly reports 0/N —
    // showing that as any STATUS badge is misleading. Same "expected, no
    // admin action needed" rule already applied in Error Monitor for
    // batch_incomplete_no_file: no new label, just don't show the row.
    sessions = sessions.filter(function (g) {
      if (g.hasFail || g.hasCancelled || g.allProcessing) return true;
      if ((g.app || '').toUpperCase() !== 'VIBES') return true;
      var t = _vibesSessionTotals(g);
      return !(t.docs > 0 && t.uploaded === 0);
    });

    // Pre-compute session status for filtering + rendering.
    // Also extract FINISH log metadata (total_files, has_errors, failed_count)
    // as a reliable fallback when FAILED log entries are missing from Supabase
    // (e.g. because optional columns like error_msg / root_cause don't exist in
    // the schema and the full insert failed silently before the retry landed).
    sessions.forEach(function (g) {
      var cLen = g.logs.filter(function (l) { return (l.status || '').toUpperCase() === 'COMPLETED'; }).length;

      // Pull FINISH log metadata
      var finishLog = g.logs.find(function (l) { return (l.status || '').toUpperCase() === 'FINISH'; });
      if (finishLog) {
        var fi = finishLog.job_info || {};
        if (fi.total_files != null) g._totalFiles = parseInt(fi.total_files, 10) || null;
        if (fi.failed_count != null) g._failedCount = parseInt(fi.failed_count, 10) || 0;
        // If FINISH log reports errors but no FAILED log entries reached Supabase,
        // mark the session as having failures so STATUS becomes PARTIAL/FAILED.
        if (fi.has_errors && !g.hasFail) g.hasFail = true;
      }

      var isVibesG = (g.app || '').toUpperCase() === 'VIBES';
      var vt = isVibesG ? _vibesSessionTotals(g) : null;

      // VIBES never writes PROCESSING or FINISH status rows to `logs` —
      // confirmed via direct query, every VIBES log row is COMPLETED (one
      // per successfully-uploaded invoice), skipped rows never get a log
      // row at all. So allProcessing/finishLog (which drive RUNNING/PARTIAL
      // for every other app) can't tell VIBES apart from "still actively
      // uploading" vs "truly finished but incomplete" — allProcessing flips
      // false the instant the FIRST invoice succeeds, way before the batch
      // is actually done. Use recency instead: if this session's most
      // recent log landed within the last few minutes, the bot is still
      // working through it — show RUNNING even though FILES is partial.
      // Only once activity has genuinely stopped does it settle into
      // PARTIAL (incomplete) or COMPLETED.
      var isVibesStillActive = false;
      if (isVibesG && !g.allProcessing) {
        var _lastTs = g.end ? new Date(g.end).getTime() : 0;
        if (_lastTs && (Date.now() - _lastTs) < 5 * 60 * 1000) isVibesStillActive = true;
      }

      if (g.allProcessing || isVibesStillActive) g._st = 'RUNNING';
      else if (g.hasFail && cLen === 0) g._st = 'FAILED';    // all files failed
      else if (g.hasFail) g._st = 'PARTIAL';   // mix success + failure
      else if (g.hasCancelled) g._st = 'CANCELLED'; // job cancelled (no failures)
      // FILES not fully complete (uploaded < total) — PARTIAL even though
      // every upload actually attempted succeeded (no FAILED log rows),
      // since part of the claim was never attempted at all, AND activity
      // has genuinely stopped (not just between rows).
      else if (isVibesG && vt && vt.docs > 0 && vt.uploaded < vt.docs) g._st = 'PARTIAL';
      else g._st = 'COMPLETED';
    });

    // How many separate sessions (runs) touched each VIBES claim+date —
    // built from the full session list BEFORE the status filter narrows it,
    // so the count stays accurate no matter which status filter is active.
    // Used to label a claim header "(Processed Nx)" when a claim needed
    // more than one run to finish (e.g. a folder was missing, added later,
    // bot re-ran) — most claims are 1 run and get no label at all.
    var _vibesRunCountMap = {};
    sessions.forEach(function (s) {
      if ((s.app || '').toUpperCase() !== 'VIBES') return;
      var seenKeys = {};
      s.logs.forEach(function (l) {
        var tNo = (l.job_info && l.job_info.tuntutan_no) || null;
        if (!tNo) return;
        var dateKey = (l.timestamp || '').substring(0, 10);
        if (!dateKey) return;
        var key = tNo + '|' + dateKey;
        if (seenKeys[key]) return; // count this session once per claim+date
        seenKeys[key] = true;
        _vibesRunCountMap[key] = (_vibesRunCountMap[key] || 0) + 1;
      });
    });

    // Apply session-level status filter
    if (statusFilter === 'ISSUE') {
      sessions = sessions.filter(function (g) { return g._st === 'FAILED' || g._st === 'PARTIAL' || g._st === 'CANCELLED'; });
    } else if (statusFilter === 'FAILED') {
      sessions = sessions.filter(function (g) { return g._st === 'FAILED'; });
    } else if (statusFilter === 'PARTIAL') {
      sessions = sessions.filter(function (g) { return g._st === 'PARTIAL'; });
    } else if (statusFilter === 'COMPLETED') {
      sessions = sessions.filter(function (g) { return g._st === 'COMPLETED'; });
    } else if (statusFilter === 'RUNNING') {
      sessions = sessions.filter(function (g) { return g._st === 'RUNNING'; });
    } else if (statusFilter === 'CANCELLED') {
      sessions = sessions.filter(function (g) { return g._st === 'CANCELLED'; });
    }

    if (!sessions.length) { box.innerHTML = '<div class="r-empty">No sessions match</div>'; return; }

    var rows = sessions.map(function (g, idx) {
      var completedLogs = g.logs.filter(function (l) { return (l.status || '').toUpperCase() === 'COMPLETED'; });
      var failedLogs = g.logs.filter(function (l) { var st = (l.status || '').toUpperCase(); return st === 'FAILED' || st === 'ERROR'; });
      var allValidationSkip = failedLogs.length > 0 && failedLogs.every(function (l) {
        var t = _normalizeError(l.error_msg || (l.job_info && l.job_info.error) || '').type;
        return t === 'validation' || t === 'file_missing';
      });
      var sessionSt = g._st || 'COMPLETED'; // pre-computed above
      // Stable per-session key (job_group_id + date), NOT the array index —
      // index would drift whenever the list re-sorts (e.g. a new session
      // appears at the top on refresh), silently pointing "row was open"
      // state at the wrong row. This stays the same across refreshes for
      // the same underlying session.
      var gKey = 'g_' + ((g.gid || g.machine || 'x') + '_' + (g.start || '').substring(0, 10)).replace(/[^a-z0-9]/gi, '_');

      var isVibes = (g.app || '').toUpperCase() === 'VIBES';

      // For VIBES, group logs by tuntutan_no once — reused both for the FILES
      // total below and for the per-claim detail tables further down.
      var _vibesByTno = {}, _vibesTnoOrder = [];
      if (isVibes) {
        g.logs.forEach(function (l) {
          var tNo = (l.job_info && l.job_info.tuntutan_no) || '—';
          if (!_vibesByTno[tNo]) { _vibesByTno[tNo] = []; _vibesTnoOrder.push(tNo); }
          _vibesByTno[tNo].push(l);
        });
      }

      // For VIBES sessions, reuse the totals already computed (and cached on
      // g) by the phantom-drop filter / STATUS pre-compute above, so FILES
      // and STATUS can never disagree with each other.
      // For FV Branch / renamer: prefer total_files from FINISH log (accurate
      // even when FAILED log entries are absent from Supabase), then fall
      // back to counting log rows.
      var totalDocs, totalUploaded;
      if (isVibes) {
        var _vt = _vibesSessionTotals(g);
        totalDocs = _vt.docs;
        totalUploaded = _vt.uploaded;
      } else {
        totalDocs = g._totalFiles != null ? g._totalFiles : completedLogs.length + failedLogs.length;
        totalUploaded = totalDocs;
      }

      // Initialise global stores for this render
      if (!window._rErrStore) window._rErrStore = {};
      if (!window._rFailedLogs) window._rFailedLogs = {};
      // Save failed logs so export/retry buttons can reference them
      window._rFailedLogs[gKey] = { machine: g.machine || '', app: g.app || '', logs: failedLogs };

      // Detail rows
      var detailHtml;
      if (isVibes) {
        // ── VIBES: one log row per invoice, grouped by job_info.tuntutan_no ──
        // (_vibesByTno / _vibesTnoOrder already built above for the FILES total)
        if (!_vibesTnoOrder.length) {
          detailHtml = '<div class="r-empty" style="padding:8px">No invoice data in this batch</div>';
        } else {
          detailHtml = _vibesTnoOrder.map(function (tNo) {
            var invLogs = _vibesByTno[tNo];
            var invRows = invLogs.map(function (l) {
              var st = (l.status || '').toUpperCase();
              var isFail = st === 'FAILED' || st === 'ERROR';
              var badge = isFail ? 'r-badge-err' : 'r-badge-ok';
              var badgeLabel = isFail ? st : 'UPLOADED';
              var invNo = (l.job_info && l.job_info.invoice_no) || '—';
              var amtRaw = l.job_info && l.job_info.amount != null ? l.job_info.amount : null;
              var amtStr = amtRaw != null ? 'RM ' + parseFloat(amtRaw).toFixed(2) : '—';
              var pages = l.job_info && l.job_info.pages != null ? l.job_info.pages : '—';
              var durVal = l.duration != null ? l.duration
                : (l.job_info && l.job_info.duration_s != null ? l.job_info.duration_s : null);
              var errMsg = l.error_msg || (l.job_info && l.job_info.error) || '';
              return '<tr>' +
                '<td class="r-font-mono" style="white-space:nowrap;font-size:11px;vertical-align:top;padding-top:6px">' + _fmtTime(l.timestamp) + '</td>' +
                '<td class="r-cell-trunc r-font-mono" style="max-width:160px;font-size:11px;vertical-align:top;padding-top:6px" title="' + esc(l.file_name || '') + '">' + esc(l.file_name || '—') + '</td>' +
                '<td class="r-font-mono" style="font-size:11px;vertical-align:top;padding-top:6px">' + esc(invNo) + '</td>' +
                '<td style="font-size:11px;white-space:nowrap;vertical-align:top;padding-top:6px">' + esc(amtStr) + '</td>' +
                '<td style="vertical-align:top;padding-top:6px"><span class="r-badge ' + badge + '">' + badgeLabel + '</span></td>' +
                '<td class="r-cell-trunc" style="max-width:200px;font-size:11px;color:#64748b;vertical-align:top;padding-top:6px">' + (errMsg ? esc(errMsg) : '—') + '</td>' +
                '<td style="font-size:11px;white-space:nowrap;vertical-align:top;padding-top:6px">' + (durVal != null ? parseFloat(durVal).toFixed(2) + 's' : '—') + '</td>' +
                '<td style="font-size:11px;text-align:center;vertical-align:top;padding-top:6px">' + esc(String(pages)) + '</td>' +
                '<td style="vertical-align:top;padding-top:6px">—</td>' +
                '</tr>';
            }).join('');
            var _tnoMaxTs = invLogs.reduce(function (m, l) { return (l.timestamp || '') > m ? (l.timestamp || '') : m; }, '');
            var _tnoDateKey = _tnoMaxTs.substring(0, 10);
            var _tnoRunCount = _tnoDateKey ? (_vibesRunCountMap[tNo + '|' + _tnoDateKey] || 1) : 1;
            return '<div style="margin-bottom:14px">' +
              '<div style="font-size:11px;font-weight:600;color:var(--rc-cyan,#D97757);padding:6px 0 4px;letter-spacing:0.04em">' +
              '<i class="fa-solid fa-id-card" style="margin-right:5px;opacity:0.7"></i>No. Tuntutan: ' + esc(tNo) +
              (_tnoMaxTs ? '<span style="font-size:10px;font-weight:400;color:#64748b;margin-left:10px;letter-spacing:0.02em">' + _fmtDate(_tnoMaxTs) + '</span>' : '') +
              (_tnoRunCount > 1 ? '<span style="font-size:10px;font-weight:400;color:#f59e0b;margin-left:8px;letter-spacing:0.02em">(Processed ' + _tnoRunCount + 'x)</span>' : '') + '</div>' +
              tableWrap(['Time', 'File', 'DO', 'Amount', 'Status', 'Error / Detail', 'Duration', 'Pages', 'Action'], invRows) +
              '</div>';
          }).join('');
        }
      } else {
        // Default: one row per file log (non-PROCESSING, non-FINISH entries)
        var isRenamer = /renamer|fv.branch|fv branch/i.test(g.app || '');
        var fileLogs = g.logs.filter(function (l) {
          var st = (l.status || '').toUpperCase();
          return st !== 'PROCESSING' && st !== 'FINISH';
        });
        var fileRows = fileLogs.map(function (l, lIdx) {
          var st = (l.status || '').toUpperCase();
          var isFail = st === 'FAILED' || st === 'ERROR';
          var isFixed = l.fix_status === 'fixed';
          var fname = l.file_name || (l.job_info && l.job_info.file_name) || '—';
          var errMsg = l.error_msg || (l.job_info && l.job_info.error) || '';
          var logId = String(l.id || '');
          var pages = l.job_info && (l.job_info.total_pages || l.job_info.pages || l.job_info.page_count || l.job_info.num_pages || null);
          var durVal = l.duration != null ? l.duration : (l.job_info && (l.job_info.duration || l.job_info.elapsed || l.job_info.processing_time || null));
          var resultName = isRenamer
            ? (l.renamed_to || (l.job_info && l.job_info.renamed_to) || '')
            : '';
          // Normalize error to enterprise format
          var errType = isFail ? _normalizeError(errMsg) : null;
          // Store full raw error text for clipboard access
          var errKey = gKey + '_' + lIdx;
          var detKey = 'errd_' + gKey + '_' + lIdx;
          if (isFail && errMsg) window._rErrStore[errKey] = errMsg;

          // Error cell: enterprise format for failed rows; plain for others
          var errCell;
          if (isFail) {
            // confirmed=true → single definitive root cause; false → possibility list
            var diagLabel, diagBody;
            if (errType.confirmed && errType.rootCause) {
              diagLabel = '<span style="color:' + errType.color + '">●</span> Root Cause';
              diagBody = '<div style="font-size:11px;color:#cbd5e1;line-height:1.6;font-style:italic">' + esc(errType.rootCause) + '</div>';
            } else {
              var causesHtml = (errType.causes || ['Unknown — review raw error']).map(function (c) {
                return '<div style="display:flex;gap:6px;align-items:baseline">' +
                  '<span style="color:' + errType.color + ';font-size:9px;flex-shrink:0">▸</span>' +
                  '<span>' + esc(c) + '</span></div>';
              }).join('');
              diagLabel = 'Possible Causes';
              diagBody = '<div style="font-size:11px;color:#94a3b8;line-height:1.7">' + causesHtml + '</div>';
            }
            errCell =
              '<td style="padding:6px 8px 8px;vertical-align:top">' +
              // Title + code
              '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">' +
              '<span style="font-size:12px;font-weight:700;color:#e2e8f0;letter-spacing:0.07em">' + esc(errType.title) + '</span>' +
              '<span style="font-size:9px;font-family:\'Courier New\',monospace;color:' + errType.color + ';background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.08);border-radius:3px;padding:1px 5px;letter-spacing:0.06em">' + esc(errType.code) + '</span>' +
              '</div>' +
              // Description
              '<div style="font-size:11px;color:#94a3b8;margin-bottom:5px;line-height:1.4">' + esc(errType.description) + '</div>' +
              // Expand/collapse detail
              '<button id="erdbtn_' + detKey + '" onclick="rToggleErrDetail(\'' + detKey + '\')" ' +
              'style="background:none;border:none;color:rgba(255,255,255,0.3);font-size:10px;padding:0;cursor:pointer;font-family:var(--rc-font);margin-bottom:2px">' +
              '<i class="fa-solid fa-chevron-down"></i> Details</button>' +
              // Collapsible detail block
              '<div id="' + detKey + '" style="display:none;margin-top:6px;padding:8px 10px;background:rgba(0,0,0,0.25);border-left:2px solid ' + errType.color + ';border-radius:0 4px 4px 0">' +
              '<div style="font-size:10px;color:#64748b;letter-spacing:0.06em;text-transform:uppercase;margin-bottom:5px">' + diagLabel + '</div>' +
              diagBody +
              (errMsg ? '<div style="margin-top:8px;display:flex;align-items:center;gap:6px">' +
                '<button class="r-btn-sm" style="font-size:10px;padding:1px 7px" onclick="rCopyLogErr(\'' + errKey + '\')">' +
                '<i class="fa-solid fa-copy"></i> Copy Raw Error</button>' +
                '</div>' : '') +
              '</div>' +
              '</td>';
          } else {
            // For completed rows: show meaningful job_info detail, or clean dash
            var completedDetail = errMsg ||
              (l.job_info && (l.job_info.output || l.job_info.output_file || l.job_info.result || l.job_info.message)) || '';
            // Filter out redundant state strings (e.g. "completed", "done")
            var stateWords = ['completed', 'done', 'success', 'ok'];
            if (completedDetail && stateWords.indexOf(completedDetail.toLowerCase().trim()) >= 0) completedDetail = '';
            errCell = '<td class="r-cell-trunc" style="max-width:260px;vertical-align:top;padding-top:6px;color:#64748b;font-size:11px">' +
              (completedDetail ? esc(completedDetail) : '—') + '</td>';
          }

          // Action cell: depends on error type + fix_status
          var isAcked = l.fix_status === 'acknowledged';
          var actionCell = '<td style="vertical-align:top;padding-top:6px;min-width:140px">';
          if (!isFail) {
            actionCell += '</td>';
          } else if (isFixed) {
            actionCell +=
              '<div style="font-size:11px;color:var(--rc-green,#10b981);display:flex;align-items:center;gap:4px">' +
              '<i class="fa-solid fa-circle-check"></i> Fixed by ' + esc(l.fixed_by || '?') +
              '</div>' +
              (l.fix_note ? '<div style="font-size:10px;color:#d1fae5;margin-top:3px">' + esc(l.fix_note) + '</div>' : '') +
              '</td>';
          } else if (isAcked) {
            actionCell +=
              '<div style="font-size:11px;color:#94a3b8;display:flex;align-items:center;gap:4px">' +
              '<i class="fa-solid fa-eye"></i> Acknowledged by ' + esc(l.fixed_by || '?') +
              '</div>' +
              (l.fix_note ? '<div style="font-size:10px;color:#cbd5e1;margin-top:3px">' + esc(l.fix_note) + '</div>' : '') +
              '</td>';
          } else {
            // Type badge
            actionCell += '<div style="font-size:10px;color:' + errType.color + ';margin-bottom:5px">' +
              '<i class="fa-solid ' + errType.icon + '"></i> ' + errType.title + '</div>';
            if (errType.action === 'ocr_fail') {
              // OCR failure — file must be renamed manually by branch staff
              actionCell +=
                '<div style="font-size:10px;color:#f59e0b;margin-bottom:5px;font-style:italic">' +
                '<i class="fa-solid fa-triangle-exclamation" style="margin-right:3px"></i>' +
                'Rename manually at branch</div>' +
                '<button class="r-btn-sm" style="font-size:10px;padding:2px 8px;color:#f59e0b;border-color:rgba(245,158,11,0.35)" ' +
                'onclick="rAcknowledgeLog(\'' + logId + '\',this)" title="Acknowledge — note action taken (e.g. notified branch, renamed manually)">' +
                '<i class="fa-solid fa-eye"></i> Acknowledge</button>';
            } else if (errType.action === 'acknowledge') {
              // System/resource crash — admin acknowledge, bukan fix kod
              actionCell +=
                '<button class="r-btn-sm" style="font-size:10px;padding:2px 8px;color:#94a3b8;border-color:rgba(148,163,184,0.35)" ' +
                'onclick="rAcknowledgeLog(\'' + logId + '\',this)">' +
                '<i class="fa-solid fa-eye"></i> Acknowledge</button>';
            } else if (errType.action === 'fix') {
              actionCell +=
                '<button class="r-btn-sm" style="font-size:10px;padding:2px 8px;color:var(--rc-green,#10b981);border-color:rgba(16,185,129,0.3)" ' +
                'onclick="rMarkLogFixed(\'' + logId + '\',this)" title="Mark this failure as resolved after code fix">' +
                '<i class="fa-solid fa-circle-check"></i> Mark Fixed</button>';
            } else if (errType.action === 'restart') {
              actionCell +=
                '<button class="r-btn-sm" style="font-size:10px;padding:2px 8px;color:var(--rc-warn,#f59e0b);border-color:rgba(245,158,11,0.3)" ' +
                'onclick="rSendTeleCmd(\'' + esc(g.machine || '') + '\',\'RESTART\')" title="Restart Rasumi Apps on ' + esc(g.machine || '') + '">' +
                '<i class="fa-solid fa-rotate-right"></i> Restart Machine</button>';
            } else if (errType.action === 'config') {
              actionCell +=
                '<span style="font-size:10px;color:var(--rc-muted);font-style:italic">Check permissions<br>on ' + esc(g.machine || 'machine') + '</span>';
            } else if (errType.action === 'dismiss') {
              // FILE MISSING — User/File Action, not a system/app error
              // Dismiss acknowledges that admin has seen it; no code fix required
              actionCell +=
                '<div style="font-size:10px;color:#64748b;margin-bottom:5px;font-style:italic">No system action required</div>' +
                '<button class="r-btn-sm" style="font-size:10px;padding:2px 8px;color:#f59e0b;border-color:rgba(245,158,11,0.3)" ' +
                'onclick="rAcknowledgeLog(\'' + logId + '\',this)" title="Dismiss — file was absent at source, not an application failure">' +
                '<i class="fa-solid fa-xmark"></i> Dismiss</button>';
            }
            // 'none' type — no action, type badge is enough
            actionCell += '</td>';
          }

          var isValidationSkip = isFail && errType && errType.type === 'validation';
          return '<tr>' +
            (isFail && !isAcked && !isFixed && !isValidationSkip
              ? '<td style="vertical-align:top;padding-top:7px;text-align:center;width:32px"><input type="checkbox" class="r-fail-chk-' + gKey + '" data-id="' + logId + '" onchange="rUpdateFailSelection(\'' + gKey + '\')" style="cursor:pointer;accent-color:var(--rc-cyan,#D97757);width:14px;height:14px"></td>'
              : '<td></td>') +
            '<td class="r-font-mono" style="white-space:nowrap;vertical-align:top;padding-top:6px">' + _fmtTime(l.timestamp) + '</td>' +
            '<td class="r-cell-trunc" style="max-width:180px;vertical-align:top;padding-top:6px">' + esc(fname) + '</td>' +
            (isRenamer
              ? '<td class="r-cell-trunc r-font-mono" style="max-width:180px;vertical-align:top;padding-top:6px;color:' + (resultName ? 'var(--rc-cyan,#D97757)' : '#475569') + '" title="' + esc(resultName) + '">' + (resultName ? esc(resultName) : '—') + '</td>'
              : '') +
            '<td style="vertical-align:top;padding-top:6px">' +
            (function () {
              if (isFixed) return '<span class="r-badge r-badge-ok">FIXED</span>';
              if (isAcked) return '<span class="r-badge r-badge-muted">ACKED</span>';
              // Validation skip: amber SKIPPED — bukan ralat sistem/app
              if (errType && errType.type === 'validation')
                return '<span class="r-badge r-badge-warn" title="File skipped — required document types not found">SKIPPED</span>';
              // File Missing: amber badge — User/File Action, not an app failure
              if (errType && errType.type === 'file_missing')
                return '<span class="r-badge r-badge-warn" title="File was absent at dispatch — not an application error">FILE MISSING</span>';
              return '<span class="r-badge ' + logBadge(st) + '">' + st + '</span>';
            })() +
            '</td>' +
            errCell +
            '<td style="vertical-align:top;padding-top:6px;white-space:nowrap">' + (durVal != null ? parseFloat(durVal).toFixed(2) + 's' : '—') + '</td>' +
            '<td style="vertical-align:top;padding-top:6px;text-align:center;white-space:nowrap">' + (pages != null ? '<span style="font-size:11px;color:#94a3b8">' + pages + '</span>' : '—') + '</td>' +
            actionCell +
            '</tr>';
        }).join('');

        // Determine session-level error profile
        var ackedCount = failedLogs.filter(function (l) { return l.fix_status === 'acknowledged'; }).length;
        var fixedCount = failedLogs.filter(function (l) { return l.fix_status === 'fixed'; }).length;
        var resolvedCount = ackedCount + fixedCount;
        var pendingLogs = failedLogs.filter(function (l) { return !l.fix_status; });
        var pendingSysCount = pendingLogs.filter(function (l) {
          return _classifyErrType(l.error_msg || '').action === 'acknowledge';
        }).length;
        var pendingBugCount = pendingLogs.filter(function (l) {
          return _classifyErrType(l.error_msg || '').action === 'fix';
        }).length;

        // Action banner for failed/skipped sessions
        var failBanner = g.hasFail
          ? (allValidationSkip
            // ── Validation/incomplete skip banner (amber) ──
            ? '<div style="display:flex;align-items:center;gap:8px;padding:10px 0 10px 0;flex-wrap:wrap;border-bottom:1px solid rgba(245,158,11,0.2);margin-bottom:8px">' +
            '<span class="r-badge r-badge-warn" style="font-size:11px"><i class="fa-solid fa-file-circle-question"></i> ' + failedLogs.length + ' SKIPPED — Incomplete Document</span>' +
            '<span style="font-size:11px;color:#94a3b8;font-style:italic">No application error — required document types not found in file</span>' +
            (pendingLogs.length > 0
              ? '<button class="r-btn-sm" onclick="rAcknowledgeAll(\'' + gKey + '\')" style="font-size:11px;color:#f59e0b;border-color:rgba(245,158,11,0.35)"><i class="fa-solid fa-xmark"></i> Dismiss All (' + pendingLogs.length + ')</button>'
              : '') +
            '</div>'
            // ── Partial / full failure banner ──
            : '<div style="display:flex;align-items:center;gap:8px;padding:10px 0 10px 0;flex-wrap:wrap;border-bottom:1px solid ' + (sessionSt === 'PARTIAL' ? 'rgba(245,158,11,0.2)' : 'rgba(239,68,68,0.2)') + ';margin-bottom:8px">' +
            '<span class="r-badge ' + (sessionSt === 'PARTIAL' ? 'r-badge-warn' : 'r-badge-err') + '" style="font-size:11px"><i class="fa-solid fa-circle-xmark"></i> ' + failedLogs.length + ' FAILED' +
            (resolvedCount ? ' <span style="opacity:0.7;font-weight:400">(' + resolvedCount + ' resolved)</span>' : '') +
            '</span>' +
            (pendingSysCount > 0
              ? '<button class="r-btn-sm" onclick="rAcknowledgeAll(\'' + gKey + '\')" ' +
              'style="font-size:11px;color:#94a3b8;border-color:rgba(148,163,184,0.35)">' +
              '<i class="fa-solid fa-eye"></i> Acknowledge All (' + pendingSysCount + ')</button>'
              : '') +
            (pendingBugCount > 0
              ? '<button class="r-btn-sm" onclick="rMarkAllLogFixed(\'' + gKey + '\')" ' +
              'title="Mark all code-level failures as fixed" ' +
              'style="font-size:11px;color:var(--rc-green,#10b981);border-color:rgba(16,185,129,0.3)">' +
              '<i class="fa-solid fa-circle-check"></i> Mark All Fixed (' + pendingBugCount + ')</button>'
              : '') +
            '<button id="r-ack-sel-' + gKey + '" class="r-btn-sm" onclick="rAcknowledgeSelected(\'' + gKey + '\')" ' +
            'style="display:none;font-size:11px;color:var(--rc-cyan,#D97757);border-color:rgba(217,119,87,0.35)">' +
            '<i class="fa-solid fa-eye"></i> Acknowledge Selected</button>' +
            '<button class="r-btn-sm" onclick="rExportFailCsv(\'' + gKey + '\')" ' +
            'title="Download failed file list as CSV" style="font-size:11px">' +
            '<i class="fa-solid fa-file-csv"></i> Export CSV</button>' +
            '<button class="r-btn-sm" onclick="rSendTeleCmd(\'' + esc(g.machine || '') + '\',\'RESTART\')" ' +
            'title="Restart Rasumi Apps on ' + esc(g.machine || '') + '" ' +
            'style="font-size:11px;color:var(--rc-warn,#f59e0b);border-color:rgba(245,158,11,0.35)">' +
            '<i class="fa-solid fa-rotate-right"></i> Restart ' + esc(g.machine || '') + '</button>' +
            '</div>'
          )  // close allValidationSkip ternary
          : '';

        var chkHeader = pendingSysCount > 0 || pendingBugCount > 0
          ? '<input type="checkbox" id="chk-all-' + gKey + '" onchange="rSelectAllFailed(\'' + gKey + '\',this.checked)" style="cursor:pointer;accent-color:var(--rc-cyan,#D97757);width:14px;height:14px" title="Select all pending">'
          : '';
        var detailHeaders = isRenamer
          ? [chkHeader, 'Time', 'File', 'Result', 'Status', 'Error / Detail', 'Duration', 'Pages', 'Action']
          : [chkHeader, 'Time', 'File', 'Status', 'Error / Detail', 'Duration', 'Pages', 'Action'];
        // When FINISH log reports more failures than FAILED log entries in Supabase
        // (happens when FAILED inserts fail silently due to schema mismatch), show
        // a notice so the admin knows files failed but names aren't available yet.
        var missingFailCount = (g._failedCount || 0) - failedLogs.length;
        // Show notice when FINISH log reports failures but no FAILED log entries
        // were received (FAILED logs may have failed to insert into Supabase).
        var missingNotice = (missingFailCount > 0 && failedLogs.length === 0)
          ? '<div style="margin-bottom:8px;padding:8px 12px;background:rgba(239,68,68,0.07);border-left:3px solid rgba(239,68,68,0.5);border-radius:0 4px 4px 0;font-size:11px;color:#fca5a5">' +
          '<i class="fa-solid fa-triangle-exclamation" style="margin-right:6px"></i>' +
          missingFailCount + ' file(s) reported as failed by engine — detailed log entries pending sync. ' +
          'Check <b>Renamer Docs</b> tab or re-run to confirm files.' +
          '</div>'
          : '';
        detailHtml = failBanner + missingNotice + (fileRows
          ? tableWrap(detailHeaders, fileRows)
          : '<div class="r-empty" style="padding:8px">No file-level data</div>');
      }

      var colSpan = 9 + (showMachine ? 1 : 0) + (showBranch ? 1 : 0);
      // For VIBES: append pending placeholder so rLoadVibesPending can fill it
      var vibesRunId = (isVibes && g.gid && !g.gid.includes('|')) ? g.gid : '';
      if (isVibes) {
        detailHtml += '<div id="r-vibes-pend-' + gKey + '" style="margin-top:4px">' +
          '<div style="color:#64748b;font-size:11px;padding:4px 0">' +
          '<i class="fa-solid fa-spinner fa-spin" style="margin-right:5px"></i>Memuat data pending…</div></div>';
      }
      return '<tr style="cursor:pointer" onclick="rToggleLogDetail(\'' + gKey + '\')">' +
        '<td>' + _fmtDate(g.end) + '</td>' +
        (showMachine ? '<td class="r-font-mono" style="font-size:11px">' + esc(g.machine || '—') + '</td>' : '') +
        (showBranch ? '<td class="r-font-mono" style="font-size:11px">' + esc(_branchName(g.branch)) + '</td>' : '') +
        '<td><span class="r-badge r-badge-app ' + _appBadge(g.app) + '">' + esc(_appLabel(g.app) || '—') + '</span></td>' +
        '<td class="r-font-mono">' + _fmtTime(g.start) + '</td>' +
        '<td class="r-font-mono">' + _fmtTime(g.end) + '</td>' +
        '<td>' + (totalDocs > 0
          ? (isVibes ? totalUploaded + '/' + totalDocs : totalDocs) +
            (isVibes && _vibesTnoOrder.length > 1
              ? ' <span class="r-muted-sm">(' + _vibesTnoOrder.length + ' tuntutan)</span>'
              : '')
          : g.allProcessing ? 'running…' : '—') + '</td>' +
        '<td>' + (isVibes
          ? _fmtSecDur(g.logs.reduce(function (s, l) { return s + (l.duration != null ? parseFloat(l.duration) : 0); }, 0))
          : _fmtDur(g.start, g.end)) + '</td>' +
        '<td><span class="r-badge ' + ({ COMPLETED: 'r-badge-ok', PARTIAL: 'r-badge-warn', FAILED: 'r-badge-err', RUNNING: 'r-badge-info', CANCELLED: 'r-badge-muted' }[sessionSt] || 'r-badge-muted') + '">' + sessionSt + '</span></td>' +
        '<td class="r-font-mono r-muted-sm" style="font-size:11px" title="' + esc((g.gid && !g.gid.includes('|') ? g.gid : '')) + '">' + esc((g.gid && !g.gid.includes('|') ? (g.gid.length > 28 ? g.gid.substring(0, 28) + '…' : g.gid) : '—')) + '</td>' +
        '<td style="text-align:right;width:20px;padding-right:14px"><span id="rla-' + gKey + '" style="color:var(--text-muted);font-size:10px">▼</span></td>' +
        '</tr>' +
        '<tr id="rld-' + gKey + '"' + (vibesRunId ? ' data-vibes-gid="' + esc(vibesRunId) + '"' : '') + ' style="display:none">' +
        '<td colspan="' + colSpan + '" style="padding:0 8px 12px 36px;background:rgba(0,0,0,0.25)">' + detailHtml + '</td>' +
        '</tr>';
    }).join('');

    var tbl = tableWrap(
      ['Date']
        .concat(showMachine ? ['Machine'] : [])
        .concat(showBranch ? ['Branch'] : [])
        .concat(['Application', 'Start', 'End', 'Files', 'Duration', 'Status', 'Job ID', '']),
      rows);

    box.innerHTML =
      '<div class="r-results-count">' + sessions.length + ' session(s) — ' + data.length + ' log entries</div>' +
      (context !== 'global' ? '<div class="r-cmd-hist-scroll">' + tbl + '</div>' : tbl);

    _restoreOpenRows(box, _openRowIds);
    box.scrollTop = _scrollTop;
  }

  // ── Log Explorer in-memory cache ─────────────────────────────
  // Key = "date|machine|app|status". Cache hit → instant render + silent BG refresh.
  // Cache miss or forceRefresh → spinner + 3-pass fetch + store + render.
  if (!RS._logExplorerCache) RS._logExplorerCache = {};

  window.rLoadLogs = function (forceRefresh) {
    var dateVal = ($r('r-log-date') || {}).value || '';
    var hostname = ($r('r-log-dev') || {}).value || '';
    var appName = ($r('r-log-app') || {}).value || '';
    var issueModeActive = !!RS._issueMode;
    if (RS._issueMode) RS._issueMode = false;
    var statusFilter = issueModeActive ? 'ISSUE' : (($r('r-log-stat') || {}).value || '');
    var box = $r('r-log-results');
    if (!box) return;
    if (!RS.supa) { box.innerHTML = '<div class="r-empty">Supabase not ready</div>'; return; }

    var cacheKey = (dateVal || '') + '|' + hostname + '|' + appName + '|' + statusFilter;

    // Helper: render + optional Issues Today banner + Load More button
    var _loadMoreCursor = null;
    var _logAllData = [];
    // VIBES-only enrichment maps — see _processAndRenderLogs's incompleteMap/
    // cumulativeMap params. Empty on first paint (fast render), filled in by
    // _enrichVibesAndRerender() below, which re-renders once they land so a
    // claim finished across multiple day-sessions reads as COMPLETED instead
    // of every day's row scoring against the same fixed lifetime total.
    var _vibesIncompleteMap = {}, _vibesCumulativeMap = {}, _vibesEnrichedFor = '';
    function _enrichVibesAndRerender() {
      var tnoSet = {}, tnos = [];
      _logAllData.forEach(function (l) {
        if ((l.app_name || '').toUpperCase() !== 'VIBES') return;
        var tNo = l.job_info && l.job_info.tuntutan_no;
        if (tNo && !tnoSet[tNo]) { tnoSet[tNo] = true; tnos.push(tNo); }
      });
      if (!tnos.length) return;
      var fingerprint = tnos.slice().sort().join(',');
      if (fingerprint === _vibesEnrichedFor) return; // already enriched for this exact tno set
      _vibesEnrichedFor = fingerprint;
      Promise.all([
        new Promise(function (resolve) { _fetchVibesClaimTotalsMap(resolve); }),
        RS.supa.from('logs').select('job_info,status,timestamp')
          .eq('app_name', 'VIBES').in('job_info->>tuntutan_no', tnos)
      ]).then(function (results) {
        _vibesIncompleteMap = results[0] || {};
        _vibesCumulativeMap = _vibesTnoDailyBuckets((results[1] && results[1].data) || []);
        if ($r('r-log-results') !== box) return; // navigated away while fetching
        _processAndRenderLogs(_logAllData, box, statusFilter, 'global', _vibesIncompleteMap, _vibesCumulativeMap);
      }).catch(function () { /* enrichment optional — base render already shown */ });
    }
    function _render(data, isBatch) {
      if ($r('r-log-results') !== box) return; // navigated away while fetching
      if (isBatch) { _logAllData = _logAllData.concat(data); } else { _logAllData = data.slice(); }
      _processAndRenderLogs(_logAllData, box, statusFilter, 'global', _vibesIncompleteMap, _vibesCumulativeMap);
      _enrichVibesAndRerender();
      if (issueModeActive) {
        var banner = document.createElement('div');
        banner.style.cssText = 'padding:6px 14px;background:rgba(239,68,68,0.07);border-bottom:1px solid rgba(239,68,68,0.18);font-size:12px;color:#ef4444;display:flex;align-items:center;gap:8px;';
        banner.innerHTML = '<i class="fa-solid fa-bug" style="font-size:11px"></i><span>ISSUE SCAN — surfacing all flagged sessions: FAILED · PARTIAL · CANCELLED</span>' +
          '<button onclick="window.rLoadLogs(true)" style="margin-left:auto;background:none;border:1px solid rgba(239,68,68,0.35);color:#ef4444;cursor:pointer;font-size:11px;padding:2px 8px;border-radius:4px;line-height:1.6">' + _ico('ui/clear') + ' Clear</button>';
        box.insertBefore(banner, box.firstChild);
      }
      var oldBtn = box.querySelector('.r-log-loadmore');
      if (oldBtn) oldBtn.remove();
      if (data.length >= 10000) {
        var oldest = null;
        data.forEach(function (d) { if (d.timestamp && (!oldest || d.timestamp < oldest)) oldest = d.timestamp; });
        if (oldest) {
          _loadMoreCursor = oldest;
          var lmDiv = document.createElement('div');
          lmDiv.className = 'r-log-loadmore';
          lmDiv.style.cssText = 'text-align:center;padding:16px 0 8px;';
          lmDiv.innerHTML = '<button class="r-btn-sm" style="padding:5px 20px" onclick="window._rLogLoadMore()"><i class="fa-solid fa-chevron-down" style="margin-right:4px"></i> Load More</button>';
          box.appendChild(lmDiv);
        }
      }
    }
    window._rLogLoadMore = function () {
      if (!RS.supa || !_loadMoreCursor) return;
      var lmBox = box.querySelector('.r-log-loadmore');
      if (lmBox) lmBox.innerHTML = '<span class="r-spin" style="display:inline-block;margin:8px"></span>';
      var q = RS.supa.from('logs').select('*')
        .order('timestamp', { ascending: false })
        .lt('timestamp', _loadMoreCursor)
        .limit(2000);
      if (hostname) q = q.eq('machine', hostname);
      if (appName) q = q.eq('app_name', appName);
      q.then(function (res) {
        var more = res.data || [];
        var merged = _logAllData.concat(more);
        RS._logExplorerCache[cacheKey] = { data: merged, ts: Date.now() };
        _render(more, true);
      }).catch(function () {
        var lmBox2 = box.querySelector('.r-log-loadmore');
        if (lmBox2) lmBox2.innerHTML = '<button class="r-btn-sm" style="padding:5px 20px" onclick="window._rLogLoadMore()"><i class="fa-solid fa-chevron-down" style="margin-right:4px"></i> Load More</button>';
      });
    };

    // Full 3-pass Supabase fetch; calls onDone(mergedArray) or onError(err)
    function _fetchFull(onDone, onError) {
      var q = RS.supa.from('logs').select('*')
        .order('timestamp', { ascending: false }).limit(10000);
      if (dateVal) {
        q = q.gte('timestamp', dateVal + 'T00:00:00').lte('timestamp', dateVal + 'T23:59:59');
      }
      if (hostname) q = q.eq('machine', hostname);
      if (appName) q = q.eq('app_name', appName);

      q.then(function (res) {
        var data = res.data || [];

        // No date filter or empty — no extra passes needed
        if (!dateVal || !data.length) { onDone(data); return; }

        var gidSet = {}, machineSet = {}, gids = [], machines = [];
        data.forEach(function (l) {
          if (l.job_group_id && !gidSet[l.job_group_id]) { gidSet[l.job_group_id] = true; gids.push(l.job_group_id); }
          if (l.machine && !machineSet[l.machine]) { machineSet[l.machine] = true; machines.push(l.machine); }
        });
        if (!machines.length) { onDone(data); return; }

        var logMap = {};
        data.forEach(function (l) { if (l.id) logMap[l.id] = l; });

        // P3 — null-ts logs for today's machines (catches null-ts + null-gid FAILED)
        function doP3() {
          if (hostname) { onDone(Object.values(logMap)); return; }
          RS.supa.from('logs').select('*').is('timestamp', null).in('machine', machines).limit(500)
            .then(function (r3) {
              (r3.data || []).forEach(function (l) { if (l.id) logMap[l.id] = l; });
              onDone(Object.values(logMap));
            })
            .catch(function () { onDone(Object.values(logMap)); });
        }

        // P2 — logs sharing gids from P1 (catches null-ts FAILED with valid gid).
        // job_group_id can be REUSED across different calendar days (a claim
        // retried in a later session keeps the same gid), so this fetch is
        // NOT date-bound at the query level — it must filter client-side to
        // only merge rows that are either missing a timestamp (the exact
        // failure case this pass exists for) or actually fall on dateVal.
        // Blindly merging every row sharing the gid pulled in prior days'
        // sessions wholesale (e.g. Log Explorer showing 2 sessions/98 entries
        // for a date that only had 1 session/9 entries).
        if (!gids.length) { doP3(); return; }
        RS.supa.from('logs').select('*').in('job_group_id', gids).limit(500)
          .then(function (r2) {
            (r2.data || []).forEach(function (l) {
              if (!l.id) return;
              if (l.timestamp && l.timestamp.substring(0, 10) !== dateVal) return;
              logMap[l.id] = l;
            });
            doP3();
          })
          .catch(function () { doP3(); });
      }).catch(function (err) { if (onError) onError(err); });
    }

    var cached = RS._logExplorerCache[cacheKey];
    if (cached && !forceRefresh && !issueModeActive) {
      // Instant render from cache
      _render(cached.data);
      // Silent background refresh — updates cache and re-renders if still on this tab
      _fetchFull(function (fresh) {
        RS._logExplorerCache[cacheKey] = { data: fresh, ts: Date.now() };
        _render(fresh);
      }, function () { /* ignore BG refresh errors; cached data stays */ });
    } else {
      // Cache miss or forced — show spinner, fetch, store, render
      box.innerHTML = '<div class="r-loading"><span class="r-spin"></span> Querying…</div>';
      _fetchFull(function (merged) {
        RS._logExplorerCache[cacheKey] = { data: merged, ts: Date.now() };
        _render(merged);
      }, function (err) { box.innerHTML = errBox(err.message); });
    }
  };


  // ── COMMANDS ───────────────────────────────────────────────
  function _qCmd(cmd, icon, color, desc, label) {
    var display = label || cmd;
    return '<button class="r-btn-sm" title="' + esc(desc) + '" style="border:none;background:none;color:' + color + ';font-size:11px;cursor:pointer" ' +
      'onclick="var i=document.getElementById(\'r-cmd-dev-inp\')||document.getElementById(\'r-cmd-inp\');if(i){i.value=\'' + cmd + '\';if(window._rChkSend)window._rChkSend();}">' +
      '<i class="fa-solid ' + icon + '"></i> ' + display + '</button>';
  }

  function renderCommands() {
    var devOpts = Object.keys(RS.devices).map(function (h) { return '<option value="' + esc(h) + '">' + esc(h) + '</option>'; }).join('');
    var view = $r('r-view-area');
    if (!view) return;
    view.innerHTML =
      '<div class="r-panel">' +
      '<div class="r-panel-hdr"><h3><i class="fa-solid fa-terminal"></i> Remote Commands</h3></div>' +

      // Quick command chips — Group 1: System Control
      '<div class="r-cmd-section">' +
      '<h4>Quick Commands <span class="r-muted-sm">— click to fill input</span></h4>' +
      '<div style="font-size:10px;color:var(--rc-muted);text-transform:uppercase;letter-spacing:1px;margin-top:4px;margin-bottom:3px">System Control</div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:5px">' +
      _qCmd('PING', 'fa-satellite-dish', '#C4623F', 'Check if machine is alive — returns CPU, RAM & uptime') +
      _qCmd('KILL', 'fa-skull', 'var(--rc-red)', 'Force close Rasumi Apps immediately') +
      _qCmd('RESTART', 'fa-rotate-right', '#f59e0b', 'Relaunch Rasumi Apps on target machine') +
      _qCmd('REFRESH', 'fa-arrows-rotate', '#10b981', 'Force push machine status to Supabase now') +
      _qCmd('PAUSE', 'fa-pause', '#8b5cf6', 'Pause all processing jobs') +
      _qCmd('RESUME', 'fa-play', '#84cc16', 'Resume paused processing jobs') +
      _qCmd('RERUN', 'fa-redo', '#ec4899', 'Prompt operator to retry current job') +
      _qCmd('UPDATE_AGENT', 'fa-arrow-up-from-bracket', '#facc15', 'Check for latest version and auto-install if available', 'UPDATE') +
      '</div>' +
      // Group 2: Diagnostics & Maintenance
      '<div style="font-size:10px;color:var(--rc-muted);text-transform:uppercase;letter-spacing:1px;margin-top:7px;margin-bottom:3px">Diagnostics &amp; Maintenance</div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:5px">' +
      _qCmd('VERSION_CHECK', 'fa-tag', '#a78bfa', 'Return agent version, OS info and local IP') +
      _qCmd('CHECK_DISK', 'fa-hard-drive', '#fb923c', 'Show free/used space on all drives with health status') +
      _qCmd('GET_LOGS', 'fa-scroll', '#4ade80', 'Fetch latest error logs from the machine') +
      _qCmd('SPEED_TEST', 'fa-gauge-high', '#e879f9', 'Measure internet ping, download and upload speed') +
      _qCmd('CAPTURE_PUBLIC_IP', 'fa-location-dot', '#E8956F', 'Fetch public IP and geolocation, update device map pin', 'GET_LOCATION') +
      _qCmd('CLEAR_CACHE', 'fa-broom', '#94a3b8', 'Delete temp files and free up disk space') +
      _qCmd('CLEAR_LOGS', 'fa-trash-can', '#64748b', 'Clear old local log files on machine') +
      _qCmd('RUN_SCRIPT', 'fa-terminal', '#f97316', 'Execute custom PowerShell script silently (SUPER ADMIN)') +
      '</div>' +
      '</div>' +

      '<div class="r-cmd-section">' +
      '<h4>Send to Specific Machine</h4>' +
      '<div class="r-cmd-row">' +
      '<select class="r-filter-sel" id="r-cmd-dev-sel"><option value="">Select Machine</option>' + devOpts + '</select>' +
      '<input class="r-filter-input" id="r-cmd-dev-inp" placeholder="Select a quick command above or type custom…">' +
      '<button class="r-btn-primary" id="r-btn-send" disabled onclick="rSendCmd()"><i class="fa-solid fa-paper-plane"></i> Send</button>' +
      '</div>' +
      '</div>' +
      '<div class="r-cmd-section">' +
      '<h4>Broadcast to All Online Machines</h4>' +
      '<div class="r-cmd-row">' +
      '<input class="r-filter-input" id="r-broadcast-inp" placeholder="Broadcast command…">' +
      '<button class="r-btn-warn" id="r-btn-broadcast" disabled onclick="rSendBroadcast()"><i class="fa-solid fa-tower-broadcast"></i> Broadcast</button>' +
      '</div>' +
      '<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--rc-border)">' +
      '<h4 style="font-size:11px;font-weight:700;color:var(--rc-text-dim);letter-spacing:0.1em;margin:0 0 8px;text-transform:uppercase">' + _ico('admin/announcement') + ' Login Screen Announcement</h4>' +
      '<div class="r-ann-toolbar">' +
      '<button class="r-ann-fmt" title="Bold"          onmousedown="event.preventDefault();rAnnFmt(\'bold\')"><b>B</b></button>' +
      '<button class="r-ann-fmt" title="Italic"        onmousedown="event.preventDefault();rAnnFmt(\'italic\')"><i>I</i></button>' +
      '<button class="r-ann-fmt" title="Underline"     onmousedown="event.preventDefault();rAnnFmt(\'underline\')"><u>U</u></button>' +
      '<button class="r-ann-fmt" title="Strikethrough" onmousedown="event.preventDefault();rAnnFmt(\'strikeThrough\')"><s>S</s></button>' +
      '<select class="r-ann-font-sel" id="r-ann-font-sel" onmousedown="rAnnSaveSelection()" onchange="rAnnFont(this.value)">' +
      '<option value="">Font</option>' +
      '<option value="Inter">Inter</option>' +
      '<option value="Arial">Arial</option>' +
      '<option value="Georgia">Georgia</option>' +
      '<option value="Impact">Impact</option>' +
      '<option value="Courier New">Terminal</option>' +
      '</select>' +
      '<div class="r-ann-sep"></div>' +
      '<button class="r-ann-clr" title="White"  style="background:#ffffff" onmousedown="event.preventDefault();rAnnColor(\'#ffffff\')"></button>' +
      '<button class="r-ann-clr" title="Cyan"   style="background:#D97757" onmousedown="event.preventDefault();rAnnColor(\'#D97757\')"></button>' +
      '<button class="r-ann-clr" title="Green"  style="background:#39ff14" onmousedown="event.preventDefault();rAnnColor(\'#39ff14\')"></button>' +
      '<button class="r-ann-clr" title="Red"    style="background:#ff003c" onmousedown="event.preventDefault();rAnnColor(\'#ff003c\')"></button>' +
      '<button class="r-ann-clr" title="Amber"  style="background:#f59e0b" onmousedown="event.preventDefault();rAnnColor(\'#f59e0b\')"></button>' +
      '<button class="r-ann-clr" title="Purple" style="background:#b200ff" onmousedown="event.preventDefault();rAnnColor(\'#b200ff\')"></button>' +
      '<button class="r-ann-clr" title="Pink"   style="background:#ff00aa" onmousedown="event.preventDefault();rAnnColor(\'#ff00aa\')"></button>' +
      '<div class="r-ann-sep"></div>' +
      '<button class="r-ann-fmt" title="Emoji" onmousedown="event.preventDefault();rAnnToggleEmoji()">😀</button>' +
      '</div>' +
      '<div id="r-announce-inp" class="r-filter-input r-ann-editor" contenteditable="true" data-placeholder="Type announcement message to display on all machines login screen…"></div>' +
      '<div id="r-ann-emoji-picker" class="r-ann-emoji-picker">' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🚨\')">🚨</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'⚠️\')">⚠️</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🔴\')">🔴</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🟡\')">🟡</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🟢\')">🟢</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'⛔\')">⛔</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'✅\')">✅</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'❌\')">❌</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'💀\')">💀</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'☠️\')">☠️</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'👾\')">👾</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🤖\')">🤖</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🕵️\')">🕵️</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🔐\')">🔐</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🛡️\')">🛡️</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🔑\')">🔑</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'💻\')">💻</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🖥️\')">🖥️</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'📡\')">📡</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'📟\')">📟</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'📲\')">📲</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'💾\')">💾</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🖨️\')">🖨️</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'⌨️\')">⌨️</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'⚡\')">⚡</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🔥\')">🔥</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🎯\')">🎯</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🚀\')">🚀</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🔧\')">🔧</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'⚙️\')">⚙️</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🔮\')">🔮</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🌐\')">🌐</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'📊\')">📊</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'📈\')">📈</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🧬\')">🧬</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🧠\')">🧠</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🔎\')">🔎</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🗜️\')">🗜️</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'🦾\')">🦾</button>' +
      '<button class="r-ann-emoji" onmousedown="event.preventDefault();rAnnEmoji(\'👁️\')">👁️</button>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:12px;margin-top:10px;flex-wrap:wrap">' +
      '<div style="display:flex;align-items:center;gap:6px;flex-shrink:0">' +
      '<i class="fa-regular fa-clock" style="color:var(--rc-text-dim);font-size:11px"></i>' +
      '<span style="font-size:9px;font-weight:700;color:var(--rc-text-dim);letter-spacing:0.1em;text-transform:uppercase">Duration (Hours)</span>' +
      '</div>' +
      '<div style="display:flex;align-items:center;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border);border-radius:6px;overflow:hidden">' +
      '<button class="r-ann-step" onclick="var el=document.getElementById(\'r-announce-hours\');if(el&&+el.value>1)el.value=+el.value-1">−</button>' +
      '<input id="r-announce-hours" type="number" min="1" max="720" value="24" style="width:46px;text-align:center;background:none;border:none;color:var(--rc-text);font-size:13px;font-weight:600;padding:6px 0;outline:none;font-family:var(--rc-font)">' +
      '<button class="r-ann-step" onclick="var el=document.getElementById(\'r-announce-hours\');if(el&&+el.value<720)el.value=+el.value+1">+</button>' +
      '</div>' +
      '<span style="font-size:10px;color:var(--rc-text-dim);flex:1;min-width:120px">' +
      '<i class="fa-solid fa-circle-info" style="margin-right:4px;opacity:0.5"></i>Set how long this announcement will be shown' +
      '</span>' +
      '<button class="r-btn-primary" id="r-btn-announce" disabled onclick="rSendAnnouncement()" style="flex-shrink:0"><i class="fa-solid fa-paper-plane"></i> Announce</button>' +
      '</div>' +
      '</div>' +
      // ── Dashboard banner (live on the dashboard of every open Rasumi Apps — sql/dashboard_banner_live_v1.sql) ──
      '<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--rc-border)">' +
      '<h4 style="font-size:11px;font-weight:700;color:var(--rc-text-dim);letter-spacing:0.1em;margin:0 0 8px;text-transform:uppercase">' + _ico('admin/announcement') + ' Dashboard Banner (live, no restart)</h4>' +
      '<div id="r-bb-status" style="font-size:11px;color:var(--rc-text-dim);margin-bottom:8px">Checking…</div>' +
      '<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-bottom:8px;font-size:12px">' +
      '<label style="display:inline-flex;gap:6px;align-items:center;cursor:pointer"><input type="radio" name="r-bb-kind" value="text" checked onchange="rBbKind()"> Text</label>' +
      '<label style="display:inline-flex;gap:6px;align-items:center;cursor:pointer"><input type="radio" name="r-bb-kind" value="image" onchange="rBbKind()"> Image</label>' +
      '<label style="display:inline-flex;gap:6px;align-items:center">Expires <input type="datetime-local" id="r-bb-exp" class="r-filter-input" style="width:auto;padding:4px 8px"></label>' +
      '</div>' +
      '<div id="r-bb-text-row"><textarea id="r-bb-msg" class="r-filter-input" maxlength="140" rows="2" style="width:100%;resize:none" placeholder="Important message only — max 140 characters" oninput="var c=document.getElementById(\'r-bb-cnt\');if(c)c.textContent=this.value.length"></textarea>' +
      '<div style="font-size:10px;color:var(--rc-text-dim);text-align:right"><span id="r-bb-cnt">0</span>/140</div></div>' +
      '<div id="r-bb-image-row" style="display:none"><input type="file" id="r-bb-file" accept="image/png,image/jpeg,image/webp" onchange="rBbImage(this)"><div id="r-bb-preview" style="margin-top:6px"></div></div>' +
      '<div style="display:flex;gap:8px;margin-top:8px">' +
      '<button class="r-btn-primary" onclick="rBbSend()"><i class="fa-solid fa-bullhorn"></i> Broadcast now</button>' +
      '<button class="r-btn-warn" onclick="rBbClear()"><i class="fa-solid fa-ban"></i> Take down</button>' +
      '</div></div>' +
      '<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--rc-border)">' +
      '<div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;flex-wrap:wrap">' +
      '<h4 style="font-size:11px;font-weight:700;color:var(--rc-text-dim);letter-spacing:0.1em;margin:0;text-transform:uppercase">' + _ico('admin/tips') + ' Auto Tips (login screen)</h4>' +
      '<label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;cursor:pointer"><input type="checkbox" id="r-tips-enabled" onchange="rTipsToggle(this.checked)"> Auto tips ON</label>' +
      '<span id="r-tips-meta" style="font-size:10px;color:var(--rc-text-dim)"></span>' +
      '</div>' +
      '<div style="font-size:10px;color:var(--rc-text-dim);margin-bottom:8px"><i class="fa-solid fa-circle-info" style="margin-right:4px;opacity:0.5"></i>Every hour a tip from this list is posted automatically to the login screen of every PC (random order, no repeat until all tips have been shown, then reshuffled). A manual announcement above always takes priority while it is active. Only tips set to &quot;All users&quot; are auto-posted.</div>' +
      '<div id="r-tips-list"><div class="r-loading"><span class="r-spin"></span> Loading…</div></div>' +
      '<div style="display:flex;gap:8px;margin-top:8px">' +
      '<select id="r-tip-new-app" class="r-filter-input" style="width:150px" title="Who sees this tip">' + _rTipAppOpts(null) + '</select>' +
      '<input class="r-filter-input" id="r-tip-new" maxlength="240" placeholder="New tip (max 240 characters)…" style="flex:1">' +
      '<button class="r-btn-primary" onclick="rTipAdd()"><i class="fa-solid fa-plus"></i> Add tip</button>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="r-panel-hdr" style="margin-top:20px"><h3>Command History (Last 50)</h3></div>' +
      '<div id="r-cmd-hist-main" class="r-cmd-hist-scroll"><div class="r-loading"><span class="r-spin"></span> Loading…</div></div>' +
      '</div>';

    if (window.rTipsLoad) window.rTipsLoad();
    if (window.rBbStatus) window.rBbStatus();
    // [Fasa 6] Command history — read from Supabase
    if (RS.supa) {
      Promise.all([
        RS.supa.from('admin_users').select('email,role,nickname'),
        RS.supa.from('commands').select('*').order('created_at', { ascending: false }).limit(50)
      ]).then(function (results) {
        var box = $r('r-cmd-hist-main');
        if (!box) return;
        var adminMap = {};
        (results[0].data || []).forEach(function (u) {
          adminMap[u.email] = u;
        });
        var cmds = results[1].data || [];
        if (!cmds.length) { box.innerHTML = '<div class="r-empty">No commands sent yet</div>'; return; }
        var rows = cmds.map(function (c) {
          var createdByStr = esc(c.created_by || '—');
          var u = adminMap[c.created_by];
          if (u && u.nickname) {
            var isSA = (u.role === 'superadmin');
            var colorStr = '#D97757', bgStr = 'rgba(217,119,87,0.1)', borderStr = 'rgba(217,119,87,0.25)';
            if (!isSA) {
              var hash = 0, em = c.created_by || '';
              for (var i = 0; i < em.length; i++) hash = em.charCodeAt(i) + ((hash << 5) - hash);
              var hue = Math.abs(hash) % 360;
              colorStr = 'hsl(' + hue + ', 80%, 65%)';
              bgStr = 'hsla(' + hue + ', 80%, 65%, 0.1)';
              borderStr = 'hsla(' + hue + ', 80%, 65%, 0.25)';
            }
            var label = isSA ? 'SUPER ADMIN' : 'ADMIN';
            var badgeHtml = '<span style="display:inline-block;font-size:8px;font-weight:700;letter-spacing:1px;padding:2px 6px;border-radius:8px;background:' + bgStr + ';color:' + colorStr + ';border:1px solid ' + borderStr + ';' + (isSA ? '' : 'margin-right:6px;') + 'vertical-align:middle;">' + label + '</span>';
            if (isSA) {
              createdByStr = '<div style="display:flex;align-items:center;">' + badgeHtml + '</div>';
            } else {
              createdByStr = '<div style="display:flex;align-items:center;">' + badgeHtml + '<span style="font-weight:bold;">' + esc(u.nickname) + '</span></div>';
            }
          }
          var targetMac = c.target_machine || 'broadcast';
          var cmdTxt = c.type || c.command || c.action || '—';

          // Normalisasikan arahan lama
          if (cmdTxt === 'STATUS' || cmdTxt === 'REFRESH_STATUS') cmdTxt = 'REFRESH';

          var cmdColor = 'var(--rc-text)';
          if (cmdTxt === 'PING') cmdColor = '#C4623F';
          else if (cmdTxt === 'KILL') cmdColor = 'var(--rc-red)';
          else if (cmdTxt === 'RESTART') cmdColor = '#f59e0b';
          else if (cmdTxt === 'REFRESH') cmdColor = '#10b981';
          else if (cmdTxt === 'PAUSE') cmdColor = '#8b5cf6';
          else if (cmdTxt === 'RESUME') cmdColor = '#84cc16';
          else if (cmdTxt === 'RERUN' || cmdTxt === 'RETRY') cmdColor = '#ec4899';
          else if (cmdTxt === 'CLEAR_LOGS' || cmdTxt === 'CLEAR_CACHE') cmdColor = 'var(--rc-muted)';
          else if (cmdTxt === 'VERSION_CHECK') cmdColor = '#a78bfa';
          else if (cmdTxt === 'CHECK_DISK') cmdColor = '#fb923c';
          else if (cmdTxt === 'GET_LOGS') cmdColor = '#34d399';
          else if (cmdTxt === 'SPEED_TEST') cmdColor = '#f472b6';
          else if (cmdTxt === 'CAPTURE_PUBLIC_IP') cmdColor = '#D97757';
          else if (cmdTxt === 'UPDATE_AGENT') cmdColor = '#facc15';
          else if (cmdTxt === 'RUN_SCRIPT') cmdColor = '#f97316';

          // ── Result cell: detect [[FULL_LOG:cmd_id]] tag ──────────────────
          var rawResult = c.result || c.result_msg || '';
          var resultHtml;
          var fullLogMatch = rawResult.match(/\[\[FULL_LOG:([^\]]+)\]\]/);
          if (cmdTxt === 'HEALTH_CHECK' && rawResult.trim().startsWith('{')) {
            resultHtml = formatHealthCheckResult(rawResult);
          } else if (fullLogMatch) {
            var fullCmdId = fullLogMatch[1];
            var preview = rawResult.replace(/\s*\[\[FULL_LOG:[^\]]+\]\]/, '').trim();
            resultHtml = '<span style="color:var(--rc-muted);font-size:11px">' + esc(preview || '—') + '</span>' +
              ' <button class="r-btn-sm neutral" style="font-size:9px;padding:2px 6px;margin-left:4px;" ' +
              'onclick="rViewFullLog(\'' + esc(fullCmdId) + '\')">' +
              '<i class="fa-solid fa-scroll" style="margin-right:3px"></i>View Full</button>';
          } else {
            resultHtml = rawResult ? esc(rawResult) : '—';
          }

          return '<tr>' +
            '<td>' + fmtTs(c.created_at) + '</td>' +
            '<td class="r-font-mono">' + esc(targetMac) + '</td>' +
            '<td class="r-font-mono" style="color:' + cmdColor + '; font-weight: 600;">' + esc(cmdTxt) + '</td>' +
            '<td><span class="r-badge ' + logBadge(c.status) + '">' + esc(c.status || 'PENDING') + '</span></td>' +
            '<td style="max-width:340px;word-break:break-word">' + resultHtml + '</td>' +
            '<td>' + createdByStr + '</td>' +
            '<td><button class="r-btn-sm neutral" style="font-size:10px;padding:3px 8px;" onclick="rSendTeleCmd(\'' + esc(targetMac) + '\', \'' + esc(cmdTxt) + '\')" title="Rerun Command"><i class="fa-solid fa-rotate-right"></i> Rerun</button></td>' +
            '</tr>';
        }).join('');
        box.innerHTML = tableWrap(['Time', 'Target Machine', 'Command', 'Status', 'Result / Remarks', 'By', 'Action'], rows);
      }).catch(function (err) {
        var box = $r('r-cmd-hist-main');
        if (box) box.innerHTML = errBox(err.message || 'Supabase error');
      });
    } else {
      var box = $r('r-cmd-hist-main');
      if (box) box.innerHTML = '<div class="r-empty">Supabase not ready</div>';
    }
    // Enrich machine dropdown with command counts
    rEnrichSelect('r-cmd-dev-sel', 'commands', 'target_machine');
    // Wire button live-validation
    setTimeout(_initCmdBtns, 0);
  }

  function _initCmdBtns() {
    var btnSend = $r('r-btn-send');
    var btnBcast = $r('r-btn-broadcast');
    var btnAnn = $r('r-btn-announce');
    var selDev = $r('r-cmd-dev-sel');
    var inpCmd = $r('r-cmd-dev-inp');
    var inpBcast = $r('r-broadcast-inp');
    var edAnn = $r('r-announce-inp');

    function chkSend() {
      var ok = selDev && selDev.value && inpCmd && inpCmd.value.trim();
      if (btnSend) btnSend.disabled = !ok;
    }
    function chkBcast() {
      var ok = inpBcast && inpBcast.value.trim();
      if (btnBcast) btnBcast.disabled = !ok;
    }
    function chkAnn() {
      var ok = edAnn && (edAnn.textContent || edAnn.innerText || '').trim();
      if (btnAnn) btnAnn.disabled = !ok;
    }

    window._rChkSend = chkSend;

    if (selDev) selDev.addEventListener('change', chkSend);
    if (inpCmd) inpCmd.addEventListener('input', chkSend);
    if (inpBcast) inpBcast.addEventListener('input', chkBcast);
    if (edAnn) edAnn.addEventListener('input', chkAnn);

    chkSend(); chkBcast(); chkAnn();
  }

  window.rSendCmd = function (hostnameOverride) {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    var target = hostnameOverride || ($r('r-cmd-dev-sel') || {}).value || '';
    var command = hostnameOverride
      ? (($r('r-cmd-inp') || {}).value || '')
      : (($r('r-cmd-dev-inp') || {}).value || '');
    if (!target || !command) { rToast('Select machine and enter command', 'warn'); return; }
    if (!RS.supa) { rToast('Supabase not ready', 'error'); return; }
    var user = RS.currentUser;
    var cmdUp = command.toUpperCase();
    var createdBy = user ? user.email : 'admin';
    // ── RUN_SCRIPT: open script editor instead of sending directly ────────
    if (cmdUp === 'RUN_SCRIPT') {
      rOpenScriptEditor(target, createdBy);
      return;
    }
    rInsertCmd({
      target_machine: target,
      type: cmdUp,
      status: 'PENDING',
      created_at: new Date().toISOString(),
      created_by: createdBy
    }).then(function (r) {
      if (rCmdFail(r)) return;
      rCmdFeedback('Command "' + cmdUp + '" sent to ' + target);
      var inp = $r('r-cmd-dev-inp') || $r('r-cmd-inp');
      if (inp) inp.value = '';
    }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  // ── RUN_SCRIPT: Script editor modal ──────────────────────────────────────
  window.rOpenScriptEditor = function (target, createdBy) {
    var ovId = 'r-script-editor-ov';
    var ex = $r(ovId); if (ex) ex.remove();
    var ov = document.createElement('div');
    ov.id = ovId;
    ov.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.8);display:flex;align-items:center;justify-content:center;padding:24px;';
    ov.innerHTML =
      '<div style="background:var(--rc-surface,#0d1117);border:1px solid #f97316;border-radius:12px;' +
      'width:100%;max-width:700px;display:flex;flex-direction:column;overflow:hidden;">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--rc-border,#1e293b)">' +
      '<span style="font-size:13px;font-weight:600;color:#f97316"><i class="fa-solid fa-terminal" style="margin-right:8px"></i>RUN_SCRIPT → ' + esc(target) + '</span>' +
      '<button onclick="document.getElementById(\'' + ovId + '\').remove()" style="background:none;border:none;color:var(--rc-muted);cursor:pointer;font-size:18px;line-height:1"><i class="fa-solid fa-xmark"></i></button>' +
      '</div>' +
      '<div style="padding:16px">' +
      '<div style="font-size:11px;color:var(--rc-muted);margin-bottom:8px">' +
      '<i class="fa-solid fa-shield-halved" style="color:#f97316;margin-right:4px"></i>' +
      'PowerShell script — runs hidden on client. Output returned here. SUPER_ADMIN only. Timeout: 30s.' +
      '</div>' +
      '<textarea id="r-script-ta" spellcheck="false" style="width:100%;height:220px;background:var(--rc-bg,#05080f);' +
      'border:1px solid var(--rc-border,#1e293b);border-radius:8px;color:var(--rc-text);' +
      'font-family:\'JetBrains Mono\',monospace;font-size:12px;line-height:1.6;padding:12px;' +
      'resize:vertical;box-sizing:border-box;outline:none;" ' +
      'placeholder="# Example&#10;Write-Output &quot;Hello from $(hostname)&quot;&#10;Get-Process | Select-Object Name,CPU | Sort-Object CPU -Descending | Select-Object -First 10"></textarea>' +
      '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">' +
      '<button class="r-btn-sm neutral" onclick="document.getElementById(\'' + ovId + '\').remove()">Cancel</button>' +
      '<button class="r-btn-sm" style="background:#f97316;color:#000;border-color:#f97316;font-weight:600;" ' +
      'onclick="rSubmitScript(\'' + esc(target) + '\',\'' + esc(createdBy) + '\',\'' + ovId + '\')">' +
      '<i class="fa-solid fa-play" style="margin-right:5px"></i>Execute</button>' +
      '</div></div></div>';
    ov.addEventListener('click', function (ev) { if (ev.target === ov) ov.remove(); });
    document.body.appendChild(ov);
    setTimeout(function () { var ta = $r('r-script-ta'); if (ta) ta.focus(); }, 80);
  };

  window.rSubmitScript = function (target, createdBy, ovId) {
    if (!RS.supa) { rToast('Supabase not ready', 'error'); return; }
    var ta = $r('r-script-ta');
    var script = (ta ? ta.value : '').trim();
    if (!script) { rToast('Script cannot be empty', 'warn'); return; }
    rInsertCmd({
      target_machine: target,
      type: 'RUN_SCRIPT',
      status: 'PENDING',
      created_at: new Date().toISOString(),
      created_by: createdBy,
      payload: { script: script }
    }).then(function (r) {
      if (rCmdFail(r)) return;
      rCmdFeedback('Script sent to ' + target);
      var ov = $r(ovId); if (ov) ov.remove();
      if (typeof renderCommands === 'function') renderCommands();
    }).catch(function (e) { rToast('Error: ' + (e.message || e), 'error'); });
  };

  window.rSendBroadcast = function () {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    var command = ($r('r-broadcast-inp') || {}).value || '';
    if (!command) { rToast('Enter broadcast command', 'warn'); return; }
    var online = Object.values(RS.devices).filter(function (d) { return d._status === 'online'; });
    if (!online.length) { rToast('No online machines', 'warn'); return; }
    if (!RS.supa) { rToast('Supabase not ready', 'error'); return; }
    var user = RS.currentUser;
    var cmdUp = command.toUpperCase();
    var createdBy = user ? user.email : 'admin';
    var nowIso = new Date().toISOString();
    var supaRows = online.map(function (d) {
      return {
        target_machine: d.id,
        type: cmdUp,
        status: 'PENDING',
        is_broadcast: true,
        created_at: nowIso,
        created_by: createdBy
      };
    });
    rInsertCmd(supaRows).then(function (r) {
      if (rCmdFail(r)) return;
      rToast('Broadcast → ' + online.length + ' machine(s)', 'success');
      var inp = $r('r-broadcast-inp');
      if (inp) inp.value = '';
      renderCommands();
    }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  // ── ANNOUNCEMENT RICH EDITOR HELPERS ────────────────────────
  window.rAnnFmt = function (cmd) {
    document.execCommand(cmd, false, null);
  };
  window.rAnnColor = function (color) {
    document.execCommand('foreColor', false, color);
  };
  // Save selection before font dropdown steals focus
  window.rAnnSaveSelection = function () {
    var sel = window.getSelection && window.getSelection();
    if (sel && sel.rangeCount > 0) {
      window._annSavedRange = sel.getRangeAt(0).cloneRange();
    }
  };
  window.rAnnFont = function (fontName) {
    if (!fontName) return;
    var ed = $r('r-announce-inp');
    if (!ed) return;
    ed.focus();
    // Restore selection that was lost when dropdown opened
    if (window._annSavedRange) {
      var sel = window.getSelection();
      if (sel) { sel.removeAllRanges(); sel.addRange(window._annSavedRange); }
      window._annSavedRange = null;
    }
    document.execCommand('fontName', false, fontName);
    // Reset dropdown back to placeholder
    var fsel = $r('r-ann-font-sel');
    if (fsel) fsel.selectedIndex = 0;
  };
  window.rAnnToggleEmoji = function () {
    var p = $r('r-ann-emoji-picker');
    if (!p) return;
    p.style.display = p.style.display === 'flex' ? 'none' : 'flex';
  };
  window.rAnnEmoji = function (emoji) {
    var ed = $r('r-announce-inp');
    if (!ed) return;
    ed.focus();
    document.execCommand('insertText', false, emoji);
    var p = $r('r-ann-emoji-picker');
    if (p) p.style.display = 'none';
  };

  // ── ANNOUNCEMENT ────────────────────────────────────────────
  window.rSendAnnouncement = function () {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    var ed = $r('r-announce-inp');
    var message = ed ? ed.innerHTML : '';
    var textCheck = ed ? (ed.textContent || ed.innerText || '').trim() : '';
    if (!textCheck) { rToast('Enter an announcement message', 'warn'); return; }
    if (!RS.supa) { rToast('Supabase not ready', 'error'); return; }
    var hoursEl = $r('r-announce-hours');
    var hours = hoursEl ? parseInt(hoursEl.value, 10) : 24;
    if (!hours || hours < 1) { rToast('Duration must be at least 1 hour', 'warn'); return; }
    var user = RS.currentUser;
    var now = new Date();
    var exp = new Date(now.getTime() + hours * 60 * 60 * 1000);
    RS.supa.from('announcements').insert({
      message: message,
      broadcast_at: now.toISOString(),
      expires_at: exp.toISOString(),
      broadcast_by: user ? user.email : 'admin'
    }).then(function () {
      rToast('📢 Announcement sent — active for ' + hours + ' hour(s)', 'success');
      if (ed) ed.innerHTML = '';
    }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  // ── DASHBOARD BANNER (Admin Console → every open Rasumi Apps, live) ──
  var _rBbImg = null;
  window.rBbKind = function () {
    var img = (document.querySelector('input[name="r-bb-kind"]:checked') || {}).value === 'image';
    var t = $r('r-bb-text-row'), i = $r('r-bb-image-row');
    if (t) t.style.display = img ? 'none' : ''; if (i) i.style.display = img ? '' : 'none';
  };
  window.rBbImage = function (input) {
    _rBbImg = null; var pv = $r('r-bb-preview'); if (pv) pv.innerHTML = '';
    var f = input.files && input.files[0]; if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      var img = new Image();
      img.onload = function () {
        // same as the Rasumi Apps composer: fixed-height banner, stored at 120px tall (crisp on HiDPI)
        var s = Math.min(1, 120 / img.height), w = Math.max(1, Math.round(img.width * s)), h = Math.max(1, Math.round(img.height * s));
        var c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h);
        _rBbImg = c.toDataURL('image/jpeg', 0.85);
        if (pv) pv.innerHTML = '<img src="' + _rBbImg + '" style="height:48px;border-radius:4px">';
      };
      img.src = rd.result;
    };
    rd.readAsDataURL(f);
  };
  window.rBbStatus = function () {
    var el = $r('r-bb-status'); if (!el || !RS.supa) return;
    var ex = $r('r-bb-exp');
    if (ex && !ex.value) { var d = new Date(Date.now() + 24 * 3600 * 1000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); ex.value = d.toISOString().slice(0, 16); }
    RS.supa.rpc('get_active_dashboard_banner').then(function (r) {
      var b = (r && r.data) || {};
      el.innerHTML = b.kind
        ? '<span style="color:#34d399">● Live now:</span> ' + (b.kind === 'image' ? 'image banner' : '"' + esc(b.message || '') + '"') + ' — until ' + esc(new Date(b.expires_at).toLocaleString('en-GB'))
        : 'No banner live right now.';
    }).catch(function () { el.textContent = 'Could not read the current banner.'; });
  };
  window.rBbSend = function () {
    if (RS.userRole !== 'superadmin' || !RS.supa) { rToast('Super admin only', 'warn'); return; }
    var kind = (document.querySelector('input[name="r-bb-kind"]:checked') || {}).value || 'text';
    var msg = (($r('r-bb-msg') || {}).value || '').trim();
    var exv = ($r('r-bb-exp') || {}).value;
    if (!exv) { rToast('Set an expiry date / time', 'warn'); return; }
    if (kind === 'text' && !msg) { rToast('Enter a message', 'warn'); return; }
    if (kind === 'image' && !_rBbImg) { rToast('Choose an image', 'warn'); return; }
    RS.supa.rpc('rpc_dashboard_banner_broadcast', {
      p_kind: kind, p_message: kind === 'text' ? msg : null, p_image_data: kind === 'image' ? _rBbImg : null,
      p_expires_at: new Date(exv).toISOString()
    }).then(function (r) {
      if (r.error) throw new Error(r.error.message);
      if (r.data && r.data.success === false) { rToast(r.data.reason || 'Could not broadcast', 'error'); return; }
      rToast('📣 Banner is live on every open Rasumi Apps', 'success');
      var m = $r('r-bb-msg'); if (m) m.value = ''; var c = $r('r-bb-cnt'); if (c) c.textContent = '0';
      rBbStatus();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };
  window.rBbClear = function () {
    if (RS.userRole !== 'superadmin' || !RS.supa) { rToast('Super admin only', 'warn'); return; }
    RS.supa.rpc('rpc_dashboard_banner_clear').then(function (r) {
      if (r.error) throw new Error(r.error.message);
      rToast('Banner taken down', 'success'); rBbStatus();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };

  // ── AUTO TIPS (rotating login-screen tips) ──────────────────
  var _R_TIP_APPS = ['PO Mailer', 'Vibes Automation', 'Store Mngmnt', 'Scanify', 'Renamer HQ', 'FV Branch', 'PDF Splitter', 'PDF Studio', 'Quick Rename'];
  function _rTipAppOpts(sel) {
    return '<option value=""' + (!sel ? ' selected' : '') + '>All users</option>' + _R_TIP_APPS.map(function (a) {
      return '<option value="' + esc(a) + '"' + (sel === a ? ' selected' : '') + '>' + esc(a) + ' only</option>';
    }).join('');
  }
  window.rTipsLoad = function () {
    var box = $r('r-tips-list'); if (!box || !RS.supa) return;
    RS.supa.rpc('app_tips_admin_list', {}).then(function (res) {
      box = $r('r-tips-list'); if (!box) return;
      if (res.error) { box.innerHTML = '<div class="r-empty" style="color:#f87171">' + esc(res.error.message || 'Not authorized') + '</div>'; return; }
      var d = res.data || {}, tips = d.tips || [];
      var en = $r('r-tips-enabled'); if (en) { en.checked = !!d.enabled; en.disabled = !_canWrite(); }
      var meta = $r('r-tips-meta');
      if (meta) meta.textContent = tips.filter(function (t) { return t.active; }).length + ' active of ' + tips.length + ' · last posted ' + (d.last_posted_at ? new Date(d.last_posted_at).toLocaleString('en-GB', {day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit'}) : 'never');
      if (!tips.length) { box.innerHTML = '<div class="r-empty">No tips yet</div>'; return; }
      var w = _canWrite();
      box.innerHTML = '<div style="max-height:260px;overflow:auto;border:1px solid var(--rc-border);border-radius:8px">' + tips.map(function (t, i) {
        return '<div style="display:flex;align-items:center;gap:8px;padding:6px 10px;border-top:' + (i ? '1px solid var(--rc-border)' : 'none') + ';opacity:' + (t.active ? 1 : 0.45) + '">' +
          '<span style="width:22px;color:var(--rc-text-dim);font-size:11px;text-align:right">' + (i + 1) + '</span>' +
          '<span style="flex:1;font-size:12px;line-height:1.4">' + esc(t.message) + '</span>' +
          (w ? '<select class="r-filter-input" style="width:140px;font-size:11px;padding:3px 6px" title="Who sees this tip" onchange="rTipApp(' + t.id + ',this.value)">' + _rTipAppOpts(t.app) + '</select>' :
               '<span style="font-size:10px;color:var(--rc-text-dim)">' + esc(t.app || 'All users') + '</span>') +
          (w ? '<button class="r-btn-sm" title="Move up" onclick="rTipMove(' + t.id + ',-1)">▲</button>' +
               '<button class="r-btn-sm" title="Move down" onclick="rTipMove(' + t.id + ',1)">▼</button>' +
               '<button class="r-btn-sm" title="' + (t.active ? 'Disable' : 'Enable') + '" onclick="rTipActive(' + t.id + ',' + (t.active ? 'false' : 'true') + ')">' + (t.active ? 'On' : 'Off') + '</button>' +
               '<button class="r-btn-sm" title="Edit" onclick="rTipEdit(' + t.id + ')">Edit</button>' +
               '<button class="r-btn-sm" title="Delete" onclick="rTipDel(' + t.id + ')">' + _ico('ui/delete') + '</button>' : '') +
          '</div>';
      }).join('') + '</div>';
      window._rTips = tips;
    });
  };
  function _rTipCall(fn, args, okMsg) {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    RS.supa.rpc(fn, args).then(function (res) {
      if (res.error) { rToast('Error: ' + res.error.message, 'error'); return; }
      if (okMsg) rToast(okMsg, 'success');
      window.rTipsLoad();
    });
  }
  window.rTipsToggle = function (on) { _rTipCall('app_tips_admin_set_enabled', { p_enabled: !!on }, on ? 'Auto tips ON' : 'Auto tips OFF'); };
  window.rTipAdd = function () {
    var el = $r('r-tip-new'), v = el ? el.value.trim() : '';
    if (!v) { rToast('Type a tip first', 'warn'); return; }
    var ap = $r('r-tip-new-app');
    _rTipCall('app_tips_admin_save', { p_id: null, p_message: v, p_active: true, p_app: ap && ap.value ? ap.value : null }, 'Tip added');
    if (el) el.value = '';
  };
  window.rTipMove = function (id, dir) { _rTipCall('app_tips_admin_move', { p_id: id, p_dir: dir }); };
  window.rTipActive = function (id, on) {
    var t = (window._rTips || []).filter(function (x) { return x.id === id; })[0]; if (!t) return;
    _rTipCall('app_tips_admin_save', { p_id: id, p_message: t.message, p_active: !!on, p_app: t.app || null });
  };
  window.rTipApp = function (id, app) {
    var t = (window._rTips || []).filter(function (x) { return x.id === id; })[0]; if (!t) return;
    _rTipCall('app_tips_admin_save', { p_id: id, p_message: t.message, p_active: t.active, p_app: app || null }, 'Tip audience updated');
  };
  window.rTipEdit = async function (id) {
    var t = (window._rTips || []).filter(function (x) { return x.id === id; })[0]; if (!t) return;
    var v = await rAsk('Edit tip (max 240 characters):', t.message, { maxLength: 240 });
    if (v == null) return; v = v.trim();
    if (!v) { rToast('Tip cannot be empty', 'warn'); return; }
    _rTipCall('app_tips_admin_save', { p_id: id, p_message: v.slice(0, 240), p_active: t.active, p_app: t.app || null }, 'Tip updated');
  };
  window.rTipDel = async function (id) {
    if (!await rConfirm('Delete this tip?')) return;
    _rTipCall('app_tips_admin_delete', { p_id: id }, 'Tip deleted');
  };

  // ── ALERTS ─────────────────────────────────────────────────
  function renderAlerts() {
    var devs = Object.values(RS.devices);
    var offline = devs.filter(function (d) { return d._status === 'offline'; });
    var stale = devs.filter(function (d) { return d._status === 'stale'; });
    var view = $r('r-view-area');
    if (!view) return;

    var appOpts = [
      'Renamer HQ', 'FV Branch', 'PDF Splitter',
      'PDF Studio', 'Quick Rename', 'Scanify', 'VIBES'
    ].map(function (a) {
      return '<option value="' + esc(a) + '">' + esc(a) + '</option>';
    }).join('');

    var html =
      '<div class="r-panel">' +
      '<div class="r-panel-hdr">' +
      '<h3><i class="fa-solid fa-triangle-exclamation"></i> Active Alerts</h3>' +
      '<div class="r-filter-bar">' +
      '<select class="r-filter-sel" id="ae-app-filter" onchange="rLoadAppErrors()" title="App errors: app">' +
      '<option value="">All Apps</option>' + appOpts +
      '</select>' +
      '<select class="r-filter-sel" id="ae-fix-filter" onchange="rLoadAppErrors()" title="App errors: status">' +
      '<option value="unfixed">Unfixed Only</option>' +
      '<option value="">All (incl. Fixed)</option>' +
      '<option value="fixed">Fixed Only</option>' +
      '</select>' +
      '<button class="r-btn-sm" id="r-alerts-refresh" onclick="rAlertsRefresh(this)" title="Reload every list on this page"><i class="fa-solid fa-rotate"></i> Refresh</button>' +
      '</div>' +
      '</div>';

    // ── PERSISTENT ADMIN NOTIFICATIONS ──
    html += '<div class="r-alert-section"><div class="r-alert-section-title ' + (_nt.p1 ? 'err' : 'warn') + '">' +
      '<i class="fa-solid fa-bell"></i> Admin Notifications (<span id="r-nt-count">' + _ntTitleHtml() + '</span>)' +
      '<span id="r-nt-wa" style="margin-left:auto;display:inline-flex">' + _ntWaHtml() + '</span></div>' +
      '<div id="r-nt-auto">' + _ntAutoHtml() + '</div>' +
      '<div id="r-nt-page" data-ll="1">' + _ntRows(30, true) + '</div></div>';

    // ── SYSTEM ALERTS (proactive monitoring) ──
    if (_sysAlerts.length > 0) {
      var critCount = _sysAlerts.filter(function (a) { return a.lvl === 'CRITICAL'; }).length;
      html += '<div class="r-alert-section">' +
        '<div class="r-alert-section-title ' + (critCount ? 'err' : 'warn') + '">' +
        '<i class="fa-solid fa-satellite-dish"></i> Proactive Monitoring Alerts (' + _sysAlerts.length + ' recent' + (critCount ? ', ' + critCount + ' CRITICAL' : '') + ')' +
        ' <button class="r-btn-sm" style="margin-left:8px;font-size:10px" onclick="window._rClearSysAlerts()">Clear All</button>' +
        '</div>';
      for (var ai = 0; ai < Math.min(_sysAlerts.length, 20); ai++) {
        var sa = _sysAlerts[ai];
        var isCrit = sa.lvl === 'CRITICAL';
        var saCol = isCrit ? 'var(--rc-red,#ef4444)' : 'var(--rc-warn,#f59e0b)';
        var saIcon = isCrit ? 'fa-circle-exclamation' : 'fa-triangle-exclamation';
        html +=
          '<div class="r-alert-item ' + (isCrit ? 'err' : 'warn') + '" style="display:flex;align-items:flex-start;gap:10px;padding:8px 12px">' +
          '<i class="fa-solid ' + saIcon + '" style="color:' + saCol + ';margin-top:2px;flex-shrink:0"></i>' +
          '<div style="flex:1">' +
          '<div style="font-size:11px;font-weight:600;color:' + saCol + '">' + esc(sa.lvl) + ' — ' + esc(sa.machine) + '</div>' +
          '<div style="font-size:11px;color:var(--text-muted);margin-top:2px">' + esc(sa.msg) + '</div>' +
          '<div style="font-size:10px;color:var(--text-muted);opacity:0.6;margin-top:3px">' + _fmtTime(sa.ts) + '</div>' +
          '</div></div>';
      }
      html += '</div>';
    }

    // ── VIBES errors ──
    if (RS.unresolvedVibes > 0) {
      html += '<div class="r-alert-section"><div class="r-alert-section-title err"><i class="fa-solid fa-bug"></i> Unresolved VIBES Errors (' + RS.unresolvedVibes + ')</div>' +
        '<div class="r-alert-item err">' + RS.unresolvedVibes + ' error(s) pending resolution.' +
        ' <button class="r-btn-sm" onclick="rNav(\'r-vibes\')">Open VIBES Monitor →</button></div></div>';
    }

    // ── VIBES Skipped Docs section ──
    html += '<div class="r-alert-section">' +
      '<div class="r-alert-section-title warn"><i class="fa-solid fa-file-circle-xmark"></i> VIBES Skipped Docs ' +
      '(<span id="vs-count">—</span> unresolved)</div>' +
      '<div id="vs-results"><div class="r-loading"><span class="r-spin"></span> Loading…</div></div>' +
      '</div>';

    // ── App errors section (loaded separately via rLoadAppErrors) ──
    html += '<div class="r-alert-section">' +
      '<div class="r-alert-section-title err"><i class="fa-solid fa-circle-exclamation"></i> App Errors — All 7 Apps ' +
      '(<span id="ae-count">' + RS.unresolvedAppErrors + '</span> unfixed)</div>' +
      '<div id="ae-results"><div class="r-loading"><span class="r-spin"></span> Loading…</div></div>' +
      '</div>';

    html += '</div>'; // close r-panel
    view.innerHTML = html;

    // Load every list on open (App errors used to wait for a click)
    _loadVibesSkipped();
    window.rLoadAppErrors();
  }

  // Every other "Refresh" button (PO Mailer tabs, portal status, fleet, e-Tender ...): the icon spins and the button is
  // disabled from the click until its panel has re-rendered (min 0.5 s, max 15 s), so all Refresh buttons behave alike.
  if (!window._rRefreshSpin) {
    window._rRefreshSpin = true;
    document.addEventListener('click', function (e) {
      var b = e.target && e.target.closest && e.target.closest('#rasumi-container button.r-btn-sm');
      // buttons with an id run their own busy state (Alerts page, device health): left alone
      if (!b || b.id || b.disabled || b.getAttribute('data-spin')) return;
      if (!/^\s*Refresh\b/i.test(b.textContent || '')) return;
      var ic = b.querySelector('.fa-rotate');
      if (!ic) { b.insertAdjacentHTML('afterbegin', '<i class="fa-solid fa-rotate"></i> '); ic = b.querySelector('.fa-rotate'); }
      var area = b.closest('.r-panel') || $r('r-view-area') || document.body, t0 = Date.now(), done = false, mo;
      b.setAttribute('data-spin', '1'); ic.classList.add('fa-spin');
      setTimeout(function () { if (!done) b.disabled = true; }, 0);        // after the button's own onclick has run
      function stop() {
        if (done) return; done = true; if (mo) mo.disconnect();
        setTimeout(function () { ic.classList.remove('fa-spin'); b.disabled = false; b.removeAttribute('data-spin'); }, Math.max(0, 500 - (Date.now() - t0)));
      }
      try { mo = new MutationObserver(function (list) { if (list.some(function (m) { return !b.contains(m.target); })) stop(); }); mo.observe(area, { childList: true, subtree: true }); } catch (x) { }
      setTimeout(stop, 15000);
    }, true);
  }

  // One Refresh for the whole Alerts page: notifications, store settings, WhatsApp switch, VIBES skipped docs, app
  // errors. The button spins and is disabled until every list is back, the same as the other Refresh buttons.
  window.rAlertsRefresh = function (btn) {
    btn = btn || $r('r-alerts-refresh');
    if (btn && btn.disabled) return;
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-rotate fa-spin"></i> Refreshing'; }
    var vs = $r('vs-results'); if (vs) vs.innerHTML = '<div class="r-loading"><span class="r-spin"></span> Loading…</div>';
    _ntWaLoad();
    var t0 = Date.now();
    var jobs = [_ntLoad(), _loadVibesSkipped(), window.rLoadAppErrors()].map(function (p) { return Promise.resolve(p).catch(function () { }); });
    Promise.all(jobs).then(function () {
      setTimeout(function () {               // keep the spin visible for at least 0.5 s so a fast reload still shows
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-rotate"></i> Refresh'; }
        rToast('Alerts refreshed', 'success', 1800);
      }, Math.max(0, 500 - (Date.now() - t0)));
    });
  };

  // Metadata for each skip category
  var _SKIP_META = {
    amount_unresolved: {
      label: 'Amount Unresolved',
      faultColor: 'var(--neon-amber)',
      badge: 'r-badge-warn',
      cause: 'INTEGRITY CHECK FAILED — amount field mismatch detected between local record and portal entry. No system fault. Bot operation nominal. ADMIN: manual cross-check required. CLEAR after operator confirms.'
    },
    folder_not_found: {
      label: 'Folder Not Found',
      faultColor: 'var(--neon-amber)',
      badge: 'r-badge-warn',
      cause: 'LOCAL PATH RESOLUTION FAILED — scanner base returned no matching directory for target tuntutan. DO identifier mismatch or folder not provisioned. No system fault. ADMIN: verify folder exists in scanner root. CLEAR if confirmed non-existent or already handled.'
    },
    row_skip_portal_lag: {
      label: 'Portal Unresponsive',
      faultColor: 'var(--neon-red)',
      badge: 'r-badge-err',
      cause: 'PORTAL RESPONSE TIMEOUT — bot exhausted max-retry sequence on Kemaskini Invois click. Portal failed to acknowledge within threshold window. Suspected: network congestion or portal server overload. ADMIN: REQUEUE bot to retry affected rows.'
    },
    batch_skip: {
      label: 'Batch Skip',
      faultColor: 'var(--neon-amber)',
      badge: 'r-badge-warn',
      cause: 'AGENT TERMINATED BATCH CYCLE — zero uploadable invoice rows found in JS execution context. Root vectors: [1] portal already holds payload (manual upload by operator), [2] session retry quota exhausted for all rows, [3] portal AJAX failed to hydrate invoice array. Bot process nominal — no fault. ADMIN: verify portal state. If docs present → CLEAR. If docs absent → REQUEUE bot.'
    }
  };

  function _loadVibesSkipped() {
    if (!RS.supa) return;
    var box = document.getElementById('vs-results');
    var cnt = document.getElementById('vs-count');
    if (!box) return;
    return RS.supa.from('vibes_errors')
      .select('*')
      .in('error_type', ['amount_unresolved', 'folder_not_found', 'row_skip_portal_lag', 'batch_skip'])
      .eq('resolved', false)
      .order('timestamp', { ascending: false })
      .limit(2000)
      .then(function (res) {
        var rows = res.data || [];
        if (cnt) cnt.textContent = rows.length;
        if (!rows.length) {
          box.innerHTML = '<div class="r-empty">Zero exceptions detected. All tuntutan integrity checks verified.</div>';
          return;
        }

        // Group: hostname → error_type → [rows]
        var deviceMap = {};
        var deviceOrder = [];
        rows.forEach(function (e) {
          var host = _canonHost(e.hostname) || '—';
          var etype = e.error_type || 'batch_skip';
          if (!deviceMap[host]) { deviceMap[host] = {}; deviceOrder.push(host); }
          if (!deviceMap[host][etype]) deviceMap[host][etype] = [];
          deviceMap[host][etype].push(e);
        });

        window._vDevEtypeIds = {};
        var html = '';
        deviceOrder.forEach(function (host) {
          var etypeMap = deviceMap[host];
          var totalDev = Object.values(etypeMap).reduce(function (s, a) { return s + a.length; }, 0);
          // Collect ALL ids for this device (for device-level Clear All)
          var allDevIds = [];
          Object.values(etypeMap).forEach(function (arr) {
            arr.forEach(function (r) { allDevIds.push(String(r.id)); });
          });
          var devKey = host.replace(/[^a-z0-9]/gi, '_');

          // Build per-etype IDs map for dropdown-filtered Clear All
          var etypeIdsMap = { all: allDevIds };
          Object.keys(etypeMap).forEach(function (et) {
            etypeIdsMap[et] = etypeMap[et].map(function (r) { return String(r.id); });
          });
          window._vDevEtypeIds[devKey] = etypeIdsMap;

          // Build dropdown options (All Issues + one per etype present)
          var dropOpts = '<option value="all">All Issues</option>';
          Object.keys(etypeMap).forEach(function (et) {
            var lbl = (_SKIP_META[et] || {}).label || et;
            dropOpts += '<option value="' + et + '">' + esc(lbl) + '</option>';
          });

          // Date from the most recent entry across all error types for this device
          var latestTs = null;
          Object.values(etypeMap).forEach(function (arr) {
            arr.forEach(function (r) {
              if (r.timestamp && (!latestTs || r.timestamp > latestTs)) latestTs = r.timestamp;
            });
          });
          var dateLabel = latestTs ? new Date(latestTs).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';

          // Wrap entire device section for targeted slide-out
          html += '<div id="vdev-' + devKey + '">';

          // Date separator above device group
          html +=
            '<div style="padding:8px 14px 3px;font-size:10px;font-weight:600;letter-spacing:1.5px;' +
            'color:rgba(255,255,255,0.3);border-top:1px solid rgba(255,255,255,0.05);margin-top:4px">' +
            dateLabel.replace(/\//g, '/') +
            '</div>';

          // Device header — dropdown filter + Clear All
          html +=
            '<div style="display:flex;align-items:center;gap:8px;padding:5px 14px 5px;' +
            'background:rgba(255,255,255,0.03);border-bottom:1px solid rgba(255,255,255,0.05)">' +
            '<i class="fa-solid fa-server" style="font-size:10px;color:var(--neon-cyan,#E8956F)"></i>' +
            '<span style="font-size:12px;font-weight:600;color:var(--neon-cyan,#E8956F)">' + esc(host) + '</span>' +
            '<span style="font-size:11px;color:var(--text-muted)">' + totalDev + ' item(s)</span>' +
            '<select id="vdsel-' + devKey + '" class="r-filter-sel sm" style="margin-left:auto">' +
            dropOpts +
            '</select>' +
            '<button class="r-btn-sm" onclick="rClearDeviceByType(this,\'' + devKey + '\')">' + _ico('ui/clear') + ' Clear All</button>' +
            '</div>';

          // One summary row per error type — entire row is clickable
          Object.keys(etypeMap).forEach(function (etype) {
            var grpRows = etypeMap[etype];
            var meta = _SKIP_META[etype] || _SKIP_META['batch_skip'];
            var gKey = (host + '_' + etype).replace(/[^a-z0-9]/gi, '_');

            // ── Build expanded content ──────────────────────────────
            // Count unique tuntutan (patient_ic) — NOT total rows
            var _tCountSet = {};
            grpRows.forEach(function (e) { _tCountSet[e.patient_ic || '—'] = 1; });
            var uniqueTuntutanCount = Object.keys(_tCountSet).length;

            var listHtml = '<div style="margin-top:8px;border-top:1px solid rgba(255,255,255,0.06);padding-top:6px">';

            if (etype === 'row_skip_portal_lag') {
              // ── PORTAL LAG: group by tuntutan → show invoice rows ──
              var tMap = {}, tOrder = [];
              grpRows.forEach(function (e) {
                var t = e.patient_ic || '—';
                if (!tMap[t]) { tMap[t] = []; tOrder.push(t); }
                tMap[t].push(e);
              });

              tOrder.forEach(function (tuntutan) {
                var tRows = tMap[tuntutan];
                var rowCount = tRows.length;
                var tKey = (gKey + '_' + tuntutan).replace(/[^a-z0-9]/gi, '_');
                var tIds = tRows.map(function (r) { return String(r.id); });
                // Extract batch_no from the first row's detail JSON; fall back to run_id
                var firstDet = {};
                try { firstDet = typeof tRows[0].detail === 'string' ? JSON.parse(tRows[0].detail) : (tRows[0].detail || {}); } catch (x) { }
                var batchDisplay = firstDet.batch_no || tRows[0].run_id || '—';

                // Tuntutan sub-header — clickable to expand/collapse detail
                listHtml +=
                  '<div style="padding:6px 8px;background:rgba(255,255,255,0.025);border-radius:4px;margin-bottom:4px;cursor:pointer" ' +
                  'onclick="(function(el){var d=document.getElementById(\'vtd-' + tKey + '\');var o=d.style.display!==\'none\';d.style.display=o?\'none\':\'\';var a=el.querySelector(\'.vt-arr\');if(a)a.textContent=o?\'▼\':\'▲\';})(this)">' +
                  '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px">' +
                  '<span style="color:var(--text-muted)">No. Tuntutan:</span>' +
                  '<span style="font-family:monospace;color:var(--neon-cyan,#E8956F)">' + esc(tuntutan) + '</span>' +
                  '<span style="color:rgba(255,255,255,0.2)">|</span>' +
                  '<span style="color:var(--text-muted)">Batch:</span>' +
                  '<span style="font-family:monospace;color:var(--rc-text,#f9fafb)">' + esc(String(batchDisplay).length > 30 ? String(batchDisplay).substring(0, 30) + '…' : batchDisplay) + '</span>' +
                  '<span style="color:rgba(255,255,255,0.2)">|</span>' +
                  '<span style="color:var(--neon-red,#ef4444)">Issues:</span>' +
                  '<span style="color:var(--rc-text,#f9fafb)">Kemaskini Invois button unclickable (' + rowCount + ' row' + (rowCount > 1 ? 's' : '') + ')</span>' +
                  '<span class="vt-arr" style="color:var(--text-muted);font-size:10px;margin-left:4px">▼</span>' +
                  '<button class="r-btn-sm" style="margin-left:auto;font-size:10px" ' +
                  'onclick="event.stopPropagation();rResolveSkipGroup(' + JSON.stringify(tIds) + ',this)">' + _ico('ui/clear') + ' Clear</button>' +
                  '</div>' +
                  '<div id="vtd-' + tKey + '" style="display:none">' +
                  // Invoice rows table
                  '<table style="width:100%;font-size:11px;border-collapse:collapse;margin-top:5px">' +
                  '<thead><tr style="color:var(--text-muted);font-size:10px;border-bottom:1px solid rgba(255,255,255,0.07)">' +
                  '<th style="text-align:left;padding:2px 8px;font-weight:500;width:50px">BIL</th>' +
                  '<th style="text-align:left;padding:2px 8px;font-weight:500">Invoice</th>' +
                  '<th style="text-align:left;padding:2px 8px;font-weight:500">Time</th>' +
                  '</tr></thead><tbody>';

                tRows.forEach(function (e, idx) {
                  var rowId = 'vskrow-' + String(e.id).replace(/[^a-z0-9]/gi, '_');
                  // Extract invoice_no and bil from detail JSON or message
                  var invNo = '—';
                  var bilVal = idx + 1;
                  try {
                    var det = typeof e.detail === 'string' ? JSON.parse(e.detail) : (e.detail || {});
                    invNo = det.invoice_no || '';
                    if (det.bil != null) bilVal = det.bil;
                  } catch (x) { }
                  if (!invNo) {
                    var mParse = (e.message || '').match(/Row\s+(\S+)\s+skipped/);
                    if (mParse) invNo = mParse[1];
                  }
                  var timeOnly = e.timestamp ? new Date(e.timestamp).toLocaleTimeString('en-US') : '—';
                  listHtml +=
                    '<tr id="' + rowId + '" style="border-top:1px solid rgba(255,255,255,0.03)">' +
                    '<td style="padding:3px 8px;color:var(--text-muted)">' + bilVal + '</td>' +
                    '<td style="padding:3px 8px;font-family:monospace">' + esc(invNo) + '</td>' +
                    '<td style="padding:3px 8px;color:var(--text-muted)">' + esc(timeOnly) + '</td>' +
                    '</tr>';
                });

                listHtml += '</tbody></table></div></div>';
              });

            } else {
              // ── OTHER TYPES: group by tuntutan → sub-header + detail table ──
              var tMap2 = {}, tOrder2 = [];
              grpRows.forEach(function (e) {
                var t = e.patient_ic || '—';
                if (!tMap2[t]) { tMap2[t] = []; tOrder2.push(t); }
                tMap2[t].push(e);
              });

              tOrder2.forEach(function (tuntutan) {
                var tRows2 = tMap2[tuntutan];
                var rowCount2 = tRows2.length;
                var tIds2 = tRows2.map(function (r) { return String(r.id); });
                var tKey2 = (gKey + '_' + tuntutan).replace(/[^a-z0-9]/gi, '_');
                // amount_unresolved → BIL | Invoice | Time (same as portal unresponsive, no Info)
                // folder_not_found  → Invoice | Info | Time
                // batch_skip        → Info | Time
                var showBilCol = (etype === 'amount_unresolved');
                var showInvCol = (etype === 'amount_unresolved' || etype === 'folder_not_found');
                var showInfoCol = (etype !== 'amount_unresolved');

                // Per-etype issue description (mirrors Portal Unresponsive "Kemaskini Invois..." format)
                var _issueDesc = {
                  amount_unresolved: 'Amount field mismatch',
                  folder_not_found: 'Local path unresolved',
                  batch_skip: 'No uploadable rows found'
                };
                var issueText2 = (_issueDesc[etype] || meta.label) + ' (' + rowCount2 + ' row' + (rowCount2 > 1 ? 's' : '') + ')';

                // For amount_unresolved: show truncated message as Info (replaces Batch field)
                var firstMsg2 = tRows2[0].message || '';
                var infoSnippet2 = showBilCol
                  ? '<span style="color:var(--text-muted)">Info:</span>' +
                  '<span style="color:var(--rc-text,#f9fafb)">' + esc(firstMsg2.length > 45 ? firstMsg2.substring(0, 45) + '…' : firstMsg2) + '</span>' +
                  '<span style="color:rgba(255,255,255,0.2)">|</span>'
                  : '';

                // Tuntutan sub-header — clickable to expand/collapse detail
                listHtml +=
                  '<div style="padding:6px 8px;background:rgba(255,255,255,0.025);border-radius:4px;margin-bottom:4px;cursor:pointer" ' +
                  'onclick="(function(el){var d=document.getElementById(\'vtd-' + tKey2 + '\');var o=d.style.display!==\'none\';d.style.display=o?\'none\':\'\';var a=el.querySelector(\'.vt-arr\');if(a)a.textContent=o?\'▼\':\'▲\';})(this)">' +
                  '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px">' +
                  '<span style="color:var(--text-muted)">No. Tuntutan:</span>' +
                  '<span style="font-family:monospace;color:var(--neon-cyan,#E8956F)">' + esc(tuntutan) + '</span>' +
                  '<span style="color:rgba(255,255,255,0.2)">|</span>' +
                  infoSnippet2 +
                  '<span style="color:' + meta.faultColor + '">Issues:</span>' +
                  '<span style="color:var(--rc-text,#f9fafb)">' + esc(issueText2) + '</span>' +
                  '<span class="vt-arr" style="color:var(--text-muted);font-size:10px;margin-left:4px">▼</span>' +
                  '<button class="r-btn-sm" style="margin-left:auto;font-size:10px" ' +
                  'onclick="event.stopPropagation();rResolveSkipGroup(' + JSON.stringify(tIds2) + ',this)">' + _ico('ui/clear') + ' Clear</button>' +
                  '</div>' +
                  '<div id="vtd-' + tKey2 + '" style="display:none">' +
                  '<table style="width:100%;font-size:11px;border-collapse:collapse;margin-top:5px">' +
                  '<thead><tr style="color:var(--text-muted);font-size:10px;border-bottom:1px solid rgba(255,255,255,0.07)">' +
                  (showBilCol ? '<th style="text-align:left;padding:2px 8px;font-weight:500;width:50px">BIL</th>' : '') +
                  (showInvCol ? '<th style="text-align:left;padding:2px 8px;font-weight:500">Invoice</th>' : '') +
                  (showInfoCol ? '<th style="text-align:left;padding:2px 8px;font-weight:500">Info</th>' : '') +
                  '<th style="text-align:left;padding:2px 8px;font-weight:500">Time</th>' +
                  '<th style="width:32px"></th>' +
                  '</tr></thead><tbody>';

                tRows2.forEach(function (e, idx2) {
                  var rowId = 'vskrow-' + String(e.id).replace(/[^a-z0-9]/gi, '_');
                  var det2 = {};
                  try { det2 = typeof e.detail === 'string' ? JSON.parse(e.detail) : (e.detail || {}); } catch (x) { }
                  var invNo2 = det2.invoice_no || (function () { var m = (e.message || '').match(/INV\s+(\S+)/i); return m ? m[1] : '—'; })();
                  var info2 = (function () { var m = e.message || ''; return m.length > 60 ? m.substring(0, 60) + '…' : m; })();
                  var timeOnly2 = e.timestamp ? new Date(e.timestamp).toLocaleTimeString('en-US') : '—';
                  listHtml +=
                    '<tr id="' + rowId + '" style="border-top:1px solid rgba(255,255,255,0.03)">' +
                    (showBilCol ? '<td style="padding:3px 8px;color:var(--text-muted)">' + (idx2 + 1) + '</td>' : '') +
                    (showInvCol ? '<td style="padding:3px 8px;font-family:monospace">' + esc(invNo2) + '</td>' : '') +
                    (showInfoCol ? '<td style="padding:3px 8px;color:var(--text-muted)">' + esc(info2) + '</td>' : '') +
                    '<td style="padding:3px 8px;color:var(--text-muted)">' + esc(timeOnly2) + '</td>' +
                    '<td style="padding:3px 8px;text-align:right">' +
                    '<button class="r-btn-sm" style="font-size:10px" onclick="event.stopPropagation();rResolveSkip(\'' + esc(String(e.id)) + '\',this,\'' + rowId + '\')">' + _ico('ui/check') + '</button>' +
                    '</td></tr>';
                });

                listHtml += '</tbody></table></div></div>';
              });
            }

            listHtml +=
              '<div style="font-size:11px;color:var(--neon-amber,#f59e0b);padding:8px 8px 2px;line-height:1.6;font-family:\'JetBrains Mono\',Consolas,monospace;opacity:0.85">' +
              '// ' + esc(meta.cause) + '</div>' +
              '</div>';

            // Clickable summary row — click anywhere to expand
            html +=
              '<div id="vetype-' + gKey + '" class="r-alert-item" style="border-left:3px solid ' + meta.faultColor + ';padding:7px 14px;cursor:pointer" ' +
              'onclick="(function(el){' +
              'var d=document.getElementById(\'vsg-' + gKey + '\');' +
              'var o=d.style.display!==\'none\';' +
              'd.style.display=o?\'none\':\'\';' +
              'var arr=el.querySelector(\'.vs-arr\');if(arr)arr.textContent=o?\'▼\':\'▲\';' +
              '})(this)">' +
              '<div style="display:flex;align-items:center;gap:8px;width:100%;pointer-events:none">' +
              '<span class="r-badge ' + meta.badge + '" style="font-size:10px;min-width:120px;justify-content:center">' + esc(meta.label) + '</span>' +
              '<span class="r-muted-sm">' + uniqueTuntutanCount + ' tuntutan</span>' +
              '<span class="vs-arr r-muted-sm" style="margin-left:auto">▼</span>' +
              '</div>' +
              '<div id="vsg-' + gKey + '" style="display:none" onclick="event.stopPropagation()">' + listHtml + '</div>' +
              '</div>';
          });
          html += '</div>'; // close vdev-{devKey} wrapper
        });

        box.innerHTML = html;
      }).catch(function (err) {
        if (box) box.innerHTML = '<div class="r-empty">Fetch failed: ' + esc(err.message) + '</div>';
      });
  }

  // Animate element slide-out then hide; calls cb when done
  function _slideOut(el, cb) {
    if (!el) { if (cb) cb(); return; }
    el.style.overflow = 'hidden';
    el.style.maxHeight = el.scrollHeight + 'px';
    el.style.opacity = '1';
    el.style.transition = 'max-height 0.32s ease, opacity 0.22s ease, margin 0.32s ease, padding 0.32s ease';
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        el.style.maxHeight = '0';
        el.style.opacity = '0';
        el.style.marginTop = '0';
        el.style.marginBottom = '0';
        el.style.paddingTop = '0';
        el.style.paddingBottom = '0';
        setTimeout(function () {
          el.style.display = 'none';
          if (cb) cb();
        }, 340);
      });
    });
  }

  // Clear All with dropdown filter — slide out matched elements then resolve in Supabase
  window.rClearDeviceByType = function (btn, devKey) {
    var sel = document.getElementById('vdsel-' + devKey);
    var chosen = sel ? sel.value : 'all';
    var etypeIdsMap = (window._vDevEtypeIds || {})[devKey] || {};
    var ids = chosen === 'all' ? (etypeIdsMap.all || []) : (etypeIdsMap[chosen] || []);
    if (!ids.length) return;
    if (btn) { btn.disabled = true; btn.textContent = '…'; }

    RS.supa.from('vibes_errors')
      .update({ resolved: true, fix_status: 'fixed' })
      .in('id', ids.map(Number))
      .then(function (res) {
        if (res && res.error) {
          rToast('Error: ' + res.error.message, 'error');
          if (btn) { btn.disabled = false; btn.innerHTML = _ico('ui/clear') + ' Clear All'; }
          return;
        }
        rToast('Resolved ' + ids.length + ' item(s)', 'ok');
        if (chosen === 'all') {
          // Slide out entire device block then reload
          var devEl = document.getElementById('vdev-' + devKey);
          _slideOut(devEl, function () { _loadVibesSkipped(); });
        } else {
          // Slide out just the targeted etype row
          var etypeEl = document.getElementById('vetype-' + devKey + '_' + chosen);
          _slideOut(etypeEl, function () {
            // Remove that option from the select
            if (sel) {
              for (var i = 0; i < sel.options.length; i++) {
                if (sel.options[i].value === chosen) { sel.remove(i); break; }
              }
              // If no more specific types remain, slide out device and reload
              if (sel.options.length <= 1) {
                var devEl2 = document.getElementById('vdev-' + devKey);
                _slideOut(devEl2, function () { _loadVibesSkipped(); });
              } else {
                sel.value = 'all';
                // Update stored all-IDs to exclude cleared ones
                if (window._vDevEtypeIds && window._vDevEtypeIds[devKey]) {
                  delete window._vDevEtypeIds[devKey][chosen];
                  var remaining = [];
                  Object.keys(window._vDevEtypeIds[devKey]).forEach(function (k) {
                    if (k !== 'all') remaining = remaining.concat(window._vDevEtypeIds[devKey][k]);
                  });
                  window._vDevEtypeIds[devKey].all = remaining;
                }
              }
            }
          });
        }
      }).catch(function (e) {
        rToast('Failed: ' + e.message, 'error');
        if (btn) { btn.disabled = false; btn.innerHTML = _ico('ui/clear') + ' Clear All'; }
      });
  };

  window.rResolveSkipGroup = function (ids, btn) {
    if (!RS.supa || !ids || !ids.length) return;
    if (btn) { btn.disabled = true; btn.textContent = '…'; }
    RS.supa.from('vibes_errors')
      .update({ resolved: true, fix_status: 'fixed' })
      .in('id', ids.map(Number))
      .then(function (res) {
        if (res && res.error) {
          rToast('Error: ' + res.error.message, 'error');
          if (btn) { btn.disabled = false; btn.innerHTML = _ico('ui/clear') + ' Clear All'; }
          return;
        }
        rToast('Resolved ' + ids.length + ' item(s)', 'ok');
        _loadVibesSkipped();
      }).catch(function (e) {
        rToast('Failed: ' + e.message, 'error');
        if (btn) { btn.disabled = false; btn.innerHTML = _ico('ui/clear') + ' Clear All'; }
      });
  };

  window.rResolveSkip = function (id, btn, rowId) {
    if (!RS.supa || !id) return;
    if (btn) { btn.disabled = true; btn.textContent = '…'; }
    RS.supa.from('vibes_errors')
      .update({ resolved: true, fix_status: 'fixed' })
      .eq('id', id)
      .then(function (res) {
        if (res && res.error) {
          rToast('Error: ' + res.error.message, 'error');
          if (btn) { btn.disabled = false; btn.innerHTML = _ico('ui/check'); }
          return;
        }
        rToast('Marked resolved', 'ok');
        // Hide the individual row without full reload
        if (rowId) {
          var row = document.getElementById(rowId);
          if (row) row.style.display = 'none';
        } else {
          _loadVibesSkipped();
        }
      }).catch(function (e) {
        rToast('Failed: ' + e.message, 'error');
        if (btn) { btn.disabled = false; btn.innerHTML = _ico('ui/check'); }
      });
  };

  // Helper: format 48h remaining countdown
  function _fmt48h(ts) {
    if (!ts) return '';
    var d = ts.toDate ? ts.toDate() : new Date(ts.seconds ? ts.seconds * 1000 : ts);
    var deadline = new Date(d.getTime() + 48 * 3600 * 1000);
    var remaining = deadline - Date.now();
    if (remaining <= 0) return '<span class="r-muted-sm">deleting soon…</span>';
    var h = Math.floor(remaining / 3600000);
    var m = Math.floor((remaining % 3600000) / 60000);
    return '<span class="r-muted-sm">auto-delete in ' + h + 'h ' + m + 'm</span>';
  }

  // ── App Errors — detail row helper ────────────────────────────
  function _errDetailRow(label, value) {
    return '<div style="background:rgba(255,255,255,0.02);border:1px solid var(--rc-border,#374151);border-radius:4px;padding:8px 10px">' +
      '<div style="font-size:9px;color:var(--rc-text-dim,#6b7280);letter-spacing:1px;margin-bottom:3px">' + label.toUpperCase() + '</div>' +
      '<div style="font-size:12px;color:var(--rc-text,#f9fafb)">' + value + '</div>' +
      '</div>';
  }

  // ── Toggle expanded error text ──────────────────────────────────
  window.rToggleErrExpand = function (safeId) {
    var shortEl = $r('r-err-short-' + safeId);
    var fullEl = $r('r-err-full-' + safeId);
    var togBtn = $r('r-err-tog-' + safeId);
    if (!shortEl || !fullEl) return;
    var expanded = fullEl.style.display !== 'none';
    fullEl.style.display = expanded ? 'none' : '';
    shortEl.style.display = expanded ? '' : 'none';
    if (togBtn) togBtn.textContent = expanded ? '▼ show full' : '▲ collapse';
  };

  // ── Open detail modal for an app error ─────────────────────────
  window.rOpenAppDetails = function (id) {
    var e = _appErrorCache[id];
    if (!e) { rToast('Error not cached — reload list', 'warn'); return; }
    var title = $r('r-modal-title');
    var body = $r('r-modal-body');
    var footer = $r('r-modal-footer');
    if (!body) return;

    if (title) title.innerHTML = '<i class="fa-solid fa-bug" style="color:var(--rc-red,#ef4444)"></i> ' +
      esc(e.app_name || 'App Error') + ' &mdash; <code style="font-size:11px">' + esc(e.hostname || '?') + '</code>';

    var isFixed = e.fix_status === 'fixed';
    var statusBadge = isFixed
      ? '<span class="r-badge r-badge-ok">FIXED</span>'
      : '<span class="r-badge r-badge-err">UNFIXED</span>';

    var fullMsg = e.error_msg || '—';

    body.innerHTML =
      // Status + host header
      '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:14px;padding-bottom:12px;border-bottom:1px solid var(--rc-border,#374151)">' +
      statusBadge +
      '<strong style="font-size:13px;color:var(--rc-text,#f9fafb)">' + esc(e.app_name || '?') + '</strong>' +
      '<span style="color:var(--rc-text-dim,#9ca3af);font-size:11px">on</span>' +
      '<code style="background:rgba(217,119,87,0.08);padding:2px 7px;border-radius:3px;color:var(--rc-cyan,#D97757);font-size:12px">' + esc(e.hostname || '?') + '</code>' +
      '<span style="color:var(--rc-text-dim,#9ca3af);font-size:11px">×' + (e.recur_count || 1) + ' occurrence(s)</span>' +
      '</div>' +

      // Error message block (full, scrollable)
      '<div style="margin-bottom:12px">' +
      '<div style="font-size:10px;color:var(--rc-text-dim,#9ca3af);letter-spacing:1px;margin-bottom:5px;font-weight:600">FULL ERROR MESSAGE</div>' +
      '<pre style="background:rgba(239,68,68,0.06);border:1px solid rgba(239,68,68,0.25);border-radius:4px;padding:10px 12px;margin:0;font-size:11px;color:#fca5a5;white-space:pre-wrap;word-break:break-all;max-height:280px;overflow-y:auto;font-family:\'JetBrains Mono\',Consolas,monospace;line-height:1.5">' + esc(fullMsg) + '</pre>' +
      '</div>' +

      // Root cause
      (e.root_cause ?
        '<div style="margin-bottom:12px">' +
        '<div style="font-size:10px;color:var(--rc-text-dim,#9ca3af);letter-spacing:1px;margin-bottom:5px;font-weight:600">ROOT CAUSE</div>' +
        '<div style="background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.25);border-radius:4px;padding:10px 12px;font-size:12px;color:#fcd34d;line-height:1.5">' + esc(e.root_cause) + '</div>' +
        '</div>'
        : '') +

      // Metadata grid
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px">' +
      _errDetailRow('Occurrences', (e.recur_count || 1) + 'x') +
      _errDetailRow('Error ID', '<code style="font-size:10px;word-break:break-all">' + esc(e._id || e.id || '?') + '</code>') +
      _errDetailRow('First Seen', fmtTs(e.first_seen)) +
      _errDetailRow('Last Seen', fmtTs(e.last_seen)) +
      '</div>' +

      // Fix info
      (isFixed ?
        '<div style="background:rgba(16,185,129,0.06);border:1px solid rgba(16,185,129,0.25);border-radius:4px;padding:10px 12px;font-size:12px">' +
        '<div style="color:var(--rc-green,#10b981);font-weight:700;margin-bottom:4px"><i class="fa-solid fa-circle-check"></i> Marked fixed by ' + esc(e.fixed_by || '?') + ' at ' + fmtTs(e.fixed_at) + '</div>' +
        (e.fix_note ? '<div style="color:#d1fae5;margin-top:4px;font-size:11px">' + esc(e.fix_note) + '</div>' : '') +
        '</div>'
        : '<div style="background:rgba(239,68,68,0.06);border:1px solid rgba(239,68,68,0.2);border-radius:4px;padding:8px 12px;font-size:11px;color:#fca5a5"><i class="fa-solid fa-clock"></i> Not yet resolved — use the button below to mark as fixed after resolving.</div>');

    var fixId = esc(e._id || e.id || '');
    var fixHost = esc(e.hostname || '');
    if (footer) footer.innerHTML = !isFixed
      ? '<button style="background:rgba(239,68,68,0.18);border:1px solid rgba(239,68,68,0.6);color:#fca5a5;border-radius:4px;padding:8px 18px;font-size:12px;font-weight:700;cursor:pointer;font-family:inherit;letter-spacing:0.5px" onclick="rModalClose();rOpenAppFix(\'' + fixId + '\',\'' + fixHost + '\')"><i class="fa-solid fa-circle-check"></i> Mark as Fixed</button>' +
      '<button class="r-btn-sm" onclick="rModalClose()">Close</button>'
      : '<button class="r-btn-sm" onclick="rModalClose()">Close</button>';

    rModalOpen();
  };

  window.rLoadAppErrors = function () {
    var appFilter = ($r('ae-app-filter') || {}).value || '';
    var fixFilter = ($r('ae-fix-filter') || {}).value;
    if (fixFilter === undefined) fixFilter = 'unfixed';
    var box = $r('ae-results');
    var cntEl = $r('ae-count');
    if (!box) return;
    if (!RS.supa) { box.innerHTML = '<div class="r-empty">Supabase not ready</div>'; return; }
    box.innerHTML = '<div class="r-loading"><span class="r-spin"></span> Loading…</div>';

    var supaQ = RS.supa.from('app_errors').select('*').order('last_seen', { ascending: false }).limit(100);
    if (fixFilter) supaQ = supaQ.eq('fix_status', fixFilter);
    if (appFilter) supaQ = supaQ.eq('app_name', appFilter);

    return supaQ.then(function (res) {
      if (res.error) { box.innerHTML = errBox(res.error.message); return; }
      var docs = (res.data || []).map(function (d) {
        return Object.assign({ _id: d.id, _host: d.hostname }, d);
      });

      var unfixedCount = docs.filter(function (d) { return d.fix_status === 'unfixed'; }).length;
      if (cntEl) cntEl.textContent = unfixedCount;

      if (!docs.length) { box.innerHTML = '<div class="r-empty">No app errors match</div>'; return; }

      var rows = docs.map(function (e) {
        // Cache for detail modal
        _appErrorCache[e._id] = e;

        var isFixed = e.fix_status === 'fixed';
        var rowCls = isFixed ? 'r-alert-item ok' : 'r-alert-item err';
        var badge = isFixed
          ? '<span class="r-badge r-badge-ok">FIXED</span>'
          : '<span class="r-badge r-badge-err">UNFIXED</span>';

        var lifecycle = '';
        if (isFixed && e.fixed_at) {
          lifecycle = _fmt48h(e.fixed_at);
        } else if (!isFixed && e.last_seen) {
          var ls = new Date(e.last_seen);
          if (Date.now() - ls > 24 * 3600 * 1000) lifecycle = _fmt48h(e.last_seen);
        }

        var firstSeen = fmtTs(e.first_seen);
        var lastSeen = fmtTs(e.last_seen);

        // Collapsible error message block
        var msgLines = (e.error_msg || '').split('\n');
        var shortMsg = msgLines.slice(0, 2).join('\n');
        var hasMore = msgLines.length > 2;
        var safeId = String(e._id).replace(/[^a-zA-Z0-9_-]/g, '_');

        var errorBlock =
          '<div style="margin-top:8px">' +
          '<pre id="r-err-short-' + safeId + '" style="margin:0;font-size:11px;color:#fca5a5;white-space:pre-wrap;word-break:break-all;font-family:\'JetBrains Mono\',Consolas,monospace;background:rgba(239,68,68,0.05);border:1px solid rgba(239,68,68,0.15);border-radius:3px;padding:6px 8px;line-height:1.5">' + esc(shortMsg) + '</pre>' +
          (hasMore ? '<pre id="r-err-full-' + safeId + '" style="display:none;margin:0;font-size:11px;color:#fca5a5;white-space:pre-wrap;word-break:break-all;font-family:\'JetBrains Mono\',Consolas,monospace;background:rgba(239,68,68,0.05);border:1px solid rgba(239,68,68,0.15);border-radius:3px;padding:6px 8px;line-height:1.5">' + esc(e.error_msg || '') + '</pre>' : '') +
          (hasMore ? '<button id="r-err-tog-' + safeId + '" onclick="rToggleErrExpand(\'' + safeId + '\')" style="background:none;border:none;color:var(--rc-text-dim,#9ca3af);font-size:10px;cursor:pointer;padding:3px 0 0;letter-spacing:0.5px;font-family:inherit">▼ show full (' + (msgLines.length - 2) + ' more lines)</button>' : '') +
          '</div>';

        // Action buttons
        var detailBtn = '<button onclick="rOpenAppDetails(\'' + esc(e._id) + '\')" style="background:rgba(217,119,87,0.08);border:1px solid rgba(217,119,87,0.3);color:var(--rc-cyan,#D97757);border-radius:4px;padding:5px 11px;font-size:11px;cursor:pointer;font-family:inherit;white-space:nowrap" onmouseover="this.style.background=\'rgba(217,119,87,0.16)\'" onmouseout="this.style.background=\'rgba(217,119,87,0.08)\'"><i class="fa-solid fa-magnifying-glass"></i> Details</button>';
        var fixBtn = !isFixed
          ? '<button onclick="rOpenAppFix(\'' + esc(e._id) + '\',\'' + esc(e._host) + '\')" style="background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.5);color:#fca5a5;border-radius:4px;padding:5px 12px;font-size:11px;font-weight:700;cursor:pointer;font-family:inherit;white-space:nowrap" onmouseover="this.style.background=\'rgba(239,68,68,0.28)\'" onmouseout="this.style.background=\'rgba(239,68,68,0.15)\'"><i class="fa-solid fa-circle-check"></i> Mark Fixed</button>'
          : '<span style="font-size:11px;color:var(--rc-green,#10b981)"><i class="fa-solid fa-circle-check"></i> Fixed by ' + esc(e.fixed_by || '?') + '</span>';

        return '<div class="' + rowCls + '" style="flex-direction:column;align-items:flex-start;gap:6px;padding:12px 16px">' +
          // Header row: badge, app, hostname, count, lifecycle, action buttons
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;width:100%">' +
          badge +
          '<strong style="font-size:13px">' + esc(e.app_name || '?') + '</strong>' +
          '<span class="r-muted-sm">on</span>' +
          '<code style="background:rgba(217,119,87,0.08);padding:2px 7px;border-radius:3px;color:var(--rc-cyan,#D97757);font-size:12px">' + esc(e._host) + '</code>' +
          '<span class="r-muted-sm">×' + (e.recur_count || 1) + '</span>' +
          lifecycle +
          '<div style="margin-left:auto;display:flex;gap:6px;align-items:center;flex-shrink:0">' + detailBtn + fixBtn + '</div>' +
          '</div>' +
          // Root cause — highlighted if present
          (e.root_cause ? '<div style="font-size:11px;background:rgba(245,158,11,0.08);border-left:2px solid rgba(245,158,11,0.6);padding:4px 8px;border-radius:0 3px 3px 0;color:#fcd34d"><i class="fa-solid fa-circle-exclamation"></i> ' + esc(e.root_cause) + '</div>' : '') +
          // Collapsible error message
          errorBlock +
          // Timestamps
          '<div class="r-muted-sm" style="font-size:10px">First: ' + firstSeen + ' &nbsp;|&nbsp; Last: ' + lastSeen + '</div>' +
          '</div>';
      }).join('');
      box.innerHTML = rows;
    }).catch(function (err) { box.innerHTML = errBox(err.message); });
  };

  window.rOpenAppFix = function (docId, hostname) {
    var body = $r('r-modal-body');
    var footer = $r('r-modal-footer');
    var title = $r('r-modal-title');
    if (!body) return;
    if (title) title.innerHTML = '<i class="fa-solid fa-circle-check" style="color:var(--rc-green,#10b981)"></i> Mark as Fixed';
    body.innerHTML =
      '<div class="r-fix-form">' +
      '<div class="r-fix-field">' +
      '<label style="font-size:11px;color:var(--rc-text-dim,#9ca3af);letter-spacing:0.5px">FIX NOTE <span style="color:#ef4444">*</span> <span style="opacity:0.6">(min 5 chars)</span></label>' +
      '<textarea id="r-appfix-note" rows="5" class="r-textarea" placeholder="Describe what was done to resolve this issue…" style="width:100%;box-sizing:border-box;margin-top:6px"></textarea>' +
      '</div>' +
      '<div style="margin-top:10px;padding:8px 10px;background:rgba(255,255,255,0.03);border-radius:4px;font-size:11px;color:var(--rc-text-dim,#9ca3af)">' +
      '<div><i class="fa-solid fa-server"></i> Device: <code>' + esc(hostname) + '</code></div>' +
      '<div style="margin-top:4px"><i class="fa-solid fa-fingerprint"></i> Error ID: <code style="font-size:10px">' + esc(docId) + '</code></div>' +
      '<div style="margin-top:6px;color:rgba(245,158,11,0.7)"><i class="fa-solid fa-clock"></i> This error will be auto-deleted 48h after marking as fixed.</div>' +
      '</div>' +
      '</div>';
    if (footer) footer.innerHTML =
      '<button class="r-btn-primary" onclick="rSubmitAppFix(\'' + esc(docId) + '\',\'' + esc(hostname) + '\')"><i class="fa-solid fa-circle-check"></i> Confirm Fixed</button>' +
      '<button class="r-btn-sm" onclick="rModalClose()">Cancel</button>';
    rModalOpen();
  };

  window.rSubmitAppFix = function (docId, hostname) {
    var note = ($r('r-appfix-note') || {}).value || '';
    if (note.trim().length < 5) { rToast('Fix note must be at least 5 characters', 'warn'); return; }
    if (!RS.supa) { rToast('Supabase not ready', 'error'); return; }
    var user = RS.currentUser;
    RS.supa.from('app_errors').update({
      fix_status: 'fixed',
      fix_note: note.trim(),
      fixed_by: user ? user.email : 'admin',
      fixed_at: new Date().toISOString()
    }).eq('id', docId).then(function (res) {
      if (res.error) { rToast('Error: ' + res.error.message, 'error'); return; }
      rToast('Marked as fixed — auto-deletes in 48h', 'success');
      rModalClose();
      rLoadAppErrors();
    }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  // ── RELEASE MANAGEMENT ────────────────────────────────────
  function renderReleaseMgmt() {
    var view = $r('r-view-area');
    if (!view) return;

    // Load current settings first, then render
    if (!RS.supa) {
      view.innerHTML = '<div class="r-panel"><div class="r-empty">Supabase not ready</div></div>';
      return;
    }

    function _buildUI(curVer, curUrl, curNotes, curSched, curBy, curTime, smtpEmail, smtpPass, statusBadge, isSyncing) {
      var parts = (curVer || '').split('.');
      var nextVer = (parts.length >= 2)
        ? parts[0] + '.' + (parseInt(parts[1] || '0') + 1)
        : '';

      var opac = isSyncing ? 'opacity:0.6;pointer-events:none;' : '';

      return '<div class="r-panel" style="' + opac + '">' +
        '<div class="r-panel-hdr">' +
        '<h3><i class="fa-solid fa-rocket"></i> Release Management</h3>' +
        '</div>' +

        // ── 2-column layout: left (version+smtp) | right (publish form) ──
        '<div style="display:grid;grid-template-columns:270px 1fr;gap:14px;align-items:start;margin-bottom:4px">' +

        // LEFT column — current version + smtp
        '<div style="background:var(--rc-bg2);border-radius:8px;padding:16px">' +
        '<div style="display:flex;align-items:center;gap:6px;margin-bottom:2px">' +
        '<span style="font-size:9px;font-weight:600;color:var(--rc-text-dim);text-transform:uppercase;letter-spacing:0.08em">version</span>' +
        statusBadge +
        '</div>' +
        '<div style="margin:2px 0 6px">' +
        '<span style="font-size:60px;font-weight:700;color:var(--cyan);line-height:1">' + esc(curVer) + '</span>' +
        '</div>' +
        '<div class="r-muted-sm">Released by: <b id="r-released-by-txt">' + esc(curBy) + '</b></div>' +
        '<div class="r-muted-sm">' + esc(curTime) + '</div>' +
        (curNotes ? '<div class="r-muted-sm" style="margin-top:4px">' + esc(curNotes) + '</div>' : '') +
        '<hr style="border:none;border-top:1px solid var(--rc-border);margin:12px 0">' +
        '<div style="display:flex;align-items:center;gap:6px;font-size:9px;font-weight:700;letter-spacing:0.12em;color:var(--rc-text-dim);text-transform:uppercase;margin-bottom:10px">' +
        '<i class="fa-solid fa-envelope-open-text" style="color:var(--rc-cyan)"></i> SMTP Config' +
        '<button onclick="rEditSmtp()" style="background:none;border:none;cursor:pointer;color:var(--rc-text-dim);font-size:10px;padding:2px;margin-left:4px" title="Edit SMTP"><i class="fa-solid fa-pencil"></i></button>' +
        '</div>' +
        '<div class="r-fix-field" style="margin-bottom:10px">' +
        '<label>Email</label>' +
        '<input id="smtp-email" class="r-filter-input" style="width:100%;pointer-events:none" tabindex="-1" placeholder="it.rasumigroup@gmail.com" value="' + esc(smtpEmail) + '" readonly oninput="rHandleSmtpInput()">' +
        '</div>' +
        '<div class="r-fix-field" style="margin-bottom:8px">' +
        '<label>Password <span class="r-muted-sm">(Google App Password)</span></label>' +
        '<input id="smtp-pass" type="password" class="r-filter-input" style="width:100%;pointer-events:none" tabindex="-1" placeholder="\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022" value="' + esc(smtpPass) + '" readonly oninput="rHandleSmtpInput()">' +
        '</div>' +
        '<span class="r-muted-sm" style="font-size:10px">Fetched by all machines \u2014 no env var needed</span>' +
        '</div>' +

        // RIGHT column — publish form
        '<div style="background:var(--rc-bg2);border-radius:8px;padding:16px">' +
        '<div class="r-panel-hdr" style="margin-top:0"><h3>Publish New Version</h3></div>' +
        '<div class="r-fix-form">' +
        '<div style="margin-bottom:12px">' +
        '<span style="font-size:10px;font-weight:600;color:var(--rc-text-dim);text-transform:uppercase;letter-spacing:0.06em">Current URL</span>' +
        '<input id="rel-cur-url" style="display:block;width:100%;background:none;border:none;outline:none;color:var(--rc-text-dim);font-size:11px;font-family:monospace;padding:3px 0;cursor:default;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" tabindex="-1" readonly value="' + esc(curUrl) + '">' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:155px 1fr;gap:10px;margin-bottom:0">' +
        '<div class="r-fix-field" style="margin-bottom:0">' +
        '<div id="rel-version-warn" style="font-size:10px;color:#ef4444;margin-bottom:4px;font-family:monospace;display:none"></div>' +
        '<label>New Version <span class="r-required">*</span></label>' +
        '<input id="rel-version" class="r-filter-input" placeholder="e.g. ' + esc(nextVer) + '" style="width:100%" value="" oninput="rClearFieldWarn(\'rel-version-warn\'); rCheckReleaseForm()">' +
        '</div>' +
        '<div class="r-fix-field" style="margin-bottom:0">' +
        '<div id="rel-url-warn" style="font-size:10px;color:#ef4444;margin-bottom:4px;font-family:monospace;display:none"></div>' +
        '<label>New Version URL <span class="r-required">*</span></label>' +
        '<input id="rel-url" class="r-filter-input" style="width:100%" placeholder="https://drive.usercontent.google.com/download?id=..." value="" oninput="rClearFieldWarn(\'rel-url-warn\'); rCheckReleaseForm()">' +
        '</div>' +
        '</div>' +
        '<div class="r-fix-field" style="margin-top:12px">' +
        '<label>Release Notes</label>' +
        '<textarea id="rel-notes" rows="3" class="r-textarea" placeholder="What\'s new in this version\u2026"></textarea>' +
        '</div>' +
        '<div class="r-fix-field" style="margin-bottom:0">' +
        '<label><i class="fa-solid fa-clock"></i> Scheduled Release Time <span class="r-muted-sm">(optional)</span></label>' +
        '<div style="display:flex;align-items:center;gap:8px">' +
        '<input id="rel-sched" type="datetime-local" class="r-filter-input" style="width:170px;flex-shrink:0" value="" oninput="rCheckReleaseForm()">' +
        '<button id="btn-deploy" class="r-btn-primary" style="width:100px;flex-shrink:0;height:30px;box-sizing:border-box;padding:0" onclick="rPublishRelease()"><i class="fa-solid fa-rocket"></i> Deploy</button>' +
        '<button id="btn-cancel" class="r-btn-sm" style="width:100px;flex-shrink:0;height:30px;box-sizing:border-box;padding:0" onclick="rCancelScheduled()" title="Cancel scheduled time">Cancel</button>' +
        '</div>' +
        '<div class="r-muted-sm" style="margin-top:4px">Update prompts are triggered instantly when a new version is released.</div>' +
        '</div>' +
        '</div>' +
        '</div>' +

        '</div>' +

        // ── Section A: Targeted Release ───────────────────────────
        '<div class="r-panel-hdr" style="margin-top:8px">' +
        '<h3><i class="fa-solid fa-bullseye"></i> Targeted Release</h3>' +
        '</div>' +
        '<div class="r-fix-form" style="margin-bottom:24px">' +
        '<div class="r-muted-sm" style="margin-bottom:10px">' +
        'Push a specific version to selected devices only. Overrides global release — other devices are unaffected.' +
        '</div>' +
        '<div style="position:relative;margin-bottom:12px" id="tr-dropdown-wrap">' +
        '<button id="tr-dropdown-btn" class="r-filter-input" style="width:300px;text-align:left;cursor:pointer;display:flex;align-items:center;gap:8px" onclick="rToggleDeviceDropdown(event)">' +
        '<span id="tr-selected-count" style="flex:1">Select devices…</span>' +
        '<i class="fa-solid fa-chevron-down" style="opacity:0.5;font-size:10px;flex-shrink:0"></i>' +
        '</button>' +
        '<div id="tr-dropdown-panel" style="display:none;position:absolute;top:calc(100% + 4px);left:0;z-index:9999;background:#0f1520;border:1px solid #2a3550;border-radius:8px;width:380px;box-shadow:0 12px 40px rgba(0,0,0,0.85)">' +
        '<div style="padding:8px 8px 0">' +
        '<input id="tr-filter" class="r-filter-input" style="width:100%;box-sizing:border-box" placeholder="Search hostname…" oninput="rFilterTargetDevices()" onclick="event.stopPropagation()">' +
        '</div>' +
        '<div style="display:flex;gap:6px;padding:6px 8px 8px;align-items:center;flex-wrap:wrap">' +
        '<button class="r-btn-sm" style="font-size:10px" onclick="rSelectAllTargetDevices(true)">Select All</button>' +
        '<button class="r-btn-sm" style="font-size:10px" onclick="rSelectAllTargetDevices(false)">Deselect All</button>' +
        '<div style="position:relative" id="tr-filtby-wrap">' +
        '<button id="tr-filtby-btn" class="r-btn-sm" style="font-size:10px" onclick="rToggleTrFilterBy(event)">Filter by <i class="fa-solid fa-chevron-down" style="font-size:8px;margin-left:2px"></i></button>' +
        '<div id="tr-filtby-menu" style="display:none;position:absolute;top:calc(100% + 4px);left:0;z-index:10001;background:#0f1520;border:1px solid #2a3550;border-radius:6px;min-width:130px;box-shadow:0 8px 24px rgba(0,0,0,0.7);overflow:hidden">' +
        '<div class="tr-filtby-opt" onclick="rSetTrFilterBy(\'branch\')" style="padding:8px 12px;font-size:11px;cursor:pointer;display:flex;align-items:center;gap:8px"><i class="fa-solid fa-building" style="width:12px;opacity:0.6"></i> By Branch</div>' +
        '<div class="tr-filtby-opt" onclick="rSetTrFilterBy(\'version\')" style="padding:8px 12px;font-size:11px;cursor:pointer;display:flex;align-items:center;gap:8px"><i class="fa-solid fa-code-branch" style="width:12px;opacity:0.6"></i> By Version</div>' +
        '<div class="tr-filtby-opt" onclick="rSetTrFilterBy(\'status\')" style="padding:8px 12px;font-size:11px;cursor:pointer;display:flex;align-items:center;gap:8px"><i class="fa-solid fa-circle-dot" style="width:12px;opacity:0.6"></i> By Status</div>' +
        '</div>' +
        '</div>' +
        '<div style="position:relative;display:none" id="tr-filtval-wrap">' +
        '<button id="tr-filtval-btn" class="r-btn-sm" style="font-size:10px" onclick="rToggleTrFilterVal(event)">All <i class="fa-solid fa-chevron-down" style="font-size:8px;margin-left:2px"></i></button>' +
        '<div id="tr-filtval-menu" style="display:none;position:absolute;top:calc(100% + 4px);left:0;z-index:10001;background:#0f1520;border:1px solid #2a3550;border-radius:6px;min-width:130px;max-height:200px;overflow-y:auto;box-shadow:0 8px 24px rgba(0,0,0,0.7)"></div>' +
        '</div>' +
        '<button id="tr-filt-clear" class="r-btn-sm" style="font-size:10px;display:none;color:#ef4444;border-color:#ef4444" onclick="rClearTrFilter()"><i class="fa-solid fa-xmark"></i> Clear</button>' +
        '</div>' +
        '<div id="tr-device-table" style="max-height:260px;overflow-y:auto;border-top:1px solid var(--rc-border)">' +
        '<div class="r-empty" style="padding:16px;font-size:12px">Loading devices…</div>' +
        '</div>' +
        '</div>' +
        '</div>' +
        '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px">' +
        '<div class="r-fix-field" style="margin-bottom:0">' +
        '<label>Target Version <span class="r-required">*</span></label>' +
        '<input id="tr-version" class="r-filter-input" style="width:120px" placeholder="e.g. 10.5">' +
        '</div>' +
        '<div class="r-fix-field" style="flex:1;min-width:240px;margin-bottom:0">' +
        '<label>Override URL <span class="r-muted-sm">(leave empty to reuse current global URL)</span></label>' +
        '<input id="tr-url" class="r-filter-input" style="width:100%" placeholder="Leave empty → use current global URL">' +
        '</div>' +
        '<div class="r-fix-field" style="flex:1;min-width:200px;margin-bottom:0">' +
        '<label>Notes <span class="r-muted-sm">(optional)</span></label>' +
        '<input id="tr-notes" class="r-filter-input" style="width:100%" placeholder="e.g. Beta test — internal only">' +
        '</div>' +
        '</div>' +
        '<button class="r-btn-primary" onclick="rPushTargetedRelease()">' +
        '<i class="fa-solid fa-bullseye"></i> Push to Selected Devices' +
        '</button>' +
        '</div>' +

        // ── Section B: Fleet Version Status ───────────────────────
        '<div class="r-panel-hdr" style="margin-top:0">' +
        '<h3><i class="fa-solid fa-layer-group"></i> Fleet Version Status</h3>' +
        '<button class="r-btn-sm" onclick="rRefreshFleetStatus()"><i class="fa-solid fa-rotate"></i> Refresh</button>' +
        '</div>' +
        '<div id="r-fleet-version-table" style="margin-bottom:8px">' +
        '<div class="r-empty" style="padding:16px;font-size:12px">Loading…</div>' +
        '</div>' +

        '</div>';
    }

    // 1. Render UI instantly (from cache if available)
    if (RS.appSettingsCache) {
      var c = RS.appSettingsCache;
      var cVer = c.latest_version || '—';
      var cUrl = c.update_url || '—';
      var cNotes = c.release_notes || '';
      var cSched = c.scheduled_at || '';
      var cBy = c.released_by || '—';
      var cTime = c.updated_at ? fmtTs(c.updated_at) : '—';

      var nowD = new Date();
      var cBadge = '';
      if (cSched) {
        var cD = new Date(cSched);
        cBadge = cD > nowD
          ? '<span class="r-badge r-badge-warn"><i class="fa-solid fa-clock"></i> Scheduled: ' + fmtTs(cSched) + '</span>'
          : '<span class="r-badge r-badge-ok"><i class="fa-solid fa-check"></i> Released</span>';
      } else if (cVer !== '—') {
        cBadge = '<span class="r-badge r-badge-ok r-live-blink"><i class="fa-solid fa-check"></i> Live</span>';
      }

      var syncBadge = '<span class="r-badge" style="background:transparent;border:1px solid var(--rc-text-dim);color:var(--rc-text-dim);margin-left:8px;font-size:9px;"><i class="fa-solid fa-arrows-rotate fa-spin"></i> Syncing...</span>';
      view.innerHTML = _buildUI(cVer, cUrl, cNotes, cSched, cBy, cTime, c.smtp_email || 'it.rasumigroup@gmail.com', c.smtp_app_password || '', cBadge + syncBadge, false);
      if (window.rCheckReleaseForm) rCheckReleaseForm();
    } else {
      var syncBadge = '<span class="r-badge" style="background:transparent;border:1px solid var(--rc-text-dim);color:var(--rc-text-dim)"><i class="fa-solid fa-arrows-rotate fa-spin"></i> Syncing...</span>';
      view.innerHTML = _buildUI('--', 'Fetching...', '', '', 'Loading...', 'Loading...', 'Loading...', '', syncBadge, true);
      if (window.rCheckReleaseForm) rCheckReleaseForm();
    }

    // 2. Fetch real data in background
    RS.supa.from('app_settings').select('*').order('id', { ascending: true }).limit(1).then(function (res) {
      if (RS.route !== 'r-release') return; // User navigated away

      var cur = (res.data || [])[0] || {};
      RS.appSettingsCache = cur; // Update global cache
      var curVer = cur.latest_version || '—';
      var curUrl = cur.update_url || '—';
      var curNotes = cur.release_notes || '';
      var curSched = cur.scheduled_at || '';
      var curBy = cur.released_by || '—';
      var curTime = cur.updated_at ? fmtTs(cur.updated_at) : '—';
      var smtpEmail = cur.smtp_email || 'it.rasumigroup@gmail.com';
      var smtpPass = cur.smtp_app_password || '';

      // Status badge
      var now = new Date();
      var statusBadge = '';
      if (curSched) {
        var schedD = new Date(curSched);
        statusBadge = schedD > now
          ? '<span class="r-badge r-badge-warn"><i class="fa-solid fa-clock"></i> Scheduled: ' + fmtTs(curSched) + '</span>'
          : '<span class="r-badge r-badge-ok"><i class="fa-solid fa-check"></i> Released</span>';
      } else if (curVer !== '—') {
        statusBadge = '<span class="r-badge r-badge-ok r-live-blink"><i class="fa-solid fa-check"></i> Live</span>';
      }

      // Re-render with real data
      view.innerHTML = _buildUI(curVer, curUrl, curNotes, curSched, curBy, curTime, smtpEmail, smtpPass, statusBadge, false);
      if (window.rCheckReleaseForm) rCheckReleaseForm();
      window.rLoadSmtp();
      rRenderTargetDeviceTable();
      rRefreshFleetStatus();

      // If released_by is an email (old format), async-resolve to role+nickname
      if (curBy.includes('@') && RS.supa) {
        RS.supa.from('admin_users').select('role,nickname').eq('email', curBy).single()
          .then(function (res2) {
            if (RS.route !== 'r-release') return;
            if (res2.error || !res2.data) return;
            var nick = res2.data.nickname || '';
            var role = res2.data.role === 'superadmin' ? 'Super Admin' : 'Admin';
            var label = nick ? (role + ' ' + nick) : curBy;
            var el = document.getElementById('r-released-by-txt');
            if (el) el.textContent = label;
          }).catch(function () { });
      }

    }).catch(function (err) {
      if (RS.route === 'r-release') {
        view.innerHTML = '<div class="r-panel">' + errBox('Failed to load: ' + err.message) + '</div>';
      }
    });
  }

  // ── Inline field warning helpers ───────────────────────────────
  window.rShowFieldWarn = function (id, msg) {
    var el = document.getElementById(id);
    if (el) { el.textContent = String(msg).replace(/^\u26A0\uFE0F?\s*/, ''); el.insertAdjacentHTML('afterbegin', _ico('ui/warning') + ' '); el.style.display = 'block'; }
  };
  window.rClearFieldWarn = function (id) {
    var el = document.getElementById(id);
    if (el) { el.style.display = 'none'; el.textContent = ''; }
  };

  window.rCheckReleaseForm = function () {
    var vEl = $r('rel-version');
    var uEl = $r('rel-url');
    var sEl = $r('rel-sched');
    var bDep = $r('btn-deploy');
    var bCan = $r('btn-cancel');

    if (bDep && vEl && uEl) {
      if (vEl.value.trim() !== '' && uEl.value.trim() !== '') {
        bDep.style.opacity = '1';
        bDep.style.pointerEvents = 'auto';
      } else {
        bDep.style.opacity = '0.35';
        bDep.style.pointerEvents = 'none';
      }
    }

    if (bCan && sEl) {
      if (sEl.value.trim() !== '') {
        bCan.style.opacity = '1';
        bCan.style.pointerEvents = 'auto';
      } else {
        bCan.style.opacity = '0.35';
        bCan.style.pointerEvents = 'none';
      }
    }
  };

  window.rPublishRelease = async function () {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    var version = ($r('rel-version') || {}).value || '';
    var url = ($r('rel-url') || {}).value || '';
    var notes = ($r('rel-notes') || {}).value || '';
    var sched = ($r('rel-sched') || {}).value || '';
    var curUrl = ($r('rel-cur-url') || {}).value || '';

    // ── Version validation ──────────────────────────────────────
    if (!version.trim()) {
      rShowFieldWarn('rel-version-warn', '⚠ field cannot be empty — drop a version number');
      return;
    }
    if (!/^\d+\.\d+(\.\d+)?$/.test(version.trim())) {
      rShowFieldWarn('rel-version-warn', '⚠ invalid format — numeric only: 9.7, 10.0, 12.5.1');
      return;
    }
    // PCs only update when the version number goes UP - re-releasing the same number reaches nobody already on it.
    var _liveVer = String(((RS.appSettingsCache || {}).latest_version) || '').trim();
    if (_liveVer && /^\d+(\.\d+)*$/.test(_liveVer)) {
      var _cmp = (function (a, b) {
        var x = a.split('.').map(Number), y = b.split('.').map(Number);
        for (var i = 0; i < Math.max(x.length, y.length); i++) { var d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
        return 0;
      })(version.trim(), _liveVer);
      if (_cmp === 0) {
        rShowFieldWarn('rel-version-warn', '⚠ v' + _liveVer + ' is already live — PCs on it will NOT update. Bump the version (release.py) first.');
        return;
      }
      if (_cmp < 0 && !await rConfirm('v' + version.trim() + ' is LOWER than the live v' + _liveVer + '.\n\nThis is a rollback. Continue?')) return;
    }

    // ── URL validation ──────────────────────────────────────────
    if (!url.trim()) {
      rShowFieldWarn('rel-url-warn', '⚠ paste the download URL to proceed');
      return;
    }
    if (url.trim() === curUrl.trim() || url.trim() === '—') {
      rShowFieldWarn('rel-url-warn', '⚠ url already live — drop a new link for this release');
      return;
    }
    if (!url.includes('drive')) {
      rShowFieldWarn('rel-url-warn', '⚠ must be a google drive link');
      return;
    }

    var user = RS.currentUser;
    var payload = {
      id: 1,
      latest_version: version.trim(),
      update_url: rDriveDirect(url),
      release_notes: notes.trim() || null,
      released_by: (function () {
        var nick = RS.userNickname || '';
        var isSA = user && user.email && user.email.toLowerCase() === _SUPER_ADMIN_EMAIL;
        var role = isSA ? 'Super Admin' : 'Admin';
        return nick ? (role + ' ' + nick) : (user ? user.email : 'admin');
      })(),
      scheduled_at: sched ? new Date(sched).toISOString() : null,
      updated_at: new Date().toISOString()
    };

    var schedMsg = sched
      ? 'Scheduled for ' + new Date(sched).toLocaleString('ms-MY', { hour12: false })
      : 'Releasing immediately to all machines';



    RS.supa.from('app_settings').upsert(payload, { onConflict: 'id' }).then(function (res) {
      if (res.error) { rToast('Error: ' + res.error.message, 'error'); return; }
      rToast(
        sched
          ? 'Release scheduled for v' + version.trim()
          : 'v' + version.trim() + ' released — all machines will update on next check!',
        'success'
      );
      renderReleaseMgmt();
    }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  window.rCancelScheduled = function () {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    RS.supa.from('app_settings')
      .update({ scheduled_at: null, updated_at: new Date().toISOString() })
      .eq('id', 1)
      .then(function (res) {
        if (res.error) { rToast('Error: ' + res.error.message, 'error'); return; }
        rToast('Schedule cancelled — release is now live', 'success');
        renderReleaseMgmt();
      }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  // SMTP credentials live in a private table: read them through an admin-only RPC
  window.rLoadSmtp = function () {
    if (!RS.supa) return;
    RS.supa.rpc('admin_get_smtp').then(function (res) {
      if (res.error || !res.data) return;
      var emailEl = $r('smtp-email'), passEl = $r('smtp-pass');
      if (emailEl && res.data.smtp_email) emailEl.value = res.data.smtp_email;
      if (passEl && res.data.smtp_app_password) passEl.value = res.data.smtp_app_password;
    });
  };

  window.smtpTimer = null;
  window.smtpOrigEmail = '';
  window.smtpOrigPass = '';

  window.rEditSmtp = function () {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    var emailEl = $r('smtp-email');
    var passEl = $r('smtp-pass');
    if (!emailEl || !passEl) return;

    emailEl.removeAttribute('readonly');
    passEl.removeAttribute('readonly');
    emailEl.style.pointerEvents = 'auto';
    passEl.style.pointerEvents = 'auto';
    emailEl.removeAttribute('tabindex');
    passEl.removeAttribute('tabindex');
    emailEl.focus();

    window.smtpOrigEmail = emailEl.value;
    window.smtpOrigPass = passEl.value;

    rHandleSmtpInput();
  };

  window.rHandleSmtpInput = function () {
    if (window.smtpTimer) clearTimeout(window.smtpTimer);

    window.smtpTimer = setTimeout(function () {
      var emailEl = $r('smtp-email');
      var passEl = $r('smtp-pass');
      if (!emailEl || !passEl) return;

      var currentEmail = emailEl.value;
      var currentPass = passEl.value;

      emailEl.setAttribute('readonly', 'true');
      passEl.setAttribute('readonly', 'true');
      emailEl.style.pointerEvents = 'none';
      passEl.style.pointerEvents = 'none';
      emailEl.setAttribute('tabindex', '-1');
      passEl.setAttribute('tabindex', '-1');
      emailEl.blur();
      passEl.blur();

      if (currentEmail === window.smtpOrigEmail && currentPass === window.smtpOrigPass) {
        // No changes, auto-cancel
      } else {
        // Changes made, auto-save
        rSaveSmtp();
      }
    }, 5000);
  };

  window.rSaveSmtp = function () {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    var emailEl = $r('smtp-email');
    var passEl = $r('smtp-pass');
    if (!emailEl || !passEl) return;

    var email = emailEl.value || '';
    var pass = passEl.value || '';
    if (!email || !email.includes('@')) {
      rToast('Enter valid Email address', 'warn');
      emailEl.value = window.smtpOrigEmail;
      passEl.value = window.smtpOrigPass;
      return;
    }
    if (!pass || pass.length < 8) {
      rToast('App Password too short', 'warn');
      emailEl.value = window.smtpOrigEmail;
      passEl.value = window.smtpOrigPass;
      return;
    }

    window.smtpOrigEmail = email;
    window.smtpOrigPass = pass;

    RS.supa.rpc('admin_set_smtp', { p_email: email.trim(), p_pass: pass.trim() }).then(function (res) {
      if (res.error) { rToast('Error: ' + res.error.message, 'error'); return; }
      rToast('SMTP credentials saved — all machines will use this on next request', 'success');
    }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  // ══════════════════════════════════════════════════════════════
  // TARGETED RELEASE — Section A helpers
  // ══════════════════════════════════════════════════════════════

  window._trFilterState = { type: null, value: null };

  function _trDevBranch(hostname) {
    var branchId = (RS._devBranchMap && RS._devBranchMap[(hostname || '').toLowerCase()]) || '';
    return { id: branchId, label: _branchName(branchId || null) };
  }

  function rRenderTargetDeviceTable() {
    var container = document.getElementById('tr-device-table');
    if (!container) return;
    var devices = Object.keys(RS.devices);
    if (!devices.length) {
      container.innerHTML = '<div class="r-empty" style="padding:14px;font-size:12px">No devices detected — machines must connect first</div>';
      return;
    }

    var searchVal = ((document.getElementById('tr-filter') || {}).value || '').toLowerCase();
    var filtType = (window._trFilterState || {}).type;
    var filtVal = (window._trFilterState || {}).value;

    var filtered = devices.filter(function (h) {
      if (searchVal && h.toLowerCase().indexOf(searchVal) === -1) return false;
      if (filtType && filtVal) {
        var d = RS.devices[h] || {};
        var ver = String(d.version || d.app_version || '—');
        var online = d.is_online !== false && (d._status || '').toLowerCase() !== 'offline';
        var branch = _trDevBranch(h);
        if (filtType === 'branch' && branch.label.toLowerCase() !== filtVal.toLowerCase()) return false;
        if (filtType === 'version' && ver !== filtVal) return false;
        if (filtType === 'status' && (online ? 'online' : 'offline') !== filtVal) return false;
      }
      return true;
    });

    if (!filtered.length) {
      container.innerHTML = '<div class="r-empty" style="padding:14px;font-size:12px">No devices match filter</div>';
      rUpdateTargetCount();
      return;
    }

    container.innerHTML = filtered.map(function (hostname) {
      var d = RS.devices[hostname] || {};
      var ver = String(d.version || d.app_version || '—');
      var online = d.is_online !== false && (d._status || '').toLowerCase() !== 'offline';
      var branch = _trDevBranch(hostname);
      var branchBadge = branch.id
        ? '<span style="font-size:9px;font-weight:600;color:var(--cyan);background:rgba(0,224,255,0.08);border:1px solid rgba(0,224,255,0.2);border-radius:4px;padding:1px 5px;flex-shrink:0">' + esc(branch.label) + '</span>'
        : '';
      var sel = (window._trSelected || {})[hostname];
      var rowStyle = 'display:flex;align-items:center;gap:8px;padding:7px 12px;border-bottom:1px solid var(--rc-border);cursor:pointer;user-select:none' + (sel ? ';background:rgba(124,58,237,0.13);border-left:3px solid var(--r-accent,#7c3aed)' : ';padding-left:14px');
      var icon = sel
        ? '<i class="fa-solid fa-circle-check" style="color:var(--r-accent,#7c3aed);font-size:13px;flex-shrink:0"></i>'
        : '<i class="fa-regular fa-circle" style="color:rgba(255,255,255,0.2);font-size:13px;flex-shrink:0"></i>';
      return '<div data-hostname="' + esc(hostname) + '" style="' + rowStyle + '" onclick="rToggleTargetDevice(event,\'' + esc(hostname) + '\')">' +
        icon +
        '<span style="flex:1;font-family:monospace;font-size:12px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(hostname) + '</span>' +
        branchBadge +
        '<span class="r-badge ' + (online ? 'r-badge-ok' : 'r-badge-err') + '" style="font-size:9px;padding:1px 6px;flex-shrink:0">' + (online ? 'online' : 'offline') + '</span>' +
        '<span class="r-muted-sm" style="font-size:11px;min-width:38px;text-align:right;flex-shrink:0">v' + esc(ver) + '</span>' +
        '</div>';
    }).join('');

    rUpdateTargetCount();
  }

  window.rFilterTargetDevices = function () { rRenderTargetDeviceTable(); };

  window.rSelectAllTargetDevices = function (select) {
    if (!window._trSelected) window._trSelected = {};
    document.querySelectorAll('#tr-device-table [data-hostname]').forEach(function (row) {
      var h = row.getAttribute('data-hostname');
      if (!h) return;
      if (select) window._trSelected[h] = true;
      else delete window._trSelected[h];
    });
    rRenderTargetDeviceTable();
  };

  window.rUpdateTargetCount = function () {
    var count = Object.keys(window._trSelected || {}).length;

  window.rToggleTargetDevice = function (e, hostname) {
    if (e) e.stopPropagation();
    if (!window._trSelected) window._trSelected = {};
    if (window._trSelected[hostname]) delete window._trSelected[hostname];
    else window._trSelected[hostname] = true;
    rRenderTargetDeviceTable();
  };
    var el = document.getElementById('tr-selected-count');
    if (el) el.textContent = count > 0 ? count + ' device' + (count === 1 ? '' : 's') + ' selected' : 'Select devices…';
  };

  // ── Filter-by helpers ──────────────────────────────────────────

  function _trCloseMinis() {
    var m1 = document.getElementById('tr-filtby-menu');
    var m2 = document.getElementById('tr-filtval-menu');
    if (m1) m1.style.display = 'none';
    if (m2) m2.style.display = 'none';
  }

  window.rToggleTrFilterBy = function (e) {
    if (e) e.stopPropagation();
    var menu = document.getElementById('tr-filtby-menu');
    if (!menu) return;
    var open = menu.style.display !== 'none';
    _trCloseMinis();
    if (!open) {
      menu.style.display = 'block';
      setTimeout(function () {
        document.addEventListener('click', function _c(ev) {
          var wrap = document.getElementById('tr-filtby-wrap');
          if (!wrap || !wrap.contains(ev.target)) { _trCloseMinis(); document.removeEventListener('click', _c); }
        });
      }, 0);
    }
  };

  window.rSetTrFilterBy = function (type) {
    _trCloseMinis();
    window._trFilterState = { type: type, value: null };

    // Update button label
    var labels = { branch: 'By Branch', version: 'By Version', status: 'By Status' };
    var btn = document.getElementById('tr-filtby-btn');
    if (btn) btn.innerHTML = (labels[type] || type) + ' <i class="fa-solid fa-chevron-down" style="font-size:8px;margin-left:2px"></i>';

    // Collect unique values for the selected type
    var values = [];
    var seen = {};
    Object.keys(RS.devices).forEach(function (h) {
      var d = RS.devices[h] || {};
      var val = '';
      if (type === 'branch') val = _trDevBranch(h).label;
      if (type === 'version') val = String(d.version || d.app_version || '—');
      if (type === 'status') val = (d.is_online !== false && (d._status || '').toLowerCase() !== 'offline') ? 'online' : 'offline';
      if (val && !seen[val]) { seen[val] = true; values.push(val); }
    });
    values.sort();

    // Populate value dropdown
    var valMenu = document.getElementById('tr-filtval-menu');
    if (valMenu) {
      valMenu.innerHTML =
        '<div class="tr-filtby-opt" onclick="rSetTrFilterVal(\'\')" style="padding:8px 12px;font-size:11px;cursor:pointer;border-bottom:1px solid #1e2d45">All</div>' +
        values.map(function (v) {
          return '<div class="tr-filtby-opt" onclick="rSetTrFilterVal(\'' + esc(v) + '\')" style="padding:8px 12px;font-size:11px;cursor:pointer">' + esc(v) + '</div>';
        }).join('');
    }

    // Show value wrap
    var valWrap = document.getElementById('tr-filtval-wrap');
    if (valWrap) valWrap.style.display = 'block';
    var valBtn = document.getElementById('tr-filtval-btn');
    if (valBtn) valBtn.innerHTML = 'All <i class="fa-solid fa-chevron-down" style="font-size:8px;margin-left:2px"></i>';

    rRenderTargetDeviceTable();
  };

  window.rToggleTrFilterVal = function (e) {
    if (e) e.stopPropagation();
    var menu = document.getElementById('tr-filtval-menu');
    if (!menu) return;
    var open = menu.style.display !== 'none';
    _trCloseMinis();
    if (!open) {
      menu.style.display = 'block';
      setTimeout(function () {
        document.addEventListener('click', function _c(ev) {
          var wrap = document.getElementById('tr-filtval-wrap');
          if (!wrap || !wrap.contains(ev.target)) { _trCloseMinis(); document.removeEventListener('click', _c); }
        });
      }, 0);
    }
  };

  window.rSetTrFilterVal = function (val) {
    _trCloseMinis();
    if (window._trFilterState) window._trFilterState.value = val || null;
    var valBtn = document.getElementById('tr-filtval-btn');
    if (valBtn) valBtn.innerHTML = (val || 'All') + ' <i class="fa-solid fa-chevron-down" style="font-size:8px;margin-left:2px"></i>';
    // Show/hide clear button
    var clearBtn = document.getElementById('tr-filt-clear');
    if (clearBtn) clearBtn.style.display = val ? 'inline-flex' : 'none';
    rRenderTargetDeviceTable();
  };

  window.rClearTrFilter = function () {
    window._trFilterState = { type: null, value: null };
    var filtByBtn = document.getElementById('tr-filtby-btn');
    if (filtByBtn) filtByBtn.innerHTML = 'Filter by <i class="fa-solid fa-chevron-down" style="font-size:8px;margin-left:2px"></i>';
    var valWrap = document.getElementById('tr-filtval-wrap');
    if (valWrap) valWrap.style.display = 'none';
    var clearBtn = document.getElementById('tr-filt-clear');
    if (clearBtn) clearBtn.style.display = 'none';
    rRenderTargetDeviceTable();
  };

  function _trCloseDropdown() {
    var panel = document.getElementById('tr-dropdown-panel');
    var btn = document.getElementById('tr-dropdown-btn');
    if (panel) panel.style.display = 'none';
    if (btn) { var ico = btn.querySelector('i'); if (ico) ico.style.transform = ''; }
    document.removeEventListener('click', window._trDropdownClose);
    if (window._trAutoCollapseTimer) { clearTimeout(window._trAutoCollapseTimer); window._trAutoCollapseTimer = null; }
    if (window._trPanelResetHandler) {
      var p = document.getElementById('tr-dropdown-panel');
      if (p) p.removeEventListener('click', window._trPanelResetHandler);
      if (p) p.removeEventListener('scroll', window._trPanelResetHandler, true);
    }
  }

  function _trResetAutoCollapse() {
    if (window._trAutoCollapseTimer) clearTimeout(window._trAutoCollapseTimer);
    window._trAutoCollapseTimer = setTimeout(function () {
      var panel = document.getElementById('tr-dropdown-panel');
      if (panel && panel.style.display !== 'none') _trCloseDropdown();
    }, 5000);
  }

  window.rToggleDeviceDropdown = function (e) {
    if (e) e.stopPropagation();
    var panel = document.getElementById('tr-dropdown-panel');
    var btn = document.getElementById('tr-dropdown-btn');
    if (!panel) return;
    var isOpen = panel.style.display !== 'none';
    if (isOpen) {
      _trCloseDropdown();
    } else {
      panel.style.display = 'block';
      if (btn) { var ico = btn.querySelector('i'); if (ico) ico.style.transform = 'rotate(180deg)'; }
      // Focus search immediately
      var fi = document.getElementById('tr-filter');
      if (fi) setTimeout(function () { fi.focus(); }, 0);
      // Close on outside click
      window._trDropdownClose = function (ev) {
        var wrap = document.getElementById('tr-dropdown-wrap');
        if (wrap && !wrap.contains(ev.target)) _trCloseDropdown();
      };
      setTimeout(function () { document.addEventListener('click', window._trDropdownClose); }, 0);
      // Auto-collapse: reset timer on any click or scroll inside panel
      window._trPanelResetHandler = function () { _trResetAutoCollapse(); };
      panel.addEventListener('click', window._trPanelResetHandler);
      panel.addEventListener('scroll', window._trPanelResetHandler, true);
      _trResetAutoCollapse();
    }
  };

  window.rPushTargetedRelease = function () {
    if (!_canWrite()) { rToast('Read-only — request write access from Super Admin', 'warn'); return; }
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }

    var version = (($r('tr-version') || {}).value || '').trim();
    var url = (($r('tr-url') || {}).value || '').trim();
    var notes = (($r('tr-notes') || {}).value || '').trim();

    if (!version) { rToast('Enter target version (e.g. 10.5)', 'warn'); return; }
    if (!/^\d+\.\d+(\.\d+)?$/.test(version)) { rToast('Version format must be numeric: 10.5, 12.5.1 …', 'warn'); return; }

    var checked = Object.keys(window._trSelected || {});
    if (!checked.length) { rToast('Select at least one device', 'warn'); return; }

    var user = RS.currentUser;
    var releasedBy = (function () {
      var nick = RS.userNickname || '';
      var isSA = user && user.email && user.email.toLowerCase() === _SUPER_ADMIN_EMAIL;
      var role = isSA ? 'Super Admin' : 'Admin';
      return nick ? (role + ' ' + nick) : (user ? user.email : 'admin');
    })();

    if (!url) {
      RS.supa.from('app_settings').select('update_url').eq('id', 1).single()
        .then(function (res) {
          var globalUrl = ((res.data || {}).update_url || '').trim();
          if (!globalUrl) { rToast('No URL provided and no global URL set in app_settings', 'warn'); return; }
          _doPushTargetedRelease(checked, version, globalUrl, notes, releasedBy);
        }).catch(function (err) { rToast('Error fetching global URL: ' + err.message, 'error'); });
    } else {
      _doPushTargetedRelease(checked, version, url, notes, releasedBy);
    }
  };

  // Any Google Drive link (share link /file/d/<id>/view, open?id=, uc?id=) -> direct download link.
  // A share link opens Drive's preview page (HTML), so the updater and the installer mirror could not download it.
  function rDriveDirect(url) {
    var u = String(url || '').trim();
    var m = u.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/) || u.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
    if (m && /drive\.google\.com|drive\.usercontent\.google\.com|docs\.google\.com/.test(u)) {
      return 'https://drive.usercontent.google.com/download?id=' + m[1] + '&export=download&confirm=t';
    }
    return u;
  }
  function _doPushTargetedRelease(hostnames, version, url, notes, releasedBy) {
    var now = new Date().toISOString();
    var rows = hostnames.map(function (h) {
      return {
        hostname: h,
        target_version: version,
        update_url: rDriveDirect(url),
        status: 'pending',
        released_by: releasedBy,
        notes: notes || null,
        created_at: now,
        updated_at: now,
        installed_at: null
      };
    });

    RS.supa.from('device_releases')
      .upsert(rows, { onConflict: 'hostname' })
      .then(function (res) {
        if (res.error) { rToast('Error: ' + res.error.message, 'error'); return; }
        rToast('v' + version + ' pushed to ' + hostnames.length + ' device(s) — pending install', 'success');
        ['tr-version', 'tr-url', 'tr-notes'].forEach(function (id) { var el = $r(id); if (el) el.value = ''; });
        rSelectAllTargetDevices(false);
        rRefreshFleetStatus();
      }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  }

  // ══════════════════════════════════════════════════════════════
  // TARGETED RELEASE — Section B (Fleet Version Status)
  // ══════════════════════════════════════════════════════════════

  // Fleet sort state: default = version desc (latest first)
  window._fleetSort = { col: 'version', dir: 'desc' };
  window._fleetCache = null;

  function _fleetBuildRows(devices, overrides, latestVer) {
    var col = (window._fleetSort || {}).col || 'version';
    var dir = (window._fleetSort || {}).dir || 'desc';
    var mul = dir === 'asc' ? 1 : -1;

    var sorted = devices.slice().sort(function (a, b) {
      var va = String(a.version || a.app_version || '0');
      var vb = String(b.version || b.app_version || '0');
      var ha = (a.hostname || a.id || '').toLowerCase();
      var hb = (b.hostname || b.id || '').toLowerCase();
      var ova = overrides[a.hostname || a.id] || null;
      var ovb = overrides[b.hostname || b.id] || null;
      var sa = ova ? ova.status : (latestVer && va === latestVer ? 'uptodate' : 'global');
      var sb = ovb ? ovb.status : (latestVer && vb === latestVer ? 'uptodate' : 'global');

      if (col === 'device') {
        return mul * (ha < hb ? -1 : ha > hb ? 1 : 0);
      }
      if (col === 'status') {
        return mul * (sa < sb ? -1 : sa > sb ? 1 : 0);
      }
      // col === 'version' (default)
      // Latest version always floats to top regardless of direction
      var aLatest = latestVer && va === latestVer;
      var bLatest = latestVer && vb === latestVer;
      if (aLatest && !bLatest) return -1;
      if (!aLatest && bLatest) return 1;
      var pa = va.split('.').map(Number);
      var pb = vb.split('.').map(Number);
      for (var i = 0; i < Math.max(pa.length, pb.length); i++) {
        var diff = (pb[i] || 0) - (pa[i] || 0);
        if (diff !== 0) return mul * diff;
      }
      return mul * (ha < hb ? -1 : ha > hb ? 1 : 0);
    });

    return sorted.map(function (d) {
      var hostname = d.hostname || d.id || '?';
      var curVer = String(d.version || d.app_version || '—');
      var online = d.is_online !== false && (d._status || '').toLowerCase() !== 'offline';
      var ov = overrides[hostname];
      var isLatest = latestVer && curVer === latestVer;

      var verCell = curVer === '—'
        ? '<span class="r-muted-sm">—</span>'
        : '<span class="r-badge ' + (isLatest ? 'r-badge-ok' : 'r-badge-info') + '">' +
        (isLatest ? '<i class="fa-solid fa-check" style="font-size:9px;margin-right:3px"></i>' : '') +
        esc(curVer) + '</span>';

      var targetCell = (ov && ov.status !== 'cancelled')
        ?'<span class="r-muted-sm">v' + esc(ov.target_version) + '</span>'
        : '<span class="r-muted-sm" style="opacity:0.4">global</span>';

      var statusCell;
      if (isLatest && (!ov || ov.status === 'installed' || ov.status === 'cancelled')) {
        statusCell = '<span class="r-badge r-badge-ok">Up to date</span>';
      } else if (!ov) {
        statusCell = '<span class="r-badge r-badge-muted">Global</span>';
      } else if (ov.status === 'installed' && curVer === ov.target_version) {
        statusCell = '<span class="r-badge r-badge-ok"><i class="fa-solid fa-check"></i> Installed</span>';
      } else if (ov.status === 'installed') {
        statusCell = '<span class="r-badge r-badge-warn">Installed (mismatch)</span>';
      } else if (ov.status === 'pending') {
        statusCell = online
          ? '<span class="r-badge r-badge-warn"><i class="fa-solid fa-clock"></i> Pending</span>'
          : '<span class="r-badge r-badge-muted"><i class="fa-solid fa-wifi-slash"></i> Queued (offline)</span>';
      } else if (ov.status === 'cancelled') {
        statusCell = isLatest
          ? '<span class="r-badge r-badge-ok">Up to date</span>'
          : '<span class="r-badge r-badge-muted">Cancelled</span>';
      } else {
        statusCell = '<span class="r-badge r-badge-err">' + esc(ov.status) + '</span>';
      }

      var canCancel = ov && ov.status === 'pending' && _canWrite();
      var canClear  = ov && ov.status === 'installed' && _canWrite();   // always allow: an installed pin blocks future global updates even when the device is already on the latest
      var actionCell = canCancel
        ? '<button class="r-btn-sm" style="padding:2px 8px;font-size:10px" onclick="rCancelDeviceOverride(\'' + esc(hostname) + '\')">Cancel</button>'
        : canClear
        ? '<button class="r-btn-sm" style="padding:2px 8px;font-size:10px" onclick="rClearDeviceOverride(\'' + esc(hostname) + '\')">Clear Override</button>'
        : '<span style="opacity:0.3;font-size:10px">—</span>';

      return '<tr>' +
        '<td><span style="font-family:monospace;font-size:12px">' + esc(hostname) + '</span>' +
        (online ? '' : ' <span class="r-badge r-badge-err" style="font-size:9px;padding:1px 5px">offline</span>') +
        '</td>' +
        '<td>' + verCell + '</td>' +
        '<td>' + targetCell + '</td>' +
        '<td>' + statusCell + '</td>' +
        '<td>' + actionCell + '</td>' +
        '</tr>';
    }).join('');
  }

  function _fleetBuildHeader() {
    var col = (window._fleetSort || {}).col || 'version';
    var dir = (window._fleetSort || {}).dir || 'desc';
    var stickyBase = 'position:sticky;top:0;z-index:2;background:#080d18;';
    function th(label, key, style) {
      var active = col === key;
      var arrow = active ? (dir === 'asc' ? ' <i class="fa-solid fa-arrow-up" style="font-size:9px"></i>' : ' <i class="fa-solid fa-arrow-down" style="font-size:9px"></i>') : ' <i class="fa-solid fa-arrows-up-down" style="font-size:9px;opacity:0.3"></i>';
      return '<th style="' + stickyBase + 'cursor:pointer;user-select:none;' + (style || '') + '" onclick="rSortFleet(\'' + key + '\')">' + label + arrow + '</th>';
    }
    return '<thead><tr>' +
      th('Device', 'device') +
      th('Current Version', 'version') +
      '<th style="' + stickyBase + '">Target Override</th>' +
      th('Status', 'status') +
      '<th style="' + stickyBase + '">Action</th>' +
      '</tr></thead>';
  }

  window.rSortFleet = function (col) {
    var cur = window._fleetSort || { col: null, dir: 'desc' };
    window._fleetSort = { col: col, dir: (cur.col === col && cur.dir === 'desc') ? 'asc' : 'desc' };
    var cache = window._fleetCache;
    if (!cache) return;
    var table = document.getElementById('r-fleet-version-table');
    if (!table) return;
    table.innerHTML =
      '<div style="max-height:400px;overflow-y:auto">' +
      '<table class="r-table" style="width:100%;font-size:12px">' +
      _fleetBuildHeader() +
      '<tbody>' + _fleetBuildRows(cache.devices, cache.overrides, cache.latestVer) + '</tbody>' +
      '</table></div>';
  };

  window.rRefreshFleetStatus = function () {
    var table = document.getElementById('r-fleet-version-table');
    if (!table || !RS.supa) return;

    RS.supa.from('device_releases').select('*').then(function (res) {
      var overrides = {};
      (res.data || []).forEach(function (row) { overrides[row.hostname] = row; });

      var latestVer = ((RS.appSettingsCache || {}).latest_version || '').trim();
      var devices = Object.values(RS.devices);

      if (!devices.length) {
        table.innerHTML = '<div class="r-empty" style="padding:16px;font-size:12px">No devices connected</div>';
        return;
      }

      window._fleetCache = { devices: devices, overrides: overrides, latestVer: latestVer };

      table.innerHTML =
        '<div style="max-height:490px;overflow-y:auto">' +
        '<table class="r-table" style="width:100%;font-size:12px">' +
        _fleetBuildHeader() +
        '<tbody>' + _fleetBuildRows(devices, overrides, latestVer) + '</tbody>' +
        '</table></div>';
    }).catch(function (err) {
      if (table) table.innerHTML = '<div class="r-alert-item err" style="font-size:12px">Failed to load fleet status: ' + esc(err.message) + '</div>';
    });
  };

  window.rCancelDeviceOverride = function (hostname) {
    if (!_canWrite()) { rToast('Read-only', 'warn'); return; }
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    rPrompt({
      title: 'CANCEL OVERRIDE — ' + hostname,
      label: 'Device will revert to following the global release.',
      icon: 'fa-circle-xmark',
      confirmText: 'Cancel Override',
      hideInput: true,
      onConfirm: function () {
        RS.supa.from('device_releases')
          .update({ status: 'cancelled', updated_at: new Date().toISOString() })
          .eq('hostname', hostname)
          .eq('status', 'pending')
          .then(function (res) {
            if (res.error) { rToast('Error: ' + res.error.message, 'error'); return; }
            rToast('Override cancelled for ' + hostname, 'success');
            rRefreshFleetStatus();
          }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
      }
    });
  };

  window.rClearDeviceOverride = function (hostname) {
    if (!_canWrite()) { rToast('Read-only', 'warn'); return; }
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    RS.supa.from('device_releases')
      .update({ status: 'cancelled', updated_at: new Date().toISOString() })
      .eq('hostname', hostname)
      .eq('status', 'installed')
      .then(function (res) {
        if (res.error) { rToast('Error: ' + res.error.message, 'error'); return; }
        rToast('Override cleared for ' + hostname, 'success');
        rRefreshFleetStatus();
      }).catch(function (err) { rToast('Error: ' + err.message, 'error'); });
  };

  // ── Compress image to 150x150 JPEG base64 ─────────────────────
  function _compressAvatar(file, cb) {
    var reader = new FileReader();
    reader.onload = function (e) {
      var img = new Image();
      img.onload = function () {
        var SIZE = 150;
        var canvas = document.createElement('canvas');
        canvas.width = SIZE; canvas.height = SIZE;
        var ctx = canvas.getContext('2d');
        var s = Math.min(img.width, img.height);
        var sx = (img.width - s) / 2;
        var sy = (img.height - s) / 2;
        ctx.drawImage(img, sx, sy, s, s, 0, 0, SIZE, SIZE);
        cb(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  // ── Populate profile modal with real user info ─────────────────
  function _populateProfileModal() {
    var user = RS.currentUser;
    if (!user) return;
    // Reset spinner
    var sp = document.getElementById('r-avatar-spinner');
    if (sp) sp.style.display = 'none';
    // Set text immediately (no async wait)
    var emailEl = document.getElementById('r-p-email');
    var nameEl = document.getElementById('r-p-displayname');
    var badge = document.getElementById('r-p-role-badge');
    var isSA = (user.email && user.email.toLowerCase() === _SUPER_ADMIN_EMAIL);
    if (emailEl) emailEl.textContent = user.email || '';
    var roleLabel = isSA ? 'SUPER ADMIN' : (_canWrite() ? 'ADMIN · Write' : 'ADMIN · Read-only');
    if (nameEl) nameEl.textContent = RS.userNickname || (isSA ? 'SUPER ADMIN' : 'ADMIN');
    if (badge) badge.textContent = roleLabel;
    // Load avatar + nickname from Supabase (async)
    if (RS.supa && user.email) {
      RS.supa.from('admin_users').select('profile_img,nickname').eq('email', user.email).single().then(function (res) {
        if (!res.error && res.data) {
          if (res.data.profile_img) {
            var imgEl = document.getElementById('r-profile-img-display');
            if (imgEl) imgEl.src = res.data.profile_img;
          }
          var nick = res.data.nickname || '';
          var nickInp = document.getElementById('r-p-nickname');
          if (nickInp) nickInp.value = nick;
          if (nick) {
            if (nameEl) nameEl.textContent = nick;
            RS.userNickname = nick;
          }
        }
      }).catch(function () { });
    }
  }

  // ── 2FA Management ─────────────────────────────────────────────
  window.rLoad2FAStatus = function () {
    var statusEl = document.getElementById('r-2fa-status');
    var btnSetup = document.getElementById('btn-r-setup-2fa');
    var btnRemove = document.getElementById('btn-r-remove-2fa');
    if (!RS.supa) return;
    RS.supa.auth.mfa.listFactors().then(function (res) {
      var factors = res.data || {};
      var verified = (factors.totp || []).filter(function (f) { return f.status === 'verified'; });
      if (verified.length > 0) {
        window._r2faFactorId = verified[0].id;
        if (statusEl) statusEl.innerHTML = '<i class="fa-solid fa-shield-check" style="color:#22c55e"></i> <span style="color:#22c55e">Enabled</span> <span style="color:#6b7280;font-size:9px;">(TOTP)</span>';
        if (btnSetup) btnSetup.style.display = 'none';
        if (btnRemove) btnRemove.style.display = 'block';
      } else {
        window._r2faFactorId = null;
        if (statusEl) statusEl.innerHTML = '<i class="fa-solid fa-shield-exclamation" style="color:#f59e0b"></i> <span style="color:#f59e0b">Not enabled</span>';
        if (btnSetup) btnSetup.style.display = 'block';
        if (btnRemove) btnRemove.style.display = 'none';
      }
    }).catch(function () {
      if (statusEl) statusEl.textContent = 'Could not load 2FA status.';
    });
  };

  window.rSetup2FA = function () {
    if (!RS.supa) return;
    var btnSetup = document.getElementById('btn-r-setup-2fa');
    var enrollEl = document.getElementById('r-2fa-enroll');
    var qrEl = document.getElementById('r-2fa-qr');
    var secretEl = document.getElementById('r-2fa-secret');
    if (btnSetup) { btnSetup.textContent = 'Setting up…'; btnSetup.disabled = true; }
    RS.supa.auth.mfa.enroll({ factorType: 'totp', issuer: 'Rasumi Admin', friendlyName: 'Authenticator' })
      .then(function (res) {
        if (res.error) { rToast('2FA setup error: ' + res.error.message, 'error'); if (btnSetup) { btnSetup.textContent = 'ENABLE 2FA (TOTP)'; btnSetup.disabled = false; } return; }
        window._r2faEnrollId = res.data.id;
        if (qrEl) qrEl.src = res.data.totp.qr_code;
        if (secretEl) secretEl.textContent = res.data.totp.secret;
        if (enrollEl) enrollEl.style.display = 'block';
        if (btnSetup) btnSetup.style.display = 'none';
        setTimeout(function () { var c = document.getElementById('r-2fa-verify-code'); if (c) c.focus(); }, 150);
      }).catch(function (e) {
        rToast('2FA error: ' + e.message, 'error');
        if (btnSetup) { btnSetup.textContent = 'ENABLE 2FA (TOTP)'; btnSetup.disabled = false; }
      });
  };

  window.rVerify2FA = function () {
    if (!RS.supa || !window._r2faEnrollId) { rToast('Enrollment session expired. Try again.', 'error'); return; }
    var codeEl = document.getElementById('r-2fa-verify-code');
    var code = (codeEl ? codeEl.value : '').replace(/\s/g, '');
    if (!code || code.length !== 6) { rToast('Enter the 6-digit code', 'warn'); return; }
    RS.supa.auth.mfa.challenge({ factorId: window._r2faEnrollId })
      .then(function (res) {
        if (res.error) { rToast('Challenge error: ' + res.error.message, 'error'); return; }
        return RS.supa.auth.mfa.verify({ factorId: window._r2faEnrollId, challengeId: res.data.id, code: code });
      }).then(function (res) {
        if (!res) return;
        if (res.error) { rToast('Invalid code — ' + res.error.message, 'error'); return; }
        rToast('2FA activated! Use your authenticator app on next login.', 'success');
        var enrollEl = document.getElementById('r-2fa-enroll');
        if (enrollEl) enrollEl.style.display = 'none';
        if (codeEl) codeEl.value = '';
        window._r2faEnrollId = null;
        window.rLoad2FAStatus();
      }).catch(function (e) { rToast('Error: ' + e.message, 'error'); });
  };

  window.rCancel2FA = function () {
    if (window._r2faEnrollId && RS.supa) {
      RS.supa.auth.mfa.unenroll({ factorId: window._r2faEnrollId }).catch(function () { });
      window._r2faEnrollId = null;
    }
    var enrollEl = document.getElementById('r-2fa-enroll');
    if (enrollEl) enrollEl.style.display = 'none';
    var btnSetup = document.getElementById('btn-r-setup-2fa');
    if (btnSetup) { btnSetup.textContent = 'ENABLE 2FA (TOTP)'; btnSetup.disabled = false; btnSetup.style.display = 'block'; }
  };

  window.rRemove2FA = function () {
    if (!window._r2faFactorId || !RS.supa) { rToast('No 2FA factor found', 'warn'); return; }
    rPrompt({
      title: 'DISABLE 2FA',
      label: 'You will only need your password to log in.',
      icon: 'fa-lock-open',
      confirmText: 'Disable 2FA',
      hideInput: true,
      onConfirm: function () {
        RS.supa.auth.mfa.unenroll({ factorId: window._r2faFactorId })
          .then(function (res) {
            if (res.error) { rToast('Error: ' + res.error.message, 'error'); return; }
            rToast('2FA disabled.', 'success');
            window._r2faFactorId = null;
            window.rLoad2FAStatus();
          }).catch(function (e) { rToast('Error: ' + e.message, 'error'); });
      }
    });
  };

  // ── Open profile modal (called from inline onclick) ────────────
  // Open agent.rasumigroup.my already signed in (one-time SSO code from Supabase).
  // The tab is opened synchronously (popup blockers), then pointed at the SSO URL.
  window.rOpenAgentOffice = function () {
    var AGENT = 'https://agent.rasumigroup.my';
    var w = window.open('about:blank', '_blank');
    if (w) { try { w.opener = null; } catch (e) { } }
    var go = function (url) { if (w && !w.closed) w.location.replace(url); else window.open(url, '_blank', 'noopener'); };
    if (!RS || !RS.supa) { go(AGENT + '/auth/login'); return; }
    RS.supa.rpc('agent_issue_sso_code').then(function (r) {
      if (r.error || typeof r.data !== 'string' || !/^[0-9a-f]{64}$/.test(r.data)) {
        console.warn('Agent SSO unavailable:', r.error && r.error.message);
        go(AGENT + '/auth/login');
        return;
      }
      go(AGENT + '/auth/sso?code=' + r.data);
    }).catch(function () { go(AGENT + '/auth/login'); });
  };

  window.rLogout = function () {
    if (RS && RS.supa) {
      RS.supa.auth.signOut().then(function () {
        window.location.reload();
      }).catch(function (err) {
        console.error('Logout error:', err);
        window.location.reload();
      });
    } else {
      window.location.reload();
    }
  };

  window.rOpenProfile = function () {
    var nav = document.getElementById('r-nav-dropdown');
    if (nav) nav.classList.add('hidden');
    var modal = document.getElementById('r-profile-modal');
    if (modal) modal.classList.remove('hidden');
    _populateProfileModal();
    if (typeof window.rLoad2FAStatus === 'function') window.rLoad2FAStatus();
  };

  window.rToggleProfileEdit = function () {
    var panel = document.getElementById('r-p-edit-panel');
    if (!panel) return;
    var open = panel.style.display !== 'none';
    panel.style.display = open ? 'none' : 'block';
    if (!open) {
      // Pre-fill current values
      var nickInp = document.getElementById('r-p-nickname');
      var emailInp = document.getElementById('r-p-edit-email');
      if (nickInp) nickInp.value = RS.userNickname || '';
      if (emailInp) emailInp.value = (RS.currentUser && RS.currentUser.email) || '';
      if (nickInp) nickInp.focus();
    }
  };

  window.rSaveProfile = function () {
    if (!RS.supa || !RS.currentUser) return;
    var nickInp = document.getElementById('r-p-nickname');
    var emailInp = document.getElementById('r-p-edit-email');
    var nick = nickInp ? nickInp.value.trim() : '';
    var newEmail = emailInp ? emailInp.value.trim().toLowerCase() : '';
    var curEmail = RS.currentUser.email || '';
    var changed = false;

    // ── 1. Nickname change ────────────────────────────────────────
    if (nick && nick !== RS.userNickname) {
      RS.supa.from('admin_users').update({ nickname: nick }).eq('email', curEmail)
        .then(function (res) {
          if (res.error) { rToast('Nickname error: ' + res.error.message, 'error'); return; }
          RS.userNickname = nick;
          var nameEl = document.getElementById('r-p-displayname');
          if (nameEl) nameEl.textContent = nick;
          rToast('Nickname saved: ' + nick, 'success');
        }).catch(function (e) { rToast('Error: ' + e.message, 'error'); });
      changed = true;
    }

    // ── 2. Email change ───────────────────────────────────────────
    if (newEmail && newEmail !== curEmail) {
      if (!newEmail.includes('@')) { rToast('Invalid email address', 'warn'); return; }
      RS.supa.auth.updateUser({ email: newEmail }).then(function (res) {
        if (res.error) { rToast('Email error: ' + res.error.message, 'error'); return; }
        // Store pending_email in admin_users — auth handler resolves after confirmation
        RS.supa.from('admin_users').update({ pending_email: newEmail }).eq('email', curEmail)
          .then(function () { }).catch(function () { });
        var note = document.getElementById('r-p-email-note');
        if (note) { note.style.display = 'block'; note.textContent = 'Verification sent to ' + newEmail + '. Login email updates after you confirm from that email.'; }
        rToast('Verification sent to ' + newEmail, 'success');
      }).catch(function (e) { rToast('Error: ' + e.message, 'error'); });
      changed = true;
    }

    if (!changed) { rToast('No changes to save', 'warn'); return; }

    // Close panel (after a brief delay so user sees feedback)
    setTimeout(function () {
      var panel = document.getElementById('r-p-edit-panel');
      if (panel) panel.style.display = 'none';
    }, 1800);
  };

  // Keep legacy alias
  window.rSaveNickname = window.rSaveProfile;

  // ── Settings gateway ───────────────────────────────────────────
  window.rOpenSettings = function () {
    if (RS.userRole !== 'superadmin') return;
    var nav = document.getElementById('r-nav-dropdown');
    if (nav) nav.classList.add('hidden');
    var modal = document.getElementById('r-settings-modal');
    if (modal) modal.classList.remove('hidden');
  };

  window.rOpenAdminsFromSettings = function () {
    var sm = document.getElementById('r-settings-modal');
    if (sm) sm.classList.add('hidden');
    var modal = document.getElementById('r-admins-modal');
    if (modal) { modal.classList.remove('hidden'); _loadAdminUsers(); _loadAdminAuditLog(); }
  };

  window.rOpenAppUsersFromSettings = function () {
    var sm = document.getElementById('r-settings-modal');
    if (sm) sm.classList.add('hidden');
    _ensureHuStyle(); if (window.rHuTab) rHuTab('u');
    var modal = document.getElementById('r-husers-modal');
    if (modal) { modal.classList.remove('hidden'); _loadHospitalUsers(); }
  };

  // ── Open manage admins modal (direct, kept for back-compat) ────
  window.rOpenAdmins = function () {
    var nav = document.getElementById('r-nav-dropdown');
    if (nav) nav.classList.add('hidden');
    var modal = document.getElementById('r-admins-modal');
    if (modal) { modal.classList.remove('hidden'); _loadAdminUsers(); _loadAdminAuditLog(); }
  };

  // ── Hospital Users Management ──────────────────────────────────
  var _HOSPITAL_APPS = ['Scanify', 'Renamer HQ', 'FV Branch', 'PDF Splitter', 'PDF Studio', 'Quick Rename', 'Vibes Automation', 'Store Mngmnt', 'PO Auto Email', 'Doc Assembler', 'Tender'];   // Tender (28/11/2026): Tender dashboard + e-Tender portal, off for everyone except Super Admin
  // Not an app: a PO Auto Email option (chip arrow) - create POs / suppliers / items in the live AutoCount books.
  // Saved inside allowed_apps like the apps, so the desktop app reads it with check_permission('AutoCount PO').
  var _AC_PO_PERM = 'AutoCount PO';
  // Doc Assembler is HQ-only: the branch logins (fvkl / fvt / fvg / fvl / fvkk, with or without the rasumi prefix)
  // can never hold it. Also enforced in the database (trigger on users) and in the desktop app.
  var _DOC_ASSEMBLER_BLOCKED_RE = /^(rasumi)?fv(kl|kk|t|g|l)$/i;
  // Kept in sync with index.html's #admin-store-branch-group in the
  // desktop app — "" = All Branches (SUPER_ADMIN-style free pick),
  // otherwise the one branch a Store Mngmnt user is locked to.
  var _STORE_BRANCH_OPTIONS = [
    { val: '', label: 'All Branches' },
    { val: 'FVKL', label: 'FVKL — Farmasi Veteran Kuala Lumpur' },
    { val: 'FVT', label: 'FVT — Farmasi Veteran Terendak' },
    { val: 'FVL', label: 'FVL — Farmasi Veteran Lumut' },
    { val: 'FVG', label: 'FVG — Farmasi Veteran Gemas' },
    { val: 'RSA', label: 'RSA — Rasumi Shah Alam' },
  ];

  function _ensureHuStyle() {
    if (document.getElementById('r-hu-style')) return;
    var st = document.createElement('style'); st.id = 'r-hu-style';
    st.textContent = "\n.rh-modal{background:var(--rc-bg,#0f1115);border:1px solid var(--rc-border,#374151);border-radius:16px;width:940px;max-width:96vw;max-height:90vh;display:flex;flex-direction:column;box-shadow:0 20px 60px rgba(0,0,0,.65);overflow:hidden;font-family:inherit;color:var(--rc-text,#fff)}\n.rh-head{display:flex;align-items:center;gap:14px;padding:18px 22px;border-bottom:1px solid var(--rc-border,#374151);flex-shrink:0}\n.rh-ic,.rh-tile{width:34px;height:34px;display:flex;align-items:center;justify-content:center;font-size:28px;color:var(--rc-cyan,#D97757);background:none;border:none;flex:none}\n.rh-tile.sm{width:28px;height:28px;font-size:23px}\n.rh-ttl{flex:1;min-width:0}.rh-ttl h3{margin:0;font-size:22px;font-weight:700;letter-spacing:.2px}.rh-ttl p{margin:2px 0 0;font-size:12px;color:var(--rc-text-dim,#9ca3af)}\n.rh-head-btns{display:flex;align-items:center;gap:10px}\n.rh-x{background:none;border:none;color:var(--rc-text-dim,#9ca3af);cursor:pointer;font-size:18px;padding:6px 8px;margin-left:2px}.rh-x:hover{color:#fff}\n.rh-btn{display:inline-flex;align-items:center;gap:7px;padding:9px 18px;border-radius:10px;font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap;border:1px solid transparent;transition:filter .15s,transform .15s}\n.rh-btn.sm{padding:6px 12px;font-size:11px;border-radius:8px}\n.rh-btn.primary{background:linear-gradient(135deg,var(--rc-cyan,#D97757),#b9532f);color:#fff;box-shadow:0 4px 14px rgba(217,119,87,.35)}\n.rh-btn.ghost{background:rgba(255,255,255,.03);color:var(--rc-text,#fff);border-color:rgba(217,119,87,.55)}\n.rh-btn.danger{background:rgba(239,68,68,.08);color:#f87171;border-color:rgba(239,68,68,.45)}\n.rh-btn:hover:not([disabled]){filter:brightness(1.15)}.rh-btn:active:not([disabled]){transform:scale(.97)}.rh-btn[disabled]{opacity:.4;cursor:not-allowed}\n.rh-form{padding:12px 22px;border-bottom:1px solid var(--rc-border,#374151);flex-shrink:0;background:rgba(255,255,255,.02)}\n.rh-hint{font-size:10.5px;color:var(--rc-text-dim,#6b7280);margin-top:8px;line-height:1.5}\n.rh-in{padding:8px 11px;background:rgba(255,255,255,.05);border:1px solid var(--rc-border,#374151);color:var(--rc-text,#fff);border-radius:9px;font-size:12px;font-family:inherit;outline:none;min-width:0}\n.rh-in.sm{padding:5px 8px;font-size:11px;border-radius:7px}\n.rh-in:focus{border-color:var(--rc-cyan,#D97757)}.rh-in option{background:#1f2937;color:#fff}.rh-in:disabled{opacity:.55}\n#r-rollout-card{padding:14px 22px 0;flex-shrink:0;overflow-y:auto}\n.rh-list{overflow-y:auto;padding:12px 22px 20px;flex:1}\n.rh-card{background:rgba(255,255,255,.035);border:1px solid var(--rc-border,#374151);border-radius:14px;padding:14px 18px;margin-bottom:12px}\n.rh-phase{display:flex;align-items:center;gap:14px;flex-wrap:wrap}\n.rh-phase-tx{flex:1;min-width:220px}.rh-phase-h{font-size:16px;font-weight:700;display:flex;align-items:center;gap:10px;flex-wrap:wrap}\n.rh-sub{font-size:11.5px;color:var(--rc-text-dim,#9ca3af);margin-top:3px;line-height:1.45}\n.rh-vsep{width:1px;align-self:stretch;background:var(--rc-border,#374151);margin:0 4px}\n.rh-win{display:flex;align-items:center;gap:10px;font-size:20px;color:var(--rc-text-dim,#9ca3af)}.rh-win small{display:block;font-size:10.5px;color:var(--rc-text-dim,#9ca3af)}.rh-win b{display:block;font-size:16px;color:var(--rc-text,#fff)}\n.rh-pill{display:inline-block;font-size:10.5px;font-weight:600;padding:3px 11px;border-radius:99px;border:1px solid var(--rc-border,#374151);color:var(--rc-text-dim,#9ca3af);white-space:nowrap;background:rgba(255,255,255,.04)}\n.rh-pill.mute{color:#c4c7d0}.rh-pill.ok{color:#34d399;border-color:#34d399}.rh-pill.warn{color:#fbbf24;border-color:#fbbf24}.rh-pill.bad{color:#f87171;border-color:#f87171}\n.rh-provs-h{display:flex;align-items:center;gap:12px;margin-bottom:12px}.rh-provs-h b{font-size:15px}\n.rh-prov-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}\n.rh-prov{border:1px solid var(--rc-border,#374151);border-radius:12px;padding:10px 12px;background:rgba(0,0,0,.18)}\n.rh-prov-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}.rh-prov-n{font-weight:700;font-size:13px;display:flex;align-items:center;gap:8px}.rh-prov-n svg{flex:none}\n.rh-prov-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}\n.rh-sw{display:inline-flex;align-items:center;gap:7px;cursor:pointer;font-size:11px;color:var(--rc-text-dim,#9ca3af)}\n.rh-sw input{display:none}.rh-sw-k{width:32px;height:18px;border-radius:99px;background:#374151;position:relative;transition:background .2s}\n.rh-sw-k::after{content:\"\";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;transition:left .2s}\n.rh-sw input:checked~.rh-sw-k{background:var(--rc-cyan,#D97757)}.rh-sw input:checked~.rh-sw-k::after{left:16px}\n.rh-note{font-size:10.5px;color:var(--rc-text-dim,#6b7280);margin-top:10px;line-height:1.5}\n.rh-user{background:rgba(255,255,255,.03);border:1px solid var(--rc-border,#374151);border-radius:14px;padding:16px 18px;margin-bottom:14px}\n.rh-user.master{border-color:rgba(217,119,87,.5);background:linear-gradient(135deg,rgba(217,119,87,.08),rgba(255,255,255,.02))}\n.rh-user.off{opacity:.7}\n.rh-uhead{display:flex;align-items:flex-start;gap:14px}\n.rh-av{width:44px;height:44px;border-radius:50%;background:linear-gradient(145deg,var(--rc-cyan,#D97757),#7c3aed);display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:700;color:#fff;flex:none;position:relative;overflow:hidden}.rh-av img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}\n.rh-uinfo{flex:1;min-width:0}.rh-uname{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:16px;font-weight:700}\n.rh-role{font-size:10px;font-weight:700;letter-spacing:.5px;padding:3px 10px;border-radius:99px;border:1px solid;background:rgba(255,255,255,.04)}\n.rh-role.owner{color:#c4b5fd;border-color:#8b5cf6}.rh-role.admin{color:#a78bfa;border-color:#8b5cf6}.rh-role.branch{color:#34d399;border-color:#10b981}.rh-role.other{color:#9ca3af;border-color:#6b7280}.rh-role.inv{color:#fbbf24;border-color:#fbbf24}\n.rh-resend{font-size:11px;color:var(--rc-cyan,#D97757);text-decoration:underline;font-weight:500}\n.rh-umeta{display:flex;gap:16px;flex-wrap:wrap;margin-top:5px;font-size:11.5px;color:var(--rc-text-dim,#9ca3af)}.rh-umeta i{margin-right:5px}\n.rh-uside{flex:none}\n.rh-owner{display:inline-flex;align-items:center;gap:7px;font-size:11px;color:var(--rc-cyan,#D97757);padding:5px 14px;border:1px solid rgba(217,119,87,.5);border-radius:99px}\n.rh-status{display:inline-flex;align-items:center;gap:7px;padding:6px 16px;border-radius:99px;font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;border:1px solid}\n.rh-status i{font-size:7px}.rh-status.on{background:rgba(16,185,129,.12);color:#34d399;border-color:rgba(16,185,129,.55)}.rh-status.off{background:rgba(239,68,68,.1);color:#f87171;border-color:rgba(239,68,68,.45)}\n.rh-sec{margin:14px 0 8px;font-size:12px;font-weight:600;color:var(--rc-text-dim,#c4c7d0);display:flex;align-items:center;gap:8px}\n.rh-tags{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.rh-tags.sm{margin-top:10px}\n.rh-tag{cursor:pointer;user-select:none}.rh-tag input{display:none}\n.rh-tag span{display:inline-flex;align-items:center;gap:7px;padding:6px 14px;border-radius:99px;font-size:11.5px;font-weight:600;border:1px solid var(--rc-border,#374151);color:var(--rc-text-dim,#9ca3af);background:rgba(255,255,255,.03);transition:all .15s}\n.rh-tag span i{display:none;font-size:12px}\n.rh-tag span:hover{border-color:var(--rc-cyan,#D97757);color:#fff}\n.rh-tag input:checked+span{background:linear-gradient(135deg,rgba(217,119,87,.35),rgba(124,58,237,.3));border-color:var(--rc-cyan,#D97757);color:#fff;box-shadow:0 0 0 1px rgba(217,119,87,.25) inset}\n.rh-tag input:checked+span i{display:inline}\n.rh-tag.dis{cursor:not-allowed}.rh-tag.dis span{opacity:.55}.rh-tag.dis span:hover{border-color:var(--rc-border,#374151);color:var(--rc-text-dim,#9ca3af)}\n.rh-tag.dis input:checked+span:hover{color:#fff;border-color:var(--rc-cyan,#D97757)}\n.rh-tag.dis span em{font-style:normal;font-size:9.5px;opacity:.8}.rh-tag.dis span i.fa-lock{display:inline}\n.rh-opts{display:flex;align-items:center;gap:18px;flex-wrap:wrap;margin-top:14px;padding-top:12px;border-top:1px solid var(--rc-border,#374151)}\n.rh-opt{display:flex;align-items:center;gap:10px;font-size:12px;color:var(--rc-text-dim,#c4c7d0)}.rh-opt span{display:inline-flex;align-items:center;gap:7px;white-space:nowrap}\n.rh-det{margin-top:12px;border:1px solid var(--rc-border,#374151);border-radius:11px;background:rgba(0,0,0,.15)}\n.rh-det summary{cursor:pointer;list-style:none;padding:10px 14px;font-size:12px;font-weight:600;display:flex;align-items:center;gap:9px}\n.rh-det summary::-webkit-details-marker{display:none}.rh-det summary i{font-size:10px;transition:transform .2s;color:var(--rc-text-dim,#9ca3af)}\n.rh-det[open] summary i{transform:rotate(90deg)}\n.rh-idgrid{display:flex;flex-wrap:wrap;gap:8px;padding:0 14px}.rh-det .rh-tags.sm{padding:0 14px 14px}\n.rh-acts{display:flex;gap:10px;margin-top:14px}\n.rh-search{position:relative;flex:0 1 300px;min-width:180px}.rh-search i.fa-magnifying-glass{position:absolute;left:12px;top:50%;transform:translateY(-50%);font-size:12px;color:var(--rc-text-dim,#9ca3af);pointer-events:none}\n.rh-search input{width:100%;padding:9px 32px 9px 34px;background:rgba(255,255,255,.05);border:1px solid var(--rc-border,#374151);border-radius:10px;color:var(--rc-text,#fff);font-size:12px;font-family:inherit;outline:none}\n.rh-search input:focus{border-color:var(--rc-cyan,#D97757)}.rh-search-x{position:absolute;right:6px;top:50%;transform:translateY(-50%);background:none;border:none;color:var(--rc-text-dim,#9ca3af);cursor:pointer;padding:4px 6px}.rh-search-x:hover{color:#fff}\n.rh-empty{padding:30px 10px;text-align:center;color:var(--rc-text-dim,#9ca3af);font-size:13px}\n.rh-sec-n{font-size:10.5px;padding:1px 8px;border-radius:99px;background:rgba(255,255,255,.08);color:var(--rc-text-dim,#9ca3af)}\n.rh-devs{display:flex;flex-wrap:wrap;gap:8px}\n.rh-dev{display:inline-flex;align-items:center;gap:7px;padding:5px 12px;border-radius:99px;font-size:11.5px;font-weight:600;border:1px solid var(--rc-border,#374151);background:rgba(255,255,255,.03);color:var(--rc-text,#fff)}\n.rh-dev i{font-size:7px;color:#6b7280}.rh-dev.on{border-color:rgba(16,185,129,.55);background:rgba(16,185,129,.08)}.rh-dev.on i{color:#34d399}\n.rh-dev em{font-style:normal;font-weight:500;font-size:10.5px;color:var(--rc-text-dim,#9ca3af)}.rh-dev.on em{color:#34d399}\n.rh-dev.hit{border-color:var(--rc-cyan,#D97757);box-shadow:0 0 0 2px rgba(217,119,87,.3)}\n.rh-dev-none{font-size:11.5px;color:var(--rc-text-dim,#6b7280)}.rh-dev-more{font-size:11px;color:var(--rc-text-dim,#9ca3af);padding:5px 6px}\n.rh-modal{width:1000px}.rh-head{flex-wrap:nowrap}.rh-ttl{flex:0 1 auto;min-width:0}.rh-ttl p{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.rh-head-btns{margin-left:auto;flex:none}.rh-search{flex:1 1 200px;max-width:300px;min-width:140px}.rh-tabs{display:flex;gap:6px;padding:0 22px;border-bottom:1px solid var(--rc-border,#374151);flex-shrink:0}.rh-tab{position:relative;background:none;border:none;color:var(--rc-text-dim,#9ca3af);font-family:inherit;font-size:13px;font-weight:600;padding:12px 14px;cursor:pointer;display:flex;align-items:center;gap:8px;border-bottom:2px solid transparent;margin-bottom:-1px}.rh-tab:hover{color:#fff}.rh-tab.on{color:#fff;border-bottom-color:var(--rc-cyan,#D97757)}.rh-tab .cnt{font-size:10.5px;padding:1px 8px;border-radius:99px;background:rgba(255,255,255,.08);color:var(--rc-text-dim,#9ca3af)}.rh-tab .dot{width:8px;height:8px;border-radius:50%;background:#fbbf24;box-shadow:0 0 0 3px rgba(251,191,36,.18)}.rh-pane{display:none;flex:1;min-height:0;overflow-y:auto;flex-direction:column}.rh-pane.on{display:flex}.rh-pane .rh-list{overflow:visible;flex:none}#r-rollout-card{padding:16px 22px 22px;overflow:visible}.rh-sum{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:11.5px;color:var(--rc-text-dim,#9ca3af);padding:9px 14px;margin:14px 22px 0;border:1px solid var(--rc-border,#374151);border-radius:11px;background:rgba(255,255,255,.025);cursor:pointer}.rh-sum:hover{border-color:var(--rc-cyan,#D97757)}.rh-sum b{color:#fff;font-weight:600}.rh-sum .sep{width:1px;height:14px;background:var(--rc-border,#374151)}.rh-sum .go{margin-left:auto;color:var(--rc-cyan,#D97757);font-weight:600}.rh-provs{padding:12px 16px}.rh-provs-h{margin-bottom:10px}\n.rh-tag input:checked+span i.rh-car-btn{display:inline-flex}.rh-car-btn{align-items:center;justify-content:center;width:20px;height:20px;margin:-3px -6px -3px 2px;border-radius:50%;font-size:10px;opacity:.8;cursor:pointer;transition:background .15s,opacity .15s}.rh-car-btn:hover{opacity:1;background:rgba(255,255,255,.16)}\n";
    st.textContent += "\n.rh-hb-mode{display:inline-flex;border:1px solid var(--rc-border,#374151);border-radius:6px;overflow:hidden}.rh-hb-mode button{background:none;border:none;color:var(--rc-text-dim,#9ca3af);font:inherit;font-size:11px;padding:5px 14px;cursor:pointer}.rh-hb-mode button.on{background:rgba(217,119,87,.16);color:#D97757;font-weight:700}" +
      "\n.rh-hb-box{display:flex;flex-wrap:wrap;align-items:center;gap:6px;background:rgba(255,255,255,.05);border:1px solid var(--rc-border,#374151);border-radius:4px;padding:6px 8px;min-height:38px;cursor:text;transition:border-color .2s}.rh-hb-box:focus-within{border-color:#D97757;box-shadow:0 0 10px rgba(217,119,87,.2)}" +
      "\n.rh-hb-chip{display:inline-flex;align-items:center;gap:6px;background:rgba(217,119,87,.1);border:1px solid rgba(217,119,87,.3);color:#D97757;padding:3px 6px 3px 10px;border-radius:14px;font-size:12px;white-space:nowrap}.rh-hb-chip.reg{background:rgba(245,158,11,.12);border-color:rgba(245,158,11,.45);color:#f59e0b}.rh-hb-chip.done{background:rgba(16,185,129,.12);border-color:rgba(16,185,129,.45);color:#10b981}.rh-hb-chip.flash{animation:rhHbFlash .6s 2}@keyframes rhHbFlash{50%{opacity:.25}}" +
      "\n.rh-hb-chip button{background:none;border:none;color:inherit;cursor:pointer;font-size:14px;line-height:1;padding:0;opacity:.7}.rh-hb-chip button:hover{opacity:1;color:#ef4444}" +
      "\n.rh-hb-in{flex:1 1 140px;min-width:140px;background:transparent!important;border:none!important;outline:none;color:var(--rc-text,#fff);font:inherit;font-size:12px;padding:4px 2px}" +
      "\n.rh-hb-count{font-size:11px;color:var(--rc-text-dim,#9ca3af);margin-top:6px}" +
      "\n.rh-hb-tbl{width:100%;border-collapse:collapse;table-layout:fixed;font-size:11px}.rh-hb-tbl th{font-weight:400;text-align:left;color:var(--rc-text-dim,#6b7280);padding:4px 6px 4px 0}.rh-hb-tbl td{border-top:1px solid var(--rc-border,#1f2937);padding:5px 6px 5px 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.rh-hb-tbl input,.rh-hb-tbl select{width:100%;box-sizing:border-box;padding:4px 7px;background:rgba(255,255,255,.05);border:1px solid var(--rc-border,#374151);color:var(--rc-text,#fff);border-radius:4px;font:inherit;font-size:11px}.rh-hb-tbl select{background:var(--rc-bg-2,#1f2937)}" +
      "\n.rh-ichip{display:inline-flex;align-items:center;gap:7px;font-size:10.5px;font-weight:600;padding:3px 10px;border-radius:99px;border:1px solid #6b7280;color:#9ca3af;text-decoration:none;white-space:nowrap;cursor:pointer}.rh-ichip:hover{filter:brightness(1.2)}" +
      "\n.rh-ichip.wait{border-color:#fbbf24;color:#fbbf24;background:rgba(251,191,36,.08)}.rh-ichip.bad{border-color:#f87171;color:#f87171;background:rgba(248,113,113,.08)}.rh-ichip.ok{border-color:#34d399;color:#34d399;background:rgba(16,185,129,.08)}" +
      "\n.rh-idots{display:inline-flex;gap:3px}.rh-idots i{display:block;width:6px;height:6px;border-radius:50%;background:#4b5563}.rh-idots i.g{background:#34d399}.rh-idots i.wait{background:#fbbf24}.rh-idots i.bad{background:#f87171}.rh-idots i.idle{background:#9ca3af}" +
      "\n.rh-drawer{position:fixed;top:0;right:0;height:100vh;width:340px;max-width:92vw;z-index:100001;background:var(--rc-bg,#0f1115);border-left:1px solid var(--rc-border,#374151);box-shadow:-12px 0 40px rgba(0,0,0,.5);padding:18px 18px 24px;overflow-y:auto;color:var(--rc-text,#fff);font-family:inherit;animation:rhDrIn .18s ease-out}@keyframes rhDrIn{from{transform:translateX(30px);opacity:0}}" +
      "\n.rh-dr-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}.rh-dr-head b{font-size:15px}.rh-dr-sum{margin:12px 0 4px;font-size:11.5px;color:var(--rc-text-dim,#9ca3af)}" +
      "\n.rh-tl{margin:14px 0 6px 6px;border-left:2px solid var(--rc-border,#374151);padding-left:16px}.rh-ev{position:relative;margin-bottom:14px;font-size:12px;line-height:1.45}.rh-ev::before{content:'';position:absolute;left:-22px;top:3px;width:10px;height:10px;border-radius:50%;background:#34d399}" +
      "\n.rh-ev.wait::before{background:#fbbf24}.rh-ev.bad::before{background:#f87171}.rh-ev.idle::before{background:#4b5563}.rh-ev.idle b{color:var(--rc-text-dim,#9ca3af)}.rh-ev b{font-weight:600;display:block}.rh-ev span{font-size:11px;color:var(--rc-text-dim,#9ca3af)}.rh-dr-act{margin-top:8px}" +
      "\n.rh-isum{margin:16px 22px 0;border:1px solid var(--rc-border,#374151);border-radius:12px;padding:12px 14px;background:rgba(255,255,255,.025)}.rh-isum-h{font-size:13px;font-weight:700;margin-bottom:10px;display:flex;align-items:center;gap:8px}" +
      "\n.rh-isum-g{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px}.rh-isum-g button{background:rgba(255,255,255,.04);border:1px solid var(--rc-border,#374151);border-radius:9px;padding:8px 6px;color:var(--rc-text,#fff);font-family:inherit;cursor:pointer;text-align:center}.rh-isum-g button:hover{border-color:var(--rc-cyan,#D97757)}.rh-isum-g b{display:block;font-size:18px}.rh-isum-g span{font-size:10.5px;color:var(--rc-text-dim,#9ca3af)}" +
      "\n.rh-ifbar{margin:12px 22px 0;font-size:11.5px;color:var(--rc-text-dim,#c4c7d0);display:flex;align-items:center;gap:6px}.rh-ifbar b{color:#fff}.rh-ifbar a{margin-left:8px;color:var(--rc-cyan,#D97757);text-decoration:none}" +
      "\n.rh-hb-st{text-align:right}.rh-hb-st.ok{color:#10b981}.rh-hb-st.warn{color:#f59e0b}.rh-hb-st.err{color:#ef4444;white-space:normal}.rh-hb-st.busy{color:var(--rc-text-dim,#9ca3af)}";
    document.head.appendChild(st);
  }
  window.rOpenHospitalUsers = function () {
    if (RS.userRole !== 'superadmin') return;
    var nav = document.getElementById('r-nav-dropdown');
    if (nav) nav.classList.add('hidden');
    _ensureHuStyle(); if (window.rHuTab) rHuTab('u');
    var modal = document.getElementById('r-husers-modal');
    if (modal) { modal.classList.remove('hidden'); _loadHospitalUsers(); }
  };

  // Ask the server to send queued invitation e-mails (SMTP secret stays server-side; nothing is sent until the phase has started).
  function _flushInvites() {
    try {
      fetch(RASUMI_SUPABASE_URL + '/functions/v1/send-invite-emails', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: RASUMI_SUPABASE_ANON_KEY, Authorization: 'Bearer ' + RASUMI_SUPABASE_ANON_KEY }, body: '{}' }).catch(function () {});
    } catch (e) { }
  }
  // Send Invite = the e-mail goes out right away (no separate Resend click). Queues it now, even before the
  // invitation phase has started; "already sent" (phase running, the invite queued itself) counts as sent.
  function _sendInviteNow(username) {
    if (!username || !RS.supa) return Promise.resolve(false);
    return RS.supa.rpc('rpc_resend_invite', { p_username: username }).then(function (r) {
      if (r.error) return false;
      return !(r.data && r.data.success === false) || /already sent/i.test((r.data && r.data.reason) || '');
    }).catch(function () { return false; });
  }
  // One click only: the link locks while sending and stays "Sent" (server also refuses a resend within 1 min
  // or once the person has already signed up — see sql/invite_resend_guard_v1.sql).
  window.rResendInvite = function (username, el) {
    if (RS.userRole !== 'superadmin' || !RS.supa) return;
    if (el && el.dataset.busy) return;
    var orig = el ? el.innerHTML : '';
    var lock = function (html, title) { if (!el) return; el.dataset.busy = '1'; el.innerHTML = html; el.style.pointerEvents = 'none'; el.style.opacity = '.7'; if (title) el.title = title; };
    var unlock = function () { if (!el) return; delete el.dataset.busy; el.innerHTML = orig; el.style.pointerEvents = ''; el.style.opacity = ''; };
    lock('<i class="fa-solid fa-spinner fa-spin"></i> Sending…');
    RS.supa.rpc('rpc_resend_invite', { p_username: username }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      if (res.data && res.data.success === false) {
        var why = res.data.reason || 'Could not resend';
        rToast(why, 'error');
        if (/already signed up/i.test(why)) lock('<i class="fa-solid fa-user-check"></i> Signed up', why);
        else if (/already sent/i.test(why)) lock('<i class="fa-solid fa-check"></i> Sent', why);
        else unlock();
        return;
      }
      lock('<i class="fa-solid fa-check"></i> Sent', 'Invitation e-mail queued');
      rToast('Invitation e-mail queued for ' + username, 'success'); _flushInvites();
    }).catch(function (e) { unlock(); rToast('Error: ' + (e.message || String(e)), 'error'); });
  };
  var _hDepts = null;
  function _loadDepts() {
    if (_hDepts || !RS.supa) return Promise.resolve(_hDepts || []);
    return RS.supa.from('departments').select('code,name').eq('is_active', true).order('sort').then(function (r) {
      _hDepts = (r && r.data) || [];
      var sel = document.getElementById('r-hinv-dept');
      if (sel) sel.innerHTML = '<option value="">- department -</option>' + _hDepts.map(function (d) { return '<option value="' + esc(d.code) + '">' + esc(d.name) + '</option>'; }).join('');
      return _hDepts;
    }, function () { return []; });
  }
  function _deptOpts(sel) {
    return '<option value="">- none -</option>' + (_hDepts || []).map(function (d) {
      return '<option value="' + esc(d.code) + '"' + (d.code === sel ? ' selected' : '') + '>' + esc(d.name) + '</option>';
    }).join('');
  }

  var _SVG_GOOGLE = '<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"/><path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>';
  var _SVG_MS = '<svg viewBox="0 0 23 23" width="18" height="18" aria-hidden="true"><path fill="#f35325" d="M1 1h10v10H1z"/><path fill="#81bc06" d="M12 1h10v10H12z"/><path fill="#05a6f0" d="M1 12h10v10H1z"/><path fill="#ffba08" d="M12 12h10v10H12z"/></svg>';
  function _loadRolloutCard() {
    var el = document.getElementById('r-rollout-card');
    if (!el || !RS.supa || RS.userRole !== 'superadmin') return;
    Promise.all([
      RS.supa.rpc('login_policy', { p_hostname: 'admin-console' }),
      RS.supa.rpc('rpc_provider_status')
    ]).then(function (rr) {
      var p = (rr[0] && rr[0].data) || {};
      var ps = (rr[1] && rr[1].data && rr[1].data.success) ? rr[1].data.providers : [];
      el.style.display = 'block';
      var h = '';
      // ---- Invitation phase card ----
      var pill = function (txt, cls) { return '<span class="rh-pill ' + (cls || '') + '">' + txt + '</span>'; };
      if (!p.started) {
        var can = !!p.ready;
        h += '<div class="rh-card rh-phase"><div class="rh-tile"><i class="fa-solid fa-paper-plane"></i></div>' +
          '<div class="rh-phase-tx"><div class="rh-phase-h">Invitation Phase ' + pill('Not Started', 'mute') + '</div>' +
          '<div class="rh-sub">Collect e-mails first. START opens sign-up and begins the 14-day period.' + (can ? '' : ' (Sign-up screen not released yet, START is locked.)') + '</div></div>' +
          '<div class="rh-vsep"></div><div class="rh-win"><i class="fa-regular fa-calendar"></i><div><small>Sign-up window</small><b>14 days</b></div></div>' +
          '<button class="rh-btn primary" ' + (can ? '' : 'disabled ') + 'onclick="rRolloutStart()"><i class="fa-solid fa-play"></i> Start Invitation</button></div>';
        // ---- Test devices (pilot): these PCs see sign-up + banner before START (= "Test on this device" in Rasumi Apps) ----
        h += '<div class="rh-card rh-phase" id="r-pilot-card" style="flex-wrap:wrap"><div class="rh-tile"><i class="fa-solid fa-flask"></i></div>' +
          '<div class="rh-phase-tx"><div class="rh-phase-h">Test Devices</div>' +
          '<div class="rh-sub">These PCs see the Sign up screen and the invitation banner now, as if the phase had started. Nobody else is affected.</div>' +
          '<div id="r-pilot-hosts" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px"><span class="rh-sub"><span class="r-spin"></span> Loading…</span></div></div>' +
          '<div class="rh-vsep"></div><div style="display:flex;flex-direction:column;gap:6px;min-width:220px">' +
          '<div style="display:flex;gap:6px"><input id="r-pilot-add" class="rh-in" list="r-pilot-dl" placeholder="PC hostname" style="flex:1;min-width:0"><datalist id="r-pilot-dl"></datalist>' +
          '<button class="rh-btn ghost sm" onclick="rPilotAdd()"><i class="fa-solid fa-plus"></i> Add</button></div>' +
          '<select id="r-pilot-days" class="rh-in" onchange="rPilotSave()" title="What the banner shows on test devices"><option value="14">Banner: 14 days left</option><option value="3">Banner: 3 days left</option><option value="1">Banner: last day</option><option value="0">Banner: ended</option></select></div></div>';
      } else {
        var d = p.days_left || 0, cls = p.expired ? 'bad' : d <= 3 ? 'warn' : 'ok';
        h += '<div class="rh-card rh-phase"><div class="rh-tile"><i class="fa-solid fa-paper-plane"></i></div>' +
          '<div class="rh-phase-tx"><div class="rh-phase-h">Invitation Phase ' + pill(p.expired ? 'Ended' : 'Day ' + Math.min(14, 15 - d) + ' of 14', cls) + '</div>' +
          '<div class="rh-sub">Started ' + new Date(p.started_at).toLocaleDateString('en-GB') + ' · ' + (p.expired ? 'ended ' : 'ends ') + new Date(p.legacy_until).toLocaleDateString('en-GB') + '</div></div>' +
          '<div class="rh-vsep"></div><div class="rh-win"><i class="fa-regular fa-calendar"></i><div><small>' + (p.expired ? 'Phase' : 'Remaining') + '</small><b>' + (p.expired ? 'Ended' : d + ' days') + '</b></div></div></div>';
      }
      // ---- Store Portal sign-on (Rasumi Apps account -> Store Portal without its own login) ----
      h += '<div class="rh-card rh-phase"><div class="rh-tile"><i class="fa-solid fa-store"></i></div>' +
        '<div class="rh-phase-tx"><div class="rh-phase-h">Store Portal Sign-on</div>' +
        '<div class="rh-sub">Off = everyone uses the Store Portal login. Pilot = pilot e-mails only. All = every linked individual ID (2FA required).</div>' +
        '<div id="r-pe-box" style="display:none;margin-top:8px">' +
        '<div class="rh-sub" style="margin-bottom:4px">Pilot e-mails (also used for the sign-up pilot). An e-mail change follows automatically.</div>' +
        '<div id="r-pe-list" style="display:flex;flex-wrap:wrap;gap:6px"></div>' +
        '<div style="display:flex;gap:6px;margin-top:6px;max-width:420px"><input id="r-pe-add" class="rh-in" placeholder="name@company.com" style="flex:1;min-width:0">' +
        '<button class="rh-btn ghost sm" onclick="rPilotEmailAdd()"><i class="fa-solid fa-plus"></i> Add</button></div></div></div>' +
        '<div class="rh-vsep"></div><select id="r-store-sso" class="rh-in" onchange="rSetStoreSso()" disabled><option value="off">Off</option><option value="pilot">Pilot</option><option value="all">All</option></select></div>';
      // ---- Sign-in providers card ----
      var pv = p.providers || {};
      h += '<div class="rh-card rh-provs"><div class="rh-provs-h"><div class="rh-tile sm"><i class="fa-solid fa-shield-halved"></i></div><div><b>Sign-in Providers</b><div class="rh-sub">OAuth / SSO configuration</div></div></div><div class="rh-prov-grid">';
      ps.forEach(function (x) {
        var m = _PROV_META[x.provider]; if (!m) return;
        var st = _provStatus(x), idp = x.provider === 'google' ? 'r-prov-google' : 'r-prov-ms', on = x.provider === 'google' ? pv.google : pv.microsoft;
        h += '<div class="rh-prov"><div class="rh-prov-top"><span class="rh-prov-n">' + (x.provider === 'google' ? _SVG_GOOGLE : _SVG_MS) + ' ' + m.label + '</span>' +
          '<label class="rh-sw" title="Show the ' + m.label + ' icon on the login screen"><input type="checkbox" id="' + idp + '"' + (on ? ' checked' : '') + ' onchange="rSetProviders()"><span class="rh-sw-t">Icon</span><span class="rh-sw-k"></span></label></div>' +
          '<div class="rh-prov-row"><span class="rh-pill" style="color:' + st.col + ';border-color:' + st.col + ';">' + st.txt + '</span>' +
          '<input type="date" class="rh-in sm" id="r-pexp-' + x.provider + '" value="' + (x.expires_on || '') + '">' +
          '<button class="rh-btn ghost sm" onclick="rProviderSaveExpiry(\'' + x.provider + '\')">Save</button>' +
          '<button class="rh-btn ghost sm" onclick="rProviderRotate(\'' + x.provider + '\')"><i class="fa-solid fa-rotate"></i> Rotate</button></div></div>';
      });
      h += '</div><div class="rh-note"><i class="fa-solid fa-circle-info"></i> Only the expiry date is stored here. The secret itself is entered in Supabase. Leave the date empty if the secret does not expire. Switch an icon on only after the provider is set up in Supabase.</div></div>';
      el.innerHTML = h;
      if (!p.started) _loadPilot();
      RS.supa.rpc('rpc_store_sso_get').then(function (r) {
        var sel = document.getElementById('r-store-sso');
        if (sel && r && r.data && r.data.mode) { sel.value = r.data.mode; sel.disabled = false; }
        _loadPilotEmails();
      }).catch(function () { });
      // compact summary on the Users tab + attention dot on the second tab
      var sum = document.getElementById('r-hu-sum'), dot = document.getElementById('r-hu-dot');
      var phase = !p.started ? 'Invitation <b>Not started</b>' : p.expired ? 'Invitation <b style="color:#f87171">Ended</b>' : 'Invitation <b style="color:#34d399">Day ' + Math.min(14, 15 - (p.days_left || 0)) + ' of 14</b>';
      var parts = [phase], attn = !!(p.started && !p.expired);
      ps.forEach(function (x) { var m = _PROV_META[x.provider]; if (!m) return; var st = _provStatus(x); if (st.lvl >= 2) attn = true; parts.push(m.label + ' <b style="color:' + st.col + '">' + (x.days_left === null || x.days_left === undefined ? 'no expiry' : (st.lvl === 1 ? 'OK · ' + x.days_left + ' days' : st.txt.toLowerCase())) + '</b>'); });
      if (sum) { sum.innerHTML = '<i class="fa-solid fa-paper-plane"></i>' + parts.join('<span class="sep"></span>') + '<span class="go">Manage <i class="fa-solid fa-arrow-right"></i></span>'; sum.style.display = ''; }
      if (dot) dot.style.display = attn ? '' : 'none';
    });
  }
  // ---- Test devices (pilot hosts) ----
  var _pilotHosts = [];
  function _renderPilotHosts() {
    var box = document.getElementById('r-pilot-hosts'); if (!box) return;
    box.innerHTML = _pilotHosts.length ? _pilotHosts.map(function (h, i) {
      return '<span class="rh-pill" style="display:inline-flex;align-items:center;gap:6px"><i class="fa-solid fa-desktop"></i> ' + esc(h) +
        '<a href="#" title="Remove" onclick="rPilotRemove(' + i + ');return false;" style="color:inherit;opacity:.7"><i class="fa-solid fa-xmark"></i></a></span>';
    }).join('') : '<span class="rh-sub">No test devices.</span>';
  }
  function _loadPilot() {
    if (!RS.supa) return;
    RS.supa.rpc('rpc_pilot_get').then(function (r) {
      if (r.error) throw new Error(r.error.message);
      var d = r.data || {};
      _pilotHosts = (d.hosts || []).slice();
      var sel = document.getElementById('r-pilot-days');
      if (sel) { var v = Math.min(14, d.days == null ? 14 : d.days); sel.value = String(v >= 14 ? 14 : v >= 3 ? 3 : v >= 1 ? 1 : 0); }
      _renderPilotHosts();
      // hostname suggestions from known devices
      var dl = document.getElementById('r-pilot-dl');
      if (dl) {
        var seen = {}; Object.keys(_huDev || {}).forEach(function (k) { (_huDev[k] || []).forEach(function (x) { if (x.hostname) seen[String(x.hostname).toLowerCase()] = 1; }); });
        dl.innerHTML = Object.keys(seen).sort().map(function (h) { return '<option value="' + esc(h) + '">'; }).join('');
      }
    }).catch(function (e) { var b = document.getElementById('r-pilot-hosts'); if (b) b.innerHTML = '<span class="rh-sub" style="color:#ef4444">' + esc(e.message || String(e)) + '</span>'; });
  }
  window.rPilotSave = function () {
    if (RS.userRole !== 'superadmin' || !RS.supa) return;
    var sel = document.getElementById('r-pilot-days');
    RS.supa.rpc('rpc_pilot_set', { p_hosts: _pilotHosts, p_days: sel ? parseInt(sel.value, 10) : 14 }).then(function (r) {
      if (r.error) throw new Error(r.error.message);
      if (r.data && r.data.success === false) throw new Error(r.data.reason || 'Could not save');
      rToast('Test devices saved', 'success'); _loadPilot();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); _loadPilot(); });
  };
  window.rPilotAdd = function () {
    var inp = document.getElementById('r-pilot-add'); if (!inp) return;
    var h = inp.value.trim().toLowerCase();
    if (!h) { rToast('Enter a PC hostname', 'error'); return; }
    if (_pilotHosts.indexOf(h) === -1) _pilotHosts.push(h);
    inp.value = ''; rPilotSave();
  };
  window.rPilotRemove = function (i) { _pilotHosts.splice(i, 1); rPilotSave(); };

  window.rHuTab = function (t) {
    ['u', 'i'].forEach(function (k) {
      var b = document.getElementById('r-hu-tab-' + k), pn = document.getElementById('r-hu-pane-' + k);
      if (b) b.classList.toggle('on', k === t); if (pn) pn.classList.toggle('on', k === t);
    });
    var sr = document.querySelector('.rh-search'); if (sr) sr.style.visibility = t === 'u' ? 'visible' : 'hidden';
  };
  // ---- Pilot e-mails (auth_rollout.pilot_emails) - visible + editable; shown while Store sign-on is Pilot ----
  var _pilotEmails = [];
  function _renderPilotEmails() {
    var box = document.getElementById('r-pe-box'), list = document.getElementById('r-pe-list'), sel = document.getElementById('r-store-sso');
    if (box) box.style.display = (sel && sel.value === 'pilot') ? '' : 'none';
    if (!list) return;
    list.innerHTML = _pilotEmails.length ? _pilotEmails.map(function (e, i) {
      return '<span class="rh-pill" style="display:inline-flex;align-items:center;gap:6px"><i class="fa-regular fa-envelope"></i> ' + esc(e) +
        '<a href="#" title="Remove" onclick="rPilotEmailRemove(' + i + ');return false;" style="color:inherit;opacity:.7"><i class="fa-solid fa-xmark"></i></a></span>';
    }).join('') : '<span class="rh-sub">No pilot e-mails.</span>';
  }
  function _loadPilotEmails() {
    if (!RS.supa) return;
    RS.supa.rpc('rpc_pilot_emails_get').then(function (r) {
      if (r.error) throw new Error(r.error.message);
      _pilotEmails = ((r.data && r.data.emails) || []).slice();
      _renderPilotEmails();
    }).catch(function () { _renderPilotEmails(); });
  }
  function _savePilotEmails() {
    RS.supa.rpc('rpc_pilot_emails_set', { p_emails: _pilotEmails }).then(function (r) {
      if (r.error) throw new Error(r.error.message);
      rToast('Pilot e-mails saved', 'success'); _loadPilotEmails();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); _loadPilotEmails(); });
  }
  window.rPilotEmailAdd = function () {
    if (RS.userRole !== 'superadmin' || !RS.supa) return;
    var inp = document.getElementById('r-pe-add'); if (!inp) return;
    var e = inp.value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { rToast('Enter a valid e-mail', 'error'); return; }
    if (_pilotEmails.indexOf(e) === -1) _pilotEmails.push(e);
    inp.value = ''; _savePilotEmails();
  };
  window.rPilotEmailRemove = function (i) {
    if (RS.userRole !== 'superadmin' || !RS.supa) return;
    _pilotEmails.splice(i, 1); _savePilotEmails();
  };

  window.rSetStoreSso = async function () {
    if (RS.userRole !== 'superadmin' || !RS.supa) return;
    var sel = document.getElementById('r-store-sso'); if (!sel) return;
    var mode = sel.value;
    if (mode === 'all' && !await rConfirm('Turn Store Portal sign-on ON for every linked individual ID?\n\nThey will need two-step verification to open the Store Portal.')) { RS.supa.rpc('rpc_store_sso_get').then(function (r) { if (r && r.data && r.data.mode) sel.value = r.data.mode; }); return; }
    RS.supa.rpc('rpc_store_sso_set', { p_mode: mode }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      rToast('Store Portal sign-on: ' + mode.toUpperCase(), 'success');
      _renderPilotEmails();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };
  window.rSetProviders = function () {
    if (RS.userRole !== 'superadmin' || !RS.supa) return;
    RS.supa.rpc('rpc_rollout_providers', { p_google: document.getElementById('r-prov-google').checked, p_microsoft: document.getElementById('r-prov-ms').checked }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      rToast('Sign-in icons updated', 'success');
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };
  // ---- Sign-in provider secrets: expiry tracking (dates only; the secrets themselves stay in Supabase) ----
  var _PROV_META = {
    microsoft: { label: 'Microsoft', where: 'Entra admin center > App registrations > Rasumi Apps > Certificates & secrets', url: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationMenuBlade/~/Credentials/appId/0dfb2a77-73ed-4a4d-b360-d5718f5fd6c5/isMSAApp~/false', supa: 'Azure' },
    google: { label: 'Google', where: 'Google Cloud > APIs & Services > Credentials > OAuth client', url: 'https://console.cloud.google.com/auth/clients', supa: 'Google' }
  };
  var SUPA_AUTH_URL = 'https://supabase.com/dashboard/project/seqlkwdghibmsfkbuwqq/auth/providers?provider=';
  function _provStatus(p) {
    if (p.days_left === null || p.days_left === undefined) return { txt: 'NO EXPIRY SET', col: '#6b7280', lvl: 0 };
    if (p.days_left < 0) return { txt: 'EXPIRED ' + (-p.days_left) + 'd AGO', col: '#ef4444', lvl: 3 };
    if (p.days_left <= 14) return { txt: p.days_left + ' DAYS LEFT', col: '#ef4444', lvl: 3 };
    if (p.days_left <= 60) return { txt: p.days_left + ' DAYS LEFT', col: '#f1c40f', lvl: 2 };
    return { txt: 'OK · ' + p.days_left + ' days', col: '#10b981', lvl: 1 };
  }
  window._rCheckProviderExpiry = function () {
    if (RS.userRole !== 'superadmin' || !RS.supa) return;
    RS.supa.rpc('rpc_provider_status').then(function (res) {
      var old = document.getElementById('r-prov-expiry-banner'); if (old) old.remove();
      var d = res && res.data; if (!d || !d.success) return;
      var worst = null, names = [];
      d.providers.forEach(function (p) { var s = _provStatus(p); if (s.lvl >= 2) { names.push((_PROV_META[p.provider] || {}).label + ' (' + (p.days_left < 0 ? 'expired' : p.days_left + 'd') + ')'); if (!worst || s.lvl > worst.lvl) worst = s; } });
      if (!worst) return;
      var b = document.createElement('div');
      b.id = 'r-prov-expiry-banner';
      var red = worst.lvl >= 3;
      b.style.cssText = 'position:fixed;bottom:0;left:0;right:0;z-index:9997;text-align:center;font-size:11px;padding:6px 12px;letter-spacing:.5px;cursor:pointer;background:' + (red ? 'rgba(239,68,68,0.14)' : 'rgba(241,196,15,0.14)') + ';border-top:1px solid ' + worst.col + ';color:' + worst.col + ';';
      b.textContent = 'Sign-in secret expiring: ' + names.join(', ') + ' — click to open Settings › App Users and rotate';
      b.insertAdjacentHTML('afterbegin', _ico('ui/warning') + ' ');
      b.onclick = function () { b.remove(); if (window.rOpenHospitalUsers) window.rOpenHospitalUsers(); };
      document.body.appendChild(b);
    });
  };
  window.rProviderSaveExpiry = function (prov) {
    if (RS.userRole !== 'superadmin' || !RS.supa) return;
    var v = (document.getElementById('r-pexp-' + prov) || {}).value || null;
    RS.supa.rpc('rpc_provider_set_expiry', { p_provider: prov, p_expires_on: v }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      if (res.data && res.data.success === false) { rToast(res.data.reason || 'Could not save', 'error'); return; }
      rToast('Expiry date saved', 'success');
      _loadRolloutCard(); window._rCheckProviderExpiry();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };
  window.rProviderRotate = function (prov) {
    var m = _PROV_META[prov]; if (!m) return;
    var md = document.getElementById('r-prov-rotate'); if (md) md.remove();
    md = document.createElement('div'); md.id = 'r-prov-rotate';
    md.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;';
    md.innerHTML = '<div style="background:var(--rc-bg,#111827);border:1px solid var(--rc-border,#374151);border-radius:10px;padding:20px 24px;max-width:520px;width:92%;color:var(--rc-text,#fff);font-size:12px;line-height:1.6;">' +
      '<div style="font-size:14px;font-weight:700;margin-bottom:10px;">Rotate ' + m.label + ' secret</div>' +
      '<ol style="margin:0 0 12px 18px;padding:0;">' +
      '<li>Open <b>' + m.label + '</b> and create a <b>new</b> client secret (keep the old one until step 4). <a href="' + m.url + '" target="_blank" rel="noopener" style="color:var(--rc-cyan,#D97757);">Open ' + m.label + ' ↗</a><div style="font-size:10px;color:var(--rc-text-dim,#9ca3af);">' + m.where + '</div></li>' +
      '<li>Copy the secret <b>Value</b> (not the Secret ID). It is shown only once.</li>' +
      '<li>Open the Supabase provider panel, paste it in <b>Secret Value</b> and Save. <a href="' + SUPA_AUTH_URL + m.supa + '" target="_blank" rel="noopener" style="color:var(--rc-cyan,#D97757);">Open Supabase ↗</a><div style="font-size:10px;color:var(--rc-text-dim,#9ca3af);">Browser autofill may pre-fill the field. Overwrite it.</div></li>' +
      '<li>Test a sign-in with the ' + m.label + ' icon, then delete the old secret.</li>' +
      '<li>Come back here and update the <b>expiry date</b> of the new secret.</li></ol>' +
      '<div style="text-align:right;"><button onclick="document.getElementById(\'r-prov-rotate\').remove()" style="padding:6px 16px;background:transparent;color:inherit;border:1px solid var(--rc-border,#374151);border-radius:4px;cursor:pointer;font-family:inherit;font-size:11px;">Close</button></div></div>';
    document.body.appendChild(md);
  };
  window.rRolloutStart = async function () {
    if (RS.userRole !== 'superadmin' || !RS.supa) return;
    if (!await rConfirm('Start the invitation phase now?\n\nThe 14-day period begins immediately. Invited users can sign up and every legacy-ID login will show the sign-up banner. This cannot be undone.')) return;
    RS.supa.rpc('rpc_rollout_start').then(function (res) {
      if (res.error) throw new Error(res.error.message);
      if (res.data && res.data.success === false) { rToast(res.data.reason || 'Could not start', 'error'); return; }
      rToast('Invitation phase started — 14 days from now', 'success'); _flushInvites();
      _loadRolloutCard();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };

  var _huDev = {};
  function _huAgo(iso) {
    if (!iso) return '';
    var m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    if (m < 1) return 'just now'; if (m < 60) return m + 'm ago';
    var h = Math.round(m / 60); if (h < 48) return h + 'h ago';
    return Math.round(h / 24) + 'd ago';
  }
  window.rHuFilter = function () {
    var inp = document.getElementById('r-hu-search'); if (!inp) return;
    var q = inp.value.trim().toLowerCase();
    var x = document.getElementById('r-hu-search-x'); if (x) x.style.display = q ? '' : 'none';
    var cards = document.querySelectorAll('#r-husers-list .rh-user'), shown = 0;
    cards.forEach(function (c) {
      var hit = (!q || (c.getAttribute('data-q') || '').indexOf(q) !== -1) && (!_invFilter || c.getAttribute('data-stage') === _invFilter);
      c.style.display = hit ? '' : 'none'; if (hit) shown++;
      c.querySelectorAll('.rh-dev').forEach(function (d) { d.classList.toggle('hit', !!q && (d.getAttribute('data-h') || '').indexOf(q) !== -1); });
    });
    var em = document.getElementById('r-hu-empty');
    if (!em) { em = document.createElement('div'); em.id = 'r-hu-empty'; em.className = 'rh-empty'; var l = document.getElementById('r-husers-list'); if (l) l.appendChild(em); }
    em.style.display = (q && !shown) ? '' : 'none'; em.textContent = 'No user or device matches "' + inp.value.trim() + '".';
    var cnt = document.getElementById('r-hu-count'); if (cnt) cnt.textContent = q ? shown + ' of ' + cards.length : '';
  };
  window.rHuClearSearch = function () { var i = document.getElementById('r-hu-search'); if (i) { i.value = ''; rHuFilter(); i.focus(); } };
  function _loadHospitalUsers() {
    var list = document.getElementById('r-husers-list');
    if (!list || !RS.supa) return;
    _loadRolloutCard();
    _loadDepts().then(function () { _renderHospitalUsers(list); });
  }
  // ---- Invitation progress (rpc_admin_invite_progress): one chip on the card, details in a side panel ----
  var _huInv = {}, _invFilter = '';
  // ── WhatsApp alerts per user (sql/po_mailer/wa_alerts_split_v1.sql). Same columns as PO Mailer > Settings, so a
  // change here applies to the next alert at once, and the user's app shows it within 30 s. ──
  var _huWa = {}, _HU_WA_BR = ['FVKL', 'FVT', 'FVL', 'FVG', 'RSA'];
  // What this user's WhatsApp actually receives (Owner 01/12/2026: the card must say it), rebuilt when a switch changes.
  var _huWaCtx = {};
  function _huWaRecv(sid) {
    var c = _huWaCtx[sid] || {}, g = function (p) { return document.getElementById(p + sid); };
    var ph = ((g('uwaph_') || {}).value || '').replace(/\D/g, ''), pur = !!(g('uwap_') || {}).checked, sto = !!(g('uwas_') || {}).checked;
    var sa = c.role === 'SUPER_ADMIN', pr = c.prof || {}, prole = String(pr.role || '').toUpperCase(), pbr = String(pr.home_branch_code || '').toUpperCase();
    var brs = _HU_WA_BR.filter(function (b) { var x = document.getElementById('uwab_' + sid + '_' + b); return x && x.checked; });
    var brTxt = brs.length ? brs.join(', ') : 'all branches';
    var li = function (t, d) { return '<li><b>' + t + '</b>' + (d ? ' <span>' + d + '</span>' : '') + '</li>'; };
    var out = [];
    if (pur) {
      out.push(li('Daily stock alert', 'all branches, one message; reply VIEW LIST'));
      out.push(li('Stock alert per branch', brTxt + '; View list / Proceed all / KIV'));
      out.push(li('PO created in AutoCount', 'Send email / Hold'));
      out.push(li('TNB delivery ready for GRN + DO', 'PROCEED / HOLD'));
      if (sa || c.dept === 'PURCHASING') out.push(li('Delivery on hold · GRN failed · items rejected', brTxt));
      out.push(li('PO Mailer bell notifications', 'Delivered, PO ready, stock lists (in the app, no number needed)'));
    }
    if (sto) {
      if (sa) out.push(li('Store GRN (copy of every branch)', brTxt + ': goods delivered (RECEIVE), GRN waiting for approval, GRN done'));
      else if (pbr && pbr !== 'ALL' && ['STOREKEEPER', 'STORE_ADMIN', 'PHARMACIST'].indexOf(prole) >= 0) {
        out.push(li('Goods delivered, ready to receive', pbr + '; reply RECEIVE'));
        if (prole !== 'STOREKEEPER') out.push(li('GRN waiting for approval', pbr + '; Approve / Return'));
        out.push(li('GRN done', pbr + '; who received it'));
      }
    }
    if (sa) out.push(li('System alerts (P1 / back to normal)', 'set in Settings › Notifications › Recipients'));
    if (sa || (c.apps || []).indexOf('Tender') >= 0) out.push(li('e-Tender reminders · company document expiry', 'when e-Tender WhatsApp is on (Settings › Notifications)'));
    var warn = [];
    if ((pur || sto) && ph.length < 10) warn.push('No WhatsApp number: only the in-app notifications are sent.');
    if (sto && !sa && !(pbr && pbr !== 'ALL' && ['STOREKEEPER', 'STORE_ADMIN', 'PHARMACIST'].indexOf(prole) >= 0))
      warn.push('Store alerts need a Store Portal profile above with a branch and role Storekeeper, Store Admin or Pharmacist.');
    // compact (02/12/2026): one summary line, the list opens on click; warnings stay visible
    var h = '<summary><i class="fa-solid fa-chevron-right rh-warecv-car"></i><span class="rh-warecv-t">Receives on WhatsApp</span>' +
      '<span class="rh-warecv-n">' + (out.length ? out.length + ' alert' + (out.length > 1 ? 's' : '') : 'nothing - tick Purchaser or Store alerts') + '</span>' +
      warn.map(function (x) { return '<span class="rh-warecv-w"><i class="fa-solid fa-triangle-exclamation"></i> ' + x + '</span>'; }).join('') + '</summary>' +
      (out.length ? '<ul>' + out.join('') + '</ul>' : '');
    var box = g('uwarecv_'); if (box) box.innerHTML = h; else return h;
  }
  window.rHuWaRecv = function (sid) { _huWaRecv(sid); };
  function _huWaHtml(uname, sid, role, ctx) {
    _huWaCtx[sid] = Object.assign({ role: role }, ctx || {});
    var w = _huWa[String(uname).toLowerCase()] || {};
    var br = Array.isArray(w.wa_branches) ? w.wa_branches : [];
    var sa = (role === 'SUPER_ADMIN');
    var on = !!(w.wa_purchaser || w.wa_store);
    var q = function (x) { return String(x).replace(/'/g, "\\'"); };
    var h = '<div class="rh-sec"><i class="fa-brands fa-whatsapp" style="color:' + (on ? '#25d366' : 'inherit') + '"></i> WhatsApp alerts' +
      '<span class="rh-sec-n" id="uwastat_' + sid + '" style="' + (on ? 'color:#25d366' : '') + '">' + (on ? [w.wa_purchaser ? 'Purchaser' : '', w.wa_store ? 'Store' : ''].filter(Boolean).join(' + ') + ' on' : 'Off') + '</span></div>';
    h += '<div class="rh-tags rh-wa-row">';
    h += '<input id="uwaph_' + sid + '" class="rh-in sm" type="tel" inputmode="numeric" placeholder="60123456789" value="' + esc(w.wa_phone || '') + '" oninput="rHuWaRecv(\'' + sid + '\')" style="width:125px">';
    h += '<label class="rh-tag" title="Stock alerts, PO created, TNB GRN, PO Mailer notifications"><input type="checkbox" id="uwap_' + sid + '"' + (w.wa_purchaser ? ' checked' : '') + ' onchange="rHuWaRecv(\'' + sid + '\')"><span><i class="fa-solid fa-circle-check"></i> Purchaser alerts</span></label>';
    h += '<label class="rh-tag" title="' + (sa ? 'Copy of the store GRN alerts of the ticked branches; first answer wins' : 'GRN alerts of the branch in this user\'s Store Portal profile') + '"><input type="checkbox" id="uwas_' + sid + '"' + (w.wa_store ? ' checked' : '') + ' onchange="rHuWaRecv(\'' + sid + '\')"><span><i class="fa-solid fa-circle-check"></i> Store alerts</span></label>';
    h += '<span class="rh-wa-sep"></span><span class="rh-wa-lbl">Branch</span>';
    h += '<label class="rh-tag sm"><input type="checkbox" id="uwab_' + sid + '_ALL"' + (br.length ? '' : ' checked') + ' onchange="rHuWaBr(\'' + sid + '\',\'ALL\')"><span>All</span></label>';
    _HU_WA_BR.forEach(function (b) {
      h += '<label class="rh-tag sm"><input type="checkbox" id="uwab_' + sid + '_' + b + '"' + (br.indexOf(b) !== -1 ? ' checked' : '') + ' onchange="rHuWaBr(\'' + sid + '\',\'' + b + '\')"><span>' + b + '</span></label>';
    });
    h += '<button class="rh-btn primary sm rh-wa-save" id="uwasave_' + sid + '" onclick="rHuWaSave(\'' + q(uname) + '\',\'' + sid + '\')"><i class="fa-solid fa-floppy-disk"></i> Save WhatsApp</button>';
    h += '</div>';
    h += '<details class="rh-warecv" id="uwarecv_' + sid + '"></details>';
    setTimeout(function () { _huWaRecv(sid); }, 0);
    return h;
  }
  window.rHuWaBr = function (sid, b) {
    var all = document.getElementById('uwab_' + sid + '_ALL');
    if (b === 'ALL') { if (all.checked) _HU_WA_BR.forEach(function (x) { var c = document.getElementById('uwab_' + sid + '_' + x); if (c) c.checked = false; }); else all.checked = true; _huWaRecv(sid); return; }
    var any = _HU_WA_BR.some(function (x) { var c = document.getElementById('uwab_' + sid + '_' + x); return c && c.checked; });
    all.checked = !any;
    _huWaRecv(sid);
  };
  window.rHuWaSave = function (uname, sid) {
    if (RS.userRole !== 'superadmin' || !RS.supa) return;
    var g = function (p) { return document.getElementById(p + sid); };
    var btn = g('uwasave_');
    var br = _HU_WA_BR.filter(function (x) { var c = document.getElementById('uwab_' + sid + '_' + x); return c && c.checked; });
    var st = g('uwas_');
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving…'; }
    RS.supa.rpc('admin_wa_user_set', { p_username: uname, p_phone: (g('uwaph_') || {}).value || '',
      p_purchaser: !!(g('uwap_') && g('uwap_').checked), p_store: !!(st && st.checked), p_branches: br.length ? br : null })
      .then(function (r) {
        if (r.error) throw new Error(r.error.message);
        var d = r.data || {};
        if (!d.ok) throw new Error(d.message || 'Not saved');
        _huWa[String(uname).toLowerCase()] = { username: uname, wa_phone: d.wa_phone, wa_purchaser: !!d.wa_purchaser, wa_store: !!d.wa_store, wa_branches: d.wa_branches };
        var on = !!(d.wa_purchaser || d.wa_store), s = g('uwastat_');
        if (s) { s.textContent = on ? [d.wa_purchaser ? 'Purchaser' : '', d.wa_store ? 'Store' : ''].filter(Boolean).join(' + ') + ' on' : 'Off'; s.style.color = on ? '#25d366' : ''; }
        if (g('uwaph_')) g('uwaph_').value = d.wa_phone || '';
        rToast('WhatsApp saved for ' + uname + (on ? '' : ' (off)'), 'success', 3000);
      })
      .catch(function (e) { rToast('WhatsApp: ' + (e.message || e), 'error', 5000); })
      .then(function () { if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Save WhatsApp'; } });
  };
  var _INV_STEPS = [['sent', 'E-mail sent'], ['opened', 'Link opened'], ['downloaded', 'Downloaded'], ['installed', 'Installed'], ['signed', 'Signed up']];
  function _invUa(ua) {
    ua = String(ua || '');
    var os = /Windows NT 10/.test(ua) ? 'Windows' : /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
    var br = /Edg\//.test(ua) ? 'Edge' : /GSA\/|Gmail/i.test(ua) ? 'Gmail app' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
    return [os, br].filter(Boolean).join(' · ') || 'Unknown device';
  }
  // {n: 0-5, key, label, tone: ok|wait|bad|idle}
  function _invStage(p) {
    if (!p) return { n: 0, key: 'none', label: 'Invited', tone: 'idle' };
    var ev = p.events || [], last = ev.length ? ev[ev.length - 1] : null;
    if (p.signed_up) return { n: 5, key: 'signed', label: 'Signed up', tone: 'ok' };
    if (p.installed) return { n: 4, key: 'installed', label: 'Installed (likely)', tone: 'wait' };
    if (p.downloads > 0) return { n: 3, key: 'downloaded', label: 'Downloaded', tone: 'wait' };
    if (last && last.kind === 'denied' && last.note === 'not_windows') return { n: 2, key: 'opened', label: 'Opened on phone', tone: 'bad' };
    if (last && last.kind === 'denied' && last.note === 'other_device') return { n: 2, key: 'opened', label: 'Other PC blocked', tone: 'bad' };
    if (p.opens > 0 || ev.length) return { n: 2, key: 'opened', label: 'Link opened', tone: 'wait' };
    if (p.sent_at) return { n: 1, key: 'sent', label: 'E-mail sent', tone: 'idle' };
    if (p.send_error) return { n: 0, key: 'none', label: 'E-mail failed', tone: 'bad' };
    return { n: 0, key: 'none', label: 'Not sent yet', tone: 'idle' };
  }
  function _invChip(uname) {
    var s = _invStage(_huInv[String(uname).toLowerCase()]);
    var dots = '';
    for (var i = 1; i <= 5; i++) dots += '<i class="' + (i < s.n || (i === s.n && s.tone === 'ok') ? 'g' : i === s.n ? s.tone : '') + '"></i>';
    return '<a href="#" class="rh-ichip ' + s.tone + '" title="Invitation progress. Click for details." onclick="rInvOpen(\'' + String(uname).replace(/'/g, "\\'") + '\');return false;">'
      + '<span class="rh-idots">' + dots + '</span>' + esc(s.label) + ' · ' + s.n + '/5</a>';
  }
  function _invFmt(iso) { return iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''; }
  window.rInvOpen = function (uname) {
    var p = _huInv[String(uname).toLowerCase()] || { username: uname, events: [] };
    var u = _huUsers.filter(function (x) { return String(x.username).toLowerCase() === String(uname).toLowerCase(); })[0] || {};
    var items = [];
    if (p.sent_at) items.push({ t: p.sent_at, c: '', h: 'E-mail sent', s: '' });
    else items.push({ t: null, c: p.send_error ? 'bad' : 'idle', h: p.send_error ? 'E-mail failed' : 'E-mail not sent yet', s: p.send_error ? String(p.send_error).slice(0, 120) : '' });
    (p.events || []).forEach(function (e) {
      var dev = _invUa(e.ua) + (e.ip ? ' · ' + e.ip : '');
      if (e.kind === 'open') items.push({ t: e.at, c: '', h: 'Link opened', s: dev });
      else if (e.kind === 'bind') items.push({ t: e.at, c: '', h: 'Locked to this PC', s: dev });
      else if (e.kind === 'download') items.push({ t: e.at, c: '', h: 'Downloaded', s: dev });
      else if (e.kind === 'denied') items.push({ t: e.at, c: 'bad', h: e.note === 'not_windows' ? 'Opened on a phone, blocked' : e.note === 'other_device' ? 'Opened on another PC, blocked' : 'Blocked (' + (e.note || 'denied') + ')', s: dev });
      else items.push({ t: e.at, c: '', h: e.kind, s: dev });
    });
    if (p.downloads > 0 && !(p.events || []).some(function (e) { return e.kind === 'download'; }))
      items.push({ t: p.last_download_at, c: '', h: 'Downloaded', s: p.downloads + ' of ' + (p.max_downloads || '-') });
    items.push(p.installed ? { t: p.installed_at, c: 'wait', h: 'Installed (likely)', s: p.installed + ' online from the same IP' } : { t: null, c: 'idle', h: 'Installed', s: 'not seen yet' });
    items.push(p.signed_up ? { t: null, c: '', h: 'Signed up', s: 'Waiting for the first sign-in to finish linking' } : { t: null, c: 'idle', h: 'Signed up', s: 'not yet' });
    var old = document.getElementById('r-inv-drawer'); if (old) old.remove();
    var d = document.createElement('div'); d.id = 'r-inv-drawer'; d.className = 'rh-drawer';
    d.innerHTML = '<div class="rh-dr-head"><div><b>' + esc(uname) + '</b><div class="rh-sub">' + esc(p.email || u.email || '') + '</div></div>'
      + '<button class="rh-x" onclick="rInvClose()" aria-label="Close"><i class="fa-solid fa-xmark"></i></button></div>'
      + '<div class="rh-dr-sum">' + (p.downloads ? 'Downloads ' + p.downloads + ' of ' + (p.max_downloads || '-') + ' · ' : '') + 'Opened ' + (p.opens || 0) + 'x' + (p.device_ua ? ' · PC: ' + esc(_invUa(p.device_ua)) : '') + '</div>'
      + '<div class="rh-tl">' + items.map(function (it) {
        return '<div class="rh-ev ' + it.c + '"><b>' + esc(it.h) + '</b><span>' + esc([_invFmt(it.t), it.s].filter(Boolean).join(' · ')) + '</span></div>';
      }).join('') + '</div>'
      + '<div class="rh-dr-act"><button class="rh-btn ghost sm" onclick="rResendInvite(\'' + String(uname).replace(/'/g, "\\'") + '\', this)"><i class="fa-regular fa-envelope"></i> Resend e-mail (new link)</button></div>';
    document.body.appendChild(d);
    setTimeout(function () { document.addEventListener('mousedown', _invOutside, true); }, 0);
  };
  function _invOutside(e) { var d = document.getElementById('r-inv-drawer'); if (d && !d.contains(e.target) && !(e.target.closest && e.target.closest('.rh-ichip'))) rInvClose(); }
  window.rInvClose = function () { var d = document.getElementById('r-inv-drawer'); if (d) d.remove(); document.removeEventListener('mousedown', _invOutside, true); };
  // Invitation tab: one row of counts; click = filter the Users tab to that stage
  function _invSummary() {
    var pane = document.getElementById('r-hu-pane-i'); if (!pane) return;
    var box = document.getElementById('r-inv-sum');
    if (!box) { box = document.createElement('div'); box.id = 'r-inv-sum'; box.className = 'rh-isum'; pane.insertBefore(box, pane.firstChild); }
    var cnt = { none: 0, sent: 0, opened: 0, downloaded: 0, installed: 0, signed: 0 }, tot = 0;
    _huUsers.forEach(function (u) { if (u.invite_status === 'invited') { tot++; cnt[_invStage(_huInv[String(u.username).toLowerCase()]).key]++; } });
    if (!tot) { box.style.display = 'none'; return; }
    box.style.display = '';
    var cells = [['none', 'Not sent']].concat(_INV_STEPS);
    box.innerHTML = '<div class="rh-isum-h">Open invitations <span class="rh-sec-n">' + tot + '</span></div><div class="rh-isum-g">' + cells.map(function (c) {
      return '<button onclick="rInvFilter(\'' + c[0] + '\')"><b>' + cnt[c[0]] + '</b><span>' + c[1] + '</span></button>';
    }).join('') + '</div>';
    _invFilterBar();
  }
  window.rInvFilter = function (key) { _invFilter = key || ''; rHuTab('u'); _invFilterBar(); rHuFilter(); };
  function _invFilterBar() {
    var list = document.getElementById('r-husers-list'); if (!list) return;
    var bar = document.getElementById('r-inv-fbar');
    if (!_invFilter) { if (bar) bar.remove(); return; }
    if (!bar) { bar = document.createElement('div'); bar.id = 'r-inv-fbar'; bar.className = 'rh-ifbar'; list.parentNode.insertBefore(bar, list); }
    var lbl = (_INV_STEPS.filter(function (s) { return s[0] === _invFilter; })[0] || ['', 'Not sent'])[1];
    bar.innerHTML = '<i class="fa-solid fa-filter"></i> Invitation: <b>' + esc(lbl) + '</b> <a href="#" onclick="rInvFilter(\'\');return false;"><i class="fa-solid fa-xmark"></i> Clear</a>';
  }
  var _huStoreProfiles = [], _huUsers = [], _huStoreCaps = {};
  // ---- App Users grouped by branch -> department, with one-click app access per group (app_group_defaults_v1.sql) ----
  var _HU_BR_ORDER = ['HQ', 'FVKL', 'FVT', 'FVL', 'FVG', 'RSA'];
  var _HU_BR_NAME = { HQ: 'HQ Rasumi', FVKL: 'Farmasi Veteran Kuala Lumpur', FVT: 'Farmasi Veteran Terendak', FVL: 'Farmasi Veteran Lumut',
                      FVG: 'Farmasi Veteran Gemas', RSA: 'Rasumi Shah Alam' };
  var _HU_DP_NAME = { PURCHASING: 'Purchasing', STORE: 'Store', FINANCE: 'Finance', OPERATIONS: 'Operations', COUNTER: 'Counter', COURIER: 'Courier',
                      CLAIM: 'Claim (HQ)', IT: 'IT', BOARD: 'Board', PHARMACIST: 'Pharmacist', DEVELOPER: 'Developer' };
  var _HU_DP_ORDER = ['BOARD', 'PHARMACIST', 'PURCHASING', 'FINANCE', 'CLAIM', 'STORE', 'COUNTER', 'COURIER', 'OPERATIONS', 'IT', 'DEVELOPER'];
  var _huClosed = {};
  function _huGroupCss() {
    if (document.getElementById('rh-grp-css')) return;
    var st = document.createElement('style'); st.id = 'rh-grp-css';
    st.textContent = '.rh-gbr{display:flex;align-items:center;gap:9px;font-size:14px;font-weight:700;margin:18px 2px 10px}.rh-gbr small{font-weight:500;font-size:11.5px;color:var(--rc-text-dim,#9ca3af)}' +
      '.rh-gbr i{color:var(--rc-cyan,#D97757)}.rh-gbr.warn i{color:#fbbf24}.rh-gbr.mute{opacity:.75}' +
      '.rh-grp{border:1px solid var(--rc-border,#374151);border-radius:14px;margin-bottom:14px;overflow:hidden;background:rgba(255,255,255,.015)}' +
      '.rh-gh{padding:12px 16px;background:rgba(217,119,87,.06);border-bottom:1px solid var(--rc-border,#374151)}.rh-grp.closed .rh-gh{border-bottom:0}' +
      '.rh-gt{display:flex;align-items:center;gap:9px;font-weight:700;font-size:13.5px;cursor:pointer;user-select:none}.rh-gt i{font-size:11px;color:var(--rc-text-dim,#9ca3af);width:12px}' +
      '.rh-gn{font-size:10.5px;font-weight:600;padding:1px 9px;border-radius:99px;background:rgba(255,255,255,.08);color:var(--rc-text-dim,#c4c7d0)}' +
      '.rh-gx{margin-left:auto;font-size:10.5px;font-weight:500;color:var(--rc-text-dim,#9ca3af)}' +
      '.rh-gchips{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}.rh-grp.closed .rh-gchips,.rh-grp.closed .rh-gm{display:none}' +
      '.rh-gchip{font-family:inherit;font-size:11px;font-weight:600;padding:5px 11px;border-radius:99px;border:1px solid var(--rc-border,#374151);background:rgba(255,255,255,.03);color:var(--rc-text-dim,#9ca3af);cursor:pointer}' +
      '.rh-gchip b{font-weight:600;opacity:.7;margin-left:3px}.rh-gchip:hover{border-color:var(--rc-cyan,#D97757);color:#fff}' +
      '.rh-gchip.on{background:linear-gradient(135deg,rgba(217,119,87,.35),rgba(124,58,237,.3));border-color:var(--rc-cyan,#D97757);color:#fff}' +
      '.rh-gchip.part{border-style:dashed;border-color:var(--rc-cyan,#D97757);color:#f0c9b8}' +
      '.rh-gm{padding:12px 14px 0}.rh-gm .rh-user{margin-bottom:12px}';
    document.head.appendChild(st);
  }
  function _huGrouped(rows) {
    _huGroupCss();
    var out = [], own = rows.filter(function (r) { return r.owner; }), team = rows.filter(function (r) { return r.team && !r.owner; });
    var rest = rows.filter(function (r) { return !r.owner && !r.team; });
    var unset = rest.filter(function (r) { return !r.dp; });
    own.forEach(function (r) { out.push(r.html); });
    if (unset.length) {
      out.push('<div class="rh-gbr warn"><i class="fa-solid fa-circle-exclamation"></i> Department not set <small>' + unset.length + ' account(s) · set a department so they join a group</small></div>');
      unset.forEach(function (r) { out.push(r.html); });
    }
    var brs = {};
    rest.filter(function (r) { return r.dp; }).forEach(function (r) { (brs[r.br] = brs[r.br] || {}); (brs[r.br][r.dp] = brs[r.br][r.dp] || []).push(r); });
    var bl = _HU_BR_ORDER.filter(function (b) { return brs[b]; }).concat(Object.keys(brs).filter(function (b) { return _HU_BR_ORDER.indexOf(b) === -1; }).sort());
    bl.forEach(function (b) {
      var dps = brs[b], dl = _HU_DP_ORDER.filter(function (d) { return dps[d]; }).concat(Object.keys(dps).filter(function (d) { return _HU_DP_ORDER.indexOf(d) === -1; }).sort());
      var n = dl.reduce(function (a, d) { return a + dps[d].length; }, 0);
      out.push('<div class="rh-gbr"><i class="fa-solid fa-building"></i> ' + esc(b) + ' · ' + esc(_HU_BR_NAME[b] || b) + ' <small>' + dl.length + ' department(s) · ' + n + ' staff</small></div>');
      dl.forEach(function (d) {
        var m = dps[d], key = b + '|' + d, closed = !!_huClosed[key];
        var chips = _HOSPITAL_APPS.concat([]).map(function (app) {
          var c = m.filter(function (r) { return r.apps.indexOf(app) !== -1; }).length;
          var cls = c === m.length ? 'on' : c ? 'part' : '';
          return '<button type="button" class="rh-gchip ' + cls + '" title="' + (c === m.length ? 'Click to remove ' : 'Click to give ') + esc(app) + ' to everyone in ' + esc(b + ' ' + (_HU_DP_NAME[d] || d)) +
            ' (new sign-ups in this group get the same)" onclick="rGroupApp(\'' + b + '\',\'' + d + '\',\'' + app.replace(/'/g, "\\'") + '\',' + (c !== m.length) + ')">' +
            (c === m.length ? '<i class="fa-solid fa-check"></i> ' : '') + esc(app) + ' <b>' + c + '/' + m.length + '</b></button>';
        }).join('');
        out.push('<div class="rh-grp' + (closed ? ' closed' : '') + '" data-g="' + esc(key) + '"><div class="rh-gh"><div class="rh-gt" onclick="rToggleGroup(\'' + esc(key) + '\')">' +
          '<i class="fa-solid fa-chevron-' + (closed ? 'right' : 'down') + '"></i> ' + esc(_HU_DP_NAME[d] || d) + ' <span class="rh-gn">' + m.length + ' staff</span>' +
          '<span class="rh-gx">Group apps · new sign-ups in this group get them automatically</span></div><div class="rh-gchips">' + chips + '</div></div>' +
          '<div class="rh-gm">' + m.map(function (r) { return r.html; }).join('') + '</div></div>');
      });
    });
    if (team.length) {
      out.push('<div class="rh-gbr mute"><i class="fa-solid fa-users"></i> Shared IDs (legacy) <small>' + team.length + ' · retire after the invitation phase</small></div>');
      team.forEach(function (r) { out.push(r.html); });
    }
    return out.join('');
  }
  window.rToggleGroup = function (key) {
    _huClosed[key] = !_huClosed[key];
    var g = document.querySelector('.rh-grp[data-g="' + key.replace(/"/g, '') + '"]');
    if (g) { g.classList.toggle('closed', !!_huClosed[key]); var i = g.querySelector('.rh-gt i'); if (i) i.className = 'fa-solid fa-chevron-' + (_huClosed[key] ? 'right' : 'down'); }
  };
  window.rGroupApp = async function (br, dp, app, on) {
    if (!RS.supa) return;
    var label = br + ' ' + (_HU_DP_NAME[dp] || dp);
    if (!await rConfirm((on ? 'Give ' : 'Remove ') + app + (on ? ' to' : ' from') + ' everyone in ' + label + '?\nNew sign-ups in this group get the same.')) return;
    RS.supa.rpc('admin_console_group_app', { p_branch: br, p_department: dp, p_app: app, p_on: !!on }).then(function (r) {
      if (r.error) { rToast('Could not update the group: ' + r.error.message, 'error'); return; }
      var list = document.getElementById('r-husers-list'); if (list) _renderHospitalUsers(list);
    });
  };
  function _renderHospitalUsers(list) {
    list.innerHTML = '<div style="padding:20px;text-align:center;color:var(--rc-text-dim,#9ca3af);font-size:12px;"><span class="r-spin"></span> Loading…</div>';
    RS.supa.rpc('rpc_user_devices').then(function (dr) {
      _huDev = {};
      var dd = dr && dr.data && dr.data.success ? dr.data.devices : [];
      dd.forEach(function (x) { var k = String(x.username || '').toLowerCase(); (_huDev[k] = _huDev[k] || []).push(x); });
      // Store Portal profiles for the Store Mngmnt options (double-click the chip). Missing RPC -> empty list.
      return RS.supa.rpc('rpc_store_profiles_list').then(function (pr) { _huStoreProfiles = (pr && Array.isArray(pr.data)) ? pr.data : []; }, function () { _huStoreProfiles = []; });
    }).then(function () {
      // capabilities of each Store Portal profile (Special Request option in the Store Mngmnt options)
      return RS.supa.from('store_user_profiles').select('id,capabilities').then(function (cr) {
        _huStoreCaps = {};
        ((cr && cr.data) || []).forEach(function (r) { _huStoreCaps[String(r.id).toLowerCase()] = r.capabilities || {}; });
      }, function () { _huStoreCaps = {}; });
    }).then(function () {
      // invitation progress (open invites only); missing RPC -> chips fall back to "Invited"
      return RS.supa.rpc('rpc_admin_invite_progress').then(function (ir) {
        _huInv = {};
        ((ir && Array.isArray(ir.data)) ? ir.data : []).forEach(function (p) { _huInv[String(p.username || '').toLowerCase()] = p; });
      }, function () { _huInv = {}; });
    }).then(function () {
      // WhatsApp alerts per user (Purchaser / Store / branches) - same columns the user sets in PO Mailer > Settings
      return RS.supa.rpc('admin_wa_users_list').then(function (wr) {
        _huWa = {};
        ((wr && Array.isArray(wr.data)) ? wr.data : []).forEach(function (w) { _huWa[String(w.username || '').toLowerCase()] = w; });
      }, function () { _huWa = {}; });
    }).then(function () {
      return RS.supa.from('users').select('username,role,status,allowed_apps,store_branch,account_type,email,display_name,full_name,department_id,invite_status,auth_id,store_access,google_ok,microsoft_ok,avatar_url,ops_access,failed_login_count,last_login_utc,privilege,signup_host,signup_from').order('username');
    }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      _huUsers = res.data || [];
      if (!res.data || !res.data.length) {
        list.innerHTML = '<div style="padding:20px;text-align:center;color:var(--rc-text-dim,#9ca3af);font-size:12px;">No users found</div>';
        return;
      }
      var rows = [];
      // Super Admin accounts always on top, everyone else stays alphabetical.
      res.data.sort(function (a, b) {
        var sa = (a.role === 'SUPER_ADMIN' || a.username === 'mustaqim') ? 0 : 1;
        var sb = (b.role === 'SUPER_ADMIN' || b.username === 'mustaqim') ? 0 : 1;
        return sa - sb || String(a.username).localeCompare(String(b.username));
      });
      res.data.forEach(function (u) {
        var uname = u.username;
        var role = u.role || 'VIEWER';
        var status = u.status || 'ACTIVE';
        var apps = Array.isArray(u.allowed_apps) ? u.allowed_apps : [];
        var storeBranch = u.store_branch || '';
        var isMaster = (uname === 'mustaqim');          // the one owner account; any other Super Admin can be edited / deleted
        var isActive = (status === 'ACTIVE');
        var safeId = _sidU(uname);

        var q = function (x) { return String(x).replace(/'/g, "\\'"); };
        var roleCls = role === 'SUPER_ADMIN' ? 'owner' : role === 'ADMIN' ? 'admin' : role === 'BRANCH_USER' ? 'branch' : 'other';
        var initial = (String(u.display_name || uname).trim().charAt(0) || '?').toUpperCase();
        var devs = _huDev[String(uname).toLowerCase()] || [];
        var qtxt = [uname, u.display_name, u.full_name, u.email, u.department_id, role].concat(devs.map(function (d) { return d.hostname; })).join(' ').toLowerCase();
        var _ist = u.invite_status === 'invited' ? _invStage(_huInv[String(uname).toLowerCase()]) : null;
        var row = '<div class="rh-user' + (isMaster ? ' master' : '') + (isActive ? '' : ' off') + '" data-q="' + esc(qtxt) + '"' + (_ist ? ' data-stage="' + _ist.key + '"' : '') + (isMaster ? '' : ' data-sid="' + safeId + '" data-role="' + esc(role) + '"') + '>';
        // ---- head: avatar, name, badges, e-mail line, status ----
        var av = (u.avatar_url && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/]+=*$/.test(u.avatar_url)) ? u.avatar_url : '';
        row += '<div class="rh-uhead"><div class="rh-av">' + (av ? '<img src="' + esc(av) + '" alt="" referrerpolicy="no-referrer" onerror="this.remove()">' : '') + '<span>' + esc(initial) + '</span></div><div class="rh-uinfo">';
        // Admin Console shows the full name as per IC (sign-up); the nickname is what the app greets the user with
        var _ttl = (u.full_name || '').trim() || (u.display_name || '').trim() || uname;
        row += '<div class="rh-uname"><span title="' + esc(u.full_name ? 'Full name (as per IC)' : 'No IC name yet: showing the nickname / user ID') + '">' + esc(_ttl) + '</span><span class="rh-role ' + roleCls + '">' + esc(role) + '</span>';
        if (u.invite_status === 'invited') row += _invChip(uname);
        // Store Portal has its OWN role / branch (store_user_profiles) - show it so it is never a surprise; click = edit it
        var _sp = _huStoreProfiles.filter(function (p) { return String(p.app_username || '').toLowerCase() === String(uname).toLowerCase(); })[0];
        // Super Admin already has every function: no separate Store Portal tag
        if (_sp && role !== 'SUPER_ADMIN') {
          row += '<a href="#" class="rh-role" style="text-decoration:none;border-color:#38bdf8;color:#38bdf8" title="Store Portal profile ' + esc(_sp.id) + ' (separate from the Rasumi Apps role). Click to edit."'
            + ' onclick="rOpenStoreStaffFor(\'' + q(_sp.id) + '\');return false;"><i class="fa-solid fa-store"></i> Store: ' + esc(_sp.role || '-') + ' · ' + esc(_sp.home_branch_code || '-') + '</a>';
        }
        row += '</div>';
        var _fails = u.failed_login_count || 0;
        var _lastLg = u.last_login_utc ? new Date(u.last_login_utc).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Never';
        row += '<div class="rh-umeta">' + '<span title="User ID (log-in name)"><i class="fa-regular fa-user"></i> ' + esc(uname) + '</span>'
          + ((u.display_name || '').trim() && (u.display_name || '').trim() !== _ttl ? '<span title="Nickname shown in the app (what we call the user)"><i class="fa-regular fa-face-smile"></i> ' + esc(u.display_name) + '</span>' : '') + (u.email ? '<span><i class="fa-regular fa-envelope"></i> ' + esc(u.email) + '</span>' : '') + (u.department_id ? '<span><i class="fa-regular fa-building"></i> ' + esc(_HU_DP_NAME[u.department_id] || u.department_id) + '</span>' : '') +
          (u.signup_from || u.signup_host ? '<span title="Signed up from a PC that normally used this shared ID: same role and apps"><i class="fa-solid fa-laptop-code"></i> Signed up' + (u.signup_host ? ' on ' + esc(u.signup_host) : '') + (u.signup_from ? ' · from ' + esc(u.signup_from) : '') + '</span>' : '') +
          '<span title="Last login"><i class="fa-regular fa-clock"></i> ' + esc(_lastLg) + '</span>' +
          '<span title="Failed logins since the last successful login"' + (_fails ? ' style="color:#f59e0b"' : '') + '><i class="fa-solid fa-triangle-exclamation"></i> ' + _fails + ' failed</span></div>';
        row += '</div><div class="rh-uside">';
        if (isMaster) {
          row += '<span class="rh-owner"><i class="fa-solid fa-crown"></i> Owner</span>';
        } else if (status === 'LOCKED') {
          row += '<button class="rh-status off" style="color:#f59e0b;border-color:#f59e0b" title="Locked after too many wrong passwords. Click to unlock (also resets the failed count)." onclick="rToggleHospitalUserStatus(\'' + q(uname) + '\',\'ACTIVE\')"><i class="fa-solid fa-lock"></i> Locked · Unlock</button>';
        } else {
          var newStatus = isActive ? 'DISABLED' : 'ACTIVE';
          row += '<button class="rh-status ' + (isActive ? 'on' : 'off') + '" title="Click to ' + (isActive ? 'disable' : 'enable') + '" onclick="rToggleHospitalUserStatus(\'' + q(uname) + '\',\'' + newStatus + '\')"><i class="fa-solid fa-circle"></i> ' + (isActive ? 'Active' : 'Disabled') + '</button>';
        }
        row += '</div></div>';
        // ---- app access: tags (click toggles; selected tag shows a check) ----
        // the owner (Super Admin) opens every app: one line instead of the app tags
        row += isMaster
          ? '<div class="rh-sec"><i class="fa-solid fa-grip"></i> App Access <span style="margin-left:8px;font-weight:600;color:#f59e0b">All apps</span></div><div class="rh-tags" style="display:none">'
          : '<div class="rh-sec"><i class="fa-solid fa-grip"></i> App Access</div><div class="rh-tags">';
        _HOSPITAL_APPS.forEach(function (app) {
          var appId = 'uapp_' + safeId + '_' + app.replace(/[^a-z0-9]/gi, '_');
          var checked = apps.indexOf(app) !== -1;
          var isStoreApp = (app === 'Store Mngmnt');
          if (app === 'Doc Assembler' && !isMaster && _DOC_ASSEMBLER_BLOCKED_RE.test(uname)) {
            row += '<label class="rh-tag dis" title="Doc Assembler is not available to branch IDs"><input type="checkbox" disabled><span><i class="fa-solid fa-lock"></i> ' + esc(app) + ' <em>HQ only</em></span></label>';
            return;
          }
          if (isMaster) {
            row += '<label class="rh-tag dis"><input type="checkbox"' + (checked ? ' checked' : '') + ' disabled><span><i class="fa-solid fa-circle-check"></i> ' + esc(app) + '</span></label>';
          } else if (isStoreApp) {
            row += '<label class="rh-tag rh-store-chip"><input type="checkbox" id="' + appId + '"' + (checked ? ' checked' : '') +
              ' onchange="_toggleHospitalStoreBranch(\'' + safeId + '\', this.checked)"><span><i class="fa-solid fa-circle-check"></i> ' + esc(app) +
              ' <i class="fa-solid fa-chevron-down rh-sp-car rh-car-btn" id="uspcar_' + safeId + '" title="Store Portal options" onclick="rToggleStorePortalOpts(\'' + safeId + '\', event)"></i></span></label>';
          } else if (app === 'PO Auto Email') {
            row += '<label class="rh-tag"><input type="checkbox" id="' + appId + '"' + (checked ? ' checked' : '') +
              ' onchange="_toggleAcPoOpts(\'' + safeId + '\', this.checked)"><span><i class="fa-solid fa-circle-check"></i> ' + esc(app) +
              ' <i class="fa-solid fa-chevron-down rh-car-btn" id="uacpcar_' + safeId + '" title="PO Mailer options" onclick="rToggleAcPoOpts(\'' + safeId + '\', event)"></i></span></label>';
          } else {
            row += '<label class="rh-tag"><input type="checkbox" id="' + appId + '"' + (checked ? ' checked' : '') + '><span><i class="fa-solid fa-circle-check"></i> ' + esc(app) + '</span></label>';
          }
        });
        // ---- Insights (BOD / HR / Accounts dashboard): opened by the Privilege below, not by an app tick ----
        var _insOn = isMaster || role === 'SUPER_ADMIN' || ['BOD', 'HR', 'ACCOUNTANT'].indexOf(u.privilege || '') !== -1;
        row += '<label class="rh-tag dis" title="Insights is opened by the Privilege (BOD, HR or Accounts) below"><input type="checkbox"' + (_insOn ? ' checked' : '') + ' disabled>' +
          '<span><i class="fa-solid fa-circle-check"></i> Insights' + (_insOn && u.privilege ? ' <em>' + esc(u.privilege === 'ACCOUNTANT' ? 'Accounts' : u.privilege) + '</em>' : '') + '</span></label>';
        // ---- Ops Centre (agent.rasumigroup.my) — not an app: opens the Operation Centre from Admin Monitor ----
        if (!isMaster) {
          var _opsOk = (role === 'ADMIN' && u.account_type === 'individual');
          row += '<label class="rh-tag' + (_opsOk ? '' : ' dis') + '" id="uopsl_' + safeId + '" title="' + (_opsOk ? 'Operation Centre button in Admin Monitor (signed in with this account, no Admin Console access)' : 'Individual ADMIN IDs only (set Role = ADMIN and Account Type = Individual)') + '">' +
            '<input type="checkbox" id="uops_' + safeId + '"' + (u.ops_access ? ' checked' : '') + (_opsOk ? '' : ' disabled') + '>' +
            '<span><i class="fa-solid fa-circle-check"></i> Ops Centre</span></label>';
        }
        row += '</div>';
        // ---- PO Mailer options (PO Auto Email chip -> arrow) ----
        if (!isMaster) {
          var _acPoOn = apps.indexOf(_AC_PO_PERM) !== -1;
          row += '<div class="rh-sp" id="uacpp_' + safeId + '" style="display:none;margin:4px 0 10px;padding:10px 12px;border:1px solid rgba(244,114,182,.45);border-radius:10px;background:rgba(244,114,182,.06)">';
          row += '<div style="font-size:12px;color:#f472b6;margin-bottom:8px"><i class="fa-solid fa-envelope-circle-check"></i> PO Mailer options</div>';
          row += '<label class="rh-tag"><input type="checkbox" id="uacpo_' + safeId + '"' + (_acPoOn ? ' checked' : '') + ' onchange="_acPoIcon(\'' + safeId + '\')"><span><i class="fa-solid fa-circle-check"></i> Create PO in AutoCount</span></label>';
          row += '<div style="font-size:11px;color:var(--rc-text-dim,#9ca3af);margin-top:6px">Stock Alert, New PO and Special Request can create POs, suppliers and items in the live AutoCount books. Off: lists only. Saved with the user.</div></div>';
        }
        // ---- Store Portal options (Store Mngmnt chip -> arrow) ----
        if (!isMaster) {
          var _indiv = (u.account_type === 'individual');
          var _linked = (_huStoreProfiles.filter(function (p) { return String(p.app_username || '').toLowerCase() === String(uname).toLowerCase(); })[0] || {}).id || '';
          row += '<div class="rh-sp" id="uspp_' + safeId + '" style="display:none;margin:4px 0 10px;padding:10px 12px;border:1px solid rgba(56,189,248,.45);border-radius:10px;background:rgba(56,189,248,.06)">';
          row += '<div style="font-size:12px;color:#38bdf8;margin-bottom:8px"><i class="fa-solid fa-store"></i> Store Portal options</div>';
          row += '<div style="display:flex;flex-wrap:wrap;gap:14px;align-items:center">';
          row += '<label class="rh-tag"><input type="checkbox" id="ustore_' + safeId + '"' + (u.store_access ? ' checked' : '') + '><span><i class="fa-solid fa-circle-check"></i> Store Portal button</span></label>';
          if (_indiv) {
            // one place: role + branch + permissions here -> profile created / updated, linked, sign-in allowed (no password)
            var _lp = _huStoreProfiles.filter(function (p) { return String(p.app_username || '').toLowerCase() === String(uname).toLowerCase(); })[0] || {};
            var _lc = _huStoreCaps[String(_lp.id || '').toLowerCase()] || {};
            var _rl = _lp.role || '', _brs = ['ALL', 'HQ', 'FVKL', 'FVT', 'FVL', 'FVG', 'RSA', 'TNB'];
            row += '<span style="font-size:12px;color:var(--rc-text-dim,#9ca3af)">Role</span><select id="usprole_' + safeId + '" class="rh-in">'
              + '<option value="">— choose —</option>'
              + [['PHARMACIST', 'Pharmacist'], ['STOREKEEPER', 'Storekeeper'], ['STORE_ADMIN', 'Store Admin'], ['ADMIN', 'Admin']].map(function (o) {
                  return '<option value="' + o[0] + '"' + (_rl === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>';
            row += '<span style="font-size:12px;color:var(--rc-text-dim,#9ca3af)">Branch</span><select id="uspbr_' + safeId + '" class="rh-in">'
              + '<option value="">— choose —</option>'
              + _brs.map(function (b) { return '<option value="' + b + '"' + ((_lp.home_branch_code || '') === b ? ' selected' : '') + '>' + (b === 'ALL' ? 'All branches (HQ)' : b) + '</option>'; }).join('') + '</select>';
            row += '</div><div style="display:flex;flex-wrap:wrap;gap:14px;align-items:center;margin-top:8px">';
            [['sr_create', 'Special Request', 'Branch pharmacists always can; HQ pharmacists / others only when ticked'],
             ['vims_sync', 'VIMS Sync', ''], ['dispatch_confirm', 'Dispatch Confirmation', ''], ['bincard_edit', 'Bin Card Correction', '']].forEach(function (c) {
              row += '<label class="rh-tag"' + (c[2] ? ' title="' + esc(c[2]) + '"' : '') + '><input type="checkbox" id="uspc_' + c[0] + '_' + safeId + '"' + (_lc[c[0]] ? ' checked' : '') + '><span><i class="fa-solid fa-circle-check"></i> ' + c[1] + '</span></label>';
            });
          }
          row += '<button class="rh-btn primary sm" onclick="rSaveStorePortal(\'' + q(uname) + '\')"><i class="fa-solid fa-floppy-disk"></i> Save</button>';
          row += '</div><div style="font-size:11px;color:var(--rc-text-dim,#9ca3af);margin-top:6px">' + (_indiv
            ? (_lp.id ? 'Store Portal profile: ' + esc(_lp.id) + '. ' : 'Save creates the Store Portal profile. ') + 'Opens from Rasumi Apps with this account (no Store Portal password; 2FA on first use).'
            : 'Team ID: the Store Portal button opens the normal Store Portal login.') + '</div></div>';
        }
        // ---- WhatsApp alerts (remote setup; the user's PO Mailer > Settings shows the same within 30 s) ----
        row += _huWaHtml(uname, safeId, role, { apps: apps, dept: u.department_id,
          prof: _huStoreProfiles.filter(function (p) { return String(p.app_username || '').toLowerCase() === String(uname).toLowerCase(); })[0] });
        // ---- devices (from login sessions + live heartbeat) ----
        row += '<div class="rh-sec"><i class="fa-solid fa-laptop"></i> Devices <span class="rh-sec-n">' + devs.length + '</span></div><div class="rh-devs">';
        if (!devs.length) row += '<span class="rh-dev-none">No device activity yet.</span>';
        devs.slice(0, 8).forEach(function (d) {
          row += '<span class="rh-dev' + (d.is_online ? ' on' : '') + '" data-h="' + esc(String(d.hostname || '').toLowerCase()) + '" title="' + esc((d.is_online ? 'Online now' : 'Offline') + (d.app_version ? ' · v' + d.app_version : '') + ' · ' + (d.logins || 0) + ' login(s)') + '"><i class="fa-solid fa-circle"></i> ' + esc(d.hostname) + '<em>' + (d.is_online ? 'online' : _huAgo(d.last_login || d.last_seen)) + '</em></span>';
        });
        if (devs.length > 8) row += '<span class="rh-dev-more" title="' + esc(devs.slice(8).map(function (d) { return d.hostname; }).join(', ')) + '">+' + (devs.length - 8) + ' more</span>';
        row += '</div>';
        // ---- account type + store branch ----
        if (!isMaster) {
          var acctType = (u.account_type === 'individual') ? 'individual' : 'team';
          var storeAppChecked = apps.indexOf('Store Mngmnt') !== -1;
          row += '<div class="rh-opts"><div class="rh-opt"><span><i class="fa-regular fa-user"></i> Account Type</span>';
          row += '<select id="utype_' + safeId + '" class="rh-in"><option value="team"' + (acctType === 'team' ? ' selected' : '') + '>Team (shared ID)</option><option value="individual"' + (acctType === 'individual' ? ' selected' : '') + '>Individual (one person)</option></select></div>';
          row += '<div class="rh-vsep"></div><div class="rh-opt" id="ubranch_' + safeId + '" style="' + (storeAppChecked ? '' : 'display:none;') + '"><span><i class="fa-solid fa-store"></i> Store Branch</span>';
          row += '<select id="ubranchsel_' + safeId + '" class="rh-in">';
          _STORE_BRANCH_OPTIONS.forEach(function (opt) { row += '<option value="' + esc(opt.val) + '"' + (opt.val === storeBranch ? ' selected' : '') + '>' + esc(opt.label) + '</option>'; });
          row += '</select></div></div>';
          // ---- identity (collapsible) ----
          var idv = function (k) { return esc(u[k] || ''); };
          row += '<details class="rh-det"><summary><i class="fa-solid fa-chevron-right"></i> E-mail / Department / Sign-in</summary>';
          row += '<div class="rh-idgrid">';
          row += '<input id="uname_' + safeId + '" class="rh-in" placeholder="Display name" title="Display name (nickname shown on the profile card)" value="' + idv('display_name') + '" style="width:150px;">';
          row += '<input id="uemail_' + safeId + '" class="rh-in" placeholder="E-mail" value="' + idv('email') + '"' + (u.auth_id ? ' disabled title="Locked after sign up"' : '') + ' style="width:210px;">';
          row += '<select id="udept_' + safeId + '" class="rh-in">' + _deptOpts(u.department_id) + '</select>';
          row += '<select id="urole_' + safeId + '" class="rh-in">' + ['VIEWER','OPERATOR','BRANCH_USER','DEPT_ADMIN','BOD','ADMIN'].map(function (r) { return '<option value="' + r + '"' + (r === role ? ' selected' : '') + '>' + r + '</option>'; }).join('') + '</select>';
          // Privilege (Rasumi Apps > Admin Monitor > Eksekutif: finance + staff records). Super admin only.
          row += '<select id="upriv_' + safeId + '" class="rh-in" title="Privilege: BOD, HR or Accounts open the Insights app (finance and staff records)">' + [['', 'No privilege'], ['BOD', 'BOD'], ['HR', 'HR'], ['ACCOUNTANT', 'Accounts']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === (u.privilege || '') ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>';
          row += '</div><div class="rh-tags sm">';
          row += '<label class="rh-tag"><input type="checkbox" id="ugoog_' + safeId + '"' + (u.google_ok !== false ? ' checked' : '') + '><span><i class="fa-solid fa-circle-check"></i> Google</span></label>';
          row += '<label class="rh-tag"><input type="checkbox" id="ums_' + safeId + '"' + (u.microsoft_ok !== false ? ' checked' : '') + '><span><i class="fa-solid fa-circle-check"></i> Microsoft</span></label>';
          row += '<button class="rh-btn ghost sm" onclick="rSaveUserIdentity(\'' + q(uname) + '\')"><i class="fa-solid fa-floppy-disk"></i> Save identity</button>';
          if (u.auth_id) {
            row += '<button class="rh-btn ghost sm" onclick="rAdminChangeEmail(\'' + q(uname) + '\')" title="Change the sign-in e-mail now (no confirmation link needed)"><i class="fa-solid fa-at"></i> Change e-mail</button>';
            row += '<button class="rh-btn ghost sm" onclick="rAdminResetMfa(\'' + q(uname) + '\')" title="Remove two-step verification and forget remembered PCs (lost / new phone)"><i class="fa-solid fa-shield-halved"></i> Reset 2FA</button>';
          }
          row += '</div></details>';
          // ---- actions ----
          row += '<div class="rh-acts"><button class="rh-btn primary sm" id="usave_' + safeId + '" style="display:none" onclick="rSaveUserApps(\'' + q(uname) + '\')"><i class="fa-solid fa-floppy-disk"></i> Save changes</button>';
          row += '<button class="rh-btn danger sm" onclick="rDeleteHospitalUser(\'' + q(uname) + '\')" title="Remove this ID"><i class="fa-regular fa-trash-can"></i> Remove ID</button></div>';
        }
        row += '</div>';
        rows.push({ html: row, br: (uname === 'mustaqim') ? '_OWNER' : (u.account_type === 'team' ? '_TEAM' : String(storeBranch || '').toUpperCase() || 'HQ'),
                    dp: String(u.department_id || '').toUpperCase(), apps: apps, owner: uname === 'mustaqim', team: u.account_type === 'team' });
      });
      list.innerHTML = _huGrouped(rows);
      _huDirtyInit(list);
      var _c = document.getElementById('r-hu-cnt'); if (_c) _c.textContent = String(rows.length);
      _invSummary();
      rHuFilter();
    }).catch(function (e) {
      if (list) list.innerHTML = '<div style="padding:20px;text-align:center;color:#ef4444;font-size:12px;">Error: ' + esc(e.message || String(e)) + '</div>';
    });
  }

  // ADD NEW USER panel: collapsed = a single ADD button. ADD opens the form
  // (button becomes SAVE, CANCEL appears); SAVE or CANCEL collapses it again.
  window.rHuserAddClick = function () {
    var form = document.getElementById('r-huser-form');
    if (!form) return;
    if (form.style.display === 'none') {
      form.style.display = 'block';
      var btn = document.getElementById('r-huser-add-btn');
      var cancel = document.getElementById('r-huser-cancel-btn');
      if (btn) btn.textContent = 'SAVE';
      if (cancel) cancel.style.display = 'inline-block';
      var u = document.getElementById('r-huser-new-username');
      if (u) u.focus();
    } else {
      rAddHospitalUser();
    }
  };

  window.rHuserFormClose = function () {
    var form = document.getElementById('r-huser-form');
    if (form) form.style.display = 'none';
    var btn = document.getElementById('r-huser-add-btn');
    var cancel = document.getElementById('r-huser-cancel-btn');
    if (btn) btn.textContent = 'ADD';
    if (cancel) cancel.style.display = 'none';
    ['r-huser-new-username'].forEach(function (id) {
      var el = document.getElementById(id); if (el) el.value = '';
    });
    var t = document.getElementById('r-huser-new-type');
    if (t) t.value = 'team';
    var r = document.getElementById('r-huser-new-role');
    if (r) r.value = 'BRANCH_USER';
  };

  window.rAddHospitalUser = function () {
    if (RS.userRole !== 'superadmin') return;
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    var unameInp = document.getElementById('r-huser-new-username');
    var roleInp = document.getElementById('r-huser-new-role');
    var username = unameInp ? unameInp.value.trim().toLowerCase() : '';
    var role = roleInp ? roleInp.value : 'BRANCH_USER';
    var typeInp = document.getElementById('r-huser-new-type');
    var acctType = typeInp ? typeInp.value : 'team';
    if (!username) { rToast('Username is required', 'error'); return; }
    if (!/^[a-z0-9_]+$/.test(username)) { rToast('Username: huruf kecil, angka, underscore sahaja', 'error'); return; }
    // Insert new user — password defaults to username (plain text, same as legacy seed pattern)
    RS.supa.from('users').insert({
      username: username,
      role: role,
      status: 'ACTIVE',
      allowed_apps: [],
      account_type: acctType,
      failed_login_count: 0,
      created_at_utc: new Date().toISOString()
    }).then(function (res) {
      if (res.error) {
        if (res.error.code === '23505') { rToast('Username sudah wujud: ' + username, 'error'); }
        else { throw new Error(res.error.message); }
        return;
      }
      rToast('User added: ' + username + ' (' + role + ')', 'success');
      rHuserFormClose();
      _loadHospitalUsers();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };

  window.rToggleHospitalUserStatus = function (username, newStatus) {
    if (RS.userRole !== 'superadmin') return;
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    // BUG FIX (security): this used to write straight to the `users`
    // table (RS.supa.from('users').update(...)), gated only by the
    // client-side check above — anyone signed in to the Admin Console
    // could call this directly from devtools regardless of their real
    // role. Now goes through a SECURITY DEFINER RPC that checks
    // admin_users.role = 'superadmin' itself before writing. See
    // sql/users_hospital_admin_rpc_gate_v9.sql.
    RS.supa.rpc('rpc_toggle_hospital_user_status', { p_username: username, p_new_status: newStatus }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      rToast(username + ' → ' + newStatus, newStatus === 'ACTIVE' ? 'success' : 'info');
      _loadHospitalUsers();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };

  // Shows/hides the store-branch <select> next to the Store Mngmnt
  // checkbox as it's toggled, before Save is even clicked — same UX as
  // #admin-store-branch-group in the desktop app's Admin Settings modal.
  window._toggleHospitalStoreBranch = function (safeId, checked) {
    var div = document.getElementById('ubranch_' + safeId);
    if (div) div.style.display = checked ? '' : 'none';
    var sp = document.getElementById('uspp_' + safeId);
    if (sp) sp.style.display = (checked && sp.dataset.open === '1') ? '' : 'none';
  };

  // PO Auto Email chip arrow: show / hide the PO Mailer options (only while PO Auto Email is ticked).
  window.rToggleAcPoOpts = function (safeId, ev) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }   // the arrow sits inside the chip label: never tick / untick it
    var p = document.getElementById('uacpp_' + safeId);
    if (!p) return;
    var opening = p.dataset.open !== '1';
    var cb = document.getElementById('uapp_' + safeId + '_PO_Auto_Email');
    if (opening && cb && !cb.checked) { rToast('Tick PO Auto Email first', 'info'); return; }
    p.dataset.open = opening ? '1' : '';
    p.style.display = opening ? '' : 'none';
    var car = document.getElementById('uacpcar_' + safeId);
    if (car) car.className = 'fa-solid ' + (opening ? 'fa-chevron-up' : 'fa-chevron-down') + ' rh-car-btn';
  };
  window._toggleAcPoOpts = function (safeId, on) {     // PO Auto Email unticked: its options close
    if (!on) { var p = document.getElementById('uacpp_' + safeId); if (p && p.dataset.open === '1') rToggleAcPoOpts(safeId); }
    _acPoIcon(safeId);
  };
  window._acPoIcon = function (safeId) {
    var app = document.getElementById('uapp_' + safeId + '_PO_Auto_Email'), ac = document.getElementById('uacpo_' + safeId);
    var ico = document.getElementById('uacpico_' + safeId);
    if (ico) ico.style.display = (app && app.checked && ac && ac.checked) ? '' : 'none';
  };
  // Store Mngmnt chip arrow: show / hide the Store Portal options (only while Store Mngmnt is ticked).
  window.rToggleStorePortalOpts = function (safeId, ev) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }   // the arrow sits inside the chip label: never tick / untick it
    var p = document.getElementById('uspp_' + safeId);
    if (!p) return;
    var opening = p.dataset.open !== '1';
    var cb = document.getElementById('uapp_' + safeId + '_Store_Mngmnt');
    if (opening && cb && !cb.checked) { rToast('Tick Store Mngmnt first', 'info'); return; }
    p.dataset.open = opening ? '1' : '';
    p.style.display = opening ? '' : 'none';
    var car = document.getElementById('uspcar_' + safeId);
    if (car) car.className = 'fa-solid ' + (opening ? 'fa-chevron-up' : 'fa-chevron-down') + ' rh-sp-car rh-car-btn';
  };
  window.rSaveStorePortal = function (username) {
    if (RS.userRole !== 'superadmin') return;
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    var sid = _sidU(username), g = function (id) { return document.getElementById(id + sid); };
    var on = !!(g('ustore_') && g('ustore_').checked), role = g('usprole_') ? g('usprole_').value : '', br = g('uspbr_') ? g('uspbr_').value : '';
    var caps = {};
    ['sr_create', 'vims_sync', 'dispatch_confirm', 'bincard_edit'].forEach(function (k) { var e = document.getElementById('uspc_' + k + '_' + sid); caps[k] = !!(e && e.checked); });
    if (on && g('usprole_') && (!role || !br)) { rToast('Choose the Store Portal role and branch first', 'info'); return; }
    RS.supa.rpc('rpc_store_portal_setup', { p_username: username, p_store_access: on, p_role: role || null, p_branch: br || null, p_caps: caps }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      var d = res.data || {};
      var ico = document.getElementById('uspico_' + sid); if (ico) ico.style.display = on ? '' : 'none';
      rToast(username + ' — Store Portal ' + (on ? 'ON' + (d.profile ? ' · ' + d.role + ' · ' + d.branch + ' (profile ' + d.profile + ')' : '') : 'OFF') + (d.note ? ' · ' + d.note : ''), 'success');
      _loadHospitalUsers();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };

  // Permanently removes an ID that is no longer in use. Gated server-side by
  // rpc_delete_hospital_user (super admin only; mustaqim / SUPER_ADMIN protected).
  window.rDeleteHospitalUser = async function (username) {
    if (RS.userRole !== 'superadmin') return;
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    if (!await rConfirm('Remove ID "' + username + '" permanently?\n\nThis user will no longer be able to log in. This cannot be undone.')) return;
    RS.supa.rpc('rpc_delete_hospital_user', { p_username: username }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      if (res.data === false) { rToast('Could not remove ' + username, 'error'); return; }
      rToast('Removed ID: ' + username, 'success');
      _loadHospitalUsers();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };

  // ── Per-card "Save changes": hidden until something tracked differs from what was loaded ──
  // Tracked: app chips, Ops Centre, Account Type, Store Branch, Role. (Store Portal options and the
  // identity text fields keep their own Save buttons.)
  function _huState(card) {
    var sid = card.dataset.sid, g = function (p) { return document.getElementById(p + sid); };
    var apps = Array.prototype.map.call(card.querySelectorAll('input[id^="uapp_' + sid + '_"]'), function (c) { return c.checked ? '1' : '0'; }).join('');
    var storeOn = card.querySelector('input[id="uapp_' + sid + '_Store_Mngmnt"]');
    var ops = g('uops_'), typ = g('utype_'), br = g('ubranchsel_'), rl = g('urole_');
    var acpo = g('uacpo_');   // PO Mailer option "Create PO in AutoCount" (saved by Save changes; was not tracked, so no button)
    return [apps, ops && !ops.disabled && ops.checked ? '1' : '0', typ ? typ.value : '',
      (storeOn && storeOn.checked && br) ? br.value : '', rl ? rl.value : '', acpo && acpo.checked ? '1' : '0'].join('|');
  }
  // Ops Centre chip follows the Role + Account Type currently selected (not only the saved ones).
  function _huOpsSync(card) {
    var sid = card.dataset.sid, ops = document.getElementById('uops_' + sid), lbl = document.getElementById('uopsl_' + sid);
    if (!ops) return;
    var rl = document.getElementById('urole_' + sid), typ = document.getElementById('utype_' + sid);
    var ok = (rl ? rl.value : card.dataset.role) === 'ADMIN' && (typ ? typ.value : '') === 'individual';
    ops.disabled = !ok;
    if (!ok) ops.checked = false;
    if (lbl) {
      lbl.classList.toggle('dis', !ok);
      lbl.title = ok ? 'Operation Centre button in Admin Monitor (signed in with this account, no Admin Console access)' : 'Individual ADMIN IDs only (set Role = ADMIN and Account Type = Individual)';
    }
  }
  function _huRefresh(card) {
    var btn = document.getElementById('usave_' + card.dataset.sid);
    if (!btn || btn.dataset.busy) return;
    btn.style.display = (_huState(card) !== card.dataset.snap) ? '' : 'none';
  }
  function _huDirtyInit(list) {
    Array.prototype.forEach.call(list.querySelectorAll('.rh-user[data-sid]'), function (card) { card.dataset.snap = _huState(card); });
    if (list.dataset.dirtyBound) return;
    list.dataset.dirtyBound = '1';
    list.addEventListener('change', function (ev) {
      var card = ev.target && ev.target.closest ? ev.target.closest('.rh-user[data-sid]') : null;
      if (!card) return;
      if (/^(urole_|utype_)/.test(ev.target.id || '')) _huOpsSync(card);
      _huRefresh(card);
    });
  }

  window.rSaveUserApps = function (username) {
    if (RS.userRole !== 'superadmin') return;
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    var sid0 = _sidU(username);
    var card = document.querySelector('.rh-user[data-sid="' + sid0 + '"]');
    var btn = document.getElementById('usave_' + sid0);
    var btnHtml = btn ? btn.innerHTML : '';
    if (btn) {
      if (btn.dataset.busy) return;
      btn.dataset.busy = '1'; btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving…';
    }
    var done = function (ok) {
      if (!btn) return;
      delete btn.dataset.busy; btn.disabled = false; btn.innerHTML = btnHtml;
      if (ok && card) { card.dataset.snap = _huState(card); }
      if (card) _huRefresh(card); else if (ok) btn.style.display = 'none';
    };
    // Role changed in the identity dropdown? Save it first — Ops Centre is checked against the saved role.
    var rlSel = document.getElementById('urole_' + sid0);
    var roleChanged = !!(card && rlSel && rlSel.value !== card.dataset.role);
    var pre = roleChanged ? RS.supa.rpc('rpc_update_hospital_user_identity', (function () {
      var v = function (p) { var e = document.getElementById(p + sid0); return e ? e.value : ''; };
      var c = function (p) { var e = document.getElementById(p + sid0); return !!(e && e.checked); };
      return { p_username: username, p_name: v('uname_'), p_email: v('uemail_'), p_dept: v('udept_'), p_role: v('urole_'),
        p_store_access: c('ustore_'), p_google: c('ugoog_'), p_microsoft: c('ums_') };
    })()).then(function (r) { if (r.error) throw new Error(r.error.message); card.dataset.role = rlSel.value; }) : Promise.resolve();
    pre.then(function () { return _saveUserAppsCore(username); })
      .then(function (n) {
        done(true);
        rToast(username + ' — saved (' + n + '/' + _HOSPITAL_APPS.length + ' apps' + (roleChanged ? ', role ' + rlSel.value : '') + ')', 'success');
        if (roleChanged) _loadHospitalUsers();
      })
      .catch(function (e) { done(false); rToast('Error: ' + (e.message || String(e)), 'error'); });
  };

  function _saveUserAppsCore(username) {
    var safeId = _sidU(username);
    var apps = [];
    _HOSPITAL_APPS.forEach(function (app) {
      var appId = 'uapp_' + safeId + '_' + app.replace(/[^a-z0-9]/gi, '_');
      var cb = document.getElementById(appId);
      if (cb && cb.checked) apps.push(app);
    });
    var _acp = document.getElementById('uacpo_' + safeId);   // PO Mailer option, only with PO Auto Email
    if (_acp && _acp.checked && apps.indexOf('PO Auto Email') !== -1) apps.push(_AC_PO_PERM);
    // store_branch only means anything while Store Mngmnt is checked —
    // cleared to null otherwise, same rule the desktop app's
    // saveAdminUser() applies, so an unchecked user is never left locked
    // to a stale branch from a previous save.
    var storeBranch = null;
    if (apps.indexOf('Store Mngmnt') !== -1) {
      var sel = document.getElementById('ubranchsel_' + safeId);
      storeBranch = (sel && sel.value) ? sel.value : null;
    }
    var typeSel = document.getElementById('utype_' + safeId);
    var acctType = typeSel ? typeSel.value : null;
    // BUG FIX (security): same as rToggleHospitalUserStatus above — was a
    // direct table write gated only client-side; now goes through a
    // SECURITY DEFINER RPC that checks admin_users.role = 'superadmin'
    // server-side. See sql/users_hospital_admin_rpc_gate_v9.sql.
    return RS.supa.rpc('rpc_save_user_apps', { p_username: username, p_allowed_apps: apps, p_store_branch: storeBranch, p_account_type: acctType }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      // FALSE = no row updated: the ID was renamed / removed since this list loaded (e.g. anith -> anithazmey)
      if (res.data === false) { _loadHospitalUsers(); throw new Error('ID "' + username + '" not found - it may have been renamed. The list has been refreshed, try again.'); }
      // Ops Centre: sent when the box is enabled (individual ADMIN), or to clear a tick that was on
      // before the role / account type changed.
      var ops = document.getElementById('uops_' + safeId);
      if (ops && (!ops.disabled || ops.defaultChecked)) {
        var on = !ops.disabled && !!ops.checked;
        return RS.supa.rpc('rpc_set_ops_access', { p_username: username, p_on: on }).then(function (r2) {
          if (r2.error) throw new Error(r2.error.message);
          ops.defaultChecked = on;
        });
      }
    }).then(function () { return apps.length; });
  }

  // Usernames may be Latin, Arabic or Jawi (diacritics stripped, single inner spaces). Same rules as the database.
  function _normUsername(u) { return String(u || '').toLowerCase().replace(/[\u064B-\u065F\u0670\u0640\u06D6-\u06ED]/g, '').replace(/\s+/g, ' ').trim(); }
  function _validUsername(u) { u = _normUsername(u); return u.length >= 3 && u.length <= 24 && /^[a-z0-9ء-ي٠-٩ٮ-ۓ۰-ۿݐ-ݿ]([a-z0-9._ ء-ي٠-٩ٮ-ۓ۰-ۿݐ-ݿ-]*[a-z0-9ء-ي٠-٩ٮ-ۓ۰-ۿݐ-ݿ])?$/.test(u); }
  // DOM-id-safe form of a username (non-ASCII characters become _<hex>, so two Arabic names never collide)
  function _sidU(u) { return String(u || '').replace(/[^a-z0-9]/gi, function (c) { return '_' + c.charCodeAt(0).toString(16); }); }
  window.rHuserInviteClick = function () {
    var f = document.getElementById('r-huser-invite-form');
    if (!f) return;
    f.style.display = f.style.display === 'none' ? 'block' : 'none';
    if (f.style.display === 'block') { _loadDepts(); _loadLinkable(); _renderInviteApps(); var n = document.getElementById('r-hinv-name'); if (n) n.focus(); }
  };
  // Invite form: apps + Store Branch chosen up front, so the person's menu is complete the moment they sign up.
  function _renderInviteApps() {
    var box = document.getElementById('r-hinv-apps'), br = document.getElementById('r-hinv-branch');
    if (!box) return;
    box.innerHTML = _HOSPITAL_APPS.map(function (app) {
      var id = 'r-hinv-app-' + app.replace(/[^a-z0-9]/gi, '_');
      return '<label class="rh-tag"><input type="checkbox" id="' + id + '" data-app="' + esc(app) + '"' + (app === 'Store Mngmnt' ? ' onchange="_rHinvStoreToggle()"' : '') + '><span><i class="fa-solid fa-circle-check"></i> ' + esc(app) + '</span></label>';
    }).join('');
    if (br) br.innerHTML = _STORE_BRANCH_OPTIONS.map(function (o) { return '<option value="' + esc(o.val) + '">' + esc(o.label) + '</option>'; }).join('');
    _rHinvStoreToggle();
  }
  window._rHinvStoreToggle = function () {
    var st = document.getElementById('r-hinv-app-Store_Mngmnt'), row = document.getElementById('r-hinv-branch-row');
    if (row) row.style.display = (st && st.checked) ? '' : 'none';
  };
  function _inviteApps() {
    return Array.prototype.map.call(document.querySelectorAll('#r-hinv-apps input[data-app]:checked'), function (c) { return c.getAttribute('data-app'); });
  }
  window.rHuserInviteClose = function () {
    var f = document.getElementById('r-huser-invite-form'); if (f) f.style.display = 'none';
    ['r-hinv-name', 'r-hinv-email', 'r-hinv-email2', 'r-hinv-un'].forEach(function (id) { var e = document.getElementById(id); if (e) { e.value = ''; e.disabled = false; delete e.dataset.touched; } });
    var lg = document.getElementById('r-hinv-legacy'); if (lg) lg.value = '';
    var pu = document.getElementById('r-hinv-pur'); if (pu && !_hbBusy) pu.checked = false;
    var pv = document.getElementById('r-hinv-priv'); if (pv && !_hbBusy) pv.value = '';
    var rl = document.getElementById('r-hinv-role'); if (rl && rl.value === 'PHARMACIST') { rl.value = 'VIEWER'; rHinvRolePick(); }
    if (!_hbBusy) { _hbReset(); if (_hbOn) rHinvMode(false); }
  };
  // Username defaults to the e-mail name (editable); a legacy ID selected from the list locks it.
  window.rHinvSuggest = function () {
    var un = document.getElementById('r-hinv-un'), em = document.getElementById('r-hinv-email');
    if (!un || !em || un.dataset.touched || un.disabled) return;
    un.value = em.value.trim().toLowerCase().split('@')[0].replace(/[^a-z0-9._-]/g, '').replace(/^[._-]+/, '').slice(0, 24);
  };
  function _loadLinkable() {
    var sel = document.getElementById('r-hinv-legacy');
    if (!sel || !RS.supa) return;
    RS.supa.rpc('rpc_legacy_linkable').then(function (r) {
      var ids = (r.data && r.data.ids) || [];
      sel.innerHTML = '<option value="">New user (no existing ID)</option>' + ids.map(function (i) {
        return '<option value="' + esc(i) + '">Link existing ID: ' + esc(i) + ' (keeps its history)</option>';
      }).join('');
    }).catch(function () { });
  }
  window.rHinvLegacyPick = function () {
    var v = document.getElementById('r-hinv-legacy').value, un = document.getElementById('r-hinv-un');
    // linking an existing ID keeps that ID's own apps - hide the app picker then
    var ab = document.getElementById('r-hinv-apps'); if (ab) ab.style.display = v ? 'none' : '';
    if (v) { var brr = document.getElementById('r-hinv-branch-row'); if (brr) brr.style.display = 'none'; } else { _rHinvStoreToggle(); }
    if (!un) return;
    if (v) { un.value = v; un.disabled = true; }
    else { un.disabled = false; un.value = ''; delete un.dataset.touched; rHinvSuggest(); }
  };
  // Pharmacist invite (sql/store/store_pic_invite_v1.sql): pick the pharmacist; app, branch, Store access and the
  // Store Portal profile are set by rpc_invite_pic.
  var _hinvPharms = [];
  function _hinvIsPharm() { var r = document.getElementById('r-hinv-role'); return !!(r && r.value === 'PHARMACIST'); }
  window.rHinvRolePick = function () {
    var ph = _hinvIsPharm(), show = function (id, on) { var e = document.getElementById(id); if (e) e.style.display = on ? '' : 'none'; };
    ['r-hinv-dept', 'r-hinv-priv', 'r-hinv-apps', 'r-hinv-apps-ttl', 'r-hinv-store-lbl', 'r-hinv-pur-lbl'].forEach(function (id) { show(id, !ph); });
    var _rl = document.getElementById('r-hinv-role'), _pv = document.getElementById('r-hinv-priv'), _dp = document.getElementById('r-hinv-dept');
    if (ph && _pv) _pv.value = '';
    if (_rl && _rl.value === 'BOD') {
      if (_pv && !_pv.value) _pv.value = 'BOD';
      if (_dp && !_dp.value && Array.prototype.some.call(_dp.options, function (o) { return o.value === 'BOARD'; })) _dp.value = 'BOARD';
    }
    show('r-hinv-legacy', !ph && !_hbOn);
    show('r-hinv-pharm', ph && !_hbOn);
    if (ph) {
      show('r-hinv-branch-row', false);
      var lg = document.getElementById('r-hinv-legacy'); if (lg && lg.value) { lg.value = ''; rHinvLegacyPick(); }
      _hinvLoadPharms();
    } else { _rHinvStoreToggle(); }
    if (_hbOn) _hbRender();
  };
  function _hinvLoadPharms() {
    var sel = document.getElementById('r-hinv-pharm');
    if (!sel || !RS.supa) return;
    RS.supa.rpc('store_pic_list', {}).then(function (r) {
      _hinvPharms = (r && Array.isArray(r.data)) ? r.data.filter(function (p) { return p.active !== false && !p.store_user_id; }) : [];
      sel.innerHTML = '<option value="">- pharmacist -</option>' + _hinvPharms.map(function (p) {
        return '<option value="' + esc(String(p.id)) + '">' + esc(p.branch) + ' · ' + esc(p.print_name) + '</option>';
      }).join('');
      if (_hbOn) _hbRender();
    }).catch(function () { });
  }
  window.rHinvPharmPick = function () {
    var id = document.getElementById('r-hinv-pharm').value, n = document.getElementById('r-hinv-name');
    var p = _hinvPharms.filter(function (x) { return String(x.id) === id; })[0];
    if (p && n && !n.value.trim()) n.value = p.print_name;
  };
  // ---- Bulk invite: e-mail capsules (same behaviour as the PO Mailer To field), shared role / apps / branch ----
  var _hbOn = false, _hbNames = {}, _hbPick = {}, _hbStatus = {}, _hbBusy = false;
  var _HB_RE = /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]{2,}$/;
  function _hbEmails() { return Array.prototype.map.call(document.querySelectorAll('#r-hinv-chips .rh-hb-chip'), function (c) { return c.getAttribute('data-em'); }); }
  function _hbRegistered(em) { return _huUsers.some(function (u) { return String(u.email || '').toLowerCase() === em; }); }
  window.rHinvMode = function (bulk) {
    if (_hbBusy) return;
    _hbOn = !!bulk;
    var show = function (id, on) { var e = document.getElementById(id); if (e) e.style.display = on ? '' : 'none'; };
    ['r-hinv-name', 'r-hinv-un', 'r-hinv-email', 'r-hinv-email2'].forEach(function (id) { show(id, !_hbOn); });
    show('r-hinv-legacy', !_hbOn && !_hinvIsPharm());
    show('r-hinv-pharm', !_hbOn && _hinvIsPharm());
    show('r-hinv-bulk', _hbOn); show('r-hinv-btable', _hbOn);
    var a = document.getElementById('r-hinv-m-single'), b = document.getElementById('r-hinv-m-bulk');
    if (a) a.classList.toggle('on', !_hbOn); if (b) b.classList.toggle('on', _hbOn);
    if (_hbOn) {
      var lg = document.getElementById('r-hinv-legacy'); if (lg && lg.value) { lg.value = ''; rHinvLegacyPick(); }
      _hbInit(); _hbRender();
      var inp = document.querySelector('#r-hinv-chips .rh-hb-in'); if (inp) inp.focus();
    } else { _hbSendLabel(); }
  };
  function _hbInit() {
    var box = document.getElementById('r-hinv-chips');
    if (!box || box.querySelector('.rh-hb-in')) return;
    var inp = document.createElement('input');
    inp.className = 'rh-hb-in'; inp.type = 'text'; inp.placeholder = 'Type or paste e-mails'; inp.autocomplete = 'off'; inp.spellcheck = false;
    box.appendChild(inp);
    box.addEventListener('click', function (e) { if (e.target === box) inp.focus(); });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ',' || e.key === ';' || e.key === ' ' || (e.key === 'Tab' && inp.value.trim())) {
        if (inp.value.trim()) { e.preventDefault(); _hbCommit(inp.value); }
        else if (e.key !== 'Tab') e.preventDefault();
      } else if (e.key === 'Backspace' && !inp.value) {
        var cs = box.querySelectorAll('.rh-hb-chip:not(.done)'); if (cs.length && !_hbBusy) { cs[cs.length - 1].remove(); _hbRender(); }
      }
    });
    inp.addEventListener('blur', function () { if (inp.value.trim()) _hbCommit(inp.value); });
    inp.addEventListener('paste', function (e) {
      var t = (e.clipboardData || window.clipboardData).getData('text');
      if (t && /[,;\s]/.test(t)) { e.preventDefault(); _hbCommit(inp.value + ' ' + t); }
    });
  }
  function _hbCommit(raw) {
    var box = document.getElementById('r-hinv-chips'), inp = box.querySelector('.rh-hb-in');
    var parts = String(raw).replace(/[<>"']/g, ' ').split(/[,;\s]+/).map(function (x) { return x.trim(); }).filter(Boolean);
    var left = '';
    parts.forEach(function (p, i) {
      var em = p.toLowerCase().replace(/^mailto:/, '');
      if (_HB_RE.test(em)) _hbAdd(em); else if (i === parts.length - 1) left = p;
    });
    inp.value = left;
    _hbRender();
  }
  function _hbAdd(em) {
    var box = document.getElementById('r-hinv-chips'), inp = box.querySelector('.rh-hb-in');
    var ex = box.querySelector('.rh-hb-chip[data-em="' + em.replace(/"/g, '') + '"]');
    if (ex) { ex.classList.remove('flash'); void ex.offsetWidth; ex.classList.add('flash'); return; }
    var c = document.createElement('span'); c.className = 'rh-hb-chip'; c.setAttribute('data-em', em);
    var l = document.createElement('span'); l.textContent = em;
    var x = document.createElement('button'); x.type = 'button'; x.innerHTML = '&times;'; x.title = 'Remove';
    x.onclick = function () { if (_hbBusy) return; c.remove(); delete _hbStatus[em]; _hbRender(); };
    c.appendChild(l); c.appendChild(x);
    box.insertBefore(c, inp);
  }
  function _hbUserBase(em) {
    var u = em.split('@')[0].replace(/[^a-z0-9._-]/g, '').replace(/^[._-]+/, '').slice(0, 24);
    return u || 'user';
  }
  function _hbWords(t) { return String(t || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(function (w) { return w.length >= 3 && ['bin', 'binti', 'bte', 'syed', 'abd', 'abdul'].indexOf(w) < 0; }); }
  function _hbMatchPharm(em, name, taken) {
    var keys = _hbWords(em.split('@')[0].replace(/[._-]/g, ' ') + ' ' + name), best = null, bs = 0;
    var loc = em.split('@')[0].replace(/[^a-z]/g, '');
    _hinvPharms.forEach(function (p) {
      if (taken[p.id]) return;
      var ws = _hbWords(p.print_name), sc = 0;
      ws.forEach(function (w) { if (keys.indexOf(w) >= 0) sc += 2; else if (loc.indexOf(w) >= 0) sc += 1; });
      if (sc > bs) { bs = sc; best = p; }
    });
    return best ? String(best.id) : '';
  }
  function _hbRender() {
    var t = document.getElementById('r-hinv-btable'); if (!t) return;
    var ems = _hbEmails(), ph = _hinvIsPharm(), used = {}, taken = {}, ready = 0, reg = 0, done = 0;
    _huUsers.forEach(function (u) { used[String(u.username || '').toLowerCase()] = 1; });
    if (ph) ems.forEach(function (em) { if (_hbPick[em]) taken[_hbPick[em]] = 1; });
    var rows = ems.map(function (em) {
      var chip = document.querySelector('#r-hinv-chips .rh-hb-chip[data-em="' + em + '"]');
      var st = _hbStatus[em], isReg = !st && _hbRegistered(em);
      if (chip) { chip.classList.toggle('reg', isReg); chip.title = isReg ? 'Already registered' : ''; }
      var nm = _hbNames[em] || '', cell2, cls, label;
      if (st && st.ok) { done++; cls = 'ok'; label = '<i class="fa-solid fa-circle-check"></i> Invited'; }
      else if (st && st.busy) { cls = 'busy'; label = '<span class="r-spin"></span> Sending'; }
      else if (st && st.err) { ready++; cls = 'err'; label = esc(st.err); }
      else if (isReg) { reg++; cls = 'warn'; label = 'Already registered'; }
      else { ready++; cls = 'ok'; label = 'Ready'; }
      if (isReg) cell2 = '<td>—</td>';
      else if (ph) {
        if (!_hbPick[em] && _hinvPharms.length) { var m = _hbMatchPharm(em, nm, taken); if (m) { _hbPick[em] = m; taken[m] = 1; } }
        cell2 = '<td><select data-hbp="' + esc(em) + '"' + (st && (st.ok || st.busy) ? ' disabled' : '') + '><option value="">- pharmacist -</option>' + _hinvPharms.map(function (p) {
          var id = String(p.id), other = taken[id] && _hbPick[em] !== id;
          return '<option value="' + id + '"' + (_hbPick[em] === id ? ' selected' : '') + (other ? ' disabled' : '') + '>' + esc(p.branch) + ' · ' + esc(p.print_name) + '</option>';
        }).join('') + '</select></td>';
        if (!st && !_hbPick[em]) { ready--; cls = 'warn'; label = 'Pick the pharmacist'; }
      } else {
        var b = _hbUserBase(em), u = b, n = 0;
        while (used[u]) { n++; u = b + n; }
        used[u] = 1;
        cell2 = '<td>' + (st && st.username ? esc(st.username) : esc(u)) + '</td>';
      }
      return '<tr><td title="' + esc(em) + '">' + esc(em) + '</td><td>' + (isReg ? '—' : '<input data-hbn="' + esc(em) + '" value="' + esc(nm) + '" placeholder="Full name"' + (st && (st.ok || st.busy) ? ' disabled' : '') + '>') + '</td>' + cell2 + '<td class="rh-hb-st ' + cls + '">' + label + '</td></tr>';
    });
    t.innerHTML = ems.length ? '<table class="rh-hb-tbl"><colgroup><col style="width:34%"><col style="width:' + (ph ? '24' : '30') + '%"><col style="width:' + (ph ? '26' : '16') + '%"><col style="width:' + (ph ? '16' : '20') + '%"></colgroup><tr><th>E-mail</th><th>Full name</th><th>' + (ph ? 'Pharmacist' : 'Username') + '</th><th class="rh-hb-st">Status</th></tr>' + rows.join('') + '</table>' : '';
    var c = document.getElementById('r-hinv-bcount');
    if (c) c.textContent = ems.length ? ems.length + ' e-mail' + (ems.length > 1 ? 's' : '') + ' · ' + ready + ' ready' + (reg ? ' · ' + reg + ' already registered' : '') + (done ? ' · ' + done + ' invited' : '') : '';
    _hbSendLabel(ready);
  }
  function _hbSendLabel(n) {
    var b = document.getElementById('r-hinv-send'); if (!b) return;
    b.textContent = !_hbOn ? 'SEND INVITE' : (_hbBusy ? 'SENDING…' : 'SEND ' + (n || 0) + ' INVITE' + (n === 1 ? '' : 'S'));
  }
  document.addEventListener('input', function (e) {
    var em = e.target && e.target.getAttribute && e.target.getAttribute('data-hbn');
    if (em) _hbNames[em] = e.target.value;
  });
  document.addEventListener('change', function (e) {
    var em = e.target && e.target.getAttribute && e.target.getAttribute('data-hbp');
    if (em) { _hbPick[em] = e.target.value; _hbRender(); }
  });
  // "Purchaser" ticked in the invite form: set right after the account is created (no WhatsApp number needed;
  // the number can be added later in App Users › WhatsApp). New accounts are not purchasers by default.
  function _hinvSetPurchaser(uname) {
    var c = document.getElementById('r-hinv-pur');
    if (!c || !c.checked || _hinvIsPharm() || !uname || !RS.supa) return Promise.resolve(true);
    return RS.supa.rpc('admin_wa_user_set', { p_username: uname, p_phone: '', p_purchaser: true, p_store: false, p_branches: null }).then(function (r) {
      var d = r && r.data;
      if (r.error || !d || !d.ok) { rToast(uname + ': Purchaser not set (' + ((r.error && r.error.message) || (d && d.message) || 'error') + ')', 'error'); return false; }
      return true;
    }, function () { return false; });
  }
  // Privilege chosen in the invite form (BOD / HR / Accounts): set right after the account is created
  function _hinvSetPriv(uname) {
    var pv = document.getElementById('r-hinv-priv');
    var v = pv && !_hinvIsPharm() ? pv.value : '';
    if (!v || !uname || !RS.supa) return Promise.resolve(true);
    return RS.supa.rpc('admin_console_set_privilege', { p_username: uname, p_privilege: v }).then(function (r) {
      if (r.error) { rToast(uname + ': privilege not set (' + r.error.message + ')', 'error'); return false; }
      return true;
    }, function () { return false; });
  }
  function _hbSend() {
    if (_hbBusy) return;
    var g = function (id) { return document.getElementById(id); };
    var inp = document.querySelector('#r-hinv-chips .rh-hb-in'); if (inp && inp.value.trim()) _hbCommit(inp.value);
    var ph = _hinvIsPharm();
    var list = _hbEmails().filter(function (em) { var st = _hbStatus[em]; return !(st && st.ok) && !_hbRegistered(em) && (!ph || _hbPick[em]); });
    if (!list.length) { rToast('No e-mail ready to invite', 'error'); return; }
    var apps = _inviteApps(), branch = (apps.indexOf('Store Mngmnt') !== -1 && g('r-hinv-branch')) ? g('r-hinv-branch').value : '';
    var common = { p_role: g('r-hinv-role').value, p_dept: g('r-hinv-dept').value, p_branch: branch, p_apps: apps, p_store_access: g('r-hinv-store').checked,
                   p_google: g('r-hinv-google').checked, p_microsoft: g('r-hinv-ms').checked };
    _hbBusy = true; var ok = 0, bad = 0;
    var next = function (i) {
      if (i >= list.length) {
        _hbBusy = false; _hbRender();
        var users = list.map(function (em) { return (_hbStatus[em] || {}).username; }).filter(Boolean);
        Promise.all(users.map(_sendInviteNow)).then(function (rs) {
          var sent = rs.filter(Boolean).length;
          rToast(ok + ' invited, ' + sent + ' e-mail' + (sent === 1 ? '' : 's') + ' sent' + (bad ? ', ' + bad + ' failed' : ''), bad || sent < ok ? 'error' : 'success');
          if (ok) { _flushInvites(); _loadHospitalUsers(); }
        });
        return;
      }
      var em = list[i], nm = (_hbNames[em] || '').trim();
      _hbStatus[em] = { busy: true }; _hbRender();
      var call = ph
        ? RS.supa.rpc('rpc_invite_pic', { p_name: nm || null, p_email: em, p_pic_id: Number(_hbPick[em]), p_username: null, p_google: common.p_google, p_microsoft: common.p_microsoft })
        : RS.supa.rpc('rpc_invite_hospital_user', Object.assign({ p_name: nm, p_email: em, p_username: null }, common));
      call.then(function (res) {
        if (res.error) throw new Error(res.error.message);
        ok++; _hbStatus[em] = { ok: true, username: res.data && res.data.username };
        if (!ph) { _hinvSetPriv(res.data && res.data.username); _hinvSetPurchaser(res.data && res.data.username); }
        var c = document.querySelector('#r-hinv-chips .rh-hb-chip[data-em="' + em + '"]'); if (c) c.classList.add('done');
        if (ph && _hbPick[em]) _hinvPharms = _hinvPharms.filter(function (p) { return String(p.id) !== _hbPick[em]; });
        _huUsers.push({ username: res.data && res.data.username, email: em });
      }).catch(function (e) { bad++; _hbStatus[em] = { err: (e && e.message) || String(e) }; })
        .then(function () { next(i + 1); });
    };
    _hbRender(); next(0);
  }
  function _hbReset() {
    _hbNames = {}; _hbPick = {}; _hbStatus = {};
    var box = document.getElementById('r-hinv-chips');
    if (box) { Array.prototype.forEach.call(box.querySelectorAll('.rh-hb-chip'), function (c) { c.remove(); }); var i = box.querySelector('.rh-hb-in'); if (i) i.value = ''; }
    var t = document.getElementById('r-hinv-btable'); if (t) t.innerHTML = '';
    var c = document.getElementById('r-hinv-bcount'); if (c) c.textContent = '';
  }
  window.rHuserInviteSend = function () {
    if (RS.userRole !== 'superadmin') return;
    if (_hbOn) { if (RS.supa) _hbSend(); return; }
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    var g = function (id) { return document.getElementById(id); };
    var name = g('r-hinv-name').value.trim();
    var email = g('r-hinv-email').value.trim().toLowerCase();
    var email2 = g('r-hinv-email2').value.trim().toLowerCase();
    if (!name) { rToast('Full name is required', 'error'); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { rToast('Enter a valid e-mail', 'error'); return; }
    if (email !== email2) { rToast('The two e-mail addresses do not match', 'error'); return; }
    var legacy = g('r-hinv-legacy') ? g('r-hinv-legacy').value : '';
    var un = g('r-hinv-un') ? _normUsername(g('r-hinv-un').value) : '';
    if (!legacy && un && !_validUsername(un)) { rToast('Username: 3-24 characters (letters incl. Arabic/Jawi, numbers, . _ -)', 'error'); return; }
    var pharm = _hinvIsPharm() ? g('r-hinv-pharm').value : '';
    if (_hinvIsPharm() && !pharm) { rToast('Select the pharmacist', 'error'); return; }
    if (pharm) legacy = '';
    var call = pharm
      ? RS.supa.rpc('rpc_invite_pic', { p_name: name, p_email: email, p_pic_id: Number(pharm), p_username: un || null, p_google: g('r-hinv-google').checked, p_microsoft: g('r-hinv-ms').checked })
      : legacy
      ? RS.supa.rpc('rpc_link_legacy_user', { p_username: legacy, p_email: email, p_name: name, p_dept: g('r-hinv-dept').value, p_google: g('r-hinv-google').checked, p_microsoft: g('r-hinv-ms').checked })
      : RS.supa.rpc('rpc_invite_hospital_user', {
        p_name: name, p_email: email, p_role: g('r-hinv-role').value, p_dept: g('r-hinv-dept').value,
        p_branch: (_inviteApps().indexOf('Store Mngmnt') !== -1 && g('r-hinv-branch')) ? g('r-hinv-branch').value : '',
        p_apps: _inviteApps(), p_store_access: g('r-hinv-store').checked,
        p_google: g('r-hinv-google').checked, p_microsoft: g('r-hinv-ms').checked, p_username: un || null
      });
    call.then(function (res) {
      if (res.error) throw new Error(res.error.message);
      var uname = (res.data && res.data.username) || legacy || un;
      return _hinvSetPriv(pharm ? '' : uname).then(function () { return _hinvSetPurchaser(pharm ? '' : uname); }).then(function () {
      rHuserInviteClose();
      return _sendInviteNow(uname); }).then(function (sent) {
        rToast((legacy ? 'Linked ' + legacy + ' to ' : 'Invited ') + email + (sent ? ' — invitation e-mail sent' : ' — e-mail not sent, use Resend e-mail'), sent ? 'success' : 'error');
        _flushInvites();
        _loadHospitalUsers();
      });
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };
  // Super admin account tools (sql/admin_account_tools_v1.sql)
  window.rAdminChangeEmail = function (username) {
    if (RS.userRole !== 'superadmin' || !RS.supa) return;
    rPrompt({
      title: 'Change e-mail - ' + username, label: 'New sign-in e-mail (takes effect now, no confirmation link)',
      placeholder: 'name@company.com', icon: 'fa-at', confirmText: 'Change e-mail',
      onConfirm: function (val) {
        var e = String(val || '').trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { rToast('Enter a valid e-mail', 'error'); return; }
        RS.supa.rpc('rpc_admin_change_email', { p_username: username, p_email: e }).then(function (r) {
          if (r.error) throw new Error(r.error.message);
          if (r.data && r.data.success === false) { rToast(r.data.reason || 'Could not change e-mail', 'error'); return; }
          rToast(username + ' now signs in with ' + e, 'success');
          _loadHospitalUsers();
        }).catch(function (err) { rToast('Error: ' + (err.message || String(err)), 'error'); });
      }
    });
  };
  window.rAdminResetMfa = function (username) {
    if (RS.userRole !== 'superadmin' || !RS.supa) return;
    rPrompt({
      title: 'Reset 2FA - ' + username,
      label: 'Removes their authenticator and forgets every remembered PC. They can set 2FA up again in My Profile.',
      icon: 'fa-shield-halved', confirmText: 'Reset 2FA', hideInput: true,
      onConfirm: function () {
        RS.supa.rpc('rpc_admin_reset_mfa', { p_username: username }).then(function (r) {
          if (r.error) throw new Error(r.error.message);
          if (r.data && r.data.success === false) { rToast(r.data.reason || 'Could not reset 2FA', 'error'); return; }
          rToast(username + ': 2FA reset (' + (r.data.factors_removed || 0) + ' authenticator, ' + (r.data.devices_forgotten || 0) + ' PC forgotten)', 'success');
        }).catch(function (err) { rToast('Error: ' + (err.message || String(err)), 'error'); });
      }
    });
  };

  window.rSaveUserIdentity = function (username) {
    if (RS.userRole !== 'superadmin') return;
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    var sid = _sidU(username);
    var v = function (p) { var e = document.getElementById(p + sid); return e ? e.value : ''; };
    var c = function (p) { var e = document.getElementById(p + sid); return !!(e && e.checked); };
    RS.supa.rpc('rpc_update_hospital_user_identity', {
      p_username: username, p_name: v('uname_'), p_email: v('uemail_'), p_dept: v('udept_'), p_role: v('urole_'),
      p_store_access: c('ustore_'), p_google: c('ugoog_'), p_microsoft: c('ums_')
    }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      return RS.supa.rpc('admin_console_set_privilege', { p_username: username, p_privilege: v('upriv_') });
    }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      rToast(username + ' — identity saved', 'success');
      _loadHospitalUsers();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };

  // ── Store Management Staff (store_user_profiles) ───────────────────
  // Separate from the "APP USERS" table above (which controls who can
  // see what INSIDE this admin console) — this is the actual login
  // system for the Store Management Portal, a screen inside the Rasumi
  // Apps desktop app. Wired directly here per store_admin_console_access_v7.sql:
  // these RPCs accept a genuinely-signed-in `authenticated` Supabase
  // session (which every admin console user already has) as valid
  // authorization, instead of the desktop-app-only app secret — so
  // nothing sensitive needs to be embedded in this public JS file.
  //
  // Password hashing MUST match store_manager_db.py's scheme exactly
  // (PBKDF2-HMAC-SHA256, 100,000 iterations, 16-byte random salt,
  // hex-encoded) since the same store_user_profiles.password_hash
  // column is read back by the desktop app's verify_password(). Uses
  // the browser's native Web Crypto API — no extra library needed.
  function _bufToHex(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('00' + b.toString(16)).slice(-2); }).join('');
  }
  function _storePbkdf2Hash(password) {
    var saltBytes = window.crypto.getRandomValues(new Uint8Array(16));
    var enc = new TextEncoder();
    return window.crypto.subtle.importKey('raw', enc.encode(password), { name: 'PBKDF2' }, false, ['deriveBits'])
      .then(function (keyMaterial) {
        return window.crypto.subtle.deriveBits(
          { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
          keyMaterial, 256
        );
      })
      .then(function (bits) {
        return { hash: _bufToHex(bits), salt: _bufToHex(saltBytes) };
      });
  }

  var _sstaffBranchOptionsLoaded = false;
  function _loadStoreBranchOptions() {
    if (_sstaffBranchOptionsLoaded || !RS.supa) return Promise.resolve();
    return RS.supa.from('store_locations').select('code,name').order('code').then(function (res) {
      if (res.error || !res.data) return;
      var opts = res.data.map(function (l) {
        return '<option value="' + esc(l.code) + '">' + esc(l.code) + ' — ' + esc(l.name || '') + '</option>';
      }).join('');
      ['r-sstaff-new-branch'].forEach(function (id) {
        var sel = document.getElementById(id);
        if (sel) sel.insertAdjacentHTML('beforeend', opts);
      });
      _sstaffBranchOptionsCache = res.data;
      _sstaffBranchOptionsLoaded = true;
    }).catch(function () { });
  }
  var _sstaffBranchOptionsCache = [];

  window.rOpenPortalsFromSettings = function () {
    if (RS.userRole !== 'superadmin') return;
    var sm = document.getElementById('r-settings-modal');
    if (sm) sm.classList.add('hidden');
    var modal = document.getElementById('r-portals-modal');
    if (modal) { modal.classList.remove('hidden'); window.rLoadSupplierPortals(); }
  };

  window.rOpenStoreStaffFromSettings = function () {
    var sm = document.getElementById('r-settings-modal');
    if (sm) sm.classList.add('hidden');
    var modal = document.getElementById('r-store-staff-modal');
    if (modal) { modal.classList.remove('hidden'); _loadStoreBranchOptions().then(_loadStoreStaff); }
  };
  // From an App Users card: open Store Management Staff and jump to (and highlight) that person's Store Portal profile.
  window.rOpenStoreStaffFor = function (profileId) {
    window.rOpenStoreStaffFromSettings();
    var sid = String(profileId || '').replace(/[^a-z0-9]/gi, '_');
    var tries = 0;
    (function seek() {
      var el = document.getElementById('sstaffrow_' + sid);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.style.transition = 'background .6s'; el.style.background = 'rgba(217,119,87,.18)';
        setTimeout(function () { el.style.background = ''; }, 1800);
        return;
      }
      if (++tries < 30) setTimeout(seek, 200);
    })();
  };

  // Per-staff capability overrides — additive on top of role (see
  // store_staff_capabilities_v15.sql / _has_capability() in
  // store_manager_controller.py). Ticking one of these grants that
  // specific extra power to THIS account only, regardless of its role
  // tier — e.g. a STOREKEEPER ticked for "Dispatch Confirmation" can
  // approve a Kounter/VIMS Indent stock request even though the
  // STOREKEEPER role alone cannot. Never removes anything the role
  // already grants; a box left unticked just means "no extra grant",
  // not "blocked".
  var STORE_CAPABILITY_DEFS = [
    { key: 'vims_sync', label: 'VIMS Sync' },
    { key: 'dispatch_confirm', label: 'Dispatch Confirmation' },
    { key: 'bincard_edit', label: 'Bin Card Correction' },
    { key: 'sr_create', label: 'Special Request' }      // listed so saving here never wipes it (capabilities are replaced whole)
  ];
  function _sstaffCapabilitiesHtml(safeId, caps) {
    caps = caps || {};
    var html = '<div style="display:flex;flex-wrap:wrap;gap:14px;align-items:center;">';
    STORE_CAPABILITY_DEFS.forEach(function (c) {
      var checked = caps[c.key] ? ' checked' : '';
      html += '<label style="display:flex;align-items:center;gap:5px;font-size:10px;color:var(--rc-text-dim,#9ca3af);cursor:pointer;white-space:nowrap;">';
      html += '<input type="checkbox" id="scap_' + safeId + '_' + c.key + '"' + checked + ' style="cursor:pointer;">';
      html += c.label;
      html += '</label>';
    });
    html += '</div>';
    return html;
  }
  function _readStaffCapabilities(safeId) {
    var caps = {};
    STORE_CAPABILITY_DEFS.forEach(function (c) {
      var el = document.getElementById('scap_' + safeId + '_' + c.key);
      caps[c.key] = !!(el && el.checked);
    });
    return caps;
  }

  // Trusted Devices (store_totp_2fa_v17.sql) — a device is registered the
  // first time a staff member successfully passes password + TOTP on a
  // browser that hasn't proven itself before. Shown here so admin can see
  // exactly what's trusted per account, and revoke one immediately if a
  // phone is lost/stolen — the alternative (only recourse = reset
  // password) doesn't actually kick out a device that's still logged in
  // with a valid session.
  function _fmtDeviceDate(iso) {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleString(); } catch (e) { return iso; }
  }
  function _sstaffDevicesHtml(devices) {
    devices = devices || [];
    if (!devices.length) {
      return '<div style="font-size:10px;color:var(--rc-text-dim,#6b7280);">No devices registered yet.</div>';
    }
    var html = '<div style="display:flex;flex-direction:column;gap:4px;">';
    devices.forEach(function (d) {
      html += '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;background:rgba(255,255,255,0.03);border:1px solid var(--rc-border,#1f2937);border-radius:4px;padding:5px 8px;">';
      html += '<div style="font-size:10px;color:var(--rc-text-dim,#9ca3af);line-height:1.5;">';
      html += '<span style="color:var(--rc-text,#e5e7eb);font-weight:600;">' + esc(d.device_label || 'Unknown device') + '</span>';
      html += ' &middot; IP ' + esc(d.last_ip || '—');
      html += ' &middot; last used ' + esc(_fmtDeviceDate(d.last_used_at));
      html += '</div>';
      html += '<button onclick="rRevokeStoreStaffDevice(' + d.device_id + ')" style="padding:3px 9px;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.35);color:#ef4444;border-radius:4px;font-size:9px;cursor:pointer;font-family:inherit;font-weight:700;white-space:nowrap;">REVOKE</button>';
      html += '</div>';
    });
    html += '</div>';
    return html;
  }
  window.rRevokeStoreStaffDevice = async function (deviceId) {
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    if (!await rConfirm('Revoke this device? It will need password + a fresh 2FA code to log in again.')) return;
    RS.supa.rpc('store_totp_revoke_device', { p_device_id: deviceId }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      rToast('Device revoked', 'info');
      _loadStoreStaff();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };

  function _sstaffBranchSelectHtml(selectedId, currentVal) {
    var html = '<select id="' + selectedId + '" style="background:var(--rc-bg-2,#1f2937);border:1px solid var(--rc-border,#374151);color:var(--rc-text,#fff);font-size:10px;border-radius:4px;padding:3px 6px;font-family:inherit;">';
    html += '<option value="ALL"' + (currentVal === 'ALL' ? ' selected' : '') + '>ALL — HQ/ADMIN</option>';
    _sstaffBranchOptionsCache.forEach(function (l) {
      html += '<option value="' + esc(l.code) + '"' + (l.code === currentVal ? ' selected' : '') + '>' + esc(l.code) + ' — ' + esc(l.name || '') + '</option>';
    });
    html += '</select>';
    return html;
  }

  // Branch PIC list (po_branch_pic via store_pic_list) for "Link to PIC" - a PHARMACIST account signs SR POs as that PIC
  var _sstaffPics = [];
  function _sstaffPicSelectHtml(id, u) {
    var branch = (u.home_branch_code || '').toUpperCase();
    var show = u.role === 'PHARMACIST';
    var h = '<select id="' + id + '" style="' + (show ? '' : 'display:none;') + 'background:var(--rc-bg-2,#1f2937);border:1px solid var(--rc-border,#374151);color:var(--rc-text,#fff);font-size:10px;border-radius:4px;padding:3px 6px;font-family:inherit;max-width:230px;">';
    h += '<option value="">Not linked</option>';
    _sstaffPics.forEach(function (p) {
      if (p.branch !== branch && !(p.store_user_id && p.store_user_id.toLowerCase() === u.id.toLowerCase())) return;
      var taken = p.store_user_id && p.store_user_id.toLowerCase() !== u.id.toLowerCase();
      var mine = p.store_user_id && p.store_user_id.toLowerCase() === u.id.toLowerCase();
      h += '<option value="' + p.id + '"' + (mine ? ' selected' : '') + (taken ? ' disabled' : '') + '>' + esc(p.print_name) + (taken ? ' (linked to ' + esc(p.store_user_id) + ')' : '') + '</option>';
    });
    return h + '</select>';
  }
  function _sstaffFillNewPic() {
    var sel = document.getElementById('r-sstaff-new-pic');
    var role = (document.getElementById('r-sstaff-new-role') || {}).value;
    var branch = ((document.getElementById('r-sstaff-new-branch') || {}).value || '').toUpperCase();
    if (!sel) return;
    sel.style.display = role === 'PHARMACIST' ? '' : 'none';
    var opts = '<option value="">Link to PIC…</option>';
    _sstaffPics.forEach(function (p) {
      if (p.branch !== branch) return;
      opts += '<option value="' + p.id + '"' + (p.store_user_id ? ' disabled' : '') + '>' + esc(p.print_name) + (p.store_user_id ? ' (linked to ' + esc(p.store_user_id) + ')' : '') + '</option>';
    });
    sel.innerHTML = opts;
  }
  document.addEventListener('change', function (e) {
    var t = e.target; if (!t || !t.id) return;
    if (t.id === 'r-sstaff-new-role' || t.id === 'r-sstaff-new-branch') _sstaffFillNewPic();
    if (/^srole_/.test(t.id)) {
      var pic = document.getElementById('spic_' + t.id.slice(6));
      if (pic) pic.style.display = t.value === 'PHARMACIST' ? '' : 'none';
    }
  });
  function _sstaffLinkPic(userId, picId) {
    return RS.supa.rpc('store_pic_link', { p_store_user_id: userId, p_pic_id: picId ? Number(picId) : null }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      return res.data;
    });
  }

  // WhatsApp number + alerts switch per Store Portal staff (GRN alerts of their home branch) — store_staff_wa_set
  var _sstaffWa = {};
  function _sstaffWaHtml(safeId, id) {
    var w = _sstaffWa[String(id).toLowerCase()] || {};
    var on = !!w.wa_opt_in;
    return '<span style="display:inline-flex;align-items:center;gap:6px;" title="WhatsApp for GRN alerts of this staff\'s branch">' +
      '<i class="fa-brands fa-whatsapp" style="color:' + (on ? '#25d366' : 'var(--rc-text-dim,#6b7280)') + ';font-size:13px;"></i>' +
      '<input id="swa_' + safeId + '" type="tel" inputmode="numeric" placeholder="60123456789" value="' + esc(w.wa_phone || '') + '" ' +
      'style="width:118px;background:var(--rc-bg-2,#1f2937);border:1px solid var(--rc-border,#374151);color:var(--rc-text,#fff);font-size:10px;border-radius:4px;padding:3px 6px;font-family:inherit;">' +
      '<label style="display:inline-flex;align-items:center;gap:4px;font-size:10px;color:var(--rc-text-dim,#9ca3af);cursor:pointer;">' +
      '<input id="swaon_' + safeId + '" type="checkbox"' + (on ? ' checked' : '') + ' style="accent-color:#22c55e;margin:0;"> Alerts</label></span>';
  }
  function _sstaffWaSave(userId, safeId) {
    var ph = document.getElementById('swa_' + safeId), on = document.getElementById('swaon_' + safeId);
    if (!ph || !on) return Promise.resolve(null);
    var w = _sstaffWa[String(userId).toLowerCase()] || {};
    var phone = ph.value.trim(), want = !!on.checked;
    if ((w.wa_phone || '') === phone.replace(/\D/g, '') && !!w.wa_opt_in === want) return Promise.resolve(null);
    return RS.supa.rpc('store_staff_wa_set', { p_user_id: userId, p_phone: phone, p_on: want }).then(function (r) {
      if (r.error) throw new Error(r.error.message);
      if (!r.data || !r.data.success) throw new Error((r.data && r.data.reason) || 'WhatsApp not saved');
      return r.data;
    });
  }

  function _loadStoreStaff() {
    var list = document.getElementById('r-sstaff-list');
    if (!list || !RS.supa) return;
    list.innerHTML = '<div style="padding:20px;text-align:center;color:var(--rc-text-dim,#9ca3af);font-size:12px;"><span class="r-spin"></span> Loading…</div>';
    Promise.all([
      RS.supa.from('store_user_profiles')
        .select('id,full_name,role,home_branch_code,is_active,created_at,capabilities')
        .order('created_at'),
      // Fetch every staff member's trusted devices in one call (p_user_id
      // left NULL) rather than one RPC round-trip per row — the roster
      // here is small (single pharmacy operation), same "fetch once,
      // group client-side" approach as the rest of this admin panel.
      RS.supa.rpc('store_totp_list_devices', {}),
      RS.supa.rpc('store_pic_list', {}),
      RS.supa.rpc('store_staff_wa_list', {})
    ]).then(function (results) {
        var res = results[0];
        _sstaffWa = {};
        ((results[3] && !results[3].error && results[3].data) || []).forEach(function (w) { _sstaffWa[String(w.id).toLowerCase()] = w; });
        var devicesRes = results[1];
        _sstaffPics = (results[2] && !results[2].error && results[2].data) || [];
        if (res.error) throw new Error(res.error.message);
        var devicesByUser = {};
        if (!devicesRes.error && devicesRes.data) {
          devicesRes.data.forEach(function (d) {
            if (!devicesByUser[d.user_id]) devicesByUser[d.user_id] = [];
            devicesByUser[d.user_id].push(d);
          });
        } else if (devicesRes.error) {
          console.warn('store_totp_list_devices failed:', devicesRes.error.message);
        }
        if (!res.data || !res.data.length) {
          list.innerHTML = '<div style="padding:20px;text-align:center;color:var(--rc-text-dim,#9ca3af);font-size:12px;">No staff accounts found</div>';
          return;
        }
        // SUPER_ADMIN (mustaqim) always sorted first and rendered as a
        // fully protected, non-editable row — no deactivate, no role/
        // branch edit, no delete — matching the "berada di atas sekali
        // tak boleh deactivate" requirement. Everyone else keeps their
        // created_at order beneath it.
        var sorted = res.data.slice().sort(function (a, b) {
          if (a.role === 'SUPER_ADMIN' && b.role !== 'SUPER_ADMIN') return -1;
          if (b.role === 'SUPER_ADMIN' && a.role !== 'SUPER_ADMIN') return 1;
          return 0;
        });
        var rows = [];
        sorted.forEach(function (u) {
          var safeId = u.id.replace(/[^a-z0-9]/gi, '_');
          var isActive = (u.is_active !== false);
          var isSuperAdmin = (u.role === 'SUPER_ADMIN');
          var roleColor = isSuperAdmin ? '#f59e0b' : u.role === 'ADMIN' ? '#D97757' : u.role === 'STORE_ADMIN' ? '#8b5cf6' : u.role === 'PHARMACIST' ? '#10b981' : '#9ca3af';
          var linkedPic = _sstaffPics.filter(function (p) { return p.store_user_id && p.store_user_id.toLowerCase() === u.id.toLowerCase(); })[0];

          var row = '<div id="sstaffrow_' + safeId + '" style="padding:14px 0;border-bottom:1px solid var(--rc-border,#1f2937);">';
          row += '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">';
          row += '<div style="display:flex;align-items:center;gap:8px;">';
          row += '<span style="font-size:12px;color:var(--rc-text,#fff);font-weight:600;">' + esc(u.id) + '</span>';
          row += '<span style="font-size:10px;color:var(--rc-text-dim,#9ca3af);">' + esc(u.full_name || '') + '</span>';
          if (u.role === 'PHARMACIST') {
            row += '<span style="font-size:9px;padding:2px 7px;border-radius:10px;border:1px solid ' + roleColor + ';color:' + roleColor + ';letter-spacing:0.5px;" title="' + esc(linkedPic ? linkedPic.print_name + ' · ' + linkedPic.title : 'Not linked') + '">' + (linkedPic ? esc(linkedPic.short_name) : 'not linked') + '</span>';
          }
          if (isSuperAdmin) {
            row += '<span style="font-size:9px;padding:2px 7px;border-radius:10px;border:1px solid ' + roleColor + ';color:' + roleColor + ';letter-spacing:0.5px;">SUPER_ADMIN</span>';
          }
          row += '</div>';
          if (isSuperAdmin) {
            row += '<span style="font-size:10px;color:var(--rc-cyan,#D97757);padding:3px 8px;border:1px solid rgba(217,119,87,0.3);border-radius:10px;">Owner — protected</span>';
          } else {
            var statusStyle = isActive
              ? 'background:rgba(16,185,129,0.15);border:1px solid rgba(16,185,129,0.5);color:#10b981;'
              : 'background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.4);color:#ef4444;';
            row += '<button onclick="rToggleStoreStaffActive(\'' + u.id.replace(/'/g, "\\'") + '\',' + (isActive ? 'false' : 'true') + ')" ';
            row += 'style="' + statusStyle + 'padding:3px 10px;border-radius:4px;font-size:10px;cursor:pointer;font-family:inherit;letter-spacing:0.5px;">';
            row += isActive ? '● ACTIVE' : '○ DEACTIVATED';
            row += '</button>';
          }
          row += '</div>';

          if (isSuperAdmin) {
            row += '<div style="font-size:10px;color:var(--rc-text-dim,#6b7280);margin-bottom:8px;">Branch: ' + esc(u.home_branch_code || 'ALL') + ' — role, branch, activation and deletion are locked for this account.</div>';
            row += _sstaffDevicesHtml(devicesByUser[u.id]);
          } else {
            row += '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:8px;">';
            row += '<select id="srole_' + safeId + '" style="background:var(--rc-bg-2,#1f2937);border:1px solid var(--rc-border,#374151);color:var(--rc-text,#fff);font-size:10px;border-radius:4px;padding:3px 6px;font-family:inherit;">';
            ['STOREKEEPER', 'STORE_ADMIN', 'ADMIN', 'PHARMACIST'].forEach(function (r) {
              row += '<option value="' + r + '"' + (r === u.role ? ' selected' : '') + '>' + r + '</option>';
            });
            row += '</select>';
            row += _sstaffBranchSelectHtml('sbranch_' + safeId, u.home_branch_code || 'ALL');
            row += _sstaffPicSelectHtml('spic_' + safeId, u);
            row += _sstaffWaHtml(safeId, u.id);
            row += '<button onclick="rSaveStoreStaffProfile(\'' + u.id.replace(/'/g, "\\'") + '\')" style="padding:4px 12px;background:var(--rc-cyan,#D97757);color:#000;font-weight:700;border:none;border-radius:4px;font-size:10px;cursor:pointer;font-family:inherit;">SAVE</button>';
            row += '<button onclick="rDeleteStoreStaff(\'' + u.id.replace(/'/g, "\\'") + '\')" style="padding:4px 12px;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.35);color:#ef4444;border-radius:4px;font-size:10px;cursor:pointer;font-family:inherit;font-weight:700;margin-left:auto;">DELETE</button>';
            row += '</div>';

            row += '<div style="margin-bottom:8px;">' + _sstaffCapabilitiesHtml(safeId, u.capabilities) + '</div>';

            row += '<div style="margin-bottom:8px;">' + _sstaffDevicesHtml(devicesByUser[u.id]) + '</div>';

            row += '<div style="display:flex;gap:6px;align-items:center;">';
            row += '<input type="password" id="spass_' + safeId + '" placeholder="New password (min 6 chars)" style="flex:1;max-width:220px;padding:6px 10px;background:rgba(255,255,255,0.05);border:1px solid var(--rc-border,#374151);color:#fff;border-radius:4px;outline:none;font-size:10px;font-family:inherit;">';
            row += '<button onclick="rResetStoreStaffPassword(\'' + u.id.replace(/'/g, "\\'") + '\')" style="padding:5px 12px;background:rgba(217,119,87,0.12);border:1px solid rgba(217,119,87,0.35);color:var(--rc-cyan,#D97757);border-radius:4px;cursor:pointer;font-size:10px;font-weight:700;font-family:inherit;">RESET PASSWORD</button>';
            row += '</div>';
          }

          row += '</div>';
          rows.push(row);
        });
        list.innerHTML = rows.join('');
        _sstaffFillNewPic();
      }).catch(function (e) {
        list.innerHTML = '<div style="padding:20px;text-align:center;color:#ef4444;font-size:12px;">Error: ' + esc(e.message || String(e)) + '</div>';
      });
  }

  window.rAddStoreStaff = function () {
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    var idInp = document.getElementById('r-sstaff-new-id');
    var nameInp = document.getElementById('r-sstaff-new-name');
    var roleInp = document.getElementById('r-sstaff-new-role');
    var branchInp = document.getElementById('r-sstaff-new-branch');
    var passInp = document.getElementById('r-sstaff-new-pass');
    var userId = idInp ? idInp.value.trim().toLowerCase() : '';
    var fullName = nameInp ? nameInp.value.trim() : '';
    var role = roleInp ? roleInp.value : 'STOREKEEPER';
    var branch = branchInp ? branchInp.value : 'ALL';
    var password = passInp ? passInp.value : '';

    if (!userId || !fullName) { rToast('Staff ID and Full Name are required', 'error'); return; }
    if (!/^[a-z0-9_]+$/.test(userId)) { rToast('Staff ID: huruf kecil, angka, underscore sahaja', 'error'); return; }
    if (!password || password.length < 6) { rToast('Password must be at least 6 characters', 'error'); return; }
    var picSel = document.getElementById('r-sstaff-new-pic');
    var picId = role === 'PHARMACIST' && picSel ? picSel.value : '';
    if (role === 'PHARMACIST' && (!branch || branch === 'ALL')) { rToast('Pick the branch of this PIC (not ALL)', 'error'); return; }

    _storePbkdf2Hash(password).then(function (h) {
      return RS.supa.rpc('store_create_staff', {
        p_user_id: userId, p_full_name: fullName, p_role: role,
        p_home_branch_code: branch, p_password_hash: h.hash, p_salt: h.salt
      });
    }).then(function (res) {
      if (res.error) {
        if (/duplicate key|23505/i.test(res.error.message || '')) { rToast('Staff ID already exists: ' + userId, 'error'); }
        else { throw new Error(res.error.message); }
        return;
      }
      var done = function (extra) {
        rToast('Staff added: ' + userId + ' (' + role + ')' + (extra || ''), 'success');
        rAddPanelClose('sstaff');
        _loadStoreStaff();
      };
      if (picId) {
        return _sstaffLinkPic(userId, picId).then(function (r) { done(r && r.pic ? ' · PIC ' + r.pic : ''); })
          .catch(function (e) { rToast('Staff added, but the PIC link failed: ' + (e.message || e), 'error'); _loadStoreStaff(); });
      }
      done();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };

  window.rToggleStoreStaffActive = function (userId, makeActive) {
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    RS.supa.rpc('store_update_profile', { p_user_id: userId, p_full_name: null, p_is_active: makeActive }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      rToast(userId + ' → ' + (makeActive ? 'ACTIVE' : 'DEACTIVATED'), makeActive ? 'success' : 'info');
      _loadStoreStaff();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };

  window.rSaveStoreStaffProfile = function (userId) {
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    var safeId = userId.replace(/[^a-z0-9]/gi, '_');
    var roleSel = document.getElementById('srole_' + safeId);
    var branchSel = document.getElementById('sbranch_' + safeId);
    var role = roleSel ? roleSel.value : null;
    var branch = branchSel ? branchSel.value : null;
    var capabilities = _readStaffCapabilities(safeId);
    RS.supa.rpc('store_update_profile', {
      p_user_id: userId, p_full_name: null, p_role: role, p_home_branch_code: branch,
      p_capabilities: capabilities
    }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      return _sstaffWaSave(userId, safeId).then(function () { return res; }, function (e) {
        rToast('Saved, but WhatsApp: ' + (e.message || e), 'error', 6000); return res;
      });
    }).then(function (res) {
      var picSel = document.getElementById('spic_' + safeId);
      var link = picSel ? (role === 'PHARMACIST' ? (picSel.value || null) : null) : undefined;
      var after = function (extra) { rToast(userId + ' — role/branch/capabilities saved' + (extra || ''), 'success'); _loadStoreStaff(); };
      if (link !== undefined && (role === 'PHARMACIST' || _sstaffPics.some(function (p) { return p.store_user_id && p.store_user_id.toLowerCase() === userId.toLowerCase(); }))) {
        return _sstaffLinkPic(userId, link).then(function (r) { after(r && r.pic ? ' · PIC ' + r.pic : (link ? '' : ' · PIC unlinked')); })
          .catch(function (e) { rToast('Saved, but the PIC link failed: ' + (e.message || e), 'error'); _loadStoreStaff(); });
      }
      after();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };

  window.rResetStoreStaffPassword = function (userId) {
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    var safeId = userId.replace(/[^a-z0-9]/gi, '_');
    var passInp = document.getElementById('spass_' + safeId);
    var password = passInp ? passInp.value : '';
    if (!password || password.length < 6) { rToast('Password must be at least 6 characters', 'error'); return; }
    _storePbkdf2Hash(password).then(function (h) {
      return RS.supa.rpc('store_set_password', { p_user_id: userId, p_password_hash: h.hash, p_salt: h.salt });
    }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      rToast(userId + ' — password reset', 'success');
      if (passInp) passInp.value = '';
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };

  // Hard delete — genuinely removes the row from Supabase, per explicit
  // request (not the soft is_active=false toggle above). store_delete_staff
  // refuses SUPER_ADMIN rows server-side regardless of what this UI does,
  // but that row is never given a delete button in the first place.
  window.rDeleteStoreStaff = async function (userId) {
    if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
    if (!await rConfirm('Delete staff account "' + userId + '" permanently? This removes the row from Supabase and cannot be undone.')) return;
    RS.supa.rpc('store_delete_staff', { p_user_id: userId }).then(function (res) {
      if (res.error) throw new Error(res.error.message);
      rToast(userId + ' — deleted', 'info');
      _loadStoreStaff();
    }).catch(function (e) { rToast('Error: ' + (e.message || String(e)), 'error'); });
  };

  // ── Profile Modal Handlers ────────────────────────────────────
  window.initProfileHandlers = function () {
    // Close buttons
    var btnClose = document.getElementById('btn-close-r-profile');
    var modal = document.getElementById('r-profile-modal');
    if (btnClose && modal) btnClose.addEventListener('click', function () { modal.classList.add('hidden'); });

    var btnCloseSettings = document.getElementById('btn-close-settings');
    var settingsModal = document.getElementById('r-settings-modal');
    if (btnCloseSettings && settingsModal) btnCloseSettings.addEventListener('click', function () { settingsModal.classList.add('hidden'); });

    var btnCloseAdmins = document.getElementById('btn-close-admins');
    var adminsModal = document.getElementById('r-admins-modal');
    if (btnCloseAdmins && adminsModal) btnCloseAdmins.addEventListener('click', function () { adminsModal.classList.add('hidden'); });

    var btnCloseHusers = document.getElementById('btn-close-husers');
    var husersModal = document.getElementById('r-husers-modal');
    if (btnCloseHusers && husersModal) btnCloseHusers.addEventListener('click', function () { husersModal.classList.add('hidden'); });

    var btnClosePortals = document.getElementById('btn-close-portals');
    var portalsModal = document.getElementById('r-portals-modal');
    if (btnClosePortals && portalsModal) btnClosePortals.addEventListener('click', function () { portalsModal.classList.add('hidden'); });

    var btnCloseStoreStaff = document.getElementById('btn-close-store-staff');
    var storeStaffModal = document.getElementById('r-store-staff-modal');
    if (btnCloseStoreStaff && storeStaffModal) btnCloseStoreStaff.addEventListener('click', function () { storeStaffModal.classList.add('hidden'); });

    // Avatar: immediate upload on file select → compress → save to Supabase
    var imgDisplay = document.getElementById('r-profile-img-display');
    var imgUpload = document.getElementById('r-profile-upload');
    var spinner = document.getElementById('r-avatar-spinner');

    if (imgDisplay && imgUpload) {
      imgDisplay.addEventListener('click', function () { imgUpload.click(); });
      imgUpload.addEventListener('change', function (e) {
        if (!e.target.files || !e.target.files[0]) return;
        var file = e.target.files[0];
        var user = RS.currentUser;
        if (!user || !user.email) { rToast('Not authenticated', 'error'); return; }
        if (!RS.supa) { rToast('Supabase not available', 'error'); return; }
        if (spinner) spinner.style.display = 'flex';
        _compressAvatar(file, function (dataUrl) {
          imgDisplay.src = dataUrl;
          RS.supa.from('admin_users').update({ profile_img: dataUrl }).eq('email', user.email).then(function (res) {
            if (spinner) spinner.style.display = 'none';
            if (res.error) { rToast('Upload failed', 'error'); return; }
            var hImg = document.querySelector('#r-profile-trigger img');
            if (hImg) hImg.src = dataUrl;
            rToast('Photo updated', 'success');
          }).catch(function (err) { if (spinner) spinner.style.display = 'none'; rToast('Error: ' + err.message, 'error'); });
        });
      });
    }

    // Password change — verify current via signIn → updateUser (Supabase Auth)
    var btnPwd = document.getElementById('btn-update-r-profile');
    if (btnPwd) {
      btnPwd.addEventListener('click', function () {
        var currPass = (document.getElementById('r-p-curr-pass') || {}).value || '';
        var np = (document.getElementById('r-p-new-pass') || {}).value || '';
        var cp = (document.getElementById('r-p-confirm-pass') || {}).value || '';
        var statusEl = document.getElementById('r-p-pass-status');
        function setStatus(msg, col) { if (statusEl) { statusEl.textContent = msg; statusEl.style.color = col || '#9ca3af'; } }
        setStatus('');
        if (!currPass) { rToast('Enter current password', 'warn'); return; }
        if (!np || np.length < 6) { rToast('New password must be at least 6 characters', 'warn'); return; }
        if (np !== cp) { rToast('Passwords do not match', 'warn'); return; }
        var user = RS.currentUser;
        if (!user || !user.email) { rToast('Not authenticated', 'error'); return; }
        setStatus('Verifying…', '#9ca3af');
        btnPwd.disabled = true;
        // Step 1: Verify current password
        // Verify on a THROWAWAY client: signing in on RS.supa would replace the live session with an
        // aal1 one (no MFA step) and the server now requires aal2 for admin actions.
        var _verifyClient = supabase.createClient(RASUMI_SUPABASE_URL, RASUMI_SUPABASE_ANON_KEY,
          { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'rs-pw-verify-tmp' } });
        _verifyClient.auth.signInWithPassword({ email: user.email, password: currPass })
          .then(function (r) {
            _verifyClient.auth.signOut({ scope: 'local' }).catch(function () { });
            if (r.error) { var e = new Error(r.error.message); e.isWrongPass = true; throw e; }
            setStatus('Updating password…', '#9ca3af');
            // Step 2: Update Supabase Auth password
            return RS.supa.auth.updateUser({ password: np });
          })
          .then(function (r) {
            if (r.error) throw new Error(r.error.message);
            // BUG FIX (security): this used to also write the raw new
            // password into admin_users.password ("Step 3: Sync to
            // admin_users record") — directly contradicting this file's
            // own _loadAdminUsers() comment ("no plaintext stored") and
            // leaving every admin's current real password readable in
            // cleartext by anyone who could SELECT that row. Supabase
            // Auth's updateUser() above is the actual, properly-hashed
            // credential store — nothing else needs a copy of it.
            rToast('Password updated', 'success');
            setStatus('');
            btnPwd.disabled = false;
            document.getElementById('r-p-curr-pass').value = '';
            document.getElementById('r-p-new-pass').value = '';
            document.getElementById('r-p-confirm-pass').value = '';
          })
          .catch(function (err) {
            btnPwd.disabled = false;
            if (err.isWrongPass || (err.message && err.message.toLowerCase().includes('invalid'))) {
              rToast('Current password is incorrect', 'error');
              setStatus('Current password is incorrect', '#ef4444');
            } else {
              rToast('Error: ' + err.message, 'error');
              setStatus(err.message, '#ef4444');
            }
          });
      });
    }
  };

})();


/* OCR (Tesseract) version reported by each PC (machine_status.ocr_version, 02/12/2026). Older than the app rule
   ocr.min_version (default 5.5.0) = amber with "update", missing = red. */
function _ocrCell(d) {
  var v = String((d && d.ocr_version) || '');
  var esc2 = function (x) { return String(x).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  if (!v) return '—';
  if (v === 'missing') return '<span style="color:#f87171">not installed</span>';
  if (v === 'unknown') return '<span style="color:#fbbf24">unknown</span>';
  var min = (window.RS && RS.ocrMin) || '5.5.0';
  var t = function (x) { return String(x).split('.').map(function (n) { return parseInt(n, 10) || 0; }); };
  var a = t(v), b = t(min), old = false;
  for (var i = 0; i < 3; i++) { if ((a[i] || 0) !== (b[i] || 0)) { old = (a[i] || 0) < (b[i] || 0); break; } }
  return old ? '<span style="color:#fbbf24" title="Older than ' + esc2(min) + ': the PC is asked to update">' + esc2(v) + ' · update</span>'
             : '<span style="color:#4ade80">' + esc2(v) + '</span>';
}
