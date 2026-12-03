/* noc_items.js: Settings › Controlled items (30/11/2026). Two lists in item_controls:
   - JHEV: items that need JHEV approval. Not shown in PO Mailer › Stock Alert, no direct PO: the pharmacist sends a
     Special Request with the JHEV approval letter (filed in DocuShare) or as cash-sale stock, the purchaser makes the PO.
   - Discontinued: the item stays active in AutoCount until its stock runs out, but is not shown in Stock Alert and
     cannot be ordered at all (PO Mailer and Special Request).
   Data: admin_item_controls / admin_item_control_save (superadmin). Reuses the Notifications modal styles (#nn). */
(function () {
  'use strict';
  var data = null, q = '', tab = 'JHEV', busy = false;
  var CTL = {
    JHEV: { name: 'JHEV', sw: 'Needs JHEV', on: ' needs JHEV approval', off: ' removed from the JHEV list',
      off_q: ' from the JHEV list? It shows in Stock Alert again and can be ordered with a direct PO.',
      note: 'Items switched on are hidden from Stock Alert and blocked for direct PO in PO Mailer. The pharmacist orders them with a Special Request: JHEV approval letter (filed in DocuShare › SEBUTHARGA &lt;year&gt; › KELULUSAN JHEV) or cash-sale stock, which the purchaser confirms.',
      watch: 'AutoCount POs (from 01/12/2026, live books) for a JHEV item that did not come from a Special Request.', none: 'None. Every JHEV PO came from a Special Request.' },
    DISCONT: { name: 'Discontinued', sw: 'Discontinued', on: ' marked discontinued', off: ' is no longer discontinued',
      off_q: ' from the discontinued list? It shows in Stock Alert again and can be ordered.',
      note: 'Discontinued items stay active in AutoCount so the stock on hand can still be sold, but they are hidden from Stock Alert and cannot be ordered (PO Mailer and Special Request). Switch the item off in AutoCount once its stock is finished.',
      watch: 'AutoCount POs (from 01/12/2026, live books) for a discontinued item.', none: 'None. No PO for a discontinued item.' }
  };
  var cache = {};

  function esc(v) { return window.rEsc ? window.rEsc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function sb() { return window.rSupa && window.rSupa(); }
  function toast(m, t) { if (window.rToast) window.rToast(m, t); }
  function I(n, s) { return '<img class="nn-ic" src="assets/icons/' + n + '.webp" alt="" style="width:' + (s || 18) + 'px;height:' + (s || 18) + 'px" onerror="this.style.visibility=\'hidden\'">'; }
  function dmy(t) { if (!t) return '-'; var d = new Date(t); return d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }); }

  function paneList(c) {
    var items = (data.items || []).filter(function (x) {
      return !q || (x.item_code + ' ' + (x.description || '')).toUpperCase().indexOf(q.toUpperCase()) >= 0;
    });
    var on = (data.items || []).filter(function (x) { return x.active; }).length;
    var po = data.po_no_sr || [];
    return '<div class="nn-row" style="margin:0 0 12px">' +
      '<input id="ni-q" class="nn-sel" placeholder="Search code or name" value="' + esc(q) + '" style="min-width:240px">' +
      '<span class="nn-muted">' + on + ' active</span>' +
      '<span style="margin-left:auto"></span>' +
      '<input id="ni-add" class="nn-sel" placeholder="AutoCount item code" style="min-width:180px">' +
      '<button class="nn-btn p" id="ni-add-btn"' + (busy ? ' disabled' : '') + '>Add item</button></div>' +
      '<table class="nn-t"><thead><tr><th>Item</th><th>Description</th><th>Changed</th><th style="text-align:center">' + esc(c.sw) + '</th></tr></thead><tbody>' +
      (items.length ? items.map(function (x) {
        return '<tr' + (x.active ? '' : ' class="nn-ro"') + '><td><b>' + esc(x.item_code) + '</b>' + (x.in_ac ? '' : ' <span class="nn-pill nn-warn" title="Not found in AutoCount">NOT IN AC</span>') + '</td>' +
          '<td>' + esc(x.description || '') + (x.note ? '<div class="nn-desc">' + esc(x.note) + '</div>' : '') + '</td>' +
          '<td class="nn-muted">' + esc(x.updated_by || '-') + '<div class="nn-desc">' + esc(dmy(x.updated_at)) + '</div></td>' +
          '<td style="text-align:center"><button class="nn-tg' + (x.active ? ' on' : '') + '" data-tg="' + esc(x.item_code) + '" role="switch" aria-checked="' + (x.active ? 'true' : 'false') + '" aria-label="' + esc(c.sw) + '"' + (busy ? ' disabled' : '') + '></button></td></tr>';
      }).join('') : '<tr><td colspan="4" class="nn-muted">No item yet. Add one by its AutoCount code.</td></tr>') +
      '</tbody></table>' +
      '<div class="nn-note">' + c.note + '</div>' +
      '<h4 style="margin:18px 0 6px;font-size:13px">PO check' + (po.length ? ' <span class="nn-pill nn-bad">' + po.length + '</span>' : '') + '</h4>' +
      '<p class="nn-muted" style="margin:0 0 8px">' + esc(c.watch) + ' System Health raises a P2 alert for the same list.</p>' +
      '<table class="nn-t"><thead><tr><th>PO</th><th>Book</th><th>Date</th><th>Item</th><th style="text-align:right">Qty</th></tr></thead><tbody>' +
      (po.length ? po.map(function (r) {
        return '<tr><td><b>' + esc(r.doc_no) + '</b></td><td>' + esc(String(r.book || '').replace('AED_', '')) + '</td><td>' + esc(dmy(r.doc_date)) + '</td><td>' + esc(r.item_code) + '</td><td style="text-align:right">' + esc(Number(r.qty)) + '</td></tr>';
      }).join('') : '<tr><td colspan="5" class="nn-ok">' + esc(c.none) + '</td></tr>') +
      '</tbody></table>';
  }

  function render() {
    var b = document.getElementById('ni-body'); if (!b) return;
    document.querySelectorAll('#nn .nn-tab').forEach(function (t) { t.classList.toggle('on', t.getAttribute('data-tab') === tab); });
    data = cache[tab] || null;
    if (!data) { b.innerHTML = '<div class="nn-muted">Loading…</div>'; return; }
    b.innerHTML = paneList(CTL[tab]);
  }

  function load(ctl) {
    var c = sb(); if (!c) return;
    c.rpc('admin_item_controls', { p_control: ctl }).then(function (r) {
      if (r.error) { if (tab === ctl) { var b = document.getElementById('ni-body'); if (b) b.innerHTML = '<div class="nn-bad">' + esc(r.error.message) + '</div>'; } return; }
      cache[ctl] = r.data || { items: [], po_no_sr: [] };
      var w = document.querySelector('#nn .nn-tab[data-tab="' + ctl + '"] .ni-n');
      if (w) { var n = (cache[ctl].items || []).filter(function (x) { return x.active; }).length; w.textContent = ' (' + n + ')'; }
      if (tab === ctl) render();
    });
  }

  function save(code, active, note) {
    var c = sb(), ctl = tab, m = CTL[ctl]; if (!c || busy) return;
    busy = true; render();
    c.rpc('admin_item_control_save', { p_item_code: code, p_active: active, p_note: note || null, p_control: ctl }).then(function (r) {
      busy = false;
      if (r.error) { toast(r.error.message, 'error'); render(); return; }
      toast((r.data && r.data.item_code || code) + (active ? m.on : m.off), 'success');
      load(ctl);
    });
  }

  function open(which) {
    var m = document.getElementById('r-settings-modal'); if (m) m.classList.add('hidden');
    var o = document.getElementById('nn-back'); if (o) o.remove();
    o = document.createElement('div'); o.id = 'nn-back';
    o.innerHTML = '<div id="nn" role="dialog" aria-label="Controlled items"><div class="nn-h">' + I('po/loa', 34) +
      '<div><h2>Controlled items</h2><p>JHEV items are ordered by Special Request only; discontinued items cannot be ordered. Both are hidden from Stock Alert.</p></div><button class="nn-close" aria-label="Close">×</button></div>' +
      '<div class="nn-tabs"><button class="nn-tab" data-tab="JHEV">JHEV approval<span class="ni-n"></span></button><button class="nn-tab" data-tab="DISCONT">Discontinued<span class="ni-n"></span></button></div>' +
      '<div class="nn-b" id="ni-body"></div><div class="nn-ftr"><span class="nn-muted">Changes apply in Rasumi Apps within 2 minutes.</span><span style="margin-left:auto"></span><button class="nn-btn" id="ni-close">Close</button></div></div>';
    document.body.appendChild(o);
    o.addEventListener('click', async function (e) {
      var t = e.target, b;
      if (t === o || t.closest('.nn-close') || t.id === 'ni-close') { o.remove(); return; }
      if ((b = t.closest('.nn-tab'))) { tab = b.getAttribute('data-tab'); q = ''; render(); return; }
      if ((b = t.closest('[data-tg]'))) {
        var code = b.getAttribute('data-tg'), x = (data.items || []).filter(function (i) { return i.item_code === code; })[0];
        if (x && x.active && !await rConfirm('Remove ' + code + CTL[tab].off_q)) return;
        save(code, !(x && x.active)); return;
      }
      if (t.id === 'ni-add-btn') {
        var inp = document.getElementById('ni-add'), v = inp ? inp.value.trim() : '';
        if (!v) { if (inp) inp.focus(); return; }
        save(v, true, 'Added in Admin Console'); return;
      }
    });
    o.addEventListener('input', function (e) {
      if (e.target.id === 'ni-q') { q = e.target.value; var pos = e.target.selectionStart; render(); var s = document.getElementById('ni-q'); if (s) { s.focus(); s.setSelectionRange(pos, pos); } }
    });
    o.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.id === 'ni-add') document.getElementById('ni-add-btn').click(); });
    cache = {}; q = ''; tab = which === 'DISCONT' ? 'DISCONT' : 'JHEV'; render(); load('JHEV'); load('DISCONT');
  }
  window.rOpenControlledItems = open;

  /* card in the Settings modal (gear icon), after Notifications */
  function mount() {
    var m = document.getElementById('r-settings-modal');
    var ref = m && m.querySelector('[onclick*="rOpenPortalsFromSettings"]');
    if (!ref) return false;
    if (m.querySelector('#ni-card')) return true;
    var c = document.createElement('div');
    c.id = 'ni-card'; c.setAttribute('style', ref.getAttribute('style') || ''); c.onclick = function () { open(); };
    c.innerHTML = '<img src="assets/icons/po/loa.webp" alt="" style="width:40px;height:40px;object-fit:contain;flex-shrink:0;" onerror="this.style.visibility=\'hidden\'">' +
      '<div><div style="font-size:12px;color:var(--rc-text,#fff);font-weight:600;letter-spacing:0.5px;">CONTROLLED ITEMS</div>' +
      '<div style="font-size:10px;color:var(--rc-text-dim,#6b7280);margin-top:2px;">JHEV approval and discontinued items: hidden from Stock Alert, PO rules</div></div>' +
      '<i class="fa-solid fa-chevron-right" style="margin-left:auto;color:var(--rc-text-dim,#6b7280);font-size:11px;"></i>';
    ref.parentNode.appendChild(c);
    return true;
  }
  if (!mount()) { var n = 0, t = setInterval(function () { if (mount() || ++n > 600) clearInterval(t); }, 100); }
})();
