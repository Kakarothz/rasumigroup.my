/* Images on this page are not offered for copy / save (01/12/2026): no right-click menu (except in text boxes, so
   paste still works in the chat), no dragging images out, no long-press "Save image" on phones, no Ctrl+S / Ctrl+P, and no text selection or copy outside text boxes.
   This stops casual copying only; a screenshot cannot be blocked by any web page. */
(function () {
  function editable(t) {
    return t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]');
  }
  document.addEventListener('copy', function (e) { if (!editable(e.target)) e.preventDefault(); });
  document.addEventListener('selectstart', function (e) { if (!editable(e.target)) e.preventDefault(); });
  document.addEventListener('contextmenu', function (e) { if (!editable(e.target)) e.preventDefault(); });
  document.addEventListener('dragstart', function (e) {
    var t = e.target;
    if (t && (t.tagName === 'IMG' || t.tagName === 'VIDEO' || t.tagName === 'CANVAS' || t.tagName === 'svg')) e.preventDefault();
  });
  document.addEventListener('keydown', function (e) {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    var k = (e.key || '').toLowerCase();
    if (k === 's' || k === 'p') { e.preventDefault(); return; }                      // save page / print
    if ((k === 'a' || k === 'c' || k === 'x') && !editable(e.target)) e.preventDefault(); // select all / copy outside text boxes
  });
})();
