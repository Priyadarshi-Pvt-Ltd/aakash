/* Private admin area: the sign-in form and the email signature maker. Loaded only on admin pages. */
(function () {
  'use strict';
  var doc = document;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var store = {
    get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { window.localStorage.removeItem(k); } catch (e) {} }
  };

  /* ---------- sign-in: email and password; a code by email only to set or reset the password ---------- */
  var login = doc.querySelector('[data-adm-login]');
  if (login) {
    var codeForm = doc.querySelector('[data-adm-code]'), setForm = doc.querySelector('[data-adm-setpw]');
    var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    var mount = function (f) { return window.apTsMount ? window.apTsMount(f) : { get: function () { return Promise.resolve(''); }, reset: function () {} }; };
    var lts = mount(login), cts = mount(codeForm);
    var title = doc.querySelector('[data-auth-title]'), lede = doc.querySelector('[data-auth-lede]');
    var VIEWS = {
      login: [login, 'Partner sign in', 'Use the email address you joined with.'],
      code: [codeForm, 'Get a code', 'Enter the email linked to your account to get a 6-digit code for setting or resetting your password.'],
      'have-code': [setForm, 'Set your password', 'Enter the code from your email and choose a password. The code expires after 10 minutes.']
    };
    // One address across the three forms: whatever is typed in the form being left is carried into the next one.
    var show = function (v) {
      var email = ([login, codeForm, setForm].filter(function (f) { return !f.hidden; })[0] || login).email.value.trim();
      [login, codeForm, setForm].forEach(function (f) { f.hidden = f !== VIEWS[v][0]; });
      title.textContent = VIEWS[v][1]; lede.textContent = VIEWS[v][2];
      var f = VIEWS[v][0]; if (email) f.email.value = email;
      var fs = f.querySelector('.form-status'); if (fs) { fs.dataset.state = ''; fs.textContent = ''; } // no message left over from an earlier visit
      (f.email.value ? (f.code || f.password || f.email) : f.email).focus();
    };
    doc.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-auth-go]'); if (b) { e.preventDefault(); show(b.getAttribute('data-auth-go')); } });
    doc.querySelectorAll('[data-auth-reveal]').forEach(function (button) {
      var password = doc.getElementById(button.getAttribute('aria-controls'));
      button.hidden = false;
      button.addEventListener('click', function () {
        var reveal = password.type === 'password';
        password.type = reveal ? 'text' : 'password';
        button.textContent = reveal ? 'Hide' : 'Show';
        button.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
      });
    });
    var send = function (form, url, body, btnText) {
      var st = form.querySelector('.form-status'), btn = form.querySelector('button[type=submit]'), label = btn.textContent;
      btn.disabled = true; btn.textContent = btnText; st.dataset.state = ''; st.textContent = '';
      return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); })
        .catch(function () { return { ok: false, j: { error: 'Could not reach the server. Please try again.' } }; })
        .then(function (res) {
          btn.disabled = false; btn.textContent = label;
          if (res.ok && res.j.home) { st.dataset.state = 'success'; st.textContent = 'Signed in. Opening…'; location.assign(res.j.home); return res; }
          st.dataset.state = res.ok ? 'success' : 'error';
          st.textContent = (res.j && (res.j.message || res.j.error)) || (res.ok ? 'Done.' : 'Something went wrong. Please try again.');
          return res;
        });
    };
    var bad = function (form, msg) { var st = form.querySelector('.form-status'); st.dataset.state = 'error'; st.textContent = msg; };
    // One request at a time per form, including while the Turnstile token is still coming.
    var loginBusy = false, codeBusy = false;
    login.addEventListener('submit', function (e) {
      e.preventDefault();
      if (loginBusy) return;
      var email = login.email.value.trim(), pw = login.password.value;
      if (!EMAIL_RE.test(email)) return bad(login, 'Please enter a valid email address.');
      if (!pw) return bad(login, 'Please enter your password.');
      loginBusy = true; login.querySelector('button[type=submit]').disabled = true;
      lts.get().then(function (tok) { return send(login, '/api/auth/login', { email: email, password: pw, turnstile: tok }, 'Signing in…'); })
        .then(function () { loginBusy = false; lts.reset(); });
    });
    codeForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (codeBusy) return;
      var email = codeForm.email.value.trim();
      if (!EMAIL_RE.test(email)) return bad(codeForm, 'Please enter a valid email address.');
      codeBusy = true; codeForm.querySelector('button[type=submit]').disabled = true;
      cts.get().then(function (tok) { return send(codeForm, '/api/auth/code', { email: email, turnstile: tok }, 'Sending…'); })
        .then(function (res) {
          codeBusy = false; cts.reset();
          // Move on to the code step only if the person is still on this form, with the address the code was sent to
          // (not if they went back, or changed the address, while it was being sent).
          if (res && res.ok && !codeForm.hidden && codeForm.email.value.trim() === email) { setForm.email.value = email; var msg = res.j.message; show('have-code'); var st = setForm.querySelector('.form-status'); st.dataset.state = 'success'; st.textContent = msg; }
          else if (res && res.ok && !codeForm.hidden) { var cs = codeForm.querySelector('.form-status'); cs.dataset.state = 'error'; cs.textContent = 'The address changed while the code was being sent. Send a code to the new address.'; }
        });
    });
    var setBusy = false;
    setForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (setBusy) return;
      var email = setForm.email.value.trim(), code = setForm.code.value.replace(/\s/g, ''), pw = setForm.password.value;
      if (!EMAIL_RE.test(email)) return bad(setForm, 'Please enter a valid email address.');
      if (!/^\d{6}$/.test(code)) return bad(setForm, 'Please enter the 6-digit code from the email.');
      if (pw.length < 10) return bad(setForm, 'Please choose a password of at least 10 characters.');
      setBusy = true;
      send(setForm, '/api/auth/password', { email: email, code: code, password: pw }, 'Saving…').then(function () { setBusy = false; });
    });
    // The buttons start disabled in the HTML (so nothing can be sent before this script is ready); enable them now.
    [login, codeForm, setForm].forEach(function (f) { f.querySelector('button[type=submit]').disabled = false; });
  }

  /* ---------- email signature maker ---------- */
  var root = doc.querySelector('[data-sig]');
  if (!root) return;
  var D = JSON.parse(doc.getElementById('sig-defaults').textContent);
  var form = root.querySelector('[data-sig-form]'), preview = root.querySelector('[data-sig-preview]'), sigStatus = root.querySelector('[data-sig-status]');
  var KEY = 'ap_sig_v1';
  var THEMES = { gold: { rule: '#E2B267', accent: '#9A6A1E', sep: '#C9B08A' }, teal: { rule: '#3CC7A8', accent: '#0E7F6B', sep: '#9CCFC3' } };
  var LINKS = [['instagram', 'Instagram'], ['linkedin', 'LinkedIn'], ['facebook', 'Facebook'], ['github', 'GitHub'], ['book', 'The book']];
  var PRESETS = {
    author: { name: D.name, line1: 'Author of ', line1i: D.bookTitle, line2: 'Debut novella · ' + D.release, quote: 'What we carry, and never let anyone see.',
      website: D.website, email: D.email, phone: '', photo: 'author', theme: 'gold', l_instagram: true, l_linkedin: true, l_facebook: true, l_github: false, l_book: true },
    developer: { name: D.name, line1: 'AI engineer · full-stack developer', line1i: '', line2: '', quote: '',
      website: D.website + '/developer', email: D.email, phone: '', photo: 'author', theme: 'teal', l_instagram: false, l_linkedin: true, l_facebook: false, l_github: true, l_book: false }
  };
  var url = function (v) { v = String(v || '').trim(); if (!v) return ''; if (/^mailto:/i.test(v)) return v; if (!/^https?:\/\//i.test(v)) v = 'https://' + v; try { var u = new URL(v); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch (e) { return ''; } };
  var linkUrl = function (k) { return k === 'book' ? D.bookUrl : (D.links[k] || ''); };

  function read() {
    var v = {};
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name) return;
      if (el.type === 'checkbox') v[el.name] = el.checked;
      else if (el.type === 'radio') { if (el.checked) v[el.name] = el.value; }
      else v[el.name] = el.value;
    });
    return v;
  }
  function fill(v) {
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name || !(el.name in v)) return;
      if (el.type === 'checkbox') el.checked = !!v[el.name];
      else if (el.type === 'radio') el.checked = el.value === v[el.name];
      else el.value = v[el.name];
    });
  }

  function html(v) {
    var t = THEMES[v.theme] || THEMES.gold, serif = "Georgia,'Times New Roman',serif", sans = 'Arial,Helvetica,sans-serif';
    var img = v.photo === 'author'
      ? '<a href="' + esc(url(v.website) || D.bookUrl) + '" style="text-decoration:none"><img src="' + esc(D.photos.author) + '" width="80" height="80" alt="' + esc(v.name) + '" style="display:block;width:80px;height:80px;border:0;border-radius:40px"></a>'
      : v.photo === 'book'
        ? '<a href="' + esc(D.bookUrl) + '" style="text-decoration:none"><img src="' + esc(D.photos.book) + '" width="72" height="102" alt="' + esc(D.bookTitle) + '" style="display:block;width:72px;height:102px;border:0;border-radius:2px 4px 4px 2px"></a>'
        : '';
    var sep = '<span style="color:' + t.sep + '">&nbsp;·&nbsp;</span>';
    var contact = [];
    var site = url(v.website);
    if (site) contact.push('<a href="' + esc(site) + '" style="color:#12141C;text-decoration:none;font-weight:bold">' + esc(String(v.website).replace(/^https?:\/\//, '')) + '</a>');
    if (v.email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email)) contact.push('<a href="mailto:' + esc(v.email) + '" style="color:#444;text-decoration:none">' + esc(v.email) + '</a>');
    if (v.phone && /^[+\d][\d\s()-]{5,}$/.test(v.phone)) contact.push('<a href="tel:' + esc(v.phone.replace(/[^\d+]/g, '')) + '" style="color:#444;text-decoration:none">' + esc(v.phone) + '</a>');
    var links = LINKS.filter(function (l) { return v['l_' + l[0]] && url(linkUrl(l[0])); }).map(function (l) { return '<a href="' + esc(url(linkUrl(l[0]))) + '" style="color:' + t.accent + ';text-decoration:none">' + l[1] + '</a>'; });
    var lines = '<div style="font-family:' + serif + ';font-size:19px;line-height:24px;color:#12141C">' + esc(v.name) + '</div>';
    if (v.line1 || v.line1i) lines += '<div style="font-family:' + sans + ';font-size:13px;line-height:20px;color:#444">' + esc(v.line1) + (v.line1i ? '<i style="font-family:' + serif + '">' + esc(v.line1i) + '</i>' : '') + '</div>';
    if (v.line2) lines += '<div style="font-family:' + sans + ';font-size:12px;line-height:18px;color:#777">' + esc(v.line2) + '</div>';
    if (v.quote) lines += '<div style="font-family:' + serif + ';font-style:italic;font-size:13px;line-height:20px;color:' + t.accent + ';padding:8px 0">' + esc(v.quote) + '</div>';
    else lines += '<div style="height:8px;line-height:8px;font-size:1px">&nbsp;</div>';
    if (contact.length) lines += '<div style="font-family:' + sans + ';font-size:12px;line-height:19px;color:#444">' + contact.join('<span style="color:' + t.sep + '">&nbsp;|&nbsp;</span>') + '</div>';
    if (links.length) lines += '<div style="font-family:' + sans + ';font-size:12px;line-height:19px">' + links.join(sep) + '</div>';
    return '<table cellpadding="0" cellspacing="0" border="0" role="presentation" style="border-collapse:collapse;font-family:' + serif + ';color:#12141C"><tr>' +
      (img ? '<td valign="top" style="padding:2px 18px 0 0">' + img + '</td>' : '') +
      '<td valign="top" style="border-left:2px solid ' + t.rule + ';padding:0 0 0 18px">' + lines + '</td></tr></table>';
  }
  function text(v) {
    return [v.name, (v.line1 || '') + (v.line1i || ''), v.line2, [String(v.website || '').replace(/^https?:\/\//, ''), v.email, v.phone].filter(Boolean).join(' | ')].filter(function (x) { return x && x.trim(); }).join('\n');
  }

  function render() {
    var v = read();
    preview.innerHTML = html(v);
    store.set(KEY, JSON.stringify(v));
  }
  var say = function (msg, state) { sigStatus.dataset.state = state || ''; sigStatus.textContent = msg; };

  var saved = null; try { saved = JSON.parse(store.get(KEY) || 'null'); } catch (e) {}
  fill(Object.assign({}, PRESETS.author, saved || {}));
  render();
  form.addEventListener('input', render);
  form.addEventListener('change', render);
  form.addEventListener('submit', function (e) { e.preventDefault(); });
  root.querySelectorAll('[data-preset]').forEach(function (b) { b.addEventListener('click', function () { fill(PRESETS[b.getAttribute('data-preset')]); render(); say('Started from the ' + b.textContent + ' signature.', 'success'); }); });
  root.querySelector('[data-reset]').addEventListener('click', function () { store.del(KEY); fill(PRESETS.author); render(); say('Reset to the author signature.', 'success'); });

  function copyRich(h, t) {
    if (navigator.clipboard && window.ClipboardItem) {
      return navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([h], { type: 'text/html' }), 'text/plain': new Blob([t], { type: 'text/plain' }) })]);
    }
    // Fallback: select the rendered preview and copy it as the browser would.
    var range = doc.createRange(); range.selectNodeContents(preview);
    var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    var ok = doc.execCommand('copy'); sel.removeAllRanges();
    return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'));
  }
  root.querySelectorAll('[data-copy]').forEach(function (b) {
    b.addEventListener('click', function () {
      var v = read(), h = html(v);
      var p = b.getAttribute('data-copy') === 'rich' ? copyRich(h, text(v)) : (navigator.clipboard ? navigator.clipboard.writeText(h) : Promise.reject(new Error('no clipboard')));
      p.then(function () { say(b.getAttribute('data-copy') === 'rich' ? 'Copied. Paste it into Gmail’s signature box.' : 'HTML copied.', 'success'); },
        function () { say('Your browser blocked copying. Select the preview with your mouse and copy it instead.', 'error'); });
    });
  });
})();

/* Partner dashboard, admin orders and admin partners. Data comes from the JSON APIs; everything is escaped. */
(function () {
  'use strict';
  var doc = document;
  var $ = function (s, r) { return (r || doc).querySelector(s); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var inr = function (p) { var r = (p || 0) / 100; return '₹' + r.toLocaleString('en-IN', { minimumFractionDigits: r % 1 ? 2 : 0, maximumFractionDigits: 2 }); };
  var day = function (t) { return t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; };
  var when = function (t) { return t ? new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''; };
  var api = function (url, body) {
    return fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' } : { credentials: 'same-origin' })
      .then(function (r) { if (r.status === 401) { location.href = '/login'; return new Promise(function () {}); } return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); });
  };
  var say = function (el, state, text) { if (!el) return; el.dataset.state = state; el.textContent = text; };
  var statN = 0;
  var stat = function (label, value, hint) { return '<div class="adm-stat" style="--i:' + (statN++ % 8) + '"><p class="adm-stat-v" data-count="' + esc(value) + '">' + esc(value) + '</p><p class="adm-stat-l">' + esc(label) + '</p>' + (hint ? '<p class="adm-stat-h">' + esc(hint) + '</p>' : '') + '</div>'; };
  var copy = function (text, btn) {
    var done = function () { var t = btn.textContent; btn.textContent = 'Copied'; btn.classList.remove('copied'); void btn.offsetWidth; btn.classList.add('copied'); setTimeout(function () { btn.textContent = t; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () {}); else { var ta = doc.createElement('textarea'); ta.value = text; doc.body.appendChild(ta); ta.select(); try { doc.execCommand('copy'); done(); } catch (e) {} ta.remove(); }
  };
  // Numbers count up the first time a set of tiles appears; rows and cards arrive one after another.
  var counted = typeof WeakSet === 'function' ? new WeakSet() : null;
  var animateIn = function (root) {
    if (!root) return;
    Array.prototype.forEach.call(root.querySelectorAll('[data-count]'), function (el) { if (counted && counted.has(el)) return; if (counted) counted.add(el); if (window.apCountUp) window.apCountUp(el, el.getAttribute('data-count'), 900); });
    Array.prototype.forEach.call(root.querySelectorAll('tbody tr'), function (tr, i) { tr.style.setProperty('--i', i); });
    Array.prototype.forEach.call(root.querySelectorAll('.adm-code'), function (c, i) { c.style.setProperty('--i', i); });
  };
  var formData = function (f) { var d = {}; Array.prototype.forEach.call(f.elements, function (el) { if (!el.name) return; d[el.name] = el.type === 'checkbox' ? el.checked : el.value.trim(); }); return d; };

  var activityText = function (events) {
    return ['amazon', 'flipkart', 'ziffybees'].map(function (key) {
      return (key === 'ziffybees' ? 'Ziffybees' : key[0].toUpperCase() + key.slice(1)) + ' ' + (events[key] || 0);
    }).join(' · ');
  };
  var retailHistory = function (r) {
    return r.history.length ? '<ul class="adm-list">' + r.history.map(function (sale) {
      return '<li>' + esc([day(sale.at), sale.retailer, sale.code, sale.units + ' copies', sale.reversed_at ? 'Reversed ' + day(sale.reversed_at) : inr(sale.commission_paise)].join(' · ')) + '</li>';
    }).join('') + '</ul>' : '<p>No verified retail sales yet.</p>';
  };
  /* ---------- partner dashboard ---------- */
  var pr = $('[data-partner]');
  if (pr) {
    var render = function (d) {
      $('[data-p-hello]').textContent = 'Hello, ' + d.name.split(' ')[0] + '.';
      $('[data-p-terms]').textContent = 'You earn ' + d.commissionPct + '% of verified net royalties and ' + d.commissionPct + '% of discounted direct sales. Your ' + d.discountPct + '% discount applies only to direct orders.';
      var events = d.engagement, retail = d.retail;
      $('[data-engagement]').innerHTML = stat('Chapter opens', events.chapter || 0) + stat('Film plays', events.film || 0) +
        stat('Retailer clicks', (events.amazon || 0) + (events.flipkart || 0) + (events.ziffybees || 0), activityText(events));
      $('[data-retail-stats]').innerHTML = stat('Verified copies', retail.units) + stat('Retail commission', inr(retail.earned)) +
        stat('Retail paid', inr(retail.paid)) + stat('Retail balance', inr(retail.balance));
      $('[data-retail-history]').innerHTML = retailHistory(retail);
      $('[data-p-off]').hidden = d.shopOn;
      var s = d.stats;
      $('[data-p-stats]').innerHTML = stat('Link visits', s.clicks) + stat('Direct orders', s.orders, s.units + ' copies') + stat('Direct sales', inr(s.sales)) + stat('Direct commission', inr(s.commission)) + stat('Direct balance', inr(s.balance), 'delivered orders, minus payouts');
      function caption(lang, link, label) {
        var template = $('[data-caption="' + lang + '"]');
        var message = template.content.textContent.replace('https://aakashpriyadarshi.com/book', link);
        return '<button class="btn btn-ghost" type="button" lang="' + lang + '" data-copy-text="' + esc(message) + '">' + label + '</button>';
      }
      $('[data-p-codes]').innerHTML = d.codes.length ? d.codes.map(function (c) {
        return '<div class="adm-code' + (c.active ? '' : ' off') + '"><p class="adm-code-c">' + esc(c.code) + '</p><p class="muted">' + esc(c.pct) + '% off direct orders · used ' + esc(c.uses) + '×' + (c.active ? '' : ' · paused') + '</p>' +
          '<p class="adm-code-l">' + esc(c.link) + '</p><div class="adm-row"><button class="btn btn-ghost" type="button" data-copy-text="' + esc(c.link) + '">Copy link</button><button class="btn btn-ghost" type="button" data-copy-text="' + esc(c.code) + '">Copy code</button>' +
          (c.active ? caption('en', c.link, 'Copy English caption') + caption('hi', c.link, 'हिन्दी संदेश कॉपी करें') : '') + '</div></div>';
      }).join('') : '<p class="muted">Create your first code below. It also becomes your link: aakashpriyadarshi.com/r/YOURCODE.</p>';
      $('[data-p-newcode]').hidden = d.codes.length >= d.maxCodes;
      $('[data-p-orders] tbody').innerHTML = d.orders.length ? d.orders.map(function (o) { return '<tr><td>' + esc(day(o.created_at)) + '</td><td>' + esc(o.id) + '</td><td>' + esc(o.product) + (o.qty > 1 ? ' × ' + esc(o.qty) : '') + '</td><td>' + esc(o.status) + '</td><td>' + esc(inr(o.sales_paise)) + '</td><td>' + esc(o.status === 'cancelled' ? '—' : inr(o.commission_paise)) + '</td></tr>'; }).join('') : '<tr><td colspan="6" class="muted">No orders yet.</td></tr>';
      animateIn(pr);
      $('[data-p-payouts]').innerHTML = d.payouts.length ? '<ul class="adm-list">' + d.payouts.map(function (p) { return '<li>' + esc(day(p.at)) + (p.mode === 'retail' ? ' · Retail ' : ' · Direct ') + esc(inr(p.amount_paise)) + (p.note ? ' · ' + esc(p.note) : '') + '</li>'; }).join('') + '</ul>' : 'None yet.';
    };
    var destination = $('[data-p-destination]'), payoutLabel = $('[data-p-payout-label]');
    var payoutFields = function () {
      destination.querySelectorAll('[data-p-field]').forEach(function (field) {
        field.hidden = field.dataset.pField !== destination.elements.method.value;
        field.querySelector('input').disabled = field.hidden;
      });
    };
    destination.elements.method.addEventListener('change', payoutFields);
    destination.addEventListener('submit', function (e) {
      e.preventDefault();
      var button = destination.querySelector('button'), st = destination.querySelector('.form-status');
      button.disabled = true; say(st, '', 'Saving…');
      api('/api/partner/payout-details', Object.fromEntries(new FormData(destination))).then(function (r) {
        button.disabled = false;
        if (!r.ok) return say(st, 'error', r.j.error || 'Could not save payout details.');
        destination.reset(); payoutFields();
        payoutLabel.textContent = r.j.payoutLabel;
        say(st, 'success', 'Payout details saved.');
      }).catch(function () {
        button.disabled = false;
        say(st, 'error', 'Could not save payout details. Try again.');
      });
    });
    var loadP = function () { api('/api/partner/me').then(function (r) {
      if (r.ok) {
        render(r.j);
        destination.hidden = !r.j.payoutDetailsEnabled;
        payoutLabel.textContent = r.j.payoutDetailsEnabled ? r.j.payoutLabel || 'No payout details saved.' : 'Payout setup is temporarily unavailable.';
      } else payoutLabel.textContent = 'Could not load your payout details. Refresh the page to try again.';
    }).catch(function () { payoutLabel.textContent = 'Could not load your payout details. Refresh the page to try again.'; }); };
    pr.addEventListener('click', function (e) { var b = e.target.closest('[data-copy-text]'); if (b) copy(b.getAttribute('data-copy-text'), b); });
    var nc = $('[data-p-newcode]');
    nc.addEventListener('submit', function (e) {
      e.preventDefault(); var st = nc.querySelector('.form-status');
      api('/api/partner/code', { code: nc.code.value.trim().toUpperCase() }).then(function (r) { if (r.ok) { nc.reset(); say(st, 'success', 'Code created.'); render(r.j); } else say(st, 'error', r.j.error || 'Could not create the code.'); });
    });
    loadP();
  }

  /* ---------- admin: orders ---------- */
  var ao = $('[data-adm-orders]');
  if (ao) {
    var filters = {}, dlg = $('[data-order-dialog]'), detail = $('[data-order-detail]');
    var printLetter = function (id, body, signed) {
      // Print only the selected letter. The reply draft stays in this dialog.
      var w = window.open('', '_blank'); if (!w) return false;
      w.opener = null;
      w.document.write('<!doctype html><html lang="en"><meta charset="utf-8"><title>Letter ' + esc(id) + '</title>' +
        '<body style="font:18px/1.65 Georgia,serif;color:#1e1d22;max-width:34em;margin:3em auto;padding:0 1em">' +
        (signed ? '<p style="border-bottom:1px solid #a07a3f;padding-bottom:12px"><em>A Happy Man Who Didn’t Cry</em></p>' : '') +
        '<div style="white-space:pre-wrap;overflow-wrap:anywhere">' + esc(body) + '</div>' +
        (signed ? '<p>With gratitude,<br><em>Aakash Priyadarshi</em></p>' : '') + '</body></html>');
      w.document.close(); w.focus(); w.print(); return true;
    };
    var loadO = function () {
      var qs = Object.keys(filters).filter(function (k) { return filters[k]; }).map(function (k) { return k + '=' + encodeURIComponent(filters[k]); }).join('&');
      api('/api/admin/orders' + (qs ? '?' + qs : '')).then(function (r) {
        if (!r.ok) return;
        var st = $('[data-shop-state]');
        st.hidden = r.j.shopOn; st.textContent = r.j.shopOn ? '' : r.j.payReady ? 'The shop is not public yet. You can place test orders from the shop preview (' + (r.j.provider || 'payments') + ' test mode).' : 'Checkout is off. Admin → Settings has the setup checklist: payment keys, prices and terms.';
        $('[data-summary]').innerHTML = Object.keys(r.j.summary).map(function (k) { var s = r.j.summary[k]; return stat(k === 'collector' ? 'Collector’s Boxes sold' : 'Hardcovers sold', s.limit ? s.sold + ' / ' + s.limit : s.sold); }).join('');
        $('[data-orders] tbody').innerHTML = r.j.orders.length ? r.j.orders.map(function (o) {
          return '<tr tabindex="0" data-id="' + esc(o.id) + '"><td>' + esc(when(o.created_at)) + '</td><td>' + esc(o.id) + (o.edition_no ? ' <span class="muted">#' + esc(o.edition_no) + '</span>' : '') + (o.mode === 'test' ? ' <span class="adm-pill">test</span>' : '') + '</td><td>' + esc(o.productName) + '</td><td>' + esc(o.qty) + '</td><td>' + esc(o.name) + '</td><td>' + esc(o.city) + '</td><td>' + esc(inr(o.total_paise)) + '</td><td><span class="adm-pill s-' + esc(o.status) + '">' + esc(o.status) + '</span></td></tr>';
        }).join('') : '<tr><td colspan="8" class="muted">No orders yet.</td></tr>';
        animateIn(ao);
      });
    };
    var openOrder = function (id) {
      api('/api/admin/order?id=' + encodeURIComponent(id)).then(function (r) {
        if (!r.ok) return;
        var o = r.j.order, l = r.j.letter;
        var isReply = l && l.mode === 'reply';
        var needsReply = isReply && o.status === 'paid';
        var letter = '';
        if (o.product === 'collector') {
          letter = '<h3 class="h3 adm-h">Letter for the box</h3>';
          if (l && l.purged_at) letter += '<p class="muted">The reader’s letter has been deleted from the shop records.</p>';
          else if (isReply) {
            letter += '<p>Letter to Aakash from ' + esc(o.name) + '</p><div class="adm-letter">' + esc(l.body) + '</div>';
            if (needsReply) letter += '<p class="muted">Write back by hand, or type your reply here to print on letterhead. Seal your reply in the box. Text entered here is cleared when you close or reopen the order.</p>' +
              '<form class="adm-form" data-print-reply autocomplete="off"><label class="adm-label">Your personal reply<textarea class="adm-input" name="reply" rows="8" maxlength="6000" required></textarea></label><button class="btn btn-ghost" type="submit">Print personal reply</button><p class="form-status" role="status"></p></form>';
          } else if (l && l.mode === 'personal') {
            letter += '<p>This reader chose to include their own letter under the earlier offer.</p><div class="adm-letter">' + esc(l.body) + '</div><button class="btn btn-ghost" type="button" data-print-letter>Print reader’s letter</button>';
          } else {
            letter += '<p>Include your letter to readers.</p>' + (r.j.readerLetter ? '<button class="btn btn-ghost" type="button" data-print-letter>Print letter to readers</button>' : '');
          }
        }
        detail.innerHTML = '<div class="adm-dialog-head"><h2 class="h3">' + esc(o.id) + (o.edition_no ? ' · Box #' + esc(o.edition_no) : '') + '</h2><button class="btn btn-ghost" type="button" data-close>Close</button></div>' +
          '<p><span class="adm-pill s-' + esc(o.status) + '">' + esc(o.status) + '</span> ' + esc(o.productName) + ' × ' + esc(o.qty) + ' · ' + esc(inr(o.total_paise)) + (o.coupon ? ' · code ' + esc(o.coupon) + (o.partner ? ' (' + esc(o.partner) + ')' : '') : '') + '</p>' +
          '<div class="adm-addr"><p><strong>' + esc(o.name) + '</strong><br>' + esc(o.addr1) + (o.addr2 ? '<br>' + esc(o.addr2) : '') + '<br>' + esc(o.city) + ', ' + esc(o.state) + ' ' + esc(o.pincode) + '<br>' + esc(o.country) + '</p><p>' + esc(o.phone) + '<br>' + esc(o.email) + '</p><button class="btn btn-ghost" type="button" data-copy-addr>Copy address</button></div>' +
          letter +
          '<h3 class="h3 adm-h">Update</h3><form class="adm-form" data-status-form><label class="adm-label">Status<select class="adm-input" name="status"><option value="' + esc(o.status) + '">' + esc(o.status) + ' (now)</option>' + r.j.next.map(function (n) { return '<option>' + esc(n) + '</option>'; }).join('') + '</select></label>' +
          (needsReply ? '<input type="hidden" name="replyVersion" value="' + esc(r.j.replyVersion) + '"><label class="check"><input type="checkbox" name="replyIncluded"> I included my personal reply in the box</label>' : '') +
          '<label class="adm-label">Courier<input class="adm-input" name="courier" value="' + esc(o.courier || '') + '" maxlength="60" placeholder="India Post, Delhivery…"></label><label class="adm-label">Tracking number<input class="adm-input" name="tracking" value="' + esc(o.tracking || '') + '" maxlength="80"></label>' +
          '<label class="adm-label">Private note<input class="adm-input" name="note" value="' + esc(o.note || '') + '" maxlength="500"></label><button class="btn btn-primary" type="submit">Save</button><p class="form-status" role="status" aria-live="polite"></p><p class="muted adm-note">Marking an order shipped emails the customer the tracking number.</p></form>' +
          '<h3 class="h3 adm-h">Emails</h3><ul class="adm-list" data-mails>' + (r.j.outbox || []).map(function (m) { return '<li>' + esc(m.kind.replace('_', ' ')) + ': ' + (m.sent_at ? 'sent ' + esc(when(m.sent_at)) : 'not sent yet (' + esc(m.attempts) + ' tries, retrying automatically) <button class="btn btn-ghost" type="button" data-retry-mail="' + esc(m.kind) + '">Send now</button>') + '</li>'; }).join('') + '</ul>' +
          '<h3 class="h3 adm-h">History</h3><ul class="adm-list">' + r.j.log.map(function (x) { return '<li>' + esc(when(x.at)) + ' · ' + esc(x.kind) + (x.detail ? ': ' + esc(x.detail) : '') + '</li>'; }).join('') + '</ul>';
        var addr = [o.name, o.addr1, o.addr2, o.city + ', ' + o.state + ' ' + o.pincode, o.country, o.phone].filter(Boolean).join('\n');
        detail.querySelector('[data-close]').onclick = function () { dlg.close(); };
        detail.querySelector('[data-copy-addr]').onclick = function (e) { copy(addr, e.target); };
        var pl = detail.querySelector('[data-print-letter]');
        if (pl) pl.onclick = function () { var legacy = l && l.mode === 'personal'; printLetter(o.id, legacy ? l.body : r.j.readerLetter, !legacy); };
        var replyForm = detail.querySelector('[data-print-reply]');
        if (replyForm) replyForm.onsubmit = function (e) {
          e.preventDefault();
          var body = replyForm.elements.reply.value.trim(), st = replyForm.querySelector('.form-status');
          if (!body) { say(st, 'error', 'Write your reply before printing.'); return; }
          if (!printLetter(o.id, body, true)) say(st, 'error', 'Allow pop-ups for this page to print your reply.');
        };
        // "Send now" refreshes only the email list, so unsaved edits in the form below are kept.
        var mailList = function (box) { return (box || []).map(function (m) { return '<li>' + esc(m.kind.replace('_', ' ')) + ': ' + (m.sent_at ? 'sent ' + esc(when(m.sent_at)) : 'not sent yet (' + esc(m.attempts) + ' tries, retrying automatically) <button class="btn btn-ghost" type="button" data-retry-mail="' + esc(m.kind) + '">Send now</button>') + '</li>'; }).join(''); };
        var mails = detail.querySelector('[data-mails]');
        mails.addEventListener('click', function (e) {
          var b = e.target.closest('[data-retry-mail]'); if (!b) return; b.disabled = true;
          api('/api/admin/outbox/retry', { id: o.id, kind: b.getAttribute('data-retry-mail') }).then(function (r) { if (r.ok) mails.innerHTML = mailList(r.j.outbox); else b.disabled = false; });
        });
        var sf = detail.querySelector('[data-status-form]');
        sf.addEventListener('submit', function (e) {
          e.preventDefault(); var d = formData(sf); d.id = o.id; var st = sf.querySelector('.form-status'); say(st, '', 'Saving…');
          api('/api/admin/order', d).then(function (r2) { if (r2.ok) { say(st, 'success', 'Saved.'); loadO(); setTimeout(function () { openOrder(o.id); }, 600); } else say(st, 'error', r2.j.error || 'Could not save.'); });
        });
        if (!dlg.open) dlg.showModal();
      });
    };
    ao.addEventListener('change', function (e) { var f = e.target.closest('[data-filter]'); if (f) { filters[f.getAttribute('data-filter')] = f.value; loadO(); } });
    $('[data-orders]').addEventListener('click', function (e) { var tr = e.target.closest('tr[data-id]'); if (tr) openOrder(tr.getAttribute('data-id')); });
    $('[data-orders]').addEventListener('keydown', function (e) { var tr = e.target.closest('tr[data-id]'); if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openOrder(tr.getAttribute('data-id')); } });
    dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', function () { detail.replaceChildren(); });
    loadO();
  }

  /* ---------- admin: settings (switches, prices, terms) ---------- */
  var as = $('[data-adm-settings]');
  if (as) {
    var sst = $('[data-set-status]'), pf = $('[data-set-prices]'), built = false;
    var LIVE = { visible: ['Live: everyone can see the shop pages.', 'Off: only you can see them.'], join: ['Live: anyone can join and make codes.', 'Off: nobody new can join.'], checkout: ['Live: taking orders.', 'Off: nobody can buy.'] };
    // The setup checklist: one card per step, open while it still needs doing. Shows only whether each Railway variable is set.
    var renderSetup = function (d) {
      var box = $('[data-setup]'); if (!box || !d.setup) return;
      var left = d.setup.filter(function (x) { return x.done === false && !x.optional; }).length;
      $('[data-setup-left]').textContent = left ? left + (left === 1 ? ' step' : ' steps') + ' left' : 'All set';
      var openNow = {}; Array.prototype.forEach.call(box.querySelectorAll('details[open]'), function (x) { openNow[x.getAttribute('data-step')] = 1; });
      box.innerHTML = d.setup.map(function (x) {
        var st = x.done === true ? 'done' : x.done === null ? 'info' : x.optional ? 'optional' : 'todo';
        var label = { done: 'Done', info: 'When ready', optional: 'Optional', todo: 'To do' }[st];
        var vars = x.vars ? '<p class="adm-setup-vars">' + x.vars.map(function (v) { return '<code>' + esc(v) + '</code> ' + (x.have && x.have[v] ? '<span class="adm-pill adm-ok">set</span>' : '<span class="adm-pill">not set</span>'); }).join(' · ') + '</p>' : '';
        var open = openNow[x.id] || (!Object.keys(openNow).length && st === 'todo');
        return '<details class="adm-setup-step" data-step="' + esc(x.id) + '" data-st="' + st + '"' + (open ? ' open' : '') + '><summary><span class="adm-setup-mark" aria-hidden="true"></span><b>' + esc(x.title) + '</b><em>' + label + '</em></summary>' + vars +
          '<ol>' + x.steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol></details>';
      }).join('');
    };
    // Keys in Railway: what is set (from the settings), and on request the live answer from each service.
    var KEY_STATE = { ok: ['✓', 'Works'], failed: ['✗', 'Not working'], set: ['•', 'Set'], not_set: ['–', 'Not set'] };
    var keysBusy = false, keysChecked = false;
    var renderKeys = function (keys) {
      var out = $('[data-keys-out]'); if (!out || !keys) return;
      out.innerHTML = '<ul class="adm-keys-list">' + keys.map(function (k) {
        var st = k.state || (k.set ? 'set' : 'not_set'), m = KEY_STATE[st] || KEY_STATE.set;
        var detail = k.detail || (k.set ? (k.checkable ? 'Set. Press Check keys to test it.' : 'Set. ' + (k.note || '')) : 'Not set in Railway.');
        return '<li data-key="' + esc(k.id) + '" data-key-state="' + esc(st) + '"><span class="adm-key-mark" aria-hidden="true">' + m[0] + '</span> <b>' + esc(k.label) + '</b> <em>' + esc(m[1]) + (k.http ? ' · HTTP ' + esc(String(k.http)) : '') + '</em>' +
          '<div class="adm-key-vars">' + k.vars.map(function (n) { return '<code>' + esc(n) + '</code>' + (k.have && !k.have[n] ? ' (not set)' : ''); }).join(', ') + '</div><div class="muted">' + esc(detail) + '</div></li>';
      }).join('') + '</ul>';
    };
    // A failed check replaces any earlier results, so an old "Works" is never left on screen.
    var keysFailed = function (msg) {
      keysChecked = false;
      $('[data-keys-out]').innerHTML = '<p class="form-status" data-state="error" role="alert" data-keys-error>' + esc(msg || 'The check could not run. Please try again.') + '</p>';
    };
    document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-keys-run]'); if (!b || keysBusy) return;
      keysBusy = true; b.disabled = true; var label = b.textContent; b.textContent = 'Checking…';
      api('/api/admin/keys/check', {}).then(function (r) {
        if (!r.ok) return keysFailed(r.j && r.j.error);
        keysChecked = true; renderKeys(r.j.keys);
      }).catch(function () { keysFailed(); }).then(function () { keysBusy = false; b.disabled = false; b.textContent = label; });
    });
    // Payment smoke test: one button per connected provider; each result lists its steps with a tick or a cross.
    var smokeBusy = false; // a run is in progress: buttons stay disabled even if the settings re-render them
    var renderSmoke = function (d) {
      var box = $('[data-smoke-btns]'); if (!box || !d.smokeTargets) return;
      $('[data-smoke-none]').hidden = d.smokeTargets.length > 0;
      box.innerHTML = d.smokeTargets.map(function (t) { return '<button type="button" class="btn btn-ghost" data-smoke-run="' + esc(t.id) + '"' + (smokeBusy ? ' disabled' : '') + '>Test ' + esc(t.label) + '</button>'; }).join(' ');
    };
    document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-smoke-run]'); if (!b || smokeBusy) return;
      smokeBusy = true;
      var out = $('[data-smoke-out]'), all = document.querySelectorAll('[data-smoke-run]');
      Array.prototype.forEach.call(all, function (x) { x.disabled = true; });
      out.innerHTML = '<p class="muted" role="status">Testing ' + esc(b.textContent.replace(/^Test /, '')) + '… this can take up to half a minute.</p>';
      api('/api/admin/payments/smoke', { target: b.getAttribute('data-smoke-run') }).then(function (r) {
        if (!r.ok) { out.innerHTML = '<p class="form-status" data-state="error" role="alert">' + esc(r.j && r.j.error || 'The test could not run.') + '</p>'; return; }
        out.innerHTML = '<div class="adm-smoke-result" data-smoke-ok="' + (r.j.ok ? '1' : '0') + '"><p><b>' + (r.j.ok ? '✓ Everything works.' : '✗ Something needs fixing.') + '</b></p><ul>' +
          r.j.steps.map(function (s) { return '<li data-ok="' + (s.ok ? '1' : '0') + '"><span aria-hidden="true">' + (s.ok ? '✓' : '✗') + '</span> <b>' + esc(s.name) + '</b>: ' + esc(s.detail) + '</li>'; }).join('') + '</ul></div>';
      }).catch(function () { out.innerHTML = '<p class="form-status err" role="alert">The test could not run. Please try again.</p>'; })
        .then(function () { smokeBusy = false; Array.prototype.forEach.call(document.querySelectorAll('[data-smoke-run]'), function (x) { x.disabled = false; }); });
    });
    var renderS = function (d) {
      $('[data-set-storage]').hidden = d.storage;
      ['visible', 'join', 'checkout'].forEach(function (k) {
        var box = as.querySelector('[data-set="' + k + '"]'), st = as.querySelector('[data-state="' + k + '"]');
        box.checked = !!d[k]; box.disabled = !d.storage;
        var live = k === 'checkout' ? d.selling : k === 'join' ? d.joinWorking : d.visible;
        st.textContent = d[k] && !live ? (k === 'checkout' ? 'On, but waiting: see the list below.' : 'On, but waiting for storage or the shop pages.') : LIVE[k][d[k] ? 0 : 1];
        if (k === 'checkout' && live && d.mode === 'test') st.textContent = 'Live in TEST mode: ' + (d.providerName || 'payment') + ' test keys, no real money moves.';
        st.dataset.on = live ? '1' : '0';
      });
      renderSetup(d); renderSmoke(d); if (!keysChecked) renderKeys(d.keys);
      var bl = $('[data-blockers]'); bl.hidden = !d.blockers.length;
      bl.querySelector('ul').innerHTML = d.blockers.map(function (b) { return '<li>' + esc(b) + '</li>'; }).join('');
      if (!built) {
        built = true;
        $('[data-price-fields]').innerHTML = d.products.map(function (p) {
          return '<fieldset class="adm-fs"><legend>' + esc(p.name) + '</legend><label class="adm-label">Price (₹)<input class="adm-input" type="number" min="1" step="1" data-price="' + esc(p.id) + '.price"></label>' +
            '<label class="adm-label">Shipping (₹, 0 for free)<input class="adm-input" type="number" min="0" step="1" data-price="' + esc(p.id) + '.shipping"></label>' +
            (p.contents ? '<label class="adm-check"><input type="checkbox" data-price="' + esc(p.id) + '.contentsConfirmed"> I confirm what’s in the box: ' + esc(p.contents.join('; ')) + '</label>' : '') + '</fieldset>';
        }).join('');
        d.products.forEach(function (p) {
          ['price', 'shipping'].forEach(function (f) { as.querySelector('[data-price="' + p.id + '.' + f + '"]').value = p[f] === null ? '' : p[f]; });
          var c = as.querySelector('[data-price="' + p.id + '.contentsConfirmed"]'); if (c) c.checked = !!p.contentsConfirmed;
        });
        pf.shipDays.value = d.shipDays || ''; pf.returnDays.value = d.returnDays || '';
      }
    };
    // Saves run one at a time, in the order they were made, so the last action is the one that sticks and is shown.
    var saveQ = Promise.resolve();
    var save = function (body, st) { saveQ = saveQ.then(function () { return saveNow(body, st); }, function () { return saveNow(body, st); }); return saveQ; };
    var saveNow = function (body, st) {
      say(st, '', 'Saving…');
      return api('/api/admin/settings', body).then(function (r) { if (r.ok) { say(st, 'success', 'Saved.'); renderS(r.j); } else { say(st, 'error', r.j.error || 'Could not save.'); return api('/api/admin/settings').then(function (x) { if (x.ok) renderS(x.j); }); } });
    };
    as.addEventListener('change', function (e) { var k = e.target.getAttribute && e.target.getAttribute('data-set'); if (!k) return; var b = {}; b[k] = e.target.checked; save(b, sst); });
    as.addEventListener('click', function (e) { var b = e.target.closest('[data-set-all]'); if (!b) return; var on = b.getAttribute('data-set-all') === 'on'; save({ visible: on, join: on, checkout: on }, sst); });
    pf.addEventListener('submit', function (e) {
      e.preventDefault();
      var body = { products: {}, shipDays: pf.shipDays.value, returnDays: pf.returnDays.value };
      Array.prototype.forEach.call(as.querySelectorAll('[data-price]'), function (el) { var k = el.getAttribute('data-price').split('.'); (body.products[k[0]] = body.products[k[0]] || {})[k[1]] = el.type === 'checkbox' ? el.checked : el.value; });
      save(body, pf.querySelector('.form-status'));
    });
    api('/api/admin/settings').then(function (r) { if (r.ok) renderS(r.j); else { $('[data-set-storage]').hidden = false; ['visible', 'join', 'checkout'].forEach(function (k) { as.querySelector('[data-set="' + k + '"]').disabled = true; }); } });
  }

  var marketForm = $('[data-market-admin]');
  if (marketForm) {
    var marketFields = marketForm.elements;
    var marketStatus = $('.form-status', marketForm);
    var marketPreview = $('[data-market-preview]', marketForm);
    var regionPreview = $('[data-market-region-preview]');
    var marketRows = [];
    var selectedMarket = function () { return marketFields.market.selectedOptions[0].dataset; };
    var showMarketPreview = function () {
      var asin = marketFields.asin.value.trim().toUpperCase();
      marketPreview.hidden = !/^[A-Z0-9]{10}$/.test(asin);
      if (!marketPreview.hidden) marketPreview.href = 'https://' + selectedMarket().host + '/dp/' + asin;
      else marketPreview.removeAttribute('href');
    };
    var showListing = function () {
      var market = marketFields.market.value;
      var config = selectedMarket();
      Array.from(marketFields.format.options).forEach(function (o) {
        o.disabled = !config.formats.split(' ').includes(o.value);
      });
      if (!marketFields.format.selectedOptions.length || marketFields.format.selectedOptions[0].disabled) {
        marketFields.format.value = config.formats.split(' ')[0];
      }
      var format = marketFields.format.value;
      regionPreview.href = '/book/worldwide?region=' + encodeURIComponent(market);
      var row = marketRows.find(function (r) { return r.market === market && r.format === format; });
      ['asin', 'isbn', 'price', 'starts', 'ends'].forEach(function (key) { marketFields[key].value = row?.[key] ?? ''; });
      ['published', 'review', 'indiaKindle'].forEach(function (key) { marketFields[key].checked = row?.[key] === true; });
      $('[data-india-kindle]', marketForm).hidden = market !== 'US' || format !== 'kindle';
      marketFields.price.step = config.currency === 'JPY' ? '1' : '0.01';
      $('[data-market-currency]', marketForm).textContent = 'Verified local price (optional, ' + config.currency + ')';
      $('[data-market-current]', marketForm).textContent = row?.published
        ? 'Approved for display · Verified on ' + row.verifiedOn : row ? 'Saved as a draft' : 'No listing saved yet';
      showMarketPreview();
    };
    ['market', 'format'].forEach(function (key) {
      marketFields[key].addEventListener('change', function () { say(marketStatus, '', ''); showListing(); });
    });
    marketForm.addEventListener('input', function (e) {
      if (e.target.name === 'asin') showMarketPreview();
      if (['asin', 'isbn', 'price', 'starts', 'ends', 'indiaKindle', 'review'].includes(e.target.name)) marketFields.published.checked = false;
    });
    marketForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      var input = Object.fromEntries(new FormData(marketForm));
      ['published', 'review', 'indiaKindle'].forEach(function (key) { input[key] = marketFields[key].checked; });
      var controls = Array.from(marketForm.elements);
      controls.forEach(function (el) { el.disabled = true; });
      say(marketStatus, '', 'Saving…');
      try {
        var res = await api('/api/admin/marketplaces', input);
        controls.forEach(function (el) { el.disabled = false; });
        if (res.ok) {
          marketRows = res.j.listings;
          showListing();
          say(marketStatus, 'success', 'Saved.');
        } else say(marketStatus, 'error', res.j.error || 'Could not save the listing.');
      } catch {
        say(marketStatus, 'error', 'Could not reach the server. Check the saved listing before retrying.');
      } finally {
        controls.forEach(function (el) { el.disabled = false; });
      }
    });
    api('/api/admin/marketplaces').then(function (res) {
      if (!res.ok) {
        say($('[data-market-storage]'), 'error', res.j.error || 'Marketplace settings are unavailable.');
        return;
      }
      marketRows = res.j.listings;
      marketForm.hidden = false;
      showListing();
    }).catch(function () { say($('[data-market-storage]'), 'error', 'Could not load marketplace settings.'); });
  }

  /* ---------- admin: partners ---------- */
  var ap = $('[data-adm-partners]');
  if (ap) {
    var pform = $('[data-partner-form]'), data = null;
    var partnerSelect = $('[data-partner-select]'), showDestination = $('[data-show-destination]');
    var payoutDialog = $('[data-payout-dialog]'), payoutDestination = $('[data-payout-destination]');
    var destinationRequest = 0;
    showDestination.addEventListener('click', function () {
      var request = ++destinationRequest;
      payoutDestination.textContent = 'Loading…';
      payoutDialog.showModal();
      api('/api/admin/partner/payout-details?id=' + encodeURIComponent(partnerSelect.value)).then(function (r) {
        if (!payoutDialog.open || request !== destinationRequest) return;
        if (!r.ok) { payoutDestination.textContent = r.j.error || 'Could not load payment details.'; return; }
        var d = r.j.details;
        var details = !d ? 'No payout details saved.' : d.method === 'bank'
          ? 'Account holder: ' + d.holder + '\nAccount number: ' + d.account + '\nIFSC: ' + d.ifsc
          : (d.method === 'upi_id' ? 'UPI ID: ' : 'UPI Number: ') + d.upi;
        payoutDestination.textContent = r.j.name + '\n' + details;
      }).catch(function () {
        if (payoutDialog.open && request === destinationRequest) payoutDestination.textContent = 'Could not load payment details. Try again.';
      });
    });
    payoutDialog.addEventListener('close', function () { payoutDestination.textContent = ''; });
    var loadA = function () {
      api('/api/admin/partners').then(function (r) {
        if (!r.ok) return; data = r.j;
        var active = data.partners.filter(function (p) { return p.active; }).length;
        $('[data-capacity]').textContent = active + ' of ' + data.defaults.maxActive + ' active places filled.' +
          (active >= data.defaults.maxActive ? ' Applications are waiting for a place.' : '');
        $('[data-retail-summary]').innerHTML = data.partners.map(function (p) {
          return '<details><summary>' + esc(p.name) + ' · ' + esc(inr(p.retail.balance)) + ' retail balance</summary><p>' +
            esc(p.retail.units + ' verified copies · Paid ' + inr(p.retail.paid) + ' · Clicks by retailer · ' + activityText(p.engagement)) +
            '</p>' + retailHistory(p.retail) + '</details>';
        }).join('');
        var names = {}; r.j.partners.forEach(function (p) { names[p.id] = p.name; });
        $('[data-partners] tbody').innerHTML = r.j.partners.length ? r.j.partners.map(function (p) {
          var s = p.stats;
          return '<tr class="' + (p.active ? '' : 'off') + '"><td><strong>' + esc(p.name) + '</strong><br><span class="muted">' + esc(p.handle || '') + ' ' + esc(p.email) + '</span></td><td>' + (p.codes.map(function (c) { return esc(c.code); }).join(', ') || '<span class="muted">none yet</span>') + '</td>' +
            '<td>' + esc(p.discount_pct) + '%</td><td>' + esc(p.commission_pct) + '%</td><td>' + esc(s.clicks) + '</td><td>' + esc(s.orders) + '</td><td>' + esc(inr(s.sales)) + '</td><td>' + esc(inr(s.balance)) + '</td>' +
            '<td><button class="btn btn-ghost" type="button" data-toggle-partner="' + esc(p.id) + '" data-active="' + (p.active ? 1 : 0) + '">' + (p.active ? 'Pause' : 'Resume') + '</button></td></tr>';
        }).join('') : '<tr><td colspan="9" class="muted">No partners yet.</td></tr>';
        partnerSelect.innerHTML = r.j.partners.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + ' (direct ' + esc(inr(p.stats.balance)) + ', retail ' + esc(inr(p.retail.balance)) + ')</option>'; }).join('');
        showDestination.disabled = !partnerSelect.value;
        $('[data-coupons] tbody').innerHTML = r.j.coupons.length ? r.j.coupons.map(function (c) {
          return '<tr class="' + (c.active ? '' : 'off') + '"><td><strong>' + esc(c.code) + '</strong></td><td>' + esc(c.partner_id ? names[c.partner_id] || '' : 'General') + '</td><td>' + esc(c.pct) + '%</td><td>' + esc(c.max_uses || '—') + '</td><td>' + esc(c.expires_at ? day(c.expires_at) : '—') + '</td>' +
            '<td><button class="btn btn-ghost" type="button" data-toggle-coupon="' + esc(c.code) + '" data-active="' + (c.active ? 1 : 0) + '">' + (c.active ? 'Pause' : 'Resume') + '</button></td></tr>';
        }).join('') : '<tr><td colspan="6" class="muted">No codes yet.</td></tr>';
        var apps = r.j.applications.filter(function (a) { return a.status === 'new'; });
        $('[data-applications]').innerHTML = apps.length ? apps.map(function (a) {
          return '<div class="adm-app"><p><strong>' + esc(a.name) + '</strong> · ' + esc(a.email) + ' · ' + esc(day(a.at)) + '</p><p>' + esc(a.handles) + (a.audience ? ' · ' + esc(a.audience) : '') + '</p>' + (a.message ? '<p class="muted">' + esc(a.message) + '</p>' : '') +
            '<div class="adm-row"><button class="btn btn-primary" type="button" data-approve="' + esc(a.id) + '">Approve…</button><button class="btn btn-ghost" type="button" data-decline="' + esc(a.id) + '">Decline</button></div></div>';
        }).join('') : 'None waiting.';
        animateIn(ap);
      });
    };
    var submitTo = function (form, url, prep) {
      form.addEventListener('submit', function (e) {
        e.preventDefault(); var st = form.querySelector('.form-status'), d = formData(form); if (prep) prep(d); say(st, '', 'Saving…');
        api(url, d).then(function (r) { if (r.ok) { say(st, 'success', r.j.message || 'Done.'); form.reset(); loadA(); } else say(st, 'error', r.j.error || 'Could not save.'); });
      });
    };
    submitTo($('[data-retail-import]'), '/api/admin/retail');
    submitTo(pform, '/api/admin/partner', function (d) { d.discount_pct = Number(d.discount_pct); d.commission_pct = Number(d.commission_pct); d.code = d.code.toUpperCase(); if (!d.application) delete d.application; });
    submitTo($('[data-payout-form]'), '/api/admin/payout', function (d) { d.amount = Number(d.amount); });
    submitTo($('[data-coupon-form]'), '/api/admin/coupon', function (d) { d.pct = Number(d.pct); d.code = d.code.toUpperCase(); if (d.max_uses) d.max_uses = Number(d.max_uses); });
    ap.addEventListener('click', function (e) {
      var t = e.target.closest('button'); if (!t) return;
      if (t.hasAttribute('data-toggle-partner')) api('/api/admin/partner/update', { id: Number(t.getAttribute('data-toggle-partner')), active: t.getAttribute('data-active') !== '1' }).then(function (r) {
        if (r.ok) loadA(); else say($('[data-capacity]'), 'error', r.j.error || 'Could not update partner.');
      });
      if (t.hasAttribute('data-toggle-coupon')) api('/api/admin/coupon', { code: t.getAttribute('data-toggle-coupon'), active: t.getAttribute('data-active') !== '1' }).then(function (r) {
        if (r.ok) loadA(); else say($('[data-capacity]'), 'error', r.j.error || 'Could not update partner.');
      });
      if (t.hasAttribute('data-decline')) api('/api/admin/application', { id: Number(t.getAttribute('data-decline')), status: 'declined' }).then(loadA);
      if (t.hasAttribute('data-approve')) {
        var a = data.applications.filter(function (x) { return String(x.id) === t.getAttribute('data-approve'); })[0]; if (!a) return;
        pform.name.value = a.name; pform.email.value = a.email; pform.handle.value = (a.handles.match(/@[\w.]+/) || [''])[0]; pform.application.value = a.id;
        $('[data-new-partner]').open = true; pform.scrollIntoView({ behavior: 'smooth', block: 'start' }); pform.code.focus();
      }
    });
    loadA();
  }
})();
