// Production container test: builds the real Dockerfile with a scheduled essay and checks that the running
// container (USER node) publishes it on its date. Skipped automatically where Docker is not available.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from './helpers.mjs';

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
const hasDocker = (() => { try { sh('docker', ['info', '--format', '{{.ServerVersion}}']); return true; } catch { return false; } })();
const GET = p => ['node', '-e', `require('http').get({host:'127.0.0.1',port:8080,path:${JSON.stringify(p)},headers:{host:'aakashpriyadarshi.com'}},r=>{let b='';r.on('data',d=>b+=d);r.on('end',()=>{process.stdout.write(r.statusCode+' '+b)})}).on('error',e=>{console.error(e.message);process.exit(1)})`];
const sleep = ms => new Promise(r => setTimeout(r, ms));

test('docker: a scheduled essay is published inside the production container, running as the node user', { skip: !hasDocker && 'docker not available', timeout: 600e3 }, async () => {
  const ctx = fs.mkdtempSync(path.join(os.tmpdir(), 'site-docker-'));
  const tag = 'site-schedule-test:' + process.pid, name = 'site-schedule-test-' + process.pid;
  try {
    for (const d of ['content', 'assets', 'src', 'Dockerfile', 'package.json', 'package-lock.json']) fs.cpSync(path.join(ROOT, d), path.join(ctx, d), { recursive: true });
    const today = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(path.join(ctx, 'content/journal/zz-docker-scheduled.md'),
      `---\ntitle: Docker scheduled test\nslug: zz-docker-scheduled\ncategory: Test\nstatus: ready\ndate: ${today}\nsummary: Test only.\n---\n\nBody.\n`);
    // Build "in the past" so the essay is scheduled; at run time the real date has arrived.
    sh('docker', ['build', '-q', '--build-arg', 'BUILD_DATE=2000-01-01', '-t', tag, ctx], { timeout: 480e3 });
    // the image's own build (inspected without starting the server) must not contain the essay yet
    const initial = sh('docker', ['run', '--rm', tag, 'sh', '-c', 'test -f /app/site/dist/journal/zz-docker-scheduled/index.html && echo built || echo absent']).trim();
    assert.equal(initial, 'absent', 'essay must not be built before its date');
    assert.equal(sh('docker', ['run', '--rm', tag, 'id', '-un']).trim(), 'node', 'container must not run as root');
    sh('docker', ['run', '-d', '--name', name, '-e', 'PORT=8080', '-e', 'KIT_RECONCILE=off', tag]);
    const exists = () => { try { sh('docker', ['exec', name, 'sh', '-c', 'ls -d /app/site/dist-build-*/journal/zz-docker-scheduled/index.html']); return true; } catch { return false; } };
    let ok = false, logs = '';
    for (let i = 0; i < 60 && !ok; i++) { await sleep(1000); logs = sh('docker', ['logs', name]); ok = /scheduled_publish\b(?!_failed)/.test(logs) && exists(); }
    assert.ok(ok, 'scheduled essay was not published. Container logs:\n' + logs);
    assert.match(logs, /scheduled_publish/);
    assert.doesNotMatch(logs, /scheduled_publish_failed|EACCES/);
    // the swapped directory is served, and the server can rebuild again (directory still writable by node)
    const page = sh('docker', ['exec', name, ...GET('/journal/zz-docker-scheduled')]);
    assert.match(page, /Docker scheduled test/);
    // the image's own build is untouched and a restart republishes from it (no rename across image layers)
    assert.match(sh('docker', ['exec', name, 'ls', '/app/site']), /^dist$/m);
    sh('docker', ['restart', name]);
    let again = false; for (let i = 0; i < 60 && !again; i++) { await sleep(1000); try { again = /Docker scheduled test/.test(sh('docker', ['exec', name, ...GET('/journal/zz-docker-scheduled')])); } catch {} }
    assert.ok(again, 'essay must be served again after a container restart');
  } finally {
    try { sh('docker', ['rm', '-f', name]); } catch {}
    try { sh('docker', ['rmi', '-f', tag]); } catch {}
    fs.rmSync(ctx, { recursive: true, force: true });
  }
});
