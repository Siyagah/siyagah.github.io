#!/usr/bin/env node
/* tools/sync-packs-j208.mjs — J208 R1a (block 179): the pack FORMAT only (`_pkOf`, `_pkEnc`/`_pkDec`, `_pkMerge`, `_pkFit`, the counters).
   Nothing is wired into the sync yet, so with the switch off the app is as v06.24: both pack counters stay 0 and no `packs/` doc exists.
   node tools/sync-packs-j208.mjs */
import { playwright, serve, seedDB } from './harness.mjs';
import { makeCloud, addDevice, on, sleep, quiet, waitSeeded, check, results, push } from './s1-fake.mjs';
const pw = await playwright(); const srv = await serve(); const browser = await pw.chromium.launch();
const seed = seedDB('2026-01-01T00:00:00.000Z');
const mk = (cloud, name, w = 1440, h = 900) => addDevice(browser, srv.base, cloud, name, { width: w, height: h }, false, seed, { recsOnly: true, builtinOff: true, init: 'window.__pkOn=false;' });
const cloud = makeCloud(); let T, P; const errs = [];
try {
  T = await mk(cloud, 'T');
  /* 179a */
  const keys = Array.from({ length: 1000 }, (_, i) => 'articles~n-' + i + '-' + (i * 7919 % 1000));
  const run = () => on(T, (ks) => ks.map((k) => _pkOf(k)), keys);
  const a1 = await run();
  await T.page.reload({ waitUntil: 'domcontentloaded' }); await sleep(1500);
  const a2 = await run();
  check(JSON.stringify(a1) === JSON.stringify(a2) && a1.every((x) => /^\d+$/.test(x) && +x < 256), '179a _pkOf gives the same pack for 1,000 keys after a reload');
  const sp = await on(T, () => { const c = {}; for (let i = 0; i < 30000; i++) { const p = _pkOf('articles~n-' + (1700000000000 + i * 37) + '-' + i); c[p] = (c[p] || 0) + 1; } const v = Object.values(c); return { n: v.length, max: Math.max(...v), avg: 30000 / 256 }; });
  check(sp.n === 256 && sp.max <= 3 * sp.avg, `179a spread: 30,000 keys fill ${sp.n} packs, the largest holds ${sp.max} (average ${sp.avg.toFixed(0)})`);
  check(await on(T, () => _pkOf('_head~0') === 'h' && (() => { const off = _pkOn() === false; delete window.__pkOn; const v = _pkOn(); window.__pkOn = false; return off && v === true; })()), '179a the head is "h" and the switch is ON (v07.00; it was OFF until then)');
  /* 179b */
  const rt = (noCs) => on(T, async (noCs) => {
    if (noCs) { window.__csSave = window.CompressionStream; window.__dsSave = window.DecompressionStream; delete window.CompressionStream; delete window.DecompressionStream; }
    try {
      const r = {}; for (let i = 0; i < 2000; i++) r['articles~n-' + i] = { c: 'articles', id: 'n-' + i, sig: 's' + i, o: i, j: JSON.stringify({ id: 'n-' + i, title: 'Note ' + i + ' ünïcode ✓', content: '<p>The quick brown fox jumps over the lazy dog, note number ' + i + ' of the notebook.</p>'.repeat(3) }), t: i % 2 ? null : 1700000000000 + i, b: '06.25' };
      const body = { v: 1, r }, enc = await _pkEnc(body), back = await _pkDec(enc);
      return { same: JSON.stringify(back) === JSON.stringify(body), form: enc.z !== undefined ? 'z' : 'j', ratio: _pkEncSize(enc) / JSON.stringify(body).length };
    } finally { if (noCs) { window.CompressionStream = window.__csSave; window.DecompressionStream = window.__dsSave; } }
  }, noCs);
  const g = await rt(false), j = await rt(true);
  check(g.same && g.form === 'z', '179b gzip form: 2,000 entries round-trip byte for byte');
  check(g.ratio <= 0.4, `179b the gzip form is ${(g.ratio * 100).toFixed(0)}% of the JSON (≤ 40%)`);
  check(j.same && j.form === 'j', '179b without CompressionStream: the {j} form round-trips');
  /* 179c */
  const mg = await on(T, () => {
    const old = { v: 1, r: { 'a~1': { c: 'a', id: '1', sig: 'x', j: '{}', t: 1000 }, 'a~2': { c: 'a', id: '2', sig: 'y', j: '{}', t: null }, 'a~3': { c: 'a', id: '3', sig: 'z', j: '{}', t: null } } };
    const snap = JSON.stringify(old);
    const out = _pkMerge(old, 5000, { 'a~3': { c: 'a', id: '3', sig: 'z2', j: '{"n":1}' }, 'a~4': { c: 'a', id: '4', sig: 'w', j: '{}' }, 'a~1': null });
    return { out, untouched: JSON.stringify(old) === snap, ks: Object.keys(out.r).sort() };
  });
  const R = mg.out.r;
  check(R['a~2'].t === 5000 && R['a~2'].sig === 'y', '179c an entry read with t:null gets the previous pack time');
  check(R['a~3'].t === null && R['a~3'].sig === 'z2' && R['a~4'].t === null, '179c new entries (new or replaced) are t:null');
  check(R['a~1'].gone === true && R['a~1'].sig === 'gone' && R['a~1'].t === null && R['a~1'].id === '1' && R['a~1'].c === 'a' && !('j' in R['a~1']), '179c a null put becomes a gone entry');
  const m2 = await on(T, () => { const o = { v: 1, r: { 'a~1': { c: 'a', id: '1', sig: 'x', j: '{}', t: 1000 }, 'a~2': { c: 'a', id: '2', sig: 'y', j: '{}', t: 2000 } } }; return _pkMerge(o, 9000, { 'a~9': { c: 'a', id: '9', sig: 'q', j: '{}' } }).r; });
  check(m2['a~1'].t === 1000 && m2['a~2'].t === 2000 && m2['a~1'].sig === 'x', '179c old entries keep their own t and are carried over unchanged');
  check(mg.untouched && mg.ks.join() === 'a~1,a~2,a~3,a~4', '179c the old body is not changed in place');
  /* 179d */
  const fit = await on(T, async () => {
    const rnd = (n) => { let s = ''; const c = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; for (let i = 0; i < n; i++) s += c[Math.floor(Math.random() * c.length)]; return s; };
    const mkb = (n, sz) => { const r = {}; for (let i = 0; i < n; i++) r['articles~' + i] = { c: 'articles', id: String(i), sig: 's' + i, j: rnd(sz), t: null }; return { v: 1, r }; };
    const small = await _pkFit(mkb(10, 1000));
    const big = mkb(30, 60000); big.r['articles~big'] = { c: 'articles', id: 'big', sig: 'b', j: rnd(500000), t: null };
    const raw = _pkEncSize(await _pkEnc(big));
    const f = await _pkFit(big), size = _pkEncSize(await _pkEnc(f.body));
    const biggest = Object.keys(big.r).sort((a, b) => big.r[b].j.length - big.r[a].j.length)[0];
    return { smallSpill: small.spill.length, raw, size, spill: f.spill, biggest, left: Object.keys(f.body.r).length, noJ: f.spill.every((k) => f.body.r[k].j === undefined && f.body.r[k].sp === true) };
  });
  check(fit.smallSpill === 0, '179d a body under the limit spills nothing');
  check(fit.raw > 900000 && fit.size <= 900000 && fit.spill.length > 0 && fit.spill[0] === fit.biggest && fit.noJ && fit.left === 31, `179d an oversize body (${fit.raw} bytes) spills ${fit.spill.length} largest entries first and then fits (${fit.size} bytes)`);
  /* 179e — v07.00: ON as shipped, so this part (an app that never touches a pack) runs with the switch off (set in mk) */
  P = await mk(cloud, 'P');
  await on(T, () => { jebAddItem('jp-idea', 'packs R1a'); DB.theme.fontSize = 16; persist(); });
  await push(cloud, T); await waitSeeded(cloud, T, 120000);
  const t0 = Date.now(); let got = false;
  while (Date.now() - t0 < 60000) { await quiet(cloud, P, 8000); got = await on(P, () => (DB.jeb || []).some((i) => i.text === 'packs R1a')); if (got) break; await sleep(1000); }
  check(got, '179e an ordinary two-device sync works (setup)');
  const st = await Promise.all([T, P].map((d) => on(d, () => JSON.parse(JSON.stringify(_pkStat)))));
  check(st[0].wr.recs > 0 && st[1].rd.recs > 0, `179e recs writes on A (${st[0].wr.recs}) and recs reads on B (${st[1].rd.recs}) are counted`);
  check(st.every((s) => s.rd.packs === 0 && s.wr.packs === 0), '179e both pack counters are exactly 0');
  const row = await on(P, () => _syncDiagnosticsHTML());
  check(/Cloud reads\/writes this session/.test(row) && new RegExp('recs ' + st[1].rd.recs + ' · packs 0').test(row), '179e the 🩺 row shows the four numbers');
  const packDocs = [...cloud.store.keys()].filter((k) => k.includes('/packs/') || k.includes('packs/'));
  check(packDocs.length === 0, '179e no doc under packs/ exists in the cloud');
  /* 179f */
  for (const [w, h] of [[390, 844], [820, 1180], [1440, 900]]) {
    await T.page.setViewportSize({ width: w, height: h }); await sleep(300);
    const m = await on(T, () => { openSyncModal(); const d = document.getElementById('sync-diag'); const rows = d ? d.innerText : ''; const o = { has: /Cloud reads\/writes this session/.test(rows), sw: document.documentElement.scrollWidth, iw: window.innerWidth, dw: d ? d.scrollWidth : 0, dc: d ? d.clientWidth : 0 }; closeSyncModal(); return o; });
    check(m.has && m.sw <= m.iw && m.dw <= m.dc + 1, `179f at ${w}px the 🩺 row shows and nothing scrolls sideways (page ${m.sw}/${m.iw}, box ${m.dw}/${m.dc})`);
  }
  errs.push(...T.errors, ...P.errors);
} catch (e) { check(false, 'threw: ' + String(e && e.message || e).split('\n')[0]); }
check(errs.length === 0, '179f no page errors', errs.slice(0, 3).join(' · '));
await browser.close(); srv.close && srv.close();
const fails = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - fails}/${results.length} passed${fails ? ', ' + fails + ' FAILED' : ''}`);
process.exit(fails ? 1 : 0);
