/* Shop pages: choose an edition and pay (Stripe's hosted page or the Razorpay window), the order page with the collector's letter, and the partner application. */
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

  /* ---------- motion helpers (all skipped with reduced motion; final values are always set) ---------- */
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fine = window.matchMedia && matchMedia('(pointer: fine)').matches;
  var onView = function (els, fn, threshold) {
    if (!('IntersectionObserver' in window)) { els.forEach(fn); return; }
    var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { io.unobserve(e.target); fn(e.target); } }); }, { threshold: threshold || 0.3 });
    els.forEach(function (el) { io.observe(el); });
  };
  // Counts the numbers inside a piece of text up from zero, keeping its formatting ("₹1,458", "3 / 100").
  var countUp = function (el, text, ms) {
    var parts = String(text).split(/(\d[\d,]*(?:\.\d+)?)/);
    if (reduce || parts.length < 2) { el.textContent = text; return; }
    var t0 = 0, dur = ms || 900;
    var frame = function (t) {
      if (!t0) t0 = t; var k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      el.textContent = parts.map(function (p, i) {
        if (i % 2 === 0) return p;
        var dec = (p.split('.')[1] || '').length, n = Number(p.replace(/,/g, '')) * e;
        return p.indexOf(',') > -1 || n >= 1000 ? n.toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec }) : n.toFixed(dec);
      }).join('');
      if (k < 1) requestAnimationFrame(frame); else el.textContent = text;
    };
    requestAnimationFrame(frame);
  };
  window.apCountUp = countUp; // shared with admin.js
  // Pointer tilt with a soft glare, for mouse users only.
  if (fine && !reduce) $$('[data-tilt]').forEach(function (card) {
    var raf = 0, ev = null;
    card.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse') return; ev = e; if (raf) return;
      raf = requestAnimationFrame(function () {
        raf = 0; var r = card.getBoundingClientRect(), nx = (ev.clientX - r.left) / r.width, ny = (ev.clientY - r.top) / r.height;
        card.classList.add('tilting');
        card.style.setProperty('--ry', ((nx - 0.5) * (card.classList.contains('shop-card-hero') ? 4 : 8)).toFixed(2) + 'deg');
        card.style.setProperty('--rx', ((0.5 - ny) * (card.classList.contains('shop-card-hero') ? 3 : 7)).toFixed(2) + 'deg');
        card.style.setProperty('--gx', (nx * 100).toFixed(1) + '%'); card.style.setProperty('--gy', (ny * 100).toFixed(1) + '%');
        card.style.setProperty('--mx', (nx - 0.5).toFixed(3)); card.style.setProperty('--my', (ny - 0.5).toFixed(3)); // photo parallax
      });
    });
    card.addEventListener('pointerleave', function () { card.classList.remove('tilting'); card.style.setProperty('--rx', '0deg'); card.style.setProperty('--ry', '0deg'); card.style.setProperty('--mx', 0); card.style.setProperty('--my', 0); });
  });
  // Looping scenes pause while off-screen, like the rest of the site.
  if ('IntersectionObserver' in window) {
    var idle = new IntersectionObserver(function (es) { es.forEach(function (e) { e.target.classList.toggle('idle', !e.isIntersecting); }); }, { rootMargin: '150px 0px' });
    $$('.stg:not(.stg-photo), .shop-cue, .pa-cards, .shop-left, .un-sheen').forEach(function (n) { idle.observe(n); });
  }
  var COLORS = ['#f2b35b', '#f6d38f', '#fff4dc', '#ef8a6f', '#9cc5a1', '#e9a3c0'];
  var confetti = function (from, n) {
    if (reduce || !from || !from.animate) return;
    var r = from.getBoundingClientRect(), ox = r.left + r.width / 2, oy = r.top + r.height / 2;
    var layer = doc.createElement('div'); layer.className = 'confetti-layer'; layer.setAttribute('aria-hidden', 'true'); doc.body.appendChild(layer);
    for (var i = 0; i < n; i++) {
      var el = doc.createElement('i'); el.className = 'cf ' + (i % 3 ? 'strip' : 'dot'); el.style.background = COLORS[i % COLORS.length];
      el.style.left = ox + 'px'; el.style.top = oy + 'px'; layer.appendChild(el);
      var a = (-90 + (Math.random() - 0.5) * 140) * Math.PI / 180, v = 260 + Math.random() * 260, dx = Math.cos(a) * v, dy = Math.sin(a) * v;
      el.animate([{ transform: 'translate(0,0) rotate(0)', opacity: 1 }, { transform: 'translate(' + dx * 0.7 + 'px,' + dy * 0.7 + 'px) rotate(' + (Math.random() * 540) + 'deg)', opacity: 1, offset: 0.55 },
        { transform: 'translate(' + dx + 'px,' + (dy + 420) + 'px) rotate(' + (Math.random() * 900) + 'deg)', opacity: 0 }], { duration: 1500 + Math.random() * 700, easing: 'cubic-bezier(.2,.6,.4,1)', fill: 'forwards' });
    }
    setTimeout(function () { layer.remove(); }, 2600);
  };
  // Splits a heading into words that rise in one after another.
  var riseWords = function (el, text) {
    if (reduce) { el.textContent = text; return; }
    el.innerHTML = text.split(' ').map(function (w, i) { return '<span class="w" style="animation-delay:' + (0.05 + i * 0.07).toFixed(2) + 's">' + esc(w) + '</span>'; }).join(' ');
  };
  var tsFor = function (form) { return window.apTsMount ? window.apTsMount(form) : noTs; };

  /* ---------- /book/buy ---------- */
  var grid = $('.shop-grid');
  if (grid) {
    var co = $('[data-checkout]'), form = $('[data-co-form]'), status = form.querySelector('.form-status'), lines = $('[data-lines]'), payBtn = $('[data-pay]');
    var couponForm = $('[data-coupon]'), couponMsg = $('[data-coupon-msg]'), ts = tsFor(form);
    // Back from Stripe's page without paying: say so once, and drop the marker from the address.
    if (new URLSearchParams(location.search).get('payment') === 'cancelled') {
      var pvEl = $('[data-preview]'), back = doc.createElement('p'); back.className = 'shop-preview'; back.setAttribute('role', 'status'); back.setAttribute('data-cancelled', '');
      back.textContent = 'Payment cancelled. Nothing was charged. Choose an edition whenever you are ready.';
      if (pvEl) pvEl.parentNode.insertBefore(back, pvEl);
      try { history.replaceState(null, '', location.pathname); } catch (e) {}
    }
    var cfg = null, chosen = null, code = (new URLSearchParams(location.search).get('code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16), quoteSeq = 0, last = null;
    if (code) couponForm.code.value = code;

    var shownTotal = 0;
    var renderLines = function (q) {
      var before = last ? last.total : 0;
      last = q;
      var rows = [[chosen.name + (q.qty > 1 ? ' × ' + q.qty : ''), inr(q.subtotal)]];
      if (q.discount) rows.push(['Discount' + (q.coupon ? ' (' + q.coupon + ', ' + q.pct + '%)' : ''), '−' + inr(q.discount)]);
      rows.push(['Shipping', q.shipping ? inr(q.shipping) : 'Free']);
      lines.innerHTML = rows.map(function (r, i) { return '<div style="--i:' + i + '"><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') + '<div class="shop-total" style="--i:' + rows.length + '"><dt>Total</dt><dd>' + esc(inr(q.total)) + '</dd></div>';
      payBtn.textContent = 'Pay ' + inr(q.total) + ' securely';
      // the total rolls from its old value to the new one
      var dd = lines.querySelector('.shop-total dd');
      if (!reduce && before && before !== q.total) {
        dd.classList.add('bump'); var t0 = 0, from = before, to = q.total;
        var step = function (t) { if (!t0) t0 = t; var k = Math.min(1, (t - t0) / 550), e = 1 - Math.pow(1 - k, 3); dd.textContent = inr(Math.round(from + (to - from) * e)); if (k < 1) requestAnimationFrame(step); else dd.textContent = inr(to); };
        requestAnimationFrame(step);
      }
      shownTotal = q.total;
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
      $$('.shop-card').forEach(function (c) { if (c.dataset.format !== p.id) c.classList.remove('is-chosen'); });
      var wasHidden = co.hidden;
      co.hidden = false; requote();
      if (wasHidden) { Array.prototype.forEach.call(form.children, function (c, i) { c.style.setProperty('--i', i); }); co.classList.remove('enter'); void co.offsetWidth; co.classList.add('enter'); }
      var card = $('.shop-card[data-format="' + p.id + '"]'); if (card) { card.classList.remove('is-chosen'); void card.offsetWidth; card.classList.add('is-chosen'); }
      co.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      setTimeout(function () { form.name.focus({ preventScroll: true }); }, 400);
    };

    api('/api/shop/config').then(function (r) {
      if (!r.ok) return;
      cfg = r.j;
      if (cfg.preview) { var pv = $('[data-preview]'); pv.hidden = false; if (!cfg.payReady) pv.insertAdjacentHTML('beforeend', ' Set up test payment credentials in Admin → Settings to place a preview order.'); }
      cfg.products.forEach(function (p) {
        var card = $('.shop-card[data-format="' + p.id + '"]'); if (!card) return;
        var foot = card.querySelector('[data-foot]'), price = card.querySelector('[data-price]');
        if (p.kind === 'retail') {
          var links = p.retailers.map(function (x) { return x.url ? '<a class="btn btn-ghost" href="' + esc(x.url) + '" target="_blank" rel="noopener" data-retailer="' + esc(x.name) + '">' + esc(x.name) + ' <span aria-hidden="true">↗</span></a>' : ''; }).join('');
          price.textContent = links ? '' : 'Coming soon';
          if (links) foot.insertAdjacentHTML('beforeend', '<div class="shop-retail">' + links + '</div>');
          return;
        }
        if (p.contents && p.contents.length) { var ul = card.querySelector('[data-contents]'); if (ul) { ul.innerHTML = p.contents.map(function (x, i) { return '<li style="--i:' + i + '">' + esc(x) + '</li>'; }).join(''); ul.hidden = false; } }
        if (p.price) price.innerHTML = esc(inr(p.price)) + (p.shipping ? ' <small>+ ' + esc(inr(p.shipping)) + ' shipping</small>' : ' <small>free shipping</small>');
        if (p.left !== null && p.left !== undefined) {
          foot.insertAdjacentHTML('beforeend', '<p class="shop-left"><span>' + (p.left ? '<b>' + p.left + '</b> of ' + p.limit + ' left' : 'Sold out') + '</span></p>');
          var lft = foot.querySelector('.shop-left b'); if (lft) { var txt = lft.textContent; onView([lft], function () { countUp(lft, txt, 1100); }, 0.8); }
          var no = card.querySelector('[data-boxno]'); if (no && p.left) no.textContent = String(p.limit - p.left + 1); // the number the next box will carry
        }
        if (p.buyable && p.left !== 0) {
          var b = doc.createElement('button'); b.type = 'button'; b.className = 'btn btn-primary'; b.textContent = 'Choose ' + p.name;
          b.addEventListener('click', function () { choose(p); }); foot.appendChild(b);
        }
      });
    });

    form.qty.addEventListener('change', function () { requote(); });
    onView($$('.shop-card'), function (c) { c.classList.add('seen'); }, 0.35);
    onView($$('[data-box]'), function (b) { setTimeout(function () { b.classList.add('open'); }, reduce ? 0 : 250); }, 0.45);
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
      var viaStripe = cfg && cfg.provider === 'stripe';
      Promise.all([ts.get(), viaStripe ? true : loadRzp().catch(function () { return null; })]).then(function (res) {
        if (!res[1]) throw { msg: 'The payment window couldn’t load. Please check your connection and try again.' };
        data.turnstile = res[0];
        return api('/api/shop/checkout', data).then(function (r) {
          ts.reset();
          if (!r.ok) {
            if (r.j.fields) Object.keys(r.j.fields).forEach(function (k) { var el = form[k]; if (el && el.setAttribute) el.setAttribute('aria-invalid', 'true'); });
            throw { msg: r.j.error || 'Something went wrong. Please try again.' };
          }
          if (r.j.stripe && r.j.stripe.url) {
            // Stripe's own page takes the payment. The order key stays in this browser for the way back; the email has the full link too.
            try { sessionStorage.setItem('ap_access_' + r.j.order, r.j.access); } catch (e) {}
            say(status, '', 'Taking you to Stripe’s secure payment page…');
            location.assign(r.j.stripe.url); return;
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
    var qs = new URLSearchParams(location.search), oid = qs.get('o') || '', key = qs.get('k') || '', polls = 0, sid = qs.get('session_id') || '';
    // Back from Stripe: the order key was kept in this browser before leaving. Confirm the payment once, then show the usual order link.
    if (sid) {
      if (!key) { try { key = sessionStorage.getItem('ap_access_' + oid) || ''; } catch (e) {} }
      if (key) { try { history.replaceState(null, '', '/book/order?o=' + encodeURIComponent(oid) + '&k=' + encodeURIComponent(key)); } catch (e) {} }
    }
    var title = $('[data-o-title]'), sub = $('[data-o-sub]');
    var STEPS = ['paid', 'packed', 'shipped', 'delivered'];
    var renderOrder = function (o) {
      var heading = o.status === 'pending' ? 'Waiting for payment confirmation…' : o.status === 'cancelled' ? 'This order was cancelled' : 'Thank you, ' + o.name.split(' ')[0] + '.';
      if (title.getAttribute('data-said') !== heading) { title.setAttribute('data-said', heading); riseWords(title, heading); }
      // the first time a paid order is seen in this browser: a small celebration
      var seenKey = 'ap_paid_' + o.id;
      if (o.status !== 'pending' && o.status !== 'cancelled') {
        var yayBox = $('[data-o-yay]'), first = false;
        try { first = !sessionStorage.getItem(seenKey) && !localStorage.getItem(seenKey); localStorage.setItem(seenKey, '1'); } catch (e) {}
        if (first && yayBox.hidden) { yayBox.hidden = false; var yb = $('[data-o-yay-btn]'); requestAnimationFrame(function () { yb.classList.add('go'); setTimeout(function () { confetti(yb, 70); }, 300); });
          yb.onclick = function () { yb.classList.remove('go'); void yb.offsetWidth; yb.classList.add('go'); confetti(yb, 40); }; }
      }
      sub.textContent = 'Order ' + o.id + (o.edition && o.limit ? ' · Box ' + o.edition + ' of ' + o.limit : '') + ' · Ships to ' + o.shipTo;
      var steps = $('[data-o-steps]'); steps.hidden = o.status === 'pending' || o.status === 'cancelled';
      var at = STEPS.indexOf(o.status);
      $$('li', steps).forEach(function (li, i) { li.style.setProperty('--i', i); li.classList.toggle('done', i <= at); li.toggleAttribute('aria-current', i === at); });
      var dl = $('[data-o-lines]'), pr = o.price, rows = [[o.product + (o.qty > 1 ? ' × ' + o.qty : ''), inr(pr.subtotal)]];
      if (pr.discount) rows.push(['Discount' + (pr.coupon ? ' (' + pr.coupon + ')' : ''), '−' + inr(pr.discount)]);
      rows.push(['Shipping', pr.shipping ? inr(pr.shipping) : 'Free']);
      if (o.tracking) rows.push(['Tracking', (o.courier ? o.courier + ' · ' : '') + o.tracking]);
      dl.innerHTML = rows.map(function (r, i) { return '<div style="--i:' + i + '"><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>'; }).join('') + '<div class="shop-total"><dt>' + (o.status === 'pending' ? 'Total' : 'Paid') + '</dt><dd>' + esc(inr(pr.total)) + '</dd></div>';
      dl.hidden = false;
      renderLetter(o);
    };
    var letterSec = $('[data-letter]'), lf = $('[data-letter-form]'), lbody = $('[data-letter-body]'), lstatus = lf && lf.querySelector('.form-status'), touched = false, rev = 0; // rev: bumped on every edit, so a slow save never overwrites newer typing
    var legacyGeneric = $('[data-legacy-generic]'), legacyLetter = false;
    var count = function () { var n = Array.from(lf.body.value).length, max = Number($('[data-max]').textContent); $('[data-count]').textContent = n; $('[data-count]').parentNode.classList.toggle('over', n > max); };
    var renderLetter = function (o) {
      var L = o.letter;
      if (!L || o.status === 'pending' || o.status === 'cancelled') { letterSec.hidden = true; $('[data-letter-jump]').hidden = true; return; }
      letterSec.hidden = false;
      $('[data-max]').textContent = L.maxChars; lf.body.maxLength = L.maxChars + 200;
      legacyLetter = L.mode === 'personal';
      $('[data-letter-jump]').hidden = !L.open;
      $('[data-legacy-letter]').hidden = legacyGeneric.hidden = !legacyLetter || !L.open;
      $('[data-privacy]').textContent = 'Aakash uses your letter to write back to you. Its text is deleted from the shop records ' + L.keepDays + ' days after shipping or cancellation.';
      $('[data-help]').textContent = L.helpline ? 'If writing this brings up something heavy, you don’t have to carry it alone. ' + L.helpline + '.' : '';
      if (!touched) {
        lf.personal.checked = L.mode === 'reply'; lf.body.value = L.body || ''; lf.sendCopy.checked = !legacyLetter && L.sendCopy;
        letterSec.classList.toggle('stamped', L.mode === 'generic');
        lbody.hidden = !lf.personal.checked; count();
      }
      var open = L.open;
      $$('input, textarea, button', lf).forEach(function (el) { el.disabled = !open; });
      if (!open) say(lstatus, '', L.mode === 'reply' ? 'Aakash’s personal reply is sealed in your box.' : legacyLetter ? 'Your original letter is sealed in your box.' : 'Your box carries Aakash’s letter to readers.');
      else if (L.saved && !touched && !legacyLetter) say(lstatus, 'success', L.mode === 'reply' ? 'Your letter is saved for Aakash. You can change it until your box is packed.' : 'Saved: your box will carry a letter from Aakash. You can still write to him until it is packed.');
    };
    if (lf) {
      lf.personal.addEventListener('change', function () { touched = true; rev++; say(lstatus, '', ''); letterSec.classList.remove('stamped'); lbody.hidden = !lf.personal.checked; if (lf.personal.checked) lf.body.focus(); });
      lf.body.addEventListener('input', function () { if (!touched) say(lstatus, '', ''); touched = true; rev++; count(); });
      lf.addEventListener('submit', function (e) {
        e.preventDefault();
        var btn = lf.querySelector('button'), useGeneric = e.submitter === legacyGeneric;
        var personal = !useGeneric && lf.personal.checked && lf.body.value.trim(), sentRev = rev;
        if (legacyLetter && !useGeneric && !personal) {
          if (lf.personal.checked) say(lstatus, 'error', 'Write a letter to Aakash before saving this choice.');
          else say(lstatus, 'success', 'Your original letter is still saved for your box.');
          return;
        }
        if (personal && Array.from(lf.body.value.trim()).length > Number($('[data-max]').textContent)) { say(lstatus, 'error', 'Please shorten the letter a little.'); return; } // a discarded draft doesn't count
        btn.disabled = legacyGeneric.disabled = true; say(lstatus, '', 'Saving…');
        api('/api/shop/letter', { order: oid, access: key, mode: personal ? 'reply' : 'generic', body: personal ? lf.body.value : '', sendCopy: !!(personal && lf.sendCopy.checked) }).then(function (r) {
          btn.disabled = legacyGeneric.disabled = false;
          if (!r.ok) { say(lstatus, 'error', r.j.error || 'Could not save. Please try again.'); return; }
          if (rev === sentRev) touched = false; // otherwise keep what was typed while saving
          var msg = r.j.mode === 'reply' ? 'Your letter is saved for Aakash. You can change it until your box is packed.' : 'Saved: your box will carry a letter from Aakash.';
          if (r.j.copy === 'sent') msg += ' A copy is on its way to your inbox.';
          if (r.j.copy === 'failed' || r.j.copy === 'limited') msg += ' We couldn’t email a copy just now; your letter is saved.';
          renderOrder(r.j.order); say(lstatus, 'success', msg);
          letterSec.classList.remove('sealing', 'stamped'); void letterSec.offsetWidth;
          if (r.j.mode === 'reply' && !reduce) { letterSec.classList.add('sealing'); setTimeout(function () { letterSec.classList.remove('sealing'); }, 2900); }
          if (r.j.mode === 'generic') letterSec.classList.add('stamped');
        }, function () { btn.disabled = legacyGeneric.disabled = false; say(lstatus, 'error', 'Could not reach the server. Please try again.'); });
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
        if (!r.ok) { title.textContent = sid && !key ? 'Thank you' : 'We couldn’t find this order'; sub.textContent = sid && !key ? 'If your payment went through, your confirmation email with your order link is on its way.' : 'Please use the link from your confirmation email.'; return; }
        renderOrder(r.j);
        // Right after paying, the confirmation can take a few seconds to arrive from the payment provider.
        if (r.j.status === 'pending' && polls++ < 20) setTimeout(load, 3000);
        else if (r.j.status === 'pending') sub.textContent = 'If you were charged, your order will be confirmed by email shortly. Otherwise, no money was taken.';
      });
    };
    if (sid && key) api('/api/shop/confirm', { order: oid, access: key, stripe_session: sid }).then(load, load); // the webhook settles it as well
    else load();
  }

  /* ---------- the Collector's Edition: scrolling opens the box and lifts each keepsake out ---------- */
  var ce = $('[data-ce]');
  if (ce && !reduce && 'requestAnimationFrame' in window) {
    ce.classList.add('ce-live');
    var stage = $('.ce-stage', ce), box = $('[data-ce-box]', ce), lid = $('.ce-lid', ce), tray = $('.ce-tray', ce), intro = $('[data-ce-intro]', ce);
    // Compartment centres (% of the tray image), packed width/height (% of its width), and angle.
    // The same images sit in the tray and move out, so they carry their position and scale through the lift.
    var PACKED = {
      book: [23, 45, 27, 39, 0], diary: [49, 25, 14.8, 17.5, 0], pen: [60, 25, 12, 15, -37],
      tea: [70, 23, 10.5, 13.5, 0], candle: [83, 24, 10, 14, 0],
      handkerchief: [49, 62, 13.5, 16.5, 0], bookmark: [60, 62, 5, 19, 0],
      letter: [78, 49, 24, 9.2, 0], certificate: [79.5, 70, 25.5, 10.2, 0]
    };
    // Where each piece comes to rest: x, y (% of the stage), width (in units, see below), tilt. Wide and tall screens differ.
    var WIDE = {
      book: [21, 36, 17.8, 0], diary: [42, 29, 13, 3], pen: [54, 29, 8, -36], tea: [67, 29, 13, 1], candle: [83, 29, 9.5, 0],
      handkerchief: [21, 79, 12, 0], bookmark: [43, 71, 6, 0], letter: [73, 56, 19, 0], certificate: [73, 82, 20.5, 0]
    };
    var TALL = {
      book: [24, 30, 29, 0], diary: [58, 24, 20, 0], pen: [83, 24, 12, -36], tea: [59, 44, 22, 0], candle: [83, 43, 15, 0],
      handkerchief: [24, 65, 20, 0], bookmark: [48, 65, 7, 0], letter: [74, 65, 33, 0], certificate: [74, 84, 34, 0]
    };
    var items = $$('[data-ce-item]', ce).map(function (el) { return { el: el, name: el.getAttribute('data-ce-item') }; });
    var W = 0, H = 0, top0 = 0, boxW = 0, trayY = 0, cur = -1, target = 0, raf = 0;
    var trayRatio = Number(tray.getAttribute('height')) / Number(tray.getAttribute('width'));
    var sm = function (a, b, x) { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
    var out = function (x) { return 1 - Math.pow(1 - x, 3); };
    var measure = function () {
      var hd = $('.site-header'); W = stage.clientWidth; H = stage.clientHeight; top0 = hd ? hd.offsetHeight : 76; ce.style.setProperty('--top', top0 + 'px');
      var tall = W < H * 0.8, height = Math.max(100, H - top0), u = Math.min(W, height * (tall ? 0.65 : 1.5)) / 100, L = tall ? TALL : WIDE;
      ce.classList.toggle('ce-compact', tall || W <= 700);
      boxW = (tall ? 88 : 52) * u; trayY = (tall ? 0.1 : 0.11) * H;
      box.style.width = boxW + 'px'; box.style.height = boxW * 0.7 + 'px';
      box.style.marginLeft = -boxW / 2 + 'px'; box.style.marginTop = (-boxW * 0.35 + trayY) + 'px';
      items.forEach(function (it) {
        var l = L[it.name], packed = PACKED[it.name], w = l[2] * u, img = it.el.querySelector('img');
        var h = w * Number(img.getAttribute('height')) / Number(img.getAttribute('width'));
        it.fx = (l[0] - 50) / 100 * W; it.fy = top0 / 2 + (l[1] - 50) / 100 * (H - top0); it.rot = l[3];
        it.px = (packed[0] - 50) / 100 * boxW; it.py = (packed[1] - 50) / 100 * boxW * trayRatio;
        it.sx = packed[2] / 100 * boxW / w; it.sy = packed[3] / 100 * boxW / h; it.pr = packed[4];
        it.el.style.width = w + 'px'; it.el.style.marginLeft = -w / 2 + 'px'; it.el.style.marginTop = -h / 2 + 'px';
      });
    };
    var paint = function (p) {
      ce.style.setProperty('--p', p.toFixed(4));
      // the title leaves, the closed box settles in
      var i0 = sm(0.02, 0.1, p);
      intro.style.opacity = (1 - i0).toFixed(3); intro.style.transform = 'translate3d(0,' + (-i0 * 40).toFixed(1) + 'px,0)'; intro.style.visibility = i0 >= 1 ? 'hidden' : '';
      var settle = sm(0, 0.12, p), lift = sm(0.1, 0.31, p), gone = sm(0.23, 0.31, p), trayOut = sm(0.71, 0.87, p);
      var base = 0.9 + settle * 0.1;
      var trayFade = sm(0.085, 0.11, p) * (1 - trayOut), trayScale = base * (1 - trayOut * 0.3);
      var trayTop = boxW * 0.06 + trayOut * H * 0.22;
      var trayCentre = trayY - boxW * 0.35 + trayTop + boxW * trayRatio * 0.5;
      lid.style.transform = 'translate3d(' + (lift * boxW * 0.1).toFixed(1) + 'px,' + (-lift * H * 0.5).toFixed(1) + 'px,0) rotate(' + (-lift * 9).toFixed(2) + 'deg) scale(' + (base + lift * 0.08).toFixed(4) + ')';
      lid.style.opacity = (1 - gone).toFixed(3);
      tray.style.opacity = trayFade.toFixed(3);
      tray.style.transform = 'translate3d(0,' + trayTop.toFixed(1) + 'px,0) scale(' + trayScale.toFixed(4) + ')';
      ce.style.setProperty('--glow', (sm(0.12, 0.34, p) * (1 - sm(0.8, 1, p) * 0.45)).toFixed(3));
      // Hold on the packed tray, then lift each keepsake from its own compartment.
      items.forEach(function (it, i) {
        var a = 0.36 + i * 0.037, t = sm(a, a + 0.21, p), e = out(t), arc = Math.sin(Math.PI * t) * H * 0.13;
        var px = it.px * trayScale, py = trayCentre + it.py * trayScale;
        var x = px + (it.fx - px) * e, y = py + (it.fy - py) * e - arc;
        var sx = it.sx * trayScale * (1 - e) + e, sy = it.sy * trayScale * (1 - e) + e;
        it.el.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) scale(' + sx.toFixed(4) + ',' + sy.toFixed(4) + ')';
        it.el.style.setProperty('--r', (it.pr + (it.rot - it.pr) * e).toFixed(2) + 'deg'); // the picture turns; its caption stays level
        it.el.style.opacity = (trayFade + (1 - trayFade) * e).toFixed(3);
        it.el.style.zIndex = t > 0 && t < 1 ? 5 : it.name === 'book' ? 3 : 4;
      });
      ce.style.setProperty('--cap', sm(0.84, 0.94, p).toFixed(3));
      ce.classList.toggle('ce-done', p > 0.95);
    };
    var tick = function () {
      raf = 0;
      cur = cur < 0 ? target : cur + (target - cur) * 0.14; // a little inertia keeps it silky on wheel mice
      if (Math.abs(target - cur) < 0.0004) cur = target;
      paint(cur);
      if (cur !== target) raf = requestAnimationFrame(tick);
    };
    var onScroll = function () {
      var r = ce.getBoundingClientRect(), span = r.height - window.innerHeight;
      target = Math.max(0, Math.min(1, -r.top / Math.max(1, span)));
      if (!raf) raf = requestAnimationFrame(tick);
    };
    var relayout = function () { measure(); cur = -1; onScroll(); };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', relayout);
    Promise.all($$('img', ce).map(function (im) { return im.decode ? im.decode().catch(function () {}) : null; })).then(relayout);
    relayout();
  }
  // the page's buy button follows the shop's state
  var ceCta = $('[data-ce-cta]');
  if (ceCta) api('/api/shop/config').then(function (r) {
    var cb = r.ok && (r.j.products || []).filter(function (x) { return x.id === 'collector'; })[0];
    if (!cb || !cb.buyable || !cb.price) return;
    ceCta.querySelector('.btn-primary').textContent = 'Get the Collector’s Box · ' + inr(cb.price);
    var note = $('[data-ce-note]'); if (note) note.textContent = cb.left === null || cb.left === undefined ? '' : cb.left + ' of ' + cb.limit + ' left.';
  });

  /* ---------- /partners: join (open programme) ---------- */
  var joinForm = $('[data-join]');
  if (joinForm) {
    var jst = joinForm.querySelector('.form-status'), jts = tsFor(joinForm), jbtn = joinForm.querySelector('button[type=submit]');
    var jpc = $('[data-pa-cards]'), jhero = $('.pa-hero');
    if (jpc && jhero && fine && !reduce) {
      jhero.addEventListener('pointermove', function (e) { var r = jhero.getBoundingClientRect(); jpc.style.setProperty('--px', ((e.clientX - r.left) / r.width - 0.5).toFixed(3)); jpc.style.setProperty('--py', ((e.clientY - r.top) / r.height - 0.5).toFixed(3)); });
      jhero.addEventListener('pointerleave', function () { jpc.style.setProperty('--px', 0); jpc.style.setProperty('--py', 0); });
    }
    // Which form is open is decided now, by the server: joining, applying, or neither yet.
    api('/api/shop/config').then(function (r) {
      if (!r.ok) return; var ap = $('[data-apply]');
      if (r.j.join) { joinForm.hidden = false; if (ap) ap.hidden = true; }
      else if (r.j.apply && ap) { joinForm.hidden = true; ap.hidden = false; }
      else { joinForm.hidden = false; if (ap) ap.hidden = true; jbtn.disabled = true; say(jst, '', 'Joining opens very soon. Please check back shortly.'); }
    });
    joinForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!joinForm.reportValidity()) return;
      jbtn.disabled = true; say(jst, '', 'Sending…');
      var sentEmail = joinForm.email.value.trim(); // the address the code is sent to, used again for the code step
      jts.get().then(function (tok) { return api('/api/auth/join', { name: joinForm.name.value.trim(), email: sentEmail, handle: joinForm.handle.value.trim(), agree: joinForm.agree.checked, turnstile: tok }); })
        .then(function (r) {
          jts.reset(); jbtn.disabled = false;
          if (r.ok) { joinEmail = sentEmail; say(jst, '', ''); joinForm.hidden = true; jcode.hidden = false; say(jcode.querySelector('.form-status'), 'success', r.j.message || 'Check your inbox for a 6-digit code.'); jcode.code.focus(); }
          else say(jst, 'error', r.j.error || 'Something went wrong. Please try again.');
        }, function () { jbtn.disabled = false; say(jst, 'error', 'Could not reach the server. Please try again.'); });
    });
  }

  // Step 2 of joining: the emailed code and a password create the account and sign in.
  var jcode = $('[data-join-code]'), joinEmail = '';
  if (joinForm && jcode) {
    var cst = jcode.querySelector('.form-status'), cbtn = jcode.querySelector('button[type=submit]');
    jcode.addEventListener('submit', function (e) {
      e.preventDefault();
      var code = jcode.code.value.replace(/\s/g, ''), pw = jcode.password.value;
      if (!/^\d{6}$/.test(code)) return say(cst, 'error', 'Please enter the 6-digit code from the email.');
      if (pw.length < 10) return say(cst, 'error', 'Please choose a password of at least 10 characters.');
      cbtn.disabled = true; say(cst, '', 'Joining…');
      api('/api/auth/password', { email: joinEmail, code: code, password: pw }).then(function (r) {
        if (r.ok && r.j.home) { say(cst, 'success', 'Welcome! Opening your dashboard…'); confetti(cbtn, 40); setTimeout(function () { location.assign(r.j.home); }, 600); return; }
        cbtn.disabled = false; say(cst, 'error', r.j.error || 'Something went wrong. Please try again.');
      }, function () { cbtn.disabled = false; say(cst, 'error', 'Could not reach the server. Please try again.'); });
    });
    var again = jcode.querySelector('[data-join-again]');
    if (again) again.addEventListener('click', function () { jcode.hidden = true; joinForm.hidden = false; joinForm.email.focus(); });
  }

  /* ---------- /partners application ---------- */
  var applyForm = $('[data-apply]');
  if (applyForm) {
    var ast = applyForm.querySelector('.form-status'), ats = tsFor(applyForm);
    var pc = $('[data-pa-cards]'), hero = $('.pa-hero');
    if (pc && hero && fine && !reduce) {
      hero.addEventListener('pointermove', function (e) { var r = hero.getBoundingClientRect(); pc.style.setProperty('--px', ((e.clientX - r.left) / r.width - 0.5).toFixed(3)); pc.style.setProperty('--py', ((e.clientY - r.top) / r.height - 0.5).toFixed(3)); });
      hero.addEventListener('pointerleave', function () { pc.style.setProperty('--px', 0); pc.style.setProperty('--py', 0); });
    }
    api('/api/shop/config').then(function (r) { if (r.ok && r.j.preview) $('[data-preview]').hidden = false; });
    applyForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!applyForm.reportValidity()) return;
      var btn = applyForm.querySelector('button'); btn.disabled = true; say(ast, '', 'Sending…');
      ats.get().then(function (tok) {
        var d = { turnstile: tok }; ['name', 'email', 'handles', 'audience', 'message'].forEach(function (k) { d[k] = applyForm[k].value.trim(); });
        return api('/api/partners/apply', d);
      }).then(function (r) { ats.reset(); btn.disabled = false; say(ast, r.ok ? 'success' : 'error', r.j.message || r.j.error || 'Something went wrong.'); if (r.ok) { applyForm.reset(); confetti(btn, 50); } },
        function () { btn.disabled = false; say(ast, 'error', 'Could not reach the server. Please try again.'); });
    });
  }
})();
