/* Thoughts Across the Years: the reading stage. One thought at a time on a fixed-size stage with a year rail.
   The server-rendered archive below it is the baseline (works without JavaScript); this script only enhances.
   Motion is used for the word reveal and drag spring, and is never loaded when reduced motion is requested. */
(function () {
  'use strict';
  var stage = document.querySelector('[data-qstack]'), dataEl = document.getElementById('quotes-data');
  if (!stage || !dataEl) return;
  var all; try { all = JSON.parse(dataEl.textContent); } catch (e) { return; }
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var quoteEl = $('.qs-quote', stage), yearEl = $('.qs-year', stage), dateEl = $('.qs-date', stage), themeEl = $('.qs-theme-name', stage);
  var platEl = $('.qs-platform', stage), linkEl = $('.qs-link', stage), posEl = $('.qs-pos', stage), statusEl = $('.qs-status', stage);
  var railList = $('.qs-rail ol'), railFill = $('.qs-rail-line span'), count = $('.qs-count');
  var yearBox = $('[data-filter="year"]'), themeSel = $('[data-filter="theme"]');
  var archive = Array.prototype.slice.call(document.querySelectorAll('.qline > li[data-year]'));
  var view = [], idx = 0, shown = null, M = null, token = 0, outAnim = null, filters = { year: '', theme: '' };
  var EASE = [0.16, 1, 0.3, 1];
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var wordsOf = function (l) { return l.split(' ').map(function (w) { return '<span class="w">' + esc(w) + '</span>'; }).join(' '); };
  var html = function (q) { return q.lines.map(function (l) { return '<p>' + wordsOf(l) + '</p>'; }).join('') + (q.emphasis ? '<p class="qs-em">' + wordsOf(q.emphasis) + '</p>' : ''); };
  // Type size steps by length, so every thought fits the same fixed stage.
  var bucket = function (q) { var n = q.lines.join(' ').length + (q.emphasis || '').length; return n < 100 ? 's' : n < 170 ? 'm' : n < 280 ? 'l' : 'xl'; };
  var track = function (name, props) { try { if (window.apTrack) window.apTrack(name, props); } catch (e) {} };

  yearBox.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    filters.year = b.dataset.value;
    yearBox.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
    apply();
  });
  themeSel.addEventListener('change', function () { filters.theme = themeSel.value; apply(); });

  function apply() {
    view = all.filter(function (q) { return (!filters.year || q.date.slice(0, 4) === filters.year) && (!filters.theme || q.theme === filters.theme); });
    count.textContent = view.length + (view.length === 1 ? ' thought' : ' thoughts');
    archive.forEach(function (li) { li.hidden = !((!filters.year || li.dataset.year === filters.year) && (!filters.theme || li.dataset.theme === filters.theme)); });
    var prevYear = '';
    railList.innerHTML = view.map(function (q, i) {
      var y = q.date.slice(0, 4), label = y !== prevYear ? '<span class="yr" aria-hidden="true">' + y + '</span>' : ''; prevYear = y;
      return '<li><button type="button" class="qs-dot" data-i="' + i + '" aria-label="' + esc(q.dateText + ', ' + q.theme) + '">' + label + '</button></li>';
    }).join('');
    railList.parentNode.style.setProperty('--n', String(Math.max(view.length, 1)));
    idx = 0; show(0, false);
  }

  function setText(q) {
    quoteEl.setAttribute('data-len', q ? bucket(q) : 'm');
    quoteEl.innerHTML = q ? html(q) : '<p>No thoughts match these filters.</p>';
    quoteEl.scrollTop = 0; quoteEl.style.opacity = ''; quoteEl.style.transform = '';
  }
  function reveal() {
    var w = quoteEl.querySelectorAll('.w');
    if (w.length) M.animate(w, { opacity: [0, 1], transform: ['translateY(.55em)', 'translateY(0em)'], filter: ['blur(6px)', 'blur(0px)'] }, { duration: 0.7, delay: M.stagger(0.022), ease: EASE });
  }
  // dir: 1 forward, -1 back, 0 none. State (meta, rail, position, link) updates at once; only the text animates.
  function show(dir, animate) {
    var q = shown = view[idx] || null, n = view.length, my = ++token;
    stage.querySelectorAll('.qs-foot .btn').forEach(function (b) { b.disabled = !q || (n < 2 && !b.hasAttribute('data-qs-share')); });
    posEl.textContent = n ? (idx + 1) + ' / ' + n : '0 / 0';
    dateEl.textContent = q ? q.dateText : ''; themeEl.textContent = q ? q.theme : ''; platEl.textContent = q ? (q.platform || '') : '';
    linkEl.hidden = !q; if (q) linkEl.href = '/quotes/' + q.slug;
    statusEl.textContent = '';
    railList.querySelectorAll('.qs-dot').forEach(function (d, i) { if (i === idx) d.setAttribute('aria-current', 'true'); else d.removeAttribute('aria-current'); d.classList.toggle('past', i < idx); });
    railFill.style.transform = 'scaleX(' + (n > 1 ? idx / (n - 1) : 0) + ')';
    var y = q ? q.date.slice(0, 4) : '', yearChanged = yearEl.textContent !== y;
    var motion = animate && M && !reduce;
    if (yearChanged) {
      var old = yearEl.textContent;
      yearEl.innerHTML = y.split('').map(function (d) { return '<span class="yd">' + d + '</span>'; }).join('');
      if (motion) {
        var changed = Array.prototype.filter.call(yearEl.children, function (s, i) { return old.charAt(i) !== s.textContent; });
        if (changed.length) M.animate(changed, { opacity: [0, 1], transform: ['translateY(' + (dir < 0 ? -32 : 32) + '%)', 'translateY(0%)'] }, { duration: 0.8, delay: M.stagger(0.07), ease: EASE });
      }
    }
    if (outAnim) { outAnim.cancel(); outAnim = null; } // never leave a finished slide-out holding the text hidden
    if (!motion) return setText(q);
    // The slide-out uses the browser's own animation API and is cancelled after the swap, so it can never leave
    // the new text hidden (a library-held end state could).
    var out = outAnim = quoteEl.animate([{ opacity: 1, transform: 'translateX(0)' }, { opacity: 0, transform: 'translateX(' + (-dir * 36) + 'px)' }], { duration: 160, easing: 'ease-in', fill: 'forwards' });
    var done = false, swap = function () {
      if (done || my !== token) return; // already swapped, or a newer thought was requested meanwhile
      done = true; setText(q); reveal(); out.cancel(); if (outAnim === out) outAnim = null;
    };
    out.finished.then(swap, function () {});
    setTimeout(swap, 400); // the text must change even where animations never run (a non-rendering view)
  }
  function go(step) { if (view.length < 2) return; idx = (idx + step + view.length) % view.length; show(step, true); track('quote_view', { slug: shown.slug, how: 'stage' }); }
  function goTo(i) { if (i === idx || !view[i]) return; var dir = i > idx ? 1 : -1; idx = i; show(dir, true); track('quote_view', { slug: shown.slug, how: 'rail' }); }

  $('[data-next]', stage).addEventListener('click', function () { go(1); });
  $('[data-prev]', stage).addEventListener('click', function () { go(-1); });
  railList.addEventListener('click', function (e) { var d = e.target.closest('.qs-dot'); if (d) goTo(+d.dataset.i); });
  stage.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
    else if (e.key === 'Home') { e.preventDefault(); goTo(0); }
    else if (e.key === 'End') { e.preventDefault(); goTo(view.length - 1); }
  });

  // Drag or swipe sideways to move between thoughts. Vertical scrolling is untouched (touch-action: pan-y).
  var drag = null;
  var setX = function (x) { quoteEl.style.transform = 'translateX(' + x + 'px)'; quoteEl.style.opacity = String(1 - Math.min(Math.abs(x) / 420, 0.75)); };
  var resetX = function () { quoteEl.style.transform = ''; quoteEl.style.opacity = ''; };
  stage.addEventListener('pointerdown', function (e) {
    if (e.button > 0 || e.target.closest('a,button')) return;
    drag = { x0: e.clientX, x: e.clientX, t: performance.now(), v: 0, moved: false };
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* capture is an optimisation */ }
  });
  stage.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var now = performance.now(), dx = e.clientX - drag.x0;
    drag.v = (e.clientX - drag.x) / Math.max(now - drag.t, 1) * 1000; drag.x = e.clientX; drag.t = now;
    if (Math.abs(dx) > 6 && !drag.moved) { drag.moved = true; stage.classList.add('dragging'); }
    if (drag.moved) setX(dx * 0.6);
  });
  stage.addEventListener('pointerup', function (e) {
    if (!drag) return;
    var d = drag, dx = (e.clientX || d.x) - d.x0; drag = null; stage.classList.remove('dragging');
    if (!d.moved) return;
    if (view.length > 1 && (Math.abs(dx) > 90 || (Math.abs(d.v) > 650 && Math.abs(dx) > 30))) return go(dx < 0 ? 1 : -1);
    if (reduce || !M) return resetX();
    M.animate(dx * 0.6, 0, { type: M.spring, stiffness: 420, damping: 28, velocity: d.v * 0.6, onUpdate: setX, onComplete: resetX });
  });
  // A cancelled gesture (for example a touch that became a scroll) resets; it never moves to another thought.
  stage.addEventListener('pointercancel', function () { if (!drag) return; drag = null; stage.classList.remove('dragging'); resetX(); });

  // The year numeral drifts a little with the pointer (fine pointers only, never for reduced motion).
  if (!reduce && window.matchMedia('(hover:hover) and (pointer:fine)').matches) {
    stage.addEventListener('pointermove', function (e) { var r = stage.getBoundingClientRect(); yearEl.style.translate = ((0.5 - (e.clientX - r.left) / r.width) * 26).toFixed(1) + 'px ' + ((0.5 - (e.clientY - r.top) / r.height) * 14).toFixed(1) + 'px'; });
    stage.addEventListener('pointerleave', function () { yearEl.style.translate = ''; });
  }

  $('[data-qs-share]', stage).addEventListener('click', function () {
    var q = shown; if (!q) return;
    var u = location.origin + '/quotes/' + q.slug;
    track('share', { network: navigator.share ? 'native' : 'copy', slug: q.slug });
    if (navigator.share) navigator.share({ title: 'A thought from ' + q.dateText, url: u }).catch(function () {});
    else if (navigator.clipboard) navigator.clipboard.writeText(u).then(function () { statusEl.textContent = 'Link copied'; }, function () { statusEl.textContent = u; });
    else statusEl.textContent = u;
  });

  apply();
  if (!reduce) (window.requestIdleCallback || setTimeout)(function () {
    var s = document.createElement('script'); s.src = stage.getAttribute('data-motion');
    s.onload = function () { M = window.Motion; if (token === 1) reveal(); }; // the first thought gets the reveal once, if untouched
    document.head.appendChild(s);
  });
})();
