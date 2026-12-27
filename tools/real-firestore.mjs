#!/usr/bin/env node
/* tools/real-firestore.mjs — v07.00, J208 (block 187): the app with the REAL Firebase library (9.23.0, the version index.html loads) against Google's own Firestore emulator.
   Why: every other sync check uses the stand-in cloud of s1-fake.mjs. That one offered a count() the real library does not have, so the pack keeper passed 36 checks and could
   never have worked on a real device. 187a holds the stand-in to the real library's surface; 187b–187f run the real thing.
   Needs Java, the npm package firebase@9.23.0 and the emulator jar; they are fetched once into SIY_EMU_DIR (default ~/.cache/siyagah-emu). Where they cannot be had,
   it prints "NOT RUN" with the reason and exits 0 (block 187 shows that line).
   node tools/real-firestore.mjs [--notes=600] */
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, createWriteStream, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { playwright, serve, seedDB } from './harness.mjs';
import { check, results, sleep, FAKE_SDK } from './s1-fake.mjs';
const VER = '9.23.0', JAR = 'cloud-firestore-emulator-v1.19.8.jar', DIR = process.env.SIY_EMU_DIR || join(homedir(), '.cache/siyagah-emu');
const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : d; };
const N = +arg('notes', 600), NBID = 'nb-real';
const notRun = (why) => { console.log('NOT RUN: ' + why); process.exit(0); };
try {
  mkdirSync(DIR, { recursive: true });
  if (!existsSync(join(DIR, 'package/firebase-firestore-compat.js'))) {
    execFileSync('npm', ['pack', 'firebase@' + VER, '--silent'], { cwd: DIR, stdio: 'pipe', timeout: 120000 });
    execFileSync('tar', ['xzf', `firebase-${VER}.tgz`, 'package/firebase-app-compat.js', 'package/firebase-firestore-compat.js'], { cwd: DIR, stdio: 'pipe' });
  }
  if (!existsSync(join(DIR, JAR))) { execFileSync('curl', ['-sfL', '--max-time', '180', '-o', JAR + '.part', 'https://storage.googleapis.com/firebase-preview-drop/emulator/' + JAR], { cwd: DIR, stdio: 'pipe' }); renameSync(join(DIR, JAR + '.part'), join(DIR, JAR)); }
  execFileSync('java', ['-version'], { stdio: 'pipe' });
} catch (e) { notRun(String((e && e.message) || e).split('\n')[0].slice(0, 200)); }
const lib = (f) => readFileSync(join(DIR, 'package', f), 'utf8');
if (!readFileSync(new URL('../index.html', import.meta.url), 'utf8').includes(`firebasejs/${VER}/firebase-firestore-compat.js`)) check(false, `187 the app loads Firebase ${VER} (this check tests that version)`);
const port = await new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const emu = spawn('java', ['-Xmx3g', '-jar', join(DIR, JAR), '--host', '127.0.0.1', '--port', String(port)], { stdio: 'pipe' }); emu.stdout.pipe(createWriteStream(join(DIR, 'emu.log')));
process.on('exit', () => { try { emu.kill('SIGKILL'); } catch {} });
const HOST = `http://127.0.0.1:${port}`;
{ let up = false; for (let i = 0; i < 60 && !up; i++) { up = await fetch(HOST).then((r) => r.ok).catch(() => false); if (!up) await sleep(500); } if (!up) notRun('the emulator did not start'); }
const pw = await playwright(), srv = await serve(), browser = await pw.chromium.launch(), errs = [];
/* the sign-in is a stand-in (the emulator takes the token "owner"); everything Firestore is real */
const PATCH = `;(()=>{ const P=firebase.firestore.Firestore.prototype, o=P.settings; P.settings=function(s){ return o.call(this,Object.assign({},s,{host:'127.0.0.1:${port}',ssl:false})); }; })();`;
const AUTH = `(()=>{ const user={uid:'u-real',email:'owner@example.invalid',getIdToken:async()=>'owner'}; firebase.auth=function(){ return {setPersistence:async()=>{},signOut:async()=>{},currentUser:user,onAuthStateChanged(cb){ setTimeout(()=>cb(user),30); return ()=>{}; }}; }; firebase.auth.Auth={Persistence:{LOCAL:'local'}}; firebase.auth.GoogleAuthProvider=function(){}; })();`;
const on = (d, fn, a) => d.page.evaluate(fn, a);
const waitFor = async (fn, ms, d, a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await on(d, fn, a).catch(() => false)) return true; await sleep(250); } return false; };
async function device(name, vp, init = '') {
  const ctx = await browser.newContext(vp.w < 1000 ? { viewport: { width: vp.w, height: vp.h }, hasTouch: true, isMobile: true } : { viewport: { width: vp.w, height: vp.h } });
  await ctx.route((u) => !/^(127\.0\.0\.1|localhost)$/.test(u.hostname), (r) => { const u = r.request().url(), js = (body) => r.fulfill({ status: 200, contentType: 'text/javascript', body });
    if (/firebase-app-compat\.js/.test(u)) return js(lib('firebase-app-compat.js')); if (/firebase-firestore-compat\.js/.test(u)) return js(lib('firebase-firestore-compat.js') + PATCH); if (/firebase-auth-compat\.js/.test(u)) return js(AUTH); return r.abort(); });
  const seed = seedDB('2026-01-01T00:00:00.000Z'); if (name !== 'A') { seed.articles = []; seed.folders = []; }
  await ctx.addInitScript(([db, cfg, rest]) => { window.__builtinOff = true; window.__fsRest = rest; window.__pkFirstMs = 99999999; try { if (!localStorage.getItem('my-notebook-v1')) localStorage.setItem('my-notebook-v1', JSON.stringify(db)); localStorage.setItem('siyagah-sync-v1', JSON.stringify(cfg)); } catch {} },
    [seed, { firebaseConfig: { apiKey: 'fake', projectId: 'fake', authDomain: 'fake', appId: 'fake' }, notebookId: NBID }, HOST]);
  await ctx.addInitScript('window.__pkOn=true;' + init);
  const page = await ctx.newPage(), d = { name, ctx, page };
  page.on('dialog', (x) => x.accept().catch(() => {})); page.on('pageerror', (e) => errs.push(name + ': ' + e)); page.on('console', (m) => { if (/^(S1|Pack|packs)|Firestore/i.test(m.text()) && m.type() !== 'log' && !/overriding the original host/.test(m.text())) errs.push(name + ' console: ' + m.text().slice(0, 200)); });
  await page.goto(srv.base + '/', { waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.__appBooted === true); return d;
}
const docs = async (coll) => { const out = []; let tok = ''; do { const j = await (await fetch(`${HOST}/v1/projects/fake/databases/(default)/documents/notebooks/${NBID}/${coll}?pageSize=300&mask.fieldPaths=at&mask.fieldPaths=w&mask.fieldPaths=v&mask.fieldPaths=gone${tok ? '&pageToken=' + encodeURIComponent(tok) : ''}`, { headers: { authorization: 'Bearer owner' } })).json(); out.push(...(j.documents || [])); tok = j.nextPageToken || ''; } while (tok); return out; };
const idle = (d) => waitFor(() => _s1RdCaught && !_s1RepUnmerged && !_pullInFlight && !_pushInFlight && !_syncPushTimer && !_s1Busy && !_s1KickTimer, 90000, d);
const view = (d) => on(d, () => JSON.stringify(['articles', 'folders', 'sections'].map((c) => (DB[c] || []).filter((x) => !String(x.id).startsWith('kb-')).map((x) => x.id + '|' + (x.title || x.name || '') + '|' + (x.content || '')).sort())));
try {
  /* 187a — the stand-in offers nothing the real library lacks */
  { const page = await browser.newPage(); const surf = async (code) => { await page.goto('about:blank'); for (const c of code) await page.addScriptTag({ content: c });
      return page.evaluate(() => { const ms = (o) => { const s = new Set(); for (let p = o; p && p !== Object.prototype; p = Object.getPrototypeOf(p)) Object.getOwnPropertyNames(p).forEach((k) => { let f; try { f = o[k]; } catch { return; } if (typeof f === 'function' && k !== 'constructor' && !k.startsWith('_')) s.add(k); }); return [...s]; };
        try { firebase.app(); } catch { firebase.initializeApp({ projectId: 'x', apiKey: 'y' }); } const F = firebase.firestore, db = F(), c = db.collection('a'), T = new F.Timestamp(1, 0);
        return { firestore: ms(db), collection: ms(c), doc: ms(c.doc('b')), 'where >': ms(c.where('at', '>', T)), 'where ==': ms(c.where('st', '==', 'x')), 'orderBy+limit': ms(c.where('at', '>', T).orderBy('at').limit(2)), 'orderBy id': ms(c.orderBy(F.FieldPath.documentId()).limit(2)), batch: ms(db.batch()), FieldValue: ['serverTimestamp', 'increment'].filter((k) => typeof F.FieldValue[k] === 'function'), Blob: ['fromUint8Array'].filter((k) => typeof F.Blob[k] === 'function') }; }); };
    const real = await surf([lib('firebase-app-compat.js'), lib('firebase-firestore-compat.js')]), fake = await surf([FAKE_SDK]); await page.close();
    const extra = []; for (const k of Object.keys(fake)) for (const m of fake[k]) if (!real[k].includes(m)) extra.push(k + '.' + m);
    check(extra.length === 0 && fake.collection.length > 2, '187a the stand-in cloud offers no call that the real library lacks', extra.join(', ')); check(!real.collection.includes('count'), '187a the real library has no count() (if this fails, the library changed: look at _pkCount again)'); }
  /* 187b — a first device writes, over the real library */
  const A = await device('A', { w: 1440, h: 900 });
  await waitFor(() => _s1RdCaught, 60000, A);
  await on(A, (n) => { const t = new Date().toISOString(); for (let i = 0; i < n; i++) DB.articles.push({ id: 'x' + i, title: 'N ' + i, content: '<p>note লেখা ' + i + ' ' + 'abc '.repeat(40) + '</p>', folderIds: ['f1'], tags: [], createdAt: t, updatedAt: t });
    DB.articles.push({ id: 'bigx', title: 'Big', content: '<p>' + 'abcdefghij'.repeat(90000) + '</p>', folderIds: [], tags: [], createdAt: t, updatedAt: t }); persist(); flushPendingPush(); }, N);
  await waitFor(() => window._s1Stat.seeded, 120000, A); await on(A, () => { trashArt('x5'); flushPendingPush(); }); await sleep(1500); await idle(A);
  await sleep(2600); await on(A, () => { const a = DB.articles.find((x) => x.id === 'x8'); a.content += '<p>later</p>'; a.updatedAt = new Date().toISOString(); persist(); flushPendingPush(); }); await sleep(1500); await idle(A);
  const recs = await docs('recs'); check(recs.length > N, `187b device A's notebook is in the cloud through the real library (${recs.length} records)`);
  /* 187c — the count and the keeper */
  const w = await on(A, () => _s1Rep.cursor), c = await on(A, (w) => _pkCount(getSyncConfig().notebookId, w).catch((e) => 'failed: ' + e.message), w);
  const ms = (x) => Date.parse(x.fields.at.timestampValue.slice(0, 19) + 'Z') + +('0.' + (/\.(\d+)Z/.exec(x.fields.at.timestampValue) || [0, '0'])[1]) * 1000;
  check(c === recs.filter((x) => ms(x) <= w).length && c > 0, `187c the count over the web address is the cloud's own (${c})`);
  let ok = false, why = ''; for (let i = 0; i < 12 && !ok; i++) { ok = await on(A, () => _pkKeep({ force: true })); why = await on(A, () => _pkStat.keep); if (!ok) await sleep(1000); }
  const packs = await docs('packs'); check(ok && packs.length === 257 && packs.every((p) => p.fields.v.integerValue === '2'), `187c the keeper wrote the 257 packs with the real library (${packs.length})`, why || '');
  /* 187d — a new phone reads the packs */
  const B = await device('B', { w: 390, h: 844 }); const got = await waitFor((n) => DB.articles.length >= n, 90000, B, N); await idle(B);
  const sb = await on(B, () => JSON.parse(JSON.stringify(_pkStat)));
  check(got && sb.whole && !sb.whole.fail, `187d a new phone read the whole notebook from the packs: ${sb.whole && sb.whole.reads} reads for ${sb.whole && sb.whole.records} records`, JSON.stringify(sb.whole));
  check(sb.rd.recs <= 40, `187d … and only what was newer from the per-note copy (${sb.rd.recs})`);
  check(await view(A) === await view(B), '187d both devices hold the same notes, folders and sections, the big note and the deletion included');
  /* 187e — everyday changes, both ways */
  await on(B, () => { const a = DB.articles.find((x) => x.id === 'x9'); a.title = 'From the phone'; a.updatedAt = new Date().toISOString(); persist(); flushPendingPush(); });
  check(await waitFor(() => (DB.articles.find((x) => x.id === 'x9') || {}).title === 'From the phone', 30000, A), '187e a change on the phone reaches the computer');
  await on(A, () => { trashArt('x10'); flushPendingPush(); });
  check(await waitFor(() => !DB.articles.some((x) => x.id === 'x10'), 30000, B), '187e a deletion on the computer reaches the phone');
  await idle(A); await idle(B); check(await view(A) === await view(B), '187e both hold the same at the end');
  /* 187f — the self-check over the real library: a count of a time range, a read of one, the repair */
  const p0 = await on(B, async () => { const r = await _pkProve(getSyncConfig().notebookId, _s1RdGen, true); return { ...r, ..._pkStat.prove }; }); check(p0.ok, `187f the phone's copy is proved complete (${p0.slices} parts)`, p0.why);
  const r1 = await on(B, async () => { const nb = getSyncConfig().notebookId, m = await _s1MapLoad(nb), out = new Set(); for (let i = 200; i < 220; i++) { const k = 'articles~x' + i; out.add('x' + i); _s1Rep.map.delete(k); delete m.s[k]; } DB.articles = DB.articles.filter((x) => !out.has(x.id)); _seedRecSnap(true); await _idbPut('s1:' + nb, m); window.__pkSettleMs = 300;
    const n0 = DB.articles.length, r = await _pkProve(nb, _s1RdGen, true); return { n0, n1: DB.articles.length, ...r, ..._pkStat.prove }; });
  check(r1.ok && r1.n1 === r1.n0 + 20, `187f 20 lost notes are found and fetched (${r1.n0} → ${r1.n1}, ${r1.read} records read)`, r1.why);
  check(errs.length === 0, '187 no page errors or sync warnings', errs.slice(0, 4).join(' | '));
} catch (e) { check(false, '187 threw: ' + String((e && e.message) || e).split('\n')[0]); console.log(errs.slice(0, 5).join('\n')); }
await browser.close(); await srv.close();
const bad = results.filter((x) => !x.ok).length; console.log(`\n${results.length - bad}/${results.length} passed`); process.exit(bad ? 1 : 0);
