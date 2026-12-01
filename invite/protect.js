/* Images on this page are not offered for copy / save (01/12/2026): no right-click menu (except in text boxes, so
   paste still works in the chat), no dragging images out, no long-press "Save image" on phones, no Ctrl+S.
   This stops casual copying only; a screenshot cannot be blocked by any web page. */
(function () {
  function editable(t) {
    return t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]');
  }
  document.addEventListener('contextmenu', function (e) { if (!editable(e.target)) e.preventDefault(); });
  document.addEventListener('dragstart', function (e) {
    var t = e.target;
    if (t && (t.tagName === 'IMG' || t.tagName === 'VIDEO' || t.tagName === 'CANVAS' || t.tagName === 'svg')) e.preventDefault();
  });
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 's' || e.key === 'S')) e.preventDefault();
  });
})();
