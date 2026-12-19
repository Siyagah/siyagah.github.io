#!/usr/bin/env node
/* tools/search-scope-j207.mjs — v06.23, J207 (block 177): search in one section or one folder, and filter the results by kind.
   The owner: "Enable global search on particular section and folder, also search result filtering, narrowing down with words".
   node tools/search-scope-j207.mjs

   177a  folder menu ▸ 🔍 Search in this folder (a real right-click / press) opens the 🔍 pop-up set to that folder; "planning" = exactly the
         notes holding it in the folder or its subfolders (worked out from DB here), count line = rows; folder/tag/type groups only inside
   177b  section menu ▸ 🔍 Search in this section: only the notes in that section's folders; ✕ beside the place = everywhere again (all of them)
   177c  "In: … ▾" opens the picker; typing filters it; tapping a folder sets the place; Escape closes it; a section with no folder is not offered
   177d  the kind chips: each chip's number = the size of its group; 📄 Notes shows only notes, 🏷 Tags only tags (counted inside the place only)
   177e  the words still narrow inside a place: "planning land", "planning -village", chips removed one by one
   177f  the side-pane box: the same place picker and chips; a result opened from the pop-up comes back with its place ("Back to search results")
   177g  🏠 Home = everywhere and every kind again; a place that is deleted reads as everywhere
   177h  ≥ 44 px controls on a phone, nothing wider than the screen, the pop-up stays on screen; DB unchanged; no page errors */
import { openApp, report, seedDB } from './harness.mjs';

const r = report('J207 — search in a section or folder, filter by kind');
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function seed() {
  const d = seedDB(); const now = new Date().toISOString();
  d.sections.push({ id: 'sec-2', name: 'Work Section', order: 1, updatedAt: now });
  d.sections.push({ id: 'sec-3', name: 'Empty Section', order: 2, updatedAt: now });
  d.folders.push({ id: 'g1', name: 'Projects Planning', parentId: null, order: 1, sectionId: 'sec-2', updatedAt: now });
  d.folders.push({ id: 'g1a', name: 'Village plans', parentId: 'g1', order: 1, updatedAt: now });
  const mk = (id, title, body, f, tags = []) => d.articles.push({ id, title, content: '<p>' + body + '</p>', folderIds: f, tags, createdAt: now, updatedAt: now, kind: 'general' });
  for (let i = 0; i < 8; i++) mk('p' + i, 'Plan item ' + i, 'planning ' + (i < 4 ? 'land ' : '') + (i % 3 === 0 ? 'village ' : '') + 'text', ['f1'], i < 2 ? ['planningtag'] : []);
  for (let i = 0; i < 5; i++) mk('c' + i, 'Child plan ' + i, 'planning ' + (i < 2 ? 'land' : 'meadow'), ['f1a']);
  for (let i = 0; i < 6; i++) mk('w' + i, 'Work plan ' + i, 'planning ' + (i < 3 ? 'land village' : 'office'), [i < 3 ? 'g1' : 'g1a'], ['planningtag', 'worktag']);
  for (let i = 0; i < 40; i++) mk('x' + i, 'Second folder plan ' + i, 'planning extra', ['f2']);
  mk('both', 'In two folders', 'planning shared', ['f2', 'g1a']);
  return d;
}
/* the oracle: notes holding every word, minus the excluded ones, with a folder inside the place — from DB, not from the app's own code */
const oracle = (p, q, place) => p.evaluate(([q, place]) => {
  const w = q.toLowerCase().split(/\s+/).filter(Boolean), inc = w.filter((x) => !/^[-−]/.test(x)), exc = w.filter((x) => /^[-−]./.test(x)).map((x) => x.slice(1));
  const kids = (id) => { const o = [id]; DB.folders.filter((f) => f.parentId === id).forEach((f) => o.push(...kids(f.id))); return o; };
  let fids = null;
  if (place && place.k === 'f') fids = new Set(kids(place.id));
  if (place && place.k === 's') { fids = new Set(); DB.folders.filter((f) => !f.parentId && f.sectionId === place.id).forEach((f) => kids(f.id).forEach((i) => fids.add(i))); }
  return DB.articles.filter((a) => {
    const t = (a.title + ' ' + a.content.replace(/<[^>]+>/g, ' ')).toLowerCase();
    if (!inc.every((x) => t.includes(x)) || exc.some((x) => t.includes(x))) return false;
    return !fids || (a.folderIds || []).some((i) => fids.has(i));
  }).map((a) => a.id).sort();
}, [q, place]);

let dbBefore = null, dbAfter = null;
for (const [w, h, touch] of [[1440, 900, false], [820, 1180, true], [390, 844, true]]) {
  const t = `@${w}`, phone = w < 640;
  const app = await openApp({ viewport: { width: w, height: h }, db: seed(), hasTouch: touch });
  const p = app.page;
  const tap = async (sel) => { const l = p.locator(sel).first(); if (touch) await l.tap(); else await l.click(); await sleep(250); };
  const gsNotes = () => p.evaluate(() => [...document.querySelectorAll('#gs-results .gs-result[data-kind="note"]')].map((e) => e.dataset.id).sort());
  const gsCnt = () => p.evaluate(() => { const e = document.querySelector('#gs-results .nw-cnt'); return e ? +e.dataset.n : -1; });
  const gsType = async (q) => { await p.evaluate((q) => { const i = document.getElementById('gs-inp'); i.value = q; i.dispatchEvent(new Event('input')); }, q); await sleep(450); };
  const sideShow = async () => { await p.evaluate(() => { if (innerWidth < 1200) showPane('sb'); ST.secOpen['sec-1'] = true; ST.secOpen['sec-2'] = true; renderTree(); }); await sleep(300); };
  try {
    if (w === 1440) dbBefore = await p.evaluate(() => JSON.stringify([DB.articles, DB.folders, DB.sections, DB.trash]));
    await sideShow();

    /* ── 177a ── folder menu, reached by a real right-click (a press on touch) */
    const row = p.locator('#tree .tr-row[data-fid="f1"]').first();
    if (touch) await row.dispatchEvent('contextmenu'); else await row.click({ button: 'right' });
    await sleep(300);
    const hasRow = await p.evaluate(() => [...document.querySelectorAll('#ctx .ci')].some((e) => /Search in this folder/.test(e.textContent)));
    r.check(hasRow, `177a${t} the folder menu has 🔍 Search in this folder`, '');
    await tap('#ctx .ci:has-text("Search in this folder")');
    const a0 = await p.evaluate(() => ({ open: !!document.getElementById('gs-overlay'), btn: (document.querySelector('#gs-scope .sin-btn') || {}).textContent, empty: (document.querySelector('#gs-results .gs-empty') || {}).textContent }));
    r.check(a0.open && /In: 📁 \(001\) Seeded Folder/.test(a0.btn || '') && /in 📁 \(001\) Seeded Folder/.test(a0.empty || ''), `177a${t} the pop-up opens set to that folder ("${a0.btn}")`, JSON.stringify(a0));
    await gsType('planning');
    const expF = await oracle(p, 'planning', { k: 'f', id: 'f1' });
    const gotF = await gsNotes(), cF = await gsCnt();
    r.check(same(gotF, expF) && expF.length === 13 && cF === gotF.length, `177a${t} "planning" in the folder = the ${expF.length} notes in it and its subfolder, count line ${cF}`, JSON.stringify(gotF));
    const grpF = await p.evaluate(() => ({ f: [...document.querySelectorAll('#gs-results .gs-result[data-kind="folder"]')].map((e) => e.dataset.id), tags: [...document.querySelectorAll('#gs-results .gs-result[data-kind="tag"]')].map((e) => e.textContent) }));
    r.check(grpF.f.length === 0 && grpF.tags.length === 1 && /#planningtag\s*2/.test(grpF.tags[0]), `177a${t} folders and tags only from inside (no folder named planning there; #planningtag counts its 2 notes here)`, JSON.stringify(grpF));

    /* ── 177d ── the kind chips */
    const ch = await p.evaluate(() => [...document.querySelectorAll('#gs-scope .sin-k')].map((b) => [b.textContent.replace(/\s*\d+\s*$/, '').trim(), +b.querySelector('.sin-n').textContent, b.disabled]));
    r.check(ch.length === 5 && ch[0][1] === 14 && ch[1][1] === 13 && ch[2][1] === 0 && ch[2][2] && ch[3][1] === 1, `177d${t} the chips count each group (All 14 · Notes 13 · Folders 0, greyed · Tags 1)`, JSON.stringify(ch));
    await tap('#gs-scope .sin-k:has-text("Tags")');
    const d1 = await p.evaluate(() => ({ kinds: [...new Set([...document.querySelectorAll('#gs-results .gs-result')].map((e) => e.dataset.kind))], on: (document.querySelector('#gs-scope .sin-k.on') || {}).textContent }));
    r.check(same(d1.kinds, ['tag']) && /Tags/.test(d1.on || ''), `177d${t} 🏷 Tags shows only tags`, JSON.stringify(d1));
    await tap('#gs-scope .sin-k:has-text("Notes")');
    const d2 = await p.evaluate(() => [...new Set([...document.querySelectorAll('#gs-results .gs-result')].map((e) => e.dataset.kind))]);
    r.check(same(d2, ['note']) && same(await gsNotes(), expF), `177d${t} 📄 Notes shows only the notes, the same 13`, JSON.stringify(d2));
    await tap('#gs-scope .sin-k:has-text("All")');

    /* ── 177e ── words inside a place */
    for (const q of ['planning land', 'planning -village', 'planning land -village']) {
      await gsType(q);
      const exp = await oracle(p, q, { k: 'f', id: 'f1' }), got = await gsNotes(), c = await gsCnt();
      r.check(same(got, exp) && exp.length > 0 && exp.length < 13 && c === got.length, `177e${t} "${q}" inside the folder = ${exp.length} notes`, JSON.stringify(got));
    }
    await p.evaluate(() => _nwRemove('gs', 2)); await sleep(350);
    const e2 = await gsNotes(), e2x = await oracle(p, 'planning land', { k: 'f', id: 'f1' });
    r.check(same(e2, e2x), `177e${t} removing the −village chip keeps the place (${e2.length} notes)`, '');

    /* ── 177c ── the picker */
    await tap('#gs-scope .sin-btn');
    const c1 = await p.evaluate(() => ({ rows: [...document.querySelectorAll('#gs-scope .sin-r')].map((e) => e.textContent), focus: document.activeElement && document.activeElement.classList.contains('sin-q') }));
    r.check(c1.rows.some((x) => /Everywhere/.test(x)) && c1.rows.some((x) => /Work Section/.test(x)) && !c1.rows.some((x) => /Empty Section/.test(x)) && c1.focus, `177c${t} the picker lists Everywhere, the sections with folders (not "Empty Section") and folders; its box has the focus`, JSON.stringify(c1.rows.slice(0, 8)));
    await p.evaluate(() => { const i = document.querySelector('#gs-scope .sin-q'); i.value = 'child'; i.dispatchEvent(new Event('input')); }); await sleep(200);
    const c2 = await p.evaluate(() => [...document.querySelectorAll('#gs-scope .sin-r')].map((e) => e.textContent));
    r.check(c2.length === 1 && /\(010\) Child/.test(c2[0]) && /Seeded Folder/.test(c2[0]), `177c${t} typing "child" leaves the one folder, with its path`, JSON.stringify(c2));
    await tap('#gs-scope .sin-r');
    const c3 = await p.evaluate(() => ({ btn: document.querySelector('#gs-scope .sin-btn').textContent, pop: !!document.querySelector('#gs-scope .sin-pop') }));
    const expC = await oracle(p, 'planning land', { k: 'f', id: 'f1a' });
    r.check(/\(010\) Child/.test(c3.btn) && !c3.pop && same(await gsNotes(), expC) && expC.length === 2, `177c${t} tapping it sets the place to the subfolder (${expC.length} notes) and closes the picker`, JSON.stringify(c3));
    await tap('#gs-scope .sin-btn');
    await p.locator('#gs-scope .sin-q').press('Escape'); await sleep(200);
    const c4 = await p.evaluate(() => ({ pop: !!document.querySelector('#gs-scope .sin-pop'), open: !!document.getElementById('gs-overlay') }));
    r.check(!c4.pop && c4.open, `177c${t} Escape in the picker closes only the picker`, JSON.stringify(c4));
    await p.evaluate(() => closeGlobalSearch());

    /* ── 177b ── section menu */
    await sideShow();
    const sh = p.locator('#tree .sec[data-sid="sec-2"] .sec-hd').first();
    const shHd = (await sh.count()) ? sh : null;
    if (shHd) { if (touch) await shHd.dispatchEvent('contextmenu'); else await shHd.click({ button: 'right' }); }
    else await p.evaluate(() => showSecCtx({ preventDefault() { }, stopPropagation() { }, clientX: 100, clientY: 100, target: document.body }, 'sec-2'));
    await sleep(300);
    const secRow = await p.evaluate(() => [...document.querySelectorAll('#ctx .ci')].some((e) => /Search in this section/.test(e.textContent)));
    r.check(secRow, `177b${t} the section menu has 🔍 Search in this section${shHd ? '' : ' (menu opened by its function: no heading found)'}`, '');
    await tap('#ctx .ci:has-text("Search in this section")');
    await gsType('planning');
    const expS = await oracle(p, 'planning', { k: 's', id: 'sec-2' }), gotS = await gsNotes();
    r.check(same(gotS, expS) && expS.length === 7 && gotS.includes('both'), `177b${t} "planning" in Work Section = its ${expS.length} notes (a note also filed elsewhere counts)`, JSON.stringify(gotS));
    const fS = await p.evaluate(() => [...document.querySelectorAll('#gs-results .gs-result[data-kind="folder"]')].map((e) => e.dataset.id));
    r.check(same(fS, ['g1']), `177b${t} the folder group holds only the section's own folder named planning`, JSON.stringify(fS));
    await tap('#gs-scope .sin-x');
    const all = await oracle(p, 'planning', null), cAll = await gsCnt();
    const b2 = await p.evaluate(() => ({ btn: document.querySelector('#gs-scope .sin-btn').textContent, x: !!document.querySelector('#gs-scope .sin-x') }));
    r.check(cAll === all.length && /Everywhere/.test(b2.btn) && !b2.x, `177b${t} ✕ = everywhere again (${cAll} notes = all ${all.length})`, JSON.stringify(b2));

    /* ── 177h (pop-up geometry) ── */
    await tap('#gs-scope .sin-btn');
    const g = await p.evaluate(() => {
      const b = document.getElementById('gs-box').getBoundingClientRect();
      const small = [...document.querySelectorAll('#gs-scope .sin-btn, #gs-scope .sin-k, #gs-scope .sin-r, #gs-scope .sin-q')].filter((e) => e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().height < 43.5).map((e) => e.className);
      return { r: b.right, b: b.bottom, l: b.left, t: b.top, sw: document.documentElement.scrollWidth, small };
    });
    r.check(g.l >= -1 && g.t >= -1 && g.r <= w + 1 && g.b <= h + 1 && g.sw <= w + 1, `177h${t} the pop-up with the picker open stays on screen, nothing wider than it`, JSON.stringify(g));
    if (phone) r.check(g.small.length === 0, `177h${t} every place/kind control is at least 44 px tall`, g.small.join(' | '));
    await p.evaluate(() => closeGlobalSearch());

    /* ── 177f ── the side pane, and Back to search results */
    await sideShow();
    await p.evaluate(() => { const i = document.getElementById('sq'); i.value = 'planning'; _searchTyped('planning'); }); await sleep(600);
    await tap('#tree .sin-btn');
    await p.evaluate(() => { const i = document.querySelector('#tree .sin-q'); i.value = 'Projects'; i.dispatchEvent(new Event('input')); }); await sleep(200);
    await tap('#tree .sin-r');
    const sideIds = await p.evaluate(() => [...document.querySelectorAll('#tree .sr[data-aid]')].map((e) => e.dataset.aid).sort());
    const expG = await oracle(p, 'planning', { k: 'f', id: 'g1' });
    const sl = await p.evaluate(() => document.querySelector('#tree .srl').textContent);
    r.check(same(sideIds, expG) && expG.length === 7 && /in 📁 Projects Planning/.test(sl), `177f${t} the side pane's picker sets the place: ${expG.length} notes, the line says where`, JSON.stringify([sideIds, sl]));
    await tap('#tree .sin-k:has-text("Folders")');
    const sk = await p.evaluate(() => ({ notes: document.querySelectorAll('#tree .sr[data-aid]').length, folders: [...document.querySelectorAll('#tree .sr')].filter((e) => !e.dataset.aid).length }));
    r.check(sk.notes === 0 && sk.folders === 1, `177f${t} 📁 Folders in the side pane shows only the folder`, JSON.stringify(sk));
    await p.evaluate(() => clearSearch());
    /* from the pop-up: open a note, then Back to search results */
    await p.evaluate(() => openGlobalSearch({ inF: 'f1' })); await sleep(200);
    await gsType('planning land');
    await tap('#gs-scope .sin-k:has-text("Notes")');
    await tap('#gs-results .gs-result[data-kind="note"]');
    const f1 = await p.evaluate(() => ({ art: ST.article, last: ST.lastSearch, open: !!document.getElementById('gs-overlay') }));
    await p.evaluate(() => restoreLastSearch()); await sleep(600);
    const f2 = await p.evaluate(() => ({ btn: (document.querySelector('#tree .sin-btn') || {}).textContent, on: (document.querySelector('#tree .sin-k.on') || {}).textContent, ids: [...document.querySelectorAll('#tree .sr[data-aid]')].map((e) => e.dataset.aid).sort() }));
    const expB = await oracle(p, 'planning land', { k: 'f', id: 'f1' });
    r.check(!f1.open && f1.last === 'planning land' && /Seeded Folder/.test(f2.btn || '') && /Notes/.test(f2.on || '') && same(f2.ids, expB), `177f${t} a note opened from the pop-up; Back to search results brings the same words, place and kind (${f2.ids.length} notes)`, JSON.stringify([f1, f2]));

    /* ── 177g ── Home, and a place that is gone */
    await p.evaluate(() => goHome()); await sleep(300);
    const g1 = await p.evaluate(() => ({ side: _sIn.side, gs: _sIn.gs, k: [_sKind.side, _sKind.gs] }));
    r.check(g1.side === null && g1.gs === null && same(g1.k, ['all', 'all']), `177g${t} 🏠 Home = everywhere, every kind`, JSON.stringify(g1));
    const g2 = await p.evaluate(() => { _sIn.gs = { k: 'f', id: 'no-such-folder' }; return { p: _sinGet('gs'), n: _searchIn('planning', 'gs').noteHits.length }; });
    r.check(g2.p === null && g2.n === all.length, `177g${t} a place that no longer exists reads as everywhere (${g2.n})`, JSON.stringify(g2));
    await p.evaluate(() => { _sIn.gs = null; });

    const ov = await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    r.check(ov, `177h${t} no horizontal overflow`, '');
    if (w === 1440) dbAfter = await p.evaluate(() => JSON.stringify([DB.articles, DB.folders, DB.sections, DB.trash]));
    r.check(app.errors.length === 0, `177h${t} no page errors`, app.errors.slice(0, 3).join(' | '));
  } catch (e) {
    r.check(false, `177${t} ran to the end`, String(e && e.stack || e).slice(0, 600));
  } finally { await app.close(); }
}
{
  const strip = (s) => { try { const [a, f, sc, tr] = JSON.parse(s); return JSON.stringify([a.map((x) => [x.id, x.title, x.content, x.folderIds, x.tags]), f.map((x) => [x.id, x.name, x.parentId]), sc.map((x) => [x.id, x.name]), tr]); } catch (e) { return s; } };
  r.check(dbBefore && dbAfter && strip(dbBefore) === strip(dbAfter), '177h searching in places and filtering changed nothing in DB (notes, folders, sections, Trash)', '');
}
process.exit(r.finish() ? 1 : 0);
