#!/usr/bin/env node
/* tools/device-copy-repair-j204.mjs — v06.17, J204 (block 175): ONE device-copy writer at a time, a sweep that deletes only what is provably older
   than the committed manifest, a read-back self-check, and the rebuild of a DAMAGED device copy from the cloud.
   (a) the two-writer race: two pages of ONE browser context write the copy in pieces; writer B is held between its pieces and its manifest
       (the page's _pcTx is wrapped: the transaction that puts 'notebook-pieces' waits for a gate) while writer A writes, commits and sweeps.
       On the build without J204 (--base=origin/main) the copy is left damaged (a piece gone); with it, never — with the locks and, with
       window.__noLocks, by the sweep rule + read-back alone.
   (b) a damaged copy is named, rebuilt from the cloud stand-in, the bar clears, a reload reads the same counts; (c) journal salvage;
   (d) never from a partial notebook; (e) no repair for open / blocked / piece-read; (f) old pieces stay until the new manifest has committed;
   (g) the bar fits at 360 / 390 / 820 / 1440.        node tools/device-copy-repair-j204.mjs [--base=origin/main]  */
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
const BASE = arg('base', '');   /* --base=origin/main: serve THAT index.html (the build without J204) and only reproduce the race */
let srv = await serveAt(BASE ? buildDir(BASE) : ROOTDIR);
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


/* ── (a) the two-writer race ─────────────────────────────────────────────────────────────────────────────────────────── */
/* page B: the transaction that puts the manifest waits for window.__rel() — "held between its pieces and its manifest" (probe the callback with a stand-in store) */
const HOLDB = `(() => { const O = window._pcTx; window.__atHold = false; window.__hold = new Promise((r) => { window.__rel = r; });
  window._pcTx = function (db, fn) { let man = false; try { fn({ put: (v, k) => { if (k === 'notebook-pieces') man = true; }, get: () => ({}), delete() {}, openKeyCursor: () => ({}) }); } catch (e) {}
    if (man && window.__hold) { window.__atHold = true; const h = window.__hold; window.__hold = null; return h.then(() => O(db, fn)); } return O(db, fn); }; })()`;
/* does the copy hold every piece its manifest names? and does a real read work? */
const HEALTH = `(async () => { const o = (n) => new Promise((res, rej) => { const r = indexedDB.open(n); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const db = await o('siyagah-local-v1'); const get = (k) => new Promise((res) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); });
  const keys = await new Promise((res) => { const q = db.transaction('kv').objectStore('kv').getAllKeys(); q.onsuccess = () => res(q.result.map(String)); });
  const m = await get('notebook-pieces'); const missing = m ? m.keys.filter((k) => !keys.includes(k)) : null; db.close();
  return { man: !!m, gen: m && m.gen, n: m && m.keys.length, missing, pieceKeys: keys.filter((k) => k.startsWith('nbp:')).length }; })()`;
const health = (page) => page.evaluate(HEALTH);
async function race(label, { noLocks, bFirst }) {
  const dir = mk('race'); const init = noLocks ? 'window.__noLocks = true;' : '';
  const o = await open(dir, srv.base, { init: init + ' window.__pcMax = 2e5; window.__pcChunk = 1e5;' });
  await seed(o.page, { n: 1700 }); await idle(o.page); await checkpoint(o.page);
  const want = await o.page.evaluate(() => DB.articles.length);
  const b = await o.ctx.newPage(); b.on('pageerror', () => {}); b.setDefaultTimeout(0);
  await b.goto(srv.base + '/', { waitUntil: 'domcontentloaded' });
  await b.waitForFunction(() => window.__appBooted === true && !!document.getElementById('tree'), null, { timeout: 600000 });
  await b.waitForTimeout(500);
  const base = Date.now() + 5e4;   /* seq numbers (= generations) both ahead of the copy's own */
  const seqB = bFirst ? base : base + 1e6, seqA = bFirst ? base + 1e6 : base;
  await b.evaluate(HOLDB);
  const pb = b.evaluate((s) => { window.__bDone = _idbPutDB(s).then(() => 'ok', (e) => 'err ' + e); return true; }, seqB);
  await pb; await b.waitForFunction(() => window.__atHold === true, null, { timeout: 60000 });   /* B has written every piece and waits at its manifest */
  const pa = o.page.evaluate((s) => _idbPutDB(s).then(() => 'ok', (e) => 'err ' + e), seqA);   /* A: pieces, manifest, sweep (queued behind B's lock when there is one) */
  const aFirst = await Promise.race([pa, sleep(4000).then(() => 'waiting')]);
  await b.evaluate(() => window.__rel()); const bRes = await b.evaluate(() => window.__bDone); const aRes = await pa;
  await sleep(500);
  const h = await health(o.page);
  const rd = await o.page.evaluate(() => _idbReadFull().then((r) => ({ ok: r.ok, n: r.ok && r.v ? r.v.articles.length : -1, why: r.why || null })));
  return { label, h, rd, want, aRes, bRes, aFirst, ctx: o, b };
}
const RACES = [['B older, locks on', {}, true], ['B newer, locks on', {}, false], ['B older, no locks', { noLocks: true }, true], ['B newer, no locks', { noLocks: true }, false]];
for (const [label, opt, bFirst] of RACES) await guard('175a ' + label, async () => {
  const r = await race(label, { ...opt, bFirst });
  const damaged = !!(r.h.missing && r.h.missing.length) || !r.rd.ok;
  console.log(`  RACE ${label}: A=${r.aRes} B=${r.bRes} manifest gen=${r.h.gen} pieces named=${r.h.n} missing=${r.h.missing ? r.h.missing.length : "n/a"} stored pieces=${r.h.pieceKeys} read=${JSON.stringify(r.rd)} → ${damaged ? 'DAMAGED' : 'intact'}`);
  if (BASE) { check(damaged, `175a [${BASE}] ${label}: the damaged copy is reproduced (a piece the manifest names is gone)`, JSON.stringify({ ...r.h, missing: r.h.missing && r.h.missing.length })); }
  else {
    check(!damaged && r.h.man && r.rd.ok && r.rd.n === r.want, `175a ${label}: the copy is whole afterwards (every named piece present, a real read works, ${r.want} notes)`, JSON.stringify({ h: r.h, rd: r.rd }));
    if (!opt.noLocks) check(r.aFirst === 'waiting', `175a ${label}: writer A waits for writer B's lock while B is held`, String(r.aFirst));
  }
  await shut(r.ctx);
});
if (BASE) { await browser.close(); srv.close && srv.close(); for (const d of dirs) { killProfile(d); try { rmSync(d, { recursive: true, force: true }); } catch {} } process.exit(0); }

/* ── cloud-synced devices (the stand-in Firestore of s1-fake.mjs): (b)–(g) ───────────────────────────────────────────── */
import { makeCloud, addDevice, on, reopen, quiet, waitSeeded } from './s1-fake.mjs';
const SMALL = 'window.__pcMax = 3e4; window.__pcChunk = 2e4;';
/* a signed-in, synced device whose copy is in PIECES. opts.cloud: share a cloud. Returns {cloud,d} with n notes in the cloud and on the device */
async function syncedDevice(n, opts = {}) {
  const cloud = opts.cloud || makeCloud();
  const seedDB = { folders: [{ id: 'f1', name: '(001) A', parentId: null, order: 1, sectionId: 'sec-1', updatedAt: new Date().toISOString() }], articles: [], sections: [{ id: 'sec-1', name: 'One', order: 0, updatedAt: new Date().toISOString() }], trash: [], theme: {} };
  const d = await addDevice(browser, srv.base, cloud, opts.name || 'D', { width: opts.w || 1440, height: opts.h || 900 }, !!opts.touch, seedDB, { recsOnly: true, builtinOff: true, init: SMALL + (opts.init || '') });
  d.dir = null;
  await d.page.evaluate((n) => { const now = new Date().toISOString(), s = 'The quick brown fox jumps over the lazy dog. ';
    for (let i = 0; i < n; i++) DB.articles.push({ id: 'c' + i, title: 'Note ' + i, content: '<p>' + s.repeat(4) + i + '</p>', folderIds: ['f1'], tags: [], createdAt: now, updatedAt: now, kind: 'general' });
    persist(); flushPendingPush(); }, n);
  await waitSeeded(cloud, d); await quiet(cloud, d);
  await d.page.waitForFunction(() => window._pcStat && window._pcStat.mode === 'pieces', null, { timeout: 60000 }).catch(() => {});
  await d.page.evaluate(async () => { await _ljChain.catch(() => {}); _ljCheckpoint && _ljCheckpoint(); await new Promise((r) => setTimeout(r, 300)); while (_ljCkptBusy) await new Promise((r) => setTimeout(r, 100)); });
  return { cloud, d };
}
const waitFix = (page, ms = 60000) => page.waitForFunction(() => !document.getElementById('idb-warn') && !_idbBootFail, null, { timeout: ms }).then(() => true, () => false);
const counts = (page) => page.evaluate(() => ({ a: DB.articles.length, f: DB.folders.length }));
const KINDS = ['delete', 'short', 'json', 'count', 'shape'];
const STEP = { delete: 'piece-missing', short: 'piece-short', json: 'piece-json', count: 'piece-count', shape: 'manifest-shape' };
/* (b) each kind of damage: named, rebuilt from the cloud, bar clears, a reload reads the same counts */
for (const kind of KINDS) await guard('175b ' + kind, async () => {
  const { cloud, d } = await syncedDevice(400);
  const before = await counts(d.page);
  const h0 = await health(d.page); check(h0.man, `175b ${kind}: the device copy is in pieces before the damage`, JSON.stringify(h0));
  const dm = await damage(d.page, kind);
  /* a kill-free "restart": the page is reloaded and the damaged copy is read at start */
  await reopen(d);
  const named = await d.page.waitForFunction(() => typeof _idbWhy !== 'undefined' && _idbWhy && _idbWhy.step, null, { timeout: 30000 }).then((h) => h.jsonValue(), () => null);
  const fixed = await waitFix(d.page);
  const c1 = await counts(d.page), h1 = await health(d.page);
  const rd = await d.page.evaluate(() => _idbReadFull().then((r) => ({ ok: r.ok, n: r.ok && r.v ? r.v.articles.length : -1 })));
  console.log(`  REPAIR ${kind}: named=${named} fixed=${fixed} counts=${JSON.stringify(c1)} (before ${JSON.stringify(before)}) read=${JSON.stringify(rd)}`);
  check(named === STEP[kind] || fixed, `175b ${kind}: the damage is named (${STEP[kind]}) — or already healed before it could be seen`, String(named));
  check(fixed, `175b ${kind}: the bar clears after the rebuild from the cloud`, JSON.stringify(await barInfo(d.page)));
  check(c1.a === before.a && c1.f === before.f, `175b ${kind}: notes and folders are the same (${before.a}/${before.f})`, JSON.stringify(c1));
  check(!(h1.missing && h1.missing.length) && rd.ok && rd.n === before.a, `175b ${kind}: the new copy is whole and reads back (${before.a} notes)`, JSON.stringify({ h1, rd }));
  await reopen(d);
  const waited = await d.page.waitForFunction((n) => DB.articles.length >= n && !document.getElementById('idb-warn'), before.a, { timeout: 60000 }).then(() => true, () => false);
  const c2 = await counts(d.page);
  check(waited && c2.a === before.a && c2.f === before.f, `175b ${kind}: a reload reads the same counts and shows no bar`, JSON.stringify(c2));
  check(!d.errors.length, `175b ${kind}: no page error`, d.errors.slice(0, 2).join(' | '));
  await d.ctx.close().catch(() => {});
});
const fails0 = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - fails0}/${results.length} passed${fails0 ? ', ' + fails0 + ' FAILED' : ''}`);
await browser.close(); srv.close && srv.close();
process.exit(fails0 ? 1 : 0);
