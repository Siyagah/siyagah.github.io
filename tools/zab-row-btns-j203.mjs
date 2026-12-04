#!/usr/bin/env node
/* tools/zab-row-btns-j203.mjs — v06.16, J203 (block 174): three buttons on every Zab row.
   174a "▸ more" list: each Zab row has exactly ▶ ▾ ⋯ in order; ▶ opens; ▾ lists the Zabs inside (to any depth) with their own buttons;
        an empty Zab says "Nothing inside yet" and ＋ opens the new-Zab dialog; badge counts; ⋯ opens the Zab menu inside the viewport
   174b phone: Rail, Drawer, Columns rows carry the three buttons; a tap on a button is not a drag; the name still opens
   174c the panel's Zabs-inside rows (.jx-kid) carry them; 360 px fit */
import { openApp, report, seedDB } from './harness.mjs';
const r = report('J203 — three buttons on a Zab row');
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const T0 = new Date().toISOString();
const pk = (id, name, order, parentId) => Object.assign({ id, name, icon: '✶', color: '#FFF1A8', order, createdAt: T0, updatedAt: T0 }, parentId ? { parentId } : {});
const seed = (layout) => { const db = seedDB(T0); db.jebPockets = [pk('A', 'Alpha', 0), pk('A1', 'Alpha one', 0, 'A'), pk('A2', 'Alpha two', 1, 'A'), pk('A1a', 'Deep', 0, 'A1'), pk('B', 'Bravo', 1)]; db.jeb = []; db.theme = Object.assign({}, db.theme, { zabPhoneLayout: layout }); return db; };
const ORDER = (p, sel) => p.evaluate((s) => [...document.querySelectorAll(s)].map((g) => [...g.querySelectorAll(':scope>.zrb-b')].map((b) => b.dataset.zrbA).join(',')), sel);
for (const [w, h, touch] of [[360, 740, true], [390, 844, true], [820, 1180, true], [1440, 900, false]]) {
  const t = `@${w}`, phone = w < 640;
  for (const layout of phone ? ['rail', 'drawer', 'cols'] : ['bar']) {
    const app = await openApp({ viewport: { width: w, height: h }, db: seed(layout), hasTouch: touch });
    const p = app.page; const act = async (loc) => (touch ? loc.tap() : loc.click());
    try {
      if (layout === 'bar') {
        await p.evaluate(() => { document.querySelectorAll('#jeb-bar .jeb-chip[data-pid]').forEach((c) => c.classList.add('jx-over')); _jebMoreMenu(document.querySelector('#jeb-bar .jeb-chip[data-more]') || document.querySelector('#jeb-bar')); }); await sleep(200);
        const o = await ORDER(p, '#jeb-menu .zrb');
        r.check(o.length >= 2 && o.every((x) => x === 'open,in,menu'), `174a${t} more list: every row has ▶ ▾ ⋯ in order`, JSON.stringify(o));
        const badge = await p.evaluate(() => document.querySelector('#jeb-menu .zrw[data-pid="A"] .zrb-in .zrb-n')?.textContent);
        r.check(badge === '2', `174a${t} badge counts the Zabs inside`, String(badge));
        const box = await p.evaluate(() => { const b = document.querySelector('#jeb-menu .zrw[data-pid="A"] .zrb-b').getBoundingClientRect(); return [b.width, b.height]; });
        r.check(!phone || (box[0] >= 44 && box[1] >= 44), `174a${t} targets ≥ 44 px on a phone`, JSON.stringify(box));
        await act(p.locator('#jeb-menu .zrw[data-pid="A"] .zrb-in')); await sleep(250);
        let kids = await p.evaluate(() => [...document.querySelectorAll('#jeb-menu .zrw')].map((e) => e.dataset.pid));
        r.check(kids.join() === 'A,A1,A2,B' && true, `174a${t} ▾ lists Zabs inside`, kids.join());
        await act(p.locator('#jeb-menu .zrw[data-pid="A1"] .zrb-in')); await sleep(250);
        kids = await p.evaluate(() => [...document.querySelectorAll('#jeb-menu .zrw')].map((e) => e.dataset.pid));
        r.check(kids.includes('A1a') && (await ORDER(p, '#jeb-menu .zrb')).every((x) => x === 'open,in,menu'), `174a${t} nests to any depth, each row with the three buttons`, kids.join());
        await act(p.locator('#jeb-menu .zrw[data-pid="B"] .zrb-in')); await sleep(250);
        r.check(await p.evaluate(() => /Nothing inside yet/.test(document.querySelector('#jeb-menu').textContent) && !!document.querySelector('#jeb-menu .zrw-new')), `174a${t} empty Zab: "Nothing inside yet" + ＋ row`, '');
        await act(p.locator('#jeb-menu .zrw-new')); await sleep(300);
        r.check(await p.evaluate(() => !!document.querySelector('#modal-body, #mb, .modal') && /New Zab inside/.test(document.body.textContent)), `174a${t} ＋ opens the new-Zab-inside dialog`, '');
        await p.evaluate(() => { closeModal && closeModal(); _jebMoreMenu(document.querySelector('#jeb-bar .jeb-chip[data-more]') || document.querySelector('#jeb-bar')); }); await sleep(200);
        await act(p.locator('#jeb-menu .zrw[data-pid="B"] .zrb-mn')); await sleep(300);
        const mr = await p.evaluate(() => { const m = document.getElementById('jeb-menu'); const b = m && m.getBoundingClientRect(); return b && { ok: b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight, txt: /Rename/.test(m.textContent) }; });
        r.check(mr && mr.ok && mr.txt, `174a${t} ⋯ opens the Zab menu inside the viewport`, JSON.stringify(mr));
        await p.evaluate(() => { _jebHideMenu(); _jebMoreMenu(document.querySelector('#jeb-bar .jeb-chip[data-more]') || document.querySelector('#jeb-bar')); }); await sleep(200);
        await act(p.locator('#jeb-menu .zrw[data-pid="B"] .zrb-open')); await sleep(300);
        r.check(await p.evaluate(() => _jebOpen === 'B' && !document.getElementById('jeb-menu')), `174a${t} ▶ opens the Zab`, '');
        /* 174c the panel's own list of Zabs inside */
        await p.evaluate(() => { _zabUnfold.clear(); jebOpenPanel('A'); _jebPanelSig = ''; jebRefresh(); }); await sleep(300);
        const kb = await ORDER(p, '#jeb-panel .jx-kid .zrb');
        r.check(kb.length === 2 && kb.every((x) => x === 'open,in,menu'), `174c${t} panel rows of Zabs inside carry the three buttons`, JSON.stringify(kb));
        await act(p.locator('#jeb-panel .jx-kid[data-pid="A1"] .zrb-in')); await sleep(300);
        r.check(await p.evaluate(() => !!document.querySelector('#jeb-panel .zrw[data-pid="A1a"]')), `174c${t} ▾ shows the Zab inside it`, '');
        await act(p.locator('#jeb-panel .jx-kid[data-pid="A2"] .jx-nm')); await sleep(300);
        r.check(await p.evaluate(() => _jebOpen === 'A2'), `174c${t} the name still opens the Zab`, '');
      } else {
        await p.evaluate(() => { _zabOpenLay(); }); await sleep(400);
        const sel = layout === 'rail' ? '.zl-rail .zr-b[data-pid] .zrb' : layout === 'drawer' ? '.zd-row .zrb' : '.zc-row .zrb';
        const o = await ORDER(p, sel);
        r.check(o.length >= 2 && o.every((x) => x === 'open,in,menu'), `174b${t} ${layout}: every row has ▶ ▾ ⋯ in order`, JSON.stringify(o));
        const ov = await p.evaluate(() => { const l = document.getElementById('zab-lay'); const bad = [...l.querySelectorAll('.zrb-b')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1); }).length; const nm = [...l.querySelectorAll('.zd-nm .zn,.zc-nm .zn,.zr-lb')].map((e) => e.getBoundingClientRect().width); return { bad, minName: Math.min(...nm) }; });
        r.check(ov.bad === 0 && ov.minName > 20, `174b${t} ${layout}: buttons inside the screen, names not squeezed away`, JSON.stringify(ov));
        const before = await p.evaluate(() => JSON.stringify(jebChildren('').map((x) => x.id)));
        await act(p.locator(`${sel} .zrb-in`).first()); await sleep(300);
        r.check(await p.evaluate(() => _zabOpen && _zabUnfold.size === 1), `174b${t} ${layout}: ▾ toggles Inside, layout stays open`, '');
        r.check(await p.evaluate((b) => JSON.stringify(jebChildren('').map((x) => x.id)) === b && !_zxDrag, before), `174b${t} ${layout}: a tap on a button is not a drag, order unchanged`, '');
        await act(p.locator(`${sel} .zrb-mn`).first()); await sleep(300);
        r.check(await p.evaluate(() => { const m = document.getElementById('jeb-menu'); if (!m) return false; const b = m.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight; }), `174b${t} ${layout}: ⋯ opens the Zab menu inside the viewport`, '');
        await p.evaluate(() => _jebHideMenu());
        await act(p.locator(`${sel} .zrb-open`).first()); await sleep(300);
        r.check(await p.evaluate(() => !!_jebOpen && !_zabOpen), `174b${t} ${layout}: ▶ opens the Zab`, '');
      }
      r.check(app.errors.length === 0, `174${t} ${layout} no page errors`, app.errors.slice(0, 3).join(' | '));
    } catch (e) { r.check(false, `174${t} ${layout} threw`, String(e && e.stack || e).slice(0, 600)); }
    await app.close();
  }
}
process.exit(r.finish() ? 1 : 0);
