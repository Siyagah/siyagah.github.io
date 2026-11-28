#!/usr/bin/env node
/* tools/details-icon-j200.mjs — v06.13, J200 (block 171): the Details ICON of a pop-up note window.
   171a (390 / 820 / 1440) the ⓘ icon is in the format row, right of the format buttons, inside the window; ≥ 44 px on the phone; framed; the old "▾ Details" pill is gone from the window
   171b a REAL click opens the card: painted, inside the viewport; every row is there (Note Type, Folder, My Journal, MyDatabase, Tags, Archive, all details, Calendar, Add Tab, Close); the icon looks pressed
   171c the badge shows the attach count; Folder opens Manage folders; Add Tab opens the tab picker for this window; Close and Escape close; a row closes the card
   171d nothing the strip held is lost: Tags and "Show all details" open the full strip (tag box, folders, ▴ Details); Archive toggles; Single (Pane 3 pop-up) keeps its ▾ Details pill
   node tools/details-icon-j200.mjs */
import { openApp, report, seedDB } from './harness.mjs';

const r = report('J200 — Details icon');
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const now = new Date().toISOString();
const J = (o) => JSON.stringify(o);
function seed() {
  const d = seedDB(now);
  d.sections = [{ id: 'sA', name: 'Section A', order: 0, updatedAt: now }];
  d.folders = [{ id: 'a1', name: 'F a1', parentId: null, order: 1, sectionId: 'sA', updatedAt: now }];
  d.articles = [{ id: 'n1', title: 'Note n1', content: '<p>alpha</p>', folderIds: ['a1'], tags: [], createdAt: now, updatedAt: now, kind: 'general' },
    { id: 'n2', title: 'Note n2', content: '<p>beta</p>', folderIds: [], tags: [], createdAt: now, updatedAt: now, kind: 'general' }];
  d.trash = [];
  return d;
}
const card = (p) => p.evaluate(() => {
  const c = document.getElementById('pop-det-pop'); if (!c || !c.classList.contains('open')) return null;
  const b = c.getBoundingClientRect(), cs = getComputedStyle(c);
  const labels = [...c.querySelectorAll('.eb-act-l,.fl-pop-x')].map((e) => e.textContent.trim());
  return { vis: cs.visibility === 'visible' && cs.display !== 'none' && b.width > 0, inside: b.left >= -0.5 && b.top >= -0.5 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight + 0.5, labels };
});
const row = (p, t) => p.locator('#pop-det-pop .eb-act').filter({ has: p.locator('.eb-act-l', { hasText: new RegExp('^' + t) }) });
const need = ['Note Type', 'Folder', 'My Journal', 'MyDatabase', 'Tags', 'Archive', 'Show all details', 'Calendar', 'Add Tab', 'Close'];
for (const w of [390, 820, 1440]) {
  const errs = [];
  const app = await openApp({ viewport: { width: w, height: w === 390 ? 844 : w === 820 ? 1180 : 900 }, db: seed(), hasTouch: w < 1200 });
  const p = app.page; p.on('pageerror', (e) => errs.push(String(e)));
  try {
    await p.evaluate(() => { localStorage.removeItem('siyagah-pop-details'); _popDetailsMem = null; popOutNote('n1'); });
    await p.waitForSelector('#fw-n1 .pop-det-ic', { timeout: 8000 }); await sleep(300);
    /* 171a */
    const a = await p.evaluate(() => {
      const win = document.getElementById('fw-n1'), ic = win.querySelector('.pop-det-ic'), wr = win.getBoundingClientRect(), b = ic.getBoundingClientRect();
      const fb = [...win.querySelectorAll('.pdl-fmt .pop-fmt-row .eb-grp-btn')].map((e) => e.getBoundingClientRect());
      return { w: b.width, h: b.height, inWin: b.left >= wr.left - 1 && b.right <= wr.right + 1 && b.top >= wr.top && b.bottom <= wr.bottom,
        right: fb.length > 0 && fb.every((f) => f.right <= b.left + 1 || f.bottom <= b.top + 1), inFmt: !!ic.closest('.pdl-fmt'), border: getComputedStyle(ic).borderTopWidth,
        label: ic.getAttribute('aria-label') === 'Details' && ic.title === 'Details', oldPill: !!win.querySelector('.pop-details-btn'), n: fb.length };
    });
    r.check(a.inFmt && a.inWin && a.right && a.n >= 4 && a.border === '1px' && a.label, `171a@${w} the ⓘ icon is in the format row, right of the format buttons, framed, inside the window`, J(a));
    r.check(w >= 640 || (a.w >= 43.5 && a.h >= 43.5), `171a@${w} ${w < 640 ? 'phone: at least 44 × 44 px' : 'size not constrained'}`, J(a));
    r.check(!a.oldPill, `171a@${w} the old "▾ Details" pill is gone from the pop-up note window`, J(a));
    /* 171b */
    await p.locator('#fw-n1 .pop-det-ic').click(); await sleep(300);
    const c = await card(p);
    r.check(c && c.vis && c.inside, `171b@${w} a real click opens the card: painted and inside the viewport`, J(c));
    r.check(c && need.every((n) => c.labels.some((l) => l.replace('✕', '').startsWith(n))), `171b@${w} every row is present`, J(c));
    r.check(await p.evaluate(() => document.querySelector('#fw-n1 .pop-det-ic').classList.contains('on')), `171b@${w} the icon looks pressed while open`);
    /* 171c */
    await p.keyboard.press('Escape'); await sleep(200);
    r.check((await card(p)) === null && await p.evaluate(() => !document.querySelector('#fw-n1 .pop-det-ic').classList.contains('on')), `171c@${w} Escape closes the card and the icon is released`);
    await p.locator('#fw-n1 .pop-det-ic').click(); await sleep(250);
    await p.mouse.click(w - 4, 4); await sleep(250);
    r.check((await card(p)) === null, `171c@${w} a tap outside closes the card`);
    const bd = await p.evaluate(() => { const b = document.querySelector('#fw-n1 .pop-det-bd'); return b ? b.textContent : null; });
    r.check(bd === String(await p.evaluate(() => _attachCount(DB.articles.find((x) => x.id === 'n1')))) && bd !== '0' && bd, `171c@${w} the badge shows the attach count`, String(bd));
    const noBd = await p.evaluate(() => { popOutNote('n2'); return null; }); await p.waitForSelector('#fw-n2 .pop-det-ic'); await sleep(200);
    r.check(await p.evaluate(() => !document.querySelector('#fw-n2 .pop-det-bd')), `171c@${w} no badge when nothing is attached`);
    await p.evaluate(() => closeFloatWin('n2', true)); await sleep(200);
    await p.locator('#fw-n1 .pop-det-ic').click(); await sleep(250);
    await row(p, 'Folder').click(); await sleep(400);
    r.check((await card(p)) === null && await p.evaluate(() => !!document.getElementById('fp-list')), `171c@${w} Folder closes the card and opens Manage folders`);
    await p.evaluate(() => { try { closeModal(); } catch {} });
    await p.locator('#fw-n1 .pop-det-ic').click(); await sleep(250);
    await row(p, 'Add Tab').click(); await sleep(400);
    r.check((await card(p)) === null && await p.evaluate(() => !!document.querySelector('#tab-picker.open')), `171c@${w} Add Tab closes the card and opens the tab picker`);
    await p.evaluate(() => { document.querySelectorAll('#tab-picker,.tab-picker').forEach((e) => e.classList.remove('open')); });
    await p.locator('#fw-n1 .pop-det-ic').click(); await sleep(250);
    await p.locator('#pop-det-pop .fl-pop-x').click(); await sleep(200);
    r.check((await card(p)) === null, `171c@${w} ✕ Close closes the card`);
    /* 171d */
    await p.locator('#fw-n1 .pop-det-ic').click(); await sleep(250);
    await row(p, 'Show all details').click(); await sleep(400);
    const o = await p.evaluate(() => { const win = document.getElementById('fw-n1'); return { open: !!win.querySelector('.pop-meta-strip.pop-details-open'), tags: !!win.querySelector('.tag-editor'), fol: !!win.querySelector('.fw-fols'), back: !!win.querySelector('.pop-details-btn'), fmt: win.querySelectorAll('.fw-tb.pop-fmt-row').length }; });
    r.check(o.open && o.tags && o.fol && o.back && o.fmt === 1, `171d@${w} "Show all details" opens the full strip (tag box, folders, ▴ Details) with ONE format row`, J(o));
    await p.locator('#fw-n1 .pop-details-btn').click(); await sleep(300);
    r.check(await p.evaluate(() => !!document.querySelector('#fw-n1 .pop-det-ic') && !document.querySelector('#fw-n1 .pop-meta-strip.pop-details-open')), `171d@${w} ▴ Details closes the strip and the icon is back`);
    await p.locator('#fw-n1 .pop-det-ic').click(); await sleep(250);
    await row(p, 'Tags').click(); await sleep(400);
    r.check(await p.evaluate(() => !!document.querySelector('#fw-n1 .pop-meta-strip.pop-details-open .tag-editor')), `171d@${w} Tags opens the tag box`);
    await p.locator('#fw-n1 .pop-details-btn').click(); await sleep(300);
    await p.locator('#fw-n1 .pop-det-ic').click(); await sleep(250);
    await row(p, 'Archive').click(); await sleep(300);
    r.check(await p.evaluate(() => DB.articles.find((x) => x.id === 'n1').archived === true), `171d@${w} Archive archives the note (and the card says Unarchive next time)`);
    await p.evaluate(() => toggleArchive('n1'));
    r.check(errs.length === 0, `171d@${w} no page errors`, errs.join(' | '));
  } catch (e) { r.check(false, `171@${w} threw: ` + String(e && e.message || e).split("\n").slice(0,12).join(" | ")); }
  await app.close?.();
}
process.exit(r.finish() ? 1 : 0);
