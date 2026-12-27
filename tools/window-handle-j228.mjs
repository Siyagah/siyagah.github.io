#!/usr/bin/env node
/* tools/window-handle-j228.mjs — v07.02, J228 (block 189). The owner's two screenshots, 28 Dec 2026: "Let the new note open in PC in this size n measurement and location";
   "The resize handle looks odd and stays in a wrong place." node tools/window-handle-j228.mjs */
import { seedDB, openApp } from './harness.mjs';
const results = []; const check = (ok, label, detail) => { results.push(!!ok); console.log(`${ok ? '  ok  ' : ' FAIL '} ${label}${detail !== undefined && !ok ? '\n         ' + String(detail).slice(0, 500) : ''}`); };
const errs = [], near = (a, b, t = 2) => Math.abs(a - b) <= t;
const edge = (p) => p.evaluate(() => { const s = document.getElementById('sb').getBoundingClientRect(), t = document.getElementById('sb-toggle').getBoundingClientRect(); return { sb: s.right, l: t.left, w: t.width, top: t.top, h: t.height, vis: t.width > 0 }; });
const wide = () => { const db = seedDB(); db.folders[0].name = 'A folder with a very long name indeed, so that the start-up fit makes the side pane wide enough to show all of it'; return db; };
try {
  const pc = async ([W, H, geo]) => {
    const s = await openApp({ viewport: { width: W, height: H }, db: wide() }), p = s.page; await p.waitForTimeout(500);
    let e = await edge(p); check(near(e.l, e.sb) && e.sb > 300, `189a ${W}: after the start-up fit the tab is on the side pane's edge (${Math.round(e.l)} / ${Math.round(e.sb)})`, JSON.stringify(e));
    const box = await p.locator('#sb-toggle').boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await p.mouse.move(cx, cy); await p.mouse.down(); await p.mouse.move(cx - 40, cy, { steps: 4 }); await p.mouse.move(cx - 90, cy, { steps: 4 }); await p.mouse.up(); await p.waitForTimeout(300);
    const e2 = await edge(p); const room = await p.evaluate(() => _sbClampW(9999)), wantW = Math.min(e.sb - 90, room);   /* a narrow window: the note pane keeps its room, as with the divider */
    check(near(e2.sb, wantW, 3) && near(e2.l, e2.sb) && !(await p.evaluate(() => document.getElementById('sb').classList.contains('closed'))), `189b ${W}: dragging the tab resizes the pane, the tab stays on its edge, and the pane is not hidden`, JSON.stringify([e, e2, room]));
    await p.locator('#sb-toggle').click(); await p.waitForTimeout(400); let c = await edge(p); check(near(c.l, 0) && c.sb <= 1, `189c ${W}: a click hides the pane, the tab waits at the left edge`, JSON.stringify(c));
    await p.locator('#sb-toggle').click(); await p.waitForTimeout(400); c = await edge(p); check(near(c.l, c.sb) && near(c.sb, e2.sb), `189c ${W}: another click brings it back at the same width`, JSON.stringify(c));
    /* 189d — a new note, by the real button */
    await p.locator('#sb button, #sb .sb-btn, #sb [onclick*="quickCapture"]').filter({ hasText: 'New Note' }).first().click(); await p.waitForSelector('.float-win'); await p.waitForTimeout(250);
    const g = () => p.evaluate(() => [...document.querySelectorAll('.float-win')].map((w) => { const r = w.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }));
    let w1 = await g(); const want = geo || [Math.round(W * 662 / 1920), Math.round(H * 27 / 923), Math.max(720, Math.round(W * 956 / 1920)), Math.round(H * 743 / 923)]; if (want[0] + want[2] > W - 8) want[0] = W - 8 - want[2];
    check(w1[0].every((v, i) => near(v, want[i])), `189d ${W}: a new note opens at ${want.join(', ')}`, JSON.stringify(w1)); check(await p.evaluate(() => /^fw-ti-/.test(document.activeElement.id)), `189d ${W}: with the caret in its title`);
    await p.evaluate(() => quickCapture()); await p.waitForTimeout(300); const w2 = await g(); check(w2.length === 2 && w2[1][0] > w2[0][0] && w2[1][1] > w2[0][1] && w2[1][0] + w2[1][2] <= W && w2[1][1] + w2[1][3] <= H || w2.length === 2 && w2[1][1] > w2[0][1], `189d ${W}: a second one steps aside and stays on the screen`, JSON.stringify(w2));
    if (W === 1920) { await p.evaluate(() => document.querySelectorAll('.float-win').forEach((x, i) => i && closeFloatWin(x.id.slice(3)))); await p.waitForTimeout(150); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT }); }
    if (W === 1440) { await p.evaluate(() => { document.querySelectorAll('.float-win').forEach((x) => closeFloatWin(x.id.slice(3))); popOutNote('a1'); }); await p.waitForTimeout(200); const o = (await g())[0]; check(near(o[2], 1123) && near(o[3], 792), '189d an existing note still opens at its usual size', JSON.stringify(o)); }
    /* 189e — the width is kept over a reload */
    await p.reload(); await p.waitForFunction(() => window.__appBooted, null, { timeout: 30000 }); await p.waitForTimeout(400); c = await edge(p); check(near(c.sb, e2.sb) && near(c.l, c.sb), `189e ${W}: the dragged width is kept after a reload`, JSON.stringify([e2, c]));
    await p.evaluate(() => autoFit()); await p.waitForTimeout(400); c = await edge(p); check(near(c.sb, e.sb) && near(c.l, c.sb), `189e ${W}: Auto-fit width goes back to the automatic one, the tab with it`, JSON.stringify(c));
    errs.push(...s.errors); await s.close();
  };
  const small = async ([W, H]) => { const s = await openApp({ viewport: { width: W, height: H }, db: wide() }), p = s.page; check(!(await edge(p)).vis, `189f ${W}: no tab here, as before`); await p.evaluate(() => quickCapture()); await p.waitForTimeout(300);
    const r = await p.evaluate(() => { const w = document.querySelector('.float-win').getBoundingClientRect(); return [w.left, w.top, w.width, w.height, innerWidth, innerHeight].map(Math.round); }); check(r[0] >= 0 && r[0] + r[2] <= W && (W > 640 ? near(r[2], W * .78) : r[2] >= W - 20), `189f ${W}: a new note opens as before on this size`, r.join()); errs.push(...s.errors); await s.close(); };
  await Promise.all([...[[1920, 923, [662, 27, 956, 743]], [1440, 900, null], [1200, 760, null]].map(pc), ...[[390, 844], [820, 1180]].map(small)]);
  check(!errs.length, '189 no page errors', errs.slice(0, 3).join(' | '));
} catch (e) { check(false, '189 threw: ' + String(e && e.stack || e).slice(0, 500)); }
console.log(`${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);
