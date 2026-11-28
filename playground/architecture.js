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

  /* ---------------- Wevory smartstore (docs/ARCHITECTURE.md) ---------------- */
  var ROLES = {
    job_agent: { spaces: ['work'], clearance: 'open', writes: 'queued for your review', agent: 'Grok / job bot', short: 'Grok / job bot' },
    marketing_agent: { spaces: ['projects'], clearance: 'open', writes: 'none (read-only)', agent: 'Marketing or support bot', short: 'marketing / support bot' },
    coding_agent: { spaces: ['code', 'projects'], clearance: 'internal', writes: 'queued for your review', agent: 'Claude Code, Codex, Cursor', short: 'Claude Code, Codex' },
    personal_assistant: { spaces: ['work', 'projects', 'code', 'personal', 'creative'], clearance: 'private', writes: 'direct (cannot create standing rules)', agent: 'Claude or ChatGPT as your assistant', short: 'Claude or ChatGPT' }
  };
  var space = function (id, y) { return { id: 'sp_' + id, t: id, s: 'space · JSONL', kind: 'space', wide: [395, y], h: 42, d: { body: '<p>The <strong>' + id + '</strong> space: one JSON Lines file. A record routed to several spaces is stored in each of them.</p><p>Roles that may read it: ' + Object.keys(ROLES).filter(function (r) { return ROLES[r].spaces.indexOf(id) > -1; }).map(function (r) { return '<code>' + r + '</code>'; }).join(', ') + '.</p>', src: '§4, §6, §8' } }; };
  var server = function (role, y) { var r = ROLES[role]; return { id: 'r_' + role, t: role, s: r.short, kind: 'role', wide: [805, y], w: 190, d: { body: '<p>Typical agent: ' + r.agent + '.</p><p>One MCP server process per role; the role is fixed when the server starts, so an agent cannot ask to become another role.</p><ul><li>Reads: ' + r.spaces.join(', ') + '</li><li>Clearance: ' + r.clearance + '</li><li>Writes: ' + r.writes + '</li></ul><p>Tools: <code>recall_memory</code>, <code>remember</code>, <code>preview_routing</code>.</p>', src: '§8, §9' } }; };
  var src = function (id, t, sub, from, y) { return { id: id, t: t, s: sub, kind: 'source', wide: [10, y], w: 148, h: 46, d: { body: '<p>Memories enter through the write path from ' + from + '. Every source goes through the same screening and policy before anything is stored.</p>', src: '§3' } }; };
  var WV = {
    title: 'Wevory',
    intro: { kicker: 'Wevory · smartstore memory gateway', title: 'Decide at write time. Serve each agent only its slice.', status: 'built',
      body: '<p>A memory gateway that decides <em>what</em> a memory is, <em>where</em> it may live and <em>how</em> it must be worded when it is written, then serves each AI assistant only the spaces its role allows.</p><p>Pick a role to see what it can read, or play the flow.</p>', src: 'docs/ARCHITECTURE.md §1–3 · prototype, local-first' },
    view: { wide: [1010, 590] },
    groups: { wide: [[172, 18, 176, 550, 'write path'], [380, 18, 176, 550, 'store'], [586, 18, 180, 550, 'read path · filter first'], [796, 18, 208, 550, 'one MCP server per role']] },
    nodes: [
      src('s_chatgpt', 'ChatGPT export', 'memory source', 'a ChatGPT export', 70), src('s_md', 'Rule files', 'AGENTS.md, CLAUDE.md', 'AGENTS.md and CLAUDE.md files', 160), src('s_notes', 'Typed notes', 'memory source', 'typed notes', 250), src('s_agent', 'Agent writes', 'remember() calls', 'agents calling remember()', 340),
      { id: 'screen', t: 'Secret screen', s: 'before any model', kind: 'secure', wide: [185, 60], d: { body: '<p>Runs first, so a remote model is never sent a credential. Any line holding a private key, token, API key, password assignment or card-like number is dropped and reported as <code>[redacted]</code>, never echoed.</p>', src: '§5.1' } },
      { id: 'classify', t: 'Classifier proposes', s: 'labels statements', wide: [185, 160], d: { status: 'partly', body: '<p>Suggests labels for each statement: kind (rule, fact, achievement, preference, history, task note), spaces, sensitivity and certainty.</p><p>A rule-based baseline ships today; an LLM classifier exists but has only been tested with a mock.</p>', src: '§5.2' } },
      { id: 'policy', t: 'Policy decides', s: 'never lowers', kind: 'secure', wide: [185, 260], d: { body: '<p>A deterministic layer has the final word. Sensitivity can only be raised, never lowered; private records are forced into the <code>personal</code> space; hedges such as “not verified” are written into the sentence itself so they survive downstream tools.</p>', src: '§2, §5.3' } },
      { id: 'trust', t: 'Trust gate', s: 'agent writes wait', kind: 'secure', wide: [185, 360], d: { body: '<p>An agent calling <code>remember</code> is a low-trust writer. Its record, and anything outside its role, waits in quarantine until you approve it from the command line. No agent can create an always-on rule.</p>', src: '§5.4' } },
      { id: 'dedupe', t: 'Dedupe', s: 'id or 90% overlap', wide: [185, 460], d: { body: '<p>A record is skipped if one with the same id, or with Jaccard token overlap of 0.9 or more, is already in the target space.</p>', src: '§5.4' } },
      space('work', 60), space('projects', 116), space('code', 172), space('personal', 228), space('creative', 284),
      { id: 'quarantine', t: 'quarantine', s: 'no role can read', kind: 'secure', wide: [395, 380], h: 50, d: { body: '<p>A space that no role can read, even if a custom roles file lists it. Agent writes and out-of-role records wait here for your approval; approval runs the policy again.</p>', src: '§5.4' } },
      { id: 'filter', t: 'Role filter', s: 'clearance + spaces', kind: 'secure', wide: [600, 60], d: { body: '<p>Clearance and space filters run <strong>before</strong> any scoring, so a role can never retrieve what it may not read, however the query is phrased.</p>', src: '§2 principle 4, §7' } },
      { id: 'rank', t: 'Rank', s: 'BM25 + role boosts', wide: [600, 180], d: { body: '<p>Lexical BM25 ranking over context and text, with an intent bonus and per-role boosts (a job agent weights achievements up and history down). Standing rules the owner confirmed come first and are never truncated.</p>', src: '§7' } },
      { id: 'render', t: 'Render', s: 'caveats kept inline', wide: [600, 300], d: { body: '<p>Each result is returned as one sentence that carries its own caveat, source and date, plus a STALE flag past its review date, so an unverified claim never comes back looking like a fact.</p>', src: '§4, §7' } },
      { id: 'vector', t: 'Vector retrieval', s: 'proposed · not built', kind: 'proposed', wide: [600, 440], d: { status: 'proposed', body: '<p>Retrieval is lexical only today, so paraphrased queries can miss. Embeddings with hybrid rank fusion are the first planned addition, still filtered by role before both rankers.</p>', src: '§11, §13' } },
      server('job_agent', 60), server('marketing_agent', 170), server('coding_agent', 280), server('personal_assistant', 390)
    ],
    edges: [].concat(
      ['s_chatgpt', 's_md', 's_notes', 's_agent'].map(function (s) { return [s, 'screen', 'write']; }),
      [['screen', 'classify', 'write'], ['classify', 'policy', 'write'], ['policy', 'trust', 'write'], ['trust', 'dedupe', 'write'], ['trust', 'quarantine', 'branch']],
      ['work', 'projects', 'code', 'personal', 'creative'].map(function (s) { return ['dedupe', 'sp_' + s, 'write']; }),
      ['work', 'projects', 'code', 'personal', 'creative'].map(function (s) { return ['sp_' + s, 'filter', 'read']; }),
      [['filter', 'rank', 'read'], ['rank', 'render', 'read'], ['vector', 'rank', 'proposed', 'side']],
      Object.keys(ROLES).map(function (r) { return ['render', 'r_' + r, 'read']; })
    ),
    sequence: ['s_chatgpt', 'screen', 'classify', 'policy', 'trust', 'dedupe', 'sp_work', 'filter', 'rank', 'render', 'r_job_agent'],
    tall: function () {
      var pos = {}, y = 40;
      var row2 = function (ids, w) { ids.forEach(function (id, i) { pos[id] = [i % 2 ? 186 : 14, y + Math.floor(i / 2) * 58]; }); y += Math.ceil(ids.length / 2) * 58 + 34; };
      row2(['s_chatgpt', 's_md', 's_notes', 's_agent']);
      ['screen', 'classify', 'policy', 'trust', 'dedupe'].forEach(function (id) { pos[id] = [60, y]; y += 74; }); y += 20;
      row2(['sp_work', 'sp_projects', 'sp_code', 'sp_personal', 'sp_creative', 'quarantine']);
      ['filter', 'rank', 'render'].forEach(function (id) { pos[id] = [60, y]; y += 74; });
      pos.vector = [214, pos.rank[1] + 66]; y += 30;
      row2(['r_job_agent', 'r_marketing_agent', 'r_coding_agent', 'r_personal_assistant']);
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
    detail.st.innerHTML = '<span class="' + (status === 'proposed' ? 'proposed' : status === 'built' ? 'built' : '') + '">' + (status === 'proposed' ? 'Proposed · not built' : status === 'partly' ? 'Built · baseline, lightly tested' : 'Built') + '</span>';
    detail.b.innerHTML = d.body;
    detail.s.textContent = 'From the repository: ' + (n ? (spec === BS ? 'ARCHITECTURE.md ' : 'docs/ARCHITECTURE.md ') + d.src : d.src);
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
      extra.insertAdjacentHTML('beforeend', '<span class="lbl" id="role-lbl">View as role:</span>');
      var group = document.createElement('div'); group.setAttribute('role', 'group'); group.setAttribute('aria-labelledby', 'role-lbl'); group.style.display = 'contents';
      [''].concat(Object.keys(ROLES)).forEach(function (r) {
        var b = document.createElement('button'); b.type = 'button'; b.textContent = r || 'all'; b.setAttribute('aria-pressed', String((role || '') === r));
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
