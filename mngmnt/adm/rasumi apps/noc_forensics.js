/* noc_forensics.js: Security > Linux (30/12/2026). Super Admin only. Forensic work lives in ~/forensic.
   A terminal for incident checks. Commands: help, case, pcs, trace (webmail, mail, logon, network, usb, files), waiting, cancel,
   timeline, report, archive, export, history, clear.
   Read only and fixed tools: what is typed here is parsed, never run as a script. Each run is recorded (fx_run_begin),
   sent as one signed FORENSIC command per PC (send-command) and comes back as an append-only result (fx_poll).
   The PC shows "Security check in progress" before anything is read (src/forensics.py + main.py in Rasumi Apps).
   Locked: the terminal opens only after its own password (fx_unlock), checked on the server for this sign-in session;
   it locks again when the tab is left, after 15 idle minutes, or with `lock`. Setting the password needs a 2FA code.
   Linux commands (ls, cat, grep ...) work on the saved cases only, inside this page. Nothing can be written or removed.
   Database: sql/security/fx_forensics_v1.sql, fx_forensics_v2_lock.sql, fx_forensics_v3.sql, fx_archive_v1.sql. */
(function () {
  'use strict';
  var ROUTE = 'r-sec-forensics';
  var TOOLS = [
    ['trace webmail', 'Company Webmail visits', 'trace webmail --date DATE --from 00:00 --to 23:59 --pc '],
    ['trace mail', 'Company mailbox in a mail program', 'trace mail --date DATE --from 00:00 --to 23:59 --pc '],
    ['trace logon', 'Windows sign-in and sign-out', 'trace logon --date DATE --from 00:00 --to 23:59 --pc '],
    ['trace network', 'WiFi, LAN and IP address', 'trace network --date DATE --from 00:00 --to 23:59 --pc '],
    ['trace usb', 'USB drives and phones', 'trace usb --date DATE --from 00:00 --to 23:59 --pc '],
    ['trace files', 'Files sent to the Recycle Bin', 'trace files --date DATE --from 00:00 --to 23:59 --pc '],
    ['waiting', 'Checks waiting for offline PCs', 'waiting'],
    ['timeline', 'All results of the case, in time order', 'timeline'],
    ['report', 'Case report, print or save as PDF', 'report'],
    ['export', 'Results as CSV, with SHA-256', 'export'],
    ['archive', 'File a closed case in CloudShare', 'archive '],
    ['case open', 'Start a case', 'case open IR-YEAR-001 --ref "" --witness ""'],
    ['case close', 'End the case', 'case close'],
    ['pcs', 'PCs that can be checked', 'pcs'],
    ['ls / cat / grep', 'Read the saved case files', 'ls'],
    ['lock', 'Lock the terminal', 'lock'],
    ['help', 'All commands and options', 'help']
  ];
  var WORDS = ['help', 'case', 'case open', 'case close', 'case status', 'pcs', 'trace', 'trace webmail', 'trace mail', 'trace logon', 'trace network', 'trace usb', 'trace files', 'waiting', 'cancel', 'timeline', 'report', 'archive', 'export', 'history', 'clear', 'lock', 'exit', 'passwd'];
  var LINUX = 'ls cd pwd tree cat less more head tail grep sort uniq wc cut sha256sum find echo whoami hostname uname date man'.split(' ');
  var RO = 'rm mv cp touch mkdir rmdir chmod chown nano vi vim tee dd ln sed truncate shred'.split(' ');
  var OPTS = ['--date', '--from', '--to', '--pc', '--wait', '--ref', '--witness'];
  /* tool: [title, note printed under the result] */
  var TK = {
    webmail: ['Webmail visits', 'No visit is not proof that the mailbox was not opened: history can be deleted, private windows are not recorded, and mail programs are not covered (use trace mail).'],
    mail: ['Mail programs', 'Windows keeps only the last time a program was used. Company mailboxes are named; other accounts are only counted.'],
    logon: ['Windows sign-in events', ''],
    network: ['Network connections', 'The public IP comes from the Rasumi Apps sign-ins of that PC. Several PCs can share one public IP.'],
    usb: ['USB drives and phones', 'Windows keeps the first use, the last connect and the last removal of each device, not every one. No event is not proof that no USB was used.'],
    files: ['Files sent to the Recycle Bin', 'Only files of this Windows account that are still in the Recycle Bin. Shift+Delete and an emptied bin are not shown.']
  };
  var st = { log: '', kase: null, pcs: [], loaded: false, busy: false, hist: [], hi: 0, ask: null, stop: false, q: [], open: false, dir: [], cache: {}, idle: null };

  var CSS =
    '.fx-wrap{display:grid;grid-template-columns:minmax(0,1fr) 250px;gap:14px}' +
    '.fx-win{border-radius:11px;overflow:hidden;border:1px solid rgba(255,255,255,.16);box-shadow:0 22px 60px rgba(0,0,0,.65);background:#16171d;display:flex;flex-direction:column;height:calc(100vh - 212px);min-height:300px}' +
    '.fx-bar{height:34px;flex:none;background:linear-gradient(#3b3c42,#2d2e33);display:flex;align-items:center;position:relative;border-bottom:1px solid #101116;padding:0 13px;gap:8px}' +
    '.fx-bar i{width:12px;height:12px;border-radius:50%;display:block}' +
    '.fx-bar b{position:absolute;left:0;right:0;text-align:center;font:600 12.5px Inter,sans-serif;color:#c9cbd3;pointer-events:none}' +
    '.fx-t{flex:1;overflow:auto;padding:12px 16px;font:13px/1.55 "JetBrains Mono",Consolas,"Segoe UI Symbol","Yu Gothic",monospace;color:#e6e6ea;background:#16171d;cursor:text}' +
    '.fx-t pre{margin:0;font:inherit;white-space:pre-wrap;word-break:break-word}' +
    '.fx-t .k{color:#49c49a}.fx-t .u{color:#4d8dff;font-weight:700}.fx-t .c{color:#4fe08a}.fx-t .o{color:#ffd166}.fx-t .d{color:#7f8496}.fx-t .r{color:#ff5d78;font-weight:700}.fx-t .y{color:#ffb454}.fx-t .g{color:#4fe08a}.fx-t .b{color:#7dc4ff}.fx-t .w{font-weight:700;color:#fff}' +
    '.fx-line{display:flex;align-items:baseline}.fx-line>span{white-space:pre;flex:none}' +
    '#rasumi-container .fx-in{flex:1;min-width:0;background:none!important;border:0!important;outline:0!important;box-shadow:none!important;padding:0!important;margin:0;height:auto!important;font:inherit!important;color:#e6e6ea!important;caret-color:#e6e6ea}' +
    '.fx-side{border:1px solid rgba(255,255,255,.08);border-radius:10px;padding:10px;background:rgba(255,255,255,.02);height:calc(100vh - 212px);min-height:300px;box-sizing:border-box;overflow:auto}' +
    '.fx-side h4{margin:4px 4px 8px;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#8b93a7}' +
    '.fx-tool{padding:6px 8px;border-radius:7px;cursor:pointer}.fx-tool:hover{background:rgba(217,119,87,.14)}.fx-tool:hover b{color:#ff9d78}' +
    '.fx-tool b{display:block;font:700 12px "JetBrains Mono",Consolas,monospace;color:#e2e8f0}.fx-tool span{font-size:10.5px;color:#8b93a7}' +
    '@media(max-width:1500px){.fx-t{font-size:11.5px}.fx-wrap{grid-template-columns:minmax(0,1fr) 205px}}' +
    '@media(max-width:800px){.fx-wrap{grid-template-columns:1fr}.fx-side{height:auto;min-height:0}}';

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function s(c, t) { return '<span class="' + c + '">' + esc(t) + '</span>'; }
  function pad(t, n) { t = String(t == null ? '' : t); return t.length >= n ? t + ' ' : t + ' '.repeat(n - t.length); }
  function sb() { return window.rSupa && window.rSupa(); }
  function view() { return document.getElementById('r-view-area'); }
  function $(id) { return document.getElementById(id); }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  /* all times are Malaysia time (UTC+8), whatever the browser is set to */
  function my(sec) { var d = new Date((Number(sec) + 28800) * 1000); return { d: d.getUTCFullYear() + '-' + two(d.getUTCMonth() + 1) + '-' + two(d.getUTCDate()), t: two(d.getUTCHours()) + ':' + two(d.getUTCMinutes()) + ':' + two(d.getUTCSeconds()) }; }
  function hms(sec) { return sec == null ? '-' : my(sec).t; }
  function cwd() { return ['~'].concat(st.dir).join('/'); }
  function p1() { return s('k', '┌──(') + s('u', 'superadmin㉿rasumi') + s('k', ')-[') + s('w', cwd()) + s('k', ']'); }
  function p2() { return s('k', '└─') + s('u', '$') + ' '; }
  function colour(line) {
    return line.split(/(\s+)/).map(function (w, i) { return i === 0 ? s('c', w) : /^--/.test(w) ? s('o', w) : esc(w); }).join('');
  }
  function put(h) { st.log += h + '\n'; var o = $('fx-out'); if (o) { o.insertAdjacentHTML('beforeend', h + '\n'); down(); } }
  function down() { var t = $('fx-t'); if (t) t.scrollTop = t.scrollHeight; }
  function ok(t) { put(s('g', '[+]') + ' ' + esc(t)); } function info(t) { put(s('b', '[*]') + ' ' + esc(t)); }
  function warn(t) { put(s('y', '[!]') + ' ' + esc(t)); } function bad(t) { put(s('r', '[-]') + ' ' + esc(t)); }

  function rpc(fn, args) {
    var c = sb(); if (!c) return Promise.reject(new Error('Not connected yet. Try again.'));
    return Promise.resolve(c.rpc(fn, args || {})).then(function (r) { if (r.error) { if (r.error.message === 'LOCKED') { st.open = false; setTimeout(gate, 0); throw new Error('Locked. Enter the password again.'); } throw new Error(r.error.message); } touch(); return r.data; });
  }
  function send(cmds) {
    return sb().functions.invoke('send-command', { body: { commands: cmds } }).then(function (r) {
      if (!r.error) return r.data;
      var x = r.error.context;
      if (x && typeof x.json === 'function') return x.json().then(function (j) { throw new Error((j && j.error) || r.error.message); }, function () { throw new Error(r.error.message); });
      throw new Error(r.error.message);
    });
  }
  function load() { return rpc('fx_state').then(function (d) { st.kase = d.case; st.pcs = d.pcs || []; st.loaded = true; head(); }); }

  /* "a b" 'c d' --opt value  ->  {w:[words], o:{opt:value}} ; throws on an unclosed quote or unknown option */
  function parse(line) {
    var t = [], re = /"([^"]*)"|'([^']*)'|(\S+)/g, m;
    if ((line.replace(/'[^']*'/g, '').match(/"/g) || []).length % 2) throw new Error('A quote is not closed.');
    while ((m = re.exec(line))) t.push({ v: m[1] != null ? m[1] : m[2] != null ? m[2] : m[3], q: m[3] == null });
    var r = { w: [], o: {} };
    for (var i = 0; i < t.length; i++) {
      if (!t[i].q && /^--/.test(t[i].v)) {
        if (OPTS.indexOf(t[i].v) < 0) throw new Error('Unknown option ' + t[i].v + '. Type help.');
        if (i + 1 >= t.length || (!t[i + 1].q && /^--/.test(t[i + 1].v))) throw new Error(t[i].v + ' needs a value.');
        if (r.o[t[i].v.slice(2)] != null) throw new Error(t[i].v + ' is given twice. One command per line.');
        r.o[t[i].v.slice(2)] = t[++i].v;
      } else r.w.push(t[i].v);
    }
    return r;
  }
  function epoch(date, time, end) {
    var a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || ''), b = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(time || '');
    if (!a) throw new Error('--date must look like 2026-12-29.');
    if (!b || +b[1] > 23 || +b[2] > 59 || +(b[3] || 0) > 59) throw new Error((end ? '--to' : '--from') + ' must look like 14:30.');
    var u = Date.UTC(+a[1], +a[2] - 1, +a[3], +b[1], +b[2], +(b[3] || 0)) / 1000 - 28800;
    if (my(u).d !== date) throw new Error('--date is not a real date.');
    return u;
  }

  /* ───────── commands ───────── */
  function help() {
    var row = function (a, b) { return '    ' + s('b', pad(a, 24)) + esc(b); };
    put(s('w', 'CASE'));
    put(row('case open NO', 'Start a case: --ref "approval" --witness "name"')); put(row('case status', 'The open case')); put(row('case close', 'End the case'));
    put(s('w', 'TRACE') + s('d', '   read only, up to 24 hours'));
    put(row('trace webmail', 'Company Webmail visits (browser)')); put(row('trace mail', 'Company mailbox in Outlook, Thunderbird ...')); put(row('trace logon', 'Windows sign-in and sign-out'));
    put(row('trace network', 'WiFi, LAN, local and public IP')); put(row('trace usb', 'USB drives and phones')); put(row('trace files', 'Files sent to the Recycle Bin'));
    put(s('w', 'OPTIONS'));
    put('    ' + s('o', pad('--date 2026-12-29', 24)) + 'Day (Malaysia time)'); put('    ' + s('o', pad('--from 14:30 --to 14:45', 24)) + 'Time window');
    put('    ' + s('o', pad('--pc NAME', 24)) + 'One PC, several with commas, or all');
    put('    ' + s('o', pad('--wait 3', 24)) + 'Offline PCs: run when they open the app, up to 3 days (1 to 7)');
    put(s('w', 'RESULTS'));
    put(row('timeline', 'All results of the case, in time order')); put(row('report', 'Case report: print or save as PDF. Closed case: report NO')); put(row('archive NO', 'File a closed case in CloudShare (case close does this by itself)')); put(row('export', 'CSV file, with SHA-256'));
    put(row('waiting / cancel', 'Checks waiting for offline PCs / cancel them'));
    put(s('w', 'LINUX') + s('d', '   read only, on the saved case files; | works, for example: cat timeline.csv | grep KAKAROTH | wc -l'));
    put(row('ls cd pwd tree find', 'Move around the case folders')); put(row('cat less head tail', 'Read a file'));
    put(row('grep sort uniq wc cut', 'Search and count')); put(row('sha256sum', 'Checksum of a file')); put(row('man NAME', 'Options of one command'));
    put(s('w', 'OTHER')); put(row('pcs', 'PCs that can be checked')); put(row('history / clear', 'Past commands / clean the screen'));
    put(row('lock (exit)', 'Lock the terminal')); put(row('passwd', 'Change the terminal password (needs a 2FA code)'));
  }
  function caseCmd(a) {
    var sub = a.w[1];
    if (sub === 'open') {
      return rpc('fx_case_open', { p_no: a.w[2] || '', p_ref: a.o.ref || '', p_witness: a.o.witness || '' }).then(function (c) { st.kase = c; st.cache = {}; st.dir = ['forensic', 'cases', c.case_no]; head(); ok('Case ' + c.case_no + ' opened. Every command is recorded.'); });
    }
    if (sub === 'close') return rpc('fx_case_close').then(function (c) { st.kase = null; st.cache = {}; head(); if ((c.dropped || []).length) warn('Not run, still offline: ' + c.dropped.join(', ')); ok('Case ' + c.case_no + ' closed. Its files stay in ~/forensic/cases/' + c.case_no); info('Filing the report in CloudShare...');
      return archive(c.case_no).catch(function (e) { warn('Not filed in CloudShare: ' + e.message + ' Nothing is lost. Try again later: archive ' + c.case_no); }); });
    if (sub === 'status' || !sub) {
      if (!st.kase) { info('No case is open.'); return; }
      var t = my(Date.parse(st.kase.opened_at) / 1000);
      info('Case ' + st.kase.case_no + ' · ref ' + st.kase.ref + ' · witness ' + st.kase.witness + ' · opened ' + t.d + ' ' + t.t); return;
    }
    throw new Error('Use: case open | case status | case close');
  }
  function pcsCmd() {
    return load().then(function () {
      put('    ' + s('w', pad('DEVICE', 22) + pad('STATE', 10) + 'VERSION'));
      st.pcs.slice().sort(function (a, b) { return b.online - a.online || a.host.localeCompare(b.host); }).forEach(function (p) {
        put('    ' + esc(pad(p.host, 22)) + (p.online ? s('g', pad('online', 10)) : s('d', pad('offline', 10))) + esc(p.version || '-'));
      });
    });
  }
  var LB = {
    IN_WINDOW: ['r', 'IN WINDOW', 0], FOUND: ['b', 'FOUND', 0], NO_HISTORY: ['y', 'NO HISTORY', 1], READ_ERROR: ['y', 'READ ERROR', 1],
    OTHER_TIME: ['d', 'OTHER TIME', 2], NO_EVENT: ['d', 'NO EVENT', 3], NO_VISIT: ['d', 'NO VISIT', 3],
    ACCOUNT_SET: ['y', 'ACCOUNT SET UP', 1], ACCOUNT_UNKNOWN: ['y', 'CHECK BY HAND', 1], NO_ACCOUNT: ['d', 'NO ACCOUNT', 3]
  };
  function lb(r) { return LB[r && r.code] || ['y', String((r && r.code) || '?'), 1]; }
  function isDone(x) { return x.result || /^(FAILED|ERROR|EXECUTED|COMPLETED)$/i.test(x.status || ''); }
  function traceCmd(a) {
    var tool = a.w[1];
    if (!Object.prototype.hasOwnProperty.call(TK, tool || '')) throw new Error('Use: trace ' + Object.keys(TK).join(' | trace '));
    if (!st.kase) throw new Error('Open a case first: case open IR-2026-001 --ref "..." --witness "..."');
    if (!a.o.pc) throw new Error('--pc is required: a PC name, several with commas, or all. Type pcs for the list.');
    var f = epoch(a.o.date, a.o.from), t = epoch(a.o.date, a.o.to, true);
    if (t <= f) throw new Error('--to must be later than --from.');
    if (a.o.wait != null && !/^[1-7]$/.test(a.o.wait)) throw new Error('--wait must be 1 to 7 (days).');
    var days = +(a.o.wait || 0);
    var all = /^all$/i.test(a.o.pc), list = all ? null : a.o.pc.split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    return load().then(function () {
      var n = all ? st.pcs.length : list.length;
      return n > 1 ? confirmLine('Run on ' + n + ' PCs? Staff see the notice "Security check in progress". [y/N] ') : true;
    }).then(function (yes) {
      if (!yes) { info('Cancelled. Nothing was sent.'); return; }
      return rpc('fx_run_begin', Object.assign({ p_tool: tool, p_from: new Date(f * 1000).toISOString(), p_to: new Date(t * 1000).toISOString(), p_pcs: list }, days ? { p_wait: days } : {})).then(function (run) {
        var on = {}; st.pcs.forEach(function (p) { on[p.host] = p.online; });
        info(TK[tool][0] + ', ' + a.o.date + ', ' + a.o.from + ' to ' + a.o.to + ' MYT');
        return send(run.targets.map(function (h) {
          return { type: 'FORENSIC', target_machine: h, ttl_days: days, payload: { run_id: run.run_id, 'case': run.case, tool: run.tool, from: run.from, to: run.to } };
        })).then(function () {
          var live = run.targets.filter(function (h) { return on[h]; }).length;
          info(run.targets.length + ' PC' + (run.targets.length > 1 ? 's' : '') + ' targeted, ' + live + ' online. Ctrl+C stops waiting.');
          return follow(run, on, tool, days);
        });
      });
    });
  }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function follow(run, on, tool, days) {
    var t0 = Date.now(), n = run.targets.length, bar = document.createElement('div'), last = [];
    var out = $('fx-out'); if (out) out.appendChild(bar);
    st.stop = false;
    function draw(k) { var w = Math.round(28 * k / n); bar.innerHTML = s('b', '[*]') + ' [' + '█'.repeat(w) + '░'.repeat(28 - w) + '] ' + k + '/' + n + ' done'; down(); }
    draw(0);
    function tick() {
      return rpc('fx_poll', { p_run: run.run_id }).then(function (rows) {
        last = rows; var k = rows.filter(isDone).length; draw(k);
        var liveLeft = rows.filter(function (x) { return on[x.host] && !isDone(x); }).length;
        /* offline PCs are not waited for; an online PC gets 2 minutes (it looks for commands every 10 s) */
        if (k === n || st.stop || (!liveLeft && Date.now() - t0 > 15000) || Date.now() - t0 > 120000) return;
        return wait(2500).then(tick);
      });
    }
    return tick().then(function () { bar.remove(); show(last, tool, days); }, function (e) { bar.remove(); throw e; });
  }
  function show(rows, tool, days) {
    st.cache = {};
    var done = rows.filter(function (x) { return x.result; }).sort(function (a, b) { return lb(a.result)[2] - lb(b.result)[2] || a.host.localeCompare(b.host); });
    var fail = rows.filter(function (x) { return !x.result && isDone(x); }), left = rows.filter(function (x) { return !isDone(x); });
    ok(done.length + '/' + rows.length + ' done');
    if (done.length) {
      put('');
      if (tool === 'webmail') {
        put('    ' + s('w', pad('DEVICE', 20) + pad('RESULT', 13) + pad('FIRST', 11) + pad('LAST', 11) + pad('VISITS', 8) + 'BROWSER'));
        done.forEach(function (x) {
          var r = x.result, l = lb(r), br = (r.browsers || []).filter(function (b) { return r.code === 'IN_WINDOW' ? b.in_window : r.code === 'OTHER_TIME' ? b.that_day : true; }).map(function (b) { return b.browser + ' (' + b.profile + ')'; });
          put('    ' + esc(pad(x.host, 20)) + s(l[0], pad(l[1], 13)) + esc(pad(hms(r.first), 11) + pad(hms(r.last), 11) + pad(r.count || 0, 8) + (br.join(', ') || '-')));
          (r.errors || []).forEach(function (e) { put('        ' + s('y', e)); });
        });
      } else if (tool === 'mail') {
        put('    ' + s('w', pad('DEVICE', 20) + pad('RESULT', 16) + 'ACCOUNT / PROGRAM'));
        done.forEach(function (x) {
          var l = lb(x.result), z = mailLines(x.result); if (!z.length) z = ['no mail program used by this Windows account'];
          z.forEach(function (t, i) { put('    ' + esc(pad(i ? '' : x.host, 20)) + (i ? ' '.repeat(16) : s(l[0], pad(l[1], 16))) + esc(t)); });
          (x.result.errors || []).forEach(function (e) { put('        ' + s('y', e)); });
        });
      } else {
        put('    ' + s('w', pad('TIME', 11) + pad('DEVICE', 20) + pad('EVENT', 22) + 'DETAIL'));
        done.forEach(function (x) {
          var ev = evs(x);
          ev.forEach(function (e) { put('    ' + esc(pad(hms(e.t), 11) + pad(x.host, 20) + pad(e.event, 22) + ([e.account, e.detail].filter(Boolean).join('  ') || '-'))); });
          if (!ev.length) put('    ' + esc(pad('-', 11) + pad(x.host, 20)) + s(lb(x.result)[0], lb(x.result)[1]));
        });
        done.forEach(function (x) { extra(x).forEach(function (t) { info(x.host + ': ' + t); }); (x.result.errors || []).forEach(function (e) { warn(x.host + ', ' + e); }); });
        done.forEach(function (x) { var q = x.result.sources || {}; Object.keys(q).forEach(function (k) { if (!/^(read$|no events$|error)/.test(q[k])) warn(x.host + ', ' + k + ' log: ' + q[k] + (k === 'security' ? ' (lock, unlock and remote sign-in are not shown)' : '')); }); });
      }
      put('');
      done.forEach(function (x) { if (x.result.truncated) warn(x.host + ': only the first 300 entries are kept. Use a shorter time window.'); });
    }
    fail.forEach(function (x) { warn(x.host + ': ' + (/Unknown command|unknown tool/i.test(x.message || '') ? 'app update needed' : (x.message || x.status))); });
    if (left.length) warn('Waiting: ' + left.map(function (x) { return x.host; }).join(', ') + '. ' + (days ? 'They run when the app opens, within ' + days + ' day' + (days > 1 ? 's' : '') + '. Keep the case open; see waiting.' : 'They run if the app opens within 30 minutes; see timeline. To wait longer, use --wait 3.'));
    if (done.length && TK[tool][1] && !(tool === 'webmail' && done.every(function (x) { return x.result.code === 'IN_WINDOW'; }))) warn(TK[tool][1]);
    if (done.length) { warn('Results identify a PC and its Windows account, not the person using it.'); ok('Saved in ~/forensic/cases/' + st.kase.case_no + ' (SHA-256 recorded)'); }
  }
  /* what is behind a result, as text lines (screen and report) */
  function when(t) { var m = my(t); return m.d + ' ' + m.t; }
  function mailLines(r) {
    var o = (r.accounts || []).map(function (a) { return a.account + ' in ' + a.program + (a.server ? ', ' + a.server : '') + (a.last ? ', last change ' + when(a.last) : ''); });
    (r.programs || []).forEach(function (p) { o.push(p.program + ' last used ' + (p.last ? when(p.last) : 'unknown') + (p.program === 'Outlook' || p.program === 'Thunderbird' ? '' : ' (its accounts cannot be read)')); });
    if (r.other_accounts) o.push(r.other_accounts + ' other account' + (r.other_accounts > 1 ? 's' : '') + ', not named');
    return o;
  }
  function extra(x) {
    var r = x.result, o = [];
    if (x.tool === 'network' || r.tool === 'network') {
      (r.at_start || []).forEach(function (a) { o.push('already on ' + (a.source === 'wifi' ? 'WiFi ' : 'network ') + a.name + ' since ' + when(a.since)); });
      (r.ips || []).forEach(function (a) { o.push('local IP at the time of the check ' + a.ip + (a.gateway ? ', gateway ' + a.gateway : '')); });
      var q = (r.server_seen || []), b = q.filter(function (v) { return v.t < r.from; }).pop(), n = q.filter(function (v) { return v.t >= r.to; })[0];
      if (b) o.push('last app sign-in before the window ' + when(b.t) + ', public IP ' + b.ip);
      if (n) o.push('next app sign-in after the window ' + when(n.t) + ', public IP ' + n.ip);
      if (!q.length) o.push('no app sign-in near this time, so the public IP is not known');
    }
    if (r.tool === 'usb') { if (r.devices_known) o.push(r.devices_known + ' USB device' + (r.devices_known > 1 ? 's' : '') + ' known to this PC'); if (r.used_later) o.push(r.used_later + ' of them used again after the window, so an earlier use can be missing'); }
    if (r.tool === 'files') o.push((r.in_bin || 0) + ' item' + (r.in_bin === 1 ? '' : 's') + ' in the Recycle Bin now');
    if (r.tool === 'mail') o = mailLines(r);
    return o;
  }
  function evs(x) {
    var r = x.result, o = (r.events || []).slice();
    (r.server_seen || []).forEach(function (v) { if (v.t >= r.from && v.t < r.to) o.push({ t: v.t, event: 'App sign-in', account: v.account || '', detail: 'public IP ' + v.ip }); });
    return o.sort(function (a, b) { return a.t - b.t; });
  }
  function flat(rows) {
    var o = [];
    rows.forEach(function (x) {
      var b = { host: x.host, tool: x.tool, sha: x.sha256 };
      if (x.tool === 'webmail') (x.result.visits || []).forEach(function (v) { o.push(Object.assign({ t: v.t, event: 'Webmail visit', who: x.result.windows_user || '', detail: v.browser + ' (' + v.profile + ') ' + v.host }, b)); });
      else evs(x).forEach(function (e) { o.push(Object.assign({ t: e.t, event: e.event, who: e.account || '', detail: e.detail || '' }, b)); });
    });
    var seen = {};
    return o.filter(function (e) { var k = [e.t, e.host, e.event, e.who, e.detail].join('|'); if (seen[k]) return false; seen[k] = 1; return true; }).sort(function (a, b) { return a.t - b.t; });
  }
  function results() { if (!st.kase) throw new Error('No case is open.'); return rpc('fx_case_results'); }
  function timeline() {
    return Promise.resolve(results()).then(function (rows) {
      var e = flat(rows); if (!e.length) { info(rows.length ? 'No events in the saved results.' : 'No results in this case yet.'); return; }
      put('    ' + s('w', pad('TIME (MYT)', 21) + pad('DEVICE', 20) + pad('SOURCE', 9) + pad('EVENT', 22) + 'DETAIL'));
      e.slice(0, 500).forEach(function (x) { var m = my(x.t); put('    ' + esc(pad(m.d + ' ' + m.t, 21) + pad(x.host, 20)) + s(x.tool === 'webmail' ? 'b' : 'o', pad(x.tool, 9)) + esc(pad(x.event, 22) + [x.who, x.detail].filter(Boolean).join('  '))); });
      if (e.length > 500) warn('Showing 500 of ' + e.length + '. Use export for all.');
    });
  }
  function csvq(v) { v = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(v) && v !== '-') v = "'" + v; return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  /* ───────── case files (built from the saved results; ls, cat, grep ... read these) ───────── */
  function stamp(iso) { var m = my(Date.parse(iso) / 1000); return m.d + ' ' + m.t; }
  function csvOf(no, ev) { return [['time_myt', 'device', 'source', 'event', 'account', 'detail']].concat(ev.map(function (x) { var m = my(x.t); return [m.d + ' ' + m.t, x.host, x.tool, x.event, x.who, x.detail]; })).map(function (r) { return r.map(csvq).join(','); }).join('\n') + '\n'; }
  function getCases() { return st.cache._ ? Promise.resolve(st.cache._) : rpc('fx_case_list').then(function (d) { return (st.cache._ = d || []); }); }
  function getFiles(no) {
    if (st.cache[no]) return Promise.resolve(st.cache[no]);
    return Promise.all([getCases(), rpc('fx_case_files', { p_no: no })]).then(function (z) {
      var c = z[0].filter(function (x) { return x.case_no === no; })[0], rows = z[1] || [], ev = flat(rows), f = {};
      f['case.txt'] = ['case      ' + no, 'status    ' + (c.closed_at ? 'closed ' + stamp(c.closed_at) : 'open'), 'ref       ' + c.ref, 'witness   ' + c.witness, 'opened    ' + stamp(c.opened_at) + ' MYT', ''].join('\n');
      Object.keys(TK).forEach(function (t) { if (rows.some(function (r) { return r.tool === t; })) f[t + '.csv'] = csvOf(no, ev.filter(function (x) { return x.tool === t; })); });
      if (rows.length) {
        f['timeline.csv'] = csvOf(no, ev);
        f['results.csv'] = [['received_myt', 'device', 'source', 'result', 'window_from', 'window_to', 'sha256']].concat(rows.map(function (r) { return [stamp(r.received_at), r.host, r.tool, lb(r.result)[1], stamp(r.from), stamp(r.to), r.sha256]; })).map(function (r) { return r.map(csvq).join(','); }).join('\n') + '\n';
      }
      return (st.cache[no] = { t: c.closed_at || (rows.length ? rows[rows.length - 1].received_at : c.opened_at), f: f });
    });
  }
  function path(a) {                                        /* -> array of names under ~ ; null = outside */
    var p = a == null || a === '~' ? [] : /^~\//.test(a) ? [] : /^\/home\/superadmin(\/|$)/.test(a) ? [] : /^\//.test(a) ? null : st.dir.slice();
    if (!p) return null;
    var rest = a == null || a === '~' ? '' : a.replace(/^~\//, '').replace(/^\/home\/superadmin\/?/, '');
    for (var i = 0, q = rest.split('/'); i < q.length; i++) { if (!q[i] || q[i] === '.') continue; if (q[i] === '..') { if (!p.length) return null; p.pop(); } else p.push(q[i]); }
    if (p[0] === 'forensics') p[0] = 'forensic';
    return p;
  }
  var README = ['Incident checks on company PCs. Read only.', '', '1. case open IR-2026-001 --ref "approval" --witness "name"', '2. trace webmail --date 2026-12-29 --from 14:30 --to 14:45 --pc NAME', '3. the same with: mail, logon, network, usb, files', '4. cd cases/IR-2026-001, then ls, cat, grep', '5. case close (files the report in CloudShare), report IR-2026-001 to print', ''].join('\n');
  /* node of a path: {dir:[{n,dir,size,t}]} or {text,t} ; null = not there */
  function node(p) {
    if (!p) return Promise.resolve(null);
    if (!p.length) return Promise.resolve({ dir: [{ n: 'forensic', dir: true }] });
    if (p[0] !== 'forensic' || p.length > 4) return Promise.resolve(null);
    if (p.length === 1) return Promise.resolve({ dir: [{ n: 'README.txt', size: README.length }, { n: 'cases', dir: true }] });
    if (p.length === 2 && p[1] === 'README.txt') return Promise.resolve({ text: README });
    if (p[1] !== 'cases') return Promise.resolve(null);
    p = p.slice(1);                                          /* below: cases / CASE / file */
    return getCases().then(function (cs) {
      if (p.length === 1) return { dir: cs.map(function (c) { return { n: c.case_no, dir: true, t: c.closed_at || c.opened_at }; }).sort(function (a, b) { return a.n < b.n ? -1 : 1; }) };
      if (!cs.some(function (c) { return c.case_no === p[1]; })) return null;
      return getFiles(p[1]).then(function (g) {
        if (p.length === 2) return { dir: Object.keys(g.f).sort().map(function (n) { return { n: n, size: new TextEncoder().encode(g.f[n]).length, t: g.t }; }) };
        return Object.prototype.hasOwnProperty.call(g.f, p[2]) ? { text: g.f[p[2]], t: g.t } : null;
      });
    });
  }
  function globRe(g) { return new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$'); }
  function expand(a) {                                      /* *.csv in the last part of a path */
    var i = a.lastIndexOf('/'), base = a.slice(i + 1); if (!/[*?]/.test(base)) return Promise.resolve([a]);
    return node(path(i < 0 ? '.' : a.slice(0, i) || '/')).then(function (d) {
      var m = d && d.dir ? d.dir.filter(function (x) { return globRe(base).test(x.n); }).map(function (x) { return a.slice(0, i + 1) + x.n; }) : []; return m.length ? m : [a];
    });
  }
  function split(l) {                                       /* "a | b" -> [[{v,q}..],[..]] */
    var out = [[]], cur = null, q = null, was = false;
    function end() { if (cur != null) out[out.length - 1].push({ v: cur, q: was }); cur = null; was = false; }
    for (var i = 0; i < l.length; i++) {
      var ch = l[i];
      if (q) { if (ch === q) q = null; else cur += ch; continue; }
      if (ch === '"' || ch === "'") { q = ch; was = true; if (cur == null) cur = ''; continue; }
      if (/\s/.test(ch)) { end(); continue; }
      if (ch === '|') { end(); if (l[i + 1] === '|') throw new Error('|| is not supported.'); out.push([]); continue; }
      if (ch === '>') throw new Error('Read-only file system: cannot write files. Use export to download.');
      if (/[;&<`]/.test(ch) || (ch === '$' && l[i + 1] === '(')) throw new Error('"' + ch + '" is not supported here. One command per line, | is fine.');
      cur = (cur == null ? '' : cur) + ch;
    }
    if (q) throw new Error('A quote is not closed.'); end();
    if (out.some(function (x) { return !x.length; })) throw new Error('syntax error near "|"');
    return out;
  }
  function lines(t) { if (!t) return []; var a = t.split('\n'); if (a[a.length - 1] === '') a.pop(); return a; }
  function text(a) { return a.length ? a.join('\n') + '\n' : ''; }
  /* options: flags = letters without a value, vals = letters with a value */
  function opt(cmd, a, flags, vals) {
    var o = {}, r = [], end = false;
    for (var i = 0; i < a.length; i++) {
      var v = a[i].v;
      if (end || a[i].q || v[0] !== '-' || v === '-') { r.push(a[i]); continue; }
      if (v === '--') { end = true; continue; }
      if (/^-\d+$/.test(v) && vals.indexOf('n') >= 0) { o.n = v.slice(1); continue; }
      if (/^--/.test(v)) throw new Error(cmd + ': unrecognized option ' + v + '. Type man ' + cmd + '.');
      for (var k = 1; k < v.length; k++) {
        if (flags.indexOf(v[k]) >= 0) o[v[k]] = true;
        else if (vals.indexOf(v[k]) >= 0) { var x = v.slice(k + 1) || (a[i + 1] && a[++i].v); if (x == null || x === '') throw new Error(cmd + ': option -' + v[k] + ' needs a value.'); o[v[k]] = x; break; }
        else throw new Error(cmd + ': invalid option -' + v[k] + '. Type man ' + cmd + '.');
      }
    }
    return { o: o, a: r };
  }
  function num(cmd, v, d) { if (v == null) return d; if (!/^\d{1,6}$/.test(v)) throw new Error(cmd + ': invalid number ' + v); return +v; }
  function read(cmd, args, input) {                         /* -> [{n,t}] files, or the piped text */
    if (!args.length) { if (input == null) throw new Error(cmd + ': which file? Type ls to see the files.'); return Promise.resolve([{ n: '-', t: input }]); }
    return Promise.all(args.map(function (x) { return x.q ? [x.v] : expand(x.v); })).then(function (l) {
      return Promise.all([].concat.apply([], l).map(function (n) {
        if (n === '-') return { n: '-', t: input || '' };
        return node(path(n)).then(function (d) { if (!d) throw new Error(cmd + ': ' + n + ': No such file or directory' + (st.kase && /^(case\.txt|(webmail|mail|logon|network|usb|files|timeline|results)\.csv)$/.test(n) ? '. Go to the case first: cd ~/forensic/cases/' + st.kase.case_no : '')); if (d.dir) throw new Error(cmd + ': ' + n + ': Is a directory'); return { n: n, t: d.text }; });
      }));
    });
  }
  var MAN = {
    ls: 'ls [-l] [-a] [PATH]   list a folder', cd: 'cd [PATH]   go to a folder; cd alone goes to ~, cd .. goes up', pwd: 'pwd   show the current folder', tree: 'tree [PATH]   folders and files as a tree',
    find: 'find [PATH] [-name "*.csv"]   list files below a folder', cat: 'cat [-n] FILE...   show files', less: 'less FILE   same as cat here; scroll with the mouse', more: 'more FILE   same as cat here',
    head: 'head [-n 10] FILE   first lines', tail: 'tail [-n 10] FILE   last lines', grep: 'grep [-i -v -n -c -w -F] PATTERN [FILE...]   lines that match (JavaScript regular expression; -F = plain text)',
    sort: 'sort [-r] [-n] [-u] [-t ,] [-k 2] [FILE]   sort lines; -t separator, -k column', uniq: 'uniq [-c] [-d] [FILE]   join equal lines next to each other; -c counts', wc: 'wc [-l] [-w] [-c] [FILE...]   lines, words, bytes',
    cut: 'cut -d , -f 1,3-4 [FILE]   columns', sha256sum: 'sha256sum [FILE...]   SHA-256 of the file as shown here', echo: 'echo TEXT', whoami: 'whoami', hostname: 'hostname', uname: 'uname [-a]', date: 'date   Malaysia time', man: 'man NAME   help of one command'
  };
  function lsLine(x) { return (x.dir ? 'dr-xr-xr-x' : '-r--r--r--') + ' superadmin ' + ('       ' + (x.dir ? '-' : x.size)).slice(-8) + '  ' + (x.t ? stamp(x.t).slice(0, 16) : '                ') + '  '; }
  /* each returns text; `last` = output goes to the screen (then ls may colour) */
  var RUN = {
    pwd: function () { return '/home/superadmin' + (st.dir.length ? '/' + st.dir.join('/') : '') + '\n'; },
    cd: function (a) { if (a.length > 1) throw new Error('cd: too many arguments'); var v = a.length ? a[0].v : '~', p = path(v); return node(p).then(function (d) { if (!d) throw new Error('cd: ' + v + ': No such file or directory'); if (!d.dir) throw new Error('cd: ' + v + ': Not a directory'); st.dir = p; head(); return ''; }); },
    ls: function (a, _i, last) {
      var z = opt('ls', a, 'lah1tr', ''), l = z.o.l, list = z.a.length ? z.a : [{ v: '.' }];
      return Promise.all(list.map(function (x) { return x.q ? [x.v] : expand(x.v); })).then(function (e) { list = [].concat.apply([], e); return Promise.all(list.map(function (n) { return node(path(n)); })); }).then(function (ds) {
        var html = [], plain = [];
        ds.forEach(function (d, i) {
          if (!d) throw new Error("ls: cannot access '" + list[i] + "': No such file or directory");
          var it = d.dir || [{ n: list[i], size: new TextEncoder().encode(d.text).length, t: d.t }];
          if (ds.length > 1 && d.dir) { html.push(esc(list[i]) + ':'); plain.push(list[i] + ':'); }
          var nm = function (x) { return x.dir ? s('u', x.n) : esc(x.n); };
          if (l) it.forEach(function (x) { html.push(esc(lsLine(x)) + nm(x)); plain.push(lsLine(x) + x.n); });
          else { if (it.length) html.push(it.map(nm).join('  ')); it.forEach(function (x) { plain.push(x.n); }); }
        });
        return last ? { html: html.join('\n') } : text(plain);
      });
    },
    tree: function (a, _i, last) {
      var v = a.length ? a[0].v : '.', p0 = path(v), h = [last ? s('u', v) : v];
      function walk(p, pre) { return node(p).then(function (d) { if (!d || !d.dir) return; return d.dir.reduce(function (q, x, i) { return q.then(function () { var end = i === d.dir.length - 1; h.push((last ? esc(pre) : pre) + (end ? '└── ' : '├── ') + (last ? (x.dir ? s('u', x.n) : esc(x.n)) : x.n)); return x.dir ? walk(p.concat(x.n), pre + (end ? '    ' : '│   ')) : null; }); }, Promise.resolve()); }); }
      return node(p0).then(function (d) { if (!d) throw new Error('tree: ' + v + ': No such file or directory'); return walk(p0, ''); }).then(function () { return last ? { html: h.join('\n') } : text(h); });
    },
    find: function (a) {
      var v = '.', re = null, i = 0; if (a.length && a[0].v[0] !== '-') { v = a[0].v; i = 1; }
      for (; i < a.length; i++) { if (a[i].v === '-name' && a[i + 1]) re = globRe(a[++i].v); else throw new Error('find: only -name "PATTERN" is supported.'); }
      var out = [];
      function walk(p, n) { var b = n.split('/').pop(); if (!re || re.test(b)) out.push(n); return node(p).then(function (d) { return d && d.dir ? d.dir.reduce(function (q, x) { return q.then(function () { return walk(p.concat(x.n), n.replace(/\/$/, '') + '/' + x.n); }); }, Promise.resolve()) : null; }); }
      return node(path(v)).then(function (d) { if (!d) throw new Error("find: '" + v + "': No such file or directory"); return walk(path(v), v); }).then(function () { return text(out); });
    },
    cat: function (a, i) { var z = opt('cat', a, 'n', ''); return read('cat', z.a, i).then(function (f) { var t = f.map(function (x) { return x.t; }).join(''); return z.o.n ? text(lines(t).map(function (x, k) { return ('     ' + (k + 1)).slice(-6) + '  ' + x; })) : t; }); },
    head: function (a, i) { var z = opt('head', a, '', 'n'), n = num('head', z.o.n, 10); return read('head', z.a, i).then(function (f) { return f.map(function (x) { return (f.length > 1 ? '==> ' + x.n + ' <==\n' : '') + text(lines(x.t).slice(0, n)); }).join(f.length > 1 ? '\n' : ''); }); },
    tail: function (a, i) { var z = opt('tail', a, '', 'n'), n = num('tail', z.o.n, 10); return read('tail', z.a, i).then(function (f) { return f.map(function (x) { return (f.length > 1 ? '==> ' + x.n + ' <==\n' : '') + text(n ? lines(x.t).slice(-n) : []); }).join(f.length > 1 ? '\n' : ''); }); },
    grep: function (a, i) {
      var z = opt('grep', a, 'ivncwFE', 'e'), pat = z.o.e; if (pat == null) { if (!z.a.length) throw new Error('grep: a pattern is needed. Type man grep.'); pat = z.a.shift().v; }
      if (pat.length > 200) throw new Error('grep: pattern too long');
      if (z.o.F) pat = pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); if (z.o.w) pat = '\\b(?:' + pat + ')\\b';
      var re; try { re = new RegExp(pat, z.o.i ? 'i' : ''); } catch (e) { throw new Error('grep: invalid pattern'); }
      return read('grep', z.a, i).then(function (f) {
        return f.map(function (x) {
          var pre = f.length > 1 ? x.n + ':' : '', m = []; lines(x.t).forEach(function (l, k) { if (re.test(l) !== !!z.o.v) m.push(pre + (z.o.n ? k + 1 + ':' : '') + l); });
          return z.o.c ? pre + m.length + '\n' : text(m);
        }).join('');
      });
    },
    sort: function (a, i) {
      var z = opt('sort', a, 'rnu', 'tk'), k = z.o.k != null ? num('sort', String(z.o.k).split(',')[0], 1) - 1 : null;
      return read('sort', z.a, i).then(function (f) {
        var l = lines(f.map(function (x) { return x.t; }).join('')), key = function (x) { return k == null ? x : (z.o.t ? x.split(z.o.t) : x.trim().split(/\s+/)).slice(k).join(z.o.t || ' '); };
        l = l.map(function (x, n) { return { x: x, k: key(x), n: n }; }).sort(function (p, q) { var c = z.o.n ? (parseFloat(p.k) || 0) - (parseFloat(q.k) || 0) : p.k < q.k ? -1 : p.k > q.k ? 1 : 0; c = c || (p.x < q.x ? -1 : p.x > q.x ? 1 : 0); return (z.o.r ? -c : c) || p.n - q.n; }).map(function (x) { return x.x; });
        return text(z.o.u ? l.filter(function (x, n) { return l.indexOf(x) === n; }) : l);
      });
    },
    uniq: function (a, i) { var z = opt('uniq', a, 'cd', ''); return read('uniq', z.a, i).then(function (f) { var o = []; lines(f.map(function (x) { return x.t; }).join('')).forEach(function (x) { var p = o[o.length - 1]; if (p && p.x === x) p.c++; else o.push({ x: x, c: 1 }); }); return text(o.filter(function (x) { return !z.o.d || x.c > 1; }).map(function (x) { return z.o.c ? ('      ' + x.c).slice(-7) + ' ' + x.x : x.x; })); }); },
    wc: function (a, i) {
      var z = opt('wc', a, 'lwc', ''), all = !z.o.l && !z.o.w && !z.o.c;
      return read('wc', z.a, i).then(function (f) {
        var tot = [0, 0, 0], out = f.map(function (x) { var c = [(x.t.match(/\n/g) || []).length, (x.t.match(/\S+/g) || []).length, new TextEncoder().encode(x.t).length]; c.forEach(function (v, n) { tot[n] += v; }); return [c, x.n]; });
        if (out.length > 1) out.push([tot, 'total']);
        return text(out.map(function (o) { var v = o[0].filter(function (_, n) { return all || z.o['lwc'[n]]; }); return (v.length > 1 || out.length > 1 ? v.map(function (q) { return ('       ' + q).slice(-7); }).join('') : String(v[0])) + (o[1] === '-' ? '' : ' ' + o[1]); }));
      });
    },
    cut: function (a, i) {
      var z = opt('cut', a, '', 'df'), d = z.o.d || '\t'; if (!z.o.f) throw new Error('cut: -f is needed, for example cut -d , -f 1,3'); if (d.length !== 1) throw new Error('cut: the delimiter must be one character');
      var r = String(z.o.f).split(',').map(function (x) { var m = /^(\d*)(-?)(\d*)$/.exec(x); if (!m || (!m[1] && !m[3])) throw new Error('cut: invalid field list'); return m[2] ? [+(m[1] || 1), +(m[3] || 1e9)] : [+m[1], +m[1]]; });
      return read('cut', z.a, i).then(function (f) { return text(lines(f.map(function (x) { return x.t; }).join('')).map(function (l) { return l.indexOf(d) < 0 ? l : l.split(d).filter(function (_, n) { return r.some(function (q) { return n + 1 >= q[0] && n + 1 <= q[1]; }); }).join(d); })); });
    },
    sha256sum: function (a, i) { return read('sha256sum', opt('sha256sum', a, '', '').a, i).then(function (f) { return Promise.all(f.map(function (x) { return crypto.subtle.digest('SHA-256', new TextEncoder().encode(x.t)).then(function (h) { return Array.from(new Uint8Array(h)).map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join('') + '  ' + x.n; }); })); }).then(text); },
    echo: function (a) { return a.map(function (x) { return x.v; }).join(' ') + '\n'; },
    whoami: function () { return 'superadmin\n'; }, hostname: function () { return 'rasumi\n'; },
    uname: function (a) { return (a.length ? 'Rasumi Forensics, read-only shell (not a Linux system)' : 'Rasumi') + '\n'; },
    date: function () { var m = my(Date.now() / 1000); return m.d + ' ' + m.t + ' +08 (MYT)\n'; },
    man: function (a) { var k = a.length ? a[0].v.toLowerCase() : ''; if (!k) throw new Error('What manual page do you want? For example: man grep'); if (!MAN[k]) throw new Error('No manual entry for ' + k + '. Type help.'); return MAN[k] + '\n'; }
  };
  RUN.less = RUN.more = RUN.cat;
  function linux(l) {
    var seg = split(l);
    seg.forEach(function (g) {
      var c = g[0].v.toLowerCase();
      if (RO.indexOf(c) >= 0) throw new Error(c + ': Read-only file system. Evidence cannot be changed or removed.');
      if (LINUX.indexOf(c) < 0) throw new Error(WORDS.indexOf(c) >= 0 ? c + ' cannot be used with |. Use the files, for example: cat timeline.csv | grep TEXT' : 'Command not found: ' + c + '. Type help.');
      if (c === 'cd' && seg.length > 1) throw new Error('cd cannot be used with |.');
    });
    return seg.reduce(function (p, g, i) { return p.then(function (inp) { return RUN[g[0].v.toLowerCase()](g.slice(1), inp, i === seg.length - 1); }); }, Promise.resolve(null)).then(function (r) {
      if (r && r.html != null) { if (r.html) put(r.html); return; }
      var a = lines(r || ''); if (a.length) put(esc(a.slice(0, 2000).join('\n'))); if (a.length > 2000) warn('Showing 2000 of ' + a.length + ' lines. Use head, grep or export.');
    });
  }

  /* ───────── lock ───────── */
  function touch() { clearTimeout(st.idle); if (st.open) st.idle = setTimeout(function () { if (st.busy) touch(); else lock('Locked after 15 idle minutes.'); }, 15 * 60000); }
  function lock(msg) {
    clearTimeout(st.idle); var was = st.open; st.open = false; st.cache = {}; st.q = [];
    var c = sb(); if (was && c) Promise.resolve(c.rpc('fx_lock')).then(function () { }, function () { });
    if (window.RS_ROUTE === ROUTE) gate(msg);
  }
  /* 2FA code -> server accepts a new password only within 5 minutes of it */
  function totp(code) {
    var m = sb().auth.mfa;
    return m.listFactors().then(function (r) { if (r.error) throw new Error(r.error.message); var f = (r.data.totp || [])[0]; if (!f) throw new Error('No authenticator app is linked to this account.'); return m.challengeAndVerify({ factorId: f.id, code: code }); }).then(function (r) { if (r.error) throw new Error('The 2FA code is not correct.'); });
  }
  function gate(msg) {
    var box = $('fx-lock'), t = $('fx-t'); if (!box || !t) return;
    t.style.display = 'none'; box.style.display = ''; var sd = $('fx-side'); if (sd) sd.style.visibility = 'hidden'; $('fx-badge').style.display = 'none'; $('fx-exp').style.display = 'none'; $('fx-title').textContent = 'superadmin@rasumi: locked';
    var log = '', step = null, first = '', buf = '';
    function draw(label, hide, note, bad) {
      box.innerHTML = '<pre>' + s('d', 'Rasumi Linux') + '\n\n' + log + (note ? s(bad ? 'r' : 'd', note) + '\n' : '') + '</pre><div class="fx-line"><span>' + esc(label) + '</span><input class="fx-in" id="fx-pin" type="text" name="fx-line" autocomplete="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore aria-label="' + esc(label) + '"></div>';
      var i = $('fx-pin'); i.focus({ preventScroll: true }); buf = '';
      /* hidden entry: the field itself only ever holds dots, so the browser sees no password to fill in or save */
      if (hide) i.addEventListener('beforeinput', function (e) {
        e.preventDefault(); var ty = e.inputType, all = i.selectionStart !== i.selectionEnd;
        if (/^delete/.test(ty)) buf = all || /Word|Line|Cut/.test(ty) ? '' : buf.slice(0, -1);
        else { var d = e.data != null ? e.data : e.dataTransfer ? e.dataTransfer.getData('text') : ''; buf = (all ? '' : buf) + d.replace(/[\r\n]/g, ''); }
        i.value = '\u2022'.repeat(buf.length);
      });
      unfill();
      i.onkeydown = function (e) { if (e.key !== 'Enter') return; e.preventDefault(); var v = hide ? buf : i.value; buf = ''; i.value = ''; i.disabled = true; var f = step; Promise.resolve().then(function () { return f(v); }).catch(function (x) { step = f; draw(label, hide, x.message, true); }); };
      box.onmouseup = function () { if (!String(window.getSelection())) i.focus({ preventScroll: true }); };
    }
    function call(fn, a) { return Promise.resolve(sb().rpc(fn, a || {})).then(function (r) { if (r.error) throw new Error(r.error.message); return r.data; }); }
    function mins(w) { return 'Too many wrong passwords. Try again in ' + Math.max(1, Math.ceil(w / 60)) + ' min.'; }
    function askPw(note, bad) {
      step = function (v) {
        if (v === 'reset') return setNew('Enter a 2FA code to choose a new password.');
        return call('fx_unlock', { p_password: v }).then(function (r) {
          if (r.ok) return opened();
          askPw(r.reason === 'wait' ? mins(r.wait) : 'Sorry, try again. ' + r.left + ' left.', true);
        });
      };
      draw('[superadmin] password: ', true, note || 'Type the terminal password. Forgot it? Type reset.', bad);
    }
    function setNew(note, bad) {
      step = function (v) { v = v.replace(/\s/g, ''); if (!/^\d{6}$/.test(v)) throw new Error('The 2FA code has 6 digits.'); return totp(v).then(function () { pw1(); }); };
      draw('2FA code: ', false, note, bad);
    }
    function pw1(note) { step = function (v) { if (v.length < 10) throw new Error('At least 10 characters.'); if (v === 'reset') throw new Error('Choose another password.'); first = v; pw2(); }; draw('New password: ', true, note || 'At least 10 characters. Do not use your sign-in password.', !!note); }
    function pw2() { step = function (v) { if (v !== first) { first = ''; pw1('The passwords are not the same.'); return; } first = ''; return call('fx_password_set', { p_new: v }).then(function () { return call('fx_unlock', { p_password: v }); }).then(function (r) { if (r.ok) return opened(); askPw(); }); }; draw('Repeat the password: ', true); }
    if (gate.reset) { gate.reset = false; setNew('Change the terminal password: enter a 2FA code first.'); return; }
    step = function () { }; box.innerHTML = '<pre>' + s('d', 'Rasumi Linux\n\nChecking...') + '</pre>';
    (function go(n) {
      if (window.RS_ROUTE !== ROUTE) return;
      if (!sb()) { if (n < 40) setTimeout(function () { go(n + 1); }, 250); return; }
      call('fx_lock_state').then(function (d) { if (st.open) return; if (!d.set) setNew('First use: choose a terminal password. Enter a 2FA code from your phone.'); else if (d.wait > 0) askPw(mins(d.wait), true); else askPw(msg); },
        function (e) { box.innerHTML = '<pre>' + s('r', 'The lock could not be checked, so the terminal stays closed.') + '\n' + esc(e.message) + '</pre>'; });
    })(0);
  }
  /* Chrome may put the saved sign-in e-mail in the device search box; take it out again */
  function unfill() {
    [0, 300, 1200].forEach(function (ms) { setTimeout(function () {
      document.querySelectorAll('#rasumi-container input[placeholder*="Search devices"]').forEach(function (x) { x.setAttribute('autocomplete', 'off'); if (x !== document.activeElement && /@/.test(x.value)) { x.value = ''; x.dispatchEvent(new Event('input', { bubbles: true })); } });
    }, ms); });
  }
  function opened() {
    unfill();
    st.open = true; var box = $('fx-lock'); if (box) { box.innerHTML = ''; box.style.display = 'none'; }
    if ($('fx-t')) { $('fx-t').style.display = ''; $('fx-side').style.visibility = ''; $('fx-badge').style.display = ''; }
    touch(); head(); line();
    return load().then(function () { head(); line(); }).catch(function (e) { bad('Could not load: ' + e.message); });
  }

  function csvAll(no, rows) {
    var out = [['case', 'time_myt', 'device', 'source', 'event', 'account', 'detail', 'result_sha256']];
    flat(rows).forEach(function (x) { var m = my(x.t); out.push([no, m.d + ' ' + m.t, x.host, x.tool, x.event, x.who, x.detail, x.sha]); });
    rows.forEach(function (x) { var m = my(Date.parse(x.received_at) / 1000); out.push([no, m.d + ' ' + m.t, x.host, x.tool, 'Result received: ' + lb(x.result)[1], x.result.windows_user || '', 'window ' + my(Date.parse(x.from) / 1000).d + ' ' + hms(Date.parse(x.from) / 1000) + ' to ' + hms(Date.parse(x.to) / 1000), x.sha256]); });
    return '\ufeff' + out.map(function (r) { return r.map(csvq).join(','); }).join('\r\n') + '\r\n';
  }
  function exportCsv() {
    return Promise.resolve(results()).then(function (rows) {
      if (!rows.length) { info('No results in this case yet.'); return; }
      var bytes = new TextEncoder().encode(csvAll(st.kase.case_no, rows)), name = st.kase.case_no + '_results.csv';
      return crypto.subtle.digest('SHA-256', bytes).then(function (h) {
        var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: 'text/csv' })); a.download = name; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
        ok(name + ' downloaded'); put('    SHA-256 ' + Array.from(new Uint8Array(h)).map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''));
      });
    });
  }

  function waitingCmd() {
    if (!st.kase) throw new Error('No case is open.');
    return rpc('fx_waiting').then(function (rows) {
      if (!rows.length) { info('Nothing is waiting.'); return; }
      put('    ' + s('w', pad('DEVICE', 20) + pad('CHECK', 10) + pad('WINDOW', 32) + 'WAITS UNTIL'));
      rows.forEach(function (x) { put('    ' + esc(pad(x.host, 20) + pad(x.tool, 10) + pad(stamp(x.from).slice(0, 16) + ' to ' + stamp(x.to).slice(11, 16), 32) + stamp(x.until).slice(0, 16))); });
    });
  }
  function cancelCmd() { return rpc('fx_cancel').then(function (v) { if (v.length) ok('Cancelled: ' + v.join(', ')); else info('Nothing is waiting.'); }); }

  /* ───────── report: a printed page built here from the saved results; nothing is sent anywhere ───────── */
  var RCSS = '#fx-report{display:none}@media print{@page{size:A4;margin:14mm 13mm}html,body{background:#fff!important;color-scheme:light!important;border:0!important;display:block!important;min-height:0!important;height:auto!important;overflow:visible!important;margin:0!important;padding:0!important}html::before,html::after,body::before,body::after,body>*:not(#fx-report){display:none!important}' +
    '#fx-report{display:block!important;color:#111;font:10.5pt/1.4 "Segoe UI",Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}#fx-report *{box-sizing:border-box;color:#111}' +
    '#fx-report h1{font-size:17pt;margin:0 0 2pt}#fx-report h2{font-size:12pt;margin:15pt 0 5pt;border-bottom:1.2pt solid #111;padding-bottom:2pt;break-after:avoid}#fx-report .m{color:#555;font-size:9pt}' +
    '#fx-report table{border-collapse:collapse;width:100%;font-size:9pt}#fx-report th,#fx-report td{border:.6pt solid #999;padding:3pt 5pt;text-align:left;vertical-align:top;overflow-wrap:anywhere}#fx-report th{background:#e9e9ee;white-space:nowrap}#fx-report thead{display:table-header-group}#fx-report tr{break-inside:avoid}' +
    '#fx-report .kv th{width:32mm}#fx-report code{font:6.8pt Consolas,monospace}#fx-report ul{margin:0;padding-left:14pt}#fx-report .nw{white-space:nowrap}#fx-report .sg{display:flex;gap:14mm;margin-top:18mm;break-inside:avoid}#fx-report .sg div{flex:1;border-top:.8pt solid #111;padding-top:3pt;font-size:9pt}}';
  /* the report as plain blocks: printed here (html) and filed in CloudShare as a PDF (edge function fx-archive draws the same blocks) */
  function reportDoc(no) {
    return Promise.all([rpc('fx_case_list'), rpc('fx_case_files', { p_no: no }), rpc('fx_case_runs', { p_no: no })]).then(function (z) {
      var c = z[0].filter(function (x) { return x.case_no === no; })[0], rows = z[1] || [], runs = z[2] || []; if (!c) throw new Error('Case not found: ' + no);
      var ev = flat(rows), pcs = [].concat.apply([], runs.map(function (r) { return r.pcs.map(function (p) { return Object.assign({ tool: r.tool }, p); }); }));
      var ans = pcs.filter(function (p) { return p.answered; }), good = ans.filter(function (p) { return p.sha_ok; }), none = pcs.filter(function (p) { return !p.answered; });
      function win(r) { var x = stamp(r.from), y = stamp(r.to); return x.slice(0, 16) + ' to ' + (y.slice(0, 10) === x.slice(0, 10) ? y.slice(11, 16) : y.slice(0, 16)); }
      function nm(t) { return TK[t] ? TK[t][0] : t; }
      var used = Object.keys(TK).filter(function (t) { return runs.some(function (r) { return r.tool === t; }) && TK[t][1]; }), b = [];
      function add(t, x) { b.push(Object.assign({ t: t }, x)); }
      add('h1', { x: 'Forensic check report' }); add('m', { x: 'Rasumi IT Security. Confidential: for the people handling this case only.' });
      add('h2', { x: 'Case' });
      add('kv', { rows: [['Case number', no], ['Approval reference', c.ref], ['Witness', c.witness], ['Opened', stamp(c.opened_at) + ' by ' + c.opened_by], ['Closed', c.closed_at ? stamp(c.closed_at) + ' by ' + c.closed_by : 'Still open'], ['Report made', when(Date.now() / 1000)]] });
      add('m', { x: 'All times are Malaysia time (UTC+8).' });
      add('h2', { x: 'Checks' });
      add('tb', { h: ['Run at', 'Check', 'Time window', 'Run by', 'PCs answered'], w: [19, 23, 24, 22, 12], rows: runs.map(function (r) { return [{ x: stamp(r.run_at), nw: 1 }, nm(r.tool), win(r), r.run_by, r.pcs.filter(function (p) { return p.answered; }).length + ' of ' + r.pcs.length]; }) });
      add('h2', { x: 'Results by PC' });
      if (rows.length) add('tb', { h: ['PC', 'Check', 'Result', 'Details'], w: [20, 20, 14, 46], rows: rows.map(function (x) {
        var n = x.tool === 'webmail' ? (x.result.visits || []).length : evs(x).length, d = [n + ' event' + (n === 1 ? '' : 's') + ' in the window'].concat(extra(x), x.result.truncated ? ['only the first 300 entries are kept'] : [], x.result.errors || []);
        var q = x.result.sources || {}; Object.keys(q).forEach(function (k) { if (!/^(read$|no events$|error)/.test(q[k])) d.push(k + ' log: ' + q[k]); });
        return [{ x: x.host, nw: 1, m: 'Windows account ' + (x.result.windows_user || '-') }, { x: nm(x.tool), m: win(x) }, { x: lb(x.result)[1], nw: 1 }, { ul: d }];
      }) }); else add('p', { x: 'No PC has answered yet.' });
      add('h2', { x: 'Timeline' });
      if (ev.length) { add('tb', { h: ['Time', 'PC', 'Event', 'Detail'], w: [19, 17, 20, 44], rows: ev.slice(0, 1000).map(function (x) { return [{ x: when(x.t), nw: 1 }, { x: x.host, nw: 1 }, { x: x.event, nw: x.event.length < 24 ? 1 : 0 }, [x.who, x.detail].filter(Boolean).join(', ')]; }) }); if (ev.length > 1000) add('m', { x: 'First 1000 of ' + ev.length + ' events. The CSV file has all of them.' }); }
      else add('p', { x: 'No events in the time windows that were checked.' });
      if (none.length) { add('h2', { x: 'PCs without a result' }); add('tb', { h: ['PC', 'Check', 'Reason'], w: [26, 34, 40], rows: none.map(function (p) { return [p.host, nm(p.tool), /Unknown command|unknown tool/i.test(p.message || '') ? 'App update needed' : p.message || (p.status === 'PENDING' ? 'Offline, no answer' : 'No answer')]; }) }); }
      add('h2', { x: 'Limits of this check' });
      add('ul', { items: ['Results identify a PC and its Windows account, not the person using it.', 'The checks are read only. Every PC that answered showed the notice "Security check in progress" before anything was read.'].concat(used.map(function (t) { return TK[t][0] + ': ' + TK[t][1]; })) });
      add('h2', { x: 'Integrity' });
      add('p', { x: good.length + ' of ' + ans.length + ' stored results still match the SHA-256 recorded when they were received.', b: good.length < ans.length ? 'Some results do not match. Do not rely on them until this is explained.' : '' });
      if (rows.length) add('tb', { h: ['Received', 'PC', 'Check', 'SHA-256'], w: [19, 17, 10, 54], rows: rows.map(function (x) { return [{ x: stamp(x.received_at), nw: 1 }, { x: x.host, nw: 1 }, { x: x.tool, nw: 1 }, { x: x.sha256, code: 1 }]; }) });
      add('sg', { items: ['Prepared by, name, date', 'Witness, name, date', 'Reviewed by, name, date'] });
      return { c: c, rows: rows, runs: runs, blocks: b, bad: good.length < ans.length };
    });
  }
  function docHtml(b) {
    function cell(v) {
      if (typeof v !== 'object') return esc(v);
      if (v.ul) return '<ul>' + v.ul.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>';
      var x = v.code ? '<code>' + esc(v.x) + '</code>' : v.nw ? '<span class="nw">' + esc(v.x) + '</span>' : esc(v.x);
      return x + (v.m ? '<br><span class="m">' + esc(v.m) + '</span>' : '');
    }
    return b.map(function (k) {
      if (k.t === 'h1' || k.t === 'h2') return '<' + k.t + '>' + esc(k.x) + '</' + k.t + '>';
      if (k.t === 'm') return '<div class="m">' + esc(k.x) + '</div>';
      if (k.t === 'p') return '<p>' + esc(k.x) + (k.b ? ' <b>' + esc(k.b) + '</b>' : '') + '</p>';
      if (k.t === 'ul') return cell({ ul: k.items });
      if (k.t === 'kv') return '<table class="kv"><tbody>' + k.rows.map(function (x) { return '<tr><th>' + esc(x[0]) + '</th><td>' + esc(x[1]) + '</td></tr>'; }).join('') + '</tbody></table>';
      if (k.t === 'sg') return '<div class="sg">' + k.items.map(function (x) { return '<div>' + esc(x) + '</div>'; }).join('') + '</div>';
      return '<table><thead><tr>' + k.h.map(function (x) { return '<th>' + esc(x) + '</th>'; }).join('') + '</tr></thead><tbody>' + k.rows.map(function (r) { return '<tr>' + r.map(function (x) { return '<td>' + cell(x) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>';
    }).join('');
  }
  function caseNo(a, use) { var no = (a.w[1] || (st.kase && st.kase.case_no) || '').toUpperCase(); if (!no) throw new Error('No case is open. Use: ' + use + ' CASE-NUMBER'); return no; }
  function reportCmd(a) {
    var no = caseNo(a, 'report');
    return reportDoc(no).then(function (d) {
      if (!d.runs.length) { info('No checks in this case yet.'); return; }
      printReport(docHtml(d.blocks), 'Forensic report ' + no);
      ok('Report ready. In the print window choose a printer or Save as PDF.'); if (d.bad) bad('Some results do not match their SHA-256. See Integrity in the report.');
      if (!d.c.closed_at) info('The case is still open. Close it before the final report.');
    });
  }
  /* closed case -> CloudShare: INTELLIGENCE TECHNOLOGY / year / MONTH / dd.mm.yyyy / case (report PDF + results CSV) */
  function archive(no) {
    return reportDoc(no).then(function (d) {
      if (!d.c.closed_at) throw new Error('Close the case first: case close');
      if (!d.runs.length) { info('No checks in this case, so there is nothing to file.'); return; }
      return sb().functions.invoke('fx-archive', { body: { case_no: no, blocks: d.blocks, csv: csvAll(d.c.case_no, d.rows) } }).then(function (r) {
        var x = r.error && r.error.context;
        if (r.error) return (x && typeof x.json === 'function' ? x.json().then(function (j) { return j; }, function () { return null; }) : Promise.resolve(null)).then(function (j) { throw new Error((j && j.error) || r.error.message); });
        if (!r.data || !r.data.ok) throw new Error((r.data && r.data.error) || 'No answer');
        (r.data.already ? info : ok)((r.data.already ? 'Already in CloudShare: ' : 'Filed in CloudShare: ') + r.data.folder);
      });
    });
  }
  function archiveCmd(a) { return archive(caseNo(a, 'archive')); }
  function printReport(h, title) {
    var old = $('fx-report'); if (old) old.remove();
    if (!$('fx-rcss')) { var c = document.createElement('style'); c.id = 'fx-rcss'; c.textContent = RCSS; document.head.appendChild(c); }
    var d = document.createElement('div'); d.id = 'fx-report'; d.innerHTML = h; document.body.appendChild(d);
    var t = document.title; document.title = title;
    window.addEventListener('afterprint', function f() { window.removeEventListener('afterprint', f); document.title = t; d.remove(); });
    setTimeout(function () { window.print(); }, 60);
  }

  function confirmLine(q) { return new Promise(function (r) { st.ask = { q: q, done: r }; line(); }); }
  function exec(raw) {
    var l = raw.trim();
    if (st.ask) { var k = st.ask; st.ask = null; put(esc(k.q) + esc(l)); busy(true); k.done(/^y(es)?$/i.test(l)); return; }
    put(p1()); put(p2() + colour(l));
    if (!l) { line(); return; }
    st.hist = st.hist.filter(function (x) { return x !== l; }).concat(l).slice(-60); st.hi = st.hist.length;
    var a, c;
    busy(true);
    Promise.resolve().then(function () {
      c = l.split(/[\s|;&<>]+/)[0].toLowerCase();
      if (LINUX.indexOf(c) >= 0 || RO.indexOf(c) >= 0 || (/\|/.test(l) && split(l).length > 1)) return linux(l);
      a = parse(l); c = (a.w[0] || '').toLowerCase();
      var max = c === 'case' && /^open$/i.test(a.w[1] || '') ? 3 : c === 'case' || c === 'trace' || c === 'report' || c === 'archive' ? 2 : 1;
      if (WORDS.indexOf(c) >= 0 && a.w.length > max) throw new Error('Not understood: "' + a.w[max] + '". One command per line; use quotes for text with spaces.'); if (a.w[1] && c !== 'help') a.w[1] = a.w[1].toLowerCase();
      if (c === 'help') return help(); if (c === 'case') return caseCmd(a); if (c === 'pcs') return pcsCmd(); if (c === 'trace') return traceCmd(a);
      if (c === 'timeline') return timeline(); if (c === 'export') return exportCsv();
      if (c === 'report') return reportCmd(a); if (c === 'archive') return archiveCmd(a); if (c === 'waiting') return waitingCmd(); if (c === 'cancel') return cancelCmd();
      if (c === 'history') { st.hist.forEach(function (x, i) { put('  ' + s('d', pad(i + 1, 4)) + esc(x)); }); return; }
      if (c === 'clear') { clear(); return; }
      if (c === 'lock' || c === 'exit') { st.q = []; setTimeout(function () { lock('Locked.'); }, 0); return; }
      if (c === 'passwd') { st.q = []; gate.reset = true; st.open = false; setTimeout(gate, 0); return; }
      throw new Error('Command not found: ' + c + '. Type help.');
    }).catch(function (e) { bad(e && e.message || e); if (st.q.length) { warn('Stopped. ' + st.q.length + ' pasted command(s) were not run.'); st.q = []; } })
      .then(function () { if (c !== 'clear') put(''); busy(false); if (!st.open) return; if (st.q.length) exec(st.q.shift()); });
  }
  function clear() { st.log = ''; var o = $('fx-out'); if (o) o.innerHTML = ''; }
  function busy(b) { st.busy = b; line(); }
  function line() {
    var el = $('fx-prompt'); if (!el || !st.open) return;
    var i = $('fx-in'), hide = st.busy && !st.ask;
    el.style.display = hide ? 'none' : '';
    $('fx-p1').innerHTML = st.ask ? '' : p1(); $('fx-p2').innerHTML = st.ask ? s('y', st.ask.q) : p2();
    if (!hide) { i.focus({ preventScroll: true }); down(); }
  }
  function complete(i) {
    var v = i.value, w = /(\S*)$/.exec(v)[1], pool, pre;
    if (/--pc\s+\S*$/.test(v)) { pre = w.slice(0, w.lastIndexOf(',') + 1); w = w.slice(pre.length); pool = st.pcs.map(function (p) { return p.host; }).concat('all'); }
    else if (/^--/.test(w)) { pre = ''; pool = OPTS; }
    else if (LINUX.indexOf(v.split('|').pop().trim().split(/\s+/)[0]) >= 0 && /\s/.test(v.split('|').pop().replace(/^\s+/, ''))) {
      var sl = w.lastIndexOf('/') + 1, dp = w.slice(0, sl), bn = w.slice(sl); st.busy = true;
      node(path(dp ? dp.replace(/\/$/, '') || '/' : '.')).then(function (d) { st.busy = false; pick(i, v, bn, d && d.dir ? d.dir.map(function (x) { return x.n + (x.dir ? '/' : ''); }) : []); }, function () { st.busy = false; }); return;
    } else { pre = ''; w = v; pool = WORDS.concat(LINUX); }
    pick(i, v, w, pool);
  }
  function pick(i, v, w, pool) {
    var m = pool.filter(function (x) { return x.toLowerCase().indexOf(w.toLowerCase()) === 0; }); if (!m.length) return;
    m = m.filter(function (x, k) { return m.indexOf(x) === k; }); var c = m[0]; m.forEach(function (x) { while (x.toLowerCase().indexOf(c.toLowerCase()) !== 0) c = c.slice(0, -1); });
    if (c.length > w.length || m.length === 1) i.value = v.slice(0, v.length - w.length) + (m.length === 1 ? m[0] + (/\/$/.test(m[0]) ? '' : ' ') : c);
    else { put(p1()); put(p2() + esc(v)); put(m.map(function (x) { return s('b', x); }).join('   ')); }
  }
  function head() {
    var b = $('fx-badge'); if (b) { b.className = 'r-badge ' + (st.kase ? 'r-badge-ok' : 'r-badge-muted'); b.textContent = st.kase ? 'CASE OPEN · ' + st.kase.case_no : 'NO CASE OPEN'; }
    if (!st.open) return; var e = $('fx-exp'); if (e) e.style.display = st.kase ? '' : 'none';
    var t = $('fx-title'); if (t) t.textContent = 'superadmin@rasumi: ' + cwd();
    if (!st.busy) { var p = $('fx-p1'); if (p && !st.ask) p.innerHTML = p1(); }
  }
  function render() {
    var v = view(); if (!v) return;
    if (!$('fx-css')) { var c = document.createElement('style'); c.id = 'fx-css'; c.textContent = CSS; document.head.appendChild(c); }
    v.innerHTML = '<div class="r-panel" style="margin-bottom:0"><div class="r-panel-hdr"><h3><img src="assets/icons/admin/commands.webp" alt="" style="width:26px;height:26px;vertical-align:-7px;margin-right:8px">LINUX</h3>' +
      '<div class="r-filter-bar"><span id="fx-badge" class="r-badge r-badge-muted">NO CASE OPEN</span><button class="r-btn-sm" id="fx-exp" style="display:none"><img src="assets/icons/csv/export.webp" alt="" style="width:14px;height:14px;vertical-align:-3px;margin-right:5px">Export case</button></div></div>' +
      '<div class="fx-wrap"><div class="fx-win"><div class="fx-bar"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i><b id="fx-title"></b></div>' +
      '<div class="fx-t" id="fx-lock"></div><div class="fx-t" id="fx-t" style="display:none"><pre id="fx-out">' + st.log + '</pre><div id="fx-prompt"><div class="fx-line"><span id="fx-p1"></span></div><div class="fx-line"><span id="fx-p2"></span><input class="fx-in" id="fx-in" aria-label="Command" autocomplete="off" autocapitalize="off" spellcheck="false"></div></div></div></div>' +
      '<div class="fx-side" id="fx-side" style="visibility:hidden"><h4>Tools</h4>' + TOOLS.map(function (t, i) { return '<div class="fx-tool" data-fxt="' + i + '"><b>' + esc(t[0]) + '</b><span>' + esc(t[1]) + '</span></div>'; }).join('') + '</div></div></div>';
    var i = $('fx-in');
    i.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); var x = i.value; i.value = ''; exec(x); }
      else if (e.key === 'Tab') { e.preventDefault(); if (!st.ask) complete(i); }
      else if (e.key === 'ArrowUp' && !st.ask) { e.preventDefault(); if (st.hi > 0) i.value = st.hist[--st.hi]; }
      else if (e.key === 'ArrowDown' && !st.ask) { e.preventDefault(); st.hi = Math.min(st.hist.length, st.hi + 1); i.value = st.hist[st.hi] || ''; }
      else if (e.ctrlKey && e.key.toLowerCase() === 'l') { e.preventDefault(); clear(); line(); }
    });
    /* several pasted lines run one after the other; a y/N question always waits for the keyboard */
    i.addEventListener('paste', function (e) {
      var x = (e.clipboardData || window.clipboardData).getData('text'); if (!/[\r\n]/.test(x)) return;
      e.preventDefault(); if (st.ask) return;
      var l = (i.value + x).split(/\r\n|\r|\n/).map(function (y) { return y.trim(); }).filter(Boolean).slice(0, 50); i.value = '';
      if (!l.length) return;
      st.q = l.slice(1); exec(l[0]);
    });
    $('fx-t').addEventListener('mouseup', function () { if (!String(window.getSelection())) i.focus({ preventScroll: true }); });
    $('fx-exp').onclick = function () { if (!st.busy && !st.ask) exec('export'); };
    v.querySelectorAll('[data-fxt]').forEach(function (el) {
      el.onclick = function () {
        if (st.busy || st.ask) return; var d = my(Date.now() / 1000).d;
        i.value = TOOLS[+el.getAttribute('data-fxt')][2].replace('DATE', d).replace('YEAR', d.slice(0, 4)); i.focus();
        var q = i.value.indexOf('""'); if (q >= 0) i.setSelectionRange(q + 1, q + 1);
      };
    });
    head(); if (st.open) opened(); else gate();
  }
  document.addEventListener('keydown', function (e) {
    if (!e.ctrlKey || e.key.toLowerCase() !== 'c' || window.RS_ROUTE !== ROUTE || String(window.getSelection())) return;
    st.q = [];
    if (st.ask) { var k = st.ask; st.ask = null; put(esc(k.q) + '^C'); busy(true); k.done(false); } else if (st.busy) st.stop = true;
  });
  function open() {
    if (!st.log) put(s('d', 'Rasumi Linux shell. Read only. Type help, or cd forensic.') + '\n');
    render();
  }
  function hook() {
    if (typeof window.rNav !== 'function' || typeof window.rSupa !== 'function') return false;
    var orig = window.rNav;
    window.rNav = function (route) {
      if (route !== ROUTE) {                               /* leaving the tab locks it (a running trace finishes first) */
        var res = orig.apply(this, arguments);
        if (st.open) (function off() { if (window.RS_ROUTE === ROUTE && document.getElementById('fx-t')) return; if (st.busy && !st.ask) setTimeout(off, 1000); else { if (st.ask) { var k = st.ask; st.ask = null; k.done(false); } lock(); } })();
        return res;
      }
      orig.apply(this, arguments);
      window.RS_ROUTE = route;
      var l = document.getElementById('r-route-name'); if (l) l.textContent = 'Linux';
      open();
    };
    return true;
  }
  if (!hook()) { var n = 0, t = setInterval(function () { if (hook() || ++n > 200) clearInterval(t); }, 50); }
})();
