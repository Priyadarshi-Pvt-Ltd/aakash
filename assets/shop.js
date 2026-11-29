/* Shop pages: choose an edition and pay (Razorpay), the order page with the collector's letter, and the partner application. */
(function () {
  'use strict';
  var doc = document;
  var $ = function (s, r) { return (r || doc).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || doc).querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var inr = function (p) { var r = p / 100; return '₹' + r.toLocaleString('en-IN', { minimumFractionDigits: r % 1 ? 2 : 0, maximumFractionDigits: 2 }); };
  var api = function (url, body) {
    return fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' } : { credentials: 'same-origin' })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, j: j }; }); });
  };
  var say = function (el, state, text) { if (!el) return; el.dataset.state = state; el.textContent = text; };
  var noTs = { get: function () { return Promise.resolve(''); }, reset: function () {} };
  var tsFor = function (form) { return window.apTsMount ? window.apTsMount(form) : noTs; };

  /* ---------- /book/buy ---------- */
  var grid = $('.shop-grid');
  if (grid) {
    var co = $('[data-checkout]'), form = $('[data-co-form]'), status = form.querySelector('.form-status'), lines = $('[data-lines]'), payBtn = $('[data-pay]');
    var couponForm = $('[data-coupon]'), couponMsg = $('[data-coupon-msg]'), ts = tsFor(form);
    var cfg = null, chosen = null, code = (new URLSearchParams(location.search).get('code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16), quoteSeq = 0, last = null;
    if (code) couponForm.code.value = code;

    var renderLines = function (q) {
      last = q;
      var rows = [[chosen.name + (q.qty > 1 ? ' × ' + q.qty : ''), inr(q.subtotal)]];
      if (q.discount) rows.push(['Discount' + (q.coupon ? ' (' + q.coupon + ', ' + q.pct + '%)' : ''), '−' + inr(q.discount)]);
      rows.push(['Shipping', q.shipping ? inr(q.shipping) : 'Free']);
      lines.innerHTML = rows.map(function (r) { return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') + '<div class="shop-total"><dt>Total</dt><dd>' + esc(inr(q.total)) + '</dd></div>';
      payBtn.textContent = 'Pay ' + inr(q.total) + ' securely';
    };
    var requote = function (keepMsg) {
      if (!chosen) return;
      var seq = ++quoteSeq, qty = Number(form.qty.value || 1);
      return api('/api/shop/quote', { product: chosen.id, qty: qty, coupon: code }).then(function (r) {
        if (seq !== quoteSeq) return;
        if (!r.ok) { say(couponMsg, 'error', r.j.error || 'Could not update the price.'); return; }
        if (r.j.couponError) { say(couponMsg, 'error', r.j.couponError); code = ''; return requote(true); } // keep the message, price without the code
        if (r.j.coupon || !keepMsg) say(couponMsg, r.j.coupon ? 'success' : '', r.j.coupon ? 'Code ' + r.j.coupon + ' applied: ' + r.j.pct + '% off.' : '');
        renderLines(r.j);
      });
    };
    var choose = function (p) {
      chosen = p;
      $('[data-co-title]').textContent = p.name;
      var qrow = $('[data-qty-row]'), sel = form.qty;
      sel.innerHTML = ''; for (var i = 1; i <= (p.maxPerOrder || 1); i++) sel.insertAdjacentHTML('beforeend', '<option>' + i + '</option>');
      qrow.hidden = (p.maxPerOrder || 1) < 2;
      $('[data-letter-note]').hidden = !p.letter;
      $$('.shop-card').forEach(function (c) { c.classList.toggle('is-chosen', c.dataset.format === p.id); });
      co.hidden = false; requote();
      co.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      setTimeout(function () { form.name.focus({ preventScroll: true }); }, 400);
    };

    api('/api/shop/config').then(function (r) {
      if (!r.ok) return;
      cfg = r.j;
      if (cfg.preview) { var pv = $('[data-preview]'); pv.hidden = false; if (!cfg.payReady) pv.insertAdjacentHTML('beforeend', ' Test checkout needs Razorpay test keys (rzp_test_…) and DATA_DIR; with live keys the preview is read-only.'); }
      cfg.products.forEach(function (p) {
        var card = $('.shop-card[data-format="' + p.id + '"]'); if (!card) return;
        var foot = card.querySelector('[data-foot]'), price = card.querySelector('[data-price]');
        if (p.kind === 'retail') {
          var links = p.retailers.map(function (x) { return x.url ? '<a class="btn btn-ghost" href="' + esc(x.url) + '" target="_blank" rel="noopener" data-retailer="' + esc(x.name) + '">' + esc(x.name) + ' <span aria-hidden="true">↗</span></a>' : ''; }).join('');
          price.textContent = links ? '' : 'Coming soon';
          if (links) foot.insertAdjacentHTML('beforeend', '<div class="shop-retail">' + links + '</div>');
          return;
        }
        if (p.contents && p.contents.length) { var ul = card.querySelector('[data-contents]'); if (ul) { ul.innerHTML = p.contents.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join(''); ul.hidden = false; } }
        if (p.price) price.innerHTML = esc(inr(p.price)) + (p.shipping ? ' <small>+ ' + esc(inr(p.shipping)) + ' shipping</small>' : ' <small>free shipping</small>');
        if (p.left !== null && p.left !== undefined) foot.insertAdjacentHTML('beforeend', '<p class="shop-left">' + (p.left ? p.left + ' of ' + p.limit + ' left' : 'Sold out') + '</p>');
        if (p.buyable && p.left !== 0) {
          var b = doc.createElement('button'); b.type = 'button'; b.className = 'btn btn-primary'; b.textContent = 'Choose ' + p.name;
          b.addEventListener('click', function () { choose(p); }); foot.appendChild(b);
        }
      });
    });

    form.qty.addEventListener('change', function () { requote(); });
    couponForm.addEventListener('submit', function (e) { e.preventDefault(); code = couponForm.code.value.trim().toUpperCase(); requote(); });

    var rzpLoad = null;
    var loadRzp = function () {
      if (window.Razorpay) return Promise.resolve(window.Razorpay);
      return rzpLoad || (rzpLoad = new Promise(function (ok, no) { var sc = doc.createElement('script'); sc.src = 'https://checkout.razorpay.com/v1/checkout.js'; sc.onload = function () { ok(window.Razorpay); }; sc.onerror = function () { rzpLoad = null; no(new Error('load')); }; doc.head.appendChild(sc); }));
    };
    var busy = function (on) { payBtn.disabled = on; payBtn.classList.toggle('is-busy', on); };
    payBtn.addEventListener('click', function () {
      if (!chosen) return;
      $$('.shop-f input', form).forEach(function (i) { i.removeAttribute('aria-invalid'); });
      if (!form.reportValidity()) return;
      if (!form.consent.checked) { say(status, 'error', 'Please agree to the shop terms to continue.'); form.consent.focus(); return; }
      busy(true); say(status, '', 'Preparing secure payment…');
      var data = { product: chosen.id, qty: Number(form.qty.value || 1), coupon: code, consent: true };
      ['name', 'email', 'phone', 'addr1', 'addr2', 'city', 'state', 'pincode', 'country'].forEach(function (k) { data[k] = form[k].value.trim(); });
      Promise.all([ts.get(), loadRzp().catch(function () { return null; })]).then(function (res) {
        if (!res[1]) throw { msg: 'The payment window couldn’t load. Please check your connection and try again.' };
        data.turnstile = res[0];
        return api('/api/shop/checkout', data).then(function (r) {
          ts.reset();
          if (!r.ok) {
            if (r.j.fields) Object.keys(r.j.fields).forEach(function (k) { var el = form[k]; if (el && el.setAttribute) el.setAttribute('aria-invalid', 'true'); });
            throw { msg: r.j.error || 'Something went wrong. Please try again.' };
          }
          var o = r.j, go = function () { location.href = '/book/order?o=' + encodeURIComponent(o.order) + '&k=' + encodeURIComponent(o.access); };
          say(status, '', 'Complete the payment in the Razorpay window.');
          var rzp = new res[1]({ key: o.rzp.key, order_id: o.rzp.order_id, amount: o.rzp.amount, currency: o.rzp.currency, name: o.rzp.name, description: o.rzp.description, prefill: o.rzp.prefill,
            theme: { color: '#F2B35B' }, notes: { order: o.order },
            handler: function (resp) {
              say(status, '', 'Confirming your payment…');
              api('/api/shop/confirm', { order: o.order, access: o.access, razorpay_order_id: resp.razorpay_order_id, razorpay_payment_id: resp.razorpay_payment_id, razorpay_signature: resp.razorpay_signature })
                .then(go, go); // the order page shows the true state either way; the webhook settles anything the browser missed
            },
            modal: { ondismiss: function () { busy(false); say(status, '', 'Payment window closed. Your details are still here when you’re ready.'); } } });
          rzp.on('payment.failed', function (resp) { busy(false); say(status, 'error', (resp && resp.error && resp.error.description) || 'The payment didn’t go through. No money was taken; please try again.'); });
          rzp.open();
        });
      }).catch(function (e) { busy(false); say(status, 'error', (e && e.msg) || 'Could not reach the server. Please try again.'); });
    });
  }

  /* ---------- /book/order (and the letter) ---------- */
  var orderRoot = $('[data-order]');
  if (orderRoot) {
    var qs = new URLSearchParams(location.search), oid = qs.get('o') || '', key = qs.get('k') || '', polls = 0;
    var title = $('[data-o-title]'), sub = $('[data-o-sub]');
    var STEPS = ['paid', 'packed', 'shipped', 'delivered'];
    var renderOrder = function (o) {
      title.textContent = o.status === 'pending' ? 'Waiting for payment confirmation…' : o.status === 'cancelled' ? 'This order was cancelled' : 'Thank you, ' + o.name.split(' ')[0] + '.';
      sub.textContent = 'Order ' + o.id + (o.edition && o.limit ? ' · Box ' + o.edition + ' of ' + o.limit : '') + ' · Ships to ' + o.shipTo;
      var steps = $('[data-o-steps]'); steps.hidden = o.status === 'pending' || o.status === 'cancelled';
      var at = STEPS.indexOf(o.status);
      $$('li', steps).forEach(function (li, i) { li.classList.toggle('done', i <= at); li.toggleAttribute('aria-current', i === at); });
      var dl = $('[data-o-lines]'), pr = o.price, rows = [[o.product + (o.qty > 1 ? ' × ' + o.qty : ''), inr(pr.subtotal)]];
      if (pr.discount) rows.push(['Discount' + (pr.coupon ? ' (' + pr.coupon + ')' : ''), '−' + inr(pr.discount)]);
      rows.push(['Shipping', pr.shipping ? inr(pr.shipping) : 'Free']);
      if (o.tracking) rows.push(['Tracking', (o.courier ? o.courier + ' · ' : '') + o.tracking]);
      dl.innerHTML = rows.map(function (r) { return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') + '<div class="shop-total"><dt>' + (o.status === 'pending' ? 'Total' : 'Paid') + '</dt><dd>' + esc(inr(pr.total)) + '</dd></div>';
      dl.hidden = false;
      renderLetter(o);
    };
    var letterSec = $('[data-letter]'), lf = $('[data-letter-form]'), lbody = $('[data-letter-body]'), lstatus = lf && lf.querySelector('.form-status'), touched = false, rev = 0; // rev: bumped on every edit, so a slow save never overwrites newer typing
    var count = function () { var n = Array.from(lf.body.value).length, max = Number($('[data-max]').textContent); $('[data-count]').textContent = n; $('[data-count]').parentNode.classList.toggle('over', n > max); };
    var renderLetter = function (o) {
      var L = o.letter;
      if (!L || o.status === 'pending' || o.status === 'cancelled') { letterSec.hidden = true; return; }
      letterSec.hidden = false;
      $('[data-max]').textContent = L.maxChars; lf.body.maxLength = L.maxChars + 200;
      $('[data-privacy]').textContent = 'Only Aakash reads your letter. It is printed for your box, and the text is deleted from our records ' + L.keepDays + ' days after your box ships.';
      $('[data-help]').textContent = L.helpline ? 'If writing this brings up something heavy, you don’t have to carry it alone. ' + L.helpline + '.' : '';
      if (!touched) {
        lf.personal.checked = L.mode === 'personal'; lf.body.value = L.body || ''; lf.sendCopy.checked = L.sendCopy;
        lbody.hidden = !lf.personal.checked; count();
      }
      var open = L.open;
      $$('input, textarea, button', lf).forEach(function (el) { el.disabled = !open; });
      if (!open) say(lstatus, '', L.mode === 'personal' ? 'Your letter is sealed in your box.' : 'Your box carries a letter from Aakash.');
      else if (L.saved && !touched) say(lstatus, 'success', L.mode === 'personal' ? 'Your letter is saved. You can change it until your box is packed.' : 'Saved: your box will carry a letter from Aakash. You can still write your own until it is packed.');
    };
    if (lf) {
      lf.personal.addEventListener('change', function () { touched = true; rev++; say(lstatus, '', ''); lbody.hidden = !lf.personal.checked; if (lf.personal.checked) lf.body.focus(); });
      lf.body.addEventListener('input', function () { if (!touched) say(lstatus, '', ''); touched = true; rev++; count(); });
      lf.addEventListener('submit', function (e) {
        e.preventDefault();
        var btn = lf.querySelector('button'), personal = lf.personal.checked && lf.body.value.trim(), sentRev = rev;
        if (personal && Array.from(lf.body.value.trim()).length > Number($('[data-max]').textContent)) { say(lstatus, 'error', 'Please shorten the letter a little.'); return; } // a discarded draft doesn't count
        btn.disabled = true; say(lstatus, '', 'Saving…');
        api('/api/shop/letter', { order: oid, access: key, mode: personal ? 'personal' : 'generic', body: personal ? lf.body.value : '', sendCopy: !!(personal && lf.sendCopy.checked) }).then(function (r) {
          btn.disabled = false;
          if (!r.ok) { say(lstatus, 'error', r.j.error || 'Could not save. Please try again.'); return; }
          if (rev === sentRev) touched = false; // otherwise keep what was typed while saving
          var msg = r.j.mode === 'personal' ? 'Your letter is saved. You can change it until your box is packed.' : 'Saved: your box will carry a letter from Aakash.';
          if (r.j.copy === 'sent') msg += ' A copy is on its way to your inbox.';
          if (r.j.copy === 'failed' || r.j.copy === 'limited') msg += ' We couldn’t email a copy just now; your letter is saved.';
          renderOrder(r.j.order); say(lstatus, 'success', msg);
        }, function () { btn.disabled = false; say(lstatus, 'error', 'Could not reach the server. Please try again.'); });
      });
    }
    var fails = 0;
    var load = function () {
      api('/api/shop/order?o=' + encodeURIComponent(oid) + '&k=' + encodeURIComponent(key)).catch(function () { return null; }).then(function (r) {
        if (!r || r.status >= 500 || r.status === 429) { // a dropped request: retry a few times, then offer a reload
          if (++fails <= 6) { setTimeout(load, 2000 * fails); return; }
          sub.innerHTML = 'We couldn’t reach the server. <a href="' + esc(location.pathname + location.search) + '">Try again</a>; your confirmation email has the same link.'; return;
        }
        fails = 0;
        if (!r.ok) { title.textContent = 'We couldn’t find this order'; sub.textContent = 'Please use the link from your confirmation email.'; return; }
        renderOrder(r.j);
        // Right after paying, the confirmation can take a few seconds to arrive from the payment provider.
        if (r.j.status === 'pending' && polls++ < 20) setTimeout(load, 3000);
        else if (r.j.status === 'pending') sub.textContent = 'If you were charged, your order will be confirmed by email shortly. Otherwise, no money was taken.';
      });
    };
    load();
  }

  /* ---------- /partners application ---------- */
  var applyForm = $('[data-apply]');
  if (applyForm) {
    var ast = applyForm.querySelector('.form-status'), ats = tsFor(applyForm);
    api('/api/shop/config').then(function (r) { if (r.ok && r.j.preview) $('[data-preview]').hidden = false; });
    applyForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!applyForm.reportValidity()) return;
      var btn = applyForm.querySelector('button'); btn.disabled = true; say(ast, '', 'Sending…');
      ats.get().then(function (tok) {
        var d = { turnstile: tok }; ['name', 'email', 'handles', 'audience', 'message'].forEach(function (k) { d[k] = applyForm[k].value.trim(); });
        return api('/api/partners/apply', d);
      }).then(function (r) { ats.reset(); btn.disabled = false; say(ast, r.ok ? 'success' : 'error', r.j.message || r.j.error || 'Something went wrong.'); if (r.ok) applyForm.reset(); },
        function () { btn.disabled = false; say(ast, 'error', 'Could not reach the server. Please try again.'); });
    });
  }
})();
