/* noc_tender.js: Settings › e-Tender (06/12/2026). The Tender Portal company settings, editable here too:
   approval limits for the final (L2) bid approval, company MOF field codes, Bumiputera status, minimum days before closing.
   Same data as Tender Portal › Settings (tender_company_profile). Data: admin_tender_profile_get / _save (super admin only). */
(function () {
  'use strict';
  var prof = null, meta = {}, busy = false;
  function esc(v) { return window.rEsc ? window.rEsc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function sb() { return window.rSupa && window.rSupa(); }
  function toast(m, t) { if (window.rToast) window.rToast(m, t); }
  function I(n, s) { return '<img class="nn-ic" src="assets/icons/' + n + '.webp" alt="" style="width:' + (s || 18) + 'px;height:' + (s || 18) + 'px" onerror="this.style.visibility=\'hidden\'">'; }
  function rm(n) { return 'RM ' + Number(n || 0).toLocaleString('en-MY'); }
  function rules() { return ((prof && prof.l2_rules) || [{ min: 0, need: 1 }]).slice().sort(function (a, b) { return a.min - b.min; }); }

  function render() {
    var b = document.getElementById('nt-body'); if (!b) return;
    if (!prof) { b.innerHTML = '<div class="nn-muted">Loading…</div>'; return; }
    var r = rules();
    var h = '<div class="nn-card" style="margin-bottom:14px"><h4>' + I('admin/superadmin', 18) + ' Approval limits · final approval (L2)</h4>' +
      '<div class="nn-muted" style="margin-bottom:10px">How many BOD approvals a bid needs at level 2, by bid value (quantity × selling price in Costing). ' +
      'Only the BOD hold the authority; the level-1 approver never counts; one rejection stops the bid. The Super Admin can only record a BOD member\'s decision on that member\'s instruction.</div>' +
      '<table class="nn-t"><thead><tr><th>Bid value</th><th>Approvals needed</th><th></th></tr></thead><tbody>' +
      r.map(function (x, i) {
        var to = r[i + 1] ? ' to ' + rm(Number(r[i + 1].min) - 1) : ' and above';
        return '<tr><td>From <b>' + rm(x.min) + '</b>' + to + '</td><td><select class="nn-sel" data-need="' + i + '">' +
          [1, 2, 3, 4, 5].map(function (n) { return '<option value="' + n + '"' + (Number(x.need) === n ? ' selected' : '') + '>' + n + ' approval' + (n > 1 ? 's' : '') + (n === 3 ? ' (majority of 5)' : n === 5 ? ' (all BOD)' : '') + '</option>'; }).join('') +
          '</select></td><td>' + (i ? '<button class="nn-btn" data-del="' + i + '">Remove</button>' : '<span class="nn-muted">base</span>') + '</td></tr>';
      }).join('') + '</tbody></table>' +
      '<div class="nn-row" style="margin-top:10px"><span>Add a limit from RM</span><input id="nt-min" class="nn-sel" type="number" min="1" step="1000" style="width:150px" placeholder="100000">' +
      '<button class="nn-btn" id="nt-add">Add limit</button></div></div>';
    h += '<div class="nn-card" style="margin-bottom:14px"><h4>' + I('admin/commands', 18) + ' Company</h4>' +
      '<div class="nn-row"><span style="min-width:190px">MOF field codes</span><input id="nt-mof" class="nn-sel" style="flex:1;min-width:260px" value="' + esc(prof.mof_codes || '') + '" placeholder="050202, 050203, 050101"></div>' +
      '<div class="nn-muted" style="margin:4px 0 10px 198px">6-digit codes from the MOF certificate, separated by commas. Used by Eligibility and Explorer › Our MOF codes only.</div>' +
      '<div class="nn-row"><span style="min-width:190px">Bumiputera company</span><label class="nn-row" style="gap:6px"><input type="checkbox" id="nt-bumi"' + (prof.bumi ? ' checked' : '') + '> Yes</label></div>' +
      '<div class="nn-row"><span style="min-width:190px">Minimum days before closing</span><input id="nt-days" class="nn-sel" type="number" min="0" max="60" style="width:90px" value="' + esc(prof.min_days == null ? 5 : prof.min_days) + '"><span class="nn-muted">a tender closing sooner gets a lower bid score</span></div></div>';
    h += '<div class="nn-muted">' + (meta.updated_at ? 'Last changed ' + new Date(meta.updated_at).toLocaleString('en-GB') + ' by ' + esc(meta.updated_by || '-') + '. ' : '') +
      'Changes here show in the Tender Portal at its next refresh.</div>';
    b.innerHTML = h;
  }
  function load() {
    var c = sb(); if (!c) return;
    c.rpc('admin_tender_profile_get').then(function (r) {
      var d = r.data || {};
      if (r.error || !d.ok) { var b = document.getElementById('nt-body'); if (b) b.innerHTML = '<div class="nn-bad">' + esc((r.error && r.error.message) || d.message || 'Not allowed') + '</div>'; return; }
      prof = d.profile || {}; meta = d; render();
    });
  }
  function save() {
    if (busy || !prof) return;
    var g = function (id) { return document.getElementById(id); };
    var r = rules();
    document.querySelectorAll('#nt-body [data-need]').forEach(function (s) { r[Number(s.getAttribute('data-need'))].need = Number(s.value); });
    var p = { l2_rules: r, mof_codes: (g('nt-mof') || {}).value || '', bumi: !!(g('nt-bumi') || {}).checked, min_days: String(Math.max(0, Number((g('nt-days') || {}).value || 0))) };
    busy = true; var btn = g('nt-save'); if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    sb().rpc('admin_tender_profile_save', { p_profile: p }).then(function (res) {
      var d = res.data || {};
      if (res.error || !d.ok) throw new Error((res.error && res.error.message) || d.message || 'Not saved');
      prof = d.profile || {}; meta = d; render(); toast('e-Tender settings saved', 'success');
    }).catch(function (e) { toast('e-Tender: ' + (e.message || e), 'error'); })
      .then(function () { busy = false; var b2 = g('nt-save'); if (b2) { b2.disabled = false; b2.textContent = 'Save'; } });
  }
  function open() {
    var m = document.getElementById('r-settings-modal'); if (m) m.classList.add('hidden');
    var o = document.getElementById('nn-back'); if (o) o.remove();
    o = document.createElement('div'); o.id = 'nn-back';
    o.innerHTML = '<div id="nn" role="dialog" aria-label="e-Tender settings"><div class="nn-h">' + I('admin/superadmin', 34) +
      '<div><h2>e-Tender settings</h2><p>Company settings of the Tender Portal: final approval limits, MOF codes, Bumiputera status.</p></div><button class="nn-close" aria-label="Close">×</button></div>' +
      '<div class="nn-b" id="nt-body"></div><div class="nn-ftr"><span class="nn-muted">Same settings as Tender Portal › Settings.</span><span style="margin-left:auto"></span>' +
      '<button class="nn-btn" id="nt-close">Close</button><button class="nn-btn p" id="nt-save">Save</button></div></div>';
    document.body.appendChild(o);
    o.addEventListener('click', function (e) {
      var t = e.target, b;
      if (t === o || t.closest('.nn-close') || t.id === 'nt-close') { o.remove(); return; }
      if (t.id === 'nt-save') { save(); return; }
      if (t.id === 'nt-add') {
        var v = Math.round(Number((document.getElementById('nt-min') || {}).value || 0));
        if (!(v > 0)) { toast('Enter the starting bid value', 'error'); return; }
        var r = rules().filter(function (x) { return Number(x.min) !== v; }); r.push({ min: v, need: 2 }); prof.l2_rules = r; render(); return;
      }
      if ((b = t.closest('[data-del]'))) { var r2 = rules(); r2.splice(Number(b.getAttribute('data-del')), 1); prof.l2_rules = r2; render(); return; }
    });
    o.addEventListener('change', function (e) { var s = e.target.closest('[data-need]'); if (s) { var r = rules(); r[Number(s.getAttribute('data-need'))].need = Number(s.value); prof.l2_rules = r; } });
    prof = null; meta = {}; busy = false; render(); load();
  }
  window.rOpenTenderSettings = open;

  function mount() {
    var m = document.getElementById('r-settings-modal');
    var ref = m && m.querySelector('[onclick*="rOpenPortalsFromSettings"]');
    if (!ref) return false;
    if (m.querySelector('#nt-card')) return true;
    var c = document.createElement('div');
    c.id = 'nt-card'; c.setAttribute('style', ref.getAttribute('style') || ''); c.onclick = function () { open(); };
    c.innerHTML = '<img src="assets/icons/admin/superadmin.webp" alt="" style="width:40px;height:40px;object-fit:contain;flex-shrink:0;" onerror="this.style.visibility=\'hidden\'">' +
      '<div><div style="font-size:12px;color:var(--rc-text,#fff);font-weight:600;letter-spacing:0.5px;">E-TENDER SETTINGS</div>' +
      '<div style="font-size:10px;color:var(--rc-text-dim,#6b7280);margin-top:2px;">Final approval limits (BOD), MOF codes, Bumiputera status</div></div>' +
      '<i class="fa-solid fa-chevron-right" style="margin-left:auto;color:var(--rc-text-dim,#6b7280);font-size:11px;"></i>';
    ref.parentNode.appendChild(c);
    return true;
  }
  if (!mount()) { var n = 0, t = setInterval(function () { if (mount() || ++n > 600) clearInterval(t); }, 100); }
})();
