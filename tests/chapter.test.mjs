// Chapter One needs an explicit approval and the excerpt switch. Release dates never enable it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from './helpers.mjs';

const chapterText = fs.readFileSync(path.join(ROOT, 'content/excerpt/excerpt.md'), 'utf8');
// a distinctive sentence from the chapter body (never printed by the tests)
const marker = chapterText.split(/\n+/).map(l => l.trim()).find(l => l.length > 40 && !l.startsWith('#')).slice(0, 40).replace(/[*_`]/g, '');

// Build a copy of the site with a modified book config; returns { ok, stderr, read(route), file(name) }.
function variant(mutate, { removeExcerpt = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chapter-'));
  fs.cpSync(path.join(ROOT, 'src'), path.join(dir, 'src'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'content'), path.join(dir, 'content'), { recursive: true });
  if (removeExcerpt) fs.unlinkSync(path.join(dir, 'content/excerpt/excerpt.md'));
  fs.symlinkSync(path.join(ROOT, 'assets'), path.join(dir, 'assets'));
  const sitePath = path.join(dir, 'content/site.json');
  const site = JSON.parse(fs.readFileSync(sitePath, 'utf8'));
  mutate(site.book);
  fs.writeFileSync(sitePath, JSON.stringify(site, null, 2));
  const out = path.join(dir, 'out');
  const r = spawnSync(process.execPath, [path.join(dir, 'src/build.mjs')], { cwd: dir, env: { ...process.env, DIST_DIR: out, BUILD_DRAFTS: '' }, encoding: 'utf8' });
  const file = n => fs.readFileSync(path.join(out, n), 'utf8');
  return { ok: r.status === 0, stderr: r.stderr, file, read: route => file(path.join(route.replace(/^\//, ''), 'index.html')), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const preLaunch = b => { b.launchConfirmed = false; b.excerpt.enabled = false; b.excerpt.earlyReleaseApproved = false; };
const liveBook = b => { preLaunch(b); b.launchConfirmed = true; b.excerpt.enabled = true; b.retailers = [{ name: 'Amazon', url: 'https://www.amazon.in/dp/EXAMPLE' }, { name: 'Kindle', url: 'https://www.amazon.in/dp/EXAMPLEK' }, { name: 'Flipkart', url: '' }]; };

test('repository config: the chapter flags are explicit booleans and the excerpt needs approval', () => {
  const b = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/site.json'), 'utf8')).book;
  assert.equal(typeof b.launchConfirmed, 'boolean');
  assert.equal(typeof b.excerpt.enabled, 'boolean');
  assert.equal(typeof b.excerpt.earlyReleaseApproved, 'boolean');
  if (!b.launchConfirmed && !b.excerpt.earlyReleaseApproved) assert.equal(b.excerpt.enabled, false);
});

test('before launch: no chapter text anywhere, the launch-day notice and a Kit notify form instead, /read kept out of the sitemap', () => {
  const v = variant(preLaunch);
  try {
    assert.ok(v.ok, v.stderr);
    const read = v.read('/read'), book = v.read('/book');
    for (const h of [read, book]) {
      assert.match(h, /Read the first chapter for free on launch day\./);
      assert.match(h, /data-signup="chapter-(read|book)"/);
      assert.match(h, /Notify me when it’s available/);
      assert.match(h, /<input type="hidden" name="interest" value="book_launch">/); // goes to Kit with the Book launches topic
      assert.match(h, /class="ts-slot" data-action="subscribe"/); // same Turnstile-protected signup as every other form
    }
    assert.match(read, /<meta name="robots" content="noindex/);
    assert.doesNotMatch(read + book, /"@type":"Chapter"|\/read#chapter/);
    assert.match(read, /data-theme-btn="sepia"/); // reader interface stays in place
    assert.doesNotMatch(read + book + v.file('llms.txt') + v.file('llms.md'), new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.doesNotMatch(v.file('sitemap.xml'), /\/read</);
    assert.doesNotMatch(v.file('llms.txt'), /\/read/);
    assert.throws(() => v.file('read.md'), { code: 'ENOENT' });
  } finally { v.cleanup(); }
});

const qrRoute = '/book/a-happy-man-who-didnt-cry/thank-you';
test('a release date alone never publishes the chapter or the reader review request', () => {
  const v = variant(b => { preLaunch(b); b.releaseDateISO = '2000-01-01'; b.releaseConfirmed = true; b.releaseStatus = 'released'; b.reviewUrl = 'https://example.org/write-review'; });
  try {
    assert.ok(v.ok, v.stderr);
    assert.match(v.read('/read'), /Read the first chapter for free on launch day\./);
    assert.doesNotMatch(v.read(qrRoute), /write-review|honest review|Leave a review/);
    assert.doesNotMatch(v.file('sitemap.xml'), /\/read</);
  } finally { v.cleanup(); }
});

test('enabling the excerpt without launch confirmation or early approval fails the build', () => {
  const v = variant(b => { preLaunch(b); b.excerpt.enabled = true; });
  try {
    assert.equal(v.ok, false);
    assert.match(v.stderr, /launchConfirmed/);
  } finally { v.cleanup(); }
});

test('enabling an approved excerpt without the chapter file fails the build', () => {
  const v = variant(b => {
    preLaunch(b);
    b.excerpt.earlyReleaseApproved = true;
    b.excerpt.enabled = true;
  }, { removeExcerpt: true });
  try {
    assert.equal(v.ok, false);
    assert.match(v.stderr, /book\.excerpt\.enabled requires content\/excerpt\/excerpt\.md/);
  } finally { v.cleanup(); }
});

test('the site builds without the chapter file when the excerpt is disabled', () => {
  const v = variant(preLaunch, { removeExcerpt: true });
  try {
    assert.ok(v.ok, v.stderr);
    assert.match(v.read('/read'), /Read the first chapter for free on launch day\./);
    assert.doesNotMatch(v.file('sitemap.xml'), /\/read</);
  } finally { v.cleanup(); }
});

test('publisher approval allows a public chapter preview while the book still awaits launch', () => {
  const v = variant(b => {
    preLaunch(b);
    b.excerpt.earlyReleaseApproved = true;
    b.excerpt.enabled = true;
    b.releaseStatus = 'upcoming';
    b.releaseConfirmed = false;
    b.releaseDateISO = '2027-01-05';
    b.retailers.forEach(r => { r.url = ''; });
    b.reviewUrl = 'https://example.org/write-review';
  });
  try {
    assert.ok(v.ok, v.stderr);
    const read = v.read('/read');
    assert.match(read, /class="story"/);
    assert.match(read, /href="\/book#newsletter"[^>]*>Notify me at launch/);
    assert.doesNotMatch(read, /noindex|Buy on /);
    assert.match(v.read('/'), /href="\/read" data-track="excerpt_cta">Read Chapter One/);
    assert.match(v.read('/book'), /href="\/read" data-track="excerpt_cta">Start reading/);
    assert.match(v.file('sitemap.xml'), /<loc>https:\/\/aakashpriyadarshi\.com\/read<\/loc>/);
    assert.ok(v.file('read.md').endsWith(chapterText.trim() + '\n'));
    assert.doesNotMatch(v.read('/') + v.read(qrRoute), /data-launched|Out today|Leave a review/);
  } finally { v.cleanup(); }
});

test('early approval alone keeps the excerpt off until the author enables it', () => {
  const v = variant(b => { preLaunch(b); b.excerpt.earlyReleaseApproved = true; });
  try {
    assert.ok(v.ok, v.stderr);
    assert.match(v.read('/read'), /Read the first chapter for free on launch day\./);
    assert.doesNotMatch(v.file('sitemap.xml'), /\/read</);
  } finally { v.cleanup(); }
});

test('confirming the launch alone keeps the chapter and unconfigured review request off', () => {
  const v = variant(b => { preLaunch(b); b.launchConfirmed = true; b.reviewUrl = ''; });
  try {
    assert.ok(v.ok, v.stderr);
    assert.match(v.read('/read'), /Read the first chapter for free on launch day\./);
    assert.doesNotMatch(v.read(qrRoute), /Leave a review|honest review/);
    for (const route of ['/', '/book']) assert.doesNotMatch(v.read(route), /class="release-update"/);
  } finally { v.cleanup(); }
});

test('launch-day styling requires official launch confirmation', () => {
  const v = variant(b => { preLaunch(b); b.launchConfirmed = true; b.releaseDateISO = '2027-01-05'; });
  try {
    assert.ok(v.ok, v.stderr);
    assert.match(v.read('/'), /data-launch-date="2027-01-05" data-launched/);
    assert.match(v.read('/'), /class="new-year-date">Out today/);
    assert.match(v.read('/read'), /Read the first chapter for free on launch day./);
  } finally { v.cleanup(); }
});

test('after launch the reader can leave an honest review without enabling the chapter', () => {
  const v = variant(b => { preLaunch(b); b.launchConfirmed = true; b.reviewUrl = 'https://example.org/write-review?book=1&edition=2'; });
  try {
    assert.ok(v.ok, v.stderr);
    const note = v.read(qrRoute);
    assert.match(note, /would you consider leaving an honest review\?/);
    assert.match(note, /href="https:\/\/example\.org\/write-review\?book=1&amp;edition=2" rel="noreferrer">Leave a review/);
    assert.match(note, /Share the book/);
    assert.match(v.read('/read'), /Read the first chapter for free on launch day\./);
  } finally { v.cleanup(); }
});

test('a non-HTTPS review destination is rejected', () => {
  const v = variant(b => { b.launchConfirmed = true; b.reviewUrl = 'javascript:void(0)'; });
  try {
    assert.equal(v.ok, false);
    assert.match(v.stderr, /book\.reviewUrl/);
  } finally { v.cleanup(); }
});

test('after launch: chapter public in the same reader, in the sitemap, with confirmed retailer links at the end', () => {
  const v = variant(liveBook);
  try {
    assert.ok(v.ok, v.stderr);
    const read = v.read('/read');
    assert.match(read, /class="story"/);
    assert.doesNotMatch(read, /<meta name="robots" content="noindex/);
    assert.doesNotMatch(read, /data-signup="chapter-read"/);
    for (const ui of ['data-size="-2"', 'data-size="2"', 'data-theme-btn="light"', 'data-theme-btn="sepia"', 'data-theme-btn="dark"', 'class="reader-progress"']) assert.ok(read.includes(ui), ui);
    const end = read.slice(read.indexOf('class="reader-end"'));
    assert.match(end, /href="https:\/\/www\.amazon\.in\/dp\/EXAMPLE" rel="noopener" data-track="retailer_click" data-label="Amazon">Buy on Amazon/);
    assert.match(end, /Buy on Kindle/);
    assert.doesNotMatch(end, /Buy on Flipkart/); // no confirmed link, no button
    assert.match(v.file('sitemap.xml'), /<loc>https:\/\/aakashpriyadarshi\.com\/read<\/loc>/);
    assert.match(v.read('/book'), /href="\/read" data-track="excerpt_cta">Start reading/);
    assert.doesNotMatch(v.read('/book'), /launch day/);
  } finally { v.cleanup(); }
});
