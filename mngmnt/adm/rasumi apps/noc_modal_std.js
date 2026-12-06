/* noc_modal_std.js: one behaviour for every dialog in the Admin Console (06/12/2026, owner).
   1. A dialog with an X button shows no separate Close / Cancel button (closing buttons only; a Cancel that does
      something else, and confirm dialogs without an X, are left alone).
   2. A Save button is shown only after something in its part of the dialog changed, and hides again after a successful save.
   3. Pressing Save shows a loading spinner on the button until the save ends (success toast / error toast / button replaced).
   Works on dialogs built by app.js and every noc_* file, including ones created later (MutationObserver), so a new
   dialog follows the same rules without extra code. */
(function () {
  'use strict';
  var DIALOGS = '#nn-back, [id$="-modal"], .rh-modal, #r-modal, .modal, [role="dialog"], #r-prov-rotate, .r-overlay';
  var X_SEL = '.fa-xmark, .nn-close, .ns-x, [aria-label="Close"], .rh-close, .r-modal-close, #btn-close-settings';
  var CLOSE_TXT = /^(close|cancel|batal|tutup)$/i;
  // closing handlers only (a "Cancel" that cancels a schedule / 2FA / an edit inside the dialog keeps working)
  var CLOSER = /rModalClose|_rDcClose|closeModal\(|\.remove\(\)|rHuserFormClose|_rPromptCancel/;
  var CLOSER_ID = /(^|-)(close|cancel)$/i;
  var KEEP_ID = /^(po-tpl-cancel|btn-cancel|ua-cancel|r-huser-cancel-btn)$/;
  var SAVE_TXT = /^\s*(save|simpan)\b/i;
  var dirty = {};          // key -> true when its part of the dialog has unsaved changes
  var busy = null;         // { btn, key, t }

  function vis(el) {   // fixed overlays have no offsetParent: use the box + computed display
    if (!el || el.classList.contains('hidden')) return false;
    var cs = getComputedStyle(el); return cs.display !== 'none' && cs.visibility !== 'hidden' && el.getClientRects().length > 0;
  }
  function txt(b) { return (b.textContent || '').replace(/\s+/g, ' ').trim(); }
  function dlgKey(d) { return d.id || d.className || 'dlg'; }
  function saveKey(btn, d) {
    var all = Array.prototype.slice.call(d.querySelectorAll('button')).filter(function (b) { return SAVE_TXT.test(txt(b)); });
    return dlgKey(d) + '|' + (btn.id || (txt(btn) + '#' + all.indexOf(btn)));
  }
  // the part of the dialog a Save belongs to: the largest ancestor that holds inputs and no other Save button
  function scopeOf(btn, d) {
    var el = btn.parentElement, best = d;
    while (el && el !== d) {
      var saves = Array.prototype.filter.call(el.querySelectorAll('button'), function (b) { return SAVE_TXT.test(txt(b)); });
      if (saves.length > 1) break;
      if (el.querySelector('input, select, textarea, [contenteditable="true"]')) best = el;
      el = el.parentElement;
    }
    if (best === d) return d;
    // climb while the next ancestor still has only this Save
    return best;
  }

  function apply(d) {
    if (!vis(d)) return;
    var hasX = !!d.querySelector(X_SEL) || Array.prototype.some.call(d.querySelectorAll('button'), function (b) { return /^[×✕x]$/.test(txt(b)); });
    d.querySelectorAll('button').forEach(function (b) {
      if (b.closest('.rd-ft')) return;   // rConfirm / rAlert dialogs (noc_dialog.js) keep their buttons
      var t = txt(b);
      // 1) redundant Close / Cancel
      if (hasX && CLOSE_TXT.test(t) && !KEEP_ID.test(b.id || '') && (CLOSER.test(b.getAttribute('onclick') || '') || CLOSER_ID.test(b.id || '') || b.closest('.nn-ftr, .rh-foot, .r-modal-foot, .modal-footer'))) {
        if (!b.hasAttribute('data-std-x')) { b.setAttribute('data-std-x', '1'); b.style.display = 'none'; }
        return;
      }
      // 2) Save only when something changed
      if (SAVE_TXT.test(t) && !b.closest('.rd-ft')) {
        var k = saveKey(b, d);
        b.setAttribute('data-std-save', k);
        if (busy && busy.btn === b) return;
        var show = !!dirty[k];
        if (b.classList.contains('std-hide') === show) b.classList.toggle('std-hide', !show);
        if (b.disabled && show && b.id === 'nn-save') b.disabled = false;   // noc_notify starts its Save disabled
      }
    });
  }
  function scan() { document.querySelectorAll(DIALOGS).forEach(apply); }

  function markDirty(target) {
    var d = target.closest && target.closest(DIALOGS); if (!d) return;
    var changed = false;
    d.querySelectorAll('button[data-std-save]').forEach(function (b) {
      var sc = scopeOf(b, d);
      if (sc.contains(target) && !(busy && busy.btn === b)) { dirty[b.getAttribute('data-std-save')] = true; b.classList.remove('std-hide'); changed = true; }
    });
    if (!changed) {   // no Save in that part: the change belongs to the dialog's only / footer Save
      var f = d.querySelectorAll('button[data-std-save]');
      if (f.length === 1) { dirty[f[0].getAttribute('data-std-save')] = true; f[0].classList.remove('std-hide'); }
    }
  }
  document.addEventListener('input', function (e) { if (e.isTrusted) markDirty(e.target); }, true);
  document.addEventListener('change', function (e) { if (e.isTrusted) markDirty(e.target); }, true);
  // changes made with buttons (Add limit, Remove, chips, switches) count as changes too
  document.addEventListener('click', function (e) {
    if (!e.isTrusted) return;
    var b = e.target.closest && e.target.closest('button, [role="switch"], .rh-tag, .r-tag');
    if (!b) return;
    if (b.matches('button') && (SAVE_TXT.test(txt(b)) || CLOSE_TXT.test(txt(b)) || b.matches(X_SEL) || b.closest(X_SEL) || /refresh|search|load|show|more|close|view|open|export|copy/i.test(txt(b)))) {
      if (SAVE_TXT.test(txt(b))) startBusy(b);
      return;
    }
    if (b.matches('[data-del], [data-add], [id$="-add"], [role="switch"], .rh-tag, .r-tag') || /^(add|remove|delete)\b/i.test(txt(b))) setTimeout(function () { markDirty(b.isConnected ? b : document.activeElement || document.body); }, 0);
  }, true);

  // 3) loading spinner on Save until the save ends
  function startBusy(btn) {
    if (busy) endBusy(false);
    btn.classList.add('std-busy');
    busy = { btn: btn, key: btn.getAttribute('data-std-save'), t: setTimeout(function () { endBusy(null); }, 20000) };
  }
  function endBusy(ok) {
    if (!busy) return;
    var b = busy.btn, k = busy.key; clearTimeout(busy.t); busy = null;
    b.classList.remove('std-busy');
    if (ok === true) { if (k) dirty[k] = false; b.classList.add('std-hide'); }
    else if (ok === null && !b.isConnected && k) dirty[k] = false;
    scan();
  }
  function hookToast() {
    if (!window.rToast || window.rToast._std) return !!window.rToast;
    var orig = window.rToast;
    var w = function (msg, type) {
      if (busy) {
        var m = String(msg || '');
        if (type === 'error' || /fail|error|not saved|could not|gagal|forbidden/i.test(m)) endBusy(false);
        else if (type === 'success' || /saved|updated|tersimpan|disimpan|done|applied/i.test(m)) endBusy(true);
      }
      return orig.apply(this, arguments);
    };
    w._std = true; window.rToast = w; return true;
  }
  var ht = 0, hti = setInterval(function () { if (hookToast() || ++ht > 600) clearInterval(hti); }, 100);
  // a Save that was re-rendered away (dialog redrawn after saving) ends the spinner too
  setInterval(function () { if (busy && !busy.btn.isConnected) endBusy(null); }, 400);

  var pend = 0;
  new MutationObserver(function () { if (pend) return; pend = setTimeout(function () { pend = 0; scan(); }, 60); })
    .observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
  scan();

  var css = document.createElement('style');
  css.textContent = 'button.std-hide{display:none!important}' +
    'button.std-busy{position:relative!important;color:transparent!important;pointer-events:none}' +
    'button.std-busy *{visibility:hidden}' +
    'button.std-busy::after{content:"";position:absolute;left:50%;top:50%;width:14px;height:14px;margin:-7px 0 0 -7px;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;border-radius:50%;animation:stdspin .7s linear infinite;visibility:visible}' +
    '@keyframes stdspin{to{transform:rotate(360deg)}}';
  document.head.appendChild(css);
})();
