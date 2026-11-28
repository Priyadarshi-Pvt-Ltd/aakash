/* Architecture demonstrations on project pages. Illustrative only: no live data. The component list is server-rendered
   (readable without JavaScript); this script adds the interactive diagram. Particles are skipped for reduced motion. */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.querySelectorAll('[data-arch]').forEach(function (root) {
    var dataEl = root.querySelector('script.arch-data');
    if (!dataEl) return;
    var spec; try { spec = JSON.parse(dataEl.textContent); } catch (e) { return; }
    init(root, spec);
  });

  function init(root, spec) {
    var svg = root.querySelector('.ar-svg'), extra = root.querySelector('.ar-extra'), playBtn = root.querySelector('[data-play]');
    var d = { k: root.querySelector('.ar-d-kicker'), t: root.querySelector('.ar-d-title'), st: root.querySelector('.ar-d-status'), b: root.querySelector('.ar-d-body'), s: root.querySelector('.ar-d-src') };
    var byId = {}; spec.nodes.forEach(function (n) { byId[n.id] = n; });
    var boxes = {}, nodeEls = {}, edgeEls = [], particles = [], seqIdx = -1, selectedId = null, playing = null, failMode = false, role = null, layout = '', visible = true, gPts = null;
    root.classList.add('ar-on');

    function el(name, attrs, parent) { var e = document.createElementNS(NS, name); for (var k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; }
    function edgePath(a, b, side) {
      if (side) return 'M' + (a.x + a.w) + ' ' + (a.y + a.h / 2) + ' C' + (a.x + a.w + 34) + ' ' + (a.y + a.h / 2) + ' ' + (b.x + b.w + 34) + ' ' + (b.y + b.h / 2) + ' ' + (b.x + b.w) + ' ' + (b.y + b.h / 2);
      var ax = a.x + a.w, ay = a.y + a.h / 2, bx = b.x, by = b.y + b.h / 2, c;
      if (b.x >= a.x + a.w - 2) { c = Math.max(30, (bx - ax) / 2); return 'M' + ax + ' ' + ay + ' C' + (ax + c) + ' ' + ay + ' ' + (bx - c) + ' ' + by + ' ' + bx + ' ' + by; }
      if (b.x + b.w <= a.x + 2) { ax = a.x; bx = b.x + b.w; c = Math.max(30, (ax - bx) / 2); return 'M' + ax + ' ' + ay + ' C' + (ax - c) + ' ' + ay + ' ' + (bx + c) + ' ' + by + ' ' + bx + ' ' + by; }
      var down = b.y > a.y, x1 = a.x + a.w / 2, y1 = down ? a.y + a.h : a.y, x2 = b.x + b.w / 2, y2 = down ? b.y : b.y + b.h, cy = (y2 - y1) / 2;
      return 'M' + x1 + ' ' + y1 + ' C' + x1 + ' ' + (y1 + cy) + ' ' + x2 + ' ' + (y2 - cy) + ' ' + x2 + ' ' + y2;
    }
    // Phone layout: rows of single-column steps or two-column pairs, plus optional side nodes.
    function tallLayout() {
      var T = spec.tall, pos = {}, y = 36;
      T.rows.forEach(function (r) {
        if (r.col) { r.col.forEach(function (id) { pos[id] = [T.colX, y, T.colW]; y += T.step; }); y += 16; }
        else if (r.pair) { r.pair.forEach(function (id, i) { pos[id] = [i % 2 ? 186 : 14, y + Math.floor(i / 2) * T.pairStep, T.pairW]; }); y += Math.ceil(r.pair.length / 2) * T.pairStep + 30; }
      });
      Object.keys(T.side || {}).forEach(function (id) { var a = pos[T.side[id][0]]; pos[id] = [T.sideX, a[1] + T.side[id][1], T.sideW]; });
      return { pos: pos, size: [360, y + 10] };
    }

    function render() {
      layout = svg.parentNode.clientWidth < 640 ? 'tall' : 'wide';
      svg.innerHTML = ''; boxes = {}; nodeEls = {}; edgeEls = []; particles = [];
      var tall = layout === 'tall' ? tallLayout() : null, size = tall ? tall.size : spec.view;
      svg.setAttribute('viewBox', '0 0 ' + size[0] + ' ' + size[1]);
      var gBack = el('g', { 'aria-hidden': 'true' }, svg), gEdges = el('g', { 'aria-hidden': 'true' }, svg);
      gPts = el('g', { 'aria-hidden': 'true' }, svg);
      var gNodes = el('g', {}, svg);
      if (!tall && spec.lanes) spec.lanes.forEach(function (l) { var g = el('g', { class: 'lane' }, gBack); el('rect', { x: 6, y: l[0], width: size[0] - 12, height: l[1], rx: 12 }, g); el('text', { x: 18, y: l[0] + 18 }, g).textContent = l[2]; });
      if (!tall && spec.groups) spec.groups.forEach(function (gr) { var g = el('g', { class: 'group' }, gBack); el('rect', { x: gr[0], y: gr[1], width: gr[2], height: gr[3], rx: 12 }, g); el('text', { x: gr[0] + 12, y: gr[1] + 16 }, g).textContent = gr[4]; });
      spec.nodes.forEach(function (n) {
        var p = tall ? tall.pos[n.id] : n.wide; if (!p) return;
        var w = tall ? p[2] : (n.w || spec.nodeW || (n.kind === 'space' ? 140 : 150)), h = n.h || (tall ? 48 : 58);
        boxes[n.id] = { x: p[0], y: p[1], w: w, h: h };
        var g = el('g', { class: 'node' + (n.kind ? ' ' + n.kind : ''), tabindex: '0', role: 'button', 'aria-label': n.t + ': ' + n.s, 'data-id': n.id }, gNodes);
        el('rect', { x: p[0], y: p[1], width: w, height: h, rx: 10 }, g);
        if (tall && spec.laneTags && n.lane != null) el('rect', { class: 'bar', x: p[0], y: p[1] + 8, width: 3, height: h - 16 }, g);
        var t = el('text', { class: 't', x: p[0] + 12, y: p[1] + (h > 46 ? 24 : 20) }, g); t.textContent = n.t;
        var s = el('text', { class: 's', x: p[0] + 12, y: p[1] + (h > 46 ? 41 : 35) }, g); s.textContent = (tall && spec.laneTags && n.lane != null ? spec.laneTags[n.lane] + ' · ' : '') + n.s;
        fit(t, w - 20); fit(s, w - 20);
        nodeEls[n.id] = g;
        g.addEventListener('click', function () { stop(); select(n.id); });
        g.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); stop(); select(n.id); }
          else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); stop(); stepBy(1, true); }
          else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); stop(); stepBy(-1, true); }
        });
      });
      spec.edges.forEach(function (e) {
        var a = boxes[e[0]], b = boxes[e[1]]; if (!a || !b) return;
        var kind = e[2] || 'main';
        var path = el('path', { class: 'edge' + (kind === 'branch' || kind === 'aux' ? ' ' + kind : ''), d: edgePath(a, b, e[3] === 'side') }, gEdges);
        edgeEls.push({ el: path, from: e[0], to: e[1], kind: kind, len: path.getTotalLength() });
      });
      if (!reduce) edgeEls.forEach(function (e, i) { var c = el('circle', { class: 'pt soft', r: 2.2 }, gPts); particles.push({ c: c, e: e, t: (i * 0.137) % 1 }); });
      applyModes();
      if (selectedId) highlight(selectedId);
    }
    function fit(node, max) { try { var txt = node.textContent; while (node.getComputedTextLength() > max && txt.length > 4) { txt = txt.slice(0, -2); node.textContent = txt + '…'; } } catch (e) {} }
    // Playback order. With a role selected, the flow ends at that assistant and passes through a space it can read.
    function seq() {
      var s = failMode && spec.failSequence ? spec.failSequence : spec.sequence, r = role && spec.roles && spec.roles[role];
      if (!r) return s;
      return s.map(function (id) { return id.indexOf('r_') === 0 ? 'r_' + role : id.indexOf('sp_') === 0 ? 'sp_' + r.spaces[0] : id; });
    }

    function applyModes() {
      edgeEls.forEach(function (e) { if (e.kind === 'branch') e.el.classList.toggle('dim', !failMode); });
      spec.nodes.forEach(function (n) { if (n.kind === 'branch' && nodeEls[n.id]) nodeEls[n.id].classList.toggle('dim', !failMode); });
      if (!spec.roles) return;
      var r = role && spec.roles[role];
      Object.keys(nodeEls).forEach(function (id) {
        var dim = false;
        if (r && id.indexOf('sp_') === 0) dim = r.spaces.indexOf(id.slice(3)) < 0;
        if (r && id.indexOf('r_') === 0) dim = id !== 'r_' + role;
        nodeEls[id].classList.toggle('dim', dim);
      });
      edgeEls.forEach(function (e) {
        var dim = false;
        if (r && e.from.indexOf('sp_') === 0) dim = r.spaces.indexOf(e.from.slice(3)) < 0;
        if (r && e.to.indexOf('r_') === 0) dim = e.to !== 'r_' + role;
        e.el.classList.toggle('dim', dim);
        e.el.classList.toggle('lit', !!r && !dim && e.kind === 'read');
      });
    }
    function show(n) {
      var info = n || spec.intro, status = spec.status || (n ? (n.kind === 'proposed' ? 'proposed' : 'built') : spec.intro.status);
      d.k.textContent = n ? spec.title + ' · component' : spec.intro.kicker;
      d.t.textContent = n ? n.t : spec.intro.title;
      d.st.innerHTML = '<span class="' + (status === 'built' ? 'built' : '') + '">' + (status === 'dev' ? 'In development' : 'Built') + '</span>';
      d.b.innerHTML = info.body;
      d.s.textContent = spec.srcNote || (n ? spec.srcPrefix + n.src : 'From the repository: ' + spec.intro.src);
    }
    function highlight(id) {
      selectedId = id;
      Object.keys(nodeEls).forEach(function (k) { nodeEls[k].classList.toggle('active', k === id); });
      if (!role) edgeEls.forEach(function (e) { e.el.classList.toggle('lit', e.to === id); });
    }
    function select(id) { var i = seq().indexOf(id); if (i > -1) seqIdx = i; highlight(id); show(byId[id]); }
    function stepBy(dir, focus) {
      var s = seq(), prev = seqIdx;
      seqIdx = seqIdx < 0 ? (dir > 0 ? 0 : s.length - 1) : (seqIdx + dir + s.length) % s.length;
      select(s[seqIdx]);
      if (focus && nodeEls[s[seqIdx]]) nodeEls[s[seqIdx]].focus();
      if (prev > -1 && dir > 0) burst(s[prev], s[seqIdx]);
    }
    function burst(from, to) {
      if (reduce) return;
      var e = edgeEls.filter(function (x) { return x.from === from && x.to === to; })[0]; if (!e) return;
      particles.push({ c: el('circle', { class: 'pt', r: 4.5 }, gPts), e: e, t: 0, once: true, speed: 1 / 0.9 });
    }
    function play() { stop(); playBtn.setAttribute('aria-pressed', 'true'); playBtn.innerHTML = '<span aria-hidden="true">❚❚</span> Pause'; seqIdx = -1; stepBy(1); playing = setInterval(function () { if (seqIdx >= seq().length - 1) return stop(); stepBy(1); }, reduce ? 2600 : 1700); }
    function stop() { if (playing) clearInterval(playing); playing = null; playBtn.setAttribute('aria-pressed', 'false'); playBtn.innerHTML = '<span aria-hidden="true">▶</span> Play the flow'; }
    playBtn.addEventListener('click', function () { playing ? stop() : play(); });
    root.querySelectorAll('[data-step]').forEach(function (b) { b.addEventListener('click', function () { stop(); stepBy(+b.dataset.step); }); });

    if (spec.failSequence) {
      var fb = document.createElement('button'); fb.type = 'button'; fb.textContent = 'Show the failure path'; fb.setAttribute('aria-pressed', 'false');
      fb.addEventListener('click', function () { failMode = !failMode; fb.setAttribute('aria-pressed', String(failMode)); stop(); seqIdx = -1; applyModes(); if (failMode) select('repair'); else { highlight(null); show(null); } });
      extra.appendChild(fb);
    }
    if (spec.roles) {
      var lbl = document.createElement('span'); lbl.className = 'lbl'; lbl.id = root.id + '-role-lbl'; lbl.textContent = 'View as:'; extra.appendChild(lbl);
      var group = document.createElement('div'); group.className = 'ar-roles'; group.setAttribute('role', 'group'); group.setAttribute('aria-labelledby', lbl.id);
      [''].concat(Object.keys(spec.roles)).forEach(function (r) {
        var b = document.createElement('button'); b.type = 'button'; b.textContent = r ? spec.roles[r].label : 'All'; b.setAttribute('aria-pressed', String(!r));
        b.addEventListener('click', function () { role = r || null; group.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); }); applyModes(); if (role) select('r_' + role); else { highlight(null); show(null); } });
        group.appendChild(b);
      });
      extra.appendChild(group);
    }

    var last = 0;
    function tick(now) {
      requestAnimationFrame(tick);
      if (!visible || document.hidden) { last = now; return; }
      var dt = Math.min((now - last) / 1000, 0.05); last = now;
      for (var i = particles.length - 1; i >= 0; i--) {
        var p = particles[i];
        p.t += dt * (p.speed || (60 / Math.max(p.e.len, 60)));
        if (p.t >= 1) { if (p.once) { p.c.remove(); particles.splice(i, 1); continue; } p.t = 0; }
        var pt = p.e.el.getPointAtLength(p.t * p.e.len);
        p.c.setAttribute('cx', pt.x); p.c.setAttribute('cy', pt.y);
        p.c.style.opacity = p.e.el.classList.contains('dim') ? '0' : '';
      }
    }
    if (!reduce) { new IntersectionObserver(function (es) { visible = es[0].isIntersecting; }).observe(svg); requestAnimationFrame(tick); }
    var rt; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { if ((svg.parentNode.clientWidth < 640 ? 'tall' : 'wide') !== layout) render(); }, 150); });
    render(); show(null);
  }
})();
