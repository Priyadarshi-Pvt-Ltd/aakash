/* aakashpriyadarshi.com — progressive enhancement only. Every page works without this file. */
(function () {
  'use strict';
  var doc = document, root = doc.documentElement, ss = safeStore(window.sessionStorage), ls = safeStore(window.localStorage);
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function safeStore(s) {
    return { get: function (k) { try { return s.getItem(k); } catch (e) { return null; } },
             set: function (k, v) { try { s.setItem(k, v); } catch (e) {} },
             del: function (k) { try { s.removeItem(k); } catch (e) {} } };
  }

  /* ---------- attribution: remember first UTM-tagged landing page this session ---------- */
  var q = new URLSearchParams(location.search), utm = {};
  ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].forEach(function (k) { if (q.get(k)) utm[k] = q.get(k).slice(0, 100); });
  if (Object.keys(utm).length && !ss.get('ap_landing')) ss.set('ap_landing', JSON.stringify({ url: location.href.slice(0, 500), utm: utm }));
  if (!ss.get('ap_landing') && doc.referrer && doc.referrer.indexOf(location.host) === -1) ss.set('ap_landing', JSON.stringify({ url: location.href.slice(0, 500), ref: doc.referrer.slice(0, 300), utm: {} }));
  function landing() { try { return JSON.parse(ss.get('ap_landing') || '{}'); } catch (e) { return {}; } }

  /* ---------- analytics: own endpoint + optional providers configured in site.json ---------- */
  function track(name, props) {
    var l = landing(), body = JSON.stringify({ name: name, path: location.pathname, props: props || {}, utm: l.utm || {}, ref: l.ref || '' });
    try { if (navigator.sendBeacon) navigator.sendBeacon('/api/event', new Blob([body], { type: 'application/json' })); else fetch('/api/event', { method: 'POST', body: body, headers: { 'Content-Type': 'application/json' }, keepalive: true }); } catch (e) {}
    try { if (window.posthog && posthog.capture) posthog.capture(name, props); } catch (e) {}
    try { if (window.gtag) gtag('event', name, props); } catch (e) {}
  }
  window.apTrack = track;
  doc.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    var kind = a.getAttribute('data-track');
    if (kind) track(kind, { label: a.getAttribute('data-label') || a.textContent.trim().slice(0, 60), href: a.href });
    else if (a.host && a.host !== location.host) track('outbound_click', { href: a.href });
  });

  /* ---------- mobile menu ---------- */
  var header = doc.querySelector('.site-header'), menuBtn = doc.querySelector('.menu-btn');
  if (header && menuBtn) {
    menuBtn.addEventListener('click', function () {
      var open = header.classList.toggle('open');
      menuBtn.setAttribute('aria-expanded', String(open));
      menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    });
    doc.addEventListener('keydown', function (e) { if (e.key === 'Escape' && header.classList.contains('open')) { menuBtn.click(); menuBtn.focus(); } });
    header.querySelectorAll('.nav-links a').forEach(function (a) { a.addEventListener('click', function () { if (header.classList.contains('open')) menuBtn.click(); }); });
  }

  /* ---------- animated identity switch between / and /developer ---------- */
  var LABEL = { author: 'Author.', developer: '</developer>' };
  function wipe(cls, mode, text) {
    var w = doc.createElement('div'); w.className = 'wipe ' + cls + ' to-' + mode; w.setAttribute('aria-hidden', 'true');
    var p = doc.createElement('p'); p.textContent = text; w.appendChild(p); doc.body.appendChild(w); return w;
  }
  doc.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[data-mode-link]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    var mode = a.getAttribute('data-mode-link');
    if (mode === root.getAttribute('data-mode') && a.pathname === location.pathname) { e.preventDefault(); return; }
    track('mode_switch', { to: mode });
    if (reduce) return;
    e.preventDefault();
    ss.set('ap_wipe', mode);
    wipe('cover', mode, LABEL[mode] || '');
    setTimeout(function () { location.href = a.href; }, 560);
  });
  var pending = ss.get('ap_wipe');
  if (pending) {
    ss.del('ap_wipe');
    if (!reduce) { var w = wipe('reveal', pending, ''); setTimeout(function () { w.remove(); }, 900); }
  }
  window.addEventListener('pageshow', function (e) { if (e.persisted) doc.querySelectorAll('.wipe').forEach(function (w) { w.remove(); }); });

  /* ---------- newsletter / signed copy forms ---------- */
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  doc.querySelectorAll('form[data-signup]').forEach(function (form) {
    var status = form.querySelector('.form-status'), btn = form.querySelector('button[type=submit]'), email = form.querySelector('input[type=email]');
    var started = false;
    form.addEventListener('focusin', function () { if (!started) { started = true; track('signup_start', { form: form.getAttribute('data-signup') }); } });
    function say(state, msg) { status.setAttribute('data-state', state); status.textContent = msg; }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (form.classList.contains('is-loading')) return;
      var val = (email.value || '').trim();
      if (!EMAIL.test(val) || val.length > 254) { email.setAttribute('aria-invalid', 'true'); email.focus(); say('error', 'Please enter a valid email address.'); return; }
      email.removeAttribute('aria-invalid');
      var consent = form.querySelector('input[name=consent]');
      if (consent && !consent.checked) { consent.focus(); say('error', 'Please tick the box to agree to receive emails.'); return; }
      var interests = [].slice.call(form.querySelectorAll('input[name=interest]:checked')).map(function (i) { return i.value; });
      var hidden = [].slice.call(form.querySelectorAll('input[name=interest][type=hidden]')).map(function (i) { return i.value; });
      var fname = form.querySelector('input[name=first_name]'), hp = form.querySelector('input[name=website]');
      var l = landing();
      form.classList.add('is-loading'); btn.setAttribute('aria-disabled', 'true'); say('loading', 'Sending…');
      fetch('/api/subscribe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: val, first_name: fname ? fname.value.trim().slice(0, 60) : '', interests: interests.concat(hidden), consent: !!(consent && consent.checked), website: hp ? hp.value : '', form: form.getAttribute('data-signup'), page: location.pathname, landing: l.url || location.href, ref: l.ref || '' })
      }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (res) {
          if (res.ok && res.j.ok) {
            say('success', res.j.message || 'Almost there. Please check your inbox and confirm your subscription.');
            form.querySelectorAll('input,button').forEach(function (el) { if (el.type !== 'hidden') el.disabled = true; });
            track('signup_success', { form: form.getAttribute('data-signup'), interests: interests.join(',') });
          } else {
            say('error', (res.j && res.j.error) || 'Something went wrong. Please try again in a moment.');
            track('signup_error', { form: form.getAttribute('data-signup'), code: (res.j && res.j.code) || 'unknown' });
          }
        })
        .catch(function () { say('error', 'Could not reach the server. Check your connection and try again.'); })
        .then(function () { form.classList.remove('is-loading'); btn.removeAttribute('aria-disabled'); });
    });
  });

  /* ---------- project filters ---------- */
  var filters = doc.querySelector('.filters');
  if (filters) {
    var items = doc.querySelectorAll('.proj'), count = doc.querySelector('[data-count]');
    filters.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      filters.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
      var f = b.getAttribute('data-filter'), n = 0;
      items.forEach(function (it) { var show = f === 'all' || it.getAttribute('data-tags').split(' ').indexOf(f) > -1; it.hidden = !show; if (show) n++; });
      if (count) count.textContent = n + (n === 1 ? ' project' : ' projects');
      track('project_filter', { filter: f });
    });
  }

  /* ---------- reader ---------- */
  var reader = doc.querySelector('.reader');
  if (reader) {
    var text = reader.querySelector('.reader-text'), bar = reader.querySelector('.reader-progress');
    var size = parseInt(ls.get('ap_r_size') || '20', 10), theme = ls.get('ap_r_theme') || 'light', sent = {};
    function apply() {
      reader.style.setProperty('--r-size', size + 'px'); reader.setAttribute('data-theme', theme);
      reader.querySelectorAll('[data-theme-btn]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-theme-btn') === theme)); });
      ls.set('ap_r_size', size); ls.set('ap_r_theme', theme);
    }
    reader.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-size')) { size = Math.max(16, Math.min(28, size + parseInt(b.getAttribute('data-size'), 10))); apply(); }
      if (b.hasAttribute('data-theme-btn')) { theme = b.getAttribute('data-theme-btn'); apply(); }
    });
    apply();
    if (text && text.querySelector('p')) {
      track('excerpt_open', {});
      var tick = false;
      window.addEventListener('scroll', function () {
        if (tick) return; tick = true;
        requestAnimationFrame(function () {
          tick = false;
          var r = text.getBoundingClientRect(), h = r.height - innerHeight, pct = h > 0 ? Math.min(1, Math.max(0, -r.top / h)) : 1;
          if (bar) bar.style.transform = 'scaleX(' + pct + ')';
          [25, 50, 75, 100].forEach(function (m) { if (pct * 100 >= m - 1 && !sent[m]) { sent[m] = 1; track('excerpt_progress', { percent: m }); } });
        });
      }, { passive: true });
    }
  }
})();
