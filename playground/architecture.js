/* Concept 3: architecture demonstrations. Diagrams are generated from the specs below, which paraphrase each
   repository's architecture document. Particles are illustrative only (no live data). */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var reduce = PG.reducedMotion();

  /* ---------------- Browser Studio (ARCHITECTURE.md) ---------------- */
  var BS = {
    title: 'Browser Studio',
    intro: { kicker: 'Browser Studio · supervised browser automation', title: 'Compile once, execute many.', status: 'built',
      body: '<p>A chat-first studio where a natural-language request becomes a reviewable plan. Nothing runs without explicit approval, every step leaves evidence, and a failure produces a repair proposal a person must accept.</p><p>Press <strong>Play the flow</strong>, or select a component.</p>', src: 'ARCHITECTURE.md §1' },
    lanes: { wide: [[20, 140, 'You · Studio (Next.js), presentation only'], [180, 170, 'FastAPI service, system of record (SQLite)'], [370, 150, 'Playwright executor → target site']] },
    view: { wide: [1060, 540] },
    nodes: [
      { id: 'intent', t: 'Intent', s: 'in plain words', lane: 0, wide: [20, 61], d: {
        body: '<p>The request is typed into the chat composer. FastAPI redacts it and stores the user turn before anything else happens.</p><p>A timing-only follow-up such as “run this every minute” is applied to the stored steps locally, without a model call.</p>', src: '§1.2 A, steps 3–4' } },
      { id: 'clarify', t: 'Clarification', s: 'missing slots', lane: 1, wide: [168, 236], d: {
        body: '<p>If the request is ambiguous, the planner asks only for what is still missing: the website, the action, whether a login is needed, and a local time for daily schedules.</p><p>If a discovered URL cannot be verified as safe and public, it asks for the URL instead of guessing.</p>', src: '§1.2 A step 5, §1.2 B' } },
      { id: 'plan', t: 'Planning', s: '1 call → workflow', lane: 1, wide: [316, 236], d: {
        body: '<p>One planner call compiles the request into a typed, versioned workflow draft, stored as a new <em>pending revision</em>. No browser runs yet.</p><p>Repeated requests for the same public page can reuse a validated plan from a 24-hour cache; authenticated pages and credentials are never cached.</p>', src: '§1.2 A step 6, §1.2 B' } },
      { id: 'approve', t: 'Human approval', s: 'pending revision', lane: 0, wide: [464, 61], d: {
        body: '<p>Only the current pending revision can be approved. One SQLite transaction turns exactly that revision into a workflow version plus one run, or an explicit schedule.</p><ul><li>Stale or superseded revisions are rejected (409).</li><li>Retries return the original response (idempotent).</li></ul>', src: '§1.2 E' } },
      { id: 'execute', t: 'Execution', s: 'ordered steps', lane: 2, wide: [612, 416], d: {
        body: '<p>Playwright runs the ordered steps in Chromium, each with its own deadline. Credentials come from an encrypted vault and are decrypted only at runtime; models only ever see references such as <code>credential.password</code>.</p>', src: '§1.2 C, §1.2 E, §2' } },
      { id: 'verify', t: 'Verification', s: 'extract + assert', lane: 2, wide: [760, 416], d: {
        body: '<p>Extract and assertion steps check what the page actually shows. The first failing step stops the run, and later steps are skipped, so a run never reports success past a failure.</p>', src: '§1.2 D, §1.2 E' } },
      { id: 'evidence', t: 'Evidence', s: '5 fields per step', lane: 1, wide: [908, 236], d: {
        body: '<p>Every executed step stores bounded evidence: a screenshot, the page URL and title, visible text, a DOM snippet and selector candidates.</p><p>Results are shown as captured, without an extra model call to summarise them.</p>', src: '§1.2 F' } },
      { id: 'sched', t: 'Scheduler', s: '0 model calls', lane: 1, kind: 'aux', wide: [612, 236], d: {
        body: '<p>Scheduled runs replay an approved, stored workflow version with <strong>zero model calls</strong>. Each due time is claimed atomically, so repeated ticks cannot create duplicate runs. A failed scheduled run pauses the schedule for review.</p>', src: '§1.2 H' } },
      { id: 'repair', t: 'Repair proposal', s: 'diff to review', lane: 0, kind: 'branch', wide: [908, 61], d: {
        body: '<p>When a run fails, a scripted or model-based provider proposes a single schema-validated change, shown as a diff.</p><p>Nothing changes until a person applies it as a new workflow version, and the repaired workflow runs only after a second explicit approval.</p>', src: '§1.2 G' } }
    ],
    edges: [['intent', 'clarify'], ['clarify', 'plan'], ['plan', 'approve'], ['approve', 'execute'], ['execute', 'verify'], ['verify', 'evidence'], ['sched', 'execute', 'aux'], ['evidence', 'repair', 'branch'], ['repair', 'approve', 'branch']],
    sequence: ['intent', 'clarify', 'plan', 'approve', 'execute', 'verify', 'evidence'],
    failSequence: ['execute', 'verify', 'evidence', 'repair', 'approve'],
    tall: function () { // phone layout: one column, side nodes for scheduler and repair
      var y = 30, pos = {};
      ['intent', 'clarify', 'plan', 'approve', 'execute', 'verify', 'evidence'].forEach(function (id) { pos[id] = [20, y]; y += 96; });
      pos.sched = [222, pos.execute[1] - 64]; pos.repair = [222, pos.evidence[1] + 30];
      return { pos: pos, size: [360, y + 40], w: { main: 180, side: 128 } };
    }
  };

  /* ---------------- Wevory (simplified public overview) ----------------
     Deliberately high level: shows the idea (write-time screening, separate memory spaces, each assistant sees only
     its own slice) without implementation detail. Roles and spaces are an illustrative example. */
  var ROLES = {
    job_assistant: { label: 'Job assistant', spaces: ['work'], agent: 'e.g. an assistant applying for jobs' },
    coding_assistant: { label: 'Coding assistant', spaces: ['code', 'work'], agent: 'e.g. Claude Code or Codex' },
    personal_assistant: { label: 'Personal assistant', spaces: ['work', 'code', 'personal'], agent: 'e.g. Claude or ChatGPT' }
  };
  var space = function (id, label, y) { return { id: 'sp_' + id, t: label, s: 'memory space', kind: 'space', wide: [395, y], h: 50, d: { body: '<p>Memories are kept in separate spaces, so what belongs to one part of your life does not leak into another.</p><p>In this example, the ' + label.toLowerCase() + ' space is visible to: ' + Object.keys(ROLES).filter(function (r) { return ROLES[r].spaces.indexOf(id) > -1; }).map(function (r) { return ROLES[r].label.toLowerCase(); }).join(', ') + '.</p>' } }; };
  var server = function (role, y) { var r = ROLES[role]; return { id: 'r_' + role, t: r.label, s: 'own MCP connection', kind: 'role', wide: [805, y], w: 190, d: { body: '<p>' + r.label + ' (' + r.agent + ') connects through its own MCP connection and only ever sees the spaces its role allows: ' + r.spaces.join(', ') + '.</p><p>An assistant cannot change its own role.</p>' } }; };
  var src = function (id, t, sub, body, y) { return { id: id, t: t, s: sub, kind: 'source', wide: [10, y], w: 148, h: 50, d: { body: '<p>' + body + '</p>' } }; };
  var WV = {
    title: 'Wevory', srcNote: 'Simplified public overview · roles and spaces are an illustrative example',
    intro: { kicker: 'Wevory · shared memory for AI assistants', title: 'One memory. Each assistant sees only its slice.', status: 'dev',
      body: '<p>Wevory gives your AI assistants one shared memory, so you stop re-explaining your projects and preferences to every tool, while each assistant only sees what its role needs.</p><p>Pick an assistant to see what it can access, or play the flow.</p>' },
    view: { wide: [1010, 470] },
    groups: { wide: [[172, 18, 176, 432, 'when a memory is saved'], [380, 18, 176, 432, 'memory spaces'], [586, 18, 180, 432, 'when an assistant asks'], [796, 18, 208, 432, 'connected assistants']] },
    nodes: [
      src('s_assist', 'Past memories', 'exports, chats', 'Existing memories from your assistants, for example a ChatGPT export.', 80),
      src('s_rules', 'Rule files', 'AGENTS.md, CLAUDE.md', 'Instruction files your coding agents already use.', 190),
      src('s_agent', 'Agent writes', 'new memories', 'Memories an assistant asks to save while it works.', 300),
      { id: 'screen', t: 'Secret screening', s: 'before anything else', kind: 'secure', wide: [185, 60], d: { body: '<p>Passwords, keys and other credentials are removed before a memory goes any further, including before any AI model sees it.</p>' } },
      { id: 'route', t: 'Smart routing', s: 'type and place', wide: [185, 155], d: { body: '<p>Each memory is understood when it is saved: what kind of information it is and which space it belongs in.</p>' } },
      { id: 'policy', t: 'Safety policy', s: 'privacy first', kind: 'secure', wide: [185, 250], d: { body: '<p>A safety layer has the final say. Sensitive personal information is kept private, and caveats such as “not verified” stay attached to the memory, so nothing comes back looking more certain than it was.</p>' } },
      { id: 'approve', t: 'Your approval', s: 'you review agents', kind: 'secure', wide: [185, 345], d: { body: '<p>Memories written by an assistant wait for your approval before other assistants can rely on them. No assistant can quietly plant instructions for another.</p>' } },
      space('work', 'Work', 80), space('code', 'Code', 180), space('personal', 'Personal', 280),
      { id: 'access', t: 'Access check', s: 'before any search', kind: 'secure', wide: [600, 120], d: { body: '<p>Before anything is searched, the request is limited to the spaces the assistant’s role may read. However a question is phrased, it cannot reach memories outside that slice.</p>' } },
      { id: 'deliver', t: 'Relevant context', s: 'with its caveats', wide: [600, 280], d: { body: '<p>The assistant receives the most relevant memories for its task, each with its source and any caveat, ready to use.</p>' } },
      server('job_assistant', 80), server('coding_assistant', 200), server('personal_assistant', 320)
    ],
    edges: [].concat(
      ['s_assist', 's_rules', 's_agent'].map(function (x) { return [x, 'screen', 'write']; }),
      [['screen', 'route', 'write'], ['route', 'policy', 'write'], ['policy', 'approve', 'write']],
      ['work', 'code', 'personal'].map(function (x) { return ['approve', 'sp_' + x, 'write']; }),
      ['work', 'code', 'personal'].map(function (x) { return ['sp_' + x, 'access', 'read']; }),
      [['access', 'deliver', 'read']],
      Object.keys(ROLES).map(function (r) { return ['deliver', 'r_' + r, 'read']; })
    ),
    sequence: ['s_assist', 'screen', 'route', 'policy', 'approve', 'sp_work', 'access', 'deliver', 'r_job_assistant'],
    tall: function () {
      var pos = {}, y = 40;
      var row2 = function (ids) { ids.forEach(function (id, i) { pos[id] = [i % 2 ? 186 : 14, y + Math.floor(i / 2) * 60]; }); y += Math.ceil(ids.length / 2) * 60 + 34; };
      row2(['s_assist', 's_rules', 's_agent']);
      ['screen', 'route', 'policy', 'approve'].forEach(function (id) { pos[id] = [60, y]; y += 74; }); y += 20;
      row2(['sp_work', 'sp_code', 'sp_personal']);
      ['access', 'deliver'].forEach(function (id) { pos[id] = [60, y]; y += 74; }); y += 20;
      row2(['r_job_assistant', 'r_coding_assistant', 'r_personal_assistant']);
      return { pos: pos, size: [360, y + 10], w: { main: 240, side: 160, pair: 160 } };
    }
  };

  /* ---------------- renderer ---------------- */
  var svg = document.querySelector('.ar-svg'), extra = document.querySelector('.ar-extra');
  var detail = { k: document.querySelector('.ar-d-kicker'), t: document.querySelector('.ar-d-title'), st: document.querySelector('.ar-d-status'), b: document.querySelector('.ar-d-body'), s: document.querySelector('.ar-d-src') };
  var spec = BS, layout = 'wide', boxes = {}, edgeEls = [], nodeEls = {}, particles = [], seqIdx = -1, playing = null, failMode = false, role = null, raf = null, visible = true;

  function el(name, attrs, parent) { var e = document.createElementNS(NS, name); for (var k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; }

  function edgePath(a, b) {
    var ax = a.x + a.w, ay = a.y + a.h / 2, bx = b.x, by = b.y + b.h / 2;
    if (b.x >= a.x + a.w - 2) { var c = Math.max(30, (bx - ax) / 2); return 'M' + ax + ' ' + ay + ' C' + (ax + c) + ' ' + ay + ' ' + (bx - c) + ' ' + by + ' ' + bx + ' ' + by; }
    if (b.x + b.w <= a.x + 2) { ax = a.x; bx = b.x + b.w; var c2 = Math.max(30, (ax - bx) / 2); return 'M' + ax + ' ' + ay + ' C' + (ax - c2) + ' ' + ay + ' ' + (bx + c2) + ' ' + by + ' ' + bx + ' ' + by; }
    var down = b.y > a.y, x1 = a.x + a.w / 2, y1 = down ? a.y + a.h : a.y, x2 = b.x + b.w / 2, y2 = down ? b.y : b.y + b.h, cy = (y2 - y1) / 2;
    return 'M' + x1 + ' ' + y1 + ' C' + x1 + ' ' + (y1 + cy) + ' ' + x2 + ' ' + (y2 - cy) + ' ' + x2 + ' ' + y2;
  }

  function render() {
    var wrapW = svg.parentNode.clientWidth;
    layout = wrapW < 640 ? 'tall' : 'wide';
    svg.innerHTML = ''; boxes = {}; edgeEls = []; nodeEls = {}; particles = [];
    var tall = layout === 'tall' ? spec.tall() : null;
    var size = tall ? tall.size : spec.view.wide;
    svg.setAttribute('viewBox', '0 0 ' + size[0] + ' ' + size[1]);
    var gBack = el('g', {}, svg), gEdges = el('g', {}, svg), gPts = el('g', { 'aria-hidden': 'true', class: 'pts' }, svg), gNodes = el('g', {}, svg);
    if (!tall && spec.lanes) spec.lanes.wide.forEach(function (l) { var g = el('g', { class: 'lane', 'aria-hidden': 'true' }, gBack); el('rect', { x: 6, y: l[0], width: size[0] - 12, height: l[1], rx: 12 }, g); el('text', { x: 18, y: l[0] + 18 }, g).textContent = l[2]; });
    if (!tall && spec.groups) spec.groups.wide.forEach(function (gr) { var g = el('g', { class: 'group', 'aria-hidden': 'true' }, gBack); el('rect', { x: gr[0], y: gr[1], width: gr[2], height: gr[3] }, g); el('text', { x: gr[0] + 12, y: gr[1] + 16 }, g).textContent = gr[4]; });
    spec.nodes.forEach(function (n) {
      var p = tall ? tall.pos[n.id] : n.wide; if (!p) return;
      var w = tall ? (n.kind === 'aux' || n.kind === 'branch' || n.kind === 'proposed' ? tall.w.side : (/^(s_|sp_|r_|quarantine)/.test(n.id) ? tall.w.pair : tall.w.main)) : (n.w || (n.kind === 'space' ? 140 : 150));
      if (!tall && spec === BS) w = 132;
      var h = n.h || (tall ? 48 : 58);
      boxes[n.id] = { x: p[0], y: p[1], w: w, h: h };
      var g = el('g', { class: 'node' + (n.kind ? ' ' + n.kind : ''), tabindex: '0', role: 'button', 'aria-label': n.t + ': ' + n.s, 'data-id': n.id }, gNodes);
      el('rect', { x: p[0], y: p[1], width: w, height: h }, g);
      if (tall && spec.lanes && n.lane != null) el('rect', { class: 'bar', x: p[0], y: p[1] + 8, width: 3, height: h - 16 }, g);
      var t = el('text', { class: 't', x: p[0] + 12, y: p[1] + (h > 46 ? 24 : 19) }, g); t.textContent = n.t;
      var s = el('text', { class: 's', x: p[0] + 12, y: p[1] + (h > 46 ? 41 : 33) }, g); s.textContent = tall && spec.lanes && n.lane != null ? ['studio', 'api', 'browser'][n.lane] + ' · ' + n.s : n.s;
      fit(s, w - 20); fit(t, w - 20);
      nodeEls[n.id] = g;
      g.addEventListener('click', function () { stop(); select(n.id); });
      g.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); stop(); select(n.id); } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); stepBy(1, true); } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); stepBy(-1, true); } });
    });
    spec.edges.forEach(function (e) {
      var a = boxes[e[0]], b = boxes[e[1]]; if (!a || !b) return;
      var d = e[3] === 'side' ? 'M' + (a.x + a.w) + ' ' + (a.y + a.h / 2) + ' C' + (a.x + a.w + 34) + ' ' + (a.y + a.h / 2) + ' ' + (b.x + b.w + 34) + ' ' + (b.y + b.h / 2) + ' ' + (b.x + b.w) + ' ' + (b.y + b.h / 2) : edgePath(a, b);
      var path = el('path', { class: 'edge' + (e[2] && e[2] !== 'write' && e[2] !== 'read' ? ' ' + e[2] : ''), d: d, 'data-from': e[0], 'data-to': e[1] }, gEdges);
      edgeEls.push({ el: path, from: e[0], to: e[1], kind: e[2] || 'main', len: path.getTotalLength() });
    });
    if (!reduce) edgeEls.forEach(function (e, i) { if (e.kind === 'proposed') return; var c = el('circle', { class: 'pt soft', r: 2.2 }, gPts); particles.push({ c: c, e: e, t: (i * 0.137) % 1 }); });
    applyModes();
    if (seqIdx >= 0) highlight(currentSeq()[seqIdx]);
  }
  function fit(textEl, max) { try { var n = textEl.textContent; while (textEl.getComputedTextLength() > max && n.length > 4) { n = n.slice(0, -2); textEl.textContent = n + '…'; } } catch (e) {} }

  function currentSeq() { return failMode && spec.failSequence ? spec.failSequence : spec.sequence; }

  function applyModes() {
    // Browser Studio: the failure path is shown only when asked for.
    if (spec === BS) {
      ['repair'].forEach(function (id) { if (nodeEls[id]) nodeEls[id].classList.toggle('dim', !failMode); });
      edgeEls.forEach(function (e) { if (e.kind === 'branch') e.el.classList.toggle('dim', !failMode); });
    }
    // Wevory: a selected role lights only the spaces and server it can use.
    if (spec === WV) {
      var r = role && ROLES[role];
      Object.keys(nodeEls).forEach(function (id) {
        var dim = false;
        if (r && id.indexOf('sp_') === 0) dim = r.spaces.indexOf(id.slice(3)) < 0;
        if (r && id === 'quarantine') dim = true;
        if (r && id.indexOf('r_') === 0) dim = id !== 'r_' + role;
        nodeEls[id].classList.toggle('dim', dim);
      });
      edgeEls.forEach(function (e) {
        var dim = false;
        if (r && e.from.indexOf('sp_') === 0) dim = r.spaces.indexOf(e.from.slice(3)) < 0;
        if (r && e.to.indexOf('r_') === 0) dim = e.to !== 'r_' + role;
        e.el.classList.toggle('dim', dim);
        e.el.classList.toggle('lit', !!r && !dim && (e.kind === 'read'));
      });
    }
  }

  function showDetail(d, n) {
    detail.k.textContent = n ? spec.title + ' · component' : d.kicker;
    detail.t.textContent = n ? n.t : d.title;
    var status = (d && d.status) || (n && n.kind === 'proposed' ? 'proposed' : 'built');
    if (spec === WV) status = 'dev';
    detail.st.innerHTML = '<span class="' + (status === 'proposed' ? 'proposed' : status === 'built' ? 'built' : '') + '">' + (status === 'proposed' ? 'Proposed · not built' : status === 'dev' ? 'In development' : status === 'partly' ? 'Built · baseline, lightly tested' : 'Built') + '</span>';
    detail.b.innerHTML = d.body;
    detail.s.textContent = spec.srcNote || ('From the repository: ' + (n ? 'ARCHITECTURE.md ' + d.src : d.src));
  }
  function node(id) { for (var i = 0; i < spec.nodes.length; i++) if (spec.nodes[i].id === id) return spec.nodes[i]; }
  function highlight(id) {
    Object.keys(nodeEls).forEach(function (k) { nodeEls[k].classList.toggle('active', k === id); });
    edgeEls.forEach(function (e) { if (spec !== WV || !role) e.el.classList.toggle('lit', e.to === id); });
  }
  function select(id) { var n = node(id); if (!n) return; var s = currentSeq().indexOf(id); if (s > -1) seqIdx = s; highlight(id); showDetail(n.d, n); }
  function stepBy(dir, focus) {
    var seq = currentSeq();
    seqIdx = seqIdx < 0 ? (dir > 0 ? 0 : seq.length - 1) : (seqIdx + dir + seq.length) % seq.length;
    select(seq[seqIdx]);
    if (focus && nodeEls[seq[seqIdx]]) nodeEls[seq[seqIdx]].focus();
    burst(seq[seqIdx - 1], seq[seqIdx]);
  }
  function burst(from, to) { // a bright particle travels the edge just taken
    if (reduce || !from) return;
    var e = edgeEls.filter(function (x) { return x.from === from && x.to === to; })[0]; if (!e) return;
    var c = el('circle', { class: 'pt', r: 4.5 }, svg.querySelector('g.pts'));
    particles.push({ c: c, e: e, t: 0, once: true, speed: 1 / 0.9 });
  }

  var playBtn = document.querySelector('[data-play]');
  function play() { stop(); playBtn.setAttribute('aria-pressed', 'true'); playBtn.textContent = '❚❚ Pause'; seqIdx = -1; stepBy(1); playing = setInterval(function () { if (seqIdx >= currentSeq().length - 1) return stop(); stepBy(1); }, reduce ? 2600 : 1700); }
  function stop() { if (playing) clearInterval(playing); playing = null; playBtn.setAttribute('aria-pressed', 'false'); playBtn.textContent = '▶ Play the flow'; }
  playBtn.addEventListener('click', function () { playing ? stop() : play(); });
  document.querySelectorAll('[data-step]').forEach(function (b) { b.addEventListener('click', function () { stop(); stepBy(+b.dataset.step); }); });

  function buildExtra() {
    extra.innerHTML = '';
    if (spec === BS) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = 'Show the failure path'; b.setAttribute('aria-pressed', String(failMode));
      b.addEventListener('click', function () { failMode = !failMode; b.setAttribute('aria-pressed', String(failMode)); stop(); seqIdx = -1; applyModes(); if (failMode) select('repair'); else showDetail(spec.intro); });
      extra.appendChild(b);
    } else {
      extra.insertAdjacentHTML('beforeend', '<span class="lbl" id="role-lbl">View as:</span>');
      var group = document.createElement('div'); group.setAttribute('role', 'group'); group.setAttribute('aria-labelledby', 'role-lbl'); group.style.display = 'contents';
      [''].concat(Object.keys(ROLES)).forEach(function (r) {
        var b = document.createElement('button'); b.type = 'button'; b.textContent = r ? ROLES[r].label : 'All'; b.setAttribute('aria-pressed', String((role || '') === r));
        b.addEventListener('click', function () { role = r || null; group.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); }); applyModes(); if (role) select('r_' + role); else showDetail(spec.intro); });
        group.appendChild(b);
      });
      extra.appendChild(group);
    }
  }

  // Ambient particles (illustrative only). Paused off-screen, in background tabs and for reduced motion.
  var last = 0;
  function tick(now) {
    raf = requestAnimationFrame(tick);
    if (!visible || document.hidden) { last = now; return; }
    var dt = Math.min((now - last) / 1000, 0.05); last = now;
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      var dim = p.e.el.classList.contains('dim');
      p.t += dt * (p.speed || (120 / Math.max(p.e.len, 60)) * 0.5);
      if (p.t >= 1) { if (p.once) { p.c.remove(); particles.splice(i, 1); continue; } p.t = 0; }
      var pt = p.e.el.getPointAtLength(p.t * p.e.len);
      p.c.setAttribute('cx', pt.x); p.c.setAttribute('cy', pt.y);
      p.c.style.opacity = dim ? '0' : '';
    }
  }
  if (!reduce) {
    new IntersectionObserver(function (es) { visible = es[0].isIntersecting; }).observe(svg);
    raf = requestAnimationFrame(tick);
  }

  // Tabs
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[role=tab]'));
  function setSpec(key, focus) {
    spec = key === 'wv' ? WV : BS; stop(); seqIdx = -1; role = null; failMode = false;
    tabs.forEach(function (t) { var on = t.dataset.spec === key; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; if (on && focus) t.focus(); });
    document.getElementById('panel').setAttribute('aria-labelledby', key === 'wv' ? 'tab-wv' : 'tab-bs');
    svg.setAttribute('aria-label', spec.title + ' architecture diagram');
    buildExtra(); render(); showDetail(spec.intro);
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { setSpec(t.dataset.spec); });
    t.addEventListener('keydown', function (e) { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); setSpec(tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length].dataset.spec, true); } });
  });
  var rt; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { var was = layout; var w = svg.parentNode.clientWidth; if ((w < 640 ? 'tall' : 'wide') !== was) render(); }, 150); });
  setSpec('bs');
})();
