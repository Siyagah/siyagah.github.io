#!/usr/bin/env node
/* tools/folder-place-j229.mjs — J229 (block 190): a folder moved to another section (or under another folder) stays moved when a device that had
   not seen the move saves its old copy of the folder later (a renumbering, a rename, a colour). Two devices on the stand-in cloud: the computer
   (A) moves while the tablet (B) is offline; B then changes its old copy and comes back.
   node tools/folder-place-j229.mjs */
import { playwright, serve, seedDB } from './harness.mjs';
import { makeCloud, addDevice, on, sleep, quiet, waitSeeded, check, results, push } from './s1-fake.mjs';
const pw = await playwright(); const srv = await serve(); const browser = await pw.chromium.launch();
const OLD = '2026-01-01T00:00:00.000Z';
const seed = seedDB(OLD);
seed.sections = [{ id: 'sec-1', name: 'My Notebooks', order: 0 }, { id: 'sec-w', name: 'MyWorkflow-Data', order: 1 }];
const F = (id, name, order, sectionId, parentId = null) => ({ id, name, order, sectionId, parentId, color: '#FFFFFF', updatedAt: OLD });
seed.folders = [F('f-a', '(01) Alpha', 1, 'sec-1'), F('f-m', '(02) Moved', 2, 'sec-1'), F('f-n', '(03) Nested', 3, 'sec-1'), F('f-c', '(04) Carried', 4, 'sec-1'), F('f-h', '(05) Host', 5, 'sec-1')];
seed.articles.forEach((a) => { a.folderIds = ['f-m']; });
const mk = (cloud, name) => addDevice(browser, srv.base, cloud, name, { width: 1440, height: 900 }, false, seed, { recsOnly: true, builtinOff: true });
const cloud = makeCloud(); let A, B;
const place = (d, id) => on(d, (id) => { const f = DB.folders.find((x) => x.id === id); return f ? [f.parentId || '', f.sectionId || '', f.name.replace(/^\([\d.]+\) /, ''), f.color].join('|') : 'gone'; }, id);
const same = async (id, want, label) => {
  let a, b; const t0 = Date.now();
  while (Date.now() - t0 < 40000) { a = await place(A, id); b = await place(B, id); if (a === want && b === want) break; await sleep(500); }
  check(a === want && b === want, label, `computer ${a} · tablet ${b} · wanted ${want}`);
};
const away = async (fnA, fnB) => {
  B.offline = true;
  await on(A, fnA); await push(cloud, A);
  await sleep(50);
  await on(B, fnB);   /* later than A's move, on the old copy */
  B.offline = false; cloud.reconnect(B);
  await quiet(cloud, B); await quiet(cloud, A);
};
try {
  A = await mk(cloud, 'A'); await push(cloud, A); await waitSeeded(cloud, A, 120000);
  B = await mk(cloud, 'B'); await waitSeeded(cloud, B, 120000); await quiet(cloud, B);
  /* (a) moved to another section; the other device then renumbers every folder */
  await away(() => moveFolderToSec('f-m', 'sec-w'), () => { DB.folders.push({ id: 'f-new', name: 'New one', order: 0, sectionId: 'sec-1', parentId: null, color: '#FFFFFF' }); autoNumberAll(true); });
  await same('f-m', '|sec-w|Moved|#FFFFFF', '190a a folder moved to another section stays there when the other device renumbers its old copy');
  const n = await on(A, () => { const w = DB.folders.filter((f) => !f.parentId && f.sectionId === 'sec-w').length, o = DB.folders.filter((f) => !f.parentId && f.sectionId === 'sec-1').length; return { w, o, notes: DB.articles.filter((x) => x.folderIds.includes('f-m')).length }; });
  check(n.w === 1 && n.o === 5 && n.notes === seed.articles.length, '190a the sections hold what they should, the notes are still in the folder', JSON.stringify(n));
  /* (b) moved under another folder; the other device then changes its colour */
  await away(() => { const f = DB.folders.find((x) => x.id === 'f-n'); f.parentId = 'f-h'; persist(); }, () => { DB.folders.find((x) => x.id === 'f-n').color = '#ff0000'; persist(); });
  await same('f-n', 'f-h|sec-1|Nested|#ff0000', '190b a folder moved inside another stays inside, and the other device\'s colour is kept too');
  /* (c) moved, the other device renames it */
  await away(() => moveFolderToSec('f-c', 'sec-w'), () => { DB.folders.find((x) => x.id === 'f-c').name = '(04) Carried renamed'; persist(); });
  await same('f-c', '|sec-w|Carried renamed|#FFFFFF', '190c a move and a later rename on the other device are both kept');
  /* (d) a later move, made after seeing the first, wins */
  await on(B, () => moveFolderToSec('f-c', 'sec-1')); await push(cloud, B);
  await same('f-c', '|sec-1|Carried renamed|#FFFFFF', '190d a later move back, on the tablet, reaches the computer');
  /* (e) nothing that did not move is marked */
  const marks = await on(A, () => DB.folders.filter((f) => f.placedAt).map((f) => f.id).sort().join(','));
  check(marks === 'f-c,f-m,f-n', '190e only the folders that moved carry the mark', marks);
  const errs = [...A.errors, ...B.errors];
  check(errs.length === 0, 'no page errors', errs.slice(0, 3).join(' · '));
} catch (e) { check(false, 'threw: ' + String(e && e.message || e).split('\n')[0]); }
await browser.close(); srv.close?.(); srv.server?.close();
const ok = results.filter((r) => r.ok).length;
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
