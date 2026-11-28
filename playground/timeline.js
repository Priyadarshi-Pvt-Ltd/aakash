/* Concept 1: scroll-linked golden timeline. Native scrolling only (no hijacking). Headings are never hidden. */
(function () {
  'use strict';
  var tl = document.querySelector('.tl');
  if (!tl) return;
  var chapters = Array.prototype.slice.call(document.querySelectorAll('.tl-ch'));
  var links = Array.prototype.slice.call(document.querySelectorAll('.tl-index a'));

  // Chapter index: highlight the chapter nearest the middle of the screen (works with or without motion).
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      links.forEach(function (a) { if (a.getAttribute('href') === '#' + e.target.id) a.setAttribute('aria-current', 'step'); else a.removeAttribute('aria-current'); });
    });
  }, { rootMargin: '-45% 0px -45% 0px' });
  chapters.forEach(function (c) { io.observe(c); });

  if (PG.reducedMotion()) {
    chapters.forEach(function (c) { c.classList.add('tl-static'); });
    return; // full line, lit dots, no reveals, no parallax
  }

  var line = tl.querySelector('.tl-line span');
  line.style.transform = 'scaleY(0)';
  document.documentElement.classList.add('tl-anim');
  var ease = [0.22, 1, 0.36, 1];

  // Only content that starts below the fold is prepared for a reveal, so nothing visible on load is delayed.
  var below = function (el) { return el.getBoundingClientRect().top > window.innerHeight * 0.9; };
  var pending = [];
  chapters.forEach(function (c) {
    c.querySelectorAll('.tl-body, .tl-media').forEach(function (el) {
      if (below(el)) { el.style.opacity = '0'; el.style.transform = 'translateY(28px)'; pending.push(el); }
    });
  });

  PG.loadMotion().then(function (M) {
    // The golden line draws as the reader moves through the chapters.
    M.scroll(M.animate(line, { scaleY: [0, 1] }, { ease: 'linear' }), { target: tl, offset: ['start 65%', 'end 65%'] });

    chapters.forEach(function (c) {
      M.inView(c, function () {
        c.classList.add('is-on');
        var els = Array.prototype.filter.call(c.querySelectorAll('.tl-body, .tl-media'), function (el) { return pending.indexOf(el) > -1; });
        if (els.length) M.animate(els, { opacity: [0, 1], transform: ['translateY(28px)', 'translateY(0px)'] }, { duration: 0.9, delay: M.stagger(0.09), ease: ease });
        var frame = c.querySelector('.tl-photo .tl-frame, .tl-book .tl-frame, .tl-type .tl-frame');
        if (frame && pending.indexOf(c.querySelector('.tl-media')) > -1) M.animate(frame, { clipPath: ['inset(14% 8% 14% 8% round 18px)', 'inset(0% 0% 0% 0% round 18px)'] }, { duration: 1.2, ease: ease });
      }, { amount: 0.3 });
    });

    // Subtle parallax inside photo frames (the frame stays put; the image drifts a few percent).
    document.querySelectorAll('.tl-photo .tl-frame').forEach(function (frame) {
      var img = frame.querySelector('img');
      M.scroll(M.animate(img, { transform: ['scale(1.14) translateY(-5%)', 'scale(1.14) translateY(5%)'] }, { ease: 'linear' }), { target: frame, offset: ['start end', 'end start'] });
    });
  }).catch(function () {
    // If the module fails to load, show everything.
    pending.forEach(function (el) { el.style.opacity = ''; el.style.transform = ''; });
    line.style.transform = '';
    chapters.forEach(function (c) { c.classList.add('tl-static'); });
  });
})();
