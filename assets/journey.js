/* A decade in the making: scroll-linked golden timeline. Native scrolling only (no hijacking); headings are never
   hidden; everything is visible without JavaScript or with reduced motion. Motion is loaded lazily. */
(function () {
  'use strict';
  var tl = document.querySelector('.tl');
  if (!tl) return;
  var chapters = Array.prototype.slice.call(document.querySelectorAll('.tl-ch'));
  var links = Array.prototype.slice.call(document.querySelectorAll('.tl-index a'));
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      links.forEach(function (a) { if (a.getAttribute('href') === '#' + e.target.id) a.setAttribute('aria-current', 'step'); else a.removeAttribute('aria-current'); });
    });
  }, { rootMargin: '-45% 0px -45% 0px' });
  chapters.forEach(function (c) { io.observe(c); });

  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) { chapters.forEach(function (c) { c.classList.add('tl-static'); }); return; }

  var line = tl.querySelector('.tl-line span'), ease = [0.22, 1, 0.36, 1];
  line.style.transform = 'scaleY(0)';
  var below = function (el) { return el.getBoundingClientRect().top > window.innerHeight * 0.9; };
  var pending = [];
  chapters.forEach(function (c) {
    c.querySelectorAll('.tl-body, .tl-media').forEach(function (el) {
      if (below(el)) { el.style.opacity = '0'; el.style.transform = 'translateY(28px)'; pending.push(el); }
    });
  });
  function showAll() {
    pending.forEach(function (el) { el.style.opacity = ''; el.style.transform = ''; });
    line.style.transform = '';
    chapters.forEach(function (c) { c.classList.add('tl-static'); });
  }
  // Fallback independent of IntersectionObserver: anything that is on screen, or that the reader has scrolled past,
  // is always shown, even if the observer never fires (a hidden or non-rendering view, an old browser, a failed module).
  function sweep() {
    for (var i = pending.length - 1; i >= 0; i--) {
      var el = pending[i];
      if (el.getBoundingClientRect().top < window.innerHeight * 0.95) {
        el.style.transition = 'opacity .6s, transform .6s'; el.style.opacity = ''; el.style.transform = '';
        var ch = el.closest('.tl-ch'); if (ch) ch.classList.add('is-on');
        pending.splice(i, 1);
      }
    }
  }
  var ticking = false;
  window.addEventListener('scroll', function () { if (ticking) return; ticking = true; requestAnimationFrame(function () { ticking = false; sweep(); }); }, { passive: true });
  var sweepTimer = setInterval(function () { sweep(); if (!pending.length) clearInterval(sweepTimer); }, 1000);
  var src = tl.getAttribute('data-motion');
  new Promise(function (res, rej) {
    if (window.Motion) return res(window.Motion);
    var s = document.createElement('script'); s.src = src; s.onload = function () { res(window.Motion); }; s.onerror = rej; document.head.appendChild(s);
  }).then(function (M) {
    M.scroll(M.animate(line, { scaleY: [0, 1] }, { ease: 'linear' }), { target: tl, offset: ['start 65%', 'end 65%'] });
    var lineBox = line.parentNode; lineBox.classList.add('has-tip');
    M.scroll(function (p) { lineBox.style.setProperty('--p', (typeof p === 'number' ? p : 0).toFixed(4)); }, { target: tl, offset: ['start 65%', 'end 65%'] });
    chapters.forEach(function (c) {
      M.inView(c, function () {
        c.classList.add('is-on');
        var els = Array.prototype.filter.call(c.querySelectorAll('.tl-body, .tl-media'), function (el) { return pending.indexOf(el) > -1; });
        els.forEach(function (el) { pending.splice(pending.indexOf(el), 1); });
        if (els.length) M.animate(els, { opacity: [0, 1], transform: ['translateY(28px)', 'translateY(0px)'] }, { duration: 0.9, delay: M.stagger(0.09), ease: ease });
        var frame = c.querySelector('.tl-photo .tl-frame, .tl-book .tl-frame, .tl-type .tl-frame');
        if (frame && els.indexOf(c.querySelector('.tl-media')) > -1) M.animate(frame, { clipPath: ['inset(14% 8% 14% 8% round 18px)', 'inset(0% 0% 0% 0% round 18px)'] }, { duration: 1.2, ease: ease });
      }, { amount: 0.3 });
    });
    document.querySelectorAll('.tl-photo:not(.tl-print) .tl-frame').forEach(function (frame) {
      var img = frame.querySelector('img');
      M.scroll(M.animate(img, { transform: ['scale(1.14) translateY(-5%)', 'scale(1.14) translateY(5%)'] }, { ease: 'linear' }), { target: frame, offset: ['start end', 'end start'] });
    });
  }).catch(showAll);
  // Safety net: if Motion never arrives, never leave content hidden.
  setTimeout(function () { if (!window.Motion) showAll(); }, 6000);
})();
