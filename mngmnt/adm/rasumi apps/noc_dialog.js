/* noc_dialog.js — Admin Console's own Yes/No and text-input dialog (03/12/2026).
   Replaces the browser's "rasumigroup.my says" boxes (window.confirm / prompt / alert) everywhere in the console.
     if (!(await rConfirm('Delete this tip?'))) return;
     var v = await rAsk('Edit tip:', oldText);          // null = cancelled
     rAlert('Could not update the group: ...');
   Same look as the console's rPrompt dialog. Escape / click outside = Cancel, Enter = OK. */
(function () {
  'use strict';
  var DANGER = /cannot be undone|permanent|delete|remove|revoke|rollback|disable|\bOFF\b/i;
  var css = '' +
    '.rd-ov{position:fixed;inset:0;z-index:30000;background:rgba(0,0,0,.72);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity .14s}' +
    '.rd-ov.on{opacity:1}' +
    '.rd-box{background:rgba(8,12,19,.98);border:1px solid rgba(217,119,87,.25);border-radius:12px;width:440px;max-width:94vw;box-shadow:0 0 40px rgba(217,119,87,.08),0 24px 60px rgba(0,0,0,.7);font-family:var(--rc-font,inherit);transform:translateY(6px) scale(.98);transition:transform .14s}' +
    '.rd-ov.on .rd-box{transform:none}' +
    '.rd-hd{padding:14px 18px 12px;border-bottom:1px solid rgba(255,255,255,.06);display:flex;align-items:center;gap:10px}' +
    '.rd-hd i{color:var(--rc-cyan,#D97757);font-size:14px}.rd-box.dg .rd-hd i{color:#ef4444}' +
    '.rd-tt{font-size:13px;font-weight:700;color:var(--rc-text,#e2e8f0);letter-spacing:.05em;flex:1}' +
    '.rd-x{background:none;border:none;color:rgba(255,255,255,.3);cursor:pointer;font-size:15px;padding:2px 4px;line-height:1}.rd-x:hover{color:#ef4444}' +
    '.rd-bd{padding:16px 18px 6px;font-size:13px;line-height:1.55;color:rgba(226,232,240,.85);white-space:pre-line;max-height:55vh;overflow:auto}' +
    '.rd-in{width:100%;box-sizing:border-box;margin:4px 0 8px;background:rgba(255,255,255,.04);border:1px solid rgba(217,119,87,.18);border-radius:6px;color:#e2e8f0;padding:9px 12px;font-size:13px;font-family:inherit;outline:none}' +
    '.rd-in:focus{border-color:rgba(217,119,87,.5);box-shadow:0 0 0 3px rgba(217,119,87,.08)}' +
    '.rd-ft{padding:12px 18px 16px;display:flex;gap:8px;justify-content:flex-end}' +
    '.rd-b{border-radius:6px;padding:7px 18px;font-size:12px;font-family:inherit;cursor:pointer;transition:background .12s,box-shadow .12s}' +
    '.rd-c{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1);color:rgba(255,255,255,.55)}.rd-c:hover{background:rgba(255,255,255,.08)}' +
    '.rd-o{background:rgba(217,119,87,.1);border:1px solid rgba(217,119,87,.35);color:var(--rc-cyan,#D97757);font-weight:700;letter-spacing:.04em}.rd-o:hover{background:rgba(217,119,87,.2);box-shadow:0 0 12px rgba(217,119,87,.15)}' +
    '.rd-box.dg .rd-o{background:rgba(239,68,68,.12);border-color:rgba(239,68,68,.45);color:#f87171}.rd-box.dg .rd-o:hover{background:rgba(239,68,68,.22)}' +
    'html[data-theme="light"] .rd-box{background:#fff;border-color:rgba(120,40,200,.18)}html[data-theme="light"] .rd-tt{color:#1e1035}' +
    'html[data-theme="light"] .rd-bd{color:#3b1d5c}html[data-theme="light"] .rd-in{background:#faf7ff;color:#1e1035}html[data-theme="light"] .rd-c{color:#5b5368;border-color:rgba(0,0,0,.12)}';
  function addCss() { if (document.getElementById('rd-css')) return; var s = document.createElement('style'); s.id = 'rd-css'; s.textContent = css; document.head.appendChild(s); }

  function open(kind, msg, def, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      addCss();
      msg = String(msg == null ? '' : msg);
      var nl = msg.indexOf('\n'), title = opts.title, body = msg;
      if (!title) { if (nl > 0 && nl < 90) { title = msg.slice(0, nl); body = msg.slice(nl + 1).replace(/^\n+/, ''); } else { title = kind === 'alert' ? 'Notice' : kind === 'ask' ? 'Input' : 'Please confirm'; } }
      var danger = opts.danger != null ? opts.danger : (kind === 'confirm' && DANGER.test(msg));
      var ov = document.createElement('div'); ov.className = 'rd-ov';
      ov.innerHTML = '<div class="rd-box' + (danger ? ' dg' : '') + '" role="dialog" aria-modal="true">' +
        '<div class="rd-hd"><i class="fa-solid ' + (danger ? 'fa-triangle-exclamation' : kind === 'ask' ? 'fa-pen' : kind === 'alert' ? 'fa-circle-info' : 'fa-circle-question') + '"></i><span class="rd-tt"></span><button class="rd-x" aria-label="Close"><i class="fa-solid fa-xmark"></i></button></div>' +
        '<div class="rd-bd"></div>' +
        '<div class="rd-ft">' + (kind === 'alert' ? '' : '<button class="rd-b rd-c">Cancel</button>') + '<button class="rd-b rd-o"></button></div></div>';
      ov.querySelector('.rd-tt').textContent = title;
      var bd = ov.querySelector('.rd-bd'); bd.textContent = body;
      var inp = null;
      if (kind === 'ask') { inp = document.createElement('input'); inp.className = 'rd-in'; inp.type = 'text'; inp.autocomplete = 'off'; inp.value = def == null ? '' : String(def); if (opts.maxLength) inp.maxLength = opts.maxLength; bd.appendChild(inp); }
      if (!body && !inp) bd.style.display = 'none';
      ov.querySelector('.rd-o').textContent = opts.okText || (kind === 'confirm' && danger ? 'Yes, continue' : 'OK');
      var done = false, prevFocus = document.activeElement;
      function close(v) {
        if (done) return; done = true;
        document.removeEventListener('keydown', key, true);
        ov.classList.remove('on'); setTimeout(function () { ov.remove(); }, 150);
        try { if (prevFocus && prevFocus.focus) prevFocus.focus(); } catch (e) { }
        resolve(v);
      }
      var no = kind === 'confirm' ? false : kind === 'ask' ? null : undefined;
      function yes() { close(kind === 'confirm' ? true : kind === 'ask' ? inp.value.trim() : undefined); }
      function key(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(no); }
        else if (e.key === 'Enter' && !(e.target && e.target.tagName === 'TEXTAREA')) { e.preventDefault(); e.stopPropagation(); yes(); }
      }
      ov.addEventListener('mousedown', function (e) { if (e.target === ov) close(no); });
      ov.querySelector('.rd-x').onclick = function () { close(no); };
      var c = ov.querySelector('.rd-c'); if (c) c.onclick = function () { close(no); };
      ov.querySelector('.rd-o').onclick = yes;
      document.addEventListener('keydown', key, true);
      document.body.appendChild(ov);
      requestAnimationFrame(function () { ov.classList.add('on'); (inp || ov.querySelector('.rd-o')).focus(); if (inp) inp.select(); });
    });
  }

  window.rConfirm = function (msg, opts) { return open('confirm', msg, null, opts); };
  window.rAsk = function (msg, def, opts) { return open('ask', msg, def, opts); };
  window.rAlert = function (msg, opts) { return open('alert', msg, null, opts); };
})();
