#!/usr/bin/env node
/* tools/sync-selfcheck-j208.mjs — v07.00, J208 (block 186): the packs are ON as shipped, and every device checks itself against the cloud (_pkProve): slices by server time, counted on
   the server; what is missing or old here is read again; what the cloud never kept is sent again (_pkBelief). node tools/sync-selfcheck-j208.mjs */
import { playwright, serve, seedDB } from './harness.mjs';
import { makeCloud, addDevice, on, sleep, quiet, waitSeeded, check, results, push, reopen, NB } from './s1-fake.mjs';
const pw = await playwright(), srv = await serve(), browser = await pw.chromium.launch(), errs = [], only = (process.argv.find((x) => x.startsWith('--only=')) || '').slice(7), want = (t) => !only || only.split(',').includes(t);
const waitFor = async (fn, ms, d, a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await on(d, fn, a).catch(() => false)) return true; await sleep(200); } return false; };
const VP = { A: [1440, 900], P: [390, 844], T: [820, 1180] };
const mk = async (cloud, name, o = {}) => { const [w, h] = VP[name[0]] || VP.A, s = seedDB('2026-01-01T00:00:00.000Z'); if (o.empty) { s.articles = []; s.folders = []; } return addDevice(browser, srv.base, cloud, name, { width: w, height: h }, w < 1000, s, { builtinOff: true, init: 'window.__pkSettleMs=600;' + (o.init || '') }); };
/* notes written in several pushes, so their server times differ */
const fill = async (cloud, d, n, parts = 8) => { for (let p = 0; p < parts; p++) { await on(d, ([a, b]) => { const t = new Date().toISOString(); for (let i = a; i < b; i++) DB.articles.push({ id: 'x' + i, title: 'N ' + i, content: '<p>note ' + i + ' ' + Math.random().toString(36).repeat(3) + '</p>', folderIds: [], tags: [], createdAt: t, updatedAt: t }); }, [Math.floor(n * p / parts), Math.floor(n * (p + 1) / parts)]); await push(cloud, d); } await waitSeeded(cloud, d, 60000); await past(cloud, d); };
const past = async (cloud, d) => { await sleep(2300); await on(d, () => { const a = DB.articles[0]; a.content += ' .'; a.updatedAt = new Date().toISOString(); }); await push(cloud, d); };   /* the cursor stays 2 s behind the newest record */
const caught = (d) => waitFor(() => _s1RdCaught && !_s1RepUnmerged && !_pullInFlight && !_pushInFlight && !_s1Busy, 60000, d);
const prove = (d, fix) => on(d, async (fix) => { const r = await _pkProve(getSyncConfig().notebookId, _s1RdGen, fix); return { ...r, ...JSON.parse(JSON.stringify(_pkStat.prove)) }; }, fix);
/* the device's cloud copy loses records behind its cursor (map, disk and notebook), or keeps an old version — as the owner's devices did */
const lose = (d, ids, stale) => on(d, async ([ids, stale]) => { const nb = getSyncConfig().notebookId, db = await _s1RdDb(), m = await _s1MapLoad(nb), puts = [], dels = [];
  /* the sig map loses them too: a record this device received and no longer holds would mean the owner deleted it */
  for (const id of ids) { const k = 'articles~' + id; if (stale) { const a = DB.articles.find((x) => x.id === id); a.title = 'OLD'; a.updatedAt = '2026-01-02T00:00:00.000Z'; } else { _s1Rep.map.delete(k); dels.push(k); delete m.s[k]; } }
  if (stale) { const sn = _s1Snap(DB); for (const id of ids) { const k = 'articles~' + id, r = sn.get(k), e = { ..._s1Rep.map.get(k), at: stale, sig: r.sig, eq: undefined, lz: undefined, rec: r.json }; _s1Rep.map.set(k, e); puts.push([k, { ...e }]); m.s[k] = r.sig; } }
  else { const out = new Set(ids); DB.articles = DB.articles.filter((x) => !out.has(x.id)); }
  _seedRecSnap(true); const tx = db.transaction('recs', 'readwrite'), st = tx.objectStore('recs'); dels.forEach((k) => st.delete(nb + '|' + k)); puts.forEach(([k, e]) => st.put(e, nb + '|' + k)); await new Promise((r) => { tx.oncomplete = r; }); await _idbPut('s1:' + nb, m); }, [ids, stale]);
const rows = (cloud, dev) => (cloud.pageLog || []).filter((x) => x.dev === dev).reduce((a, x) => a + x.n, 0);
try {
  if (want('a')) {   /* 186a — a device that lost records, on all three sizes; the repair reads little */
    const cloud = makeCloud(), A = await mk(cloud, 'A'); await on(A, () => { window.__pkOn = false; }); await fill(cloud, A, 1600);
    for (const nm of ['P', 'T', 'A2']) {
      const d = await mk(cloud, nm, { empty: true }); await waitFor(() => DB.articles.length >= 1600, 60000, d); await caught(d);
      const p0 = await prove(d, false); check(p0.ok && p0.slices >= 2, `186a ${nm}: a complete copy is proved, in ${p0.slices} parts`, p0.why);
      const ids = Array.from({ length: 30 }, (_, i) => 'x' + (420 + i)); await lose(d, ids); const r0 = rows(cloud, nm), n0 = await on(d, () => DB.articles.length);
      const p1 = await prove(d, false); check(!p1.ok && p1.bad >= 1, `186a ${nm}: 30 lost notes are noticed (${p1.why})`);
      const p2 = await prove(d, true), n1 = await on(d, () => DB.articles.length);
      check(p2.ok && n1 === n0 + 30, `186a ${nm}: they come back (${n0} → ${n1} notes)`, p2.why); check(rows(cloud, nm) - r0 <= 500, `186a ${nm}: only the part that differed was read again (${rows(cloud, nm) - r0} of ${1600})`);
      errs.push(...d.errors); await d.ctx.close(); }
    errs.push(...A.errors); await A.ctx.close(); }
  if (want('b')) {   /* 186b — an OLD version with the right total: one count cannot see it */
    const cloud = makeCloud(), A = await mk(cloud, 'A'); await fill(cloud, A, 1600); await on(A, () => { const a = DB.articles.find((x) => x.id === 'x100'); a.title = 'NEW'; a.updatedAt = new Date().toISOString(); }); await push(cloud, A); await past(cloud, A);
    const first = await on(A, () => Math.min(..._s1Rep.map.values().map((e) => e.at)) + 1); const B = await mk(cloud, 'P', { empty: true }); await waitFor(() => DB.articles.length >= 1600, 60000, B); await caught(B);
    await lose(B, ['x100'], first); const same = await on(B, async () => { const w = Math.floor(_s1Rep.cursor); let n = 0; _s1Rep.map.forEach((e) => { if (e.at <= w) n++; }); return n === await _pkCount(getSyncConfig().notebookId, w); });
    const p = await prove(B, false); check(same && !p.ok, '186b an old version is noticed although the total is right', JSON.stringify({ same, p }));
    const q = await prove(B, true), t = await on(B, () => DB.articles.find((x) => x.id === 'x100').title); check(q.ok && t === 'NEW', `186b … and the newer version is fetched ("${t}")`, q.why);
    errs.push(...A.errors, ...B.errors); await A.ctx.close(); await B.ctx.close(); }
  if (want('c')) {   /* 186c — what the cloud never kept is sent again, by the keeper's own timer, and the packs are written */
    const cloud = makeCloud(), A = await mk(cloud, 'A'); await fill(cloud, A, 700, 4); const gone = Array.from({ length: 12 }, (_, i) => 'articles~x' + (50 + i)); for (const k of gone) cloud.store.delete(NB + '/recs/' + k);
    await on(A, async (gone) => { const nb = getSyncConfig().notebookId, db = await _s1RdDb(), tx = db.transaction('recs', 'readwrite'); for (const k of gone) { _s1Rep.map.delete(k); tx.objectStore('recs').delete(nb + '|' + k); } await new Promise((r) => { tx.oncomplete = r; }); }, gone);
    await sleep(500); const before = gone.filter((k) => cloud.store.has(NB + '/recs/' + k)).length;
    await on(A, () => { window.__pkFirstMs = 0; _pkKeepNext = 0; });
    let back = 0; for (let i = 0; i < 80 && back < 12; i++) { await sleep(500); back = gone.filter((k) => cloud.store.has(NB + '/recs/' + k)).length; }
    check(before === 0 && back === 12, `186c 12 notes the cloud never kept were sent again (${back})`, await on(A, () => _pkStatText()));
    let pk = 0; for (let i = 0; i < 120 && pk < 257; i++) { await sleep(500); pk = [...cloud.store.keys()].filter((k) => k.startsWith(NB + '/packs/')).length; } check(pk === 257, `186c as shipped, the packs are kept without being asked (${pk})`, await on(A, () => _pkStatText()));
    /* 186d — as shipped: a new phone reads them; the words in Diagnostics */
    const P = await mk(cloud, 'P', { empty: true }); check(await waitFor(() => DB.articles.length >= 700, 60000, P), '186d a new phone has every note'); await caught(P); const w = await on(P, () => _pkStat.whole); check(w && !w.fail && w.reads === 257, `186d … from the packs, ${w && w.reads} reads`, JSON.stringify(w));
    await prove(P, true); const tx = await on(P, () => _syncDiagnosticsHTML()); check(/self-check: this device holds what the cloud holds/.test(tx), '186d Diagnostics says what the self-check found');
    errs.push(...A.errors, ...P.errors); await A.ctx.close(); await P.ctx.close(); }
  if (want('e')) {   /* 186e — the day's share stops the repair, keeps what was read, and the next check goes on */
    const cloud = makeCloud(), A = await mk(cloud, 'A'); await on(A, () => { window.__pkOn = false; }); await fill(cloud, A, 1600); const B = await mk(cloud, 'P', { empty: true, init: 'window.__pkOn=false;' }); await waitFor(() => DB.articles.length >= 1600, 60000, B); await caught(B);
    await lose(B, Array.from({ length: 700 }, (_, i) => 'x' + (300 + i))); const n0 = await on(B, () => DB.articles.length);
    await on(B, () => { window.__bigReads = _bgUsed('r') + 640; });   /* room for one block of notes written at the same instant (200, or 399 when two pushes join) and never for all 700 */
    const p = await prove(B, true), n1 = await on(B, () => DB.articles.length); check(!p.ok && /share of reads/.test(p.why) && n1 > n0 && n1 < n0 + 700, `186e the share stops it part-way, keeping what came (${n0} → ${n1})`, JSON.stringify(p));
    await on(B, () => { window.__bigReads = 1e6; }); const q = await prove(B, true), n2 = await on(B, () => DB.articles.length); check(q.ok && n2 === n0 + 700, `186e the next check finishes it (${n2})`, q.why);
    await on(B, () => { const a = DB.articles.find((x) => x.id === 'x1'); a.title = 'after'; a.updatedAt = new Date().toISOString(); }); await push(cloud, B); check(await waitFor(() => DB.articles.find((x) => x.id === 'x1').title === 'after', 20000, A), '186e the device still sends its changes afterwards');
    errs.push(...A.errors, ...B.errors); await A.ctx.close(); await B.ctx.close(); }
  check(errs.length === 0, '186 no page errors', errs.slice(0, 3).join(' | '));
} catch (e) { check(false, '186 threw: ' + String((e && e.stack) || e).split('\n').slice(0, 3).join(' ')); }
await browser.close(); await srv.close(); const bad = results.filter((x) => !x.ok).length; console.log(`\n${results.length - bad}/${results.length} passed`); process.exit(bad ? 1 : 0);
