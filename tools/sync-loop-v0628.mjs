#!/usr/bin/env node
/* tools/sync-loop-v0628.mjs — v06.28 (block 182): the whole-notebook copy ("blob") is no longer read on every opening, nor sent whole while a device catches
   up. The owner, 26 Dec 2026: three devices with three different counts, the tablet at Firebase's free daily write limit, the phone "Aw, Snap!" about 10 s
   after opening. Two loops: every opening read the whole blob (the main doc's listener fires before the per-note reader has loaded), and a device whose
   reader had not caught up wrote the WHOLE notebook as a fallback blob on every push, which everyone then read whole.
   node tools/sync-loop-v0628.mjs */
import { playwright, serve, seedDB } from './harness.mjs';
import { makeCloud, addDevice, on, sleep, quiet, waitSeeded, check, results, push, reopen, NB } from './s1-fake.mjs';
const pw = await playwright(); const srv = await serve(); const browser = await pw.chromium.launch();
const N = 1500;
const seed = () => seedDB('2026-01-01T00:00:00.000Z');
const PC = { width: 1440, height: 900 }, PHONE = { width: 412, height: 900 };
const errs = [];
const waitFor = async (fn, ms, d, a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await on(d, fn, a).catch(() => false)) return true; await sleep(300); } return false; };
const fill = (d, n) => on(d, (n) => { const t = new Date().toISOString(), body = '<p>' + 'lorem ipsum dolor sit amet '.repeat(150) + '</p>'; for (let i = 0; i < n; i++) DB.articles.push({ id: 'x' + i, title: 'N ' + i, content: body + i, folderIds: [], tags: [], createdAt: t, updatedAt: t, kind: 'general' }); persist(); }, n);
const edit = (d, id, txt) => on(d, ([id, txt]) => { const a = DB.articles.find((x) => x.id === id); a.content += '<p>' + txt + '</p>'; a.updatedAt = new Date().toISOString(); persist(); }, [id, txt]);
const chunkReads = (cloud, dev) => cloud.reads.filter((r) => r.dev === dev && r.p.includes('/chunks/')).length;
const chunkWrites = (cloud, from = 0) => cloud.log.slice(from).filter((o) => o.t === 'set' && o.p.startsWith(NB + '/chunks/')).length;
const md = (cloud) => cloud.store.get(NB) || {};
const has = (d, id, txt) => on(d, ([id, txt]) => { const a = DB.articles.find((x) => x.id === id); return !!a && (!txt || a.content.includes(txt)); }, [id, txt]);
/* a cloud whose main doc is a FALLBACK blob of the whole notebook (A runs the v06.27 code, so it never clears it) */
async function fallbackCloud(aOpts = {}) {
  const cloud = makeCloud();
  const A = await addDevice(browser, srv.base, cloud, 'A', PC, false, seed(), { builtinOff: true, init: 'window.__s1BlobOld = true;', ...aOpts });
  await fill(A, N); await push(cloud, A); await waitSeeded(cloud, A, 300000); await quiet(cloud, A);
  return { cloud, A };
}
try {
  /* 182a — the cause, then the fix: a marked blob read at every opening */
  {
    const { cloud, A } = await fallbackCloud();
    const m0 = md(cloud);
    check(m0.s1fb && m0.n >= 5, `182a set-up: the cloud's main doc is a fallback blob of ${m0.n} pieces`);
    const O = await addDevice(browser, srv.base, cloud, 'O', PC, false, seed(), { builtinOff: true, init: 'window.__s1BlobOld = true;' });
    await quiet(cloud, O, 120000); const r1 = chunkReads(cloud, 'O');
    await reopen(O); await sleep(3000); await quiet(cloud, O, 120000); const r2 = chunkReads(cloud, 'O') - r1;
    check(r1 >= m0.n && r2 >= m0.n, `182a v06.27 (the cause): a device reads the whole blob when it opens (${r1} pieces) and again on every reopening (${r2})`);
    const B = await addDevice(browser, srv.base, cloud, 'B', PC, false, seed(), { builtinOff: true, init: 'window.__blobNoClear = true;' });
    check(await waitFor((n) => DB.articles.length >= n, 120000, B, N), '182b a new device gets every note');
    await quiet(cloud, B, 120000); const b1 = chunkReads(cloud, 'B');
    check(b1 <= m0.n, `182b it read the fallback blob at most once (${b1} pieces)`);
    const done = await on(B, () => _blobMem().done.slice());
    check(done.includes(m0.g), '182b … and remembers it merged that copy');
    await reopen(B); await sleep(3000); await quiet(cloud, B, 120000);
    const b2 = chunkReads(cloud, 'B') - b1, why = await on(B, () => _blobStat.skipped);
    check(b2 === 0 && /already merged/.test(why), `182b on reopening it reads none of it (${b2} pieces): "${why}"`);
    /* a device that closed half-way through the blob: not tried again */
    /* v06.29: the memory is in the device's database (`s1blob`), so the mark of a crash is put there and the page opened again */
    const C = await addDevice(browser, srv.base, cloud, 'C', PC, false, seed(), { builtinOff: true, init: 'window.__blobNoClear = true;' });
    await sleep(3000); await quiet(cloud, C, 120000);
    await on(C, (g) => _idbPut('s1blob', { nb: 'nb-s1', done: [], tryG: g }), m0.g); const c0 = chunkReads(cloud, 'C'); await reopen(C);
    await sleep(3000); await quiet(cloud, C, 120000);
    const c1 = chunkReads(cloud, 'C') - c0, cwhy = await on(C, () => _blobStat.skipped);
    check(c1 === 0 && /closed while reading/.test(cwhy), `182c a device that closed while reading this copy last time does not try it again (${c1} pieces): "${cwhy}"`);
    check(await waitFor((n) => DB.articles.length >= n, 120000, C, N), '182c … and still gets every note through the per-note copy');
    /* a phone, a big fallback blob: not read whole */
    const P = await addDevice(browser, srv.base, cloud, 'P', PHONE, true, seed(), { builtinOff: true, init: 'window.__blobBigN = 3; window.__blobNoClear = true;' });
    await sleep(3000); await quiet(cloud, P, 120000);
    const p1 = chunkReads(cloud, 'P'), pwhy = await on(P, () => _blobStat.skipped);
    check(p1 === 0 && /too big/.test(pwhy), `182d a phone does not read a big fallback blob whole (${p1} pieces): "${pwhy}"`);
    check(await waitFor((n) => DB.articles.length >= n, 120000, P, N), '182d … and gets every note through the per-note copy');
    check(md(cloud).s1fb, '182e set-up: the main doc is still a fallback blob');
    /* the clear: E (v06.28) reads it once; after its complete per-note copy the main doc is no longer a fallback */
    const E = await addDevice(browser, srv.base, cloud, 'E', PC, false, seed(), { builtinOff: true });
    check(await waitFor(() => _blobStat.cleared > 0, 120000, E), '182e the device that merged it clears the fallback mark after a complete per-note copy');
    const m1 = md(cloud);
    check(!m1.s1fb && m1.g === m0.g && m1.ver === m0.ver && m1.n === m0.n, '182e the main doc keeps its version and pieces; only the fallback mark is gone');
    const D = await addDevice(browser, srv.base, cloud, 'D', PC, false, seed(), { builtinOff: true });
    check(await waitFor((n) => DB.articles.length >= n, 120000, D, N), '182e a new device after the clear gets every note');
    await quiet(cloud, D, 120000); const d1 = chunkReads(cloud, 'D');
    await reopen(D); await sleep(3000); await quiet(cloud, D, 120000); const d2 = chunkReads(cloud, 'D') - d1;
    check(d1 === 0 && d2 === 0, `182e … and reads no piece of the blob, opening (${d1}) or reopening (${d2})`);
    /* everyday sync still works both ways */
    await edit(B, 'x7', 'from B'); await push(cloud, B);
    check(await waitFor(([id, t]) => { const a = DB.articles.find((x) => x.id === id); return !!a && a.content.includes(t); }, 60000, D, ['x7', 'from B']), '182e an edit on one device reaches another');
    errs.push(...[A, O, B, C, P, E, D].flatMap((d) => d.errors));
    for (const d of [A, O, B, C, P, E, D]) await d.ctx.close();
  }
  /* 182i (ABR #382) — "merged here" only once the merge is SAVED on this device; only a copy merged in THIS session clears the cloud's mark */
  {
    const cloud = makeCloud();
    cloud.refuse.push('/recs/');   /* A's per-note copy is refused: its notes are ONLY in its (fallback) blob */
    const A = await addDevice(browser, srv.base, cloud, 'A', PC, false, seed(), { builtinOff: true, init: 'window.__s1BlobOld = true;' });
    await waitFor(() => !!_syncFsDb && !!_s1Denied, 60000, A); await sleep(1000);
    await on(A, () => { const t = new Date().toISOString(); for (let i = 0; i < 5; i++) DB.articles.push({ id: 'bo' + i, title: 'Blob only ' + i, content: '<p>only in the blob ' + i + '</p>', folderIds: [], tags: [], createdAt: t, updatedAt: t, kind: 'general' }); persist(); });
    await on(A, async () => { _lastPushedSig = ''; await _pushWrite(getSyncConfig(), { manual: false }); }); await quiet(cloud, A);
    const m0 = md(cloud), inRecs = [...cloud.store.keys()].some((k) => k.includes('/recs/articles~bo'));
    check(m0.s1fb && !inRecs, `182i set-up: 5 notes are only in a fallback blob (${m0.n} pieces), not in recs`);
    cloud.refuse.length = 0;
    const bo = (d) => on(d, () => DB.articles.filter((a) => /^bo\d$/.test(a.id)).length);
    /* a device whose save fails after the merge does not mark the copy merged, and reads it again next time */
    const N = await addDevice(browser, srv.base, cloud, 'N', PC, false, seed(), { builtinOff: true, init: 'window.__blobNoClear = true;' });
    check(await waitFor(() => DB.articles.filter((a) => /^bo\d$/.test(a.id)).length === 5, 120000, N), '182i a new device gets the 5 notes from the blob');
    check(await waitFor((g) => _blobMem().done.includes(g), 30000, N, m0.g), '182i … and marks the copy merged once its notebook is saved');
    await on(N, async () => { await _blobMemPut({ nb: 'nb-s1', done: [], tryG: '' }); _idbPutDB = () => Promise.reject(new Error('save failed (test)')); _ljSave = () => Promise.reject(new Error('save failed (test)')); _lastAppliedVer = 0; _pullRemote(_syncDocRef, _syncLastMd); });
    await sleep(4000); await quiet(cloud, N, 60000);
    check(!(await on(N, (g) => _blobMem().done.includes(g), m0.g)), '182i when the save after the merge fails, the copy is NOT marked merged');
    const n1 = chunkReads(cloud, 'N');
    await reopen(N); await sleep(3000); await quiet(cloud, N, 120000);
    check(chunkReads(cloud, 'N') - n1 >= m0.n && (await bo(N)) === 5, `182i … so the next opening reads it again (${chunkReads(cloud, 'N') - n1} pieces) and the 5 notes are there`);
    /* a copy marked merged in an EARLIER session never clears the cloud's mark */
    const M = await addDevice(browser, srv.base, cloud, 'M', PC, false, seed(), { builtinOff: true, init: 'window.__blobNoClear = true;' });
    check(await waitFor((g) => _blobMem().done.includes(g), 60000, M, m0.g), '182i set-up: M merged the copy in its first session');
    await quiet(cloud, M, 120000); await reopen(M); await on(M, () => { window.__blobNoClear = false; });
    await sleep(3000); await quiet(cloud, M, 120000);
    await on(M, () => { _s1Dirty.full = true; pushToCloud(); }); await sleep(3000); await quiet(cloud, M, 120000);
    check(md(cloud).s1fb && (await on(M, () => _blobStat.cleared)) === 0, '182i a device whose copy was marked merged in an earlier session does not clear the cloud\'s fallback mark');
    errs.push(...[A, N, M].flatMap((d) => d.errors).filter((e) => !/save failed \(test\)|permission/i.test(e)));
    for (const d of [A, N, M]) await d.ctx.close();
  }
  /* 182f — a big notebook whose reader has not caught up does not send itself whole; the edit goes out through recs once it has */
  {
    const cloud = makeCloud();
    const T = await addDevice(browser, srv.base, cloud, 'T', PC, false, seed(), { builtinOff: true, init: 'window.__blobHoldRecs = 50;' });
    const Q = await addDevice(browser, srv.base, cloud, 'Q', PC, false, seed(), { builtinOff: true });
    await fill(T, 200); await push(cloud, T); await waitSeeded(cloud, T, 300000); await quiet(cloud, T);
    check(await waitFor(() => DB.articles.length >= 200, 120000, Q), '182f set-up: both devices hold the notebook');
    await quiet(cloud, Q);
    T.holdQ = true; await reopen(T); await on(T, () => { _S1_GATE_MAX_MS = 1500; });
    await sleep(1500);
    const w0 = cloud.log.length;
    await edit(T, 'x3', 'held edit'); await on(T, () => { persist(); flushPendingPush(); }); await sleep(6000);
    const held = await on(T, () => ({ held: _blobStat.held, gate: _s1WriteGate() }));
    check(!held.gate && held.held > 0 && chunkWrites(cloud, w0) === 0, `182f while its reader has not caught up, the device sends no whole copy (${chunkWrites(cloud, w0)} pieces written; held ${held.held} times)`);
    check(await has(T, 'x3', 'held edit'), '182f … and the edit stays on the device');
    T.holdQ = false; cloud.reconnect(T);
    check(await waitFor(([id, t]) => { const a = DB.articles.find((x) => x.id === id); return !!a && a.content.includes(t); }, 90000, Q, ['x3', 'held edit']), '182f once it has caught up, the edit reaches the other device through recs');
    check(chunkWrites(cloud, w0) === 0, `182f … still without a whole copy (${chunkWrites(cloud, w0)} pieces)`);
    /* a small notebook keeps v06.27's fallback */
    const S = makeCloud();
    const S1 = await addDevice(browser, srv.base, S, 'S1', PC, false, seed(), { builtinOff: true });
    await push(S, S1); await waitSeeded(S, S1, 120000); await quiet(S, S1);
    S1.holdQ = true; await reopen(S1); await on(S1, () => { _S1_GATE_MAX_MS = 1500; }); await sleep(1500);
    const s0 = S.log.length; await edit(S1, 'a1', 'small held'); await on(S1, () => { persist(); flushPendingPush(); }); await sleep(6000);
    check(chunkWrites(S, s0) > 0, '182f a small notebook still sends the whole copy after the wait, as before');
    errs.push(...[T, Q, S1].flatMap((d) => d.errors));
    for (const d of [T, Q, S1]) await d.ctx.close();
  }
  /* 182g — a paged read of a device that holds its notes keeps only what is new: each page's records that equal this device's are held "the same" at once */
  {
    const cloud = makeCloud();
    const A = await addDevice(browser, srv.base, cloud, 'A', PC, false, seed(), { builtinOff: true });
    await fill(A, 600); await push(cloud, A); await waitSeeded(cloud, A, 300000); await quiet(cloud, A);
    const B = await addDevice(browser, srv.base, cloud, 'B', PC, false, seed(), { builtinOff: true, init: 'window.__s1Page = 50;' });
    check(await waitFor(() => DB.articles.length >= 600, 120000, B), '182g set-up: the device holds the notebook');
    await quiet(cloud, B);
    await on(B, async () => { _s1ReadStop(); _s1Rep = null; const db = await _s1RdDbP; try { db && db.close(); } catch (e) {} _s1RdDbP = null; await new Promise((res) => { const rq = indexedDB.deleteDatabase('siyagah-s1-v1'); rq.onsuccess = rq.onerror = rq.onblocked = () => res(); }); });
    cloud.pageDelay = 250;
    await on(B, () => { _s1ReadStart(getSyncConfig()); });
    let mid = null;
    for (let i = 0; i < 80; i++) { await sleep(250); const s = await on(B, () => { const pg = _s1Stat.rd && _s1Stat.rd.paging; let lz = 0, txt = 0; if (_s1Rep) _s1Rep.map.forEach((e, k) => { if (k === '_head~0') return; if (e.lz) lz++; else if (typeof e.rec === 'string') txt++; }); return { active: !!(pg && pg.active), done: pg ? pg.done : 0, lz, txt }; }); if (s.active && s.done >= 300) { mid = s; break; } }
    check(!!mid && mid.lz >= 250 && mid.txt <= 60, `182g half-way through the read, the records equal to this device's hold no second copy of their text (held ${mid && mid.lz}, with text ${mid && mid.txt})`);
    cloud.pageDelay = 0;
    check(await waitFor(() => { const pg = _s1Stat.rd && _s1Stat.rd.paging; return !!(pg && pg.complete) && _s1RdCaught; }, 120000, B), '182g the read ends and the reader is caught up');
    await edit(A, 'x9', 'after the re-read'); await push(cloud, A);
    check(await has(B, 'x9') && await waitFor(([id, t]) => { const a = DB.articles.find((x) => x.id === id); return !!a && a.content.includes(t); }, 60000, B, ['x9', 'after the re-read']), '182g … and still receives');
    check(await on(B, () => DB.articles.length) >= 600, '182g no note was lost');
    errs.push(...[A, B].flatMap((d) => d.errors));
    /* 182h — the 🩺 row, and the screens */
    for (const [w, h] of [[390, 844], [820, 1180], [1440, 900]]) { await B.page.setViewportSize({ width: w, height: h }); await sleep(300); await on(B, () => { openSyncModal(); closeSyncModal(); }); }
    const row = await on(B, () => _syncDiagnosticsHTML());
    check(/Whole-notebook copy/.test(row), '182h 🩺 Diagnostics has the "Whole-notebook copy" row');
    errs.push(...B.errors);
  }
  /* 182j (v06.29) — localStorage full: the memory still works (v06.28 kept it only there, so every opening read the whole blob and the mark was never cleared) */
  {
    const { cloud, A } = await fallbackCloud(); const m0 = md(cloud);
    const J = await addDevice(browser, srv.base, cloud, 'J', PC, false, seed(), { builtinOff: true, init: "window.__blobNoClear = true; { const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('siyagah-blob')) throw new DOMException('full', 'QuotaExceededError'); return o.call(this, k, v); }; }" });
    await waitFor((n) => DB.articles.length >= n, 120000, J, N); await quiet(cloud, J, 120000);
    const j1 = chunkReads(cloud, 'J'); await reopen(J); await sleep(3000); await quiet(cloud, J, 120000);
    check(j1 >= m0.n && chunkReads(cloud, 'J') === j1, `182j with localStorage full, a copy read once (${j1} pieces) is not read again on reopening (${chunkReads(cloud, 'J') - j1})`);
    const K = await addDevice(browser, srv.base, cloud, 'K', PC, false, seed(), { builtinOff: true, init: "{ const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (String(k).startsWith('siyagah-blob')) throw new DOMException('full', 'QuotaExceededError'); return o.call(this, k, v); }; }" });
    await waitFor((n) => DB.articles.length >= n, 120000, K, N); await on(K, () => { _s1Dirty.full = true; pushToCloud(); }); await sleep(3000); await quiet(cloud, K, 120000);
    check(md(cloud).s1fb === 0 && (await on(K, () => _blobStat.cleared)) === 1, '182j … and the fallback mark is cleared from the cloud');
    errs.push(...[A, J, K].flatMap((d) => d.errors)); for (const d of [A, J, K]) await d.ctx.close();
  }
} catch (e) { check(false, 'threw: ' + String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
check(errs.length === 0, '182h no page errors', [...new Set(errs)].slice(0, 3).join(' · '));
await browser.close(); srv.close && srv.close();
const fails = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - fails}/${results.length} passed${fails ? ', ' + fails + ' FAILED' : ''}`);
process.exit(fails ? 1 : 0);
