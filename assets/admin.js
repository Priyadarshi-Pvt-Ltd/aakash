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

  /* ---------- sign-in: ask for a one-time link ---------- */
  var login = doc.querySelector('[data-adm-login]');
  if (login) {
    var status = login.querySelector('.form-status'), btn = login.querySelector('button'), label = btn.textContent;
    var ts = window.apTsMount ? window.apTsMount(login) : { get: function () { return Promise.resolve(''); }, reset: function () {} };
    login.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = login.email.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { status.dataset.state = 'error'; status.textContent = 'Please enter a valid email address.'; return; }
      btn.disabled = true; btn.textContent = 'Sending…'; status.dataset.state = ''; status.textContent = '';
      ts.get().then(function (tok) { return fetch('/api/auth/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email, turnstile: tok }), credentials: 'same-origin' }); })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (res) {
          status.dataset.state = res.ok ? 'success' : 'error';
          status.textContent = (res.j && (res.j.message || res.j.error)) || (res.ok ? 'Check your inbox.' : 'Something went wrong. Please try again.');
        })
        .catch(function () { status.dataset.state = 'error'; status.textContent = 'Could not reach the server. Please try again.'; })
        .then(function () { btn.disabled = false; btn.textContent = label; ts.reset(); }); // tokens are single-use
    });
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
