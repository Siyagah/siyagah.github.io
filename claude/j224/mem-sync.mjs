/* J224 probe 2: phone B receives a big notebook over the fake cloud; heap sampled every 250 ms (peak) + at rest; then B reloads. Not a check. */
import { playwright, serve, seedDB } from '../../tools/harness.mjs';
import { makeCloud, addDevice, on, sleep, quiet, waitSeeded } from '../../tools/s1-fake.mjs';
const N = +(process.argv[2] || 10000), SZ = +(process.argv[3] || 6000);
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
const B = await addDevice(browser, srv.base, cloud, 'B', { width: 390, height: 844 }, true, seedDB(), { recsOnly: true, builtinOff: true });
const cdp = await B.page.context().newCDPSession(B.page);
let peak = 0, stop = false;
(async () => { while (!stop) { try { const h = await cdp.send('Runtime.getHeapUsage'); peak = Math.max(peak, h.usedSize); } catch (e) {} await sleep(250); } })();
const t1 = Date.now(); let n = 0;
while (Date.now() - t1 < 3600000) { n = await on(B, () => DB.articles.filter((a) => a.id.startsWith('mn')).length).catch(() => -1); if (n >= N) break; await sleep(2000); }
console.log('B received', n, 'notes in', Math.round((Date.now() - t1) / 1000), 's; heap PEAK while receiving', (peak / 1048576).toFixed(0), 'MB');
await quiet(cloud, B);
await cdp.send('HeapProfiler.collectGarbage'); let h = await cdp.send('Runtime.getHeapUsage');
console.log('B at rest after receiving', (h.usedSize / 1048576).toFixed(0), 'MB; DB JSON', await on(B, () => (JSON.stringify(DB).length / 1048576).toFixed(1)), 'MB');
const repTxt = await on(B, () => { let s = 0, k = 0; try { const r = _s1Rep && (_s1Rep.recs || _s1Rep.map || _s1Rep.m); const it = r instanceof Map ? r.values() : Object.values(r || {}); for (const v of it) { k++; s += ((v && v.rec) || '').length; } } catch (e) { return 'err ' + e.message + ' keys ' + Object.keys(_s1Rep || {}).join(','); } return k + ' recs, ' + (s / 1048576).toFixed(1) + ' MB of text'; });
console.log('replica in memory:', repTxt);
const att = async (label, fn) => { await on(B, fn); await cdp.send('HeapProfiler.collectGarbage'); const x = await cdp.send('Runtime.getHeapUsage'); console.log('  after dropping', label.padEnd(28), (x.usedSize / 1048576).toFixed(0), 'MB'); };
await att('nothing', () => 0);
await att('card cache', () => { _cardC.clear(); });
await att('replica text (rec)', () => { for (const v of _s1Rep.map.values()) if (v) v.rec = ''; });
await att('fingerprint map _hMap', () => { _hMap = new Map(); });
await att('list window/_p2cLast', () => { _listWin = null; try { _p2cLast = null; } catch (e) {} });
process.exit(0);
peak = 0;
await B.page.reload({ waitUntil: 'domcontentloaded' });
const t2 = Date.now();
await B.page.waitForFunction(() => window.__appBooted === true, null, { timeout: 600000 }).catch(() => {});
const tb = Date.now() - t2;
await sleep(30000);
await cdp.send('HeapProfiler.collectGarbage').catch(() => {}); h = await cdp.send('Runtime.getHeapUsage').catch(() => ({ usedSize: 0 }));
console.log('B reload: booted in', tb, 'ms; heap PEAK in first 30 s', (peak / 1048576).toFixed(0), 'MB; at rest', (h.usedSize / 1048576).toFixed(0), 'MB');
stop = true; await browser.close(); srv.close && srv.close(); process.exit(0);
