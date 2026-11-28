/* Playground helpers shared by every concept. No inline scripts (the production CSP forbids them). */
(function () {
  'use strict';
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var motion = null;
  window.PG = {
    reducedMotion: function () { return reduce.matches || document.documentElement.hasAttribute('data-force-reduce'); },
    // Motion is loaded lazily, after first paint, and never when reduced motion is requested.
    loadMotion: function () {
      if (window.Motion) return Promise.resolve(window.Motion);
      if (motion) return motion;
      motion = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = '/playground/vendor/motion-14.14.0.min.js';
        s.onload = function () { resolve(window.Motion); };
        s.onerror = reject;
        document.head.appendChild(s);
      });
      return motion;
    },
    data: function (url) {
      if (window.__PG_DATA && window.__PG_DATA[url]) return Promise.resolve(window.__PG_DATA[url]);
      return fetch(url).then(function (r) { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); });
    },
    idle: function (fn) { (window.requestIdleCallback || function (f) { return setTimeout(f, 1); })(fn); },
    esc: function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  };
  // A "reduce motion" switch in the playground bar lets the author compare both experiences without changing OS settings.
  document.addEventListener('DOMContentLoaded', function () {
    var t = document.querySelector('[data-pg-reduce]');
    if (!t) return;
    t.setAttribute('aria-pressed', String(PG.reducedMotion()));
    t.addEventListener('click', function () {
      var on = !document.documentElement.hasAttribute('data-force-reduce');
      try { on ? sessionStorage.setItem('pg-reduce', '1') : sessionStorage.removeItem('pg-reduce'); } catch (e) {}
      location.reload();
    });
  });
  try { if (sessionStorage.getItem('pg-reduce')) document.documentElement.setAttribute('data-force-reduce', ''); } catch (e) {}
})();
