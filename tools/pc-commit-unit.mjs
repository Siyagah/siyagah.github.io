/* tools/pc-commit-unit.mjs — sync review (Dec 2026): the device-copy manifest commit (_pcCommit) and sweep (_pcSweep) cut out of index.html and run
   against fake-indexeddb, no browser. Cases 7 and 8 are the J201 race when a Web Lock was given up (a frozen tab held it).
   Run: (cd /tmp && npm i --no-save fake-indexeddb@6) then link /tmp/node_modules next to a copy of this file, or run it from a folder that has it:
   node tools/pc-commit-unit.mjs index.html   → "16/16 passed" */
import 'fake-indexeddb/auto';
import fs from 'node:fs'; import vm from 'node:vm';
const src = fs.readFileSync(process.argv[2], 'utf8');
const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error('marker ' + a); return src.slice(i, j); };
const code = cut('function _pcTx(db,fn){', 'let _pcBad=0;') + cut('let _pcSkip=0;', 'function _pcEndsThere(') + cut('async function _pcSweep(ownGen){', '/* the device copy, whichever layout');
const ctx = { window: {}, indexedDB, IDBKeyRange, _PC_MANIFEST: 'notebook-pieces', _PC_PREFIX: 'nbp:', IDB_STORE: 's', _ljHoldOpen() {}, isFinite, Promise, Error, Array, console };
vm.createContext(ctx);
vm.runInContext(code + '\nthis._pcCommit=_pcCommit; this._pcSweep=_pcSweep;', ctx);
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
let n = 0;
const open = () => new Promise((res, rej) => { const r = indexedDB.open('t' + (n++), 1); r.onupgradeneeded = () => r.result.createObjectStore('s'); r.onsuccess = () => res(r.result); r.onerror = rej; });
const tx = (db, fn) => new Promise((res, rej) => { const t = db.transaction('s', 'readwrite'); const s = t.objectStore('s'); const out = fn(s); t.oncomplete = () => res(out && out.result); t.onerror = rej; });
const get = (db, k) => new Promise(res => { const t = db.transaction('s'); const r = t.objectStore('s').get(k); r.onsuccess = () => res(r.result); });
const keysOf = (db) => new Promise(res => { const t = db.transaction('s'); const r = t.objectStore('s').getAllKeys(); r.onsuccess = () => res(r.result); });
const mk = (gen, np = 3) => { const keys = []; for (let i = 0; i < np; i++) keys.push('nbp:' + gen + ':' + i); return { v: 1, gen: String(gen), seq: gen, keys, order: [], pcs: keys.map(() => ({ c: '', n: 0, l: 1 })), chars: 1, at: 0 }; };
const writePieces = (db, m) => tx(db, s => m.keys.forEach(k => s.put({ c: '', s: '1', n: 0 }, k)));
ctx._idbOpen = null;
// 1 normal
{ const db = await open(); const m = mk(100); await writePieces(db, m); const r = await ctx._pcCommit(db, m); ok(r === 'put', '1 put'); ok((await get(db, 'notebook-pieces')).gen === '100', '1 manifest is ours'); }
// 2 one of our pieces missing
{ const db = await open(); const old = mk(50); await writePieces(db, old); await tx(db, s => s.put(old, 'notebook-pieces'));
  const m = mk(100); await writePieces(db, m); await tx(db, s => s.delete(m.keys[0])); const r = await ctx._pcCommit(db, m);
  ok(r === 'missing', '2 missing'); ok((await get(db, 'notebook-pieces')).gen === '50', '2 old whole manifest kept'); }
// 3 newer whole manifest present
{ const db = await open(); const nw = mk(200); await writePieces(db, nw); await tx(db, s => s.put(nw, 'notebook-pieces'));
  const m = mk(100); await writePieces(db, m); const r = await ctx._pcCommit(db, m);
  ok(r === 'newer', '3 newer'); ok((await get(db, 'notebook-pieces')).gen === '200', '3 newer manifest kept');
  ctx._idbOpen = async () => db; await ctx._pcSweep(100); const ks = await keysOf(db);
  ok(!ks.some(k => String(k).startsWith('nbp:100:')) && nw.keys.every(k => ks.includes(k)), '3 sweep removed our older pieces, kept the newer'); }
// 4 newer manifest that is damaged
{ const db = await open(); const nw = mk(200); await writePieces(db, nw); await tx(db, s => { s.put(nw, 'notebook-pieces'); s.delete(nw.keys[0]); });
  const m = mk(100); await writePieces(db, m); const r = await ctx._pcCommit(db, m);
  ok(r === 'put', '4 put over a damaged newer manifest'); ok((await get(db, 'notebook-pieces')).gen === '100', '4 ours'); }
// 5 newer manifest of the wrong shape
{ const db = await open(); await tx(db, s => s.put({ gen: '300', keys: ['nbp:300:0'] }, 'notebook-pieces'));
  const m = mk(100); await writePieces(db, m); ok(await ctx._pcCommit(db, m) === 'put', '5 put over a newer manifest of the wrong shape'); }
// 6 older whole manifest
{ const db = await open(); const o = mk(50); await writePieces(db, o); await tx(db, s => s.put(o, 'notebook-pieces'));
  const m = mk(100); await writePieces(db, m); ok(await ctx._pcCommit(db, m) === 'put', '6 put over an older manifest'); }
// 7 the race: A (gen 100) wrote pieces; B (gen 200, lock given up) writes, commits, sweeps; A then commits
{ const db = await open(); ctx._idbOpen = async () => db; const A = mk(100, 4), B = mk(200, 4);
  await writePieces(db, { keys: A.keys.slice(0, 2) });
  await writePieces(db, B); ok(await ctx._pcCommit(db, B) === 'put', '7 B commits'); await ctx._pcSweep(200);
  await writePieces(db, { keys: A.keys.slice(2) });
  const r = await ctx._pcCommit(db, A); ok(r === 'newer', '7 A sees the newer whole manifest and does not overwrite it (' + r + ')');
  const m = await get(db, 'notebook-pieces'); const ks = await keysOf(db);
  ok(m.gen === '200' && m.keys.every(k => ks.includes(k)), '7 the copy is whole afterwards'); }
// 8 the race the other way: A commits first with B's pieces swept... B (older) after A newer swept B
{ const db = await open(); ctx._idbOpen = async () => db; const A = mk(300, 3), B = mk(200, 3);
  await writePieces(db, { keys: B.keys.slice(0, 1) }); await writePieces(db, A); await ctx._pcCommit(db, A); await ctx._pcSweep(300);
  await writePieces(db, { keys: B.keys.slice(1) });
  ok(await ctx._pcCommit(db, B) === 'newer', '8 older writer B leaves the newer whole manifest alone'); const m = await get(db, 'notebook-pieces'); ok(m.gen === '300', '8 manifest is A'); }
console.log(`${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
