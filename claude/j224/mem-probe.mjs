/* J224 memory probe: a phone (390, touch) holding N notes; heap after boot from the device copy. Not a check. */
import { openApp } from '../../tools/harness.mjs';
const N = +(process.argv[2] || 20000), SZ = +(process.argv[3] || 3000);
const app = await openApp({ viewport: { width: 390, height: 844 }, hasTouch: true });
const { page } = app;
const cdp = await page.context().newCDPSession(page);
const heap = async (label) => {
  await cdp.send('HeapProfiler.collectGarbage');
  const h = await cdp.send('Runtime.getHeapUsage');
  console.log(label.padEnd(34), 'heap used', (h.usedSize / 1048576).toFixed(0), 'MB of', (h.totalSize / 1048576).toFixed(0));
};
await heap('small notebook');
await page.evaluate(({ N, SZ }) => {
  const f0 = DB.folders[0], a0 = DB.articles[0];
  for (let j = 0; j < 500; j++) DB.folders.push({ ...f0, id: 'mf' + j, name: 'Folder ' + j, parentId: null, order: 100 + j, updatedAt: new Date().toISOString() });
  const filler = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. লেখা ';
  for (let i = 0; i < N; i++) {
    let c = '<p>'; while (c.length < SZ) c += filler + i + ' '; c += '</p>';
    DB.articles.push({ ...a0, id: 'mn' + i, title: 'Note ' + i, content: c, folderIds: ['mf' + (i % 500)], tags: ['t' + (i % 50)], createdAt: new Date(1.7e12 + i * 1e6).toISOString(), updatedAt: new Date(1.7e12 + i * 1e6).toISOString() });
  }
  persist();
}, { N, SZ });
await page.waitForTimeout(3000);
await page.evaluate(async () => { if (typeof _ljCheckpoint === 'function') await _ljCheckpoint(); });
await page.waitForTimeout(2000);
await heap('after adding (same page)');
const t0 = Date.now();
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__appBooted === true, null, { timeout: 600000 });
console.log('boot from device copy took', Date.now() - t0, 'ms');
await page.waitForTimeout(8000);
await heap('after reload + 8 s');
const sizes = await page.evaluate(() => {
  const r = {};
  r.notes = DB.articles.length;
  r.dbJsonMB = +(JSON.stringify(DB).length / 1048576).toFixed(1);
  const sz = (o) => { try { return +(JSON.stringify(o).length / 1048576).toFixed(1); } catch (e) { return 'x'; } };
  for (const n of ['_cardC', '_recSnap', '_hJson', '_hMap', '_ljCache', '_rcCache', '_s1Rep', '_s1Dirty', '_searchC', '_sCache']) {
    try { const v = eval(n); r[n] = v instanceof Map ? 'Map ' + v.size : (v && typeof v === 'object' ? 'obj ' + Object.keys(v).length + ' keys' : typeof v); } catch (e) { r[n] = '-'; }
  }
  return r;
});
console.log(JSON.stringify(sizes));
await app.close();
