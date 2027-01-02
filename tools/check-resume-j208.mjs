#!/usr/bin/env node
/* tools/check-resume-j208.mjs — J208 (block 197): the check before sending ("Checking the cloud before sending N records") carries on after the app is closed.
   The owner's tablet, 2 Jan: nothing sent for 5 days, 1,913 records being checked, progress kept only in memory. */
import { playwright, serve, seedDB } from './harness.mjs';
import { makeCloud, addDevice, on, sleep, quiet, waitSeeded, check, results, push, reopen } from './s1-fake.mjs';
const pw = await playwright(); const srv = await serve(); const browser = await pw.chromium.launch();
const seed = seedDB('2026-01-01T00:00:00.000Z'); const errs = []; const N = 800;
const waitFor = async (fn, ms, d, a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await on(d, fn, a).catch(() => false)) return true; await sleep(250); } return false; };
const mk = (cloud, name) => addDevice(browser, srv.base, cloud, name, { width: 1440, height: 900 }, false, seed, { recsOnly: true, builtinOff: true });
try {
  const cloud = makeCloud(); const T = await mk(cloud, 'T');
  await on(T, (n) => { const a0 = DB.articles[0]; for (let i = 0; i < n; i++) DB.articles.push({ ...a0, id: 'r-n' + i, title: 'N' + i, content: '<p>t' + i + '</p>', folderIds: [...a0.folderIds], tags: [] }); persist(); }, N);
  await push(cloud, T); await waitSeeded(cloud, T, 120000);
  /* the tablet's map forgets what the cloud holds, and the app is closed after 10 batches of 20 */
  const forgot = await on(T, async () => { const nb = getSyncConfig().notebookId; const m = await _s1MapLoad(nb); const ks = Object.keys(m.s).filter((k) => k.startsWith('articles~r-')).slice(0, 300);
    ks.forEach((k) => delete m.s[k]); delete m.chkAt; await _idbPut('s1:' + nb, m); return ks.length; });
  await T.ctx.addInitScript('window.__s1BigUnknown = 1; if (!sessionStorage.getItem("r")) { sessionStorage.setItem("r", "1"); window.__s1KeyStop = 10; }');
  await reopen(T); await on(T, () => { jebAddItem('jp-link', 'held by the check'); });
  check(await waitFor(() => _s1Chk.active && _s1Chk.done >= 200, 60000, T), `setup: ${forgot} records unknown, the check stops at ${await on(T, () => _s1Chk.done)}`);
  await reopen(T); await on(T, () => { persist(); flushPendingPush(); });
  check(await waitFor(() => _s1Chk.total > 0 && !_s1Chk.active, 60000, T), 'the check runs again after the app is reopened');
  const total = await on(T, () => _s1Chk.total);
  check(total > 0 && total <= forgot - 200, `it asks only for what was not yet asked: ${total} of ${forgot}`);
  await quiet(cloud, T, 60000);
  const m = await on(T, async () => { const m = await _s1MapLoad(getSyncConfig().notebookId); return { unk: Object.keys(DB.articles).length && DB.articles.filter((a) => m.s['articles~' + a.id] === undefined).length, ask: !!m.ask }; });
  check(m.unk === 0 && !m.ask, `the map knows every note and the progress note is cleared (${JSON.stringify(m)})`);
  const C = await mk(cloud, 'C');
  check(await waitFor(() => (DB.jeb || []).some((i) => i.text === 'held by the check'), 60000, C), 'what waited behind the check reaches another device');
  errs.push(...T.errors, ...C.errors);
} catch (e) { check(false, 'threw: ' + String(e && e.message || e).split('\n')[0]); }
check(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' · '));
await browser.close(); srv.close && srv.close();
const fails = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - fails}/${results.length} passed${fails ? ', ' + fails + ' FAILED' : ''}`);
process.exit(fails ? 1 : 0);
