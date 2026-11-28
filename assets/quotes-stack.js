/* Thoughts Across the Years: draggable card stack, filters and reading view. The server-rendered archive below it is
   the baseline (works without JavaScript); this script only enhances. Motion is used for drag physics and is never
   loaded when reduced motion is requested. */
(function () {
  'use strict';
  var root = document.querySelector('[data-qstack]'), dataEl = document.getElementById('quotes-data');
  if (!root || !dataEl) return;
  var all; try { all = JSON.parse(dataEl.textContent); } catch (e) { return; }
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var deck = $('.qs-deck', root), pos = $('.qs-pos', root), count = $('.qs-count'), filtersEl = $('.qs-filters');
  var yearBox = $('[data-filter="year"]'), themeSel = $('[data-filter="theme"]'), dialog = $('.qs-dialog');
  var archive = Array.prototype.slice.call(document.querySelectorAll('.qline > li[data-year]'));
  var view = [], idx = 0, cards = [], M = null, filters = { year: '', theme: '' }, lastFocus = null, shown = null;
  var TILT = [0, -2.2, 1.6, -1.2];
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var linesHtml = function (q) { return q.lines.map(function (l) { return '<p>' + esc(l) + '</p>'; }).join('') + (q.emphasis ? '<p class="qs-em">' + esc(q.emphasis) + '</p>' : ''); };
  var track = function (name, props) { try { if (window.apTrack) window.apTrack(name, props); } catch (e) {} };

  function loadMotion() {
    if (window.Motion) return Promise.resolve(window.Motion);
    return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = root.getAttribute('data-motion'); s.onload = function () { res(window.Motion); }; s.onerror = rej; document.head.appendChild(s); });
  }

  // Filters are server-rendered (no layout shift) and shown only when scripting is enabled.
  yearBox.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    filters.year = b.dataset.value;
    yearBox.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
    apply();
  });
  themeSel.addEventListener('change', function () { filters.theme = themeSel.value; apply(); });

  function apply() {
    view = all.filter(function (q) { return (!filters.year || q.date.slice(0, 4) === filters.year) && (!filters.theme || q.theme === filters.theme); });
    idx = 0;
    count.textContent = view.length + (view.length === 1 ? ' thought' : ' thoughts');
    archive.forEach(function (li) { li.hidden = !((!filters.year || li.dataset.year === filters.year) && (!filters.theme || li.dataset.theme === filters.theme)); });
    deck.innerHTML = '';
    cards = view.map(function (q) {
      var c = document.createElement('div');
      c.className = 'qs-card';
      c.innerHTML = '<div class="c-top"><span class="c-date">' + esc(q.dateText) + '</span><span class="c-theme">' + esc(q.theme) + '</span></div><div class="c-mark" aria-hidden="true">“</div><div class="c-lines">' + linesHtml(q) + '</div><div class="c-foot"><span>' + esc(q.platform || '') + '</span><span>Read in full</span></div>';
      deck.appendChild(c);
      return c;
    });
    layout();
  }
  function layout() {
    var n = cards.length;
    root.querySelectorAll('.qs-controls .btn').forEach(function (b) { b.disabled = n < 1 || (n < 2 && !b.hasAttribute('data-open')); });
    pos.textContent = n ? (idx + 1) + ' / ' + n : '0 / 0';
    cards.forEach(function (c, i) {
      var d = (i - idx + n) % n;
      c.style.setProperty('--i', String(Math.min(d, 3)));
      c.style.setProperty('--r', String(TILT[Math.min(d, 3)]));
      if (d > 3) c.dataset.depth = 'hidden'; else delete c.dataset.depth;
      if (d === 0) { c.dataset.top = ''; c.removeAttribute('aria-hidden'); }
      else { delete c.dataset.top; c.setAttribute('aria-hidden', 'true'); }
    });
    var q = view[idx];
    deck.setAttribute('aria-label', q ? 'Thought ' + (idx + 1) + ' of ' + n + ', ' + q.dateText + ': ' + q.lines.join(' ') + '. Press Enter to read in full.' : 'No thoughts match these filters');
  }
  function go(step) { if (cards.length < 2) return; idx = (idx + step + cards.length) % cards.length; layout(); }
  var setX = function (c, x) { c.style.transform = 'translateX(' + x + 'px) rotate(' + (x * 0.045) + 'deg)'; };

  function fling(c, from) {
    if (reduce || !M) { c.classList.remove('dragging'); c.style.transform = ''; return go(1); }
    c.classList.add('dragging');
    var dir = from < 0 ? -1 : 1, target = dir * Math.max(deck.offsetWidth * 1.15, 520);
    M.animate(from, target, { duration: 0.42, ease: [0.2, 0.75, 0.25, 1], onUpdate: function (x) { setX(c, x); c.style.opacity = String(1 - Math.min(Math.abs(x / target), 1) * 0.9); },
      onComplete: function () { c.style.transform = ''; c.style.opacity = ''; go(1); requestAnimationFrame(function () { requestAnimationFrame(function () { c.classList.remove('dragging'); }); }); } });
  }
  function springBack(c, from, velocity) {
    if (reduce || !M) { c.classList.remove('dragging'); c.style.transform = ''; return; }
    M.animate(from, 0, { type: M.spring, stiffness: 520, damping: 26, velocity: velocity, onUpdate: function (x) { setX(c, x); }, onComplete: function () { c.style.transform = ''; c.classList.remove('dragging'); } });
  }

  var drag = null;
  deck.addEventListener('pointerdown', function (e) {
    var c = e.target.closest('.qs-card[data-top]'); if (!c || e.button > 0) return;
    drag = { c: c, x0: e.clientX, x: e.clientX, t: performance.now(), v: 0, moved: false };
    try { c.setPointerCapture(e.pointerId); } catch (err) { /* capture is an optimisation; dragging still works without it */ }
    c.classList.add('dragging');
  });
  deck.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var now = performance.now(), dx = e.clientX - drag.x0;
    drag.v = (e.clientX - drag.x) / Math.max(now - drag.t, 1) * 1000; drag.x = e.clientX; drag.t = now;
    if (Math.abs(dx) > 6) drag.moved = true;
    if (drag.moved) setX(drag.c, dx);
  });
  function release(e) {
    if (!drag) return;
    var dr = drag; drag = null;
    var dx = (e.clientX || dr.x) - dr.x0;
    if (!dr.moved) { dr.c.classList.remove('dragging'); dr.c.style.transform = ''; return openDialog(); }
    if (Math.abs(dx) > 110 || (Math.abs(dr.v) > 650 && Math.abs(dx) > 40)) { fling(dr.c, dx); track('quote_view', { slug: view[idx] && view[idx].slug, how: 'drag' }); }
    else springBack(dr.c, dx, dr.v);
  }
  deck.addEventListener('pointerup', release);
  // A cancelled gesture (for example a touch that became a scroll) resets the card; it never opens or advances.
  deck.addEventListener('pointercancel', function () {
    if (!drag) return;
    var c = drag.c; drag = null;
    c.classList.remove('dragging'); c.style.transform = '';
  });
  deck.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDialog(); }
  });
  function next() { var c = cards[idx]; if (c && cards.length > 1) fling(c, 0); }
  $('[data-next]', root).addEventListener('click', next);
  $('[data-prev]', root).addEventListener('click', function () { go(-1); });
  $('[data-open]', root).addEventListener('click', openDialog);

  function fill() {
    var q = shown = view[idx];
    $('.qs-d-theme').textContent = q.theme;
    $('.qs-d-date').textContent = q.dateText;
    $('.qs-d-lines').innerHTML = linesHtml(q);
    $('.qs-d-platform').textContent = q.platform || 'Not recorded';
    var link = $('.qs-d-link'); link.href = '/quotes/' + q.slug;
    var refl = $('.qs-d-reflect'); refl.hidden = !q.reflection; $('p', refl).textContent = q.reflection || '';
    $('.qs-d-status').textContent = '';
  }
  function openDialog() {
    if (!view.length) return;
    lastFocus = document.activeElement;
    fill(); dialog.showModal();
    track('quote_view', { slug: shown.slug, how: 'open' });
    if (!reduce && M) M.animate(dialog, { opacity: [0, 1], transform: ['translateY(18px) scale(.97)', 'translateY(0px) scale(1)'] }, { type: M.spring, stiffness: 380, damping: 32 });
  }
  function step(dir) {
    go(dir);
    if (reduce || !M) return fill();
    var body = $('.qs-d-lines');
    M.animate(body, { opacity: [1, 0], transform: ['translateX(0px)', 'translateX(' + (-dir * 24) + 'px)'] }, { duration: 0.16 }).then(function () {
      fill();
      M.animate(body, { opacity: [0, 1], transform: ['translateX(' + (dir * 24) + 'px)', 'translateX(0px)'] }, { duration: 0.3, ease: [0.22, 1, 0.36, 1] });
    });
  }
  $('[data-d-prev]').addEventListener('click', function () { step(-1); });
  $('[data-d-next]').addEventListener('click', function () { step(1); });
  dialog.addEventListener('keydown', function (e) { if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1); });
  dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('close', function () { (lastFocus && lastFocus.focus ? lastFocus : deck).focus({ preventScroll: true }); });
  $('[data-qs-share]').addEventListener('click', function () {
    var q = shown || view[idx], u = location.origin + '/quotes/' + q.slug, status = $('.qs-d-status');
    track('share', { network: navigator.share ? 'native' : 'copy', slug: q.slug });
    if (navigator.share) navigator.share({ title: 'A thought from ' + q.dateText, url: u }).catch(function () {});
    else if (navigator.clipboard) navigator.clipboard.writeText(u).then(function () { status.textContent = 'Link copied'; }, function () { status.textContent = u; });
    else status.textContent = u;
  });

  apply();
  if (!reduce) (window.requestIdleCallback || setTimeout)(function () { loadMotion().then(function (m) { M = m; }, function () {}); });
})();
