// Visual enhancement phase: the journey timeline, the quote stack and the architecture demonstrations.
// Build-level checks: content, SEO, privacy and confidentiality of the output.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { build, ROOT, DIST } from './helpers.mjs';

let routes, html = {};
const fileFor = r => r === '/' ? path.join(DIST, 'index.html') : path.join(DIST, r, 'index.html');
before(() => { routes = build(); for (const r of routes) html[r.route] = fs.readFileSync(fileFor(r.route), 'utf8'); });
const json = (h, re) => JSON.parse(h.match(re)[1]);
const ARCH = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/architecture.json'), 'utf8'));
const QUOTES = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/quotes.json'), 'utf8')).quotes.filter(q => q.published);

test('journey: /journey is a real, indexable page in the sitemap, linked from About', () => {
  const r = routes.find(x => x.route === '/journey');
  assert.ok(r && !r.noindex);
  assert.match(fs.readFileSync(path.join(DIST, 'sitemap.xml'), 'utf8'), /<loc>https:\/\/aakashpriyadarshi\.com\/journey<\/loc>/);
  assert.match(html['/about'], /href="\/journey"/);
  assert.match(html['/journey'].match(/<h1[^>]*>([\s\S]*?)<\/h1>/)[1].replace(/<[^>]+>/g, ''), /^Nearly ten years, one story\.$/);
});

test('journey: nine chapters, every image has alt text and dimensions, headings never depend on script', () => {
  const h = html['/journey'];
  assert.equal((h.match(/class="tl-ch"/g) || []).length, 9);
  const imgs = [...h.matchAll(/<img [^>]*>/g)].map(m => m[0]).filter(i => /journey-|dev-graduation|book-cover/.test(i));
  assert.ok(imgs.length >= 7);
  for (const i of imgs) { assert.match(i, /alt="[^"]{10,}"/, i); assert.match(i, /width="\d+" height="\d+"/, i); }
  assert.doesNotMatch(h, /<h2[^>]*style="[^"]*opacity:\s*0/); // headings are visible in the HTML itself
  for (const n of ['patrika-hind-2020', 'rajasthan-patrika-hind-2020', 'dainik-bhaskar-exosuit-2021']) assert.match(h, new RegExp(`journey-${n}\\.`));
});

test('journey: only the agreed personal details are published', () => {
  const h = html['/journey'];
  assert.match(h, /In 2025 I met Rabita, and with her I learned what love really is\./);
  for (const banned of [/Aap bhi/i, /married/i, /her parents/i, /her father/i, /mama/i]) assert.doesNotMatch(h, banned);
});

test('confidential: no defence-restricted patent and no SkyGuard material anywhere in the output', () => {
  const all = routes.map(r => html[r.route]).join('\n') + fs.readFileSync(path.join(DIST, 'llms.txt'), 'utf8');
  for (const banned of [/military suit/i, /544690/, /202331040486/]) assert.doesNotMatch(all, banned);
  assert.match(html['/journey'], /granted Indian patent \(No\. 562389\)/);
});

test('scripts: new modules load only where used, deferred, never inline; Motion is self-hosted and pinned', () => {
  assert.match(html['/journey'], /<script src="\/assets\/journey\.js\?v=[0-9a-f]{8}" defer><\/script>/);
  assert.match(html['/quotes'], /<script src="\/assets\/quotes-stack\.js\?v=[0-9a-f]{8}" defer><\/script>/);
  assert.match(html['/developer/projects/wevory'], /<script src="\/assets\/arch\.js\?v=[0-9a-f]{8}" defer><\/script>/);
  for (const r of ['/', '/book', '/about', '/developer']) assert.doesNotMatch(html[r], /journey\.js|quotes-stack\.js|arch\.js|motion-14/, r);
  for (const r of ['/journey', '/quotes', '/developer/projects/wevory']) {
    const inline = [...html[r].matchAll(/<script(?![^>]*\bsrc=)([^>]*)>/g)].map(m => m[1]);
    for (const attrs of inline) assert.match(attrs, /type="application\/(ld\+)?json"/, `${r}: only data blocks may be inline`);
  }
  const motion = fs.readFileSync(path.join(ROOT, 'assets/vendor/motion-14.14.0.min.js'));
  assert.equal(crypto.createHash('sha256').update(motion).digest('hex'), '521cfef8910fdd997463ea9881d4b790e017331e3d2f79c02adfc4d5fe1f2cae');
  assert.ok(fs.existsSync(path.join(ROOT, 'assets/vendor/LICENSE-motion.md')));
});

test('quotes: the archive, individual URLs and wording are unchanged; the stack data matches it', () => {
  const h = html['/quotes'];
  const data = json(h, /<script type="application\/json" id="quotes-data">([\s\S]*?)<\/script>/);
  assert.deepEqual(data.map(q => q.slug), [...QUOTES].sort((a, b) => a.date.localeCompare(b.date)).map(q => q.slug)); // every published thought, in date order
  for (const q of QUOTES) {
    assert.ok(routes.some(r => r.route === `/quotes/${q.slug}`), q.slug);
    assert.match(h, new RegExp(`href="/quotes/${q.slug}"`));
    assert.deepEqual(data.find(d => d.slug === q.slug).lines, q.lines); // original wording
  }
  // The enhancement is shown only when scripting is enabled, with its space reserved from the first paint.
  const css = fs.readFileSync(path.join(ROOT, 'assets/site.css'), 'utf8');
  assert.match(css, /\.qs-filters\{display:none/); assert.match(css, /\.qs-stage-wrap\{display:none\}/);
  assert.match(css, /@media \(scripting:enabled\)\{\.qs-filters\{display:flex\}\.qs-stage-wrap\{display:block\}\}/);
  assert.match(css, /\.qs-stage\{[^}]*height:540px/); // fixed-size stage: never resizes with the thought's length
  assert.doesNotMatch(h, /<dialog/);
});

test('architecture: demonstrations on Browser Studio and Wevory, clearly labelled, readable without script', () => {
  for (const slug of ['browser-studio', 'wevory']) {
    const h = html[`/developer/projects/${slug}`];
    assert.match(h, /Architecture demonstration/);
    assert.match(h, /Not live activity, not real data, not a screenshot\./);
    const data = json(h, /<script type="application\/json" class="arch-data">([\s\S]*?)<\/script>/);
    assert.equal(data.nodes.length, ARCH[slug].nodes.length);
    const list = h.match(/<details class="ar-list">([\s\S]*?)<\/details>/)[1];
    assert.equal((list.match(/<li><strong>/g) || []).length, ARCH[slug].nodes.length); // server-rendered component list
    for (const e of data.edges) assert.ok(data.nodes.some(n => n.id === e[0]) && data.nodes.some(n => n.id === e[1]), JSON.stringify(e));
  }
});

test('architecture: Wevory stays a high-level public overview (no implementation internals)', () => {
  const h = html['/developer/projects/wevory'];
  for (const banned of [/BM25/i, /Jaccard/i, /JSONL/i, /quarantine/i, /vector/i, /threshold/i, /embedding/i, /roadmap/i]) assert.doesNotMatch(h, banned);
  assert.match(h, /illustrative example/);
});

test('images: new journey photos and clippings carry no EXIF or location metadata', () => {
  for (const f of fs.readdirSync(path.join(ROOT, 'assets/img')).filter(f => /^journey-.*\.jpg$/.test(f))) {
    const b = fs.readFileSync(path.join(ROOT, 'assets/img', f));
    assert.equal(b.indexOf(Buffer.from('Exif')), -1, f);
  }
});

test('journey: an unpublished thought is never shown on /journey', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journey-'));
  try {
    fs.cpSync(path.join(ROOT, 'src'), path.join(dir, 'src'), { recursive: true });
    fs.cpSync(path.join(ROOT, 'content'), path.join(dir, 'content'), { recursive: true });
    fs.symlinkSync(path.join(ROOT, 'assets'), path.join(dir, 'assets'));
    const qp = path.join(dir, 'content/quotes.json'), qj = JSON.parse(fs.readFileSync(qp, 'utf8'));
    const q = qj.quotes.find(x => x.slug === '2019-04-24-live-forever'); q.published = false;
    fs.writeFileSync(qp, JSON.stringify(qj));
    const out = path.join(dir, 'out');
    const r = spawnSync(process.execPath, [path.join(dir, 'src/build.mjs')], { cwd: dir, env: { ...process.env, DIST_DIR: out, BUILD_DRAFTS: '' }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const h = fs.readFileSync(path.join(out, 'journey/index.html'), 'utf8');
    assert.doesNotMatch(h, /Learn to live for others/);
    assert.match(h, /class="tl-ch"/); // the page still builds
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
