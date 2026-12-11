/* tools/pc-commit-unit.mjs — sync review (Dec 2026): the device-copy manifest commit (_pcCommit: put only when every named piece is there) and sweep (_pcSweep) cut out of index.html and run
   against fake-indexeddb, no browser. Case 5 is the J201 race when a Web Lock was given up (a frozen tab held it).
   Run: (cd /tmp && npm i --no-save fake-indexeddb@6) then link /tmp/node_modules next to a copy of this file, or run it from a folder that has it:
   node tools/pc-commit-unit.mjs index.html   → "all passed" */
import 'fake-indexeddb/auto';
import fs from 'node:fs'; import vm from 'node:vm';
const src = fs.readFileSync(process.argv[2], 'utf8');
const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error('marker ' + a); return src.slice(i, j); };
const code = cut('function _pcTx(db,fn){', 'let _pcBad=0;') + cut("/* 'put' (every piece named", 'function _pcEndsThere(') + cut('async function _pcSweep(ownGen){', '/* the device copy, whichever layout');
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
// 3 an older whole manifest: ours goes over it, the sweep then removes the older pieces
{ const db = await open(); ctx._idbOpen = async () => db; const o = mk(50); await writePieces(db, o); await tx(db, s => s.put(o, 'notebook-pieces'));
  const m = mk(100); await writePieces(db, m); ok(await ctx._pcCommit(db, m) === 'put', '3 put over an older manifest');
  await ctx._pcSweep(100); const ks = await keysOf(db); ok(!ks.some(k => String(k).startsWith('nbp:50:')) && m.keys.every(k => ks.includes(k)), '3 sweep kept ours, removed the older'); }
// 4 every piece missing (all swept)
{ const db = await open(); const m = mk(100); ok(await ctx._pcCommit(db, m) === 'missing', '4 nothing there: missing'); ok((await get(db, 'notebook-pieces')) === undefined, '4 nothing put'); }
// 5 the race: A (gen 100) wrote 2 of 4 pieces; B (gen 200, lock given up) writes, commits, sweeps; A writes the rest and tries to commit
{ const db = await open(); ctx._idbOpen = async () => db; const A = mk(100, 4), B = mk(200, 4);
  await writePieces(db, { keys: A.keys.slice(0, 2) });
  await writePieces(db, B); ok(await ctx._pcCommit(db, B) === 'put', '5 B commits'); await ctx._pcSweep(200);
  await writePieces(db, { keys: A.keys.slice(2) });
  ok(await ctx._pcCommit(db, A) === 'missing', '5 A finds its first pieces gone and puts nothing');
  const m = await get(db, 'notebook-pieces'); const ks = await keysOf(db);
  ok(m.gen === '200' && m.keys.every(k => ks.includes(k)), '5 the copy is whole afterwards (B)');
  // A then writes once more with a newer number (what _pcWriteRaw does) and commits
  const A2 = mk(300, 4); await writePieces(db, A2); ok(await ctx._pcCommit(db, A2) === 'put', '5 A again with a newer number commits'); await ctx._pcSweep(300);
  const m2 = await get(db, 'notebook-pieces'), ks2 = await keysOf(db); ok(m2.gen === '300' && m2.keys.every(k => ks2.includes(k)) && !ks2.some(k => /^nbp:(100|200):/.test(String(k))), '5 whole, older generations swept'); }
// 6 the race when nothing was swept: A older than B but its pieces intact — A's whole copy is put (no damage), B's pieces left for the next sweep
{ const db = await open(); const A = mk(100, 3), B = mk(200, 3); await writePieces(db, B); await tx(db, s => s.put(B, 'notebook-pieces')); await writePieces(db, A);
  ok(await ctx._pcCommit(db, A) === 'put', '6 A whole: put'); const m = await get(db, 'notebook-pieces'), ks = await keysOf(db); ok(m.keys.every(k => ks.includes(k)), '6 the copy is whole'); }
console.log(`${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
