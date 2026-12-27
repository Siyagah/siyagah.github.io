/* J208 measurement (not a check): the packs at the owner's scale. A computer keeps the packs; a phone and a tablet, both new, read the whole notebook at the same time with the
   shipped daily shares; then all three edit together. node claude/j208/scale.mjs [notes=30000] [chars=4000]   PK=0 = the ordinary per-note read (for comparison; its share is lifted) */
import { playwright, serve, seedDB } from '../../tools/harness.mjs';
import { makeCloud, addDevice, on, sleep, NB } from '../../tools/s1-fake.mjs';
const N = +(process.argv[2] || 30000), SZ = +(process.argv[3] || 4000), PK = process.env.PK !== '0', TH = +(process.env.THROTTLE || 4), CAP = +(process.env.HEAPMAX || 0);
const T0 = Date.now(), log = (...a) => console.log(((Date.now() - T0) / 1000).toFixed(0).padStart(4) + ' s ', ...a);
const pw = await playwright(), srv = await serve(), browser = await pw.chromium.launch(), bB = CAP ? await pw.chromium.launch({ args: ['--js-flags=--max-old-space-size=' + CAP] }) : browser;
const cloud = makeCloud(), empty = () => { const s = seedDB(); s.articles = []; s.folders = []; return s; };
const waitFor = async (fn, ms, d, a) => { const t = Date.now(); while (Date.now() - t < ms) { if (await on(d, fn, a).catch(() => false)) return true; await sleep(250); } return false; };
const PROBE = `window.__lt=[]; window.__first=0; window.__t0=performance.now(); new PerformanceObserver(l=>l.getEntries().forEach(e=>window.__lt.push([Math.round(e.startTime),Math.round(e.duration)]))).observe({entryTypes:['longtask']}); setInterval(()=>{ try{ if(!window.__first&&DB.articles.length) window.__first=performance.now(); }catch(e){} },50);`;
const mk = (b, name, w, h, init, thr) => addDevice(b, srv.base, cloud, name, { width: w, height: h }, w < 1000, empty(), { builtinOff: true, init: PROBE + `window.__pkOn=${PK};window.__pkFirstMs=99999999;` + init, throttle: thr });
/* the notebook: written straight into the stand-in cloud in the app's own form (sig, text), times 40 ms apart, the head newest */
{ const p = await addDevice(browser, srv.base, makeCloud(), 'S', { width: 1440, height: 900 }, false, empty(), { builtinOff: true }); const base = Date.now() - 7200000; let i = 0;
  for (let from = 0; from < N; from += 1500) {
    const rows = await on(p, ([from, to, SZ, last]) => { const W = 'the of note আমি বই folder water river travel idea light family school garden letter money plan week music road paper house story winter market friend doctor recipe'.split(' '), t = '2026-12-20T00:00:00.000Z';
      DB.articles = []; DB.folders = []; if (!from) for (let j = 0; j < 500; j++) DB.folders.push({ id: 'mf' + j, name: 'Folder ' + j, parentId: j > 40 ? 'mf' + (j % 40) : null, order: j, sectionId: (DB.sections[0] || {}).id, updatedAt: t });
      for (let k = from; k < to; k++) { let c = ''; const n = SZ * (0.3 + 1.4 * Math.random()); while (c.length < n) c += W[Math.random() * W.length | 0] + (Math.random() < 0.05 ? Math.random().toString(36).slice(2, 8) : '') + ' '; DB.articles.push({ id: 'mn' + k, title: 'Note ' + k, content: '<p>' + c + '</p>', folderIds: ['mf' + (k % 500)], tags: [], createdAt: t, updatedAt: t, kind: 'general' }); }
      const o = []; _s1Snap(DB).forEach((r, key) => { if (/^(articles|folders)~/.test(key) || last) o.push([key, { c: r.c, id: r.id, sig: r.sig, o: r.c === 'articles' ? from + (r.o || 0) : r.o, j: r.json, b: '07.00' }]); }); return o; }, [from, Math.min(N, from + 1500), SZ, from + 1500 >= N]);
    rows.sort((a, b) => (a[0] === '_head~0') - (b[0] === '_head~0')); for (const [k, d] of rows) { const ms = base + i++ * 40; cloud.store.set(NB + '/recs/' + k, { ...d, ver: ms, at: { __ts: [Math.floor(ms / 1000), (ms % 1000) * 1e6] } }); cloud.ver.set(NB + '/recs/' + k, 1); }
  }
  cloud.store.set(NB, { n: 0, ver: Date.now(), g: 'x', deviceUpdatedAt: Date.now(), s1c: '04.90', s1o: 0, s1fb: 0 }); await p.ctx.close(); log(`the cloud holds ${i} records, ${Math.round([...cloud.store.values()].reduce((a, d) => a + ((d.j && d.j.length) || 0), 0) / 1048576)} M characters`); }
const readsOf = (dev, from = 0) => { const r = cloud.reads.slice(from).filter((x) => x.dev === dev), c = (re) => r.filter((x) => re.test(x.p)).length; return { packs: c(/\/packs\//), parts: c(/parts\//), rows: (cloud.pageLog || []).filter((x) => x.dev === dev).reduce((a, x) => a + x.n, 0), heads: c(/recs\/_head~0/) }; };
const settled = (d, ms = 900000) => waitFor((n) => _s1RdCaught && !_s1RepUnmerged && !_pullInFlight && !_pushInFlight && !_syncPushTimer && !_s1Busy && DB.articles.length >= n, ms, d, N - 5);
const lt = (d, from = 0) => on(d, (from) => { const l = window.__lt.filter((x) => x[0] >= from).map((x) => x[1]).sort((a, b) => b - a); return { longest: l.slice(0, 4), over200: l.filter((x) => x > 200).length }; }, from);
const report = async (d) => { const x = await on(d, () => ({ first: Math.round(window.__first - window.__t0), whole: _pkStat.whole, listened: _pkStat.rd.recs, notes: DB.articles.length })); log(d.name, JSON.stringify({ ...x, reads: readsOf(d.name), ...(await lt(d)) })); };
const pace = async (d) => { const t = Date.now(); const ok = await settled(d); log(d.name, ok ? 'has the whole notebook after ' + Math.round((Date.now() - t) / 1000) + ' s' : 'NOT settled'); await report(d); };
if (PK) {
  const A = await mk(browser, 'A', 1440, 900, 'window.__bigReads=1e6;', 0); await pace(A); const w0 = cloud.log.length;
  const t = await on(A, () => performance.now()), t1 = Date.now(); let ok = false; for (let i = 0; i < 5 && !ok; i++) { ok = await on(A, () => _pkKeep({ force: true })); if (!ok) { log('keeper:', await on(A, () => _pkStat.keep)); await sleep(2000); } }
  const pd = cloud.log.slice(w0).filter((x) => /\/packs\//.test(x.p)); log('A kept the packs:', ok, Math.round((Date.now() - t1) / 1000) + ' s,', pd.length, 'writes, largest', Math.round(Math.max(...pd.map((x) => x.bytes)) / 1024), 'KB, all', Math.round(pd.reduce((a, x) => a + x.bytes, 0) / 1048576), 'MB', JSON.stringify(await lt(A, t)));
  globalThis.A = A;
}
const big = PK ? '' : 'window.__bigReads=1e6;', crash = (d) => d.page.on('crash', () => { log(d.name + ' CRASHED: out of memory with a cap of ' + CAP + ' MB'); process.exit(3); });
const pend = [mk(bB, 'phone', 390, 844, big, TH), ...(PK && !CAP ? [mk(browser, 'tablet', 820, 1180, big, TH)] : [])]; const ds = await Promise.all(pend); ds.forEach(crash); await Promise.all(ds.map(pace));
if (PK && !CAP) {
  const all = [A, ...ds]; const f0 = cloud.reads.length, l0 = cloud.log.length;
  for (let r = 0; r < 5; r++) await Promise.all(all.map((d, i) => on(d, ([r, i]) => { const a = DB.articles.find((x) => x.id === 'mn' + (r * 10 + i)); a.title = 'Edited ' + r + i; a.updatedAt = new Date().toISOString(); persist(); }, [r, i])));
  await on(A, () => { trashArt('mn777'); }); await sleep(4000); for (const d of all) await settled(d);
  const sum = (d) => on(d, async () => { const s = JSON.stringify([DB.articles.map((x) => x.id + x.title + x.updatedAt + x.content.length).sort(), DB.folders.map((x) => x.id + x.name).sort()]); const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [DB.articles.length, DB.articles.filter((x) => /^Edited/.test(x.title)).length, [...new Uint8Array(h)].slice(0, 6).join('.')].join(' / '); });
  let s; for (let k = 0; k < 30; k++) { s = await Promise.all(all.map(sum)); if (new Set(s).size === 1) break; await sleep(1000); }
  log('three devices edited together:', new Set(s).size === 1 ? 'the same' : 'DIFFERENT', s.join('  |  '), '· writes', cloud.log.length - l0, '· pack reads since', cloud.reads.slice(f0).filter((x) => /packs/.test(x.p)).length);
}
log('errors:', [...(globalThis.A ? [A] : []), ...ds].flatMap((d) => d.errors).slice(0, 3).join(' | ') || 'none');
await browser.close(); process.exit(0);
