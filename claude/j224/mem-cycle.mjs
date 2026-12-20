/* J224 probe 3 (not a check): phone B receives a big notebook over the fake cloud, then RELOADS.
   Heap sampled every 100 ms (peak) during receive and during the reload's first 40 s; at rest after a GC each time.
   node claude/j224/mem-cycle.mjs [notes=5000] [chars=6000] */
import { playwright, serve, seedDB } from '../../tools/harness.mjs';
import { makeCloud, addDevice, on, sleep, quiet, waitSeeded } from '../../tools/s1-fake.mjs';
const N = +(process.argv[2] || 5000), SZ = +(process.argv[3] || 6000);
const pw = await playwright(); const srv = await serve(); const browser = await pw.chromium.launch();
const cloud = makeCloud();
const A = await addDevice(browser, srv.base, cloud, 'A', { width: 1440, height: 900 }, false, seedDB(), { recsOnly: true, builtinOff: true });
await on(A, ({ N, SZ }) => {
  const f0 = DB.folders[0], a0 = DB.articles[0], now = Date.now();
  for (let j = 0; j < 300; j++) DB.folders.push({ ...f0, id: 'mf' + j, name: 'Folder ' + j, parentId: null, order: 100 + j, updatedAt: new Date(now).toISOString() });
  const filler = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. লেখা ';
  for (let i = 0; i < N; i++) { let c = '<p>'; while (c.length < SZ) c += filler + i + ' '; c += '</p>';
    DB.articles.push({ ...a0, id: 'mn' + i, title: 'Note ' + i, content: c, folderIds: ['mf' + (i % 300)], tags: [], createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString() }); }
  persist(); pushToCloud && pushToCloud();
}, { N, SZ });
const t0 = Date.now();
console.log('A seeded:', await waitSeeded(cloud, A, 3600000), Math.round((Date.now() - t0) / 1000), 's');
await quiet(cloud, A);
await A.page.close().catch(() => {});
const B = await addDevice(browser, srv.base, cloud, 'B', { width: 390, height: 844 }, true, seedDB(), { recsOnly: true, builtinOff: true });
const cdp = await B.page.context().newCDPSession(B.page);
let peak = 0, stop = false;
(async () => { while (!stop) { try { const h = await cdp.send('Runtime.getHeapUsage'); peak = Math.max(peak, h.usedSize); } catch (e) {} await sleep(100); } })();
const MB = (x) => (x / 1048576).toFixed(0);
const rest = async () => { await cdp.send('HeapProfiler.collectGarbage').catch(() => {}); const h = await cdp.send('Runtime.getHeapUsage').catch(() => ({ usedSize: 0 })); return h.usedSize; };
const t1 = Date.now(); let n = 0;
while (Date.now() - t1 < 3600000) { n = await on(B, () => DB.articles.filter((a) => a.id.startsWith('mn')).length).catch(() => -1); if (n >= N) break; await sleep(1000); }
const tRecv = Date.now() - t1;
await quiet(cloud, B); await sleep(3000);
const dbMB = +(await on(B, () => JSON.stringify(DB).length)) / 1048576;
const r1 = await rest();
console.log(`B received ${n} notes in ${Math.round(tRecv / 1000)} s · DB JSON ${dbMB.toFixed(1)} MB · PEAK receiving ${MB(peak)} MB (${(peak / 1048576 / dbMB).toFixed(1)}×) · at rest ${MB(r1)} MB (${(r1 / 1048576 / dbMB).toFixed(1)}×)`);
peak = 0;
await B.page.reload({ waitUntil: 'domcontentloaded' });
const t2 = Date.now();
await B.page.waitForFunction(() => window.__appBooted === true, null, { timeout: 600000 }).catch(() => {});
const tb = Date.now() - t2;
let st = '';
for (let i = 0; i < 60; i++) { st = await on(B, () => { const s = _s1Stat && _s1Stat.rd; return s ? (s.on ? 'on' : 'off') + '/' + s.reason + '/caught=' + _s1RdCaught : '?'; }).catch(() => '?'); if (/caught=true/.test(st)) break; await sleep(1000); }
const tc = Date.now() - t2;
await sleep(5000);
const r2 = await rest();
const n2 = await on(B, () => DB.articles.filter((a) => a.id.startsWith('mn')).length).catch(() => -1);
console.log(`B reload: booted ${tb} ms, reader caught up ${tc} ms (${st}) · notes ${n2} · PEAK ${MB(peak)} MB (${(peak / 1048576 / dbMB).toFixed(1)}×) · at rest ${MB(r2)} MB (${(r2 / 1048576 / dbMB).toFixed(1)}×)`);
stop = true; await browser.close(); srv.close && srv.close(); process.exit(0);
