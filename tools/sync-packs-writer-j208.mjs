#!/usr/bin/env node
/* tools/sync-packs-writer-j208.mjs — J208 R1b (block 181): the pack WRITER. While `_pkOn()` is true a push also writes packs/{p} (one transaction per touched pack,
   big entries as packparts pieces); `recs` stays the sync, and a pack failure never fails the push. With the switch off nothing is written.
   node tools/sync-packs-writer-j208.mjs */
import { playwright, serve, seedDB } from './harness.mjs';
import { makeCloud, addDevice, on, sleep, quiet, waitSeeded, check, results, push, NB } from './s1-fake.mjs';
const pw = await playwright(); const srv = await serve(); const browser = await pw.chromium.launch();
const seed = seedDB('2026-01-01T00:00:00.000Z');
const mk = (cloud, name, w = 1440, h = 900) => addDevice(browser, srv.base, cloud, name, { width: w, height: h }, false, seed, { recsOnly: true, builtinOff: true, init: 'window.__pkOn=false;' })   /* v07.00: ON as shipped; this check is about the per-push writer, and 181a about the app without packs */;
const cloud = makeCloud(); const errs = []; let T, P;
const docs = (sub) => [...cloud.store.keys()].filter((k) => k.startsWith(NB + '/' + sub + '/'));
const waitFor = async (fn, ms, d, a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await on(d, fn, a).catch(() => false)) return true; await sleep(300); } return false; };
const dec = (d, p) => on(d, (doc) => _pkDec(doc), cloud.store.get(NB + '/packs/' + p));
const atMs = (doc) => doc.at.__ts[0] * 1000 + doc.at.__ts[1] / 1e6;
const addNote = (d, id) => on(d, (id) => { const a0 = DB.articles[0], t = new Date().toISOString(); DB.articles.push({ ...a0, id, title: 'W ' + id, content: '<p>note ' + id + '</p>', folderIds: [], tags: [], createdAt: t, updatedAt: t }); persist(); }, id);
const edit = (d, id, txt) => on(d, ([id, txt]) => { const a = DB.articles.find((x) => x.id === id); a.content += '<p>' + txt + '</p>'; a.updatedAt = new Date().toISOString(); persist(); }, [id, txt]);
try {
  T = await mk(cloud, 'T'); P = await mk(cloud, 'P');
  await on(T, () => { DB.theme.fontSize = 15; persist(); });
  await push(cloud, T); await waitSeeded(cloud, T, 120000);
  /* pick note ids: two in one pack, a third in another */
  const ids = await on(T, () => { const by = {}; for (let i = 0; i < 2000; i++) { const p = _pkOf('articles~wn' + i); (by[p] = by[p] || []).push('wn' + i); } const ks = Object.keys(by).filter((p) => by[p].length >= 5 && p !== 'h'); return { same: by[ks[0]].slice(0, 4), p: ks[0], other: by[ks[1]][0], big: by[ks[2]][0], gone: by[ks[3]][0], fail: by[ks[4]][0] }; });
  /* 181a */
  await addNote(T, ids.same[0]); await push(cloud, T);
  check(docs('packs').length === 0 && docs('packparts').length === 0, '181a switch off: no packs/ or packparts/ doc after an edit and a push');
  const s0 = await on(T, () => JSON.parse(JSON.stringify(_pkStat)));
  check(s0.rd.packs === 0 && s0.wr.packs === 0 && s0.wr.recs > 0, '181a switch off: pack counters 0, recs written ' + s0.wr.recs);
  check(await waitFor((id) => DB.articles.some((a) => a.id === id), 60000, P, ids.same[0]), '181a ordinary sync works');
  /* 181b */
  await on(T, () => { window.__pkOn = true; window.__pkEvery = true; }); await on(P, () => { window.__pkOn = true; window.__pkEvery = true; });
  await addNote(T, ids.same[1]); await push(cloud, T);
  const pk = docs('packs').map((k) => k.split('/').pop());
  const s1 = await on(T, () => JSON.parse(JSON.stringify(_pkStat)));
  check(pk.length === 1 && pk[0] === ids.p && s1.rd.packs === 1 && s1.wr.packs === 1, `181b one edit: one pack (${pk}) written; reads ${s1.rd.packs}, writes ${s1.wr.packs}`);
  const b1 = await dec(T, ids.p), key1 = 'articles~' + ids.same[1], rec1 = cloud.store.get(NB + '/recs/' + key1), e1 = b1.r[key1];
  check(e1 && e1.sig === rec1.sig && e1.j === rec1.j && e1.t === null && !('ver' in e1) && !('at' in e1), '181b the entry has the recs doc\'s sig and j, t:null, no ver/at');
  const at1 = atMs(cloud.store.get(NB + '/packs/' + ids.p));
  /* 181c */
  await addNote(T, ids.same[2]); await push(cloud, T);
  const b2 = await dec(T, ids.p);
  check(b2.r[key1] && b2.r['articles~' + ids.same[2]] && b2.r[key1].t === at1 && b2.r['articles~' + ids.same[2]].t === null, `181c both entries present; the first entry's t (${b2.r[key1] && b2.r[key1].t}) is the first write's pack at (${at1})`);
  /* 181d */
  await edit(T, ids.same[0], 'from T'); await edit(P, ids.same[1], 'from P');
  await Promise.all([push(cloud, T), push(cloud, P)]); await quiet(cloud, T); await quiet(cloud, P);
  const b3 = await dec(T, ids.p), ks3 = Object.keys(b3.r);
  const aT = JSON.parse(b3.r['articles~' + ids.same[0]].j).content, aP = JSON.parse(b3.r[key1].j).content;
  check(/from T/.test(aT) && /from P/.test(aP) && ks3.includes('articles~' + ids.same[2]), '181d both devices\' edits to one pack survive');
  /* 181e */
  await addNote(T, ids.gone); await push(cloud, T);
  await on(T, (id) => { trashArt(id); }, ids.gone); await push(cloud, T);
  const b4 = await dec(T, await on(T, (k) => _pkOf(k), 'articles~' + ids.gone)), g4 = b4.r['articles~' + ids.gone];
  check(g4 && g4.gone === true && g4.sig === 'gone' && !('j' in g4), '181e a deleted note is a gone entry');
  /* 181f */
  await on(T, (id) => { const a0 = DB.articles[0], t = new Date().toISOString(); DB.articles.push({ ...a0, id, title: 'Big', content: '<p>' + 'abcdefghij'.repeat(80000) + '</p>', folderIds: [], tags: [], createdAt: t, updatedAt: t }); persist(); }, ids.big);
  await push(cloud, T); await quiet(cloud, T);
  const kb = 'articles~' + ids.big, bb = await dec(T, await on(T, (k) => _pkOf(k), kb)), eb = bb.r[kb];
  let txt = null, n = eb && eb.n;
  if (eb && eb.g) { let b64 = ''; for (let i = 0; i < eb.n; i++) { const d = cloud.store.get(NB + '/packparts/' + kb + '~' + eb.g + '~' + i); b64 += d ? d.p : ''; } txt = Buffer.from(b64, 'base64').toString('utf8'); }
  let okTxt = false; try { const o = JSON.parse(txt); okTxt = o.id === ids.big && o.content.length > 700000; } catch (e) {}
  check(eb && !('j' in eb) && !('sp' in eb) && eb.g && eb.n >= 1 && docs('packparts').length === eb.n && okTxt, `181f large note: ${n} pieces in packparts, n and g set, no j, no sp, text joins to the note`);
  const recB = cloud.store.get(NB + '/recs/' + kb);
  check(recB && recB.g && recB.g !== eb.g && docs('recparts').length === recB.n, '181f the rec keeps its own pieces in recparts (own generation), the pack\'s are in packparts');
  /* 181g */
  cloud.refuse.push('/packs/');
  await addNote(T, ids.fail); await push(cloud, T); await quiet(cloud, T);
  check(cloud.store.has(NB + '/recs/articles~' + ids.fail), '181g a refused pack write: the push still reached recs');
  check(await waitFor((id) => DB.articles.some((a) => a.id === id), 60000, P, ids.fail), '181g the note reaches B through recs');
  const row = await on(T, () => _syncDiagnosticsHTML());
  check(/last pack error: /.test(row), '181g the 🩺 row names the pack error');
  const toasts = await on(T, () => window.__toasts.filter((x) => /pack/i.test(x)));
  check(toasts.length === 0, '181g no toast about packs');
  cloud.refuse.length = 0;
  /* 181h */
  for (const [w, h] of [[390, 844], [820, 1180], [1440, 900]]) { await T.page.setViewportSize({ width: w, height: h }); await sleep(300); await on(T, () => { openSyncModal(); closeSyncModal(); }); }
  errs.push(...T.errors, ...P.errors);
} catch (e) { check(false, 'threw: ' + String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
check(errs.length === 0, '181h no page errors', errs.slice(0, 3).join(' · '));
await browser.close(); srv.close && srv.close();
const fails = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - fails}/${results.length} passed${fails ? ', ' + fails + ' FAILED' : ''}`);
process.exit(fails ? 1 : 0);
