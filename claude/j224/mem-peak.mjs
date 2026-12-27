/* J225 probe (not a check): what is LIVE while a truly new device reads the notebook for the first time.
   Usage: node claude/j224/mem-peak.mjs [notes=4000] [chars=6000] [mode] [bn=1]
   mode: raw   = heap sampled every 50 ms, nothing forced (the peak a user's phone sees)
         gc    = a full collection before every sample (only what the page really holds)
         snap  = as gc, plus a heap summary by constructor/retainer at the largest live size seen
   bn=0 writes Latin text only (1 byte a character), bn=1 mixes Bangla in (2 bytes a character). seed: an empty notebook unless OLD=1. */
import fs from 'node:fs';
import { playwright, serve, seedDB } from '../../tools/harness.mjs';
import { makeCloud, addDevice, on, sleep, quiet, waitSeeded } from '../../tools/s1-fake.mjs';
const N = +(process.argv[2] || 4000), SZ = +(process.argv[3] || 6000), MODE = process.argv[4] || 'raw', BN = (process.argv[5] || '1') !== '0';
const MB = (x) => +(x / 1048576).toFixed(1);
const pw = await playwright(); const srv = await serve(); const browser = await pw.chromium.launch();
const HM = +(process.env.HEAPMAX || 0);   /* the page's memory cap in MB for device B (--max-old-space-size): the smallest one it survives is what the read truly needs */
const browserB = HM ? await pw.chromium.launch({ args: ['--js-flags=--max-old-space-size=' + HM] }) : browser;
const cloud = makeCloud();
/* SYNTH=1: the records are written straight into the stand-in cloud (seconds instead of minutes at 20,000 notes), the head newest as on a real cloud */
if (process.env.SYNTH === '1') {
  const base = Date.now() - 3600000, t = new Date().toISOString(); let i = 0;
  const put = (c, id, o) => { const j = JSON.stringify(o), ms = base + i * 40; cloud.store.set('notebooks/nb-s1/recs/' + c + '~' + id, { c, id, sig: j.length + ':' + i, at: { __ts: [Math.floor(ms / 1000), (ms % 1000) * 1e6] }, b: '06.31', o: i++, j }); };
  for (let j = 0; j < 300; j++) put('folders', 'mf' + j, { id: 'mf' + j, name: 'Folder ' + j, parentId: null, order: j, sectionId: 'sec-1', updatedAt: t });
  const filler = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. ' + (BN ? 'লেখা ' : 'text ');
  for (let k = 0; k < N; k++) { let c = '<p>'; while (c.length < SZ) c += filler + k + ' '; put('articles', 'mn' + k, { id: 'mn' + k, title: 'Note ' + k, content: c + '</p>', folderIds: ['mf' + (k % 300)], tags: [], createdAt: t, updatedAt: t, kind: 'general' }); }
  put('_head', '0', { theme: { preset: 'forest', custom: {} }, globalTags: [], jebPockets: [], jeb: [] });
} else {
const A = await addDevice(browser, srv.base, cloud, 'A', { width: 1440, height: 900 }, false, seedDB(), { recsOnly: true, builtinOff: true });
await on(A, ({ N, SZ, BN }) => {
  const f0 = DB.folders[0], a0 = DB.articles[0], t = new Date().toISOString();
  for (let j = 0; j < 300; j++) DB.folders.push({ ...f0, id: 'mf' + j, name: 'Folder ' + j, parentId: null, order: 100 + j, updatedAt: t });
  const filler = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. ' + (BN ? 'লেখা ' : 'text ');
  for (let i = 0; i < N; i++) { let c = '<p>'; while (c.length < SZ) c += filler + i + ' '; c += '</p>';
    DB.articles.push({ ...a0, id: 'mn' + i, title: 'Note ' + i, content: c, folderIds: ['mf' + (i % 300)], tags: [], createdAt: t, updatedAt: t }); }
  persist(); pushToCloud();
}, { N, SZ, BN });
console.log('A seeded', await waitSeeded(cloud, A, 3600000)); await quiet(cloud, A);
cloud.devices.splice(cloud.devices.indexOf(A), 1); await A.ctx.close().catch(() => {});
}
/* As the owner's cloud is: every device writes the per-note copy, so the main doc is marked and no older build is active (else B builds the whole notebook as one text). */
{ const P = 'notebooks/nb-s1'; if (!cloud.store.get(P)) cloud.store.set(P, { n: 0, ver: Date.now(), g: 'probe', deviceUpdatedAt: Date.now() }); const md = cloud.store.get(P); if ( process.env.OLDER !== '1') { md.s1c = '04.90'; md.s1o = 0; md.s1fb = 0; } console.log('main doc', JSON.stringify(md).slice(0, 200)); }
if (process.env.PAGE_DELAY) cloud.pageDelay = +process.env.PAGE_DELAY;
const s0 = seedDB(); if (!process.env.OLD) { s0.articles = []; s0.folders = []; }
const B = await addDevice(browserB, srv.base, cloud, 'B', { width: 390, height: 844 }, true, s0, { builtinOff: true, init: 'window.__bigReads=1e6;' + (process.env.OLDORDER === '1' ? 'window.__s1NoHeadFirst=true;' : '') });
B.page.on('crash', () => { console.log('CRASHED (out of memory) with a cap of ' + HM + ' MB at ' + JSON.stringify(line[line.length - 1])); process.exit(3); });
const cdp = await B.ctx.newCDPSession(B.page);
let peak = 0, at = '', best = 0; const line = [];
const info = () => on(B, () => { const r = _s1Stat.rd || {}, p = r.paging || {}; let rec = 0, lz = 0; if (_s1Rep) _s1Rep.map.forEach((e) => { if (e.lz) lz++; else if (e.rec) rec += e.rec.length; });
  let js = 0, arts = 0; DB.articles.forEach((a) => { arts++; const e = _RC.get(a); if (e && e.json) js += e.json.length; });
  return { pages: p.pages, done: p.done, fresh: p.fresh, arts, recMc: +(rec / 1048576).toFixed(1), lz, cacheMc: +(js / 1048576).toFixed(1), hJson: typeof _hJson !== 'undefined' && _hJson ? _hJson.size : -1, uns: _s1RepUnsaved.size, caught: _s1RdCaught, unmerged: _s1RepUnmerged }; }).catch(() => ({}));
const snapshot = async (file) => { const w = fs.createWriteStream(file); const h = (e) => w.write(e.chunk); cdp.on('HeapProfiler.addHeapSnapshotChunk', h);
  await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false }); cdp.off('HeapProfiler.addHeapSnapshotChunk', h); await new Promise((r) => w.end(r)); };
const t1 = Date.now(); let caughtAt = 0, k = 0;
while (Date.now() - t1 < 1200000) {
  if (MODE !== 'raw') await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
  const h = await cdp.send('Runtime.getHeapUsage').catch(() => null);
  if (h) { const i = (MODE !== 'raw' || k % 5 === 0) ? await info() : null;
    if (h.usedSize > peak) { peak = h.usedSize; at = JSON.stringify(i || line[line.length - 1]); }
    if (i) line.push({ t: Date.now() - t1, mb: MB(h.usedSize), ...i });
    if (i && i.arts && !globalThis.first) { globalThis.first = 1; console.log('FIRST NOTES on screen after ' + (Date.now() - t1) + ' ms, page ' + i.pages + ' of the read'); }
    if (MODE === 'snap' && h.usedSize > best * 1.25 && h.usedSize > 60 * 1048576) { best = h.usedSize; await snapshot(process.env.OUT || '/tmp/j225.heapsnapshot'); }
    if (i && i.caught && i.arts >= N && !i.unmerged) { if (!caughtAt) caughtAt = Date.now(); if (Date.now() - caughtAt > 4000) break; } }
  k++; await sleep(+(process.env.EVERY || 50));
}
const json = MB(await on(B, () => JSON.stringify(DB).length));
await cdp.send('HeapProfiler.collectGarbage'); const rest = (await cdp.send('Runtime.getHeapUsage')).usedSize;
let lp = -1; for (const x of line) { if (x.pages !== lp || x.caught) { lp = x.pages; if (!x.caught || x === line[line.length - 1] || x.mb > MB(peak) * 0.9) console.log(JSON.stringify(x)); } }
console.log(`mode ${MODE} · notebook ${json} M characters (${BN ? 2 : 1} byte each) · read in ${Math.round((caughtAt - t1) / 1000)} s · PEAK ${MB(peak)} MB (${(MB(peak) / json).toFixed(1)} per M chars) at ${at} · at rest ${MB(rest)} MB (${(MB(rest) / json).toFixed(1)})`);
await browser.close(); srv.close && srv.close(); process.exit(0);
