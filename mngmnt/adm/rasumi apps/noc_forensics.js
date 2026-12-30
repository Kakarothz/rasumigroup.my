/* noc_forensics.js: Security > Forensics (30/12/2026). Super Admin only.
   A terminal for incident checks. Commands: help, case, pcs, trace webmail, trace logon, timeline, export, history, clear.
   Read only and fixed tools: what is typed here is parsed, never run as a script. Each run is recorded (fx_run_begin),
   sent as one signed FORENSIC command per PC (send-command) and comes back as an append-only result (fx_poll).
   The PC shows "Security check in progress" before anything is read (src/forensics.py + main.py in Rasumi Apps).
   Database: sql/security/fx_forensics_v1.sql. */
(function () {
  'use strict';
  var ROUTE = 'r-sec-forensics';
  var TOOLS = [
    ['trace webmail', 'Company Webmail visits', 'trace webmail --date DATE --from 00:00 --to 23:59 --pc '],
    ['trace logon', 'Windows sign-in and sign-out', 'trace logon --date DATE --from 00:00 --to 23:59 --pc '],
    ['timeline', 'All results of the case, in time order', 'timeline'],
    ['export', 'Results as CSV, with SHA-256', 'export'],
    ['case open', 'Start a case', 'case open IR-YEAR-001 --ref "" --witness ""'],
    ['case close', 'End the case', 'case close'],
    ['pcs', 'PCs that can be checked', 'pcs'],
    ['help', 'All commands and options', 'help']
  ];
  var WORDS = ['help', 'case', 'case open', 'case close', 'case status', 'pcs', 'trace', 'trace webmail', 'trace logon', 'timeline', 'export', 'history', 'clear'];
  var OPTS = ['--date', '--from', '--to', '--pc', '--ref', '--witness'];
  var st = { log: '', kase: null, pcs: [], loaded: false, busy: false, hist: [], hi: 0, ask: null, stop: false, q: [] };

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
  function cwd() { return st.kase ? '~/cases/' + st.kase.case_no : '~'; }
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
    return Promise.resolve(c.rpc(fn, args || {})).then(function (r) { if (r.error) throw new Error(r.error.message); return r.data; });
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
    put(row('trace webmail', 'Company Webmail visits')); put(row('trace logon', 'Windows sign-in and sign-out'));
    put(s('w', 'OPTIONS'));
    put('    ' + s('o', pad('--date 2026-12-29', 24)) + 'Day (Malaysia time)'); put('    ' + s('o', pad('--from 14:30 --to 14:45', 24)) + 'Time window');
    put('    ' + s('o', pad('--pc NAME', 24)) + 'One PC, several with commas, or all');
    put(s('w', 'RESULTS'));
    put(row('timeline', 'All results of the case, in time order')); put(row('export', 'CSV file, with SHA-256'));
    put(s('w', 'OTHER')); put(row('pcs', 'PCs that can be checked')); put(row('history / clear', 'Past commands / clean the screen'));
  }
  function caseCmd(a) {
    var sub = a.w[1];
    if (sub === 'open') {
      return rpc('fx_case_open', { p_no: a.w[2] || '', p_ref: a.o.ref || '', p_witness: a.o.witness || '' }).then(function (c) { st.kase = c; head(); ok('Case ' + c.case_no + ' opened. Every command is recorded.'); });
    }
    if (sub === 'close') return rpc('fx_case_close').then(function (c) { st.kase = null; head(); ok('Case ' + c.case_no + ' closed.'); });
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
    OTHER_TIME: ['d', 'OTHER TIME', 2], NO_EVENT: ['d', 'NO EVENT', 3], NO_VISIT: ['d', 'NO VISIT', 3]
  };
  function lb(r) { return LB[r && r.code] || ['y', String((r && r.code) || '?'), 1]; }
  function isDone(x) { return x.result || /^(FAILED|ERROR|EXECUTED|COMPLETED)$/i.test(x.status || ''); }
  function traceCmd(a) {
    var tool = a.w[1];
    if (tool !== 'webmail' && tool !== 'logon') throw new Error('Use: trace webmail | trace logon');
    if (!st.kase) throw new Error('Open a case first: case open IR-2026-001 --ref "..." --witness "..."');
    if (!a.o.pc) throw new Error('--pc is required: a PC name, several with commas, or all. Type pcs for the list.');
    var f = epoch(a.o.date, a.o.from), t = epoch(a.o.date, a.o.to, true);
    if (t <= f) throw new Error('--to must be later than --from.');
    var all = /^all$/i.test(a.o.pc), list = all ? null : a.o.pc.split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    return load().then(function () {
      var n = all ? st.pcs.length : list.length;
      return n > 1 ? confirmLine('Run on ' + n + ' PCs? Staff see the notice "Security check in progress". [y/N] ') : true;
    }).then(function (yes) {
      if (!yes) { info('Cancelled. Nothing was sent.'); return; }
      return rpc('fx_run_begin', { p_tool: tool, p_from: new Date(f * 1000).toISOString(), p_to: new Date(t * 1000).toISOString(), p_pcs: list }).then(function (run) {
        var on = {}; st.pcs.forEach(function (p) { on[p.host] = p.online; });
        info((tool === 'webmail' ? 'Webmail visits, ' : 'Windows sign-in events, ') + a.o.date + ', ' + a.o.from + ' to ' + a.o.to + ' MYT');
        return send(run.targets.map(function (h) {
          return { type: 'FORENSIC', target_machine: h, payload: { run_id: run.run_id, 'case': run.case, tool: run.tool, from: run.from, to: run.to } };
        })).then(function () {
          var live = run.targets.filter(function (h) { return on[h]; }).length;
          info(run.targets.length + ' PC' + (run.targets.length > 1 ? 's' : '') + ' targeted, ' + live + ' online. Ctrl+C stops waiting.');
          return follow(run, on, tool);
        });
      });
    });
  }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function follow(run, on, tool) {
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
    return tick().then(function () { bar.remove(); show(last, tool); }, function (e) { bar.remove(); throw e; });
  }
  function show(rows, tool) {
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
      } else {
        put('    ' + s('w', pad('TIME', 11) + pad('DEVICE', 20) + pad('EVENT', 18) + 'ACCOUNT'));
        done.forEach(function (x) {
          (x.result.events || []).forEach(function (e) { put('    ' + esc(pad(hms(e.t), 11) + pad(x.host, 20) + pad(e.event, 18) + (e.account || '-') + (e.detail ? '  ' + e.detail : ''))); });
          if (!(x.result.events || []).length) put('    ' + esc(pad('-', 11) + pad(x.host, 20)) + s(lb(x.result)[0], lb(x.result)[1]));
        });
        done.forEach(function (x) { var q = x.result.sources || {}; Object.keys(q).forEach(function (k) { if (!/^(read|no events)$/.test(q[k])) warn(x.host + ', ' + k + ' log: ' + q[k]); }); });
      }
      put('');
      done.forEach(function (x) { if (x.result.truncated) warn(x.host + ': only the first 300 entries are kept. Use a shorter time window.'); });
    }
    fail.forEach(function (x) { warn(x.host + ': ' + (/Unknown command/i.test(x.message || '') ? 'app update needed' : (x.message || x.status))); });
    if (left.length) warn('Waiting: ' + left.map(function (x) { return x.host; }).join(', ') + '. They run if the app opens within 30 minutes; see timeline.');
    if (done.length) { warn('Results identify a PC and its Windows account, not the person using it.'); ok('Saved to case ' + st.kase.case_no + ' (SHA-256 recorded)'); }
  }
  function flat(rows) {
    var o = [];
    rows.forEach(function (x) {
      var b = { host: x.host, tool: x.tool, sha: x.sha256 };
      if (x.tool === 'webmail') (x.result.visits || []).forEach(function (v) { o.push(Object.assign({ t: v.t, event: 'Webmail visit', who: x.result.windows_user || '', detail: v.browser + ' (' + v.profile + ') ' + v.host }, b)); });
      else (x.result.events || []).forEach(function (e) { o.push(Object.assign({ t: e.t, event: e.event, who: e.account || '', detail: e.detail || '' }, b)); });
    });
    var seen = {};
    return o.filter(function (e) { var k = [e.t, e.host, e.event, e.who, e.detail].join('|'); if (seen[k]) return false; seen[k] = 1; return true; }).sort(function (a, b) { return a.t - b.t; });
  }
  function results() { if (!st.kase) throw new Error('No case is open.'); return rpc('fx_case_results'); }
  function timeline() {
    return Promise.resolve(results()).then(function (rows) {
      var e = flat(rows); if (!e.length) { info(rows.length ? 'No events in the saved results.' : 'No results in this case yet.'); return; }
      put('    ' + s('w', pad('TIME (MYT)', 21) + pad('DEVICE', 20) + pad('SOURCE', 9) + pad('EVENT', 18) + 'DETAIL'));
      e.slice(0, 500).forEach(function (x) { var m = my(x.t); put('    ' + esc(pad(m.d + ' ' + m.t, 21) + pad(x.host, 20)) + s(x.tool === 'webmail' ? 'b' : 'o', pad(x.tool, 9)) + esc(pad(x.event, 18) + [x.who, x.detail].filter(Boolean).join('  '))); });
      if (e.length > 500) warn('Showing 500 of ' + e.length + '. Use export for all.');
    });
  }
  function csvq(v) { v = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(v) && v !== '-') v = "'" + v; return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function exportCsv() {
    return Promise.resolve(results()).then(function (rows) {
      if (!rows.length) { info('No results in this case yet.'); return; }
      var out = [['case', 'time_myt', 'device', 'source', 'event', 'account', 'detail', 'result_sha256']];
      flat(rows).forEach(function (x) { var m = my(x.t); out.push([st.kase.case_no, m.d + ' ' + m.t, x.host, x.tool, x.event, x.who, x.detail, x.sha]); });
      rows.forEach(function (x) { var m = my(Date.parse(x.received_at) / 1000); out.push([st.kase.case_no, m.d + ' ' + m.t, x.host, x.tool, 'Result received: ' + lb(x.result)[1], x.result.windows_user || '', 'window ' + my(Date.parse(x.from) / 1000).d + ' ' + hms(Date.parse(x.from) / 1000) + ' to ' + hms(Date.parse(x.to) / 1000), x.sha256]); });
      var bytes = new TextEncoder().encode('\ufeff' + out.map(function (r) { return r.map(csvq).join(','); }).join('\r\n') + '\r\n'), name = st.kase.case_no + '_results.csv';
      return crypto.subtle.digest('SHA-256', bytes).then(function (h) {
        var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: 'text/csv' })); a.download = name; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
        ok(name + ' downloaded'); put('    SHA-256 ' + Array.from(new Uint8Array(h)).map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''));
      });
    });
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
      a = parse(l); c = (a.w[0] || '').toLowerCase();
      var max = c === 'case' && /^open$/i.test(a.w[1] || '') ? 3 : c === 'case' || c === 'trace' ? 2 : 1;
      if (WORDS.indexOf(c) >= 0 && a.w.length > max) throw new Error('Not understood: "' + a.w[max] + '". One command per line; use quotes for text with spaces.'); if (a.w[1] && c !== 'help') a.w[1] = a.w[1].toLowerCase();
      if (c === 'help') return help(); if (c === 'case') return caseCmd(a); if (c === 'pcs') return pcsCmd(); if (c === 'trace') return traceCmd(a);
      if (c === 'timeline') return timeline(); if (c === 'export') return exportCsv();
      if (c === 'history') { st.hist.forEach(function (x, i) { put('  ' + s('d', pad(i + 1, 4)) + esc(x)); }); return; }
      if (c === 'clear') { clear(); return; }
      throw new Error('Command not found: ' + c + '. Type help.');
    }).catch(function (e) { bad(e && e.message || e); if (st.q.length) { warn('Stopped. ' + st.q.length + ' pasted command(s) were not run.'); st.q = []; } })
      .then(function () { if (c !== 'clear') put(''); busy(false); if (st.q.length) exec(st.q.shift()); });
  }
  function clear() { st.log = ''; var o = $('fx-out'); if (o) o.innerHTML = ''; }
  function busy(b) { st.busy = b; line(); }
  function line() {
    var el = $('fx-prompt'); if (!el) return;
    var i = $('fx-in'), hide = st.busy && !st.ask;
    el.style.display = hide ? 'none' : '';
    $('fx-p1').innerHTML = st.ask ? '' : p1(); $('fx-p2').innerHTML = st.ask ? s('y', st.ask.q) : p2();
    if (!hide) { i.focus({ preventScroll: true }); down(); }
  }
  function complete(i) {
    var v = i.value, w = /(\S*)$/.exec(v)[1], pool, pre;
    if (/--pc\s+\S*$/.test(v)) { pre = w.slice(0, w.lastIndexOf(',') + 1); w = w.slice(pre.length); pool = st.pcs.map(function (p) { return p.host; }).concat('all'); }
    else if (/^--/.test(w)) { pre = ''; pool = OPTS; }
    else { pre = ''; w = v; pool = WORDS; }
    var m = pool.filter(function (x) { return x.toLowerCase().indexOf(w.toLowerCase()) === 0; }); if (!m.length) return;
    var c = m[0]; m.forEach(function (x) { while (x.toLowerCase().indexOf(c.toLowerCase()) !== 0) c = c.slice(0, -1); });
    if (c.length > w.length || m.length === 1) i.value = v.slice(0, v.length - w.length) + (m.length === 1 ? m[0] + ' ' : c);
    else { put(p1()); put(p2() + esc(v)); put(m.map(function (x) { return s('b', x); }).join('   ')); }
  }
  function head() {
    var b = $('fx-badge'); if (b) { b.className = 'r-badge ' + (st.kase ? 'r-badge-ok' : 'r-badge-muted'); b.textContent = st.kase ? 'CASE OPEN · ' + st.kase.case_no : 'NO CASE OPEN'; }
    var e = $('fx-exp'); if (e) e.style.display = st.kase ? '' : 'none';
    var t = $('fx-title'); if (t) t.textContent = 'superadmin@rasumi: ' + cwd();
    if (!st.busy) { var p = $('fx-p1'); if (p && !st.ask) p.innerHTML = p1(); }
  }
  function render() {
    var v = view(); if (!v) return;
    if (!$('fx-css')) { var c = document.createElement('style'); c.id = 'fx-css'; c.textContent = CSS; document.head.appendChild(c); }
    v.innerHTML = '<div class="r-panel" style="margin-bottom:0"><div class="r-panel-hdr"><h3><img src="assets/icons/tender/scan.webp" alt="" style="width:26px;height:26px;vertical-align:-7px;margin-right:8px">FORENSICS</h3>' +
      '<div class="r-filter-bar"><span id="fx-badge" class="r-badge r-badge-muted">NO CASE OPEN</span><button class="r-btn-sm" id="fx-exp" style="display:none"><img src="assets/icons/csv/export.webp" alt="" style="width:14px;height:14px;vertical-align:-3px;margin-right:5px">Export case</button></div></div>' +
      '<div class="fx-wrap"><div class="fx-win"><div class="fx-bar"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i><b id="fx-title"></b></div>' +
      '<div class="fx-t" id="fx-t"><pre id="fx-out">' + st.log + '</pre><div id="fx-prompt"><div class="fx-line"><span id="fx-p1"></span></div><div class="fx-line"><span id="fx-p2"></span><input class="fx-in" id="fx-in" aria-label="Command" autocomplete="off" autocapitalize="off" spellcheck="false"></div></div></div></div>' +
      '<div class="fx-side"><h4>Tools</h4>' + TOOLS.map(function (t, i) { return '<div class="fx-tool" data-fxt="' + i + '"><b>' + esc(t[0]) + '</b><span>' + esc(t[1]) + '</span></div>'; }).join('') + '</div></div></div>';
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
    head(); line();
  }
  document.addEventListener('keydown', function (e) {
    if (!e.ctrlKey || e.key.toLowerCase() !== 'c' || window.RS_ROUTE !== ROUTE || String(window.getSelection())) return;
    st.q = [];
    if (st.ask) { var k = st.ask; st.ask = null; put(esc(k.q) + '^C'); busy(true); k.done(false); } else if (st.busy) st.stop = true;
  });
  function open() {
    if (!st.log) put(s('d', 'Rasumi Forensics. Read only. Type help to start.') + '\n');
    render();
    if (!st.loaded) (function go(n) { if (!sb() && n < 40) { setTimeout(function () { go(n + 1); }, 250); return; } load().catch(function (e) { bad('Could not load: ' + e.message); }); })(0);
  }
  function hook() {
    if (typeof window.rNav !== 'function' || typeof window.rSupa !== 'function') return false;
    var orig = window.rNav;
    window.rNav = function (route) {
      if (route !== ROUTE) return orig.apply(this, arguments);
      orig.apply(this, arguments);
      window.RS_ROUTE = route;
      var l = document.getElementById('r-route-name'); if (l) l.textContent = 'Forensics';
      open();
    };
    return true;
  }
  if (!hook()) { var n = 0, t = setInterval(function () { if (hook() || ++n > 200) clearInterval(t); }, 50); }
})();
