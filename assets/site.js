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
    try { window.apGaEvent?.(name, props); } catch (e) {}
  }
  window.apTrack = track;
  // one view event per page; pages can name a more specific one (project_view, article_view, quote_view, confirm_page_view)
  (function () {
    var v = doc.querySelector('[data-view-event]');
    track('pageview', {});
    if (v) track(v.getAttribute('data-view-event'), { slug: v.getAttribute('data-slug') || '' });
  })();
  doc.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    var kind = a.getAttribute('data-track');
    if (kind) {
      var props = { label: a.getAttribute('data-label') || a.textContent.trim().slice(0, 60), href: a.href };
      if (a.dataset.market) props.market = a.dataset.market;
      if (a.dataset.retailFormat) props.format = a.dataset.retailFormat;
      track(kind, props);
    }
    else if (a.host && a.host !== location.host) track('outbound_click', { href: a.href });
  });

  /* ---------- bookstore region, with worldwide links in the initial page ---------- */
  var marketBlocks = Array.from(doc.querySelectorAll('[data-marketplaces]'));
  if (marketBlocks.length) {
    var marketPreference = 'ap-book-market';
    var savedMarket = ls.get(marketPreference);
    var formatNames = { paperback: 'Paperback', hardcover: 'Hardcover', kindle: 'Kindle' };
    var missingFormats = function (group) {
      var present = group ? Array.from(group.querySelectorAll('[data-retail-format]'), function (a) { return a.dataset.retailFormat; }) : [];
      return Object.keys(formatNames).filter(function (format) { return !present.includes(format); });
    };
    var chooseMarket = function (code) {
      marketBlocks.forEach(function (block) {
        var select = block.querySelector('[data-market-select]');
        var status = block.querySelector('[data-market-status]');
        var recommendation = block.querySelector('[data-market-recommended]');
        var option = Array.from(select.options).find(function (o) { return o.value === code; });
        select.value = option ? code : '';
        var group = option && code ? block.querySelector('[data-market-group="' + code + '"]') : null;
        var display = group?.cloneNode(true);
        // The recommendation is inserted before the source directory. Do not
        // let a later selection mistake this filtered clone for full availability.
        display?.removeAttribute('data-market-group');
        if (code === 'IN' && block.dataset.marketplaces === 'buy' && display) {
          display.querySelectorAll('li').forEach(function (item) { if (!item.querySelector('[data-retail-format="kindle"]')) item.remove(); });
        }
        recommendation.replaceChildren();
        recommendation.hidden = !display?.querySelector('li');
        if (!recommendation.hidden) recommendation.append(display);
        var missing = block.dataset.marketplaces === 'reviews' ? [] : missingFormats(group);
        status.textContent = !code ? '' : !group ? 'No links are listed for this region yet. See the other storefronts below.' :
          missing.length ? 'Check other storefronts for ' + missing.map(function (format) { return formatNames[format]; }).join(', ') + '.' : '';
        status.hidden = !status.textContent;
        var localStores = block.nextElementSibling;
        if (localStores?.matches('[data-india-stores]')) localStores.open = !code || code === 'IN' || !group;
      });
      doc.querySelectorAll('[data-india-price]').forEach(function (el) { el.hidden = !!code && code !== 'IN'; });
    };
    marketBlocks.forEach(function (block) {
      var select = block.querySelector('[data-market-select]');
      select.closest('.market-control').hidden = false;
      select.addEventListener('change', function () {
        ls.set(marketPreference, select.value || 'all');
        savedMarket = select.value || 'all';
        chooseMarket(select.value);
        track('marketplace_selected', { market: savedMarket });
        if (select.value && block.dataset.marketplaces !== 'reviews') {
          var group = block.querySelector('[data-market-group="' + select.value + '"]');
          missingFormats(group).forEach(function (format) { track('edition_unavailable', { format: format, market: select.value }); });
        }
      });
    });
    var previewMarket = q.get('region');
    if (previewMarket && marketBlocks.some(function (block) {
      return Array.from(block.querySelector('[data-market-select]').options).some(function (o) { return o.value === previewMarket; });
    })) {
      savedMarket = previewMarket;
      chooseMarket(previewMarket);
    } else if (savedMarket) chooseMarket(savedMarket === 'all' ? '' : savedMarket);
    else fetch('/api/book/market', { cache: 'no-store' }).then(function (res) {
      return res.ok ? res.json() : {};
    }).then(function (data) { if (!savedMarket) chooseMarket(data.region || ''); }).catch(function () {});
  }

  /* ---------- share: native share sheet where available, otherwise copy the link ---------- */
  doc.querySelectorAll('[data-share]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var url = btn.getAttribute('data-url') || location.href, title = btn.getAttribute('data-title') || doc.title, slug = btn.getAttribute('data-slug') || '';
      var note = btn.parentNode.querySelector('.share-note');
      function said(t) { if (note) { note.textContent = t; setTimeout(function () { note.textContent = ''; }, 2500); } }
      if (navigator.share) { navigator.share({ title: title, url: url }).then(function () { track('share', { network: 'native', slug: slug }); }).catch(function () {}); return; }
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () { said('Link copied'); track('copy_link', { network: 'copy', slug: slug }); }, function () { said(url); });
    });
  });

  /* ---------- site navigation ---------- */

  // These pressure-weighted pen strokes draw the lettering from the approved Author menu study.
  function prepareNavInk(canvas, context) {
    var strokes = [], length = 0;
    function stroke(x, y, pressure, segments) {
      var points = [{ x, y, radius: Math.max(.85, pressure * .55), length }];
      segments.forEach(function ([ax, ay, bx, by, endX, endY, endPressure]) {
        var steps = Math.ceil(Math.hypot(x - ax, y - ay) + Math.hypot(ax - bx, ay - by) + Math.hypot(bx - endX, by - endY));
        for (var i = 1; i <= steps; i++) {
          var t = i / steps, u = 1 - t;
          var nextX = x*u*u*u + 3*ax*t*u*u + 3*bx*t*t*u + endX*t*t*t;
          var nextY = y*u*u*u + 3*ay*t*u*u + 3*by*t*t*u + endY*t*t*t;
          var last = points[points.length - 1];
          length += Math.hypot(nextX - last.x, nextY - last.y);
          var width = pressure + (endPressure - pressure) * t*t*(3 - 2*t);
          points.push({ x: nextX, y: nextY, radius: Math.max(.85, width * .55), length });
        }
        x = endX; y = endY; pressure = endPressure;
      });
      strokes.push(points);
    }
    stroke(64,83,1,[
      [30,86,23,62,49,46,3.2],[64,36,91,39,98,53,1.1],[110,75,58,141,31,147,4.8],
      [7,153,17,127,44,119,1.1],[74,111,108,41,138,26,2],
      [142,25,138,33,134,42,5.4],[122,69,94,130,98,144,7.6],[103,160,135,129,146,107,1.3]
    ]);
    stroke(39,110,.6,[[58,96,118,90,158,94,3],[163,95,165,96,166,96,.45]]);
    function lowerA(x,y){
      stroke(x+32,y+8,1.5,[
        [x+36,y-6,x+18,y-4,x+7,y+11,5.4],[x-6,y+30,x+2,y+41,x+16,y+25,2.3],
        [x+23,y+18,x+32,y+7,x+35,y-1,1.6],[x+32,y+6,x+22,y+27,x+27,y+30,5.4],
        [x+30,y+33,x+42,y+20,x+50,y+12,1.2]
      ]);
    }
    lowerA(131,95);
    stroke(170,121,1.5,[
      [187,97,217,39,231,51,1.8],[241,61,202,93,189,102,3.3],
      [186,109,181,119,178,125,6.2],[190,108,207,86,215,95,2.2],
      [220,103,206,110,192,110,2.7],[204,111,198,132,212,124,5.4],[218,120,224,112,230,107,1.3]
    ]);
    lowerA(217,94);
    stroke(258,115,1.2,[
      [268,106,284,90,286,84,1.8],[269,91,302,111,278,124,5.5],
      [268,130,255,120,263,116,1.8],[275,124,293,117,306,102,1.2],
      [324,82,341,45,350,53,1.6],[358,60,325,91,311,100,3.5],
      [307,108,304,117,300,124,6.6],[317,105,331,89,335,94,1.8],
      [340,100,320,124,335,124,5.5],[349,124,373,99,393,97,.55]
    ]);
    stroke(84,173,.55,[[141,148,265,135,344,141,3.7],[376,143,380,149,331,151,.9],[297,153,235,153,210,161,.35]]);
    context.scale(canvas.width / 410, canvas.height / 200);
    var foil = context.createLinearGradient(30, 14, 365, 150);
    foil.addColorStop(0, '#ca8430'); foil.addColorStop(.32, '#ffd484');
    foil.addColorStop(.68, '#f0ad53'); foil.addColorStop(1, '#ffe0a3');
    return function draw(progress) {
      context.clearRect(0, 0, 410, 200);
      context.fillStyle = foil;
      var end = progress * length;
      var tip;
      for (var points of strokes) {
        context.beginPath();
        for (var point of points) {
          if (point.length > end) break;
          context.moveTo(point.x + point.radius, point.y);
          context.arc(point.x, point.y, point.radius, 0, 2 * Math.PI);
          tip = point;
        }
        context.fill();
      }
      if (tip && progress < 1) {
        context.fillStyle = '#ffedc7';
        context.beginPath();
        context.arc(tip.x, tip.y, 2.5, 0, 2 * Math.PI);
        context.fill();
      }
    };
  }

  function prepareNavRoutes(panel, canvas, context, motion) {
    var tree = panel.querySelector('.nav-route-tree'), origin = tree.querySelector('.nav-route-root');
    var pathLabel = panel.querySelector('.nav-route-path');
    var groups = Array.from(tree.querySelectorAll('.nav-group'), function (group) {
      return { label: group.querySelector('p'), links: Array.from(group.querySelectorAll('a')) };
    });
    var links = groups.flatMap(function (group) { return group.links; });
    var initial = tree.querySelector('[aria-current="page"]'), selected = initial, hovered;
    var active = false, frame = 0, openedAt, selectedAt, wires = [], width, height, dpr;
    function point(element, after, bounds) {
      var box = element.getBoundingClientRect();
      // Keep local coordinates stable through the panel's entrance transform.
      return [
        (after ? box.right - bounds.left : box.left - bounds.left) * width / bounds.width + (after ? 8 : -5),
        (box.top + box.height / 2 - bounds.top) * height / bounds.height
      ];
    }
    function wire(from, to, group, link, bounds) {
      var [x, y] = point(from, true, bounds), [endX, endY] = point(to, false, bounds);
      var points = Array.from({ length: 41 }, function (_, i) {
        var t = i / 40, u = 1 - t;
        return [x + (endX - x) * (1.59*u*u*t + 1.41*u*t*t + t*t*t), y + (endY - y)*t*t*(3 - 2*t)];
      });
      return { points, group, link };
    }
    function measure() {
      if (!active || !tree.clientWidth) return;
      width = tree.clientWidth; height = tree.clientHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      var bounds = tree.getBoundingClientRect();
      wires = groups.flatMap(function (group) {
        return [wire(origin, group.label, group, null, bounds)].concat(group.links.map(function (link) {
          return wire(group.label, link, group, link, bounds);
        }));
      });
      queue();
    }
    function draw(now) {
      frame = 0;
      if (!active || !wires.length) return;
      var opening = motion.matches ? 1 : Math.min(1, Math.max(0, (now - openedAt) / 480));
      var tracing = motion.matches ? 1 : Math.min(1, Math.max(0, (now - selectedAt) / 390));
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);
      context.lineCap = 'round';
      function dot(point, radius, fill) {
        context.fillStyle = fill;
        context.beginPath();
        context.arc(point[0], point[1], radius, 0, 2 * Math.PI);
        context.fill();
      }
      function drawWire(points, progress, color, lineWidth) {
        var end = Math.round(Math.min(1, progress) * 40);
        if (end <= 0) return;
        context.strokeStyle = color;
        context.lineWidth = lineWidth;
        context.beginPath();
        context.moveTo(...points[0]);
        for (var i = 1; i <= end; i++) context.lineTo(...points[i]);
        context.stroke();
        dot(points[0], 2.5, color);
        dot(points[end], 2.5, color);
        return end;
      }
      wires.forEach(function (route) {
        var reveal = route.link ? (opening - .38) * 1.62 : opening * 2.55;
        var tip = drawWire(route.points, reveal, '#597083', 1.15);
        if (tip && tip < 40) dot(route.points[tip], 2.5, '#00d4aa');
      });
      if (selected) wires.forEach(function (route) {
        if (route.link ? route.link !== selected : !route.group.links.includes(selected)) return;
        var reveal = route.link ? (opening - .38) * 1.62 : opening * 2.55;
        var signal = route.link ? (tracing - .42) * 1.73 : tracing * 2.4;
        var end = drawWire(route.points, Math.min(reveal, signal), '#00d4aa', 1.7);
        if (end && end < 40) {
          dot(route.points[end], 6, '#00d4aa38');
          dot(route.points[end], 2.7, '#cefff4');
        }
      });
      if (opening < 1 || (selected && tracing < 1)) queue();
    }
    function queue() { if (!frame) frame = requestAnimationFrame(draw); }
    function select(link) {
      if (!active) return;
      var next = link || initial;
      if (next === selected && selectedAt !== undefined) return;
      selected = next;
      selectedAt = performance.now();
      pathLabel.textContent = selected ? selected.getAttribute('href') : '/developer';
      links.forEach(function (item) { item.toggleAttribute('data-traced', item === selected); });
      groups.forEach(function (group) { group.label.toggleAttribute('data-traced', group.links.includes(selected)); });
      queue();
    }
    links.forEach(function (link) {
      link.addEventListener('pointerenter', function (event) {
        if (event.pointerType === 'mouse') { hovered = link; select(link); }
      });
      link.addEventListener('pointerleave', function () {
        hovered = null;
        select(links.includes(doc.activeElement) ? doc.activeElement : null);
      });
      link.addEventListener('focus', function () { select(link); });
      link.addEventListener('blur', function (event) { select(links.includes(event.relatedTarget) ? event.relatedTarget : hovered); });
    });
    var sizing = new ResizeObserver(measure);
    [tree, origin, ...groups.map(function (group) { return group.label; })].forEach(function (element) { sizing.observe(element); });
    motion.addEventListener('change', function () { if (active) queue(); });
    origin.hidden = false;
    pathLabel.hidden = false;
    return function setRoutes(open) {
      active = open;
      if (open) {
        openedAt = performance.now();
        selectedAt = undefined;
        select(null);
        measure();
      } else {
        cancelAnimationFrame(frame);
        frame = 0;
        hovered = null;
      }
    };
  }

  function prepareNavArtwork(panel) {
    var canvas = panel.querySelector('canvas'), context = canvas && canvas.getContext('2d');
    if (!context) return function () {};
    var motion = matchMedia('(prefers-reduced-motion: reduce)');
    var ink = canvas.classList.contains('nav-handwriting');
    panel.classList.add(ink ? 'nav-popover--ink' : 'nav-popover--routes');
    canvas.hidden = false;
    if (!ink) return prepareNavRoutes(panel, canvas, context, motion);
    var draw = prepareNavInk(canvas, context), start, frame = 0;
    function animate(now) {
      var t = motion.matches ? 1 : Math.min(1, Math.max(0, (now - start) / 880));
      draw(t * (1.18 - .18 * t));
      frame = t < 1 ? requestAnimationFrame(animate) : 0;
    }
    return function setInk(open) {
      cancelAnimationFrame(frame);
      frame = 0;
      if (open) {
        start = performance.now();
        animate(start);
      }
    };
  }

  var header = doc.querySelector('.site-header'), menuBtn = doc.querySelector('.menu-btn');
  if (header) {
    var navMenu = header.querySelector('.nav-menu'), explore = header.querySelector('.nav-explore');
    var exploreButton = explore.querySelector('summary'), menuLabel = menuBtn.querySelector('span');
    var explorePanel = explore.querySelector('.nav-popover'), compactNav = window.matchMedia('(max-width: 1023px)');
    var hoverTimer, openedByHover = false;
    var setArtwork, artworkVisible = false;
    function syncArtwork() {
      var visible = compactNav.matches ? header.classList.contains('open') : explore.open;
      if (artworkVisible === visible) return;
      artworkVisible = visible;
      if (visible && !setArtwork) setArtwork = prepareNavArtwork(explorePanel);
      if (setArtwork) setArtwork(visible);
    }
    function setExplore(open, byHover) {
      clearTimeout(hoverTimer);
      explore.open = open;
      explorePanel.inert = !open;
      openedByHover = !!byHover;
      syncArtwork();
    }
    function setMobileMenu(open) {
      header.classList.toggle('open', open);
      navMenu.inert = compactNav.matches && !open;
      if (navMenu.inert) navMenu.setAttribute('aria-hidden', 'true');
      else navMenu.removeAttribute('aria-hidden');
      menuBtn.setAttribute('aria-expanded', String(open));
      menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      menuLabel.textContent = open ? 'Close' : 'Menu';
      syncArtwork();
    }
    function resetNav() {
      if (compactNav.matches && navMenu.contains(doc.activeElement)) menuBtn.focus();
      if (!compactNav.matches && explore.contains(doc.activeElement)) exploreButton.focus();
      setExplore(compactNav.matches);
      setMobileMenu(false);
    }
    function closeNav(restoreFocus) {
      clearTimeout(hoverTimer);
      if (compactNav.matches && header.classList.contains('open')) {
        if (restoreFocus) menuBtn.focus();
        setMobileMenu(false);
      } else if (!compactNav.matches && explore.open) {
        if (restoreFocus) exploreButton.focus();
        setExplore(false);
      }
    }
    function dismissOutside(event) {
      var area = compactNav.matches ? header : explore;
      if (!area.contains(event.target)) closeNav(false);
    }
    explore.addEventListener('pointerenter', function (event) {
      if (compactNav.matches || event.pointerType !== 'mouse') return;
      clearTimeout(hoverTimer);
      if (!explore.open) hoverTimer = setTimeout(function () { setExplore(true, true); }, 90);
    });
    explore.addEventListener('pointerleave', function (event) {
      if (compactNav.matches || event.pointerType !== 'mouse') return;
      clearTimeout(hoverTimer);
      if (openedByHover) hoverTimer = setTimeout(function () {
        if (!explorePanel.contains(doc.activeElement)) setExplore(false);
      }, 180);
    });
    exploreButton.addEventListener('click', function (event) {
      if (compactNav.matches) return;
      event.preventDefault();
      // A click on an already-hovered trigger keeps the panel open for intentional interaction.
      setExplore(!explore.open || (openedByHover && event.detail > 0));
    });
    menuBtn.addEventListener('click', function () {
      setMobileMenu(!header.classList.contains('open'));
    });
    navMenu.addEventListener('click', function (event) { if (event.target.closest('a')) closeNav(false); });
    doc.addEventListener('keydown', function (event) { if (event.key === 'Escape') closeNav(true); });
    doc.addEventListener('pointerdown', dismissOutside);
    doc.addEventListener('focusin', dismissOutside);
    compactNav.addEventListener('change', resetNav);
    window.addEventListener('pageshow', function (event) { if (event.persisted) resetNav(); });
    header.classList.add('nav-enhanced');
    resetNav();
  }

  // Public HTML is shared. Resolve the dashboard link with the visitor's own session.
  var accountLink = doc.querySelector('.nav-signin');
  if (accountLink) {
    var accountLabel = accountLink.querySelector('span'), sessionCheck;
    function refreshAccountLink() {
      if (sessionCheck) sessionCheck.abort();
      var check = sessionCheck = new AbortController();
      fetch('/api/auth/session', { cache: 'no-store', signal: check.signal }).then(function (response) {
        if (response.ok) return response.json();
      }).then(function (session) {
        if (!session || check.signal.aborted) return;
        var home = session.home;
        accountLink.href = home === '/admin' || home === '/partner' ? home : '/login';
        accountLabel.textContent = home === '/admin' ? 'Admin dashboard' : home === '/partner' ? 'Partner dashboard' : 'Sign in';
      }).catch(function () {});
    }
    refreshAccountLink();
    window.addEventListener('pageshow', function (e) { if (e.persisted) refreshAccountLink(); });
    doc.addEventListener('visibilitychange', function () { if (!doc.hidden) refreshAccountLink(); });
  }

  /* ---------- animated identity switch between / and /developer ---------- */
  var LABEL = { author: 'Author.', developer: '</developer>' };
  var skipVT = false;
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
    ss.set('ap_wipe', mode); skipVT = true;
    wipe('cover', mode, LABEL[mode] || '');
    setTimeout(function () { location.href = a.href; }, 560);
  });
  // The author/developer switch has its own full-screen wipe, so the page transition is skipped for it.
  // A transition cut short (a quick second click, or one skipped below) rejects its promises; that is expected, not an error.
  function quietVT(vt) { ['ready', 'finished', 'updateCallbackDone'].forEach(function (k) { if (vt[k] && vt[k].catch) vt[k].catch(function () {}); }); }
  window.addEventListener('pageswap', function (e) {
    if (!e.viewTransition) return;
    quietVT(e.viewTransition);
    if (skipVT) { e.viewTransition.skipTransition(); return; }
    // Tell the next page that a book is gliding across, so it skips its own opening turn.
    if (doc.querySelector('[data-book3d]')) ss.set('ap_bookvt', String(Date.now()));
  });
  window.addEventListener('pagereveal', function (e) { if (!e.viewTransition) return; quietVT(e.viewTransition); if (pending) e.viewTransition.skipTransition(); });
  var pending = ss.get('ap_wipe');
  if (pending) {
    ss.del('ap_wipe');
    if (!reduce) { var w = wipe('reveal', pending, ''); setTimeout(function () { w.remove(); }, 900); }
  }
  window.addEventListener('pageshow', function (e) { if (e.persisted) { skipVT = false; doc.querySelectorAll('.wipe').forEach(function (w) { w.remove(); }); } });


  /* ---------- Cloudflare Turnstile (explicit render, one widget per form, single-use tokens) ---------- */
  var tsMeta = doc.querySelector('meta[name="turnstile-sitekey"]'), tsKey = tsMeta && tsMeta.content, tsLoad = null;
  function tsApi() {
    if (!tsKey) return Promise.resolve(null);
    if (tsLoad) return tsLoad;
    tsLoad = new Promise(function (resolve) {
      window.apTsReady = function () { resolve(window.turnstile); };
      var sc = doc.createElement('script'); sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=apTsReady'; sc.async = true; sc.defer = true;
      sc.onerror = function () { resolve(null); }; doc.head.appendChild(sc);
      setTimeout(function () { resolve(window.turnstile || null); }, 15000);
    });
    return tsLoad;
  }
  function tsMount(form) {
    var slot = form.querySelector('.ts-slot'), id = null, token = '', waiters = [], failed = false;
    var h = { get: function () {
      if (!tsKey || !slot || failed) return Promise.resolve(token);
      if (token) return Promise.resolve(token);
      return new Promise(function (res) { waiters.push(res); setTimeout(function () { res(token); }, 12000); });
    }, reset: function () { token = ''; slot && slot.classList.remove('ts-done'); if (id !== null && window.turnstile) try { turnstile.reset(id); } catch (e) {} } };
    if (!tsKey || !slot) return h;
    var render = function () {
      tsApi().then(function (ts) {
        if (!ts || id !== null) { if (!ts) { failed = true; waiters.splice(0).forEach(function (w) { w(''); }); } return; }
        id = ts.render(slot, {
          sitekey: tsKey, action: slot.getAttribute('data-action'), appearance: 'interaction-only', size: 'flexible',
          theme: form.closest('.cta-band') ? 'light' : 'dark',
          callback: function (t) { token = t; waiters.splice(0).forEach(function (w) { w(t); }); setTimeout(function () { slot.classList.add('ts-done'); }, 1400); },
          'expired-callback': function () { token = ''; slot.classList.remove('ts-done'); }, 'error-callback': function () { token = ''; waiters.splice(0).forEach(function (w) { w(''); }); return false; }
        });
      });
    };
    // render when the form first comes near the screen or is touched, so pages without interaction stay light
    if ('IntersectionObserver' in window) { var io = new IntersectionObserver(function (es) { if (es.some(function (e) { return e.isIntersecting; })) { io.disconnect(); render(); } }, { rootMargin: '400px' }); io.observe(form); }
    else render();
    form.addEventListener('focusin', render, { once: true });
    return h;
  }
  window.apTsMount = tsMount; // used by admin.js for the sign-in form
  /* ---------- newsletter / signed copy forms ---------- */
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  doc.querySelectorAll('form[data-signup]').forEach(function (form) {
    var status = form.querySelector('.form-status'), btn = form.querySelector('button[type=submit]'), email = form.querySelector('input[type=email]');
    var started = false, ts = tsMount(form);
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
      ts.get().then(function (tok) { return fetch('/api/subscribe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ turnstile: tok, email: val, first_name: fname ? fname.value.trim().slice(0, 60) : '', interests: interests.concat(hidden), consent: !!(consent && consent.checked), website: hp ? hp.value : '', form: form.getAttribute('data-signup'), page: location.pathname, landing: l.url || location.href, ref: l.ref || '' })
      }); }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (res) {
          if (res.ok && res.j.ok) {
            say('success', res.j.message || 'Almost there. Please check your inbox and confirm your subscription.');
            form.querySelectorAll('input,button').forEach(function (el) { if (el.type !== 'hidden') el.disabled = true; });
            track('signup_success', { form: form.getAttribute('data-signup'), interests: interests.concat(hidden).join(','), state: res.j.state || '', partial: !!res.j.partial });
            if (hidden.indexOf('signed_copies') !== -1 || interests.indexOf('signed_copies') !== -1) track('signed_copy_request', { form: form.getAttribute('data-signup') });
          } else {
            say('error', (res.j && res.j.error) || 'Something went wrong. Please try again in a moment.');
            track('signup_error', { form: form.getAttribute('data-signup'), code: (res.j && res.j.code) || 'unknown' });
          }
        })
        .catch(function () { say('error', 'Could not reach the server. Check your connection and try again.'); })
        .then(function () { form.classList.remove('is-loading'); btn.removeAttribute('aria-disabled'); ts.reset(); });
    });
    // The subscription endpoint accepts JSON only. Wait for the handler before allowing input.
    if (form.getAttribute('data-signup') === 'reader-updates') form.hidden = false;
  });


  /* ---------- preference confirmation results on /subscribed ---------- */
  (function () {
    var m = doc.querySelector('[data-prefs-msg]'), q = new URLSearchParams(location.search).get('prefs');
    if (!m || !q) return;
    var text = { updated: 'Your email preferences are updated. Thank you!', expired: 'That link has expired or is not valid. If you need help with your email preferences, contact author@aakashpriyadarshi.com.', error: 'Something went wrong while updating your preferences. Please try again later.' }[q];
    if (text) { m.textContent = text; track('prefs_page_view', { state: q }); }
    if (q !== 'updated') { var y = doc.querySelector('[data-yay]'); if (y) y.remove(); var e = doc.querySelector('.eyebrow'); if (e) e.textContent = 'Preferences'; }
  })();

  /* ---------- /preferences: read-only check, then an explicit Confirm (POST) ---------- */
  (function () {
    var root = doc.querySelector('[data-prefs]'); if (!root) return;
    var status = root.querySelector('[data-prefs-status]'), list = root.querySelector('[data-prefs-topics]'), btn = root.querySelector('[data-prefs-confirm]'), home = root.querySelector('[data-prefs-home]');
    var m = /(?:^#|&)t=([^&]+)/.exec(location.hash), raw = m ? m[1] : '', t = '';
    try { history.replaceState(null, '', location.pathname); } catch (e) {} // keep the token out of the address bar and history
    try { t = decodeURIComponent(raw); } catch (e) { t = ''; }           // malformed encoding is just an invalid link
    var say = function (text, state) { status.textContent = text; home.hidden = false; track('prefs_page_view', { state: state }); };
    var expired = 'That link has expired or is not valid. If you need help with your email preferences, contact author@aakashpriyadarshi.com.';
    if (!t) return say(expired, 'expired');
    var busy = 'Too many attempts. Please wait a few minutes and try again.', unreachable = 'We could not check your link just now. Please try again in a few minutes.';
    fetch('/api/preferences/status?t=' + encodeURIComponent(t), { headers: { Accept: 'application/json' } })
      .then(function (r) {
        if (r.status === 429) return { ok: false, state: 'rate_limited' };
        if (!r.ok) return { ok: false, state: 'error' };
        return r.json();
      })
      .then(function (j) {
        if (!j.ok) return say(j.state === 'rate_limited' ? busy : j.state === 'expired' ? expired : unreachable, j.state || 'error');
        status.textContent = 'Add these topics to the subscription for ' + j.email + '?';
        list.innerHTML = ''; j.topics.forEach(function (n) { var li = doc.createElement('li'); li.textContent = n; list.appendChild(li); });
        list.hidden = false; btn.hidden = false; track('prefs_page_view', { state: 'ready' });
      })
      .catch(function () { say(unreachable, 'error'); });
    btn.addEventListener('click', function () {
      btn.setAttribute('aria-disabled', 'true'); btn.disabled = true; status.textContent = 'Saving…';
      var unsure = 'We could not confirm whether your topics were saved. It is safe to press Confirm again.';
      fetch('/api/preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: t }) })
        .then(function (r) {
          if (r.status === 429) return { state: 'rate_limited' };
          return r.json().catch(function () { return { state: 'unknown' }; }).then(function (j) { return r.ok ? j : { state: j.state === 'error' ? 'error' : 'unknown' }; });
        })
        .then(function (j) {
          var done = j.state === 'updated' || j.state === 'pending';
          var text = {
            updated: 'Done. Your email preferences are updated. Thank you!',
            pending: 'Saved. Your new topics will be added within a few minutes. Thank you!',
            expired: expired,
            gone: 'This address is no longer subscribed, so nothing was changed. If you need help with your email preferences, contact author@aakashpriyadarshi.com.',
            error: 'We could not save your topics just now, so nothing was changed. Please try again in a few minutes.',
            rate_limited: busy
          }[j.state] || unsure;
          say(text, j.state || 'unknown');
          btn.hidden = done || j.state === 'expired' || j.state === 'gone'; list.hidden = !done && btn.hidden;
          if (!btn.hidden) { btn.disabled = false; btn.removeAttribute('aria-disabled'); }
        })
        .catch(function () { say(unsure, 'unknown'); btn.disabled = false; btn.removeAttribute('aria-disabled'); });
    });
  })();

  /* ---------- confirmed page: a happy little celebration ---------- */
  var yay = doc.querySelector('[data-yay]');
  if (yay) {
    var COLORS = ['#f2b35b', '#f6d38f', '#fff4dc', '#ef8a6f', '#9cc5a1', '#e9a3c0'];
    var burst = function (n, power) {
      if (reduce) return;
      var r = yay.getBoundingClientRect(), ox = r.left + r.width / 2, oy = r.top + r.height / 2;
      var layer = doc.createElement('div'); layer.className = 'confetti-layer'; layer.setAttribute('aria-hidden', 'true'); doc.body.appendChild(layer);
      var left = 0;
      for (var i = 0; i < n; i++) {
        var el = doc.createElement('i'), kind = Math.random();
        el.className = kind < 0.12 ? 'cf heart' : kind < 0.55 ? 'cf strip' : 'cf dot';
        el.style.background = kind < 0.12 ? '' : COLORS[i % COLORS.length];
        if (kind < 0.12) el.style.color = COLORS[(i + 3) % COLORS.length];
        el.style.left = ox + 'px'; el.style.top = oy + 'px';
        layer.appendChild(el);
        var ang = (-90 + (Math.random() - 0.5) * 150) * Math.PI / 180, sp = (power * (0.55 + Math.random() * 0.6));
        var vx = Math.cos(ang) * sp, vy = Math.sin(ang) * sp, g = 0.9, drag = 0.985, x = 0, y = 0, rot = Math.random() * 360, vr = (Math.random() - 0.5) * 28;
        var frames = [], steps = 26, sway = (Math.random() - 0.5) * 2;
        for (var k = 0; k <= steps; k++) {
          frames.push({ transform: 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px) rotate(' + rot.toFixed(0) + 'deg) rotateX(' + (rot * 2).toFixed(0) + 'deg)', opacity: k > steps * 0.75 ? Math.max(0, 1 - (k - steps * 0.75) / (steps * 0.25)) : 1 });
          for (var j = 0; j < 4; j++) { vx *= drag; vy = vy * drag + g; x += vx + Math.sin((k * 4 + j) / 6) * sway; y += vy; rot += vr; }
        }
        left++;
        el.animate(frames, { duration: 2200 + Math.random() * 900, easing: 'linear', fill: 'forwards' }).onfinish = function () { if (--left === 0) layer.remove(); };
      }
    };
    var pop = function () { yay.classList.remove('go'); void yay.offsetWidth; yay.classList.add('go'); };
    setTimeout(function () { pop(); setTimeout(function () { burst(110, 22); }, 420); setTimeout(function () { burst(50, 16); }, 900); }, 250);
    yay.addEventListener('click', function () { pop(); setTimeout(function () { burst(70, 20); }, 200); track('yay_click'); });
  }

  /* ---------- 3D book (tilt with cursor, drag or tap to turn) ---------- */
  // Only the page right after a book leaves may use the glide marker; a page without a book clears it.
  if (!doc.querySelector('[data-book3d]')) ss.del('ap_bookvt');
  doc.querySelectorAll('[data-book3d]').forEach(function (el) {
    var b = el.querySelector('.b3'), REST = -18, base = 0;
    // Home hero: as the page scrolls, the book turns square to the reader and its cover opens (see openTo below).
    var pin = el.closest('[data-hero-pin]'), op = { p: 0, e1: 0, e2: 0, s: 1 };
    var cur = { ry: REST, rx: 0 }, tgt = { ry: REST, rx: 0 }, vel = { ry: 0, rx: 0 };
    var raf = 0, drag = null, suppress = false, touched = false, area = el.closest('section') || el, prx = 0, srx = 0;
    // Opening shot: the book swings round from its spine to the cover, then a band of light crosses it. Skipped for
    // reduced motion, below the fold, and when the book has just glided in from another page (a page transition).
    // Skip it only when the book has just glided in from the previous page; a reload or a page without a book plays it.
    var glidedAt = +ss.get('ap_bookvt') || 0, nav = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || {};
    ss.del('ap_bookvt');
    var fromSite = !!glidedAt && Date.now() - glidedAt < 5000 && nav.type !== 'reload' && 'CSSViewTransitionRule' in window;
    var opening = !reduce && !fromSite && el.getBoundingClientRect().top < window.innerHeight * 0.8;
    var openT0 = 0, OPEN_MS = 1500, opened = opening;
    if (opening) { cur.ry = REST + 96; paint(); setTimeout(function () { el.classList.add('opened'); }, 1050); }
    el.classList.add('live');
    function paint() {
      var ry = cur.ry + (base - cur.ry) * op.e1, rx = cur.rx * (1 - op.e1) + 6 * op.e1;
      b.style.setProperty('--ry', ry.toFixed(2) + 'deg');
      b.style.setProperty('--rx', rx.toFixed(2) + 'deg');
      var sx = 0.72 + 0.28 * Math.abs(Math.cos(ry * Math.PI / 180));
      el.style.setProperty('--sx', (sx * (1 - op.e2) + 2 * op.s * op.e2).toFixed(3));
    }
    function loop() {
      var moving = false;
      if (opening) { // a slow, eased turn; any touch hands over to the spring
        if (!openT0) openT0 = performance.now();
        var t = Math.min(1, (performance.now() - openT0) / OPEN_MS);
        if (t < 1 && !drag && !touched) { cur.ry = REST + 96 * Math.pow(1 - t, 3); paint(); raf = requestAnimationFrame(loop); return; }
        opening = false; vel.ry = 0;
      }
      ['ry', 'rx'].forEach(function (k) {
        if (drag && k === 'ry') { vel.ry = 0; return; }
        vel[k] = (vel[k] + (tgt[k] - cur[k]) * 0.07) * 0.8; cur[k] += vel[k];
        if (Math.abs(tgt[k] - cur[k]) > 0.02 || Math.abs(vel[k]) > 0.02) moving = true; else cur[k] = tgt[k];
      });
      paint(); raf = moving || drag ? requestAnimationFrame(loop) : 0;
    }
    function go() { if (reduce) { cur.ry = tgt.ry; cur.rx = tgt.rx; paint(); return; } if (!raf) raf = requestAnimationFrame(loop); }
    function side() { return ((Math.round(base / 180) % 2) + 2) % 2; }
    function settle() {
      tgt.ry = base + REST + (tgt.tilt || 0);
      b.setAttribute('aria-pressed', side() ? 'true' : 'false');
      if (!el.classList.contains('is-open')) b.setAttribute('aria-label', side() ? 'Turn the book back to the front cover' : 'Turn the book over to see the back cover');
      go();
    }
    if (opening) go();
    function touch(how) { if (!touched) { touched = true; el.classList.add('touched'); track('book_turn', { how: how }); } }
    // The reverse face is never visible during the opening animation.
    function loadBack() {
      var template = b.querySelector('.b3-back template');
      if (!template) return;
      var img = template.content.querySelector('img');
      var status = doc.createElement('span');
      status.className = 'b3-status';
      status.textContent = 'Loading back cover…';
      template.before(status);
      b.setAttribute('aria-busy', 'true');
      img.addEventListener('load', function () {
        status.remove();
        b.removeAttribute('aria-busy');
      }, { once: true });
      img.addEventListener('error', function () {
        status.textContent = 'Back cover unavailable. Tap to return to the front.';
        b.removeAttribute('aria-busy');
      }, { once: true });
      img.loading = 'eager';
      template.replaceWith(template.content);
    }
    ['pointerenter', 'pointerdown', 'focus', 'click'].forEach(function (event) {
      b.addEventListener(event, loadBack, { once: true });
    });
    b.addEventListener('click', function () {
      if (suppress) { suppress = false; return; }
      if (op.p > 0.02) return;
      base += 180; touch('tap'); settle();
    });
    b.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || op.p > 0.02) return;
      drag = { x: e.clientX, ry: cur.ry, moved: false, lx: e.clientX, lt: e.timeStamp, v: 0 };
      b.setPointerCapture(e.pointerId); go();
    });
    b.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var dx = e.clientX - drag.x;
      if (!drag.moved && Math.abs(dx) < 6) return;
      drag.moved = true;
      var dt = Math.max(1, e.timeStamp - drag.lt); drag.v = 0.8 * drag.v + 0.2 * ((e.clientX - drag.lx) / dt); drag.lx = e.clientX; drag.lt = e.timeStamp;
      cur.ry = tgt.ry = drag.ry + dx * 0.55; paint();
    });
    function release() {
      if (!drag) return;
      var d = drag; drag = null;
      if (d.moved) {
        suppress = true; setTimeout(function () { suppress = false; }, 50);
        var throwBy = Math.max(-80, Math.min(80, d.v * 0.55 * 160)), projected = cur.ry + throwBy;
        base = Math.round((projected - REST) / 180) * 180; tgt.tilt = 0; touch('drag'); settle();
      }
    }
    b.addEventListener('pointerup', release); b.addEventListener('pointercancel', release);
    if (!reduce) {
      area.addEventListener('pointermove', function (e) {
        if (drag || e.pointerType !== 'mouse') return;
        var r = el.getBoundingClientRect(), nx = (e.clientX - (r.left + r.width / 2)) / Math.max(r.width, 300), ny = (e.clientY - (r.top + r.height / 2)) / Math.max(r.height, 400);
        nx = Math.max(-1, Math.min(1, nx)); ny = Math.max(-1, Math.min(1, ny));
        tgt.tilt = nx * 16; tgt.ry = base + REST + tgt.tilt; prx = -ny * 9; tgt.rx = prx + srx;
        b.style.setProperty('--gx', (50 + nx * 45) + '%'); b.style.setProperty('--gy', (40 + ny * 40) + '%');
        go();
      });
      area.addEventListener('pointerleave', function () { tgt.tilt = 0; prx = 0; tgt.rx = srx; settle(); });
      // As the page scrolls away the book tips back a little, as if being set down.
      window.addEventListener('scroll', function () {
        var r = el.getBoundingClientRect(); if (r.bottom < -200 || r.top > window.innerHeight + 200) return;
        var n = Math.max(0, Math.min(1, window.scrollY / Math.max(r.height, 300))); if (Math.abs(n * 18 - srx) < 0.3) return;
        srx = n * 18; tgt.rx = prx + srx; go();
      }, { passive: true });
      // a small "peek" once the book is on screen, so visitors know it turns
      var io = new IntersectionObserver(function (en) {
        if (!en[0].isIntersecting) return; io.disconnect();
        setTimeout(function () { if (touched || drag) return; tgt.ry = base + REST - (opened ? 30 : 62); go(); setTimeout(function () { if (!touched && !drag) settle(); }, 900); }, opened ? 3600 : 1700);
      }, { threshold: 0.6 });
      io.observe(el);
    }
    if (pin && !reduce) {
      var smooth = function (a, z, x) { x = Math.max(0, Math.min(1, (x - a) / (z - a))); return x * x * (3 - 2 * x); };
      var tick = 0;
      var openTo = function () {
        tick = 0;
        var vh = window.innerHeight, pinned = getComputedStyle(pin).getPropertyValue('--pinned').trim() === '1', p;
        if (pinned) { var r = pin.getBoundingClientRect(); p = -r.top / Math.max(1, (r.height - vh) * 0.8); }
        else { var rb = el.getBoundingClientRect(); p = (vh * 0.82 - rb.top) / (vh * 0.5); }
        p = Math.max(0, Math.min(1, p));
        if (p > 0.02 && drag) { drag = null; suppress = true; setTimeout(function () { suppress = false; }, 50); } // opening ends a drag
        if (p > 0.02 && side()) { base += 180; settle(); } // show the front before opening
        var W = b.offsetWidth || 1, avail = Math.min(window.innerWidth - 24, el.parentElement.getBoundingClientRect().width * (pinned ? 1.3 : 1));
        op.p = p; op.e1 = smooth(0, 0.3, p); op.e2 = smooth(0.12, 0.7, p); op.s = Math.min(1, avail / (2 * W));
        el.style.setProperty('--bw', W + 'px');
        b.style.setProperty('--open', (op.e2 * 168).toFixed(2));
        b.style.setProperty('--ox', (op.s * W / 2 * op.e2).toFixed(1) + 'px');
        b.style.setProperty('--os', (1 - (1 - op.s) * op.e2).toFixed(4));
        el.style.setProperty('--glow', smooth(0.35, 0.85, p).toFixed(3));
        el.style.setProperty('--pw', smooth(0.45, 0.92, p).toFixed(3));
        pin.style.setProperty('--hd', op.e2.toFixed(3));
        var isOpen = p > 0.02;
        if (isOpen !== el.classList.contains('is-open')) {
          el.classList.toggle('is-open', isOpen);
          if (isOpen) { b.setAttribute('aria-disabled', 'true'); b.setAttribute('aria-label', 'The book is open at its first page. Scroll back up to close it and turn it again.'); }
          else { b.removeAttribute('aria-disabled'); b.setAttribute('aria-label', side() ? 'Turn the book back to the front cover' : 'Turn the book over to see the back cover'); }
        }
        paint();
      };
      var queue = function () { if (!tick) tick = requestAnimationFrame(openTo); };
      window.addEventListener('scroll', queue, { passive: true });
      window.addEventListener('resize', queue);
      openTo();
    } else el.style.setProperty('--bw', (b.offsetWidth || 300) + 'px');
    paint();
  });

  /* ---------- pause looping animations that are off-screen ---------- */
  if ('IntersectionObserver' in window) {
    var idleIO = new IntersectionObserver(function (es) { es.forEach(function (e) { e.target.classList.toggle('idle', !e.isIntersecting); }); }, { rootMargin: '150px 0px' });
    doc.querySelectorAll('[data-book3d], .foot-scene, .note-scene, .marquee-wrap, .tl-cue, .pill-dark, .caret, .float').forEach(function (n) { idleIO.observe(n); });
  }

  /* ---------- footer cover: where it waits on the sign-up card ---------- */
  (function () {
    var fb = doc.querySelector('.site-footer .foot-book'), card = doc.querySelector('main > #newsletter:last-child .cta-band');
    if (!fb || !card) return;
    var top = function (n) { var y = 0; while (n) { y += n.offsetTop; n = n.offsetParent; } return y; };
    var left = function (n) { var x = 0; while (n) { x += n.offsetLeft; n = n.offsetParent; } return x; };
    var place = function () {
      if (!fb.offsetHeight) return;
      fb.style.setProperty('--hy', Math.round(top(card) + card.offsetHeight / 2 - (top(fb) + fb.offsetHeight / 2)) + 'px');
      fb.style.setProperty('--hx', Math.round(left(card) + card.offsetWidth - 28 - (left(fb) + fb.offsetWidth)) + 'px');
    };
    place(); window.addEventListener('resize', place); window.addEventListener('load', place);
    if ('ResizeObserver' in window) new ResizeObserver(place).observe(card);
  })();

  /* ---------- contact form ---------- */
  doc.querySelectorAll('form[data-contact]').forEach(function (form) {
    var card = form, stage = form.parentElement, t0 = Date.now(), started = false, ts = tsMount(form);
    var fields = { name: form.querySelector('[name=name]'), email: form.querySelector('[name=email]'), message: form.querySelector('[name=message]') };
    var btn = form.querySelector('.send-btn'), status = form.querySelector('.form-status');
    var MAX = 3000, ring = form.querySelector('.ring-fill'), count = form.querySelector('.count');
    var rules = {
      name: function (v) { return v.trim().length >= 2 ? '' : 'Please tell me your name.'; },
      email: function (v) { return EMAIL.test(v.trim()) ? '' : 'That email doesn’t look quite right.'; },
      message: function (v) { return v.trim().length >= 10 ? '' : 'A little more, please (at least 10 characters).'; }
    };
    function fieldOf(el) { return el.closest('.field'); }
    function hintOf(el) { return fieldOf(el).querySelector('.hint'); }
    function check(k, show) {
      var el = fields[k], f = fieldOf(el), err = rules[k](el.value);
      f.classList.toggle('valid', !err && el.value.trim() !== '');
      if (show) { f.classList.toggle('invalid', !!err); hintOf(el).textContent = err; el.setAttribute('aria-invalid', err ? 'true' : 'false'); if (err) el.setAttribute('aria-describedby', hintOf(el).id); }
      else if (!err) { f.classList.remove('invalid'); hintOf(el).textContent = ''; el.removeAttribute('aria-invalid'); }
      return !err;
    }
    function shake(el) { var f = fieldOf(el); f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake'); }
    Object.keys(fields).forEach(function (k) {
      var el = fields[k];
      el.addEventListener('input', function () {
        if (!started) { started = true; track('contact_start', {}); }
        check(k, fieldOf(el).classList.contains('invalid'));
        if (status.getAttribute('data-state') === 'error' && !form.querySelector('.field.invalid')) sayC('', '');
      });
      el.addEventListener('blur', function () { if (el.value.trim()) check(k, true); });
    });
    // auto-grow + character ring
    var ta = fields.message;
    function grow() {
      ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 420) + 'px';
      ta.style.overflowY = ta.scrollHeight > 420 ? 'auto' : 'hidden';
      var n = ta.value.length, pct = Math.min(1, n / MAX);
      if (ring) { ring.style.strokeDashoffset = String(94.25 * (1 - pct)); ring.style.stroke = pct > 0.9 ? '#FF8A8A' : ''; }
      if (count) count.textContent = n > MAX * 0.8 ? (MAX - n) + ' left' : n;
    }
    ta.addEventListener('input', grow);
    // sliding topic indicator
    var track_ = form.querySelector('.topic-track'), ind = form.querySelector('.topic-indicator');
    function moveInd() {
      var sel = form.querySelector('.topic input:checked'); if (!sel || !ind) return;
      var sp = sel.nextElementSibling, tr = track_.getBoundingClientRect(), r = sp.getBoundingClientRect();
      ind.style.width = r.width + 'px'; ind.style.height = r.height + 'px';
      ind.style.transform = 'translate(' + (r.left - tr.left) + 'px,' + (r.top - tr.top) + 'px)';
    }
    var qt = new URLSearchParams(location.search).get('topic');
    if (qt) { var pre = form.querySelector('.topic input[value="' + qt.replace(/[^a-z]/g, '') + '"]'); if (pre) pre.checked = true; }
    form.querySelectorAll('.topic input').forEach(function (r) { r.addEventListener('change', function () { moveInd(); track('contact_topic', { topic: r.value }); }); });
    requestAnimationFrame(moveInd); window.addEventListener('resize', moveInd);
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(moveInd);
    // tilt + spotlight + magnetic button (fine pointers only)
    if (!reduce && matchMedia('(pointer:fine)').matches) {
      stage.addEventListener('pointermove', function (e) {
        if (card.classList.contains('sent')) return;
        var r = card.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
        card.style.setProperty('--mx', (x * 100) + '%'); card.style.setProperty('--my', (y * 100) + '%');
        if (!card.matches(':focus-within')) card.style.transform = 'rotateX(' + ((0.5 - y) * 4).toFixed(2) + 'deg) rotateY(' + ((x - 0.5) * 5).toFixed(2) + 'deg)';
        else card.style.transform = '';
      });
      stage.addEventListener('pointerleave', function () { card.style.transform = ''; });
      card.addEventListener('focusin', function () { card.style.transform = ''; });
      btn.addEventListener('pointermove', function (e) {
        var r = btn.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
        btn.style.transform = 'translate(' + (dx * 0.18).toFixed(1) + 'px,' + (dy * 0.3).toFixed(1) + 'px)';
      });
      btn.addEventListener('pointerleave', function () { btn.style.transform = ''; });
    }
    function sayC(state, msg) { status.setAttribute('data-state', state); status.textContent = msg; }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (btn.getAttribute('data-state') === 'sending') return;
      var ok = true, first = null;
      Object.keys(fields).forEach(function (k) { if (!check(k, true)) { ok = false; shake(fields[k]); first = first || fields[k]; } });
      if (!ok) { first.focus(); sayC('error', 'Please check the highlighted fields.'); return; }
      sayC('', ''); btn.setAttribute('data-state', 'sending'); btn.style.transform = ''; card.classList.add('sending');
      var topic = (form.querySelector('.topic input:checked') || {}).value || 'other', l = landing();
      var payload = { name: fields.name.value.trim(), email: fields.email.value.trim(), message: fields.message.value.trim(), topic: topic, website: form.querySelector('[name=website]').value, elapsed: Date.now() - t0, page: location.pathname, landing: l.url || '' };
      var minWait = new Promise(function (r) { setTimeout(r, reduce ? 0 : 700); });
      Promise.all([ts.get().then(function (tok) { payload.turnstile = tok; return fetch('/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }); }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); }), minWait])
        .then(function (a) {
          var res = a[0]; card.classList.remove('sending');
          if (res.ok && res.j.ok) {
            track('contact_success', { topic: topic });
            var done = form.querySelector('.contact-done'), fieldsBox = form.querySelector('.contact-fields');
            form.querySelectorAll('[data-email-out]').forEach(function (x) { x.textContent = payload.email; });
            form.querySelectorAll('[data-topic-out]').forEach(function (x) { x.textContent = topic; });
            card.style.transform = ''; card.classList.add('sent');
            setTimeout(function () { fieldsBox.hidden = true; done.hidden = false; var h = done.querySelector('.done-title'); h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }, reduce ? 0 : 650);
          } else {
            btn.setAttribute('data-state', 'error'); setTimeout(function () { btn.removeAttribute('data-state'); }, 500);
            var fe = res.j && res.j.fields;
            if (fe) Object.keys(fe).forEach(function (k) { if (fields[k]) { fieldOf(fields[k]).classList.add('invalid'); hintOf(fields[k]).textContent = fe[k]; shake(fields[k]); } });
            sayC('error', (res.j && res.j.error) || 'Something went wrong. Please try again.');
            track('contact_error', { code: (res.j && res.j.code) || 'unknown' });
          }
        })
        .catch(function () { card.classList.remove('sending'); btn.removeAttribute('data-state'); sayC('error', 'Could not reach the server. Check your connection and try again.'); })
        .then(function () { ts.reset(); });
    });
    var again = form.querySelector('.done-again');
    if (again) again.addEventListener('click', function () {
      fields.message.value = ''; grow(); check('message', false);
      card.classList.remove('sent'); btn.removeAttribute('data-state');
      form.querySelector('.contact-done').hidden = true; form.querySelector('.contact-fields').hidden = false; t0 = Date.now();
      fields.message.focus();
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
    if (text && text.querySelector('.story p')) {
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
