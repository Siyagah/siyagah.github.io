#!/usr/bin/env node
/* tools/replica-mem-j224.mjs — J224 (block 180): the owner's phone (21,000+ notes) ran out of memory ("Aw, Snap!") and was slow to start.
   Every note's text was held three times: the note, its fingerprint's JSON and the cloud replica's copy. Since v06.25 a replica record whose
   text equals this device's own record is held as "the same" (no text; the text stays on disk), and a snapshot does not stringify a note whose
   signature is known. This proves: (a) the merge sees exactly the replica the old code assembled (an oracle: the whole replica read again from
   disk with compaction off); (b) edits, deletions and conflicts still sync both ways, newest wins, and a held note changed on this device has
   its cloud text read back before a merge; (c) a full snapshot writes nothing new and every lazy text is the record's JSON; (d) the disk copy
   keeps every text; (e) after a reload the replica is held compact at once; (f) the replica's text in memory is a small part of the notebook.
   node tools/replica-mem-j224.mjs [--notes=400] */
import { playwright, serve, seedDB } from './harness.mjs';
import { makeCloud, addDevice, on, sleep, quiet, waitSeeded, check, results, push, reopen } from './s1-fake.mjs';
const argv = process.argv.slice(2);
const arg = (k, d) => { const a = argv.find((x) => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : d; };
const N = Number(arg('notes', 400));
const pw = await playwright(); const srv = await serve(); const browser = await pw.chromium.launch();
const seed = seedDB('2026-01-01T00:00:00.000Z');
const mk = (cloud, name, w) => addDevice(browser, srv.base, cloud, name, w === 390 ? { width: 390, height: 844 } : { width: 1440, height: 900 }, w === 390, seed, { recsOnly: true, builtinOff: true });
const waitFor = async (fn, ms, d, a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await on(d, fn, a).catch(() => false)) return true; await sleep(300); } return false; };
const notes = (d) => on(d, () => JSON.stringify(DB.articles.filter((a) => /^jn/.test(a.id)).map((a) => [a.id, a.title, a.content.length, a.updatedAt]).sort()));
const state = (d) => on(d, () => { let lz = 0, txt = 0, live = 0; _s1Rep.map.forEach((e, k) => { if (e.gone || k === '_head~0') return; live++; if (e.lz) lz++; if (typeof e.rec === 'string') txt += e.rec.length; });
  return { lz, live, txt, db: JSON.stringify(DB).length, standIn: _s1RepStandIn }; });
/* the oracle: the replica read again from disk with compaction off, assembled the old way, against the merge's own assembly (fill first) */
const oracle = (d) => on(d, async () => {
  await _s1RepFill();
  const a = _s1AssembleRep();
  window.__s1NoCompact = true; let L; try { L = await _s1RepLoad(_s1Rep.nb, {}); } finally { window.__s1NoCompact = false; }
  const nul = []; _s1LocalByKey(DB).forEach((e) => { if (e.json === null) nul.push(e); });
  const b = _s1AssembleMap(L.map, DB);
  nul.forEach((e) => { e.json = null; });   /* the old assembly stringifies every note into its entry: put the app back as it was */
  const canon = (x) => JSON.stringify(_s1Canon(x));
  return { same: canon(a) === canon(b), n: (a.articles || []).length };
});
const cloud = makeCloud(); let A, B; const errs = [];
try {
  A = await mk(cloud, 'A');
  await on(A, (N) => { const f0 = DB.folders[0], a0 = DB.articles[0], t = '2026-01-02T00:00:00.000Z';
    for (let j = 0; j < 10; j++) DB.folders.push({ ...f0, id: 'jf' + j, name: 'J Folder ' + j, parentId: null, order: 100 + j, updatedAt: t });
    for (let i = 0; i < N; i++) { let c = '<p>'; while (c.length < 3000) c += 'Lorem ipsum লেখা ' + i + ' '; c += '</p>';
      DB.articles.push({ ...a0, id: 'jn' + i, title: 'J note ' + i, content: c, folderIds: ['jf' + (i % 10)], tags: [], createdAt: t, updatedAt: t }); }
    persist(); }, N);
  await push(cloud, A); await waitSeeded(cloud, A, 300000);
  B = await mk(cloud, 'B', 390);
  check(await waitFor((N) => DB.articles.filter((a) => /^jn/.test(a.id)).length === N && _s1RdCaught, 180000, B, N), `180a the phone receives the ${N} notes`);
  await quiet(cloud, B);
  let s = await state(B);
  check(s.lz >= N && s.txt * 20 < s.db, `180a after the merge the replica holds them as "the same": ${s.lz} of ${s.live} held, ${(s.txt / 1024).toFixed(0)} KB of text in memory for a ${(s.db / 1048576).toFixed(1)} MB notebook`);
  let o = await oracle(B);
  check(o.same && o.n >= N, `180a the merge sees exactly the replica the old code assembled (${o.n} notes, whole replica re-read from disk)`);
  /* (b) edits both ways, a conflict, a deletion */
  await on(B, () => { const a = DB.articles.find((x) => x.id === 'jn1'); a.content += '<p>B edit</p>'; a.updatedAt = new Date(Date.now()).toISOString(); persist(); });
  await on(A, () => { const a = DB.articles.find((x) => x.id === 'jn2'); a.content += '<p>A edit</p>'; a.updatedAt = new Date(Date.now()).toISOString(); persist(); });
  check(await waitFor(() => /A edit/.test(DB.articles.find((x) => x.id === 'jn2').content), 30000, B), '180b an edit on the computer reaches the phone');
  check(await waitFor(() => /B edit/.test(DB.articles.find((x) => x.id === 'jn1').content), 30000, A), '180b an edit on the phone reaches the computer');
  /* B edits jn3 (held "the same") while offline-ish; A edits jn3 LATER: A's newer edit wins on both; B's merge had to read jn3's cloud text back */
  await on(B, () => { window.__fills = 0; const f = _s1RepFill; _s1RepFill = async () => { const n = _s1RepNeed().length; window.__fills += n; return f(); };
    const a = DB.articles.find((x) => x.id === 'jn3'); a.content += '<p>B older</p>'; a.updatedAt = '2026-01-03T00:00:00.000Z'; _save(); });
  await on(A, () => { const a = DB.articles.find((x) => x.id === 'jn3'); a.content += '<p>A newer</p>'; a.updatedAt = new Date(Date.now()).toISOString(); persist(); });
  check(await waitFor(() => /A newer/.test(DB.articles.find((x) => x.id === 'jn3').content), 30000, B), '180b a conflict: the newer edit (computer) wins on the phone');
  await quiet(cloud, B); await quiet(cloud, A);
  check(await waitFor(() => /A newer/.test(DB.articles.find((x) => x.id === 'jn3').content) && !/B older/.test(DB.articles.find((x) => x.id === 'jn3').content), 30000, A), '180b and on the computer');
  const fl = await on(B, async () => { const a = DB.articles.find((x) => x.id === 'jn7'), old = a.title, k = _s1Key('articles', 'jn7'); a.title = 'changed here, not saved';
    const need = _s1RepNeed().map((x) => x[0]); const ok = await _s1RepFill(); const e = _s1Rep.map.get(k); const t = typeof e.rec === 'string' ? JSON.parse(e.rec).title : null;
    a.title = old; return { need: need.includes(k), ok, t }; });
  check(fl.need && fl.ok && fl.t === 'J note 7', `180b a held note changed on the phone has the CLOUD's text read back from disk before a merge (${JSON.stringify(fl)})`);
  await on(A, () => { trashArt('jn4'); });
  const gone = await waitFor(() => !DB.articles.some((x) => x.id === 'jn4'), 30000, B);
  check(gone, '180b a deletion on the computer reaches the phone (to Trash)');
  check(await waitFor(() => (DB.trash || []).some((t) => t.item && t.item.id === 'jn4' || t.id === 'jn4'), 10000, B), '180b and the phone holds it in Trash, not lost (I1)');
  await quiet(cloud, B); await quiet(cloud, A);
  const [na, nb] = await Promise.all([notes(A), notes(B)]);
  check(na === nb, `180b both devices hold the same notes (${JSON.parse(na).length})`);
  o = await oracle(B);
  check(o.same, '180b after the edits the merge still sees exactly the old replica');
  s = await state(B);
  check(s.standIn === 0, `180b no held note had to be stood in for (${s.standIn})`);
  /* (c) a full snapshot: lazy texts are the records' JSON, and their sigs are what the cloud holds */
  const c = await on(B, async () => { const snap = _s1Snap(); const m = await _s1MapLoad(_s1Rep.nb); let lazy = 0, bad = 0, diff = 0, held = 0;
    snap.forEach((r, k) => { if (!/^articles~/.test(k)) return; if (r instanceof _S1Lazy) { lazy++; if (r.json !== JSON.stringify(r.e.r)) bad++; } if (m.s[k] !== r.sig) diff++; });
    DB.articles.forEach((a) => { const e = _RC.get(a); if (e && e.json !== null) held++; });
    let ss = 0, sj = 0, nj = 0; DB.articles.forEach((a) => { const e = _RC.get(a); if (!e) return; if (e.ssig) ss++; if (e.ssig && e.json !== null) sj++; if (!e.ssig) nj++; });
    return { lazy, bad, diff, held, n: DB.articles.length, ss, sj, nj }; });
  check(c.lazy >= N - 5 && c.bad === 0 && c.sj <= 10, `180c a full snapshot stringifies nothing it need not: ${c.lazy} lazy records (${c.sj} notes still hold a text copy), every lazy text is the record's JSON (${c.bad} wrong)`);
  check(c.diff === 0, `180c and every note's sig is what the cloud holds (${c.diff} differ), so a full run writes nothing new`);
  const w0 = cloud.log.length;
  await on(B, () => { _s1LastFull = 0; _s1Heartbeat(); });
  await quiet(cloud, B); await sleep(1500);
  const wr = cloud.log.slice(w0).filter((x) => x.t === 'set' && x.dev === 'B' && /\/recs\/articles~/.test(x.p)).length;
  check(wr === 0, `180c a forced full run on the phone wrote ${wr} notes`);
  /* (d) the disk copy keeps every text */
  const d = await on(B, async () => { const db = await _s1RdDb(), nb = _s1Rep.nb; const all = await new Promise((r) => { const q = db.transaction('recs').objectStore('recs').getAll(IDBKeyRange.bound(nb + '|', nb + '|\uffff')); q.onsuccess = () => r(q.result); });
    return { n: all.length, txt: all.filter((v) => v.gone || typeof v.rec === 'string').length, lz: all.filter((v) => v.lz || v.eq).length }; });
  check(d.n > N && d.txt === d.n && d.lz === 0, `180d the replica on disk keeps every record's text (${d.txt} of ${d.n}; ${d.lz} without)`);
  /* (e) reload: held compact at once, notes intact, still syncs */
  await reopen(B);
  check(await waitFor(() => _s1RdCaught, 60000, B), '180e after a reload the phone\'s reader catches up');
  s = await state(B);
  check(s.lz >= N - 5 && s.txt * 20 < s.db, `180e the replica loads held as "the same": ${s.lz} of ${s.live}, ${(s.txt / 1024).toFixed(0)} KB of text in memory`);
  o = await oracle(B);
  check(o.same, '180e after a reload the merge still sees exactly the old replica');
  await on(A, () => { const a = DB.articles.find((x) => x.id === 'jn5'); a.title = 'J note 5 after reload'; a.updatedAt = new Date(Date.now()).toISOString(); persist(); });
  check(await waitFor(() => DB.articles.find((x) => x.id === 'jn5').title === 'J note 5 after reload', 30000, B), '180e an edit after the reload arrives');
  await on(B, () => { const a = DB.articles.find((x) => x.id === 'jn6'); a.title = 'J note 6 from the phone'; a.updatedAt = new Date(Date.now()).toISOString(); persist(); });
  check(await waitFor(() => DB.articles.find((x) => x.id === 'jn6').title === 'J note 6 from the phone', 30000, A), '180e and one from the phone goes out');
  await quiet(cloud, B); await quiet(cloud, A);
  const [na2, nb2] = await Promise.all([notes(A), notes(B)]);
  check(na2 === nb2, '180e both devices still hold the same notes');
  errs.push(...A.errors, ...B.errors);
} catch (e) { check(false, 'threw: ' + String(e && e.message || e).split('\n')[0]); }
check(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' · '));
await browser.close(); srv.close && srv.close();
const fails = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - fails}/${results.length} passed${fails ? ', ' + fails + ' FAILED' : ''}`);
process.exit(fails ? 1 : 0);
