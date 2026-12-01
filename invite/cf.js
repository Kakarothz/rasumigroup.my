/* "What's new" coverflow (01/12/2026): one row of cards that turns on its own.
   Hover / keyboard focus / open pop-up = pause. Click a back card = it comes to the front.
   Click the front card = the existing workflow pop-up (flows.js). Swipe on touch screens.
   Reduced motion: no auto-turn (dots, swipe and arrow keys still work). */
(function () {
  var box = document.querySelector('#new .news');
  if (!box) return;
  var cards = Array.prototype.slice.call(box.querySelectorAll('.nc'));
  var n = cards.length;
  if (n < 2) return;
  var RM = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var STEP = 3800, cur = 0, hover = false, focusIn = false, timer = null;

  box.classList.add('cf');
  box.setAttribute('aria-roledescription', 'carousel');
  var dots = document.createElement('div');
  dots.className = 'cf-dots';
  dots.setAttribute('role', 'tablist');
  cards.forEach(function (c, i) {
    var b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', (c.querySelector('h4') || {}).textContent || ('Card ' + (i + 1)));
    b.addEventListener('click', function () { go(i); });
    dots.appendChild(b);
  });
  box.parentNode.insertBefore(dots, box.nextSibling);

  function gap() { return Math.min(190, Math.max(120, box.clientWidth / 7)); }
  function lay() {
    var g = gap();
    cards.forEach(function (c, i) {
      var o = ((i - cur) % n + n) % n;
      if (o > n / 2) o -= n;
      var a = Math.abs(o);
      c.style.transform = 'translateX(' + (o * g) + 'px) translateZ(' + (-a * 130) + 'px) rotateY(' + (o * -16) + 'deg) scale(' + (1 - a * 0.07) + ')';
      c.style.opacity = a > 3 ? 0 : (1 - a * 0.2);
      c.style.zIndex = 20 - a;
      c.style.pointerEvents = a > 3 ? 'none' : 'auto';
      c.classList.toggle('cf-front', o === 0);
      c.setAttribute('tabindex', o === 0 ? '0' : '-1');
      c.setAttribute('aria-hidden', o === 0 ? 'false' : 'true');
    });
    Array.prototype.forEach.call(dots.children, function (b, i) {
      b.classList.toggle('on', i === cur);
      b.setAttribute('aria-selected', i === cur ? 'true' : 'false');
    });
  }
  function go(i) { cur = ((i % n) + n) % n; lay(); restart(); }
  function popupOpen() { return !!document.querySelector('.fm:not([hidden])'); }
  function tick() { if (!hover && !focusIn && !popupOpen() && !document.hidden) { cur = (cur + 1) % n; lay(); } }
  function restart() { if (RM) return; clearInterval(timer); timer = setInterval(tick, STEP); }

  // a back card comes to the front instead of opening its pop-up (runs before flows.js' card click)
  box.addEventListener('click', function (e) {
    var c = e.target.closest('.nc');
    if (!c) return;
    var i = cards.indexOf(c);
    if (i !== cur) { e.stopPropagation(); e.preventDefault(); go(i); }
  }, true);
  // fast / double clicks on the cards must not select (highlight) the text around them
  [box, dots].forEach(function (el) { el.addEventListener('mousedown', function (e) { if (e.detail > 1) e.preventDefault(); }); });
  box.addEventListener('mouseenter', function () { hover = true; });
  box.addEventListener('mouseleave', function () { hover = false; });
  box.addEventListener('focusin', function () { focusIn = true; });
  box.addEventListener('focusout', function () { focusIn = false; });
  box.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowRight') { e.preventDefault(); go(cur + 1); cards[cur].focus(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(cur - 1); cards[cur].focus(); }
  });
  var sx = null;
  box.addEventListener('touchstart', function (e) { sx = e.touches[0].clientX; hover = true; }, { passive: true });
  box.addEventListener('touchend', function (e) {
    hover = false;
    if (sx === null) return;
    var dx = e.changedTouches[0].clientX - sx; sx = null;
    if (Math.abs(dx) > 40) go(cur + (dx < 0 ? 1 : -1));
  }, { passive: true });
  window.addEventListener('resize', lay);
  lay();
  restart();
})();
