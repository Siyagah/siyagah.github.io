#!/usr/bin/env node
/* tools/head-merge-j208.mjs — J208: what rides in the head doc (Zabs, items, settings) must merge like the notes do, not "last write wins". */
import { playwright, serve, seedDB } from './harness.mjs';
import { makeCloud, addDevice, on, sleep, quiet, waitSeeded, check, results, push, liveDB, NB } from './s1-fake.mjs';
const pw = await playwright(); const srv = await serve(); const browser = await pw.chromium.launch();
const HP = NB + '/recs/_head~0';
const seed = seedDB('2026-01-01T00:00:00.000Z');
const mk = (cloud, name) => addDevice(browser, srv.base, cloud, name, { width: 1440, height: 900 }, false, seed, { recsOnly: true, builtinOff: true });
const head = (cloud) => JSON.parse(cloud.store.get(HP).j);
const off = async (d) => { d.offline = true; await d.ctx.setOffline(true); };
const onl = async (cloud, d) => { d.offline = false; await d.ctx.setOffline(false); cloud.reconnect(d); };
const texts = (d) => on(d, () => (DB.jeb || []).map((i) => i.text).sort().join('|'));
const cText = (cloud) => (head(cloud).jeb || []).map((i) => i.text).sort().join('|');
const settle = async (cloud, ds) => { for (let k = 0; k < 4; k++) { await sleep(1500); for (const d of ds) await quiet(cloud, d, 15000); } };
const errs = [];
const scen = async (name, fn) => {
  const cloud = makeCloud(); const ds = [];
  try {
    const A = await mk(cloud, 'A'); ds.push(A); await on(A, () => { jebAddItem('jp-link', 'base'); }); await push(cloud, A); await waitSeeded(cloud, A);
    const B = await mk(cloud, 'B'); ds.push(B); await settle(cloud, ds);
    await fn(cloud, A, B, ds);
  } catch (e) { check(false, name + ' threw: ' + String(e && e.message || e).split('\n')[0]); }
  for (const d of ds) { errs.push(...d.errors); await d.ctx.close().catch(() => {}); }
};
const all = async (cloud, ds, name, want) => {
  const C = await mk(cloud, 'fresh'); ds.push(C); await settle(cloud, ds);
  const c = cText(cloud), got = await Promise.all(ds.map(texts));
  check(c === want, `${name}: the cloud holds everything`, c);
  check(got.every((g) => g === want), `${name}: every device, a fresh one too, has the same`, JSON.stringify(got));
};
await scen('1 both offline', async (cloud, A, B, ds) => {
  await off(A); await off(B);
  await on(A, () => { jebAddItem('jp-link', 'from A'); persist(); flushPendingPush(); }); await on(B, () => { jebAddItem('jp-link', 'from B'); persist(); flushPendingPush(); });
  await sleep(2000); await onl(cloud, A); await onl(cloud, B); await settle(cloud, ds);
  await all(cloud, ds, '1 both add while offline', 'base|from A|from B');
});
await scen('2 the writer is closed before the other comes back', async (cloud, A, B, ds) => {
  await off(B); await on(A, () => { jebAddItem('jp-link', 'from A'); }); await push(cloud, A); await A.page.close(); ds.splice(ds.indexOf(A), 1);
  await on(B, () => { jebAddItem('jp-link', 'from B'); persist(); flushPendingPush(); }); await sleep(1500); await onl(cloud, B); await settle(cloud, ds);
  await all(cloud, ds, '2 A closed, B writes an older head', 'base|from A|from B');
});
await scen('3 settings', async (cloud, A, B, ds) => {
  await off(B); await on(A, () => { DB.theme.weekStartA = 'a'; persist(); }); await push(cloud, A); await A.page.close(); ds.splice(ds.indexOf(A), 1);
  await on(B, () => { DB.theme.weekStartB = 'b'; persist(); flushPendingPush(); }); await sleep(1500); await onl(cloud, B); await settle(cloud, ds);
  const t = head(cloud).theme || {}; check(t.weekStartA === 'a' && t.weekStartB === 'b', '3 both devices’ settings are in the cloud', JSON.stringify([t.weekStartA, t.weekStartB]));
});
await scen('4 delete and a stale head', async (cloud, A, B, ds) => {
  await on(A, () => { jebAddItem('jp-link', 'to delete'); jebAddPocket('Gone Zab', '✶', '#cccccc'); }); await push(cloud, A); await settle(cloud, ds);
  await off(B); await on(A, () => { jebDeleteItem(DB.jeb.find((i) => i.text === 'to delete').id); jebDeletePocket(DB.jebPockets.find((p) => p.name === 'Gone Zab').id); }); await push(cloud, A); await A.page.close(); ds.splice(ds.indexOf(A), 1);
  await on(B, () => { jebAddItem('jp-link', 'from B'); persist(); flushPendingPush(); }); await sleep(1500); await onl(cloud, B); await settle(cloud, ds);
  await all(cloud, ds, '4 deleted stays deleted', 'base|from B');
  const z = await Promise.all(ds.map((d) => on(d, () => DB.jebPockets.some((p) => p.name === 'Gone Zab'))));
  check(!z.some(Boolean) && !head(cloud).jebPockets.some((p) => p.name === 'Gone Zab'), '4 a deleted Zab stays deleted', JSON.stringify(z));
});
await scen('5 three devices, moves and renames', async (cloud, A, B, ds) => {
  await on(A, () => { jebAddPocket('P1', '✶', '#cccccc'); jebAddPocket('P2', '✶', '#cccccc'); jebAddItem(DB.jebPockets.find((p) => p.name === 'P1').id, 'mover'); }); await push(cloud, A); await settle(cloud, ds);
  const C = await mk(cloud, 'C'); ds.push(C); await settle(cloud, ds);
  for (const d of [A, B, C]) await off(d);
  const go = (d, fn) => on(d, fn).then(() => on(d, () => { persist(); flushPendingPush(); }));
  await go(A, () => { const i = DB.jeb.find((x) => x.text === 'mover'); jebMoveItem(i.id, DB.jebPockets.find((p) => p.name === 'P2').id, 0); });
  await go(B, () => { jebEditPocket(DB.jebPockets.find((p) => p.name === 'P1').id, { name: 'P1 renamed' }); });
  await go(C, () => { jebMovePocketInto(DB.jebPockets.find((p) => p.name === 'P2').id, DB.jebPockets.find((p) => p.name === 'P1').id); });
  await sleep(1500); for (const d of [C, B, A]) await onl(cloud, d); await settle(cloud, ds);
  const shp = (h) => { const n = Object.fromEntries(h.jebPockets.map((p) => [p.id, p.name])); return JSON.stringify([h.jebPockets.filter((p) => /^P/.test(p.name)).map((p) => [p.name, n[p.parentId] || '']).sort(), h.jeb.filter((i) => i.text === 'mover').map((i) => n[i.pocketId])]); };
  const want = JSON.stringify([[['P1 renamed', ''], ['P2', 'P1 renamed']], ['P2']]);
  const got = [shp(head(cloud))]; for (const d of ds) got.push(shp(await liveDB(d)));
  check(got.every((g) => g === want), '5 all three changes survive, everywhere', JSON.stringify(got));
});
check(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' · '));
await browser.close(); srv.close && srv.close();
const fails = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - fails}/${results.length} passed${fails ? ', ' + fails + ' FAILED' : ''}`);
process.exit(fails ? 1 : 0);
