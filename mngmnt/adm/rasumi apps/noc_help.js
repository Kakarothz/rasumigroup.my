/* noc_help.js: the header "?" button opens help for the page you are on.
   Text lives here (one entry per route) so it is easy to keep up to date; no page code is touched. */
(function () {
  'use strict';
  var HELP = {
    'r-dashboard': ['Dashboard · Overview', 'Live state of every PC running Rasumi Apps.',
      ['Top cards: online / offline PCs, runs and issues today.', 'Click a PC on the left to see its telemetry and node health.', 'Live Data Stream shows log lines as they arrive.'],
      ['Many PCs offline at once: check the office internet first, then System Health.']],
    'r-health': ['Dashboard · System Health', 'One board for every service the apps depend on: workers, AutoCount, VIMS, Store auto-sync, portals, DocuShare, WhatsApp, e-mail, e-Tender scanner, devices and database jobs.',
      ['Red = failing, amber = needs a look, grey = stopped on purpose.', 'Each card shows when it last worked and what to do.', 'The same checks run every 5–10 minutes and send alerts by themselves; they clear when fixed.'],
      ['Start every morning here. Fix red cards first, then amber.']],
    'r-devices': ['Dashboard · Device Fleet', 'Every PC with version, user, branch, health and location.',
      ['Sort by version to find PCs that need the update.', 'Open a PC to send commands or read its health report.'],
      ['Old version: Release › push the update. Disk ≥ 90 %: free space on that PC.']],
    'r-renamer': ['App Activity · Renamer HQ', 'Every Renamer session at HQ: files, status, duration.', ['Filter by machine or status.', 'Failed rows show the error.'], ['Repeated failures on one PC: check that PC in Device Fleet.']],
    'r-renamer-fv': ['App Activity · Renamer FV', 'Renamer sessions at the FV branches.', ['Same layout as Renamer HQ.'], []],
    'r-splitter': ['App Activity · PDF Splitter', 'PDF Splitter sessions and results.', ['Filter by machine or status.'], []],
    'r-studio': ['App Activity · PDF Studio', 'PDF Studio sessions and results.', ['Filter by machine or status.'], []],
    'r-quick': ['App Activity · Quick Rename', 'Quick Rename sessions and results.', ['Filter by machine or status.'], []],
    'r-scanify': ['App Activity · Scanify', 'Scanify scan sessions.', ['Filter by machine or status.'], []],
    'r-vibes': ['Agents · VIBES', 'VIBES upload activity and its error monitor.', ['Upload Activity: what was uploaded, by which PC.', 'Error Monitor: grouped by error type; clear an error once it is handled.'],
      ['GUARD_EXHAUSTED: the batch stopped after 5 retries; the next run picks up the rest.']],
    'r-vims': ['Agents · VIMS', 'Results of the VIMS scraper (success, skipped, not found).', ['Proof column shows what VIMS returned.'], ['Many NOT FOUND: check the VIMS runner card in System Health.']],
    'r-po-auto-email': ['PO Auto Email', 'Everything for purchase orders: supplier portals, orders, delivery / DO, Gmail & 2FA, reference data, e-mail templates, e-mail status, activity.',
      ['Use the tabs at the top of the page.', 'Overview shows portal connections and the 14-day chart.'],
      ['Portal disconnected: Settings › Supplier Portals, sign in again.', 'PO not in DocuShare: retry on the PO card.']],
    'r-etender': ['e-Tender', 'Tender scanner sources, scan runs, company profile, company documents, users, audit and integrations.',
      ['Sources: switch a source on or off.', 'Scan Runs: when it ran and what it found; Scan now queues a run on the RasumiWorker.', 'Company Documents: expiry dates drive the WhatsApp reminders.'],
      ['Scanner silent: check the RasumiWorker card in System Health.']],
    'r-logs': ['Logs & Alerts · Log Explorer', 'Search every log line from every app and PC.', ['Filter by app, machine, level and date.'], []],
    'r-alerts': ['Logs & Alerts · Alerts', 'Open alerts (from the automatic checks) and app errors.', ['Alerts clear themselves when the problem is fixed.', 'Mark an app error fixed with a short note.'], []],
    'r-commands': ['Logs & Alerts · Commands', 'Send commands to one PC or broadcast to all; login-screen announcement, dashboard banner and tips.',
      ['Click a quick command to fill the box, pick the machine, Send.', 'Announcements show on every login screen for the hours you set.'],
      ['RUN_SCRIPT and UPDATE need the Super Admin login.']],
    'r-sec-forensics': ['Security \u00b7 Linux', 'Locked, read-only terminal. Incident checks (cd forensic): Webmail visits, mail programs, Windows sign-ins, network, USB and deleted files on a PC, in one time window.',
      ['Opens with its own password; it locks again when you leave the tab.', 'Type help for all commands. Click a tool on the right to fill in its command.', 'Open a case first (approval reference + witness), then trace, timeline and report (print or PDF).', 'Closing a case files its report in CloudShare (INTELLIGENCE TECHNOLOGY). If that fails: archive CASE-NUMBER.', 'Read only. The PC shows "Security check in progress". Every command is in the Audit Trail.'],
      ['"app update needed": that PC runs an older Rasumi Apps version.', '"Waiting": the PC is offline; it runs if the app opens within 30 minutes, or within the days given with --wait.']],
    'r-release': ['Release', 'Publish a new Rasumi Apps version, push a version to selected PCs, and see the version on every PC.',
      ['Publish New Version: version number + Google Drive download link.', 'Targeted Release: try a build on a few PCs first.'],
      ['Version must be higher than the live one, or PCs will not update.']]
  };
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function route() { return window.RS_ROUTE || (function () { try { return localStorage.getItem('rs_last_route'); } catch (e) { return null; } })() || 'r-dashboard'; }

  function show() {
    var r = route(); if (r && r.indexOf('r-device:') === 0) r = 'r-devices';
    var h = HELP[r] || ['Admin Console', 'Pick a section from the icons at the top; hover an icon to see its name.', [], []];
    var p = document.getElementById('noc-help');
    if (p) { p.remove(); return; }
    p = document.createElement('div'); p.id = 'noc-help'; p.className = 'noc-help';
    p.innerHTML = '<div class="noc-help-h"><img src="assets/icons/admin_monitor/help.webp" alt="" onerror="this.remove()"><b>' + esc(h[0]) + '</b><button aria-label="Close">×</button></div>' +
      '<p>' + esc(h[1]) + '</p>' +
      (h[2].length ? '<div class="noc-help-t">How to use</div><ul>' + h[2].map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') +
      (h[3].length ? '<div class="noc-help-t">If something is wrong</div><ul>' + h[3].map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') +
      '<div class="noc-help-f">Full guide: docs/ADMIN_CONSOLE.md</div>';
    document.body.appendChild(p);
    p.querySelector('button').onclick = function () { p.remove(); };
  }
  function bind() {
    var q = document.querySelector('#rasumi-container .fa-circle-question');
    var btn = q && q.closest('button');
    if (!btn || btn.dataset.nocHelp) return !!btn;
    btn.dataset.nocHelp = '1'; btn.title = 'Help for this page';
    btn.addEventListener('click', function (e) { e.stopPropagation(); show(); });
    document.addEventListener('click', function (e) { var p = document.getElementById('noc-help'); if (p && !p.contains(e.target) && !btn.contains(e.target)) p.remove(); });
    return true;
  }
  window.NOC_HELP = HELP;
  if (!bind()) { var n = 0, t = setInterval(function () { if (bind() || ++n > 600) clearInterval(t); }, 100); }
})();
