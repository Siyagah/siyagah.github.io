#!/usr/bin/env node
/* tools/sync-packs-reader-j208.mjs — J208 R1c (block 184): the KEEPER writes the 257 packs (v2, each with its own w) from a complete replica, and a device that must read the
   whole notebook reads them (257 reads) and then recs only for what is newer. The switch `_pkOn()` is OFF in the app; a check sets window.__pkOn only where it needs it.
   PK_STUB=1 node tools/sync-packs-reader-j208.mjs  — the new code stubbed out (every new assertion must then fail).
   node tools/sync-packs-reader-j208.mjs */
import zlib from 'node:zlib';
import { playwright, serve, seedDB } from './harness.mjs';
import { makeCloud, addDevice, on, sleep, quiet, waitSeeded, check, results, push, reopen, NB } from './s1-fake.mjs';
const pw = await playwright(); const srv = await serve(); const browser = await pw.chromium.launch();
const STUB = !!process.env.PK_STUB;
const seed = () => seedDB('2026-01-01T00:00:00.000Z');
const PC = { width: 1440, height: 900 };
const errs = [];
const waitFor = async (fn, ms, d, a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await on(d, fn, a).catch(() => false)) return true; await sleep(300); } return false; };
const mk = async (cloud, name, o = {}) => {
  const d = await addDevice(browser, srv.base, cloud, name, o.vp || PC, !!o.touch, seed(), { builtinOff: true, init: (o.pk ? 'window.__pkOn = true;' : 'window.__pkOn = false;') + 'window.__pkFirstMs = 99999999;' });
  if (STUB) await on(d, () => { window._pkKeep = async () => false; _pkKeep = async () => false; _pkWholeRead = async () => false; });
  return d;
};
const fill = (d, n, big) => on(d, ([n, big]) => { const t = new Date().toISOString(); for (let i = 0; i < n; i++) DB.articles.push({ id: 'x' + i, title: 'N ' + i, content: '<p>note ' + i + ' ' + Math.random().toString(36).repeat(3) + '</p>', folderIds: [], tags: [], createdAt: t, updatedAt: t });
  if (big) DB.articles.push({ id: 'bigx', title: 'Big', content: '<p>' + 'abcdefghij'.repeat(80000) + '</p>', folderIds: [], tags: [], createdAt: t, updatedAt: t });
  DB.jebPockets.push({ id: 'jp-t', name: 'T', order: 9, updatedAt: t }); DB.jeb.push({ id: 'ji-t', pocketId: 'jp-t', text: 'a zab item', order: 1, updatedAt: t }); persist(); }, [n, !!big]);
const edit = (d, id, txt) => on(d, ([id, txt]) => { const a = DB.articles.find((x) => x.id === id); a.content += '<p>' + txt + '</p>'; a.updatedAt = new Date().toISOString(); persist(); }, [id, txt]);
const view = (d) => on(d, () => { const o = {}; ['articles', 'folders', 'jeb', 'jebPockets'].forEach((c) => { o[c] = (DB[c] || []).map((x) => x.id + '|' + (x.updatedAt || '') + '|' + (x.title || x.name || x.text || '') + '|' + (x.content || '').length).sort(); }); o.trash = (DB.trash || []).map((x) => x.id || (x.item && x.item.id) || JSON.stringify(x).slice(0, 40)).sort(); o.tomb = Object.keys(DB.tombstones || {}).length; return JSON.stringify(o); });
const caught = (d) => waitFor(() => _s1RdCaught && !_s1RepUnmerged && !_pullInFlight, 120000, d);
const packDocs = (cloud) => [...cloud.store.keys()].filter((k) => k.startsWith(NB + '/packs/'));
const dec = (d, doc) => on(d, (doc) => _pkDec(doc), doc);
const keep = async (d, o = { force: true }, tries = 25) => { let ok = false; for (let i = 0; i < tries && !ok; i++) { ok = await on(d, (o) => _pkKeep(o), o); if (!ok) await sleep(1500); } return ok; };
const reads = (cloud, dev, from) => { const r = cloud.reads.slice(from).filter((x) => x.dev === dev); const packs = r.filter((x) => /\/packs\/\d|\/packs\/h/.test(x.p)).length, parts = r.filter((x) => /parts\//.test(x.p)).length, cnt = r.filter((x) => /\*count/.test(x.p)).length;
  const rows = (cloud.pageLog || []).filter((x) => x.dev === dev).reduce((a, x) => a + x.n, 0); return { packs, parts, cnt, rows, total: packs + parts + cnt + rows }; };
/* v06.31: at the packs' own w, not the cursor: a push may land while the keeper runs, and no longer stops it */
const rep = (d) => on(d, () => { const w = _pkStat.kept ? _pkStat.kept.w : _s1Rep.cursor, o = {}; _s1Rep.map.forEach((e, k) => { if (e.at <= w) o[k] = [e.gone ? 'gone' : e.sig, e.at]; }); return { w, o, later: [..._s1Rep.map].filter((x) => x[1].at > w).map((x) => x[0]) }; });
try {
  const cloud = makeCloud();
  const A = await mk(cloud, 'A');
  await fill(A, 600, true); await push(cloud, A); await waitSeeded(cloud, A, 300000); await quiet(cloud, A);
  await on(A, () => trashArt('x5')); await edit(A, 'x7', 'edited'); await push(cloud, A); await quiet(cloud, A);
  await sleep(2600); await edit(A, 'x8', 'later'); await push(cloud, A); await quiet(cloud, A);   /* the cursor stays 2 s behind the newest record: this puts the deletion of x5 below it */
  /* 184a — switch off */
  const O = await mk(cloud, 'O');
  check(await waitFor((n) => DB.articles.length >= n, 120000, O, 600), '184a switch off: new device O reads every note from recs');
  const so = await on(O, () => JSON.parse(JSON.stringify(_pkStat)));
  check(packDocs(cloud).length === 0 && !cloud.reads.some((x) => /\/packs\//.test(x.p)) && so.rd.recs >= 600, `184a switch off: no packs/ doc written or read by A or O; O read ${so.rd.recs} recs`);
  check(!/packs kept/.test(await on(A, () => _pkStatText())), '184a switch off: the 🩺 text is the old one');
  /* 184b — the keeper */
  await on(A, () => { window.__pkOn = true; }); await caught(A);
  const ok = await keep(A);
  const pd = packDocs(cloud), sA = await on(A, () => JSON.parse(JSON.stringify(_pkStat))), why = sA.keep;
  check(ok && pd.length === 257, `184b the keeper writes 257 pack docs (${pd.length}); ${ok ? '' : 'reason: ' + why}`);
  const docs = pd.map((k) => cloud.store.get(k));
  check(pd.length > 0 && docs.every((x) => x.v === 2 && typeof x.w === 'number' && typeof x.old === 'number'), '184b every pack is v:2 with a numeric w and old');
  const R = await rep(A); const got = {}; let bad = 0;
  for (const k of pd) { const b = await dec(A, cloud.store.get(k)); for (const [key, e] of Object.entries(b.r)) { got[key] = [e.sig, e.t]; if (typeof e.t !== 'number' || !e.b) bad++; } }
  /* a record pushed again while the keeper ran: its pack may hold the version from before (time ≤ w); the new one is over w and comes from recs */
  for (const k of R.later) if (got[k] && got[k][1] <= R.w) delete got[k];
  const same = Object.keys(R.o).length === Object.keys(got).length && Object.keys(R.o).every((k) => got[k] && got[k][0] === R.o[k][0] && got[k][1] === R.o[k][1]);
  check(same && bad === 0 && Object.values(R.o).some((v) => v[0] === 'gone'), `184b the packs hold exactly the replica's keys, sigs and times (${Object.keys(got).length}), gone ones and the head included`);
  { const hd = cloud.store.get(NB + '/packs/h'), hIn = R.o['_head~0']; check(hd && hd.v === 2 && !!hIn === ('_head~0' in got), `184b pack h is a v2 doc; the head ${hIn ? 'is in it' : 'was written after w, so it comes from recs'}`); }
  /* 184c — a new device reads whole from the packs */
  const N0 = cloud.reads.length;
  const B = await mk(cloud, 'B', { pk: true });
  check(await waitFor((n) => DB.articles.length >= n, 180000, B, 600) && await caught(B), '184c new device B has every note');
  const rb = reads(cloud, 'B', N0), sb = await on(B, () => JSON.parse(JSON.stringify(_pkStat)));
  check(rb.packs <= 257 + 1 && rb.packs >= 257 && rb.rows < 60 && sb.whole && !sb.whole.fail, `184c B read ${rb.packs} packs (≤ 257) + ${rb.rows} recs rows + ${rb.parts} pieces; whole: ${JSON.stringify(sb.whole)}`);
  check(sb.rd.recs < 60, `184c the recs counter does not count the pack entries (${sb.rd.recs})`);
  check((await view(B)) === (await view(A)), '184c every note, folder, Zab and Trash entry equals device A\'s');
  /* 184d — changes in recs AFTER the packs */
  await edit(A, 'x9', 'after packs'); await on(A, () => { const t = new Date().toISOString(); DB.articles.push({ id: 'late1', title: 'Late', content: '<p>late</p>', folderIds: [], tags: [], createdAt: t, updatedAt: t }); persist(); });
  await on(A, () => trashArt('x11')); await push(cloud, A); await quiet(cloud, A);
  await sleep(2500);
  const C = await mk(cloud, 'C', { pk: true });
  check(await waitFor(() => DB.articles.some((a) => a.id === 'late1'), 180000, C) && await caught(C), '184d C gets the note added after the packs');
  check(await on(C, () => DB.articles.find((a) => a.id === 'x9').content.includes('after packs') && !DB.articles.some((a) => a.id === 'x11')), '184d … the edit and the deletion made after the packs arrive too');
  check((await view(C)) === (await view(A)) && (await on(C, () => _pkStat.whole && !_pkStat.whole.fail)), '184d C equals A and read from the packs');
  /* 184e — a missing pack, then a damaged one */
  const keepP = JSON.stringify(cloud.store.get(NB + '/packs/17')); cloud.store.delete(NB + '/packs/17');
  const D = await mk(cloud, 'D', { pk: true });
  check(await waitFor(() => DB.articles.some((a) => a.id === 'late1'), 240000, D) && await caught(D), '184e one pack missing: D still gets everything');
  check((await view(D)) === (await view(A)) && /missing/.test((await on(D, () => _pkStat.whole)).fail || ''), `184e … equal to A, from recs (${JSON.stringify(await on(D, () => _pkStat.whole))})`);
  cloud.store.set(NB + '/packs/17', JSON.parse(keepP)); const dm = JSON.parse(keepP); dm.z = 'not-a-gzip-stream'; delete dm.j; cloud.store.set(NB + '/packs/17', dm);
  const E = await mk(cloud, 'E', { pk: true });
  check(await waitFor(() => DB.articles.some((a) => a.id === 'late1'), 240000, E) && await caught(E) && (await view(E)) === (await view(A)), '184e one pack damaged: E falls back to recs and gets everything');
  check(/cannot be read|damaged/.test((await on(E, () => _pkStat.whole)).fail || ''), '184e … and says why');
  cloud.store.set(NB + '/packs/17', JSON.parse(keepP));
  /* 184f — an incomplete replica writes nothing (v07.00: the self-check now completes it first; the repair is held back here to test the refusal, then let through) */
  const F = await mk(cloud, 'F', { pk: true }); await caught(F);
  await on(F, async () => { const ks = []; _s1Rep.map.forEach((e, k) => { if (ks.length < 5 && k.startsWith('articles~x1') && e.at <= _s1Rep.cursor) ks.push(k); }); const db = await _s1RdDb(); await new Promise((res) => { const tx = db.transaction('recs', 'readwrite'); ks.forEach((k) => tx.objectStore('recs').delete(_s1Rep.nb + '|' + k)); tx.oncomplete = res; }); ks.forEach((k) => _s1Rep.map.delete(k)); });
  const L0 = cloud.log.length, okF = await on(F, async () => { const o = _pkProve; window.__pkSettleMs = 300; _pkProve = (nb, g) => o(nb, g, false); try { return await _pkKeep({ force: true }); } finally { _pkProve = o; } }), kF = await on(F, () => _pkStat.keep);
  check(!okF && /differs from the cloud/.test(kF || '') && !cloud.log.slice(L0).some((o) => /\/packs\//.test(o.p)), `184f a replica missing 5 records writes nothing; reason: "${kF}"`);
  check(/differs from the cloud/.test(await on(F, () => _pkStatText())), '184f … the 🩺 text shows the reason');
  { const pr = await on(F, async () => { const r = await _pkProve(getSyncConfig().notebookId, _s1RdGen, true); return { ...r, read: _pkStat.prove.read }; }); check(pr.ok && pr.read > 0, `184f … and with the repair let through it completes itself (${pr.read} records read)`, pr.why); }
  /* 184g — a lower w never replaces a higher one */
  const saved = {}; pd.forEach((k) => { saved[k] = cloud.store.get(k).w; cloud.store.get(k).w += 1e7; });
  const L1 = cloud.log.length; const okG = await keep(A); const kg = await on(A, () => _pkStat.kept);
  check(okG && kg.wrote === 0 && kg.skipped === 257 && !cloud.log.slice(L1).some((o) => /\/packs\/\d/.test(o.p)), `184g packs with a higher w are not replaced (wrote ${kg && kg.wrote}, kept ${kg && kg.skipped})`);
  pd.forEach((k) => { cloud.store.get(k).w = saved[k]; });
  await edit(A, 'x20', 'newer'); await push(cloud, A); await quiet(cloud, A); await sleep(3500); await edit(A, 'x21', 'newer2'); await push(cloud, A); await quiet(cloud, A); await sleep(3500);
  const okG2 = await keep(A); const kg2 = await on(A, () => _pkStat.kept);
  check(okG2 && kg2.wrote === 257 && packDocs(cloud).every((k) => cloud.store.get(k).w > saved[k]), `184g a higher w replaces a lower one (wrote ${kg2 && kg2.wrote})`);
  /* 184h — the page closed half-way through the whole read */
  const L2 = cloud.log.length;
  const H = await mk(cloud, 'H', { pk: true }); H.hangPacksAfter = 40;
  await on(H, () => _s1ReRead()); await sleep(9000);
  const midRecs = cloud.log.slice(L2).filter((o) => o.dev === 'H' && o.t === 'set').length;
  H.hangPacksAfter = null; await reopen(H); await on(H, () => { window.__pkOn = true; });
  check(await waitFor(() => DB.articles.some((a) => a.id === 'x21' && a.content.includes('newer2')), 240000, H) && await caught(H) && (await view(H)) === (await view(A)), '184h H, closed half-way through the whole read, has everything after reopening');
  check(midRecs === 0, `184h nothing was pushed to the cloud from the partial notebook (${midRecs} writes while it was cut off)`);
  /* 184l — page errors at three sizes */
  for (const [w, h] of [[390, 844], [820, 1180], [1440, 900]]) { await A.page.setViewportSize({ width: w, height: h }); await sleep(300); await on(A, () => { openSyncModal(); closeSyncModal(); }); }
  for (const d of [A, O, B, C, D, E, F, H]) errs.push(...d.errors);
  /* 184i / 184j — a second, small cloud */
  const c2 = makeCloud();
  const A2 = await mk(c2, 'A2'); await fill(A2, 40, true); await push(c2, A2); await waitSeeded(c2, A2, 300000); await quiet(c2, A2);
  await on(A2, () => { window.__pkOn = true; }); await caught(A2);
  const S2 = await mk(c2, 'S2', { pk: true }); check(await waitFor(() => DB.articles.some((a) => a.id === 'x3') && _s1RdCaught, 120000, S2), '184i set-up: S2 holds note x3');
  S2.offline = true; await on(S2, () => { window.dispatchEvent(new Event('offline')); });
  await on(A2, () => trashArt('x3')); await push(c2, A2); await quiet(c2, A2); await sleep(2500);
  check(await keep(A2), '184i A2 writes packs after x3 was deleted');
  S2.offline = false; await on(S2, () => { window.dispatchEvent(new Event('online')); _s1ReRead(); });
  await waitFor(() => _pkStat.whole && _pkStat.whole.at, 120000, S2); await caught(S2); await sleep(2000);
  check(await on(S2, () => !DB.articles.some((a) => a.id === 'x3') && !!_pkStat.whole && !_pkStat.whole.fail), '184i a note deleted before the packs were written does not come back on the stale device S2 (read from the packs)');
  /* 184j — pieces in recparts (the big note) and a spilled pack */
  await on(A2, () => { window.__pkMax = 150; }); for (const k of packDocs(c2)) c2.store.delete(k);
  const okJ = await keep(A2, { force: true }, 4); check(okJ && [...c2.store.keys()].some((k) => k.startsWith(NB + '/packparts/')), `184j a pack forced to spill writes packparts pieces (_PK_MAX hook); keeper: ${okJ} ${await on(A2, () => _pkStat.keep)}; ${[...c2.store.keys()].filter((k) => k.startsWith(NB + '/packparts/')).length} pieces`);
  const J = await mk(c2, 'J', { pk: true });
  check(await waitFor(() => DB.articles.some((a) => a.id === 'bigx') && _s1RdCaught, 180000, J) && (await view(J)) === (await view(A2)), '184j both arrive exact on a new device J');
  const bigOk = await on(J, () => { const a = DB.articles.find((x) => x.id === 'bigx'); return a && a.content.length > 790000; });
  const sj = await on(J, () => _pkStat.whole);
  check(bigOk && sj && !sj.fail && sj.reads > 257, `184j the big note (pieces in recparts) is whole; J read ${sj && sj.reads} docs incl. spilled pieces`);
  for (const d of [A2, S2, J]) errs.push(...d.errors);
  /* 184m (review) — the owner edits while the keeper runs: it still finishes, 'h' last, and a new device gets the edit; a run cut short is due again at once */
  {
    const c4 = makeCloud(); const A4 = await mk(c4, 'A4', { pk: true }); await push(c4, A4); await waitSeeded(c4, A4, 120000); await quiet(c4, A4); await caught(A4);
    const L = c4.log.length; await on(A4, () => { const o = _syncFsDb.runTransaction.bind(_syncFsDb); _syncFsDb.runTransaction = async (f) => { await new Promise((r) => setTimeout(r, 25)); return o(f); }; window.__pk4 = _pkKeep({ force: true }); });
    await waitFor(() => _pkStat.wr.packs >= 20, 60000, A4);
    await on(A4, () => { const a = DB.articles.find((x) => x.id === 'a1'); a.content += '<p>edited mid run</p>'; a.updatedAt = new Date().toISOString(); persist(); }); await push(c4, A4); const ok4 = await on(A4, () => window.__pk4), k4 = await on(A4, () => _pkStat.kept || _pkStat.keep);
    const order = c4.log.slice(L).filter((o) => /\/packs\//.test(o.p)).map((o) => o.p.split('/').pop());
    const lg = c4.log.slice(L), p1 = lg.findIndex((o) => /\/packs\//.test(o.p)), pn = lg.map((o) => /\/packs\//.test(o.p)).lastIndexOf(true), ed = lg.findIndex((o) => /\/recs\/articles~a1$/.test(o.p)), at = lg.slice(0, ed).filter((o) => /\/packs\//.test(o.p)).length;
    check(ed > p1 && ed < pn && ok4 === true && k4.wrote === 257 && order[order.length - 1] === 'h', `184m an edit pushed while the keeper runs (at pack ${at}) does not stop it; 'h' is written last`, JSON.stringify(k4) + ' ' + order.slice(-2));
    await quiet(c4, A4); const N4 = await mk(c4, 'N4', { pk: true });
    check(await waitFor(() => { const a = DB.articles.find((x) => x.id === 'a1'); return !!a && /edited mid run/.test(a.content) && _s1RdCaught; }, 120000, N4) && (await view(N4)) === (await view(A4)) && !(await on(N4, () => _pkStat.whole.fail)), '184m a new device reading those packs has the edit and everything else');
    await quiet(c4, A4); let c0 = -1; for (let i = 0; i < 20; i++) { const c = await on(A4, () => _s1Rep.cursor); if (c === c0) break; c0 = c; await sleep(1500); }
    const idle = await on(A4, async () => { window.__pkCheckMs = 0; window.__pkDueMs = 0; await _pkKeep({ force: true }); const w0 = _pkStat.rd.packs; await _pkKeep(); return [_pkStat.rd.packs - w0, _pkStat.keep]; });
    check(idle[0] === 1 && /up to date/.test(idle[1]), `184m nothing new since the last run: one read, not 257 (${idle.join(' · ')})`);
    for (const d of [A4, N4]) { errs.push(...d.errors); await d.ctx.close(); }
  }
  /* 184k — 30,000 records */
  const c3 = makeCloud(); const T0 = Date.now(); const NREC = 30000, base = Math.floor(Date.now() / 1000) - 100000;
  const headRec = cloud.store.get(NB + '/recs/_head~0'); const store = c3.store; const at = (s) => ({ __ts: [s, 0] });
  const buckets = new Map(); const addRec = (key, c, id, j, s) => { const sig = 's' + s + key.length; store.set(NB + '/recs/' + key, { c, id, sig, j, at: at(s), b: '06.30' });
    const p = (() => { let h = 0x811c9dc5; for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return key === '_head~0' ? 'h' : String((h >>> 0) % 256); })();
    (buckets.get(p) || buckets.set(p, {}).get(p))[key] = { c, id, sig, j, b: '06.30', t: s * 1000 }; };
  addRec('_head~0', '_head', '0', headRec.j, base);
  const iso = '2026-01-01T00:00:00.000Z';
  for (let i = 0; i < NREC; i++) addRec('articles~k' + i, 'articles', 'k' + i, JSON.stringify({ id: 'k' + i, title: 'K ' + i, content: '<p>k ' + i + '</p>', folderIds: [], tags: [], createdAt: iso, updatedAt: iso }), base + 1 + (i % 50000));
  const w3 = (base + 60000) * 1000;
  for (let i = -1; i < 256; i++) { const p = i < 0 ? 'h' : String(i); const body = { v: 1, r: buckets.get(p) || {} }; store.set(NB + '/packs/' + p, { z: { __bytes: zlib.gzipSync(Buffer.from(JSON.stringify(body))).toString('base64') }, n: Object.keys(body.r).length, at: at(base + 60000), b: '06.30', v: 2, w: w3, old: 0 }); }
  /* the fake store returns Bytes as {__bytes}; the pack reader wants the base64 string field z — the app writes z as a string */
  for (const [k, v] of store) if (k.startsWith(NB + '/packs/') && v.z && v.z.__bytes) v.z = v.z.__bytes;
  const gen = Date.now() - T0;
  const R0 = c3.reads.length, K = await mk(c3, 'K', { pk: true });
  check(await waitFor((n) => DB.articles.length >= n, 400000, K, NREC) && await caught(K), `184k a new device reads 30,000 records (generated in ${gen} ms; read in ${Date.now() - T0 - gen} ms)`);
  const rk = reads(c3, 'K', R0);
  check(rk.total <= 300 && rk.packs >= 257, `184k reads in total: ${rk.total} (packs ${rk.packs}, recs rows ${rk.rows}, pieces ${rk.parts}, counts ${rk.cnt}) ≤ 300`);
  errs.push(...K.errors);
} catch (e) { check(false, 'threw: ' + String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
check(errs.length === 0, '184l no page errors at 390, 820 and 1440', errs.slice(0, 3).join(' · '));
await browser.close(); srv.close && srv.close();
const fails = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - fails}/${results.length} passed${fails ? ', ' + fails + ' FAILED' : ''}`);
process.exit(fails ? 1 : 0);
