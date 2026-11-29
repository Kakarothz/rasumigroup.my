/* live_list.js: animate list changes after a live refresh (shared by the e-Tender portal and Rasumi Apps).
   Usage around any re-render of a container:
       const snap = LiveList.snap(container);   // before innerHTML is replaced
       container.innerHTML = html;
       LiveList.apply(container, snap);         // after
   Rows are matched by data-key (or data-row / data-open / data-nt-open) inside the same list:
     - a new row slides in at its place (top of the list for new notices) with a short highlight,
     - a removed row slides out where it was and the rows below move up into its place,
     - rows that only moved glide to their new position.
   Big changes (first load, filter / page switch, > 40 changes) are not animated. */
(function () {
  'use strict';
  var SEL = '[data-key],[data-row],[data-open],[data-nt-open]';
  var MAX = 40;
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function attr(el) { return el.getAttribute('data-key') || el.getAttribute('data-row') || el.getAttribute('data-open') || el.getAttribute('data-nt-open'); }
  function group(el) {
    var card = el.closest('[data-ll-group],.card,.ap-card,.nt-panel,.dw-b');
    var g = '';
    if (card) {
      g = card.getAttribute('data-ll-group') || '';
      if (!g) { var h = card.querySelector('h1,h2,h3,h4,.ch,.card-h,.ap-card-title,.nt-head b'); g = h ? h.textContent.trim().slice(0, 60) : card.className; }
    }
    var p = el.parentElement;
    return g + '|' + (p ? p.tagName + '.' + (typeof p.className === 'string' ? p.className : '') : '');
  }
  function rows(root) {
    var out = [], seen = {};
    Array.prototype.forEach.call(root.querySelectorAll(SEL), function (el) {
      if (el.classList.contains('ll-ghost')) return;
      if (el.parentElement && el.parentElement.closest(SEL)) return;   // only the outer row, not buttons inside it
      var v = attr(el); if (v == null || v === '') return;
      var k = group(el) + '|' + v;
      if (seen[k]) return; seen[k] = 1;
      out.push({ k: k, el: el });
    });
    return out;
  }

  function snap(root) {
    if (!root || reduce) return null;
    var list = rows(root), map = {};
    list.forEach(function (r, i) {
      var rect = r.el.getBoundingClientRect();
      map[r.k] = { el: r.el, top: rect.top, h: rect.height, i: i };
    });
    return { list: list, map: map };
  }

  function glide(el, dy) {
    if (!dy || Math.abs(dy) < 1) return;
    el.style.transition = 'none'; el.style.transform = 'translateY(' + dy + 'px)';
    void el.offsetHeight;
    el.style.transition = 'transform .35s ease'; el.style.transform = '';
    setTimeout(function () { el.style.transition = ''; }, 380);
  }

  function apply(root, before) {
    if (!root || !before || reduce) return;
    var now = rows(root), nowMap = {};
    now.forEach(function (r) { nowMap[r.k] = r.el; });
    var added = now.filter(function (r) { return !before.map[r.k]; });
    var removed = before.list.filter(function (r) { return !nowMap[r.k]; });
    if (!added.length && !removed.length) return;
    if (added.length + removed.length > MAX || (before.list.length && added.length === now.length)) return;   // a different list, not a live change

    // removed rows: put the old row back where it was, slide it out, then let the rows below move up
    removed.forEach(function (r) {
      var idx = before.map[r.k].i, anchor = null, after = null, j;
      for (j = idx + 1; j < before.list.length && !anchor; j++) if (nowMap[before.list[j].k]) anchor = nowMap[before.list[j].k];
      for (j = idx - 1; j >= 0 && !anchor && !after; j--) if (nowMap[before.list[j].k]) after = nowMap[before.list[j].k];
      var ghost = r.el;
      if (anchor && anchor.parentNode && anchor.tagName === ghost.tagName) anchor.parentNode.insertBefore(ghost, anchor);
      else if (after && after.parentNode && after.tagName === ghost.tagName) after.parentNode.insertBefore(ghost, after.nextSibling);
      else return;
      ghost.classList.add('ll-ghost', 'll-out');
      ghost.style.pointerEvents = 'none';
      setTimeout(function () {
        var below = [], s = ghost.nextElementSibling;
        while (s) { below.push([s, s.getBoundingClientRect().top]); s = s.nextElementSibling; }
        if (ghost.parentNode) ghost.parentNode.removeChild(ghost);
        below.forEach(function (b) { glide(b[0], b[1] - b[0].getBoundingClientRect().top); });
      }, 330);
    });

    // rows that stayed glide from their old place (measured with the leaving rows still in place)
    now.forEach(function (r) { var o = before.map[r.k]; if (o) glide(r.el, o.top - r.el.getBoundingClientRect().top); });

    // new rows slide in
    added.forEach(function (r) { r.el.classList.add('ll-in'); setTimeout(function () { r.el.classList.remove('ll-in'); }, 2600); });
  }

  // the animation styles travel with the script, so any page that loads it gets them
  (function css() {
    if (document.getElementById('ll-css')) return;
    var st = document.createElement('style'); st.id = 'll-css';
    st.textContent = '@keyframes ll-in{from{opacity:0;transform:translateY(-14px)}to{opacity:1;transform:none}}' +
      '@keyframes ll-flash{0%,30%{background-color:rgba(189,0,255,.16)}100%{background-color:transparent}}' +
      '@keyframes ll-out{to{opacity:0;transform:translateX(60px)}}' +
      '.ll-in{animation:ll-in .45s ease both,ll-flash 2.4s ease}tr.ll-in>td{animation:ll-flash 2.4s ease}.ll-out{animation:ll-out .32s ease forwards}';
    (document.head || document.documentElement).appendChild(st);
  })();

  /* One call for the common case: replace a list's HTML and animate what changed.
     keys (optional) = one id per top-level child, in order; they become data-key on those children. */
  function render(box, html, keys) {
    if (!box) return;
    var s = box.getAttribute('data-ll') ? snap(box) : null;
    box.innerHTML = html;
    if (keys) for (var i = 0, k = box.children; i < k.length && i < keys.length; i++) if (keys[i] != null) k[i].setAttribute('data-key', keys[i]);
    box.setAttribute('data-ll', '1');
    if (s) apply(box, s);
  }

  /* For report tables without ids: key each body row by its first cell (item / branch / month name), per table. */
  function autokey(root) {
    if (!root) return;
    Array.prototype.forEach.call(root.querySelectorAll('table'), function (t, n) {
      Array.prototype.forEach.call(t.querySelectorAll('tbody > tr'), function (tr) {
        if (tr.hasAttribute('data-key') || !tr.cells.length || tr.cells[0].colSpan > 1) return;
        var k = (tr.cells[0].textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        if (k) tr.setAttribute('data-key', 't' + n + ':' + k);
      });
    });
  }

  window.LiveList = { snap: snap, apply: apply, render: render, autokey: autokey };
})();
