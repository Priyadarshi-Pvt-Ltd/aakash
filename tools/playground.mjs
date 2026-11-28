// Local design playground server. Serves /playground/* and the site's /assets/* with the production CSP, so prototypes
// are tested under the same rules as the live site. Never deployed: the Dockerfile copies only content/, assets/ and src/.
//   node tools/playground.mjs            → http://localhost:8090/playground/
//   node tools/playground.mjs --bundle   → qa/playground/*.html, self-contained previews (fonts, images, scripts inlined)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PORT = Number(process.env.PLAYGROUND_PORT || 8090);
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
// Same policy as src/server.mjs, minus the third parties the playground does not use.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; frame-src 'none'; worker-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'";

// Data comes from the real content files. Only published quotes; related journal essays are drafts, so only their
// count is passed (titles stay private until the author approves each essay).
function quotesData() {
  const q = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/quotes.json'), 'utf8')).quotes.filter(x => x.published);
  return q.map(({ slug, date, theme, lines, platform, source, reflection, related }) => ({ slug, date, theme, lines, platform, source, reflection, relatedCount: (related || []).length }));
}
function careerData() {
  const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/career.json'), 'utf8'));
  return { media: c.media.filter(m => m.verified), education: c.education.filter(e => e.verified) };
}
const DATA = { '/playground/data/quotes.json': quotesData, '/playground/data/career.json': careerData };

function resolve(urlPath) {
  const p = decodeURIComponent(urlPath.split('?')[0]);
  if (DATA[p]) return { json: DATA[p]() };
  let file;
  if (p === '/' || p === '/playground' ) return { redirect: '/playground/' };
  if (p.startsWith('/playground/')) file = path.join(ROOT, p.endsWith('/') ? p + 'index.html' : p);
  else if (p.startsWith('/assets/')) file = path.join(ROOT, p);
  else return null;
  const base = path.join(ROOT, p.startsWith('/assets/') ? 'assets' : 'playground');
  if (!path.resolve(file).startsWith(base + path.sep) && path.resolve(file) !== base) return null;
  return fs.existsSync(file) && fs.statSync(file).isFile() ? { file } : null;
}

function serve() {
  http.createServer((req, res) => {
    const r = resolve(req.url);
    const head = { 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' };
    if (!r) { res.writeHead(404, head); return res.end('not found'); }
    if (r.redirect) { res.writeHead(302, { ...head, Location: r.redirect }); return res.end(); }
    if (r.json) { res.writeHead(200, { ...head, 'Content-Type': TYPES['.json'] }); return res.end(JSON.stringify(r.json)); }
    res.writeHead(200, { ...head, 'Content-Type': TYPES[path.extname(r.file)] || 'application/octet-stream' });
    fs.createReadStream(r.file).pipe(res);
  }).listen(PORT, () => console.log(`playground: http://localhost:${PORT}/playground/`));
}

// Self-contained preview files: inline every same-origin stylesheet, script, font, image and data file.
function bundle() {
  const out = path.join(ROOT, 'qa/playground');
  fs.mkdirSync(out, { recursive: true });
  const dataUri = f => `data:${TYPES[path.extname(f)]};base64,${fs.readFileSync(f).toString('base64')}`;
  const inlineCssUrls = css => css.replace(/url\((\/assets\/[^)]+)\)/g, (m, u) => { const r = resolve(u); return r?.file ? `url(${dataUri(r.file)})` : m; });
  for (const page of fs.readdirSync(path.join(ROOT, 'playground')).filter(f => f.endsWith('.html'))) {
    let html = fs.readFileSync(path.join(ROOT, 'playground', page), 'utf8');
    html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (m, href) => { const r = resolve(href.startsWith('/') ? href : '/playground/' + href); return r?.file ? `<style>${inlineCssUrls(fs.readFileSync(r.file, 'utf8'))}</style>` : m; });
    const data = Object.fromEntries(Object.entries(DATA).map(([k, fn]) => [k, fn()]));
    const inline = src => { const r = resolve(src.startsWith('/') ? src : '/playground/' + src); return r?.file ? `<script>${fs.readFileSync(r.file, 'utf8').replace(/<\/script/gi, '<\\/script')}</script>` : ''; };
    const deferred = [];
    // Inline scripts cannot be deferred, so deferred ones move to the end of <body>; data and Motion go first.
    html = html.replace(/<script src="([^"]+)"( defer)?><\/script>\n?/g, (m, src, d) => { if (d) { deferred.push(inline(src)); return ''; } return inline(src); });
    html = html.replace('<head>', `<head>\n<script>window.__PG_DATA=${JSON.stringify(data).replace(/</g, '\\u003c')}</script>\n<script>${fs.readFileSync(path.join(ROOT, 'playground/vendor/motion-14.14.0.min.js'), 'utf8').replace(/<\/script/gi, '<\\/script')}</script>`);
    html = html.replace('</body>', deferred.join('\n') + '\n</body>');
    html = html.replace(/(src|href|srcset)="(\/(?:assets|playground\/img)\/[^"?]+)(\?[^"]*)?"/g, (m, a, u) => { const r = resolve(u); return r?.file ? `${a}="${dataUri(r.file)}"` : m; });
    html = html.replace(/href="\/playground\/([a-z-]*\.html)?"/g, (m, f) => `href="${f || 'index.html'}"`);
    fs.writeFileSync(path.join(out, page), html);
    console.log('bundled', path.join('qa/playground', page), Math.round(html.length / 1024) + ' KB');
  }
}

process.argv.includes('--bundle') ? bundle() : serve();
