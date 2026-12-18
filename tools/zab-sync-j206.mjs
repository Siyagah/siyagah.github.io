#!/usr/bin/env node
/* tools/zab-sync-j206.mjs — J206 (block 176): the owner's three devices showed three different Quick Links (names, Zabs inside, items).
   A device whose per-note reader stopped (its copy of the cloud could not be SAVED, or a failed start) went on SENDING but never RECEIVED again,
   and looked "Live". (a) three devices, the tablet reorganises Zabs while the phone and the computer edit: all agree (also when the tablet's page
   closes straight after); (b) the phone's replica cannot be saved: it still receives, the diagnostics say so, and once saving works again nothing
   is left unsaved; (c) a reader that is off is named on screen and starts again by itself.
   node tools/zab-sync-j206.mjs [--pad=0] */
import { playwright, serve, seedDB } from './harness.mjs';
import { makeCloud, addDevice, on, sleep, quiet, waitSeeded, check, results, push, boot } from './s1-fake.mjs';
const argv = process.argv.slice(2);
const arg = (k, d) => { const a = argv.find((x) => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : d; };
const PAD = Number(arg('pad', 0));
const ONLY_DE = argv.includes('--only-de');   /* 176d/e alone (to run them against an older build, which has no 176b hooks) */
const pw = await playwright(); const srv = await serve(); const browser = await pw.chromium.launch();
const seed = seedDB('2026-01-01T00:00:00.000Z');   /* old notes, as on the owner's devices (176d holds only records older than the page) */
const mk = (cloud, name) => addDevice(browser, srv.base, cloud, name, { width: 1440, height: 900 }, false, seed,
  { recsOnly: true, builtinOff: true, init: 'window.__s1RepRetryMs = 500; window.__s1OffRetryMs = 9000; window.__swMs = 2500; window.__swTickMs = 400;' });
const shape = (d) => on(d, () => JSON.stringify({ p: (DB.jebPockets || []).map((p) => [p.id, p.name, p.parentId || '']).sort(), i: (DB.jeb || []).map((i) => [i.id, i.pocketId, i.text]).sort() }));
const desc = (x) => { const o = JSON.parse(x); const ql = o.p.find((p) => p[0] === 'jp-link'); return `"${ql && ql[1]}" ${o.p.filter((p) => p[2] === 'jp-link').length} inside, ${o.p.length} Zabs, ${o.i.length} items`; };
const settle = async (cloud, ds, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { for (const d of ds) await quiet(cloud, d, 8000); const s = await Promise.all(ds.map(shape)); if (s.every((x) => x === s[0])) return true; await sleep(1500); } return false; };
const waitFor = async (fn, ms, d, a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await on(d, fn, a).catch(() => false)) return true; await sleep(300); } return false; };
const reorganise = (T, tag) => on(T, (tag) => { const by = (n) => { const p = jebPockets().find((p) => p.name === n); if (!p) throw new Error('no Zab ' + n + ' in ' + jebPockets().map((p) => p.name).join('/')); return p.id; };
  jebEditPocket('jp-link', { name: 'Quick LINKS ' + tag });
  for (const n of ['Hacks ' + tag, 'OffGrid ' + tag]) jebMovePocketInto(by(n), 'jp-link');
  for (const n of ['Kitchen', 'Remedies']) { const id = jebAddPocket(n + ' ' + tag, '✶', '#cccccc'); jebMovePocketInto(id, 'jp-link'); jebAddItem(id, n + ' a'); }
  const buy = by('Buy ' + tag), shop = by('Shopping ' + tag); jebItems(buy).forEach((i) => jebMoveItem(i.id, shop, 0)); jebDeletePocket(buy); jebEditPocket(shop, { name: 'Shopping/ BUY ' + tag });
  for (let k = 0; k < 10; k++) jebAddItem('jp-link', 'T link ' + tag + k); }, tag);
const prep = (T, tag) => on(T, (tag) => { for (const n of ['Hacks', 'OffGrid', 'Shopping', 'Buy']) { const id = jebAddPocket(n + ' ' + tag, '✶', '#cccccc'); jebAddItem(id, n + ' 1'); } }, tag);
const others = (P, C, tag) => Promise.all([
  on(P, (tag) => { for (let k = 0; k < 3; k++) jebAddItem('jp-idea', 'P idea ' + tag + k); DB.theme.fontSize = 17; persist(); }, tag),
  on(C, (tag) => { jebAddItem('jp-task', 'C task ' + tag); persist(); }, tag)]);
const cloud = makeCloud(); let T, P, C; const errs = [];
try {
  T = await mk(cloud, 'T');
  await on(T, (pad) => { for (const n of ['Studio', 'Math', 'Farming', 'Business', 'Family', 'Deen']) { const id = jebAddPocket(n, '✶', '#cccccc'); jebMovePocketInto(id, 'jp-link'); jebAddItem(id, n + ' https://x.example/' + n); }
    if (pad) DB.theme.__pad = 'x'.repeat(pad); persist(); }, PAD);
  await prep(T, 'a'); await prep(T, 'b'); await prep(T, 'c');
  await push(cloud, T); await waitSeeded(cloud, T, 120000);
  P = await mk(cloud, 'P'); C = await mk(cloud, 'C');
  check(await settle(cloud, [T, P, C], 90000), '176a start: the three devices hold the same Zabs');
  /* (a) */
  await Promise.all([reorganise(T, 'a'), others(P, C, 'a')]);
  let ok = await settle(cloud, [T, P, C], 120000), s = await Promise.all([T, P, C].map(shape));
  check(ok, `176a the tablet reorganises, the phone and computer edit: all agree — T ${desc(s[0])} | P ${desc(s[1])} | C ${desc(s[2])}`);
  await Promise.all([reorganise(T, 'b'), others(P, C, 'b')]);
  T.qsubs.clear(); T.qDelivered = 0; T.qChangeLog = []; await T.page.reload({ waitUntil: 'domcontentloaded' }); await boot(T);
  ok = await settle(cloud, [T, P, C], 120000); s = await Promise.all([T, P, C].map(shape));
  check(ok, `176a the same with the tablet's page closed straight after — T ${desc(s[0])} | P ${desc(s[1])} | C ${desc(s[2])}`);
  if (!ONLY_DE) {
  /* (b) the phone's copy of the cloud cannot be saved (its storage is full) */
  await on(P, () => { window.__repSaveReal = _s1RepSave; _s1RepSave = async () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }; });
  await Promise.all([reorganise(T, 'c'), others(P, C, 'c')]);
  ok = await settle(cloud, [T, P, C], 90000); s = await Promise.all([T, P, C].map(shape));
  check(ok, `176b the phone's replica cannot be saved: it still receives — T ${desc(s[0])} | P ${desc(s[1])} | C ${desc(s[2])}`);
  const d1 = await on(P, () => ({ on: _s1Stat.rd.on, mem: !!_s1Stat.rd.mem, n: _s1RepUnsaved && _s1RepUnsaved.size, txt: _s1DiagText() }));
  check(d1.on && d1.mem && d1.n > 0 && /held in memory/.test(d1.txt), `176b its reader stays on and the diagnostics say so: ${d1.txt.slice(0, 160)}`);
  await on(P, () => { _s1RepSave = window.__repSaveReal; });
  await on(T, () => { jebAddItem('jp-link', 'after the storage came back'); });
  check(await waitFor(() => (DB.jeb || []).some((i) => i.text === 'after the storage came back') && _s1RepUnsaved.size === 0 && !_s1Stat.rd.mem, 30000, P), '176b once saving works again the phone saves what it held (nothing left unsaved)');
  const saved = await on(P, async () => { const db = await _s1RdDb(); const nb = _s1Rep.nb; const keys = await new Promise((r) => { const q = db.transaction('recs').objectStore('recs').getAllKeys(); q.onsuccess = () => r(q.result); });
    const want = [..._s1Rep.map.keys()].filter((k) => !keys.includes(nb + '|' + k)); return want; });
  check(saved.length === 0, `176b every record the phone holds in memory is in its saved copy (${saved.length} missing)`);
  /* (c) a reader that is off is named, and starts again by itself */
  await on(C, () => { _s1ReadStop(); _s1RdOff(_s1Stat.rd, 'start-failed', new Error('test')); });
  check(await waitFor(() => { const b = document.querySelector('#sw-banner .sw-tx'); return !!b && /not received changes/.test(b.textContent); }, 8000, C), '176c the computer names "has not received changes" while its reader is off');
  check(await waitFor(() => _s1Stat.rd.on && _s1RdCaught, 20000, C), '176c the reader starts again by itself');
  await on(T, () => { jebAddItem('jp-link', 'after the restart'); });
  check(await waitFor(() => (DB.jeb || []).some((i) => i.text === 'after the restart'), 30000, C), '176c and receives again');
  check(await waitFor(() => !document.querySelector('#sw-banner'), 8000, C), '176c the bar goes away');
  }
  /* (d) v06.23 — the owner's tablet: today's share of reads is used and its map does not know most records. A push used to write NOTHING (not the head,
     where the Zabs ride) on every push, all day. */
  await prep(T, 'd'); check(await settle(cloud, [T, P, C], 90000), '176d setup: all agree before');
  const unk = await on(T, async () => { const nb = getSyncConfig().notebookId; const m = await _s1MapLoad(nb); const ks = Object.keys(m.s).filter((k) => k.startsWith('articles~'));
    ks.forEach((k) => delete m.s[k]); delete m.chkAt; await _idbPut('s1:' + nb, m); _s1ChkNb = null; if (typeof _s1Checked !== 'undefined') _s1Checked = new Set(); _s1Dirty.full = true;
    await _bgLoad(); window.__s1BigUnknown = 1; window.__bigReads = _bgUsed('r'); return ks; });
  check(unk.length >= 2, `176d setup: the tablet's map forgets ${unk.length} notes and its reads for today are used`);
  const w0 = cloud.log.length;
  await reorganise(T, 'd');
  ok = await settle(cloud, [T, P, C], 90000); s = await Promise.all([T, P, C].map(shape));
  check(ok, `176d with no reads left the tablet's Zabs still reach the others — T ${desc(s[0])} | P ${desc(s[1])} | C ${desc(s[2])}`);
  const d4 = await on(T, () => ({ held: _s1Chk.held, txt: _s1ChkText(), diag: _syncDiagnosticsHTML() }));
  const unkW = cloud.log.slice(w0).filter((x) => x.t === 'set' && x.dev === 'T' && unk.includes(x.p.split('/').pop())).length;
  check(d4.held === unk.length && /not checked against the cloud yet/.test(d4.txt) && unkW === 0, `176d the unchecked notes are held, not written unchecked (${d4.held} held, ${unkW} written), and Diagnostics says so: ${d4.txt.slice(0, 120)}`);
  await on(T, () => { window.__bigReads = _bgUsed('r') + 100000; jebAddItem('jp-link', 'after the reset'); });
  check(await waitFor(async (u) => { const m = await _s1MapLoad(getSyncConfig().notebookId); return _s1Chk.held === 0 && u.every((k) => m.s[k] !== undefined); }, 60000, T, unk), '176d once reads are allowed again the held notes are checked and the map knows them again');
  /* (e) v06.23 — a device that holds its notebook re-reads the cloud and runs out of reads half-way: it used to stay "not caught up" (nothing sent, nothing
     received) until the reset. Now the re-read is put aside and the ordinary listener carries on. */
  await on(P, async () => { await _bgLoad(); window.__bigReads = _bgUsed('r') + 4; window.__s1Page = 2; _s1Rep.cursor = 0; _s1ReadStart(getSyncConfig()); });
  check(await waitFor(() => !!_s1Stat.big && _s1Stat.big.job === 'reread' && _s1RdCaught && _s1Stat.rd.on, 30000, P), '176e the phone\'s re-read stopped at its share of reads and the reader is caught up again');
  const fr = await on(P, () => ({ card: !!document.querySelector('.fr-card'), cur: _s1Rep.cursor }));
  check(!fr.card && fr.cur > 0, `176e no "Reading your notebook" card, cursor back at the copy's newest record (${fr.cur})`);
  await on(T, () => { jebAddItem('jp-link', 'after the cut'); });
  await on(P, () => { jebAddItem('jp-idea', 'P after the cut'); persist(); });
  check(await waitFor(() => (DB.jeb || []).some((i) => i.text === 'after the cut'), 30000, P), '176e it still receives');
  check(await waitFor(() => (DB.jeb || []).some((i) => i.text === 'P after the cut'), 30000, C), '176e and still sends');
  ok = await settle(cloud, [T, P, C], 60000); s = await Promise.all([T, P, C].map(shape));
  check(ok, `176e all three agree — T ${desc(s[0])} | P ${desc(s[1])} | C ${desc(s[2])}`);
  errs.push(...T.errors, ...P.errors, ...C.errors);
} catch (e) { check(false, 'threw: ' + String(e && e.message || e).split('\n')[0]); }
check(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' · '));
await browser.close(); srv.close && srv.close();
const fails = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - fails}/${results.length} passed${fails ? ', ' + fails + ' FAILED' : ''}`);
process.exit(fails ? 1 : 0);
