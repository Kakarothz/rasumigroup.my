/* noc_release.js: Settings › App updates (30/11/2026). Changes that reach every PC WITHOUT a reinstall.
   - Web patch: pick the Rasumi Apps "web" folder (src\web); changed HTML / JS / CSS are uploaded once (bucket app-web,
     by sha256) and published for one exact app version. PCs on that version load them at the next start, or right
     away from the "Rasumi Apps has an update · Reload" bar. Revoke = back to the built-in files.
   - App rules: limits the app checks (item code length, purchase UOM rate, upload size ...), live within 5 minutes.
   - Devices: which PC runs which patch.
   Python / Rust changes still need a normal release. Data: admin_web_patches / _publish / _revoke, admin_app_rules / _save. */
(function () {
  'use strict';
  var data = null, rules = null, tab = 'patch', pick = null, busy = false, msg = '', proj = null, oneRun = false, oneMsg = '';

  function esc(v) { return window.rEsc ? window.rEsc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function sb() { return window.rSupa && window.rSupa(); }
  function toast(m, t) { if (window.rToast) window.rToast(m, t); }
  function I(n, s) { return '<img class="nn-ic" src="assets/icons/' + n + '.webp" alt="" style="width:' + (s || 18) + 'px;height:' + (s || 18) + 'px" onerror="this.style.visibility=\'hidden\'">'; }
  function when(t) { if (!t) return '-'; var d = new Date(t); return d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit' }) + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
  var SKIP = /(^|\/)(\.|__pycache__\/|Thumbs\.db$|desktop\.ini$)/i;

  /* ---------- web patch ---------- */
  function panePatch() {
    var ver = (pick && pick.version) || (data && data.latest_version) || '';
    var h = '<div class="nn-card" style="margin-bottom:14px"><h4>' + I('admin/publish', 18) + ' One-click publish</h4>' +
      '<div class="nn-muted" style="margin-bottom:10px">Reads src\\web of the Rasumi Apps project on this PC, takes the version from src\\main.py and the notes from CHANGELOG.md, uploads only what changed and publishes. ' +
      (proj ? 'Project folder: <b>' + esc(proj.name) + '</b>.' : 'The first time, pick the project folder once (rasumi apps V9.0); it is remembered.') + '</div>' +
      '<div class="nn-row"><button class="nn-btn p" id="nr-one"' + (busy ? ' disabled' : '') + '>' + (busy && oneRun ? esc(msg || 'Publishing…') : 'Publish changes') + '</button>' +
      (proj ? '<button class="nn-btn" id="nr-reproj"' + (busy ? ' disabled' : '') + '>Change folder</button>' : '') +
      (oneMsg ? '<span class="nn-muted">' + esc(oneMsg) + '</span>' : '') + '</div></div>';
    h += '<div class="nn-card" style="margin-bottom:14px"><h4>' + I('admin/publish', 18) + ' Publish a web patch (manual)</h4>' +
      '<div class="nn-muted" style="margin-bottom:10px">Pick the <b>web</b> folder of the Rasumi Apps source (src\\web). Only files that changed are uploaded. PCs on the same app version get them without a reinstall.</div>' +
      '<div class="nn-row"><label class="nn-btn" style="cursor:pointer">' + I('po/attachment', 14) + ' Pick web folder<input id="nr-dir" type="file" webkitdirectory directory multiple style="display:none"></label>' +
      '<span>App version</span><input id="nr-ver" class="nn-sel" style="min-width:90px;width:90px" value="' + esc(ver) + '">' +
      '<input id="nr-notes" class="nn-sel" style="flex:1;min-width:220px" placeholder="What changed (e.g. purchase UOM rate 1 allowed)" value="' + esc((pick && pick.notes) || '') + '"></div>';
    if (pick) {
      var ch = pick.changed;
      h += '<div class="nn-note">' + pick.count + ' files read · ' + (pick.prev ? ch.length + ' changed since patch #' + pick.prev : 'first patch for ' + esc(pick.version) + ': every file is listed, the PCs download only what differs from their copy') +
        ' · ' + pick.upload.length + ' to upload (' + (pick.uploadBytes / 1048576).toFixed(1) + ' MB)' +
        (ch.length && pick.prev ? '<div class="nn-desc" style="margin-top:6px">' + ch.slice(0, 30).map(esc).join(' · ') + (ch.length > 30 ? ' · +' + (ch.length - 30) + ' more' : '') + '</div>' : '') + '</div>';
      h += '<div class="nn-row" style="justify-content:flex-end"><span class="nn-muted">' + esc(msg) + '</span><button class="nn-btn p" id="nr-publish"' + (busy || (pick.prev && !ch.length) ? ' disabled' : '') + '>' +
        (busy ? 'Publishing…' : 'Publish to ' + esc(pick.version)) + '</button></div>';
    } else if (msg) h += '<div class="nn-row"><span class="nn-muted">' + esc(msg) + '</span></div>';
    h += '</div>';
    var ps = (data && data.patches) || [];
    h += '<table class="nn-t"><thead><tr><th>#</th><th>Version</th><th>What changed</th><th>Files</th><th>Published</th><th>Status</th><th></th></tr></thead><tbody>' +
      (ps.length ? ps.map(function (p) {
        var chg = (p.changed || []);
        return '<tr' + (p.active ? '' : ' class="nn-ro"') + '><td><b>' + p.id + '</b></td><td>' + esc(p.app_version) + '</td><td>' + esc(p.notes || '-') +
          '<div class="nn-desc">' + esc(chg.slice(0, 6).join(' · ')) + (chg.length > 6 ? ' · +' + (chg.length - 6) : '') + '</div></td><td>' + p.files + '</td>' +
          '<td class="nn-muted">' + esc(when(p.released_at)) + '<div class="nn-desc">' + esc(p.released_by || '') + '</div></td>' +
          '<td>' + (p.active ? '<span class="nn-pill nn-ok">LIVE</span>' : '<span class="nn-pill nn-muted">REVOKED</span><div class="nn-desc">' + esc(when(p.revoked_at)) + '</div>') + '</td>' +
          '<td style="text-align:right">' + (p.active ? '<button class="nn-btn" data-revoke="' + p.id + '">Revoke</button>' : '') + '</td></tr>';
      }).join('') : '<tr><td colspan="7" class="nn-muted">No web patch yet.</td></tr>') + '</tbody></table>' +
      '<div class="nn-note">Revoke = PCs go back to the files of their installed version (at the next start or reload). A patch only applies to PCs on exactly that version; a new full release starts clean.</div>';
    return h;
  }

  async function readFolder(files, verIn, notesIn) {
    msg = 'Reading ' + files.length + ' files…'; busy = true; render();
    var ver = verIn || (document.getElementById('nr-ver') || {}).value || (data && data.latest_version) || '';
    var map = {}, blobs = {}, count = 0;
    for (var i = 0; i < files.length; i++) {
      var f = files[i].file || files[i], rel = files[i].rel || String(f.webkitRelativePath || f.name).replace(/\\/g, '/');
      if (!files[i].rel) rel = rel.indexOf('/') >= 0 ? rel.slice(rel.indexOf('/') + 1) : rel;      // drop the picked folder name
      if (!rel || SKIP.test(rel)) continue;
      var sha = hex(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()));
      map[rel] = sha; blobs[sha] = f; count++;
      if (i % 40 === 0) { msg = 'Reading ' + i + ' / ' + files.length + '…'; render(); }
    }
    busy = false;
    if (!map['index.html'] || !map['store_portal.html']) { pick = null; msg = 'This is not the Rasumi Apps web folder (index.html / store_portal.html missing).'; render(); return; }
    var known = {}; ((data && data.known) || []).forEach(function (s) { known[s] = 1; });
    var prevFiles = data && data.bases && data.bases[ver];
    var prev = null;
    ((data && data.patches) || []).some(function (p) { if (p.app_version === ver) { prev = p.id; return true; } return false; });
    var changed = Object.keys(map).filter(function (k) { return !prevFiles || prevFiles[k] !== map[k]; }).sort();
    var up = Object.keys(blobs).filter(function (s) { return !known[s] && (!prevFiles || Object.keys(prevFiles).every(function (k) { return prevFiles[k] !== s; })); });
    var bytes = up.reduce(function (t, s) { return t + blobs[s].size; }, 0);
    pick = { version: ver, files: map, blobs: blobs, count: count, changed: changed, prev: prevFiles ? prev : null, upload: up, uploadBytes: bytes, notes: notesIn || (document.getElementById('nr-notes') || {}).value || '' };
    msg = ''; render();
    return pick;
  }

  async function publish(silent) {
    var c = sb(); if (!c || !pick || busy) return;
    if (!silent) {
      pick.version = (document.getElementById('nr-ver').value || '').trim();
      pick.notes = (document.getElementById('nr-notes').value || '').trim();
    }
    if (!/^\d+(\.\d+){1,3}$/.test(pick.version)) { msg = 'Enter the app version, e.g. 15.3'; render(); return; }
    if (!pick.notes) { msg = 'Write what changed (shown in the list and the audit log).'; render(); return; }
    if (!silent && !await rConfirm('Publish ' + (pick.prev ? pick.changed.length + ' changed file(s)' : 'the web folder') + ' to every PC on Rasumi Apps ' + pick.version + '?')) return;
    busy = true;
    try {
      for (var i = 0; i < pick.upload.length; i++) {
        var s = pick.upload[i];
        msg = 'Uploading ' + (i + 1) + ' / ' + pick.upload.length + '…'; render();
        var r = await c.storage.from('app-web').upload('sha/' + s, pick.blobs[s], { upsert: false, contentType: 'application/octet-stream', cacheControl: '31536000' });
        if (r.error && !/exist|duplicate|409/i.test(String(r.error.message || r.error.statusCode || ''))) throw new Error(r.error.message || 'upload failed');
      }
      msg = 'Publishing…'; render();
      var p = await c.rpc('admin_web_patch_publish', { p_app_version: pick.version, p_files: pick.files, p_changed: pick.prev ? pick.changed : [], p_notes: pick.notes });
      if (p.error) throw new Error(p.error.message);
      toast('Web patch #' + p.data.id + ' is live for ' + pick.version, 'success');
      if (silent) oneMsg = 'Patch #' + p.data.id + ' is live for ' + pick.version + ' · ' + (pick.prev ? pick.changed.join(', ') : 'first patch');
      pick = null; msg = '';
      load();
    } catch (e) { msg = 'Failed: ' + (e.message || e); }
    busy = false; render();
  }

  /* ---------- one click (10/12/2026): the project folder is remembered (File System Access API + IndexedDB) ---------- */
  function idb(fn) {
    return new Promise(function (res, rej) {
      var q = indexedDB.open('rasumi_admin', 1);
      q.onupgradeneeded = function () { q.result.createObjectStore('kv'); };
      q.onsuccess = function () { var tx = q.result.transaction('kv', fn ? 'readwrite' : 'readonly'), st = tx.objectStore('kv');
        var r = fn ? st.put(fn, 'webpatch_project') : st.get('webpatch_project'); r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; };
      q.onerror = function () { rej(q.error); };
    });
  }
  async function projLoad() { try { proj = (await idb()) || null; } catch (e) { proj = null; } render(); }
  async function projPick() {
    if (!window.showDirectoryPicker) throw new Error('This browser cannot remember a folder. Use Chrome or Edge, or the manual picker below.');
    var h = await window.showDirectoryPicker({ id: 'rasumi-project', mode: 'read' });
    proj = h; try { await idb(h); } catch (e) { }
    return h;
  }
  async function sub(dir, path) { var d = dir; for (var p of path) d = await d.getDirectoryHandle(p); return d; }
  async function fileText(dir, path) { try { var d = await sub(dir, path.slice(0, -1)); return await (await (await d.getFileHandle(path[path.length - 1])).getFile()).text(); } catch (e) { return null; } }
  async function walk(dir, pre, out) {
    for await (var [name, h] of dir.entries()) {
      var rel = pre + name;
      if (SKIP.test(rel + (h.kind === 'directory' ? '/' : ''))) continue;
      if (h.kind === 'directory') await walk(h, rel + '/', out); else out.push({ rel: rel, file: await h.getFile() });
    }
    return out;
  }
  function clNotes(txt) {                       // same rule as tools\Publish-WebPatch.ps1: bullets of the top block of CHANGELOG.md
    if (!txt) return '';
    var bul = [], started = false, lines = txt.split(/\r?\n/).slice(0, 80);
    for (var ln of lines) {
      if (!started) { started = true; continue; }
      if (!ln.trim()) { if (bul.length) break; else continue; }
      var m = ln.match(/^- (.+)$/); if (m) { var t = m[1], cut = t.indexOf(':'); if (cut > 10 && cut < 90) t = t.slice(0, cut); bul.push(t.trim()); }
    }
    return bul.join('; ').slice(0, 480);
  }
  async function oneClick(repick) {
    if (busy) return;
    oneMsg = ''; oneRun = true;
    try {
      var root = (!repick && proj) || await projPick();
      if (root.queryPermission && (await root.queryPermission({ mode: 'read' })) !== 'granted' &&
          (await root.requestPermission({ mode: 'read' })) !== 'granted') throw new Error('Read access to the project folder was not allowed.');
      var web = null, isWeb = false;
      try { await root.getFileHandle('index.html'); await root.getFileHandle('store_portal.html'); web = root; isWeb = true; } catch (e) { }
      if (!web) { try { web = await sub(root, ['src', 'web']); } catch (e) { throw new Error('Pick the Rasumi Apps project folder (the one with src\\web inside).'); } }
      var mainPy = isWeb ? null : await fileText(root, ['src', 'main.py']);
      var mv = mainPy && mainPy.match(/^CURRENT_VERSION\s*=\s*"([^"]+)"/m);
      var ver = (mv && mv[1]) || (data && data.latest_version) || '';
      if (!/^\d+(\.\d+){1,3}$/.test(ver)) throw new Error('App version not found (src\\main.py CURRENT_VERSION).');
      busy = true; msg = 'Reading src\\web…'; render();
      var files = await walk(web, '', []);
      busy = false;
      var p = await readFolder(files, ver, '');
      if (!p) throw new Error(msg || 'This is not the Rasumi Apps web folder.');
      if (p.prev && !p.changed.length) { pick = null; oneMsg = 'Nothing changed since patch #' + p.prev + '. Nothing to publish.'; return; }
      var cl = isWeb ? '' : clNotes(await fileText(root, ['CHANGELOG.md']));
      if (cl && ((data && data.patches) || []).some(function (x) { return (x.notes || '') === cl; })) cl = '';   // CHANGELOG not updated since the last patch
      var notes = cl || ('Updated: ' + (p.changed.length ? p.changed.slice(0, 8).join(', ') + (p.changed.length > 8 ? ' +' + (p.changed.length - 8) : '') : 'web folder'));
      p.notes = notes;
      await publish(true);
      if (msg && /^Failed/.test(msg)) oneMsg = msg;
    } catch (e) {
      busy = false;
      if (e && e.name === 'AbortError') oneMsg = ''; else oneMsg = 'Not published: ' + ((e && e.message) || e);
    } finally { oneRun = false; render(); }
  }

  /* ---------- app rules ---------- */
  function paneRules() {
    if (!rules) return '<div class="nn-muted">Loading…</div>';
    return '<table class="nn-t"><thead><tr><th>Rule</th><th>Value</th><th>Changed</th><th></th></tr></thead><tbody>' + rules.map(function (r) {
      var isBool = typeof r.value === 'boolean';
      var inp = isBool ? '<select class="nn-sel" data-rule="' + esc(r.key) + '" style="min-width:90px"><option value="true"' + (r.value ? ' selected' : '') + '>Yes</option><option value="false"' + (!r.value ? ' selected' : '') + '>No</option></select>'
        : typeof r.value === 'string'          // text rule, e.g. ocr.min_version "5.5.0" (02/12/2026)
          ? '<input class="nn-sel" data-rule="' + esc(r.key) + '" type="text" maxlength="40" value="' + esc(r.value) + '" style="min-width:90px;width:100px">'
          : '<input class="nn-sel" data-rule="' + esc(r.key) + '" type="number" min="0" step="any" value="' + esc(r.value) + '" style="min-width:90px;width:100px">';
      return '<tr><td><b>' + esc(r.label || r.key) + '</b><div class="nn-desc">' + esc(r.key) + (r.note ? ' · ' + esc(r.note) : '') + '</div></td><td>' + inp + '</td>' +
        '<td class="nn-muted">' + esc(r.updated_by || '-') + '<div class="nn-desc">' + esc(when(r.updated_at)) + '</div></td>' +
        '<td style="text-align:right"><button class="nn-btn" data-save="' + esc(r.key) + '">Save</button></td></tr>';
    }).join('') + '</tbody></table><div class="nn-note">The app reads these every 5 minutes (built-in values when offline). No rebuild needed.</div>';
  }
  function saveRule(key) {
    var c = sb(), el = document.querySelector('[data-rule="' + key + '"]'); if (!c || !el) return;
    var r = rules.filter(function (x) { return x.key === key; })[0];
    var v = typeof r.value === 'boolean' ? el.value === 'true' : typeof r.value === 'string' ? String(el.value || '').trim() : Number(el.value);
    if (typeof v === 'string' && !v) { toast('Enter a value', 'error'); return; }
    if (typeof v === 'number' && !isFinite(v)) { toast('Enter a number', 'error'); return; }
    c.rpc('admin_app_rule_save', { p_key: key, p_value: v }).then(function (x) {
      if (x.error) { toast(x.error.message, 'error'); return; }
      toast((r.label || key) + ' saved', 'success'); loadRules();
    });
  }

  /* ---------- devices ---------- */
  function paneDevices() {
    var ds = (data && data.devices) || [];
    var ST = { ok: '<span class="nn-pill nn-ok">LOADED</span>', loading: '<span class="nn-pill nn-warn">STARTING</span>', bad: '<span class="nn-pill nn-bad">ROLLED BACK</span>' };
    return '<table class="nn-t"><thead><tr><th>PC</th><th>User</th><th>App</th><th>Patch</th><th>Status</th><th>When</th></tr></thead><tbody>' +
      (ds.length ? ds.map(function (d) {
        return '<tr><td><b>' + esc(d.hostname) + '</b></td><td>' + esc(d.user || '-') + '</td><td>' + esc(d.app_version || '-') + '</td><td>' + (d.patch_id ? '#' + d.patch_id : 'built-in') + '</td>' +
          '<td>' + (ST[d.state] || esc(d.state || '-')) + (d.detail ? '<div class="nn-desc">' + esc(d.detail) + '</div>' : '') + '</td><td class="nn-muted">' + esc(when(d.at)) + '</td></tr>';
      }).join('') : '<tr><td colspan="6" class="nn-muted">No PC has reported a web patch yet.</td></tr>') + '</tbody></table>';
  }

  function render() {
    var b = document.getElementById('nr-body'); if (!b) return;
    document.querySelectorAll('#nn .nn-tab').forEach(function (t) { t.classList.toggle('on', t.getAttribute('data-tab') === tab); });
    if (tab === 'rules') { b.innerHTML = paneRules(); return; }
    if (!data) { b.innerHTML = '<div class="nn-muted">Loading…</div>'; return; }
    b.innerHTML = tab === 'devices' ? paneDevices() : panePatch();
  }
  function load() {
    var c = sb(); if (!c) return;
    c.rpc('admin_web_patches').then(function (r) {
      if (r.error) { var b = document.getElementById('nr-body'); if (b) b.innerHTML = '<div class="nn-bad">' + esc(r.error.message) + '</div>'; return; }
      data = r.data || {}; render();
    });
  }
  function loadRules() {
    var c = sb(); if (!c) return;
    c.rpc('admin_app_rules').then(function (r) { rules = r.error ? [] : (r.data || []); if (tab === 'rules') render(); });
  }

  function open(which) {
    var m = document.getElementById('r-settings-modal'); if (m) m.classList.add('hidden');
    var o = document.getElementById('nn-back'); if (o) o.remove();
    o = document.createElement('div'); o.id = 'nn-back';
    o.innerHTML = '<div id="nn" role="dialog" aria-label="App updates"><div class="nn-h">' + I('admin/publish', 34) +
      '<div><h2>App updates without reinstall</h2><p>Web patches (HTML / JS / CSS) and app rules reach every PC without a new installer.</p></div><button class="nn-close" aria-label="Close">×</button></div>' +
      '<div class="nn-tabs"><button class="nn-tab" data-tab="patch">' + I('admin/publish', 16) + 'Web patch</button><button class="nn-tab" data-tab="rules">' + I('admin/commands', 16) + 'App rules</button><button class="nn-tab" data-tab="devices">' + I('device_desktop', 16) + 'Devices</button></div>' +
      '<div class="nn-b" id="nr-body"></div><div class="nn-ftr"><span class="nn-muted">Python and agent changes still need a normal release.</span><span style="margin-left:auto"></span><button class="nn-btn" id="nr-close">Close</button></div></div>';
    document.body.appendChild(o);
    o.addEventListener('click', async function (e) {
      var t = e.target, b;
      if (t === o || t.closest('.nn-close') || t.id === 'nr-close') { if (busy && !await rConfirm('Publishing is running. Close anyway?')) return; o.remove(); return; }
      if ((b = t.closest('.nn-tab'))) { tab = b.getAttribute('data-tab'); render(); return; }
      if (t.id === 'nr-publish') { publish(); return; }
      if (t.id === 'nr-one') { oneClick(false); return; }
      if (t.id === 'nr-reproj') { oneClick(true); return; }
      if ((b = t.closest('[data-revoke]'))) {
        var id = b.getAttribute('data-revoke');
        if (!await rConfirm('Revoke web patch #' + id + '? PCs go back to the files of their installed version.')) return;
        sb().rpc('admin_web_patch_revoke', { p_id: Number(id) }).then(function (r) { if (r.error) toast(r.error.message, 'error'); else { toast('Patch #' + id + ' revoked', 'success'); load(); } });
        return;
      }
      if ((b = t.closest('[data-save]'))) { saveRule(b.getAttribute('data-save')); return; }
    });
    o.addEventListener('change', function (e) { if (e.target.id === 'nr-dir' && e.target.files && e.target.files.length) readFolder(e.target.files); });
    data = null; rules = null; pick = null; msg = ''; oneMsg = ''; busy = false; tab = which || 'patch'; render(); load(); loadRules(); projLoad();
  }
  window.rOpenAppUpdates = open;

  function mount() {
    var m = document.getElementById('r-settings-modal');
    var ref = m && m.querySelector('[onclick*="rOpenPortalsFromSettings"]');
    if (!ref) return false;
    if (m.querySelector('#nr-card')) return true;
    var c = document.createElement('div');
    c.id = 'nr-card'; c.setAttribute('style', ref.getAttribute('style') || ''); c.onclick = function () { open(); };
    c.innerHTML = '<img src="assets/icons/admin/publish.webp" alt="" style="width:40px;height:40px;object-fit:contain;flex-shrink:0;" onerror="this.style.visibility=\'hidden\'">' +
      '<div><div style="font-size:12px;color:var(--rc-text,#fff);font-weight:600;letter-spacing:0.5px;">APP UPDATES · NO REINSTALL</div>' +
      '<div style="font-size:10px;color:var(--rc-text-dim,#6b7280);margin-top:2px;">Web patches and app rules: fixes reach every PC without a new installer</div></div>' +
      '<i class="fa-solid fa-chevron-right" style="margin-left:auto;color:var(--rc-text-dim,#6b7280);font-size:11px;"></i>';
    ref.parentNode.appendChild(c);
    return true;
  }
  if (!mount()) { var n = 0, t = setInterval(function () { if (mount() || ++n > 600) clearInterval(t); }, 100); }
})();
