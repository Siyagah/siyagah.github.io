#!/usr/bin/env node
/* tools/sync-packs-j208.mjs — J208 R1 (block 179): the per-note cloud copy in PACKS (`notebooks/{nb}/packs/{h|0..255}`), switched on only by window.__pkOn.
   179a pack round-trip, _pkOf stable · 179b two devices (edit, delete, folder move) · 179c two notes in ONE pack edited at once · 179d the measurement
   (30,000 records read whole; an 8,000-note import) · 179e packs OFF: nothing pack-shaped is written or read · 179f a pack over 900 KB spills to recparts; no CompressionStream → `j`.
   node tools/sync-packs-j208.mjs [--off]   --off: the packs switch stays off (the pack assertions must then FAIL; 179e still passes) */
import { playwright, serve, seedDB } from './harness.mjs';
import { makeCloud, addDevice, on, sleep, quiet, waitSeeded, check, results, push, NB, assembleEquals } from './s1-fake.mjs';
import { gzipSync } from 'node:zlib';
const argv = process.argv.slice(2), OFF = argv.includes('--off');
const pw = await playwright(); const srv = await serve(); const browser = await pw.chromium.launch();
const PK = OFF ? '' : 'window.__pkOn = true;';
const mk = (cloud, name, init = '', seed = seedDB('2026-01-01T00:00:00.000Z'), vp = { width: 1440, height: 900 }) =>
  addDevice(browser, srv.base, cloud, name, vp, false, seed, { recsOnly: true, builtinOff: true, init: PK + init });
const waitFor = async (fn, ms, d, a) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await on(d, fn, a).catch(() => false)) return true; await sleep(250); } return false; };
const fnv = (key) => { if (key === '_head~0') return 'h'; let h = 0x811c9dc5; for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return String(h % 256); };
const packWrites = (cloud, dev, from = 0) => cloud.log.slice(from).filter((o) => o.t === 'set' && o.p.startsWith(NB + '/packs/') && (!dev || o.dev === dev));
const onlyArg = (argv.find((x) => x.startsWith('--only=')) || '').slice(7), want = (t) => !onlyArg || onlyArg.split(',').includes(t);   /* --only=a,b,c,dm,di,e,f */
const errs = [];
try {
  /* 179a */
  if (want('a')) { const cloud = makeCloud(); const A = await mk(cloud, 'A');
    const r = await on(A, async () => {
      const keys = ['_head~0', 'articles~a1', 'folders~f1', 'articles~' + encodeURIComponent('ünï é/1'), 'trash~t9', 'jeb~j1'];
      const of1 = keys.map(_pkOf);
      const recs = { 'articles~a1': { c: 'articles', id: 'a1', sig: 's', j: '{"t":"ünï “q” \u{1F600}"}' }, 'folders~f1': { c: 'folders', id: 'f1', sig: 'g', gone: true } };
      const e = await _pkEnc(recs), back = await _pkDec(e);
      window.__pkNoCS = true; const e2 = await _pkEnc(recs); const back2 = await _pkDec(e2); window.__pkNoCS = false;
      return { keys, of1, same: JSON.stringify(back) === JSON.stringify(recs), z: !!e.z, j2: e2.j != null && !e2.z, same2: JSON.stringify(back2) === JSON.stringify(recs), n: e.n };
    });
    check(r.same && r.z && r.n === 2, '179a a pack encodes to gzip bytes and decodes to the same records');
    check(r.j2 && r.same2, '179a without CompressionStream a pack is a JSON string (j) and round-trips');
    check(JSON.stringify(r.of1) === JSON.stringify(r.keys.map(fnv)) && r.of1[0] === 'h' && r.of1.slice(1).every((x) => +x >= 0 && +x < 256), `179a _pkOf matches the reference hash and the head is 'h' (${r.of1.join(',')})`);
    await A.page.reload({ waitUntil: 'domcontentloaded' }); await sleep(1500);
    const again = await on(A, () => ['articles~a1', 'folders~f1'].map(_pkOf));
    check(JSON.stringify(again) === JSON.stringify(['articles~a1', 'folders~f1'].map(fnv)), '179a _pkOf is the same after a reload');
    errs.push(...A.errors); await A.ctx.close(); }
  /* 179b */
  if (want('b')) { const cloud = makeCloud(); const A = await mk(cloud, 'A'); await on(A, () => { persist(); flushPendingPush(); });
    check(await waitSeeded(cloud, A, 90000), '179b A seeded the cloud');
    const B = await mk(cloud, 'B', '', seedDB('2026-01-01T00:00:00.000Z'));
    check(packWrites(cloud, 'A').length > 0, '179b A wrote packs');
    await on(A, () => { const a = DB.articles.find((x) => x.id === 'a1'); a.title = 'Edited on A'; a.updatedAt = new Date().toISOString(); persist(); });
    check(await waitFor(() => (DB.articles.find((x) => x.id === 'a1') || {}).title === 'Edited on A', 40000, B), '179b a note edited on A arrives on B');
    await on(A, () => { trashArt('a3'); });
    check(await waitFor(() => !DB.articles.some((x) => x.id === 'a3'), 40000, B), '179b a deleted note is deleted on B');
    await on(B, () => { const f = DB.folders.find((x) => x.id === 'f2'); f.sectionId = 'sec-2'; DB.sections.push({ id: 'sec-2', name: 'Two', order: 1, updatedAt: new Date().toISOString() }); f.updatedAt = new Date().toISOString(); persist(); });
    check(await waitFor(() => (DB.folders.find((x) => x.id === 'f2') || {}).sectionId === 'sec-2', 40000, A), '179b a folder moved on B (sectionId) arrives on A');
    await quiet(cloud, A); await quiet(cloud, B);
    const ra = await A.page.evaluate(() => JSON.stringify([DB.articles.map((x) => [x.id, x.title]).sort(), DB.folders.map((x) => [x.id, x.sectionId]).sort()]));
    const rb = await B.page.evaluate(() => JSON.stringify([DB.articles.map((x) => [x.id, x.title]).sort(), DB.folders.map((x) => [x.id, x.sectionId]).sort()]));
    check(ra === rb, '179b both devices end with the same notes and folders');
    errs.push(...A.errors, ...B.errors); await A.ctx.close(); await B.ctx.close(); }
  /* 179c: two ids that hash to the same pack, edited at the same moment */
  if (want('c')) { let x = 'c0', y = null; for (let i = 1; i < 5000 && !y; i++) if (fnv('articles~c' + i) === fnv('articles~c0')) y = 'c' + i;
    const seed = seedDB('2026-01-01T00:00:00.000Z'); const now = '2026-01-01T00:00:00.000Z';
    [x, y].forEach((id) => seed.articles.push({ id, title: 'T ' + id, content: '<p>' + id + '</p>', folderIds: ['f1'], tags: [], createdAt: now, updatedAt: now, kind: 'general' }));
    const cloud = makeCloud(); const A = await mk(cloud, 'A', '', seed); await on(A, () => { persist(); flushPendingPush(); });
    check(await waitSeeded(cloud, A, 90000), '179c seeded'); const B = await mk(cloud, 'B', '', JSON.parse(JSON.stringify(seed)));
    await sleep(2500); const w0 = cloud.log.length;
    await Promise.all([on(A, (id) => { const a = DB.articles.find((q) => q.id === id); a.title = 'A edit'; a.updatedAt = new Date().toISOString(); persist(); }, x),
      on(B, (id) => { const a = DB.articles.find((q) => q.id === id); a.title = 'B edit'; a.updatedAt = new Date().toISOString(); persist(); }, y)]);
    const both = (d) => waitFor(([i, j]) => { const t = (id) => (DB.articles.find((q) => q.id === id) || {}).title; return t(i) === 'A edit' && t(j) === 'B edit'; }, 60000, d, [x, y]);
    check(await both(A) && await both(B), `179c two notes in the SAME pack (${x}, ${y}: pack ${fnv('articles~' + x)}) edited at once: both survive on both devices`);
    check(packWrites(cloud, null, w0).length >= 2, '179c each device wrote the pack (a transaction each)');
    errs.push(...A.errors, ...B.errors); await A.ctx.close(); await B.ctx.close(); }
  /* 179d the measurement */
  if (want('dm') || want('di')) { const n = 30000, nf = Math.round(n / 28), now = new Date().toISOString(), base = Date.now() - 3600000;
    const build = (asPacks) => {
      const cloud = makeCloud(); const recs = []; let i = 0;
      const put = (c, id, obj) => { const j = JSON.stringify(obj); const ms = base + i * 40; recs.push([c + '~' + encodeURIComponent(id), { c, id, sig: j.length + ':' + (i * 2654435761 >>> 0).toString(36), ver: ms, b: '06.04', o: i, j }, ms]); i++; };
      put('_head', '0', { theme: { preset: 'forest', custom: {} }, globalTags: [], jebPockets: [], jeb: [] });
      for (let k = 0; k < nf; k++) put('folders', 'j208-f' + k, { id: 'j208-f' + k, name: 'Folder ' + k, parentId: null, order: k, sectionId: 'sec-1', updatedAt: now });
      for (let k = nf; k < n; k++) put('articles', 'j208-n' + k, { id: 'j208-n' + k, title: 'Note ' + k, content: '<p>text ' + k + ' ' + 'lorem ipsum dolor sit amet '.repeat(8) + '</p>', folderIds: ['j208-f' + (k % nf)], tags: [], createdAt: now, updatedAt: now, kind: 'general' });
      if (!asPacks) { recs.forEach(([key, body, ms]) => cloud.store.set(`${NB}/recs/${key}`, { ...body, at: { __ts: [Math.floor(ms / 1000), (ms % 1000) * 1e6] } })); return cloud; }
      const by = new Map(); recs.forEach(([key, body, ms]) => { const k = key === '_head~0' ? '_head~0' : key; const p = fnv(k); if (!by.has(p)) by.set(p, { o: {}, ms: 0 }); const e = by.get(p); e.o[k] = body; e.ms = Math.max(e.ms, ms); });
      let q = 0; by.forEach((e, p) => { const ms = base + 3600000 / 2 + q++ * 40; cloud.store.set(`${NB}/packs/${p}`, { z: { __bytes: gzipSync(Buffer.from(JSON.stringify(e.o))).toString('base64') }, n: Object.keys(e.o).length, at: { __ts: [Math.floor(ms / 1000), (ms % 1000) * 1e6] }, b: '07.00', v: 1 }); });
      return cloud; };
    const empty = () => { const e = seedDB(); e.folders = []; e.articles = []; e.sections = []; return e; };
    const readWhole = async (cloud, init) => { const d = await addDevice(browser, srv.base, cloud, 'R', { width: 1440, height: 900 }, false, empty(), { recsOnly: true, builtinOff: true, init });
      const ok = await waitFor((k) => DB.articles.length >= k && !!_s1Stat.rd && _s1Stat.rd.on && _s1RdCaught, 900000, d, n - nf - 5);
      const reads = d.docReads || 0, notes = await on(d, () => DB.articles.length); errs.push(...d.errors); await d.ctx.close(); return { ok, reads, notes }; };
    if (want('dm')) {
    const off = await readWhole(build(false), '');
    console.log(`         packs OFF: a fresh device read ${off.notes} notes with ${off.reads} cloud reads`);
    const pk = await readWhole(build(true), 'window.__pkOn = true;');
    console.log(`         packs ON:  a fresh device read ${pk.notes} notes with ${pk.reads} cloud reads`);
    check(pk.ok && pk.reads <= 300, `179d a fresh device reads a 30,000-record notebook whole in ${pk.reads} reads (≤ 300; packs off: ${off.reads})`);
    }
    if (want('di')) {
    /* the import */
    const cloud = makeCloud(); const A = await mk(cloud, 'A'); await on(A, () => { persist(); flushPendingPush(); });
    await waitSeeded(cloud, A, 90000); const B = await mk(cloud, 'B'); await sleep(3000); await quiet(cloud, B);
    const r0 = B.docReads || 0, w0 = cloud.log.length, q0 = B.qChangeLog.length;
    await on(A, () => { const t = new Date().toISOString(), L = []; for (let i = 0; i < 8000; i++) L.push({ id: 'imp' + i, title: 'Imported ' + i, content: '<p>imported body ' + i + '</p>', folderIds: ['f1'], tags: [], createdAt: t, updatedAt: t, kind: 'general' }); DB.articles = DB.articles.concat(L); persist(); flushPendingPush(); });
    const got = await waitFor(() => DB.articles.filter((x) => String(x.id).startsWith('imp')).length === 8000, 240000, B);
    await quiet(cloud, A, 60000); await quiet(cloud, B, 60000);
    const wr = packWrites(cloud, 'A', w0).length, rr = (B.docReads || 0) - r0, recW = cloud.log.slice(w0).filter((o) => o.t === 'set' && o.p.includes('/recs/')).length;
    { const ids = B.qChangeLog.slice(q0).map((c) => c.id), u = new Set(ids); console.log(`         B listener deliveries: ${ids.length} (${u.size} distinct packs; repeats: ${[...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))].slice(0, 6).join(',')}); other reads: ${rr - ids.length}; reader restarts ${await on(B, () => _s1RdGen)}; err ${JSON.stringify(await on(B, () => _s1Stat.rd.err))}`); const ch = B.qChangeLog.slice(q0); const rep = ch.filter((c, i) => ch.findIndex((x) => x.id === c.id) !== i).slice(0, 3); console.log('         repeat samples', JSON.stringify(rep), JSON.stringify(ch.filter((c) => rep[0] && c.id === rep[0].id))); }
    console.log(`         import of 8,000 notes: A wrote ${wr} packs (${recW} rec docs), B read ${rr} docs (B wrote ${cloud.log.slice(w0).filter((o) => o.t === 'set' && o.dev === 'B').length}; A's later pushes ${packWrites(cloud, 'A', w0).length - new Set(packWrites(cloud, 'A', w0).map((o) => o.p)).size} repeats)`);
    const dl = B.qChangeLog.slice(q0).map((c) => c.id), distinct = new Set(dl).size;
    check(got && wr <= 260 && distinct <= 260 && dl.length <= 300, `179d an import of 8,000 notes: ${wr} writes on A (≤ 260), ${distinct} distinct packs / ${dl.length} deliveries read by B's listener (≤ 260 / ≤ 300; ${rr} counting every other read the app made meanwhile), all 8,000 arrived`);
    errs.push(...A.errors, ...B.errors); await A.ctx.close(); await B.ctx.close(); }
    }
  /* 179e packs OFF */
  if (want('e')) { const cloud = makeCloud(); const A = await addDevice(browser, srv.base, cloud, 'A', { width: 1440, height: 900 }, false, seedDB('2026-01-01T00:00:00.000Z'), { recsOnly: true, builtinOff: true });
    await on(A, () => { persist(); flushPendingPush(); }); await waitSeeded(cloud, A, 90000);
    const B = await addDevice(browser, srv.base, cloud, 'B', { width: 1440, height: 900 }, false, seedDB('2026-01-01T00:00:00.000Z'), { recsOnly: true, builtinOff: true });
    await on(A, () => { const a = DB.articles.find((x) => x.id === 'a1'); a.title = 'Off edit'; a.updatedAt = new Date().toISOString(); persist(); });
    const got = await waitFor(() => (DB.articles.find((x) => x.id === 'a1') || {}).title === 'Off edit', 40000, B);
    await quiet(cloud, A); await quiet(cloud, B);
    const touched = [...cloud.store.keys()].filter((k) => k.includes('/packs/')).length, packReads = cloud.reads.filter((x) => x.p.includes('/packs')).length;
    const eq = await assembleEquals(cloud, B);
    check(got && touched === 0 && packReads === 0 && eq.ok, `179e packs off: the edit arrives, no pack doc exists (${touched}), none was read (${packReads}), the cloud assembles to B's notebook${eq.ok ? '' : ' — ' + eq.why}`);
    errs.push(...A.errors, ...B.errors); await A.ctx.close(); await B.ctx.close(); }
  /* 179f */
  if (want('f')) { let x = 'big0', y = null; for (let i = 1; i < 5000 && !y; i++) if (fnv('articles~big' + i) === fnv('articles~big0')) y = 'big' + i;
    const cloud = makeCloud(); const A = await mk(cloud, 'A'); await on(A, () => { persist(); flushPendingPush(); }); await waitSeeded(cloud, A, 90000);
    const B = await mk(cloud, 'B'); await sleep(2000);
    await on(A, ([i, j]) => { const t = new Date().toISOString(); [i, j].forEach((id) => { const u = new Uint8Array(520000); for (let o = 0; o < u.length; o += 65536) crypto.getRandomValues(u.subarray(o, Math.min(u.length, o + 65536))); let s = ''; for (let k = 0; k < u.length; k += 8192) s += String.fromCharCode.apply(null, u.subarray(k, k + 8192)); DB.articles.push({ id: id, title: id, content: '<p>' + btoa(s).slice(0, 690000) + '</p>', folderIds: ['f1'], tags: [], createdAt: t, updatedAt: t, kind: 'general' }); }); persist(); flushPendingPush(); }, [x, y]);
    const both = await waitFor(([i, j]) => [i, j].every((id) => { const a = DB.articles.find((q) => q.id === id); return a && a.content.length > 689000; }), 120000, B, [x, y]);
    await quiet(cloud, A, 60000);
    const pk = cloud.store.get(`${NB}/packs/${fnv('articles~' + x)}`), parts = [...cloud.store.keys()].filter((k) => k.includes('/recparts/articles~big')).length;
    const sz = pk ? Buffer.byteLength(JSON.stringify(pk)) : 0;
    const same = both && await Promise.all([A, B].map((d) => on(d, ([i, j]) => [i, j].map((id) => DB.articles.find((q) => q.id === id).content.length).join(), [x, y]))).then((v) => v[0] === v[1]);
    check(!!pk && sz <= 1048576 && parts > 0 && both && same, `179f two ~650 KB notes in one pack: the pack doc stays under 1 MiB (${sz} bytes), the largest went to recparts (${parts} pieces), both arrived whole on B`);
    errs.push(...A.errors, ...B.errors); await A.ctx.close(); await B.ctx.close();
    /* no CompressionStream: this device writes plain (j) packs; a normal device reads them */
    const cloud2 = makeCloud(); const C = await mk(cloud2, 'C', 'window.__pkNoCS = true;'); await on(C, () => { persist(); flushPendingPush(); }); await waitSeeded(cloud2, C, 90000);
    await on(C, () => { const a = DB.articles.find((q) => q.id === 'a2'); a.title = 'plain pack'; a.updatedAt = new Date().toISOString(); persist(); });
    await quiet(cloud2, C, 30000);
    const pa = cloud2.store.get(`${NB}/packs/${fnv('articles~a2')}`), plain = !!pa && pa.j != null && !pa.z;
    const A2 = await mk(cloud2, 'A2');   /* a device WITH gzip joins after, and reads the plain pack */
    const arrived = await waitFor(() => (DB.articles.find((q) => q.id === 'a2') || {}).title === 'plain pack', 40000, A2);
    check(arrived && plain, `179f a device with no CompressionStream writes a plain (j) pack and a device with gzip reads it (arrived ${arrived}, pack ${pa ? Object.keys(pa).join('/') : 'none'})`);
    errs.push(...A2.errors, ...C.errors); await A2.ctx.close(); await C.ctx.close(); }
} catch (e) { check(false, 'threw: ' + String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
check(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' · '));
await browser.close(); srv.close && srv.close();
const fails = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - fails}/${results.length} passed${fails ? ', ' + fails + ' FAILED' : ''}`);
process.exit(fails ? 1 : 0);
