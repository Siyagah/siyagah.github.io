#!/usr/bin/env node
/* tools/device-copy-why-j201.mjs — v06.14, J201 (block 173): when the device's own saved copy cannot be read, the yellow bar now says WHY.
   Each failure is made for real in a pieces-layout device copy (a piece deleted, cut short, not JSON, wrong count, a bad manifest, a failing
   request, a refused open) and the check proves: the right why.step and piece number, a plain-words "Reason:" line on #idb-warn, "Copy details"
   (the fields asked for and NO note text), a healthy start shows no bar, the device copy is byte for byte unchanged by failed reads, and the bar fits
   at 360 / 390 / 820 / 1440.   node tools/device-copy-why-j201.mjs */
import { playwright, ROOT } from './harness.mjs';
import { check, results, sleep } from './s1-fake.mjs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const arg = (k, d) => { const a = argv.find((x) => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : d; };
const note = (s) => console.log('  note  ' + s);
const git = (...a) => execFileSync('git', a, { encoding: 'buffer', maxBuffer: 1 << 28 });
function buildDir(ref) {
  const dir = mkdtempSync(join(tmpdir(), 'j162-build-'));
  for (const f of ['index.html', 'sw.js', 'manifest.json']) { try { writeFileSync(join(dir, f), git('show', `${ref}:${f}`)); } catch {} }
  return dir;
}
/* v05.89's final index.html: the merge commit of PR #304 (found by its subject), checked by its own version meta */
function oldBuild() {
  let ref = '';
  try { ref = git('log', '--format=%H', '--grep=^Merge PR #304', '-1').toString().trim(); } catch {}
  for (const r of [ref, 'origin/main'].filter(Boolean)) {
    try { const html = git('show', `${r}:index.html`).toString(); if (/name="app-version" content="05\.89"/.test(html)) return { dir: buildDir(r), ref: r.slice(0, 8) }; } catch {}
  }
  return null;
}
/* IndexedDB belongs to an ORIGIN, port included: the older build has to be served on the very port the new one was, one after the other */
function serveAt(root, port = 0) {
  const server = createServer(async (req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
    try { const body = await readFile(join(root, p)); res.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' }[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(body); }
    catch { res.writeHead(404); res.end('not found'); }
  });
  return new Promise((ok, no) => { server.on('error', no); server.listen(port, '127.0.0.1', () => ok({ port: server.address().port, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((d) => { try { server.closeAllConnections(); } catch {} server.close(d); }) })); });
}
const pw = await playwright();
const ROOTDIR = ROOT;
let srv = await serveAt(ROOTDIR);
const browser = await pw.chromium.launch();
const BLOCK = ['**googleapis.com/**', '**gstatic.com/**', '**firebaseapp.com/**', '**firebaseio.com/**'];
const VP = { w: 1440, h: 900 };
const dirs = [];
const mk = (n) => { const d = mkdtempSync(join(tmpdir(), 'j162-' + n + '-')); dirs.push(d); return d; };
const killProfile = (dir) => { try { execFileSync('pkill', ['-9', '-f', '--', 'user-data-dir=' + dir]); } catch (e) { /* none left */ } };
const alive = (dir) => { try { execFileSync('pgrep', ['-f', '--', 'user-data-dir=' + dir], { stdio: 'pipe' }); return true; } catch (e) { return false; } };
const closeQuiet = (ctx) => Promise.race([ctx.close(), sleep(20000)]).catch(() => {});
/* a normal close (pagehide runs, the copy may be made) and then wait until every process of the profile is gone */
async function shut(o) {
  await Promise.race([o.ctx.close(), sleep(90000)]).catch(() => {});
  const t0 = Date.now(); while (alive(o.dir) && Date.now() - t0 < 90000) await sleep(100);
  if (alive(o.dir)) await killAndWait(o.dir, null);
}
async function killAndWait(dir, ctx) {
  const t0 = Date.now(); killProfile(dir);
  while (alive(dir) && Date.now() - t0 < 15000) { await sleep(25); killProfile(dir); }
  if (alive(dir)) throw new Error('the killed browser is still running after 15 s');
  if (ctx) await closeQuiet(ctx);
}
/* one browser process per profile directory, so IndexedDB survives a kill. opts.app=false: stop on a same-origin file (no app boot: raw IndexedDB only) */
async function open(dir, base, opts = {}) {
  const ctx = await browser.browserType().launchPersistentContext(dir, { args: ['--js-flags=--max-old-space-size=8192'], viewport: { width: VP.w, height: VP.h } });
  if (opts.init) await ctx.addInitScript(opts.init);
  for (const p of BLOCK) await ctx.route(p, (r) => r.abort());
  const page = ctx.pages()[0] || await ctx.newPage(), errors = [], logs = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e));
  page.on('console', (m) => { logs.push(m.text().slice(0, 300)); if (m.type() === 'error' && !/net::ERR_FAILED/.test(m.text())) errors.push('console: ' + m.text().slice(0, 300)); });
  page.on('dialog', (x) => x.accept().catch(() => {}));
  page.setDefaultTimeout(0);
  const t0 = Date.now();
  if (opts.app === false) { await page.goto(base + '/manifest.json'); return { ctx, page, errors, logs, ms: 0, dir }; }
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__appBooted === true && !!document.getElementById('tree'), null, { timeout: 600000 });
  const ms = Date.now() - t0;
  if (opts.joined !== false) await page.waitForFunction(() => typeof _idbBootFail === 'undefined' || !_idbBootFail, null, { timeout: 120000 });
  await page.waitForTimeout(300);
  await page.evaluate(SIG);
  return { ctx, page, errors, logs, ms, dir };
}
/* record-for-record: id -> hash of the record's own JSON, for the four lists a notebook is made of */
const SIGSRC = `() => { const h = (s) => { let a = 0x811c9dc5; for (let i = 0; i < s.length; i++) a = Math.imul(a ^ s.charCodeAt(i), 0x01000193); return (a >>> 0).toString(36) + ':' + s.length; };
  const o = {}; ['articles', 'folders', 'sections', 'trash'].forEach((c) => { o[c] = {}; (DB[c] || []).forEach((r, i) => { o[c][(r && r.id) || ('#' + i)] = h(JSON.stringify(r)); }); }); return o; }`;
const SIG = `window.__rec62=${SIGSRC};`;
const recs = (page) => page.evaluate(() => window.__rec62());
function diff(a, b) {
  const bad = [];
  for (const c of Object.keys(a)) {
    const ka = Object.keys(a[c]), kb = new Set(Object.keys(b[c] || {}));
    if (ka.length !== kb.size) bad.push(`${c}: ${ka.length} vs ${kb.size}`);
    for (const k of ka) if (b[c][k] !== a[c][k]) { bad.push(`${c}/${k}`); if (bad.length > 5) return bad; }
  }
  return bad;
}
/* raw IndexedDB (never opens a database that is not there: that would create an empty one) */
const RAW = `async () => {
  const have = (await indexedDB.databases()).map((d) => d.name);
  const o = (n) => new Promise((res, rej) => { const r = indexedDB.open(n); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const get = (db, k) => new Promise((res) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); });
  const keys = (db) => new Promise((res) => { const q = db.transaction('kv').objectStore('kv').getAllKeys(); q.onsuccess = () => res(q.result); q.onerror = () => res([]); });
  const out = { keys: [], man: null, seq: null, jr: null };
  if (have.includes('siyagah-local-v1')) { const a = await o('siyagah-local-v1'); out.keys = (await keys(a)).map(String); const m = await get(a, 'notebook-pieces'); out.seq = (await get(a, 'notebook-seq')) ?? null; out.man = m ? { gen: m.gen, seq: m.seq, n: m.keys.length, keys: m.keys, chars: m.chars } : null; a.close(); }
  if (have.includes('siyagah-localrecs-v1')) { const j = await o('siyagah-localrecs-v1'); const jk = await keys(j); out.jr = { n: jk.length, hasM: jk.includes('m') }; j.close(); }
  return out; }`;
const raw = (page) => page.evaluate(`(${RAW})()`);
/* seeds. n small notes (journal mode starts at 1,500) plus nBig notes of bigChars characters each */
const seed = (page, { n, nBig = 0, bigChars = 0 }) => page.evaluate(({ n, nBig, bigChars }) => {
  const t0 = Date.now() - 4e6, now = new Date().toISOString(), s = 'The quick brown fox jumps over the lazy dog. ';
  DB.sections = [{ id: 'sec-1', name: 'One', order: 0, updatedAt: now }, { id: 'sec-2', name: 'Two', order: 1, updatedAt: now }];
  DB.folders = [{ id: 'f1', name: '(001) A', parentId: null, order: 1, sectionId: 'sec-1', updatedAt: now }, { id: 'f2', name: '(002) B', parentId: null, order: 2, sectionId: 'sec-1', updatedAt: now }];
  DB.articles = []; DB.trash = []; DB.tombstones = [];
  for (let i = 0; i < n; i++) { const at = new Date(t0 + i * 400).toISOString(); DB.articles.push({ id: 'n' + i, title: 'Note ' + i, content: '<p>' + s.repeat(i % 7 === 0 ? 40 : 6) + i + '</p>', folderIds: [i % 3 ? 'f1' : 'f2'], tags: i % 5 ? [] : ['seed'], createdAt: at, updatedAt: at, kind: 'general' }); }
  for (let i = 0; i < nBig; i++) { const at = new Date(t0 + (n + i) * 400).toISOString(); DB.articles.push({ id: 'big' + i, title: 'Big ' + i, content: '<p>big ' + i + ' ' + 'abcdefghij'.repeat(bigChars / 10) + '</p>', folderIds: ['f1'], tags: [], createdAt: at, updatedAt: at, kind: 'general' }); }
  DB.trash.push({ id: 'tr1', type: 'article', deletedAt: now, item: { id: 'trashed1', title: 'Trashed', content: '<p>in the bin</p>', folderIds: ['f1'], tags: [], createdAt: now, updatedAt: now, kind: 'general' } });
  _seedThemeSnap(); _seedRecSnap(); persist(); _histReset();
  return DB.articles.length;
}, { n, nBig, bigChars });
const idle = (page) => page.evaluate(async () => { await _ljChain.catch(() => {}); await new Promise((r) => setTimeout(r, 80)); await _ljChain.catch(() => {}); while (_ljCkptBusy) await new Promise((r) => setTimeout(r, 100)); return true; });
const edit = (page, k, tag) => page.evaluate(({ k, tag }) => { for (let j = 0; j < 3; j++) { const a = DB.articles[(k * 37 + j * 101) % 900]; a.title += tag; a.updatedAt = new Date(Date.now() + k * 1000 + j).toISOString(); }
  DB.articles.push({ id: 'add-' + tag + k, title: 'Added ' + tag, content: '<p>added</p>', folderIds: ['f1'], tags: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), kind: 'general' }); persist(); }, { k, tag });
const checkpoint = (page) => page.evaluate(async () => { await _ljChain.catch(() => {}); _ljCheckpoint(); await new Promise((r) => setTimeout(r, 50)); while (_ljCkptBusy) await new Promise((r) => setTimeout(r, 100)); return true; });
const errsAll = [];
const guard = async (tag, fn) => { try { await fn(); } catch (e) { check(false, `${tag} threw: ${String(e && e.message || e).split('\n')[0]}`); } };

/* every value of both databases, hashed: "byte for byte unchanged" */
const HASHALL = `(async () => {
  const h = (s) => { let a = 0x811c9dc5; for (let i = 0; i < s.length; i++) a = Math.imul(a ^ s.charCodeAt(i), 0x01000193); return (a >>> 0).toString(36) + ':' + s.length; };
  const o = (n) => new Promise((res, rej) => { const r = indexedDB.open(n); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const out = {}; const have = (await indexedDB.databases()).map((d) => d.name);
  for (const n of ['siyagah-local-v1', 'siyagah-localrecs-v1']) { if (!have.includes(n)) continue; const db = await o(n); const st = db.objectStoreNames[0];
    const ks = await new Promise((res) => { const q = db.transaction(st).objectStore(st).getAllKeys(); q.onsuccess = () => res(q.result); });
    for (const k of ks) if (k !== 's1big') out[n + '/' + k] = await new Promise((res) => { const q = db.transaction(st).objectStore(st).get(k); q.onsuccess = () => res(h(JSON.stringify(q.result))); }); db.close(); }
  return out; })()`;
/* the day-budget counter "s1big" is the app's own bookkeeping (J176), not the notebook copy: left out */
const hashAll = (page) => page.evaluate(HASHALL);
/* damage one piece for real. kind: delete | short | json | count | shape | none */
const damage = (page, kind) => page.evaluate(`(async () => {
  const o = (n) => new Promise((res, rej) => { const r = indexedDB.open(n); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const db = await o('siyagah-local-v1'); const get = (k) => new Promise((res) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); });
  const put = (k, v) => new Promise((res) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; });
  const m = await get('notebook-pieces'); let i = m.pcs.findIndex((d, j) => j >= 1 && d.c !== '' && d.l > 20); if (i < 0) i = 1;
  const k = m.keys[i], kind = ${JSON.stringify(kind)};
  if (kind === 'delete') await new Promise((res) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = res; });
  else if (kind === 'short') { const v = await get(k); v.s = v.s.slice(0, v.s.length - 7); await put(k, v); }
  else if (kind === 'json') { const v = await get(k); v.s = 'x'.repeat(v.s.length); await put(k, v); }
  else if (kind === 'count') { m.pcs[i].n += 1; await put('notebook-pieces', m); }
  else if (kind === 'shape') { m.pcs = []; await put('notebook-pieces', m); }
  db.close(); return { i, of: m.keys.length }; })()`);
async function piecesDevice(dir, base, n = 1600) {
  const o = await open(dir, base);
  await o.page.evaluate(() => { window.__pcMax = 2e5; window.__pcChunk = 1e5; });
  await seed(o.page, { n }); await idle(o.page);
  await o.page.evaluate(() => { DB.articles.push({ id: 'secret1', title: 'SECRET-TITLE', content: '<p>SECRET-BODY</p>', folderIds: ['f1'], tags: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), kind: 'general' }); persist(); });
  await idle(o.page); await checkpoint(o.page);
  return o;
}
const barInfo = (page) => page.evaluate(() => { const w = document.getElementById('idb-warn'), y = document.getElementById('iw-why'); return { fail: _idbBootFail, ready: _idbReady, bar: !!w, why: y ? y.innerText : null, whyObj: _idbWhy ? JSON.parse(JSON.stringify(_idbWhy)) : null, n: DB.articles.length }; });
const waitBar = (page) => page.waitForFunction(() => { const y = document.getElementById('iw-why'); return !!y && y.innerText.length > 5; }, null, { timeout: 30000 }).catch(() => {});

/* ── 173a healthy start: no bar, no Reason ── */
await guard('173a', async () => {
  const dir = mk('a'); const o = await piecesDevice(dir, srv.base); await shut(o);
  const o2 = await open(dir, srv.base); await sleep(1500);
  const s = await o2.page.evaluate(() => ({ bar: !!document.getElementById('idb-warn'), why: !!document.getElementById('iw-why'), w: _idbWhy, diag: _syncDiagnosticsHTML().includes('no problem') }));
  check(!s.bar && !s.why && s.w === null, '173a a healthy start shows no bar and no Reason', JSON.stringify(s));
  check(s.diag, '173a the Diagnostics row "Device copy read" says no problem', '');
  await shut(o2);
});

const CASES = [
  ['delete', 'piece-missing', /piece \d+ of \d+ is missing/],
  ['short', 'piece-short', /piece \d+ of \d+ is shorter than it should be/],
  ['json', 'piece-json', /piece \d+ of \d+ could not be understood/],
  ['count', 'piece-count', /piece \d+ of \d+ holds the wrong number of notes/],
  ['shape', 'manifest-shape', /index is damaged/],
];
for (const [kind, step, re] of CASES) await guard('173-' + kind, async () => {
  const dir = mk('c-' + kind); let o = await piecesDevice(dir, srv.base); await shut(o);
  let rr = await open(dir, srv.base, { app: false }); const d = await damage(rr.page, kind); const before = await hashAll(rr.page); await shut(rr);
  o = await open(dir, srv.base, { joined: false }); await waitBar(o.page);
  const s = await barInfo(o.page);
  check(s.fail && !s.ready && s.bar && s.whyObj && s.whyObj.step === step, `173(${kind}) why.step is ${step}`, JSON.stringify(s.whyObj));
  if (step.startsWith('piece')) check(s.whyObj.i === d.i && s.whyObj.of === d.of, `173(${kind}) names piece ${d.i} of ${d.of}`, JSON.stringify(s.whyObj));
  if (step === 'piece-short') check(s.whyObj.got === s.whyObj.want - 7, '173(short) got vs want characters', JSON.stringify(s.whyObj));
  check(re.test(s.why || ''), `173(${kind}) the bar's Reason line is in plain words`, s.why);
  check(/Attempt \d+/.test(s.why || '') && /\[/.test(s.why || ''), `173(${kind}) the Reason line carries the attempt number and the technical code`, s.why);
  if (kind === 'delete') {
    const t = await o.page.evaluate(async () => { document.querySelector('#idb-warn .iw-copy').click(); await new Promise((r) => setTimeout(r, 800)); return window._idbCopiedText || ''; });
    for (const f of ['version:', 'browser:', 'reason:', 'attempts:', 'manifest: gen', 'seq', 'pieces', 'chars', 'notebook-seq:', 'storage: used', 'storage persisted:', 'notebook in memory:', 'cloud read caught up:']) check(t.includes(f), `173 Copy details holds "${f}"`, t.slice(0, 300));
    check(!/SECRET-TITLE|SECRET-BODY|apiKey|firebaseConfig/i.test(t), '173 Copy details holds no note text, title, key or setup', '');
    const diag = await o.page.evaluate(() => _syncDiagnosticsHTML());
    check(/Device copy read/.test(diag) && /missing/.test(diag) && /dc-copy-btn/.test(diag), '173 the Diagnostics row and its Copy button', '');
    for (const [w, h] of [[360, 740], [390, 844], [820, 1180], [1440, 900]]) {
      await o.page.setViewportSize({ width: w, height: h }); await sleep(300);
      const L = await o.page.evaluate(() => { const e = document.getElementById('idb-warn'), r = e.getBoundingClientRect(); return { l: r.left, r: r.right, sw: e.scrollWidth, cw: e.clientWidth, dw: document.documentElement.scrollWidth, iw: innerWidth, btn: Math.min(...[...e.querySelectorAll('button')].filter((b) => getComputedStyle(b).display !== 'none').map((b) => b.getBoundingClientRect().height)), pos: getComputedStyle(e).position, bottom: getComputedStyle(e).bottom }; });
      check(L.l >= 0 && L.r <= L.iw + 1 && L.sw <= L.cw + 1 && L.dw <= L.iw + 1, `173 layout ${w}: the bar fits`, JSON.stringify(L));
      if (w < 640) check(L.btn >= 44, `173 layout ${w}: buttons are at least 44 px`, JSON.stringify(L));
    }
  }
  await o.page.evaluate(() => { DB.theme.j201 = 1; _save(); persist(); }); await sleep(1200);
  const after = await hashAll(o.page);
  check(JSON.stringify(before) === JSON.stringify(after), `173(${kind}) the device copy is byte for byte unchanged after failed reads and a save attempt`, JSON.stringify(Object.keys(after).filter((k) => before[k] !== after[k])));
  check(o.errors.filter((e) => !/Local save|idb|IndexedDB/i.test(e)).length === 0, `173(${kind}) no page errors`, o.errors.slice(0, 2).join(' · '));
  await shut(o);
});

/* a failing request (DataError on a piece) and a refused open */
await guard('173-read', async () => {
  const dir = mk('r'); let o = await piecesDevice(dir, srv.base); await shut(o);
  o = await open(dir, srv.base, { joined: false, init: `(() => { const g = IDBObjectStore.prototype.get; IDBObjectStore.prototype.get = function (k) { if (typeof k === 'string' && k.startsWith('nbp:')) return g.call(this, {}); return g.apply(this, arguments); }; })()` });
  await waitBar(o.page); const s = await barInfo(o.page);
  check(s.whyObj && s.whyObj.step === 'piece-read' && s.whyObj.i >= 0 && s.whyObj.name === 'DataError', '173(read) a failing request is piece-read with the error name', JSON.stringify(s.whyObj));
  check(/could not read piece \d+ of \d+/.test(s.why || ''), '173(read) plain words', s.why);
  await shut(o);
});
await guard('173-open', async () => {
  const dir = mk('o'); let o = await piecesDevice(dir, srv.base); await shut(o);
  o = await open(dir, srv.base, { joined: false, init: `(() => { const op = IDBFactory.prototype.open; IDBFactory.prototype.open = function (n) { if (n === 'siyagah-local-v1') throw new DOMException('refused for the test', 'UnknownError'); return op.apply(this, arguments); }; })()` });
  await waitBar(o.page); const s = await barInfo(o.page);
  check(s.whyObj && s.whyObj.step === 'open' && s.whyObj.name === 'UnknownError', '173(open) a refused open is step open with the error name', JSON.stringify(s.whyObj));
  check(/refused to open the saved copy \(UnknownError\)/.test(s.why || ''), '173(open) plain words', s.why);
  await shut(o);
});

check(errsAll.length === 0, '173 no stray errors', errsAll.slice(0, 3).join(' · '));
await browser.close(); srv.close && srv.close();
for (const d of dirs) { killProfile(d); try { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} }
const fails = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - fails}/${results.length} passed${fails ? ', ' + fails + ' FAILED' : ''}`);
process.exit(fails ? 1 : 0);
