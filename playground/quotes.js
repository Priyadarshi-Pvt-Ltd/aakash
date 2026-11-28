/* Concept 2: card stack with spring drag. The archive list is the accessible, animation-free baseline;
   the stack is an enhancement. Motion is only used for physics (drag release, fling); reflow is CSS. */
(function () {
  'use strict';
  var SITE = 'https://aakashpriyadarshi.com';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var deckWrap = $('.q-deck-wrap'), deck = $('.q-deck'), list = $('.q-list'), count = $('.q-count'), pos = $('.q-pos');
  var yearBox = $('[data-filter="year"]'), themeSel = $('[data-filter="theme"]'), dialog = $('.q-dialog');
  var all = [], view = [], idx = 0, cards = [], M = null, filters = { year: '', theme: '' };
  var reduce = PG.reducedMotion();
  var fmt = function (d) { return new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }); };
  var url = function (q) { return SITE + '/quotes/' + q.slug; };
  var linesHtml = function (q) { return q.lines.map(function (l) { return '<p>' + PG.esc(l) + '</p>'; }).join(''); };
  var TILT = [0, -2.2, 1.6, -1.2];

  PG.data('/playground/data/quotes.json').then(function (data) {
    all = data.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var years = Array.from(new Set(all.map(function (q) { return q.date.slice(0, 4); })));
    years.forEach(function (y) { yearBox.insertAdjacentHTML('beforeend', '<button type="button" data-value="' + y + '" aria-pressed="false">' + y + '</button>'); });
    Array.from(new Set(all.map(function (q) { return q.theme; }))).sort().forEach(function (t) { themeSel.insertAdjacentHTML('beforeend', '<option>' + PG.esc(t) + '</option>'); });
    deckWrap.hidden = false;
    apply();
    if (!reduce) PG.idle(function () { PG.loadMotion().then(function (m) { M = m; }); });
  });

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
    list.innerHTML = view.map(function (q) {
      return '<li><a href="' + url(q) + '"><span class="l-date">' + fmt(q.date) + '</span><span class="l-theme">' + PG.esc(q.theme) + '</span><span class="l-text">' + PG.esc(q.lines.join(' ')) + '</span></a></li>';
    }).join('') || '<li class="pg-note">No thoughts match these filters.</li>';
    buildDeck();
  }

  function buildDeck() {
    deck.innerHTML = '';
    cards = view.map(function (q, i) {
      var c = document.createElement('div');
      c.className = 'q-card';
      c.innerHTML = '<div class="c-top"><span class="c-date">' + fmt(q.date) + '</span><span class="c-theme">' + PG.esc(q.theme) + '</span></div><div class="c-mark" aria-hidden="true">“</div><div class="c-lines">' + linesHtml(q) + '</div><div class="c-foot"><span>' + PG.esc(q.platform || '') + '</span><span>Read in full ↗</span></div>';
      deck.appendChild(c);
      return c;
    });
    layout();
  }

  function layout() {
    var n = cards.length;
    deckWrap.querySelectorAll('.q-btn').forEach(function (b) { b.disabled = n < 1 || (n < 2 && !b.hasAttribute('data-open')); });
    pos.textContent = n ? (idx + 1) + ' / ' + n : '0 / 0';
    cards.forEach(function (c, i) {
      var d = (i - idx + n) % n;
      c.style.setProperty('--i', String(Math.min(d, 3)));
      c.style.setProperty('--r', String(TILT[Math.min(d, 3)]));
      if (d > 3) c.dataset.depth = 'hidden'; else delete c.dataset.depth;
      if (d === 0) {
        c.dataset.top = '';
        c.setAttribute('role', 'button');
        c.setAttribute('aria-label', 'Thought from ' + fmt(view[i].date) + ': ' + view[i].lines.join(' ') + '. Press Enter to read in full.');
        c.removeAttribute('aria-hidden');
      } else {
        delete c.dataset.top; c.removeAttribute('role'); c.removeAttribute('aria-label'); c.setAttribute('aria-hidden', 'true');
      }
    });
  }

  function go(step) { if (cards.length < 2) return; idx = (idx + step + cards.length) % cards.length; layout(); }
  var setX = function (c, x) { c.style.transform = 'translateX(' + x + 'px) rotate(' + (x * 0.045) + 'deg)'; };

  // Fling the top card away, then send it to the back of the stack.
  function fling(c, from, dir, velocity) {
    if (reduce || !M) { c.classList.remove('dragging'); c.style.transform = ''; return go(1); }
    c.classList.add('dragging');
    var target = dir * Math.max(deck.offsetWidth * 1.15, 520);
    M.animate(from, target, { duration: 0.42, ease: [0.2, 0.75, 0.25, 1], onUpdate: function (x) { setX(c, x); c.style.opacity = String(1 - Math.min(Math.abs(x) / Math.abs(target), 1) * 0.9); },
      onComplete: function () { c.classList.add('dragging'); c.style.transform = ''; c.style.opacity = ''; go(1); requestAnimationFrame(function () { requestAnimationFrame(function () { c.classList.remove('dragging'); }); }); } });
  }
  function springBack(c, from, velocity) {
    if (reduce || !M) { c.classList.remove('dragging'); c.style.transform = ''; return; }
    M.animate(from, 0, { type: M.spring, stiffness: 520, damping: 26, velocity: velocity, onUpdate: function (x) { setX(c, x); }, onComplete: function () { c.style.transform = ''; c.classList.remove('dragging'); } });
  }

  // Pointer drag (mouse, pen, touch). Vertical scrolling still works because the deck uses touch-action: pan-y.
  var drag = null;
  deck.addEventListener('pointerdown', function (e) {
    var c = e.target.closest('.q-card[data-top]'); if (!c || e.button > 0) return;
    drag = { c: c, x0: e.clientX, x: e.clientX, t: performance.now(), v: 0, moved: false };
    c.setPointerCapture(e.pointerId); c.classList.add('dragging');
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
    var d = drag; drag = null;
    var dx = (e.clientX || d.x) - d.x0;
    if (!d.moved) { d.c.classList.remove('dragging'); d.c.style.transform = ''; return openDialog(idx); }
    if (Math.abs(dx) > 110 || (Math.abs(d.v) > 650 && Math.abs(dx) > 40)) fling(d.c, dx, Math.sign(dx || d.v), d.v);
    else springBack(d.c, dx, d.v);
  }
  deck.addEventListener('pointerup', release);
  deck.addEventListener('pointercancel', release);

  deck.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDialog(idx); }
  });
  function next() { var c = cards[idx]; if (c && cards.length > 1) fling(c, 0, 1, 0); }
  $('[data-next]').addEventListener('click', next);
  $('[data-prev]').addEventListener('click', function () { go(-1); });
  $('[data-open]').addEventListener('click', function () { openDialog(idx); });

  // Reading view
  function fill(i) {
    var q = view[i];
    $('.q-d-theme').textContent = q.theme;
    $('.q-d-date').textContent = fmt(q.date);
    $('.q-d-lines').innerHTML = linesHtml(q);
    $('.q-d-platform').textContent = q.platform || 'Not recorded';
    var srcRow = $('.q-d-src-row');
    srcRow.hidden = !q.source;
    if (q.source) $('.q-d-src').innerHTML = '<a href="' + PG.esc(q.source) + '" rel="noopener">Original post</a>';
    var link = $('.q-d-link'); link.href = url(q); link.textContent = '/quotes/' + q.slug;
    $('.q-d-related').textContent = q.relatedCount ? q.relatedCount + (q.relatedCount === 1 ? ' essay' : ' essays') + ', unpublished. Links appear once each essay is published.' : 'None';
    var r = $('.q-d-reflect'); r.hidden = !q.reflection; $('p', r).textContent = q.reflection || '';
    $('.q-d-noreflect').hidden = !!q.reflection;
    $('.q-d-status').textContent = '';
  }
  function openDialog(i) {
    if (!view.length) return;
    fill(i);
    dialog.showModal();
    if (!reduce && M) M.animate(dialog, { opacity: [0, 1], transform: ['translateY(18px) scale(.97)', 'translateY(0px) scale(1)'] }, { type: M.spring, stiffness: 380, damping: 32 });
  }
  function step(dir) {
    go(dir);
    if (reduce || !M) return fill(idx);
    var body = $('.q-d-lines');
    M.animate(body, { opacity: [1, 0], transform: ['translateX(0px)', 'translateX(' + (-dir * 24) + 'px)'] }, { duration: 0.16 }).then(function () {
      fill(idx);
      M.animate(body, { opacity: [0, 1], transform: ['translateX(' + (dir * 24) + 'px)', 'translateX(0px)'] }, { duration: 0.3, ease: [0.22, 1, 0.36, 1] });
    });
  }
  $('[data-d-prev]').addEventListener('click', function () { step(-1); });
  $('[data-d-next]').addEventListener('click', function () { step(1); });
  dialog.addEventListener('keydown', function (e) { if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1); });
  dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('close', function () { deck.focus({ preventScroll: true }); });
  $('[data-share]').addEventListener('click', function () {
    var q = view[idx], u = url(q), status = $('.q-d-status');
    if (navigator.share) navigator.share({ title: 'A thought from ' + fmt(q.date), url: u }).catch(function () {});
    else if (navigator.clipboard) navigator.clipboard.writeText(u).then(function () { status.textContent = 'Link copied'; }, function () { status.textContent = u; });
    else status.textContent = u;
  });
})();
