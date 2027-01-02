/* app-check — drives the real app in a real browser and measures it.
   There is no test suite in this repo; this is it. `node tools/app-check.mjs`

   Everything here is mechanical on purpose: the owner cannot read code and
   cannot be asked to click through a long list, so anything a check can
   prove must not be left to "please test this". */

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ROOT, openApp, report, VIEWPORTS, seedDB, touchDrag } from './harness.mjs';

const r = report('app-check — boot, handlers, panes, views, editor, data round-trip');

/* Relative luminance / contrast, WCAG 2.1. Colours come out of the browser as
   rgb()/rgba(), so a translucent one is composited over what is behind it
   before anything is judged — an alpha colour compared against nothing is not
   a measurement. `stack` is the backgrounds from the element outward, as the
   page paints them. */
const px = (c) => { const m = String(c).match(/[\d.]+/g).map(Number);
  return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 }; };
const over = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a),
  g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 });
const lum = ({ r, g, b }) => { const f = (v) => { v /= 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05); };
const grips_ok = (m) => m.grips >= 4;
const flatten = (stack) => { let bg = px('rgb(255,255,255)');
  for (let i = stack.length - 1; i >= 0; i--) bg = over(px(stack[i]), bg);
  return bg; };
const html = await readFile(join(ROOT, 'index.html'), 'utf8');

/* ── 1. A clean boot ───────────────────────────────────────────────────── */
await r.block('1-boot', async () => {
const app = await openApp();
const { page } = app;
r.check(app.errors.length === 0, 'boots with no exception and no console error',
  app.errors.length ? app.errors.slice(0, 6).join('\n') : 'silent');

const painted = await page.evaluate(() => ({
  version: document.getElementById('app-version-tag')?.textContent?.trim(),
  meta: document.querySelector('meta[name="app-version"]')?.content,
  overlay: getComputedStyle(document.getElementById('login-overlay')).display,
  panes: ['tree', 'p2h', 'p2c', 'p3h', 'p3c'].map((id) => [id, (document.getElementById(id)?.innerHTML || '').length]),
  folders: DB?.folders?.length ?? -1,
  articles: DB?.articles?.length ?? -1,
}));

r.check(painted.version === 'v' + painted.meta, 'boot paints the version from the meta tag',
  `${painted.version} vs meta ${painted.meta}`);
r.check(painted.overlay === 'none', 'no sign-in overlay blocks the app when Firebase is unreachable',
  `login-overlay display: ${painted.overlay}`);
r.check(painted.folders === 3 && painted.articles === 3, 'the seeded notebook is what loadDB() actually loaded',
  `${painted.folders} folders, ${painted.articles} notes`);
const emptyPanes = painted.panes.filter(([, len]) => len === 0).map(([id]) => id);
r.check(emptyPanes.length === 0, 'every pane rendered something',
  emptyPanes.length ? `empty: ${emptyPanes.join(', ')}` : painted.panes.map(([id, n]) => `${id}:${n}`).join(' '));
await app.close();
});

/* ── 2. Every inline handler resolves to a real function ───────────────── */
await r.block('2-handlers', async () => {
const app = await openApp();
const { page } = app;
/* A renamed or mistyped handler is the app's most common silent defect:
   the button looks fine and does nothing. This is the check that catches
   it without anyone clicking anything. */
const KEYWORDS = new Set(['if', 'for', 'while', 'return', 'typeof', 'switch', 'catch', 'function', 'new', 'delete', 'void', 'do', 'else', 'try', 'throw']);
const handlers = [...new Set([...html.matchAll(/\bon[a-z]+=\\?["']\s*([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]))]
  .filter((n) => !KEYWORDS.has(n)).sort();
const undefinedHandlers = await page.evaluate((names) => names.filter((n) => typeof window[n] !== 'function'), handlers);
r.check(undefinedHandlers.length === 0, `every inline event handler is a real function (${handlers.length} names)`,
  undefinedHandlers.length ? `no such function: ${undefinedHandlers.join(', ')} — those controls do nothing when clicked` : 'all resolve');
await app.close();
});

/* ── 3. Every Smart View opens ─────────────────────────────────────────── */
await r.block('3-smart-views', async () => {
const app = await openApp();
const { page } = app;
const viewResults = await page.evaluate(() => {
  const out = [];
  for (const sf of SF) {
    try {
      ST.folder = sf.id; ST.article = null;
      window.renderP2H(); window.renderP2C();
      out.push({ id: sf.id, name: sf.name, len: (document.getElementById('p2c').innerHTML || '').length, err: null });
    } catch (e) { out.push({ id: sf.id, name: sf.name, len: 0, err: String(e) }); }
  }
  return out;
});
const brokenViews = viewResults.filter((v) => v.err || v.len === 0);
r.check(brokenViews.length === 0, `all ${viewResults.length} Smart Views render`,
  brokenViews.length ? brokenViews.map((v) => `${v.name}: ${v.err || 'rendered nothing'}`).join('\n') : viewResults.map((v) => `${v.id}:${v.len}`).join(' '));
await app.close();
});

/* ── 4. Every real folder opens ────────────────────────────────────────── */
await r.block('4-folders', async () => {
const app = await openApp();
const { page } = app;
const folderResults = await page.evaluate(() => {
  const out = [];
  for (const f of DB.folders) {
    try {
      ST.folder = f.id; ST.article = null;
      window.renderP2H(); window.renderP2C();
      out.push({ id: f.id, len: (document.getElementById('p2c').innerHTML || '').length, err: null });
    } catch (e) { out.push({ id: f.id, len: 0, err: String(e) }); }
  }
  return out;
});
const brokenFolders = folderResults.filter((f) => f.err);
r.check(brokenFolders.length === 0, `all ${folderResults.length} folders open without throwing`,
  brokenFolders.length ? brokenFolders.map((f) => `${f.id}: ${f.err}`).join('\n') : 'clean');
await app.close();
});

/* ── 5. Opening a note, and editing it ─────────────────────────────────── */
await r.block('5-open-and-edit', async () => {
const app = await openApp();
const { page } = app;
const readLen = await page.evaluate(() => {
  ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
  window.render();
  return (document.getElementById('p3c').innerHTML || '').length;
});
r.check(readLen > 0, 'a note renders in read mode', `#p3c ${readLen} chars`);

/* The caret is REAL state. insertAtCaret() calls _restoreCaret() first, and
   _edRange is only ever set by the app's own focus/selection handlers — so a
   selection assembled in evaluate() is not the thing the editor is holding.
   Click and type like a person, then insert. */
await page.evaluate(() => window.startEdit());
await page.waitForSelector('#ed');
await page.click('#ed');
await page.keyboard.press('Control+End');
await page.keyboard.type(' TYPEDBYCHECK');
/* Measure each step WHERE IT HAPPENS. insertAtCaret() calls _restoreCaret()
   first, and the range it restores was captured before these keystrokes — so
   asserting "typed" after an insert measures the insert, not the typing, and
   reads as a typing failure. */
const typed = await page.evaluate(() => {
  const ed = document.getElementById('ed');
  return { ok: ed.innerText.includes('TYPEDBYCHECK'), edLen: ed.innerHTML.length };
});
r.check(typed.ok, 'typing into the Pane 3 editor reaches the note body', `#ed ${typed.edLen} chars`);

/* Assert on TEXT, never on an id or class handed to insertAtCaret():
   execCommand('insertHTML') sanitises what it inserts and can drop both,
   and the editor's own chrome (fold arrows, drag grips) is stripped again
   on commit. Text is the only thing that survives the whole path. */
const edit = await page.evaluate(() => {
  window.insertAtCaret('<b>INSERTEDBYCHECK</b>');
  const ed = document.getElementById('ed');
  return { inserted: ed.innerText.includes('INSERTEDBYCHECK'), edLen: ed.innerHTML.length };
});
r.check(edit.inserted, 'insertAtCaret() lands content in the Pane 3 editor', `#ed now ${edit.edLen} chars`);

/* Autosave: a script-driven change fires no input event, so _edTouched() is
   what commits it. If this stops working, edits are lost on pane switch. */
const saved = await page.evaluate(async () => {
  const ed = document.getElementById('ed');
  window._edTouched?.(ed);
  await new Promise((k) => setTimeout(k, 1200));
  const art = DB.articles.find((a) => a.id === 'a1');
  return { ins: (art.content || '').includes('INSERTEDBYCHECK'), len: (art.content || '').length };
});
r.check(saved.ins, '_edTouched() commits an editor change into DB', `a1.content ${saved.len} chars`);

/* Outline: headings drive fold arrows. Folded into this block (not its own
   session) because it has no setup of its own — it rides on #ed already
   being open on a1 in edit mode, which this block just did above. */
const outline = await page.evaluate(() => {
  try { window._edColHeads?.(); } catch (e) { return { err: String(e) }; }
  const ed = document.getElementById('ed');
  return { heads: ed ? ed.querySelectorAll('h1,h2,h3,h4').length : -1 };
});
r.check(!outline.err && outline.heads >= 2, '_edColHeads() runs over the editor headings',
  outline.err || `${outline.heads} headings seen`);
await app.close();
});

/* ── 6b. v04.07: a line to write on, above and below the note ──────────── */
await r.block('6b-gutter-lines', async () => {
const app = await openApp();
const { page } = app;
/* The gutter is #ed's own padding and leftover height, so a click there
   lands on #ed itself — for the top, the bottom AND the sides alike. These
   drive REAL mouse clicks, because the caret is real browser state and a
   Range assembled in evaluate() is not what the editor is holding. */
const edSetup = async (html) => {
  await page.evaluate((h) => {
    const a = DB.articles.find((x) => x.id === 'a1');
    a.content = h; a.sectionState = {};
    ST.article = 'a1'; ST.editing = false; window.render(); window.startEdit();
  }, html);
  await page.waitForSelector('#ed');
  await page.waitForTimeout(150);
  return page.evaluate(() => {
    const ed = document.getElementById('ed');
    const b = ed.getBoundingClientRect();
    const k = [...ed.children].map((c) => c.getBoundingClientRect()).filter((x) => x.width || x.height);
    return { left: b.left, right: b.right, top: b.top, bottom: b.bottom,
      firstTop: k[0].top, lastBottom: k[k.length - 1].bottom };
  });
};
const edShape = () => page.evaluate(() => [...document.getElementById('ed').children]
  .map((c) => c.tagName + ':' + (c.textContent || '').replace(/[⠿▼▶]/g, '')).join(' | '));

/* BELOW: this used to drop the caret at the END of the last block, so on a
   note ending in a heading the typing carried on the heading itself. */
let g = await edSetup('<h2>TOPHEAD</h2><p>middle</p><h2>LASTHEAD</h2>');
await page.mouse.click(g.left + 120, Math.min(g.bottom - 6, g.lastBottom + 40));
await page.keyboard.type('BELOWTEXT');
await page.waitForTimeout(120);
const below = await page.evaluate(() => {
  const ed = document.getElementById('ed');
  const last = ed.lastElementChild;
  const heads = [...ed.querySelectorAll('h1,h2,h3,h4')];
  return { tag: last.tagName, text: (last.textContent || '').trim(),
    headClean: heads.every((h) => !/BELOWTEXT/.test(h.textContent)) };
});
r.check(below.tag === 'P' && below.text === 'BELOWTEXT' && below.headClean,
  'clicking below the last block opens a new line, not the end of the heading',
  `last is <${below.tag.toLowerCase()}> "${below.text}"`);

/* SIDE: a click beside a block is the browser's business, not ours. */
const sideBefore = await edShape();
await page.mouse.click(g.left + 3, (g.firstTop + g.lastBottom) / 2);
await page.waitForTimeout(120);
const sideAfter = await edShape();
r.check(sideBefore === sideAfter, 'clicking beside a block adds nothing',
  `${(await page.evaluate(() => document.getElementById('ed').children.length))} blocks, unchanged`);

/* ABOVE: a note opening with a heading had nothing in front of it to click
   into — the caret landed at offset 1 of the <h2>, between the fold grip and
   the fold arrow. */
g = await edSetup('<h2>TOPHEAD</h2><p>middle</p>');
if (g.top >= g.firstTop - 4) {
  r.pass('top gutter above the first heading', 'no gutter at this size — skipped');
} else {
  await page.mouse.click(g.left + 120, (g.top + g.firstTop) / 2);
  await page.keyboard.type('ABOVETEXT');
  await page.waitForTimeout(120);
  const above = await page.evaluate(() => {
    const ed = document.getElementById('ed');
    const f = ed.firstElementChild;
    return { tag: f.tagName, text: (f.textContent || '').trim(),
      headClean: [...ed.querySelectorAll('h1,h2,h3,h4')].every((h) => !/ABOVETEXT/.test(h.textContent)) };
  });
  r.check(above.tag === 'P' && above.text === 'ABOVETEXT' && above.headClean,
    'clicking above a leading heading opens a line in front of it',
    `first is <${above.tag.toLowerCase()}> "${above.text}"`);
}

/* A note that OPENS with a plain paragraph must keep the browser's own
   behaviour — the caret already lands at the start of that paragraph. */
g = await edSetup('<p>plainfirst</p><h2>TOPHEAD</h2>');
const plainBefore = await page.evaluate(() => document.getElementById('ed').children.length);
if (g.top < g.firstTop - 4) await page.mouse.click(g.left + 120, (g.top + g.firstTop) / 2);
await page.waitForTimeout(120);
const plainAfter = await page.evaluate(() => document.getElementById('ed').children.length);
r.check(plainBefore === plainAfter, 'a note starting with a paragraph is left to the browser',
  `${plainAfter} blocks, unchanged`);

/* The v03.67.01 "Enter above the first heading" rule tested the caret with
   pre.toString(), which counts the fold grip and arrow as characters — so it
   never fired once the chrome existed, and Enter split the heading into a
   stray chrome-only heading instead. _edPrefixText() strips the chrome. */
g = await edSetup('<h2>TOPHEAD</h2><p>middle</p>');
await page.evaluate(() => {
  const h = document.getElementById('ed').querySelector('h2');
  const t = [...h.childNodes].find((n) => n.nodeType === 3);
  const rg = document.createRange(); rg.setStart(t, 0); rg.collapse(true);
  const s = getSelection(); s.removeAllRanges(); s.addRange(rg);
  document.getElementById('ed').focus();
});
await page.keyboard.press('Enter');
await page.keyboard.type('ENTERTEXT');
await page.waitForTimeout(120);
const ent = await page.evaluate(() => {
  const ed = document.getElementById('ed');
  const f = ed.firstElementChild;
  const heads = [...ed.querySelectorAll('h1,h2,h3,h4')];
  return { tag: f.tagName, text: (f.textContent || '').trim(),
    stray: heads.some((h) => !(h.textContent || '').replace(/[⠿▼▶]/g, '').trim()) };
});
r.check(ent.tag === 'P' && ent.text === 'ENTERTEXT' && !ent.stray,
  'Enter at the start of the first heading writes above it, not into it',
  ent.stray ? 'left a chrome-only empty heading behind' : `first is <${ent.tag.toLowerCase()}> "${ent.text}"`);

/* A click on a heading's left edge landed the caret between the grip and the
   arrow, so typing went in among the chrome. It belongs at the start of the
   heading's own text — and the chrome must survive. */
g = await edSetup('<h2>TOPHEAD</h2><p>middle</p>');
const arr = await page.evaluate(() => {
  const a = document.getElementById('ed').querySelector('h2 .ed-col-arr');
  if (!a) return null;
  const b = a.getBoundingClientRect();
  return { x: b.right + 2, y: b.top + b.height / 2 };
});
if (!arr) r.fail('caret nudged out of a heading’s fold chrome', 'no .ed-col-arr was injected');
else {
  await page.mouse.click(arr.x, arr.y);
  await page.keyboard.type('Z');
  await page.waitForTimeout(120);
  const nudge = await page.evaluate(() => {
    const h = document.getElementById('ed').querySelector('h2');
    return { text: (h.textContent || '').replace(/[⠿▼▶]/g, ''),
      chrome: !!(h.querySelector('.ed-col-grip') && h.querySelector('.ed-col-arr')) };
  });
  r.check(nudge.text === 'ZTOPHEAD' && nudge.chrome,
    'typing at a heading’s left edge writes at the front of the title',
    `heading reads "${nudge.text}", chrome ${nudge.chrome ? 'intact' : 'LOST'}`);
}

/* Opening a line and then walking away must not dirty the note by itself —
   nothing in the gutter path calls _edTouched().
   The settle wait is not padding: a debounced autosave armed by the TYPING in
   the checks above outlives its editor (renderP3C() builds a fresh #ed, the
   old timer still fires and commits whatever #ed holds by then). Without it
   this check measures that stale timer and reads as a failure that isn't one.
   _ED_AUTOSAVE_MAX_MS is the ceiling, so wait past it on both sides. */
g = await edSetup('<h2>TOPHEAD</h2><p>middle</p>');
await page.waitForTimeout(2800);
const clean = await page.evaluate(() => ({ before: DB.articles.find((a) => a.id === 'a1').content }));
await page.mouse.click(g.left + 120, Math.min(g.bottom - 6, g.lastBottom + 40));
await page.waitForTimeout(2800);
const stillClean = await page.evaluate((b) => { const c = DB.articles.find((a) => a.id === 'a1').content; return { same: c === b, before: b, after: c }; }, clean.before);
r.check(stillClean.same, 'opening a line without typing leaves the note untouched in DB',
  stillClean.same ? 'no autosave fired on a bare click' : `before=${JSON.stringify(stillClean.before)}\nafter =${JSON.stringify(stillClean.after)}`);

await app.close();
});

/* ── 6c. v04.08: the read view's chrome folded into two rows ───────────── */
await r.block('6c-read-chrome', async () => {
const app = await openApp();
const { page } = app;
/* The note view used to stack six rows before the note's first line. Home,
   the type chips and the section tools now live in the Pane-3 toolbar, and
   the version strip and the date line share one meta row. */
const viewNote = async (html, aid = 'a1') => {
  await page.evaluate(({ h, id }) => {
    const a = DB.articles.find((x) => x.id === id);
    if (h != null) a.content = h;
    ST.editing = false; ST.article = id; window.render();
  }, { h: html, id: aid });
  await page.waitForTimeout(200);
};

await viewNote('<h2>ALPHA</h2><p>alpha body</p><h2>BETA</h2><p>beta body</p>');
const folded = await page.evaluate(() => ({
  kindRow: !!document.querySelector('#p3c .kind-bar'),
  colRow: !!document.querySelector('#p3c .col-toolbar'),
  homeRow: (document.getElementById('p3-srch-bar')?.textContent || '').trim(),
  homeInTb: !!document.querySelector('#p3h button[onclick="goHome()"]'),
  chipsInTb: !!document.querySelector('#p3h .p3h-nti-inline .nti-chip, #p3h .p3h-nti-inline .nti-no-type'),
  typesInTb: !!document.querySelector('#p3h .nti-picker-btn'),
  colBtn: document.getElementById('col-tb-wrap') ? getComputedStyle(document.getElementById('col-tb-wrap')).display : 'MISSING',
}));
r.check(!folded.kindRow && !folded.colRow && !folded.homeRow,
  'the read view no longer stacks a Home row, a type row and a section-tools row',
  `kind-bar ${folded.kindRow ? 'STILL THERE' : 'gone'} · col-toolbar ${folded.colRow ? 'STILL THERE' : 'gone'} · Home row ${folded.homeRow ? 'STILL THERE' : 'gone'}`);
r.check(folded.homeInTb && folded.chipsInTb && folded.typesInTb && folded.colBtn !== 'none',
  'Home, the type chips and the section tools moved into the Pane-3 toolbar',
  `home ${folded.homeInTb} · chips ${folded.chipsInTb} · Types ${folded.typesInTb} · section-tools display ${folded.colBtn}`);

/* The version strip and the date line share ONE line when there is room. */
const meta = await page.evaluate(() => {
  const row = document.querySelector('#p3c .p3-meta-row');
  if (!row) return null;
  const v = row.querySelector('.ver-strip'), d = row.querySelector('.note-dateline');
  if (!v || !d) return { v: !!v, d: !!d };
  const vb = v.getBoundingClientRect(), db2 = d.getBoundingClientRect();
  return { v: true, d: true, sameLine: Math.abs(vb.top - db2.top) < 24, dateRight: db2.left > vb.right };
});
r.check(meta && meta.v && meta.d && meta.sameLine && meta.dateRight,
  'the version strip and the date line share one row, dates to the right',
  meta ? `sameLine ${meta.sameLine} · dates right of versions ${meta.dateRight}` : 'no .p3-meta-row rendered');

/* The bug v04.08 found: fitting was first written against window.innerWidth,
   but on a 1215px screen the three-pane layout leaves Pane 3 only ~485px wide
   — so a window-width test read "desktop, plenty of room" and squeezed the
   type chips to ZERO width, silently removing them.
   UPDATED for v04.09, which deliberately changed half of what this asserted:
   the row no longer wraps, so at 485px the Types/Attach/Archive buttons are
   FOLDED into the 🏷 palette on purpose and are 0px wide by design. What must
   still hold is that nothing is lost — the note's own type chip stays visible,
   and Types is still reachable, from the palette button if not inline. */
await page.setViewportSize({ width: 1215, height: 661 });
await viewNote(null);
const narrow = await page.evaluate(() => {
  const vis = (el) => !!el && el.offsetParent !== null;
  const p3 = document.getElementById('p3').getBoundingClientRect();
  const chip = document.querySelector('#p3h .p3h-nti-inline .nti-chip, #p3h .p3h-nti-inline .nti-no-type');
  const types = document.querySelector('#p3h .p3h-nti-inline .nti-picker-btn');
  const grpBtn = document.getElementById('p3h-nti-grp');
  return { p3w: Math.round(p3.width),
    chipW: chip && vis(chip) ? Math.round(chip.getBoundingClientRect().width) : 0,
    typesInline: vis(types), typesViaPalette: vis(grpBtn),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
});
r.check(narrow.chipW > 0 && (narrow.typesInline || narrow.typesViaPalette) && narrow.overflow <= 1,
  'at a narrow Pane 3 the type chip stays visible and Types stays reachable',
  `Pane 3 ${narrow.p3w}px · chip ${narrow.chipW}px · Types inline ${narrow.typesInline} / via palette ${narrow.typesViaPalette} · overflow ${narrow.overflow}px`);
await page.setViewportSize({ width: 1400, height: 900 });
await page.waitForTimeout(150);

/* The section-tools button is driven by whether the note HAS headings — that
   is decided in _initCollapsible(), the only place that knows. */
await viewNote('<p>no headings at all here</p>');
const noHead = await page.evaluate(() => getComputedStyle(document.getElementById('col-tb-wrap')).display);
await viewNote('<h2>ALPHA</h2><p>alpha body</p><h2>BETA</h2><p>beta body</p>');
const withHead = await page.evaluate(() => getComputedStyle(document.getElementById('col-tb-wrap')).display);
r.check(noHead === 'none' && withHead !== 'none',
  'the section-tools button shows only on a note that has headings',
  `no headings → ${noHead} · with headings → ${withHead}`);

/* Collapse all / Expand all still work, now from the popover. */
await page.click('#col-tb-btn');
await page.waitForTimeout(150);
const popBtns = await page.evaluate(() => [...document.querySelectorAll('#col-pop button')].map((b) => b.textContent.trim()));
await page.evaluate(() => [...document.querySelectorAll('#col-pop button')].find((b) => /Collapse all/.test(b.textContent)).click());
await page.waitForTimeout(250);
const collapsed = await page.evaluate(() => ({
  clp: document.querySelectorAll('#p3c .col-sec.clp').length,
  hidden: [...document.querySelectorAll('#p3c .col-body')].every((b) => b.style.display === 'none'),
}));
await page.click('#col-tb-btn');
await page.waitForTimeout(150);
await page.evaluate(() => [...document.querySelectorAll('#col-pop button')].find((b) => /Expand all/.test(b.textContent)).click());
await page.waitForTimeout(250);
const expanded = await page.evaluate(() => document.querySelectorAll('#p3c .col-sec.clp').length);
r.check(popBtns.length === 3 && collapsed.clp === 2 && collapsed.hidden && expanded === 0,
  'Collapse all / Expand all still work from the section-tools popover',
  `${popBtns.length} actions · collapsed ${collapsed.clp} · expanded back to ${expanded}`);

/* Every control that moved must still DO its job from its new home.
   UPDATED for v04.11, which deliberately moved both controls this asserted:
   🏷 Types is the first row of the 📎 Attach menu now, and 📦 Archive left the
   read toolbar for ⋯ More. Clicking `#p3h .kind-arch-btn` threw here — the
   button is genuinely gone from read mode, which is the change, not a break.
   What must still hold is that both still WORK, from their new homes. */
await page.evaluate(() => document.querySelector('#p3h .nti-attach-btn').click());
await page.waitForTimeout(250);
const attachRows = await page.evaluate(() => (document.getElementById('ctx')?.textContent || ''));
await page.evaluate(() => {
  [...document.querySelectorAll('#ctx .ci')].find((c) => /Note Type/.test(c.textContent))?.click();
});
await page.waitForTimeout(300);
const typesOpen = await page.evaluate(() => {
  const p = document.getElementById('nti-picker');
  if (!p || !p.classList.contains('open')) return null;
  const b = p.getBoundingClientRect();
  /* It is positioned from the menu row it was clicked on. A row measured
     after the menu was hidden would be 0×0 and put the picker in the corner. */
  return { open: true, left: Math.round(b.left), top: Math.round(b.top) };
});
await page.evaluate(() => { closeNtiPicker(); hideCtx(); });
const archBefore = await page.evaluate(() => !!DB.articles.find((a) => a.id === 'a1').archived);
await page.evaluate(() => {
  window.showArtCtx({ clientX: 40, clientY: 60, preventDefault() {}, stopPropagation() {} }, 'a1');
  [...document.querySelectorAll('#ctx .ci')].find((c) => /Archive/.test(c.textContent)).click();
});
await page.waitForTimeout(300);
const archAfter = await page.evaluate(() => !!DB.articles.find((a) => a.id === 'a1').archived);
await page.evaluate((v) => { const a = DB.articles.find((x) => x.id === 'a1'); a.archived = v; window.render(); }, archBefore);
r.check(/Note Type/.test(attachRows) && /Folder/.test(attachRows)
  && typesOpen && typesOpen.top > 10 && archBefore !== archAfter,
  'Note Type opens from the Attach menu, anchored to its row, and Archive works from ⋯',
  `Attach menu "${attachRows.replace(/\s+/g, ' ').slice(0, 60)}" · picker ${typesOpen ? `at ${typesOpen.left},${typesOpen.top}` : 'DID NOT OPEN'} · archive ${archBefore} → ${archAfter}`);

/* The landing page has no Pane-3 toolbar to carry Home, so it keeps its row. */
await page.evaluate(() => { ST.article = null; ST.editing = false; window.render(); });
await page.waitForTimeout(250);
const landing = await page.evaluate(() => (document.getElementById('p3-srch-bar')?.textContent || '').trim());
r.check(/Home/.test(landing), 'the landing page keeps its own Home row', landing || '(empty)');

/* Edit mode was NOT part of this round and must be exactly as it was. */
await page.evaluate(() => { ST.article = 'a1'; ST.editing = false; window.render(); window.startEdit(); });
await page.waitForTimeout(300);
const editTb = await page.evaluate(() => ({
  unified: !!document.querySelector('.p3h-unified-tb'),
  editing: document.getElementById('p3h').classList.contains('editing'),
  dir: getComputedStyle(document.getElementById('p3h')).flexDirection,
}));
r.check(editTb.unified && editTb.editing && editTb.dir === 'column',
  'edit mode’s own toolbar is untouched by the view-mode rearrangement',
  `unified bar ${editTb.unified} · #p3h.editing ${editTb.editing} · ${editTb.dir}`);
await page.evaluate(() => { ST.editing = false; ST.article = 'a1'; window.render(); });
await page.waitForTimeout(200);

await app.close();
});

/* ── 6d. v04.09: one row of buttons, bunched by type when it will not fit ─ */
await r.block('6d-1-fold-progression', async () => {
/* On a phone v04.08's wrapping toolbar became THREE rows. The row is nowrap
   now and folds by measuring itself. These open their own app per size,
   because the fold depends on the width of Pane 3, not of the window. */
const TB_SIZES = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'narrow Pane 3', width: 1215, height: 661 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'wide', width: 1920, height: 1000 },
];
const tbRows = [];
for (const vp of TB_SIZES) {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  await s.page.evaluate(() => { const a = DB.articles.find((x) => x.id === 'a1');
    a.content = '<h2>Alpha</h2><p>a</p>'; selArt('a1'); });
  await s.page.waitForTimeout(450);
  tbRows.push({ vp, m: await s.page.evaluate(() => {
    const el = document.getElementById('p3h');
    const r = el.getBoundingClientRect();
    const vis = (b) => b.offsetParent !== null;
    const btns = [...el.querySelectorAll('button')].filter(vis);
    const rowTops = new Set(btns.map((b) => Math.round(b.getBoundingClientRect().top / 8)));
    return {
      paneW: el.clientWidth, rowH: Math.round(r.height), rows: rowTops.size,
      overflow: el.scrollWidth - el.clientWidth,
      /* UPDATED for v04.10, which inserted a fold stage between 'tight' and
         'tighter': the two pop-up buttons drop their words. Without this arm
         a row folded to 'nolbl' would read as 'full' and the progression
         check below would be measuring nothing. */
      mode: el.classList.contains('p3h-tightest') ? 'tightest'
          : el.classList.contains('p3h-tighter') ? 'tighter'
          : el.classList.contains('p3h-nolbl') ? 'nolbl'
          : el.classList.contains('p3h-tight') ? 'tight' : 'full',
      minH: Math.min(...btns.map((b) => Math.round(b.getBoundingClientRect().height))),
      minW: Math.min(...btns.map((b) => Math.round(b.getBoundingClientRect().width))),
      editVisible: btns.some((b) => /Edit/.test(b.textContent)),
      /* Everything that can fold must still be REACHABLE — inline or behind
         its palette button. Nothing may simply disappear. */
      actionsReachable: !!(el.querySelector('.p3h-actions') && vis(el.querySelector('.p3h-actions')))
        || vis(document.getElementById('p3h-act-grp')),
      typesReachable: !!(el.querySelector('.p3h-nti-inline .nti-picker-btn') && vis(el.querySelector('.p3h-nti-inline .nti-picker-btn')))
        || vis(document.getElementById('p3h-nti-grp')),
      clipped: btns.filter((b) => b.getBoundingClientRect().right > r.right + 0.5).length,
    };
  }) });
  await s.close();
}
const oneRow = tbRows.filter((x) => x.m.rows > 1 || x.m.clipped > 0);
r.check(oneRow.length === 0, 'the note toolbar is one row at every size, with nothing clipped off it',
  tbRows.map((x) => `${x.vp.name} ${x.m.paneW}px → ${x.m.rows} row(s), ${x.m.clipped} clipped`).join(' · '));

const folds = tbRows.map((x) => x.m.mode);
r.check(tbRows.every((x) => x.m.overflow <= 1) && folds.includes('full') && folds.some((f) => f !== 'full'),
  'it folds progressively as Pane 3 narrows, and never overflows',
  tbRows.map((x) => `${x.vp.name} ${x.m.paneW}px → ${x.m.mode} (over ${x.m.overflow}px)`).join(' · '));

r.check(tbRows.every((x) => x.m.editVisible && x.m.actionsReachable && x.m.typesReachable),
  'folding hides nothing — Edit stays out, actions and Types stay reachable',
  tbRows.map((x) => `${x.vp.name}: edit ${x.m.editVisible}, actions ${x.m.actionsReachable}, types ${x.m.typesReachable}`).join(' · '));

const phone = tbRows.find((x) => x.vp.name === 'phone').m;
const desk = tbRows.find((x) => x.vp.name === 'wide').m;
r.check(phone.minH >= 42 && phone.minW >= 42 && desk.minH >= 34 && desk.minW >= 26,
  'the toolbar buttons are a real touch size — 42px+ on a phone',
  `phone smallest ${phone.minW}×${phone.minH}px · wide smallest ${desk.minW}×${desk.minH}px`);

});
/* The palettes must actually DO the things they list. */
await r.block('6d-2-palettes-do-things', async () => {
{
  const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
  await s.page.evaluate(() => { const a = DB.articles.find((x) => x.id === 'a1');
    a.content = '<h2>Alpha</h2><p>a</p>'; selArt('a1'); });
  await s.page.waitForTimeout(450);
  await s.page.click('#p3h-act-grp');
  await s.page.waitForTimeout(250);
  const pal = await s.page.evaluate(() => {
    const p = document.getElementById('p3h-pal');
    return { open: !!p?.classList.contains('open'),
      labels: [...p.querySelectorAll('.p3h-pal-btn')].map((b) => b.textContent.trim()),
      /* UPDATED for v04.34, and INVERTED. It used to require the opposite —
         "pop-out is hidden under 900px, so the palette must not offer what
         the app will refuse to show" — which was true of the app and is no
         longer true of it: the owner asked for the pop-ups on the phone and
         the tablet, and this card is the surface that reaches them there,
         because the phone's read bar has no room for two more buttons. The
         old assertion is kept as a measurement, with its sense reversed,
         rather than deleted: if the rows ever fall out of this card again,
         the phone loses the feature silently.
         UPDATED for v04.10: these rows are named "Multi Notes Pop-Up" and
         "Single Note Pop-Up" now — the old /Pop out|as a panel/ could never
         match again and the check would have passed while blind. */
      offersPopout: /Pop-Up/i.test(p.textContent),
      popFns: !p ? [] : [...p.querySelectorAll('.p3h-pal-btn')]
        .map((b) => (b.getAttribute('onclick') || '').match(/openNotePopup\('[^']+','(\w+)'\)/))
        .filter(Boolean).map((m) => m[1]),
      minH: Math.min(...[...p.querySelectorAll('.p3h-pal-btn')].map((b) => Math.round(b.getBoundingClientRect().height))) };
  });
  /* UPDATED for v04.11. This clicked "Make a copy" in the palette; the palette
     mirrors the row, and Make a copy / Archive / Delete left the row for ⋯
     More, so that row is gone by design and the click threw. What must still
     hold is that the palette REACHES them — one tap further in, through ⋯ —
     and that a copy really gets made at the end of it. */
  const nBefore = await s.page.evaluate(() => DB.articles.length);
  await s.page.evaluate(() => [...document.querySelectorAll('#p3h-pal .p3h-pal-btn')].find((b) => /^⋯|More/.test(b.textContent)).click());
  await s.page.waitForTimeout(300);
  const more = await s.page.evaluate(() => {
    const t = document.getElementById('ctx')?.textContent || '';
    return { copy: /Make a copy/.test(t), arch: /Archive/.test(t), del: /Delete/.test(t) };
  });
  await s.page.evaluate(() => [...document.querySelectorAll('#ctx .ci')].find((c) => /Make a copy/.test(c.textContent)).click());
  await s.page.waitForTimeout(500);
  const nAfter = await s.page.evaluate(() => DB.articles.length);
  await s.page.click('#p3h-nti-grp');
  await s.page.waitForTimeout(250);
  const ntiPal = await s.page.evaluate(() => {
    const p = document.getElementById('p3h-pal');
    /* 🏷 Types left the bar for the Attach menu in v04.11, so the type palette
       carried the chips and 📎 Attach — Types one tap inside Attach.
       v04.30 — on a PHONE that palette is the spread-open card: the type is a
       `🏷 Note Type · General` row calling openNtiPicker directly, and there
       is deliberately no 📎 middleman. So the question is asked as "can the
       type be changed from this palette", by the function, rather than as
       "is there chip markup in it" — which was only ever one way of being
       true. A tablet and a laptop still get the chip card. */
    const fns = !p ? '' : [...p.querySelectorAll('button')].map((b) => b.getAttribute('onclick') || '').join(' ');
    return { type: !!p && (/No type|nti-chip/.test(p.innerHTML) || /openNtiPicker\(/.test(fns)),
      attach: !!p && (/Attach/.test(p.textContent) || /openJournalPicker\(/.test(fns)) };
  });
  r.check(pal.open && pal.labels.length >= 5 && pal.offersPopout
    && pal.popFns.includes('float') && pal.popFns.includes('panel') && pal.minH >= 42
    && more.copy && more.arch && more.del
    && nAfter === nBefore + 1 && ntiPal.type && ntiPal.attach,
    'the palettes list the folded buttons with words, at a tappable size, and they work',
    `${pal.labels.length} actions (${pal.minH}px tall) · pop-out offered on a phone: ${pal.offersPopout} [${pal.popFns.join('/')}] · ⋯ holds copy ${more.copy}/archive ${more.arch}/delete ${more.del} · copy made ${nBefore}→${nAfter} · type reachable ${ntiPal.type} / attach rows ${ntiPal.attach}`);
  await s.close();
}
});


/* ── 7. The data round-trip — the invariant that matters most ──────────── */
await r.block('7-data-roundtrip', async () => {
const app = await openApp();
const { page } = app;
/* Save File writes the whole notebook into <script id="nd">. If a single id
   fails to survive that trip, notes have been lost silently. */
const trip = await page.evaluate(() => {
  const before = { f: DB.folders.map((x) => x.id), a: DB.articles.map((x) => x.id) };
  const out = window.getExportHTML();
  const doc = new DOMParser().parseFromString(out, 'text/html');
  const nd = doc.getElementById('nd');
  let after = null, parseErr = null;
  try { after = JSON.parse(nd.textContent); } catch (e) { parseErr = String(e); }
  return {
    before, parseErr,
    lostF: after ? before.f.filter((id) => !after.folders.some((x) => x.id === id)) : before.f,
    lostA: after ? before.a.filter((id) => !after.articles.some((x) => x.id === id)) : before.a,
    hasScript: /<meta name="app-version"/.test(out) && out.includes('function loadDB'),
    liveIntact: DB.folders.length === before.f.length && DB.articles.length === before.a.length,
    bytes: out.length,
  };
});
r.check(!trip.parseErr && trip.lostF.length === 0 && trip.lostA.length === 0,
  'Save File round-trip keeps every folder and every note',
  trip.parseErr ? `exported <script id="nd"> did not parse: ${trip.parseErr}`
    : (trip.lostF.length || trip.lostA.length) ? `lost folders ${trip.lostF.join(',')} / notes ${trip.lostA.join(',')}`
    : `${trip.before.f.length} folders + ${trip.before.a.length} notes survived, ${(trip.bytes / 1024 | 0)} KB`);
r.check(trip.hasScript, 'the exported file is the whole app, not just the data',
  trip.hasScript ? 'carries the version tag and the app script' : 'export is missing the app script — a saved copy would not run');
r.check(trip.liveIntact, 'exporting does not disturb the live notebook', trip.liveIntact ? 'DB unchanged' : 'DB changed during export');

await app.close();
});
/* ── 8. mergeDB never drops a side ─────────────────────────────────────── */
await r.block('8-mergeDB-union', async () => {
const app = await openApp();
const { page } = app;
/* Cross-device sync runs through mergeDB(local, remote). A union that drops
   either side is how a note "vanishes after syncing". */
const merged = await page.evaluate(() => {
  const now = new Date().toISOString();
  const local = { folders: [{ id: 'L1', name: 'local only', order: 1, updatedAt: now }], articles: [{ id: 'la', title: 'local note', content: '<p>l</p>', folderIds: ['L1'], updatedAt: now, createdAt: now }], sections: [], trash: [] };
  const remote = { folders: [{ id: 'R1', name: 'remote only', order: 2, updatedAt: now }], articles: [{ id: 'ra', title: 'remote note', content: '<p>r</p>', folderIds: ['R1'], updatedAt: now, createdAt: now }], sections: [], trash: [] };
  const m = window.mergeDB(local, remote);
  return { f: m.folders.map((x) => x.id).sort(), a: m.articles.map((x) => x.id).sort() };
});
r.check(merged.f.join() === 'L1,R1' && merged.a.join() === 'la,ra',
  'mergeDB() unions both devices instead of picking a winner',
  `folders ${merged.f.join(',')} · notes ${merged.a.join(',')}`);

await app.close();
});
/* ── 9. A newer edit wins, an older one does not overwrite it ──────────── */
await r.block('9-newer-edit-wins', async () => {
const app = await openApp();
const { page } = app;
const newest = await page.evaluate(() => {
  const old = new Date(Date.now() - 6e5).toISOString(), fresh = new Date().toISOString();
  const base = (t, txt) => ({ folders: [], sections: [], trash: [], articles: [{ id: 'x', title: 'x', content: txt, folderIds: [], createdAt: old, updatedAt: t }] });
  return {
    remoteNewer: window.mergeDB(base(old, '<p>old</p>'), base(fresh, '<p>new</p>')).articles[0].content,
    localNewer: window.mergeDB(base(fresh, '<p>new</p>'), base(old, '<p>old</p>')).articles[0].content,
  };
});
r.check(newest.remoteNewer === '<p>new</p>' && newest.localNewer === '<p>new</p>',
  'mergeDB() keeps the newest edit whichever side it came from',
  `remote-newer → ${newest.remoteNewer} · local-newer → ${newest.localNewer}`);

await app.close();
});
/* ── 10. Deleting is still possible ────────────────────────────────────── */
await r.block('10-delete', async () => {
const app = await openApp();
const { page } = app;
/* "Nothing is ever lost" must not become "nothing can be deleted" — the
   owner's own deletions have to work, through Trash. */
const del = await page.evaluate(() => {
  const before = DB.articles.length, trashBefore = (DB.trash || []).length;
  window.trashArt('a2');
  return { gone: !DB.articles.some((a) => a.id === 'a2'), before, after: DB.articles.length,
    inTrash: (DB.trash || []).some((t) => t?.item?.id === 'a2'), trashBefore, trashAfter: (DB.trash || []).length };
});
r.check(del.gone && del.inTrash, 'a deleted note leaves the list and lands in Trash',
  `${del.before}→${del.after} notes, trash ${del.trashBefore}→${del.trashAfter}`);

await app.close();
});
/* ── 11. mergeDB() resolves DB.theme per key — the v04.40 defect ────────── */
await r.block('11-theme-perkey', async () => {
const app = await openApp();
const { page } = app;
/* theme was the one top-level key missing from mergeDB's explicit list, so
   Object.assign({},local) at the top of the function left it there
   untouched — local's settings always won outright, remote's were thrown
   away, whichever side was passed as which argument. Fixed by merging theme
   per key against a companion themeAt stamp map, same pattern as
   tagColors/tagColorsAt just above it in mergeDB. */
const themeMerge = await page.evaluate(() => {
  const base = (theme, themeAt) => ({ folders: [], sections: [], trash: [], articles: [], theme, themeAt });
  const t0 = 1000, t1 = 2000;
  const fwd = window.mergeDB(base({ preset: 'forest' }, { preset: t0 }), base({ preset: 'sand' }, { preset: t1 }));
  const rev = window.mergeDB(base({ preset: 'sand' }, { preset: t1 }), base({ preset: 'forest' }, { preset: t0 }));
  const both = window.mergeDB(
    base({ preset: 'sand', fonts: { global: 100 } }, { preset: t1, fonts: t0 }),
    base({ preset: 'forest', fonts: { global: 120 } }, { preset: t0, fonts: t1 }),
  );
  const noStamps = window.mergeDB(
    base({ preset: 'sand', fonts: { global: 111 } }, {}),
    base({ preset: 'forest', fonts: { global: 100 } }, {}),
  );
  const unknownKey = window.mergeDB(
    { folders: [], sections: [], trash: [] },
    { folders: [], sections: [], trash: [], futureFeature: { x: 1 } },
  );
  return {
    fwd: fwd.theme.preset,
    rev: rev.theme.preset,
    bothPreset: both.theme.preset, bothFonts: both.theme.fonts.global,
    noStampsPreset: noStamps.theme.preset, noStampsFonts: noStamps.theme.fonts.global,
    unknownKey: unknownKey.futureFeature && unknownKey.futureFeature.x,
  };
});
r.check(themeMerge.fwd === 'sand', 'a settings change on the remote side reaches the merged result',
  `preset → ${themeMerge.fwd} (wanted the remote, newer, "sand")`);
r.check(themeMerge.rev === 'sand', 'the same holds in reverse — a newer local setting is not overwritten by a stale remote one',
  `preset → ${themeMerge.rev} (wanted the local, newer, "sand")`);
r.check(themeMerge.bothPreset === 'sand' && themeMerge.bothFonts === 120,
  'two different settings changed on two different devices both survive — not a whole-object swap',
  `preset (local, newer) → ${themeMerge.bothPreset} · fonts.global (remote, newer) → ${themeMerge.bothFonts}`);
r.check(themeMerge.noStampsPreset === 'sand' && themeMerge.noStampsFonts === 111,
  'a notebook whose theme carries no stamps at all (an existing device upgrading) keeps its own settings, nothing blanked',
  `preset → ${themeMerge.noStampsPreset} · fonts.global → ${themeMerge.noStampsFonts} (wanted local’s own "sand"/111, unchanged)`);
r.check(themeMerge.unknownKey === 1, 'an unknown/new top-level key on remote reaches the merged result instead of being silently dropped',
  `futureFeature.x → ${themeMerge.unknownKey}`);

await app.close();
});
/* ── 12. mergeDB() resolves DB.theme sub-objects at the LEAF — the v04.42 defect ── */
await r.block('12-theme-leaf-merge', async () => {
const app = await openApp();
const { page } = app;
/* v04.40 resolved theme per TOP-LEVEL key, which is still too coarse for the
   several theme values that are themselves object maps written one sub-key
   at a time (fonts, custom, dbColors, headingStyles, calLayers, templates,
   calState, accordionSec, mwCatDefaultOpen, fwPos, modalPos, pinPanelPos):
   the whole object travelled on whichever device's stamp was newer, so a
   sidebar-font change on the phone and a content-font change on the laptop
   could not both survive one sync. _mergeThemeVals()/_mergeThemeObjKey()
   now resolve a key that is a plain object on both sides sub-key by
   sub-key, via the dotted stamps _stampThemeTouches() now writes
   (DB.themeAt['fonts.sidebar']), falling back to the parent's top-level
   stamp for a pre-v04.42 notebook that has never written one. */
const leafMerge = await page.evaluate(() => {
  const base = (theme, themeAt) => ({ folders: [], sections: [], trash: [], articles: [], theme, themeAt });
  const fontsBoth = window.mergeDB(
    base({ fonts: { global: 100, sidebar: 120, list: 100, content: 100 } }, { 'fonts.sidebar': 1000 }),
    base({ fonts: { global: 100, sidebar: 100, list: 100, content: 130 } }, { 'fonts.content': 2000 }),
  );
  const customBoth = window.mergeDB(
    base({ custom: { forest: '#111111' } }, { 'custom.forest': 1000 }),
    base({ custom: { sand: '#222222' } }, { 'custom.sand': 2000 }),
  );
  const sameKeyFwd = window.mergeDB(
    base({ fonts: { sidebar: 100 } }, { 'fonts.sidebar': 1000 }),
    base({ fonts: { sidebar: 130 } }, { 'fonts.sidebar': 2000 }),
  );
  const sameKeyRev = window.mergeDB(
    base({ fonts: { sidebar: 130 } }, { 'fonts.sidebar': 2000 }),
    base({ fonts: { sidebar: 100 } }, { 'fonts.sidebar': 1000 }),
  );
  const unstampedRemote = window.mergeDB(
    base({ fonts: { sidebar: 130 } }, { 'fonts.sidebar': 1000 }),
    base({ fonts: { sidebar: 100 } }, {}),
  );
  const unstampedLocal = window.mergeDB(
    base({ fonts: { sidebar: 100 } }, {}),
    base({ fonts: { sidebar: 130 } }, { 'fonts.sidebar': 1000 }),
  );
  const arrFwd = window.mergeDB(
    base({ pinTabIds: ['a', 'b'] }, { pinTabIds: 1000 }),
    base({ pinTabIds: ['c'] }, { pinTabIds: 2000 }),
  );
  const arrRev = window.mergeDB(
    base({ pinTabIds: ['c'] }, { pinTabIds: 2000 }),
    base({ pinTabIds: ['a', 'b'] }, { pinTabIds: 1000 }),
  );
  let mismatchErr = null, mismatchFonts;
  try {
    const mismatch = window.mergeDB(
      base({ fonts: { global: 100 } }, { fonts: 1000 }),
      base({ fonts: 130 }, { fonts: 2000 }),
    );
    mismatchFonts = mismatch.theme.fonts;
  } catch (e) { mismatchErr = String(e); }
  return {
    fontsSidebar: fontsBoth.theme.fonts.sidebar, fontsContent: fontsBoth.theme.fonts.content,
    customForest: customBoth.theme.custom.forest, customSand: customBoth.theme.custom.sand,
    sameKeyFwd: sameKeyFwd.theme.fonts.sidebar, sameKeyRev: sameKeyRev.theme.fonts.sidebar,
    unstampedRemote: unstampedRemote.theme.fonts.sidebar, unstampedLocal: unstampedLocal.theme.fonts.sidebar,
    arrFwd: arrFwd.theme.pinTabIds, arrRev: arrRev.theme.pinTabIds,
    mismatchErr, mismatchFonts,
  };
});
r.check(leafMerge.fontsSidebar === 120 && leafMerge.fontsContent === 130,
  'two different sub-keys of theme.fonts changed on two devices both survive one merge',
  `fonts.sidebar (local, newer) → ${leafMerge.fontsSidebar} · fonts.content (remote, newer) → ${leafMerge.fontsContent} (wanted 120 and 130 — a whole-object swap could only ever keep one)`);
r.check(leafMerge.customForest === '#111111' && leafMerge.customSand === '#222222',
  'two different swatches of theme.custom changed on two devices both survive one merge',
  `custom.forest (local only) → ${leafMerge.customForest} · custom.sand (remote only) → ${leafMerge.customSand}`);
r.check(leafMerge.sameKeyFwd === 130 && leafMerge.sameKeyRev === 130,
  'the same theme.fonts sub-key changed on both sides resolves to the newer stamp, deterministically whichever side it came from',
  `local-older → ${leafMerge.sameKeyFwd} · local-newer → ${leafMerge.sameKeyRev} (wanted 130, the newer value, both times)`);
r.check(leafMerge.unstampedRemote === 130 && leafMerge.unstampedLocal === 130,
  'an unstamped, pre-v04.40-shape side is never blanked, and never wrongly overrides a stamped side, in either direction',
  `stamped local (130) vs unstamped remote (100) → ${leafMerge.unstampedRemote} · unstamped local (100) vs stamped remote (130) → ${leafMerge.unstampedLocal} (wanted 130 both times — the stamped value)`);
r.check(JSON.stringify(leafMerge.arrFwd) === '["c"]' && JSON.stringify(leafMerge.arrRev) === '["c"]',
  'an array-valued theme key (pinTabIds) still merges as one whole value, never per index',
  `local-older → ${JSON.stringify(leafMerge.arrFwd)} · local-newer → ${JSON.stringify(leafMerge.arrRev)} (wanted ["c"], the newer array, both times — never an interleaved result)`);
r.check(!leafMerge.mismatchErr && leafMerge.mismatchFonts === 130,
  'a theme key that is a plain object on one side and a scalar on the other does not throw, and falls back to the whole-key comparison',
  leafMerge.mismatchErr ? `threw: ${leafMerge.mismatchErr}`
    : `fonts → ${JSON.stringify(leafMerge.mismatchFonts)} (remote's scalar, newer stamp, replaced the local object whole)`);

await app.close();
});
/* ── 13. _stampThemeTouches() itself writes the dotted stamp ────────────── */
await r.block('13-stampThemeTouches', async () => {
const app = await openApp();
const { page } = app;
/* Check 12 proves mergeDB() reads a dotted stamp correctly — but every one of
   those stamps was hand-written straight into the test (`{ 'fonts.sidebar':
   1000 }`), so it proves nothing about whether _stampThemeTouches() ever
   actually produces one. Reverting only the stamping half back to
   DB.themeAt[k]=now leaves check 12 fully green while every real device goes
   back to losing a setting, because no dotted stamp is ever written and
   every sub-key falls through to the parent stamp. These checks drive
   _stampThemeTouches() itself, not a literal standing in for it. */
const stampFn = await page.evaluate(() => {
  const snapshot = () => JSON.parse(JSON.stringify(DB.theme));

  DB.theme = { fonts: { global: 100, sidebar: 100, list: 100, content: 100 } };
  DB.themeAt = {};
  _seedThemeSnap();
  DB.theme.fonts = Object.assign({}, DB.theme.fonts, { sidebar: 120 });
  _stampThemeTouches();
  const subKey = { dotted: DB.themeAt['fonts.sidebar'], parent: DB.themeAt.fonts };

  DB.theme = { preset: 'forest' };
  DB.themeAt = {};
  _seedThemeSnap();
  DB.theme.preset = 'sand';
  _stampThemeTouches();
  const scalar = { whole: DB.themeAt.preset, keys: Object.keys(DB.themeAt) };

  DB.theme = { pinTabIds: ['a', 'b'] };
  DB.themeAt = {};
  _seedThemeSnap();
  DB.theme.pinTabIds = ['a', 'b', 'c'];
  _stampThemeTouches();
  const arr = { whole: DB.themeAt.pinTabIds, keys: Object.keys(DB.themeAt) };

  const now0 = Date.now();
  DB.theme = { fonts: { global: 100, sidebar: 100, list: 100, content: 100 } };
  DB.themeAt = {};
  _seedThemeSnap();
  DB.theme.fonts = Object.assign({}, DB.theme.fonts, { sidebar: 120 });
  _stampThemeTouches();
  DB.themeAt['fonts.sidebar'] = now0;
  const deviceA = { folders: [], sections: [], trash: [], articles: [], theme: snapshot(), themeAt: JSON.parse(JSON.stringify(DB.themeAt)) };

  DB.theme = { fonts: { global: 100, sidebar: 100, list: 100, content: 100 } };
  DB.themeAt = {};
  _seedThemeSnap();
  DB.theme.fonts = Object.assign({}, DB.theme.fonts, { content: 130 });
  _stampThemeTouches();
  DB.themeAt['fonts.content'] = now0 + 1000;
  const deviceB = { folders: [], sections: [], trash: [], articles: [], theme: snapshot(), themeAt: JSON.parse(JSON.stringify(DB.themeAt)) };

  const e2e = window.mergeDB(deviceA, deviceB);
  return {
    subKey, scalar, arr,
    e2eSidebar: e2e.theme.fonts.sidebar, e2eContent: e2e.theme.fonts.content,
  };
});
r.check(stampFn.subKey.dotted !== undefined && stampFn.subKey.parent === undefined,
  '_stampThemeTouches() stamps a changed theme.fonts sub-key under a dotted path, and writes nothing for the parent key',
  `themeAt['fonts.sidebar'] → ${JSON.stringify(stampFn.subKey.dotted)} · themeAt['fonts'] → ${JSON.stringify(stampFn.subKey.parent)} (wanted a dotted stamp and no parent stamp)`);
r.check(stampFn.scalar.whole !== undefined && stampFn.scalar.keys.every((k) => !k.includes('.')),
  '_stampThemeTouches() still stamps a scalar theme key (preset) whole, never as a dotted key',
  `themeAt keys → ${JSON.stringify(stampFn.scalar.keys)} (wanted ["preset"], no dot)`);
r.check(stampFn.arr.whole !== undefined && stampFn.arr.keys.every((k) => !k.includes('.')),
  '_stampThemeTouches() still stamps an array theme key (pinTabIds) whole, never as a dotted key',
  `themeAt keys → ${JSON.stringify(stampFn.arr.keys)} (wanted ["pinTabIds"], no dot)`);
r.check(stampFn.e2eSidebar === 120 && stampFn.e2eContent === 130,
  'end-to-end: two devices stamped by _stampThemeTouches() itself, merged, both sub-key changes survive',
  `fonts.sidebar (device A) → ${stampFn.e2eSidebar} · fonts.content (device B) → ${stampFn.e2eContent} (wanted 120 and 130 — the whole point of a real stamping function feeding a real merge)`);

await app.close();
});

/* ── 6e. v04.10: the two pop-up buttons say which is which ─────────────── */
/* They were ⊡ and ⛶ — two faint square glyphs beside a third square glyph
   (⧉ Make a copy), indistinguishable without a hover. Each now carries a
   drawn icon and, while the row has room, its own word. */
await r.block('6e-1-popup-icons', async () => {
{
  /* 1600, not 1440: MEASURED, the row wants 737px of Pane 3 to carry the
     words with the type group folded, and a 1440 window leaves Pane 3 only
     710px — 27px short. 1600 gives it 870px. The next check covers what
     happens at the sizes where they do not fit. */
  const s2 = await openApp({ viewport: { width: 1600, height: 900 }, db: seedDB() });
  await s2.page.evaluate(() => { const a = DB.articles.find((x) => x.id === 'a1');
    a.content = '<h2>Alpha</h2><p>a</p>'; selArt('a1'); });
  await s2.page.waitForTimeout(450);

  const pop = await s2.page.evaluate(() => {
    const el = document.getElementById('p3h');
    const vis = (n) => !!n && n.offsetParent !== null;
    const m = el.querySelector('.pop-btn.pop-multi'), s = el.querySelector('.pop-btn.pop-single');
    const dup = [...el.querySelectorAll('button')].find((b) => /Make a copy/.test(b.title || ''));
    const box = (n) => { const r = n.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; };
    return {
      both: !!m && !!s,
      /* Drawn, not typed — a glyph the device has no font for is an empty box,
         which is the bug v04.09 paid for with 🗐. An <svg> cannot do that. */
      drawn: !!m?.querySelector('svg.pop-ico') && !!s?.querySelector('svg.pop-ico'),
      noGlyph: !/[⊡⛶]/.test((m?.textContent || '') + (s?.textContent || '')),
      words: [m, s].map((b) => b.querySelector('.pop-lbl')?.textContent.trim()).join('/'),
      wordsShown: vis(m.querySelector('.pop-lbl')) && vis(s.querySelector('.pop-lbl')),
      /* The two must not read the same, and must not read like ⧉ next door. */
      sameShape: JSON.stringify(m.querySelector('svg').innerHTML) === JSON.stringify(s.querySelector('svg').innerHTML),
      /* v04.12 — Multi is three sheets, and they stand upright. A two-layer or
         landscape drawing means the redraw silently did not land. */
      multiLayers: m.querySelectorAll('svg rect').length,
      multiPortrait: [...m.querySelectorAll('svg rect')]
        .every((x) => parseFloat(x.getAttribute('height')) > parseFloat(x.getAttribute('width'))),
      tinted: getComputedStyle(m).color !== getComputedStyle(s).color,
      titles: [m.title, s.title],
      dupTitle: dup ? dup.textContent.trim() : '(none)',
      mW: box(m).w, sW: box(s).w, mH: box(m).h,
      paneW: el.clientWidth,
    };
  });
  r.check(pop.both && pop.drawn && pop.noGlyph && !pop.sameShape
    && pop.multiLayers === 3 && pop.multiPortrait,
    'the two pop-up buttons are drawn icons, and Multi is three upright sheets',
    `both present ${pop.both} · svg ${pop.drawn} · no ⊡/⛶ glyph left ${pop.noGlyph}` +
    ` · identical drawing ${pop.sameShape} · Multi layers ${pop.multiLayers} · all portrait ${pop.multiPortrait}`);
  r.check(/Multi Notes Pop-Up/.test(pop.titles[0]) && /Single Note Pop-Up/.test(pop.titles[1]),
    'each one names itself in its tooltip',
    pop.titles.join('  ·  '));
  r.check(pop.wordsShown && pop.words === 'Multi/Single' && pop.tinted,
    'where the pane can carry them the words are on the buttons, tinted apart',
    `Pane 3 ${pop.paneW}px · words "${pop.words}" shown ${pop.wordsShown} · different colour ${pop.tinted} · ${pop.mW}×${pop.mH}px`);
  await s2.close();
}
});

/* "As long as space permits" is the whole ask, so it is measured: the words
   must appear when the pane can carry them, fold away when it cannot, and
   never push the row into overflowing or into a second line. */
await r.block('6e-2-popup-words-fold', async () => {
{
  const WORD_SIZES = [
    { name: 'phone', width: 390, height: 844 },
    { name: 'tablet', width: 820, height: 1180 },
    { name: 'laptop', width: 1440, height: 900 },
    { name: 'wide', width: 1920, height: 1000 },
  ];
  const rows = [];
  for (const vp of WORD_SIZES) {
    const s2 = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
    await s2.page.evaluate(() => { const a = DB.articles.find((x) => x.id === 'a1');
      a.content = '<h2>Alpha</h2><p>a</p>'; selArt('a1'); });
    await s2.page.waitForTimeout(450);
    rows.push({ vp, m: await s2.page.evaluate(() => {
      const el = document.getElementById('p3h');
      const vis = (n) => !!n && n.offsetParent !== null;
      const lbl = el.querySelector('.pop-lbl');
      const btn = el.querySelector('.pop-btn');
      const tops = new Set([...el.querySelectorAll('button')].filter(vis)
        .map((b) => Math.round(b.getBoundingClientRect().top / 8)));
      return {
        pane: el.clientWidth,
        words: vis(lbl),
        /* Folded or not, the button itself must still be reachable and a real
           target — unless the whole action group has gone to the ⋯ palette. */
        btnVisible: vis(btn),
        btnW: btn && vis(btn) ? Math.round(btn.getBoundingClientRect().width) : 0,
        actionsFolded: !vis(el.querySelector('.p3h-actions')),
        popInPalette: vis(document.getElementById('p3h-act-grp')),
        overflow: el.scrollWidth - el.clientWidth,
        rows: tops.size,
      };
    }) });
    await s2.close();
  }
  const fmt = rows.map((x) => `${x.vp.name} pane ${x.m.pane}px → words ${x.m.words ? 'shown' : 'folded'}, ${x.m.rows} row(s), over ${x.m.overflow}px`).join(' · ');
  r.check(rows.every((x) => x.m.overflow <= 1 && x.m.rows === 1),
    'the words never break the one-row rule or push the toolbar over its width', fmt);
  r.check(rows.some((x) => x.m.words) && rows.some((x) => !x.m.words),
    'the words show where the pane can carry them and fold away where it cannot', fmt);
  /* Nothing may simply vanish: wherever the button itself is folded out of the
     row, the ⋯ palette must be there to reach it.
     Only above 900px, because below it there is nothing to reach — pop-ups
     are display:none under 900px and openNotePopup() refuses to open one, so
     the palette deliberately does not offer them either. Asserting otherwise
     was a wrong assertion on this checker's part, not a defect in the app. */
  const lost = rows.filter((x) => x.vp.width >= 900 && !x.m.btnVisible && !x.m.popInPalette);
  r.check(lost.length === 0, 'above 900px, wherever the pop-up buttons fold away the ⋯ palette reaches them',
    lost.length ? `unreachable at: ${lost.map((x) => x.vp.name).join(', ')}` : fmt);
  /* Folded back to icons, the button must be the same target it was before
     this round — the words are an addition, not a squeeze. */
  const folded = rows.filter((x) => x.vp.width >= 900 && x.m.btnVisible && !x.m.words);
  r.check(folded.every((x) => x.m.btnW >= 36),
    'with the words off, the buttons are the same size target they were in v04.09',
    folded.map((x) => `${x.vp.name} ${x.m.btnW}px`).join(' · ') || 'no size folded to icons');
}
});

/* The full names must be everywhere the button is not: both menus. */
await r.block('6e-3-popup-names-in-menus', async () => {
{
  const s2 = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  await s2.page.evaluate(() => { selArt('a1'); });
  await s2.page.waitForTimeout(400);
  const menu = await s2.page.evaluate(() => {
    window.showArtCtx({ clientX: 40, clientY: 60, preventDefault() {}, stopPropagation() {} }, 'a1');
    const t = document.getElementById('ctx').textContent;
    return { multi: /Multi Notes Pop-Up/.test(t), single: /Single Note Pop-Up/.test(t),
      /* v04.09 swapped 🗐 for ⧉ on the toolbar because Android drew it as an
         empty box, but the right-click menu kept the bad glyph. */
      badGlyph: /🗐/.test(t), text: t.slice(0, 90) };
  });
  r.check(menu.multi && menu.single && !menu.badGlyph,
    'the right-click menu carries both full names, and the 🗐 glyph v04.09 replaced is gone',
    `Multi ${menu.multi} · Single ${menu.single} · 🗐 still there ${menu.badGlyph}`);
  await s2.close();
}
});

/* ── 6f. v04.11: three actions under one button, and boxes round them all ─ */
await r.block('6f-consolidated-actions', async () => {
{
  const s2 = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  await s2.page.evaluate(() => { const a = DB.articles.find((x) => x.id === 'a1');
    a.content = '<h2>Alpha</h2><p>a</p>'; selArt('a1'); });
  await s2.page.waitForTimeout(450);

  /* Make a copy, Archive and Delete came off the row. The only acceptable
     version of that is: gone from the row AND all three present in ⋯ More. */
  const consolidated = await s2.page.evaluate(() => {
    const el = document.getElementById('p3h');
    const vis = (n) => !!n && n.offsetParent !== null;
    const onRow = [...el.querySelectorAll('button')].filter(vis)
      .map((b) => (b.title || '') + ' ' + b.textContent).join(' | ');
    const more = [...el.querySelectorAll('button')].filter(vis).find((b) => /^More/.test(b.title || ''));
    more?.click();
    const menu = document.getElementById('ctx')?.textContent || '';
    return {
      copyOnRow: /Make a copy/.test(onRow), delOnRow: /🗑/.test(onRow), archOnRow: /Archive|📦/.test(onRow),
      moreExists: !!more, moreHint: more?.title || '',
      inMenu: { copy: /Make a copy/.test(menu), arch: /Archive/.test(menu), del: /Delete/.test(menu) },
    };
  });
  await s2.page.evaluate(() => hideCtx());
  r.check(!consolidated.copyOnRow && !consolidated.delOnRow && !consolidated.archOnRow
    && consolidated.inMenu.copy && consolidated.inMenu.arch && consolidated.inMenu.del,
    'Copy, Archive and Delete are off the row and all three sit under ⋯ More',
    `on the row: copy ${consolidated.copyOnRow} / archive ${consolidated.archOnRow} / delete ${consolidated.delOnRow}` +
    ` · in ⋯: copy ${consolidated.inMenu.copy} / archive ${consolidated.inMenu.arch} / delete ${consolidated.inMenu.del}`);
  /* ⋯ was anonymous "More options" while those buttons still sat beside it.
     Now that it is where they went, it has to say so — the owner asked what
     the three-dot button was even for. */
  r.check(/copy/i.test(consolidated.moreHint) && /archive/i.test(consolidated.moreHint)
    && /delete/i.test(consolidated.moreHint),
    'the ⋯ button names what it now holds instead of saying "More options"',
    consolidated.moreHint || '(no title)');

  /* 📎 Attach stays on the row; 🏷 Types is one tap inside it. */
  const attach = await s2.page.evaluate(() => {
    const el = document.getElementById('p3h');
    const vis = (n) => !!n && n.offsetParent !== null;
    const at = el.querySelector('.nti-attach-btn');
    return { onRow: vis(at), typesOnRow: !!el.querySelector('#p3h .nti-picker-btn:not(.nti-attach-btn):not(.nti-save)'),
      chip: vis(el.querySelector('.nti-chip, .nti-no-type')) };
  });
  r.check(attach.onRow && !attach.typesOnRow && attach.chip,
    'Attach is on the row, Types is not, and the note’s own type chip still shows',
    `Attach on row ${attach.onRow} · a separate Types button ${attach.typesOnRow} · chip visible ${attach.chip}`);

  /* Every button in its own box — the row was nine borderless glyphs. */
  const boxes = await s2.page.evaluate(() => {
    const el = document.getElementById('p3h');
    const vis = (n) => n.offsetParent !== null;
    const btns = [...el.querySelectorAll('button')].filter(vis);
    const clear = btns.filter((b) => {
      const c = getComputedStyle(b);
      /* transparent / zero-width borders and no background is the old look */
      return (c.borderTopStyle === 'none' || parseFloat(c.borderTopWidth) < 0.5
        || c.borderTopColor === 'rgba(0, 0, 0, 0)' || c.borderTopColor === 'transparent')
        && (c.backgroundColor === 'rgba(0, 0, 0, 0)' || c.backgroundColor === 'transparent');
    });
    return { n: btns.length, clear: clear.map((b) => (b.title || b.textContent).trim().slice(0, 18)),
      radius: getComputedStyle(btns[0]).borderRadius };
  });
  r.check(boxes.clear.length === 0,
    'every button on the row is drawn in its own rounded box',
    boxes.clear.length ? `still borderless: ${boxes.clear.join(', ')}`
      : `${boxes.n} buttons, radius ${boxes.radius}`);
  await s2.close();
}
});

/* Every button on the row must actually DO something when clicked.
   This is the check that would have caught the ⋯ button: its onclick passed a
   bare `curA.id`, a const local to renderP3H(), so the handler threw
   ReferenceError and the button was dead. Section 2's "every inline handler is
   a real function" cannot see this — the function name (showArtCtx) is real;
   it is an ARGUMENT that does not exist. So click them for real and watch for
   a page error. Each click re-renders from a clean state first, because some
   of these buttons navigate or open editors.
   v04.49: this was a bare top-level `{ }`, not an `r.block()` — the one gap
   in v04.46's "every check runs inside r.block()" sweep, invisible before
   this round because a block's fn used to run inline anyway, at the exact
   file position it sat in, whether wrapped or not. Under v04.49's
   collect-then-run, unwrapped code has no registration to defer: it would
   run immediately as the file loads, ahead of every registered block
   (including `1-boot`), for every invocation regardless of --only. Wrapped
   now so it defers, filters and reports like everything else. */
await r.block('6f-2-toolbar-buttons-live', async () => {
  const s2 = await openApp({ viewport: { width: 1600, height: 900 }, db: seedDB() });
  const thrown = [];
  s2.page.on('pageerror', (e) => thrown.push(String(e).split('\n')[0]));
  const n = await s2.page.evaluate(() => {
    selArt('a1');
    return [...document.querySelectorAll('#p3h button')].filter((b) => b.offsetParent !== null).length;
  });
  await s2.page.waitForTimeout(300);
  const dead = [];
  for (let i = 0; i < n; i++) {
    const label = await s2.page.evaluate((idx) => {
      ST.editing = false; ST.article = 'a1'; window.render();
      const b = [...document.querySelectorAll('#p3h button')].filter((x) => x.offsetParent !== null)[idx];
      if (!b) return null;
      const name = (b.title || b.textContent || '?').trim().slice(0, 22);
      b.click();
      return name;
    }, i);
    await s2.page.waitForTimeout(120);
    if (label && thrown.length) { dead.push(`${label} → ${thrown.pop()}`); }
    await s2.page.evaluate(() => { try { hideCtx(); closeNtiPicker(); closeFloatPop('p3h-pal'); closeAllPopouts(); } catch (e) {} });
  }
  r.check(dead.length === 0, `every button on the note toolbar does something when clicked (${n} buttons)`,
    dead.length ? `these threw and do nothing: ${dead.join(' · ')}` : `${n} clicked, no handler threw`);

  /* v04.12 — "it did not throw" is NOT the same as "it opened", and this is
     the check that was missing. The ⋯ button handed showArtCtx a synthesised
     event whose stopPropagation() was a no-op, so the real click carried on
     to `document.addEventListener('click', () => hideCtx())` and the menu was
     shut in the same tick it was built. No error, menu populated, nothing on
     screen — v04.11 read both of those as a pass and shipped it still broken.
     So: a REAL mouse click through Playwright, then ask whether the menu is
     still painted a moment later. */
  await s2.page.evaluate(() => { ST.editing = false; ST.article = 'a1'; window.render(); });
  await s2.page.waitForTimeout(300);
  await s2.page.click('#p3h .p3h-actions button:last-child');
  await s2.page.waitForTimeout(350);
  const menuAfterClick = await s2.page.evaluate(() => {
    const c = document.getElementById('ctx');
    const b = c.getBoundingClientRect();
    return { display: getComputedStyle(c).display, w: Math.round(b.width), h: Math.round(b.height),
      rows: c.querySelectorAll('.ci').length,
      onScreen: b.width > 40 && b.height > 40 && b.left >= 0 && b.top >= 0 };
  });
  r.check(menuAfterClick.display !== 'none' && menuAfterClick.onScreen && menuAfterClick.rows >= 10,
    'the ⋯ menu is still on screen after a real left-click, not closed in the same tick',
    `display ${menuAfterClick.display} · ${menuAfterClick.w}×${menuAfterClick.h}px · ${menuAfterClick.rows} rows`);
  await s2.page.evaluate(() => hideCtx());
  await s2.close();
});

/* ── 6g. v04.13: the type chip is a badge, not a delete button ──────────── */
/* It called toggleNoteKind(), so one tap on what reads as a label stripped the
   note's type. It opens the type picker now. Both halves are asserted: the
   types must be UNCHANGED by the tap, and the picker must actually open —
   anchored to the chip, not dumped in the corner. */
await r.block('6g-type-chip-badge', async () => {
{
  const s2 = await openApp({ viewport: { width: 1600, height: 900 }, db: seedDB() });
  await s2.page.evaluate(() => { selArt('a1'); });
  await s2.page.waitForTimeout(400);
  const chipTap = await s2.page.evaluate(() => {
    const before = artKinds(DB.articles.find((a) => a.id === 'a1')).slice();
    const chip = document.querySelector('#p3h .nti-chip');
    if (!chip) return { noChip: true };
    const hint = chip.title;
    chip.click();
    const after = artKinds(DB.articles.find((a) => a.id === 'a1')).slice();
    const p = document.getElementById('nti-picker');
    const b = p ? p.getBoundingClientRect() : null;
    return { before, after, hint,
      kept: JSON.stringify(before) === JSON.stringify(after),
      opened: !!p && p.classList.contains('open'),
      anchored: !!b && b.width > 40 && b.top > 10 && b.left > 10 };
  });
  await s2.page.evaluate(() => { try { closeNtiPicker(); } catch (e) {} });
  r.check(!chipTap.noChip && chipTap.kept && chipTap.opened && chipTap.anchored
    && !/remove/i.test(chipTap.hint),
    'tapping the note-type chip opens the picker and does NOT strip the type',
    chipTap.noChip ? 'no chip rendered'
      : `types ${JSON.stringify(chipTap.before)} → ${JSON.stringify(chipTap.after)}` +
        ` · picker opened ${chipTap.opened}, anchored ${chipTap.anchored} · tooltip "${chipTap.hint}"`);

  /* A type can still be removed deliberately — from the picker itself.
     This first asserted that removing the note's ONLY type reduced the count,
     and failed. That was a wrong assertion, not a defect: toggleNoteKind()
     ends with `if(!kinds.length)kinds.push('general')`, so "general" is the
     FALLBACK a note falls back to, and a note always carries at least one
     type. The real question is whether a type you deliberately added can be
     taken off again, so the check adds one and removes it. */
  const stillRemovable = await s2.page.evaluate(() => {
    const other = noteKinds().map((k) => k.id).find((id) => id !== 'general');
    if (!other) return { skipped: true };
    window.toggleNoteKind('a1', other);
    const withIt = artKinds(DB.articles.find((x) => x.id === 'a1')).slice();
    window.toggleNoteKind('a1', other);
    const without = artKinds(DB.articles.find((x) => x.id === 'a1')).slice();
    return { other, withIt, without,
      added: withIt.includes(other), removed: !without.includes(other) };
  });
  r.check(stillRemovable.skipped || (stillRemovable.added && stillRemovable.removed),
    'a type can still be added and taken off deliberately, from the picker',
    stillRemovable.skipped ? 'only one note type exists in the seed'
      : `"${stillRemovable.other}" on → ${JSON.stringify(stillRemovable.withIt)}` +
        ` · off → ${JSON.stringify(stillRemovable.without)}`);
  await s2.close();
}
});

/* ── 6h. v04.14: the sidebar header reads, and fits its own pane ───────── */
/* Three complaints, one row: the version number was invisible, the buttons
   were four different sizes, and the ▾ beside 🏠 was a 14×19px speck. */
{
await r.block('6h-1-version-badge-legible', async () => {
  /* The sidebar colour is owner-settable (Appearance ▸ Custom colours), so
     the fixed grey #6A7F6C the version tag used to be painted in scored 4.3:1
     on the Forest preset and about 1.2:1 on the teal the owner had actually
     set — invisible, which is what was reported. Measured on both. */
  for (const [label, sidebar] of [['the Forest preset', null], ['a custom teal sidebar', '#0B7A6B']]) {
    const db = seedDB();
    if (sidebar) db.theme = { preset: 'forest', custom: { sidebar } };
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
    await s.page.evaluate(() => { document.getElementById('sb').style.width = '390px'; });
    await s.page.waitForTimeout(400);
    const m = await s.page.evaluate(() => {
      const tag = document.getElementById('app-version-tag');
      const input = document.querySelector('.sb-si input');
      const cs = getComputedStyle(tag);
      return {
        sbBg: getComputedStyle(document.getElementById('sb')).backgroundColor,
        tag: { color: cs.color, bg: cs.backgroundColor, text: tag.textContent.trim(),
          shown: tag.offsetParent !== null, w: Math.round(tag.getBoundingClientRect().width) },
        siBg: getComputedStyle(document.querySelector('.sb-si')).backgroundColor,
        input: getComputedStyle(input).color,
        placeholder: getComputedStyle(input, '::placeholder').color,
      };
    });
    await s.close();
    const sbBg = px(m.sbBg);
    const tagBg = over(px(m.tag.bg), sbBg);
    const tagC = ratio(over(px(m.tag.color), tagBg), tagBg);
    r.check(m.tag.shown && m.tag.w > 20 && tagC >= 4.5,
      `the version badge is legible on ${label}`,
      `${m.tag.text} — ${tagC.toFixed(1)}:1 against its own pill, ${m.tag.w}px wide, painted ${m.tag.shown}`);

    const siBg = over(px(m.siBg), sbBg);
    const phC = ratio(over(px(m.placeholder), siBg), siBg);
    const inC = ratio(over(px(m.input), siBg), siBg);
    r.check(phC >= 3 && inC >= 4.5,
      `the search box reads on ${label} too — placeholder and typed text both`,
      `placeholder ${phC.toFixed(1)}:1 · typed text ${inC.toFixed(1)}:1`);
  }
});

  /* The header is a PANE, not the screen: the sidebar is draggable from 160px
     to 540px, so a 1440px laptop can be showing a 200px one. At 200px the old
     header ran 292px wide and pushed 🧰 and ⚙ off the edge of the pane, where
     nothing could reach them. Every width is measured after the layout has
     settled — a class toggled on a resize is not applied in the same frame. */
await r.block('6h-2-header-fits-pane', async () => {
  {
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
    const rows = [];
    for (const w of [160, 200, 240, 280, 330, 390, 460, 540]) {
      rows.push(await s.page.evaluate(async (width) => {
        document.getElementById('sb').style.width = width + 'px';
        await new Promise((ok) => setTimeout(ok, 250));
        const hd = document.querySelector('.sb-hd');
        const box = hd.getBoundingClientRect();
        const vis = [...hd.querySelectorAll('button')].filter((b) => b.offsetParent !== null);
        const outside = vis.filter((b) => { const q = b.getBoundingClientRect();
          return q.left < box.left - 0.5 || q.right > box.right + 0.5
              || q.top < box.top - 0.5 || q.bottom > box.bottom + 0.5; })
          .map((b) => (b.title || b.textContent).trim().slice(0, 14));
        const tag = document.getElementById('app-version-tag');
        return { width, buttons: vis.length, outside,
          overflow: hd.scrollWidth - hd.clientWidth,
          badge: tag.offsetParent !== null && tag.getBoundingClientRect().width > 20,
          name: document.querySelector('.sb-logo-name').offsetParent !== null,
          rows: Math.round(box.height) };
      }, w));
    }
    await s.close();
    const bad = rows.filter((x) => x.outside.length || x.overflow > 1 || x.buttons !== 6 || !x.badge);   /* v06.12 · J198, updated in place by the Architect in review: the header now holds SIX buttons — the five icon buttons and the worded 🌐 Sites button beside 🏠 */
    r.check(bad.length === 0,
      'the header fits the sidebar at every width it can be dragged to, 160px to 540px',
      bad.length ? bad.map((x) => `${x.width}px: ${x.buttons} buttons, ${x.overflow}px overflow`
        + `${x.outside.length ? `, outside the header: ${x.outside.join(', ')}` : ''}${x.badge ? '' : ', version badge gone'}`).join(' · ')
        : rows.map((x) => `${x.width}:${x.rows}px${x.name ? '' : ' (wordmark folded)'}`).join(' '));
    /* The fold is measured, not guessed: the word "Siyagah" is the first
       thing to go and it only goes when it genuinely does not fit. */
    /* v06.12 · J198, updated in place by the Architect in review: the worded 🌐 Sites button (~70 px) takes the room the wordmark had, so "Siyagah" now folds a little earlier — at a 390 px sidebar it folds, from 460 px it stays. The fold rule itself (the wordmark goes first, only when it does not fit) is unchanged. */
    const wide = rows.filter((x) => x.width >= 460);
    r.check(wide.every((x) => x.name),
      'at a normal sidebar width the wordmark, the badge and all five buttons share one row',
      wide.map((x) => `${x.width}px ${x.rows}px tall, wordmark ${x.name}`).join(' · '));
  }
});

  /* One size, one shape. The row was 37×36, 14×19, 37×36, 42×40 and 37×45,
     in four different font sizes. The ▾ is the one deliberate exception: it
     is the narrow half of a split button, so it is checked on both of its
     dimensions — Math.min() would call a 26×34 target "26px". */
await r.block('6h-3-one-size-one-shape', async () => {
  {
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
    await s.page.evaluate(() => { document.getElementById('sb').style.width = '390px'; });
    await s.page.waitForTimeout(400);
    const m = await s.page.evaluate(() => {
      const hd = document.querySelector('.sb-hd');
      const b = [...hd.querySelectorAll('button')].filter((x) => x.offsetParent !== null)
        .map((x) => { const q = x.getBoundingClientRect(); const c = getComputedStyle(x);
          return { cv: x.classList.contains('sb-home-cv'), w: Math.round(q.width), h: Math.round(q.height),
            radius: c.borderTopLeftRadius, fs: c.fontSize, t: (x.title || '').slice(0, 12) }; });
      return { b };
    });
    await s.close();
    const cv = m.b.find((x) => x.cv);
    const rest = m.b.filter((x) => !x.cv && x.t !== 'My sites and');   /* v06.12 · J198: the worded 🌐 Sites button is not an icon square; its size is checked by block 171 */
    const sizes = [...new Set(rest.map((x) => `${x.w}×${x.h}`))];
    const fonts = [...new Set(rest.map((x) => x.fs))];
    r.check(sizes.length === 1 && fonts.length === 1 && rest.every((x) => x.w >= 34 && x.h >= 34),
      'every header button is the same square, in the same icon size',
      `${rest.length} buttons at ${sizes.join(' / ')}, font ${fonts.join(' / ')}`);
    r.check(!!cv && cv.w >= 26 && cv.h >= 34,
      'the ▾ beside 🏠 is a real target, not the 14×19px speck it was',
      cv ? `${cv.w}×${cv.h}` : 'the ▾ is not in the header at all');
  }
});

  /* Phone: the same row has to be thumb-sized. 42px is the size the note
     toolbar is already held to (v04.09). Both dimensions, per the ▾ lesson. */
await r.block('6h-4-phone-touch-size', async () => {
  {
    const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
    await s.page.waitForTimeout(400);
    const m = await s.page.evaluate(() => [...document.querySelectorAll('.sb-hd button')]
      .filter((b) => b.offsetParent !== null)
      .map((b) => { const q = b.getBoundingClientRect();
        return { cv: b.classList.contains('sb-home-cv'), t: (b.title || '').slice(0, 12),
          w: Math.round(q.width), h: Math.round(q.height) }; }));
    const small = m.filter((x) => (x.cv ? x.w < 30 || x.h < 42 : x.w < 42 || x.h < 42));
    r.check(m.length >= 5 && small.length === 0,
      'on a phone every header button is a 42px touch target (the ▾ 30px wide, full height)',
      small.length ? small.map((x) => `${x.t} ${x.w}×${x.h}`).join(', ')
        : m.map((x) => `${x.w}×${x.h}`).join(' '));
    await s.close();
  }
});

  /* And it still opens. A handler that survives is not a menu that stays
     open — v04.11 shipped a ⋯ that passed both of those and was shut in the
     same tick by the global click-closer. So: a real mouse click, then look
     again a moment later and see whether the menu is still painted. */
await r.block('6h-5-legacy-menu-opens', async () => {
  {
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
    const thrown = [];
    s.page.on('pageerror', (e) => thrown.push(String(e).split('\n')[0]));
    await s.page.evaluate(() => { document.getElementById('sb').style.width = '390px'; });
    await s.page.waitForTimeout(400);
    await s.page.locator('.sb-home-cv').click();
    await s.page.waitForTimeout(250);
    const dd = await s.page.evaluate(() => { const el = document.getElementById('sb-home');
      const q = el.getBoundingClientRect();
      return { painted: getComputedStyle(el).display !== 'none' && q.width > 0 && q.height > 0,
        legacy: /Legacy App/.test(el.textContent) }; });
    r.check(dd.painted && dd.legacy && thrown.length === 0,
      'a real click on the ▾ opens the frozen-archives menu and it is still there a tick later',
      `painted ${dd.painted} · names the legacy build ${dd.legacy}` + (thrown.length ? ` · threw: ${thrown[0]}` : ''));
    await s.close();
  }
});
}

/* ── 6i. v04.15: every word in the sidebar reads, whatever colour it is ── */
/* v04.14 proved the version badge on two colours. The rest of the sidebar was
   still painted in fixed greys meant for text on paper — the section
   headings at 1.2:1 on the owner's teal, the count badges at 1.3:1, the two
   toolbar buttons at 1.4:1. This sweeps the WHOLE sidebar instead of naming
   elements one at a time, so a grey added later is caught by the same net. */
{
  /* Gathers every element in #sb that carries a word of its own, with the
     backgrounds stacked behind it. Emoji-only chrome is skipped: its colour
     property says nothing about what is painted. */
  const COLLECT = () => {
    const out = [];
    for (const el of document.querySelectorAll('#sb *')) {
      if (el.offsetParent === null) continue;
      const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
      if (!/[A-Za-z0-9]/.test(own)) continue;
      const cs = getComputedStyle(el);
      const stack = [];
      for (let n = el; n; n = n.parentElement) {
        const c = getComputedStyle(n).backgroundColor;
        if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') stack.push(c);
        if (/^rgb\(/.test(c)) break;
      }
      out.push({ sel: el.className || el.tagName, text: own.slice(0, 22), color: cs.color, fs: cs.fontSize, stack });
    }
    return out;
  };

await r.block('6i-1-sidebar-sweep', async () => {
  /* Five sidebars: the default, the owner's teal, a preset that is not green,
     a PALE one (where white ink has to flip to dark), and a mid grey — the
     worst case there is, because neither ink scores well against it. */
  const COLOURS = [
    ['the Forest preset', null],
    ['the owner’s teal', '#0B7A6B'],
    ['the Ocean preset’s navy', '#0C1E3C'],
    ['a pale cream sidebar', '#EFE7D2'],
    ['a mid grey sidebar', '#8A8F8C'],
  ];
  for (const [label, colour] of COLOURS) {
    const db = seedDB();
    if (colour) db.theme = { preset: 'forest', custom: { sidebar: colour } };
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
    await s.page.evaluate(() => { document.getElementById('sb').style.width = '390px'; });
    await s.page.waitForTimeout(300);
    const rows = [];
    /* Three states, because a colour that only reads in the default state is
       not fixed: everything expanded, a folder selected, and a live search
       (the results list has labels of its own). */
    await s.page.evaluate(() => { document.querySelectorAll('.sec-hd').forEach((h) => h.click()); });
    await s.page.waitForTimeout(350);
    rows.push(...await s.page.evaluate(COLLECT));
    await s.page.evaluate(() => { ST.folder = 'f1'; window.render(); });
    await s.page.waitForTimeout(300);
    rows.push(...await s.page.evaluate(COLLECT));
    await s.page.fill('#sq', 'seed');
    await s.page.waitForTimeout(400);
    rows.push(...await s.page.evaluate(COLLECT));
    const ink = await s.page.evaluate(() => ({
      ink: getComputedStyle(document.documentElement).getPropertyValue('--sb-ink').trim(),
      sb: getComputedStyle(document.getElementById('sb')).backgroundColor,
    }));
    await s.close();

    /* The bar is 4.5:1 — except against a background where no ink can reach
       it. A mid grey caps out around 5:1 whichever way you go, so the bar is
       what is actually achievable there, not a number that cannot be met. */
    const sbBg = px(ink.sb);
    const best = Math.max(ratio(px('rgb(255,255,255)'), sbBg), ratio(px('rgb(16,26,20)'), sbBg));
    const bar = Math.min(4.5, best * 0.97);
    const scored = rows.map((row) => { const bg = flatten(row.stack);
      return { ...row, c: ratio(over(px(row.color), bg), bg) }; }).sort((a, b) => a.c - b.c);
    const low = scored.filter((x) => x.c < bar);
    const uniq = [...new Map(low.map((x) => [x.sel + x.color, x])).values()];
    r.check(low.length === 0 && scored.length > 8,
      `every word in the sidebar reads on ${label}`,
      low.length ? uniq.slice(0, 5).map((x) => `${x.c.toFixed(1)}:1 ${x.sel} ${JSON.stringify(x.text)} in ${x.color}`).join(' · ')
        : `${scored.length} pieces of text, worst ${scored[0].c.toFixed(1)}:1 (${scored[0].sel}), bar ${bar.toFixed(1)}:1, ink ${ink.ink}`);
  }
});

  /* An empty notebook paints text nothing else does — "Empty — add a folder
     with ＋", "No tags yet" — each one written inline in a fixed green that
     the sweep above never reaches, because the seeded notebook is not empty. */
await r.block('6i-2-empty-notebook', async () => {
  {
    const db = seedDB();
    db.folders = []; db.articles = [];
    db.theme = { preset: 'forest', custom: { sidebar: '#0B7A6B' } };
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
    await s.page.evaluate(() => { document.getElementById('sb').style.width = '390px';
      document.querySelectorAll('.sec-hd').forEach((h) => h.click()); });
    await s.page.waitForTimeout(400);
    const rows = await s.page.evaluate(COLLECT);
    const sbBg = await s.page.evaluate(() => getComputedStyle(document.getElementById('sb')).backgroundColor);
    await s.close();
    const scored = rows.map((row) => { const bg = flatten(row.stack);
      return { ...row, c: ratio(over(px(row.color), bg), bg) }; }).sort((a, b) => a.c - b.c);
    const low = scored.filter((x) => x.c < 4.5);
    r.check(low.length === 0 && scored.length > 4,
      'the "nothing here yet" lines read too, on an empty notebook on a teal sidebar',
      low.length ? low.slice(0, 4).map((x) => `${x.c.toFixed(1)}:1 ${JSON.stringify(x.text)} in ${x.color}`).join(' · ')
        : `${scored.length} pieces of text over ${sbBg}, worst ${scored[0].c.toFixed(1)}:1 ${JSON.stringify(scored[0].text)}`);
  }
});

  /* The mechanism, not just the outcome: the ink flips on a pale sidebar, and
     a section heading sits on a strip that is not the colour of the rows. */
await r.block('6i-3-ink-flip', async () => {
  {
    const dark = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
    await dark.page.waitForTimeout(250);
    const d = await dark.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--sb-ink').trim());
    await dark.close();
    const dbL = seedDB(); dbL.theme = { preset: 'forest', custom: { sidebar: '#EFE7D2' } };
    const light = await openApp({ viewport: { width: 1440, height: 900 }, db: dbL });
    await light.page.waitForTimeout(250);
    const l = await light.page.evaluate(() => ({
      ink: getComputedStyle(document.documentElement).getPropertyValue('--sb-ink').trim(),
      sr: getComputedStyle(document.documentElement).getPropertyValue('--sr-color').trim(),
    }));
    await light.close();
    r.check(/^#FFFFFF$/i.test(d) && !/^#FFFFFF$/i.test(l.ink) && !/^#FFFFFF$/i.test(l.sr),
      'the ink flips to dark when the owner picks a pale sidebar, search results with it',
      `dark sidebar ink ${d} · pale sidebar ink ${l.ink}, search-results ${l.sr}`);
  }
});
await r.block('6i-4-section-strip', async () => {
  {
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
    /* v04.47 — Smart Views now starts collapsed like every other section, so
       there is no `.tr-row` to measure until something is opened; click the
       first section header (Smart Views, first in DOM order) to seed the
       state this check needs, the way v04.24's "seed it before measuring"
       lesson requires. */
    await s.page.click('.sec-hd');
    await s.page.waitForTimeout(300);
    const m = await s.page.evaluate(() => {
      const hd = document.querySelector('.sec-hd');
      const row = document.querySelector('.tr-row');
      const btns = [...document.querySelectorAll('.sb-toolbar .sb-tb-btn')].filter((b) => b.offsetParent !== null)
        .map((b) => { const q = b.getBoundingClientRect(); const c = getComputedStyle(b);
          return { h: Math.round(q.height), border: c.borderTopWidth, bg: c.backgroundColor,
            label: b.textContent.trim().slice(0, 12) }; });
      return { strip: getComputedStyle(hd).backgroundColor, rowBg: getComputedStyle(row).backgroundColor, btns };
    });
    await s.close();
    r.check(m.strip !== 'rgba(0, 0, 0, 0)' && m.strip !== m.rowBg,
      'a section heading sits on a strip of its own, not on the same ground as its rows',
      `heading ${m.strip} · row ${m.rowBg}`);
    const bare = m.btns.filter((b) => b.bg === 'rgba(0, 0, 0, 0)' || parseFloat(b.border) < 0.5 || b.h < 40);
    /* v04.69 — four buttons now (New Note · Recent · MyWall · Folders, the
       owner's request of 25 Sep); updated in place from `=== 2`. */
    r.check(m.btns.length === 4 && bare.length === 0,
      'the sidebar’s own four buttons are boxes you can hit, not bare labels',
      bare.length ? bare.map((b) => `${b.label} ${b.h}px bg ${b.bg} border ${b.border}`).join(' · ')
        : m.btns.map((b) => `${b.label} ${b.h}px`).join(' · '));
  }
});
}

/* ── 6j. v04.16: panes 2 and 3 read, at every colour the pickers allow ── */
/* Same sweep as the sidebar's, pointed at the panes. It found 14 of 36
   pieces of text below 4.5:1 at the DEFAULT theme — every date, "Home",
   "Preview", "Full tree", "Articles (n)", "Set the Status" — all of them
   var(--t3) at 2.7–3.1:1, before any custom colour was involved. */
{
  const PANE_COLLECT = (root) => {
    const out = [];
    for (const el of document.querySelectorAll(root + ' *')) {
      if (el.offsetParent === null) continue;
      const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
      if (!/[A-Za-z0-9]/.test(own)) continue;
      const cs = getComputedStyle(el);
      const stack = [];
      for (let n = el; n; n = n.parentElement) {
        const c = getComputedStyle(n).backgroundColor;
        if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') stack.push(c);
        if (/^rgb\(/.test(c)) break;
      }
      out.push({ sel: el.className || el.tagName, text: own.slice(0, 22), color: cs.color, fs: cs.fontSize, stack });
    }
    return out;
  };

await r.block('6j-1-panes-sweep', async () => {
  /* The two pickers that sit under these panes, at their least forgiving:
     a pane background far too dark to write on, a mid grey, an accent so
     pale that white on it is invisible, and both at once. */
  const SETTINGS = [
    ['the theme as it ships', null],
    ['a pane background too dark to read on', { bg: '#16202A' }],
    ['a mid grey pane background', { bg: '#8A8F8C' }],
    ['a pale accent colour', { accent: '#F2D06B' }],
    ['a pale accent on a dark pane background', { bg: '#16202A', accent: '#F2D06B' }],
  ];
  for (const [label, custom] of SETTINGS) {
    const db = seedDB();
    if (custom) db.theme = { preset: 'forest', custom };
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
    await s.page.waitForTimeout(300);
    const rows = [];
    const grab = async () => { for (const root of ['#p2', '#p3']) rows.push(...(await s.page.evaluate(PANE_COLLECT, root)).map((x) => ({ ...x, root }))); };
    await grab();                                                    /* the landing page */
    await s.page.evaluate(() => { ST.folder = 'f1'; window.render(); });
    await s.page.waitForTimeout(300); await grab();                  /* a folder open */
    await s.page.evaluate(() => selArt('a1'));
    await s.page.waitForTimeout(500); await grab();                  /* a note, reading */
    await s.page.evaluate(() => { if (typeof startEdit === 'function') startEdit(); else { ST.editing = true; window.render(); } });
    await s.page.waitForTimeout(500); await grab();                  /* the same note, editing */
    await s.close();

    const seen = new Set();
    const scored = [];
    for (const row of rows) {
      const key = row.root + row.sel + row.color + row.stack.join();
      if (seen.has(key)) continue;
      seen.add(key);
      const bg = flatten(row.stack);
      scored.push({ ...row, c: ratio(over(px(row.color), bg), bg) });
    }
    scored.sort((a, b) => a.c - b.c);
    const low = scored.filter((x) => x.c < 4.5);
    r.check(low.length === 0 && scored.length > 20,
      `every word in panes 2 and 3 reads with ${label}`,
      low.length ? low.slice(0, 5).map((x) => `${x.c.toFixed(1)}:1 ${x.root} ${x.sel} ${JSON.stringify(x.text)} in ${x.color}`).join(' · ')
        : `${scored.length} pieces of text across four states, worst ${scored[0].c.toFixed(1)}:1 (${scored[0].sel})`);
  }
});

  /* The mechanism. A dark pane background is not applied as chosen — the note
     keeps pale heading bands and pale widgets baked into the stylesheet, so
     flipping the ink under them measures WORSE (1.0:1) than leaving it. It is
     lightened until dark ink can live on it, and the owner is told. */
await r.block('6j-2-dark-pane-mechanism', async () => {
  {
    const db = seedDB();
    db.theme = { preset: 'forest', custom: { bg: '#16202A', accent: '#EFEFEF' } };
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
    await s.page.waitForTimeout(300);
    const m = await s.page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return { paper: cs.getPropertyValue('--paper').trim(),
        body: cs.getPropertyValue('--body-ink').trim(),
        t3: cs.getPropertyValue('--t3').trim(),
        onAccent: cs.getPropertyValue('--on-accent').trim() };
    });
    await s.close();
    const paper = px(m.paper.startsWith('#') ? `rgb(${parseInt(m.paper.slice(1, 3), 16)},${parseInt(m.paper.slice(3, 5), 16)},${parseInt(m.paper.slice(5, 7), 16)})` : m.paper);
    const toRgb = (h) => px(`rgb(${parseInt(h.slice(1, 3), 16)},${parseInt(h.slice(3, 5), 16)},${parseInt(h.slice(5, 7), 16)})`);
    const bodyC = ratio(toRgb(m.body), paper);
    const t3C = ratio(toRgb(m.t3), paper);
    r.check(m.paper.toLowerCase() !== '#16202a' && lum(paper) >= 0.35 && bodyC >= 4.5 && t3C >= 4.5,
      'a pane background too dark to read on is lightened, and the inks are re-derived from what it becomes',
      `#16202A → ${m.paper} · body text ${bodyC.toFixed(1)}:1 · faintest ink ${t3C.toFixed(1)}:1`);
    r.check(m.onAccent.toLowerCase() !== '#ffffff',
      'white stops being the label colour on an accent too pale to carry it',
      `accent #EFEFEF → label ${m.onAccent}`);
  }
});
}

/* ── 6k. v04.17: the folder pop-out gets what the sidebar folders got ──── */
/* The owner asked for the same treatment here. Measured first: the modal
   inputs had no ::placeholder rule at all, so the browser's own #757575 read
   4.2:1 on the default paper and 1.9:1 on a derived one; and the controls
   were 20×20 (◀ ▶), 19×19 (🗑), 22×19, 28×22 and 56×26 — the same sizes on a
   phone, where this window is full screen. */
{
  const POP_COLLECT = (root) => {
    const out = [];
    for (const el of document.querySelectorAll(root + ' *')) {
      if (el.offsetParent === null) continue;
      const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
      if (!/[A-Za-z0-9]/.test(own)) continue;
      const cs = getComputedStyle(el);
      const stack = [];
      for (let n = el; n; n = n.parentElement) {
        const c = getComputedStyle(n).backgroundColor;
        if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') stack.push(c);
        if (/^rgb\(/.test(c)) break;
      }
      out.push({ sel: el.className || el.tagName, text: own.slice(0, 22), color: cs.color, stack });
    }
    /* a placeholder has no text node of its own — it is still text on screen */
    for (const inp of document.querySelectorAll(root + ' input')) {
      if (inp.offsetParent === null || !inp.placeholder) continue;
      const stack = [];
      for (let n = inp; n; n = n.parentElement) {
        const c = getComputedStyle(n).backgroundColor;
        if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') stack.push(c);
        if (/^rgb\(/.test(c)) break;
      }
      out.push({ sel: (inp.className || 'input') + ' ::placeholder', text: inp.placeholder.slice(0, 22),
        color: getComputedStyle(inp, '::placeholder').color, stack });
    }
    return out;
  };
  const openPop = async (page) => {
    await page.evaluate(() => { ST.folder = 'f1'; window.render(); openFolderPopupFromToolbar(); });
    await page.waitForTimeout(450);
  };

await r.block('6k-1-folder-popout-sweep', async () => {
  for (const [label, custom] of [
    ['the theme as it ships', null],
    ['a pane background too dark to read on', { bg: '#16202A' }],
    ['a mid grey pane background', { bg: '#8A8F8C' }],
    ['a pale accent colour', { accent: '#F2D06B' }],
  ]) {
    const db = seedDB();
    if (custom) db.theme = { preset: 'forest', custom };
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
    await openPop(s.page);
    const rows = [...await s.page.evaluate(POP_COLLECT, '#mb')];
    await s.page.evaluate(() => { document.querySelectorAll('#pkList .pk-chev').forEach((c) => c.click()); });
    await s.page.waitForTimeout(350);
    rows.push(...await s.page.evaluate(POP_COLLECT, '#mb'));   /* the tree open */
    await s.page.evaluate(() => { const q = document.getElementById('pkSearch'); q.value = 'seed'; _pkFilter('seed'); });
    await s.page.waitForTimeout(350);
    rows.push(...await s.page.evaluate(POP_COLLECT, '#mb'));   /* searching */
    await s.close();
    const seen = new Set();
    const scored = [];
    for (const row of rows) {
      const key = row.sel + row.color + row.stack.join();
      if (seen.has(key)) continue;
      seen.add(key);
      const bg = flatten(row.stack);
      scored.push({ ...row, c: ratio(over(px(row.color), bg), bg) });
    }
    scored.sort((a, b) => a.c - b.c);
    const low = scored.filter((x) => x.c < 4.5);
    r.check(low.length === 0 && scored.length > 6,
      `every word in the folder pop-out reads with ${label}`,
      low.length ? low.slice(0, 4).map((x) => `${x.c.toFixed(1)}:1 ${x.sel} ${JSON.stringify(x.text)} in ${x.color}`).join(' · ')
        : `${scored.length} pieces of text across three states, worst ${scored[0].c.toFixed(1)}:1 (${scored[0].sel})`);
  }
});

  /* One size, one shape — and a thumb-sized one where there is a thumb. */
  const geometry = async (width, height, minIcon, minBtn, minRow) => {
    const s = await openApp({ viewport: { width, height }, db: seedDB() });
    await openPop(s.page);
    await s.page.evaluate(() => { document.querySelectorAll('#pkList .pk-chev').forEach((c) => c.click()); });
    await s.page.waitForTimeout(400);
    const MEASURE = () => {
      const box = (e) => { const q = e.getBoundingClientRect(); return { w: Math.round(q.width), h: Math.round(q.height) }; };
      const vis = (e) => e.offsetParent !== null;
      return {
        icons: [...document.querySelectorAll('#mb .pk-act, #mb .pk-chev:not(.pk-chev-sp)')].filter(vis)
          .map((e) => ({ ...box(e), t: (e.title || e.textContent).trim().slice(0, 10) })),
        /* the title bar's four squares are ICON buttons and are measured as
           squares below; these are the ones carrying words */
        btns: [...document.querySelectorAll('#mb button')].filter(vis)
          .filter((e) => !e.classList.contains('p2h-sec-nav-btn'))
          .map((e) => ({ ...box(e), t: (e.title || e.textContent).trim().slice(0, 12) })),
        nav: [...document.querySelectorAll('#mb .pk-mt-row .p2h-sec-nav-btn')].filter(vis).map((e) => box(e)),
        rows: [...document.querySelectorAll('#mb .pr, #mb .pnav')].filter(vis).map((e) => box(e)),
        sel: (() => { const e = document.querySelector('#mb .pk-sec-sel'); return e ? box(e) : null; })(),
        strip: (() => { const h = document.querySelector('#mb .pk-grp-hd, #mb .pk-sec-hd');
          const row = document.querySelector('#mb .pr');
          return h && row ? { hd: getComputedStyle(h).backgroundColor, row: getComputedStyle(row).backgroundColor } : null; })(),
      };
    };
    /* The tree open is where the chevrons and the per-row action icons live;
       a group heading only exists once something is searched. Both states get
       measured, or one of them reads as "no icons at all". */
    const m = await s.page.evaluate(MEASURE);
    await s.page.evaluate(() => { const q = document.getElementById('pkSearch'); q.value = 'seed'; _pkFilter('seed'); });
    await s.page.waitForTimeout(350);
    m.strip = (await s.page.evaluate(MEASURE)).strip;
    await s.close();
    return m;
  };

await r.block('6k-2-laptop-geometry', async () => {
  {
    const m = await geometry(1440, 900, 28, 34, 36);
    const smallIcons = m.icons.filter((x) => x.w < 28 || x.h < 28);
    const smallBtns = m.btns.filter((x) => x.h < 34);
    const shortRows = m.rows.filter((x) => x.h < 36);
    const navSizes = [...new Set(m.nav.map((x) => `${x.w}×${x.h}`))];
    const smallNav = m.nav.filter((x) => x.w < 32 || x.h < 32);
    r.check(smallIcons.length === 0 && smallBtns.length === 0 && shortRows.length === 0
      && navSizes.length === 1 && smallNav.length === 0,
      'on a laptop every control in the pop-out is one size, and none of them is a speck',
      [smallIcons.length ? `icons: ${smallIcons.map((x) => `${x.t} ${x.w}×${x.h}`).join(', ')}` : '',
        smallBtns.length ? `buttons: ${smallBtns.map((x) => `${x.t} ${x.h}px`).join(', ')}` : '',
        shortRows.length ? `${shortRows.length} rows under 36px` : '',
        navSizes.length !== 1 ? `title bar: ${navSizes.join(' / ')}` : ''].filter(Boolean).join(' · ')
        || `${m.icons.length} icons at 28px+, ${m.btns.length} buttons at 34px+, ${m.rows.length} rows, title bar all ${navSizes[0]}`);
    r.check(!!m.strip && m.strip.hd !== m.strip.row && m.strip.hd !== 'rgba(0, 0, 0, 0)',
      'a group heading in the pop-out sits on a strip, not on the same ground as its rows',
      m.strip ? `heading ${m.strip.hd} · row ${m.strip.row}` : 'no group heading rendered');
    r.check(!!m.sel && m.sel.w >= 142,
      'the section dropdown is wide enough to say which section you are in',
      m.sel ? `${m.sel.w}×${m.sel.h}` : 'no section dropdown');
  }
});
await r.block('6k-3-phone-geometry', async () => {
  {
    /* Under 1200px this window is full screen, and every control in it was
       still laptop-sized — 19×19 delete icons on a phone. */
    const m = await geometry(390, 844, 38, 44, 44);
    const small = [...m.icons.filter((x) => x.w < 38 || x.h < 38).map((x) => `${x.t} ${x.w}×${x.h}`),
      ...m.btns.filter((x) => x.h < 44).map((x) => `${x.t} ${x.h}px`),
      ...m.nav.filter((x) => x.w < 42 || x.h < 42).map((x) => `a title-bar square at ${x.w}×${x.h}`),
      ...m.rows.filter((x) => x.h < 44).map((x) => `a row at ${x.h}px`)];
    r.check(small.length === 0 && m.icons.length > 0 && m.rows.length > 0,
      'on a phone the pop-out is thumb-sized: 38px icons, 44px buttons and rows',
      small.length ? small.slice(0, 6).join(' · ')
        : `${m.icons.length} icons, ${m.btns.length} buttons, ${m.rows.length} rows, dropdown ${m.sel ? m.sel.w + '×' + m.sel.h : '—'}`);
  }
});

  /* The title bar wraps instead of squeezing: bigger steppers took the
     section dropdown from 146px to 118px, which clipped MY NOTEBOOKS. */
await r.block('6k-4-title-bar-wraps', async () => {
  {
    const s = await openApp({ viewport: { width: 1600, height: 950 }, db: seedDB() });
    await openPop(s.page);
    const widths = [];
    for (const w of [420, 520, 700, 1000]) {
      widths.push(await s.page.evaluate(async (width) => {
        const mb = document.getElementById('mb');
        mb.style.width = width + 'px'; mb.style.maxWidth = width + 'px';
        await new Promise((ok) => setTimeout(ok, 220));
        const row = document.querySelector('.pk-mt-row');
        const box = row.getBoundingClientRect();
        const outside = [...row.querySelectorAll('button,select,span')].filter((e) => e.offsetParent !== null)
          .filter((e) => { const q = e.getBoundingClientRect(); return q.left < box.left - 0.5 || q.right > box.right + 0.5; })
          .map((e) => (e.title || e.textContent).trim().slice(0, 12));
        return { width, sel: Math.round(document.querySelector('.pk-sec-sel').getBoundingClientRect().width), outside };
      }, w));
    }
    await s.close();
    const bad = widths.filter((x) => x.outside.length || x.sel < 142);
    r.check(bad.length === 0,
      'the pop-out’s title bar wraps rather than squeezing the section name out',
      bad.length ? bad.map((x) => `${x.width}px: dropdown ${x.sel}px${x.outside.length ? `, outside the row: ${x.outside.join(', ')}` : ''}`).join(' · ')
        : widths.map((x) => `${x.width}:${x.sel}px`).join(' '));
  }
});
}

/* ── 6l. v04.18: the Assign window, and a note count on every folder ──── */
{
  const openAssign = async (page) => {
    await page.evaluate(() => { selArt('a1'); });
    await page.waitForTimeout(350);
    await page.evaluate(() => openPicker());
    await page.waitForTimeout(450);
  };
  const openBrowse = async (page) => {
    await page.evaluate(() => { ST.folder = 'f1'; window.render(); openFolderPopupFromToolbar(); });
    await page.waitForTimeout(450);
  };

await r.block('6l-1-assign-window-sweep', async () => {
  /* Text: the same net as v04.17's, over the Assign window. It shares its
     classes with the browse pop-out, so this is a regression net more than a
     discovery — two colour settings, not five, for what that is worth. */
  for (const [label, custom] of [['the theme as it ships', null], ['a mid grey pane background', { bg: '#8A8F8C' }]]) {
    const db = seedDB();
    if (custom) db.theme = { preset: 'forest', custom };
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
    await openAssign(s.page);
    await s.page.evaluate(() => { const row = document.querySelector('#pkList .pr'); if (row) row.click(); });
    await s.page.waitForTimeout(250);
    const rows = await s.page.evaluate(() => {
      const out = [];
      const stackOf = (el) => { const st = [];
        for (let n = el; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor;
          if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') st.push(c);
          if (/^rgb\(/.test(c)) break; } return st; };
      for (const el of document.querySelectorAll('#mb *')) {
        if (el.offsetParent === null) continue;
        const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
        if (!/[A-Za-z0-9]/.test(own)) continue;
        out.push({ sel: el.className || el.tagName, text: own.slice(0, 20), color: getComputedStyle(el).color, stack: stackOf(el) });
      }
      for (const inp of document.querySelectorAll('#mb input')) {
        if (inp.offsetParent === null || !inp.placeholder) continue;
        out.push({ sel: (inp.className || 'input') + ' ::placeholder', text: inp.placeholder.slice(0, 20),
          color: getComputedStyle(inp, '::placeholder').color, stack: stackOf(inp) });
      }
      return out;
    });
    await s.close();
    const seen = new Set();
    const scored = [];
    for (const row of rows) {
      const key = row.sel + row.color + row.stack.join();
      if (seen.has(key)) continue;
      seen.add(key);
      const bg = flatten(row.stack);
      scored.push({ ...row, c: ratio(over(px(row.color), bg), bg) });
    }
    scored.sort((a, b) => a.c - b.c);
    const low = scored.filter((x) => x.c < 4.5);
    r.check(low.length === 0 && scored.length > 5,
      `every word in the Assign window reads with ${label}`,
      low.length ? low.slice(0, 4).map((x) => `${x.c.toFixed(1)}:1 ${x.sel} ${JSON.stringify(x.text)}`).join(' · ')
        : `${scored.length} pieces of text, worst ${scored[0].c.toFixed(1)}:1 (${scored[0].sel})`);
  }
});

await r.block('6l-2-tick-box-size', async () => {
  /* The tick box is what this window is FOR, and it was 15×15 on a phone. */
  for (const [label, w, h, min] of [['a laptop', 1440, 900, 20], ['a phone', 390, 844, 24]]) {
    const s = await openApp({ viewport: { width: w, height: h }, db: seedDB() });
    await openAssign(s.page);
    const box = await s.page.evaluate(() => [...document.querySelectorAll('#mb .pc')]
      .filter((e) => e.offsetParent !== null).map((e) => { const q = e.getBoundingClientRect();
        return { w: Math.round(q.width), h: Math.round(q.height) }; }));
    await s.close();
    const small = box.filter((x) => x.w < min || x.h < min);
    r.check(box.length > 0 && small.length === 0,
      `on ${label} the Assign window's tick box is a box, not the 15×15 speck it was`,
      box.length ? `${box.length} boxes at ${box[0].w}×${box[0].h} (needs ${min})` : 'no tick boxes rendered');
  }
});

  /* The count: the number the sidebar badge shows, on the pop-out rows too. */
await r.block('6l-3-note-count', async () => {
  {
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
    const read = () => s.page.evaluate(() => [...document.querySelectorAll('#mb .pr')]
      .filter((e) => e.offsetParent !== null && e.dataset.fid)
      .map((row) => ({ fid: row.dataset.fid, shown: row.querySelector('.pk-cnt')?.textContent ?? null,
        real: cntOf(row.dataset.fid) })));
    await openAssign(s.page);
    const assign = await read();
    await s.page.evaluate(() => closeModal());
    await s.page.waitForTimeout(250);
    await openBrowse(s.page);
    await s.page.evaluate(() => { document.querySelectorAll('#pkList .pk-chev').forEach((c) => c.click()); });
    await s.page.waitForTimeout(350);
    const browse = await read();
    await s.close();
    const wrong = [...assign, ...browse].filter((x) => (x.real ? String(x.real) : null) !== x.shown);
    r.check(assign.length > 0 && browse.length > 0 && wrong.length === 0,
      'every folder row in both pop-up windows carries the same note count the sidebar shows',
      wrong.length ? wrong.slice(0, 4).map((x) => `${x.fid}: shows ${x.shown}, cntOf says ${x.real}`).join(' · ')
        : `${assign.length} rows in Assign, ${browse.length} in the browser, all matching cntOf()`);
  }
});

await r.block('6l-4-phone-fold', async () => {
  /* On a phone the three row actions fold into one ⋯ — because with them on
     the row a folder name got about 65px of a 317px row and arrived as
     "(001) See…". Folded, never hidden: the ⋯ has to really open. */
  {
    const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
    const thrown = [];
    s.page.on('pageerror', (e) => thrown.push(String(e).split('\n')[0]));
    await openAssign(s.page);
    const folded = await s.page.evaluate(() => {
      const row = document.querySelector('#mb .pr');
      const nm = row.querySelector('.pk-nm');
      return { acts: [...row.querySelectorAll('.pk-acts .pk-act')].filter((e) => e.offsetParent !== null).length,
        more: !!row.querySelector('.pk-more') && row.querySelector('.pk-more').offsetParent !== null,
        nameW: Math.round(nm.getBoundingClientRect().width),
        /* what actually matters is that the whole name is on screen: the
           element is clamped to two lines, so anything longer than that
           overflows and scrollHeight says so */
        clipped: nm.scrollHeight > nm.clientHeight + 1,
        whole: nm.textContent === (DB.folders.find((f) => f.id === row.dataset.fid) || {}).name,
        name: nm.textContent };
    });
    await s.page.locator('#mb .pk-more').first().click();
    await s.page.waitForTimeout(250);
    const menu = await s.page.evaluate(() => { const m = document.getElementById('ctx');
      const q = m.getBoundingClientRect();
      return { painted: getComputedStyle(m).display !== 'none' && q.width > 0 && q.height > 0,
        text: m.textContent.replace(/\s+/g, ' ').trim() }; });
    await s.close();
    /* The first cut of this check demanded 140px of name, a number taken
       from the browse pop-out — but the Assign window also carries a tick
       box, so its name box is 122px and shows the whole name anyway. The bar
       is "the whole name is on screen", with a floor low enough to catch a
       squeeze and high enough to mean something. */
    r.check(folded.acts === 0 && folded.more && folded.whole && !folded.clipped && folded.nameW >= 110,
      'on a phone the row actions fold into one ⋯ and the whole folder name is on screen',
      `loose icons ${folded.acts} · ⋯ shown ${folded.more} · name ${folded.nameW}px, whole ${folded.whole},`
      + ` clipped ${folded.clipped} — ${JSON.stringify(folded.name)}`);
    r.check(menu.painted && /New folders go here/.test(menu.text) && /Rename/.test(menu.text)
      && /Delete/.test(menu.text) && thrown.length === 0,
      'a real click on that ⋯ opens all three actions, and the menu is still there a tick later',
      `painted ${menu.painted} · ${JSON.stringify(menu.text.slice(0, 60))}` + (thrown.length ? ` · threw: ${thrown[0]}` : ''));
  }
});

await r.block('6l-5-laptop-untouched', async () => {
  /* And nothing was taken away from the laptop, where there is room. */
  {
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
    await openAssign(s.page);
    const laptop = await s.page.evaluate(() => {
      const row = document.querySelector('#mb .pr');
      return { acts: [...row.querySelectorAll('.pk-acts .pk-act')].filter((e) => e.offsetParent !== null)
        .map((e) => e.title.slice(0, 10)),
        more: (row.querySelector('.pk-more') || {}).offsetParent != null };
    });
    await s.close();
    r.check(laptop.acts.length === 3 && !laptop.more,
      'on a laptop the three row actions are still on the row, and the ⋯ stays out of the way',
      `on the row: ${laptop.acts.join(', ') || 'none'} · ⋯ shown ${laptop.more}`);
  }
});
}

/* ── 6m. v04.19: a colour variable that is used is a colour that exists ── */
/* --hover was referenced 56 times and DEFINED nowhere, so 56 hover rules
   were invalid and painted nothing; --paper2 (7) and --accent (85) were the
   same. The 14 `background:var(--accent);color:#fff` rules were the sharp
   end: white text on no background at all.

   This is deliberately not a check for those three names. It walks every
   declaration in the stylesheet, takes every var() written WITHOUT a
   fallback, and asks whether it resolves to anything — so it also catches
   the next undefined variable anyone adds. */
{
await r.block('6m-1-vars-and-hover-tint', async () => {
  const VARS = () => {
    const used = new Map();
    const walk = (list) => { for (const rule of list) {
      /* Chromium supports CSS nesting, so EVERY style rule has a .cssRules —
         empty, but truthy. Recursing on it and `continue`-ing skips the
         declarations and measures 6 rules out of 1286. Read rule.style
         first, always. */
      /* rule.style.cssText, NOT the longhands. Chromium expands
         `background: var(--hover)` into nine longhands and hands back '' for
         every one of them (a pending substitution), so walking rule.style[i]
         sees no var at all and the 56 rules this round is about were invisible
         to this very check. The declaration block's own cssText keeps what was
         authored, and excludes any nested rule. */
      if (rule.style && rule.style.cssText) {
        for (const m of rule.style.cssText.matchAll(/var\(\s*(--[\w-]+)\s*\)/g))
          if (!used.has(m[1])) used.set(m[1], (rule.selectorText || '') + ' {' + m[1] + '}');
      }
      if (rule.cssRules && rule.cssRules.length) walk(rule.cssRules);
    } };
    for (const sheet of document.styleSheets) {
      let rules; try { rules = sheet.cssRules; } catch { continue; }   /* the blocked font sheet */
      walk(rules);
    }
    const root = getComputedStyle(document.documentElement);
    const dead = [];
    for (const [name, where] of used) {
      if (root.getPropertyValue(name).trim()) continue;
      let live = false;
      const sel = where.split(' {')[0];
      if (sel) { try { for (const el of document.querySelectorAll(sel))
        if (getComputedStyle(el).getPropertyValue(name).trim()) { live = true; break; } } catch { /* :hover etc */ } }
      if (!live) dead.push(name + ' — ' + where.slice(0, 60));
    }
    return { total: used.size, dead };
  };

  /* Every element painted with one of the two surface tints, scored against
     that tint. Selectors are matched with their :hover/:active stripped, so
     a row is found while it is NOT hovered and still measured on the colour
     it takes when it is. */
  const ON_TINT = () => {
    /* A custom property comes back AS AUTHORED — '#E2E7F0', which px()'s
       /[\d.]+/g reads as rgb(2,7,0), i.e. near-black, and every dark text on
       it then scores ~2:1 and reads as a failure that is not there. Paint it
       on a probe element and let the browser hand back rgb(). */
    const probe = document.createElement('div');
    document.body.appendChild(probe);
    const resolve = (name) => { probe.style.backgroundColor = ''; 
      probe.style.backgroundColor = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      const c = getComputedStyle(probe).backgroundColor;
      return /^rgba?\(/.test(c) && c !== 'rgba(0, 0, 0, 0)' ? c : ''; };
    const tints = { '--hover': resolve('--hover'), '--paper2': resolve('--paper2'),
                    '--accent': resolve('--accent') };
    /* A rule that lights the row often restyles its INK in the same breath —
       `.tab-it:hover{background:var(--hover);color:var(--t1)}` flips a white
       tab to dark text. Scoring the element's un-hovered colour against the
       hover tint measures a pairing that never exists on screen (1.2:1 on a
       tab that is perfectly readable). Where the rule sets its own colour,
       that is the colour to score. */
    const resolveColor = (v) => { if (!v) return ''; probe.style.color = '';
      probe.style.color = v; const c = getComputedStyle(probe).color;
      return /^rgba?\(/.test(c) ? c : ''; };
    const out = [];
    const walk = (list) => { for (const rule of list) {
      if (rule.style && rule.selectorText) {
        const bg = rule.style.getPropertyValue('background') + ' ' + rule.style.getPropertyValue('background-color');
        const hit = Object.keys(tints).find((v) => bg.includes('var(' + v + ')'));
        /* A rule that names its OWN ink needs no element to be judged, and
           most of these 63 rules live in a modal, the calendar or a citation
           that no reachable state renders. This is where the sharpest form of
           the bug sat: 14 rules reading `background:var(--accent);color:#fff`,
           i.e. white on nothing at all. */
        if (hit && tints[hit]) {
          const own = resolveColor(rule.style.getPropertyValue('color'));
          if (own) out.push({ sel: rule.selectorText.slice(0, 46), v: hit, surface: tints[hit],
            color: own, text: 'declared ink', via: 'declared' });
        }
        if (hit && tints[hit]) {
          const plain = rule.selectorText.replace(/:(hover|active|focus|focus-visible)\b/g, '');
          let els = []; try { els = [...document.querySelectorAll(plain)]; } catch { els = []; }
          for (const el of els) {
            if (el.offsetParent === null) continue;
            const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
            if (!/[A-Za-z0-9]/.test(own)) continue;   /* emoji-only says nothing about colour */
            const ruleInk = resolveColor(rule.style.getPropertyValue('color'));
            out.push({ sel: plain.slice(0, 46), v: hit, surface: tints[hit],
              color: ruleInk || getComputedStyle(el).color, text: own.slice(0, 20),
              via: ruleInk ? 'the rule\u2019s own colour' : 'inherited' });
          }
        }
      }
      if (rule.cssRules && rule.cssRules.length) walk(rule.cssRules);
    } };
    for (const sheet of document.styleSheets) {
      let rules; try { rules = sheet.cssRules; } catch { continue; }
      walk(rules);
    }
    probe.remove();
    return out;
  };

  const THEMES_ = [['Forest', { preset: 'forest' }], ['Ocean', { preset: 'ocean' }],
    ['Amber', { preset: 'amber' }], ['Indigo', { preset: 'indigo' }], ['Rose', { preset: 'rose' }],
    ['a custom pane background', { preset: 'forest', custom: { bg: '#16202A' } }],
    ['a pale custom accent', { preset: 'forest', custom: { accent: '#F2D06B' } }]];

  for (const [label, theme] of THEMES_) {
    const db = seedDB();
    db.theme = { preset: theme.preset, custom: theme.custom || {} };
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
    await s.page.waitForTimeout(300);

    const v = await s.page.evaluate(VARS);
    r.check(v.dead.length === 0 && v.total > 20,
      `on ${label}, every colour variable the stylesheet uses is actually defined`,
      v.dead.length ? `resolves to nothing: ${v.dead.slice(0, 6).join(' · ')}`
        : `${v.total} variables used without a fallback, all resolve`);

    /* Most of the 56 rules live in surfaces that only exist in SOME state —
       the pop-outs, a note, a live search. Measuring the landing page alone
       scored three pieces of text and would have called a broken palette
       fine, so each state is visited and the net is pooled. */
    const rows = [];
    const grab = async () => { rows.push(...await s.page.evaluate(ON_TINT)); };
    await s.page.evaluate(() => { ST.folder = 'f1'; window.render(); });
    await s.page.waitForTimeout(300); await grab();                  /* a folder open */
    await s.page.evaluate(() => selArt('a1'));
    await s.page.waitForTimeout(400); await grab();                  /* a note, reading */
    await s.page.evaluate(() => { if (typeof startEdit === 'function') startEdit(); });
    await s.page.waitForTimeout(400); await grab();                  /* the same note, editing */
    await s.page.evaluate(() => { try { openFolderPopupFromToolbar(); } catch {} });
    await s.page.waitForTimeout(450); await grab();                  /* the folder pop-out */
    await s.page.evaluate(() => { try { document.querySelectorAll('#pkList .pk-chev').forEach((c) => c.click()); } catch {} });
    await s.page.waitForTimeout(350); await grab();                  /* its tree open */
    await s.page.evaluate(() => { try { const q = document.getElementById('pkSearch'); q.value = 'seed'; _pkFilter('seed'); } catch {} });
    await s.page.waitForTimeout(350); await grab();                  /* searching in it */
    const scored = [];
    const seen = new Set();
    for (const row of rows) {
      const key = row.sel + row.color + row.surface;
      if (seen.has(key)) continue; seen.add(key);
      const bg = px(row.surface);
      scored.push({ ...row, c: ratio(over(px(row.color), bg), bg) });
    }
    scored.sort((a, b) => a.c - b.c);
    const low = scored.filter((x) => x.c < 4.5);
    r.check(low.length === 0 && scored.length > 0,
      `on ${label}, text still reads on a row that is lit up`,
      scored.length === 0 ? 'measured NOTHING — no element was painted with a tint'
        : low.length ? low.slice(0, 5).map((x) => `${x.c.toFixed(1)}:1 ${x.sel} ${JSON.stringify(x.text)}`).join(' · ')
          : `${scored.length} pieces of text on --hover/--paper2, worst ${scored[0].c.toFixed(1)}:1 (${scored[0].sel})`);
    await s.close();
  }
});
}

/* The proof that a hover actually PAINTS. A rule that resolves is not a rule
   that shows: this moves a real mouse onto a real row and reads the colour
   the browser ended up painting, before and after. */
await r.block('6m-2-hover-paints', async () => {
{
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  await s.page.evaluate(() => { ST.folder = 'f1'; window.render(); });
  await s.page.waitForTimeout(300);
  const target = s.page.locator('#p2 .p2h-path-up, #p2 .p2h-sec-nav-btn, #mb .pkf-btn, #p2 .gs-result').first();
  let before = null, after = null, sel = '';
  if (await target.count()) {
    sel = await target.evaluate((el) => el.className || el.tagName);
    before = await target.evaluate((el) => getComputedStyle(el).backgroundColor);
    await target.hover();
    await s.page.waitForTimeout(160);
    after = await target.evaluate((el) => getComputedStyle(el).backgroundColor);
  }
  await s.close();
  r.check(before !== null && after !== null && before !== after,
    'a real mouse on a real row actually repaints it — the hover highlight is visible',
    before === null ? 'no hoverable row found to measure'
      : `${sel}: ${before} → ${after}${before === after ? '  (UNCHANGED — the highlight paints nothing)' : ''}`);
}
});

/* ── 6n. v04.20: a Smart View gets the same second row, and a way in ───── */
{
await r.block('6n-1-smart-view-parity', async () => {
  /* The owner's report was "the folder screen has buttons the Smart View
     screen does not". These check the parity is real and does its job — not
     that the markup exists, but that a chip navigates, a typed title lands
     IN the view it was typed in, and the group buttons really fold. */
  const s6n = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const pg = s6n.page;

  /* Every Smart View has the row, and it is the SAME row a folder gets —
     same class, so the two screens cannot drift apart in styling. */
  const rows = await pg.evaluate(() => {
    const out = [];
    for (const sf of SF) {
      selFolder(sf.id);
      const row = document.querySelector('#p2h-path .p2h-path-row');
      out.push({ id: sf.id, chips: row ? row.querySelectorAll('button').length : 0 });
    }
    selFolder('f1');
    const frow = document.querySelector('#p2h-path .p2h-path-row');
    return { views: out, folderRow: !!frow };
  });
  const bare = rows.views.filter((v) => v.chips < 9);
  r.check(bare.length === 0 && rows.folderRow,
    'every Smart View now carries the same second row a folder does',
    bare.length ? bare.map((v) => `${v.id}: ${v.chips} chips`).join(' · ')
      : `${rows.views.length} views, ${rows.views[0].chips}–${Math.max(...rows.views.map((v) => v.chips))} chips each, same .p2h-path-row as a folder`);

  /* A chip is a real button with a real click — not markup that looks right.
     Clicked for real and looked at again a tick later, per the v04.12 rule. */
  await pg.evaluate(() => selFolder('sf-recent'));
  await pg.waitForTimeout(200);
  const chip = await pg.evaluate(() => {
    const b = [...document.querySelectorAll('#p2h-path .p2h-path-child')]
      .find((x) => /Favourites/.test(x.textContent));
    if (!b) return null;
    const q = b.getBoundingClientRect();
    return { x: q.x + q.width / 2, y: q.y + q.height / 2 };
  });
  let landed = null;
  if (chip) {
    await pg.mouse.click(chip.x, chip.y);
    await pg.waitForTimeout(300);
    landed = await pg.evaluate(() => ({ folder: ST.folder,
      head: document.getElementById('p2h')?.textContent || '' }));
  }
  r.check(landed && landed.folder === 'sf-favs' && /Favourites/.test(landed.head),
    'clicking a Smart View chip really moves you there, without the sidebar',
    landed ? `ST.folder=${landed.folder} · header ${JSON.stringify(landed.head.slice(0, 40))}` : 'no Favourites chip on the Recently Edited row');

  /* The quick-add bar is present exactly where a new note can honestly go,
     and absent where it cannot: Archive (a brand-new archived note is a
     contradiction) and the four views that render their own list. */
  const bars = await pg.evaluate(() => {
    const out = {};
    for (const sf of SF) { selFolder(sf.id);
      out[sf.id] = !!document.querySelector('#p2c .qt-bar input'); }
    return out;
  });
  const want = ['sf-new', 'sf-recent', 'sf-time', 'sf-favs', 'sf-pinned', 'sf-remind'];
  const wantNot = ['sf-arch', 'sf-mywall', 'sf-murajaa', 'sf-practice', 'sf-journal'];
  const missing = want.filter((id) => !bars[id]);
  const stray = wantNot.filter((id) => bars[id]);
  r.check(missing.length === 0 && stray.length === 0,
    'the quick-add bar is in every Smart View a note can honestly go into, and no other',
    (missing.length || stray.length) ? `missing: ${missing.join(',') || '—'} · stray: ${stray.join(',') || '—'}`
      : `${want.length} views have it, ${wantNot.length} correctly do not`);

  /* THE check: a title typed into Favourites has to come back as a
     favourite, in a real folder, and be in the very list you typed it in.
     A bar that saves a note you then cannot find is worse than no bar. */
  for (const [view, flag, title] of [['sf-favs', 'favourite', 'Typed into Favourites'],
                                     ['sf-pinned', 'pinned', 'Typed into Pinned']]) {
    await pg.evaluate((v) => selFolder(v), view);
    await pg.waitForTimeout(150);
    await pg.fill('#p2c #qt-inp', title);
    await pg.press('#p2c #qt-inp', 'Enter');
    await pg.waitForTimeout(300);
    const got = await pg.evaluate(([t, v, f]) => {
      const a = DB.articles.find((x) => x.title === t);
      if (!a) return { found: false };
      return { found: true, flag: a[f] === true, folder: (a.folderIds || [])[0] || null,
        real: DB.folders.some((fo) => fo.id === (a.folderIds || [])[0]),
        inView: getSmartArts(v).some((x) => x.id === a.id),
        onScreen: (document.getElementById('p2c').textContent || '').includes(t) };
    }, [title, view, flag]);
    r.check(got.found && got.flag && got.real && got.inView && got.onScreen,
      `a title typed into ${view} is saved, marked ${flag}, and appears in that very list`,
      got.found ? `${flag}=${got.flag} · folder=${got.folder} (real:${got.real}) · in the view:${got.inView} · on screen:${got.onScreen}`
        : 'no note with that title was created at all');
  }

  /* A folder's own bar must be untouched by the generalisation — same note,
     same folder, and NOT quietly starred or pinned by the new code path. */
  await pg.evaluate(() => selFolder('f2'));
  await pg.waitForTimeout(150);
  await pg.fill('#p2c #qt-inp', 'Typed into a plain folder');
  await pg.press('#p2c #qt-inp', 'Enter');
  await pg.waitForTimeout(300);
  const plain = await pg.evaluate(() => {
    const a = DB.articles.find((x) => x.title === 'Typed into a plain folder');
    return a ? { in: (a.folderIds || [])[0], fav: !!a.favourite, pin: !!a.pinned } : null;
  });
  r.check(plain && plain.in === 'f2' && !plain.fav && !plain.pin,
    "a folder's own quick-add bar still behaves exactly as it did",
    plain ? `folder=${plain.in} favourite=${plain.fav} pinned=${plain.pin}` : 'nothing was created');

  /* Reminders: the bar promises the reminder dialog next, so it must open. */
  await pg.evaluate(() => selFolder('sf-remind'));
  await pg.waitForTimeout(150);
  await pg.fill('#p2c #qt-inp', 'Typed into Reminders');
  await pg.press('#p2c #qt-inp', 'Enter');
  await pg.waitForTimeout(600);
  const rem = await pg.evaluate(() => {
    /* NOT offsetParent: #rem-modal is position:fixed, and a fixed element's
       offsetParent is null whether it is on screen or not. */
    const m = document.getElementById('rem-modal');
    const q = m && m.getBoundingClientRect();
    return { open: !!m && getComputedStyle(m).display !== 'none' && q.height > 0,
      made: DB.articles.some((x) => x.title === 'Typed into Reminders') };
  });
  r.check(rem.made && rem.open,
    'in Reminders the bar really opens the reminder dialog it promises',
    `note created:${rem.made} · #rem-modal painted:${rem.open}`);
  await pg.evaluate(() => closeReminderModal());
  await pg.waitForTimeout(150);

  /* Expand all / Collapse all — the Smart View's answer to 🌳 Full tree.
     Counted by the note rows actually painted, not by the state flag. */
  const fold = await pg.evaluate(() => {
    selFolder('sf-time');
    const shown = () => document.querySelectorAll('#p2c .al').length;
    const hit = (txt) => { const b = [...document.querySelectorAll('#p2h-path .p2h-path-new')]
      .find((x) => x.textContent.includes(txt)); if (b) b.click(); return !!b; };
    const start = shown();
    const gotExpand = hit('Expand all'); const open = shown();
    const gotCollapse = hit('Collapse all'); const shut = shown();
    return { start, open, shut, gotExpand, gotCollapse };
  });
  r.check(fold.gotExpand && fold.gotCollapse && fold.open > 0 && fold.shut === 0,
    'Expand all / Collapse all really open and close a Smart View’s groups',
    `groups painted: ${fold.start} at rest → ${fold.open} expanded → ${fold.shut} collapsed`);

  /* A SECTION smart view is scoped: its bar must save into a folder that is
     actually inside that section, or the note lands outside the view. */
  const secScoped = await pg.evaluate(() => {
    selSecSF('sec-1', 'sf-favs');
    const inp = document.querySelector('#p2c .qt-bar input');
    const row = document.querySelector('#p2h-path .p2h-path-row');
    const dest = (inp?.getAttribute('onkeydown') || '').match(/qtKey\(event,'([^']+)'/);
    const ids = getSectionFolderIds('sec-1');
    return { bar: !!inp, row: !!row, dest: dest ? dest[1] : null,
      inSection: dest ? ids.includes(dest[1]) : false };
  });
  r.check(secScoped.bar && secScoped.row && secScoped.inSection,
    "a section's Smart View gets the row too, and saves inside that section",
    `bar:${secScoped.bar} row:${secScoped.row} destination:${secScoped.dest} inside the section:${secScoped.inSection}`);
  await s6n.close();
});

await r.block('6n-2-quickadd-geometry', async () => {
  /* The bar is the thing the owner asked to look good — so it also has to be
     hittable. A phone gets a 42px target; both sizes get measured. */
  for (const [label, w, h, min] of [['a laptop', 1440, 900, 28], ['a phone', 390, 844, 42]]) {
    const s = await openApp({ viewport: { width: w, height: h }, db: seedDB() });
    await s.page.evaluate(() => selFolder('sf-favs'));
    await s.page.waitForTimeout(250);
    const geo = await s.page.evaluate(() => {
      const bar = document.querySelector('#p2c .qt-bar');
      if (!bar) return null;
      const g = (el) => { const q = el.getBoundingClientRect();
        return { w: Math.round(q.width), h: Math.round(q.height) }; };
      /* The placeholder is the bar's only instruction, so it has to FIT.
         Measured in the field's own font on a canvas — a clipped one looks
         perfect in the DOM and arrives on the phone as "…press En". */
      const inp = bar.querySelector('input');
      const cs = getComputedStyle(inp);
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      return { bar: g(bar), go: g(bar.querySelector('.qt-go')), ic: g(bar.querySelector('.qt-ic')),
        radius: getComputedStyle(bar).borderTopLeftRadius,
        text: inp.placeholder, textW: Math.ceil(ctx.measureText(inp.placeholder).width),
        fieldW: Math.floor(g(inp).w - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) };
    });
    await s.close();
    const fits = geo && geo.textW <= geo.fieldW;
    r.check(geo && geo.go.h >= min && geo.ic.h >= min - 14 && parseFloat(geo.radius) > 8 && fits,
      `on ${label} the quick-add bar is a real, hittable control that says its whole line`,
      geo ? `bar ${geo.bar.w}×${geo.bar.h} · Save ${geo.go.w}×${geo.go.h} (needs ${min}) · badge ${geo.ic.w}×${geo.ic.h} · radius ${geo.radius} · ${JSON.stringify(geo.text)} needs ${geo.textW}px in ${geo.fieldW}px${fits ? '' : ' — CLIPPED'}`
        : 'no quick-add bar rendered');
  }
});

await r.block('6n-3-quickadd-colours', async () => {
  /* And it has to READ — on the five presets, both of its own colours, and
     the placeholder, which is the one word the old flat bar got wrong. */
  for (const preset of ['forest', 'ocean', 'amber', 'indigo', 'rose']) {
    const db = seedDB(); db.theme = { preset, custom: {} };
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
    await s.page.evaluate(() => selFolder('sf-favs'));
    await s.page.waitForTimeout(250);
    const inks = await s.page.evaluate(() => {
      const bar = document.querySelector('#p2c .qt-bar'); if (!bar) return null;
      const stackOf = (el) => { const st = [];
        for (let n = el; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor;
          if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') st.push(c);
          if (/^rgb\(/.test(c)) break; } return st; };
      const go = bar.querySelector('.qt-go'), inp = bar.querySelector('input');
      return [
        { what: 'Save', color: getComputedStyle(go).color, stack: stackOf(go) },
        { what: 'placeholder', color: getComputedStyle(inp, '::placeholder').color, stack: stackOf(inp) },
      ];
    });
    await s.close();
    const scored = (inks || []).map((x) => { const bg = flatten(x.stack);
      return { ...x, c: ratio(over(px(x.color), bg), bg) }; });
    const low = scored.filter((x) => x.c < 4.5);
    r.check(scored.length === 2 && low.length === 0,
      `the quick-add bar reads on ${preset}`,
      low.length ? low.map((x) => `${x.c.toFixed(1)}:1 ${x.what}`).join(' · ')
        : scored.map((x) => `${x.what} ${x.c.toFixed(1)}:1`).join(' · '));
  }
});
}

/* ── 6o. v04.21: the two header menus, reorganised ─────────────────────── */
{
await r.block('6o-1-menu-reorg', async () => {
  /* The owner asked for five items to leave ⚙ Settings for 🧰 Tools, and for
     both menus to be organised. The risks are all invisible from a
     screenshot: an item that lands in the other menu but still closes the one
     it came from, an item quietly lost in the move, and a menu that now runs
     off the edge of the screen. Each is measured here. */

  /* Every action in a menu, read out of the DOM as the FUNCTION it calls —
     a label can be reworded, the function is what actually happens. */
  const MENUS = async (pg) => pg.evaluate(() => {
    const read = (id) => [...document.querySelectorAll('#' + id + ' [onclick]')].map((el) => {
      const h = el.getAttribute('onclick');
      return { fn: (h.match(/^\s*([A-Za-z_$][\w$]*)\s*\(/) || [])[1] || h,
        closes: (h.match(/close(SBMenu|SBTools|SBHome)\(\)/) || [])[0] || null,
        text: (el.textContent || '').trim().replace(/\s+/g, ' ') };
    });
    const heads = (id) => [...document.querySelectorAll('#' + id + ' .sb-mi-hd')].map((h) => h.textContent.trim());
    return { tools: read('sb-tools'), menu: read('sb-menu'),
      toolHeads: heads('sb-tools'), menuHeads: heads('sb-menu') };
  });

  const s6o = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const m = await MENUS(s6o.page);

  /* 1. The five named items are in Tools and gone from Settings. */
  const MOVED = ['openCalSettings', 'openCiteModal', 'toggleHijri', 'syncKnowledgeBase', 'addStarterMyDatabaseFolders'];
  const inTools = MOVED.filter((f) => m.tools.some((x) => x.fn === f));
  const leftBehind = MOVED.filter((f) => m.menu.some((x) => x.fn === f));
  r.check(inTools.length === 5 && leftBehind.length === 0,
    'the five notebook actions moved out of ⚙ Settings into 🧰 Tools',
    leftBehind.length ? `still in Settings: ${leftBehind.join(', ')}`
      : `in Tools: ${inTools.join(', ')}`);

  /* 2. Nothing was lost or duplicated in the move. This is the whole set of
     actions the two menus carried in v04.20, before the reorganisation. */
  const V0420 = ['undo', 'redo', 'openModal', 'addRootFolder', 'openTheme', 'autoFit', 'autoNumberAll',
    'toggleAccordionSec', 'enableAutoSave', 'exportFile', 'openTrash', 'openSyncModal', 'refreshApp',
    'openCalSettings', 'openCiteModal', 'toggleHijri', 'installPWA', 'syncKnowledgeBase',
    'addStarterMyDatabaseFolders', 'doSignOut', 'openBackupModal', 'importBackup', 'exportBackupHTML',
    'backupToGDrive', 'exportBackupPDF', 'exportDeploy',
    /* v04.44 (issue #58) — #save-lbl (already in 🧰 Tools) is now tappable
       when it is showing the storage warning; the only genuinely new action
       either menu has gained since this baseline was written. */
    '_saveLblTap',
    /* v05.04 (issue #156, J5) — 👝 Siyagah Jeb in 🧰 Tools, added on purpose. */
    'openJebApp',
    /* v05.06 (issue #160, R1) — 🔔 Reminder emails in 🧰 Tools, added on purpose. */
    'openRemindMail',
    /* v05.13 (issue #173, S4a) — 📥 Evernote import in 🧰 Tools → Create, added on purpose
       (the Architect's full run caught this list missing it: block 73 alone does not run 6o-1). */
    'openEnexImport',
    /* v05.48 (issue #237, J74 ②) — 🗺 Mapping My Journey import in 🧰 Tools, under 📥 Evernote import, added on purpose
       (the Architect's full run caught it; updated in place). */
    'openMmjImport',
    /* v05.62 (J98 R2) — 🗄 MyDatabase… in 🧰 Tools, above 🗺 Mapping My Journey import, added on purpose (updated in place; block 120 proves a real click reaches it). */
    'openMydb',
    /* v05.76 (issue #275, J110 ①) — 📥 Keep import in 🧰 Tools → Create, under 📥 Evernote import, added on purpose
       (the Architect's full run caught it; updated in place; block 135a proves a real tap reaches it). */
    'openKeepImport',
    /* v05.78 (issue #281, J110 ②) — 📥 OneNote import in 🧰 Tools → Create, under 📥 Keep import, added on purpose
       (updated in place; block 137a proves a real tap reaches it). */
    'openOneNoteImport',
    /* v05.98 (issue #321, J177) — 🧹 Find duplicate notes in 🧰 Tools, above 📥 Evernote import, added on purpose
       (the Architect's full run caught it; updated in place; block 157g proves a real click reaches it). */
    'openDupFinder',
    /* v05.52 (J82) — 🪟 Side pane: pop out or full width in 🧰 Tools → View, added on purpose (the Architect's full run caught it; updated in place). */
    '_ppMenu'];
  const now = [...m.tools, ...m.menu].map((x) => x.fn);
  const lost = V0420.filter((f) => !now.includes(f));
  const added = [...new Set(now)].filter((f) => !V0420.includes(f));
  r.check(lost.length === 0 && added.length === 0,
    'every action the two menus had in v04.20 is still on one of them',
    lost.length || added.length ? `lost: ${lost.join(',') || '—'} · unexpected: ${added.join(',') || '—'}`
      : `${V0420.length} actions, ${m.tools.length} in Tools and ${m.menu.length} in Settings`);

  /* 3. THE defect this round could ship: a moved item still calling
     closeSBMenu() would leave the Tools menu open after being clicked. */
  const wrongTools = m.tools.filter((x) => x.closes && x.closes !== 'closeSBTools()');
  const wrongMenu = m.menu.filter((x) => x.closes && x.closes !== 'closeSBMenu()');
  r.check(wrongTools.length === 0 && wrongMenu.length === 0,
    'every item closes the menu it is actually in, not the one it came from',
    [...wrongTools, ...wrongMenu].map((x) => `${x.fn} → ${x.closes}`).join(' · ')
      || `${m.tools.filter((x) => x.closes).length} in Tools, ${m.menu.filter((x) => x.closes).length} in Settings`);

  /* 4. Both menus are organised under headings, and no heading is empty —
     a heading over nothing is worse than no heading at all. */
  const grouped = await s6o.page.evaluate(() => {
    const of = (id) => { const out = [];
      for (const el of document.getElementById(id).children) {
        if (el.classList.contains('sb-mi-hd')) out.push({ head: el.textContent.trim(), n: 0 });
        else if (el.classList.contains('sb-mi') && out.length) out[out.length - 1].n++;
      } return out; };
    return { tools: of('sb-tools'), menu: of('sb-menu') };
  });
  const empty = [...grouped.tools, ...grouped.menu].filter((g) => g.n === 0);
  r.check(grouped.tools.length >= 4 && grouped.menu.length >= 4 && empty.length === 0,
    'both menus are split into named groups and every group has items under it',
    empty.length ? `empty heading(s): ${empty.map((g) => g.head).join(', ')}`
      : `Tools: ${grouped.tools.map((g) => `${g.head} (${g.n})`).join(' · ')} | Settings: ${grouped.menu.map((g) => `${g.head} (${g.n})`).join(' · ')}`);
  await s6o.close();
});

await r.block('6o-2-menu-geometry', async () => {
  /* 5. Geometry. Opened with a REAL mouse click on the real button and looked
     at again 250ms later (the v04.12 rule), then asked the only question that
     matters: is the whole menu on the screen? The first cut of this round
     hung 88px off the LEFT edge — the menu is anchored right:0 to a button
     near the left edge of a narrow sidebar — and a screenshot found it, not
     an assertion. So both edges, the bottom, and two sidebar widths. */
  for (const vp of VIEWPORTS) {
    for (const sbw of (vp.width >= 1200 ? [160, 540] : [null])) {
      const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
      if (sbw) { await s.page.evaluate((w) => { document.getElementById('sb').style.width = w + 'px'; }, sbw);
        await s.page.waitForTimeout(300); }
      const out = [];
      for (const [id, btn] of [['sb-tools', '#sb-tools-btn'], ['sb-menu', '#sb-menu-btn']]) {
        const box = await s.page.locator(btn).boundingBox();
        await s.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await s.page.waitForTimeout(250);
        out.push(await s.page.evaluate((i) => {
          const el = document.getElementById(i);
          const b = el.getBoundingClientRect();
          /* Only rows that are actually PAINTED: 📱 Install App is
             display:none until Chrome offers the install, and a hidden row
             measures 0px, which is not a touch target that failed — it is
             not a touch target at all. */
          const rows = [...el.querySelectorAll('.sb-mi')].filter((x) => x.offsetParent)
            .map((x) => Math.round(x.getBoundingClientRect().height));
          return { id: i, open: el.classList.contains('open'),
            left: Math.round(b.left), right: Math.round(b.right), bottom: Math.round(b.bottom),
            w: Math.round(b.width), h: Math.round(b.height),
            vw: innerWidth, vh: innerHeight,
            scrolls: el.scrollHeight > el.clientHeight + 1,
            cued: el.classList.contains('sb-dd-scroll'),
            reach: el.scrollHeight, shortest: Math.min(...rows), rows: rows.length };
        }, id));
        await s.page.keyboard.press('Escape').catch(() => {});
        await s.page.evaluate((i) => document.getElementById(i).classList.remove('open'), id);
      }
      await s.close();
      const off = out.filter((o) => !o.open || o.left < 0 || o.right > o.vw || o.bottom > o.vh);
      r.check(off.length === 0,
        `${vp.name}${sbw ? ` (sidebar ${sbw}px)` : ''}: a real click opens each header menu fully on screen`,
        off.length ? off.map((o) => `${o.id}: ${o.open ? '' : 'CLOSED ITSELF · '}${o.left}→${o.right} of ${o.vw}px wide, bottom ${o.bottom} of ${o.vh}`).join(' · ')
          : out.map((o) => `${o.id} ${o.w}×${o.h} at x${o.left} bottom ${o.bottom}/${o.vh}`).join(' · '));
      /* A menu too tall for the screen must scroll AND say that it does —
         rows the owner cannot see are rows that do not exist to them. */
      const silent = out.filter((o) => o.scrolls && !o.cued);
      r.check(silent.length === 0,
        `${vp.name}${sbw ? ` (sidebar ${sbw}px)` : ''}: a menu that has to scroll shows that it does`,
        silent.length ? silent.map((o) => `${o.id} holds ${o.reach}px in ${o.h}px with no cue`).join(' · ')
          : out.map((o) => `${o.id} ${o.scrolls ? `scrolls ${o.reach}px, cued` : 'fits whole'}`).join(' · '));
      /* And on a phone every row is a real touch target — 44px, the size the
         folder pop-out and the Assign window were held to in v04.17/v04.18. */
      if (vp.width < 640) {
        const small = out.filter((o) => o.shortest < 44);
        r.check(small.length === 0, `${vp.name}: every menu row is a 44px touch target`,
          small.length ? small.map((o) => `${o.id}: shortest row ${o.shortest}px`).join(' · ')
            : out.map((o) => `${o.id} ${o.rows} rows, shortest ${o.shortest}px`).join(' · '));
      }
    }
  }
});

await r.block('6o-3-menu-colours', async () => {
  /* 6. And they have to READ. These menus live inside #sb, so the v04.15
     sweep walks them — but only ever with both of them CLOSED, which means
     display:none and nothing measured. The new group headings are the first
     text this round adds, on a --hover strip, so they are scored here on all
     five presets along with every item label. */
  for (const preset of ['forest', 'ocean', 'amber', 'indigo', 'rose']) {
    const db = seedDB(); db.theme = { preset, custom: {} };
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
    await s.page.evaluate(() => { toggleSBTools(null); toggleSBMenu(null);
      /* both at once — only for measuring; the app itself opens one */
      document.getElementById('sb-tools').classList.add('open'); });
    await s.page.waitForTimeout(200);
    const inks = await s.page.evaluate(() => {
      const stackOf = (el) => { const st = [];
        for (let n = el; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor;
          if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') st.push(c);
          if (/^rgb\(/.test(c)) break; } return st; };
      const out = [];
      for (const id of ['sb-tools', 'sb-menu']) {
        for (const el of document.querySelectorAll(`#${id} .sb-mi, #${id} .sb-mi-hd`)) {
          const words = [...el.childNodes].filter((n) => n.nodeType === 3)
            .map((n) => n.textContent).join('').replace(/[^\p{L}\p{N}]/gu, '');
          if (!words) continue;                     /* emoji-only says nothing about colour */
          if (!el.offsetParent) continue;           /* hidden rows paint nothing */
          out.push({ what: `${id}:${el.textContent.trim().slice(0, 22)}`,
            color: getComputedStyle(el).color, stack: stackOf(el) });
        }
      }
      return out;
    });
    await s.close();
    const scored = inks.map((x) => { const bg = flatten(x.stack);
      return { ...x, c: ratio(over(px(x.color), bg), bg) }; });
    const low = scored.filter((x) => x.c < 4.5);
    r.check(scored.length > 20 && low.length === 0,
      `every word in both header menus reads on ${preset}`,
      low.length ? low.map((x) => `${x.c.toFixed(1)}:1 ${x.what}`).join(' · ')
        : `${scored.length} labels and headings, worst ${Math.min(...scored.map((x) => x.c)).toFixed(1)}:1`);
  }
});
}

/* ── 6p. v04.22: one bar on a phone, and a menu under its own button ───── */
{
  /* The owner measured the phone's edit view with a screenshot: five rows of
     chrome before the first line of writing, about half the screen. The round
     folds three of those rows into the one bar (Calendar, Tab, Templates and
     Attach under `+`; undo/redo and Find under `≡`; Save on the bar itself),
     and fixes a menu that opened at the FOOT of the screen instead of under
     the button that opened it.
     Four things can go wrong here and none of them is visible in a
     screenshot of a closed menu: a control lost in the fold, a menu that
     opens and shuts itself in the same tick (the v04.12 defect), a menu that
     runs off the screen (the v04.21 defect), and a date flip that rebuilds
     #ed and costs the caret. Each is measured. */

  /* Open a note for editing and hand back the surface, ready to measure. */
  const editAt = async (w, h) => {
    const s = await openApp({ viewport: { width: w, height: h }, db: seedDB() });
    await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; window.render();
      if (innerWidth < 1200) showPane('p3'); });
    await s.page.waitForTimeout(250);
    await s.page.evaluate(() => window.startEdit());
    await s.page.waitForSelector('#ed');
    await s.page.waitForTimeout(350);
    return s;
  };
  /* Every action reachable from the whole edit surface, named by the FUNCTION
     it calls — a label can be reworded, the function is what happens. The
     group menus are opened one at a time because a closed menu is
     display:none and contributes nothing (the v04.21 lesson). */
  const reach = async (pg) => {
    const groups = await pg.evaluate(() =>
      [...document.querySelectorAll('.eb-grp-btn')].map((b) => b.dataset.g));
    const grab = () => pg.evaluate(() => {
      const out = [];
      const scan = (root) => { if (!root) return;
        for (const el of root.querySelectorAll('[onclick],[onmousedown]')) {
          if (!el.offsetParent && el.id !== 'ed-col-wrap') continue;   /* hidden = unreachable */
          for (const at of ['onclick', 'onmousedown']) {
            const h = el.getAttribute(at); if (!h) continue;
            for (const m of h.matchAll(/([A-Za-z_$][\w$]*)\s*\(/g)) out.push(m[1]);
          }
        } };
      ['tab-bar', 'p3h', 'p3c'].forEach((id) => scan(document.getElementById(id)));
      scan(document.getElementById('eb-pop'));
      return out;
    });
    const all = new Set(await grab());
    /* v04.23 — the tag bar is one of the surfaces the phone folds, so it has
       to be OPENED to be collected, exactly like the group menus. Collecting
       it closed reported rmTag and the tag input as "lost in the fold" when
       they are one tap away — the check's blind spot, not the app's. Left
       shut afterwards, because a later check asserts it starts that way. */
    if (await pg.evaluate(() => !!document.querySelector('.eb-tag-btn'))) {
      await pg.click('.eb-tag-btn'); await pg.waitForTimeout(200);
      (await grab()).forEach((f) => all.add(f));
      await pg.click('.eb-tag-btn'); await pg.waitForTimeout(200);
    }
    for (const g of groups) {
      await pg.evaluate((g) => { if (ST.ebGroup) togEBGroup(ST.ebGroup); }, g);
      await pg.waitForTimeout(80);
      await pg.click(`.eb-grp-btn[data-g="${g}"]`);
      await pg.waitForTimeout(200);
      (await grab()).forEach((f) => all.add(f));
    }
    await pg.evaluate(() => { if (ST.ebGroup) togEBGroup(ST.ebGroup); });
    await pg.waitForTimeout(80);
    /* Plumbing, not actions — these say nothing about what the owner can do. */
    ['event', 'togEBGroup', 'closeFloatPop', '_closeStickyPop', 'toggleEdColPop',
      'esc', 'String', 'if'].forEach((f) => all.delete(f));
    return all;
  };

await r.block('6p-01-phone-one-bar', async () => {
  /* 1. The phone's edit view is ONE bar of chrome, not five. */
  const sPh = await editAt(390, 844);
  const rows = await sPh.page.evaluate(() => {
    const vis = (sel) => [...document.querySelectorAll(sel)]
      .filter((e) => e.offsetParent && e.getBoundingClientRect().height > 0).length;
    const bar = document.querySelector('.p3h-nav-edit-row');
    return { bars: vis('.p3h-nav-edit-row'), tabs: vis('#tab-bar'), kinds: vis('.kind-bar'),
      tags: vis('.p3h-tag-bar'), meta: vis('.p3-meta-row'), tagN: vis('.eb-tag-btn'),
      edTop: Math.round(document.getElementById('ed').getBoundingClientRect().top),
      vh: innerHeight,
      barText: (bar ? bar.innerText : '').replace(/\s+/g, ' ').trim(),
      save: !!document.querySelector('.p3h-nav-edit-row .et-save') };
  });
  /* v04.23 — the tag bar joined the rows that are not permanently there. The
     owner asked why it was still showing; it is behind 🏷 on the bar now, and
     🏷 carries the tag count so a closed bar still says the note is tagged. */
  r.check(rows.bars === 1 && rows.tabs === 0 && rows.kinds === 0 && rows.tags === 0 && rows.save,
    'phone: editing a note opens on ONE bar, with Save on it',
    `nav+edit rows ${rows.bars} · tab bar ${rows.tabs} · type/Attach/Save row ${rows.kinds}`
      + ` · tag bar ${rows.tags} · Save on the bar ${rows.save ? 'yes' : 'NO'} · "${rows.barText}"`);
  /* And the writing starts in the top third of the phone, not halfway down.
     v04.21 measured ~450px of 844 (53%); the budget is a third. */
  r.check(rows.edTop < rows.vh * 0.34,
    'phone: the note itself starts in the top third of the screen',
    `#ed begins at ${rows.edTop}px of ${rows.vh}px (${Math.round(rows.edTop / rows.vh * 100)}%)`);

  /* Every control on that bar is one size, and none of them is pushed off the
     end. `min-width:0` on a flex item does not overflow — it DISAPPEARS
     (v04.14), and .nav-l/.nav-r scroll, so a button that no longer fits is
     simply unreachable while the row still looks perfect. Measured against
     the viewport, not against the row. */
  const bar = await sPh.page.evaluate(() => {
    const btns = [...document.querySelectorAll('.p3h-nav-edit-row button')]
      .filter((b) => b.offsetParent)
      .map((b) => { const q = b.getBoundingClientRect();
        return { what: (b.textContent || b.title || '?').trim().slice(0, 10),
          w: Math.round(q.width), h: Math.round(q.height),
          out: q.left < -0.5 || q.right > innerWidth + 0.5 }; });
    const strips = ['nav-l', 'nav-r'].map((c) => { const e = document.querySelector('.p3h-nav-edit-row .' + c);
      return { c, over: Math.round(e.scrollWidth - e.clientWidth) }; });
    return { btns, strips };
  });
  const runt = bar.btns.filter((b) => b.w < 38 || b.h < 40);
  const gone = bar.btns.filter((b) => b.out);
  const spill = bar.strips.filter((x) => x.over > 1);
  r.check(runt.length === 0 && gone.length === 0 && spill.length === 0,
    'phone: every control on the one bar is one size and none is pushed off the end',
    runt.length ? `undersized: ${runt.map((b) => `${b.what} ${b.w}×${b.h}`).join(', ')}`
      : gone.length ? `off the viewport: ${gone.map((b) => b.what).join(', ')}`
        : spill.length ? `scrolls out of reach: ${spill.map((x) => `${x.c} by ${x.over}px`).join(', ')}`
          : `${bar.btns.length} controls, all 38×40 or bigger, nothing scrolled away`);

  /* The nav pair used to be on this bar AND on the title row — the same two
     functions, twice, one under the other. */
  const dups = await sPh.page.evaluate(() => {
    const n = (fn) => [...document.querySelectorAll('#p3h [onclick],#p3c [onclick]')]
      .filter((e) => e.offsetParent && (e.getAttribute('onclick') || '').startsWith(fn)).length;
    return { back: n('openP2'), folders: n('backFromP3') };
  });
  r.check(dups.back === 1 && dups.folders === 1,
    'phone: the ◀ and ≡ nav buttons appear once, not on two rows at the same time',
    `◀ back-to-list ×${dups.back} · ≡ folders ×${dups.folders}`);

  /* 2. Nothing was lost in the fold. Measured against the SAME app one pixel
     the other side of the breakpoint, so the check maintains itself: whatever
     a 640px screen can reach, a 390px screen must still reach too. */
  const phoneFns = await reach(sPh.page);
  const sTb = await editAt(640, 844);
  const tabFns = await reach(sTb.page);
  await sTb.close();
  /* v04.23 — goHome is the ONE deliberate exception, and it is exempted here
     with its reason rather than by loosening the comparison: 🏠 left the
     phone's bar because ≡ beside it (backFromP3 → showPane('sb')) lands on
     the same screen, and goHome() itself ends with that same call. It is
     proved reachable below instead of assumed. */
  /* v04.27 — two more, both paid for below rather than waved through.
     openAttachMenu was a button whose only job was to open four more; those
     four are in the `+` menu directly now, so the opener has nothing left to
     do. _ntiChipTap was "tap the type chip to change the type"; the phone has
     a 🏷 Note Type row that calls openNtiPicker itself. */
  const EXEMPT = ['goHome', 'openAttachMenu', '_ntiChipTap'];
  const lost = [...tabFns].filter((f) => !phoneFns.has(f) && !EXEMPT.includes(f));
  r.check(lost.length === 0 && phoneFns.size > 25,
    'phone: every control the unfolded bar reaches, the folded one still reaches',
    lost.length ? `unreachable once folded: ${lost.join(', ')}`
      : `${phoneFns.size} actions on the phone, ${tabFns.size} at 640px, none lost`
        + ` (goHome exempt — see below)`);
  /* An exemption is only honest if the thing is genuinely still reachable. ≡
     opens the sidebar, and the 📚 Siyagah logo there IS goHome(). */
  const homeOk = await sPh.page.evaluate(() => {
    backFromP3();
    const logo = document.querySelector('.sb-logo');
    return { shown: !!(logo && logo.offsetParent),
      fn: (logo && logo.getAttribute('onclick')) || null };
  });
  await sPh.page.evaluate(() => { showPane('p3'); });
  await sPh.page.waitForTimeout(150);
  r.check(homeOk.shown && /goHome\(\)/.test(homeOk.fn || ''),
    'phone: 🏠 Home is still one tap away — ≡ opens the sidebar and its logo is goHome()',
    homeOk.shown ? `.sb-logo onclick="${homeOk.fn}"` : 'the sidebar logo is not visible after ≡');

  /* v04.27 — 🏷 left the bar and the tag ROW went with it: the owner asked
     "do we need a separate tag button when the + button contains it?" and once
     📎 Attach was spread open, it did not. So the check changes from "🏷 opens
     the row" to "the `+` menu really holds the editor, and typing in it really
     tags the note" — measured through DB, not through the DOM. */
  await sPh.page.click('.eb-grp-btn[data-g="insert"]');
  await sPh.page.waitForTimeout(300);
  const tagIn = await sPh.page.evaluate(() =>
    ({ btnGone: !document.querySelector('.eb-tag-btn'),
      rowGone: !document.querySelector('.p3h-tag-bar'),
      editor: !!document.querySelector('#eb-pop .eb-tagrow #tag-editor'),
      input: !!document.querySelector('#eb-pop #tag-inp'),
      chips: document.querySelectorAll('#eb-pop .tag-chip').length }));
  if (tagIn.input) {
    await sPh.page.click('#eb-pop #tag-inp');
    await sPh.page.keyboard.type('viacheck');
    await sPh.page.keyboard.press('Enter');
    await sPh.page.waitForTimeout(300);
  }
  const tagLanded = await sPh.page.evaluate(() => (ST.etags || []).includes('viacheck'));
  await sPh.page.evaluate(() => { ST.etags = (ST.etags || []).filter((t) => t !== 'viacheck');
    if (ST.ebGroup) togEBGroup(ST.ebGroup); });
  await sPh.page.waitForTimeout(200);
  r.check(tagIn.btnGone && tagIn.rowGone && tagIn.editor && tagIn.input
    && tagIn.chips === 1 && tagLanded,
    'phone: the tag editor is inside the `+` menu, and typing in it really tags the note',
    `separate 🏷 gone ${tagIn.btnGone} · tag row gone ${tagIn.rowGone}`
      + ` · editor in the menu ${tagIn.editor} with ${tagIn.chips} existing chip(s)`
      + ` · a typed tag reached ST.etags ${tagLanded}`);

  /* The four rows that were behind 📎 Attach, in the menu itself — and the
     opener gone, because a control that moves has to leave where it was
     (v04.24). Named by the FUNCTION each row calls. */
  await sPh.page.click('.eb-grp-btn[data-g="insert"]');
  await sPh.page.waitForTimeout(300);
  const att = await sPh.page.evaluate(() => {
    const pop = document.getElementById('eb-pop');
    const fns = [...pop.querySelectorAll('button')]
      .map((b) => b.getAttribute('onclick') || '').join(' ');
    const heads = [...pop.querySelectorAll('.fl-pop-hd')].map((h) => h.textContent.trim());
    return { heads, opener: !!pop.querySelector('.nti-attach-btn'),
      nti: /openNtiPicker\(/.test(fns), folder: /openPicker\(/.test(fns),
      jrn: /openJournalPicker\(/.test(fns), mdb: /openMyDatabasePicker\(/.test(fns),
      arch: /toggleArchive\(/.test(fns) };
  });
  await sPh.page.evaluate(() => { if (ST.ebGroup) togEBGroup(ST.ebGroup); });
  await sPh.page.waitForTimeout(200);
  r.check(att.nti && att.folder && att.jrn && att.mdb && !att.opener
    && att.heads.some((h) => /attach to the note/i.test(h)) && !att.arch,
    'phone: the four Attach rows are spread open in `+`, the opener is gone, Archive is not',
    `Note Type ${att.nti} · Folder ${att.folder} · Journal ${att.jrn} · MyDatabase ${att.mdb}`
      + ` · 📎 opener still there ${att.opener} · Archive still here ${att.arch}`
      + ` · headings: ${att.heads.join(' | ')}`);

  /* And the ≡ menu: undo block first, then lists, then 📦 Archive — the order
     the owner asked for, measured by where the headings actually fall. */
  await sPh.page.click('.eb-grp-btn[data-g="lists"]');
  await sPh.page.waitForTimeout(300);
  const lm = await sPh.page.evaluate(() => {
    const pop = document.getElementById('eb-pop');
    return { heads: [...pop.querySelectorAll('.fl-pop-hd')].map((h) => h.textContent.trim()),
      arch: [...pop.querySelectorAll('button')].some((b) => /toggleArchive\(/.test(b.getAttribute('onclick') || '')) };
  });
  await sPh.page.evaluate(() => { if (ST.ebGroup) togEBGroup(ST.ebGroup); });
  await sPh.page.waitForTimeout(200);
  const iUndo = lm.heads.findIndex((h) => /undo/i.test(h));
  const iList = lm.heads.findIndex((h) => /lists/i.test(h));
  r.check(iUndo === 0 && iList > iUndo && lm.arch,
    'phone: the ≡ menu puts Undo·Redo·Find first, Lists second, and carries 📦 Archive',
    `${lm.heads.join(' → ')} · Archive here ${lm.arch}`);

  /* ✕ left the tag bar with it, so it has to be somewhere the eye lands. */
  const stop = await sPh.page.evaluate(() => {
    /* v05.15 (T1) — updated in place: ✕ now sits on its own row (.p3c-actrow) ABOVE the title, no longer in the title bar */
    const b = document.querySelector('.p3c-actrow .p3c-stop');
    if (!b || !b.offsetParent) return null;
    const q = b.getBoundingClientRect();
    return { fn: b.getAttribute('onclick'), w: Math.round(q.width), h: Math.round(q.height), inBar: !!document.querySelector('.p3c-titlebar .p3c-stop') };
  });
  r.check(!!stop && /cancelEdit\(\)/.test(stop.fn) && stop.w >= 38 && stop.h >= 38 && !stop.inBar,
    'phone: ✕ stop-editing sits on the row above the title (not in the title bar) and can be hit',
    stop ? `${stop.w}×${stop.h}, onclick="${stop.fn}"` : 'no ✕ on the row above the title');

  /* 3. Save on the bar really saves. A real click, and the typed words are
     read back out of DB — "it did not throw" is not a saved note. */
  await sPh.page.click('#ed');
  await sPh.page.keyboard.press('Control+End');
  await sPh.page.keyboard.type(' SAVEDBYBAR');
  await sPh.page.waitForTimeout(150);
  await sPh.page.click('.p3h-nav-edit-row .et-save');
  await sPh.page.waitForTimeout(400);
  const saved = await sPh.page.evaluate(() =>
    (DB.articles.find((a) => a.id === 'a1').content || '').includes('SAVEDBYBAR'));
  r.check(saved, 'phone: 💾 Save on the bar commits the note',
    saved ? 'typed text is in DB.articles after a real click' : 'the note did NOT save');
  await sPh.close();
});

  /* 4. The date line is ONE date, and a tap flips it — without rebuilding the
     editor underneath, which would cost the caret mid-sentence. */
await r.block('6p-02-date-flip', async () => {
  {
    const s = await editAt(390, 844);
    const before = await s.page.evaluate(() => {
      const b = document.querySelectorAll('.p3-meta-row .dl-flip');
      document.getElementById('ed').dataset.probe = 'same-node';
      return { n: b.length, text: b[0] ? b[0].textContent.trim() : '',
        inMeta: !!document.querySelector('.p3-meta-row .dl-flip'),
        upd: DB.articles.find((a) => a.id === 'a1').updatedAt };
    });
    await s.page.click('.dl-flip');
    await s.page.waitForTimeout(200);
    const mid = await s.page.evaluate(() => ({
      text: document.querySelector('.dl-flip').textContent.trim(),
      sameEd: document.getElementById('ed').dataset.probe === 'same-node',
      upd: DB.articles.find((a) => a.id === 'a1').updatedAt }));
    await s.page.click('.dl-flip');
    await s.page.waitForTimeout(200);
    const back = await s.page.evaluate(() => document.querySelector('.dl-flip').textContent.trim());
    r.check(before.n === 1 && before.inMeta && /^Created /.test(before.text),
      'the note shows ONE date, on the versioning bar, and it is the created one',
      `${before.n} date element(s) in .p3-meta-row: "${before.text}"`);
    r.check(/^Updated /.test(mid.text) && /^Created /.test(back),
      'tapping the date flips it to Updated, and back again',
      `"${before.text}" → "${mid.text}" → "${back}"`);
    r.check(mid.sameEd && mid.upd === before.upd,
      'flipping the date neither rebuilds the editor nor touches the note',
      `#ed ${mid.sameEd ? 'is the same node' : 'WAS REBUILT'} · updatedAt ${mid.upd === before.upd ? 'unchanged' : 'CHANGED'}`);
    await s.close();
  }
});

await r.block('6p-03-section-tools-dots', async () => {
  /* 5. The section-tools ⋯ shares the versioning bar, after the date — and
     #ed-col-wrap is an id, so there must never be two of it. */
  for (const vp of VIEWPORTS) {
    const s = await editAt(vp.width, vp.height);
    const m = await s.page.evaluate(() => {
      const all = document.querySelectorAll('#ed-col-wrap');
      const w = document.getElementById('ed-col-wrap');
      const d = document.querySelector('.p3-meta-row .dl-flip');
      return { n: all.length, inMeta: !!(w && w.closest('.p3-meta-row')),
        inTb: !!(w && w.closest('.p3h-unified-tb')),
        afterDate: !!(w && d && w.getBoundingClientRect().left >= d.getBoundingClientRect().right - 1),
        shown: !!(w && getComputedStyle(w).display !== 'none') };
    });
    await s.close();
    const wantMeta = vp.width < 1200;
    r.check(m.n === 1 && m.shown && (wantMeta ? (m.inMeta && m.afterDate) : m.inTb),
      `${vp.name}: exactly one section-tools ⋯, ${wantMeta ? 'on the versioning bar after the date' : 'on the unified toolbar'}`,
      `${m.n} #ed-col-wrap · ${m.inMeta ? 'in .p3-meta-row' : m.inTb ? 'in the toolbar' : 'nowhere expected'}`
        + ` · painted ${m.shown} · after the date ${m.afterDate}`);
  }
});

await r.block('6p-04-tab-bar-while-editing', async () => {
  /* 5a. v04.24/v04.25 — the tab bar while editing on a phone, measured with
     tabs actually seeded, because that is the state it exists in.
     v04.22 put 📅 Calendar and ＋ Add Tab under `+` and hid the bar while
     editing — but only when EMPTY, and never took the two buttons off it. The
     first tab the owner opened brought the bar back carrying both.
     v04.24 stripped the buttons and left the bar. The owner's answer to that
     was "the bar is still there": a tab bar IS a second bar, and the brief was
     ONE bar. v04.25 does not render it at all while editing on a phone, and
     lists every open tab under `+` instead — so this check now asserts the bar
     is GONE, and that the tabs are still reachable and still switch. */
  {
    const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
    await s.page.evaluate(() => { DB.tabs = { a1: ['a2', 'a3'] }; ST.tabOwner = 'a1';
      ST.folder = 'f1'; ST.article = 'a1'; window.render(); showPane('p3'); });
    await s.page.waitForTimeout(300);
    const look = () => s.page.evaluate(() => {
      const b = document.getElementById('tab-bar');
      return { shown: getComputedStyle(b).display !== 'none',
        h: Math.round(b.getBoundingClientRect().height),
        cal: !!b.querySelector('.tab-cal'), add: !!b.querySelector('.tab-add-btn'),
        chips: b.querySelectorAll('.tab-strip .tab-it').length };
    });
    const rd = await look();
    await s.page.evaluate(() => window.startEdit());
    await s.page.waitForTimeout(400);
    const ed = await look();
    await s.page.evaluate(() => cancelEdit());
    await s.page.waitForTimeout(400);
    const back = await look();
    await s.close();
    r.check(!ed.shown && ed.h === 0,
      'phone: with three tabs open, the tab bar is NOT a row while editing',
      ed.shown ? `still painted, ${ed.h}px tall, ${ed.chips} chip(s),`
        + ` 📅 Cal ${ed.cal ? 'on it' : 'gone'}, ＋ Add Tab ${ed.add ? 'on it' : 'gone'}`
        : 'not rendered at all');
    /* v04.30 — updated in place, not worked around: the owner asked for the
       bar to go from the READ view too ("bar is not required"), so it no
       longer comes back when editing ends. What it carried is asserted
       reachable from the 🏷 palette instead, a few checks below. */
    r.check(!rd.shown && !back.shown,
      'phone: the tab bar does not render in read mode either, before or after an edit',
      `read ${rd.shown ? 'STILL PAINTED' : 'not rendered'} · after ✕ ${back.shown ? 'STILL PAINTED' : 'not rendered'}`);
  }
});

await r.block('6p-05-tabs-still-reachable', async () => {
  /* 5a-ii. Hiding a bar is only allowed if what was on it is still reachable —
     and reachable means a real click really switches the note, not that a row
     with the right words exists. */
  {
    const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
    await s.page.evaluate(() => { DB.tabs = { a1: ['a2', 'a3'] }; ST.tabOwner = 'a1';
      ST.folder = 'f1'; ST.article = 'a1'; window.render(); showPane('p3'); window.startEdit(); });
    await s.page.waitForTimeout(400);
    await s.page.click('.eb-grp-btn[data-g="insert"]');
    await s.page.waitForTimeout(300);
    const rows = await s.page.evaluate(() => [...document.querySelectorAll('#eb-pop .eb-tab-row')]
      .map((b) => ({ txt: b.textContent.trim(), fn: b.getAttribute('onclick') || '' })));
    let switched = null;
    if (rows.length) {
      await s.page.evaluate(() => {
        const b = [...document.querySelectorAll('.eb-tab-row')].find((x) => /note two/i.test(x.textContent));
        if (b) b.click();
      });
      await s.page.waitForTimeout(500);
      /* v04.30 — the tab bar no longer comes back on a phone when editing
         ends (the owner asked for it gone from the read view too), so what
         this asserts is the thing that actually matters: the click really
         moved the app to that note, and it really left edit mode. */
      switched = await s.page.evaluate(() => ({ art: ST.article, editing: ST.editing }));
    }
    await s.close();
    r.check(rows.length === 3 && rows.every((x) => /tabSelect\(/.test(x.fn))
      && switched && switched.art === 'a2' && !switched.editing,
      'phone: every open tab is a row under `+`, and a real click on one switches to that note',
      rows.length ? `${rows.length} rows: ${rows.map((x) => x.txt).join(' · ')}`
        + ` → clicking one lands on ${switched ? switched.art : '?'},`
        + ` editing ${switched ? switched.editing : '?'}`
        : 'no tab rows under `+` — the tabs are unreachable while editing');
  }
});

await r.block('6p-06-read-mode-palette', async () => {
  /* 5a-iii. v04.30 — "Now, do same in view mode too. Move n Place Cal n add
     tab to the attach button (bar is not required) n spread-open them on the
     pallet with the attach buttons as well spread-open."
     The read view's 🏷 palette held two controls, one of which (📎 Attach) only
     opened four MORE — two taps to reach 📓 My Journal. It is the same
     spread-open card the `+` menu carries now, from the same builders, and it
     absorbs what the tab bar used to hold. Measured by the FUNCTIONS the rows
     call, so a relabel cannot fake it. */
  {
    const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
    await s.page.evaluate(() => { DB.tabs = { a1: ['a2', 'a3'] }; ST.tabOwner = 'a1';
      ST.folder = 'f1'; ST.article = 'a1'; window.render(); showPane('p3'); });
    await s.page.waitForTimeout(450);
    const open = async (sel) => { await s.page.evaluate(() => closeFloatPop('p3h-pal'));
      await s.page.waitForTimeout(120);
      await s.page.evaluate((q) => document.querySelector(q).click(), sel);
      await s.page.waitForTimeout(300);
      return s.page.evaluate(() => {
        const p = document.getElementById('p3h-pal');
        if (!p || !p.classList.contains('open')) return { open: false };
        const fns = [...p.querySelectorAll('button')].map((b) => b.getAttribute('onclick') || '').join(' ');
        const b = p.getBoundingClientRect();
        const rows = [...p.querySelectorAll('button')].filter((x) => x.offsetParent)
          .map((x) => Math.round(x.getBoundingClientRect().height));
        return { open: true, fns,
          heads: [...p.querySelectorAll('.fl-pop-hd')].map((h) => h.textContent.trim()),
          middleman: !!p.querySelector('.nti-attach-btn'),
          left: Math.round(b.left), right: Math.round(b.right), vw: innerWidth,
          shortest: rows.length ? Math.min(...rows) : 0 };
      });
    };
    const viaGrp = await open('#p3h-nti-grp');
    const viaAttach = await open('#p3h .nti-attach-btn');
    await s.close();
    const spread = (o) => o.open && !o.middleman
      && /openNtiPicker\(/.test(o.fns) && /openJournalPicker\(/.test(o.fns)
      && /openMyDatabasePicker\(/.test(o.fns)
      /* v04.76 — updated in place: read mode's Folder row now opens
         showArtFolderPicker() instead of a "open this note for editing"
         toast (the owner asked for Folder to work in read mode). */
      && /openPicker\(|showArtFolderPicker\(|Open this note for editing/.test(o.fns);
    r.check(spread(viaGrp),
      'phone read mode: the 🏷 palette spreads all four Attach rows open, with no 📎 middleman',
      viaGrp.open ? `headings: ${viaGrp.heads.join(' | ')} · 📎 opener still there ${viaGrp.middleman}`
        : 'the palette did not open');
    /* Both ways in must land on the same card — the toolbar folds the type
       group behind 🏷 only when it does not fit, so 📎 Attach is sometimes the
       button the owner actually taps. */
    r.check(spread(viaAttach),
      'phone read mode: tapping 📎 Attach lands on that same spread-open card',
      viaAttach.open ? `headings: ${viaAttach.heads.join(' | ')}` : 'it opened something else');
    /* And it carries what the tab bar used to. */
    r.check(viaGrp.open && /_calOpen\(/.test(viaGrp.fns) && /openTabPicker\(/.test(viaGrp.fns)
      && /tabSelect\(/.test(viaGrp.fns) && viaGrp.heads.some((h) => /go to/i.test(h)),
      'phone read mode: 📅 Calendar, ＋ Add Tab and the open tabs are in that card',
      viaGrp.open ? `Calendar ${/_calOpen\(/.test(viaGrp.fns)} · Add Tab ${/openTabPicker\(/.test(viaGrp.fns)}`
        + ` · tabs ${/tabSelect\(/.test(viaGrp.fns)} · ${viaGrp.heads.join(' | ')}` : 'not measured');
    r.check(viaGrp.open && viaGrp.left <= 8 && viaGrp.right >= viaGrp.vw - 8 && viaGrp.shortest >= 44,
      'phone read mode: that card runs edge to edge and every row can be hit',
      viaGrp.open ? `${viaGrp.left}→${viaGrp.right} of ${viaGrp.vw}, shortest row ${viaGrp.shortest}px` : 'not measured');
  }
});

await r.block('6p-07-tablet-keeps-palette', async () => {
  /* And a tablet keeps the palette it had — that card exists because the
     toolbar folded, and the tab bar is still there to carry Calendar. */
  {
    const s = await openApp({ viewport: { width: 820, height: 1180 }, db: seedDB() });
    await s.page.evaluate(() => { DB.tabs = { a1: ['a2'] }; ST.tabOwner = 'a1';
      ST.folder = 'f1'; ST.article = 'a1'; window.render(); showPane('p3'); });
    await s.page.waitForTimeout(450);
    const m = await s.page.evaluate(() => {
      const bar = document.getElementById('tab-bar');
      _p3NtiPalette({ currentTarget: document.getElementById('p3h-nti-grp') });
      const p = document.getElementById('p3h-pal');
      return { barShown: getComputedStyle(bar).display !== 'none',
        oldStyle: !!p.querySelector('.p3h-pal-nti'),
        spread: !!p.querySelector('.eb-act') };
    });
    await s.close();
    r.check(m.barShown && m.oldStyle && !m.spread,
      'tablet: the tab bar and the old 🏷 palette are both untouched',
      `tab bar painted ${m.barShown} · palette is the kindBar card ${m.oldStyle} · spread-open ${m.spread}`);
  }
});

await r.block('6p-08-read-bar-home-and-more', async () => {
  /* 5a-iv. v04.31 — THE READ BAR'S THREE QUESTIONS ═══════════════════════
     The owner asked, of the phone's read view: 🏠 and 📁 do the same thing —
     is the folder icon still needed? what is "General" doing there? and what
     do the buttons at the bottom of the ⋯ card do? Three claims come out of
     the answers, and each is measured as a question rather than as a list. */
  {
    const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
    await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; window.render(); showPane('p3'); });
    await s.page.waitForTimeout(450);
    /* (1) 🏠 and 📁 both end on showPane('sb'), so one of them goes — the same
       answer v04.23 gave the phone's EDIT bar, which is why the question came
       back: it was only ever applied to half the app. Asked by the FUNCTION,
       not the glyph: nothing visible on the read bar may call goHome(), and it
       must still be reachable from the card and from the sidebar logo. */
    const bar = await s.page.evaluate(() => {
      const el = document.getElementById('p3h');
      const on = [...el.querySelectorAll('button')].filter((b) => b.offsetParent);
      return { home: on.filter((b) => /goHome\(/.test(b.getAttribute('onclick') || '')).length,
        folders: on.filter((b) => /backFromP3\(/.test(b.getAttribute('onclick') || '')).length,
        logo: /goHome\(/.test(document.querySelector('.sb-logo')?.getAttribute('onclick') || ''),
        labels: on.map((b) => b.textContent.trim()).join(' ') };
    });
    await s.page.click('#p3h-act-grp');
    await s.page.waitForTimeout(300);
    const card = await s.page.evaluate(() => {
      const p = document.getElementById('p3h-pal');
      const rows = [...p.querySelectorAll('.p3h-pal-btn')].filter((b) => b.offsetParent);
      const fn = (b) => b.getAttribute('onclick') || '';
      return { open: !!p.classList.contains('open'),
        fns: rows.map(fn).join(' '),
        heads: [...p.querySelectorAll('.fl-pop-hd')].map((h) => h.textContent.trim()),
        /* A menu is read by someone who did not write it (v04.26): every row
           carries a word, and no row trails off into an unnamed menu. */
        wordless: rows.filter((b) => !/[A-Za-z]{3,}/.test(b.querySelector('.pal-lbl')?.textContent || '')).length,
        ellipsis: rows.filter((b) => /…\s*$/.test(b.textContent.trim())).length,
        shortest: Math.min(...rows.map((b) => Math.round(b.getBoundingClientRect().height))),
        widths: new Set(rows.map((b) => Math.round(b.getBoundingClientRect().width))).size,
        scrolls: p.scrollHeight > p.clientHeight + 1,
        /* v04.72 — updated in place: 🗑 Delete WAS kept one tap further in
           (v04.11); the owner asked where it was, so it is a row in this card
           now, behind a confirmation (_confirmDeleteNote), still off the bar.
           A row calling deleteNote() directly — no confirmation — fails. */
        deleteIn: rows.some((b) => /_confirmDeleteNote\(/.test(fn(b))),
        deleteBare: rows.some((b) => /(^|[^_A-Za-z])deleteNote\(/.test(fn(b))),
        rows: rows.map((b) => b.textContent.trim().replace(/\s+/g, ' ')) };
    });
    r.check(bar.home === 0 && bar.folders === 1 && bar.logo && /goHome\(/.test(card.fns),
      'phone read mode: 🏠 is off the bar (📁 keeps your place), and Home is still one tap away',
      `bar: ${bar.labels} · goHome on the bar ${bar.home}, in the ⋯ card ${/goHome\(/.test(card.fns)}, on the sidebar logo ${bar.logo}`);
    /* (3) The card's bottom row was `⋯ More — copy, archive, delete…`: a row
       whose only job was to open a twenty-item menu, which is what the owner
       was asking about. The four actions that menu is opened for are rows
       now, identified by the function each calls. */
    const spread = ['startRenameArtTitle(', 'duplicateNote(', 'openNoteHistory(', 'toggleArchive(']
      .filter((f) => card.fns.includes(f));
    r.check(card.open && spread.length === 4 && /showArtCtx\(/.test(card.fns) && card.deleteIn && !card.deleteBare
      && card.heads.length >= 3 && card.heads.every((h) => h.length > 2)
      && card.wordless === 0 && card.ellipsis === 0,
      'phone read mode: the ⋯ card spreads the four actions open under named headings, and names what is left',
      `${card.heads.join(' | ')} · spread ${spread.length}/4 · wordless rows ${card.wordless}`
      + ` · rows trailing off ${card.ellipsis} · Delete in the card behind a confirmation ${card.deleteIn && !card.deleteBare}`);
    r.check(card.open && card.shortest >= 44 && card.widths >= 4 && !card.scrolls,
      'phone read mode: every ⋯ row is tappable, sized to its own words, and the card fits the screen',
      `shortest ${card.shortest}px · ${card.widths} distinct widths · scrolls ${card.scrolls} · ${card.rows.length} rows`);
    /* And the rows do the thing they name — one of them, all the way through. */
    const nBefore = await s.page.evaluate(() => DB.articles.length);
    await s.page.evaluate(() => [...document.querySelectorAll('#p3h-pal .p3h-pal-btn')]
      .find((b) => /Make a copy/.test(b.textContent)).click());
    await s.page.waitForTimeout(500);
    const nAfter = await s.page.evaluate(() => DB.articles.length);
    r.check(nAfter === nBefore + 1,
      'phone read mode: ⧉ Make a copy in that card really makes the copy',
      `${nBefore} → ${nAfter} notes`);
    await s.close();
  }
});

await r.block('6p-09-note-type-labelled', async () => {
  /* (2) "What is General doing there?" — a value with nothing saying what it
     is the value OF. Asked as a sweep rather than as a check on one bar: any
     note-type value painted anywhere must have the word Type beside it, so
     the next surface that renders the chips cannot quietly drop it. A tablet
     is the size that paints them in all three places at once (the read bar,
     the 🏷 palette, and the edit row renderP3C keeps above 640px). */
  {
    const s = await openApp({ viewport: { width: 820, height: 1180 }, db: seedDB() });
    await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; window.render(); showPane('p3'); });
    await s.page.waitForTimeout(450);
    const sweep = await s.page.evaluate(() => {
      const seen = [];
      const scan = (where) => {
        for (const v of document.querySelectorAll('.nti-chip, .nti-no-type')) {
          if (!v.offsetParent) continue;
          const grp = v.closest('.kind-bar, .p3h-nti-inline, .p3h-pal-nti');
          const lbl = grp && grp.querySelector('.nti-lbl');
          seen.push({ where, value: v.textContent.trim(),
            labelled: !!(lbl && lbl.offsetParent && /type/i.test(lbl.textContent)) });
        }
      };
      scan('read bar');
      _p3NtiPalette({ currentTarget: document.getElementById('p3h-nti-grp') });
      scan('🏷 palette');
      closeFloatPop('p3h-pal');
      startEdit();
      scan('edit row');
      return { seen, home: [...document.querySelectorAll('#p3h button')].filter((b) => b.offsetParent
        && /goHome\(/.test(b.getAttribute('onclick') || '')).length };
    });
    await s.close();
    const bare = sweep.seen.filter((x) => !x.labelled);
    r.check(sweep.seen.length >= 3 && bare.length === 0,
      'no note-type value is painted without the word that says what it is',
      `${sweep.seen.length} values swept (${[...new Set(sweep.seen.map((x) => x.where))].join(', ')})`
      + ` · unlabelled ${bare.length}${bare.length ? ': ' + bare.map((x) => x.where + ' “' + x.value + '”').join(', ') : ''}`);
    /* The round is the PHONE's: a tablet's row has the width for 🏠 and keeps it. */
    r.check(sweep.home >= 1, 'tablet: the read bar keeps its 🏠 — this round is the phone’s',
      `goHome buttons on the tablet read bar: ${sweep.home}`);
  }
});

await r.block('6p-10-attach-rows-pairing', async () => {
  /* 5a-v. v04.32 — TWO SCREENSHOTS, TWO QUESTIONS ════════════════════════
     (1) "Easily database can be moved to up by removing 'attached' with
     'Folder' button." The four Attach rows flowed free, so the fourth was
     stranded on a line of its own with the rest of that line empty.
     Asked across the whole phone range rather than at one width, because the
     measurement is what made the answer bigger than the owner's suggestion:
     dropping the word saves 52px, three rows fit the first line from 410px
     of screen and the fourth needs 537px, so every common phone lands in the
     gap and strands MyDatabase exactly as the screenshot shows. The rows pair
     up now, so the question the check asks is the owner's: is any Attach row
     alone on its line? */
  {
    for (const w of [360, 390, 412, 430, 480, 600]) {
      const s = await openApp({ viewport: { width: w, height: 844 }, db: seedDB() });
      await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; window.render(); showPane('p3'); });
      await s.page.waitForTimeout(400);
      const m = await s.page.evaluate(() => {
        /* Either way in — the toolbar folds the type group behind 🏷 only when
           it does not fit, so on a wider phone 📎 Attach is the real button. */
        const b = document.getElementById('p3h-nti-grp') || document.querySelector('#p3h .nti-attach-btn');
        if (!b || !b.offsetParent) return { reached: false };
        b.click();
        const p = document.getElementById('p3h-pal');
        if (!p || !p.classList.contains('open')) return { reached: false };
        /* The Attach four are the rows this group builds — identified by the
           FUNCTION each calls, so a relabel cannot fake the measurement. */
        /* v04.76 — the Folder row's read-mode function is now
           showArtFolderPicker() (it was a toast); updated in place. */
        const want = ['openNtiPicker\\(', 'openPicker\\(|showArtFolderPicker\\(|editing to change', 'openJournalPicker\\(', 'openMyDatabasePicker\\('];
        const rows = [...p.querySelectorAll('.eb-act')].filter((x) => x.offsetParent)
          .filter((x) => want.some((f) => new RegExp(f).test(x.getAttribute('onclick') || '')));
        const lines = {};
        rows.forEach((x) => { const t = Math.round(x.getBoundingClientRect().top);
          (lines[t] = lines[t] || []).push(x.textContent.trim().replace(/\s+/g, ' ')); });
        const pr = p.getBoundingClientRect();
        return { reached: true, n: rows.length,
          per: Object.values(lines).map((v) => v.length),
          alone: Object.values(lines).filter((v) => v.length === 1).map((v) => v[0]),
          widths: new Set(rows.map((x) => Math.round(x.getBoundingClientRect().width))).size,
          over: rows.filter((x) => x.getBoundingClientRect().right > pr.right - 6).length,
          folder: rows.map((x) => x.textContent.trim().replace(/\s+/g, ' ')).find((t) => /Folder/.test(t)) || '' };
      });
      await s.close();
      r.check(m.reached && m.n === 4 && m.alone.length === 0 && m.over === 0 && m.widths >= 3,
        `phone ${w}px: no Attach row is stranded alone on its line, and each is sized to its words`,
        m.reached ? `rows per line ${JSON.stringify(m.per)} · alone: ${m.alone.join(', ') || 'none'}`
          + ` · ${m.widths} distinct widths · overflowing ${m.over}` : 'the Attach card could not be opened');
      /* And the word itself: the count stays, "attached" goes. */
      if (w === 390) {
        r.check(/Folder/.test(m.folder) && /\d/.test(m.folder) && !/attached/i.test(m.folder),
          'the 📁 Folder row shows the count without the word "attached"', `reads “${m.folder}”`);
      }
    }
    /* A tablet and a laptop never see the pairing: `.eb-pair` is
       display:contents there, and the card is 260px — a forced pair would
       ellipsis both of its buttons. */
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
    const pair = await s.page.evaluate(() => {
      const a = DB.articles.find((x) => x.id === 'a1');
      const p = document.createElement('div'); p.className = 'fl-pop open';
      p.style.cssText = 'position:fixed;top:0;left:0;visibility:hidden';
      p.innerHTML = _ebAttachHTML(a, 'x'); document.body.appendChild(p);
      const d = getComputedStyle(p.querySelector('.eb-pair')).display;
      p.remove(); return d;
    });
    await s.close();
    r.check(pair === 'contents', 'laptop: the Attach rows are not paired — the narrow card is untouched',
      `.eb-pair display is ${pair}`);
  }
});

await r.block('6p-11-full-menu-organised', async () => {
  /* (2) "Organise the hanging buttons more elegant way." The full ⋯ menu was
     twenty-one rows of 155px hanging in a 167px column. Opened the way the
     owner opens it — a REAL mouse click, looked at again 250ms later, which
     is the v04.12 rule and the check that catches a menu closed in the tick
     it opened. */
  {
    const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
    await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; window.render(); showPane('p3'); });
    await s.page.waitForTimeout(450);
    await s.page.click('#p3h-act-grp');
    await s.page.waitForTimeout(300);
    const at = await s.page.evaluate(() => { const b = [...document.querySelectorAll('#p3h-pal .p3h-pal-btn')]
      .find((x) => /All actions/.test(x.textContent)).getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
    await s.page.mouse.click(at.x, at.y);
    await s.page.waitForTimeout(250);
    const card = await s.page.evaluate(() => {
      const m = document.getElementById('ctx');
      const painted = getComputedStyle(m).display !== 'none';
      const rows = [...m.querySelectorAll('.ci')].filter((x) => x.offsetParent);
      const lines = {};
      rows.forEach((x) => { const t = Math.round(x.getBoundingClientRect().top);
        (lines[t] = lines[t] || []).push(x); });
      const groups = []; let cur = null;
      for (const el of m.children) {
        if (el.classList.contains('fl-pop-hd')) { cur = { head: el.textContent.trim(), n: 0 }; groups.push(cur); }
        else if (cur && el.classList.contains('ci')) cur.n++;
      }
      /* v04.26, inside one surface: no glyph may do two different jobs here. */
      const jobs = {};
      rows.forEach((x) => { const g = (x.textContent.trim().match(/^\S+/) || [''])[0];
        const fn = ((x.getAttribute('onclick') || '').match(/(\w+)\(/g) || []).join(',');
        (jobs[g] = jobs[g] || new Set()).add(fn); });
      const b = m.getBoundingClientRect();
      const w = rows.map((x) => Math.round(x.getBoundingClientRect().width));
      return { painted, card: m.classList.contains('ctx-card'), groups,
        rows: rows.length, lines: Object.keys(lines).length,
        seps: [...m.querySelectorAll('.csep')].filter((x) => x.offsetParent).length,
        shortest: Math.min(...rows.map((x) => Math.round(x.getBoundingClientRect().height))),
        widths: new Set(w).size, span: Math.max(...w) - Math.min(...w),
        left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top),
        bottom: Math.round(b.bottom), vw: innerWidth, vh: innerHeight,
        scrolls: m.scrollHeight > m.clientHeight + 1,
        twoJobs: Object.entries(jobs).filter(([, v]) => v.size > 1).map(([k]) => k) };
    });
    /* The sub-panels are a different height, so each repaint is re-placed —
       a card left at the old top hangs off the bottom of the screen. */
    await s.page.evaluate(() => _ctxSub('a1', 'folders'));
    await s.page.waitForTimeout(200);
    const sub = await s.page.evaluate(() => { const m = document.getElementById('ctx');
      const b = m.getBoundingClientRect();
      return { top: Math.round(b.top), bottom: Math.round(b.bottom), vh: innerHeight,
        back: !!m.querySelector('.ci-back'), left: Math.round(b.left) }; });
    /* And #ctx is shared with four other menus, so closing it must hand the
       element back exactly as it was found. */
    const clean = await s.page.evaluate(() => { hideCtx(); const m = document.getElementById('ctx');
      return { cls: m.className, width: m.style.width }; });
    await s.close();

    r.check(card.painted && card.card,
      'phone: ⋯ All actions really opens the full menu — still painted 250ms after a real click',
      `painted ${card.painted} · card layout ${card.card} (v04.31 handed showArtCtx a fake event and`
      + ' the document closer shut it in the same tick)');
    const empty = card.groups.filter((g) => g.n === 0);
    r.check(card.groups.length >= 4 && empty.length === 0 && card.seps === 0,
      'phone: the full ⋯ menu is split into named groups, with no unnamed separator lines left',
      card.groups.map((g) => `${g.head} (${g.n})`).join(' · ') + ` · visible separators ${card.seps}`);
    /* 1.5, not 2. The first cut of this check demanded an average of exactly
       two rows a line and failed at 17 rows on 9 lines — which is a cluster,
       not a column, and would flip back and forth on any label change. The
       durable bar is the one a column can never clear whatever its labels
       say: a column is 1.0 rows a line by definition, so half again as dense
       is already proof of packing. */
    r.check(card.rows >= card.lines * 1.5 && card.widths >= 4 && card.span > 30,
      'phone: those rows pack into a cluster and each is sized to its own words',
      `${card.rows} rows on ${card.lines} lines · ${card.widths} distinct widths,`
      + ` ${card.span}px between the widest and the narrowest`);
    r.check(card.shortest >= 44 && card.left <= 8 && card.right >= card.vw - 8
      && card.top >= 0 && card.bottom <= card.vh && !card.scrolls,
      'phone: the full ⋯ menu runs edge to edge, fits the screen, and every row can be hit',
      `${card.left}→${card.right} of ${card.vw} · ${card.top}→${card.bottom} of ${card.vh}`
      + ` · shortest row ${card.shortest}px · scrolls ${card.scrolls}`);
    r.check(card.twoJobs.length === 0,
      'phone: in the full ⋯ menu no glyph does two different jobs',
      card.twoJobs.length ? `used for two things: ${card.twoJobs.join(', ')}` : 'every glyph is one job');
    r.check(sub.back && sub.top >= 0 && sub.bottom <= sub.vh && sub.left <= 8,
      'phone: a sub-panel of that menu is re-placed, not left hanging off the screen',
      `◀ Back ${sub.back} · ${sub.top}→${sub.bottom} of ${sub.vh}`);
    r.check(!/ctx-card/.test(clean.cls) && !clean.width,
      'closing the menu hands #ctx back clean for the four other menus that borrow it',
      `class “${clean.cls}” · inline width “${clean.width}”`);
  }
});

await r.block('6p-12-tablet-laptop-anchored-menu', async () => {
  /* And a tablet and a laptop keep the anchored column: there #ctx is a real
     right-click menu at a cursor, already as wide as its longest word. */
  for (const vp of [{ name: 'tablet', w: 820, h: 1180 }, { name: 'laptop', w: 1440, h: 900 }]) {
    const s = await openApp({ viewport: { width: vp.w, height: vp.h }, db: seedDB() });
    await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; window.render(); });
    await s.page.waitForTimeout(400);
    const m = await s.page.evaluate(() => {
      showArtCtx({ clientX: 40, clientY: 40, preventDefault() {}, stopPropagation() {} }, 'a1');
      const m = document.getElementById('ctx');
      return { card: m.classList.contains('ctx-card'), heads: m.querySelectorAll('.fl-pop-hd').length,
        gh: m.querySelectorAll('.ctx-gh').length,
        seps: m.querySelectorAll('.csep').length, rows: m.querySelectorAll('.ci').length,
        wide: Math.round(m.getBoundingClientRect().width) };
    });
    await s.close();
    /* UPDATED for v05.65 (J108): the anchored column now names its groups too — the five .ctx-gh headings (not the phone card's
       .fl-pop-hd strip, so heads is still 0) replace the unnamed separator lines (seps is now 0). Still the same column, rows unchanged. */
    r.check(!m.card && m.heads === 0 && m.gh === 5 && m.seps === 0 && m.rows >= 15 && m.wide <= 240,
      `${vp.name}: the right-click menu is the anchored column it has always been, now under five group headings`,
      `card ${m.card} · ${m.rows} rows, ${m.gh} headings, ${m.seps} separators, ${m.wide}px wide`);
  }
});

await r.block('6p-13-edit-bar-mode-parity', async () => {
  /* 5a-vi. v04.33 — THE SAME TWO BUTTONS, IN BOTH MODES, ON THE EDITOR ═════
     "Let the Multi and single button be present in the edit mode as well" and
     "Let the pop-up note opens in edit mode when click to pop-up".

     Measured on origin/main before anything was touched, BOTH buttons were
     already on the edit bar — so "is it rendered" is exactly the question
     that says yes about a control the owner cannot find, and it is not the
     question asked here. What differed was the treatment: read mode gave
     them 13px, opacity 1, gold and green, with their word; edit mode gave
     them opacity .55 in rgb(90,84,74) grey with no label. So the check
     compares the two MODES against each other rather than naming a colour —
     the day the palette changes, the comparison still holds and a hard-coded
     hex would have to be rewritten.

     And the fold is asked as an OUTCOME, at ten widths rather than one:
     the words may only be on the bar where they cost no extra line, and they
     must be on it everywhere they do. A single width cannot tell a measured
     fold from a fold that never folds (or one that always does). */
  {
    const modeCol = {};
    for (const w of [2200, 1920, 1600, 1440, 1366, 1280, 1200, 1100, 1000, 900]) {
      const s = await openApp({ viewport: { width: w, height: 900 }, db: seedDB() });
      const m = await s.page.evaluate(() => {
        ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false; window.render(); showPane('p3');
        const look = (b) => ({ t: b.innerText.trim(), vis: !!b.offsetParent,
          color: getComputedStyle(b).color, op: getComputedStyle(b).opacity,
          kind: b.classList.contains('pop-multi') ? 'multi' : 'single' });
        const read = [...document.querySelectorAll('#p3h .pop-btn')].map(look);
        startEdit();
        /* Two frames: the first fold runs against a Pane 3 that has not
           settled yet, exactly as it does in the read bar. */
        return new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => {
          const el = document.getElementById('p3h');
          const tb = el.querySelector('.p3h-unified-tb');
          const nav = [...el.querySelectorAll('.p3h-nav-edit-row .nav-l,.p3h-nav-edit-row .nav-r')];
          const edit = [...el.querySelectorAll('#p3h .pop-btn')].map(look);
          /* What the app chose, then what each choice would actually cost —
             the row's own height and the strip's own overflow, read twice. */
          const chose = el.classList.contains('p3h-nolbl');
          const cost = () => [tb ? Math.round(tb.getBoundingClientRect().height) : 0,
            Math.max(0, ...nav.map((n) => n.scrollWidth - n.clientWidth))];
          el.classList.remove('p3h-nolbl');
          const [hWords, oWords] = cost();
          el.classList.add('p3h-nolbl');
          const [hBare, oBare] = cost();
          if (!chose) el.classList.remove('p3h-nolbl');
          res({ read, edit, chose, free: hWords <= hBare + 1 && oWords <= oBare + 1,
            over: chose ? oBare : oWords, hWords, hBare });
        })));
      });
      await s.close();
      const vis = m.edit.filter((b) => b.vis);
      const worded = vis.filter((b) => /\S/.test(b.t));
      if (w === 1440 || w === 1000) modeCol[w] = m;
      r.check(vis.length === 2 && (worded.length === 2) === m.free && m.over <= 1,
        `edit bar at ${w}px: both pop-up buttons are there, and wear their word wherever it costs no line`,
        `${vis.length} visible, ${worded.length} worded · the words are free here: ${m.free}`
        + ` (row ${m.hWords}px with them, ${m.hBare}px without) · overflow ${m.over}px`);
    }
    /* The comparison the round is actually about: edit mode must give these
       two buttons the SAME ink read mode gives them, and stop dimming them. */
    for (const w of [1440, 1000]) {
      const m = modeCol[w]; if (!m) continue;
      const same = ['multi', 'single'].map((k) => {
        const rd = m.read.find((b) => b.kind === k), ed = m.edit.find((b) => b.kind === k);
        return { k, rd: rd && rd.color, ed: ed && ed.color, op: ed && ed.op };
      });
      const ok = same.every((x) => x.rd && x.ed && x.rd === x.ed && x.op === '1')
        && same[0].ed !== same[1].ed;
      r.check(ok, `${w}px: edit mode paints Multi and Single exactly as read mode does`,
        same.map((x) => `${x.k} read ${x.rd} / edit ${x.ed} @${x.op}`).join(' · '));
    }
  }
});

await r.block('6p-14-popups-are-for-editing', async () => {
  /* And the thing the buttons are FOR. A Multi Notes Pop-Up has always been
     an editor; a Single Note Pop-Up opened read-only, and opened read-only
     even when you were editing the note at the time — selArt() clears
     ST.editing unconditionally. Asked with a real mouse click on the real
     button (the v04.12 rule), and then asked the only question that matters
     for I1: does what you type in there survive closing it? */
  {
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
    await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false; window.render(); startEdit(); });
    await s.page.waitForTimeout(400);
    const box = await s.page.locator('#p3h .pop-btn.pop-single').boundingBox();
    if (box) await s.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await s.page.waitForTimeout(250);
    const panel = await s.page.evaluate(() => ({
      modal: ST.noteModal, editing: ST.editing, aid: document.getElementById('ed')?.dataset.aid,
      shaped: document.getElementById('p3').classList.contains('modal-mode'),
      dimmed: !!document.getElementById('note-modal-bg')?.classList.contains('active'),
      grips: ['modal-resize-r', 'modal-resize-b', 'modal-resize-l', 'modal-corner-tr']
        .every((i) => !!document.getElementById(i)),
    }));
    r.check(!!box && panel.modal && panel.editing && panel.aid === 'a1' && panel.shaped && panel.dimmed && panel.grips,
      'a real click on the edit bar’s Single Note Pop-Up opens it ON the editor, still shaped as a panel',
      `modal ${panel.modal} · editing ${panel.editing} · #ed holds ${panel.aid}`
      + ` · modal-mode ${panel.shaped} · backdrop ${panel.dimmed} · grips ${panel.grips}`);
    /* I1 — typed into the pop-up, then closed. closeNoteModal() flushes #ed;
       if it ever stops doing so, this is where it shows. */
    await s.page.click('#ed');
    await s.page.keyboard.type(' PopupTypedHere');
    await s.page.waitForTimeout(120);
    await s.page.evaluate(() => closeNoteModal());
    await s.page.waitForTimeout(250);
    const kept = await s.page.evaluate(() => {
      const a = DB.articles.find((x) => x.id === 'a1');
      return { typed: a.content.includes('PopupTypedHere'), modal: ST.noteModal,
        shaped: document.getElementById('p3').classList.contains('modal-mode') };
    });
    r.check(kept.typed && !kept.modal && !kept.shaped,
      'words typed into the Single Note Pop-Up are in the note after it closes',
      `kept ${kept.typed} · modal closed ${!kept.modal} · pane un-shaped ${!kept.shaped}`);
    /* Multi: the same paradigm, and the caret already in it. */
    const multi = await s.page.evaluate(() => {
      closeAllPopouts(); ST.editing = false; window.render();
      openNotePopup('a1', 'float');
      const ed = document.querySelector('#fw-a1 .fw-ed');
      return { win: !!document.getElementById('fw-a1'), editable: !!ed && ed.isContentEditable,
        focused: document.activeElement === ed };
    });
    await s.close();
    r.check(multi.win && multi.editable && multi.focused,
      'the Multi Notes Pop-Up opens on the editor with the caret already in it',
      `window ${multi.win} · editable ${multi.editable} · focused ${multi.focused}`);
  }
});

await r.block('6p-15-one-editor-per-note', async () => {
  /* ONE EDITOR PER NOTE. F3 in index.html says the rule — "hand-over, never
     duplicate" — and enforced it only for the panel, so popping a note out of
     PANE 3's editor left #ed and .fw-ed both live on the same note, both on
     the debounced autosave. Measured on origin/main at v04.32 before this
     round began; this round adds two more routes into it, so it is fixed and
     fenced here. Typing first, because the question is not only "is there one
     editor" but "did the words make it across". */
  for (const route of ['float', 'panel-then-float']) {
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
    await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false; window.render(); startEdit(); });
    await s.page.waitForTimeout(300);
    await s.page.click('#ed');
    await s.page.keyboard.type(' HandOverWords');
    await s.page.waitForTimeout(120);
    const m = await s.page.evaluate((r) => {
      if (r === 'panel-then-float') { openNotePopup('a1', 'panel'); _panelToFloat(); }
      else openNotePopup('a1', 'float');
      const ed = document.getElementById('ed');
      const fw = document.querySelector('#fw-a1 .fw-ed');
      const a = DB.articles.find((x) => x.id === 'a1');
      return { p3: !!(ed && ed.dataset.aid === 'a1' && ed.isContentEditable),
        fw: !!(fw && fw.isContentEditable), editing: ST.editing,
        inDb: a.content.includes('HandOverWords'), inFw: !!fw && fw.innerText.includes('HandOverWords') };
    }, route);
    await s.close();
    r.check(m.fw && !m.p3 && !m.editing && m.inDb && m.inFw,
      `popping a note out via ${route} hands the editor over — one live editor, and the words come with it`,
      `float editor ${m.fw} · pane-3 editor still live ${m.p3} · ST.editing ${m.editing}`
      + ` · typed words in DB ${m.inDb} · in the pop-up ${m.inFw}`);
  }
});

await r.block('6p-16-popups-reachable-every-mode', async () => {
  /* ══ v04.34 — REVERSED, AND SAYING SO ════════════════════════════════════
     This pair used to assert the OPPOSITE: "neither mode offers a pop-up
     button, and the app refuses to open one", which was a true description
     of the app and a wrong description of what the owner wanted. They asked
     for the pop-ups on the phone and the tablet the round after v04.33
     reported that gap as deliberate — so the assertion is turned round in
     place, with the reason recorded, rather than deleted.

     What replaces it is not "is there a button" (a phone deliberately has
     none on its bar — v04.22 spent three rounds getting that bar to one row)
     but the question underneath it: **can the owner reach both pop-ups, and
     does the app really open one?** Reached however that platform reaches it,
     identified by the FUNCTION each control calls. */
  for (const vp of [{ name: 'tablet', w: 820, h: 1180 }, { name: 'phone', w: 390, h: 844 }]) {
    for (const mode of ['read', 'edit']) {
      const s = await openApp({ viewport: { width: vp.w, height: vp.h }, db: seedDB() });
      await s.page.evaluate((md) => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
        window.render(); showPane('p3'); if (md === 'edit') startEdit(); }, mode);
      await s.page.waitForTimeout(400);
      const m = await s.page.evaluate(() => {
        /* On the bar, if this platform puts them there… */
        const fns = (els) => els.map((b) => (b.getAttribute('onclick') || ''))
          .map((o) => o.match(/openNotePopup\('[^']+','(\w+)'\)/)).filter(Boolean).map((x) => x[1]);
        let modes = fns([...document.querySelectorAll('#p3h .pop-btn')].filter((b) => b.getClientRects().length));
        let via = modes.length ? 'the bar' : '';
        /* …otherwise in the menu this platform folds them into. */
        if (!modes.length) {
          const opener = ST.editing
            ? document.querySelector('#p3h .eb-grp-btn[data-g="insert"]')
            : document.getElementById('p3h-act-grp');
          if (opener && opener.getClientRects().length) {
            if (ST.editing) opener.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
            else opener.click();
            const pop = document.getElementById(ST.editing ? 'eb-pop' : 'p3h-pal');
            if (pop) {
              modes = fns([...pop.querySelectorAll('button')].filter((b) => b.getClientRects().length));
              via = ST.editing ? 'the + menu' : 'the ⋯ card';
            }
          }
        }
        return { modes: [...new Set(modes)], via };
      });
      /* And it really opens — both kinds, on this platform, in this mode. */
      const opened = await s.page.evaluate(() => {
        const out = {};
        openNotePopup('a1', 'float');
        const w = document.getElementById('fw-a1');
        out.float = !!(w && w.getClientRects().length && w.querySelector('.fw-ed')?.isContentEditable);
        closeAllPopouts();
        openNotePopup('a1', 'panel');
        out.panel = !!(ST.noteModal && document.getElementById('p3').classList.contains('modal-mode'));
        out.editing = ST.editing;
        closeAllPopouts();
        return out;
      });
      await s.close();
      r.check(m.modes.includes('float') && m.modes.includes('panel')
        && opened.float && opened.panel && opened.editing,
        `${vp.name} ${mode} mode: both pop-ups are reachable, and both really open on the editor`,
        `reached via ${m.via || 'nothing'} [${m.modes.join('/')}]`
        + ` · Multi opens editable ${opened.float} · Single opens ${opened.panel}, editing ${opened.editing}`);
    }
  }
});

await r.block('6p-17-popups-every-platform', async () => {
  /* 5a-vii. v04.34 — THE POP-UPS ON EVERY PLATFORM ═══════════════════════
     "Now do same for the phone and tablet too. Always do all platforms as
     adaptible." Adaptible is the word that matters: a phone does not get a
     free-floating 320px window with a 22px drag bar, it gets the same editor
     as a card pinned to the screen. So the shape is asserted BOTH WAYS —
     sheet on a phone, real window on a tablet — because a rule that only
     says "it opens" passes a tablet that quietly became a phone, and one
     that only says "it is edge to edge" passes a laptop that did. That is
     the v04.28 lesson (assert the narrow case too) pointed at a shape. */
  {
    /* ── A phone: a sheet, with no affordance it cannot honour ── */
    for (const kind of ['float', 'panel']) {
      const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
      await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
        window.render(); showPane('p3'); });
      await s.page.waitForTimeout(350);
      await s.page.evaluate((k) => openNotePopup('a1', k), kind);
      /* #p3 carries `transition:left .25s` under 1200px, so a rect read in
         the same tick is the rect it is travelling THROUGH — measured at 390
         wide and reported left:390px, width:0, which looked exactly like a
         broken layout rule and was a measurement taken too early. */
      await s.page.waitForTimeout(500);
      const m = await s.page.evaluate((k) => {
        const el = k === 'float' ? document.getElementById('fw-a1') : document.getElementById('p3');
        const b = el.getBoundingClientRect();
        const grips = [...el.querySelectorAll('.modal-resize-r,.modal-resize-b,.modal-resize-l,.modal-corner,.fw-drag')]
          .filter((g) => g.getClientRects().length).length;
        /* v04.54 — both pop-ups' frames are the SAME markup now (_popFrameHTML),
           so ✕ close is `.fw-close` inside either container; #p3-sheet-hd and
           its `.sh-x` are retired. */
        const x = el.querySelector('.fw-close');
        const xb = x && x.getBoundingClientRect();
        const ed = k === 'float' ? el.querySelector('.fw-ed') : document.getElementById('ed');
        return { left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right),
          bottom: Math.round(b.bottom), vw: innerWidth, vh: innerHeight, grips,
          editable: !!(ed && ed.isContentEditable),
          x: xb ? [Math.round(xb.width), Math.round(xb.height)] : null,
          xWords: x ? /\p{L}/u.test(x.textContent) : false };
      }, kind);
      await s.close();
      r.check(m.left <= 8 && m.top <= 8 && m.right >= m.vw - 8 && m.bottom <= m.vh
        && m.right <= m.vw && m.top >= 0 && m.grips === 0 && m.editable
        && m.x && Math.min(...m.x) >= 44,
        `phone: the ${kind === 'float' ? 'Multi' : 'Single'} pop-up is a sheet — edge to edge, nothing that pretends to drag, and a way out`,
        `${m.left}→${m.right} of ${m.vw} · ${m.top}→${m.bottom} of ${m.vh}`
        + ` · drag/resize affordances ${m.grips} · editable ${m.editable}`
        + ` · close ${m.x ? m.x.join('×') : 'MISSING'}${m.xWords ? ' with a word' : ''}`);
    }

    /* ── And the way out really works. Edge to edge, #note-modal-bg is a 6px
       frame, so the panel's own ✕ Close is the only honest exit — asked with
       a real mouse click and looked at again 250ms later (the v04.12 rule). */
    {
      const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
      await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
        window.render(); showPane('p3'); openNotePopup('a1', 'panel'); });
      await s.page.waitForTimeout(600);
      /* v04.54 — the phone's way out is the shared frame's ✕ now (#p3-sheet-hd
         is retired; see _popFrameHTML/_popFrameSync). */
      const box = await s.page.locator('#p3-frame-modal .fw-close').boundingBox().catch(() => null);
      if (box) await s.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await s.page.waitForTimeout(400);
      const out = await s.page.evaluate(() => ({
        modal: ST.noteModal, shaped: document.getElementById('p3').classList.contains('modal-mode'),
        bg: !!document.getElementById('note-modal-bg')?.classList.contains('active'),
        hd: !!document.getElementById('p3-frame-modal'),
        /* and the app is usable again, not left under a dead fixed layer */
        pane: (() => { const b = document.getElementById('p3').getBoundingClientRect();
          return [Math.round(b.width), Math.round(b.height)]; })() }));
      await s.close();
      r.check(!!box && !out.modal && !out.shaped && !out.bg && !out.hd && out.pane[0] > 300,
        'phone: a real tap on the Single sheet’s ✕ Close hands the whole app back',
        `clicked ${!!box} · modal ${out.modal} · modal-mode ${out.shaped} · backdrop ${out.bg}`
        + ` · sheet header left behind ${out.hd} · pane back to ${out.pane.join('×')}`);
    }

    /* ── Several at once, on a phone, means a way BACK to the ones underneath.
       Sheets stack edge to edge, so without the switcher "Multi Notes Pop-Up
       — several notes open at once" is a claim the phone cannot honour. */
    {
      const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
      await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
        window.render(); showPane('p3'); openNotePopup('a1', 'float'); openNotePopup('a2', 'float'); });
      await s.page.waitForTimeout(500);
      const before = await s.page.evaluate(() => {
        const bar = document.getElementById('fw-switch');
        const chips = bar ? [...bar.querySelectorAll('.fw-sw')] : [];
        const notes = chips.filter((c) => !c.classList.contains('fw-sw-x'));
        const bb = bar && bar.getBoundingClientRect();
        return { bar: !!(bar && bar.getClientRects().length), chipBar: !!document.getElementById('fw-closeall'),
          notes: notes.map((c) => c.textContent.trim()),
          words: notes.every((c) => /\p{L}/u.test(c.textContent)),
          hit: notes.length ? Math.min(...notes.map((c) => Math.round(c.getBoundingClientRect().height))) : 0,
          onScreen: !!bb && bb.bottom <= innerHeight + 1 && bb.left >= 0 && bb.right <= innerWidth + 1,
          /* the sheets get out of its way rather than hiding behind it */
          clears: Math.round(document.getElementById('fw-a1').getBoundingClientRect().bottom) <= Math.round(bb.top) + 1,
          front: _fwFocusedAid };
      });
      /* A real tap on the buried note's chip must bring it to the front. */
      const chip = await s.page.locator('#fw-switch .fw-sw:not(.fw-sw-x)').first().boundingBox();
      if (chip) await s.page.mouse.click(chip.x + chip.width / 2, chip.y + chip.height / 2);
      await s.page.waitForTimeout(350);
      const after = await s.page.evaluate(() => {
        const wins = [...document.querySelectorAll('.float-win')];
        const top = wins.reduce((a, b) => (+b.style.zIndex > +a.style.zIndex ? b : a));
        return { top: top.id.slice(3), n: wins.length, marked: document.querySelector('#fw-switch .fw-sw.on')?.textContent.trim() };
      });
      await s.close();
      r.check(before.bar && !before.chipBar && before.notes.length === 2 && before.words
        && before.hit >= 40 && before.onScreen && before.clears
        && after.top === 'a1' && after.n === 2,
        'phone: two pop-ups open give a switcher that really brings the buried one forward',
        `bar ${before.bar} (laptop chip present ${before.chipBar}) · chips ${JSON.stringify(before.notes)}`
        + ` · shortest ${before.hit}px · on screen ${before.onScreen} · sheets clear it ${before.clears}`
        + ` · was "${before.front}", tap brought "${after.top}" to the front, ${after.n} still open`);
    }

    /* ── A tablet keeps the real window. Asserted the other way round on
       purpose: if the sheet rules ever widen past 640px, a tablet silently
       loses drag, resize and the ability to see the app beside the note. */
    for (const kind of ['float', 'panel']) {
      const s = await openApp({ viewport: { width: 820, height: 1180 }, db: seedDB() });
      await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
        window.render(); showPane('p3'); });
      await s.page.waitForTimeout(350);
      await s.page.evaluate((k) => openNotePopup('a1', k), kind);
      await s.page.waitForTimeout(500);
      const m = await s.page.evaluate((k) => {
        const el = k === 'float' ? document.getElementById('fw-a1') : document.getElementById('p3');
        const b = el.getBoundingClientRect();
        const grips = [...el.querySelectorAll('.modal-resize-r,.modal-resize-b,.modal-resize-l,.modal-corner')]
          .filter((g) => g.getClientRects().length).length;
        /* Touch drag and resize have been wired since v03.NotePane.T4; what
           was never sized for a finger is the window's own header. */
        /* v04.54 — both pop-ups share one frame (_popFrameHTML), so this is no
           longer a Multi-only measurement: a tablet must give Single's frame
           the same real, drag-grip-bearing window header, not the phone's
           #p3-sheet-hd (retired) or no frame at all (the pre-v04.54 gap). */
        const hdr = [el.querySelector('.fw-close'), ...el.querySelectorAll('.fw-nav')].filter(Boolean)
          .map((x) => { const r = x.getBoundingClientRect(); return Math.min(Math.round(r.width), Math.round(r.height)); });
        const grip = !!el.querySelector('.fw-drag')?.getClientRects().length;
        return { w: Math.round(b.width), h: Math.round(b.height), left: Math.round(b.left),
          top: Math.round(b.top), vw: innerWidth, vh: innerHeight, grips, grip, hdr,
          switcher: !!document.getElementById('fw-switch') };
      }, kind);
      await s.close();
      const roomy = m.left >= 12 && m.w <= m.vw - 16;
      r.check(grips_ok(m) && roomy && m.grip && !m.switcher
        && (m.hdr.length === 0 || Math.min(...m.hdr) >= 34),
        `tablet: the ${kind === 'float' ? 'Multi' : 'Single'} pop-up is still a real window, with a drag grip and a header that can be hit by a finger`,
        `${m.w}×${m.h} at ${m.left},${m.top} of ${m.vw}×${m.vh} · drag/resize handles ${m.grips}`
        + ` · frame drag grip ${m.grip} · phone switcher ${m.switcher}`
        + ` · header targets ${m.hdr.length ? Math.min(...m.hdr) + 'px' : 'n/a'}`);
    }

    /* ── The two things that only became reachable because the gate went.
       Contents and Pinned Tabs are SIDE panels, and a 378px sheet has no
       side: measured before this was fixed, the sidepane took 184px of 378
       and the note wrote in a 180px column. Neither had ever been drawn
       under 900px, because no pop-up existed there to host them — the
       standing lesson about a surface no round has looked at. And the edit
       bar's ◀ / 📁 call showPane() on a layout sitting under a fixed z-5001
       panel, so they change something the owner cannot see. */
    for (const kind of ['float', 'panel']) {
      const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
      await s.page.evaluate(() => { const a = DB.articles.find((x) => x.id === 'a1');
        /* four headings, so Contents would certainly inject if it could */
        a.content = '<h1>One</h1><p>a</p><h2>Two</h2><p>b</p><h2>Three</h2><p>c</p><h3>Four</h3><p>d</p>';
        ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false; window.render(); showPane('p3');
        if (!DB.theme) DB.theme = {}; DB.theme.pinTabIds = ['a2']; });
      await s.page.waitForTimeout(350);
      await s.page.evaluate((k) => openNotePopup('a1', k), kind);
      await s.page.waitForTimeout(600);
      const m = await s.page.evaluate((k) => {
        const el = k === 'float' ? document.getElementById('fw-a1') : document.getElementById('p3');
        const ed = k === 'float' ? el.querySelector('.fw-ed') : document.getElementById('ed');
        const nav = [...document.querySelectorAll('#p3.modal-mode .p3h-nav-edit-row .nav-l .btn')]
          .filter((b) => b.getClientRects().length)
          .map((b) => b.getAttribute('onclick') || '')
          .filter((o) => /openP2|backFromP3|goHome/.test(o));
        return { toc: !!document.getElementById('toc-panel'),
          pin: !!document.getElementById('pin-panel'),
          edW: Math.round(ed ? ed.getBoundingClientRect().width : 0),
          sheetW: Math.round(el.getBoundingClientRect().width),
          deadNav: nav.length };
      }, kind);
      await s.close();
      /* The editor must have essentially the whole sheet: a side panel eats
         about half, so 85% is a bar nothing can sneak under. */
      r.check(!m.toc && !m.pin && m.deadNav === 0 && m.edW >= m.sheetW * 0.85,
        `phone: the ${kind === 'float' ? 'Multi' : 'Single'} sheet is all note — no side panel, no pane button that cannot work`,
        `Contents panel ${m.toc} · Pinned Tabs panel ${m.pin} · pane-nav buttons ${m.deadNav}`
        + ` · editor ${m.edW}px of a ${m.sheetW}px sheet`);
    }

    /* ── A sheet's frame is the SCREEN's, not a choice. If it were written to
       the geometry store, the next device to pop the same note out would
       restore a 378×832 box measured on somebody's phone. */
    {
      const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
      await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
        window.render(); showPane('p3'); openNotePopup('a1', 'float'); });
      await s.page.waitForTimeout(500);
      await s.page.evaluate(() => { _fwSavePos('a1'); closeAllPopouts();
        openNotePopup('a1', 'panel'); });
      await s.page.waitForTimeout(500);
      await s.page.evaluate(() => closeNoteModal());
      await s.page.waitForTimeout(300);
      const geo = await s.page.evaluate(() => {
        let raw = null; try { raw = JSON.parse(localStorage.getItem('nb_popgeo_v1') || '{}'); } catch (e) {}
        return { float: (raw && raw.float && raw.float.a1) || null, panel: (raw && raw.panel) || null };
      });
      await s.close();
      r.check(!geo.float && !geo.panel,
        'phone: a sheet never writes a remembered frame for the laptop to restore',
        `float frame stored ${JSON.stringify(geo.float)} · panel frame stored ${JSON.stringify(geo.panel)}`);
    }
  }
});

await r.block('6p-18-collapse-menu-on-versioning-bar', async () => {
  /* 5b. v04.23 — the owner asked where the collapse/expand ⋯ had gone while
     looking straight at it: a bare glyph beside a grey date pill reads as
     punctuation. It wears the versioning bar's pill now, it has to OPEN on a
     real click (the v04.12 rule), and the same three actions are under H too,
     which is the button that says headings. */
  {
    const s = await editAt(390, 844);
    const box = await s.page.locator('#ed-col-btn').boundingBox();
    await s.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await s.page.waitForTimeout(300);
    const pop = await s.page.evaluate(() => {
      const p = document.getElementById('edcol-pop');
      const b = document.getElementById('ed-col-btn');
      const st = getComputedStyle(b); const q = b.getBoundingClientRect();
      return { open: !!(p && p.classList.contains('open')),
        text: p ? (p.innerText || '').replace(/\s+/g, ' ').trim() : '',
        framed: st.borderStyle !== 'none' && st.borderTopWidth !== '0px',
        w: Math.round(q.width), h: Math.round(q.height) };
    });
    r.check(pop.open && /Collapse all/.test(pop.text) && /Expand all/.test(pop.text)
      && /Preview/.test(pop.text) && pop.framed && pop.h >= 34,
      'phone: the ⋯ on the versioning bar looks like a button and opens all three section tools',
      `${pop.w}×${pop.h}, framed ${pop.framed}, opens "${pop.text || 'NOTHING'}"`);
    await s.page.evaluate(() => closeFloatPop('edcol-pop'));
    await s.page.waitForTimeout(120);
    await s.page.click('.eb-grp-btn[data-g="heads"]');
    await s.page.waitForTimeout(250);
    const heads = await s.page.evaluate(() => {
      const p = document.getElementById('eb-pop');
      return { open: !!(p && p.classList.contains('open')),
        fns: [...p.querySelectorAll('button')].map((b) => b.getAttribute('onclick') || '').join(' '),
        text: (p.innerText || '').replace(/\s+/g, ' ').trim() };
    });
    await s.close();
    r.check(heads.open && /_edColAll\(true\)/.test(heads.fns) && /_edColAll\(false\)/.test(heads.fns)
      && /_edColPreview\(\)/.test(heads.fns),
      'phone: the H group carries the same Collapse / Expand / Preview, by the same functions',
      heads.open ? heads.text.slice(0, 110) : 'the H menu did not open');
  }
});

await r.block('6p-19-no-glyph-collision', async () => {
  /* 5c. v04.26 — the owner asked two things: organise these menus, and "how
     about there is two 3 line horizontal button, does it make sense?" It did
     not: ≡ was Open-folders in the nav pair AND Lists in the format pair, two
     jobs one glyph, side by side on the same 390px row. The folders button is
     📁 now. This check does not name those two — it sweeps, so it catches the
     NEXT collision as well: every visible glyph-only control in the edit
     chrome, mapped to the function it calls. */
  {
    const s = await editAt(390, 844);
    const clash = await s.page.evaluate(() => {
      const byGlyph = {};
      const sel = '.p3h-nav-edit-row button, .p3c-titlebar button,'
        + ' .p3-meta-row button, .p3h-tag-bar button';
      for (const b of document.querySelectorAll(sel)) {
        if (!b.offsetParent) continue;
        const g = (b.textContent || '').trim();
        if (!g || [...g].length > 2) continue;          /* a word is not a glyph */
        const h = b.getAttribute('onclick') || b.getAttribute('onmousedown') || '';
        const fn = (h.match(/([A-Za-z_$][\w$]*)\s*\(/) || [])[1] || h;
        (byGlyph[g] = byGlyph[g] || new Set()).add(fn);
      }
      return Object.entries(byGlyph).filter(([, v]) => v.size > 1)
        .map(([k, v]) => `${k} → ${[...v].join(' and ')}`);
    });
    await s.close();
    r.check(clash.length === 0,
      'phone: no two controls in the edit chrome wear the same glyph for different jobs',
      clash.length ? `same glyph, different job: ${clash.join(' · ')}` : 'every glyph does one job');
  }
});

await r.block('6p-20-plus-menu-organised', async () => {
  /* 5d. v04.26 — the `+` menu, organised. Three groups that split by WHAT THE
     ACTION DOES (put something in the note / say what the note is / leave the
     note), every group under a heading, and — the v04.23 lesson — every button
     carrying a WORD, because a bare 🔖 means nothing to someone who did not
     write it. */
  {
    /* Tabs SEEDED, because the `Open tabs` group exists only when there are
       tabs — the exact trap v04.24 was reported for, and this check fell into
       it on its first run, reporting three groups where the fourth simply was
       not there to be counted. */
    const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
    await s.page.evaluate(() => { DB.tabs = { a1: ['a2', 'a3'] }; ST.tabOwner = 'a1';
      ST.folder = 'f1'; ST.article = 'a1'; window.render(); showPane('p3'); window.startEdit(); });
    await s.page.waitForTimeout(450);
    await s.page.click('.eb-grp-btn[data-g="insert"]');
    await s.page.waitForTimeout(300);
    const m = await s.page.evaluate(() => {
      const pop = document.getElementById('eb-pop');
      const groups = []; let cur = null;
      for (const el of pop.children) {
        if (el.classList.contains('fl-pop-hd')) { cur = { head: el.textContent.trim(), n: 0, bare: [] }; groups.push(cur); }
        else if (cur && el.tagName === 'BUTTON' && !el.classList.contains('fl-pop-x')) {
          cur.n++;
          const words = (el.textContent || '').replace(/[^\p{L}\p{N}]/gu, '');
          if (words.length < 3) cur.bare.push((el.textContent || el.title || '?').trim());
        } else if (cur && el.querySelectorAll) {
          const inner = [...el.querySelectorAll('button')].filter((b) => b.offsetParent);
          cur.n += inner.length;
        }
      }
      const first = pop.firstElementChild;
      /* v04.29 — measured HERE, inside the one evaluate this block runs,
         because the page is closed before the checks below are scored. A
         second evaluate after s.close() threw "Target page has been closed"
         on its first run — the checks are read in order, the browser is not
         still there in order. */
      const acts = [...pop.querySelectorAll('.eb-act')].filter((b) => b.offsetParent)
        .map((b) => ({ t: (b.textContent || '').trim(), w: Math.round(b.getBoundingClientRect().width) }));
      const byLen = [...acts].sort((a, b) => a.t.length - b.t.length);
      return { groups, wide: Math.round(pop.getBoundingClientRect().width),
        tagFirst: !!(first && first.classList.contains('eb-tagrow')),
        tagInput: !!pop.querySelector('.eb-tagrow #tag-inp'),
        firstWas: first ? (first.className || first.tagName) : 'nothing',
        fit: acts.length < 4 ? null : { shortest: byLen[0], longest: byLen[byLen.length - 1],
          widths: new Set(acts.map((b) => b.w)).size, n: acts.length,
          tall: Math.round(pop.getBoundingClientRect().height), vh: innerHeight,
          top: Math.round(pop.getBoundingClientRect().top),
          bottom: Math.round(pop.getBoundingClientRect().bottom),
          scrolls: pop.scrollHeight > pop.clientHeight + 1 } };
    });
    await s.close();
    const empty = m.groups.filter((g) => g.n === 0);
    /* UPDATED for v04.34: four groups became five. "Pop it out" is the phone's
       only way to the two pop-ups while editing — the bar has no width for
       them and v04.22 spent three rounds getting it to one row. The number is
       asserted rather than left open so that a group going MISSING still
       fails; it moved because this round moved it, and that is written here. */
    r.check(m.groups.length === 5 && empty.length === 0,
      'phone: the `+` menu is split into named groups and every group has items',
      empty.length ? `empty heading(s): ${empty.map((g) => g.head).join(', ')}`
        : m.groups.map((g) => `${g.head} (${g.n})`).join(' · '));
    /* "Insert at the cursor" and "Go to" are the two this round wrote; the
       type row and the tab rows carry their own names already. */
    const bare = m.groups.filter((g) => /insert|go to/i.test(g.head)).flatMap((g) => g.bare);
    r.check(bare.length === 0,
      'phone: every action in the `+` menu is a word, not a bare glyph',
      bare.length ? `unlabelled: ${bare.join(', ')}` : 'all labelled');
    /* v04.28 — "place the 'add tag' above all the buttons". Above ALL of them,
       so it is the FIRST child of the menu, ahead of the first heading. */
    r.check(m.tagFirst && m.tagInput,
      'phone: the tag box is the first thing in the `+` menu, above every heading',
      m.tagFirst ? `.eb-tagrow first, with an input ${m.tagInput}`
        : `first child is ${m.firstWas}`);
    /* v04.29 — "place them closely but organisely instead of spreading all
       over the screen". The failure mode is a fixed column: every action
       stretched to the same width with its label at the left and a lot of
       nothing beside it. So the question is not "is it narrow" but "does the
       width follow the WORDS" — which is false of a stretched grid by
       definition, whatever width the grid happens to use. */
    const fit = m.fit;
    r.check(fit && fit.longest.w > fit.shortest.w && fit.widths >= 4,
      'phone: the `+` menu actions are sized to their words, not stretched to a column',
      fit ? `"${fit.shortest.t}" ${fit.shortest.w}px vs "${fit.longest.t}" ${fit.longest.w}px`
        + ` · ${fit.widths} distinct widths across ${fit.n} actions`
        : 'too few actions to measure');
    /* And the point of packing them: the whole menu fits the screen.
       UPDATED for v04.34. This read `tall < vh * 0.72`, a ratio written when
       the menu had four groups — so adding a fifth failed it at 74%, while
       the menu still fitted the screen whole with 215px to spare. That is the
       pixel-budget trap the v04.29 lesson names: the budget rots on the next
       change, and it was never the question anyway. The question is the one
       in the label — is the WHOLE menu on the screen, and does it scroll —
       so it is asked of the real top and bottom now, which stays true however
       many groups the menu comes to have. */
    r.check(fit && !fit.scrolls && fit.top >= 0 && fit.bottom <= fit.vh,
      'phone: the whole `+` menu fits on the screen without scrolling',
      fit ? `${fit.top}→${fit.bottom} of ${fit.vh}px (${fit.tall}px tall,`
        + ` ${Math.round(fit.tall / fit.vh * 100)}%), scrolls ${fit.scrolls}` : 'not measured');
  }
});

await r.block('6p-21-edit-bar-menu-geometry', async () => {
  /* 6. Geometry — the round's own bug report. A real mouse click on the real
     button, looked at again 250ms later (the v04.12 rule), then asked the
     question the owner asked: is it under the button, or at the bottom of the
     screen? Under 1200px it used to be pinned `bottom:60px`, half a page from
     the finger that opened it. */
  for (const vp of VIEWPORTS) {
    const s = await editAt(vp.width, vp.height);
    const groups = await s.page.evaluate(() =>
      [...document.querySelectorAll('.eb-grp-btn')].map((b) => b.dataset.g));
    const out = [];
    for (const g of groups) {
      const box = await s.page.locator(`.eb-grp-btn[data-g="${g}"]`).boundingBox();
      await s.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await s.page.waitForTimeout(250);
      out.push(await s.page.evaluate((g) => {
        const p = document.getElementById('eb-pop');
        const b = document.querySelector(`.eb-grp-btn[data-g="${g}"]`).getBoundingClientRect();
        if (!p || !p.classList.contains('open')) return { g, open: false };
        const q = p.getBoundingClientRect();
        const its = [...p.querySelectorAll('button')].filter((x) => x.offsetParent)
          .map((x) => Math.round(x.getBoundingClientRect().height));
        return { g, open: true,
          left: Math.round(q.left), right: Math.round(q.right),
          top: Math.round(q.top), bottom: Math.round(q.bottom),
          btnBottom: Math.round(b.bottom), btnTop: Math.round(b.top), btnLeft: Math.round(b.left),
          vw: innerWidth, vh: innerHeight,
          scrolls: p.scrollHeight > p.clientHeight + 1,
          shortest: its.length ? Math.min(...its) : 0, n: its.length };
      }, g));
      await s.page.evaluate(() => { if (ST.ebGroup) togEBGroup(ST.ebGroup); });
      await s.page.waitForTimeout(120);
    }
    await s.close();
    const shut = out.filter((o) => !o.open);
    r.check(shut.length === 0, `${vp.name}: a real click on each edit-bar group leaves its menu open`,
      shut.length ? `closed itself in the same tick: ${shut.map((o) => o.g).join(', ')}`
        : `${out.length} menus, all still painted 250ms later`);
    const live = out.filter((o) => o.open);
    /* Under the button (within a hair of it) or, when there is genuinely more
       room above, directly over it. Never floating somewhere else. */
    const adrift = live.filter((o) => !((o.top >= o.btnBottom - 1 && o.top <= o.btnBottom + 14)
      || (o.bottom <= o.btnTop + 1 && o.bottom >= o.btnTop - 14)));
    r.check(adrift.length === 0, `${vp.name}: every edit-bar menu opens against its own button`,
      adrift.length ? adrift.map((o) => `${o.g}: menu ${o.top}→${o.bottom}, button ${o.btnTop}→${o.btnBottom}`).join(' · ')
        : live.map((o) => `${o.g} at y${o.top} (button ends ${o.btnBottom})`).join(' · '));
    /* v04.28 — on a phone the card runs edge to edge. At min(260px,92vw) it
       was a 260px column on a 390px screen with a strip of note beside it and
       every label squeezed into half of that. A tablet and a laptop keep the
       narrow anchored card, so this is asserted BOTH ways — a rule that only
       ever says "wider is fine" would pass a phone card that never widened. */
    const gutter = live.filter((o) => o.left > 8 || o.right < o.vw - 8);
    if (vp.width < 640) {
      r.check(gutter.length === 0, `${vp.name}: every edit-bar menu runs edge to edge`,
        gutter.length ? gutter.map((o) => `${o.g}: ${o.left}→${o.right} of ${o.vw}`).join(' · ')
          : live.map((o) => `${o.g} ${o.left}→${o.right} of ${o.vw}`).join(' · '));
    } else {
      const stretched = live.filter((o) => o.right - o.left > 300);
      r.check(stretched.length === 0, `${vp.name}: the edit-bar menus stay narrow and anchored`,
        stretched.length ? stretched.map((o) => `${o.g} is ${o.right - o.left}px wide`).join(' · ')
          : live.map((o) => `${o.g} ${o.right - o.left}px at x${o.left}`).join(' · '));
    }
    const off = live.filter((o) => o.left < 0 || o.right > o.vw || o.top < 0 || o.bottom > o.vh);
    r.check(off.length === 0, `${vp.name}: every edit-bar menu is wholly on the screen`,
      off.length ? off.map((o) => `${o.g}: ${o.left}→${o.right} of ${o.vw}, ${o.top}→${o.bottom} of ${o.vh}`).join(' · ')
        : live.map((o) => `${o.g} ${o.left}→${o.right} of ${o.vw}`).join(' · '));
    if (vp.width < 640) {
      const small = live.filter((o) => o.shortest < 44);
      r.check(small.length === 0, `${vp.name}: every row inside an edit-bar menu can be hit`,
        small.length ? small.map((o) => `${o.g}: shortest ${o.shortest}px`).join(' · ')
          : live.map((o) => `${o.g} ${o.n} buttons, shortest ${o.shortest}px`).join(' · '));
    }
  }
});

await r.block('6p-22-edit-bar-menu-colours', async () => {
  /* 7. And the new words have to READ: the Save label on --green (the pair
     that has always been right is .bp's, never --accent as a background —
     v04.20 paid for that), and the group headings inside the menus. */
  for (const preset of ['forest', 'ocean', 'amber', 'indigo', 'rose']) {
    const db = seedDB(); db.theme = { preset, custom: {} };
    const s = await openApp({ viewport: { width: 390, height: 844 }, db });
    await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; window.render(); showPane('p3');
      window.startEdit(); });
    await s.page.waitForTimeout(350);
    await s.page.click('.eb-grp-btn[data-g="insert"]');
    await s.page.waitForTimeout(250);
    const inks = await s.page.evaluate(() => {
      const stackOf = (el) => { const st = [];
        for (let n = el; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor;
          if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') st.push(c);
          if (/^rgb\(/.test(c)) break; } return st; };
      const out = [];
      for (const el of document.querySelectorAll('.et-save, #eb-pop .fl-pop-hd, #eb-pop button,'
        + ' #eb-pop .eb-act-l, #eb-pop .eb-tab-row, .p3-meta-row .dl-flip')) {
        if (!el.offsetParent) continue;
        const words = [...el.childNodes].filter((n) => n.nodeType === 3)
          .map((n) => n.textContent).join('').replace(/[^\p{L}\p{N}]/gu, '');
        if (!words) continue;                /* emoji-only says nothing about colour */
        out.push({ what: el.textContent.trim().slice(0, 24), color: getComputedStyle(el).color, stack: stackOf(el) });
      }
      return out;
    });
    await s.close();
    const scored = inks.map((x) => { const bg = flatten(x.stack);
      return { ...x, c: ratio(over(px(x.color), bg), bg) }; });
    const low = scored.filter((x) => x.c < 4.5);
    r.check(scored.length > 6 && low.length === 0,
      `every new word on the phone's edit bar reads on ${preset}`,
      low.length ? low.map((x) => `${x.c.toFixed(1)}:1 "${x.what}"`).join(' · ')
        : `${scored.length} labels, worst ${Math.min(...scored.map((x) => x.c)).toFixed(1)}:1`);
  }
});
}

/* ── 11. Layout at the three real screen sizes ─────────────────────────── */
await r.block('11-layout-three-sizes', async () => {
for (const vp of VIEWPORTS) {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  const m = await s.page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
    boxes: ['sb', 'p2', 'p3'].map((id) => { const el = document.getElementById(id); if (!el) return [id, null];
      const b = el.getBoundingClientRect(); const st = getComputedStyle(el);
      return [id, { w: Math.round(b.width), h: Math.round(b.height), display: st.display, vis: st.visibility }]; }),
  }));
  const overflow = m.scrollW - m.clientW;
  r.check(overflow <= 1, `${vp.name} ${vp.width}×${vp.height}: page does not scroll sideways`,
    overflow > 1 ? `${overflow}px wider than the viewport` : `${m.scrollW}px in ${m.clientW}px`);
  const collapsed = m.boxes.filter(([, b]) => b && b.display !== 'none' && (b.w === 0 || b.h === 0)).map(([id]) => id);
  r.check(collapsed.length === 0, `${vp.name}: no visible pane has collapsed to nothing`,
    collapsed.length ? `zero-sized while displayed: ${collapsed.join(', ')}`
      : m.boxes.map(([id, b]) => `${id} ${b ? (b.display === 'none' ? 'hidden' : `${b.w}×${b.h}`) : 'absent'}`).join(' · '));
  r.check(s.errors.length === 0, `${vp.name}: boots with no exception`, s.errors.slice(0, 3).join('\n') || 'silent');
  r.check(s.failed.length === 0, `${vp.name}: every request the app makes succeeds`,
    s.failed.length ? `failed: ${[...new Set(s.failed)].join(', ')}` : `${s.blocked.length} Firebase/font requests blocked on purpose`);
  await s.close();
}
});

/* ── 12. Chromium's own verdict on the manifest ────────────────────────── */
await r.block('12-manifest-installable', async () => {
{
  const s = await openApp();
  const cdp = await s.ctx.newCDPSession(s.page);
  const man = await cdp.send('Page.getAppManifest');
  const inst = await cdp.send('Page.getInstallabilityErrors').catch(() => ({ installabilityErrors: [] }));
  r.check((man.errors ?? []).length === 0, 'Chromium parses manifest.json with no errors',
    (man.errors ?? []).map((e) => e.message).join('; ') || 'clean');
  const ie = inst.installabilityErrors ?? [];
  r.check(ie.length === 0, 'Chromium reports the app as installable',
    ie.map((e) => e.errorId).join('; ') || 'installable');
  await s.close();
}
});

/* ── 13. Import consent — no destructive action without a real click ────
   Issue #49: importJSON() used to do DB=d;persist() with NO confirmation at
   all, and importBackup()'s confirm() wired Cancel to the destructive
   branch. These checks drive the REAL dialog with REAL clicks (and real
   Escape / backdrop) and assert on localStorage, not a JS variable — a
   variable can lie about what actually got written, localStorage cannot. */
const REPLACEMENT_DATA = {
  sections: [{ id: 'zsec1', name: 'Replacement section', order: 0, updatedAt: new Date().toISOString() }],
  folders: [{ id: 'zf1', name: 'Replacement folder', parentId: null, order: 1, updatedAt: new Date().toISOString() }],
  articles: [{ id: 'za1', title: 'Replacement note', content: '<p>from file</p>', folderIds: ['zf1'], tags: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }],
  trash: [],
};
const idsOfRaw = (raw) => ({
  s: (raw?.sections || []).map((x) => x.id).sort(),
  f: (raw?.folders || []).map((x) => x.id).sort(),
  a: (raw?.articles || []).map((x) => x.id).sort(),
});
const readDB = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('my-notebook-v1') || 'null'));

await r.block('13-import-a-consent', async () => {
/* 13a — importJSON(), driven by a REAL file through a REAL <input>, leaves
   the notebook untouched right up to a REAL click on "Replace everything"
   in BOTH dialogs; the recovery copy it took is read back in a separate
   step, and restoring it returns every original id. */
{
  const s = await openApp({ db: seedDB() });
  const tmpFile = join(tmpdir(), `siyagah-import-check-${Date.now()}.json`);
  await writeFile(tmpFile, JSON.stringify(REPLACEMENT_DATA));

  const before = idsOfRaw(await readDB(s.page));
  const chooser = s.page.waitForEvent('filechooser');
  await s.page.evaluate(() => window.importJSON());
  (await chooser).setFiles(tmpFile);
  await s.page.waitForSelector('#imp-cancel-1');

  const untouched = idsOfRaw(await readDB(s.page));
  r.check(JSON.stringify(untouched) === JSON.stringify(before),
    'importJSON(): the notebook is unchanged the moment the consent dialog opens',
    JSON.stringify(untouched));

  await s.page.click('#mb .imp-acts button.bd');           // dialog 1 → "Replace everything"
  await s.page.waitForSelector('#imp-cancel-2');
  const dialog2Text = await s.page.evaluate(() => document.getElementById('mb').textContent);
  r.check(/copy of your current notebook has been saved/.test(dialog2Text),
    'the 2nd dialog reports a VERIFIED recovery copy before anything is replaced',
    dialog2Text.replace(/\s+/g, ' ').slice(0, 160));

  const stillUntouched = idsOfRaw(await readDB(s.page));
  r.check(JSON.stringify(stillUntouched) === JSON.stringify(before),
    'the notebook is STILL unchanged after "Replace everything" in dialog 1 — only the 2nd real click may replace it',
    JSON.stringify(stillUntouched));

  await s.page.click('#mb .imp-acts button.bd');           // dialog 2 → "Replace everything" (final)
  await s.page.waitForFunction(() => !document.getElementById('ov').classList.contains('on'));
  const after = idsOfRaw(await readDB(s.page));
  r.check(after.a.join() === 'za1' && after.f.join() === 'zf1',
    'a REAL click on "Replace everything" in BOTH dialogs is what actually replaces the notebook',
    JSON.stringify(after));

  const recKey = await s.page.evaluate(() => localStorage.getItem('siyagah-recovery-latest-key'));
  const recSnap = await s.page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), recKey);
  const recIds = idsOfRaw(recSnap);
  r.check(!!recKey && JSON.stringify(recIds) === JSON.stringify(before),
    'the recovery copy holds every id the notebook had BEFORE the replace, read back in a separate step',
    `key ${recKey}: ${JSON.stringify(recIds)}`);

  await s.page.evaluate(() => window.openModal('settings'));
  const hasRow = await s.page.evaluate(() => !!document.querySelector('#mb button[onclick*="_confirmRestoreRecovery"]'));
  r.check(hasRow, '⚙ Backup & Restore offers "Restore last recovery copy" once one exists', hasRow);
  await s.page.click('#mb button[onclick*="_confirmRestoreRecovery"]');
  await s.page.waitForSelector('#rec-cancel');
  await s.page.click('#mb .imp-acts button.bd');
  await s.page.waitForFunction(() => !document.getElementById('ov').classList.contains('on'));
  const restored = idsOfRaw(await readDB(s.page));
  r.check(JSON.stringify(restored) === JSON.stringify(before),
    'restoring the recovery copy (its own confirmation) returns every original id',
    JSON.stringify(restored));

  await s.close();
}
});

await r.block('13-import-b-escape-and-backdrop', async () => {
/* 13b — Escape and a backdrop click, from EITHER dialog, leave the notebook
   byte-identical: never the destructive branch by accident. */
{
  const s = await openApp({ db: seedDB() });
  const before = await s.page.evaluate(() => localStorage.getItem('my-notebook-v1'));

  await s.page.evaluate((d) => window._showImportConsent(d, 'escape-test.json'), REPLACEMENT_DATA);
  await s.page.waitForSelector('#imp-cancel-1');
  await s.page.keyboard.press('Escape');
  await s.page.waitForFunction(() => !document.getElementById('ov').classList.contains('on'));
  const afterEscape = await s.page.evaluate(() => localStorage.getItem('my-notebook-v1'));
  r.check(afterEscape === before, 'Escape on the 1st import dialog leaves the notebook byte-identical',
    afterEscape === before ? 'unchanged' : 'CHANGED');

  await s.page.evaluate((d) => window._showImportConsent(d, 'backdrop-test.json'), REPLACEMENT_DATA);
  await s.page.waitForSelector('#imp-cancel-1');
  await s.page.click('#ov', { position: { x: 5, y: 5 } });
  await s.page.waitForFunction(() => !document.getElementById('ov').classList.contains('on'));
  const afterBackdrop = await s.page.evaluate(() => localStorage.getItem('my-notebook-v1'));
  r.check(afterBackdrop === before, 'a click on the backdrop leaves the notebook byte-identical',
    afterBackdrop === before ? 'unchanged' : 'CHANGED');

  await s.page.evaluate((d) => window._showImportConsent(d, 'escape2-test.json'), REPLACEMENT_DATA);
  await s.page.click('#mb .imp-acts button.bd');
  await s.page.waitForSelector('#imp-cancel-2');
  await s.page.keyboard.press('Escape');
  await s.page.waitForFunction(() => !document.getElementById('ov').classList.contains('on'));
  const afterEscapeDialog2 = await s.page.evaluate(() => localStorage.getItem('my-notebook-v1'));
  r.check(afterEscapeDialog2 === before, 'Escape from the 2nd ("permanently") dialog still leaves the notebook byte-identical',
    afterEscapeDialog2 === before ? 'unchanged' : 'CHANGED');

  await s.close();
}
});

await r.block('13-import-c-merge', async () => {
/* 13c — Merge adds without removing. */
{
  const s = await openApp({ db: seedDB() });
  const before = idsOfRaw(await readDB(s.page));
  await s.page.evaluate((d) => window._showImportConsent(d, 'merge-test.json'), REPLACEMENT_DATA);
  await s.page.waitForSelector('#imp-cancel-1');
  await s.page.click('#mb .imp-acts button.bp');
  await s.page.waitForFunction(() => !document.getElementById('ov').classList.contains('on'));
  const after = idsOfRaw(await readDB(s.page));
  const keptAll = before.a.every((id) => after.a.includes(id)) && before.f.every((id) => after.f.includes(id)) && before.s.every((id) => after.s.includes(id));
  const addedNew = after.a.includes('za1') && after.f.includes('zf1') && after.s.includes('zsec1');
  r.check(keptAll && addedNew, 'Merge adds the file’s content without removing anything pre-existing',
    `before ${JSON.stringify(before)} → after ${JSON.stringify(after)}`);
  await s.close();
}
});

await r.block('13-import-d-quota-path', async () => {
/* 13d — the quota path: the recovery write fails, and the dialog must say
   so plainly rather than claim a copy that was never actually kept. */
{
  const s = await openApp({ db: seedDB() });
  await s.page.evaluate(() => {
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k.startsWith('siyagah-recovery-v1-')) throw new Error('quota exceeded (stubbed for this check)');
      return orig.call(this, k, v);
    };
  });
  await s.page.evaluate((d) => window._showImportConsent(d, 'quota-test.json'), REPLACEMENT_DATA);
  await s.page.waitForSelector('#imp-cancel-1');
  await s.page.click('#mb .imp-acts button.bd');
  await s.page.waitForSelector('#imp-cancel-2');
  const text = await s.page.evaluate(() => document.getElementById('mb').textContent);
  r.check(/No copy could be kept/.test(text), 'when the recovery write fails, the dialog says so plainly — never "a copy was kept"',
    text.replace(/\s+/g, ' ').slice(0, 160));
  const stillNeedsConfirm = await s.page.evaluate(() => !!document.querySelector('#mb .imp-acts button.bd'));
  r.check(stillNeedsConfirm, 'a failed copy still requires its own real 2nd confirmation before replacing', stillNeedsConfirm);

  await s.page.click('#mb .imp-acts button.bd');
  await s.page.waitForFunction(() => !document.getElementById('ov').classList.contains('on'));
  const after = idsOfRaw(await readDB(s.page));
  r.check(after.a.join() === 'za1', 'the owner can still choose to replace with no safety net, having been told so first',
    JSON.stringify(after));
  const recKey = await s.page.evaluate(() => localStorage.getItem('siyagah-recovery-latest-key'));
  r.check(!recKey, 'no recovery key is ever recorded when the copy did not actually succeed',
    recKey ? `latest key wrongly claims ${recKey}` : 'none recorded');
  await s.close();
}
});

await r.block('13-import-e-three-sizes', async () => {
/* 13e — the three real screen sizes: three actions fit and each clears the
   44px touch target, or the dialog stacks rather than losing one. */
for (const vp of VIEWPORTS) {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  await s.page.evaluate((d) => window._showImportConsent(d, 'size-test.json'), REPLACEMENT_DATA);
  await s.page.waitForSelector('#imp-cancel-1');
  const m = await s.page.evaluate(() => {
    const mb = document.getElementById('mb').getBoundingClientRect();
    const btns = [...document.querySelectorAll('#mb .imp-acts .btn')].map((b) => b.getBoundingClientRect());
    return { mbLeft: mb.left, mbRight: mb.right, vw: window.innerWidth,
      btns: btns.map((b) => ({ h: Math.round(b.height), w: Math.round(b.width) })) };
  });
  const short = m.btns.filter((b) => b.h < 44);
  r.check(m.btns.length === 3 && short.length === 0 && m.mbLeft >= 0 && m.mbRight <= m.vw,
    `${vp.name} ${vp.width}×${vp.height}: all 3 import actions clear 44px and stay on screen`,
    `${m.btns.length} buttons ${m.btns.map((b) => `${b.w}×${b.h}`).join(', ')} · dialog ${Math.round(m.mbLeft)}–${Math.round(m.mbRight)} in ${m.vw}px`);
  await s.close();
}
});

/* ── 14. Storage warning — real numbers, no more nagging modal ──────────
   Issue #58: the ⚠ "can no longer save locally" dialog fired unconditionally
   on a 400ms deferred timer inside _save()'s catch, every single launch
   where the first save of the session failed. Storage.prototype.setItem is
   stubbed to force that catch deterministically — the same technique §13d
   already uses for the recovery-write failure, far more reliable across
   browsers/CI than actually filling a real ~5MB quota — while DB is grown
   in memory the way the owner's own notebook grew, and every check below
   drives the real indicator/modal/remove flow with real clicks, reading
   localStorage back rather than trusting a JS variable. */
const BIG_NOTE_CONTENT = '<p>' + 'x'.repeat(6_000_000) + '</p>';
/* v04.45 — tapping or waiting for an element THIS ROUND introduced must not
   abort the suite when it is absent. Playwright's click()/waitForSelector()
   throw after a 30s default, and one throw here ends all 322 checks with no
   report at all — which is exactly what happened when v04.44's checks were
   run against main's index.html to verify they were meaningful: the run died
   at the first missing badge and reported nothing. These wait briefly and
   return false instead, so the check that follows FAILS and the rest of the
   suite still runs. Never use these for an element that predates the round
   being verified — there, a missing element IS a real error. */
async function tapIfPresent(page, sel, timeout = 4000) {
  try { await page.click(sel, { timeout }); return true; } catch { return false; }
}
async function awaitIfPresent(page, sel, timeout = 4000) {
  try { await page.waitForSelector(sel, { timeout }); return true; } catch { return false; }
}
async function awaitFnOrFalse(page, fn, timeout = 4000) {
  try { await page.waitForFunction(fn, null, { timeout }); return true; } catch { return false; }
}
async function growDBInMemory(page) {
  await page.evaluate((content) => {
    DB.articles.push({ id: 'bignote', title: 'Big note', content,
      folderIds: ['f1'], tags: [], createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), kind: 'general' });
  }, BIG_NOTE_CONTENT);
}
async function forceNotebookWriteFail(page) {
  await page.evaluate(() => {
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === 'my-notebook-v1') { const e = new Error('quota exceeded (stubbed for this check)'); e.name = 'QuotaExceededError'; throw e; }
      return orig.call(this, k, v);
    };
  });
}
/* v04.50 — from this round IndexedDB, not localStorage, is the notebook's
   system of record, so failing ONLY the localStorage write no longer is a
   failed save (§16a proves that deliberately). The §14 checks below are
   about what happens when saving GENUINELY fails, so they now fail BOTH
   stores: localStorage as before, and the IndexedDB write _save() fires.
   `onlyWhile` (a function evaluated in the page) lets §14d fail the write
   only while some condition holds, exactly as its localStorage stub does.
   A no-op on code without _idbPut, so these checks still run unpatched. */
async function forceIDBWriteFail(page, onlyWhileRecovery = false) {
  await page.evaluate((only) => {
    if (typeof window._idbPut !== 'function') return;
    const orig = window._idbPut;
    window._idbPut = function (k, v) {
      if (k === 'notebook' && (!only || localStorage.getItem('siyagah-recovery-latest-key'))) {
        const e = new Error('quota exceeded (stubbed for this check)'); e.name = 'QuotaExceededError';
        return Promise.reject(e);
      }
      return orig.call(this, k, v);
    };
    /* v05.90 · J162 — the notebook write is now _idbPutDB(seq) (one record, or pieces), which no longer calls _idbPut; it is
       failed under the same condition, so these checks still make saving GENUINELY fail. A no-op on code without it. */
    if (typeof window._idbPutDB === 'function') {
      const origDB = window._idbPutDB;
      window._idbPutDB = function (seq) {
        if (!only || localStorage.getItem('siyagah-recovery-latest-key')) {
          const e = new Error('quota exceeded (stubbed for this check)'); e.name = 'QuotaExceededError';
          return Promise.reject(e);
        }
        return origDB.call(this, seq);
      };
    }
  }, onlyWhileRecovery);
}
async function forceEveryNotebookWriteFail(page) {
  await forceNotebookWriteFail(page);
  await forceIDBWriteFail(page);
}
/* Waits for the failure to be RECORDED. From v04.50 the IndexedDB write
   rejects asynchronously, after _save() has already returned. */
const awaitSaveFailure = (page) => awaitFnOrFalse(page, () => { try { return _lsFail === true; } catch { return false; } });

/* 14a — an oversized DB + a genuinely failing write: the failure is
   recorded, and — unlike the old code — no dialog opens on its own. */
await r.block('14a-failed-write-indicator', async () => {
  const s = await openApp({ db: seedDB() });
  await growDBInMemory(s.page);
  await forceEveryNotebookWriteFail(s.page);
  /* Updated in place, v04.50: this asserted `_save() === false`. _save()
     keeps a synchronous boolean for its callers while the IndexedDB write
     completes later, so it now returns true and the failure arrives
     asynchronously through _lsFail — the same flag that drives the ⚠
     indicator. What the check protects (a genuine failure is reported, not
     swallowed) is unchanged; the signal it reads is the one that now
     carries it. */
  await s.page.evaluate(() => window._save());
  const failed = await awaitSaveFailure(s.page);
  r.check(failed, 'a genuinely failing notebook write is recorded as a failure (IndexedDB and localStorage both rejecting)', failed);
  await s.page.waitForTimeout(600);   // the old code's own deferred delay was 400ms
  const modalOpen = await s.page.evaluate(() => document.getElementById('ov').classList.contains('on'));
  r.check(!modalOpen, 'no dialog opens on its own after a failed save — the old auto-popup is gone',
    modalOpen ? 'a modal opened unprompted' : 'stayed closed');
  /* v04.45 — null-SAFE on purpose. On code without this round's badge,
     getComputedStyle(null) THROWS, and a throw here aborts the whole
     suite instead of failing this one check — which is exactly what
     happened when the v04.44 verification was run against main: 322
     checks reported nothing at all. A check must fail, not explode. */
  const dotVisible = await s.page.evaluate(() => { const d = document.getElementById('save-warn-dot');
    return !!d && getComputedStyle(d).display !== 'none'; });
  r.check(dotVisible, 'the quiet ⚠ indicator appears instead', dotVisible ? 'visible' : 'hidden');
  await s.close();
});

/* 14b — tapping the ⚠ indicator opens the full explanation. */
await r.block('14b-tap-opens-explanation', async () => {
  const s = await openApp({ db: seedDB() });
  await growDBInMemory(s.page);
  await forceEveryNotebookWriteFail(s.page);
  await s.page.evaluate(() => window._save());
  await awaitSaveFailure(s.page);
  await tapIfPresent(s.page, '#save-warn-dot');
  await awaitFnOrFalse(s.page, () => document.getElementById('ov').classList.contains('on'));
  const title = await s.page.evaluate(() => document.querySelector('#mb .mt')?.textContent || '');
  r.check(/can no longer save locally/.test(title), 'tapping the ⚠ indicator opens the full explanation', title);
  await s.close();
});

/* 14c — the storage section reports non-zero, REAL byte counts, and the
   notebook figure tracks the live in-memory DB — not whatever stale copy
   is sitting in localStorage, which is exactly the wrong number while
   saving is failing. */
await r.block('14c-real-byte-counts', async () => {
  const s = await openApp({ db: seedDB() });
  await growDBInMemory(s.page);
  await forceEveryNotebookWriteFail(s.page);
  await s.page.evaluate(() => window._save());
  await awaitSaveFailure(s.page);
  await tapIfPresent(s.page, '#save-warn-dot');
  await awaitIfPresent(s.page, '#stor-notebook');
  const m = await s.page.evaluate(() => {
    const br = window._storageBreakdown ? window._storageBreakdown() : null;
    const el = document.getElementById('stor-notebook');
    return { live: br ? br.notebookLive : null, real: JSON.stringify(DB).length, text: el ? el.textContent : null };
  });
  r.check(m.live > 1_000_000, 'the notebook figure is real and non-zero for a notebook grown in memory', m.live);
  const pctOff = Math.abs(m.live - m.real) / m.real * 100;
  r.check(pctOff < 5, 'the notebook figure is within a few percent of JSON.stringify(DB).length',
    `${pctOff.toFixed(2)}% off (shown ${m.live} vs actual ${m.real})`);
  r.check(/\d/.test(m.text), 'the notebook size is actually rendered in the storage section, not just computed', m.text);
  await s.close();
});

/* 14d — a seeded recovery copy: shown with its real date/size, Remove asks
   first (Cancel/Escape/backdrop all leave it in place), a CONFIRMED Remove
   deletes the key — read back, never assumed — and the retried save that
   follows succeeds once the thing that was failing it is gone. */
await r.block('14d-recovery-copy-remove', async () => {
  const s = await openApp({ db: seedDB() });
  const recResult = await s.page.evaluate(() => window._saveRecoveryCopy(DB));
  r.check(!!recResult?.ok, 'setup: a real, verified recovery copy could be created', JSON.stringify(recResult));

  /* Fails the notebook write ONLY while the recovery copy still exists, so
     removing it is what actually lets the retried save through — a direct
     stand-in for "this device reclaimed enough space". */
  await s.page.evaluate(() => {
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === 'my-notebook-v1' && localStorage.getItem('siyagah-recovery-latest-key')) {
        const e = new Error('quota exceeded (stubbed for this check)'); e.name = 'QuotaExceededError'; throw e;
      }
      return orig.call(this, k, v);
    };
  });
  /* v04.50 — the IndexedDB write fails under the same condition; updated
     in place for the same reason as §14a: the failure is now read from
     _lsFail, not from _save()'s synchronous return. */
  await forceIDBWriteFail(s.page, true);
  await s.page.evaluate(() => window._save());
  const failedFirst = await awaitSaveFailure(s.page);
  r.check(failedFirst, 'setup: the notebook write is genuinely failing before the recovery copy is removed', failedFirst);

  await s.page.evaluate(() => window.openModal('settings'));
  const rowsOk = await awaitIfPresent(s.page, '#stor-rows');
  const rowsEl = rowsOk ? await s.page.$('#stor-rows') : null;
  const rowText = rowsEl ? await rowsEl.textContent() : '';
  const recKey = await s.page.evaluate(() => localStorage.getItem('siyagah-recovery-latest-key'));
  const recBytes = await s.page.evaluate((k) => (localStorage.getItem(k) || '').length, recKey);
  /* Formatted in the BROWSER, not in Node — Chromium's locale/ICU data can
     format the same timestamp differently than the Node process running
     this file, so the expected string has to come from the same runtime
     that rendered it. */
  const expectedDate = await s.page.evaluate((ts) => new Date(ts).toLocaleDateString(), recResult.savedAt);
  r.check(/Recovery copy/.test(rowText) && rowText.includes(expectedDate),
    'the storage section shows the recovery copy with its real date', rowText.replace(/\s+/g, ' '));
  r.check(recBytes > 0, 'the recovery copy has a real, non-zero size', recBytes);

  const closeVia = async (how) => {
    await s.page.evaluate(() => window.openModal('settings'));
    await tapIfPresent(s.page, '#mb button[onclick*="_confirmRemoveRecovery"]');
    await awaitIfPresent(s.page, '#rmrec-cancel');
    if (how === 'cancel') await tapIfPresent(s.page, '#rmrec-cancel');
    else if (how === 'escape') await s.page.keyboard.press('Escape');
    else await tapIfPresent(s.page, '#ov');
    await awaitFnOrFalse(s.page, () => !document.getElementById('ov').classList.contains('on'));
    return s.page.evaluate(() => !!localStorage.getItem('siyagah-recovery-latest-key'));
  };
  r.check(await closeVia('cancel'), 'Cancel leaves the recovery copy in place', 'checked');
  r.check(await closeVia('escape'), 'Escape leaves the recovery copy in place', 'checked');
  r.check(await closeVia('backdrop'), 'a click on the backdrop leaves the recovery copy in place', 'checked');

  await s.page.evaluate(() => window.openModal('settings'));
  await tapIfPresent(s.page, '#mb button[onclick*="_confirmRemoveRecovery"]');
  await awaitIfPresent(s.page, '#rmrec-cancel');
  await tapIfPresent(s.page, '#mb .imp-acts button.bd');
  await s.page.waitForTimeout(200);
  const keyGone = await s.page.evaluate((k) => localStorage.getItem(k) === null, recKey);
  const pointerGone = await s.page.evaluate(() => localStorage.getItem('siyagah-recovery-latest-key') === null);
  r.check(keyGone && pointerGone, 'a confirmed Remove actually deletes the recovery copy — read back, never assumed',
    `key present: ${!keyGone}, pointer present: ${!pointerGone}`);

  /* v04.50 — the retried save's IndexedDB write resolves asynchronously. */
  await awaitFnOrFalse(s.page, () => _lsFail === false);
  const lsFailNow = await s.page.evaluate(() => _lsFail);
  r.check(lsFailNow === false, 'the retried save succeeded once the recovery copy was gone — _lsFail cleared', lsFailNow);
  const warnGone = await s.page.evaluate(() => { const d = document.getElementById('save-warn-dot');
    return !d || getComputedStyle(d).display === 'none'; });
  r.check(warnGone, 'the ⚠ indicator clears once saving works again', warnGone);

  await s.close();
});

/* 14e — the three real screen sizes: the storage rows are on screen, the
   Restore/Remove actions clear 44px, and the ⚠ indicator is visible and
   does not collide with the ⚙ button it sits beside. */
for (const vp of VIEWPORTS) {
await r.block(`14e-screen-sizes-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  await s.page.evaluate(() => window._saveRecoveryCopy(DB));
  await s.page.evaluate(() => window.openModal('settings'));
  await awaitIfPresent(s.page, '#stor-rows');
  const m = await s.page.evaluate(() => {
    const mb = document.getElementById('mb').getBoundingClientRect();
    const btns = [...document.querySelectorAll('#mb .imp-acts .btn')].map((b) => b.getBoundingClientRect());
    const rows = document.getElementById('stor-rows').getBoundingClientRect();
    return { mbLeft: mb.left, mbRight: mb.right, vw: window.innerWidth,
      btns: btns.map((b) => ({ h: Math.round(b.height), w: Math.round(b.width) })),
      rowsVisible: rows.width > 0 && rows.height > 0 };
  });
  const short = m.btns.filter((b) => b.h < 44);
  r.check(m.rowsVisible && m.btns.length >= 2 && short.length === 0 && m.mbLeft >= 0 && m.mbRight <= m.vw,
    `${vp.name} ${vp.width}×${vp.height}: storage rows visible, Restore/Remove clear 44px and stay on screen`,
    `rows visible: ${m.rowsVisible} · ${m.btns.length} buttons ${m.btns.map((b) => `${b.w}×${b.h}`).join(', ')} · dialog ${Math.round(m.mbLeft)}–${Math.round(m.mbRight)} in ${m.vw}px`);

  await s.page.evaluate(() => { _lsFail = true; updateSaveUI(); });
  const dot = await s.page.evaluate(() => {
    const d = document.getElementById('save-warn-dot').getBoundingClientRect();
    const settingsBtn = document.getElementById('sb-menu-btn').getBoundingClientRect();
    return { w: Math.round(d.width), h: Math.round(d.height), visible: d.width > 0 && d.height > 0,
      collidesWithSettings: d.right > settingsBtn.left };
  });
  r.check(dot.visible && !dot.collidesWithSettings,
    `${vp.name} ${vp.width}×${vp.height}: the ⚠ indicator is visible and does not collide with the ⚙ button beside it`,
    `${dot.w}×${dot.h}, collides: ${dot.collidesWithSettings}`);
  await s.close();
});
}

/* ── 15. v04.47: sidebar sections default collapsed, no stray search bar on
   boot, counts always show ──────────────────────────────────────────────
   Three independent defects, confirmed by reading the code before the
   round: renderSmartSection()/renderDatabaseSection() tested `!==false`
   against a default of `true`/`undefined`, so Smart Views and MyDatabase
   opened on every fresh boot — unlike every renderSection(), which
   correctly tests `===true` against a default of `{}`. Matching that
   pattern also meant MyDatabase's own toggle handler had to change: it
   read `ST.dbOpen=ST.dbOpen===false`, written for the OLD "open unless
   false" default — under the NEW "closed unless true" default that could
   only ever set dbOpen from undefined to false and never reach true again,
   so the section could never be opened by clicking it. Fixed to
   `ST.dbOpen=ST.dbOpen!==true`, the same flip secOpen's own toggle already
   uses. ST.exp's stray `{f2:true}` force-expanded whatever folder happened
   to own that id. `_updateSearchAccessUI()` was only ever called from
   doSearch()/clearSearch(), never from render(), so #bts-sb's static
   markup (no inline display:none) showed on a fresh boot with no search to
   go back to — render() calls it now, alongside renderP2H()/renderP3H(),
   which already called their own mirrors on every render and so were never
   actually broken on boot. And three of the five `.tr-cnt` sites hid the
   badge at a real 0 where the other two never did. */

await r.block('15a-sections-collapsed-on-boot', async () => {
  const s = await openApp({ db: seedDB() });
  const boot = await s.page.evaluate(() => ({
    sfOpen: ST.sfOpen, dbOpen: ST.dbOpen, secOpen: ST.secOpen['sec-1'],
    expKeys: Object.keys(ST.exp), expTruthy: Object.values(ST.exp).some(Boolean),
    sfRows: document.querySelectorAll('[data-sfid]').length,
    dbRows: document.querySelectorAll('[onclick^="selDbItem("]').length,
    secRows: document.querySelectorAll('.sec[data-sid="sec-1"] .tr-row').length,
  }));
  r.check(boot.sfOpen !== true && boot.dbOpen !== true && boot.secOpen !== true,
    'Smart Views, MyDatabase and a plain section all start closed on a fresh boot',
    JSON.stringify({ sfOpen: boot.sfOpen, dbOpen: boot.dbOpen, secOpen: boot.secOpen }));
  r.check(boot.sfRows === 0 && boot.dbRows === 0 && boot.secRows === 0,
    'nothing under any of the three is actually rendered until its header is clicked',
    JSON.stringify({ sfRows: boot.sfRows, dbRows: boot.dbRows, secRows: boot.secRows }));
  r.check(!boot.expTruthy, 'no folder starts pre-expanded — ST.exp has no truthy key on boot',
    JSON.stringify(boot.expKeys));

  await s.page.click('.sf-hd-sec');
  await s.page.click('.db-hd-sec');
  await s.page.click('.sec[data-sid="sec-1"] > .sec-hd');
  const opened = await s.page.evaluate(() => ({
    sfRows: document.querySelectorAll('[data-sfid]').length,
    dbRows: document.querySelectorAll('[onclick^="selDbItem("]').length,
    secRows: document.querySelectorAll('.sec[data-sid="sec-1"] .tr-row').length,
  }));
  r.check(opened.sfRows > 0 && opened.dbRows > 0 && opened.secRows > 0,
    'clicking each header still opens it, exactly as before this round',
    JSON.stringify(opened));
  await s.close();
});

/* 15b — the "back to search results" bar (the sidebar's own #bts-sb, plus
   its Pane 2 and Pane 3 mirrors) must not show with nothing to go back to,
   must show once a search has been made and cleared, and must actually
   restore that search when tapped. */
await r.block('15b-search-bar-not-stray', async () => {
  const s = await openApp({ db: seedDB() });
  const hiddenOnBoot = await s.page.evaluate(() => ({
    bts: getComputedStyle(document.getElementById('bts-sb')).display,
    p2: (document.getElementById('p2-srch-bar')?.innerHTML || '').includes('restoreLastSearch'),
    p3: (document.getElementById('p3-srch-bar')?.innerHTML || '').includes('restoreLastSearch'),
  }));
  r.check(hiddenOnBoot.bts === 'none' && !hiddenOnBoot.p2 && !hiddenOnBoot.p3,
    'on a fresh boot, with no search made yet, all three "back to search results" surfaces are hidden',
    JSON.stringify(hiddenOnBoot));

  await s.page.evaluate(() => { doSearch('Seeded'); clearSearch(); });
  const afterClear = await s.page.evaluate(() => ({
    bts: getComputedStyle(document.getElementById('bts-sb')).display,
    p2: (document.getElementById('p2-srch-bar')?.innerHTML || '').includes('restoreLastSearch'),
    p3: (document.getElementById('p3-srch-bar')?.innerHTML || '').includes('restoreLastSearch'),
  }));
  r.check(afterClear.bts !== 'none' && afterClear.p2 && afterClear.p3,
    'after a search is made and cleared, all three surfaces correctly show',
    JSON.stringify(afterClear));

  await s.page.click('#bts-sb');
  const restored = await s.page.evaluate(() => ({ search: ST.search, inputVal: document.getElementById('sq')?.value }));
  r.check(restored.search === 'Seeded' && restored.inputVal === 'Seeded',
    'tapping "back to search results" actually restores the search',
    JSON.stringify(restored));
  await s.close();
});

/* 15c — a folder with no notes, a Smart View with no matches, and a
   MyDatabase item with a real zero all show an explicit "0" instead of an
   empty badge. seedDB()'s three folders all have at least one note between
   them and their descendants, so an empty one is added inline here rather
   than changing seedDB() itself, which other checks rely on unmodified. */
await r.block('15c-zero-count-badges', async () => {
  const db = seedDB();
  db.folders.push({ id: 'f3', name: '(003) Empty Folder', parentId: null, order: 3, sectionId: 'sec-1', updatedAt: new Date().toISOString() });
  const s = await openApp({ db });
  const counts = await s.page.evaluate(() => {
    const zeroSf = SF.find((sf) => !sf.hidden && getSmartArts(sf.id).length === 0);
    return { zeroSfId: zeroSf?.id ?? null, folderReal: cntOf('f3'),
      dbContactsReal: DB.articles.filter((a) => !a.trash && a.contactData).length };
  });
  r.check(counts.zeroSfId !== null, 'setup: at least one Smart View has zero matches in the seeded notebook', JSON.stringify(counts));
  r.check(counts.folderReal === 0, 'setup: the new folder really has zero notes', counts.folderReal);
  r.check(counts.dbContactsReal === 0, 'setup: My Contacts really has zero matches in the seeded notebook', counts.dbContactsReal);

  await s.page.click('.sf-hd-sec');
  await s.page.click('.db-hd-sec');
  await s.page.click('.sec[data-sid="sec-1"] > .sec-hd');
  const badges = await s.page.evaluate((zeroSfId) => {
    const folder = document.querySelector('.tr-row[data-fid="f3"] .tr-cnt')?.textContent ?? null;
    const smartView = document.querySelector(`[data-sfid="${zeroSfId}"] .tr-cnt`)?.textContent ?? null;
    const contactsRow = [...document.querySelectorAll('.db-sec .sf-row')].find((row) => row.textContent.includes('My Contacts'));
    const myContacts = contactsRow?.querySelector('.tr-cnt')?.textContent ?? null;
    return { folder, smartView, myContacts };
  }, counts.zeroSfId);
  r.check(badges.folder === '0' && badges.smartView === '0' && badges.myContacts === '0',
    'a zero-count folder, Smart View and MyDatabase item all show an explicit "0"',
    JSON.stringify(badges));
  await s.close();
});

/* 15d — regression guard: an existing NONZERO count still shows its real
   number, unchanged — "always show the badge" must not turn into "always
   show it wrong". */
await r.block('15d-nonzero-count-unchanged', async () => {
  const s = await openApp({ db: seedDB() });
  await s.page.click('.sf-hd-sec');
  const real = await s.page.evaluate(() => getSmartArts('sf-new').length);
  const shown = await s.page.evaluate(() => document.querySelector('[data-sfid="sf-new"] .tr-cnt')?.textContent ?? null);
  r.check(real > 0 && shown === String(real),
    '"New Articles" still shows its real, nonzero count',
    `real ${real}, shown ${shown}`);
  await s.close();
});

/* ── 16. v04.50: the local copy moves to IndexedDB, the storage panel stops
   reassuring while saving fails ─────────────────────────────────────────
   Issue #69: the owner's real notebook (~5.00 MB) had crossed localStorage's
   ~5 MB-per-origin cap, and _refreshStorageQuota() was printing the
   ORIGIN-wide navigator.storage.estimate() (~10 GB) on the same screen as a
   warning that saving had failed — "about 2.56 MB of about 10242.56 MB
   used" read as "you have ten gigabytes spare". IndexedDB is now the system
   of record for the local copy; localStorage stays as a best-effort fast
   path and the migration source, deliberately not cleaned up this round.
   These checks drive the real app exactly like §13/§14 already do: read
   the store back (IndexedDB via _idbGet(), localStorage via readDB()),
   never trust a JS variable. */
const readIDB = (page) => page.evaluate(() => window._idbGet('notebook'));

await r.block('16a-oversized-notebook-now-saves', async () => {
  /* Setup: a normal boot with a small seeded notebook migrates cleanly —
     this is the precondition every check below this one assumes. */
  const s = await openApp({ db: seedDB() });
  const idbReadyAfterBoot = await s.page.evaluate(() => _idbReady);
  r.check(idbReadyAfterBoot === true,
    'setup: a normal boot migrates the seeded notebook into IndexedDB and IndexedDB becomes authoritative',
    idbReadyAfterBoot);

  await growDBInMemory(s.page);
  await forceNotebookWriteFail(s.page);
  const ok = await s.page.evaluate(() => window._save());
  r.check(ok === true,
    '_save() now succeeds via IndexedDB even though the localStorage write genuinely fails (this returned false before this round)',
    ok);

  await s.page.waitForTimeout(500);   // the IndexedDB write _save() fires is async
  const idb = await readIDB(s.page);
  const hasBigNote = !!idb && (idb.articles || []).some((a) => a.id === 'bignote');
  r.check(hasBigNote, 'the oversized note actually landed in IndexedDB, read back from the store — not assumed from a JS variable',
    JSON.stringify({ found: hasBigNote, articleCount: idb?.articles?.length }));

  const lsFailNow = await s.page.evaluate(() => _lsFail);
  r.check(lsFailNow === false,
    'no ⚠ failure is recorded — the localStorage write failing no longer matters once IndexedDB is authoritative',
    lsFailNow);
  await s.close();
});

await r.block('16b-reload-returns-same-notebook', async () => {
  const s = await openApp({ db: seedDB() });
  await growDBInMemory(s.page);
  await forceNotebookWriteFail(s.page);   // localStorage keeps rejecting the write for the rest of this session
  await s.page.evaluate(() => window._save());
  await s.page.waitForTimeout(500);

  /* localStorage never received the oversized note (its write kept
     throwing) — so if it reappears after a reload, it can only have come
     from IndexedDB. This is the strongest possible proof of "read from the
     store", not a variable: two independent stores are checked, and they
     must disagree. */
  const lsBeforeReload = await readDB(s.page);
  const lsHasBigNote = !!lsBeforeReload && (lsBeforeReload.articles || []).some((a) => a.id === 'bignote');
  r.check(!lsHasBigNote, 'setup: localStorage genuinely never got the oversized note — its write kept failing', lsHasBigNote);

  await s.page.reload({ waitUntil: 'domcontentloaded' });
  await s.page.waitForFunction(() => window.__appBooted === true);
  await s.page.waitForTimeout(300);

  const domAfterReload = await s.page.evaluate(() => (DB.articles || []).some((a) => a.id === 'bignote'));
  r.check(domAfterReload, 'after a reload the note is back — note for note — sourced from IndexedDB, the store it actually reached',
    domAfterReload);
  const idbAfterReload = await readIDB(s.page);
  const idbHasBigNote = !!idbAfterReload && (idbAfterReload.articles || []).some((a) => a.id === 'bignote');
  r.check(idbHasBigNote, 'confirmed independently by reading IndexedDB directly, not the in-memory DB variable', idbHasBigNote);
  await s.close();
});

await r.block('16c-migration-runs-once', async () => {
  const db = seedDB();
  const s = await openApp({ db });

  const lsAfterFirst = await readDB(s.page);
  const idbAfterFirst = await readIDB(s.page);
  const lsIds = idsOfRaw(lsAfterFirst), idbIds = idsOfRaw(idbAfterFirst);
  r.check(JSON.stringify(lsIds) === JSON.stringify(idbIds),
    'after the first boot, localStorage and IndexedDB hold the same notebook, identical by id',
    JSON.stringify({ lsIds, idbIds }));

  /* Mutate localStorage directly to a DIFFERENT notebook a re-migration
     would wrongly pick up — a decoy article/folder that shares no ids with
     the real notebook. If the second boot re-migrates from localStorage,
     the decoy ends up in both DB and IndexedDB; if it correctly treats
     IndexedDB as already authoritative, the decoy never appears anywhere. */
  await s.page.evaluate(() => {
    const decoy = {
      sections: [{ id: 'decoy-sec', name: 'Decoy Section', order: 0, updatedAt: new Date().toISOString() }],
      folders: [{ id: 'decoy-f', name: 'Decoy', parentId: null, order: 0, sectionId: 'decoy-sec', updatedAt: new Date().toISOString() }],
      articles: [{ id: 'decoy-a', title: 'Decoy', content: '<p>decoy</p>', folderIds: ['decoy-f'], tags: [],
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), kind: 'general' }],
      trash: [],
    };
    localStorage.setItem('my-notebook-v1', JSON.stringify(decoy));
  });

  await s.page.reload({ waitUntil: 'domcontentloaded' });
  await s.page.waitForFunction(() => window.__appBooted === true);
  await s.page.waitForTimeout(300);

  const domAfterSecond = await s.page.evaluate(() => (DB.articles || []).map((a) => a.id));
  const idbAfterSecond = await readIDB(s.page);
  const idbIdsAfterSecond = idsOfRaw(idbAfterSecond);
  r.check(!domAfterSecond.includes('decoy-a'),
    'the second boot never absorbed the decoy — it read IndexedDB, not the mutated localStorage',
    JSON.stringify(domAfterSecond));
  r.check(JSON.stringify(idbIdsAfterSecond) === JSON.stringify(idbIds),
    'IndexedDB itself is unchanged by the second boot — the migration genuinely ran only once',
    JSON.stringify({ before: idbIds, after: idbIdsAfterSecond }));
  await s.close();
});

await r.block('16d-fallback-no-indexeddb', async () => {
  const s = await openApp({ db: seedDB(), disableIndexedDB: true });
  const idbReady = await s.page.evaluate(() => _idbReady);
  r.check(idbReady === false, 'with IndexedDB unavailable, the app does not claim it as ready', idbReady);

  const bootFolderIds = await s.page.evaluate(() => (DB.folders || []).map((f) => f.id));
  r.check(bootFolderIds.includes('f1') && bootFolderIds.includes('f2'),
    'the app still boots normally from localStorage when IndexedDB is unavailable — exactly as it always has',
    JSON.stringify(bootFolderIds));

  await growDBInMemory(s.page);
  await forceNotebookWriteFail(s.page);
  const ok = await s.page.evaluate(() => window._save());
  r.check(ok === false,
    'without IndexedDB to fall back to, a genuinely failing localStorage write still fails exactly as before this round',
    ok);
  await s.page.waitForTimeout(600);
  const dotVisible = await s.page.evaluate(() => {
    const d = document.getElementById('save-warn-dot');
    return !!d && getComputedStyle(d).display !== 'none';
  });
  r.check(dotVisible, 'and the ⚠ indicator still lights honestly, with no IndexedDB to hide the failure behind', dotVisible);
  await s.close();
});

/* 16e — a genuine IndexedDB write failure (not a localStorage one) must
   still light the ⚠ indicator, and it must clear once a write actually
   succeeds again — the same contract localStorage failures always had,
   now honoured by the store that is actually authoritative. _idbPut is a
   plain global function in this non-module script, so overwriting
   window._idbPut redirects _save()'s own unqualified call to it — the
   same technique this file already relies on for Storage.prototype.setItem. */
await r.block('16e-idb-write-failure-then-recovery-clears-badge', async () => {
  const s = await openApp({ db: seedDB() });
  const idbReady = await s.page.evaluate(() => _idbReady);
  r.check(idbReady === true, 'setup: IndexedDB is this session’s system of record on a normal boot', idbReady);

  await growDBInMemory(s.page);
  /* v05.90 · J162 — the notebook write is now _idbPutDB (one record or pieces), so it is the one failed here; _idbPut too, as before */
  await s.page.evaluate(() => { window.__origPutDB = window._idbPutDB; window._idbPut = () => Promise.reject(new Error('stubbed IndexedDB write failure')); if (window.__origPutDB) window._idbPutDB = () => Promise.reject(new Error('stubbed IndexedDB write failure')); });
  const ok1 = await s.page.evaluate(() => window._save());
  r.check(ok1 === true, '_save() still returns true synchronously — the IndexedDB failure surfaces only later, asynchronously', ok1);

  await s.page.waitForTimeout(500);
  const failedNow = await s.page.evaluate(() => _lsFail);
  r.check(failedNow === true, 'the async IndexedDB failure flips _lsFail once it actually rejects', failedNow);
  const dotVisible1 = await s.page.evaluate(() => {
    const d = document.getElementById('save-warn-dot');
    return !!d && getComputedStyle(d).display !== 'none';
  });
  r.check(dotVisible1, 'and the ⚠ indicator is actually visible while the IndexedDB write is failing', dotVisible1);

  await s.page.evaluate(() => { window._idbPut = () => Promise.resolve(true); if (window.__origPutDB) window._idbPutDB = () => Promise.resolve(true); });
  await s.page.evaluate(() => window._save());
  await s.page.waitForTimeout(500);
  const clearedNow = await s.page.evaluate(() => _lsFail);
  r.check(clearedNow === false, 'the ⚠ state clears once the IndexedDB write succeeds again', clearedNow);
  const dotVisible2 = await s.page.evaluate(() => {
    const d = document.getElementById('save-warn-dot');
    return !!d && getComputedStyle(d).display !== 'none';
  });
  r.check(!dotVisible2, 'and the ⚠ indicator is actually hidden again, not just flagged internally', dotVisible2);
  await s.close();
});

/* 16f — the panel names the store actually in use, on both paths, and the
   fallback path compares against the real ~5 MB cap rather than the
   origin-wide ~10 GB estimate that has nothing to do with it. */
await r.block('16f-panel-names-real-store', async () => {
  const s1 = await openApp({ db: seedDB() });
  await s1.page.evaluate(() => window.openModal('settings'));
  await awaitIfPresent(s1.page, '#stor-store');
  const store1 = await s1.page.evaluate(() => document.getElementById('stor-store')?.textContent || '');
  r.check(/IndexedDB/.test(store1), 'while IndexedDB is in use, the panel says so, not "browser storage"', store1);
  await s1.page.waitForTimeout(500);   // navigator.storage.estimate() resolves async
  const quota1 = await s1.page.evaluate(() => document.getElementById('stor-quota')?.textContent || '');
  r.check(/IndexedDB/.test(quota1), 'the budget line names IndexedDB as the store it is actually measuring', quota1);
  await s1.close();

  const s2 = await openApp({ db: seedDB(), disableIndexedDB: true });
  await s2.page.evaluate(() => window.openModal('settings'));
  await awaitIfPresent(s2.page, '#stor-store');
  const store2 = await s2.page.evaluate(() => document.getElementById('stor-store')?.textContent || '');
  r.check(/localStorage/.test(store2), 'while on the localStorage-only fallback path, the panel says so honestly', store2);
  const quota2 = await s2.page.evaluate(() => document.getElementById('stor-quota')?.textContent || '');
  r.check(/localStorage/.test(quota2) && quota2.includes('5.00 MB') && !/GB/.test(quota2),
    'the fallback budget line compares against the real ~5 MB cap, never the ~10 GB origin estimate',
    quota2);
  await s2.close();
});

/* 16g — a reclaimable amount that cannot close the gap is reported as
   insufficient, never dressed up as the fix. Only meaningful on the
   localStorage-only fallback path — while IndexedDB is authoritative there
   is essentially never a shortfall to report. */
await r.block('16g-reclaim-not-enough', async () => {
  const s = await openApp({ db: seedDB(), disableIndexedDB: true });
  await growDBInMemory(s.page);   // pushes the live notebook well past the ~5 MB cap
  await s.page.evaluate(() => {
    DB.trash.push({ id: 'trashed-1', title: 'Old note', content: '<p>' + 'y'.repeat(2000) + '</p>', deletedAt: new Date().toISOString() });
  });
  await s.page.evaluate(() => window.openModal('settings'));
  await awaitIfPresent(s.page, '#stor-rows');
  const advice = (await s.page.evaluate(() => document.getElementById('mb')?.textContent || '')).replace(/\s+/g, ' ');
  r.check(/will not be enough to close the gap/i.test(advice),
    'a trivial reclaimable amount (a few KB of Trash against a multi-MB shortfall) is reported as NOT enough, never as the fix',
    advice);
  r.check(/Trash/i.test(advice),
    'the biggest reclaimable thing is still named alongside that honesty',
    advice);
  await s.close();
});

/* 16h — boot became async this round: loadDB() awaits IndexedDB, and until
   it resolves DB is still the EMPTY placeholder it is declared as. The
   pagehide/visibilitychange listeners call _save(), and they are registered
   synchronously — so switching away from the app during a slow start would
   write that empty notebook over the real one in localStorage (I1). Here
   IndexedDB's open is held back 1.5s (a slow phone, a 5 MB notebook) and a
   pagehide fires inside that window; localStorage is read back at that
   exact moment, from the init script, before boot can legitimately rewrite
   it. */
await r.block('16h-no-save-before-the-notebook-loads', async () => {
  const s = await openApp({ db: seedDB(), initScript: () => {
    const f = window.IDBFactory && IDBFactory.prototype;
    if (f) {
      const orig = f.open;
      f.open = function (...a) {
        const real = orig.apply(this, a);
        const fake = {};
        real.onupgradeneeded = (e) => { fake.result = real.result; if (fake.onupgradeneeded) fake.onupgradeneeded(e); };
        real.onsuccess = (e) => setTimeout(() => { fake.result = real.result; if (fake.onsuccess) fake.onsuccess(e); }, 1500);
        real.onerror = (e) => { if (fake.onerror) fake.onerror(e); };
        return fake;
      };
    }
    document.addEventListener('DOMContentLoaded', () => setTimeout(() => {
      window.__bootedAtPagehide = window.__appBooted === true;
      window.dispatchEvent(new Event('pagehide'));
      window.__lsAfterEarlyPagehide = localStorage.getItem('my-notebook-v1');
    }, 300));
  } });
  const m = await s.page.evaluate(() => {
    let d = null; try { d = JSON.parse(window.__lsAfterEarlyPagehide); } catch {}
    return { bootedAtPagehide: window.__bootedAtPagehide,
      articles: d?.articles?.length ?? null, folders: d?.folders?.length ?? null };
  });
  r.check(m.bootedAtPagehide === false, 'setup: the pagehide really fired before boot had finished', JSON.stringify(m));
  r.check(m.articles === 3 && m.folders === 3,
    'a pagehide during a slow start leaves the saved notebook intact — the empty pre-load placeholder is never written over it',
    JSON.stringify(m));
  await s.close();
});

/* 16j — the words "Multi" and "Single" read, whenever they are shown.
   They were painted in the SWATCHES (--gold, --green): ~3:1 on the shipped
   paper and 1.4:1 on a pale accent. The §6j sweep never caught it on main
   because the toolbar happened to have folded the words away at the moment
   it looked; on this branch the fold landed later and the sweep failed 2
   runs in 4. So this check does not wait for a fold to decide: it forces the
   words into view and measures them, in both modes, at every setting §6j
   uses. */
await r.block('16j-pop-words-contrast', async () => {
  const SETTINGS = [null, { bg: '#16202A' }, { bg: '#8A8F8C' }, { accent: '#F2D06B' }, { bg: '#16202A', accent: '#F2D06B' }];
  const worst = [];
  for (const custom of SETTINGS) {
    const db = seedDB(); if (custom) db.theme = { preset: 'forest', custom };
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
    for (const mode of ['read', 'edit']) {
      await s.page.evaluate((m) => { if (m === 'read') selArt('a1'); else startEdit(); }, mode);
      await s.page.waitForTimeout(300);
      const got = await s.page.evaluate(() => {
        const el = document.getElementById('p3h'); el.classList.remove('p3h-nolbl', 'p3h-tight', 'p3h-tighter', 'p3h-tightest');
        const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
        const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
        return [...el.querySelectorAll('.pop-lbl')].filter((l) => l.offsetParent !== null).map((l) => {
          let bg = null; for (let n = l; n && !bg; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length === 3 || (c.length === 4 && c[3] === 1)) bg = c.slice(0, 3); }
          bg = bg || [255, 255, 255];
          const a = lum(rgb(getComputedStyle(l).color)), b = lum(bg);
          return { t: l.textContent, c: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
        });
      });
      for (const g of got) worst.push({ ...g, mode, set: JSON.stringify(custom) });
    }
    await s.close();
  }
  worst.sort((a, b) => a.c - b.c);
  r.check(worst.length >= 20 && worst[0].c >= 4.5,
    'the words "Multi" and "Single" clear 4.5:1 in read and edit mode at every colour setting',
    `${worst.length} measured, worst ${worst[0] ? worst[0].c.toFixed(2) + ':1 ' + worst[0].t + ' (' + worst[0].mode + ', ' + worst[0].set + ')' : 'none'}`);
});

/* 16i — boot is async now, so the window's load event can fire before the
   line that used to wait for it; a listener added after load never fires,
   the service worker never registers, and new versions stop reaching the
   device (I3). No check had ever asked whether it registers at all. */
await r.block('16i-service-worker-registers', async () => {
  const s = await openApp({ db: seedDB() });
  const registered = await awaitFnOrFalse(s.page, () => {
    if (!navigator.serviceWorker) return false;
    navigator.serviceWorker.getRegistration().then((reg) => { window.__swReg = !!reg; });
    return window.__swReg === true;
  }, 8000);
  r.check(registered, 'the service worker registers after boot, so a new version can reach the device', registered);
  await s.close();
});

/* ── 17. v04.52: a spreadsheet inside a note ──────────────────────────
   Every check reaches the sheet the way the owner does: the real `+`/Insert
   button, then the real ▦ Spreadsheet button (the v04.45 lesson — a check
   that calls insertSheet() directly proves nothing about reachability).
   Content is read back from a.content after a real flush, never from the
   live DOM, because the live grid and the stored shape are deliberately
   different things. */
async function sgInsertViaMenu(page, scope = '#p3h') {
  const btn = await page.$$(scope === '#p3h' ? '#p3h button' : `${scope} .eb-grp-btn[data-g="insert"]`);
  let opened = false;
  for (const b of btn) {
    const t = await b.evaluate((e) => (e.title || '') + '|' + (e.dataset.g || ''));
    if ((/^Insert/.test(t) || /\|insert$/.test(t)) && await b.isVisible()) {
      await b.click().catch(() => {}); opened = true; break;
    }
  }
  if (!opened) return false;
  await page.waitForTimeout(250);
  const sheetBtn = await page.$('button[title^="Insert a spreadsheet"]:visible');
  if (!sheetBtn) return false;
  await sheetBtn.click().catch(() => {});
  await page.waitForTimeout(300);
  return true;
}
const sgCell = (root, r, c) => `${root} .sgx td[data-r="${r}"][data-c="${c}"]`;
async function sgEditA1(page) {
  await page.evaluate(() => { selArt('a1'); startEdit(); });
  await page.waitForTimeout(400);
  await page.evaluate(() => { const ed = document.getElementById('ed'); ed.focus();
    const r = document.createRange(); r.selectNodeContents(ed.querySelector('p') || ed); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
}
const sgStored = (page, aid = 'a1') => page.evaluate((id) => DB.articles.find((a) => a.id === id).content, aid);

for (const vp of VIEWPORTS) {
await r.block(`17a-sheet-reachable-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  await sgEditA1(s.page);
  const ok = await sgInsertViaMenu(s.page);
  const m = await s.page.evaluate(() => {
    const el = document.querySelector('#ed .sgx .sg-ui'); if (!el) return null;
    const r = el.getBoundingClientRect(), host = document.getElementById('ed').getBoundingClientRect();
    const pop = document.getElementById('eb-pop');
    return { w: Math.round(r.width), hostW: Math.round(host.width), right: Math.round(r.right), vw: innerWidth,
      popOpen: !!pop && pop.classList.contains('open') };
  });
  r.check(ok && !!m, `${vp.name}: ＋ Insert → ▦ Spreadsheet puts a live sheet in the note`, JSON.stringify(m));
  r.check(!!m && m.w >= m.hostW * 0.8 && m.right <= m.vw + 1 && !m.popOpen,
    `${vp.name}: the sheet spans the note (not squeezed), stays on screen, and the menu that inserted it closes`,
    JSON.stringify(m));
  r.check(s.errors.length === 0, `${vp.name}: no page errors while inserting a sheet`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

await r.block('17b-sheet-formulas-save-and-reload', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  await sgEditA1(s.page);
  await sgInsertViaMenu(s.page);
  await s.page.click(sgCell('#ed', 0, 0)); await s.page.keyboard.type('5'); await s.page.keyboard.press('Enter');
  await s.page.keyboard.type('7'); await s.page.keyboard.press('Enter');
  await s.page.keyboard.type('=SUM(A1:A2)*2'); await s.page.keyboard.press('Enter');
  const shown = await s.page.textContent(sgCell('#ed', 2, 0));
  r.check(shown === '24', 'a typed formula computes live in the grid (=SUM(A1:A2)*2 → 24)', shown);
  await s.page.evaluate(() => { _flushEd(); persist(); });
  const c = await sgStored(s.page);
  r.check(/class="sgx"/.test(c) && /data-sg=/.test(c) && /sg-static/.test(c) && !/sg-ui|sg-tb|sg-ced|sg-gw/.test(c),
    'the note stores the sheet as data + a snapshot table, with none of the live grid in it',
    c.slice(0, 160));
  r.check(/>24</.test(c), 'the stored snapshot carries the computed value, so search and older copies see 24', /24/.test(c));
  await s.page.waitForTimeout(500);
  await s.page.reload({ waitUntil: 'domcontentloaded' });
  await s.page.waitForFunction(() => window.__appBooted === true);
  await s.page.evaluate(() => selArt('a1'));
  await s.page.waitForTimeout(500);
  const rd = await s.page.evaluate(() => { const g = document.querySelector('#p3c .sgx .sg-ui');
    return { read: !!g && g.classList.contains('sg-read'), a3: document.querySelector('#p3c .sgx td[data-r="2"][data-c="0"]')?.textContent,
      tb: !!document.querySelector('#p3c .sgx .sg-tb') }; });
  r.check(rd.read && rd.a3 === '24' && !rd.tb, 'after a reload the read view shows the sheet, recomputed, read-only (no edit toolbar)', JSON.stringify(rd));
  await s.page.evaluate(() => startEdit()); await s.page.waitForTimeout(400);
  const ed = await s.page.evaluate(() => !!document.querySelector('#ed .sgx .sg-ui.sg-edit'));
  r.check(ed, 'editing the note again brings the sheet back editable', ed);
  await s.close();
});

await r.block('17c-sheet-keys-stay-in-the-sheet', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  await sgEditA1(s.page);
  await sgInsertViaMenu(s.page);
  const before = await s.page.evaluate(() => { const ed = document.getElementById('ed'); const c = ed.cloneNode(true); c.querySelectorAll('.sgx').forEach((n) => n.remove()); return c.innerHTML; });
  await s.page.click(sgCell('#ed', 0, 0));
  for (const k of ['1', 'Enter', '2', 'Enter', 'Enter', 'Tab', 'x', 'Enter', 'Backspace']) await s.page.keyboard.press(k);
  await s.page.keyboard.press('Control+z');
  const after = await s.page.evaluate(() => { const ed = document.getElementById('ed'); const c = ed.cloneNode(true); c.querySelectorAll('.sgx').forEach((n) => n.remove()); return c.innerHTML; });
  r.check(before === after, 'Enter, Tab, Backspace and Ctrl+Z typed in the grid never change the note text around it',
    before === after ? 'note text unchanged' : `changed: ${before.length} → ${after.length} chars`);
  const a1 = await s.page.textContent(sgCell('#ed', 0, 0));
  r.check(a1 === '1', 'the keystrokes landed in the sheet instead', a1);
  await s.close();
});

await r.block('17d-sheet-opening-does-not-change-the-note', async () => {
  /* I2: a sheet using RAND()/TODAY() must not make an untouched note look
     edited — a newer updatedAt would win a merge against a real edit made on
     another device. The stored snapshot is only rebuilt when the sheet
     itself is edited. */
  const db = seedDB();
  const data = { v: 1, rows: 3, cols: 2, cells: { '0,0': { raw: '=RAND()' }, '0,1': { raw: '=TODAY()', fmt: 'date' } }, colW: {} };
  const esc = (x) => x.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  db.articles[0].content = '<p>Before</p><div class="sgx" contenteditable="false" data-sg="' + esc(JSON.stringify(data)) + '"><table class="sg-static"><tbody><tr><td>0.5</td><td>01/01/2026</td></tr></tbody></table></div><p>After</p>';
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
  const c0 = await sgStored(s.page); const u0 = await s.page.evaluate(() => DB.articles.find((a) => a.id === 'a1').updatedAt);
  await s.page.evaluate(() => selArt('a1')); await s.page.waitForTimeout(300);
  await s.page.evaluate(() => startEdit()); await s.page.waitForTimeout(400);
  const live = await s.page.evaluate(() => !!document.querySelector('#ed .sgx .sg-ui'));
  await s.page.evaluate(() => { _flushEd(); });
  const c1 = await sgStored(s.page); const u1 = await s.page.evaluate(() => DB.articles.find((a) => a.id === 'a1').updatedAt);
  r.check(live && c1 === c0 && u1 === u0, 'opening and editing around a RAND()/TODAY() sheet leaves the stored note byte-for-byte unchanged',
    `live ${live} · content same ${c1 === c0} · updatedAt same ${u1 === u0}`);
  await s.close();
});

await r.block('17e-sheet-in-a-multi-popup', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  await s.page.evaluate(() => popOutNote('a1')); await s.page.waitForTimeout(400);
  await s.page.evaluate(() => { const ed = document.getElementById('fw-ed-a1'); ed.focus();
    const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  const ok = await sgInsertViaMenu(s.page, '#fw-a1');
  const mounted = await s.page.evaluate(() => !!document.querySelector('#fw-ed-a1 .sgx .sg-ui.sg-edit'));
  r.check(ok && mounted, 'the Multi pop-up’s own + group inserts a live sheet into its note', `${ok} ${mounted}`);
  if (mounted) {
    await s.page.click(sgCell('#fw-ed-a1', 0, 0)); await s.page.keyboard.type('=2+3'); await s.page.keyboard.press('Enter');
    await s.page.evaluate(() => _fwFlush('a1'));
    const c = await sgStored(s.page);
    r.check(/sg-static/.test(c) && />5</.test(c) && !/sg-ui/.test(c), 'saving from the pop-up stores the same clean shape, value included', c.slice(0, 120));
  }
  await s.close();
});

await r.block('17f-sheet-paste-and-phone-keys', async () => {
  const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
  await sgEditA1(s.page);
  await sgInsertViaMenu(s.page);
  await s.page.click(sgCell('#ed', 0, 0));
  await s.page.evaluate(() => { const gw = document.querySelector('#ed .sgx .sg-gw');
    const dt = new DataTransfer(); dt.setData('text/plain', 'Item\tCost\nTea\t4.5\nBread\t3\nTotal\t=SUM(B2:B3)');
    gw.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); });
  await s.page.waitForTimeout(200);
  const b4 = await s.page.textContent(sgCell('#ed', 3, 1));
  r.check(b4 === '7.5', 'rows pasted from another spreadsheet land in the grid, formulas working (=SUM → 7.5)', b4);
  await s.page.click(sgCell('#ed', 5, 0)); await s.page.keyboard.type('=');
  const phone = await s.page.evaluate(() => { const k = document.querySelector('#ed .sgx .sg-keys'); const fx = document.querySelector('#ed .sgx .sg-fx');
    return { keys: !!k && !k.hidden && k.getBoundingClientRect().height > 30, bar: document.activeElement === fx, n: k ? k.querySelectorAll('button').length : 0 }; });
  r.check(phone.keys && phone.bar && phone.n >= 12, 'on a phone a formula is typed in the bar above the grid, with the = ( ) : + − × ÷ SUM key row showing', JSON.stringify(phone));
  await s.close();
});

await r.block('17g-sheet-engine-matches-excel', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const got = await s.page.evaluate(() => {
    const st = { rows: 10, cols: 4, cells: { '0,0': { raw: 'Rent' }, '0,1': { raw: '2200' }, '1,0': { raw: 'Food' }, '1,1': { raw: '650' }, '2,0': { raw: 'Petrol' }, '2,1': { raw: '220' } } };
    const F = (f) => { const v = SGE.evalFormula(st, f); return v && v.err ? v.err : v; };
    return {
      '-2^2': F('-2^2'), '2^3^2': F('2^3^2'), 'ROUND(2.675,2)': F('ROUND(2.675,2)'), 'ROUND(-2.5,0)': F('ROUND(-2.5,0)'), 'MOD(-3,2)': F('MOD(-3,2)'),
      'VLOOKUP': F('VLOOKUP("Petrol",A1:B3,2,FALSE)'), 'XLOOKUP': F('XLOOKUP("Food",A1:A3,B1:B3)'), 'SUMIF': F('SUMIF(B1:B3,">500")'),
      'COUNTIF wildcard': F('COUNTIF(A1:A3,"F*")'), 'PMT': F('ROUND(PMT(0.05/12,360,300000),2)'), 'TEXT': F('TEXT(1234.5,"$#,##0.00")'),
      'EOMONTH': F('TEXT(EOMONTH(DATE(2026,2,10),0),"yyyy-mm-dd")'), 'IFERROR': F('IFERROR(1/0,"x")'), '1/0': F('1/0'), 'unknown': F('FOO(1)'),
      'STDEV': F('ROUND(STDEV(2,4,4,4,5,5,7,9),4)'), 'fnCount': Object.keys(SGE.FN).length,
    };
  });
  const want = { '-2^2': 4, '2^3^2': 64, 'ROUND(2.675,2)': 2.68, 'ROUND(-2.5,0)': -3, 'MOD(-3,2)': 1, 'VLOOKUP': 220, 'XLOOKUP': 650, 'SUMIF': 2850,
    'COUNTIF wildcard': 1, 'PMT': -1610.46, 'TEXT': '$1,234.50', 'EOMONTH': '2026-02-28', 'IFERROR': 'x', '1/0': '#DIV/0!', 'unknown': '#NAME?', 'STDEV': 2.1381 };
  const bad = Object.keys(want).filter((k) => got[k] !== want[k]);
  r.check(bad.length === 0, `the formula engine gives Excel's answers on ${Object.keys(want).length} known cases`,
    bad.length ? bad.map((k) => `${k}: got ${got[k]} want ${want[k]}`).join(' · ') : 'all match');
  r.check(got.fnCount >= 110, 'the function library carries 110+ functions', got.fnCount);
  await s.close();
});

/* ── 18. v04.53: pop-ups made alike, round (a) — note content parity ─────
   Single is Pane 3 lifted out, so its editor IS #ed. Multi's is the fully
   decoupled #fw-ed-<id> (see popOutNote's own comment — it never touches
   ST.article/#ed). Every check compares REAL computed styles between the
   two editors, never the source CSS, because the whole point is that they
   must resolve identically. One note carries h1–h4, a paragraph with
   bold/link/code, a 3-level nested ul, a 10-item ol and a blockquote. */
const SG_PARITY_CONTENT = '<h1>Heading One</h1><h2>Heading Two</h2><h3>Heading Three</h3><h4>Heading Four</h4>'
  + '<p>A paragraph with <strong>bold</strong>, <a href="https://example.com">a link</a> and <code>inline code</code>.</p>'
  + '<ul><li>Level one item'
  +   '<ul><li>Level two item'
  +     '<ul><li>Level three item</li></ul>'
  +   '</li></ul>'
  + '</li></ul>'
  + '<ol><li>One</li><li>Two</li><li>Three</li><li>Four</li><li>Five</li><li>Six</li><li>Seven</li><li>Eight</li><li>Nine</li><li>Ten</li></ol>'
  + '<blockquote>A quoted line of text.</blockquote>';
function parityDB() {
  const db = seedDB();
  db.articles[0].content = SG_PARITY_CONTENT;
  return db;
}
/* root, h1–h4, p, ul (all 3 nesting levels), ol, li, blockquote — the exact
   set the issue asks for. */
const PARITY_SELECTORS = ['', 'h1', 'h2', 'h3', 'h4', 'p', 'ul', 'ul ul', 'ul ul ul', 'ol', 'li', 'blockquote'];
async function paritySnapshot(page, hostSel) {
  return page.evaluate(({ hostSel, selectors }) => {
    const PROPS = ['fontFamily', 'fontSize', 'lineHeight', 'color', 'marginTop', 'marginBottom', 'paddingLeft', 'listStyleType', 'fontStyle', 'borderLeftWidth'];
    const host = document.querySelector(hostSel);
    const out = {};
    for (const sel of selectors) {
      const el = sel === '' ? host : host.querySelector(sel);
      const key = sel || 'root';
      if (!el) { out[key] = null; continue; }
      const cs = getComputedStyle(el);
      const rec = {};
      for (const p of PROPS) { if (sel === '' && p === 'paddingLeft') continue; rec[p] = cs[p]; }
      out[key] = rec;
    }
    return out;
  }, { hostSel, selectors: PARITY_SELECTORS });
}
function diffParity(edSnap, fwSnap) {
  const mism = [];
  for (const key of Object.keys(edSnap)) {
    const ea = edSnap[key], eb = fwSnap[key];
    if (!ea || !eb) { if (ea || eb) mism.push(`${key}: present in one editor only (ed=${!!ea} fw=${!!eb})`); continue; }
    for (const p of Object.keys(ea)) if (ea[p] !== eb[p]) mism.push(`${key}.${p}: ed=${ea[p]} fw=${eb[p]}`);
  }
  return mism;
}
async function edChrome(page, hostSel) {
  return page.evaluate((hostSel) => {
    const rd = (el) => el ? (({ display, width, height }) => ({ display, width, height }))(getComputedStyle(el)) : null;
    const host = document.querySelector(hostSel);
    return { grip: rd(host && host.querySelector('.ed-col-grip')), arr: rd(host && host.querySelector('.ed-col-arr')) };
  }, hostSel);
}

for (const vp of VIEWPORTS) {
await r.block(`18a-parity-sweep-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: parityDB() });
  await s.page.evaluate(() => { selArt('a1'); startEdit(); });
  await s.page.waitForTimeout(400);
  const edSnap = await paritySnapshot(s.page, '#ed');
  await s.page.evaluate(() => { ST.editing = false; window.render(); });
  await s.page.waitForTimeout(200);
  await s.page.evaluate(() => popOutNote('a1'));
  await s.page.waitForTimeout(400);
  const fwSnap = await paritySnapshot(s.page, '#fw-ed-a1');
  const mism = diffParity(edSnap, fwSnap);
  r.check(mism.length === 0,
    `${vp.name}: #ed and the Multi editor compute identical font/size/line-height/colour/margins/padding/list-style/font-style/border-left for root, h1–h4, p, ul (3 levels), ol, li, blockquote`,
    mism.length ? mism.join(' · ') : 'all match');
  r.check(s.errors.length === 0, `${vp.name}: no page errors opening the note in both editors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

await r.block('18b-markers-not-clipped', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: parityDB() });
  await s.page.evaluate(() => popOutNote('a1'));
  await s.page.waitForTimeout(400);
  const gaps = await s.page.evaluate(() => {
    const ed = document.getElementById('fw-ed-a1');
    const cs = getComputedStyle(ed);
    const rect = ed.getBoundingClientRect();
    const contentLeft = rect.left + parseFloat(cs.paddingLeft || '0') + parseFloat(cs.borderLeftWidth || '0');
    return [...ed.querySelectorAll('li')].map((li) => Math.round(li.getBoundingClientRect().left - contentLeft));
  });
  const bad = gaps.filter((g) => g < 16);
  r.check(gaps.length === 13 && bad.length === 0,
    'every li in the Multi editor (all 3 nested-ul levels + the 10-item ol) sits at least 16px inside the editor’s content-box left edge, so numbers and bullets have room',
    JSON.stringify(gaps));
  await s.close();
});

await r.block('18c-heading-chrome-parity', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: parityDB() });
  await s.page.evaluate(() => { selArt('a1'); startEdit(); });
  await s.page.waitForTimeout(400);
  const ed = await edChrome(s.page, '#ed');
  await s.page.evaluate(() => { ST.editing = false; window.render(); });
  await s.page.waitForTimeout(200);
  await s.page.evaluate(() => popOutNote('a1'));
  await s.page.waitForTimeout(400);
  const fw = await edChrome(s.page, '#fw-ed-a1');
  r.check(!!ed.grip && !!ed.arr && !!fw.grip && !!fw.arr,
    'both editors render the heading fold grip and arrow', JSON.stringify({ ed, fw }));
  r.check(JSON.stringify(ed.grip) === JSON.stringify(fw.grip) && JSON.stringify(ed.arr) === JSON.stringify(fw.arr),
    '.ed-col-grip and .ed-col-arr compute the same display/width/height in both editors — not unstyled boxes in one of them',
    JSON.stringify({ ed, fw }));
  await s.close();
});

await r.block('18d-owner-settings-follow', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: parityDB() });
  await s.page.evaluate(() => { setFontSize('content', 3); setLineSpacing('relaxed'); });
  await s.page.waitForTimeout(200);
  await s.page.evaluate(() => { selArt('a1'); startEdit(); });
  await s.page.waitForTimeout(400);
  const ed = await s.page.evaluate(() => { const cs = getComputedStyle(document.getElementById('ed')); return { fs: cs.fontSize, lh: cs.lineHeight }; });
  await s.page.evaluate(() => { ST.editing = false; window.render(); });
  await s.page.waitForTimeout(200);
  await s.page.evaluate(() => popOutNote('a1'));
  await s.page.waitForTimeout(400);
  const fw = await s.page.evaluate(() => { const cs = getComputedStyle(document.getElementById('fw-ed-a1')); return { fs: cs.fontSize, lh: cs.lineHeight }; });
  r.check(ed.fs !== '17px' && ed.lh !== '1.6',
    'the owner\'s setFontSize()/setLineSpacing() actually moved #ed off its defaults, so this check is testing a real change',
    JSON.stringify(ed));
  r.check(ed.fs === fw.fs && ed.lh === fw.lh,
    'a non-default content size and line spacing set through the app’s own setting functions reaches the Multi editor’s root exactly as it reaches #ed',
    JSON.stringify({ ed, fw }));
  await s.close();
});

/* ── 19. v04.54: pop-ups made alike, round (b) — one shared frame ────────
   _popFrameHTML(aid,mode) builds Multi's `.fw-hd` and Single's frame from
   the same code, so every check here compares the two rather than trusting
   either one in isolation. `seedDB()` puts only one note per folder, so a
   ‹›-inside-Single check needs a real neighbour — siblingDB() adds one. */
function siblingDB() {
  const db = seedDB();
  const now = db.articles[0].updatedAt;
  db.articles.push({ id: 'a4', title: 'Sibling note', content: '<p>sibling</p>',
    folderIds: ['f1'], tags: [], createdAt: now, updatedAt: now, kind: 'general' });
  return db;
}
/* The ordered, VISIBLE data-pf list plus enough geometry to judge "one row,
   nothing clipped, no horizontal overflow" and the title's real width —
   containerSel is `#fw-<aid>` for Multi or `#p3` for Single (the frame is a
   `.fw-hd` inside either). */
async function frameSnapshot(page, containerSel) {
  return page.evaluate((containerSel) => {
    const host = document.querySelector(containerSel);
    const frame = host ? host.querySelector('.fw-hd') : null;
    if (!frame) return null;
    const visible = (el) => el.getClientRects().length > 0;
    const controls = [...frame.querySelectorAll('[data-pf]')].filter(visible);
    const fr = frame.getBoundingClientRect();
    /* v04.79 — updated in place: the title left the bar for its own row
       (owner: "It should be on the second row"); its width floor is now
       measured there, and the bar's ordered set holds the tabs instead. */
    const titleEl = host.querySelector('[data-pf="titlerow"] [data-pf="title"]');
    return {
      items: controls.map((el) => el.getAttribute('data-pf')),
      frameH: Math.round(fr.height),
      tallest: Math.round(Math.max(...controls.map((el) => el.getBoundingClientRect().height))),
      titleW: titleEl ? Math.round(titleEl.getBoundingClientRect().width) : 0,
      noHOverflow: frame.scrollWidth <= frame.clientWidth + 1,
      noVOverflow: frame.scrollHeight <= frame.clientHeight + 1,
    };
  }, containerSel);
}
async function openBothFrames(vpOpts) {
  const s = await openApp({ viewport: vpOpts, db: seedDB() });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); showPane('p3'); });
  await s.page.waitForTimeout(300);
  await s.page.evaluate(() => openNotePopup('a1', 'float'));
  await s.page.waitForTimeout(400);
  const multi = await frameSnapshot(s.page, '#fw-a1');
  await s.page.evaluate(() => closeAllPopouts());
  await s.page.waitForTimeout(200);
  await s.page.evaluate(() => openNotePopup('a1', 'panel'));
  await s.page.waitForTimeout(400);
  const single = await frameSnapshot(s.page, '#p3');
  await s.close();
  return { multi, single };
}

for (const vp of VIEWPORTS) {
await r.block(`19a-same-frame-${vp.name}`, async () => {
  const { multi, single } = await openBothFrames({ width: vp.width, height: vp.height });
  const sameOrder = !!multi && !!single && JSON.stringify(multi.items) === JSON.stringify(single.items);
  const oneRow = (snap) => !!snap && snap.frameH <= snap.tallest * 1.5 && snap.noHOverflow && snap.noVOverflow;
  const titleOk = vp.name !== 'phone' || (multi.titleW >= 80 && single.titleW >= 80);
  r.check(sameOrder && oneRow(multi) && oneRow(single) && titleOk,
    `${vp.name}: Multi and Single show the identical ordered set of visible frame controls, each a single unclipped row`,
    JSON.stringify({ multi, single }));
});
}

await r.block('19a-title-min-width-360', async () => {
  /* D4 measures 390/820/1440; 360 is the narrowest common phone width and
     the one the issue names explicitly for the title-width floor. */
  const { multi, single } = await openBothFrames({ width: 360, height: 780 });
  r.check(!!multi && !!single && multi.titleW >= 80 && single.titleW >= 80,
    'at 360px wide, the frame title stays at least 80px wide in both pop-ups',
    JSON.stringify({ multiTitleW: multi?.titleW, singleTitleW: single?.titleW }));
});

await r.block('19b-single-nav-in-place', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: siblingDB() });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); openNotePopup('a1', 'panel'); });
  await s.page.waitForTimeout(400);
  await s.page.click('#ed');
  await s.page.keyboard.press('End');
  await s.page.keyboard.type(' TYPEDBEFORESWITCH');
  await s.page.waitForTimeout(150);
  /* v04.79 — updated in place: ‹ › moved to the title row */
  const box = await s.page.locator('#p3-title-modal [data-pf="next"]').boundingBox();
  if (box) await s.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await s.page.waitForTimeout(400);
  const out = await s.page.evaluate(() => ({
    modalMode: document.getElementById('p3').classList.contains('modal-mode'),
    article: ST.article, editing: ST.editing,
    saved: (DB.articles.find((a) => a.id === 'a1').content || '').includes('TYPEDBEFORESWITCH'),
  }));
  await s.close();
  r.check(!!box && out.modalMode && out.article === 'a4' && out.editing && out.saved,
    'Single’s › moves to the neighbouring note inside Single, stays in edit mode, and saves the note being left (I1)',
    JSON.stringify(out));
});

await r.block('19c-switch-both-ways', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); openNotePopup('a1', 'float'); });
  await s.page.waitForTimeout(400);
  await s.page.click('#fw-ed-a1');
  await s.page.keyboard.press('End');
  await s.page.keyboard.type(' MULTITYPED');
  await s.page.waitForTimeout(150);
  const box1 = await s.page.locator('#fw-a1 [data-pf="switch"]').boundingBox();
  if (box1) await s.page.mouse.click(box1.x + box1.width / 2, box1.y + box1.height / 2);
  await s.page.waitForTimeout(400);
  const toSingle = await s.page.evaluate(() => ({
    modalMode: document.getElementById('p3').classList.contains('modal-mode'),
    article: ST.article, noMulti: !document.getElementById('fw-a1'),
    saved: (DB.articles.find((a) => a.id === 'a1').content || '').includes('MULTITYPED'),
    mode: DB.theme.notePop && DB.theme.notePop.a1,
  }));
  await s.page.click('#ed');
  await s.page.keyboard.press('End');
  await s.page.keyboard.type(' SINGLETYPED');
  await s.page.waitForTimeout(150);
  const box2 = await s.page.locator('#p3-frame-modal [data-pf="switch"]').boundingBox();
  if (box2) await s.page.mouse.click(box2.x + box2.width / 2, box2.y + box2.height / 2);
  await s.page.waitForTimeout(400);
  const toMulti = await s.page.evaluate(() => ({
    modalMode: document.getElementById('p3').classList.contains('modal-mode'),
    hasWin: !!document.getElementById('fw-a1'),
    saved: (DB.articles.find((a) => a.id === 'a1').content || '').includes('SINGLETYPED'),
    mode: DB.theme.notePop && DB.theme.notePop.a1,
  }));
  await s.close();
  r.check(!!box1 && toSingle.modalMode && toSingle.article === 'a1' && toSingle.noMulti
    && toSingle.saved && toSingle.mode === 'panel',
    'Multi → Single: a real click on the switch opens the same note in Single, closes the Multi window, keeps the typed text, and remembers the mode',
    JSON.stringify(toSingle));
  r.check(!!box2 && !toMulti.modalMode && toMulti.hasWin && toMulti.saved && toMulti.mode === 'float',
    'Single → Multi: a real click on the switch opens the same note in Multi, closes modal-mode, keeps the typed text, and remembers the mode',
    JSON.stringify(toMulti));
});

/* v04.54, review fix — was 1440 only. Round (b)'s review found Single's ✕
   unreachable at 820/1000 wide (the width:100%!important conflict fixed
   above this round), and this is the check that would have caught it: a
   REAL click, at the tablet width the panel actually breaks at, not just a
   DOM query. 1000×1180 is the review's own extra data point between the
   820 tablet width and the 1440 desktop one. */
const CLOSE_VIEWPORTS = [...VIEWPORTS, { name: 'tablet1000', width: 1000, height: 1180 }];
await r.block('19d-close-button-closes', async () => {
  for (const vp of CLOSE_VIEWPORTS) {
    for (const kind of ['float', 'panel']) {
      const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
      await s.page.evaluate((k) => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
        window.render(); openNotePopup('a1', k); }, kind);
      await s.page.waitForTimeout(400);
      const sel = kind === 'float' ? '#fw-a1 [data-pf="close"]' : '#p3-frame-modal [data-pf="close"]';
      const box = await s.page.locator(sel).boundingBox();
      if (box) await s.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await s.page.waitForTimeout(250);
      const closed = await s.page.evaluate((k) => (k === 'float'
        ? !document.getElementById('fw-a1')
        : !document.getElementById('p3').classList.contains('modal-mode')), kind);
      await s.close();
      r.check(!!box && closed,
        `${vp.name} (${vp.width}×${vp.height}), ${kind === 'float' ? 'Multi' : 'Single'}: a real click on ✕ closes it, and it is still closed 250ms later`,
        JSON.stringify({ clicked: !!box, closed }));
    }
  }
});

/* v04.54, review fix — new. The pre-fix bug (`#p3.modal-mode` inheriting the
   off-canvas `#p3{width:100%!important}` at 640–1199.98px) hung Single's
   frame — and the right end of its tab bar and toolbar — off the right edge
   of the viewport at 820 and 1000 wide, unreachable however correctly it
   was painted. `boundingBox()` alone would not have caught this (it reports
   the element's OWN geometry, not whether it is actually on screen); this
   checks the pop-up's rect against the viewport and asks the browser, via
   elementFromPoint, what a real tap at each control's centre would actually
   hit. Run with `--only 19h` against the pre-fix index.html (git show
   HEAD~2:index.html or similar) to see it fail. */
await r.block('19h-frame-inside-viewport', async () => {
  for (const vp of [{ name: 'tablet', width: 820, height: 1180 }, { name: 'tablet1000', width: 1000, height: 1180 }]) {
    for (const kind of ['float', 'panel']) {
      const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
      await s.page.evaluate((k) => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
        window.render(); openNotePopup('a1', k); }, kind);
      await s.page.waitForTimeout(500);
      const hostSel = kind === 'float' ? '#fw-a1' : '#p3';
      const out = await s.page.evaluate((hostSel) => {
        const host = document.querySelector(hostSel);
        const hb = host.getBoundingClientRect();
        const inside = hb.left >= -0.5 && hb.top >= -0.5
          && hb.right <= window.innerWidth + 0.5 && hb.bottom <= window.innerHeight + 0.5;
        const frame = host.querySelector('.fw-hd');
        const controls = [...frame.querySelectorAll('[data-pf]')].filter((el) => el.getClientRects().length > 0);
        const hits = controls.map((el) => {
          const pf = el.getAttribute('data-pf');
          /* "saved" is the ✓ Saved toast: opacity:0 until flashed and
             pointer-events:none always (see .save-flash CSS), on purpose —
             it is a status chip, not a control, so a tap through it hitting
             whatever sits behind it is correct, not a containment failure. */
          if (getComputedStyle(el).pointerEvents === 'none') return { pf, ok: true, skipped: true };
          const b = el.getBoundingClientRect();
          const cx = Math.round(b.left + b.width / 2), cy = Math.round(b.top + b.height / 2);
          const hit = document.elementFromPoint(cx, cy);
          return { pf, ok: !!hit && (hit === el || el.contains(hit)) };
        });
        return { rect: { left: Math.round(hb.left), top: Math.round(hb.top),
          right: Math.round(hb.right), bottom: Math.round(hb.bottom) }, inside, hits };
      }, hostSel);
      await s.close();
      const allHit = out.hits.length > 0 && out.hits.every((h) => h.ok);
      r.check(out.inside && allHit,
        `${vp.name} (${vp.width}×${vp.height}), ${kind === 'float' ? 'Multi' : 'Single'}: the pop-up's rect lies wholly inside the viewport, and elementFromPoint at the centre of every data-pf button returns that button`,
        JSON.stringify(out));
    }
  }
});

/* v04.54, review fix — new. _popFrameHTML() bakes the phone tier's "✕
   Close" word, and the grip/switch-word visibility, into the frame's HTML
   at BUILD time — nothing re-renders it on a plain resize. Single re-syncs
   via renderP3H() on every note change, but _renderPreserveEdit() skips
   renderP3H() whenever the pop-up is open and editing (the only state
   v04.54 leaves it in), and Multi's open windows had no resync path at
   all — so a rotation with no note change left both frames stale until
   this round's _rzPopTier tracking in _onViewportResize(). */
await r.block('19i-frame-resyncs-on-tier-cross', async () => {
  async function frameState(page, sel) {
    return page.evaluate((sel) => {
      const hd = document.querySelector(sel);
      if (!hd) return null;
      const close = hd.querySelector('[data-pf="close"]');
      const grip = hd.querySelector('[data-pf="grip"]');
      const sw = hd.querySelector('[data-pf="switch"]');
      return {
        closeText: close ? close.textContent.trim() : null,
        gripVisible: !!grip && grip.getClientRects().length > 0,
        switchHasWord: !!sw && !!sw.querySelector('.pf-switch-lbl'),
      };
    }, sel);
  }
  const cases = [
    { label: 'Single', kind: 'panel', frameSel: '#p3-frame-modal' },
    { label: 'Multi',  kind: 'float', frameSel: '#fw-a1 .fw-hd' },
  ];
  for (const c of cases) {
    const s = await openApp({ viewport: { width: 820, height: 1180 }, db: seedDB() });
    await s.page.evaluate((k) => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
      window.render(); openNotePopup('a1', k); }, c.kind);
    await s.page.waitForTimeout(400);
    const wide = await frameState(s.page, c.frameSel);
    await s.page.setViewportSize({ width: 390, height: 844 });
    await s.page.waitForTimeout(300);
    const narrow = await frameState(s.page, c.frameSel);
    await s.page.setViewportSize({ width: 820, height: 1180 });
    await s.page.waitForTimeout(300);
    const wideAgain = await frameState(s.page, c.frameSel);
    await s.close();
    r.check(!!wide && !!narrow && !!wideAgain
      && wide.closeText === '✕' && wide.switchHasWord && wide.gripVisible
      /* v04.80 — updated in place: the phone's ✕ no longer adds "Close" (row 1
         holds ✚ New and Save/Edit now; the word cost the tab strip 34px) */
      && narrow.closeText === '✕' && !narrow.switchHasWord && !narrow.gripVisible
      && wideAgain.closeText === '✕' && wideAgain.switchHasWord && wideAgain.gripVisible,
      `${c.label}: the frame re-syncs across a _popTier() crossing (820→390→820) — the grip/switch word follow, in both directions`,
      JSON.stringify({ wide, narrow, wideAgain }));
  }
});

await r.block('19e-one-saved-one-close', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); startEdit(); });
  await s.page.waitForTimeout(300);
  const normalPopBtn = await s.page.evaluate(() =>
    [...document.querySelectorAll('.modal-pop-btn')].some((e) => e.getClientRects().length > 0));
  await s.page.evaluate(() => openNotePopup('a1', 'panel'));
  await s.page.waitForTimeout(400);
  const inModal = await s.page.evaluate(() => {
    const vis = (el) => el.getClientRects().length > 0;
    const saved = [...document.querySelectorAll('#p3 .save-flash')].filter(vis);
    const closes = [...document.querySelectorAll('#p3 button, #p3 span')]
      .filter((e) => vis(e) && e.textContent.trim().startsWith('✕'));
    const popBtn = [...document.querySelectorAll('#p3 .modal-pop-btn')].filter(vis);
    return { saved: saved.length, closes: closes.length, popBtn: popBtn.length };
  });
  await s.close();
  r.check(normalPopBtn, 'normal Pane 3 editing at 1440 still shows .modal-pop-btn', normalPopBtn);
  r.check(inModal.saved === 1 && inModal.closes === 1 && inModal.popBtn === 0,
    'inside Single, exactly one visible ✓ Saved and one visible ✕, and .modal-pop-btn is not shown',
    JSON.stringify(inModal));
});

await r.block('19f-sb-toggle-never-wins', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); showPane('p3'); openNotePopup('a1', 'float'); });
  await s.page.waitForTimeout(400);
  /* "placed over #sb-toggle's centre" — positioned explicitly rather than
     trusting default geometry to land there, since that depends on the
     sidebar's exact current width. */
  await s.page.evaluate(() => {
    const b = document.getElementById('sb-toggle').getBoundingClientRect();
    const win = document.getElementById('fw-a1');
    win.style.left = Math.max(0, Math.round(b.left - 60)) + 'px';
    win.style.top = Math.max(0, Math.round(b.top - 60)) + 'px';
  });
  const overMulti = await s.page.evaluate(() => {
    const b = document.getElementById('sb-toggle').getBoundingClientRect();
    const el = document.elementFromPoint(Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2));
    return !!(el && el.closest('.float-win'));
  });
  await s.page.evaluate(() => closeAllPopouts());
  await s.page.waitForTimeout(200);
  await s.page.evaluate(() => openNotePopup('a1', 'panel'));
  await s.page.waitForTimeout(400);
  await s.page.evaluate(() => {
    const b = document.getElementById('sb-toggle').getBoundingClientRect();
    const p3 = document.getElementById('p3');
    p3.style.left = Math.max(0, Math.round(b.left - 60)) + 'px';
    p3.style.top = Math.max(0, Math.round(b.top - 60)) + 'px';
  });
  const overSingle = await s.page.evaluate(() => {
    const b = document.getElementById('sb-toggle').getBoundingClientRect();
    const el = document.elementFromPoint(Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2));
    return !!(el && el.closest('#p3.modal-mode'));
  });
  await s.close();
  r.check(overMulti && overSingle,
    'at 1440, #sb-toggle’s centre resolves inside the pop-up placed over it — the Multi window, then the Single panel',
    JSON.stringify({ overMulti, overSingle }));
});

await r.block('19g-single-drags-by-frame', async () => {
  {
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
    await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
      window.render(); openNotePopup('a1', 'panel'); });
    await s.page.waitForTimeout(400);
    const before = await s.page.evaluate(() => {
      const b = document.getElementById('p3').getBoundingClientRect(); return { left: b.left, top: b.top };
    });
    /* v04.74 — updated in place: Single opens editing, and the title in the
       frame is now the title's text box (one title, owner-approved), so a
       press on it places the caret instead of grabbing the window, as
       Multi's always has. The frame still drags from its ⠿ grip and every
       non-input part; this drags by the grip. */
    const box = await s.page.locator('#p3-frame-modal [data-pf="grip"]').boundingBox();
    if (box) {
      const sx = box.x + box.width / 2, sy = box.y + box.height / 2;
      await s.page.mouse.move(sx, sy);
      await s.page.mouse.down();
      await s.page.mouse.move(sx + 60, sy + 40, { steps: 8 });
      await s.page.mouse.up();
    }
    await s.page.waitForTimeout(200);
    const after = await s.page.evaluate(() => {
      const b = document.getElementById('p3').getBoundingClientRect(); return { left: b.left, top: b.top };
    });
    await s.close();
    const dx = after.left - before.left, dy = after.top - before.top;
    r.check(!!box && Math.abs(dx - 60) <= 4 && Math.abs(dy - 40) <= 4,
      'at 1440, a mouse drag on the frame’s ⠿ grip moves the Single panel by the drag distance',
      JSON.stringify({ before, after, dx, dy }));
  }
  {
    const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
    await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
      window.render(); showPane('p3'); openNotePopup('a1', 'panel'); });
    await s.page.waitForTimeout(500);
    const before = await s.page.evaluate(() => {
      const b = document.getElementById('p3').getBoundingClientRect(); return { left: b.left, top: b.top };
    });
    /* v04.79 — updated in place: the title left the bar; press on the bar's own icon */
    const box = await s.page.locator('#p3-frame-modal [data-pf="ico"]').boundingBox();
    if (box) {
      const sx = box.x + box.width / 2, sy = box.y + box.height / 2;
      await s.page.mouse.move(sx, sy);
      await s.page.mouse.down();
      await s.page.mouse.move(sx + 60, sy + 40, { steps: 8 });
      await s.page.mouse.up();
    }
    await s.page.waitForTimeout(200);
    const after = await s.page.evaluate(() => {
      const b = document.getElementById('p3').getBoundingClientRect(); return { left: b.left, top: b.top };
    });
    await s.close();
    r.check(!!box && Math.abs(after.left - before.left) <= 1 && Math.abs(after.top - before.top) <= 1,
      'at 390, the same drag on the frame’s title does not move the sheet',
      JSON.stringify({ before, after }));
  }
});

/* ── 20. v04.55: pop-ups made alike, round (c1) — the same controls, the
   same words, the same order ─────────────────────────────────────────────
   _popMetaStripHTML(a,host) builds the metadata strip (Type/Attach/Archive,
   Tags, Folders, Versions, Date) for both pop-ups from one function, so
   every check here compares Single against Multi rather than trusting
   either in isolation — the discipline section 19 already established for
   the frame that sits above this strip. richDB() gives the seeded note a1 a
   SECOND tag and a version sibling: the base seedDB() note has only one of
   each, and 20b/20c need a real tag to remove and a real sibling to switch
   to. */
/* v04.74 — the pop-ups' strip is ONE Details line by default now, and the
   four rows that sections 20a–20c and 20h–20j describe are its OPEN state
   (▾ Details). Those checks are updated in place to run with it open, via
   this init script (the same localStorage key a tap on ▾ Details writes);
   section 37 covers the closed line itself. */
const DETAILS_OPEN = "try{localStorage.setItem('siyagah-pop-details','1')}catch(e){}";
function richDB() {
  const db = seedDB();
  const now = db.articles[0].updatedAt;
  db.articles[0].tags = ['seed', 'second'];
  db.articles[0].versionGroupId = 'vg1'; db.articles[0].versionLabel = 'Draft 1'; db.articles[0].versionOrder = 0;
  db.articles.push({ id: 'a5', title: 'Version sibling', content: '<p>v2</p>',
    folderIds: ['f1'], tags: [], createdAt: now, updatedAt: now, kind: 'general',
    versionGroupId: 'vg1', versionLabel: 'Draft 2', versionOrder: 1 });
  return db;
}
/* The ordered, VISIBLE data-ps list inside a pop-up's OWN metadata strip.
   containerSel is `#fw-<aid>` for Multi or `#p3` for Single — the strip
   sits inside either (`.pop-meta-strip`), and the title sits just outside
   it as that container's own first `[data-ps="title"]`. */
async function stripSnapshot(page, containerSel) {
  return page.evaluate((containerSel) => {
    const host = document.querySelector(containerSel);
    const strip = host ? host.querySelector('.pop-meta-strip') : null;
    if (!strip) return null;
    const visible = (el) => el.getClientRects().length > 0;
    const items = [...strip.querySelectorAll('[data-ps]')].filter(visible).map((el) => el.getAttribute('data-ps'));
    const titleEl = host.querySelector('[data-ps="title"]');
    if (titleEl && visible(titleEl)) items.unshift('title');
    return {
      items,
      verRow: !!(host.querySelector('.pop-ver-row') && host.querySelector('.pop-ver-row').getClientRects().length && host.querySelectorAll('.pop-ver-row .ver-pill').length >= 2),
      typeTxt: (strip.querySelector('[data-ps="type"]')?.textContent || '').trim(),
      attachTxt: (strip.querySelector('[data-ps="attach"]')?.textContent || '').trim(),
    };
  }, containerSel);
}
async function openBothStrips(vpOpts) {
  const s = await openApp({ viewport: vpOpts, db: richDB(), initScript: DETAILS_OPEN });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); showPane('p3'); });
  await s.page.waitForTimeout(300);
  await s.page.evaluate(() => openNotePopup('a1', 'float'));
  await s.page.waitForTimeout(400);
  const multi = await stripSnapshot(s.page, '#fw-a1');
  await s.page.evaluate(() => closeAllPopouts());
  await s.page.waitForTimeout(200);
  await s.page.evaluate(() => openNotePopup('a1', 'panel'));
  await s.page.waitForTimeout(400);
  const single = await stripSnapshot(s.page, '#p3');
  await s.close();
  return { multi, single };
}

for (const vp of VIEWPORTS) {
await r.block(`20a-same-strip-${vp.name}`, async () => {
  const { multi, single } = await openBothStrips({ width: vp.width, height: vp.height });
  /* v06.15 · J202, updated in place (a — J168): the pop-up note window's version button/strip left the Details strip for its own always-visible
     .pop-ver-row, so Multi's strip is Single's WITHOUT 'versions', in the same order; the version row itself is asserted painted (multi.verRow). */
  const want = ['title', 'type', 'attach', 'archive', 'tags', 'folders', 'versions', 'date'];
  const hasAll = (snap) => !!snap && want.every((w) => snap.items.includes(w));
  const sameOrder = !!multi && !!single && JSON.stringify(multi.items) === JSON.stringify(single.items.filter((x) => x !== 'versions')) && !multi.items.includes('versions');
  r.check(sameOrder && multi.verRow && hasAll({ items: [...multi.items, 'versions'] }) && hasAll(single)
      && /Type/i.test(multi?.typeTxt || '') && /Type/i.test(single?.typeTxt || '')
      && /Attach/i.test(multi?.attachTxt || '') && /Attach/i.test(single?.attachTxt || ''),
    `${vp.name}: Multi and Single show the identical ordered set of visible strip rows, every one present, Type/Attach worded`,
    JSON.stringify({ multi, single }));
});
}

await r.block('20b-tags-work-in-multi-and-single', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: richDB(), initScript: DETAILS_OPEN });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); openNotePopup('a1', 'float'); });
  await s.page.waitForTimeout(400);
  await s.page.click('#fw-a1 .pop-meta-strip .tag-editor .tag-inp');
  await s.page.keyboard.type('multicheck');
  await s.page.keyboard.press('Enter');
  await s.page.waitForTimeout(250);
  const addedMulti = await s.page.evaluate(() => DB.articles.find((a) => a.id === 'a1').tags.includes('multicheck'));
  await s.page.click('#fw-a1 .pop-meta-strip .tag-chip .tag-x');
  await s.page.waitForTimeout(250);
  const removedMulti = await s.page.evaluate(() => !DB.articles.find((a) => a.id === 'a1').tags.includes('seed'));
  await s.page.evaluate(() => closeAllPopouts());
  await s.page.waitForTimeout(200);

  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; window.render(); showPane('p3'); openNoteAsModal('a1'); });
  await s.page.waitForTimeout(400);
  await s.page.click('#p3 .pop-meta-strip .tag-editor .tag-inp');
  await s.page.keyboard.type('singlecheck');
  await s.page.keyboard.press('Enter');
  await s.page.waitForTimeout(250);
  const addedSingle = await s.page.evaluate(() => (ST.etags || []).includes('singlecheck'));
  await s.page.click('#p3 .pop-meta-strip .tag-chip .tag-x');
  await s.page.waitForTimeout(250);
  const removedSingle = await s.page.evaluate(() => !(ST.etags || []).includes('second'));
  await s.close();
  r.check(addedMulti && removedMulti && addedSingle && removedSingle,
    'typing a tag and removing one both work in Multi (straight to DB, that note only) and in Single (ST.etags)',
    JSON.stringify({ addedMulti, removedMulti, addedSingle, removedSingle }));
});

await r.block('20c-multi-version-switch-stays-in-window', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: richDB(), initScript: DETAILS_OPEN });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); openNotePopup('a1', 'float'); });
  await s.page.waitForTimeout(400);
  /* v06.06 · J168, updated in place by the Architect in review: a pop-up note window's version pills moved out of the meta strip into its own always-visible row
     (`.pop-ver-row`, drawn by the same builder as Pane 3's); the click is the same, only where the pill sits changed. */
  await s.page.click('#fw-a1 .pop-ver-row .ver-strip .ver-pill:not(.on):not(.ver-add)');
  await s.page.waitForTimeout(500);
  const after = await s.page.evaluate(() => ({
    windows: [...document.querySelectorAll('.float-win')].map((w) => w.id),
    p3Article: ST.article, noteModal: !!ST.noteModal,
  }));
  await s.close();
  r.check(after.windows.length === 1 && after.windows[0] === 'fw-a5'
      && after.p3Article === 'a1' && !after.noteModal,
    'clicking a version sibling’s pill inside Multi hands the SAME window over to it — Pane 3 stays on the note it had, no second window opens',
    JSON.stringify(after));
});

await r.block('20d-one-meaning-for-tag-emoji', async () => {
  const snapshot = async (pg, sel) => pg.evaluate((sel) => {
    const root = document.querySelector(sel); if (!root) return null;
    const visible = (el) => el.offsetParent;
    const bareBtn = [...root.querySelectorAll('button')].some((b) => visible(b) && b.textContent.trim() === '🏷');
    const ownText = (el) => { let t = ''; el.childNodes.forEach((n) => { if (n.nodeType === 3) t += n.textContent; }); return t.trim(); };
    const offenders = [...root.querySelectorAll('*')]
      /* v04.74 — the closed Details line's own 🏷 Tags button (.pdl-tags) is
         the one other thing allowed to start with 🏷: it carries a word or a
         count, never the bare glyph (bareBtn still asserts that). */
      .filter((el) => visible(el) && ownText(el).startsWith('🏷') && !el.classList.contains('tag-chip') && !el.classList.contains('pdl-tags'))
      .map((el) => el.className);
    return { bareBtn, offenders };
  }, sel);
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: richDB() });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); openNotePopup('a1', 'float'); });
  await s.page.waitForTimeout(400);
  const multi = await snapshot(s.page, '#fw-a1');
  await s.page.evaluate(() => closeAllPopouts());
  await s.page.waitForTimeout(200);
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; window.render(); showPane('p3'); openNoteAsModal('a1'); });
  await s.page.waitForTimeout(400);
  const single = await snapshot(s.page, '#p3');
  await s.close();
  r.check(!multi.bareBtn && !single.bareBtn && multi.offenders.length === 0 && single.offenders.length === 0,
    'in both pop-ups, no visible button reads bare 🏷, and every visible element starting with 🏷 is a tag chip',
    JSON.stringify({ multi, single }));
});

await r.block('20e-no-pane-nav-inside-single-modal', async () => {
  const NAV_FNS = ['goHome', 'openP2', 'backFromP3', 'showPane', 'openFolderPop'];
  const out = [];
  for (const vp of [{ width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
    const s = await openApp({ viewport: vp, db: seedDB() });
    await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; window.render();
      showPane('p3'); openNoteAsModal('a1'); });
    await s.page.waitForTimeout(400);
    const inModal = await s.page.evaluate((fns) => {
      const hits = [];
      document.querySelectorAll('#p3.modal-mode [onclick],#p3.modal-mode [onmousedown]').forEach((el) => {
        if (!el.offsetParent) return;
        for (const at of ['onclick', 'onmousedown']) {
          const h = el.getAttribute(at); if (!h) continue;
          if (fns.some((f) => h.includes(f + '('))) hits.push(h);
        }
      });
      return hits;
    }, NAV_FNS);
    await s.page.evaluate(() => { closeNoteModal(); renderP3H(); renderP3C(); });
    await s.page.waitForTimeout(200);
    const normal = await s.page.evaluate(() => {
      const has = (fn) => [...document.querySelectorAll('#p3h [onclick],#p3c [onclick]')]
        .some((el) => el.offsetParent && (el.getAttribute('onclick') || '').includes(fn + '('));
      return { home: has('goHome'), back: has('openP2'), folders: has('backFromP3') };
    });
    await s.close();
    const wantNormal = vp.width === 820 ? (normal.home && normal.back && normal.folders) : normal.home;
    out.push({ vp: `${vp.width}x${vp.height}`, inModal, normal, ok: inModal.length === 0 && wantNormal });
  }
  r.check(out.every((o) => o.ok),
    'inside #p3.modal-mode no visible control navigates a background pane, and normal Pane 3 at the same sizes still can (🏠 at both, ◀/📁 at 820 only)',
    JSON.stringify(out));
});

await r.block('20f-section-tools-everywhere', async () => {
  /* Two fresh sessions per size, not one reused for both pop-ups:
     toggleEdColPop() TOGGLES `#edcol-pop` — opening Multi's copy and never
     closing it (only the float window closes) left it "open" for Single's
     later click to toggle straight back OFF, failing the check on the
     harness's own state leak rather than anything the app got wrong. */
  const out = [];
  for (const vp of VIEWPORTS) {
    const sM = await openApp({ viewport: vp, db: seedDB() });
    await sM.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
      window.render(); if (innerWidth < 1200) showPane('p3'); openNotePopup('a1', 'float'); });
    await sM.page.waitForTimeout(400);
    const multi = await sM.page.evaluate(() => {
      const btn = document.getElementById('fw-col-wrap-a1')?.querySelector('.et');
      const visible = !!(btn && btn.offsetParent);
      if (visible) btn.click();
      return { visible, opened: visible && document.getElementById('edcol-pop')?.classList.contains('open') };
    });
    await sM.close();

    const sS = await openApp({ viewport: vp, db: seedDB() });
    await sS.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; window.render(); showPane('p3'); openNoteAsModal('a1'); });
    await sS.page.waitForTimeout(400);
    const single = await sS.page.evaluate(() => {
      const btn = document.getElementById('ed-col-btn');
      const visible = !!(btn && btn.offsetParent);
      if (visible) btn.click();
      return { visible, opened: visible && document.getElementById('edcol-pop')?.classList.contains('open') };
    });
    await sS.close();
    out.push({ vp: vp.name, multi, single, ok: multi.visible && multi.opened && single.visible && single.opened });
  }
  r.check(out.every((o) => o.ok),
    '⋯ Section tools is visible in both pop-ups at every size for a note with headings, and a real click opens it',
    JSON.stringify(out));
});

/* v04.55 — the guard for "normal Pane 3 unchanged": the ordered list of
   visible control labels (textContent, else placeholder, else title) in
   NORMAL (non-modal) Pane 3 while editing, at 1440 and 820, recorded from
   UNTOUCHED `main` before this round's changes — per the issue's own order
   of work ("measure 20g's expected list on untouched main first"). The
   date is a moving target (today's timestamp) so it is normalised to
   `[date]` rather than compared literally, the same way `frameSnapshot()`
   above never compares anything time-based. A leading `🏷 ` is stripped
   before comparing: this round deliberately adds that prefix to the
   editable tag chip everywhere (see 20d and CHANGELOG.md v04.55) — a
   content change this round MEANT to make, not a layout change to guard
   against, and out of scope for THIS check the same way v04.53's shared
   `#ed`/`.fw-ed` CSS was out of scope for the checks it did not touch. */
const P3_UNCHANGED_1440 = ["seed×","×","[+ tag…]","✕","🏠","Aa","H","≡","+","↺","📋","🔍","Multi","Single","General","📎 Attach (1) ▾","💾 Save","📦","⋯","[Note title…]","🔀 Start Versioning","[date]","▼","▼"];
const P3_UNCHANGED_820 = ["🏠","◀","📁","Aa","H","≡","+","↺","📋","🔍","Multi","Single","seed×","×","[+ tag…]","✕","General","📎 Attach (1) ▾","💾 Save","📦","◀","📁","[Note title…]","🔀 Start Versioning","[date]","⋯","▼","▼"];
async function p3ControlLabels(page) {
  return page.evaluate(() => {
    const out = [];
    const scan = (r) => {
      if (!r) return;
      r.querySelectorAll('button,input,[onclick]').forEach((el) => {
        if (!el.offsetParent) return;
        if (el.classList.contains('dl-flip')) { out.push('[date]'); return; }
        let label = (el.textContent || '').replace(/\s+/g, ' ').trim();
        label = label.replace(/^🏷\s*/, '');
        if (!label && el.tagName === 'INPUT') label = '[' + (el.placeholder || el.id || 'input') + ']';
        if (!label) label = el.getAttribute('title') || el.className || el.tagName;
        out.push(label);
      });
    };
    scan(document.getElementById('p3h'));
    scan(document.getElementById('p3c'));
    return out;
  });
}
for (const [vpw, vph, want] of [[1440, 900, P3_UNCHANGED_1440], [820, 1180, P3_UNCHANGED_820]]) {
await r.block(`20g-normal-pane3-unchanged-${vpw}`, async () => {
  const s = await openApp({ viewport: { width: vpw, height: vph }, db: seedDB() });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; window.render();
    if (innerWidth < 1200) showPane('p3'); });
  await s.page.waitForTimeout(250);
  await s.page.evaluate(() => window.startEdit());
  await s.page.waitForSelector('#ed');
  await s.page.waitForTimeout(350);
  const got = await p3ControlLabels(s.page);
  await s.close();
  r.check(JSON.stringify(got) === JSON.stringify(want),
    `${vpw}: normal Pane 3's editing control list is unchanged from main`,
    JSON.stringify({ got, want }));
});
}

/* v04.55 review fix — the strip's GEOMETRY, not just its order. The first
   cut rendered every data-ps element as a block of its own: Type, the chip,
   Attach and 📦 on four lines, the strip ~310px tall on a phone, and Multi's
   Type row flush against the window edge while every other row was inset.
   20a's order check passed throughout, which is exactly why these exist. */
async function stripGeom(page, containerSel, barSel) {
  return page.evaluate(([containerSel, barSel]) => {
    const host = document.querySelector(containerSel);
    const strip = host.querySelector('.pop-meta-strip');
    const L = host.getBoundingClientRect().left;
    const box = (el) => { if (!el || !el.getClientRects().length) return null; const r = el.getBoundingClientRect();
      return { left: Math.round(r.left - L), mid: Math.round(r.top + r.height / 2), top: Math.round(r.top), bottom: Math.round(r.bottom) }; };
    const q = (sel) => box(strip.querySelector(sel));
    /* v04.74 — updated in place: the title is the input in the WINDOW BAR now
       (after the grip and ‹ ›), so it no longer stands above the strip on the
       rows' inset (dropped from rowLefts), and the budget this measured —
       "how much room the strip and its neighbours take" — now starts under
       the tab bar (which the round added between the bar and the strip), not
       under a title row that no longer exists. */
    /* v04.79 — updated in place: the tabs moved into the window bar and the
       title has its own row again, directly above the strip, so the budget
       starts under the TITLE ROW once more. */
    const title = box(host.querySelector('.pf-title-row')) || box(host.querySelector('[data-ps="title"]'));
    const bar = box(host.querySelector(barSel));
    /* each row's FIRST visible thing — a row is a .pop-row */
    const rowLefts = [...strip.querySelectorAll(':scope>.pop-row')].map((row) => {
      const kids = [...row.querySelectorAll('[data-ps]'), row].map(box).filter(Boolean);
      return Math.min(...kids.map((k) => k.left)); }).filter((x) => x != null);
    return { type: q('[data-ps="type"]'), attach: q('[data-ps="attach"]'), archive: q('.kind-arch-btn'),
      folders: q('[data-ps="folders"]'), versions: q('[data-ps="versions"]'),
      gap: title && bar ? bar.top - title.bottom : null, rowLefts,
      verH: (() => { const v = box(host.querySelector('.pop-ver-row')); return v ? v.bottom - v.top : 0; })() };
  }, [containerSel, barSel]);
}
for (const vp of VIEWPORTS) {
await r.block(`20h-20i-20j-strip-geometry-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: richDB(), initScript: DETAILS_OPEN });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false; window.render(); showPane('p3'); openNotePopup('a1', 'float'); });
  await s.page.waitForTimeout(400);
  const m = await stripGeom(s.page, '#fw-a1', '.fw-tb');
  await s.page.evaluate(() => closeAllPopouts()); await s.page.waitForTimeout(200);
  await s.page.evaluate(() => openNotePopup('a1', 'panel')); await s.page.waitForTimeout(400);
  const g = await stripGeom(s.page, '#p3', '#p3h .p3h-unified-tb, #p3h .p3h-nav-edit-row');
  await s.close();
  /* centres, not tops: the TYPE label is 9px text beside a 26px chip */
  const oneRow = (a, ...rest) => !!a && rest.every((b) => !!b && Math.abs(b.mid - a.mid) <= 6);
  for (const [name, x] of [['Multi', m], ['Single', g]]) {
    /* v06.15 · J202, updated in place (a — J168): a pop-up note window's versions are not in the strip's folders row any more; they are in the always-visible
       .pop-ver-row (version pills + date) under the strip. Same intent: Type · Attach · 📦 share one row; folders is present; every version control is
       reachable (the row is painted, as wide as the window's strip). Single still pairs folders · versions. */
    r.check(name === 'Multi' ? oneRow(x.type, x.attach, x.archive) && !!x.folders && x.verH > 0 && !x.versions
                             : oneRow(x.type, x.attach, x.archive) && oneRow(x.folders, x.versions),
      `${vp.name} ${name}: Type · Attach · 📦 share one row, and ${name === 'Multi' ? 'folders sit in the strip with the versions in their own visible row' : 'so do folders · versions'} (20h)`, JSON.stringify(x));
    /* v05.30 (T2, J42): the owner chose 44 px tap targets on the phone, so the folders · versions row grew from ~36 to 44 px and
       the formatting row sits 2–4 px lower (192/194 measured). Phone limit 190 → 200, updated in place in the Architect's review;
       tablet and laptop keep 190. */
    const lim20i = vp.width < 640 ? 200 : 190;
    /* v06.15 · J202, updated in place (a — J168): the version row now stands between the title and the formatting row of a pop-up note window,
       so its own height is taken off before the same limit applies (the strip itself has not grown). */
    r.check(x.gap != null && x.gap - (name === 'Multi' ? x.verH : 0) <= lim20i,
      `${vp.name} ${name}: title to formatting row is ≤ ${lim20i}px${name === 'Multi' ? ' (not counting the version row)' : ''} (20i)`, `${x.gap}px, version row ${x.verH}px`);
    const spread = Math.max(...x.rowLefts) - Math.min(...x.rowLefts);
    r.check(spread <= 2, `${vp.name} ${name}: every strip row starts at the same inset (20j)`, JSON.stringify(x.rowLefts));
  }
  r.check(Math.abs(Math.min(...m.rowLefts) - Math.min(...g.rowLefts)) <= 2,
    `${vp.name}: the strip's inset is the same in Multi and Single (20j)`, `${m.rowLefts[0]} vs ${g.rowLefts[0]}`);
});
}

/* ── 21. v04.56: tags and folders staged in ST are committed on every flush
   path (I1) ──────────────────────────────────────────────────────────────
   ST.etags/ST.efolders were only ever committed by saveArt(); every other
   exit from editing — the autosave tick, _flushEd() itself,
   _flushEverythingOut() (what pagehide/visibilitychange call when the app
   is backgrounded or killed) and cancelEdit() (the phone's "Stop editing")
   — saved content and title only, silently dropping a tag or folder change
   made in the same session. Checks run at 390 (the tag box is in the `+`
   menu, v04.27) and 1440 (the permanent tag-bar row) — the two widths the
   issue named, since the tag/folder controls have only those two shapes.
   Both widths share id="tag-editor"/id="tag-inp" (only one is ever mounted
   at a time, v04.55), so one selector reaches either. */
async function openEditAt(w, h, db) {
  const s = await openApp({ viewport: { width: w, height: h }, db: db || seedDB() });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; window.render();
    if (innerWidth < 1200) showPane('p3'); });
  await s.page.waitForTimeout(250);
  await s.page.evaluate(() => window.startEdit());
  await s.page.waitForSelector('#ed');
  await s.page.waitForTimeout(350);
  return s;
}
/* Types real text into #ed, like a person — never assembled in evaluate(). */
async function typeIntoEd(page, text) {
  await page.click('#ed');
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
  await page.waitForTimeout(150);
}
/* On a phone the tag box lives inside the `+` popover, which stays OPEN
   after adding/removing a tag (only the Attach rows self-close, via their
   own _closeStickyPop) — a `position:fixed` popover reports offsetParent
   null even while genuinely on screen (see tools/README.md's own trap), so
   it silently intercepts the next click on #ed unless it is closed first. */
async function addTagReal(page, width, text) {
  if (width < 640) { await page.click('.eb-grp-btn[data-g="insert"]'); await page.waitForTimeout(200); }
  await page.click('#tag-editor .tag-inp');
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  if (width < 640) { await page.evaluate(() => { if (ST.ebGroup) togEBGroup(ST.ebGroup); }); await page.waitForTimeout(150); }
}
async function removeTagReal(page, width, tagText) {
  if (width < 640) { await page.click('.eb-grp-btn[data-g="insert"]'); await page.waitForTimeout(200); }
  await page.click(`#tag-editor .tag-chip:has-text("${tagText}") .tag-x`);
  await page.waitForTimeout(200);
  if (width < 640) { await page.evaluate(() => { if (ST.ebGroup) togEBGroup(ST.ebGroup); }); await page.waitForTimeout(150); }
}
/* The real 📎 Attach → Folder path: on a phone it is spread open in the `+`
   menu (v04.29/v04.30), on a tablet/desktop it is the Attach button on the
   edit toolbar — either way it opens the same assign-mode folder picker
   (openPicker()), and f2 (not yet on a1) is toggled on by a real click on
   its row. */
async function attachFolderReal(page, width) {
  if (width < 640) {
    await page.click('.eb-grp-btn[data-g="insert"]');
    await page.waitForTimeout(200);
    await page.click('#eb-pop .eb-act:has-text("Folder")');
  } else {
    await page.click('.nti-attach-btn');
    await page.waitForTimeout(200);
    await page.click('#ctx .ci:has-text("Folder")');
  }
  await page.waitForTimeout(300);
  await page.click('#pkList .pr[data-fid="f2"]');
  await page.waitForTimeout(200);
  await page.evaluate(() => window.closeModal());
  await page.waitForTimeout(150);
}
/* The issue's own reproduction: visibilitychange→hidden, THEN pagehide —
   both call _flushEverythingOut(), which is what a backgrounded or killed
   phone tab actually fires. document.visibilityState is read-only, so it is
   overridden before the event is dispatched. A reload in the SAME context
   (same origin, same browser) reads back whatever IndexedDB/localStorage
   boot actually persisted — the strongest proof available, the same one
   16b/16c already rely on. */
async function backgroundAndReload(page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(50);
  await page.evaluate(() => { window.dispatchEvent(new Event('pagehide')); });
  await page.waitForTimeout(400);   /* the IndexedDB put _save() kicks off is async */
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__appBooted === true);
  await page.waitForTimeout(300);
}

for (const vp of [{ name: '390', width: 390, height: 844 }, { name: '1440', width: 1440, height: 900 }]) {
await r.block(`21a-tag-survives-backgrounding-${vp.name}`, async () => {
  /* Adding a tag */
  {
    const s = await openEditAt(vp.width, vp.height);
    await addTagReal(s.page, vp.width, 'bgaddtag');
    await typeIntoEd(s.page, ' BGTEXTCHECK');
    await backgroundAndReload(s.page);
    const got = await s.page.evaluate(() => {
      const a = DB.articles.find((x) => x.id === 'a1');
      return { tags: a.tags, hasText: (a.content || '').includes('BGTEXTCHECK') };
    });
    await s.close();
    r.check(got.tags.includes('bgaddtag') && got.tags.includes('seed') && got.hasText,
      `${vp.name}: a tag added through the real input, and typed text, both survive visibilitychange+pagehide and a reload`,
      JSON.stringify(got));
  }
  /* Removing a tag */
  {
    const s = await openEditAt(vp.width, vp.height);
    await removeTagReal(s.page, vp.width, 'seed');
    await typeIntoEd(s.page, ' BGTEXTCHECK2');
    await backgroundAndReload(s.page);
    const got = await s.page.evaluate(() => {
      const a = DB.articles.find((x) => x.id === 'a1');
      return { tags: a.tags, hasText: (a.content || '').includes('BGTEXTCHECK2') };
    });
    await s.close();
    r.check(!got.tags.includes('seed') && got.hasText,
      `${vp.name}: removing a tag with its × also survives visibilitychange+pagehide and a reload`,
      JSON.stringify(got));
  }
});
}

for (const vp of [{ name: '390', width: 390, height: 844 }, { name: '1440', width: 1440, height: 900 }]) {
await r.block(`21b-folder-survives-backgrounding-${vp.name}`, async () => {
  const s = await openEditAt(vp.width, vp.height);
  await attachFolderReal(s.page, vp.width);
  await typeIntoEd(s.page, ' BGFOLDERCHECK');
  await backgroundAndReload(s.page);
  const got = await s.page.evaluate(() => {
    const a = DB.articles.find((x) => x.id === 'a1');
    return { folderIds: a.folderIds, hasText: (a.content || '').includes('BGFOLDERCHECK') };
  });
  await s.close();
  r.check(got.folderIds.includes('f2') && got.folderIds.includes('f1') && got.hasText,
    `${vp.name}: a folder attached through the real 📎 Attach → Folder menu survives visibilitychange+pagehide and a reload`,
    JSON.stringify(got));
});
}

await r.block('21c-stop-editing-keeps-tags', async () => {
  const s = await openEditAt(390, 844);
  await addTagReal(s.page, 390, 'stopedittag');
  await s.page.click('.p3c-stop');
  await s.page.waitForTimeout(250);
  const got = await s.page.evaluate(() => DB.articles.find((x) => x.id === 'a1').tags);
  await s.close();
  r.check(got.includes('stopedittag') && got.includes('seed'),
    'at 390, a tag added then a real tap on the phone’s "✕ Stop editing" button — DB has the tag',
    JSON.stringify(got));
});

await r.block('21d-single-closes-with-tags', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); openNotePopup('a1', 'panel'); });
  await s.page.waitForTimeout(400);
  /* v04.74 — updated in place: the strip's tag box / version pills live
     behind ▾ Details now (closed by default, the owner's choice), so the
     real ▾ Details button is clicked first, exactly as the owner would. */
  await s.page.click('#p3 .pop-details-btn');
  await s.page.waitForTimeout(250);
  await s.page.click('#p3 .pop-meta-strip .tag-editor .tag-inp');
  await s.page.keyboard.type('singleclosetag');
  await s.page.keyboard.press('Enter');
  await s.page.waitForTimeout(250);
  const box = await s.page.locator('#p3-frame-modal [data-pf="close"]').boundingBox();
  if (box) await s.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await s.page.waitForTimeout(300);
  const got = await s.page.evaluate(() => DB.articles.find((x) => x.id === 'a1').tags);
  await s.close();
  r.check(!!box && got.includes('singleclosetag') && got.includes('seed'),
    'at 1440, in Single, a tag added then the frame’s real ✕ click — DB has the tag',
    JSON.stringify({ clicked: !!box, tags: got }));
});

/* I2: a merged remote change nobody touched HERE must never be overwritten
   by a stale local snapshot. Simulates the merge directly on DB (mergeDB()
   itself is proved elsewhere, in section 16) — what matters here is what
   _flushEd() does with the result. */
await r.block('21e-no-stale-overwrite-of-remote-change', async () => {
  const s = await openEditAt(1440, 900);
  const setup = await s.page.evaluate(() => ({ baselineOk: ST.eBaselineAid === 'a1' }));
  const stampBefore = await s.page.evaluate(() => DB.articles.find((x) => x.id === 'a1').updatedAt);
  /* v04.68 — a real merge reseeds the record-stamp baseline (_seedRecSnap,
     see syncNow/the snapshot listener); a simulated one must too, or the
     _save() sweep correctly reads this bare assignment as a LOCAL edit. */
  await s.page.evaluate(() => { DB.articles.find((x) => x.id === 'a1').tags = ['seed', 'remote']; if (typeof _seedRecSnap === 'function') _seedRecSnap(); });
  await s.page.evaluate(() => window._flushEd());
  await s.page.evaluate(() => window._flushEverythingOut());
  await s.page.waitForTimeout(250);
  const after = await s.page.evaluate(() => {
    const a = DB.articles.find((x) => x.id === 'a1');
    return { tags: a.tags, updatedAt: a.updatedAt };
  });
  await s.close();
  r.check(setup.baselineOk, 'setup: the baseline was seeded for a1 when editing began', JSON.stringify(setup));
  r.check(after.tags.includes('remote') && after.tags.includes('seed'),
    'a merged remote tag change nobody touched in THIS session survives _flushEd() then _flushEverythingOut()',
    JSON.stringify(after));
  r.check(after.updatedAt === stampBefore,
    'updatedAt was not re-stamped by a flush that committed nothing of its own',
    JSON.stringify({ stampBefore, after: after.updatedAt }));
});

await r.block('21f-no-phantom-stamp-on-noop-flush', async () => {
  const s = await openEditAt(1440, 900);
  const stampBefore = await s.page.evaluate(() => DB.articles.find((x) => x.id === 'a1').updatedAt);
  await s.page.evaluate(() => { window._flushEd(); window._flushEd(); });
  await s.page.waitForTimeout(100);
  const stampAfter = await s.page.evaluate(() => DB.articles.find((x) => x.id === 'a1').updatedAt);
  await s.close();
  r.check(stampBefore === stampAfter,
    'start editing, change nothing, run _flushEd() twice — updatedAt is unchanged',
    JSON.stringify({ stampBefore, stampAfter }));
});

/* Architect review of v04.56 (PR #81): saveArt() still did
   `a.folderIds=ST.efolders;a.tags=ST.etags` UNCONDITIONALLY, and it runs on
   every exit from a note (selArt() calls it) — so 21e's protection held for
   _flushEd() and broke one step later, the moment the note was actually
   closed. Same reproduction as 21e, carried one step further into saveArt(). */
await r.block('21g-saveArt-no-stale-overwrite-of-remote-change', async () => {
  const s = await openEditAt(1440, 900);
  const setup = await s.page.evaluate(() => ({ baselineOk: ST.eBaselineAid === 'a1' }));
  const stampBefore = await s.page.evaluate(() => DB.articles.find((x) => x.id === 'a1').updatedAt);
  await s.page.evaluate(() => {
    const a = DB.articles.find((x) => x.id === 'a1');
    a.tags = ['seed', 'remote'];
    a.folderIds = ['f1', 'f2'];
  });
  await s.page.evaluate(() => window._flushEd());
  const afterFlush = await s.page.evaluate(() => {
    const a = DB.articles.find((x) => x.id === 'a1');
    return { tags: a.tags, folderIds: a.folderIds };
  });
  await s.page.evaluate(() => window.saveArt());
  await s.page.waitForTimeout(150);
  const after = await s.page.evaluate(() => {
    const a = DB.articles.find((x) => x.id === 'a1');
    return { tags: a.tags, folderIds: a.folderIds, updatedAt: a.updatedAt };
  });
  await s.close();
  r.check(setup.baselineOk, 'setup: the baseline was seeded for a1 when editing began', JSON.stringify(setup));
  r.check(afterFlush.tags.includes('remote') && afterFlush.folderIds.includes('f2'),
    'setup: _flushEd() left the merged remote change alone (21e)', JSON.stringify(afterFlush));
  r.check(after.tags.includes('remote') && after.tags.includes('seed')
    && after.folderIds.includes('f1') && after.folderIds.includes('f2'),
    'saveArt() also leaves a merged remote tag/folder change nobody touched in THIS session alone (I2)',
    JSON.stringify(after));
  r.check(after.updatedAt === stampBefore,
    'saveArt() did not re-stamp updatedAt for fields it did not write',
    JSON.stringify({ stampBefore, after: after.updatedAt }));
});

/* The positive case still works: a field the user genuinely touched in this
   session wins whole-field, even though the SAME note also picked up an
   untouched remote change to both fields in the meantime. No per-tag merge
   is attempted — this is the documented rule, not a gap. */
await r.block('21h-saveArt-keeps-users-own-edit', async () => {
  const s = await openEditAt(1440, 900);
  await addTagReal(s.page, 1440, 'local');
  await s.page.evaluate(() => {
    const a = DB.articles.find((x) => x.id === 'a1');
    a.tags = ['seed', 'remote'];
    a.folderIds = ['f1', 'f2'];
  });
  await s.page.evaluate(() => window.saveArt());
  await s.page.waitForTimeout(150);
  const after = await s.page.evaluate(() => {
    const a = DB.articles.find((x) => x.id === 'a1');
    return { tags: a.tags, folderIds: a.folderIds };
  });
  await s.close();
  r.check(after.tags.includes('local') && after.tags.includes('seed') && !after.tags.includes('remote'),
    'a tag added through the real input this session still wins whole-field on saveArt(), even though the same note picked up an untouched remote tag change in the meantime',
    JSON.stringify(after));
  r.check(after.folderIds.includes('f1') && after.folderIds.includes('f2'),
    'folders were never touched in this session, so saveArt() leaves the untouched remote folder change alone',
    JSON.stringify(after));
});

/* ── 22. v04.57: pop-ups made alike, round (c2) — one formatting row, same
   buttons, same order, one line at every size ────────────────────────────
   _popFormatRowHTML(host,curA) builds the formatting row for both pop-ups,
   so every check here compares Single against Multi rather than trusting
   either in isolation — the same discipline section 20 already established
   for the metadata strip above this row. SIZES_22 adds 360 to the three
   VIEWPORTS sizes, since the issue's own table is measured at all four. */
const SIZES_22 = [{ name: '360', width: 360, height: 780 }, ...VIEWPORTS];
/* v04.80 — updated in place: 💾 Save moved from this row to the window bar's
   corner (owner: "the edit button could fit on the upper bar, even the save
   button, at the corner"), so neither order ends with 'save' any more. */
const ROW_ORDER_MOBILE = ['text', 'heads', 'lists', 'insert', 'sect'];
const ROW_ORDER_WIDE = ['text', 'heads', 'lists', 'insert', 'hist', 'tpl', 'find', 'sect'];

/* The ordered, visible data-tb list plus the geometry 22b needs, read off
   ONE pop-up's own row+strip in one pass — containerSel is `#fw-<aid>` for
   Multi or `#p3` for Single, exactly the convention stripSnapshot() (20a)
   already uses. */
async function rowSnapshot(page, containerSel) {
  return page.evaluate((containerSel) => {
    const host = document.querySelector(containerSel);
    const row = host ? host.querySelector('.pop-fmt-row') : null;
    if (!row) return null;
    const visible = (el) => el.getClientRects().length > 0;
    const kids = [...row.querySelectorAll('[data-tb]')].filter(visible);
    const items = kids.map((el) => el.getAttribute('data-tb'));
    const rects = kids.map((el) => el.getBoundingClientRect());
    const hostBox = host.getBoundingClientRect();
    const strip = host.querySelector('.pop-meta-strip');
    const stripLefts = strip
      ? [...strip.querySelectorAll('[data-ps]')].filter(visible).map((el) => el.getBoundingClientRect().left)
      : [];
    const stripInset = stripLefts.length ? Math.round(Math.min(...stripLefts) - hostBox.left) : null;
    const tops = rects.map((r) => Math.round(r.top + r.height / 2));
    const heights = rects.map((r) => Math.round(r.height));
    return {
      items,
      firstLeft: rects.length ? Math.round(rects[0].left - hostBox.left) : null,
      stripInset,
      /* v04.80 — Save is in row 1 now: none in this row, one in the bar */
      lastIsSave: !items.includes('save') && !!host.querySelector('.fw-hd [data-pf="save"]'),
      inLine: !!row.closest('.pop-details-line'),
      oneLine: tops.length ? Math.max(...tops) - Math.min(...tops) <= 6 : true,
      scrollWidth: Math.round(row.scrollWidth), clientWidth: Math.round(row.clientWidth),
      minHeight: heights.length ? Math.min(...heights) : null,
    };
  }, containerSel);
}
async function openBothRows(vpOpts) {
  const s = await openApp({ viewport: vpOpts, db: richDB() });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); showPane('p3'); });
  await s.page.waitForTimeout(300);
  await s.page.evaluate(() => openNotePopup('a1', 'float'));
  await s.page.waitForTimeout(400);
  const multi = await rowSnapshot(s.page, '#fw-a1');
  await s.page.evaluate(() => closeAllPopouts());
  await s.page.waitForTimeout(200);
  await s.page.evaluate(() => openNotePopup('a1', 'panel'));
  await s.page.waitForTimeout(400);
  const single = await rowSnapshot(s.page, '#p3');
  await s.close();
  return { multi, single };
}

for (const vp of SIZES_22) {
await r.block(`22a-same-row-${vp.name}`, async () => {
  const { multi, single } = await openBothRows({ width: vp.width, height: vp.height });
  const want = vp.width < 640 ? ROW_ORDER_MOBILE : ROW_ORDER_WIDE;
  const sameAsEachOther = !!multi && !!single && JSON.stringify(multi.items) === JSON.stringify(single.items);
  const matchesWant = JSON.stringify(multi?.items) === JSON.stringify(want);
  r.check(sameAsEachOther && matchesWant,
    `${vp.name}: Multi and Single show the identical ordered data-tb row, matching the order this size wants`,
    JSON.stringify({ multi: multi?.items, single: single?.items, want }));
});
}

for (const vp of SIZES_22) {
await r.block(`22b-one-line-same-inset-${vp.name}`, async () => {
  const { multi, single } = await openBothRows({ width: vp.width, height: vp.height });
  for (const [name, x] of [['Multi', multi], ['Single', single]]) {
    /* v04.81 — updated in place: with Details closed the row sits INSIDE the
       Details line, after 📦 where there is room — so it starts at the
       strip's inset only when it wrapped to the line's second line. */
    const insetOk = x && (x.inLine || (x.stripInset != null && x.firstLeft != null && Math.abs(x.firstLeft - x.stripInset) <= 2));
    const notClipped = !!x && x.scrollWidth <= x.clientWidth + 1;
    const tallEnough = vp.width >= 1200 || (!!x && x.minHeight != null && x.minHeight >= 37);
    r.check(!!x && x.oneLine && insetOk && x.lastIsSave && notClipped && tallEnough,
      `${vp.name} ${name}: the row is one line, starts at the strip's own inset, 💾 Save is in the window bar (not this row), nothing is clipped, and every control is ≥38px tall under 1200px`,
      JSON.stringify(x));
  }
});
}

/* The named-row content and real functional behaviour of the phone's folded
   `≡`/`+` menus — a fresh session per assertion (the 6p/20f lesson: a sticky
   popover left open by one assertion can silently intercept the next
   click). mode is 'float' (Multi) or 'panel' (Single); findId is each
   pop-up's own find-bar id (Multi: `fw-find-<aid>`; Single: Pane 3's own
   `p3-find`, since Single IS Pane 3 lifted out — see _findEls()). */
async function openPop390(mode) {
  const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
  await s.page.evaluate((mode) => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); showPane('p3'); openNotePopup('a1', mode); }, mode);
  await s.page.waitForTimeout(400);
  return s;
}
for (const [mode, label, findId] of [['float', 'Multi', 'fw-find-a1'], ['panel', 'Single', 'p3-find']]) {
await r.block(`22c-folded-actions-${mode}`, async () => {
  const containerSel = mode === 'float' ? '#fw-a1' : '#p3';
  const edSel = mode === 'float' ? '#fw-ed-a1' : '#ed';

  let namedLists, namedInsert;
  {
    const s = await openPop390(mode);
    await s.page.click(`${containerSel} .pop-fmt-row .eb-grp-btn[data-g="lists"]`);
    await s.page.waitForTimeout(250);
    namedLists = await s.page.evaluate(() => [...document.querySelectorAll('.eb-act')]
      .filter((el) => el.offsetParent).map((el) => el.textContent.trim()));
    await s.close();
  }
  {
    const s = await openPop390(mode);
    await s.page.click(`${containerSel} .pop-fmt-row .eb-grp-btn[data-g="insert"]`);
    await s.page.waitForTimeout(250);
    namedInsert = await s.page.evaluate(() => [...document.querySelectorAll('.eb-act')]
      .filter((el) => el.offsetParent).map((el) => el.textContent.trim()));
    await s.close();
  }
  const has = (list, word) => list.some((t) => t.includes(word));
  r.check(has(namedLists, 'Undo') && has(namedLists, 'Redo') && has(namedLists, 'Find') && has(namedInsert, 'Template'),
    `${label} at 390: a real click on ≡ shows named Undo/Redo/Find rows, and on + a named Template row`,
    JSON.stringify({ namedLists, namedInsert }));

  let findOk;
  {
    const s = await openPop390(mode);
    await s.page.click(`${containerSel} .pop-fmt-row .eb-grp-btn[data-g="lists"]`);
    await s.page.waitForTimeout(250);
    await s.page.locator('.eb-act', { hasText: 'Find' }).first().click();
    await s.page.waitForTimeout(250);
    findOk = await s.page.evaluate((findId) => {
      const el = document.getElementById(findId);
      return !!el && getComputedStyle(el).display !== 'none';
    }, findId);
    await s.close();
  }
  let undoOk;
  {
    const s = await openPop390(mode);
    await s.page.click(edSel);
    await s.page.keyboard.press('Control+End');
    await s.page.keyboard.type(' UNDOTESTTEXT');
    /* J221, updated in place: since v06.20 a phone typing in Single's text hides the formatting row behind the keyboard bar; its ⌃ "Done typing" brings the row back. */
    await s.page.waitForTimeout(150);
    if (await s.page.locator(`${containerSel} .pk-bar .pk-up`).isVisible()) { await s.page.click(`${containerSel} .pk-bar .pk-up`); await s.page.waitForTimeout(400); }
    await s.page.waitForTimeout(200);
    await s.page.click(`${containerSel} .pop-fmt-row .eb-grp-btn[data-g="lists"]`);
    await s.page.waitForTimeout(250);
    await s.page.locator('.eb-act', { hasText: 'Undo' }).first().dispatchEvent('mousedown');
    await s.page.waitForTimeout(250);
    const text = await s.page.evaluate((edSel) => document.querySelector(edSel)?.textContent || '', edSel);
    undoOk = !/UNDOTESTTEXT/.test(text);
    await s.close();
  }
  r.check(findOk && undoOk,
    `${label} at 390: a real click on Find opens that window's own find bar, and Undo after typing reverts the typing in that window's own editor`,
    JSON.stringify({ findOk, undoOk }));
});
}

/* Every function name (identifier before `(`) any visible onclick/
   onmousedown in the selector resolves to — the same shape the app's own
   handler-resolution sweep (section 2) uses to prove a handler is real,
   pointed here at "is the same handler reachable from BOTH shapes". */
async function collectFns(page, sel) {
  return page.evaluate((sel) => {
    const out = new Set();
    document.querySelectorAll(sel).forEach((el) => {
      if (!el.offsetParent) return;
      ['onclick', 'onmousedown'].forEach((at) => {
        const v = el.getAttribute(at);
        if (!v) return;
        [...v.matchAll(/([A-Za-z_$][\w$]*)\(/g)].forEach((m) => { if (m[1] !== 'event') out.add(m[1]); });
      });
    });
    return [...out];
  }, sel);
}
await r.block('22d-nothing-unreachable', async () => {
  const out = [];
  for (const [mode, label] of [['float', 'Multi'], ['panel', 'Single']]) {
    const containerSel = mode === 'float' ? '#fw-a1' : '#p3';
    const popSel = mode === 'float' ? '#fw-eb-pop' : '#eb-pop';

    const s1440 = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
    await s1440.page.evaluate((mode) => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
      window.render(); openNotePopup('a1', mode); }, mode);
    await s1440.page.waitForTimeout(400);
    const wideRow = await collectFns(s1440.page,
      `${containerSel} .pop-fmt-row [data-tb="tpl"],${containerSel} .pop-fmt-row [data-tb="find"],`
      + `${containerSel} .pop-fmt-row [data-tb="sect"],${containerSel} .pop-fmt-row [data-tb="save"]`);
    await s1440.page.click(`${containerSel} .pop-fmt-row .eb-grp-btn[data-g="hist"]`);
    await s1440.page.waitForTimeout(250);
    const histFns = await collectFns(s1440.page, `${popSel} button`);
    await s1440.close();
    const wideFns = [...new Set([...wideRow, ...histFns])];

    const s390 = await openPop390(mode);
    const narrowRow = await collectFns(s390.page,
      `${containerSel} .pop-fmt-row [data-tb="sect"],${containerSel} .pop-fmt-row [data-tb="save"]`);
    await s390.page.click(`${containerSel} .pop-fmt-row .eb-grp-btn[data-g="lists"]`);
    await s390.page.waitForTimeout(250);
    const listsFns = await collectFns(s390.page, `${popSel} button`);
    await s390.close();

    const s390b = await openPop390(mode);
    const narrowRowB = await collectFns(s390b.page,
      `${containerSel} .pop-fmt-row [data-tb="sect"],${containerSel} .pop-fmt-row [data-tb="save"]`);
    await s390b.page.click(`${containerSel} .pop-fmt-row .eb-grp-btn[data-g="insert"]`);
    await s390b.page.waitForTimeout(250);
    const insertFns = await collectFns(s390b.page, `${popSel} button`);
    await s390b.close();

    const narrowFns = new Set([...narrowRow, ...listsFns, ...narrowRowB, ...insertFns]);
    const missing = wideFns.filter((f) => !narrowFns.has(f));
    out.push({ label, wideFns, narrowFns: [...narrowFns], missing, ok: missing.length === 0 });
  }
  r.check(out.every((o) => o.ok),
    'every action reachable from the 1440 row (including the hist group’s own submenu) is reachable from the 390 row or its ≡/+ menus, in both pop-ups',
    JSON.stringify(out));
});

await r.block('22e-single-stays-editing-on-version-switch', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: richDB() });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); openNotePopup('a1', 'panel'); });
  await s.page.waitForTimeout(400);
  /* v04.74 — updated in place: the strip's tag box / version pills live
     behind ▾ Details now (closed by default, the owner's choice), so the
     real ▾ Details button is clicked first, exactly as the owner would. */
  await s.page.click('#p3 .pop-details-btn');
  await s.page.waitForTimeout(250);
  await s.page.click('#p3 .pop-meta-strip .ver-strip .ver-pill:not(.on):not(.ver-add)');
  await s.page.waitForTimeout(400);
  const after = await s.page.evaluate(() => ({
    noteModal: !!ST.noteModal, article: ST.article, editing: ST.editing,
    edText: document.getElementById('ed')?.textContent || '',
  }));
  await s.close();
  r.check(after.noteModal && after.article === 'a5' && after.editing === true && /v2/.test(after.edText),
    'clicking a version sibling’s pill inside Single hands it the sibling and stays in the pop-up, in edit mode, showing the sibling’s content',
    JSON.stringify(after));
});

/* ══ v04.59 — round (d1): THE SIDE PANELS, SAME SIDE, SAME PLACE ══════════
   Issue #85. Before this round: Single's Sidepane sat opposite the
   CONFIGURED Contents side always; Multi's sat opposite Contents only
   while Contents was actually drawn, else plain right — so a Multi
   window's Sidepane swung sides the instant a note crossed the 3-heading
   threshold that shows Contents. And Multi's panel started directly under
   the frame (measuring only `.fw-hd`), overlapping the title/strip/
   formatting row that Single's own `#p3h` stack was already excluded
   from. `_popPanelSides()`/`_popPanelTop()` are the one-function fixes;
   these checks measure the RESULT, not the functions by name. */
async function popPanelGeom(page, containerSel) {
  return page.evaluate((containerSel) => {
    const host = document.querySelector(containerSel);
    const hostRect = host.getBoundingClientRect();
    const mid = hostRect.left + hostRect.width / 2;
    const pin = document.getElementById('pin-panel');
    const toc = document.getElementById('toc-panel');
    const row = host.querySelector('.fw-tb.pop-fmt-row,.p3h-unified-tb.pop-fmt-row');
    const strip = host.querySelector('.pop-meta-strip');
    const box = (el) => (el && el.getClientRects().length)
      ? (({ left, top, right, bottom, width }) => ({ left: Math.round(left), top: Math.round(top),
          right: Math.round(right), bottom: Math.round(bottom), width: Math.round(width) }))(el.getBoundingClientRect())
      : null;
    const sideOf = (el) => { const b = box(el); return b ? ((b.left + b.right) / 2 < mid ? 'left' : 'right') : null; };
    return { pinSide: sideOf(pin), tocSide: sideOf(toc), pinBox: box(pin), tocBox: box(toc),
      rowBox: box(row), stripBox: box(strip), hasPin: !!pin, hasToc: !!toc };
  }, containerSel);
}
async function openPopupMeasured(vp, content) {
  const db = seedDB();
  if (content) db.articles[0].content = content;
  const s = await openApp({ viewport: vp, db });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); showPane('p3'); });
  await s.page.waitForTimeout(300);
  await s.page.evaluate(() => openNotePopup('a1', 'float'));
  await s.page.waitForTimeout(400);
  const multi = await popPanelGeom(s.page, '#fw-a1');
  await s.page.evaluate(() => closeAllPopouts());
  await s.page.waitForTimeout(200);
  await s.page.evaluate(() => openNotePopup('a1', 'panel'));
  await s.page.waitForTimeout(400);
  const single = await popPanelGeom(s.page, '#p3');
  await s.close();
  return { multi, single };
}
const HEADS_3 = '<h1>One</h1><p>a</p><h2>Two</h2><p>b</p><h3>Three</h3><p>c</p>';

for (const vp of [VIEWPORTS[1], VIEWPORTS[2]]) {
await r.block(`23a-same-side-${vp.name}`, async () => {
  const two = await openPopupMeasured(vp, null);       /* seedDB's a1: h1+h2, Contents hidden */
  const three = await openPopupMeasured(vp, HEADS_3);  /* h1+h2+h3, Contents showing */
  const sameSideBoth = two.multi.pinSide === two.single.pinSide && three.multi.pinSide === three.single.pinSide;
  const stableAcrossHeadings = two.multi.pinSide === three.multi.pinSide && two.single.pinSide === three.single.pinSide;
  const noOverlap = (g) => !g.pinBox || !g.tocBox || g.pinBox.right <= g.tocBox.left || g.tocBox.right <= g.pinBox.left;
  const opposite = (g) => g.hasToc && g.hasPin && g.pinSide !== g.tocSide && noOverlap(g);
  const oppositeOk = opposite(three.multi) && opposite(three.single);
  r.check(sameSideBoth && stableAcrossHeadings && oppositeOk,
    `${vp.name}: the Sidepane’s side is identical in Single and Multi, and does not change between a 2- and 3-heading note`,
    JSON.stringify({ twoHead: { multi: two.multi.pinSide, single: two.single.pinSide },
      threeHead: { multi: three.multi.pinSide, single: three.single.pinSide },
      threeHeadBoxes: { multi: { pin: three.multi.pinBox, toc: three.multi.tocBox },
        single: { pin: three.single.pinBox, toc: three.single.tocBox } } }));
});
}

for (const vp of [VIEWPORTS[1], VIEWPORTS[2]]) {
await r.block(`23b-same-top-${vp.name}`, async () => {
  const { multi, single } = await openPopupMeasured(vp, HEADS_3);
  const belowRow = (g) => (!g.pinBox || (g.rowBox && g.pinBox.top >= g.rowBox.bottom - 2))
    && (!g.tocBox || (g.rowBox && g.tocBox.top >= g.rowBox.bottom - 2));
  /* v04.81 — updated in place: closed, the row is inside the strip (the
     Details line), so "keeps the strip's width" applies only to a row that
     stands on its own; the panels must still start below the strip. */
  const inside = (g) => g.rowBox && g.stripBox && g.rowBox.top >= g.stripBox.top - 1 && g.rowBox.bottom <= g.stripBox.bottom + 1;
  const rowMatchesStrip = !multi.rowBox || !multi.stripBox || inside(multi) || Math.abs(multi.rowBox.width - multi.stripBox.width) <= 2;
  r.check(belowRow(multi) && belowRow(single) && rowMatchesStrip,
    `${vp.name}: both side panels start at/below the formatting row’s bottom edge in both pop-ups, and Multi’s row keeps the strip’s width`,
    JSON.stringify({ multi, single }));
});
}

for (const mode of ['float', 'panel']) {
await r.block(`23c-toggles-work-${mode}`, async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: (() => { const db = seedDB(); db.articles[0].content = HEADS_3; return db; })() });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); showPane('p3'); });
  await s.page.waitForTimeout(300);
  await s.page.evaluate((k) => openNotePopup('a1', k), mode);
  await s.page.waitForTimeout(400);
  const containerSel = mode === 'float' ? '#fw-a1' : '#p3';
  const before = await popPanelGeom(s.page, containerSel);
  const tocBtn = await s.page.locator(`${containerSel} .toc-side-btn`).boundingBox();
  if (tocBtn) await s.page.mouse.click(tocBtn.x + tocBtn.width / 2, tocBtn.y + tocBtn.height / 2);
  await s.page.waitForTimeout(250);
  const afterToc = await popPanelGeom(s.page, containerSel);
  const pinBtn = await s.page.locator(`${containerSel} .pin-side-btn`).boundingBox();
  if (pinBtn) await s.page.mouse.click(pinBtn.x + pinBtn.width / 2, pinBtn.y + pinBtn.height / 2);
  await s.page.waitForTimeout(250);
  const pinBelow = await s.page.evaluate(() => (DB.theme && DB.theme.pinPanelPos) === 'below');
  await s.close();
  const tocMoved = before.tocSide !== afterToc.tocSide;
  const pinMoved = before.pinSide !== afterToc.pinSide;
  r.check(!!tocBtn && !!pinBtn && tocMoved && pinMoved && pinBelow,
    `${mode === 'float' ? 'Multi' : 'Single'}: a real click on Contents’ side toggle moves both panels, and the Sidepane’s own ⬇/◫ toggle moves it too`,
    JSON.stringify({ before: { pin: before.pinSide, toc: before.tocSide },
      afterToc: { pin: afterToc.pinSide, toc: afterToc.tocSide }, pinBelow }));
});
}

for (const mode of ['float', 'panel']) {
await r.block(`23d-pin-without-tabs-${mode}`, async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); showPane('p3'); });
  await s.page.waitForTimeout(300);
  await s.page.evaluate((k) => openNotePopup('a1', k), mode);
  await s.page.waitForTimeout(400);
  const containerSel = mode === 'float' ? '#fw-a1' : '#p3';
  const addBtn = await s.page.locator(`${containerSel} .pin-add-btn`).boundingBox();
  if (addBtn) await s.page.mouse.click(addBtn.x + addBtn.width / 2, addBtn.y + addBtn.height / 2);
  await s.page.waitForTimeout(250);
  const opened = await s.page.evaluate(() => document.getElementById('tab-picker')?.classList.contains('open') === true
    && document.getElementById('tab-picker')?.dataset.mode === 'pin');
  await s.page.fill('#tp-inp', 'Seeded note two').catch(() => {});
  await s.page.waitForTimeout(200);
  const row = await s.page.locator('#tp-list .tp-it').first().boundingBox().catch(() => null);
  if (row) await s.page.mouse.click(row.x + row.width / 2, row.y + row.height / 2);
  await s.page.waitForTimeout(300);
  const res = await s.page.evaluate(() => ({ pinTabIds: (DB.theme && DB.theme.pinTabIds) || [],
    cardShown: (document.getElementById('pin-panel')?.textContent || '').includes('Seeded note two') }));
  await s.close();
  r.check(!!addBtn && opened && !!row && res.pinTabIds.includes('a2') && res.cardShown,
    `${mode === 'float' ? 'Multi' : 'Single'}: a real click on 📌 Pin a note…, then search and pick a2, adds it to DB.theme.pinTabIds and shows its card`,
    JSON.stringify({ addBtnFound: !!addBtn, opened, rowFound: !!row, res }));
});
}

await r.block('23e-pin-empty-text-true', async () => {
  const sM = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  await sM.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); showPane('p3'); openNotePopup('a1', 'float'); });
  await sM.page.waitForTimeout(400);
  const multiTxt = await sM.page.evaluate(() => document.querySelector('#pin-panel .pin-empty')?.textContent || '');
  await sM.close();
  const sS = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  await sS.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); showPane('p3'); openNotePopup('a1', 'panel'); });
  await sS.page.waitForTimeout(400);
  const singleTxt = await sS.page.evaluate(() => document.querySelector('#pin-panel .pin-empty')?.textContent || '');
  await sS.close();
  r.check(multiTxt.length > 0 && !/tab/i.test(multiTxt) && /pin a note/i.test(multiTxt),
    'Multi’s empty Sidepane text names 📌 Pin a note… and never mentions tabs (Single may — it has a tab bar)',
    JSON.stringify({ multiTxt, singleTxt }));
});

for (const mode of ['float', 'panel']) {
await r.block(`23f-phone-${mode}`, async () => {
  const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
  await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; ST.editing = false;
    window.render(); showPane('p3'); });
  await s.page.waitForTimeout(300);
  await s.page.evaluate((k) => openNotePopup('a1', k), mode);
  await s.page.waitForTimeout(500);
  const noPanel = await s.page.evaluate(() => !document.getElementById('pin-panel') && !document.getElementById('toc-panel'));
  const dotsSel = mode === 'float' ? '#fw-col-wrap-a1 .et' : '#ed-col-btn';
  const dotsBtn = await s.page.locator(dotsSel).boundingBox();
  let pinReachable = false, pinRowFound = false;
  if (dotsBtn) {
    await s.page.mouse.click(dotsBtn.x + dotsBtn.width / 2, dotsBtn.y + dotsBtn.height / 2);
    await s.page.waitForTimeout(250);
    const pinRow = await s.page.locator('#edcol-pop button:has-text("Pin a note")').boundingBox().catch(() => null);
    pinRowFound = !!pinRow;
    if (pinRow) {
      await s.page.mouse.click(pinRow.x + pinRow.width / 2, pinRow.y + pinRow.height / 2);
      await s.page.waitForTimeout(250);
      pinReachable = await s.page.evaluate(() => document.getElementById('tab-picker')?.classList.contains('open') === true);
    }
  }
  await s.close();
  r.check(noPanel && !!dotsBtn && pinRowFound && pinReachable,
    `phone: the ${mode === 'float' ? 'Multi' : 'Single'} pop-up draws no side panel, and 📌 Pin a note… is reachable via a real click on ⋯`,
    JSON.stringify({ noPanel, dotsFound: !!dotsBtn, pinRowFound, pinReachable }));
});
}

/* ── 24. v04.60: Contents lists a heading's words, not its chrome ──────────
   _tocScan() read textContent, which in an editor includes the ⠿ grip and
   ▼ arrow _edColInit() injects at the front of every h1–h4 — Single's
   Contents read "⠿▼One". Both pop-ups, where Contents is drawn. */
for (const mode of ['panel', 'float']) {
await r.block(`24a-toc-text-${mode}`, async () => {
  const db = seedDB(); db.articles[0].content = '<h1>One</h1><p>a</p><h2>Two</h2><p>b</p><h2>Three</h2><p>c</p>';
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
  await s.page.evaluate((m) => openNotePopup('a1', m), mode); await s.page.waitForTimeout(900);
  const items = await s.page.evaluate(() => [...document.querySelectorAll('#toc-panel .toc-item')].map((e) => e.textContent.trim()));
  await s.close();
  r.check(JSON.stringify(items) === JSON.stringify(['One', 'Two', 'Three']),
    `${mode === 'panel' ? 'Single' : 'Multi'}: Contents lists the headings' own words, with no ⠿/▼ chrome`, JSON.stringify(items));
});
}

/* ── 25. v04.61 — spreadsheet round 2a: fill handle, frozen top row, cell
   borders. Every check drives the real handle/button/menu — page.mouse for
   a mouse drag, a real touch sequence through CDP Input.dispatchTouchEvent
   (harness.mjs's touchDrag(), needs openApp({hasTouch:true})) for a touch
   one — never the fill/border functions directly and never a synthesized
   event (the ⚙ Backup & Restore lesson in CLAUDE.md: that proves the
   function works, not that the owner can reach it). Reuses sgInsertViaMenu/
   sgCell/sgEditA1/sgStored from section 17 above. */
function sgCenter(box) { return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; }
async function sgType(page, root, r, c, text) {
  await page.click(sgCell(root, r, c));
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}
async function sgSelectRange(page, root, r1, c1, r2, c2) {
  const b1 = sgCenter(await (await page.$(sgCell(root, r1, c1))).boundingBox());
  const b2 = sgCenter(await (await page.$(sgCell(root, r2, c2))).boundingBox());
  await page.mouse.move(b1.x, b1.y);
  await page.mouse.down();
  await page.mouse.move(b2.x, b2.y, { steps: 5 });
  await page.mouse.up();
}
/* sgCell(root,...) already appends ` .sgx` itself (see section 17 above) —
   these helpers that query the .sgx element directly (the fill handle, the
   toolbar buttons, ._sg) take that full `${root} .sgx` selector instead,
   built once per block as `sgx`. */
async function sgFillHandleBox(page, sgx) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel + ' .sg-fill'); if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, hidden: el.hidden };
  }, sgx);
}
async function sgDragFillMouse(page, root, sgx, targetR, targetC) {
  const fh = await sgFillHandleBox(page, sgx);
  const start = { x: fh.x + fh.w / 2, y: fh.y + fh.h / 2 };
  const end = sgCenter(await (await page.$(sgCell(root, targetR, targetC))).boundingBox());
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move((start.x + end.x) / 2, (start.y + end.y) / 2, { steps: 4 });
  await page.mouse.move(end.x, end.y, { steps: 4 });
  await page.mouse.up();
}
async function sgCellText(page, root, r, c) { return page.textContent(sgCell(root, r, c)); }
async function sgOpenBordersMenu(page, sgx) {
  await page.click(`${sgx} button[data-a="bd"]`);
  await page.waitForTimeout(150);
}

const FILL_SIZES = [{ name: '1440', width: 1440, height: 900 }, { name: '820', width: 820, height: 1180 }];
for (const vp of FILL_SIZES) {
await r.block(`25a-fill-mouse-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 0, 0, '1'); await sgType(page, root, 1, 0, '2');
  await sgType(page, root, 0, 1, 'Item 1');
  await sgType(page, root, 0, 2, '=A1*2');
  await sgType(page, root, 0, 3, '7');
  await sgType(page, root, 6, 0, '10'); await sgType(page, root, 6, 1, '20');

  await sgSelectRange(page, root, 0, 0, 1, 0);
  await sgDragFillMouse(page, root, sgx, 5, 0);
  const colA = []; for (let r2 = 0; r2 <= 5; r2++) colA.push(await sgCellText(page, root, r2, 0));
  r.check(JSON.stringify(colA) === JSON.stringify(['1', '2', '3', '4', '5', '6']),
    `${vp.name}: dragging the fill handle down continues a numeric series (1,2 → 3,4,5,6)`, colA.join(','));

  await page.click(sgCell(root, 0, 1));
  await sgDragFillMouse(page, root, sgx, 4, 1);
  const colB = []; for (let r2 = 0; r2 <= 4; r2++) colB.push(await sgCellText(page, root, r2, 1));
  r.check(JSON.stringify(colB) === JSON.stringify(['Item 1', 'Item 2', 'Item 3', 'Item 4', 'Item 5']),
    `${vp.name}: a trailing number in text counts up, keeping the prefix (Item 1 → Item 2…Item 5)`, colB.join(','));

  await page.click(sgCell(root, 0, 2));
  await sgDragFillMouse(page, root, sgx, 4, 2);
  const colC = []; for (let r2 = 0; r2 <= 4; r2++) colC.push(await sgCellText(page, root, r2, 2));
  const rawsC = await page.evaluate((sel) => {
    const st = document.querySelector(sel)._sg.state();
    const out = []; for (let r2 = 0; r2 <= 4; r2++) out.push(st.cells[r2 + ',2'] ? st.cells[r2 + ',2'].raw : null);
    return out;
  }, sgx);
  r.check(JSON.stringify(colC) === JSON.stringify(['2', '4', '6', '8', '10']) && rawsC[4] === '=A5*2',
    `${vp.name}: a formula fills shifted relatively, with correct values (=A1*2 → =A2*2…=A5*2, values 2,4,6,8,10)`,
    colC.join(',') + ' · ' + JSON.stringify(rawsC));

  await page.click(sgCell(root, 0, 3));
  await sgDragFillMouse(page, root, sgx, 4, 3);
  const colD = []; for (let r2 = 0; r2 <= 4; r2++) colD.push(await sgCellText(page, root, r2, 3));
  r.check(JSON.stringify(colD) === JSON.stringify(['7', '7', '7', '7', '7']),
    `${vp.name}: a single plain number is copied, not incremented (7 → 7,7,7,7,7)`, colD.join(','));

  /* Added in Architect review (v04.61): a MIXED source — text then a
     formula — repeats as a pattern, and its formula must still shift. The
     first cut copied `=A2` verbatim into every repeat. */
  await sgType(page, root, 0, 4, 'x'); await sgType(page, root, 1, 4, '=A2');
  await sgSelectRange(page, root, 0, 4, 1, 4);
  await sgDragFillMouse(page, root, sgx, 5, 4);
  const colE = []; for (let r2 = 0; r2 <= 5; r2++) colE.push(await sgCellText(page, root, r2, 4));
  const rawsE = await page.evaluate((sel) => {
    const st = document.querySelector(sel)._sg.state();
    const out = []; for (let r2 = 0; r2 <= 5; r2++) out.push(st.cells[r2 + ',4'] ? st.cells[r2 + ',4'].raw : null);
    return out;
  }, sgx);
  r.check(JSON.stringify(rawsE) === JSON.stringify(['x', '=A2', 'x', '=A4', 'x', '=A6'])
    && JSON.stringify(colE) === JSON.stringify(['x', '2', 'x', '4', 'x', '6']),
    `${vp.name}: a formula inside a mixed source still shifts as the pattern repeats (x,=A2 → x,=A4,x,=A6; values 2,4,6)`,
    JSON.stringify(rawsE) + ' · ' + colE.join(','));

  await sgSelectRange(page, root, 6, 0, 6, 1);
  await sgDragFillMouse(page, root, sgx, 6, 2);
  const rightVal = await sgCellText(page, root, 6, 2);
  r.check(rightVal === '30', `${vp.name}: dragging the fill handle right also continues a numeric series (10,20 → 30)`, rightVal);

  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  const afterUndo = await sgCellText(page, root, 6, 2);
  r.check(afterUndo === '', `${vp.name}: one Ctrl+Z restores the whole fill (the right-fill's 30 is gone after one undo)`, JSON.stringify(afterUndo));

  await page.evaluate(() => { _flushEd(); persist(); });
  const stored = await sgStored(page);
  r.check(/>6</.test(stored) && /Item 5/.test(stored) && />10</.test(stored),
    `${vp.name}: after saving, .sg-static in a.content carries the filled values`, stored.length);

  await page.waitForTimeout(400);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__appBooted === true);
  await page.evaluate(() => selArt('a1'));
  await page.waitForTimeout(400);
  const reloadedA5 = await page.textContent(sgCell('#p3c', 5, 0));
  const reloadedD4 = await page.textContent(sgCell('#p3c', 4, 3));
  r.check(reloadedA5 === '6' && reloadedD4 === '7', `${vp.name}: after a reload the filled values are still there`, `${reloadedA5} ${reloadedD4}`);

  r.check(s.errors.length === 0, `${vp.name}: no page errors during any of the fill operations`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

const TOUCH_SIZES = [{ name: '390', width: 390, height: 844 }, { name: '820', width: 820, height: 1180 }];
for (const vp of TOUCH_SIZES) {
await r.block(`25b-fill-touch-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB(), hasTouch: true });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 0, 0, '9');
  await page.click(sgCell(root, 0, 0)); // reselect A1 (Enter after typing moved the active cell down)

  const fh = await sgFillHandleBox(page, sgx);
  r.check(!!fh && fh.w >= 32 && fh.h >= 32, `${vp.name}: the fill handle's touch hit box is at least 32×32px`, JSON.stringify(fh));

  const start = { x: fh.x + fh.w / 2, y: fh.y + fh.h / 2 };
  const endBox = await (await page.$(sgCell(root, 4, 0))).boundingBox();
  const end = sgCenter(endBox);
  await touchDrag(page, [start, { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }, end]);
  await page.waitForTimeout(200);
  const col = []; for (let r2 = 0; r2 <= 4; r2++) col.push(await sgCellText(page, root, r2, 0));
  r.check(JSON.stringify(col) === JSON.stringify(['9', '9', '9', '9', '9']),
    `${vp.name}: a real touch drag on the handle fills down`, col.join(','));

  /* A real touch tap on an already-selected, already-active cell still
     starts editing (existing behaviour, gated on lastPtr==='touch') — the
     handle's hit box must not have swallowed it. Two taps: the first makes
     the cell the sole active selection via touch (arming lastPtr), the
     second is the one that must start editing. */
  const cellBox = sgCenter(await (await page.$(sgCell(root, 2, 1))).boundingBox());
  await touchDrag(page, [cellBox]);
  await page.waitForTimeout(80);
  await touchDrag(page, [cellBox]);
  await page.waitForTimeout(80);
  const editing = await page.evaluate((sel) => document.querySelector(sel)._sg.editing(), sgx);
  r.check(editing === true, `${vp.name}: a touch tap on the already-selected active cell still starts editing`, editing);

  r.check(s.errors.length === 0, `${vp.name}: no page errors during the touch fill`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

const FREEZE_SIZES = [{ name: '390', width: 390, height: 844 }, { name: '820', width: 820, height: 1180 }, { name: '1440', width: 1440, height: 900 }];
for (const vp of FREEZE_SIZES) {
await r.block(`25c-freeze-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 0, 0, 'R1');
  await sgType(page, root, 4, 0, 'R5');
  /* grow the sheet well past what fits in .sg-gw's ~460px max-height, so
     the round-200px scroll below is a real scroll, not a no-op on a sheet
     short enough to show every row already. */
  await page.click(sgCell(root, 11, 0));
  for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowDown');

  const frzBtn = await page.$(`${sgx} button[data-a="frz"]`);
  await frzBtn.scrollIntoViewIfNeeded();
  await frzBtn.click();
  await page.waitForTimeout(150);
  const frzOn = await page.evaluate((sel) => document.querySelector(sel)._sg.state().frz, sgx);
  r.check(frzOn === 1, `${vp.name}: clicking the real ❄ Freeze top row button sets frz:1`, frzOn);

  const gwBox = await (await page.$(`${sgx} .sg-gw`)).boundingBox();
  await page.mouse.move(gwBox.x + gwBox.width / 2, gwBox.y + gwBox.height / 2);
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(150);
  const row1Check = await page.evaluate((sel) => {
    const gw = document.querySelector(sel + ' .sg-gw');
    const td = document.querySelector(sel + ' td[data-r="0"][data-c="0"]');
    const r = td.getBoundingClientRect(), g = gw.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    return { top: r.top, gwTop: g.top, scrollTop: gw.scrollTop, hitIsRow1: hit === td || td.contains(hit), topWithinPane: r.top >= g.top - 1 };
  }, sgx);
  r.check(row1Check.scrollTop > 0 && row1Check.hitIsRow1 && row1Check.topWithinPane,
    `${vp.name}: after scrolling 200px, row 1 stays fully visible under the header and isn't covered by anything else`,
    JSON.stringify(row1Check));

  await page.evaluate(() => { _flushEd(); persist(); });
  await page.waitForTimeout(300);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__appBooted === true);
  await page.evaluate(() => selArt('a1'));
  await page.waitForTimeout(400);
  const readFrz = await page.evaluate(() => {
    const el = document.querySelector('#p3c .sgx'); if (!el || !el._sg) return null;
    return { frz: el._sg.state().frz, cls: document.querySelector('#p3c .sgx .sg-g').className };
  });
  r.check(readFrz && readFrz.frz === 1 && /\bsg-frz\b/.test(readFrz.cls),
    `${vp.name}: after saving, reloading and opening in the read view, the sheet is still frozen`, JSON.stringify(readFrz));

  await page.evaluate(() => startEdit());
  await page.waitForTimeout(400);
  await page.click(sgCell(root, 5, 0));
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(100);
  const row2Check = await page.evaluate((sel) => {
    const gw = document.querySelector(sel + ' .sg-gw');
    const td = document.querySelector(sel + ' td[data-r="1"][data-c="0"]');
    const r = td.getBoundingClientRect(), g = gw.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    return { hitIsRow2: hit === td || td.contains(hit), top: r.top, gwTop: g.top };
  }, sgx);
  r.check(row2Check.hitIsRow2 && row2Check.top >= row2Check.gwTop - 1,
    `${vp.name}: arrowing up from row 6 to row 2 leaves row 2 fully visible, not hidden under the frozen row 1`,
    JSON.stringify(row2Check));

  const frzBtn2 = await page.$(`${sgx} button[data-a="frz"]`);
  await frzBtn2.scrollIntoViewIfNeeded();
  await frzBtn2.click();
  await page.waitForTimeout(150);
  await page.mouse.move(gwBox.x + gwBox.width / 2, gwBox.y + gwBox.height / 2);
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(150);
  const afterOff = await page.evaluate((sel) => {
    const gw = document.querySelector(sel + ' .sg-gw');
    const td = document.querySelector(sel + ' td[data-r="0"][data-c="0"]');
    const r = td.getBoundingClientRect(), g = gw.getBoundingClientRect();
    return { frz: document.querySelector(sel)._sg.state().frz, top: r.top, gwTop: g.top };
  }, sgx);
  r.check(!afterOff.frz && afterOff.top < afterOff.gwTop - 1,
    `${vp.name}: toggling freeze off lets row 1 scroll away again`, JSON.stringify(afterOff));

  r.check(s.errors.length === 0, `${vp.name}: no page errors while testing freeze`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

const BORDER_SIZES = [{ name: '390', width: 390, height: 844 }, { name: '820', width: 820, height: 1180 }, { name: '1440', width: 1440, height: 900 }];
for (const vp of BORDER_SIZES) {
await r.block(`25d-borders-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';

  await sgSelectRange(page, root, 1, 1, 2, 2); // B2:C3
  await sgOpenBordersMenu(page, sgx);
  await page.click('#sg-menu button[data-m="bdAll"]');
  await page.waitForTimeout(150);
  const allSides = await page.evaluate((sel) => {
    const out = [];
    for (const [r2, c2] of [[1, 1], [1, 2], [2, 1], [2, 2]]) {
      const td = document.querySelector(`${sel} td[data-r="${r2}"][data-c="${c2}"]`);
      const cs = getComputedStyle(td);
      out.push([cs.borderTopWidth, cs.borderBottomWidth, cs.borderLeftWidth, cs.borderRightWidth]);
    }
    return out;
  }, sgx);
  r.check(allSides.every((w) => w.every((x) => parseFloat(x) > 0)),
    `${vp.name}: All borders on B2:C3 gives all four cells non-zero computed borders on all four sides`, JSON.stringify(allSides));

  await sgSelectRange(page, root, 1, 1, 2, 2);
  await sgOpenBordersMenu(page, sgx);
  await page.click('#sg-menu button[data-m="bdOut"]');
  await page.waitForTimeout(150);
  const outLetters = await page.evaluate((sel) => {
    const st = document.querySelector(sel)._sg.state();
    return { tl: st.cells['1,1']?.bd, tr: st.cells['1,2']?.bd, bl: st.cells['2,1']?.bd, br: st.cells['2,2']?.bd };
  }, sgx);
  r.check(outLetters.tl === 'tl' && outLetters.tr === 'tr' && outLetters.bl === 'bl' && outLetters.br === 'br',
    `${vp.name}: Outside borders gives each corner cell the right two letters`, JSON.stringify(outLetters));

  await page.click(sgCell(root, 1, 1));
  const ring = await page.evaluate((sel) => getComputedStyle(document.querySelector(`${sel} td[data-r="1"][data-c="1"]`)).boxShadow, sgx);
  r.check(/inset/.test(ring) && ring !== 'none', `${vp.name}: the active-cell ring still paints on a bordered cell`, ring);

  await page.evaluate(() => { _flushEd(); persist(); });
  const stored = await sgStored(page);
  r.check(/border-top|border-bottom|border-left|border-right/.test(stored),
    `${vp.name}: the saved .sg-static <td>s carry border styles`, /border-/.test(stored));

  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  const afterUndo = await page.evaluate((sel) => {
    const st = document.querySelector(sel)._sg.state();
    return { tl: st.cells['1,1']?.bd, tr: st.cells['1,2']?.bd };
  }, sgx);
  r.check(afterUndo.tl === 'tblr' && afterUndo.tr === 'tblr',
    `${vp.name}: one Ctrl+Z undoes one menu choice (back to All borders' tblr)`, JSON.stringify(afterUndo));

  /* survives a sort: border a single cell that also carries the value being
     sorted, so the check can find it again wherever it lands. */
  await sgType(page, root, 0, 0, '3'); await sgType(page, root, 1, 0, '1'); await sgType(page, root, 2, 0, '2');
  await page.click(sgCell(root, 2, 0)); // the cell holding "2"
  await sgOpenBordersMenu(page, sgx);
  await page.click('#sg-menu button[data-m="bdAll"]');
  await page.waitForTimeout(100);
  await page.click(sgCell(root, 2, 0));
  const sortBtn = await page.$(`${sgx} button[data-a="sortA"]`);
  await sortBtn.scrollIntoViewIfNeeded();
  await sortBtn.click();
  await page.waitForTimeout(150);
  const afterSort = await page.evaluate((sel) => {
    const st = document.querySelector(sel)._sg.state();
    const vals = [0, 1, 2].map((r2) => st.cells[r2 + ',0']?.raw);
    const bdRow = vals.indexOf('2');
    return { vals, bd: st.cells[bdRow + ',0']?.bd };
  }, sgx);
  r.check(afterSort.vals[0] === '1' && afterSort.bd === 'tblr',
    `${vp.name}: the border survives a sort, still on the cell holding "2" wherever it landed`, JSON.stringify(afterSort));

  /* survives insert-row-above: the bordered "2" cell shifts down by one. */
  const rowWithTwo = await page.evaluate((sel) => {
    const st = document.querySelector(sel)._sg.state();
    for (let r2 = 0; r2 <= 2; r2++) if (st.cells[r2 + ',0']?.raw === '2') return r2;
    return -1;
  }, sgx);
  await page.click(sgCell(root, rowWithTwo, 0));
  const rcBtn = await page.$(`${sgx} button[data-a="rc"]`);
  await rcBtn.scrollIntoViewIfNeeded();
  await rcBtn.click();
  await page.waitForTimeout(100);
  await page.click('#sg-menu button[data-m="insRowA"]');
  await page.waitForTimeout(150);
  const afterIns = await page.evaluate(({ sel, expectRow }) => {
    const st = document.querySelector(sel)._sg.state();
    return { raw: st.cells[expectRow + ',0']?.raw, bd: st.cells[expectRow + ',0']?.bd };
  }, { sel: sgx, expectRow: rowWithTwo + 1 });
  r.check(afterIns.raw === '2' && afterIns.bd === 'tblr',
    `${vp.name}: the border survives inserting a row above it (shifts down with its cell)`, JSON.stringify(afterIns));

  /* survives copy/paste */
  await page.click(sgCell(root, rowWithTwo + 1, 0));
  await page.keyboard.press('Control+c');
  await page.click(sgCell(root, 8, 3));
  await page.keyboard.press('Control+v');
  await page.waitForTimeout(150);
  const afterPaste = await page.evaluate((sel) => document.querySelector(sel)._sg.state().cells['8,3']?.bd, sgx);
  r.check(afterPaste === 'tblr', `${vp.name}: the border survives a copy/paste`, afterPaste);

  const bdBtn2 = await page.$(`${sgx} button[data-a="bd"]`);
  await bdBtn2.scrollIntoViewIfNeeded();
  await bdBtn2.click();
  await page.waitForTimeout(150);
  const menuRect = await page.evaluate(() => {
    const m = document.getElementById('sg-menu');
    const r2 = m.getBoundingClientRect();
    return { left: r2.left, top: r2.top, right: r2.right, bottom: r2.bottom, vw: innerWidth, vh: innerHeight };
  });
  r.check(menuRect.left >= 0 && menuRect.top >= 0 && menuRect.right <= menuRect.vw && menuRect.bottom <= menuRect.vh,
    `${vp.name}: the Borders menu's bounding box lies fully inside the viewport`, JSON.stringify(menuRect));

  r.check(s.errors.length === 0, `${vp.name}: no page errors while testing borders`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

/* Rewritten in Architect review (v04.61). The first version edited a
   DIFFERENT cell and saved, which passed on v04.60 too: the old tidy(k) only
   ever runs on the key being written, so a border-only cell elsewhere was
   never at risk. The two real losses the allow-list tidy() caused, and that
   this round's _sgCellHasContent() fixes, are driven here instead:
   (a) a real Delete on a cell holding content AND a border (or an unknown
       key) tidied the whole cell away, border included;
   (b) a bordered EMPTY cell beyond the last value fell outside the saved
       .sg-static snapshot, because the used-range scan only counted raw/bg. */
await r.block('25e-nothing-dropped', async () => {
  const db = seedDB();
  const sgEsc = (x) => x.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const data = { v: 1, rows: 8, cols: 8, colW: {}, cells: {
    '0,0': { raw: 'keep', bd: 'tblr' }, '1,0': { raw: 'gone', zz: 1 }, '0,1': { raw: 'v' }, '3,4': { bd: 'b' } } };
  db.articles[0].content = '<p>Before</p><div class="sgx" contenteditable="false" data-sg="' + sgEsc(JSON.stringify(data)) + '"></div><p>After</p>';
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
  const { page } = s;
  await page.evaluate(() => selArt('a1'));
  await page.waitForTimeout(300);
  await page.evaluate(() => startEdit());
  await page.waitForTimeout(400);
  const root = '#ed', sgx = '#ed .sgx';

  await page.click(sgCell(root, 0, 0)); await page.keyboard.press('Delete');
  await page.click(sgCell(root, 1, 0)); await page.keyboard.press('Delete');
  await page.waitForTimeout(150);
  const live = await page.evaluate((sel) => { const c = document.querySelector(sel)._sg.state().cells; return { a1: c['0,0'], a2: c['1,0'] }; }, sgx);
  r.check(live.a1 && live.a1.bd === 'tblr' && !live.a1.raw,
    'a real Delete on a cell with content AND a border clears the content and keeps the border (live state)', JSON.stringify(live.a1));
  r.check(live.a2 && live.a2.zz === 1 && !live.a2.raw,
    'a real Delete on a cell with content and an unknown property keeps that property (live state)', JSON.stringify(live.a2));

  await page.evaluate(() => { _flushEd(); persist(); });
  const stored = await sgStored(page);
  const m = /data-sg="([^"]*)"/.exec(stored);
  const parsed = m ? JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&')) : null;
  r.check(parsed && parsed.cells['0,0']?.bd === 'tblr' && parsed.cells['1,0']?.zz === 1,
    'after saving, both cells are still in the stored sheet (border and unknown property)',
    JSON.stringify(parsed && { a1: parsed.cells['0,0'], a2: parsed.cells['1,0'] }));

  const snap = await page.evaluate((html) => {
    const d = document.createElement('div'); d.innerHTML = html;
    const t = d.querySelector('.sg-static'); if (!t) return null;
    const rows = t.querySelectorAll('tr'); const r4 = rows[3];
    const td = r4 ? r4.children[4] : null;
    return { rows: rows.length, cols: rows[0] ? rows[0].children.length : 0, e4: td ? td.getAttribute('style') : null };
  }, stored);
  r.check(snap && snap.rows >= 4 && snap.cols >= 5 && /border-bottom/.test(snap.e4 || ''),
    'a bordered EMPTY cell beyond the last value (E4) is inside the saved .sg-static snapshot, with its border', JSON.stringify(snap));

  await page.click(sgCell(root, 2, 2));
  await page.keyboard.type('x');
  await page.keyboard.press('Enter');
  await page.click(sgCell(root, 2, 2));
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  const tidied = await page.evaluate((sel) => document.querySelector(sel)._sg.state().cells['2,2'], sgx);
  r.check(tidied === undefined, 'an empty {raw:\'\'} cell (typed, then cleared back to empty) is still tidied away', JSON.stringify(tidied));

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

const MULTI_SIZES = [{ name: '1440', width: 1440, height: 900 }, { name: '820', width: 820, height: 1180 }];
for (const vp of MULTI_SIZES) {
await r.block(`25f-multi-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  const { page } = s;
  await page.evaluate(() => popOutNote('a1'));
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const ed = document.getElementById('fw-ed-a1'); ed.focus();
    const r2 = document.createRange(); r2.selectNodeContents(ed); r2.collapse(false);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r2);
  });
  const inserted = await sgInsertViaMenu(page, '#fw-a1');
  const root = '#fw-ed-a1', sgx = '#fw-ed-a1 .sgx';
  r.check(inserted && await page.evaluate((sel) => !!document.querySelector(sel), sgx),
    `${vp.name}: a sheet mounts inside Multi's own .fw-ed`, inserted);

  await sgType(page, root, 0, 0, '5');
  await page.click(sgCell(root, 0, 0));
  await sgDragFillMouse(page, root, sgx, 3, 0);
  const filled = []; for (let r2 = 0; r2 <= 3; r2++) filled.push(await sgCellText(page, root, r2, 0));
  r.check(JSON.stringify(filled) === JSON.stringify(['5', '5', '5', '5']), `${vp.name}: Multi — a real handle drag fills down`, filled.join(','));

  await sgSelectRange(page, root, 1, 1, 1, 1);
  await sgOpenBordersMenu(page, sgx);
  await page.click('#sg-menu button[data-m="bdAll"]');
  await page.waitForTimeout(150);
  const bd = await page.evaluate((sel) => document.querySelector(sel)._sg.state().cells['1,1']?.bd, sgx);
  r.check(bd === 'tblr', `${vp.name}: Multi — a real Borders ▾ click takes a border`, bd);

  const frzBtn = await page.$(`${sgx} button[data-a="frz"]`);
  await frzBtn.scrollIntoViewIfNeeded();
  await frzBtn.click();
  await page.waitForTimeout(150);
  const frz = await page.evaluate((sel) => document.querySelector(sel)._sg.state().frz, sgx);
  r.check(frz === 1, `${vp.name}: Multi — a real ❄ Freeze top row click freezes`, frz);

  await page.evaluate(() => _fwFlush('a1'));
  const stored = await sgStored(page);
  const dataSgM = /data-sg="([^"]*)"/.exec(stored);
  const parsedM = dataSgM ? JSON.parse(dataSgM[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&')) : null;
  r.check(/>5</.test(stored) && /border-/.test(stored) && parsedM && parsedM.frz === 1,
    `${vp.name}: all three — fill, border, freeze — are saved from Multi`, JSON.stringify(parsedM && parsedM.frz));

  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

await r.block('25g-opening-changes-nothing', async () => {
  const sgEsc = (x) => x.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const data = { v: 1, rows: 6, cols: 4, frz: 1, cells: { '0,0': { raw: '1', bd: 'tblr' }, '1,0': { raw: '2', bd: 'b' } }, colW: {} };
  /* The static snapshot must match exactly what _sgStaticHTML(data) itself
     produces, or "opening changes nothing" would fail on a seed-content
     mismatch rather than on real app behaviour — computed by the app
     itself, in a throwaway session, rather than hand-replicated here. */
  const helper = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const staticHTML = await helper.page.evaluate((d) => _sgStaticHTML(d), data);
  await helper.close();
  const db = seedDB();
  db.articles[0].content = '<p>Before</p><div class="sgx" contenteditable="false" data-sg="' + sgEsc(JSON.stringify(data)) + '">' + staticHTML + '</div><p>After</p>';
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
  const { page } = s;
  const c0 = await sgStored(page);
  const u0 = await page.evaluate(() => DB.articles.find((a) => a.id === 'a1').updatedAt);

  await page.evaluate(() => selArt('a1'));
  await page.waitForTimeout(300);
  await page.evaluate(() => startEdit());
  await page.waitForTimeout(400);
  await page.evaluate(() => { _flushEd(); });
  const c1 = await sgStored(page);
  const u1 = await page.evaluate(() => DB.articles.find((a) => a.id === 'a1').updatedAt);
  r.check(c1 === c0 && u1 === u0, 'opening in edit view a note whose sheet already has frz and bd changes nothing (17d\'s rule, extended)',
    `content same ${c1 === c0} · updatedAt same ${u1 === u0}`);

  await page.evaluate(() => cancelEdit());
  await page.waitForTimeout(300);
  const c2 = await sgStored(page);
  const u2 = await page.evaluate(() => DB.articles.find((a) => a.id === 'a1').updatedAt);
  r.check(c2 === c0 && u2 === u0, 'closing it again (read view) still leaves a.content and updatedAt byte-for-byte unchanged',
    `content same ${c2 === c0} · updatedAt same ${u2 === u0}`);

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

/* Added in Architect review (v04.61). At 1440 the sheet toolbar was 1221px
   of controls in a 604px strip: Freeze, Borders, Fill down, ƒx and Remove
   sat past a thin (on a Mac, invisible) scrollbar. From 640px up it wraps;
   the phone keeps its sideways scroll. */
async function sgToolbarFit(page, sgx) {
  return page.evaluate((sel) => {
    const tb = document.querySelector(sel + ' .sg-tb'); const r0 = tb.getBoundingClientRect();
    const out = [...tb.children].filter((c) => c.offsetWidth).filter((c) => {
      const b = c.getBoundingClientRect();
      return b.left < r0.left - 0.5 || b.right > r0.right + 0.5 || b.top < r0.top - 0.5 || b.bottom > r0.bottom + 0.5;
    }).map((c) => c.textContent || c.className);
    return { sw: tb.scrollWidth, cw: tb.clientWidth, out, ox: getComputedStyle(tb).overflowX };
  }, sgx);
}
for (const vp of [{ name: '1440', width: 1440, height: 900 }, { name: '820', width: 820, height: 1180 }, { name: '390', width: 390, height: 844 }]) {
await r.block(`25h-toolbar-reachable-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const fit = await sgToolbarFit(page, '#ed .sgx');
  if (vp.width >= 640) {
    r.check(fit.sw <= fit.cw && fit.out.length === 0,
      `${vp.name}: every sheet toolbar control is visible without scrolling (Freeze and Borders included)`, JSON.stringify(fit));
  } else {
    r.check(fit.sw > fit.cw && /auto|scroll/.test(fit.ox),
      `${vp.name}: the phone keeps the sheet toolbar's sideways scroll`, JSON.stringify({ sw: fit.sw, cw: fit.cw, ox: fit.ox }));
  }
  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}
await r.block('25h-toolbar-reachable-multi-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await page.evaluate(() => popOutNote('a1'));
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const ed = document.getElementById('fw-ed-a1'); ed.focus();
    const r2 = document.createRange(); r2.selectNodeContents(ed); r2.collapse(false);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r2);
  });
  await sgInsertViaMenu(page, '#fw-a1');
  const fit = await sgToolbarFit(page, '#fw-ed-a1 .sgx');
  r.check(fit.sw <= fit.cw && fit.out.length === 0,
    '1440 Multi: every sheet toolbar control is visible without scrolling', JSON.stringify(fit));
  await s.close();
});

/* Added in Architect review (v04.61): the fill handle (z-index 7) painted
   over the sticky column-letter row and the frozen row when the selection
   scrolled under them. Scrolled with a real mouse wheel. */
await r.block('25i-handle-hides-under-header', async () => {
  const sgEsc = (x) => x.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  for (const frz of [0, 1]) {
    const db = seedDB();
    const data = { v: 1, rows: 40, cols: 6, colW: {}, frz, cells: { '0,0': { raw: 'Head' }, '4,1': { raw: 'x' } } };
    db.articles[0].content = '<p>Before</p><div class="sgx" contenteditable="false" data-sg="' + sgEsc(JSON.stringify(data)) + '"></div><p>After</p>';
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
    const { page } = s;
    await page.evaluate(() => { selArt('a1'); startEdit(); });
    await page.waitForTimeout(500);
    const root = '#ed', sgx = '#ed .sgx';
    await page.click(sgCell(root, 4, 1));
    const vis0 = await page.evaluate((sel) => !document.querySelector(sel + ' .sg-fill').hidden, sgx);
    const gwBox = await (await page.$(sgx + ' .sg-gw')).boundingBox();
    await page.mouse.move(gwBox.x + gwBox.width / 2, gwBox.y + gwBox.height / 2);
    /* Row 5's bottom edge sits at 162px in the grid's content; 150px of
       scroll puts it behind the 27px header (and the frozen row) but still
       inside the grid's box, where a painted handle would be visible. */
    await page.mouse.wheel(0, 150);
    await page.waitForTimeout(250);
    const st = await page.evaluate((sel) => {
      const g = document.querySelector(sel + ' .sg-gw'); const f = document.querySelector(sel + ' .sg-fill');
      const b = f.getBoundingClientRect(); const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
      const top = document.elementFromPoint(cx, cy);
      return { scrollTop: g.scrollTop, hidden: f.hidden, onTop: !f.hidden && top === f };
    }, sgx);
    r.check(vis0 && st.scrollTop > 136 && st.scrollTop < 162 && (st.hidden || !st.onTop),
      `1440${frz ? ' frozen' : ''}: once the selection scrolls under the header${frz ? ' and frozen row' : ''}, the fill handle no longer paints over them`,
      JSON.stringify({ vis0, ...st }));
    await s.close();
  }
});

/* ── 26. v04.62 — the cloud sync write is batched under Firestore's 10 MiB
   request ceiling. Issue #91: `_writeCloudDB()` used to put every chunk PLUS
   the main doc in one `batch.commit()`, so any notebook whose base64 payload
   passed ~7.3 MB failed on every push, on every device, forever (I2).
   Firestore itself is blocked in this harness (BLOCKED in harness.mjs), so
   these checks build an in-memory fake with the same shape the app calls —
   collection().doc(), .collection('chunks').doc(i), batch() with set/
   delete/commit, get({source}) — that enforces the SAME two Firestore
   limits: commit() rejects over 10 MiB summed, set() rejects a single
   document over 1 MiB. Pointing `_syncFsDb` at the fake and calling
   `_writeCloudDB`/`_readCloudDB` directly (not through a button) is a
   data-path check — nothing in the UI can produce a 12 MB note through a
   click, and the issue calls this data-path exception out explicitly. */
async function installFakeFs(page) {
  await page.evaluate(() => {
    function makeFakeFs() {
      const MAX_DOC = 1024 * 1024, MAX_REQ = 10 * 1024 * 1024;
      const store = new Map();
      const commits = [];
      let failIn = null;
      const size = (o) => new Blob([JSON.stringify(o)]).size;
      function docRef(path) {
        return {
          _path: path,
          collection: (name) => collRef(path + '/' + name),
          /* v04.72 — window.__fsGetFail(path) may return an error to throw,
             so section 36 can make the chunk reads fail the way an offline
             phone's (or a refused) Firestore read does. */
          get: async () => { const f = window.__fsGetFail && window.__fsGetFail(path); if (f) throw f;
            const d = store.get(path);
            return { exists: d !== undefined, data: () => (d ? JSON.parse(JSON.stringify(d)) : undefined) }; },
        };
      }
      function collRef(path) { return { doc: (id) => docRef(path + '/' + id) }; }
      function batch() {
        const ops = [];
        return {
          set: (ref, data) => ops.push({ type: 'set', ref, data }),
          delete: (ref) => ops.push({ type: 'delete', ref }),
          commit: async () => {
            let total = 0;
            for (const o of ops) {
              if (o.type !== 'set') continue;
              const s = size(o.data);
              if (s > MAX_DOC) throw new Error('fake Firestore: doc over 1 MiB at ' + o.ref._path + ' (' + s + ' bytes)');
              total += s;
            }
            if (total > MAX_REQ) throw new Error('fake Firestore: commit over 10 MiB (' + total + ' bytes)');
            if (failIn != null && --failIn === 0) {
              failIn = null;
              commits.push({ paths: ops.map((o) => o.ref._path + ':' + o.type), total, failed: true });
              throw new Error('fake Firestore: simulated batch failure');
            }
            for (const o of ops) { if (o.type === 'set') store.set(o.ref._path, o.data); else store.delete(o.ref._path); }
            commits.push({ paths: ops.map((o) => o.ref._path + ':' + o.type), total, failed: false });
          },
        };
      }
      return {
        collection: (name) => collRef(name), batch, _store: store, _commits: commits,
        _armFail: (n) => { failIn = n; },
      };
    }
    window.__fakeFs = makeFakeFs();
    /* _syncFsDb is a top-level `let` in index.html, so it is NOT a property
       of window — window._syncFsDb=... would silently create an unrelated
       property and leave _writeCloudDB() reading the real (null) binding.
       A bare assignment resolves through the shared global lexical scope
       instead, the same way DB/ST/mergeDB are read directly elsewhere in
       this file. */
    _syncFsDb = window.__fakeFs;
    /* The real firebase-*-compat.js scripts are gstatic.com and blocked by
       BLOCKED in harness.mjs, so `firebase` (a plain global the CDN script
       sets) does not exist here — _writeCloudDB()'s only other dependency
       besides _syncFsDb is firebase.firestore.FieldValue.serverTimestamp(). */
    window.firebase = window.firebase || {};
    window.firebase.firestore = window.firebase.firestore || {};
    window.firebase.firestore.FieldValue = window.firebase.firestore.FieldValue || { serverTimestamp: () => 'FAKE_SERVER_TS' };
  });
}

await r.block('26a-writes-over-10mib-round-trip', async () => {
  const app = await openApp();
  const { page } = app;
  await installFakeFs(page);
  const out = await page.evaluate(async () => {
    const big = 'x'.repeat(2000000);
    const original = {
      sections: [{ id: 'sec-1', name: 'Sec', order: 0, updatedAt: '2026-01-01T00:00:00Z' }],
      folders: [{ id: 'f1', name: 'F1', parentId: null, order: 1, sectionId: 'sec-1', updatedAt: '2026-01-01T00:00:00Z' }],
      articles: Array.from({ length: 6 }, (_, i) => ({
        id: 'big' + i, title: 'Big note ' + i, content: '<p>' + big + '</p>',
        folderIds: ['f1'], tags: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', kind: 'general',
      })),
      trash: [], theme: { preset: 'forest', custom: {} },
    };
    const json = JSON.stringify(original);
    const b64 = window._b64enc(json);
    const nb = window.__fakeFs.collection('notebooks').doc('nb-26a');
    let err = null;
    try { await window._writeCloudDB(nb, Date.now(), b64); } catch (e) { err = String(e); }
    const main = await nb.get();
    const remoteDB = (!err && main.exists) ? await window._readCloudDB(nb, main.data()) : null;
    return {
      err, jsonLen: json.length, b64Len: b64.length,
      origCount: original.articles.length,
      remoteCount: remoteDB ? remoteDB.articles.length : -1,
      idsMatch: remoteDB ? JSON.stringify(remoteDB.articles.map((a) => a.id)) === JSON.stringify(original.articles.map((a) => a.id)) : false,
      deepEqual: remoteDB ? JSON.stringify(remoteDB) === JSON.stringify(original) : false,
    };
  });
  r.check(out.jsonLen > 11000000, 'the seeded notebook really is about 12 MB of JSON — over the old single-commit ceiling',
    `${out.jsonLen} bytes JSON, ${out.b64Len} bytes base64`);
  r.check(!out.err, '_writeCloudDB() of a ~12 MB notebook does not reject', out.err || 'no error');
  r.check(out.deepEqual, '_readCloudDB() of what was written is deep-equal to the original — same note count, same ids, same content lengths',
    `${out.origCount} → ${out.remoteCount} articles, ids match: ${out.idsMatch}`);
  await app.close();
});

await r.block('26b-main-doc-committed-last', async () => {
  const app = await openApp();
  const { page } = app;
  await installFakeFs(page);
  const out = await page.evaluate(async () => {
    const big = 'y'.repeat(2000000);
    const original = {
      sections: [], folders: [],
      articles: Array.from({ length: 6 }, (_, i) => ({
        id: 'b' + i, title: 't' + i, content: '<p>' + big + '</p>', folderIds: [], tags: [],
        createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', kind: 'general',
      })),
      trash: [], theme: {},
    };
    const b64 = window._b64enc(JSON.stringify(original));
    const nb = window.__fakeFs.collection('notebooks').doc('nb-26b');
    await window._writeCloudDB(nb, Date.now(), b64);
    const commits = window.__fakeFs._commits;
    /* The stale-chunk cleanup batch (unchanged this round) also writes only
       to /chunks/ paths, as deletes, and runs AFTER the main doc — so it has
       to be told apart from the chunk-writing batches this check cares
       about, or it reads as a chunk batch that landed "after" the main doc. */
    const chunkWriteIdxs = commits.map((c, i) => (c.paths.every((p) => p.includes('/chunks/') && p.endsWith(':set')) ? i : -1)).filter((i) => i >= 0);
    const mainIdx = commits.findIndex((c) => c.paths.some((p) => p.startsWith('notebooks/nb-26b:')));
    return {
      count: commits.length, maxTotal: Math.max(...commits.map((c) => c.total)),
      mainIdx, lastChunkWriteIdx: Math.max(...chunkWriteIdxs),
    };
  });
  r.check(out.count >= 2, 'the write took more than one batch commit', JSON.stringify(out));
  r.check(out.mainIdx > out.lastChunkWriteIdx,
    'the main doc is committed after every chunk-writing batch, in the commit log order', JSON.stringify(out));
  r.check(out.maxTotal <= 10 * 1024 * 1024, 'no single commit exceeds 10 MiB', `max ${out.maxTotal} bytes`);
  await app.close();
});

/* If a chunk batch fails, _writeCloudDB() never reaches the main-doc batch,
   so the main doc keeps pointing at whichever version was last written
   completely. Readers already retry a chunk whose `ver` differs from the
   main doc's own `ver` (torn-read detection, pre-existing) — but that only
   protects a READ THAT HAPPENS WHILE A WRITE IS STILL IN FLIGHT. If the
   write never finishes at all (this check), and an EARLIER chunk batch of
   the SAME failed write already committed, the low-numbered chunks it
   touched now carry the NEW (failed write's) `ver`, so a read against the
   unchanged main doc's OLD `ver` correctly refuses to reassemble them —
   it fails safe to null rather than returning wrong data, but it does not
   necessarily replay the previous notebook instantly. It recovers the
   moment the next write (the existing retry/debounce path) succeeds. This
   check proves both halves: nothing is ever returned except the untouched
   previous notebook or null, and a subsequent successful write fully
   restores it. */
await r.block('26c-failed-batch-does-not-publish-main-doc', async () => {
  const app = await openApp();
  const { page } = app;
  await installFakeFs(page);
  const out = await page.evaluate(async () => {
    const small = {
      sections: [], folders: [],
      articles: [{ id: 'p1', title: 'Prev', content: '<p>prev</p>', folderIds: [], tags: [],
        createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', kind: 'general' }],
      trash: [], theme: {},
    };
    const smallB64 = window._b64enc(JSON.stringify(small));
    const nb = window.__fakeFs.collection('notebooks').doc('nb-26c');
    await window._writeCloudDB(nb, Date.now(), smallB64);
    const prevData = (await nb.get()).data();

    const big = 'z'.repeat(2000000);
    const bigOriginal = {
      sections: [], folders: [],
      articles: Array.from({ length: 8 }, (_, i) => ({
        id: 'q' + i, title: 't' + i, content: '<p>' + big + '</p>', folderIds: [], tags: [],
        createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', kind: 'general',
      })),
      trash: [], theme: {},
    };
    const bigB64 = window._b64enc(JSON.stringify(bigOriginal));
    window.__fakeFs._armFail(2);
    let err = null;
    try { await window._writeCloudDB(nb, Date.now() + 1, bigB64); } catch (e) { err = String(e); }
    const afterData = (await nb.get()).data();
    const readBack = await window._readCloudDB(nb, afterData);

    await window._writeCloudDB(nb, Date.now() + 2, bigB64);
    const retryDB = await window._readCloudDB(nb, (await nb.get()).data());

    return {
      err,
      mainUnchanged: afterData.n === prevData.n && afterData.ver === prevData.ver,
      readBackSafe: readBack === null || JSON.stringify(readBack) === JSON.stringify(small),
      retryOk: !!retryDB && JSON.stringify(retryDB) === JSON.stringify(bigOriginal),
    };
  });
  r.check(!!out.err, '_writeCloudDB() rejects when a chunk batch fails', out.err || 'did not reject');
  r.check(out.mainUnchanged, 'the main doc still holds the previous n/ver — the failed write never published as complete', JSON.stringify(out));
  r.check(out.readBackSafe, '_readCloudDB() never returns anything other than the untouched previous notebook or null — never a torn one', JSON.stringify(out));
  r.check(out.retryOk, 'a subsequent successful write fully recovers the notebook', JSON.stringify(out));
  await app.close();
});

/* Rewritten in Architect review (v04.62). The first cut split EVERY write
   into chunk batches plus a separate main-doc batch, so even a small
   notebook lost the old single-commit atomicity: a push that failed on the
   main-doc batch left the chunks carrying the new ver and readers got null
   instead of the previous notebook. A notebook that fits in one request
   (n <= _SYNC_CHUNK_BATCH chunks) is now written exactly as v04.61 wrote it
   — chunks and main doc in ONE commit — and 26d/26f prove both halves. */
await r.block('26d-small-notebook-one-atomic-commit', async () => {
  const app = await openApp();
  const { page } = app;
  await installFakeFs(page);
  const out = await page.evaluate(async () => {
    const original = {
      sections: [{ id: 's1', name: 'S', order: 0, updatedAt: '2026-01-01T00:00:00Z' }], folders: [],
      articles: [{ id: 'sm1', title: 'Small', content: '<p>hello</p>', folderIds: [], tags: [],
        createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', kind: 'general' }],
      trash: [], theme: { preset: 'forest' },
    };
    const b64 = window._b64enc(JSON.stringify(original));
    const nb = window.__fakeFs.collection('notebooks').doc('nb-26d');
    await window._writeCloudDB(nb, Date.now(), b64);
    const remoteDB = await window._readCloudDB(nb, (await nb.get()).data());
    const writes = window.__fakeFs._commits.filter((c) => c.paths.some((p) => p.endsWith(':set')));
    return {
      deepEqual: JSON.stringify(remoteDB) === JSON.stringify(original),
      writeCommits: writes.length,
      bothInOne: writes.length === 1 && writes[0].paths.some((p) => p.includes('/chunks/')) && writes[0].paths.some((p) => p === 'notebooks/nb-26d:set'),
    };
  });
  r.check(out.deepEqual, 'a small notebook still writes and round-trips correctly', JSON.stringify(out));
  r.check(out.bothInOne, 'a notebook that fits in one request is written in ONE commit carrying its chunks AND the main doc (atomic, as before v04.62)', JSON.stringify(out));
  await app.close();
});

await r.block('26f-small-notebook-failed-push-keeps-previous', async () => {
  const app = await openApp();
  const { page } = app;
  await installFakeFs(page);
  const out = await page.evaluate(async () => {
    const mk = (id, text) => ({ sections: [], folders: [], trash: [], theme: {},
      articles: [{ id, title: id, content: '<p>' + text + '</p>', folderIds: [], tags: [],
        createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', kind: 'general' }] });
    const prev = mk('prev', 'x'.repeat(1500000)), next = mk('next', 'y'.repeat(1500000));
    const nb = window.__fakeFs.collection('notebooks').doc('nb-26f');
    await window._writeCloudDB(nb, Date.now(), window._b64enc(JSON.stringify(prev)));
    /* Fail whichever commit of the next push carries the MAIN doc. On the
       first cut that is a separate batch that runs after the chunk batch has
       already landed; with the fix it is the one atomic commit. */
    const before = window.__fakeFs._commits.length;
    const realBatch = window.__fakeFs.batch;
    let armed = true;
    window.__fakeFs.batch = () => {
      const b = realBatch(); const refs = [];
      const set0 = b.set; b.set = (ref, data) => { refs.push(ref._path); return set0(ref, data); };
      const commit0 = b.commit;
      b.commit = async () => {
        if (armed && refs.includes('notebooks/nb-26f')) { armed = false; throw new Error('fake Firestore: simulated failure of the main-doc commit'); }
        return commit0();
      };
      return b;
    };
    let err = null;
    try { await window._writeCloudDB(nb, Date.now() + 1, window._b64enc(JSON.stringify(next))); } catch (e) { err = String(e); }
    window.__fakeFs.batch = realBatch;
    const nWrites = window.__fakeFs._commits.slice(before).length;
    const readBack = await window._readCloudDB(nb, (await nb.get()).data());
    return { err: !!err || nWrites < 2, prevIntact: !!readBack && readBack.articles[0].id === 'prev' && JSON.stringify(readBack) === JSON.stringify(prev) };
  });
  r.check(out.prevIntact, 'when a push of a notebook that fits in one request fails, every device can still read the previous notebook whole (not null)', JSON.stringify(out));
  await app.close();
});

await r.block('26e-stored-format-unchanged', async () => {
  const app = await openApp();
  const { page } = app;
  await installFakeFs(page);
  const out = await page.evaluate(async () => {
    const original = {
      sections: [], folders: [],
      articles: [{ id: 'e1', title: 'E', content: '<p>e</p>', folderIds: [], tags: [],
        createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', kind: 'general' }],
      trash: [], theme: {},
    };
    const b64 = window._b64enc(JSON.stringify(original));
    const nb = window.__fakeFs.collection('notebooks').doc('nb-26e');
    await window._writeCloudDB(nb, Date.now(), b64);
    const store = window.__fakeFs._store;
    const mainKeys = Object.keys(store.get('notebooks/nb-26e')).sort();
    /* v04.82 — chunks are named by generation (`<g>_<i>`), and the main doc
       names its generation as `g`. Updated in place: this check used to
       demand the v04.62 keys exactly. */
    const g = store.get('notebooks/nb-26e').g;
    const chunkKeys = Object.keys(store.get('notebooks/nb-26e/chunks/' + g + '_0')).sort();
    const remoteDB = await window._readCloudDB(nb, (await nb.get()).data());
    return { mainKeys, chunkKeys, deepEqual: JSON.stringify(remoteDB) === JSON.stringify(original) };
  });
  r.check(JSON.stringify(out.mainKeys) === JSON.stringify(['deviceUpdatedAt', 'g', 'n', 'updatedAt', 'ver']),
    'the main doc has exactly the keys _readCloudDB() expects — n, ver, g (v04.82: the chunk generation it names), deviceUpdatedAt, updatedAt',
    JSON.stringify(out.mainKeys));
  r.check(JSON.stringify(out.chunkKeys) === JSON.stringify(['p', 'ver']),
    'a chunk doc has exactly the keys _readCloudDB() expects — p, ver', JSON.stringify(out.chunkKeys));
  r.check(out.deepEqual, 'the UNCHANGED _readCloudDB() reassembles a batched write correctly — the reader needed no changes this round',
    String(out.deepEqual));
  await app.close();
});

/* ── 27. v04.63 — spreadsheet round 2b1: merged cells, fill up/left ───────
   Real input only, exactly like section 25: page.mouse for a mouse drag,
   page.keyboard for typing/undo, touchDrag() in a hasTouch context for a
   real touch drag — never a merge/fill/unmerge function called directly.
   Reuses sgCell/sgEditA1/sgInsertViaMenu/sgStored (section 17) and
   sgCenter/sgType/sgSelectRange/sgFillHandleBox/sgDragFillMouse/
   sgCellText/sgOpenBordersMenu (section 25). */
async function sgLastToast(page) {
  return page.evaluate(() => { const t = document.querySelectorAll('.toast'); return t.length ? t[t.length - 1].textContent : null; });
}
async function sgMergeSelection(page, root, sgx, r1, c1, r2, c2) {
  await sgSelectRange(page, root, r1, c1, r2, c2);
  await page.click(`${sgx} button[data-a="merge"]`);
  await page.waitForTimeout(80);
  await page.click(`${sgx} button[data-a="merge"]`);
  await page.waitForTimeout(150);
}

const MERGE_SIZES = [{ name: '390', width: 390, height: 844 }, { name: '820', width: 820, height: 1180 }, { name: '1440', width: 1440, height: 900 }];
for (const vp of MERGE_SIZES) {
await r.block(`27a-merge-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 1, 1, 'X'); await sgType(page, root, 2, 2, 'Y'); // B2=X, C3=Y

  await sgSelectRange(page, root, 1, 1, 2, 2);
  const mgBefore = await page.evaluate((sel) => document.querySelector(sel)._sg.state().mg, sgx);
  await page.click(`${sgx} button[data-a="merge"]`);
  await page.waitForTimeout(100);
  const armedLabel = await page.evaluate((sel) => document.querySelector(sel + ' [data-a="merge"]').textContent, sgx);
  const mgArmed = await page.evaluate((sel) => document.querySelector(sel)._sg.state().mg, sgx);
  /* v04.64 — the armed label was shortened (record fix, issue #95): the
     full sentence was 340px wide at 390px, past the phone's own
     sideways-scrolling toolbar. The toast (checked elsewhere) keeps the
     full sentence; only the button's own label changed. */
  r.check(!mgBefore && !mgArmed && /Tap again: keeps top-left only/.test(armedLabel),
    `${vp.name}: a first click on Merge cells with two values selected only arms it (label changes, nothing merged yet)`,
    JSON.stringify({ armedLabel, mgArmed }));

  await page.click(`${sgx} button[data-a="merge"]`);
  await page.waitForTimeout(150);
  const st = await page.evaluate((sel) => document.querySelector(sel)._sg.state(), sgx);
  r.check(JSON.stringify(st.mg) === JSON.stringify([[1, 1, 2, 2]]), `${vp.name}: a second click within 4s merges — mg is [[1,1,2,2]]`, JSON.stringify(st.mg));
  r.check(!!st.cells['1,1'] && st.cells['1,1'].raw === 'X' && !st.cells['2,2'],
    `${vp.name}: the top-left value survives, the covered cell's value is gone`, JSON.stringify({ '1,1': st.cells['1,1'], '2,2': st.cells['2,2'] }));

  const box = await page.evaluate((sel) => { const td = document.querySelector(sel + ' td[data-r="1"][data-c="1"]'); return { rowSpan: td.rowSpan, colSpan: td.colSpan }; }, sgx);
  r.check(box.rowSpan === 2 && box.colSpan === 2, `${vp.name}: the anchor's own box covers all four cells (rowSpan/colSpan 2×2)`, JSON.stringify(box));

  await page.keyboard.press('Control+z');
  await page.waitForTimeout(120);
  const afterUndo = await page.evaluate((sel) => document.querySelector(sel)._sg.state(), sgx);
  r.check(!afterUndo.mg && afterUndo.cells['1,1']?.raw === 'X' && afterUndo.cells['2,2']?.raw === 'Y',
    `${vp.name}: one Ctrl+Z brings both values back and removes the merge`, JSON.stringify({ mg: afterUndo.mg, c1: afterUndo.cells['1,1'], c2: afterUndo.cells['2,2'] }));
  await page.keyboard.press('Control+y');
  await page.waitForTimeout(120);

  await page.evaluate(() => { _flushEd(); persist(); });
  const stored = await sgStored(page);
  r.check(/colspan="2"\s+rowspan="2"|rowspan="2"\s+colspan="2"/.test(stored) && !/data-r="1"[^>]*data-c="2"/.test(stored),
    `${vp.name}: after a save, the .sg-static anchor carries colspan="2" rowspan="2"`, stored.match(/<td[^>]*colspan[^>]*>/)?.[0] || 'no colspan td found');
  const snapTable = stored.match(/<table class="sg-static">[\s\S]*?<\/table>/)?.[0] || '';
  const tdCountRow1 = (snapTable.split('<tr>')[2] || '').match(/<td/g)?.length || 0;
  r.check(tdCountRow1 <= 2, `${vp.name}: the merge's covered <td> is omitted from the snapshot row (row 2 has ≤2 <td>, not 3+)`, tdCountRow1);

  await page.waitForTimeout(300);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__appBooted === true);
  await page.evaluate(() => selArt('a1'));
  await page.waitForTimeout(400);
  const readBox = await page.evaluate(() => { const td = document.querySelector('#p3c .sgx td[data-r="1"][data-c="1"]'); return td ? { rowSpan: td.rowSpan, colSpan: td.colSpan, text: td.textContent } : null; });
  r.check(readBox && readBox.rowSpan === 2 && readBox.colSpan === 2 && readBox.text === 'X', `${vp.name}: after a reload, the read view shows the merge`, JSON.stringify(readBox));

  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

await r.block('27b-selection-and-keys-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 1, 1, 'X'); await sgType(page, root, 2, 2, 'Y');
  await sgMergeSelection(page, root, sgx, 1, 1, 2, 2);

  /* A real click at the visual position of C3 (a covered cell, so it is
     display:none and cannot be a Playwright click target itself) always
     lands on the anchor's own <td> — it spans that area — the same way a
     real user's tap would. */
  const anchorBox = await (await page.$(sgCell(root, 1, 1))).boundingBox();
  await page.mouse.click(anchorBox.x + anchorBox.width - 5, anchorBox.y + anchorBox.height - 5);
  const selected = await page.evaluate((sel) => [...document.querySelectorAll(sel + ' .sg-g td.sg-sel, ' + sel + ' .sg-g td.sg-act')]
    .map((td) => td.dataset.r + ',' + td.dataset.c).sort(), sgx);
  r.check(JSON.stringify(selected) === JSON.stringify(['1,1', '1,2', '2,1', '2,2']),
    'clicking anywhere in the merge (C3\'s visual position) selects the whole B2:C3', JSON.stringify(selected));

  await page.click(sgCell(root, 1, 0)); // A2
  await page.keyboard.press('ArrowRight');
  let act = await page.evaluate((sel) => { const td = document.querySelector(sel + ' td.sg-act'); return td && [td.dataset.r, td.dataset.c].join(','); }, sgx);
  r.check(act === '1,1', 'ArrowRight from A2 lands on the merge (its anchor, B2)', act);
  await page.keyboard.press('ArrowRight');
  act = await page.evaluate((sel) => { const td = document.querySelector(sel + ' td.sg-act'); return td && [td.dataset.r, td.dataset.c].join(','); }, sgx);
  r.check(act === '1,3', 'one more ArrowRight steps over the whole merge and lands on D2', act);

  await page.click(sgCell(root, 1, 0));
  await page.keyboard.press('ArrowRight'); // back on the merge
  await page.keyboard.type('Z'); await page.keyboard.press('Enter');
  const anchorRaw = await page.evaluate((sel) => document.querySelector(sel)._sg.state().cells['1,1']?.raw, sgx);
  r.check(anchorRaw === 'Z', 'typing while the merge is selected edits the anchor', anchorRaw);

  await sgType(page, root, 0, 4, '=C3');
  const shown = await sgCellText(page, root, 0, 4);
  r.check(shown === '' || shown === '0', 'a formula referring to a covered cell (C3) sees it as blank, as Excel does', JSON.stringify(shown));

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('27c-rows-and-columns-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 1, 1, 'X'); await sgType(page, root, 2, 2, 'Y');
  await sgMergeSelection(page, root, sgx, 1, 1, 2, 2); // B2:C3 -> mg [[1,1,2,2]]

  /* Every selection below is via the real row/column HEADER — clicking a
     cell inside the merge would select the whole merge (27b), and "insert a
     row inside a merge" specifically needs one real row of it, not all of
     them. */
  await page.click(`${sgx} th.sg-rh[data-r="2"]`); // row 3, the merge's bottom row
  await page.click(`${sgx} button[data-a="rc"]`);
  await page.waitForTimeout(100);
  await page.click('#sg-menu button[data-m="insRowA"]');
  await page.waitForTimeout(150);
  let mg = await page.evaluate((sel) => document.querySelector(sel)._sg.state().mg, sgx);
  r.check(JSON.stringify(mg) === JSON.stringify([[1, 1, 3, 2]]), 'inserting a row inside the merge grows it (rows 1-2 -> rows 1-3)', JSON.stringify(mg));

  await page.click(`${sgx} th.sg-ch[data-c="2"]`); // column C, the merge's right column
  await page.click(`${sgx} button[data-a="rc"]`);
  await page.waitForTimeout(100);
  await page.click('#sg-menu button[data-m="delCol"]');
  await page.waitForTimeout(150);
  mg = await page.evaluate((sel) => document.querySelector(sel)._sg.state().mg, sgx);
  r.check(JSON.stringify(mg) === JSON.stringify([[1, 1, 3, 1]]), 'deleting column C shrinks the merge to one column', JSON.stringify(mg));

  await page.click(`${sgx} th.sg-rh[data-r="1"]`); // the anchor's row
  await page.click(`${sgx} button[data-a="rc"]`);
  await page.waitForTimeout(100);
  await page.click('#sg-menu button[data-m="delRow"]');
  await page.waitForTimeout(150);
  let st = await page.evaluate((sel) => document.querySelector(sel)._sg.state(), sgx);
  r.check(JSON.stringify(st.mg) === JSON.stringify([[1, 1, 2, 1]]) && !st.cells['1,1'],
    'deleting the anchor row keeps the merge, with a new, empty anchor', JSON.stringify({ mg: st.mg, anchor: st.cells['1,1'] }));

  await page.click(`${sgx} th.sg-rh[data-r="2"]`); // the merge's remaining second row
  await page.click(`${sgx} button[data-a="rc"]`);
  await page.waitForTimeout(100);
  await page.click('#sg-menu button[data-m="delRow"]');
  await page.waitForTimeout(150);
  st = await page.evaluate((sel) => document.querySelector(sel)._sg.state(), sgx);
  r.check(!st.mg, 'deleting down to one cell drops the merge entirely', JSON.stringify(st.mg));

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('27d-refusals-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 1, 1, 'X'); await sgType(page, root, 2, 2, 'Y');
  await sgMergeSelection(page, root, sgx, 1, 1, 2, 2); // B2:C3

  /* undoDepth() (v04.63, test-only surface on self, mirroring state()) reads
     the sheet's own undo-stack length directly — the one thing a data-sg
     comparison can't prove: a refusal that (wrongly) pushed a no-op entry
     would still leave data-sg unchanged, since the no-op undoes to the same
     state it started from. */
  async function refusalRoundTrip(label, toastPattern, act) {
    const before = await page.evaluate((sel) => document.querySelector(sel).getAttribute('data-sg'), sgx);
    const depthBefore = await page.evaluate((sel) => document.querySelector(sel)._sg.undoDepth(), sgx);
    await act();
    await page.waitForTimeout(150);
    const after = await page.evaluate((sel) => document.querySelector(sel).getAttribute('data-sg'), sgx);
    r.check(before === after, `${label}: data-sg is byte-identical before and after the refused attempt`, before === after ? 'unchanged' : 'CHANGED');
    const toastText = await sgLastToast(page);
    r.check(toastPattern.test(toastText || ''), `${label}: a toast explains the refusal`, JSON.stringify(toastText));
    const depthAfter = await page.evaluate((sel) => document.querySelector(sel)._sg.undoDepth(), sgx);
    r.check(depthAfter === depthBefore, `${label}: the refusal added no undo step (undo stack depth unchanged: ${depthBefore})`, `${depthBefore} -> ${depthAfter}`);
  }

  await refusalRoundTrip('sort', /merged cell/, async () => {
    await sgSelectRange(page, root, 0, 0, 3, 3); // A1:D4, a multi-row range containing the merge
    await page.click(`${sgx} button[data-a="sortA"]`);
  });

  await sgType(page, root, 0, 1, '9'); // B1, directly above the merge, same column — setup, outside the round-trip's own before/after window
  await page.click(sgCell(root, 0, 1));
  await refusalRoundTrip('fill-handle drag', /merged cell/, async () => {
    await sgDragFillMouse(page, root, sgx, 3, 1); // drags down through the merge's rows
  });

  await refusalRoundTrip('Fill down', /merged cell/, async () => {
    await sgSelectRange(page, root, 0, 1, 3, 1); // B1:B4, touching the merge's column and rows
    await page.click(`${sgx} button[data-a="fill"]`);
  });

  await page.click(sgCell(root, 0, 0));
  await page.keyboard.press('Control+c'); // sets the sheet's internal clip — setup, outside the round-trip's window
  await refusalRoundTrip('paste', /merged cell/, async () => {
    /* The real right-click ▸ Paste item, not Ctrl+V — Ctrl+V depends on the
       OS/browser clipboard-read permission the harness does not grant;
       right-click ▸ Paste replays the sheet's own internal clip (already
       set by the real Ctrl+C above), which is real input reaching the same
       doPaste() the native paste event would. */
    await page.click(sgCell(root, 1, 1)); // selects the merge, A at its anchor
    await page.click(sgCell(root, 1, 1), { button: 'right' });
    await page.waitForTimeout(100);
    await page.click('#sg-menu button[data-m="pasteH"]');
  });

  await refusalRoundTrip('an overlapping merge', /existing merge/, async () => {
    await sgSelectRange(page, root, 0, 0, 1, 1); // A1:B2, overlaps the B2:C3 merge at its anchor (B2, not covered)
    await page.click(`${sgx} button[data-a="merge"]`);
  });

  /* Freeze needs a merge that crosses the row-1/row-2 boundary — B2:C3
     (rows 1-2, 0-based) does not, so this sub-test creates its own,
     leaving the B2:C3 merge above untouched throughout. */
  await sgType(page, root, 0, 4, 'P'); await sgType(page, root, 1, 4, 'Q'); // E1:E2
  await sgMergeSelection(page, root, sgx, 0, 4, 1, 4);
  await refusalRoundTrip('freeze (a merge crosses row 1/2)', /frozen row|freeze/i, async () => {
    await page.click(`${sgx} button[data-a="frz"]`);
  });
  const frz = await page.evaluate((sel) => document.querySelector(sel)._sg.state().frz, sgx);
  r.check(!frz, 'freeze: frz was not set', JSON.stringify(frz));
  const mgFinal = await page.evaluate((sel) => document.querySelector(sel)._sg.state().mg, sgx);
  r.check(JSON.stringify(mgFinal) === JSON.stringify([[1, 1, 2, 2], [0, 4, 1, 4]]), 'both merges are still present — B2:C3 and the E1:E2 one used for this sub-test', JSON.stringify(mgFinal));

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('27e-unmerge-820', async () => {
  const s = await openApp({ viewport: { width: 820, height: 1180 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 1, 1, 'X'); await sgType(page, root, 2, 2, 'Y');
  await sgMergeSelection(page, root, sgx, 1, 1, 2, 2);

  await page.click(sgCell(root, 1, 1));
  const label = await page.evaluate((sel) => document.querySelector(sel + ' [data-a="merge"]').textContent, sgx);
  r.check(label === 'Unmerge', 'the button reads "Unmerge" while the active cell is inside a merge', label);
  await page.click(`${sgx} button[data-a="merge"]`);
  await page.waitForTimeout(150);
  const st = await page.evaluate((sel) => document.querySelector(sel)._sg.state(), sgx);
  r.check(!st.mg && st.cells['1,1']?.raw === 'X', 'Unmerge leaves the value at the top-left and drops mg', JSON.stringify({ mg: st.mg, anchor: st.cells['1,1'] }));

  await page.keyboard.press('Control+z');
  await page.waitForTimeout(120);
  const afterUndo = await page.evaluate((sel) => document.querySelector(sel)._sg.state().mg, sgx);
  r.check(JSON.stringify(afterUndo) === JSON.stringify([[1, 1, 2, 2]]), 'Unmerge is one undo step — one Ctrl+Z brings the merge straight back', JSON.stringify(afterUndo));

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

const FILLBACK_MOUSE = [{ name: '1440', width: 1440, height: 900 }, { name: '820', width: 820, height: 1180 }];
for (const vp of FILLBACK_MOUSE) {
await r.block(`27f-fill-back-mouse-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';

  await sgType(page, root, 4, 0, '1'); await sgType(page, root, 5, 0, '2'); // A5=1, A6=2
  await sgSelectRange(page, root, 4, 0, 5, 0);
  await sgDragFillMouse(page, root, sgx, 2, 0); // up to A3, 2 rows above the selection
  const colA = []; for (let r2 = 2; r2 <= 5; r2++) colA.push(await sgCellText(page, root, r2, 0));
  r.check(JSON.stringify(colA) === JSON.stringify(['-1', '0', '1', '2']), `${vp.name}: 1,2 dragged up 2 gives 0,-1 above them (top to bottom: -1, 0, 1, 2)`, colA.join(','));

  await sgType(page, root, 4, 1, 'Item 3'); // B5
  await page.click(sgCell(root, 4, 1));
  await sgDragFillMouse(page, root, sgx, 0, 1); // up to B1, 4 rows above
  const colB = []; for (let r2 = 0; r2 <= 4; r2++) colB.push(await sgCellText(page, root, r2, 1));
  r.check(JSON.stringify(colB) === JSON.stringify(['Item 1', 'Item 0', 'Item 1', 'Item 2', 'Item 3']),
    `${vp.name}: Item 3 dragged up 4 gives Item 2, Item 1, Item 0, Item 1`, colB.join(','));

  await sgType(page, root, 6, 3, '10/03/2026'); // D7
  await page.click(sgCell(root, 6, 3));
  await sgDragFillMouse(page, root, sgx, 6, 1); // left to B7, 2 columns
  const rowD = []; for (let c2 = 1; c2 <= 3; c2++) rowD.push(await sgCellText(page, root, 6, c2));
  r.check(JSON.stringify(rowD) === JSON.stringify(['08/03/2026', '09/03/2026', '10/03/2026']),
    `${vp.name}: a date dragged left 2 goes back 2 days`, rowD.join(','));

  await sgType(page, root, 9, 3, '=B5'); // D10
  await page.click(sgCell(root, 9, 3));
  await sgDragFillMouse(page, root, sgx, 4, 3); // up to D5, 5 rows above
  const raws = await page.evaluate((sel) => { const st = document.querySelector(sel)._sg.state(); const out = []; for (let r2 = 4; r2 <= 9; r2++) out.push(st.cells[r2 + ',3']?.raw); return out; }, sgx);
  const colD = []; for (let r2 = 4; r2 <= 9; r2++) colD.push(await sgCellText(page, root, r2, 3));
  r.check(colD[0] === '#REF!' && raws[0] === '=#REF!', `${vp.name}: =B5 dragged up 5 reaches #REF! at the far end`, JSON.stringify({ raws, colD }));

  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

await r.block('27f-fill-back-touch-390', async () => {
  const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB(), hasTouch: true });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 4, 0, '1'); await sgType(page, root, 5, 0, '2'); // A5=1, A6=2
  await sgSelectRange(page, root, 4, 0, 5, 0);
  const fh = await sgFillHandleBox(page, sgx);
  const start = { x: fh.x + fh.w / 2, y: fh.y + fh.h / 2 };
  const endBox = await (await page.$(sgCell(root, 2, 0))).boundingBox(); // A3, 2 rows above
  const end = sgCenter(endBox);
  await touchDrag(page, [start, { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }, end]);
  await page.waitForTimeout(200);
  const colA = []; for (let r2 = 2; r2 <= 5; r2++) colA.push(await sgCellText(page, root, r2, 0));
  r.check(JSON.stringify(colA) === JSON.stringify(['-1', '0', '1', '2']), 'a real touch drag on the handle fills up, continuing the series backward', colA.join(','));

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('27g-multi-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await page.evaluate(() => popOutNote('a1'));
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const ed = document.getElementById('fw-ed-a1'); ed.focus();
    const r2 = document.createRange(); r2.selectNodeContents(ed); r2.collapse(false);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r2);
  });
  const inserted = await sgInsertViaMenu(page, '#fw-a1');
  const root = '#fw-ed-a1', sgx = '#fw-ed-a1 .sgx';
  r.check(inserted, 'a sheet mounts inside Multi\'s own .fw-ed', inserted);

  await sgType(page, root, 1, 1, 'M'); await sgType(page, root, 2, 2, 'N');
  await sgMergeSelection(page, root, sgx, 1, 1, 2, 2);
  let mg = await page.evaluate((sel) => document.querySelector(sel)._sg.state().mg, sgx);
  r.check(JSON.stringify(mg) === JSON.stringify([[1, 1, 2, 2]]), 'Multi: merging works via the real button', JSON.stringify(mg));

  await page.click(sgCell(root, 1, 1));
  await page.click(`${sgx} button[data-a="merge"]`);
  await page.waitForTimeout(150);
  mg = await page.evaluate((sel) => document.querySelector(sel)._sg.state().mg, sgx);
  r.check(!mg, 'Multi: unmerging works via the real button', JSON.stringify(mg));

  await page.evaluate(() => _fwFlush('a1'));
  const stored = await sgStored(page);
  r.check(/&quot;raw&quot;:&quot;M&quot;/.test(stored) && !/&quot;mg&quot;/.test(stored), 'Multi: saving after merge+unmerge stores a clean, unmerged sheet', stored.slice(0, 200));

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('27h-opening-changes-nothing', async () => {
  const sgEsc = (x) => x.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const data = { v: 1, rows: 6, cols: 4, frz: 1, mg: [[2, 0, 3, 0]], cells: { '0,0': { raw: '1', bd: 'tblr' }, '2,0': { raw: 'M' } }, colW: {} };
  const helper = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const staticHTML = await helper.page.evaluate((d) => _sgStaticHTML(d), data);
  await helper.close();
  const db = seedDB();
  db.articles[0].content = '<p>Before</p><div class="sgx" contenteditable="false" data-sg="' + sgEsc(JSON.stringify(data)) + '">' + staticHTML + '</div><p>After</p>';
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
  const { page } = s;
  const c0 = await sgStored(page);
  const u0 = await page.evaluate(() => DB.articles.find((a) => a.id === 'a1').updatedAt);

  await page.evaluate(() => selArt('a1'));
  await page.waitForTimeout(300);
  await page.evaluate(() => startEdit());
  await page.waitForTimeout(400);
  await page.evaluate(() => { _flushEd(); });
  const c1 = await sgStored(page);
  const u1 = await page.evaluate(() => DB.articles.find((a) => a.id === 'a1').updatedAt);
  r.check(c1 === c0 && u1 === u0, 'opening in edit view a note whose sheet already has mg (plus frz and bd) changes nothing (17d/25g\'s rule, extended)',
    `content same ${c1 === c0} · updatedAt same ${u1 === u0}`);

  await page.evaluate(() => cancelEdit());
  await page.waitForTimeout(300);
  const c2 = await sgStored(page);
  const u2 = await page.evaluate(() => DB.articles.find((a) => a.id === 'a1').updatedAt);
  r.check(c2 === c0 && u2 === u0, 'closing it again (read view) still leaves a.content and updatedAt byte-for-byte unchanged',
    `content same ${c2 === c0} · updatedAt same ${u2 === u0}`);

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

/* ── 28. v04.64 — spreadsheet round 2b2: colour rules ────────────────────
   Real input only — the real `Colour rules ▾` button, the real panel's
   fields and swatches, real clicks — never crAdd/crRemove/_sgCrFor called
   directly. Reuses sgEditA1/sgInsertViaMenu/sgCell/sgStored (17),
   sgType/sgSelectRange/sgCellText (25), sgLastToast (27) and MERGE_SIZES'
   three named sizes. Colours are read back with getComputedStyle, compared
   against the app's own fill hexes turned into rgb() — the browser
   normalises an inline `background:#E3F1E7` to rgb() on both reads, so
   comparing hex text against a computed value would never match. */
const CR_GREEN = '#E3F1E7', CR_GOLD = '#F6EAD2', CR_ROSE = '#FBE3E3', CR_RED = '#C0392B';
const hex2rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`; };
async function sgCrOpen(page, sgx) {
  await page.click(`${sgx} button[data-a="cr"]`);
  await page.waitForTimeout(150);
}
async function sgCrAdd(page, { op = 'gt', v1 = '', v2 = '', fill = 'green' } = {}) {
  await page.selectOption('#sg-crp .sg-cr-op', op);
  await page.waitForTimeout(50);
  if (v1 !== '') await page.fill('#sg-crp .sg-cr-v1', v1);
  if (v2 !== '') await page.fill('#sg-crp .sg-cr-v2', v2);
  await page.click(`#sg-crp .sg-cr-sw[data-fill="${fill}"]`);
  await page.click('#sg-crp .sg-cr-addbtn');
  await page.waitForTimeout(100);
  /* Close the real panel via its own ✕ — the panel sits over the grid at
     every size, so leaving it open would obstruct the next click on a cell
     underneath it (a real owner would close it too, or reach for a
     different cell first; either way the grid must not be blocked). */
  await page.click('#sg-crp .sg-crx');
  await page.waitForTimeout(100);
}
async function sgCellStyle(page, root, r, c) {
  return page.evaluate((sel) => { const el = document.querySelector(sel); const cs = getComputedStyle(el); return { bg: cs.backgroundColor, color: cs.color }; }, sgCell(root, r, c));
}

for (const vp of MERGE_SIZES) {
await r.block(`28a-add-rule-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 1, 1, '50'); await sgType(page, root, 2, 1, '150'); await sgType(page, root, 3, 1, '250'); // B2,B3,B4

  await sgSelectRange(page, root, 1, 1, 3, 1); // B2:B4
  await sgCrOpen(page, sgx);
  const panelBox0 = await page.evaluate(() => document.getElementById('sg-crp').getBoundingClientRect());
  r.check(panelBox0.x >= 0 && panelBox0.y >= 0 && panelBox0.x + panelBox0.width <= vp.width && panelBox0.y + panelBox0.height <= vp.height,
    `${vp.name}: the colour-rules panel lies fully inside the viewport`, JSON.stringify(panelBox0));
  if (vp.name === '390') {
    const tapOk = await page.evaluate(() => [...document.querySelectorAll('#sg-crp .sg-cr-op, #sg-crp .sg-cr-v1, #sg-crp .sg-cr-addbtn, #sg-crp .sg-cr-sw')]
      .every((el) => { const b = el.getBoundingClientRect(); return b.height >= 44 && b.width >= 44; }));
    r.check(tapOk, '390: every field, swatch and the Add button are 44px or more', tapOk);
  }
  await sgCrAdd(page, { op: 'gt', v1: '100', fill: 'green' });

  const bgB2 = await sgCellStyle(page, root, 1, 1), bgB3 = await sgCellStyle(page, root, 2, 1), bgB4 = await sgCellStyle(page, root, 3, 1);
  r.check(bgB3.bg === hex2rgb(CR_GREEN) && bgB4.bg === hex2rgb(CR_GREEN) && bgB2.bg !== hex2rgb(CR_GREEN),
    `${vp.name}: B3 (150) and B4 (250) compute a green background, B2 (50) does not`, JSON.stringify({ bgB2, bgB3, bgB4 }));

  await sgType(page, root, 1, 1, '500'); // B2 -> 500, now matches
  const bgB2b = await sgCellStyle(page, root, 1, 1);
  r.check(bgB2b.bg === hex2rgb(CR_GREEN), `${vp.name}: changing B2 to 500 by typing turns it green`, bgB2b.bg);

  await page.evaluate(() => { _flushEd(); persist(); });
  const stored = await sgStored(page);
  const greenTds = (stored.match(new RegExp('background:' + CR_GREEN, 'g')) || []).length;
  r.check(greenTds === 3, `${vp.name}: after a save, the .sg-static <td>s carry the colour (3 green cells)`, greenTds);

  await page.waitForTimeout(300);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__appBooted === true);
  await page.evaluate(() => selArt('a1'));
  await page.waitForTimeout(400);
  const readBg = await page.evaluate((sel) => getComputedStyle(document.querySelector(sel)).backgroundColor, sgCell('#p3c', 3, 1));
  r.check(readBg === hex2rgb(CR_GREEN), `${vp.name}: after a reload, the read view shows the colour`, readBg);

  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

await r.block('28b-conditions-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';

  /* Column B (index 1): between, less than, equal to, text contains —
     each a (row, row+1) pair, non-match then match. Column C (index 2):
     is empty, is not empty, red text. Both fit inside the default 12-row,
     6-column sheet, so nothing needs to grow first. */
  await sgType(page, root, 0, 1, '5'); await sgType(page, root, 1, 1, '15'); // B1,B2 — between
  await sgSelectRange(page, root, 0, 1, 1, 1);
  await sgCrOpen(page, sgx); await sgCrAdd(page, { op: 'between', v1: '10', v2: '20', fill: 'green' });

  await sgType(page, root, 2, 1, '20'); await sgType(page, root, 3, 1, '5'); // B3,B4 — less than
  await sgSelectRange(page, root, 2, 1, 3, 1);
  await sgCrOpen(page, sgx); await sgCrAdd(page, { op: 'lt', v1: '10', fill: 'green' });

  await sgType(page, root, 4, 1, '3'); await sgType(page, root, 5, 1, '7'); // B5,B6 — equal to
  await sgSelectRange(page, root, 4, 1, 5, 1);
  await sgCrOpen(page, sgx); await sgCrAdd(page, { op: 'eq', v1: '7', fill: 'green' });

  await sgType(page, root, 6, 1, 'Zulu'); await sgType(page, root, 7, 1, 'Alpha'); // B7,B8 — text contains
  await sgSelectRange(page, root, 6, 1, 7, 1);
  await sgCrOpen(page, sgx); await sgCrAdd(page, { op: 'contains', v1: 'alp', fill: 'green' });

  await sgType(page, root, 0, 2, 'x'); // C1 — is empty (C2 left blank)
  await sgSelectRange(page, root, 0, 2, 1, 2);
  await sgCrOpen(page, sgx); await sgCrAdd(page, { op: 'empty', fill: 'green' });

  await sgType(page, root, 3, 2, 'y'); // C4 — is not empty (C3 left blank)
  await sgSelectRange(page, root, 2, 2, 3, 2);
  await sgCrOpen(page, sgx); await sgCrAdd(page, { op: 'notEmpty', fill: 'green' });

  await sgType(page, root, 4, 2, '5'); await sgType(page, root, 5, 2, '-5'); // C5,C6 — red text
  await sgSelectRange(page, root, 4, 2, 5, 2);
  await sgCrOpen(page, sgx); await sgCrAdd(page, { op: 'lt', v1: '0', fill: 'redtext' });

  const cases = [
    ['between', await sgCellStyle(page, root, 0, 1), await sgCellStyle(page, root, 1, 1)],
    ['less than', await sgCellStyle(page, root, 2, 1), await sgCellStyle(page, root, 3, 1)],
    ['equal to', await sgCellStyle(page, root, 4, 1), await sgCellStyle(page, root, 5, 1)],
    ['text contains (case-insensitive)', await sgCellStyle(page, root, 6, 1), await sgCellStyle(page, root, 7, 1)],
    ['is empty', await sgCellStyle(page, root, 0, 2), await sgCellStyle(page, root, 1, 2)],
    ['is not empty', await sgCellStyle(page, root, 2, 2), await sgCellStyle(page, root, 3, 2)],
  ];
  for (const [name, nonMatch, match] of cases) {
    r.check(nonMatch.bg !== hex2rgb(CR_GREEN) && match.bg === hex2rgb(CR_GREEN), `1440: ${name} — the non-match stays plain and the match turns green`, JSON.stringify({ nonMatch, match }));
  }
  const redNon = await sgCellStyle(page, root, 4, 2), redMatch = await sgCellStyle(page, root, 5, 2);
  r.check(redMatch.color === hex2rgb(CR_RED) && redNon.color !== hex2rgb(CR_RED) && redMatch.bg === redNon.bg,
    '1440: red text — the matching negative gets red ink with no fill change', JSON.stringify({ redNon, redMatch }));

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('28c-order-and-own-fill-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 1, 1, '150'); // B2

  await sgSelectRange(page, root, 0, 1, 9, 1); // B1:B10 — added FIRST
  await sgCrOpen(page, sgx); await sgCrAdd(page, { op: 'gt', v1: '100', fill: 'green' });
  await sgSelectRange(page, root, 0, 1, 4, 1); // B1:B5 — added SECOND, overlaps at B2
  await sgCrOpen(page, sgx); await sgCrAdd(page, { op: 'gt', v1: '50', fill: 'gold' });

  const bgB2 = await sgCellStyle(page, root, 1, 1);
  r.check(bgB2.bg === hex2rgb(CR_GREEN), '1440: two overlapping rules both match B2 — the FIRST one added (green) wins, not gold', bgB2.bg);

  await page.click(sgCell(root, 6, 1)); // B7 — inside rule 1's range (B1:B10), outside rule 2's (B1:B5)
  await page.click(`${sgx} button.sg-sw[data-bg="${CR_GOLD}"]`); // the cell's OWN fill, via the normal fill swatch
  await sgType(page, root, 6, 1, '200'); // matches rule 1 (>100)
  const b7matching = await sgCellStyle(page, root, 6, 1);
  r.check(b7matching.bg === hex2rgb(CR_GREEN), '1440: a cell with its own gold fill shows the rule colour while it matches', b7matching.bg);

  await sgType(page, root, 6, 1, '50'); // no longer matches rule 1 (not >100)
  const b7notMatching = await sgCellStyle(page, root, 6, 1);
  r.check(b7notMatching.bg === hex2rgb(CR_GOLD), '1440: once it stops matching, the cell falls back to its own gold fill', b7notMatching.bg);

  await page.evaluate(() => { _flushEd(); persist(); });
  const own = await page.evaluate((sel) => document.querySelector(sel)._sg.state().cells['6,1'].bg, sgx);
  r.check(own === CR_GOLD, `1440: the cell's own stored bg is never touched by a colour rule`, own);

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('28d-grid-edits-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 0, 1, 'a'); await sgType(page, root, 1, 1, 'b'); await sgType(page, root, 2, 1, 'c'); await sgType(page, root, 3, 1, 'd'); // B1:B4

  await sgSelectRange(page, root, 0, 1, 3, 1); // B1:B4 — ruleSort
  await sgCrOpen(page, sgx); await sgCrAdd(page, { op: 'notEmpty', fill: 'green' });
  await sgSelectRange(page, root, 5, 2, 8, 2); // C6:C9 — ruleGrow
  await sgCrOpen(page, sgx); await sgCrAdd(page, { op: 'notEmpty', fill: 'green' });
  await sgSelectRange(page, root, 0, 3, 1, 3); // D1:D2 — ruleDrop
  await sgCrOpen(page, sgx); await sgCrAdd(page, { op: 'notEmpty', fill: 'green' });

  await sgSelectRange(page, root, 0, 1, 3, 1);
  await page.click(`${sgx} button[data-a="sortA"]`);
  await page.waitForTimeout(150);
  let cr = await page.evaluate((sel) => document.querySelector(sel)._sg.state().cr, sgx);
  r.check(cr.length === 3 && JSON.stringify(cr[0].rng) === JSON.stringify([0, 1, 3, 1]), '1440: a sort leaves a rule\'s range unchanged', JSON.stringify(cr.map((x) => x.rng)));

  await page.click(`${sgx} th.sg-rh[data-r="6"]`); // strictly inside ruleGrow's rows 5-8
  await page.click(`${sgx} button[data-a="rc"]`);
  await page.waitForTimeout(100);
  await page.click('#sg-menu button[data-m="insRowA"]');
  await page.waitForTimeout(150);
  cr = await page.evaluate((sel) => document.querySelector(sel)._sg.state().cr, sgx);
  const grown = cr.find((x) => x.rng[1] === 2);
  r.check(grown && JSON.stringify(grown.rng) === JSON.stringify([5, 2, 9, 2]), '1440: inserting a row inside a rule\'s range grows it (rows 5-8 -> 5-9)', JSON.stringify(grown?.rng));

  await page.click(`${sgx} th.sg-ch[data-c="3"]`); // ruleDrop's own, only, column
  await page.click(`${sgx} button[data-a="rc"]`);
  await page.waitForTimeout(100);
  await page.click('#sg-menu button[data-m="delCol"]');
  await page.waitForTimeout(150);
  cr = await page.evaluate((sel) => document.querySelector(sel)._sg.state().cr, sgx);
  r.check(cr.length === 2 && !cr.some((x) => x.rng[1] === 3 || x.rng[3] === 3), '1440: deleting its column drops the rule entirely', JSON.stringify(cr.map((x) => x.rng)));

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('28e-remove-and-undo-820', async () => {
  const s = await openApp({ viewport: { width: 820, height: 1180 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 1, 1, '150'); // B2

  await sgSelectRange(page, root, 0, 1, 5, 1); // B1:B6
  await sgCrOpen(page, sgx);
  await sgCrAdd(page, { op: 'gt', v1: '100', fill: 'green' });
  let cr = await page.evaluate((sel) => document.querySelector(sel)._sg.state().cr, sgx);
  r.check(cr && cr.length === 1, '820: adding a rule via the real panel stores it', JSON.stringify(cr));

  await sgCrOpen(page, sgx); // reopen (same selection) to read the list and reach Remove
  const text = await page.evaluate(() => document.querySelector('#sg-crp .sg-cr-item span')?.textContent || '');
  r.check(/B1:B6/.test(text) && /greater than 100/.test(text) && /green/.test(text), '820: the rule is listed in words (range · condition · colour)', text);

  await page.click('#sg-crp .sg-cr-item button[data-i="0"]');
  await page.waitForTimeout(150);
  cr = await page.evaluate((sel) => document.querySelector(sel)._sg.state().cr, sgx);
  r.check(!cr, '820: ✕ Remove removes the rule', JSON.stringify(cr));

  await page.focus(`${sgx} .sg-gw`);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(150);
  cr = await page.evaluate((sel) => document.querySelector(sel)._sg.state().cr, sgx);
  r.check(cr && cr.length === 1, '820: one Ctrl+Z restores the removed rule', JSON.stringify(cr));

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('28f-multi-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await page.evaluate(() => popOutNote('a1'));
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const ed = document.getElementById('fw-ed-a1'); ed.focus();
    const r2 = document.createRange(); r2.selectNodeContents(ed); r2.collapse(false);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r2);
  });
  const inserted = await sgInsertViaMenu(page, '#fw-a1');
  const root = '#fw-ed-a1', sgx = '#fw-ed-a1 .sgx';
  r.check(inserted, 'Multi: a sheet mounts inside Multi\'s own .fw-ed for the colour-rules check', inserted);

  await sgType(page, root, 1, 1, '150'); // B2
  await sgSelectRange(page, root, 0, 1, 5, 1);
  await sgCrOpen(page, sgx);
  await sgCrAdd(page, { op: 'gt', v1: '100', fill: 'green' });
  const cr = await page.evaluate((sel) => document.querySelector(sel)._sg.state().cr, sgx);
  r.check(cr && cr.length === 1, 'Multi: adding a colour rule via the real button works', JSON.stringify(cr));
  const bg = await sgCellStyle(page, root, 1, 1);
  r.check(bg.bg === hex2rgb(CR_GREEN), 'Multi: the matching cell is coloured', bg.bg);

  await page.evaluate(() => _fwFlush('a1'));
  const stored = await sgStored(page);
  r.check(stored.includes('background:' + CR_GREEN), 'Multi: saving stores the coloured snapshot', stored.length);

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('28g-opening-changes-nothing', async () => {
  const sgEsc = (x) => x.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const data = { v: 1, rows: 6, cols: 4, frz: 1, mg: [[2, 0, 3, 0]], cr: [{ rng: [0, 0, 5, 0], op: 'gt', v1: '10', fill: CR_GREEN }],
    cells: { '0,0': { raw: '1', bd: 'tblr' }, '2,0': { raw: 'M' } }, colW: {} };
  const helper = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const staticHTML = await helper.page.evaluate((d) => _sgStaticHTML(d), data);
  await helper.close();
  const db = seedDB();
  db.articles[0].content = '<p>Before</p><div class="sgx" contenteditable="false" data-sg="' + sgEsc(JSON.stringify(data)) + '">' + staticHTML + '</div><p>After</p>';
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
  const { page } = s;
  const c0 = await sgStored(page);
  const u0 = await page.evaluate(() => DB.articles.find((a) => a.id === 'a1').updatedAt);

  await page.evaluate(() => selArt('a1'));
  await page.waitForTimeout(300);
  await page.evaluate(() => startEdit());
  await page.waitForTimeout(400);
  await page.evaluate(() => { _flushEd(); });
  const c1 = await sgStored(page);
  const u1 = await page.evaluate(() => DB.articles.find((a) => a.id === 'a1').updatedAt);
  r.check(c1 === c0 && u1 === u0, 'opening in edit view a note whose sheet already has cr (plus mg, frz and bd) changes nothing (17d/25g/27h\'s rule, extended)',
    `content same ${c1 === c0} · updatedAt same ${u1 === u0}`);

  await page.evaluate(() => cancelEdit());
  await page.waitForTimeout(300);
  const c2 = await sgStored(page);
  const u2 = await page.evaluate(() => DB.articles.find((a) => a.id === 'a1').updatedAt);
  r.check(c2 === c0 && u2 === u0, 'closing it again (read view) still leaves a.content and updatedAt byte-for-byte unchanged',
    `content same ${c2 === c0} · updatedAt same ${u2 === u0}`);

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('28h-merge-label-width-390', async () => {
  const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 1, 1, 'X'); await sgType(page, root, 2, 2, 'Y');
  await sgSelectRange(page, root, 1, 1, 2, 2);
  await page.click(`${sgx} button[data-a="merge"]`); // first click arms it
  await page.waitForTimeout(120);
  const box = await page.evaluate((sel) => document.querySelector(sel + ' [data-a="merge"]').getBoundingClientRect(), sgx);
  const label = await page.evaluate((sel) => document.querySelector(sel + ' [data-a="merge"]').textContent, sgx);
  r.check(/Tap again/.test(label) && box.width <= 240, '390: the armed Merge cells button is no wider than 240px', JSON.stringify({ label, width: box.width }));

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

/* ── 29. v04.66 — spreadsheet round 2b3: filters ──────────────────────────
   Real input only — the real `Filter`/`Clear filter` button, real ▾
   clicks, real checkbox clicks — never turnOnFilter/fltApply/fltSort
   called directly. Reuses sgEditA1/sgInsertViaMenu/sgCell/sgStored (17),
   sgType/sgSelectRange/sgCellText/sgDragFillMouse (25), sgLastToast (27)
   and MERGE_SIZES' three named sizes. */
async function sgFltOpen(page, root, sgx, r, c) {
  await page.click(`${sgCell(root, r, c)} .sg-fltdd`);
  await page.waitForTimeout(150);
}
async function sgFltUntick(page, label) {
  await page.click(`#sg-fltp .sg-flt-item:has-text("${label}") input[type="checkbox"]`);
}
async function sgFltOK(page) {
  await page.click('#sg-fltp .sg-flt-okbtn');
  await page.waitForTimeout(150);
}
async function sgTurnOnFilter(page, root, sgx, r1, c1, r2, c2) {
  await sgSelectRange(page, root, r1, c1, r2, c2);
  await page.click(`${sgx} button[data-a="flt"]`);
  await page.waitForTimeout(150);
}
async function sgRowDisplay(page, sgx, r) {
  return page.evaluate(({ sgx, r }) => {
    const grid = document.querySelector(sgx + ' .sg-g');
    const tr = grid && grid.tBodies[0].rows[r];
    return tr ? tr.style.display : null;
  }, { sgx, r });
}
async function sgStatusText(page, sgx) {
  return page.evaluate((sel) => document.querySelector(sel + ' .sg-status').textContent, sgx);
}
/* Seeds the same small Fruit|Qty table every 29* block starts from: a
   header, three apple rows (1, 2, 7), one pear, one plum, and a row (6)
   left entirely blank on purpose — the data range must still reach row 7
   past that gap. */
async function sgFltSeedFruit(page, root) {
  await sgType(page, root, 0, 0, 'Fruit'); await sgType(page, root, 0, 1, 'Qty');
  await sgType(page, root, 1, 0, 'apple'); await sgType(page, root, 1, 1, '2');
  await sgType(page, root, 2, 0, 'apple'); await sgType(page, root, 2, 1, '2');
  await sgType(page, root, 3, 0, 'pear');  await sgType(page, root, 3, 1, '5');
  await sgType(page, root, 4, 0, 'plum');  await sgType(page, root, 4, 1, '3');
  // row 5 left blank on purpose
  await sgType(page, root, 6, 0, 'apple'); await sgType(page, root, 6, 1, '2');
}

for (const vp of MERGE_SIZES) {
await r.block(`29a-filter-onoff-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgFltSeedFruit(page, root);

  await sgTurnOnFilter(page, root, sgx, 0, 0, 6, 1); // A1:B7
  const ddCount = await page.evaluate((sel) => document.querySelectorAll(sel + ' .sg-fltdd').length, sgx);
  r.check(ddCount === 2, `${vp.name}: both headers show a ▾ once the filter is on`, ddCount);

  await sgFltOpen(page, root, sgx, 0, 0);
  const panelBox = await page.evaluate(() => document.getElementById('sg-fltp').getBoundingClientRect());
  r.check(panelBox.x >= 0 && panelBox.y >= 0 && panelBox.x + panelBox.width <= vp.width && panelBox.y + panelBox.height <= vp.height,
    `${vp.name}: the filter panel lies fully inside the viewport`, JSON.stringify(panelBox));
  if (vp.name === '390') {
    const tapOk = await page.evaluate(() => [...document.querySelectorAll('#sg-fltp .sg-flt-q, #sg-fltp .sg-flt-btns .sg-b, #sg-fltp .sg-flt-ok .sg-b, #sg-fltp .sg-flt-item')]
      .every((el) => el.getBoundingClientRect().height >= 44));
    r.check(tapOk, '390: the panel\'s search box, buttons and checklist rows are 44px or taller', tapOk);
  }
  await sgFltUntick(page, 'apple');
  await sgFltOK(page);

  const hidden = []; for (let r2 = 0; r2 <= 6; r2++) hidden.push(await sgRowDisplay(page, sgx, r2));
  r.check(JSON.stringify(hidden) === JSON.stringify(['', 'none', 'none', '', '', '', 'none']),
    `${vp.name}: exactly the three apple rows (2, 3, 7) are hidden`, JSON.stringify(hidden));

  const status = await sgStatusText(page, sgx);
  r.check(/Showing 3 of 6 rows/.test(status), `${vp.name}: the status bar reads "Showing 3 of 6 rows"`, status);

  const rowNums = await page.evaluate((sel) => [...document.querySelectorAll(sel + ' th.sg-rh')]
    .filter((th) => th.closest('tr').style.display !== 'none').map((th) => th.textContent), sgx);
  r.check(JSON.stringify(rowNums) === JSON.stringify(['1', '4', '5', '6', '8', '9', '10', '11', '12']),
    `${vp.name}: the visible row numbers skip 2, 3 and 7 (rows 8-12 are past the filter's data range and were never hidden)`, JSON.stringify(rowNums));

  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

await r.block('29b-blanks-and-search-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgFltSeedFruit(page, root);
  await sgTurnOnFilter(page, root, sgx, 0, 0, 6, 1);

  await sgFltOpen(page, root, sgx, 0, 0);
  await sgFltUntick(page, '(Blanks)');
  await sgFltOK(page);
  const rowDisplay5 = await sgRowDisplay(page, sgx, 5);
  r.check(rowDisplay5 === 'none', '1440: unticking (Blanks) hides the empty row', rowDisplay5);

  await sgFltOpen(page, root, sgx, 0, 0);
  /* "pl" is also a substring of "apple" (a-p-P-L-e) — "plu" is unique to
     "plum" among this column's values, so it actually proves narrowing. */
  await page.fill('#sg-fltp .sg-flt-q', 'plu');
  await page.waitForTimeout(80);
  const items = await page.evaluate(() => [...document.querySelectorAll('#sg-fltp .sg-flt-item span')].map((el) => el.textContent));
  r.check(JSON.stringify(items) === JSON.stringify(['plum']), '1440: typing "plu" in the search narrows the checklist to plum only', JSON.stringify(items));
  await page.click('#sg-fltp .sg-flt-cancel');

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('29c-snapshot-and-save-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgFltSeedFruit(page, root);
  await sgTurnOnFilter(page, root, sgx, 0, 0, 6, 1);
  await sgFltOpen(page, root, sgx, 0, 0);
  await sgFltUntick(page, 'apple');
  await sgFltOK(page);

  await page.evaluate(() => { _flushEd(); persist(); });
  const stored = await sgStored(page);
  const trCount = (stored.match(/<tr>/g) || []).length;
  r.check(trCount === 7, '1440: after saving, .sg-static has all 7 rows', trCount);
  const dataSg = await page.evaluate((sel) => document.querySelector(sel).getAttribute('data-sg'), sgx);
  r.check(/"flt"/.test(dataSg), '1440: data-sg carries flt', true);

  await page.waitForTimeout(300);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__appBooted === true);
  await page.evaluate(() => selArt('a1'));
  await page.waitForTimeout(400);
  const readHidden = []; for (let r2 = 0; r2 <= 6; r2++) readHidden.push(await sgRowDisplay(page, '#p3c .sgx', r2));
  r.check(JSON.stringify(readHidden) === JSON.stringify(['', 'none', 'none', '', '', '', 'none']),
    '1440: after a reload, the read view shows the same rows hidden', JSON.stringify(readHidden));

  const c0 = await sgStored(page), u0 = await page.evaluate(() => DB.articles.find((a) => a.id === 'a1').updatedAt);
  await sgFltOpen(page, '#p3c', '#p3c .sgx', 0, 0);
  await sgFltUntick(page, 'pear');
  await sgFltOK(page);
  const readHidden2 = await sgRowDisplay(page, '#p3c .sgx', 3);
  r.check(readHidden2 === 'none', '1440: filtering in the read view still changes what is shown', readHidden2);
  const c1 = await sgStored(page), u1 = await page.evaluate(() => DB.articles.find((a) => a.id === 'a1').updatedAt);
  r.check(c1 === c0 && u1 === u0, '1440: filtering in the read view leaves a.content and updatedAt byte-identical',
    `content same ${c1 === c0} · updatedAt same ${u1 === u0}`);

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('29d-refusals-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 0, 0, 'Fruit'); await sgType(page, root, 0, 1, 'Qty');
  await sgType(page, root, 1, 0, 'apple'); await sgType(page, root, 1, 1, '2');
  await sgType(page, root, 2, 0, 'pear');  await sgType(page, root, 2, 1, '5');
  await sgType(page, root, 3, 0, 'plum');  await sgType(page, root, 3, 1, '3');
  await sgType(page, root, 4, 0, 'apple'); await sgType(page, root, 4, 1, '2');

  await sgTurnOnFilter(page, root, sgx, 0, 0, 4, 1);
  await sgFltOpen(page, root, sgx, 0, 0);
  await sgFltUntick(page, 'apple');
  await sgFltOK(page);
  const hiddenNow = await sgRowDisplay(page, sgx, 1);
  r.check(hiddenNow === 'none', 'setup: apple rows are hidden before the refusal checks', hiddenNow);

  async function refusalRoundTrip(label, toastPattern, act) {
    const before = await page.evaluate((sel) => document.querySelector(sel).getAttribute('data-sg'), sgx);
    const depthBefore = await page.evaluate((sel) => document.querySelector(sel)._sg.undoDepth(), sgx);
    await act();
    await page.waitForTimeout(150);
    const after = await page.evaluate((sel) => document.querySelector(sel).getAttribute('data-sg'), sgx);
    r.check(before === after, `${label}: data-sg is byte-identical before and after the refused attempt`, before === after ? 'unchanged' : 'CHANGED');
    const toastText = await sgLastToast(page);
    r.check(toastPattern.test(toastText || ''), `${label}: a toast explains the refusal`, JSON.stringify(toastText));
    const depthAfter = await page.evaluate((sel) => document.querySelector(sel)._sg.undoDepth(), sgx);
    r.check(depthAfter === depthBefore, `${label}: the refusal added no undo step (undo stack depth unchanged: ${depthBefore})`, `${depthBefore} -> ${depthAfter}`);
  }

  /* D3,D4 (rows 2,3 — pear/plum) rather than D1,D2: row 1 (apple) is
     hidden, and a real click can never land on a display:none cell — using
     it here would hang the check, not prove anything about the app. */
  await sgType(page, root, 2, 3, '1'); await sgType(page, root, 3, 3, '2'); // D3,D4 — a plain visible source to drag from
  await refusalRoundTrip('fill-handle drag', /filter/i, async () => {
    await sgSelectRange(page, root, 2, 3, 3, 3);
    await sgDragFillMouse(page, root, sgx, 6, 3);
  });

  await refusalRoundTrip('Fill down', /filter/i, async () => {
    await sgSelectRange(page, root, 2, 3, 3, 3);
    await page.click(`${sgx} button[data-a="fill"]`);
  });

  await page.click(sgCell(root, 2, 3));
  await page.keyboard.press('Control+c');
  await refusalRoundTrip('paste', /filter/i, async () => {
    await page.click(sgCell(root, 3, 3), { button: 'right' });
    await page.waitForTimeout(100);
    await page.click('#sg-menu button[data-m="pasteH"]');
  });

  await refusalRoundTrip('insert row', /filter/i, async () => {
    await page.click(`${sgx} th.sg-rh[data-r="2"]`);
    await page.click(`${sgx} button[data-a="rc"]`);
    await page.waitForTimeout(100);
    await page.click('#sg-menu button[data-m="insRowA"]');
  });

  await refusalRoundTrip('delete row', /filter/i, async () => {
    await page.click(`${sgx} th.sg-rh[data-r="2"]`);
    await page.click(`${sgx} button[data-a="rc"]`);
    await page.waitForTimeout(100);
    await page.click('#sg-menu button[data-m="delRow"]');
  });

  await refusalRoundTrip('merge', /filter/i, async () => {
    await sgSelectRange(page, root, 2, 3, 2, 4);
    await page.click(`${sgx} button[data-a="merge"]`);
  });

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('29e-visible-only-820', async () => {
  const s = await openApp({ viewport: { width: 820, height: 1180 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  /* Only ONE hidden row (row 1) this time — a real drag/click can never
     land on a display:none cell, so every selection below is made between
     row 0 and row 3, both always visible, with the hidden row 1 simply
     falling inside that range (exactly as it would for the owner clicking
     A1 then shift-clicking A4). */
  await sgType(page, root, 0, 0, 'Fruit'); await sgType(page, root, 0, 1, 'Qty');
  await sgType(page, root, 1, 0, 'apple'); await sgType(page, root, 1, 1, '2');
  await sgType(page, root, 2, 0, 'pear');  await sgType(page, root, 2, 1, '5');
  await sgType(page, root, 3, 0, 'plum');  await sgType(page, root, 3, 1, '3');

  await sgTurnOnFilter(page, root, sgx, 0, 0, 3, 1);
  await sgFltOpen(page, root, sgx, 0, 0);
  await sgFltUntick(page, 'apple');
  await sgFltOK(page);

  await page.click(sgCell(root, 0, 0)); // A1
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(80);
  const nameAfterDown = await page.evaluate((sel) => document.querySelector(sel + ' .sg-name').textContent, sgx);
  r.check(nameAfterDown === 'A3', '820: ArrowDown from A1 skips the hidden apple row (A2) and lands on A3 (pear)', nameAfterDown);

  await sgSelectRange(page, root, 0, 0, 3, 0); // A1:A4 — corners visible, the hidden A2 falls inside
  await page.click(`${sgx} button[data-a="bold"]`);
  await page.waitForTimeout(100);
  const bolds = await page.evaluate((sel) => {
    const st = document.querySelector(sel)._sg.state();
    return [1, 2, 3].map((r2) => !!(st.cells[r2 + ',0'] || {}).b);
  }, sgx);
  r.check(JSON.stringify(bolds) === JSON.stringify([false, true, true]),
    '820: Bold on A1:A4 skips the hidden apple row (2), bolds pear/plum (3, 4) only', JSON.stringify(bolds));

  await sgSelectRange(page, root, 0, 1, 3, 1); // B1:B4
  await page.keyboard.press('Delete');
  await page.waitForTimeout(100);
  const qty = await page.evaluate((sel) => {
    const st = document.querySelector(sel)._sg.state();
    return [1, 2, 3].map((r2) => (st.cells[r2 + ',1'] || {}).raw ?? '');
  }, sgx);
  r.check(JSON.stringify(qty) === JSON.stringify(['2', '', '']),
    '820: Clear contents on B1:B4 leaves the hidden row\'s value (2) and clears the visible ones (3, 4)', JSON.stringify(qty));

  await sgSelectRange(page, root, 0, 0, 3, 1); // A1:B4 — header + all 3 data rows, 1 hidden
  await page.keyboard.press('Control+c');
  await page.click(`${sgx} button[data-a="flt"]`); // Clear filter — nothing hidden now, so paste is allowed
  await page.waitForTimeout(100);
  await page.click(sgCell(root, 0, 3), { button: 'right' }); // D1
  await page.waitForTimeout(100);
  await page.click('#sg-menu button[data-m="pasteH"]');
  await page.waitForTimeout(150);
  const pastedD = []; for (let r2 = 0; r2 <= 2; r2++) pastedD.push(await sgCellText(page, root, r2, 3));
  r.check(pastedD[0] === 'Fruit' && pastedD[1] === 'pear' && pastedD[2] === 'plum',
    '820: the clip captured while filtered held only the header + visible rows (pear, plum) — 3 rows, not 4', JSON.stringify(pastedD));

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('29f-sort-from-panel-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 0, 0, 'Name');
  await sgType(page, root, 1, 0, 'banana');
  await sgType(page, root, 2, 0, 'apple');
  await sgType(page, root, 3, 0, 'cherry');

  await sgTurnOnFilter(page, root, sgx, 0, 0, 3, 0); // A1:A4, single column
  await sgFltOpen(page, root, sgx, 0, 0);
  await page.click('#sg-fltp .sg-flt-sa'); // Sort A→Z
  await page.waitForTimeout(150);
  await page.click('#sg-fltp .sg-fltx');

  /* sgCellText reads the header cell's full textContent, which includes its
     own ▾ button's glyph ("Name▾") — strip it before comparing. */
  const names = []; for (let r2 = 0; r2 <= 3; r2++) names.push((await sgCellText(page, root, r2, 0)).replace('▾', ''));
  r.check(JSON.stringify(names) === JSON.stringify(['Name', 'apple', 'banana', 'cherry']),
    '1440: Sort A→Z from the panel sorts the data rows, the header stays in row 1', JSON.stringify(names));

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('29g-columns-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 0, 2, 'X'); await sgType(page, root, 0, 3, 'Y'); // C1, D1 — the filter's header
  await sgType(page, root, 1, 2, 'a'); await sgType(page, root, 1, 3, 'p');
  await sgType(page, root, 2, 2, 'b'); await sgType(page, root, 2, 3, 'q');

  await sgTurnOnFilter(page, root, sgx, 0, 2, 2, 3); // C1:D3
  await sgFltOpen(page, root, sgx, 0, 2);
  await sgFltUntick(page, 'a');
  await sgFltOK(page);
  let flt = await page.evaluate((sel) => document.querySelector(sel)._sg.state().flt, sgx);
  r.check(flt.c1 === 2 && flt.c2 === 3 && flt.hide['2'] && flt.hide['2'].length === 1,
    'setup: the filter is on C:D with a hide entry on column C (index 2)', JSON.stringify(flt));

  await page.click(`${sgx} th.sg-ch[data-c="0"]`);
  await page.click(`${sgx} button[data-a="rc"]`);
  await page.waitForTimeout(100);
  await page.click('#sg-menu button[data-m="insColL"]');
  await page.waitForTimeout(150);
  flt = await page.evaluate((sel) => document.querySelector(sel)._sg.state().flt, sgx);
  r.check(flt.c1 === 3 && flt.c2 === 4 && flt.hide['3'] && !flt.hide['2'],
    '1440: inserting a column left of the filter shifts c1/c2 (2,3 -> 3,4) and re-points the hide key (2 -> 3)', JSON.stringify(flt));

  await page.click(`${sgx} th.sg-ch[data-c="3"]`); // the shifted filter column carrying the hide entry
  await page.click(`${sgx} button[data-a="rc"]`);
  await page.waitForTimeout(100);
  await page.click('#sg-menu button[data-m="delCol"]');
  await page.waitForTimeout(150);
  flt = await page.evaluate((sel) => document.querySelector(sel)._sg.state().flt, sgx);
  r.check(!!flt && flt.c1 === 3 && flt.c2 === 3 && (!flt.hide || !flt.hide['3']),
    '1440: deleting that filter column drops its own hide entry — the filter itself stays, one column left', JSON.stringify(flt));

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('29h-multi-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await page.evaluate(() => popOutNote('a1'));
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const ed = document.getElementById('fw-ed-a1'); ed.focus();
    const r2 = document.createRange(); r2.selectNodeContents(ed); r2.collapse(false);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r2);
  });
  const inserted = await sgInsertViaMenu(page, '#fw-a1');
  const root = '#fw-ed-a1', sgx = '#fw-ed-a1 .sgx';
  r.check(inserted, 'Multi: a sheet mounts inside Multi\'s own .fw-ed for the filter check', inserted);

  await sgType(page, root, 0, 0, 'Fruit');
  await sgType(page, root, 1, 0, 'apple');
  await sgType(page, root, 2, 0, 'pear');

  await sgTurnOnFilter(page, root, sgx, 0, 0, 2, 0);
  await sgFltOpen(page, root, sgx, 0, 0);
  await sgFltUntick(page, 'apple');
  await sgFltOK(page);
  const hiddenRow = await sgRowDisplay(page, sgx, 1);
  r.check(hiddenRow === 'none', 'Multi: filtering via the real panel hides the apple row', hiddenRow);

  await page.evaluate(() => _fwFlush('a1'));
  const stored = await sgStored(page);
  const trCount = (stored.match(/<tr>/g) || []).length;
  r.check(trCount === 3, 'Multi: saving keeps all 3 rows in the snapshot', trCount);

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('29i-opening-changes-nothing', async () => {
  const sgEsc = (x) => x.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const data = { v: 1, rows: 6, cols: 4, frz: 1, mg: [[2, 2, 3, 2]], cr: [{ rng: [0, 0, 5, 0], op: 'gt', v1: '10', fill: CR_GREEN }],
    flt: { r: 0, c1: 0, c2: 1, hide: { 1: ['5'] } },
    cells: { '0,0': { raw: 'H', bd: 'tblr' }, '0,1': { raw: 'Q' }, '1,1': { raw: '5' }, '2,2': { raw: 'M' } }, colW: {} };
  const helper = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const staticHTML = await helper.page.evaluate((d) => _sgStaticHTML(d), data);
  await helper.close();
  const db = seedDB();
  db.articles[0].content = '<p>Before</p><div class="sgx" contenteditable="false" data-sg="' + sgEsc(JSON.stringify(data)) + '">' + staticHTML + '</div><p>After</p>';
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
  const { page } = s;
  const c0 = await sgStored(page);
  const u0 = await page.evaluate(() => DB.articles.find((a) => a.id === 'a1').updatedAt);

  await page.evaluate(() => selArt('a1'));
  await page.waitForTimeout(300);
  await page.evaluate(() => startEdit());
  await page.waitForTimeout(400);
  await page.evaluate(() => { _flushEd(); });
  const c1 = await sgStored(page);
  const u1 = await page.evaluate(() => DB.articles.find((a) => a.id === 'a1').updatedAt);
  r.check(c1 === c0 && u1 === u0, 'opening in edit view a note whose sheet already has flt (plus cr, mg, frz and bd) changes nothing',
    `content same ${c1 === c0} · updatedAt same ${u1 === u0}`);

  await page.evaluate(() => cancelEdit());
  await page.waitForTimeout(300);
  const c2 = await sgStored(page);
  const u2 = await page.evaluate(() => DB.articles.find((a) => a.id === 'a1').updatedAt);
  r.check(c2 === c0 && u2 === u0, 'closing it again (read view) still leaves a.content and updatedAt byte-for-byte unchanged',
    `content same ${c2 === c0} · updatedAt same ${u2 === u0}`);

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('29j-clear-filter-390', async () => {
  const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 0, 0, 'Fruit');
  await sgType(page, root, 1, 0, 'apple');
  await sgType(page, root, 2, 0, 'pear');

  await sgTurnOnFilter(page, root, sgx, 0, 0, 2, 0);
  await sgFltOpen(page, root, sgx, 0, 0);
  await sgFltUntick(page, 'apple');
  await sgFltOK(page);
  const depthBefore = await page.evaluate((sel) => document.querySelector(sel)._sg.undoDepth(), sgx);
  const hiddenBefore = await sgRowDisplay(page, sgx, 1);
  r.check(hiddenBefore === 'none', 'setup: apple is hidden before Clear filter', hiddenBefore);

  const label = await page.evaluate((sel) => document.querySelector(sel + ' [data-a="flt"]').textContent, sgx);
  r.check(label === 'Clear filter', '390: the toolbar button now reads Clear filter', label);
  await page.click(`${sgx} button[data-a="flt"]`);
  await page.waitForTimeout(150);

  const flt = await page.evaluate((sel) => document.querySelector(sel)._sg.state().flt, sgx);
  r.check(!flt, '390: Clear filter drops flt entirely', JSON.stringify(flt));
  const hiddenAfter = await sgRowDisplay(page, sgx, 1);
  r.check(hiddenAfter === '', '390: every row is visible again', hiddenAfter);
  const depthAfter = await page.evaluate((sel) => document.querySelector(sel)._sg.undoDepth(), sgx);
  r.check(depthAfter === depthBefore + 1, '390: Clear filter is exactly one more undo step', `${depthBefore} -> ${depthAfter}`);

  await page.focus(`${sgx} .sg-gw`);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(150);
  const restored = await page.evaluate((sel) => document.querySelector(sel)._sg.state().flt, sgx);
  r.check(restored && restored.hide && restored.hide['0'] && restored.hide['0'].includes('apple'),
    '390: one Ctrl+Z restores the filter with its hide list', JSON.stringify(restored));

  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

/* v04.65 — section 30: deleting a folder must not delete its notes (I1).
   Up to v04.64 trashFolder() tombstoned the notes inside a deleted folder
   (it only UNFILES them) and mergeDB() also read a folder Trash entry's
   subtree.articles as deletions, so the next sync removed every note that
   had been in the folder, on every device. 30a deletes through the real
   folder dialog (sidebar 📚 Folders → 🗑 → confirm); the merge checks call
   mergeDB() directly, as sections 8/9 do — it is a data path. */
function f30Snapshot(page) { return page.evaluate(() => JSON.parse(JSON.stringify(DB))); }
/* v05.68 — updated in place, with the reason: the owner CHANGED D6 on 4 Nov 2026 ("B, delete folders with notes, Trash with Undo"). Until v05.67
   the real 🗑 click on f1 (which holds a1, and a2 in its subfolder f1a) was REFUSED. Now it deletes: the folder, its subfolder and the notes whose
   only folders are inside go to Trash as ONE group, and the tombstones name exactly those four ids (the v04.65 lesson still holds: a note that is
   NOT removed is never named). Every merge below is still the data path: a stale device must lose the deleted group and no kept note may vanish. */
await r.block('30a-folder-delete-keeps-notes-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  page.on('dialog', (d) => d.accept());
  const other = await f30Snapshot(page);
  await page.waitForTimeout(30);
  await page.locator('button:has-text("Folders").sb-tb-btn').first().click();
  await page.waitForTimeout(450);
  await page.locator('#pkList .pr[data-fid="f1"] .pk-act[title="Delete"]').click();
  await page.waitForTimeout(300);
  const out = await page.evaluate(({ other }) => {
    const ids = (d) => (d.articles || []).map((a) => a.id).sort();
    const merged1 = mergeDB(JSON.parse(JSON.stringify(other)), JSON.parse(JSON.stringify(DB)));
    const merged2 = mergeDB(JSON.parse(JSON.stringify(DB)), JSON.parse(JSON.stringify(other)));
    const tr = DB.trash.filter((t) => t.type === 'folder');
    return {
      foldersGone: !DB.folders.some((f) => f.id === 'f1' || f.id === 'f1a'),
      local: ids(DB), tombs: (DB.tombstones || []).map((t) => t.id).sort(),
      group: tr.length === 1 ? { root: tr[0].item.id, sub: tr[0].subtree.folders.map((f) => f.id), notes: tr[0].subtree.articles.map((a) => a.id).sort() } : tr.length,
      otherAfter: ids(merged1), localAfter: ids(merged2),
      otherFolders: merged1.folders.map((f) => f.id).sort(),
    };
  }, { other });
  r.check(out.foldersGone, '1440: a real 🗑 click on a folder that holds notes now deletes the folder and its subfolder (the owner\'s new D6)', JSON.stringify(out));
  r.check(JSON.stringify(out.local) === '["a3"]' && JSON.stringify(out.group) === '{"root":"f1","sub":["f1a"],"notes":["a1","a2"]}', '1440: the notes whose only folders were inside went to Trash WITH the folder, as one group', JSON.stringify(out));
  r.check(JSON.stringify(out.tombs) === '["a1","a2","f1","f1a"]', 'the tombstones name exactly what was removed (f1, f1a, a1, a2)', JSON.stringify(out.tombs));
  r.check(JSON.stringify(out.otherAfter) === '["a3"]', 'after a sync, the OTHER (stale) device has lost the deleted group and kept every other note', JSON.stringify(out.otherAfter));
  r.check(JSON.stringify(out.localAfter) === '["a3"]', 'after a sync back from a stale copy, nothing of the group comes back on THIS device', JSON.stringify(out.localAfter));
  r.check(!out.otherFolders.includes('f1') && !out.otherFolders.includes('f1a'), 'the folders\' deletion reaches the other device', JSON.stringify(out.otherFolders));
  r.check(s.errors.length === 0, '1440: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('30b-empty-trash-keeps-notes', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  page.on('dialog', (d) => d.accept());
  const out = await page.evaluate(() => {
    const other = JSON.parse(JSON.stringify(DB));
    /* v04.77 — updated in place: empty the folder first (a folder holding
       notes can no longer be deleted), then delete it and empty Trash */
    ['a1', 'a2'].forEach((id) => { DB.articles.find((x) => x.id === id).folderIds = ['f2']; });
    trashFolder('f1'); emptyTrash();
    const ids = (d) => (d.articles || []).map((a) => a.id).sort();
    return { trash: DB.trash.length, tombs: DB.tombstones.map((t) => t.id).sort(),
      otherAfter: ids(mergeDB(other, JSON.parse(JSON.stringify(DB)))) };
  });
  r.check(out.trash === 0 && !out.tombs.includes('a1') && !out.tombs.includes('a2'),
    'emptying Trash after deleting a folder never marks the folder\'s notes deleted', JSON.stringify(out));
  r.check(JSON.stringify(out.otherAfter) === '["a1","a2","a3"]', 'and a sync after emptying Trash keeps every note', JSON.stringify(out.otherAfter));
  await s.close();
});

await r.block('30c-old-build-marks-are-ignored', async () => {
  /* What a v04.64-or-older device writes after deleting folder f1: a1/a2
     alive and unfiled, yet tombstoned, plus a Trash entry listing them. */
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  const out = await page.evaluate(() => {
    const clean = JSON.parse(JSON.stringify(DB));
    const old = JSON.parse(JSON.stringify(DB));
    const at = new Date(Date.now() + 1000).toISOString();
    const inF = old.articles.filter((a) => ['f1', 'f1a'].some((f) => a.folderIds.includes(f)));
    old.trash = [{ id: 'tx', type: 'folder', item: old.folders.find((f) => f.id === 'f1'),
      subtree: { folders: old.folders.filter((f) => f.id === 'f1a'), articles: JSON.parse(JSON.stringify(inF)) }, deletedAt: at }];
    old.tombstones = ['f1', 'f1a', ...inF.map((a) => a.id)].map((id) => ({ id, deletedAt: at }));
    old.folders = old.folders.filter((f) => f.id !== 'f1' && f.id !== 'f1a');
    old.articles.forEach((a) => { a.folderIds = a.folderIds.filter((f) => f !== 'f1' && f !== 'f1a'); });
    const ids = (d) => (d.articles || []).map((a) => a.id).sort();
    return { a: ids(mergeDB(JSON.parse(JSON.stringify(clean)), JSON.parse(JSON.stringify(old)))),
      b: ids(mergeDB(JSON.parse(JSON.stringify(old)), JSON.parse(JSON.stringify(clean)))) };
  });
  r.check(JSON.stringify(out.a) === '["a1","a2","a3"]' && JSON.stringify(out.b) === '["a1","a2","a3"]',
    'a notebook written by an older build (notes alive but marked deleted) no longer deletes those notes in a sync, either direction', JSON.stringify(out));
  await s.close();
});

await r.block('30d-real-note-delete-still-syncs', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  const out = await page.evaluate(() => {
    const other = JSON.parse(JSON.stringify(DB));
    trashArt('a2');
    const ids = (d) => (d.articles || []).map((a) => a.id).sort();
    return { other: ids(mergeDB(other, JSON.parse(JSON.stringify(DB)))), back: ids(mergeDB(JSON.parse(JSON.stringify(DB)), other)) };
  });
  r.check(JSON.stringify(out.other) === '["a1","a3"]' && JSON.stringify(out.back) === '["a1","a3"]',
    'deleting a NOTE on purpose still removes it on every device (guard: the fix must not resurrect real deletions)', JSON.stringify(out));
  await s.close();
});

await r.block('30e-lost-notes-come-back-once', async () => {
  /* A notebook this bug already damaged: a1/a2 gone from DB.articles, their
     copies in the folder's Trash entry, tombstoned with that entry's stamp.
     a2 was then deleted on purpose (an article Trash entry, later stamp):
     it must stay deleted. */
  const db = seedDB();
  const at = '2026-09-20T10:00:00.000Z', later = '2026-09-21T10:00:00.000Z';
  const inF = db.articles.filter((a) => a.id === 'a1' || a.id === 'a2');
  const a2 = db.articles.find((a) => a.id === 'a2');
  db.trash = [
    { id: 't1', type: 'folder', item: db.folders.find((f) => f.id === 'f1'), subtree: { folders: db.folders.filter((f) => f.id === 'f1a'), articles: JSON.parse(JSON.stringify(inF)) }, deletedAt: at },
    { id: 't2', type: 'article', item: JSON.parse(JSON.stringify(a2)), deletedAt: later },
  ];
  db.tombstones = [{ id: 'f1', deletedAt: at }, { id: 'f1a', deletedAt: at }, { id: 'a1', deletedAt: at }, { id: 'a2', deletedAt: later }];
  db.folders = db.folders.filter((f) => f.id !== 'f1' && f.id !== 'f1a');
  db.articles = db.articles.filter((a) => a.id === 'a3');
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db });
  const { page } = s;
  const out = await page.evaluate(() => ({
    ids: DB.articles.map((a) => a.id).sort(),
    unfiled: !(DB.articles.find((a) => a.id === 'a1') || {folderIds:[1]}).folderIds.length,
    fresh: (DB.articles.find((a) => a.id === 'a1') || {}).updatedAt > '2026-09-22',
    tombs: DB.tombstones.map((t) => t.id).sort(),
    rec: DB._folderNoteRecoveryV1,
  }));
  r.check(JSON.stringify(out.ids) === '["a1","a3"]', 'on boot, a note a folder deletion had removed (a1) comes back from the folder\'s Trash copy', JSON.stringify(out));
  r.check(out.unfiled && out.fresh, 'they come back unfiled, with a fresh updatedAt so every device keeps them', JSON.stringify(out));
  r.check(!out.tombs.includes('a1') && out.tombs.includes('a2') && !out.ids.includes('a2'),
    'its deletion mark is cleared; a note from the same folder deleted on purpose later (a2) stays deleted', JSON.stringify(out));
  r.check(out.rec && JSON.stringify(out.rec.restored.slice().sort()) === '["a1"]', 'the repair records what it restored (I8)', JSON.stringify(out.rec));
  await page.evaluate(() => { _flushEverythingOut && _flushEverythingOut(); });
  await page.waitForTimeout(400);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__appBooted === true);
  const n2 = await page.evaluate(() => DB.articles.length);
  r.check(n2 === 2, 'the repair runs once: a reload does not add copies', String(n2));
  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

/* v04.67 — section 31: no empty gap between Contents and the note when the
   Sidepane sits "below Contents". Owner-reported (screenshot, 24 Sep): with
   DB.theme.pinPanelPos === 'below' both panels share ONE column on the same
   side, yet _syncP3CPadding()/_fwSyncBodyPadding() ADDED their widths, so
   the note started a whole Sidepane width away from Contents. Measured in
   both pop-ups, both Contents sides, both Sidepane positions, at 820 and
   1440 (the phone draws no side panels at all, v04.34 — checked too). */
const GAP_NOTE = '<h1>Title</h1><p>a</p><h2>One</h2><p>b</p><h2>Two</h2><p>c</p><h2>Three</h2><p>d</p>';
for (const vp of [{ name: '1440', width: 1440, height: 900 }, { name: '820', width: 820, height: 1180 }]) {
await r.block(`31a-no-gap-beside-panels-${vp.name}`, async () => {
  for (const side of ['left', 'right']) for (const pos of ['below', 'side']) for (const mode of ['single', 'multi']) {
    const db = seedDB(); db.articles[0].content = GAP_NOTE; db.theme.tocSide = side; db.theme.pinPanelPos = pos;
    const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db });
    const { page } = s;
    await page.evaluate(() => { selArt('a1'); startEdit(); });
    await page.waitForTimeout(400);
    if (mode === 'single') await page.evaluate(() => openNoteModal());
    else await page.evaluate(() => popOutNote('a1'));
    await page.waitForTimeout(900);
    const g = await page.evaluate((mode) => {
      const box = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return b.width ? { l: b.left, r: b.right } : null; };
      const area = mode === 'single' ? document.getElementById('p3c') : document.querySelector('.fw-editarea');
      const cs = area && getComputedStyle(area);
      const ab = box(area);
      return { toc: box(document.getElementById('toc-panel')), pin: box(document.getElementById('pin-panel')),
        inner: ab && cs ? { l: ab.l + parseFloat(cs.paddingLeft), r: ab.r - parseFloat(cs.paddingRight) } : null };
    }, mode);
    const tag = `${vp.name} ${mode}, Contents ${side}, Sidepane ${pos}`;
    if (!g.toc || !g.inner) { r.check(false, `${tag}: Contents and the note area are both drawn`, JSON.stringify(g)); await s.close(); continue; }
    const panels = [g.toc, g.pin].filter(Boolean);
    const leftEdge = Math.max(0, ...panels.filter((p) => p.r <= g.inner.l + 1).map((p) => p.r));
    const rightEdge = Math.min(1e9, ...panels.filter((p) => p.l >= g.inner.r - 1).map((p) => p.l));
    const gapL = side === 'left' || (pos === 'side' && g.pin && g.pin.r <= g.inner.l + 1) ? g.inner.l - leftEdge : 0;
    const gapR = side === 'right' || (pos === 'side' && g.pin && g.pin.l >= g.inner.r - 1) ? rightEdge - g.inner.r : 0;
    const overlap = panels.some((p) => p.r > g.inner.l + 1 && p.l < g.inner.r - 1);
    r.check(!overlap && gapL <= 2 && gapR <= 2,
      `${tag}: the note starts right beside the panels — no empty gap, no overlap`, JSON.stringify({ gapL, gapR, overlap, ...g }));
    await s.close();
  }
});
}
await r.block('31b-phone-no-side-padding-390', async () => {
  const db = seedDB(); db.articles[0].content = GAP_NOTE; db.theme.tocSide = 'left'; db.theme.pinPanelPos = 'below';
  const s = await openApp({ viewport: { width: 390, height: 844 }, db });
  const { page } = s;
  await page.evaluate(() => { selArt('a1'); startEdit(); });
  await page.waitForTimeout(400);
  await page.evaluate(() => openNoteModal());
  await page.waitForTimeout(700);
  const g = await page.evaluate(() => { const p = document.getElementById('p3c'); return { pl: p.style.paddingLeft, pr: p.style.paddingRight, pin: !!document.getElementById('pin-panel') }; });
  r.check(!g.pl && !g.pr && !g.pin, '390 Single: no side panel and no side padding on a phone (v04.34 shape unchanged)', JSON.stringify(g));
  await s.close();
});

/* v04.68 — section 32: sync in both directions, for every kind of change.
   tools/sync-audit.mjs boots the real app and, for 114 operations, makes the
   change on device A through the function the UI calls, then merges it into
   device B's stale copy in BOTH directions and checks that it arrived, that
   nothing else changed, and that the two devices agree afterwards. v04.67
   failed 51 of them (plus the 2 undo rows, KNOWN: undo stays local). Kept as
   its own script so it can be run alone in ~6s; this block runs it whole. */
await r.block('32-sync-audit-all-directions', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sync-audit.mjs', import.meta.url).pathname, '--vp', '1440,900'], { encoding: 'utf8', timeout: 300000 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const m = /TOTAL (\d+): PASS (\d+), FAIL (\d+), BY-DESIGN (\d+), KNOWN (\d+), NOTRUN (\d+), ERROR (\d+)/.exec(txt);
  r.check(!!m, 'the sync audit ran to the end', txt.slice(-400));
  if (!m) return;
  const [, total, pass, fail, , known, notrun, err] = m.map(Number);
  const bad = txt.split('\n').filter((l) => /^(FAIL|ERROR|NOTRUN)\b/.test(l)).slice(0, 8).join(' | ');
  r.check(fail === 0 && err === 0 && notrun === 0,
    'every change reaches the other device and survives the merge back, in both directions (${total} operations; 116 since v04.77)', `PASS ${pass}/${total}, FAIL ${fail}, ERROR ${err}, NOTRUN ${notrun} ${bad}`);
  r.check(known === 2, 'only the two recorded undo rows are KNOWN (undo stays local)', `KNOWN ${known}`);
  r.check(out.status === 0, 'the sync audit exits cleanly', `exit ${out.status}`);
});

/* v04.69 — section 33: the sidebar's bottom row, and no backup balloon.
   Owner, 25 Sep, with two phone screenshots: "Don't want to see the baloon"
   (the "No backup yet" toast on every launch, covering the bottom row) and
   "put these short cut button at the bottom: Recent and MyWall in between
   New Note and Folders". */
const TOAST_SPY = () => { window.__toasts = []; new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => {
  if (n.nodeType === 1 && n.classList && n.classList.contains('toast')) window.__toasts.push(n.textContent); }))).observe(document, { childList: true, subtree: true }); };
for (const vp of [{ name: '390', width: 390, height: 844 }, { name: '820', width: 820, height: 1180 }, { name: '1440', width: 1440, height: 900 }]) {
await r.block(`33a-bottom-row-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB(), initScript: TOAST_SPY });
  const { page } = s;
  if (vp.width < 1200) await page.evaluate(() => showPane('sb'));
  await page.waitForTimeout(3500);
  const g = await page.evaluate(() => {
    const t = document.getElementById('sb-toolbar'); const tb = t.getBoundingClientRect();
    const btns = [...t.querySelectorAll('.sb-tb-btn')].map((b) => { const q = b.getBoundingClientRect();
      return { t: b.textContent.trim(), l: q.left, r: q.right, top: q.top, b: q.bottom, h: q.height, clip: b.scrollWidth > b.clientWidth + 1 }; });
    return { tb: { l: tb.left, r: tb.right }, btns, vw: innerWidth, vh: innerHeight, toasts: window.__toasts || [] };
  });
  const names = g.btns.map((b) => b.t.replace(/^[^A-Za-z]+/, '').trim());
  r.check(JSON.stringify(names) === '["New Note","Recent","MyWall","Folders"]', `${vp.name}: the bottom row reads New Note · Recent · MyWall · Folders, in that order`, JSON.stringify(names));
  const minH = vp.width < 1200 ? 44 : 40;
  r.check(g.btns.every((b) => b.h >= minH && !b.clip && b.l >= g.tb.l - 0.5 && b.r <= g.tb.r + 0.5 && b.b <= g.vh + 0.5 && b.top >= 0),
    `${vp.name}: all four are at least ${minH}px tall, fully on screen, inside the sidebar, no word cut off`, JSON.stringify(g.btns));
  if (vp.width < 1200) r.check(new Set(g.btns.map((b) => Math.round(b.top))).size === 1, `${vp.name}: all four sit on one row`, JSON.stringify(g.btns.map((b) => Math.round(b.top))));
  for (const [label, sf] of [['Recent', 'sf-recent'], ['MyWall', 'sf-mywall']]) {
    if (vp.width < 1200) await page.evaluate(() => showPane('sb'));
    await page.locator('#sb-toolbar .sb-tb-btn', { hasText: label }).click();
    await page.waitForTimeout(400);
    const st = await page.evaluate(() => ({ folder: ST.folder, p2: document.getElementById('p2').classList.contains('mob-open') }));
    r.check(st.folder === sf && (vp.width >= 1200 || st.p2), `${vp.name}: a real tap on ${label} opens that list${vp.width < 1200 ? ' (the note list slides in)' : ''}`, JSON.stringify(st));
  }
  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}
/* The reminder fired 6s after boot (setTimeout in the boot sequence), so
   each case waits 7.5s — a shorter wait saw nothing on v04.68 either. */
await r.block('33b-no-backup-balloon-390', async () => {
  for (const [label, cfg] of [['never backed up', null], ['last backup 30 days ago', { lastAt: Date.now() - 30 * 864e5, lastName: 'old.json' }]]) {
    const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB(),
      initScript: `(${TOAST_SPY.toString()})();` + (cfg ? ` try{ localStorage.setItem('siyagah-backup-cfg', ${JSON.stringify(JSON.stringify(cfg))}); }catch(e){}` : '') });
    await s.page.waitForTimeout(7500);
    const t = await s.page.evaluate(() => window.__toasts || []);
    r.check(!t.some((x) => /No backup yet|Last backup was/.test(x)), `390, ${label}: no backup reminder balloon after launch`, JSON.stringify(t));
    await s.close();
  }
});

/* v04.70 — section 34: the folder dialog's ⋯ row menu is reachable on a
   phone and a tablet. Below 1200px the row icons fold into one ⋯ that opens
   #ctx, which sat at z-index 9999 under the dialog's own overlay (10000):
   it opened invisibly behind the dialog. Found in the MMSA research, 24 Sep.
   Real taps only: 📚 Folders → ⋯ on a row → Rename, and the rename box must
   then be open. */
for (const vp of [{ name: '390', width: 390, height: 844 }, { name: '820', width: 820, height: 1180 }]) {
await r.block(`34a-folder-row-menu-reachable-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  const { page } = s;
  await page.evaluate(() => showPane('sb'));
  await page.locator('#sb-toolbar .sb-tb-btn', { hasText: 'Folders' }).click();
  await page.waitForTimeout(500);
  await page.locator('#pkList .pr[data-fid="f1"] .pk-more').click();
  await page.waitForTimeout(250);
  const g = await page.evaluate(() => {
    const m = document.getElementById('ctx'); const b = m && m.getBoundingClientRect();
    if (!b || !b.width) return { shown: false };
    const top = document.elementFromPoint(b.left + b.width / 2, b.top + Math.min(b.height / 2, 20));
    return { shown: true, onTop: !!(top && m.contains(top)), items: [...m.querySelectorAll('.ci,button,div')].map((x) => x.textContent.trim()).filter(Boolean).slice(0, 6),
      inView: b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight };
  });
  r.check(g.shown && g.onTop && g.inView, `${vp.name}: tapping ⋯ on a folder row shows its menu ON TOP of the folder dialog, fully on screen`, JSON.stringify(g));
  const ren = page.locator('#ctx >> text=/Rename/').first();
  let renamed = false;
  if (await ren.count()) {
    await ren.click();
    await page.waitForTimeout(300);
    renamed = await page.evaluate(() => !!document.querySelector('#pkList input, #pkList [contenteditable="true"], #pkList .pk-ren'));
  }
  r.check(renamed, `${vp.name}: a real tap on Rename in that menu opens the rename box`, String(renamed));
  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

/* v04.71 — section 35: after merging an incoming cloud copy, a device sends
   back whatever that copy lacks. _doPush() writes without reading first, so
   a device that had not yet received another device's edit could overwrite
   the cloud copy without it; the device that still had the edit merged the
   incoming copy, kept its edit — and, the record COUNT being unchanged,
   never pushed it back. Found in the v04.68 sync audit, verified here with
   the section-26 fake Firestore and the real _pullRemote(). */
await r.block('35a-pull-pushes-back-what-cloud-lacks', async () => {
  const app = await openApp();
  const { page } = app;
  await installFakeFs(page);
  const out = await page.evaluate(async () => {
    window.__pushed = 0; pushToCloud = () => { window.__pushed++; };
    const nb = window.__fakeFs.collection('notebooks').doc('nb-35');
    const clone = (x) => JSON.parse(JSON.stringify(x));
    const pull = async (remote, ver) => {
      await window._writeCloudDB(nb, ver, window._b64enc(JSON.stringify(remote)));
      const md = (await nb.get()).data();
      window.__pushed = 0; _pullInFlight = false;
      await _pullRemote(nb, md);
      return window.__pushed;
    };
    const res = {};
    /* 1. This device edited a1 after the cloud copy was written. */
    const stale = clone(DB);
    const a1 = DB.articles.find((a) => a.id === 'a1');
    a1.content = '<p>Laptop edit L</p>'; a1.updatedAt = new Date(Date.now() + 5000).toISOString();
    res.lacking = await pull(stale, Date.now());
    res.keptL = DB.articles.find((a) => a.id === 'a1').content.includes('Laptop edit L');
    /* 2. The cloud copy is exactly this device's notebook. */
    res.identical = await pull(clone(DB), Date.now() + 1);
    /* 3. The cloud carries a newer edit from elsewhere; nothing newer here. */
    const other = clone(DB);
    const a2 = other.articles.find((a) => a.id === 'a2');
    a2.content = '<p>Phone edit P</p>'; a2.updatedAt = new Date(Date.now() + 60000).toISOString();
    res.incoming = await pull(other, Date.now() + 2);
    res.gotP = DB.articles.find((a) => a.id === 'a2').content.includes('Phone edit P');
    /* 4. Pull the same copy again: the two devices have converged. */
    res.again = await pull(clone(DB), Date.now() + 3);
    return res;
  });
  r.check(out.keptL && out.lacking >= 1, 'a cloud copy missing this device\'s newer edit (same record count) makes this device push it back', JSON.stringify(out));
  r.check(out.identical === 0, 'a cloud copy identical to this device\'s notebook sends nothing back', JSON.stringify(out));
  r.check(out.gotP && out.incoming === 0, 'an incoming newer edit is taken, and nothing is sent back when this device has nothing newer (no ping-pong)', JSON.stringify(out));
  r.check(out.again === 0, 'once both hold the same merged notebook, nobody pushes', JSON.stringify(out));
  r.check(app.errors.length === 0, 'no page errors', app.errors.slice(0, 2).join(' · '));
  await app.close();
});

/* v04.72 — section 36: a phone reading the cloud copy only raises the
   "NOT syncing" alarm for a real problem. The owner's phone showed "Sync
   error: could not read the notebook from the cloud after several attempts"
   in normal use. Up to v04.71, _pullRemote() retried the SAME main-doc
   version three times, 1.5s apart, and then alarmed — so (a) another device
   finishing a newer write between the phone reading the main doc and its
   chunks, and (b) a phone still waking its connection, both ended in the
   alarm, though nothing was wrong. Driven through the real _pullRemote()
   and _readCloudDB() against the section-26 fake Firestore, whose get() can
   now be made to fail per path (window.__fsGetFail). */
async function sync36(page, body) {
  return page.evaluate(async (src) => {
    window.__toasts = [];
    const _t = toast;
    toast = (m, ...rest) => { window.__toasts.push(String(m)); try { return _t(m, ...rest); } catch (e) {} };
    pushToCloud = () => {};
    window.__fsGetFail = null;
    const nb = window.__fakeFs.collection('notebooks').doc('nb-36');
    const clone = (x) => JSON.parse(JSON.stringify(x));
    const write = async (d, ver) => { await window._writeCloudDB(nb, ver, window._b64enc(JSON.stringify(d))); return (await nb.get()).data(); };
    const mark = (d, id, txt, ahead) => { const a = d.articles.find((x) => x.id === id);
      a.content = '<p>' + txt + '</p>'; a.updatedAt = new Date(Date.now() + ahead).toISOString(); return d; };
    const has = (id, txt) => (DB.articles.find((x) => x.id === id)?.content || '').includes(txt);
    const dot = () => { const el = document.getElementById('sync-dot'); return el ? el.className + '|' + el.textContent : 'none'; };
    const alarm = () => window.__toasts.filter((t) => /NOT syncing|Sync error|REJECTING/.test(t));
    const settle = async (ok, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (ok()) return true; await new Promise((r) => setTimeout(r, 200)); } return ok(); };
    const pull = (md) => { _pullInFlight = false; return _pullRemote(nb, md); };
    return (new Function('ctx', 'return (async () => {' + src + '})()'))({ nb, clone, write, mark, has, dot, alarm, settle, pull });
  }, body);
}

await r.block('36a-superseded-version-is-read-not-alarmed', async () => {
  const app = await openApp();
  const { page } = app;
  await installFakeFs(page);
  const out = await sync36(page, `
    const { clone, write, mark, has, dot, alarm, settle, pull } = ctx;
    const t = Date.now();
    const mdA = await write(mark(clone(DB), 'a1', 'Version A', 60000), t);
    await write(mark(clone(DB), 'a1', 'Version B', 120000), t + 1);   /* another device, a moment later */
    await pull(mdA);                                                   /* the phone was handed A's main doc */
    await settle(() => has('a1', 'Version B') || alarm().length, 9000);
    await new Promise((r) => setTimeout(r, 300));
    return { gotB: has('a1', 'Version B'), alarm: alarm(), dot: dot() };`);
  r.check(out.gotB && out.alarm.length === 0 && !/sd-err/.test(out.dot),
    'a main doc superseded by a newer complete write before its chunks were read: the newer notebook is merged, and no sync alarm is raised',
    JSON.stringify(out));
  /* The newer write is LARGER (more chunks than the old main doc names):
     the old version's chunk count cannot assemble it, so the retry must
     re-read the main doc rather than retry the stale one. */
  const out2 = await sync36(page, `
    const { clone, write, mark, has, alarm, settle, pull } = ctx;
    const t = Date.now() + 10;
    const mdA = await write(mark(clone(DB), 'a2', 'Small A', 60000), t);
    const big = mark(clone(DB), 'a2', 'Big B ' + 'x'.repeat(1200000), 180000);
    await write(big, t + 1);
    await pull(mdA);
    await settle(() => has('a2', 'Big B') || alarm().length, 12000);
    return { gotB: has('a2', 'Big B'), alarm: alarm() };`);
  r.check(out2.gotB && out2.alarm.length === 0,
    'superseded by a newer write with MORE chunks: the retry re-reads the main doc and merges the newer notebook, no alarm',
    JSON.stringify(out2));
  r.check(app.errors.length === 0, 'no page errors', app.errors.slice(0, 2).join(' · '));
  await app.close();
});

await r.block('36b-offline-phone-waits-quietly-then-syncs', async () => {
  const app = await openApp({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const { page } = app;
  await installFakeFs(page);
  const out = await sync36(page, `
    const { nb, clone, write, mark, has, dot, alarm, settle, pull } = ctx;
    const md = await write(mark(clone(DB), 'a1', 'Written on the laptop', 60000), Date.now());
    window.__fsGetFail = (p) => p.includes('/chunks/') ? { code: 'unavailable', message: 'Failed to get document because the client is offline.' } : null;
    await pull(md);
    await settle(() => /Offline/.test(dot()) || alarm().length, 12000);
    await new Promise((r) => setTimeout(r, 500));
    const offline = { dot: dot(), alarm: alarm(), got: has('a1', 'Written on the laptop') };
    /* The connection comes back. */
    window.__fsGetFail = null;
    _syncDocRef = nb;
    window.dispatchEvent(new Event('online'));
    await settle(() => has('a1', 'Written on the laptop'), 8000);
    await new Promise((r) => setTimeout(r, 300));
    return { offline, back: { dot: dot(), got: has('a1', 'Written on the laptop'), alarm: alarm() } };`);
  r.check(out.offline.alarm.length === 0 && /Offline/.test(out.offline.dot) && !out.offline.got,
    '390: chunk reads failing as "client is offline": no sync alarm, and the sync button says Offline',
    JSON.stringify(out.offline));
  r.check(out.back.got && /sd-live/.test(out.back.dot) && out.back.alarm.length === 0,
    '390: when the connection comes back (online event) the waiting change is fetched and merged, and the button says Live',
    JSON.stringify(out.back));
  r.check(app.errors.length === 0, 'no page errors', app.errors.slice(0, 2).join(' · '));
  await app.close();
});

await r.block('36c-refused-read-still-says-so', async () => {
  const app = await openApp();
  const { page } = app;
  await installFakeFs(page);
  const out = await sync36(page, `
    const { clone, write, mark, has, dot, alarm, settle, pull } = ctx;
    const md = await write(mark(clone(DB), 'a1', 'Refused', 60000), Date.now());
    window.__fsGetFail = (p) => p.includes('/chunks/') ? { code: 'permission-denied', message: 'Missing or insufficient permissions.' } : null;
    await pull(md);
    await settle(() => alarm().length, 6000);
    return { alarm: alarm(), dot: dot(), got: has('a1', 'Refused') };`);
  r.check(out.alarm.some((t) => /permission-denied/.test(t)) && /sd-err/.test(out.dot) && !out.got,
    'Firestore REFUSING the read (permission-denied) is still reported at once, by name, and the button says Err',
    JSON.stringify(out));
  /* The refused chunk reads this block causes are logged as console errors
     on purpose — a refusal IS an error. Anything else is not expected. */
  const other = app.errors.filter((e) => !/chunk fetch \((server|default)\).*permission-denied/.test(e));
  r.check(other.length === 0, 'no page errors other than the refused reads this check causes', other.slice(0, 2).join(' · '));
  await app.close();
});

await r.block('36d-broken-cloud-copy-still-alarms-and-changes-nothing', async () => {
  const app = await openApp();
  const { page } = app;
  await installFakeFs(page);
  const out = await sync36(page, `
    const { nb, clone, write, mark, has, dot, alarm, settle, pull } = ctx;
    const before = JSON.stringify(DB.articles.map((a) => [a.id, a.content, a.updatedAt]));
    const md = await write(mark(clone(DB), 'a1', 'Never readable', 60000), Date.now());
    /* Reads succeed, but the chunk is garbage under the right version. */
    /* v04.82 — the chunk is named by the generation the main doc names. */
    window.__fakeFs._store.set(nb._path + '/chunks/' + (md.g ? md.g + '_0' : '0'), { p: 'bm90IGpzb24=', ver: md.ver });
    window.__toasts = [];
    /* The repair is a real push: point it at this block's fake notebook. */
    _syncFsDb = window.__fakeFs; getSyncConfig = () => ({ notebookId: 'nb-36', firebaseConfig: {} });
    await pull(md);
    await settle(() => window.__toasts.some((t) => /half-saved/.test(t)) && /sd-live/.test(dot()), 15000);
    const main = (await nb.get()).data();
    let readBack = null; try { readBack = await _readCloudDB(nb, main); } catch (e) {}
    return { alarm: alarm(), dot: dot(), repaired: window.__toasts.filter((t) => /half-saved/.test(t)),
      newVer: main.ver !== md.ver, readsBack: !!readBack && readBack.articles.length === DB.articles.length,
      unchanged: before === JSON.stringify(DB.articles.map((a) => [a.id, a.content, a.updatedAt])) };`);
  /* Updated in place, v04.82. Up to v04.81 an unreadable cloud copy ended in
     "this device is NOT syncing until it clears", and nothing ever cleared
     it (the owner's report, 4 Oct 2026). Now the device rewrites the cloud
     copy whole from its own notebook. Merge is a union, so nothing is lost.
     The alarm remains for a copy still unreadable after that repair. */
  r.check(out.repaired.length === 1 && out.alarm.length === 0 && /sd-live/.test(out.dot) && out.newVer && out.readsBack && out.unchanged,
    'a cloud copy that really will not assemble (reads succeed, data is broken) is re-saved whole from this device: one calm notice, no alarm, Live, the cloud reads back, and this device\'s notes are untouched',
    JSON.stringify(out));
  r.check(app.errors.length === 0, 'no page errors', app.errors.slice(0, 2).join(' · '));
  await app.close();
});

/* The owner asked where a note's Delete is. It is a row on the ⋯ card now
   (phone and tablet, where the bar folds ⋯ into the card) behind a
   confirmation; on a laptop the bar's own ⋯ opens the full menu, which has
   always carried Delete. Real taps, all three sizes. */
for (const vp of [{ name: '390', width: 390, height: 844 }, { name: '820', width: 820, height: 1180 }, { name: '1440', width: 1440, height: 900 }]) {
  await r.block(`36e-delete-reachable-${vp.name}`, async () => {
    const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB(), hasTouch: vp.width < 1200 });
    await s.page.evaluate(() => { ST.folder = 'f1'; ST.article = 'a1'; window.render(); if (window.innerWidth < 1200) showPane('p3'); });
    await s.page.waitForTimeout(500);
    const grp = await s.page.evaluate(() => { const b = document.getElementById('p3h-act-grp'); return !!(b && b.offsetParent); });
    let via;
    if (grp) {
      via = 'card';
      await s.page.click('#p3h-act-grp');
      await s.page.waitForTimeout(300);
      const row = s.page.locator('#p3h-pal .p3h-pal-btn', { hasText: 'Delete' }).first();
      r.check(await row.count() > 0 && await row.isVisible(), `${vp.name}: the ⋯ card has a Delete row`, String(await row.count()));
      if (await row.count()) await row.click();
    } else {
      via = 'menu';
      await s.page.locator('#p3h .p3h-actions button', { hasText: '⋯' }).first().click();
      await s.page.waitForTimeout(300);
      const row = s.page.locator('#ctx .ci', { hasText: 'Delete' }).first();
      r.check(await row.count() > 0 && await row.isVisible(), `${vp.name}: the bar's ⋯ opens the menu with Delete`, String(await row.count()));
      if (await row.count()) await row.click();
    }
    await s.page.waitForTimeout(300);
    const ok = s.page.locator('#del-note-ok');
    const asked = via === 'card' ? await ok.count() > 0 : true;
    if (via === 'card' && asked) { await ok.click(); await s.page.waitForTimeout(300); }
    const res = await s.page.evaluate(() => ({ gone: !DB.articles.some((a) => a.id === 'a1'),
      inTrash: (DB.trash || []).some((t) => t.type === 'article' && t.item && t.item.id === 'a1') }));
    r.check(asked && res.gone && res.inTrash, `${vp.name}: Delete (${via}) ${via === 'card' ? 'asks first, then ' : ''}moves the note to Trash`, JSON.stringify({ asked, ...res }));
    r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
    await s.close();
  });
}

/* v04.74 — section 37: the pop-up header. Owner, 27–28 Sep (issue #107): the
   Single pop-up showed the note's title twice and stacked seven rows above
   the note. Now, in BOTH pop-ups: the title once, as the editable input in
   the window bar; a tab bar always (Multi gets one for its own note); the
   type/folder/version/tags/date strip folded into ONE Details line, closed
   by default (▾ Details opens the full strip, remembered per device in
   localStorage under 'siyagah-pop-details'); then the formatting row.
   Real taps/clicks only. Every check names its size. */
const P37_KEY = 'siyagah-pop-details';
const P37_VPS = [{ name: '390', width: 390, height: 844 }, { name: '820', width: 820, height: 1180 }, { name: '1440', width: 1440, height: 900 }];
const P37_SEL = {
  single: { root: '#p3', frame: '#p3-frame-modal', tabs: '#tab-bar', strip: '#p3h .pop-meta-strip', fmt: '#p3h .pop-fmt-row', ed: '#ed', title: '#ti', titlerow: '#p3-title-modal' },
  multi: { root: '#fw-a1', frame: '#fw-a1 .fw-hd', tabs: '#fw-a1 .fw-tabs', strip: '#fw-a1 .pop-meta-strip', fmt: '#fw-a1 .fw-tb.pop-fmt-row', ed: '#fw-a1 .fw-ed', title: '#fw-ti-a1', titlerow: '#fw-a1 .pf-title-row' },
};
function db37(extra) {
  const db = seedDB();
  if (extra && extra.versions) {
    db.articles[0].versionGroupId = 'vg37'; db.articles[0].versionLabel = 'Draft 1'; db.articles[0].versionOrder = 0;
    db.articles[1].versionGroupId = 'vg37'; db.articles[1].versionLabel = 'Draft 2'; db.articles[1].versionOrder = 1;
  }
  if (extra && extra.headings) db.articles[0].content = GAP_NOTE;
  if (extra && extra.theme) Object.assign(db.theme, extra.theme);
  return db;
}
async function open37(vp, mode, extra) {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: db37(extra), hasTouch: vp.width < 1200 });
  await s37open(s.page, mode);
  return s;
}
async function s37open(page, mode) {
  if (mode === 'single') {
    await page.evaluate(() => { selArt('a1'); startEdit(); });
    await page.waitForTimeout(300);
    await page.evaluate(() => openNoteModal());
  } else await page.evaluate(() => popOutNote('a1'));
  await page.waitForTimeout(900);
}
const tap37 = (page, vp, loc) => (vp.width < 1200 ? loc.tap() : loc.click());
/* v06.15 · J202, updated in place: a pop-up note window (Multi) has no "▾ Details" pill since v06.13 (J200) — a framed ⓘ icon (.pop-det-ic) ends its
   format row and opens a card; the card's "Show all details" row opens the full strip, whose own "▴ Details" button closes it. Single keeps the pill. */
async function detOpen37(page, vp, S, mode) {
  if (mode === 'single') return tap37(page, vp, page.locator(`${S.strip} .pop-details-btn`, { hasText: '▾' }).first());
  await tap37(page, vp, page.locator(`${S.root} .pop-det-ic`).first());
  await page.waitForTimeout(300);
  await tap37(page, vp, page.locator('#pop-det-pop .eb-act').filter({ hasText: 'Show all details' }).first());
}
/* Geometry of the four header rows and the editor, in one read. */
const geo37 = (page, sel) => page.evaluate((S) => {
  const q = (x) => document.querySelector(x); const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return b.width && b.height ? { t: b.top, b: b.bottom, l: b.left, r: b.right, h: b.height } : null; };
  const root = q(S.root), ed = q(S.ed);
  return { root: r(root), frame: r(q(S.frame)), tabs: r(q(S.tabs)), title: r(q(S.titlerow)), tabsInFrame: !!(q(S.frame) && q(S.tabs) && q(S.frame).contains(q(S.tabs))), strip: r(q(S.strip)), ver: r(q(S.root + ' .pop-ver-row')), fmt: r(q(S.fmt)), ed: r(ed),
    header: root && ed ? ed.getBoundingClientRect().top - root.getBoundingClientRect().top : null };
}, sel);
const oneTitle37 = (page, sel, title) => page.evaluate(({ S, title }) => {
  const root = document.querySelector(S.root), top = document.querySelector(S.ed).getBoundingClientRect().top;
  return [...root.querySelectorAll('*')].filter((e) => {
    const b = e.getBoundingClientRect(); if (!b.width || !b.height || b.bottom > top + 1) return false;
    const cs = getComputedStyle(e); if (cs.visibility === 'hidden' || cs.display === 'none') return false;
    const own = e.tagName === 'INPUT' ? e.value : [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
    return own === title;
  }).map((e) => e.tagName + (e.id ? '#' + e.id : '') + '.' + String(e.className).slice(0, 30));
}, { S: sel, title });

for (const vp of P37_VPS) for (const mode of ['single', 'multi']) {
await r.block(`37a-title-once-${vp.name}-${mode}`, async () => {
  const S = P37_SEL[mode];
  const s = await open37(vp, mode);
  const { page } = s;
  const hit = await oneTitle37(page, S, 'Seeded note one');
  r.check(hit.length === 1, `${vp.name} ${mode}, edit mode: the note's title appears exactly once above the editor`, JSON.stringify(hit));
  /* v04.79 — updated in place: the owner moved the title OUT of the window
     bar ("It should be on the second row. First row keep for dragging,
     resizing and other tabs"), so it is the input in its own row, directly
     under the bar — not inside it. */
  const inRow = await page.evaluate((S) => { const t = document.querySelector(S.title); const f = document.querySelector(S.frame); const row = document.querySelector(S.titlerow);
    if (!t || !f || !row) return { t: !!t, f: !!f, row: !!row };
    const fb = f.getBoundingClientRect(), rb = row.getBoundingClientRect();
    /* v05.15 (T1) — updated in place: on a phone (< 640 px) the pop-ups' title is a growing <textarea>, so a
       long title wraps in full (the owner, J16: "Make the title wraps below"); elsewhere it is still an <input>.
       Either is "the editable title"; which one is expected is fixed by the width. */
    return { input: t.tagName === (window.innerWidth < 640 ? 'TEXTAREA' : 'INPUT'), inRow: row.contains(t), notInBar: !f.contains(t), under: rb.top >= fb.bottom - 1.5 && rb.top <= fb.bottom + 1.5 }; }, S);
  r.check(inRow.input && inRow.inRow && inRow.notInBar && inRow.under, `${vp.name} ${mode}: that one title is the editable input, in its own row directly under the window bar`, JSON.stringify(inRow));
  if (mode === 'single') {
    /* Read mode: plain text in the window bar, right-click starts editing. */
    await page.evaluate(() => cancelEdit());
    await page.waitForTimeout(400);
    const hitR = await oneTitle37(page, { ...S, ed: '#p3c' }, 'Seeded note one');
    r.check(hitR.length === 1, `${vp.name} single, read mode: the title appears exactly once above the note`, JSON.stringify(hitR));
    const disp = page.locator('#p3-title-modal .fw-title-disp');
    r.check(await disp.count() === 1, `${vp.name} single, read mode: the title row shows it as plain text (v04.79: row 2, not the bar)`, String(await disp.count()));
    await disp.click({ button: 'right' });
    await page.waitForTimeout(500);
    const ed = await page.evaluate(() => ST.editing && !!document.querySelector('#p3-title-modal #ti'));
    r.check(ed, `${vp.name} single, read mode: a right-click on the title starts editing (the input takes its place)`, String(ed));
  }
  /* Type a new title in the window bar; it autosaves; reload keeps it. */
  const ti = page.locator(S.title);
  await ti.fill('Renamed in the bar ' + vp.name + mode);
  await page.waitForTimeout(2600);
  await page.evaluate(() => { try { _flushEverythingOut && _flushEverythingOut(); } catch (e) {} });
  await page.waitForTimeout(500);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__appBooted === true);
  const t = await page.evaluate(() => DB.articles.find((a) => a.id === 'a1').title);
  r.check(t === 'Renamed in the bar ' + vp.name + mode, `${vp.name} ${mode}: typing in the window bar autosaves — after a reload DB has the new title`, t);
  r.check(s.errors.length === 0, `${vp.name} ${mode}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

for (const vp of P37_VPS) for (const mode of ['single', 'multi']) {
await r.block(`37b-tab-bar-${vp.name}-${mode}`, async () => {
  const S = P37_SEL[mode];
  const s = await open37(vp, mode);
  const { page } = s;
  const add = page.locator(`${S.tabs} .tab-add-btn`);
  const vis = await add.isVisible().catch(() => false);
  r.check(vis, `${vp.name} ${mode}: the tab bar is drawn with NO tabs, and ＋ Add Tab is in it`, String(vis));
  await tap37(page, vp, add);
  await page.waitForTimeout(500);
  const picker = await page.evaluate(() => { const p = document.getElementById('tab-picker'); return !!(p && p.classList.contains('open') && p.getBoundingClientRect().width); });
  r.check(picker, `${vp.name} ${mode}: a real tap on ＋ Add Tab opens the note picker`, String(picker));
  await tap37(page, vp, page.locator('#tp-list .tp-it', { hasText: 'Seeded note two' }).first());
  await page.waitForTimeout(500);
  const grp = await page.evaluate(() => JSON.stringify(DB.tabs.a1 || null));
  r.check(/a2/.test(grp), `${vp.name} ${mode}: the picked note was added to THIS note's tab group`, grp);
  const chip = page.locator(`${S.tabs} .tab-it[data-tid="a2"]`);
  r.check(await chip.count() === 1 && await chip.isVisible(), `${vp.name} ${mode}: with tabs, the bar shows the new tab`, String(await chip.count()));
  if (vp.width === 390) {
    const one = await page.evaluate((S) => { const b = document.querySelector(S.tabs); const tops = [...b.querySelectorAll('.tab-it,.tab-add-btn')].filter((e) => e.getBoundingClientRect().width).map((e) => Math.round(e.getBoundingClientRect().top));
      return { h: b.getBoundingClientRect().height, spread: Math.max(...tops) - Math.min(...tops) }; }, S);
    r.check(one.h < 64 && one.spread <= 3, `390 ${mode}: the tab bar is one line (height ${Math.round(one.h)}px, chips on one row)`, JSON.stringify(one));
  }
  await tap37(page, vp, chip);
  await page.waitForTimeout(900);
  if (mode === 'multi') {
    const w = await page.evaluate(() => ({ a2: !!document.getElementById('fw-a2'), a1: !!document.getElementById('fw-a1') }));
    r.check(w.a2 && !w.a1, `${vp.name} multi: tapping a tab switches THIS window to that note`, JSON.stringify(w));
  } else {
    const w = await page.evaluate(() => ({ art: ST.article, editing: ST.editing, modal: ST.noteModal }));
    r.check(w.art === 'a2' && w.modal && w.editing, `${vp.name} single: tapping a tab switches the pop-up to that note and stays in the editor`, JSON.stringify(w));
  }
  r.check(s.errors.length === 0, `${vp.name} ${mode}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}
await r.block('37b-main-phone-tab-bar-stays-hidden-390', async () => {
  const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB(), hasTouch: true });
  await s.page.evaluate(() => { selArt('a1'); showPane('p3'); });
  await s.page.waitForTimeout(400);
  const d = await s.page.evaluate(() => getComputedStyle(document.getElementById('tab-bar')).display);
  r.check(d === 'none', '390: the phone\'s MAIN view (no pop-up) keeps its tab bar hidden', d);
  await s.close();
});

for (const vp of P37_VPS) for (const mode of ['single', 'multi']) {
await r.block(`37c-details-line-${vp.name}-${mode}`, async () => {
  const S = P37_SEL[mode];
  const s = await open37(vp, mode, { versions: true });
  const { page } = s;
  /* v04.81 — updated in place: the formatting tools moved UP into this line
     (owner's screenshot: "the formatting row" arrowed into the space after
     📦, ▾ Details at the end). The line is three units that wrap as wholes —
     chips (.pdl-meta), tools (.pdl-fmt), ▾ Details — so it is one line where
     it fits (a 1440 Multi window) and at most two elsewhere: the chips on
     one, the tools with ▾ Details on the next. Never a lone chip wrapping. */
  const line = await page.evaluate((S) => {
    const l = document.querySelector(S.strip + ' .pop-details-line'); if (!l) return null;
    const mid = (e) => { const b = e.getBoundingClientRect(); return Math.round((b.top + b.bottom) / 2); };
    const vis = (e) => e.getBoundingClientRect().width && e.getBoundingClientRect().height;
    const meta = l.querySelector('.pdl-meta'), fmt = l.querySelector('.pdl-fmt'), det = l.querySelector('.pop-details-btn, .pop-det-ic');
    /* v06.15 · J202, updated in place (a — J200): the ⓘ icon's attach-count badge (.pop-det-bd) deliberately overhangs the icon's corner by ~4px; the
       scroll width counts that overhang, nothing is clipped (172a checks the icon itself sits inside the window), so allow it. */
    const slack = l.querySelector('.pop-det-bd') ? 6 : 0;
    const chips = [...meta.children].filter(vis), tools = [...fmt.querySelectorAll('[data-tb]')].filter(vis);
    const cm = chips.map(mid), tm = tools.map(mid);
    return { chipsSpread: Math.max(...cm) - Math.min(...cm), toolsSpread: Math.max(...tm) - Math.min(...tm), detWithTools: Math.abs(mid(det) - mid(fmt)) <= 4,
      oneLine: Math.abs(mid(meta) - mid(fmt)) <= 4, h: l.getBoundingClientRect().height, over: l.scrollWidth > l.clientWidth + 1 + slack || fmt.scrollWidth > fmt.clientWidth + 1 + slack,
      tools: tools.length, words: chips.map((e) => e.textContent.trim().slice(0, 14)),
      hasDate: chips.some((e) => /Created/.test(e.textContent)), hasTags: chips.some((e) => /🏷/.test(e.textContent)),
      hasAttach: chips.some((e) => /Attach/.test(e.textContent)), hasArch: chips.some((e) => /📦|📤/.test(e.textContent)) };
  }, S);
  const wantOne = vp.width >= 1200 && mode === 'multi';
  r.check(!!line && line.chipsSpread <= 3 && line.toolsSpread <= 3 && line.detWithTools && line.tools >= 4 && !line.over && line.h < 110 && (!wantOne || line.oneLine),
    `${vp.name} ${mode}: the Details line holds the chips, the formatting tools and ▾ Details — ${wantOne ? 'all on ONE line' : 'chips on one line, tools with ▾ Details on one line'}, nothing cut off`, JSON.stringify(line));
  /* v06.15 · J202, updated in place (a — moved by J168/J200): a pop-up note window's Details line carries no date (the date lives in its version row
     and in the full strip), and its ▾ Details pill is the ⓘ icon at the end of the format row; Single is unchanged. */
  const want = { date: vp.width >= 1200 && mode === 'single', tags: vp.width >= 640, attach: vp.width >= 640, arch: vp.width >= 640 };
  r.check(line && line.hasDate === want.date && line.hasTags === want.tags && line.hasAttach === want.attach && line.hasArch === want.arch,
    `${vp.name} ${mode}: the line carries ${vp.width >= 1200 ? (mode === 'single' ? 'the date, tags, Attach and 📦' : 'tags, Attach and 📦 (the date is in the version row)') : vp.width >= 640 ? 'tags, Attach and 📦 (no date)' : 'only Type · folder · version · ▾ Details (no tags/Attach/📦/date)'}`, JSON.stringify(line));
  const g = await geo37(page, S);
  /* v04.79 — updated in place: the tab bar moved INTO the window bar (row 1)
     and the title took row 2 (the owner's "First row keep for dragging,
     resizing and other tabs"); still exactly four rows. */
  /* v04.81 — updated in place: with Details closed the formatting row is
     INSIDE the Details line, so three rows stand above the note. */
  const ok = g.frame && g.tabs && g.tabsInFrame && g.title && g.strip && g.fmt && g.ed && g.frame.b <= g.title.t + 1.5 && g.title.b <= g.strip.t + 1.5
    && g.fmt.t >= g.strip.t - 1 && g.fmt.b <= g.strip.b + 1 && g.strip.b <= g.ed.t + 1.5
    && g.tabs.t >= g.frame.t - 1 && g.tabs.b <= g.frame.b + 1;
  /* v06.15 · J202, updated in place (a — J168): a pop-up note window also carries its always-visible version row (.pop-ver-row) above the note, so it is
     counted in the sum and must itself be visible, inside the window, and sit below the Details line. */
  const sum = ok ? g.frame.h + g.title.h + g.strip.h + (mode === 'multi' && g.ver ? g.ver.h : 0) : 0;
  r.check(ok && (mode === 'single' || (g.ver && g.ver.t >= g.strip.b - 1.5 && g.ver.b <= g.ed.t + 1.5)) && Math.abs(g.header - sum) <= 14, `${vp.name} ${mode}: three rows stand above the note — window bar WITH the tabs, title, Details line WITH the formatting tools${mode === 'multi' ? ' (and the version row under it)' : ''}`, JSON.stringify({ ...g, sum }));
  const closedH = g.header;
  await detOpen37(page, vp, S, mode);
  await page.waitForTimeout(400);
  const g2 = await geo37(page, S);
  const drop = g2.header - closedH;
  console.log(`  [37c] ${vp.name} ${mode}: above-the-note height closed ${Math.round(closedH)}px, Details open ${Math.round(g2.header)}px (open is what today's strip costs, minus its separate title row)`);
  if (vp.width !== 820) r.check(drop >= 80, `${vp.name} ${mode}: the closed header is at least 80px shorter than the full strip it replaces (closed ${Math.round(closedH)}px vs open ${Math.round(g2.header)}px)`, String(Math.round(drop)));
  r.check(s.errors.length === 0, `${vp.name} ${mode}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

for (const vp of P37_VPS) for (const mode of ['single', 'multi']) {
await r.block(`37d-details-open-close-remember-${vp.name}-${mode}`, async () => {
  const S = P37_SEL[mode];
  const s = await open37(vp, mode, { versions: true });
  const { page } = s;
  const state = () => page.evaluate(({ S, key }) => ({ ls: localStorage.getItem(key), line: !!document.querySelector(S.strip + ' .pop-details-line'),
    open: !!document.querySelector(S.strip + '.pop-details-open'), tags: !!document.querySelector(S.strip + ' [data-ps="tags"].tag-editor'),
    ver: !!document.querySelector(S.strip + ' .ver-strip'), date: !!document.querySelector(S.strip + ' [data-ps="date"]') }), { S, key: P37_KEY });
  const st0 = await state();
  r.check(st0.line && !st0.open && !st0.ls, `${vp.name} ${mode}: on a fresh profile the Details are CLOSED (one line, nothing stored)`, JSON.stringify(st0));
  await detOpen37(page, vp, S, mode);
  await page.waitForTimeout(400);
  const st1 = await state();
  /* v06.15 · J202, updated in place (a — J168/J200): Multi opens through ⓘ → "Show all details"; its version row is .pop-ver-row, always visible, so the
     opened strip holds no .ver-strip there (Single's still does). */
  r.check(st1.open && !st1.line && st1.tags && (mode === 'multi' || st1.ver) && st1.date, `${vp.name} ${mode}: a real tap on ▾ Details opens the full strip (type/attach, tag box, folders + versions, date)`, JSON.stringify(st1));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__appBooted === true);
  await s37open(page, mode);
  const st2 = await state();
  r.check(st2.open && st2.ls === '1', `${vp.name} ${mode}: the open state survives a reload (localStorage, this device)`, JSON.stringify(st2));
  const inTheme = await page.evaluate(() => JSON.stringify(DB.theme).includes('siyagah-pop-details'));
  r.check(!inTheme, `${vp.name} ${mode}: the choice is NOT in DB.theme (which would sync)`, String(inTheme));
  if (vp.width === 390) {
    const inp = page.locator(`${S.strip} .tag-editor .tag-inp`);
    await inp.click();
    await page.keyboard.type('tag37' + mode);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(600);
    await page.evaluate(() => { try { _flushEverythingOut && _flushEverythingOut(); } catch (e) {} });
    await page.waitForTimeout(600);
    const tags = await page.evaluate(() => (DB.articles.find((a) => a.id === 'a1').tags || []).join(','));
    r.check(tags.includes('tag37' + mode), `390 ${mode}: a tag typed into the opened strip lands in DB`, tags);
  }
  await tap37(page, vp, page.locator(`${S.strip} .pop-details-btn`, { hasText: '▴' }).first());
  await page.waitForTimeout(400);
  const st3 = await state();
  r.check(st3.line && !st3.open && st3.ls === '0', `${vp.name} ${mode}: a real tap on ▴ Details closes it again`, JSON.stringify(st3));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__appBooted === true);
  await s37open(page, mode);
  const st4 = await state();
  r.check(st4.line && !st4.open, `${vp.name} ${mode}: the closed state survives a reload too`, JSON.stringify(st4));
  r.check(s.errors.length === 0, `${vp.name} ${mode}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

for (const vp of P37_VPS) for (const mode of ['single', 'multi']) {
await r.block(`37e-closed-line-chips-open-their-thing-${vp.name}-${mode}`, async () => {
  const S = P37_SEL[mode];
  const s = await open37(vp, mode, { versions: true });
  const { page } = s;
  const lineBtn = (sel) => page.locator(`${S.strip} .pop-details-line ${sel}`).first();
  /* Type chip → the type list */
  await tap37(page, vp, lineBtn('.pdl-type .nti-chip, button.pdl-type'));
  await page.waitForTimeout(400);
  const nti = await page.evaluate(() => { const p = document.getElementById('nti-picker'); return !!(p && p.classList.contains('open') && p.getBoundingClientRect().width); });
  r.check(nti, `${vp.name} ${mode}: a real tap on the Type chip opens the type list`, String(nti));
  await page.evaluate(() => { try { closeNtiPicker(); } catch (e) {} });
  /* Version chip → the version list (the opened strip's version pills) */
  if (mode === 'multi') {
    /* v06.15 · J202, updated in place (a — J168): a pop-up note window has no version chip in its line; its version pills are ALWAYS shown in
       .pop-ver-row under the Details line, so the version list is reachable with no tap at all (and the strip stays closed). */
    const vr = await page.evaluate((S) => { const v = document.querySelector(S.root + ' .pop-ver-row'); const b = v && v.getBoundingClientRect(); return { shown: !!(b && b.width && b.height), pills: v ? v.querySelectorAll('.ver-pill').length : 0, open: !!document.querySelector(S.strip + '.pop-details-open') }; }, S);
    r.check(vr.shown && vr.pills >= 3 && !vr.open, `${vp.name} ${mode}: the version list is always shown in the version row (no tap needed)`, JSON.stringify(vr));
  } else {
  await tap37(page, vp, lineBtn('.pdl-ver'));
  await page.waitForTimeout(400);
  const ver = await page.evaluate((S) => { const v = document.querySelector(S.strip + ' .ver-strip'); const b = v && v.getBoundingClientRect(); return { open: !!document.querySelector(S.strip + '.pop-details-open'), shown: !!(b && b.width), pills: v ? v.querySelectorAll('.ver-pill').length : 0 }; }, S);
  r.check(ver.open && ver.shown && ver.pills >= 3, `${vp.name} ${mode}: a real tap on the version chip shows the version list`, JSON.stringify(ver));
  await tap37(page, vp, page.locator(`${S.strip} .pop-details-btn`, { hasText: '▴' }).first());
  await page.waitForTimeout(300);
  }
  /* 🏷 → the tag box (tablet and laptop; on a phone tags are reached with ▾ Details) */
  if (vp.width >= 640) {
    await tap37(page, vp, lineBtn('.pdl-tags'));
    await page.waitForTimeout(400);
    const tg = await page.evaluate((S) => ({ open: !!document.querySelector(S.strip + '.pop-details-open'), focus: !!(document.activeElement && document.activeElement.classList.contains('tag-inp')) }), S);
    r.check(tg.open && tg.focus, `${vp.name} ${mode}: a real tap on 🏷 opens the tag box with the cursor in it`, JSON.stringify(tg));
  }
  /* Nothing cut off: ▾ Details is on screen in the line. */
  r.check(s.errors.length === 0, `${vp.name} ${mode}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

for (const vp of P37_VPS.filter((v) => v.width >= 640)) for (const mode of ['single', 'multi']) {
await r.block(`37f-side-panels-below-the-formatting-row-${vp.name}-${mode}`, async () => {
  const S = P37_SEL[mode];
  const s = await open37(vp, mode, { headings: true, theme: { tocSide: 'right', pinPanelPos: 'side' } });
  const { page } = s;
  const measure = () => page.evaluate((S) => { const fmt = document.querySelector(S.fmt).getBoundingClientRect(); const out = { fmtB: fmt.bottom };
    /* v06.15 · J202, updated in place (a — J168): a pop-up note window has its version row under the Details line, so the panels start at the
       bottom of the header stack — the formatting row's bottom, or (the line's chips are taller than its tools) the version row's top. */
    const vr = document.querySelector(S.root + ' .pop-ver-row'); if (vr && vr.getBoundingClientRect().height) out.verT = vr.getBoundingClientRect().top;
    for (const id of ['toc-panel', 'pin-panel']) { const p = document.getElementById(id); out[id] = p && p.getBoundingClientRect().width ? p.getBoundingClientRect().top : null; } return out; }, S);
  const check = (m, label) => {
    const ids = ['toc-panel', 'pin-panel'].filter((id) => m[id] != null);
    r.check(ids.includes('toc-panel') && ids.every((id) => m[id] >= m.fmtB - 2 && m[id] <= Math.max(m.fmtB + 8, (m.verT == null ? 0 : m.verT) + 1.5)),
      `${vp.name} ${mode}, Details ${label}: Contents and Sidepane start right under the formatting row`, JSON.stringify(m));
  };
  check(await measure(), 'closed');
  await detOpen37(page, vp, S, mode);
  await page.waitForTimeout(500);
  check(await measure(), 'open');
  await tap37(page, vp, page.locator(`${S.strip} .pop-details-btn`, { hasText: '▴' }).first());
  await page.waitForTimeout(500);
  check(await measure(), 'closed again');
  const pad = await page.evaluate((mode) => { const a = mode === 'single' ? document.getElementById('p3c') : document.querySelector('.fw-editarea'); return { l: a.style.paddingLeft, r: a.style.paddingRight }; }, mode);
  r.check(!!(pad.l || pad.r), `${vp.name} ${mode}: the note area is still padded clear of the side panels`, JSON.stringify(pad));
  r.check(s.errors.length === 0, `${vp.name} ${mode}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

/* v04.73 — section 38: three real devices, one cloud, end to end.
   The owner asked (28 Sep) to "CHECK the SYNC again across all platforms".
   tools/sync-e2e.mjs runs the real app as a phone (390, touch), a tablet
   (820, touch) and a laptop (1440) in three separate browser contexts,
   signed in to one notebook whose cloud is a fake Firestore held in Node —
   so the real sign-in → listener → pull → merge → push-timer → write path
   runs on every device. Twelve scenarios: typing, a folder, a delete, two
   devices at the same moment (and in the same millisecond), the same note
   on two devices, a setting, a phone offline and back, a phone put in the
   background mid-sentence, a 9 MB notebook past the 10 MiB write limit, no
   ping-pong when idle, no alarm and no page error anywhere. On v04.72 the
   two same-moment scenarios failed (2 of 3 natural runs, every forced one):
   the push version was Date.now(), so two devices pushing in the same
   millisecond each took the other's write for its own echo. Each line the
   script prints becomes one check here. Section 37 is the header round's. */
await r.block('38-sync-three-devices-end-to-end', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sync-e2e.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 420000 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 19, 'the three-device sync check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'three devices: ' + row.label, row.detail);
  r.check(out.status === 0, 'the three-device sync check exits cleanly', `exit ${out.status}`);
});

/* 51 — v04.88, S1a: the per-record cloud copy (recs), written beside the blob.
   tools/sync-s1.mjs runs the real app against a fake Firestore at 390/820/1440
   and checks 51a–51g: assembly equals the DB, one edit = one rec, a reload
   writes nothing, parts for a >1 MB note, delete + empty Trash, a refusal
   that nobody notices, and a seed cut off half-way that resumes. Each line the
   script prints becomes one check here. */
await r.block('51-s1a-per-record-cloud-copy', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sync-s1.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1800000 });   /* v04.90: 51s–51x added ~8 min */
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the S1a check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'S1a: ' + row.label, row.detail);
  r.check(out.status === 0, 'the S1a check exits cleanly', `exit ${out.status}`);
});

/* 52 — v04.91, S1d: the local hot path at 9,000 notes.
   tools/sync-s1d.mjs --checks runs 52b–52e (the faster assembly merges like
   the full one, undo/redo exact inside a byte budget, a page killed inside a
   save reopens whole, localStorage full). The timed profile (52a, `--profile`)
   is an on-demand tool, not part of this block. Each printed line becomes
   one check. */
await r.block('52-s1d-local-hot-path', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sync-s1d.mjs', import.meta.url).pathname, '--checks'], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 26 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the S1d check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'S1d: ' + row.label, row.detail);
  r.check(out.status === 0, 'the S1d check exits cleanly', `exit ${out.status}`);
});

/* 54 — v04.93, S2b: the cloud copy of pictures, and the build stamp.
   tools/sync-s2.mjs runs 54a–54h on the fake Firestore of s1-fake.mjs (which now
   holds Bytes): upload order (parts, then meta), fetch on demand with the sha
   verified, a corrupt or missing part, nothing written for a second push or an
   empty store, a refused upload that never fails the text push, `b` on every rec
   and _s2OlderActive(), and the size run. Each printed line becomes one check. */
await r.block('54-s2b-picture-cloud-copy', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sync-s2.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 26 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 25, 'the S2b check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'S2b: ' + row.label, row.detail);
  r.check(out.status === 0, 'the S2b check exits cleanly', `exit ${out.status}`);
});

/* 39 — v04.75: the NTI Types panel's title bar carries 🔍 Search, ＋ Category
   and ＋ NTI (owner's ask, laptop screenshot of the panel opened from a
   pop-up's Type chip). Every step is a REAL tap/click, from the Type chip in
   the pop-up's Details line, in Single and Multi, at 390/820/1440:
   39a the header holds all five on ONE line, inside the panel and the screen,
       and the old "＋ Add new category" row at the foot is gone;
   39b 🔍 opens a box; typing keeps focus and narrows the list to matching
       types; tapping the match adds it to the note; no match offers Create;
   39c ＋ NTI opens a category menu ON TOP of the panel, and a type made
       through it lands in the chosen category;
   39d ＋ Category makes a category and the panel shows it. */
const P39_SEL = { single: '#p3h .pop-meta-strip', multi: '#fw-a1 .pop-meta-strip' };
async function open39(vp, mode, answers) {
  const s = await open37(vp, mode);
  s.page.on('dialog', (d) => (d.type() === 'prompt' ? d.accept(answers.length ? answers.shift() : '') : d.accept()));
  await tap37(s.page, vp, s.page.locator(`${P39_SEL[mode]} [onclick^="_ntiChipTap"]`).first());
  await s.page.waitForTimeout(400);
  return s;
}
const hb39 = (page, word) => page.locator('#nti-picker .nti-pk-hd button', { hasText: word }).first();
for (const vp of P37_VPS) for (const mode of ['single', 'multi']) {
await r.block(`39a-nti-header-${vp.name}-${mode}`, async () => {
  const s = await open39(vp, mode, []);
  const { page } = s;
  const g = await page.evaluate(() => {
    const p = document.getElementById('nti-picker'); if (!p || !p.classList.contains('open')) return null;
    const pb = p.getBoundingClientRect(), hd = p.querySelector('.nti-pk-hd');
    const parts = [...hd.querySelectorAll('.nti-pk-ttl,button')].map((e) => { const b = e.getBoundingClientRect(); return { w: e.textContent.trim(), l: b.left, r: b.right, c: (b.top + b.bottom) / 2, h: b.height }; });
    const cs = parts.map((x) => x.c);
    return { parts: parts.map((x) => x.w), spread: Math.max(...cs) - Math.min(...cs),
      inside: parts.every((x) => x.l >= pb.left - 0.5 && x.r <= pb.right + 0.5 && x.r <= innerWidth && x.h > 0),
      over: hd.scrollWidth > hd.clientWidth + 1, minH: Math.min(...parts.filter((x) => x.w !== '🏷 NTI Types').map((x) => x.h)),
      footRow: [...p.querySelectorAll('.nti-pk-add-cat')].some((e) => /Add new category/.test(e.textContent)) };
  });
  r.check(!!g, `${vp.name} ${mode}: a real tap on the pop-up's Type chip opens NTI Types`, String(!!g));
  const want = ['🏷 NTI Types', '🔍', '＋ Category', '＋ NTI', '✕'];
  r.check(g && JSON.stringify(g.parts) === JSON.stringify(want), `${vp.name} ${mode}: the title bar reads 🏷 NTI Types · 🔍 · ＋ Category · ＋ NTI · ✕`, JSON.stringify(g && g.parts));
  r.check(g && g.spread <= 3 && g.inside && !g.over, `${vp.name} ${mode}: all five sit on ONE line, inside the panel and the screen`, JSON.stringify(g));
  if (vp.width < 1200) r.check(g && g.minH >= 32, `${vp.name} ${mode}: header buttons are touch-sized (>=32px tall)`, String(g && g.minH));
  r.check(g && !g.footRow, `${vp.name} ${mode}: "＋ Add new category" has left the foot of the list (it moved to the title bar)`, String(g && g.footRow));
  r.check(s.errors.length === 0, `${vp.name} ${mode}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
await r.block(`39b-nti-search-${vp.name}-${mode}`, async () => {
  const s = await open39(vp, mode, []);
  const { page } = s;
  /* a type the note does NOT have, with a name unique enough to search */
  const k = await page.evaluate(() => { const have = new Set(artKinds(DB.articles.find((a) => a.id === 'a1')));
    const ks = noteKinds().filter((x) => !have.has(x.id) && x.name.length >= 4);
    const k = ks.find((x) => noteKinds().filter((y) => y.name.toLowerCase().includes(x.name.toLowerCase())).length === 1) || ks[0];
    return { id: k.id, name: k.name, total: document.querySelectorAll('#nti-picker .nti-pk-kind').length }; });
  await tap37(page, vp, hb39(page, '🔍'));
  await page.waitForTimeout(250);
  const box = page.locator('#nti-pk-q');
  r.check(await box.isVisible(), `${vp.name} ${mode}: a real tap on 🔍 opens a search box`, String(await box.isVisible()));
  if (vp.width < 1200) await box.tap();
  await page.keyboard.type(k.name.toLowerCase(), { delay: 20 });
  await page.waitForTimeout(250);
  const st = await page.evaluate(() => ({ focus: document.activeElement && document.activeElement.id, val: document.getElementById('nti-pk-q').value,
    chips: [...document.querySelectorAll('#nti-picker .nti-pk-kind')].map((e) => e.textContent.trim()) }));
  r.check(st.focus === 'nti-pk-q' && st.val === k.name.toLowerCase(), `${vp.name} ${mode}: typing keeps the box focused with every letter (${JSON.stringify(st.val)})`, JSON.stringify(st));
  r.check(st.chips.length >= 1 && st.chips.length < k.total && st.chips.every((c) => c.toLowerCase().includes(k.name.toLowerCase())) && st.chips.includes(k.name),
    `${vp.name} ${mode}: the list narrows to matching types only (${st.chips.length} of ${k.total})`, JSON.stringify(st.chips));
  await tap37(page, vp, page.locator('#nti-picker .nti-pk-kind', { hasText: k.name }).first());
  await page.waitForTimeout(400);
  const has = await page.evaluate((id) => artKinds(DB.articles.find((a) => a.id === 'a1')).includes(id), k.id);
  r.check(has, `${vp.name} ${mode}: tapping the found type adds it to the note`, String(has));
  const box2 = page.locator('#nti-pk-q');
  if (vp.width < 1200) await box2.tap(); else await box2.click();
  await box2.fill('');
  await page.keyboard.type('zzqx39', { delay: 10 });
  await page.waitForTimeout(250);
  const none = await page.evaluate(() => ({ chips: document.querySelectorAll('#nti-picker .nti-pk-kind').length,
    create: [...document.querySelectorAll('#nti-picker .nti-pk-add-cat')].map((e) => e.textContent.trim()) }));
  r.check(none.chips === 0 && none.create.some((t) => /Create “zzqx39”/.test(t)), `${vp.name} ${mode}: no match shows no types and offers ＋ Create`, JSON.stringify(none));
  r.check(s.errors.length === 0, `${vp.name} ${mode}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
await r.block(`39c-nti-new-type-${vp.name}-${mode}`, async () => {
  const name = `Type39 ${vp.name}${mode}`;
  const s = await open39(vp, mode, [name]);
  const { page } = s;
  await tap37(page, vp, hb39(page, '＋ NTI'));
  await page.waitForTimeout(300);
  const cats = await page.evaluate(() => noteKindCats().map((c) => c.id));
  const menu = await page.evaluate(() => { const m = document.getElementById('ctx'); const b = m.getBoundingClientRect();
    const rows = [...m.querySelectorAll('.ci[onclick*="addKindInCat"]')];
    const last = rows[rows.length - 1]; const lb = last && last.getBoundingClientRect();
    return { shown: getComputedStyle(m).display !== 'none' && b.width > 0, rows: rows.length, onScreen: b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight + 1,
      top: last ? m.contains(document.elementFromPoint(lb.left + lb.width / 2, lb.top + lb.height / 2)) : false }; });
  r.check(menu.shown && menu.rows === cats.length && menu.onScreen && menu.top, `${vp.name} ${mode}: a real tap on ＋ NTI opens a "which category" menu, on screen and on top of the panel (${menu.rows} categories)`, JSON.stringify(menu));
  const target = cats[cats.length - 1];
  await tap37(page, vp, page.locator(`#ctx .ci[onclick*="'${target}'"]`).first());
  await page.waitForTimeout(400);
  const made = await page.evaluate((nm) => { const k = noteKinds().find((x) => x.name === nm); return k ? { cat: k.catId, shown: [...document.querySelectorAll('#nti-picker .nti-pk-kind')].some((e) => e.textContent.trim() === nm) } : null; }, name);
  r.check(made && made.cat === target && made.shown, `${vp.name} ${mode}: the new type is made in the chosen category and shows in the panel`, JSON.stringify(made));
  r.check(s.errors.length === 0, `${vp.name} ${mode}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
await r.block(`39d-nti-new-category-${vp.name}-${mode}`, async () => {
  const name = `Cat39 ${vp.name}${mode}`;
  const s = await open39(vp, mode, [name, '🧪']);
  const { page } = s;
  await tap37(page, vp, hb39(page, '＋ Category'));
  await page.waitForTimeout(400);
  const made = await page.evaluate((nm) => ({ db: noteKindCats().some((c) => c.name === nm && c.icon === '🧪'),
    shown: [...document.querySelectorAll('#nti-picker .nti-pk-cat-name')].some((e) => e.textContent.trim() === nm),
    open: document.getElementById('nti-picker').classList.contains('open') }), name);
  r.check(made.db && made.shown && made.open, `${vp.name} ${mode}: a real tap on ＋ Category makes the category and the open panel shows it`, JSON.stringify(made));
  r.check(s.errors.length === 0, `${vp.name} ${mode}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

/* 40 — v04.76: 📎 Attach → Folder works in READ mode (owner's ask, laptop
   screenshot of the greyed "Folder (2)" row with the note not being edited).
   Read mode now opens showArtFolderPicker(), which writes a.folderIds
   directly; editing still opens the staged picker. Real taps only, reached
   the way the owner reaches it at each size: the inline 📎 Attach (1440),
   through the folded 🏷 palette (820: palette → Attach → Folder; 390: the
   spread-open card's Folder row), and from the Single pop-up in read mode.
   40a the Folder row is not greyed and opens the picker, on top;
   40b ticking a folder attaches it at once (and moves updatedAt, so it
       syncs), keeps the picker open with its search text, and un-ticking
       detaches it;
   40c editing the same note still opens the staged "Assign to folders". */
async function tapVis40(page, vp, sel) {
  const loc = page.locator(sel).filter({ visible: true }).first();
  if (!(await loc.count())) return false;
  await tap37(page, vp, loc); await page.waitForTimeout(350); return true;
}
async function reachFolder40(page, vp) {
  const A = '#p3h [onclick^="openAttachMenu"]';
  if (!(await tapVis40(page, vp, A))) {
    /* the Single pop-up's closed Details line at 640–1199 hides Attach behind
       ▾ Details; below 1200 in read mode the toolbar folds it behind 🏷 */
    if (!((await tapVis40(page, vp, '#p3h .pop-details-btn')) && (await tapVis40(page, vp, A)))) {
      await tapVis40(page, vp, '#p3h [onclick*="_p3NtiPalette"]');
      await tapVis40(page, vp, '[onclick^="openAttachMenu"]');
    }
  }
  return tapVis40(page, vp, '#ctx .ci:has-text("Folder"), .eb-act:has-text("Folder")');
}
for (const vp of P37_VPS) for (const where of ['pane3', 'single']) {
await r.block(`40ab-read-mode-folder-${vp.name}-${where}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB(), hasTouch: vp.width < 1200 });
  const { page } = s;
  await page.evaluate((where) => { selArt('a1'); if (where === 'single') openNoteModal(); else if (innerWidth < 640) showPane('p3'); }, where);
  await page.waitForTimeout(700);
  const t0 = await page.evaluate(() => ({ ed: ST.editing, up: DB.articles.find((a) => a.id === 'a1').updatedAt }));
  const hit = await reachFolder40(page, vp);
  const pk = await page.evaluate(() => { const l = document.getElementById('fp-list'); if (!l) return null;
    const row = l.querySelector('.pr[data-fid="f2"]'); const b = row && row.getBoundingClientRect();
    return { top: !!b && row.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)), staged: !!document.getElementById('pkList') }; });
  r.check(!t0.ed && hit && pk && pk.top && !pk.staged, `${vp.name} ${where}: in READ mode, real taps on 📎 Attach → Folder open the folder picker, on top`, JSON.stringify({ t0, hit, pk }));
  await page.locator('#fp-srch').fill('Second');
  await page.waitForTimeout(200);
  await tap37(page, vp, page.locator('#fp-list .pr[data-fid="f2"]').first());
  await page.waitForTimeout(400);
  const on = await page.evaluate(() => { const a = DB.articles.find((x) => x.id === 'a1'); const row = document.querySelector('#fp-list .pr[data-fid="f2"] .pc');
    return { ids: a.folderIds, up: a.updatedAt, tick: !!(row && row.classList.contains('on')), q: (document.getElementById('fp-srch') || {}).value, count: (document.getElementById('fp-count') || {}).textContent }; });
  r.check(on.ids.includes('f2') && on.ids.includes('f1') && on.up > t0.up, `${vp.name} ${where}: ticking a folder attaches it at once and re-stamps the note (so it syncs)`, JSON.stringify(on));
  r.check(on.tick && on.q === 'Second' && /2 folders/.test(on.count || ''), `${vp.name} ${where}: the picker stays open with its tick, its search text and "2 folders"`, JSON.stringify(on));
  await tap37(page, vp, page.locator('#fp-list .pr[data-fid="f2"]').first());
  await page.waitForTimeout(400);
  const off = await page.evaluate(() => DB.articles.find((x) => x.id === 'a1').folderIds);
  r.check(JSON.stringify(off) === '["f1"]', `${vp.name} ${where}: un-ticking detaches it again`, JSON.stringify(off));
  r.check(s.errors.length === 0, `${vp.name} ${where}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}
await r.block('40c-edit-mode-folder-still-staged-1440', async () => {
  const vp = P37_VPS[2];
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  const { page } = s;
  await page.evaluate(() => { selArt('a1'); startEdit(); });
  await page.waitForTimeout(500);
  await page.locator('#p3h [onclick^="openAttachMenu"]').filter({ visible: true }).first().click();
  await page.waitForTimeout(300);
  const row = await page.evaluate(() => { const r = [...document.querySelectorAll('#ctx .ci')].find((e) => /Folder/.test(e.textContent)); return r ? r.getAttribute('onclick') : null; });
  r.check(/openPicker\(\)/.test(row || ''), '1440 editing: 📎 Attach → Folder still opens the staged picker (saved with the edit)', String(row));
  r.check(s.errors.length === 0, '1440 editing: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

/* 41 — v04.77: a folder that holds notes could not be deleted (owner's rule, 30 Sep 2026). v05.68 — updated in place, with the reason: the owner
   CHANGED D6 on 4 Nov 2026 ("B, delete folders with notes, Trash with Undo"). The same real routes now DELETE: the folder dialog's ⋯ row menu at
   390/820 (touch) and the sidebar's right-click menu at 1440, with the new confirmation that counts. f1 holds a1 (and a2 in its subfolder f1a); f9 is
   seeded EMPTY.
   41a the folder holding notes deletes (⋯ → Delete, the dialog's confirm), notes whose only folders were inside go to Trash with it; the empty
       folder still deletes, is tombstoned, and a stale device loses it at the next merge, every other note surviving;
   41b (1440) right-click → Delete folder shows the confirmation with the counts ("its 1 subfolder and 2 notes"), Move to Trash deletes the group;
       the EMPTY folder still goes through the same menu with the old wording. */
function db41() { const d = seedDB(); d.folders.push({ id: 'f9', name: '(009) Empty Folder', parentId: null, order: 9, sectionId: 'sec-1', updatedAt: d.folders[0].updatedAt }); return d; }
for (const vp of [{ name: '390', width: 390, height: 844 }, { name: '820', width: 820, height: 1180 }]) {
await r.block(`41a-folder-dialog-delete-rule-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: db41(), hasTouch: true });
  const { page } = s;
  page.on('dialog', (d) => d.accept());
  const stale = await page.evaluate(() => JSON.parse(JSON.stringify(DB)));
  await page.evaluate(() => showPane('sb'));
  await page.locator('#sb-toolbar .sb-tb-btn', { hasText: 'Folders' }).tap();
  await page.waitForTimeout(500);
  const del = async (fid) => {
    await page.locator(`#pkList .pr[data-fid="${fid}"] .pk-more`).tap();
    await page.waitForTimeout(250);
    await page.locator('#ctx .ci', { hasText: 'Delete' }).first().tap();
    await page.waitForTimeout(350);
  };
  await del('f1');
  const r1 = await page.evaluate(() => ({ f1: DB.folders.some((f) => f.id === 'f1'), f1a: DB.folders.some((f) => f.id === 'f1a'), trash: (DB.trash || []).length,
    arts: DB.articles.map((a) => a.id).sort(), grp: (DB.trash[0] && DB.trash[0].subtree.articles.map((a) => a.id).sort()) || null,
    toast: [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | ') }));
  r.check(!r1.f1 && !r1.f1a && r1.trash === 1 && JSON.stringify(r1.arts) === '["a3"]' && JSON.stringify(r1.grp) === '["a1","a2"]', `${vp.name}: ⋯ → Delete on a folder holding notes deletes it, its subfolder and the notes inside, to Trash as one group`, JSON.stringify(r1));
  r.check(!/still holds/.test(r1.toast), `${vp.name}: and there is no "still holds" refusal any more`, JSON.stringify(r1));
  await del('f9');
  const r2 = await page.evaluate((stale) => { const m = mergeDB(JSON.parse(JSON.stringify(stale)), JSON.parse(JSON.stringify(DB)));
    return { gone: !DB.folders.some((f) => f.id === 'f9'), tomb: (DB.tombstones || []).some((t) => t.id === 'f9'), staleAfter: m.folders.some((f) => f.id === 'f9'), notes: m.articles.map((a) => a.id).sort() }; }, stale);
  r.check(r2.gone && r2.tomb, `${vp.name}: ⋯ → Delete on an EMPTY folder deletes it (and marks it deleted)`, JSON.stringify(r2));
  r.check(!r2.staleAfter && JSON.stringify(r2.notes) === '["a3"]', `${vp.name}: the deletions reach a stale device; the notes that were not deleted survive`, JSON.stringify(r2));
  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}
await r.block('41b-sidebar-delete-rule-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: db41() });
  const { page } = s;
  await page.evaluate(() => { ST.secOpen = { 'sec-1': true }; renderTree(); });
  await page.waitForTimeout(200);
  await page.locator('#sb .tr-row[data-fid="f1"]').first().click({ button: 'right' });
  await page.waitForTimeout(250);
  await page.locator('#ctx .ci', { hasText: 'Delete folder' }).click();
  await page.waitForTimeout(300);
  const m1 = await page.evaluate(() => ({ text: (document.getElementById('mb') || {}).textContent || '', f1: DB.folders.some((f) => f.id === 'f1'),
    btn: [...document.querySelectorAll('#mb button')].map((b) => b.textContent.trim()) }));
  r.check(/its 1 subfolder and 2 notes\? They go to Trash together; Undo or Restore brings them all back\./.test(m1.text) && m1.f1 && m1.btn.some((b) => /Move to Trash/.test(b)),
    '1440: right-click → Delete folder on a folder holding notes asks once, with the counts ("its 1 subfolder and 2 notes"), and deletes nothing yet', JSON.stringify(m1));
  await page.locator('#mb button', { hasText: 'Move to Trash' }).click();
  await page.waitForTimeout(300);
  const g1 = await page.evaluate(() => ({ f1: DB.folders.some((f) => f.id === 'f1'), trash: (DB.trash || []).some((t) => t.item && t.item.id === 'f1'), a1: DB.articles.some((a) => a.id === 'a1') }));
  r.check(!g1.f1 && g1.trash && !g1.a1, '1440: Move to Trash deletes the folder group, notes included', JSON.stringify(g1));
  await page.evaluate(() => { ST.secOpen = { 'sec-1': true }; renderTree(); });
  await page.locator('#sb .tr-row[data-fid="f9"]').first().click({ button: 'right' });
  await page.waitForTimeout(250);
  await page.locator('#ctx .ci', { hasText: 'Delete folder' }).click();
  await page.waitForTimeout(300);
  await page.locator('#mb button', { hasText: 'Move to Trash' }).click();
  await page.waitForTimeout(300);
  const gone = await page.evaluate(() => ({ gone: !DB.folders.some((f) => f.id === 'f9'), trash: (DB.trash || []).some((t) => t.item && t.item.id === 'f9') }));
  r.check(gone.gone && gone.trash, '1440: an EMPTY folder still deletes through the same menu, into Trash', JSON.stringify(gone));
  r.check(s.errors.length === 0, '1440: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

/* 42 — v04.78: a note in the sidebar's search results joins the open
   note's tabs (owner's laptop screenshot: an arrow from a search result to
   the tab bar). Shapes, by layout:
   42a 1440: a real mouse DRAG of the search result onto Pane 3's tab bar;
   42b 1440: the same drag onto a Multi window's own tab bar;
   42c 1440: right-click the result → 📑 Add to Tab (the other way);
   42d 390/820 (touch): the sidebar and the note are never on screen together,
       so the route is a real 600ms LONG-PRESS on the result → 📑 Add to Tab.
   a1 is the open note; "Seeded note two" (a2) is searched for. */
async function search42(page) {
  await page.locator('#sq').fill('Seeded note two');
  await page.waitForTimeout(300);
  /* by its title, not by this round's data-aid, so the unpatched run reaches
     the real drag/long-press instead of failing on a missing selector */
  return page.locator('#tree .sr', { hasText: 'Seeded note two' }).first();
}
const tabs42 = (page) => page.evaluate(() => JSON.stringify(DB.tabs || {}));
await r.block('42a-search-result-drag-to-tab-bar-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await page.evaluate(() => selArt('a1'));
  await page.waitForTimeout(400);
  const row = await search42(page);
  r.check(await row.isVisible(), '1440: the search lists "Seeded note two" as a note result', String(await row.isVisible()));
  await row.dragTo(page.locator('#tab-bar'));
  await page.waitForTimeout(400);
  const t = await tabs42(page);
  const chip = await page.locator('#tab-bar .tab-it[data-tid="a2"]').count();
  r.check(/"a1":\["a2"\]/.test(t) && chip === 1, '1440: dragging the search result onto the tab bar adds it as a tab of the open note', t + ' chip ' + chip);
  r.check(s.errors.length === 0, '1440: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});
await r.block('42b-search-result-drag-to-multi-window-tabs-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await page.evaluate(() => popOutNote('a1'));
  await page.waitForTimeout(900);
  /* the window covers the sidebar by default: move it right so the result is reachable, as the owner would */
  await page.evaluate(() => { const w = document.getElementById('fw-a1'); w.style.left = '520px'; w.style.top = '60px'; w.style.width = '860px'; });
  const row = await search42(page);
  await row.dragTo(page.locator('#fw-a1 .fw-tabs'));
  await page.waitForTimeout(500);
  const t = await tabs42(page);
  const chip = await page.locator('#fw-a1 .fw-tabs .tab-it[data-tid="a2"]').count();
  r.check(/"a1":\["a2"\]/.test(t) && chip === 1, '1440 Multi: dragging the search result onto a window\'s tab bar adds it to THAT note\'s tabs', t + ' chip ' + chip);
  r.check(s.errors.length === 0, '1440 Multi: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});
await r.block('42c-search-result-right-click-add-to-tab-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await page.evaluate(() => selArt('a1'));
  await page.waitForTimeout(400);
  const row = await search42(page);
  await row.click({ button: 'right' });
  await page.waitForTimeout(300);
  await page.locator('#ctx .ci', { hasText: 'Add to Tab' }).first().click();
  await page.waitForTimeout(300);
  const t = await tabs42(page);
  r.check(/"a1":\["a2"\]/.test(t), '1440: right-click on the search result → 📑 Add to Tab adds it too', t);
  await s.close();
});
for (const vp of [{ name: '390', width: 390, height: 844 }, { name: '820', width: 820, height: 1180 }]) {
await r.block(`42d-search-result-long-press-add-to-tab-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB(), hasTouch: true });
  const { page } = s;
  await page.evaluate(() => { selArt('a1'); });
  await page.waitForTimeout(400);
  await page.evaluate(() => showPane('sb'));
  await page.waitForTimeout(400);
  const row = await search42(page);
  const b = await row.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const p = { x: b.x + 30, y: b.y + b.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
  await page.waitForTimeout(800);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(300);
  const menu = await page.evaluate(() => { const m = document.getElementById('ctx'); const it = [...m.querySelectorAll('.ci')].find((e) => /Add to Tab/.test(e.textContent));
    if (!it) return { item: false, shown: getComputedStyle(m).display };
    it.scrollIntoView({ block: 'nearest' });
    const r = it.getBoundingClientRect(); return { item: true, top: m.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)), art: ST.article }; });
  r.check(menu.item && menu.top && menu.art === 'a1', `${vp.name}: a real long-press on the search result opens the note menu with 📑 Add to Tab, on top (and does not open the result)`, JSON.stringify(menu));
  if (menu.item) { await page.locator('#ctx .ci', { hasText: 'Add to Tab' }).first().tap(); await page.waitForTimeout(300); }
  const t = await tabs42(page);
  r.check(/"a1":\["a2"\]/.test(t), `${vp.name}: tapping 📑 Add to Tab adds it to the open note's tabs`, t);
  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

/* 43 — v04.79: pop-up rows swapped (owner, laptop screenshot): "title bar on
   the top doesn't look usual. It should be on the second row. First row keep
   for dragging, resizing and other tabs." Row 1 = grip · tabs · switch · ✕;
   row 2 = ‹ › title. Section 37 (updated in place) measures the four rows.
   43a Single's #tab-bar visits the frame only while Single is open: closing
       puts it back in the main view (it is the main view's tab bar too);
   43b ‹ › moved to the title row and still go to the neighbouring note
       (real tap/click), both pop-ups, 390/820/1440;
   43c 1440: row 1 still drags the window by its empty space, and a click
       on a tab chip in it switches tabs without moving the window. */
function db43() { const d = db37(); d.tabs = { a1: ['a2'] }; d.articles.push({ id: 'a4', title: 'Seeded note four', content: '<p>Four.</p>', folderIds: ['f1'], tags: [], createdAt: d.articles[0].createdAt, updatedAt: d.articles[0].updatedAt, kind: 'general' }); return d; }
for (const vp of P37_VPS) {
await r.block(`43a-single-tab-bar-goes-home-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: db43(), hasTouch: vp.width < 1200 });
  const { page } = s;
  await s37open(page, 'single');
  const open = await page.evaluate(() => ({ inFrame: !!document.querySelector('#p3-frame-modal #tab-bar'), chip: !!document.querySelector('#p3-frame-modal #tab-bar .tab-it[data-tid="a2"]') }));
  r.check(open.inFrame && open.chip, `${vp.name}: while Single is open its tab bar (with the tab) is in row 1`, JSON.stringify(open));
  await tap37(page, vp, page.locator('#p3-frame-modal .fw-close'));
  await page.waitForTimeout(500);
  const shut = await page.evaluate(() => { const tb = document.getElementById('tab-bar'); const p3h = document.getElementById('p3h');
    return { exists: !!tb, home: !!tb && tb.parentElement && tb.parentElement.id === 'p3' && tb.nextElementSibling === p3h, frame: !!document.getElementById('p3-frame-modal'), row: !!document.getElementById('p3-title-modal'),
      shown: !!tb && !!tb.getBoundingClientRect().height }; });
  r.check(shut.exists && shut.home && !shut.frame && !shut.row, `${vp.name}: ✕ puts the tab bar back in the main view and removes rows 1 and 2`, JSON.stringify(shut));
  if (vp.width >= 1200) r.check(shut.shown, `${vp.name}: the main view's tab bar is showing again`, JSON.stringify(shut));
  await s37open(page, 'single');
  const again = await page.evaluate(() => !!document.querySelector('#p3-frame-modal #tab-bar'));
  r.check(again, `${vp.name}: reopening Single takes the tab bar into row 1 again`, String(again));
  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
for (const mode of ['single', 'multi']) {
await r.block(`43b-title-row-nav-${vp.name}-${mode}`, async () => {
  const S = P37_SEL[mode];
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: db43(), hasTouch: vp.width < 1200 });
  const { page } = s;
  await page.evaluate(() => { ST.folder = 'f1'; });
  await s37open(page, mode);
  const where = await page.evaluate((S) => { const n = document.querySelector(S.titlerow + ' [data-pf="next"]'); const f = document.querySelector(S.frame);
    return { inRow: !!n, notInBar: !(f && f.querySelector('[data-pf="next"]')) }; }, S);
  r.check(where.inRow && where.notInBar, `${vp.name} ${mode}: ‹ › sit in the title row (row 2), not in the window bar`, JSON.stringify(where));
  await tap37(page, vp, page.locator(S.titlerow + ' [data-pf="next"]').first());
  await page.waitForTimeout(900);
  const now = await page.evaluate((mode) => mode === 'single' ? ST.article : ([...document.querySelectorAll('.float-win')].map((w) => w.id.slice(3)).join(',')), mode);
  r.check(/a4/.test(now) && !/a1/.test(now), `${vp.name} ${mode}: a real ${vp.width < 1200 ? 'tap' : 'click'} on › opens the next note in the folder`, now);
  r.check(s.errors.length === 0, `${vp.name} ${mode}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}
}
await r.block('43c-row-1-drags-tabs-click-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: db43() });
  const { page } = s;
  await s37open(page, 'multi');
  const box = async () => page.evaluate(() => { const b = document.getElementById('fw-a1').getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top) }; });
  const b0 = await box();
  /* empty space in row 1: just right of the ⠿ grip */
  const g = await page.locator('#fw-a1 .fw-hd .fw-drag').boundingBox();
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await page.mouse.down();
  await page.mouse.move(g.x + 80, g.y + 60, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(300);
  const b1 = await box();
  /* the first pointermove step lands before the drag is armed, so it moves a little less than the pointer */
  r.check(b1.x - b0.x >= 60 && b1.y - b0.y >= 40, '1440 Multi: dragging row 1 still moves the window', JSON.stringify({ b0, b1 }));
  await page.locator('#fw-a1 .fw-hd .tab-it[data-tid="a2"]').click();
  await page.waitForTimeout(800);
  const after = await page.evaluate(() => { const w = document.getElementById('fw-a2'); const b = w && w.getBoundingClientRect(); return { a2: !!w, x: b ? Math.round(b.left) : null, y: b ? Math.round(b.top) : null }; });
  r.check(after.a2 && Math.abs(after.x - b1.x) <= 4 && Math.abs(after.y - b1.y) <= 4, '1440 Multi: clicking a tab in row 1 switches the window to that note, without moving it', JSON.stringify({ after, b1 }));
  r.check(s.errors.length === 0, '1440: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

/* 43d — v04.79: once the title left row 1 the bar got shorter, and the
   window's 16px top-left resize corner covered the ⠿ grip: a press on the
   grip RESIZED the window (found by 19g in the full run). The grip must be
   the topmost thing at its own centre wherever it is shown. */
for (const vp of [{ name: '820', width: 820, height: 1180 }, { name: '1440', width: 1440, height: 900 }]) for (const mode of ['single', 'multi']) {
await r.block(`43d-grip-not-under-corner-${vp.name}-${mode}`, async () => {
  const S = P37_SEL[mode];
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: db43(), hasTouch: vp.width < 1200 });
  await s37open(s.page, mode);
  const g = await s.page.evaluate((S) => { const gr = document.querySelector(S.frame + ' .fw-drag'); if (!gr || !gr.getClientRects().length) return { shown: false };
    const b = gr.getBoundingClientRect(); const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return { shown: true, top: hit === gr || gr.contains(hit), hit: hit && (hit.id || hit.className) }; }, S);
  if (g.shown) r.check(g.top, `${vp.name} ${mode}: the ⠿ grip is on top at its centre (not under a resize corner)`, JSON.stringify(g));
  else r.pass(`${vp.name} ${mode}: no ⠿ grip on this tier (nothing to cover)`);
  await s.close();
});
}

/* 44 — v04.80 (owner, two laptop screenshots, 4 Oct 2026):
   44a "The 'detail' button doesn't work in both pop up single and multi" —
       reproduced with a FULL localStorage (setItem throws, as on the
       owner's device): ▾ Details must still open and ▴ close, real taps;
   44b Pane 3's ✚ "should open the note in the NotePane, not pop-up";
   44c "add a new note button to the both popups": the pop-up's own ✚
       opens a new note in THAT kind of pop-up;
   44d "the edit button could fit on the upper bar, even the save button,
       at the corner": Save/Edit sit in row 1 (≥640) or beside the title
       (phone), toggle edit mode, and the formatting row has no Save. */
const FULL44 = `(()=>{const o=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(window.__appBooted){const e=new Error('The quota has been exceeded.');e.name='QuotaExceededError';throw e;}return o.call(this,k,v);};})();`;
const vis44 = (page, sel) => page.locator(sel).filter({ visible: true }).first();
for (const vp of P37_VPS) for (const mode of ['single', 'multi']) {
await r.block(`44a-details-with-full-storage-${vp.name}-${mode}`, async () => {
  const S = P37_SEL[mode];
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: db37(), hasTouch: vp.width < 1200, initScript: FULL44 });
  const { page } = s;
  await s37open(page, mode);
  const full = await page.evaluate(() => { try { localStorage.setItem('x44', '1'); return false; } catch (e) { return true; } });
  r.check(full, `${vp.name} ${mode}: the device's storage is full (as on the owner's)`, String(full));
  await detOpen37(page, vp, S, mode);
  await page.waitForTimeout(400);
  const o = await page.evaluate((S) => !!document.querySelector(S.strip + '.pop-details-open'), S);
  r.check(o, `${vp.name} ${mode}: a real tap on ▾ Details OPENS the strip even with storage full`, String(o));
  await tap37(page, vp, page.locator(`${S.strip} .pop-details-btn`, { hasText: '▴' }).first());
  await page.waitForTimeout(400);
  const c = await page.evaluate((S) => !document.querySelector(S.strip + '.pop-details-open') && !!document.querySelector(S.strip + ' .pop-details-line'), S);
  r.check(c, `${vp.name} ${mode}: and ▴ Details closes it again`, String(c));
  await s.close();
});
}
for (const vp of P37_VPS) {
await r.block(`44b-pane-new-note-opens-in-pane-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: db37(), hasTouch: vp.width < 1200 });
  const { page } = s;
  await page.evaluate(() => { selArt('a1'); if (innerWidth < 1200) showPane('p3'); });
  await page.waitForTimeout(500);
  const n0 = await page.evaluate(() => DB.articles.length);
  /* the visible ✚ on Pane 3's toolbar — or, folded, the ⋯ palette's "New note" */
  if (!(await vis44(page, '#p3h .p3h-new-btn').count())) {
    await tap37(page, vp, vis44(page, '#p3h #p3h-act-grp'));
    await page.waitForTimeout(300);
    await tap37(page, vp, vis44(page, '#p3h-pal button:has-text("New note")'));
  } else await tap37(page, vp, vis44(page, '#p3h .p3h-new-btn'));
  await page.waitForTimeout(700);
  const st = await page.evaluate((n0) => ({ added: DB.articles.length === n0 + 1, art: ST.article, isNew: ST.article === DB.articles[DB.articles.length - 1].id,
    editing: ST.editing, modal: !!ST.noteModal, floats: document.querySelectorAll('.float-win').length, edVisible: !!(document.getElementById('ed') && document.getElementById('ed').getBoundingClientRect().width) }), n0);
  r.check(st.added && st.isNew && st.editing && !st.modal && st.floats === 0 && st.edVisible,
    `${vp.name}: Pane 3's ✚ makes a new note and opens it IN THE NOTE PANE, editing — no pop-up`, JSON.stringify(st));
  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
for (const mode of ['single', 'multi']) {
await r.block(`44c-popup-new-note-${vp.name}-${mode}`, async () => {
  const S = P37_SEL[mode];
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: db37(), hasTouch: vp.width < 1200 });
  const { page } = s;
  await s37open(page, mode);
  const n0 = await page.evaluate(() => DB.articles.length);
  const where = await page.evaluate((S) => { const b = [...document.querySelectorAll(S.root + ' [data-pf="new"]')].find((e) => e.getBoundingClientRect().width);
    return b ? (b.closest('.fw-hd') ? 'row1' : b.closest('.pf-title-row') ? 'row2' : 'other') : 'none'; }, S);
  r.check(where === (vp.width < 640 ? 'row2' : 'row1'), `${vp.name} ${mode}: ✚ New is in ${vp.width < 640 ? 'the title row (phone)' : 'row 1'}`, where);
  await tap37(page, vp, vis44(page, `${S.root} [data-pf="new"]`));
  await page.waitForTimeout(900);
  const st = await page.evaluate(({ n0, mode }) => { const nid = DB.articles[DB.articles.length - 1].id;
    return { added: DB.articles.length === n0 + 1, inSingle: mode === 'single' ? (!!ST.noteModal && ST.article === nid && ST.editing) : null,
      inMulti: mode === 'multi' ? !!document.getElementById('fw-' + nid) : null }; }, { n0, mode });
  r.check(st.added && (mode === 'single' ? st.inSingle : st.inMulti), `${vp.name} ${mode}: the pop-up's ✚ opens the new note in ${mode === 'single' ? 'Single, editing' : 'its own Multi window'}`, JSON.stringify(st));
  r.check(s.errors.length === 0, `${vp.name} ${mode}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}
await r.block(`44d-save-edit-in-the-bar-${vp.name}`, async () => {
  const S = P37_SEL.single;
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: db37(), hasTouch: vp.width < 1200 });
  const { page } = s;
  await s37open(page, 'single');
  const want = vp.width < 640 ? 'row2' : 'row1';
  const place = (pf) => page.evaluate(({ S, pf }) => { const b = [...document.querySelectorAll(S.root + ` [data-pf="${pf}"]`)].find((e) => e.getBoundingClientRect().width);
    return b ? (b.closest('.fw-hd') ? 'row1' : b.closest('.pf-title-row') ? 'row2' : 'other') : 'none'; }, { S, pf });
  const sv = await place('save');
  const fmtSave = await page.evaluate((S) => !!document.querySelector(S.fmt + ' [data-tb="save"]'), S);
  r.check(sv === want && !fmtSave, `${vp.name} single: 💾 Save is in ${want} and no longer in the formatting row`, JSON.stringify({ sv, fmtSave }));
  await page.locator('#ed').click();
  await page.keyboard.type(' typed44');
  /* v06.20 (the owner's pick, PR #363): on a phone, a real tap in the text
     turns on the typing layout, where 💾 rides on the keyboard bar and the
     title row's buttons step aside; elsewhere 💾 stays in the title row */
  if (vp.width < 640) {
    await page.waitForTimeout(100);
    const tp = await page.evaluate(() => { const a = document.activeElement;
      return { on: !!document.querySelector('#p3.pk-typing'), cls: document.getElementById('p3').className,
        act: a ? (a.id || a.className || a.tagName) : null, tapAgo: Date.now() - _pkTapAt, cur: !!_pkCur }; });
    r.check(tp.on, `${vp.name} single: a real tap in the text turns on the typing layout (phone)`, JSON.stringify(tp));
  }
  await tap37(page, vp, vis44(page, vp.width < 640 ? '#p3 .pk-bar .pk-save' : `${S.root} [data-pf="save"]`));
  await page.waitForTimeout(600);
  const r1 = await page.evaluate(() => ({ editing: ST.editing, saved: /typed44/.test(DB.articles.find((a) => a.id === 'a1').content) }));
  const ed = await place('edit');
  const paneDup = await page.evaluate(() => [...document.querySelectorAll('#p3h .p3h-edit-btn, #p3h .p3h-new-btn, #p3h .p3h-actions [onclick^="_p3Navigate"]')].filter((e) => e.getBoundingClientRect().width).length);
  r.check(!r1.editing && r1.saved && ed === want && paneDup === 0, `${vp.name} single: 💾 Save saves and leaves edit mode; ✏️ Edit takes its place; the pane toolbar's own Edit/✚/‹ › are not repeated`, JSON.stringify({ r1, ed, paneDup }));
  await tap37(page, vp, vis44(page, `${S.root} [data-pf="edit"]`));
  await page.waitForTimeout(600);
  const r2 = await page.evaluate(() => ST.editing && !!ST.noteModal);
  r.check(r2, `${vp.name} single: ✏️ Edit goes back into edit mode, still in Single`, String(r2));
  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

/* 45 — v04.81: the formatting tools live INSIDE the Details line while it
   is closed, and in their own row under the open four-row strip. Real taps
   on ▾/▴ Details, 390/820/1440, Single and Multi: always exactly ONE
   formatting row, in the right place, and text typed before the switch is
   still in the editor after it. */
for (const vp of P37_VPS) for (const mode of ['single', 'multi']) {
await r.block(`45a-tools-move-with-details-${vp.name}-${mode}`, async () => {
  const S = P37_SEL[mode];
  const s = await open37(vp, mode);
  const { page } = s;
  const where = () => page.evaluate((S) => { const rows = [...document.querySelectorAll(S.root + ' .pop-fmt-row')];
    return { n: rows.length, inLine: rows.length === 1 && !!rows[0].closest('.pop-details-line'), own: rows.length === 1 && !rows[0].closest('.pop-meta-strip') }; }, S);
  const w0 = await where();
  r.check(w0.n === 1 && w0.inLine, `${vp.name} ${mode}: closed — one formatting row, inside the Details line`, JSON.stringify(w0));
  await page.locator(S.ed).click();
  await page.keyboard.type(' kept45');
  await detOpen37(page, vp, S, mode);
  await page.waitForTimeout(500);
  const w1 = await where();
  const txt1 = await page.evaluate((S) => document.querySelector(S.ed).textContent.includes('kept45'), S);
  r.check(w1.n === 1 && w1.own && txt1, `${vp.name} ${mode}: ▾ Details — the formatting row stands on its own under the strip, once, and the typed text is still there`, JSON.stringify({ w1, txt1 }));
  await tap37(page, vp, page.locator(`${S.strip} .pop-details-btn`, { hasText: '▴' }).first());
  await page.waitForTimeout(500);
  const w2 = await where();
  r.check(w2.n === 1 && w2.inLine, `${vp.name} ${mode}: ▴ Details — back inside the line, still once`, JSON.stringify(w2));
  r.check(s.errors.length === 0, `${vp.name} ${mode}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

/* Proves the isolation mechanism itself, permanently, rather than trusting a
   one-off manual run: a block that throws must cost only that block, and
   report() must say so. Declared expectThrow so the deliberate throw scores
   a PASS, not a FAIL — otherwise a fully working app-check would read
   "335/336" forever. Two blocks, not one (v04.49): now that r.block() only
   REGISTERS and the real run happens later via r.run(), a call site can no
   longer read the throwing block's outcome off `await r.block(...)`'s
   return value the way it could when block() ran `fn` inline — that value
   now resolves the instant the block is recorded, before anything has
   executed. The follow-up block reads `r.results`, which run() fills in as
   each block actually executes, in the same file order, so this still
   proves the throw did not stop the next block from running. */
await r.block('self-check-block-isolation', async () => {
  throw new Error('deliberate — proves one block’s throw does not end the run');
}, { expectThrow: true });
await r.block('self-check-block-isolation-followup', async () => {
  const prior = r.results.get('self-check-block-isolation');
  r.check(prior?.threw === true,
    'the isolation self-check block threw and was caught, and this block still ran after it',
    JSON.stringify(prior));
});

/* ── 46. v04.83 — Σ Sum (AutoSum) and the "1,234" number format ─────────
   The owner: "Enable Sum of cells in both Vertical and Horizontal as in
   standard MS Excel" and "Enable cell value without decimal". Real input
   only: typed cells, a real drag to select, a real click on Σ Sum ▾ and on
   its menu row, the real format box, the real Alt+= key. */
const sgRaw = (page, sgx, r, c) => page.evaluate(({ sgx, k }) => {
  const d = JSON.parse(document.querySelector(sgx).getAttribute('data-sg')); return (d.cells[k] || {}).raw ?? ''; }, { sgx, k: r + ',' + c });
async function sgSumMenu(page, sgx, item) {
  await page.click(`${sgx} button[data-a="sum"]`);
  await page.waitForTimeout(150);
  const box = await page.evaluate(() => { const m = document.getElementById('sg-menu'); const b = m.getBoundingClientRect();
    return { x: b.x, y: b.y, w: b.width, h: b.height, hidden: m.hidden, rows: [...m.querySelectorAll('button')].map((x) => [x.dataset.m, Math.round(x.getBoundingClientRect().height)]) }; });
  await page.click(`#sg-menu button[data-m="${item}"]`);
  await page.waitForTimeout(150);
  return box;
}
for (const vp of MERGE_SIZES) {
await r.block(`46a-autosum-row-and-column-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 1, 0, 'Land cost'); await sgType(page, root, 1, 1, '1250');
  await sgType(page, root, 1, 2, '50000'); await sgType(page, root, 1, 3, '1250');

  /* The owner's own row: Land cost | 1250 | 50000 | 1250 → total to the right. */
  await sgSelectRange(page, root, 1, 1, 1, 3);
  const box = await sgSumMenu(page, sgx, 'sumRight');
  r.check(!box.hidden && box.x >= 0 && box.y >= 0 && box.x + box.w <= vp.width && box.y + box.h <= vp.height,
    `${vp.name}: Σ Sum ▾ opens its menu fully inside the screen`, JSON.stringify(box));
  r.check(JSON.stringify(box.rows.map((x) => x[0])) === JSON.stringify(['sumDown', 'sumRight', 'sumBoth']),
    `${vp.name}: the menu offers total below, total right, and both`, JSON.stringify(box.rows));
  const e2 = await sgRaw(page, sgx, 1, 4), e2t = (await sgCellText(page, root, 1, 4)).trim();
  r.check(e2 === '=SUM(B2:D2)' && e2t === '52500', `${vp.name}: "Total right of each row" writes =SUM(B2:D2) in E2, showing 52500`, JSON.stringify({ e2, e2t }));

  /* A column: B2:B4 → total below in B5. */
  await sgType(page, root, 2, 1, '750'); await sgType(page, root, 3, 1, '500');
  await sgSelectRange(page, root, 1, 1, 3, 1);
  await sgSumMenu(page, sgx, 'sumDown');
  const b5 = await sgRaw(page, sgx, 4, 1), b5t = (await sgCellText(page, root, 4, 1)).trim();
  r.check(b5 === '=SUM(B2:B4)' && b5t === '2500', `${vp.name}: "Total below each column" writes =SUM(B2:B4) in B5, showing 2500`, JSON.stringify({ b5, b5t }));

  /* One undo step takes it back. */
  await page.click(`${sgx} button[data-a="undo"]`);
  await page.waitForTimeout(100);
  r.check(await sgRaw(page, sgx, 4, 1) === '' && await sgRaw(page, sgx, 1, 4) === '=SUM(B2:D2)',
    `${vp.name}: one Undo removes only the last total`, await sgRaw(page, sgx, 4, 1));

  /* "1,234": no decimals, thousands separators. */
  await page.click(sgCell(root, 1, 2));
  await page.selectOption(`${sgx} select.sg-fmt`, 'int');
  await page.waitForTimeout(100);
  const c2t = (await sgCellText(page, root, 1, 2)).trim();
  const snap = await page.evaluate((sel) => document.querySelector(sel + ' > .sg-static').textContent, sgx);
  r.check(c2t === '50,000' && snap.includes('50,000') && !snap.includes('50,000.00'),
    `${vp.name}: the "1,234" format shows 50000 as 50,000 (no decimals), in the grid and in the saved snapshot`, JSON.stringify({ c2t }));
  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}
await r.block('46b-autosum-both-alt-equals-and-refusals-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await sgEditA1(page);
  await sgInsertViaMenu(page);
  const root = '#ed', sgx = '#ed .sgx';
  await sgType(page, root, 0, 0, 'x'); await sgType(page, root, 0, 1, '1'); await sgType(page, root, 0, 2, '2');
  await sgType(page, root, 1, 0, 'y'); await sgType(page, root, 1, 1, '3'); await sgType(page, root, 1, 2, '4');
  await sgSelectRange(page, root, 0, 0, 1, 2);
  await sgSumMenu(page, sgx, 'sumBoth');
  const got = {}; for (const [r2, c2] of [[2, 0], [2, 1], [2, 2], [0, 3], [1, 3], [2, 3]]) got[r2 + ',' + c2] = await sgRaw(page, sgx, r2, c2);
  r.check(JSON.stringify(got) === JSON.stringify({ '2,0': '', '2,1': '=SUM(B1:B2)', '2,2': '=SUM(C1:C2)', '0,3': '=SUM(A1:C1)', '1,3': '=SUM(A2:C2)', '2,3': '=SUM(A1:C2)' }),
    '1440: "Totals below and right" totals each number column and each row, plus a grand total, and skips the label column', JSON.stringify(got));
  r.check((await sgCellText(page, root, 2, 3)).trim() === '10', '1440: the grand total shows 10', await sgCellText(page, root, 2, 3));

  /* Alt+= on an empty cell under a column of numbers. */
  await sgType(page, root, 4, 5, '10'); await sgType(page, root, 5, 5, '20'); await sgType(page, root, 6, 5, '30');
  await page.click(sgCell(root, 7, 5));
  await page.keyboard.press('Alt+Equal');
  await page.waitForTimeout(100);
  r.check(await sgRaw(page, sgx, 7, 5) === '=SUM(F5:F7)' && (await sgCellText(page, root, 7, 5)).trim() === '60',
    '1440: Alt+= on the empty cell under 10, 20, 30 writes =SUM(F5:F7), showing 60', await sgRaw(page, sgx, 7, 5));

  /* A target that already holds something: refused, nothing changes. */
  const before = await page.evaluate((sel) => document.querySelector(sel).getAttribute('data-sg'), sgx);
  await sgSelectRange(page, root, 4, 5, 6, 5);   // F5:F7, total would go in F8, which is taken
  await sgSumMenu(page, sgx, 'sumDown');
  const after = await page.evaluate((sel) => document.querySelector(sel).getAttribute('data-sg'), sgx);
  const t = await sgLastToast(page);
  r.check(before === after && /not empty/.test(t), '1440: a total that would land on a filled cell is refused with a toast, and nothing changes', t);
  r.check(s.errors.length === 0, '1440: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

/* ── 47. v04.84 — ↕ Spacing (Word-like, per paragraph) and 📋 Copy section ─
   The owner: "Enable paragraph, space edit like the standard MS word" and
   "Enable copying the content inside a headings by pressing (whatever is
   easier) the headings". Real input only: real clicks on the Aa group and
   ↕ Spacing and its choices; a real right-click, a real CDP touch
   press-and-hold, and a real click on the ⠿ grip for the section menu. */
const db47 = () => { const d = seedDB(); d.articles[0].content =
  '<h2>Important INFO:</h2><p>1000 People.</p><p>1 Hector each</p><p>Land Size</p><h2>Other</h2><p>Not copied.</p>'; return d; };
async function open47(page, vp, edit) {
  await page.evaluate((e) => { selArt('a1'); if (innerWidth < 1200) showPane('p3'); if (e) startEdit(); }, edit);
  await page.waitForTimeout(500);
}
for (const vp of MERGE_SIZES) {
await r.block(`47a-spacing-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: db47() });
  const { page } = s;
  await open47(page, vp, true);
  await page.click('#ed p >> nth=0');
  await page.click('.eb-grp-btn[data-g="text"]:visible');
  await page.waitForTimeout(200);
  await page.click('button.et-spc:visible');
  await page.waitForTimeout(150);
  const box = await page.evaluate(() => { const p = document.getElementById('spc-pop'); if (!p) return null; const b = p.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
  r.check(!!box && box.x >= 0 && box.y >= 0 && box.x + box.w <= vp.width && box.y + box.h <= vp.height,
    `${vp.name}: Aa ▸ ↕ Spacing opens its panel fully inside the screen`, JSON.stringify(box));
  await page.click('#spc-pop [data-gap="0px"]');
  await page.click('#spc-pop [data-lh="1.5"]');
  const live = await page.evaluate(() => { const ps = document.querySelectorAll('#ed p'); return [ps[0].style.marginBottom, ps[0].style.lineHeight, ps[1].style.marginBottom]; });
  r.check(JSON.stringify(live) === JSON.stringify(['0px', '1.5', '']),
    `${vp.name}: "None" and "1.5" apply to the paragraph holding the caret, and only to it`, JSON.stringify(live));
  await page.evaluate(() => { _flushEd(); });
  const stored = await sgStored(page);
  r.check(/margin-bottom:\s*0px/.test(stored) && /line-height:\s*1\.5/.test(stored), `${vp.name}: the spacing is saved in the note itself`, stored.slice(0, 160));
  await page.evaluate(() => { cancelEdit(); }); await page.waitForTimeout(400);
  const read = await page.evaluate(() => { const ps = document.querySelectorAll('.av-body p'); return [getComputedStyle(ps[0]).marginBottom, getComputedStyle(ps[1]).marginBottom]; });
  r.check(read[0] === '0px' && read[1] !== '0px', `${vp.name}: the read view shows that paragraph with no space after it, the next one unchanged`, JSON.stringify(read));
  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}
await r.block('47b-spacing-in-a-multi-window-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: db47() });
  const { page } = s;
  await page.evaluate(() => popOutNote('a1')); await page.waitForTimeout(400);
  await page.click('#fw-ed-a1 p >> nth=1');
  await page.click('#fw-a1 .eb-grp-btn[data-g="text"]');
  await page.waitForTimeout(200);
  await page.click('button.et-spc:visible');
  await page.waitForTimeout(150);
  await page.click('#spc-pop [data-gap="24px"]');
  const got = await page.evaluate(() => [...document.querySelectorAll('#fw-ed-a1 p')].map((p) => p.style.marginBottom));
  r.check(JSON.stringify(got.slice(0, 3)) === JSON.stringify(['', '24px', '']), '1440: in a Multi window, Aa ▸ ↕ Spacing ▸ Large spaces out the paragraph holding the caret', JSON.stringify(got));
  r.check(s.errors.length === 0, '1440: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});
const EXPECT47 = (t) => /1000 People\./.test(t) && /Land Size/.test(t) && !/Not copied/.test(t) && !/Set the Status/.test(t) && !/[⠿▼▶]/.test(t);
await r.block('47c-copy-section-read-view-right-click-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: db47() });
  const { page } = s;
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await open47(page, { width: 1440 }, false);
  await page.click('.av-body .col-hd h2 >> nth=0', { button: 'right' });
  await page.waitForTimeout(150);
  const items = await page.evaluate(() => { const m = document.getElementById('ctx'); return getComputedStyle(m).display === 'none' ? [] : [...m.querySelectorAll('.ci')].map((e) => e.textContent); });
  r.check(items.includes('📋 Copy section') && items.includes('📋 Copy section with heading'), '1440: right-clicking a heading in the read view offers 📋 Copy section', JSON.stringify(items));
  await page.locator('#ctx .ci', { hasText: /^📋 Copy section$/ }).click();
  await page.waitForTimeout(300);
  const clip = await page.evaluate(() => navigator.clipboard.readText().catch((e) => 'ERR ' + e));
  r.check(EXPECT47(clip) && !/Important INFO/.test(clip), '1440: the clipboard holds that section\'s lines, without the heading, the next section, or any app chrome', JSON.stringify(clip));
  const folded = await page.evaluate(() => document.querySelector('.av-body .col-sec').classList.contains('clp'));
  r.check(!folded, '1440: right-clicking did not fold the heading', folded);
  await page.click('.av-body .col-hd h2 >> nth=0', { button: 'right' });
  await page.locator('#ctx .ci', { hasText: 'with heading' }).click();
  await page.waitForTimeout(300);
  const clip2 = await page.evaluate(() => navigator.clipboard.readText().catch((e) => 'ERR ' + e));
  r.check(EXPECT47(clip2) && /^Important INFO:/.test(clip2), '1440: "with heading" starts with the heading\'s own words (no status badge)', JSON.stringify(clip2));
  r.check(s.errors.length === 0, '1440: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});
for (const vp of [{ name: '390', width: 390, height: 844 }, { name: '820', width: 820, height: 1180 }]) {
await r.block(`47d-copy-section-read-view-press-and-hold-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: db47(), hasTouch: true });
  const { page } = s;
  await open47(page, vp, false);
  const b = await page.locator('.av-body .col-hd h2').first().boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const pt = { x: b.x + 20, y: b.y + b.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
  await page.waitForTimeout(800);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(300);
  const menu = await page.evaluate(() => { const m = document.getElementById('ctx'); const it = [...m.querySelectorAll('.ci')].find((e) => e.textContent === '📋 Copy section');
    if (!it || getComputedStyle(m).display === 'none') return { item: false };
    const r = it.getBoundingClientRect(); return { item: true, top: m.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
      inside: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, folded: document.querySelector('.av-body .col-sec').classList.contains('clp') }; });
  r.check(menu.item && menu.top && menu.inside && !menu.folded, `${vp.name}: a real press-and-hold on a heading opens 📋 Copy section, on top and on screen, without folding the heading`, JSON.stringify(menu));
  if (menu.item) { await page.locator('#ctx .ci', { hasText: /^📋 Copy section$/ }).tap(); await page.waitForTimeout(300); }
  const c = await page.evaluate(() => window.__lastSecCopy || null);
  r.check(!!c && c.ok && EXPECT47(c.text), `${vp.name}: tapping it copies the section's lines`, JSON.stringify(c && { ok: c.ok, text: c.text }));
  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}
for (const vp of MERGE_SIZES) {
await r.block(`47e-copy-section-edit-grip-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: db47() });
  const { page } = s;
  await open47(page, vp, true);
  await page.click('#ed h2 .ed-col-grip >> nth=0');
  await page.waitForTimeout(250);
  const shown = await page.evaluate(() => { const m = document.getElementById('ctx'); return getComputedStyle(m).display !== 'none' && /Copy section/.test(m.textContent); });
  r.check(shown, `${vp.name}: in edit mode a real click on a heading's ⠿ grip opens 📋 Copy section, and it is still open after the click`, shown);
  if (shown) { await page.locator('#ctx .ci', { hasText: /^📋 Copy section$/ }).click(); await page.waitForTimeout(300); }
  const c = await page.evaluate(() => window.__lastSecCopy || null);
  const content = await page.evaluate(() => document.querySelectorAll('#ed h2').length);
  r.check(!!c && c.ok && EXPECT47(c.text) && content === 2, `${vp.name}: it copies the section, and the note is not changed by it`, JSON.stringify(c && { ok: c.ok, text: c.text, heads: content }));
  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

await r.block('47f-multi-section-drag-stays-in-its-own-note-1440', async () => {
  /* v04.84 — _edBlockDragStart() resolved the editor as closest('#ed')||#ed,
     so a grip dragged in a Multi window while Pane 3 was editing ANOTHER
     note moved the section into that other note. Headings are read at any
     level: a drag's sideways position also sets the level (by design). */
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: db47() });
  const { page } = s;
  await page.evaluate(() => { selArt('a2'); startEdit(); }); await page.waitForTimeout(400);
  const p3Before = await page.evaluate(() => document.getElementById('ed').innerHTML);
  await page.evaluate(() => popOutNote('a1')); await page.waitForTimeout(500);
  const g = await page.locator('#fw-ed-a1 h2 .ed-col-grip').nth(1).boundingBox();
  const t = await page.locator('#fw-ed-a1 h2').nth(0).boundingBox();
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2, t.y + 20, { steps: 6 });
  await page.mouse.move(g.x + g.width / 2, t.y + 2, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const out = await page.evaluate(() => ({ fw: [...document.querySelectorAll('#fw-ed-a1 h1, #fw-ed-a1 h2, #fw-ed-a1 h3, #fw-ed-a1 h4')].map((h) => h.textContent.replace(/[⠿▼▶]/g, '').trim()),
    p3: document.getElementById('ed').innerHTML }));
  r.check(JSON.stringify(out.fw) === JSON.stringify(['Other', 'Important INFO:']) && out.p3 === p3Before,
    '1440: dragging a section\'s grip in a Multi window moves it within that window\'s note, and Pane 3\'s note (being edited) is untouched', JSON.stringify(out.fw));
  r.check(s.errors.length === 0, '1440: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

/* ── 48. v04.85 — a short name for a tab ─────────────────────────────────
   The owner: a short name "only … for the tab", which "won't change the main
   title", and, asked, "Only names I type". Real input: a real right-click
   (1440), a real CDP press-and-hold (820, 390), real clicks/taps on the menu,
   real typing in the dialog. Tabs are seeded (a1 owns a tab group holding
   a2); the naming itself is never called directly. */
async function seedTabs48(page) {
  await page.evaluate(() => { const m = _tabsMap(); m.a1 = ['a2']; ST.tabOwner = 'a1'; selArt('a1'); persist(); render(); });
  await page.waitForTimeout(400);
}
async function hold48(page, loc) {
  const b = await loc.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const p = { x: b.x + Math.min(30, b.width / 2), y: b.y + b.height / 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
  await page.waitForTimeout(800);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(300);
}
const state48 = (page) => page.evaluate(() => ({ name: (DB.theme.tabNames || {}).a2, title: DB.articles.find((a) => a.id === 'a2').title,
  upd: DB.articles.find((a) => a.id === 'a2').updatedAt, cur: ST.article,
  menuOnTop: (() => { const it = [...document.querySelectorAll('#ctx .ci')].find((e) => /short name/.test(e.textContent)); if (!it || getComputedStyle(document.getElementById('ctx')).display === 'none') return false;
    const r = it.getBoundingClientRect(); return document.getElementById('ctx').contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) && r.right <= innerWidth && r.bottom <= innerHeight; })() }));
async function nameIt48(page, tap) {
  const it = page.locator('#ctx .ci', { hasText: 'short name' }).first();
  if (tap) await it.tap(); else await it.click();
  await page.waitForTimeout(250);
  await page.fill('#tab-ren-inp', 'Estimate');
  const save = page.locator('.ma .btn.bp', { hasText: 'Save' }).last();
  if (tap) await save.tap(); else await save.click();
  await page.waitForTimeout(300);
}
await r.block('48a-tab-short-name-right-click-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await seedTabs48(page);
  const before = await state48(page);
  await page.click('#tab-bar .tab-it[data-tid="a2"]', { button: 'right' });
  await page.waitForTimeout(200);
  const st = await state48(page);
  r.check(st.menuOnTop, '1440: right-clicking a tab opens its menu with "Give this tab a short name", on top and on screen', JSON.stringify(st));
  await nameIt48(page, false);
  const chip = await page.evaluate(() => { const c = document.querySelector('#tab-bar .tab-it[data-tid="a2"]'); return { lbl: c.querySelector('.tab-lbl').textContent, tip: c.title }; });
  const after = await state48(page);
  r.check(chip.lbl === 'Estimate' && chip.tip.startsWith(before.title), '1440: the tab now reads "Estimate", and pointing at it still shows the full title', JSON.stringify(chip));
  r.check(after.name === 'Estimate' && after.title === before.title && after.upd === before.upd,
    '1440: the note\'s own title and its last-edited time are untouched (the name lives in DB.theme.tabNames)', JSON.stringify({ before, after }));
  /* The same name shows on a Multi window's tabs. */
  await page.evaluate(() => popOutNote('a1')); await page.waitForTimeout(400);
  const fw = await page.evaluate(() => document.querySelector('#fw-a1 .fw-tabs .tab-it[data-tid="a2"] .tab-lbl')?.textContent);
  r.check(fw === 'Estimate', '1440: a Multi window\'s tab bar shows the same short name', fw);
  /* And "Show the full title again" (right-click on the Multi tab this time). */
  await page.click('#fw-a1 .fw-tabs .tab-it[data-tid="a2"]', { button: 'right' });
  await page.locator('#ctx .ci', { hasText: 'full title again' }).click();
  await page.waitForTimeout(300);
  const back = await page.evaluate(() => [document.querySelector('#tab-bar .tab-it[data-tid="a2"] .tab-lbl').textContent, (DB.theme.tabNames || {}).a2]);
  r.check(back[0] === before.title.slice(0, 22) + (before.title.length > 22 ? '…' : '') && back[1] === '', '1440: "Show the full title again" puts the title back (stored as "", so a sync cannot bring the old name back)', JSON.stringify(back));
  r.check(s.errors.length === 0, '1440: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});
await r.block('48b-tab-short-name-press-and-hold-820', async () => {
  const s = await openApp({ viewport: { width: 820, height: 1180 }, db: seedDB(), hasTouch: true });
  const { page } = s;
  await seedTabs48(page);
  await page.evaluate(() => showPane('p3')); await page.waitForTimeout(300);
  await hold48(page, page.locator('#tab-bar .tab-it[data-tid="a2"]'));
  const st = await state48(page);
  r.check(st.menuOnTop && st.cur === 'a1', '820: a real press-and-hold on a tab opens its menu (and does not switch to that tab)', JSON.stringify(st));
  if (st.menuOnTop) await nameIt48(page, true);
  const lbl = await page.evaluate(() => document.querySelector('#tab-bar .tab-it[data-tid="a2"] .tab-lbl')?.textContent);
  r.check(lbl === 'Estimate', '820: after tapping Save the tab reads "Estimate"', lbl);
  r.check(s.errors.length === 0, '820: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});
await r.block('48c-tab-short-name-phone-open-tabs-390', async () => {
  const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB(), hasTouch: true });
  const { page } = s;
  await seedTabs48(page);
  await page.evaluate(() => showPane('p3')); await page.waitForTimeout(300);
  /* The phone has no tab bar; its open tabs are rows in the 🏷 palette. */
  const btn = page.locator('#p3h button[onclick*="_p3NtiPalette"]:visible').first();
  await btn.tap(); await page.waitForTimeout(300);
  const row = page.locator('.eb-tab-row[data-tid="a2"]:visible').first();
  const has = await row.count();
  r.check(has === 1, '390: the 🏷 palette lists the open tab', has);
  if (has) await hold48(page, row);
  const st = await state48(page);
  r.check(st.menuOnTop && st.cur === 'a1', '390: a real press-and-hold on that row opens the tab menu, on top, without switching note', JSON.stringify(st));
  if (st.menuOnTop) await nameIt48(page, true);
  await btn.tap(); await page.waitForTimeout(300);
  const lbl = await page.evaluate(() => document.querySelector('.eb-tab-row[data-tid="a2"]')?.textContent);
  const after = await state48(page);
  r.check(/Estimate/.test(lbl || '') && after.name === 'Estimate', '390: the row now reads "Estimate"', lbl);
  r.check(s.errors.length === 0, '390: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

/* ── 49. v04.86 — drag a tab out to sit beside its note ──────────────────
   The owner: "a note from tab can be draggable out of the tab to keep on the
   side of the original note (Multi note pop-up option to work)". Real input:
   a real mouse drag (Chromium runs native drag-and-drop from page.mouse), a
   real CDP press-and-hold and real taps. Tabs are seeded as in section 48. */
const wins49 = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.float-win')].map((w) => {
  const r = w.getBoundingClientRect(); return [w.id.slice(3), { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }]; })));
async function dragOut49(page, from, to) {
  const b = await page.locator(from).first().boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 10, b.y + b.height / 2 + 10, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(500);
}
await r.block('49a-drag-tab-out-from-main-bar-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await seedTabs48(page);
  await page.evaluate(() => { startEdit(); }); await page.waitForTimeout(400);
  const before = await page.evaluate(() => DB.articles.find((a) => a.id === 'a1').content);
  /* Let go over the RIGHT half of the note being edited. */
  await dragOut49(page, '#tab-bar .tab-it[data-tid="a2"]', { x: 1150, y: 520 });
  const w = await wins49(page);
  const ok = w.a1 && w.a2 && w.a2.x >= 720 - 8 && w.a1.x <= 16 && w.a1.x + w.a1.w <= w.a2.x && w.a2.x + w.a2.w <= 1440 && w.a1.h > 800;
  r.check(!!ok, '1440: dragging a tab out and letting go on the right opens it as a Multi window on the right half, its note on the left half, not overlapping', JSON.stringify(w));
  const after = await page.evaluate(() => { _flushAllEditors && _flushAllEditors(); return DB.articles.find((a) => a.id === 'a1').content; });
  r.check(after === before && !/\ba2\b/.test(after.replace(before, '')), '1440: letting go over the note being edited pasted nothing into it', JSON.stringify(after.slice(0, 120)));
  const single = await page.evaluate(() => !!ST.noteModal);
  r.check(!single, '1440: no Single pop-up is left open behind the two windows', single);
  r.check(s.errors.length === 0, '1440: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});
await r.block('49b-drag-tab-out-of-a-multi-window-1440', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
  const { page } = s;
  await seedTabs48(page);
  await page.evaluate(() => popOutNote('a1')); await page.waitForTimeout(500);
  /* Let go on the LEFT half this time, over the window's own text (its
     Sidepane, further left, is a real drop target: it pins). */
  await dragOut49(page, '#fw-a1 .fw-tabs .tab-it[data-tid="a2"]', { x: 620, y: 600 });
  const w = await wins49(page);
  const ok = w.a1 && w.a2 && w.a2.x <= 16 && w.a1.x >= 720 - 8 && w.a2.x + w.a2.w <= w.a1.x;
  r.check(!!ok, '1440: a tab dragged out of a Multi window and let go on the left opens on the left half, the window\'s own note moving to the right half', JSON.stringify(w));
  /* And letting go on its own bar does nothing. */
  await page.evaluate(() => { document.querySelectorAll('.float-win').forEach((x) => x.remove()); }); 
  await page.evaluate(() => popOutNote('a1')); await page.waitForTimeout(400);
  const b = await page.locator('#fw-a1 .fw-tabs').boundingBox();
  await dragOut49(page, '#fw-a1 .fw-tabs .tab-it[data-tid="a2"]', { x: b.x + b.width - 60, y: b.y + b.height / 2 });
  const w2 = await wins49(page);
  r.check(Object.keys(w2).length === 1, '1440: letting go on the tab bar itself opens nothing', JSON.stringify(Object.keys(w2)));
  /* A real drop target still wins: the window's Sidepane pins, and nothing opens. */
  const pp = await page.locator('#fw-a1 #pin-panel, #fw-a1 .pin-left').first().boundingBox();
  if (pp) await dragOut49(page, '#fw-a1 .fw-tabs .tab-it[data-tid="a2"]', { x: pp.x + pp.width / 2, y: pp.y + pp.height / 2 });
  const w3 = await wins49(page), pinned = await page.evaluate(() => (DB.theme.pinTabIds || []).includes('a2'));
  r.check(!!pp && pinned && Object.keys(w3).length === 1, '1440: a tab let go on the Sidepane is pinned there, and no window opens', JSON.stringify({ pp: !!pp, pinned, wins: Object.keys(w3) }));
  r.check(s.errors.length === 0, '1440: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});
await r.block('49c-open-beside-from-tab-menu-820', async () => {
  const s = await openApp({ viewport: { width: 820, height: 1180 }, db: seedDB(), hasTouch: true });
  const { page } = s;
  await seedTabs48(page);
  await page.evaluate(() => showPane('p3')); await page.waitForTimeout(300);
  await hold48(page, page.locator('#tab-bar .tab-it[data-tid="a2"]'));
  const item = page.locator('#ctx .ci', { hasText: 'Open beside' });
  const n = await item.count();
  r.check(n === 1, '820: holding a tab offers 🗗 Open beside this note', n);
  if (n) { await item.tap(); await page.waitForTimeout(500); }
  const w = await wins49(page);
  const ok = w.a1 && w.a2 && w.a1.x >= 0 && w.a2.x >= 0 && w.a1.x + w.a1.w <= 820 && w.a2.x + w.a2.w <= 820 && (w.a1.x + w.a1.w <= w.a2.x || w.a2.x + w.a2.w <= w.a1.x);
  r.check(!!ok, '820: tapping it opens both notes as Multi windows side by side, inside the screen', JSON.stringify(w));
  r.check(s.errors.length === 0, '820: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});
await r.block('49d-open-beside-phone-390', async () => {
  const s = await openApp({ viewport: { width: 390, height: 844 }, db: seedDB(), hasTouch: true });
  const { page } = s;
  await seedTabs48(page);
  await page.evaluate(() => showPane('p3')); await page.waitForTimeout(300);
  await page.locator('#p3h button[onclick*="_p3NtiPalette"]:visible').first().tap(); await page.waitForTimeout(300);
  await hold48(page, page.locator('.eb-tab-row[data-tid="a2"]:visible').first());
  const item = page.locator('#ctx .ci', { hasText: 'Open beside' });
  const n = await item.count();
  r.check(n === 1, '390: holding an open-tab row offers 🗗 Open beside this note', n);
  if (n) { await item.tap(); await page.waitForTimeout(500); }
  const st = await page.evaluate(() => ({ wins: [...document.querySelectorAll('.float-win')].map((w) => w.id), sheets: document.body.classList.contains('fw-sheets'),
    top: (() => { const ws = [...document.querySelectorAll('.float-win')]; ws.sort((a, b) => (+b.style.zIndex) - (+a.style.zIndex)); return ws[0] && ws[0].id; })() }));
  r.check(st.wins.includes('fw-a1') && st.wins.includes('fw-a2') && st.sheets && st.top === 'fw-a2',
    '390: both notes open as sheets, the tab\'s note on top, with the switcher bar to reach the other', JSON.stringify(st));
  r.check(s.errors.length === 0, '390: no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

/* ── 50. v04.87 — MyWall, elegant ────────────────────────────────────────
   The owner: "Can you give the wall an elegant look, it looks so dumb."
   Reached by a real tap on the sidebar's MyWall button; categories and
   types opened by real clicks. Seeded: notes across every Note Type, and
   the owner's own styling on three categories (colour, Bold, Large). */
async function seedWall50(page) {
  await page.evaluate(() => {
    const cats = noteKindCats(), kinds = noteKinds(), now = Date.now();
    cats[1].color = '#16a34a'; cats[1].fontSize = 'lg'; cats[1].bold = true;
    cats[2].color = '#ea580c'; cats[2].fontSize = 'lg';
    kinds.forEach((k, i) => { for (let j = 0; j < 1 + (i * 7) % 9; j++) DB.articles.push({ id: 'w' + i + '_' + j, title: 'Wall note ' + k.name + ' ' + j, content: '<p>x</p>', folderIds: ['f1'], tags: [], kind: k.id,
      createdAt: new Date(now - (i * 9 + j) * 36e5).toISOString(), updatedAt: new Date(now - (i * 9 + j) * 36e5).toISOString() }); });
    ST.mwCatOpen = {}; cats.forEach((c) => { ST.mwCatOpen[c.id] = false; });
    persist(); render();
  });
}
for (const vp of MERGE_SIZES) {
await r.block(`50a-mywall-cards-${vp.name}`, async () => {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, db: seedDB() });
  const { page } = s;
  await seedWall50(page);
  if (vp.width < 1200) await page.evaluate(() => showPane('sb'));
  await page.locator('#sb-toolbar .sb-tb-btn', { hasText: 'MyWall' }).click();
  await page.waitForTimeout(500);
  const look = await page.evaluate(() => {
    const p2 = document.getElementById('p2c') || document.getElementById('p2');
    const cards = [...document.querySelectorAll('.mw-wall .mw-card')];
    const lum = (c) => { const m = c.match(/\d+(\.\d+)?/g).map(Number); const f = (v) => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(m[0]) + .7152 * f(m[1]) + .0722 * f(m[2]); };
    const cr = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
    return { n: cards.length, eachOneHeader: cards.every((c) => c.querySelectorAll(':scope > .wall-cat-hd').length === 1),
      inside: cards.every((c) => { const r = c.getBoundingClientRect(), q = p2.getBoundingClientRect(); return r.left >= q.left - 0.5 && r.right <= q.right + 0.5; }),
      minH: Math.min(...cards.map((c) => c.querySelector('.wall-cat-hd').getBoundingClientRect().height)),
      upper: cards.some((c) => getComputedStyle(c.querySelector('.mw-name')).textTransform === 'uppercase'),
      names: cards.map((c) => { const n = c.querySelector('.mw-name'), cs = getComputedStyle(n), bg = getComputedStyle(c).backgroundColor;
        return { t: n.textContent, color: cs.color, size: cs.fontSize, weight: cs.fontWeight, cr: +cr(cs.color, bg).toFixed(2), stripe: getComputedStyle(c, '::before').backgroundColor }; }),
      pillCr: (() => { const p = document.querySelector('.mw-wall .mw-pill'); const cs = getComputedStyle(p); return +cr(cs.color, cs.backgroundColor).toFixed(2); })() };
  });
  r.check(look.n === 4 && look.eachOneHeader && look.inside, `${vp.name}: MyWall shows each category as one card, inside the note list's width`, JSON.stringify({ n: look.n, inside: look.inside }));
  r.check(look.minH >= (vp.width < 1200 ? 50 : 46) && !look.upper, `${vp.name}: every card header is a comfortable target and its name is written as typed, not in capitals`, JSON.stringify({ minH: look.minH, upper: look.upper }));
  const g = look.names[1], o = look.names[2], d = look.names[0];
  r.check(g.color === 'rgb(22, 163, 74)' && g.stripe === 'rgb(22, 163, 74)' && g.size === '17px' && +g.weight >= 800 && o.color === 'rgb(234, 88, 12)' && o.size === '17px' && d.size === '14.5px',
    `${vp.name}: the owner's own colour, Bold and Large still show, on the name and the card's stripe`, JSON.stringify(look.names));
  r.check(d.cr >= 4.5 && look.pillCr >= 4.5, `${vp.name}: an unstyled name and the count pills read at 4.5:1 or better`, JSON.stringify({ name: d.cr, pill: look.pillCr }));
  /* Open a category, then a type, by real clicks. */
  await page.locator('.mw-wall .wall-cat-hd').nth(1).click(); await page.waitForTimeout(250);
  await page.locator('.mw-wall .wall-grp-hd').first().click(); await page.waitForTimeout(250);
  const open = await page.evaluate(() => { const c = document.querySelectorAll('.mw-wall .mw-card')[1];
    return { exp: c.querySelector('.wall-cat-hd').getAttribute('aria-expanded'), kinds: c.querySelectorAll('.wall-grp-hd').length, notes: c.querySelectorAll('.mw-notes .ar, .mw-notes [data-aid], .mw-notes > *').length,
      kindH: Math.min(...[...c.querySelectorAll('.wall-grp-hd')].map((k) => k.getBoundingClientRect().height)) }; });
  r.check(open.exp === 'true' && open.kinds >= 1 && open.notes >= 1 && open.kindH >= (vp.width < 1200 ? 44 : 36),
    `${vp.name}: a real click opens a category inside its card, and a click on a type lists its notes there`, JSON.stringify(open));
  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

/* 53 — v04.92, S2a: pictures stored by reference, the device side.
   A note may hold <img class="ed-img" data-pic="<sha>" data-mime=".." alt="">
   with no src; the bytes live in IndexedDB `siyagah-pics-v1`. Nothing in the
   app creates one yet, so every check seeds through window._picPut.
   53a stored content keeps the reference (no src, no blob:) through autosave
       and pagehide, in Pane 3 and in a float window;
   53b the picture is painted in the read view, the editor and a float window
       at 390/820/1440;
   53c a reference the store lacks shows the placeholder (words, readable,
       inside the pane) and a.content is byte-identical afterwards;
   53d (I4) Save File -> a fresh offline context with an empty IndexedDB shows
       the picture, and an edit there saves a reference again;
   53e exportJSON -> import into a fresh profile shows the picture;
   53f copy/paste of a picture between two notes survives a reload;
   53g a history snapshot keeps the reference and restoring it shows it;
   53h a notebook with no reference exports exactly as v04.91 did. */
const S53_VPS = [{ name: '390', width: 390, height: 844 }, { name: '820', width: 820, height: 1180 }, { name: '1440', width: 1440, height: 900 }];
async function s53open(vp, { db } = {}) {
  const s = await openApp({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.width < 1200, ...(db ? { db } : {}) });
  s.seed = await s.page.evaluate(async () => {
    const mk = (type, color) => new Promise((res) => { const c = document.createElement('canvas'); c.width = 120; c.height = 80;
      const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, 120, 80); g.fillStyle = '#fff'; g.fillRect(10, 10, 40, 20); c.toBlob(res, type, 0.9); });
    const js = await _picPut(await mk('image/jpeg', '#c33'), 'image/jpeg');
    const ps = await _picPut(await mk('image/png', '#36c'), 'image/png');
    const ref = (s, m) => `<img class="ed-img" data-pic="${s}" data-mime="${m}" alt="">`;
    const now = new Date().toISOString();
    const gone = 'f'.repeat(64);
    DB.articles.push({ id: 'p1', title: 'Pic note', content: `<p>Before pic</p>${ref(js, 'image/jpeg')}<p>Middle</p>${ref(ps, 'image/png')}<p>After pic</p>`, folderIds: ['f1'], tags: [], createdAt: now, updatedAt: now, kind: 'general' });
    DB.articles.push({ id: 'p2', title: 'Missing pic note', content: `<p>Words stay</p>${ref(gone, 'image/png')}<p>Tail</p>`, folderIds: ['f1'], tags: [], createdAt: now, updatedAt: now, kind: 'general' });
    DB.articles.push({ id: 'p3', title: 'Empty target', content: '<p>Target</p>', folderIds: ['f1'], tags: [], createdAt: now, updatedAt: now, kind: 'general' });
    persist();
    return { js, ps, gone };
  });
  return s;
}
const s53painted = (page, sel, n) => page.waitForFunction(({ sel, n }) => { const im = [...document.querySelectorAll(sel + ' img[data-pic]')];
  return im.length >= n && im.every((i) => i.complete && i.naturalWidth > 0); }, { sel, n }, { timeout: 8000 }).then(() => true, () => false);
const s53geo = (page, sel) => page.evaluate((sel) => {
  const root = document.querySelector(sel); if (!root) return null; const rb = root.getBoundingClientRect();
  return { imgs: [...root.querySelectorAll('img[data-pic]')].map((i) => { const b = i.getBoundingClientRect();
      return { nw: i.naturalWidth, w: b.width, inside: b.left >= rb.left - 1 && b.right <= rb.right + 1 && b.width > 0 && b.right <= innerWidth + 1, src: (i.getAttribute('src') || '').slice(0, 12), cls: i.className }; }),
    overflow: root.scrollWidth > root.clientWidth + 1 };
}, sel);
const s53noLive = (c) => /data-pic="[0-9a-f]{64}"/.test(c) && !/<img[^>]*\ssrc=/.test(c) && !c.includes('blob:');

await r.block('53a-stored-content-keeps-the-reference', async () => {
  for (const mode of ['single', 'float']) {
    const s = await s53open(S53_VPS[2]);
    const { page } = s;
    const sel = mode === 'single' ? '#ed' : '#fw-ed-p1';
    await page.evaluate((m) => { selArt('p1'); if (m === 'single') startEdit(); else popOutNote('p1'); }, mode);
    await page.waitForTimeout(500);
    r.check(await s53painted(page, sel, 2), `${mode}: both pictures are painted in the editor`);
    await page.evaluate((sel) => { const p = document.querySelector(sel + ' p'); p.textContent = 'Edited words'; p.dispatchEvent(new Event('input', { bubbles: true })); }, sel);
    await page.waitForTimeout(3500);   /* autosave */
    let c = await page.evaluate(() => DB.articles.find((a) => a.id === 'p1').content);
    r.check(c.includes('Edited words') && s53noLive(c), `${mode}: after autosave a.content holds data-pic, no src, no blob:`, c.slice(0, 200));
    await page.evaluate((sel) => { const p = document.querySelector(sel + ' p'); p.textContent = 'Edited again'; p.dispatchEvent(new Event('input', { bubbles: true })); window.dispatchEvent(new Event('pagehide')); }, sel);
    await page.waitForTimeout(300);
    c = await page.evaluate(() => DB.articles.find((a) => a.id === 'p1').content);
    r.check(c.includes('Edited again') && s53noLive(c), `${mode}: after pagehide a.content holds data-pic, no src, no blob:`, c.slice(0, 200));
    const ls = await page.evaluate(() => { try { return JSON.stringify(JSON.parse(localStorage.getItem('my-notebook-v1') || '{}')).includes('blob:'); } catch { return false; } });
    r.check(!ls, `${mode}: no object URL reached the saved notebook`);
    r.check(s.errors.length === 0, `${mode}: no page errors`, s.errors.slice(0, 2).join(' · '));
    await s.close();
  }
});

for (const vp of S53_VPS) {
await r.block(`53b-picture-painted-${vp.name}`, async () => {
  const s = await s53open(vp);
  const { page } = s;
  for (const [label, sel, open] of [
    ['read view', '.av-body', () => { selArt('p1'); }],
    ['Pane 3 editor', '#ed', () => { selArt('p1'); startEdit(); }],
    ['float window', '#fw-ed-p1', () => { selArt('p1'); popOutNote('p1'); }],
  ]) {
    await page.evaluate(open);
    await page.waitForTimeout(600);
    const ok = await s53painted(page, sel, 2);
    const g = await s53geo(page, sel);
    r.check(ok && g && g.imgs.length === 2 && g.imgs.every((i) => i.nw > 0 && i.inside && i.src.startsWith('blob:')), `${vp.name} ${label}: both pictures painted, inside the pane, from an object URL`, JSON.stringify(g));
    r.check(g && !g.overflow, `${vp.name} ${label}: no horizontal overflow`);
  }
  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
await r.block(`53c-placeholder-${vp.name}`, async () => {
  const s = await s53open(vp);
  const { page } = s;
  const before = await page.evaluate(() => DB.articles.find((a) => a.id === 'p2').content);
  for (const [label, sel, open] of [
    ['read view', '.av-body', () => { selArt('p2'); }],
    ['Pane 3 editor', '#ed', () => { selArt('p2'); startEdit(); }],
    ['float window', '#fw-ed-p2', () => { popOutNote('p2'); }],
  ]) {
    await page.evaluate(open);
    await page.waitForTimeout(800);
    const g = await s53geo(page, sel);
    const ph = await page.evaluate((sel) => { const i = document.querySelector(sel + ' img[data-pic]'); if (!i) return null;
      const svg = decodeURIComponent((i.getAttribute('src') || '').split(',').slice(1).join(','));
      const f = (re) => (re.exec(svg) || [])[1]; return { cls: i.classList.contains('ed-img-missing'), words: /Picture not on this device yet/.test(svg), fill: f(/<rect[^>]*fill='(#[0-9A-Fa-f]{6})'/), ink: f(/<text[^>]*fill='(#[0-9A-Fa-f]{6})'/),
        text: (i.closest(sel) || document).textContent }; }, sel);
    const hex = (h) => ({ r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16) });
    r.check(g && g.imgs.length === 1 && g.imgs[0].nw > 0 && g.imgs[0].inside && !g.overflow, `${vp.name} ${label}: the placeholder is painted and fits the pane`, JSON.stringify(g));
    r.check(ph && ph.cls && ph.words, `${vp.name} ${label}: the placeholder says "Picture not on this device yet"`);
    r.check(ph && ratio(hex(ph.ink), hex(ph.fill)) >= 4.5, `${vp.name} ${label}: the placeholder words clear 4.5:1`, ph && `${ph.ink} on ${ph.fill}`);
    r.check(ph && /Words stay/.test(ph.text) && /Tail/.test(ph.text), `${vp.name} ${label}: the note's other text is intact`);
    await page.evaluate(() => { try { cancelEdit(); } catch {} });
    await page.evaluate(() => { document.querySelectorAll('[id^="fw-"] .fw-close,[id^="fw-"] [title="Close"]').forEach((b) => b.click()); });
  }
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => DB.articles.find((a) => a.id === 'p2').content);
  r.check(after === before, `${vp.name}: a.content is byte-identical after viewing and editing-open`, after.slice(0, 160));
  r.check(s.errors.length === 0, `${vp.name}: no page errors`, s.errors.slice(0, 2).join(' · '));
  await s.close();
});
}

await r.block('53d-save-file-opens-offline-with-the-picture', async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const { playwright } = await import('./harness.mjs');
  const s = await s53open(S53_VPS[2]);
  const { page } = s;
  const dl = page.waitForEvent('download');
  /* v05.81 (J138): Save File opens the save picker where showSaveFilePicker exists (Chromium at 1440), like ⬇ Export; this block measures the download path, so the picker is hidden */
  await page.evaluate(() => { try { delete window.showSaveFilePicker; } catch (e) {} window.showSaveFilePicker = undefined; exportFile(); });
  const d = await dl;
  const dir = await mkdtemp(join(tmpdir(), 'siyagah-53d-'));
  const file = join(dir, 'copy.html');
  await d.saveAs(file);
  const text = await readFile(file, 'utf8');
  const nd = JSON.parse(text.match(/<script id="nd"[^>]*>([\s\S]*?)<\/script>/)[1]);
  const exported = nd.articles.find((a) => a.id === 'p1').content;
  /* v05.81 (J138), changed on purpose: the copy no longer inlines the pictures into the notes (that string was the one that gave up at 600 MB). The notes keep their
     data-pic REFERENCES and each picture sits once after the page as <script type="application/x-siyagah-pic" id="pk-<sha>">. Opening it (below) still paints both. */
  const refs = [...new Set((exported.match(/data-pic="[0-9a-f]{64}"/g) || []).map((x) => x.slice(10, 74)))];
  const blocks = [...text.matchAll(/<script type="application\/x-siyagah-pic" id="pk-([0-9a-f]{64})" data-mime="[^"]*">[A-Za-z0-9+\/=]+<\/script>/g)].map((m) => m[1]);
  r.check(refs.length >= 1 && !/<img[^>]*\ssrc=/.test(exported) && refs.every((sh) => blocks.filter((b) => b === sh).length === 1), 'the Save File copy keeps the notes with picture references and carries each picture once as a block', exported.slice(0, 160) + ' | blocks ' + blocks.length);
  const pw = await playwright();
  const browser = await pw.chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, offline: true });
  const p2 = await ctx.newPage();
  const errs = [];
  p2.on('pageerror', (e) => errs.push(String(e)));
  await p2.goto('file://' + file);
  await p2.waitForFunction(() => window.__appBooted === true && !!document.getElementById('tree'), null, { timeout: 15000 });
  await p2.evaluate(() => { selArt('p1'); startEdit(); });
  r.check(await s53painted(p2, '#ed', 2), 'opened from disk, offline, with an empty IndexedDB: both pictures are painted');
  await p2.waitForTimeout(800);
  await p2.evaluate(() => { const p = document.querySelector('#ed p'); p.textContent = 'Edited in the copy'; p.dispatchEvent(new Event('input', { bubbles: true })); window.dispatchEvent(new Event('pagehide')); });
  await p2.waitForTimeout(800);
  const c = await p2.evaluate(() => DB.articles.find((a) => a.id === 'p1').content);
  r.check(c.includes('Edited in the copy') && s53noLive(c), 'after one edit and save in the copy the content is a reference again', c.slice(0, 200));
  await p2.reload();
  await p2.waitForFunction(() => window.__appBooted === true && !!document.getElementById('tree'), null, { timeout: 15000 });
  await p2.evaluate(() => { selArt('p1'); });
  r.check(await s53painted(p2, '.av-body', 2), 'after a reload the pictures still show (they came from the store)');
  r.check(errs.length === 0, 'no page errors in the copy', errs.slice(0, 2).join(' · '));
  await browser.close();
  await s.close();
});

await r.block('53e-export-json-imports-with-the-picture', async () => {
  const { playwright } = await import('./harness.mjs');
  const s = await s53open(S53_VPS[2]);
  const { page } = s;
  const dl = page.waitForEvent('download');
  /* v05.80 (J135): where showSaveFilePicker exists (Chromium at 1440) the export opens the save picker instead of
     downloading. This block measures the download path (phone, tablet, Safari, Firefox), so the picker is hidden here;
     the picker path is block 139's. */
  await page.evaluate(() => { try { delete window.showSaveFilePicker; } catch (e) {} window.showSaveFilePicker = undefined; exportJSON(); });
  const json = JSON.parse(await readFile(await (await dl).path(), 'utf8'));
  const c = json.articles.find((a) => a.id === 'p1').content;
  r.check((c.match(/<img[^>]*\ssrc="data:image\/(jpeg|png);base64,/g) || []).length === 2, 'the JSON backup carries both pictures', c.slice(0, 160));
  const live = await page.evaluate(() => DB.articles.find((a) => a.id === 'p1').content);
  r.check(s53noLive(live), 'exporting did not touch the live notebook');
  const miss = json.articles.find((a) => a.id === 'p2').content;
  r.check(/data-pic="f{64}"/.test(miss) && !/<img[^>]*\ssrc=/.test(miss), 'a picture the store lacks keeps its bare reference and the export still completed');
  const s2 = await openApp({ viewport: { width: 1440, height: 900 }, db: json });
  await s2.page.evaluate(() => { selArt('p1'); startEdit(); });
  r.check(await s53painted(s2.page, '#ed', 2), 'imported into a fresh profile: both pictures are painted');
  await s2.page.waitForTimeout(800);
  await s2.page.evaluate(() => { const p = document.querySelector('#ed p'); p.textContent = 'Imported edit'; p.dispatchEvent(new Event('input', { bubbles: true })); window.dispatchEvent(new Event('pagehide')); });
  await s2.page.waitForTimeout(600);
  const c2 = await s2.page.evaluate(() => DB.articles.find((a) => a.id === 'p1').content);
  r.check(s53noLive(c2), 'and after a save there the content is a reference again', c2.slice(0, 160));
  await s2.close(); await s.close();
});

await r.block('53f-copy-paste-between-notes', async () => {
  const s = await s53open(S53_VPS[2]);
  const { page } = s;
  await page.evaluate(() => { selArt('p1'); startEdit(); });
  await s53painted(page, '#ed', 2);
  await page.evaluate(() => { const ed = document.getElementById('ed'); ed.focus(); const im = ed.querySelector('img[data-pic]');
    const rg = document.createRange(); rg.setStartBefore(ed.querySelector('p')); rg.setEndAfter(im);
    const sl = getSelection(); sl.removeAllRanges(); sl.addRange(rg); });
  /* a real copy: the clipboard goes through Chrome's own serialiser */
  await page.evaluate(() => {
    window.__clip = null;
    document.addEventListener('copy', (e) => { /* observe only */ window.__clip = 1; }, { once: true });
    document.execCommand('copy');
  });
  const clipHtml = await page.evaluate(async () => { try { const items = await navigator.clipboard.read(); const t = await items[0].getType('text/html'); return await t.text(); } catch (e) { return 'ERR ' + e; } });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await page.evaluate(() => { selArt('p3'); startEdit(); });
  await page.waitForTimeout(300);
  await page.evaluate(() => { const ed = document.getElementById('ed'); ed.focus(); const rg = document.createRange(); rg.selectNodeContents(ed); rg.collapse(false); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(rg); });
  await page.keyboard.press('Control+V');
  await page.waitForTimeout(500);
  const info = await page.evaluate(() => { const im = document.querySelector('#ed img'); return im ? { pic: im.getAttribute('data-pic'), src: (im.getAttribute('src') || '').slice(0, 5) } : null; });
  r.check(!!info, 'a picture arrived in the second note after Ctrl+V (clipboard: ' + String(clipHtml).slice(0, 120).replace(/\s+/g, ' ') + ')');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await page.waitForTimeout(500);
  const c = await page.evaluate(() => DB.articles.find((a) => a.id === 'p3').content);
  r.check(/data-pic="[0-9a-f]{64}"/.test(c) && s53noLive(c), 'the pasted picture is saved as a reference (data-pic, no src, no blob:)', c.slice(0, 220));
  await page.reload();
  await page.waitForFunction(() => window.__appBooted === true && !!document.getElementById('tree'));
  for (const id of ['p1', 'p3']) {
    await page.evaluate((id) => { selArt(id); }, id);
    r.check(await s53painted(page, '.av-body', 1), `after a reload the picture shows in note ${id}`);
  }
  r.check(s.errors.length === 0, 'no page errors', s.errors.slice(0, 2).join(' · '));
  await s.close();
});

await r.block('53g-history-keeps-the-reference', async () => {
  const s = await s53open(S53_VPS[2]);
  const { page } = s;
  page.on('dialog', (d) => d.accept());
  const h = await page.evaluate(() => { const a = DB.articles.find((x) => x.id === 'p1'); _captureNoteHistory(a, 'save', true);
    const snap = a.noteHistory[a.noteHistory.length - 1]; const id = snap.id;
    a.content = '<p>Replaced</p>'; persist(); return { id, content: snap.content }; });
  r.check(/data-pic="[0-9a-f]{64}"/.test(h.content) && h.content.indexOf('data-history-image-omitted') === -1, 'the history snapshot keeps both references', h.content.slice(0, 200));
  await page.evaluate((id) => { selArt('p1'); restoreNoteHistory('p1', id); }, h.id);
  await page.waitForTimeout(600);
  r.check(await s53painted(page, '.av-body', 2), 'restoring the version shows both pictures');
  s.errors.length && r.check(false, 'page errors', s.errors.join(' · '));
  await s.close();
});

await r.block('53h-fast-path-export-is-unchanged', async () => {
  const s = await openApp({ viewport: { width: 1440, height: 900 } });
  const { page } = s;
  const same = await page.evaluate(async () => {
    const old = getExportHTML();
    const now = await _picExportHTML();
    const j = await _picInlinedJSON();
    /* v05.86 · J150 stamps the copy's save time: each export carries its own
       <meta name="siyagah-saved-at">, so compare with that content fixed. */
    const re = /<meta\b[^>]*\bname="siyagah-saved-at"[^>]*>/g;
    const metas = (h) => [...h.matchAll(re)].map(m => (m[0].match(/\bcontent="([^"]*)"/) || [])[1]);
    const fix = (h) => h.replace(re, (m) => m.replace(/\bcontent="[^"]*"/, 'content="FIXED"'));
    const iso = (v) => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(v || '') && !isNaN(Date.parse(v));
    const mo = metas(old), mn = metas(now);
    const one = mo.length === 1 && mn.length === 1;
    return { eq: fix(old) === fix(now), jsonEq: j === JSON.stringify(DB), len: old.length,
      one, valid: one && iso(mo[0]) && iso(mn[0]) };
  });
  r.check(same.one, 'each export carries exactly one siyagah-saved-at meta');
  r.check(same.valid, 'and its content is a valid ISO time');
  r.check(same.eq, 'no picture anywhere: the async export equals getExportHTML() byte for byte (saved-at fixed)', String(same.len));
  r.check(same.jsonEq, 'and _picInlinedJSON() is exactly JSON.stringify(DB)');
  await s.close();
});

/* 55 — v04.94, S2c: a picture the owner pastes, drops or picks is stored by reference.
   55a paste of an image file, 390/820/1440, Pane 3 and a float window (the phone's
       sheet): a reference is stored, the bytes are in the store, the picture is
       painted inside the pane, a.content has data-pic and no data:/blob:/src;
   55b the same for drop and for 🖼 pick (the real "+" group button, then the real
       Image button, then the file chooser it opens);
   55c the gate (_s2RefsOk): an older rec 1 h ago -> inline; clock +49 h -> reference;
       sync connected and the reader not caught up -> inline; sync off -> reference;
       no main doc seen -> inline; an unmarked blob writer 1 h ago -> inline, +49 h -> reference;
   55d a store that fails (_picPut throws, or no IndexedDB) -> the inline picture, not lost;
   55e every surface that renders a note shows the picture: the backup page (bytes
       inlined, opened offline, with the embedded data), Note History's full preview
       at three sizes, a restored version in the live editor;
   55f the item menu's Attach to folder / Attach to note / Add New Folder & Save Image
       of a shown picture store data-pic with no blob: and no src. */
const s55mk = (page, tag) => page.evaluate(async (tag) => {
  const c = document.createElement('canvas'); c.width = 160; c.height = 100; const g = c.getContext('2d');
  g.fillStyle = 'hsl(' + ((tag * 53) % 360) + ',70%,45%)'; g.fillRect(0, 0, 160, 100); g.fillStyle = '#fff'; g.fillRect(8 + tag, 8, 40, 20);
  return c.toDataURL('image/png').split(',')[1];
}, tag);
async function s55send(page, sel, kind, tag) {
  const b64 = await s55mk(page, tag);
  await page.evaluate(([sel, kind, b64]) => {
    const ed = document.querySelector(sel); ed.focus();
    const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const dt = new DataTransfer(); dt.items.add(new File([u], 'x.png', { type: 'image/png' }));
    const rg = document.createRange(); rg.selectNodeContents(ed); rg.collapse(false); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(rg);
    if (kind === 'paste') ed.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    else ed.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, [sel, kind, b64]);
}
async function s55pick(page, scope, tag) {
  const b64 = await s55mk(page, tag);
  await page.locator(scope + ' .eb-grp-btn').filter({ hasText: '+' }).first().click();
  await page.waitForTimeout(300);
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 8000 }),
    page.locator('[onmousedown*="edImgPick"]:visible').first().click(),
  ]);
  await chooser.setFiles({ name: 'picked.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') });
}
const s55open = (page, mode) => page.evaluate((m) => { selArt('a1'); if (m === 'single') startEdit(); else popOutNote('a1'); }, mode)
  .then(() => page.waitForTimeout(700));
const s55state = (page) => page.evaluate(async () => {
  const a = DB.articles.find((x) => x.id === 'a1'); const m = /data-pic="([0-9a-f]{64})"/.exec(a.content);
  let stored = null; if (m) { const b = await _picGet(m[1]); stored = !!b && (await _picSha(await b.arrayBuffer())) === m[1]; }
  return { c: a.content, sha: m && m[1], stored };
});
const s55flush = async (page) => { await page.evaluate(() => window.dispatchEvent(new Event('pagehide'))); await page.waitForTimeout(500); };
const s55clean = (c) => /data-pic="[0-9a-f]{64}"/.test(c) && !/<img[^>]*\ssrc=/.test(c) && !c.includes('blob:') && !c.includes('data:');

for (const vp of S53_VPS) {
await r.block(`55a-paste-makes-a-reference-${vp.name}`, async () => {
  for (const mode of ['single', 'float']) {
    const s = await openApp({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.width < 1200 });
    const { page } = s; const sel = mode === 'single' ? '#ed' : '#fw-ed-a1';
    await s55open(page, mode);
    const gate = await page.evaluate(() => _s2RefsOk());
    await s55send(page, sel, 'paste', 1);
    r.check(await s53painted(page, sel, 1), `${vp.name} ${mode}: a pasted picture is painted at once`);
    const g = await s53geo(page, sel);
    r.check(g && g.imgs.length === 1 && g.imgs[0].nw > 0 && g.imgs[0].inside && g.imgs[0].src.startsWith('blob:') && !g.overflow, `${vp.name} ${mode}: ...inside the pane, from an object URL, no horizontal overflow`, JSON.stringify(g));
    await s55flush(page);
    const st = await s55state(page);
    r.check(gate === true && st.stored === true && s55clean(st.c), `${vp.name} ${mode}: the bytes are in the store, a.content holds data-pic and no data:/blob:/src`, JSON.stringify({ gate, stored: st.stored, c: st.c.slice(0, 160) }));
    r.check(s.errors.length === 0, `${vp.name} ${mode}: no page errors`, s.errors.slice(0, 2).join(' · '));
    await s.close();
  }
});
await r.block(`55b-drop-and-pick-${vp.name}`, async () => {
  for (const mode of ['single', 'float']) {
    for (const how of ['drop', 'pick']) {
      const s = await openApp({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.width < 1200 });
      const { page } = s; const sel = mode === 'single' ? '#ed' : '#fw-ed-a1';
      await s55open(page, mode);
      if (how === 'drop') await s55send(page, sel, 'drop', 2);
      else await s55pick(page, mode === 'single' ? '#p3' : '#fw-a1', 3);
      r.check(await s53painted(page, sel, 1), `${vp.name} ${mode} ${how}: the picture is painted at once`);
      const g = await s53geo(page, sel);
      r.check(g && g.imgs.length === 1 && g.imgs[0].inside && !g.overflow, `${vp.name} ${mode} ${how}: ...inside the pane`, JSON.stringify(g));
      await s55flush(page);
      const st = await s55state(page);
      r.check(st.stored === true && s55clean(st.c), `${vp.name} ${mode} ${how}: stored by reference (bytes in the store, no data:/blob:/src in a.content)`, JSON.stringify({ stored: st.stored, c: st.c.slice(0, 160) }));
      r.check(s.errors.length === 0, `${vp.name} ${mode} ${how}: no page errors`, s.errors.slice(0, 2).join(' · '));
      await s.close();
    }
  }
});
}

await r.block('55c-the-gate', async () => {
  const cases = [
    ['an older build (a rec with no b) wrote 1 hour ago', { sync: 1, rd: 1, caught: 1, md: 'marked', olderAgoH: 1 }, false],
    ['...and the clock moved on 49 hours', { sync: 1, rd: 1, caught: 1, md: 'marked', olderAgoH: 1, shiftH: 49 }, true],
    ['sync connected, the reader has not caught up', { sync: 1, rd: 1, caught: 0, md: 'marked' }, false],
    ['sync connected, the reader is off', { sync: 1, rd: 0, caught: 1, md: 'marked' }, false],
    ['sync connected, no main doc seen yet', { sync: 1, rd: 1, caught: 1, md: null }, false],
    ['an unmarked blob writer wrote 1 hour ago', { sync: 1, rd: 1, caught: 1, md: 'unmarked1h' }, false],
    ['...and the clock moved on 49 hours', { sync: 1, rd: 1, caught: 1, md: 'unmarked1h', shiftH: 49 }, true],
    ['sync connected, caught up, only v04.93+ devices', { sync: 1, rd: 1, caught: 1, md: 'marked' }, true],
    ['sync off', { sync: 0, rd: 0, caught: 0, md: null, olderAgoH: 1 }, true],
  ];
  for (const [label, g, expectRef] of cases) {
    const s = await openApp({ viewport: { width: 1440, height: 900 } });
    const { page } = s;
    await s55open(page, 'single');
    const got = await page.evaluate((g) => {
      const o = { gc: getSyncConfig, now: _s1Now, md: _syncLastMd, rep: _s1Rep, rdc: _s1RdCaught, rd: _s1Stat.rd };
      const now = Date.now();
      getSyncConfig = g.sync ? () => ({ notebookId: 'x' }) : () => null;
      _s1Stat.rd = { on: !!g.rd }; _s1RdCaught = !!g.caught;
      _syncLastMd = g.md === 'marked' ? { s1c: '04.90', s1o: 0, deviceUpdatedAt: now } : g.md === 'unmarked1h' ? { deviceUpdatedAt: now - 3600e3 } : null;
      _s1Now = () => Date.now() + (g.shiftH || 0) * 3600e3;
      _s1Rep = g.olderAgoH != null ? { older: now - g.olderAgoH * 3600e3 } : null;
      window.__o = o;
      return _s2RefsOk();
    }, g);
    await s55send(page, '#ed', 'paste', 4);
    await page.waitForFunction(() => document.querySelectorAll('#ed img').length >= 1, null, { timeout: 8000 }).catch(() => {});
    await page.evaluate(() => { const o = window.__o; getSyncConfig = o.gc; _s1Now = o.now; _syncLastMd = o.md; _s1Rep = o.rep; _s1RdCaught = o.rdc; _s1Stat.rd = o.rd; });
    await s55flush(page);
    const c = await page.evaluate(() => DB.articles.find((x) => x.id === 'a1').content);
    const isRef = s55clean(c), isInline = /<img[^>]*\ssrc="data:image\/png;base64,/.test(c) && !c.includes('data-pic');
    r.check(got === expectRef && (expectRef ? isRef : isInline), `gate: ${label} -> ${expectRef ? 'a reference' : 'the inline picture, as before'}`, JSON.stringify({ gate: got, isRef, isInline, c: c.slice(0, 100) }));
    r.check(s.errors.length === 0, `gate (${label}): no page errors`, s.errors.slice(0, 2).join(' · '));
    await s.close();
  }
});

await r.block('55d-a-failing-store-keeps-the-picture', async () => {
  for (const how of ['put-throws', 'no-indexeddb']) {
    const s = how === 'put-throws' ? await openApp({ viewport: { width: 1440, height: 900 } }) : await openApp({ viewport: { width: 1440, height: 900 }, disableIndexedDB: true });
    const { page } = s;
    await s55open(page, 'single');
    if (how === 'put-throws') await page.evaluate(() => { _picPut = async () => { throw new Error('store write failed'); }; });
    await s55send(page, '#ed', 'paste', 5);
    await page.waitForFunction(() => document.querySelectorAll('#ed img').length >= 1, null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(300);
    const shown = await page.evaluate(() => { const i = document.querySelector('#ed img'); return i && { src: (i.getAttribute('src') || '').slice(0, 22), nw: i.naturalWidth, ref: i.hasAttribute('data-pic') }; });
    await s55flush(page);
    const c = await page.evaluate(() => DB.articles.find((x) => x.id === 'a1').content);
    r.check(shown && shown.src.startsWith('data:image/') && shown.nw > 0 && !shown.ref && /<img[^>]*\ssrc="data:image\/png;base64,/.test(c) && !c.includes('data-pic'), `${how}: the picture is inserted inline (data:), painted and saved — not lost`, JSON.stringify({ shown, c: c.slice(0, 90) }));
    r.check(s.errors.filter((e) => !/store write failed/.test(e)).length === 0, `${how}: no page errors`, s.errors.slice(0, 2).join(' · '));
    await s.close();
  }
});

await r.block('55e-every-surface-shows-the-picture', async () => {
  const { playwright } = await import('./harness.mjs');
  const { mkdtemp } = await import('node:fs/promises');
  /* the backup page: bytes inlined, opened offline, embedded data too */
  {
    const s = await s53open(S53_VPS[2]);
    const { page } = s;
    const before = await page.evaluate(() => DB.articles.find((a) => a.id === 'p1').content);
    /* v05.92 · J140: at 1440 exportBackupHTML() opens the save picker; hide it so the download path runs */
    await page.evaluate(() => { try { delete window.showSaveFilePicker; } catch (e) {} window.showSaveFilePicker = undefined; });
    const dl = page.waitForEvent('download');
    await page.evaluate(() => { exportBackupHTML(); });
    const d = await dl;
    const dir = await mkdtemp(join(tmpdir(), 'siyagah-55e-'));
    const file = join(dir, 'backup.html');
    await d.saveAs(file);
    const text = await readFile(file, 'utf8');
    const body = text.split('<script id="siyagah-backup-data"')[0];
    /* v05.92 · J140: the book page keeps references + pk- blocks (one copy per picture) */
    const NONE = 'f'.repeat(64);
    const imgTags = body.match(/<img[^>]*\sdata-pic="[0-9a-f]{64}"[^>]*>/g) || [];
    const refShas = [...new Set(imgTags.map((t) => t.match(/data-pic="([0-9a-f]{64})"/)[1]).filter((h) => h !== NONE))];
    r.check(refShas.length >= 2 && imgTags.every((t) => !/\ssrc=/.test(t)) && refShas.every((h) => text.includes('id="pk-' + h + '"')), 'backup page: both pictures of the note are img[data-pic] with no src, and each has a pk- block', refShas.length + ' shas');
    const emb = text.split('<script id="siyagah-backup-data"')[1] || '';
    /* v05.92 · J140: the embedded data carries references; the pk- blocks hold the bytes */
    r.check(!/src=\\"data:image/.test(emb) && refShas.every((h) => emb.includes(h)) && refShas.every((h) => new RegExp('id="pk-' + h + '"[^>]*>[A-Za-z0-9+/=]{100,}').test(text)), 'backup page: the embedded data carries the references, and the pk- blocks hold the bytes');
    /* v05.92 · J140: a missing picture stays a bare reference with no pk- block */
    r.check(/data-pic="f{64}"/.test(body) && !/data-pic="f{64}"[^>]*\ssrc=/.test(body) && !text.includes('id="pk-' + NONE + '"'), 'backup page: a picture the store lacks stays a bare reference and the export still completed');
    const pw = await playwright();
    const browser = await pw.chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 }, offline: true });
    const p2 = await ctx.newPage();
    await p2.goto('file://' + file);
    await p2.waitForFunction(() => { /* v05.92 · J140: the loader sets blob: URLs, so wait for the pictures to paint */ const im = [...document.querySelectorAll('.bk-content img[data-pic]')].filter((i) => i.getAttribute('data-pic') !== 'f'.repeat(64)); return im.length >= 2 && im.every((i) => i.complete && i.naturalWidth > 0); }, null, { timeout: 8000 }).then(() => r.check(true, 'backup page opened offline from disk: both pictures are painted'), () => r.check(false, 'backup page opened offline from disk: both pictures are painted'));
    await browser.close();
    const after = await page.evaluate(() => DB.articles.find((a) => a.id === 'p1').content);
    r.check(after === before && s53noLive(after), 'exporting the backup page did not touch the live notebook');
    r.check(s.errors.length === 0, 'backup page: no page errors', s.errors.slice(0, 2).join(' · '));
    await s.close();
  }
  /* Note History: full preview at three sizes, and a restored version in the live editor */
  for (const vp of S53_VPS) {
    const s = await s53open(vp);
    const { page } = s;
    page.on('dialog', (dd) => dd.accept());
    const id = await page.evaluate(() => { const a = DB.articles.find((x) => x.id === 'p1'); _captureNoteHistory(a, 'save', true); const sn = a.noteHistory[a.noteHistory.length - 1]; a.content = '<p>Replaced</p>'; persist(); selArt('p1'); return sn.id; });
    await page.evaluate((id) => { openNoteHistory('p1'); previewNoteHistory('p1', id); _nhSetMode('p1', 'full'); }, id);
    await page.waitForTimeout(500);
    const ok = await s53painted(page, '#nh-picker .nh-prev-body', 2);
    const g = await s53geo(page, '#nh-picker .nh-prev-body');
    r.check(ok && g && g.imgs.length === 2 && g.imgs.every((i) => i.nw > 0 && i.inside) && !g.overflow, `${vp.name}: Note History's full preview paints both pictures inside the panel`, JSON.stringify(g));
    await page.evaluate(() => { closeNoteHistory(); startEdit(); });
    await page.waitForTimeout(400);
    await page.evaluate((id) => { restoreNoteHistory('p1', id); }, id);
    await page.waitForTimeout(600);
    r.check(await s53painted(page, '#ed', 2), `${vp.name}: restoring a version while editing paints both pictures in the live editor`);
    r.check(s.errors.length === 0, `${vp.name}: history surfaces: no page errors`, s.errors.slice(0, 2).join(' · '));
    await s.close();
  }
});

await r.block('55f-item-menu-stores-the-reference', async () => {
  for (const vp of S53_VPS) {
    for (const way of ['folder', 'note', 'newfolder']) {
      const s = await s53open(vp);
      const { page } = s;
      page.on('dialog', (dd) => (dd.type() === 'prompt' ? dd.accept('Pictures55') : dd.accept()));
      await page.evaluate(() => { selArt('p1'); startEdit(); });
      await s53painted(page, '#ed', 2);
      await page.locator('#ed img[data-pic]').first().click({ button: 'right' });
      await page.waitForSelector('#item-menu', { timeout: 4000 });
      const n0 = await page.evaluate(() => DB.articles.length);
      if (way === 'newfolder') {
        await page.locator('#item-menu .ci', { hasText: 'Add New Folder' }).first().click();
      } else {
        await page.locator('#item-menu .ci', { hasText: way === 'folder' ? 'Attach to folder' : 'Attach to note' }).first().click();
        await page.waitForSelector('#item-menu .im-it', { timeout: 4000 });
        if (way === 'note') await page.locator('#item-menu .im-it', { hasText: 'Empty target' }).first().click();
        else await page.locator('#item-menu .im-it').first().click();
      }
      await page.waitForTimeout(500);
      const got = await page.evaluate(([way, n0]) => {
        const a = way === 'note' ? DB.articles.find((x) => x.id === 'p3') : DB.articles[DB.articles.length - 1];
        return { made: DB.articles.length - n0, c: a.content };
      }, [way, n0]);
      r.check((way === 'note' ? got.made === 0 : got.made === 1) && s55clean(got.c), `${vp.name} item menu, ${way}: the stored markup is data-pic only — no blob:, no src, no data:`, JSON.stringify(got).slice(0, 220));
      r.check(s.errors.length === 0, `${vp.name} item menu, ${way}: no page errors`, s.errors.slice(0, 2).join(' · '));
      await s.close();
    }
  }
});

/* 56 — v04.95, S2d: existing inline pictures move out of note text.
   tools/sync-s2d.mjs runs 56a–56l on the fake Firestore of s1-fake.mjs: the exact
   content, bytes and +1 ms stamp of a migrated note, the cloud copy confirmed before
   any note changes, the I1 race (an offline edit made after the original wins), two
   devices converging with no rewrite loop, an edit arriving mid-way, open editors left
   alone, the shut gate, the daily budget, _premigRestore, the real v04.94 build, the
   three layouts and the Evernote-scale size run. Each printed line becomes one check. */
await r.block('56-s2d-migrate-inline-pictures', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sync-s2d.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 40, 'the S2d check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'S2d: ' + row.label, row.detail);
  r.check(out.status === 0, 'the S2d check exits cleanly', `exit ${out.status}`);
  for (const l of lines) if (/^P56k /.test(l)) console.log(l);
});

/* 57 — v04.96, S3a: every tag works whatever its characters, and the tag pickers stay fast.
   tools/s3a-tags.mjs runs 57a–57e: the awkward set (Qur'an, say "hi", back\slash, <b>bold</b>,
   A & B, Arabic, an emoji) through every tag surface by real clicks at 390/820/1440, typed paths
   keeping their characters, no stored tag rewritten, the speed targets at 3,000 tags / 9,000
   notes (phone x4 and laptop), and every tag still reachable under the row cap. Each printed
   ok/FAIL line becomes one check. */
await r.block('57-s3a-tags', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./s3a-tags.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 40, 'the S3a check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'S3a: ' + row.label, row.detail);
  r.check(out.status === 0, 'the S3a check exits cleanly', `exit ${out.status}`);
  for (const l of lines) if (/^P57d /.test(l)) console.log(l);
});

/* 58 — v04.97, S3b: the sidebar Tags section opens to "Find a tag…", the 20 most-used tags and
   "All tags (N)". tools/s3b-tags-sidebar.mjs runs 58a–58h at 390/820/1440 with 3,000 tags on
   9,000 notes: the 20 rows in count order, focus and caret through typing and a redraw, a
   selected tag outside the top 20, the picker's Tags scope, Rename/Delete by right-click or
   long-press, the small-notebook shape, the speed targets, and layout + contrast on the five
   presets. Each printed ok/FAIL line becomes one check. */
await r.block('58-s3b-tags-sidebar', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./s3b-tags-sidebar.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 40, 'the S3b check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'S3b: ' + row.label, row.detail);
  r.check(out.status === 0, 'the S3b check exits cleanly', `exit ${out.status}`);
  for (const l of lines) if (/^P58g /.test(l)) console.log(l);
});

/* 59 — v04.98, J1: Jeb's data. tools/jeb-j1.mjs runs 59a–59h: the four default pockets once (two devices
   seeding at once still make 4), every Jeb operation through sync-audit in both directions, deletion that
   sticks and restores through Trash, jebToNote, three devices on one fake cloud, the real v04.97 build in the
   same cloud, Save File / backup HTML / JSON import, and 2,000 items on a phone. Each printed ok/FAIL line
   becomes one check. */
await r.block('59-jeb-data', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./jeb-j1.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 50, 'the Jeb J1 check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'J1: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Jeb J1 check exits cleanly', `exit ${out.status}`);
  for (const l of lines) if (/^P59[fh] /.test(l)) console.log(l);
});

/* 60 — v04.99, J2: the Jeb bar and the pocket panel. tools/jeb-j2.mjs runs 60a–60l at 390/820/1440 with real
   clicks, taps and typing: the bar and where it sits, nothing hiding behind it, the panel, tick/edit/move/
   delete/restore/clear, drag to reorder (mouse and a real touch drag), pockets, two devices live, the phone
   keyboard, the "Show Jeb bar" switch, 12 pockets, contrast, and the bottom-fixed sweep. Each printed ok/FAIL
   line becomes one check. */
await r.block('60-jeb-bar-panel', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./jeb-j2.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 100, 'the Jeb J2 check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'J2: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Jeb J2 check exits cleanly', `exit ${out.status}`);
});

/* ══ 61 — v04.99: reading a note keeps its place through a redraw ══════════════
   The owner: "In Tab ... while reading a note scrolling, screen jumps to the
   top". On a tablet and a phone the note being read scrolls in #p3c itself;
   _renderPreserveEdit() saved only .avw (the PC scroller), so every background
   redraw (a sync merge) put a tablet or phone back at the top. renderP3C() now
   keeps the place itself, for every caller, when it redraws the SAME note in
   reading mode. Real wheel scrolling from a booted app, at all three sizes. */
await r.block('61-reader-keeps-place', async () => {
  const db = seedDB();
  db.articles[0].content = Array.from({ length: 60 }, (_, i) => `<h2>Part ${i}</h2><p>${'Long reading text. '.repeat(40)}</p>`).join('');
  for (const vp of VIEWPORTS) {
    const app = await openApp({ viewport: { width: vp.width, height: vp.height }, db, hasTouch: vp.width < 1200 });
    const p = app.page;
    try {
      await p.evaluate(() => { selArt('a1'); });
      await p.waitForTimeout(400);
      /* the element that actually scrolls the note, whichever it is on this layout */
      const pos = async () => p.evaluate(() => { const c = document.getElementById('p3c'), a = c && c.querySelector('.avw'); return Math.max(c ? c.scrollTop : 0, a ? a.scrollTop : 0); });
      const box = await p.evaluate(() => { const r = document.getElementById('p3c').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 300) }; });
      await p.mouse.move(box.x, box.y);
      for (let i = 0; i < 8; i++) { await p.mouse.wheel(0, 400); await p.waitForTimeout(50); }
      await p.waitForTimeout(250);
      const start = await pos();
      r.check(start > 1000, `61 ${vp.name}: a reader can scroll the note down (${start}px)`, `scrolled ${start}`);
      const results = {};
      for (const [name, src] of [
        ['the sync redraw (_renderPreserveEdit)', '_renderPreserveEdit()'],
        ['a full render()', 'render()'],
        ['renderP3C() alone', 'renderP3C()'],
        ['a merge from another device that changes a different note, then the sync redraw',
         "(()=>{const rem=JSON.parse(JSON.stringify(DB));const b=rem.articles.find(x=>x.id==='a2');b.title+=' (other device)';b.updatedAt=new Date(Date.now()+5000).toISOString();DB=mergeDB(DB,rem);_renderPreserveEdit();})()"],
      ]) {
        await p.evaluate((s) => (0, eval)(s), src);
        await p.waitForTimeout(250);
        results[name] = await pos();
      }
      for (const [name, v] of Object.entries(results)) r.check(Math.abs(v - start) <= 2, `61 ${vp.name}: ${name} keeps the reader's place`, `was ${start}px, now ${v}px`);
      /* a different note still opens at the top */
      await p.evaluate(() => { selArt('a2'); });
      await p.waitForTimeout(300);
      const other = await pos();
      r.check(other === 0, `61 ${vp.name}: opening a different note starts at its top`, `${other}px`);
      r.check(app.errors.length === 0, `61 ${vp.name}: no page errors`, app.errors.slice(0, 3).join(' · '));
    } finally { await app.close(); }
  }
});

/* ══ 62 — v05.01: a click below a folded ending writes there, without opening it ══
   The owner: "why i can't put my cursor at the bottom? it opens the last
   heading and jumps at the bottom." A real click in the editor below the last
   (folded) heading used to open that section and scroll to its end. Now it
   gives a line marked as the note's tail (data-tail): the fold stays shut, the
   view stays put, and the tail belongs to no section anywhere (_isSecEnd). */
await r.block('62-write-below-folded-end', async () => {
  const long = Array.from({ length: 30 }, (_, i) => `<p>Tawakkul paragraph ${i}. ${'Trust in Allah. '.repeat(12)}</p>`).join('');
  const db = seedDB();
  db.articles[0].content = `<p>Bismillah!</p><p>Al-Hamdulillah!</p><h2>1st PART - The Sovereignty of Allah</h2><p>Part one text.</p><h2>PART2: Tawakkul on Allah</h2><h3>Hadith of ALLAH BEING RABB</h3><p>Hadith text.</p><h3>Tawakkul on Allah</h3>${long}`;
  db.articles[0].sectionState = { 0: true, 1: false, 2: true, 3: true };
  for (const vp of VIEWPORTS) {
    const app = await openApp({ viewport: { width: vp.width, height: vp.height }, db, hasTouch: vp.width < 1200 });
    const p = app.page;
    try {
      await p.evaluate(() => { selArt('a1'); ST.editing = true; render(); });
      await p.waitForTimeout(600);
      const b = await p.evaluate(() => { const ed = document.getElementById('ed'); const kids = [...ed.children].filter((c) => { const r = c.getBoundingClientRect(); return r.width || r.height; }); const last = kids[kids.length - 1].getBoundingClientRect(); const er = ed.getBoundingClientRect(); return { lastBottom: last.bottom, edBottom: er.bottom, x: er.left + 40, scroll: document.getElementById('p3c').scrollTop }; });
      await p.mouse.click(b.x, Math.min(b.lastBottom + 40, b.edBottom - 5));
      await p.waitForTimeout(300);
      await p.keyboard.type('My conclusion at the bottom');
      await p.keyboard.press('Enter');
      await p.keyboard.type('A second line');
      await p.waitForTimeout(300);
      const a = await p.evaluate(() => { const ed = document.getElementById('ed'); const art = DB.articles.find((x) => x.id === 'a1'); const tails = [...ed.querySelectorAll('[data-tail]')]; return { state: art.sectionState, tails: tails.map((t) => ({ text: t.textContent, h: t.getBoundingClientRect().height })), scroll: document.getElementById('p3c').scrollTop }; });
      r.check(a.state[3] === true, `62 ${vp.name}: a real click below the last folded heading leaves it folded`, JSON.stringify(a.state));
      r.check(Math.abs(a.scroll - b.scroll) <= 40, `62 ${vp.name}: the view does not jump (${b.scroll} → ${a.scroll}px)`, `${b.scroll} → ${a.scroll}`);
      r.check(a.tails.length === 2 && a.tails[0].text === 'My conclusion at the bottom' && a.tails[1].text === 'A second line' && a.tails.every((t) => t.h > 0), `62 ${vp.name}: the typed lines show under the folded heading, both marked as the tail (Enter keeps the mark)`, JSON.stringify(a.tails));
      /* save, then the read view: the tail shows below the folded sections, outside every section */
      await p.evaluate(() => { saveArt(); ST.editing = false; render(); });
      await p.waitForTimeout(500);
      const rd = await p.evaluate(() => { const art = DB.articles.find((x) => x.id === 'a1'); const t = [...document.querySelectorAll('#p3c [data-tail]')]; return { saved: (art.content.match(/data-tail/g) || []).length, endsWithTail: /data-tail="1">A second line<\/p>\s*$/.test(art.content), shown: t.map((x) => ({ text: x.textContent, h: x.getBoundingClientRect().height, inSec: !!x.closest('.col-sec') })) }; });
      r.check(rd.saved === 2 && rd.endsWithTail, `62 ${vp.name}: the note is saved with the two tail lines at its end`, JSON.stringify(rd));
      r.check(rd.shown.length === 2 && rd.shown.every((x) => x.h > 0 && !x.inSec), `62 ${vp.name}: the read view shows the tail below the folded headings, inside no section`, JSON.stringify(rd.shown));
      /* open the last heading: its own content comes first, the tail after it */
      const order = await p.evaluate(() => { const art = DB.articles.find((x) => x.id === 'a1'); art.sectionState[3] = false; render(); const all = [...document.querySelectorAll('#p3c p')].map((x) => x.textContent); return { lastPara: all.indexOf('Tawakkul paragraph 29. ' + 'Trust in Allah. '.repeat(12).trim()) >= 0 ? 'found' : all.findIndex((t) => t.startsWith('Tawakkul paragraph 29')), tailAt: all.indexOf('My conclusion at the bottom'), p29: all.findIndex((t) => t.startsWith('Tawakkul paragraph 29')) }; });
      r.check(order.p29 >= 0 && order.tailAt > order.p29, `62 ${vp.name}: opening the last heading shows its content first and the tail after it`, JSON.stringify(order));
      /* copying the last section does not carry the tail along */
      const sec = await p.evaluate(() => { ST.editing = true; render(); const ed = document.getElementById('ed'); const hs = ed.querySelectorAll('h3'); return _secNodesOf(hs[hs.length - 1]).map((n) => n.textContent || '').join('|'); });
      r.check(sec.includes('Tawakkul paragraph 29') && !sec.includes('My conclusion'), `62 ${vp.name}: the last section's nodes stop before the tail (copy and drag use the same rule)`, sec.slice(-120));
      r.check(app.errors.length === 0, `62 ${vp.name}: no page errors`, app.errors.slice(0, 3).join(' · '));
    } finally { await app.close(); }
  }
  /* unfolded ending: unchanged behaviour, a plain line and no tail mark */
  {
    const db2 = seedDB();
    const app = await openApp({ viewport: { width: 1440, height: 900 }, db: db2 });
    const p = app.page;
    try {
      await p.evaluate(() => { selArt('a1'); ST.editing = true; render(); });
      await p.waitForTimeout(500);
      const b = await p.evaluate(() => { const ed = document.getElementById('ed'); const r = ed.lastElementChild.getBoundingClientRect(); const er = ed.getBoundingClientRect(); return { y: Math.min(r.bottom + 40, er.bottom - 5), x: er.left + 40 }; });
      await p.mouse.click(b.x, b.y); await p.keyboard.type('plain end');
      const t = await p.evaluate(() => document.querySelectorAll('#ed [data-tail]').length);
      r.check(t === 0, '62: a note that does NOT end folded gets a plain line at its end, no tail mark (as before)', `${t} tail marks`);
    } finally { await app.close(); }
  }
});

/* 63 — v05.02, J3: 📎 Attach, → Note and the "From Jeb" Smart View. tools/jeb-j3.mjs runs 63a–63g at 390/820/1440
   with real clicks, taps and typing: the Attach sheet and its four tabs, the chips on a row, a reload, two devices,
   → Note and its toast and Open, an empty item, the sidebar Smart View (by a real click), the "👝 from" label and
   its contrast on five presets, and the layout. Each printed ok/FAIL line becomes one check. */
await r.block('63-jeb-attach-note', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./jeb-j3.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 60, 'the Jeb J3 check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'J3: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Jeb J3 check exits cleanly', `exit ${out.status}`);
});

/* 64 — v05.03, J4: pockets as sticky cards, All pockets, ☑ Choose. tools/jeb-j4.mjs runs 64a–64i at 390/820/1440
   with real clicks, taps, typing and drags (touch events on a touch viewport): the ▦ half, All pockets, choose mode,
   the grouped panel, the deck's card actions, drag within and between pockets across a reload and a second device,
   the jump-out animation, layering and Escape, layout and contrast, and a live merge under an edit. Each printed
   ok/FAIL line becomes one check. */
await r.block('64-jeb-cards-choose', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./jeb-j4.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 100, 'the Jeb J4 check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'J4: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Jeb J4 check exits cleanly', `exit ${out.status}`);
});

/* 65 — v05.04, J5: "Siyagah Jeb", the second home-screen icon. tools/jeb-j5.mjs runs 65a–65j at 390/820/1440 with
   real clicks and taps: the head (manifest, title, icons), Chrome's own reading of both manifests, the layout, the
   docked panel that never closes to nothing, the ignored bar setting, the remembered view, → Note then ?open=,
   the 🧰 route from the full app, an identical DB in both modes, and the header's sync/⚠/Install. Each printed
   ok/FAIL line becomes one check. */
await r.block('65-jeb-app', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./jeb-j5.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 100, 'the Jeb J5 check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'J5: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Jeb J5 check exits cleanly', `exit ${out.status}`);
});

/* 66 — v05.05, Z1: "Jeb" is "Zab" on every screen. tools/zab-z1.mjs sweeps every Zab surface at 390/820/1440, in the
   full app and at /?jeb=1, for the old word in any visible text, title, aria-label or placeholder; Chrome's reading of
   the Zab manifest; and that the stored data is byte-identical after boot. Each printed ok/FAIL line becomes one check. */
await r.block('66-zab-name', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-z1.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 100, 'the Zab Z1 check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'Z1: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Zab Z1 check exits cleanly', `exit ${out.status}`);
});

/* 67 — v05.06, R1: reminder emails. tools/remind-r1.mjs runs 67a–67c: the cloud doc remind/v1 on the fake Firestore,
   the generated Code.gs executed in Node vm against Apps Script mocks (and appsscript.json), and the panel reached by
   real clicks from 🧰 and the reminder dialog at 390/820/1440. Each printed ok/FAIL line becomes one check. */
await r.block('67-remind-mail', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./remind-r1.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 60, 'the R1 reminder-mail check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'R1: ' + row.label, row.detail);
  r.check(out.status === 0, 'the R1 reminder-mail check exits cleanly', `exit ${out.status}`);
});

/* 68 — v05.07, V1: the sidebar's fold arrows are readable. tools/arrows-v1.mjs finds every arrow glyph in #sb by what it
   says (not by class) and asserts >= 14 px high and >= 4.5:1 composited, on five presets + a custom sidebar colour at
   390/820/1440, expanded and collapsed; a real tap/click on a section arrow still folds it; nothing clipped or overflowing.
   Each printed ok/FAIL line becomes one check. */
await r.block('68-fold-arrows', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./arrows-v1.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 100, 'the V1 fold-arrows check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'V1: ' + row.label, row.detail);
  r.check(out.status === 0, 'the V1 fold-arrows check exits cleanly', `exit ${out.status}`);
});

/* 69 — v05.08, P1: the phone keyboard no longer restyles the whole page. tools/jebh-p1.mjs: no changing value is ever
   set on <html> (any change there restyles all ~45,000 elements of a 9,000-note notebook); every var(--jeb-h) rule's
   element is found by sweeping the stylesheets and must carry the bar's height (a planted unlisted rule must be
   caught); the keyboard flip costs <= 100 ms of style at 9,000 notes on a x4 phone; the real Save flow at 390/820.
   Each printed ok/FAIL line becomes one check. */
await r.block('69-keyboard-restyle', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./jebh-p1.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1800000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the P1 keyboard-restyle check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'P1: ' + row.label, row.detail);
  r.check(out.status === 0, 'the P1 keyboard-restyle check exits cleanly', `exit ${out.status}`);
});

/* 70 — v05.10, Z6a: pocket kinds and the Links pocket. tools/zab-z6a.mjs runs 70a–70i at 390/820/1440 with real taps or
   clicks and every network call (oEmbed, thumbnails) routed to local fixtures: the derived kinds and the "🧩 Pocket kind"
   menu; YouTube title/channel/thumbnail and the quiet failures; the 👤 and # pickers; the phone's combining filters; the
   tablet/laptop grid with Group by; → Note, Attach, deck, Trash; two-device sync; 300 links at ×4 CPU; contrast on five
   presets. Each printed ok/FAIL line becomes one check. */
await r.block('70-zab-links', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-z6a.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 100, 'the Z6a Links check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'Z6a: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Z6a Links check exits cleanly', `exit ${out.status}`);
});

/* 71 — v05.11, Z6b: the Tasks pocket. tools/zab-z6b.mjs runs 71a–71i at 390/820/1440 with real taps or clicks: the groups
   (Overdue, Today, Tomorrow, Later, No date, Done folded), high priority first, a drag that never sets a date, and midnight
   moved with page.clock; the due-date chooser from the ⋯ menu and the chip (popover / bottom sheet); the flag; sub-steps
   typed, ticked, edited and deleted; quick typing (! / today / tomorrow) and the one-time hint; → Note, Attach, deck, the
   red bar badge, All pockets, Move to a plain pocket and back, Trash; two-device sync; 300 tasks at ×4 CPU; contrast on five
   presets. Each printed ok/FAIL line becomes one check. */
await r.block('71-zab-tasks', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-z6b.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 100, 'the Z6b Tasks check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'Z6b: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Z6b Tasks check exits cleanly', `exit ${out.status}`);
});

/* 72 — v05.12, Z6c: the Ideas pocket (stars, topics, Sort, Group by) and the Shopping pocket (quantity, shop, the basket, quick
   typing). tools/zab-z6c.mjs runs 72a–72k at 390/820/1440 with real taps or clicks: stars by tap and by the ⋯ chooser; the
   topic picker, Group by Topic and Sort by stars, kept over a reload; the inline quantity edit; the shop picker and filter row;
   ticked items under "In the basket (n)" and Clear basket through Trash; quick typing ("2 milk", "500g flour @Coles") and the
   one-time hint; → Note, "All pockets", deck cards, Attach, Move to a plain pocket and back, Trash; layout at 390/820/1440 and
   Zab mode; two-device sync; 300 items of each kind at ×4 CPU; contrast on five presets. Each printed ok/FAIL line becomes one check. */
await r.block('72-zab-ideas-shop', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-z6c.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 100, 'the Z6c Ideas and Shopping check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'Z6c: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Z6c Ideas and Shopping check exits cleanly', `exit ${out.status}`);
});

/* 73 — v05.13, S4a: the Evernote import DRY RUN. tools/enex-s4a.mjs writes its own .enex fixtures (two stacks, four notebooks, a
   broken date, a cut-off note, a non-.enex file, a note the notebook already holds) and runs 73a–73j at 390/820/1440 with real
   taps or clicks: reachable from 🧰 (dialog or sheet); folder pick and file pick equal the generator's counts; "already in
   Siyagah"; nothing written (DB, IndexedDB, localStorage, the fake cloud); Stop; a generated 150 MB file at 1440 and at 390 with
   CPU ×4 (long tasks ≤ 200 ms, heap growth ≤ 60 MB); Copy summary; contrast on five presets. Each printed ok/FAIL line becomes one check. */
await r.block('73-evernote-dryrun', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./enex-s4a.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 60, 'the S4a Evernote dry-run check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'S4a: ' + row.label, row.detail);
  r.check(out.status === 0, 'the S4a Evernote dry-run check exits cleanly', `exit ${out.status}`);
});

/* 74 — v05.14, O1: Siyagah opens and works on a dead connection. tools/offline-o1.mjs serves the app itself (ok / dead / hang) and
   runs 74a–74i at 390/820/1440 after installing the service worker: clean offline, everything hanging (boots in 5 s or less), only Google
   hanging, saving offline by real input and reaching a second device, sync starting after an offline boot, a new version still arriving
   (I3), a Save File copy opening from disk offline (I4), the plain offline wording, and the ship-check guard failing on a copy with the
   old leftovers put back. Each printed ok/FAIL line becomes one check. */
await r.block('74-offline-o1', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./offline-o1.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 100, 'the O1 offline check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'O1: ' + row.label, row.detail);
  r.check(out.status === 0, 'the O1 offline check exits cleanly', `exit ${out.status}`);
});

/* 75 — v05.15, T1: on a phone the note's buttons sit on their own row and the title wraps in full. tools/title-t1.mjs runs 75a–75f:
   edit and reading layout at 360/390 with a 120-character title, real typing / a line break / Enter / autosave / reload, tablet and
   laptop title bars identical to v05.14's (served from git in the same run), the two pop-ups on a phone, contrast on five presets.
   Each printed ok/FAIL line becomes one check. */
await r.block('75-phone-title', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./title-t1.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 60, 'the T1 phone-title check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'T1: ' + row.label, row.detail);
  r.check(out.status === 0, 'the T1 phone-title check exits cleanly', `exit ${out.status}`);
});

/* 76 — v05.16, N1: pockets inside pockets, no depth limit. tools/zab-n1.mjs runs 76a–76g at 390/820/1440 with real taps or clicks:
   "＋ New pocket inside" and "📂 Move into…" through the real menus, a 4-deep chain, the path line and the child chips, refused moves;
   counts that include the pockets inside (and the tasks due/overdue rule) and the ▸ mark; delete refused while a pocket holds a
   pocket, Trash and restore in either order; two-device sync (a move, a parent deleted while a pocket was moved into it, a
   cross-move cycle) in both directions; All pockets indented and foldable, deck "inside:" chips, the item's Move to pocket tree,
   Choose, kinds, → Note, Zab mode; 50 pockets × 5 levels × 300 items at ×4 CPU; contrast on five presets. Each printed ok/FAIL
   line becomes one check. */
await r.block('76-zab-tree', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-n1.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 100, 'the N1 pocket-tree check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'N1: ' + row.label, row.detail);
  r.check(out.status === 0, 'the N1 pocket-tree check exits cleanly', `exit ${out.status}`);
});

/* 77 — v05.18, N2: on a phone Zab is one corner button with three layouts the owner chooses (Rail, Drawer, Columns).
   tools/zab-n2.mjs runs 77a–77h with real taps and a real long-press at 360/390, real clicks at 1440: the button (present, no bar,
   --jeb-h 0, overlaps nothing, badge = All pockets, red when overdue, hides with the keyboard; absent with the N1 bar at 820/1440),
   each layout to the 4th level of a 4-deep chain, an item added and counted all the way up, the pocket menu by long-press, All
   pockets and ＋; the choosing card, Appearance incl. 'bar', the second device both ways; nothing moved on the notes screens and the
   last lines scroll clear; an address in an item opens a new tab; 50 pockets × 5 levels × 300 items and 9,000 notes; contrast on
   five presets; no motion under prefers-reduced-motion. Each printed ok/FAIL line becomes one check. */
await r.block('77-zab-phone', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-n2.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 100, 'the N2 phone-Zab check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'N2: ' + row.label, row.detail);
  r.check(out.status === 0, 'the N2 phone-Zab check exits cleanly', `exit ${out.status}`);
});

/* 79 — v05.17, B1: this device's copy of the notebook cannot be read at start. tools/boot-b1.mjs makes the IndexedDB read (or
   the open) fail on purpose before the app runs, at 390/820/1440: a read that fails twice then works boots normally; one that
   keeps failing opens empty (never the starter set), never writes the device copy, shows the warning line, and joins the copy back
   in when it can be read ("Try now", or the 3 s timer), including in journal mode; a new device starts as before. Each printed
   ok/FAIL line becomes one check. */
await r.block('79-boot-read', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./boot-b1.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 60, 'the B1 boot-read check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'B1: ' + row.label, row.detail);
  r.check(out.status === 0, 'the B1 boot-read check exits cleanly', `exit ${out.status}`);
});

/* 78 — v05.19, P2: after a received edit and after undo / redo only what the change touches is redrawn (_renderFor).
   tools/redraw-p2.mjs runs 78a–78d at 390 / 820 / 1440. 78a, THE ORACLE: after each of 13 kinds of change (a text edit of a
   note that is not open, the open note, a title that moves in a Smart View, a note moved, a tag added and removed, Trash and
   restore, a new note, a folder renamed, Favourite + Pinned, a Zab item, a Zab pocket moved into another, a change under a
   search / a tag filter, a change while the open note is being edited), received from a second device on the fake cloud and
   applied by undo then redo, the visible state of #sb, #p2, #p3 and Zab is snapshotted, the full render() is called, and the two
   must be identical; which panes were drawn is asserted too. 78b speed at 9,000 notes (phone x4 and laptop, median of 5);
   78c every change the classifier cannot place draws everything; 78d the redraw writes nothing and leaves DB alone.
   Each printed ok/FAIL line becomes one check. */
await r.block('78-redraw-p2', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./redraw-p2.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 200, 'the P2 redraw check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'P2: ' + row.label, row.detail);
  r.check(out.status === 0, 'the P2 redraw check exits cleanly', `exit ${out.status}`);
});

/* 80 — v05.20, S4b: the Evernote import itself, for the notes. tools/enex-s4b.mjs writes its own .enex fixtures and runs 80a–80i at
   390/820/1440 through the real dialog: Evernote ▸ stack ▸ notebook folders with stable ids and nothing else changed; the converted
   content (☑/☐, crypt and media markers, script/on*=/javascript: removed, source line, dates, tags, Bengali); never twice (a run
   twice, Trash, a note already in Siyagah); the daily cap on a rolling 24 hours incl. another device's notes; a page closed
   between batches and inside a journal transaction; two-device sync; Pause / Continue / the toast once per session; 2,000 notes at
   ×4 CPU and 27,000-note boot / render() before and after; contrast on five presets. Each printed ok/FAIL line becomes one check. */
await r.block('80-enex-import', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./enex-s4b.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 100, 'the S4b Evernote import check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'S4b: ' + row.label, row.detail);
  r.check(out.status === 0, 'the S4b Evernote import check exits cleanly', `exit ${out.status}`);
});

/* 81 — v05.21, Z7: drag the Zab capsules into your own order. tools/zab-z7.mjs runs 81a–81i with real mouse drags (1440) and real
   finger drags through CDP touch events (390, 820): the bar (4th to 1st place, 1st to last, only changed pockets stamped, a click
   still opens), a held finger lifts then drags / opens the menu / a tap opens / a swipe scrolls, auto-scroll at the edge with 20
   pockets, Escape and a drop outside put it back byte-identical, the row of pockets inside among siblings only, the phone corner
   button (Rail, Drawer, Columns), two-device sync incl. two concurrent drags, reduced motion, Choose mode, no page errors. Each
   printed ok/FAIL line becomes one check. */
await r.block('81-zab-drag', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-z7.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 60, 'the Z7 drag check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'Z7: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Z7 drag check exits cleanly', `exit ${out.status}`);
});

/* 82 — v05.22, P3: a big note list is drawn in slices from reused card text. tools/list-p3.mjs runs 82a–82f at 390 / 820 / 1440:
   82a the list, once complete, equals a whole cache-free draw after select / un-select / switch of a tag, a search cleared, a
   folder change, an edit, a favourite and a pin, a folder or tag renamed, Trash and back, a Smart View and a received edit; 82b every
   card ends up in the page (and the last title is in the DOM); 82c a new change cancels the old slices; 82d everything that needs the
   whole list (finish, open a card mid-slices, a targeted redraw, scrolling, select-all, counts); 82e speed at 9,000 and 27,000 notes
   (phone x4 and laptop, median of 5); 82f drawing the list writes nothing. Each printed ok/FAIL line becomes one check. */
await r.block('82-list-slices', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./list-p3.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 150, 'the P3 list check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'P3: ' + row.label, row.detail);
  r.check(out.status === 0, 'the P3 list check exits cleanly', `exit ${out.status}`);
});

/* 83 — v05.23, Z8: the pockets inside a pocket as a vertical list. tools/zab-z8.mjs runs 83a–83h: opening A shows A1 and A2 as full-width
   lines (>= 44 px, rolled counts, "▸" only where pockets are inside) before A's own items, tapping goes down and the path goes back,
   a pocket with nothing inside is byte-identical to the build before, long press / right-click and "＋ New pocket inside", dragging a
   line reorders among siblings only, a received merge repaints the lines (and not during a drag), 40 inside scroll as one at 390, Zab
   mode, no page errors. Each printed ok/FAIL line becomes one check. */
await r.block('83-zab-subzabs', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-z8.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 60, 'the Z8 sub-pockets check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'Z8: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Z8 sub-pockets check exits cleanly', `exit ${out.status}`);
});

/* 84 — v05.24, F1: small follow-ups. tools/f1.mjs runs 84a–84d: the empty Favourites text names the menu item as the menu shows it,
   the Evernote menu's hover text says what it does now, the phone's ✕ row while editing is slimmer (button still >= 44 px; tablet and
   laptop unchanged), and the count and "▸" sit at the right end of every line of the pockets inside a pocket. Each printed ok/FAIL line
   becomes one check. (enxf1 is in block 80; the host factor and 52d are in the harness.) */
await r.block('84-f1-followups', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./f1.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 40, 'the F1 follow-ups check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'F1: ' + row.label, row.detail);
  r.check(out.status === 0, 'the F1 follow-ups check exits cleanly', `exit ${out.status}`);
});

/* 85 — v05.25, Z9: a title for any Zab item. tools/zab-z9.mjs runs 85a–85h: the ✎ Title button on every row kind, the deck card and All
   pockets; set / show / edit the text / clear; the no-title HTML equal to v05.24's; the title over the fetched `ttl`; → Note; merge both
   ways; 360 wide. Each printed ok/FAIL line becomes one check. */
await r.block('85-zab-z9-item-title', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-z9.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 100, 'the Z9 item-title check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'Z9: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Z9 item-title check exits cleanly', `exit ${out.status}`);
});

/* 86 — v05.26, P4: no pause when the new notes go to the cloud after an import. tools/push-p4.mjs runs 86a–86h: the profile table, no long task
   over the host limit from the click until the push has returned (both plans, 390 × CPU 4 and 1440), sync unchanged (two devices; an edit made
   while the snapshot is built; a page closed half-way; the blob), and the sliced builders equal the whole ones; v05.58 (J85) adds 86i: an
   import's batches do not each start a push (at most one per window, the held one as the import ends, the cloud then equal). Each printed
   ok/FAIL line becomes one check. */
await r.block('86-push-p4-no-pause', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./push-p4.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 51, 'the P4 push check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'P4: ' + row.label, row.detail);
  r.check(out.status === 0, 'the P4 push check exits cleanly', `exit ${out.status}`);
});

/* 87 — v05.27, S4c: the Evernote pictures, audio and files, and the cloud space guard. tools/enex-s4c.mjs runs 87a–87j: the md5 and the scanner's
   bytes, the import (pictures by reference, files in siyagah-files-v1), notes an earlier run made, pictures waiting when the app is not ready,
   the cloud hold and the 600 MB guard (usage/v1), the screen (picture, player, "kept on the computer that imported it"), resume, memory and the
   long-task limit. Each printed ok/FAIL line becomes one check. */
await r.block('87-enex-media', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./enex-s4c.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 100, 'the S4c media check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'S4c: ' + row.label, row.detail);
  r.check(out.status === 0, 'the S4c media check exits cleanly', `exit ${out.status}`);
});

/* 88 — v05.28, A1: the audit's fixes. tools/audit-a1.mjs runs 88a–88f at 390 / 820 / 1440 with real clicks: the Evernote dialog's words, the 🧰
   menu's contrast, the phone dialogs' buttons, the calendar header on a phone, "article" → "note" on screen. Each printed ok/FAIL line
   becomes one check. (tools/audit-explore.mjs is the crawler, not a check.) */
await r.block('88-audit-a1', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./audit-a1.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the A1 audit check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'A1: ' + row.label, row.detail);
  r.check(out.status === 0, 'the A1 audit check exits cleanly', `exit ${out.status}`);
});

/* 89 — v05.29, F2: "(01) New Notes", the Backup window's title, the phone pop-up's folder tag. tools/f2.mjs runs 89a–89c at 390 / 820 / 1440.
   Each printed ok/FAIL line becomes one check. */
await r.block('89-f2', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./f2.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the F2 check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'F2: ' + row.label, row.detail);
  r.check(out.status === 0, 'the F2 check exits cleanly', `exit ${out.status}`);
});

/* 90 — v05.30, T2: every tappable control on a phone (< 640) is at least 44 x 44 (PCF J42). tools/tap-t2.mjs runs 90a–90e at 360 / 390
   (size, hit test, fit, overlap) and 820 / 1440 (boxes equal the build before this round). Each printed ok/FAIL line becomes one check. */
await r.block('90-tap-t2', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./tap-t2.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 14, 'the T2 check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'T2: ' + row.label, row.detail);
  r.check(out.status === 0, 'the T2 check exits cleanly', `exit ${out.status}`);
});

/* 91 — v05.31, S4e: the Evernote pictures go to the cloud at a smaller size (≤ 2,000 px wide), the originals stay on the importing computer.
   tools/enex-s4e.mjs runs 91a–91f at 390 / 820 / 1440: the small parts and the pointer written last, a second device showing and verifying them, the
   originals and the notes untouched, 'hold' and hand-added pictures, the space guard on the small bytes, and the long-task limit. Each printed ok/FAIL
   line becomes one check. */
await r.block('91-enex-s4e', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./enex-s4e.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 60, 'the S4e check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'S4e: ' + row.label, row.detail);
  r.check(out.status === 0, 'the S4e check exits cleanly', `exit ${out.status}`);
});

/* 92 — v05.32, Z10: the scrolling titles band above the Zab bar (PCF J48). tools/zab-ticker.mjs runs 92a–92k at 390 / 820 / 1440: what it draws and where,
   its measured speed, the clocks (pause between rounds, run for, hours), Which Zabs, the phone placement, the item menu from a title, settings that sync,
   reduced motion, the 9,000-note cost, I1, and 44 px targets. Each printed ok/FAIL line becomes one check. */
await r.block('92-zab-ticker', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-ticker.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 40, 'the Z10 check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'Z10: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Z10 check exits cleanly', `exit ${out.status}`);
});

/* 93 — v05.33, Z11: a Zab's own note (PCF J30). tools/zab-note.mjs runs 93a–93i at 390 / 820 / 1440 and in Zab mode: where the note area shows, writing in the
   pop-up window, the items below unchanged, two devices writing the first note at once, Trash / restore / delete / move, Show all / fold / Edit / pictures,
   the Pane 2 and read-view labels, 44 px targets, search and Save File. Each printed ok/FAIL line becomes one check. */
await r.block('93-zab-note', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-note.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the Z11 check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'Z11: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Z11 check exits cleanly', `exit ${out.status}`);
});

/* 94 — v05.34, Z12: "Zab" for a pocket on every screen (PCF J49). tools/zab-words.mjs runs 94a–94d: every Zab surface opened by real taps at 390 / 820 / 1440 and
   in Zab mode, no visible word / title / aria-label / placeholder says "pocket"; a static sweep of index.html; no label clips; DB unchanged. Each printed ok/FAIL line becomes one check. */
await r.block('94-zab-words', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-words.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 40, 'the Z12 check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'Z12: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Z12 check exits cleanly', `exit ${out.status}`);
});

/* 95 — v05.35, Z13a: News, round 1 — the helper, the settings and fetching (PCF J50). tools/zab-news.mjs runs 95a–95f against a FAKE helper: the 📰 News settings
   reached by real taps at 390 / 820 / 1440, defaults, persistence and a two-device merge; the preview (colour, per, short, a tap opens the story); fetch timing,
   failures, offline and the siyagah-news-v1 copy; nothing in DB / the cloud / Save File; the generated Code.gs run in Node vm; 44 px targets. Each ok/FAIL line becomes one check. */
await r.block('95-zab-news', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-news.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the Z13a check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'Z13a: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Z13a check exits cleanly', `exit ${out.status}`);
});

/* 96 — v05.36, Z13b: News, round 2 — the headlines in the scrolling band (PCF J50). tools/zab-news-band.mjs runs 96a–96e against a FAKE helper: the order
   (Mixed / News only / My items only, per, a channel off), a tap on a headline opens the story and never an item menu (390 / 820 / 1440 / Zab mode), headlines
   enter at a round start and never mid-scroll, news alone with no items, 44 px targets, nothing in DB. Each ok/FAIL line becomes one check. */
await r.block('96-zab-news-band', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-news-band.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 14, 'the Z13b check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'Z13b: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Z13b check exits cleanly', `exit ${out.status}`);
});

/* 97 — v05.37, Z13c: Siyagah's own news service (PCF J50). tools/zab-news-srv.mjs runs 97a–97f against a FAKE service file and a FAKE helper: with no helper
   the five channels come from the service (390 / 820 / 1440), an added channel goes to the helper alone, plain words when the service cannot be reached
   (Firefox's NetworkError too), the headlines in the band, news/fetch.mjs through a fake curl, news/channels.json = the app's defaults, the news.yml wiring. */
await r.block('97-zab-news-srv', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-news-srv.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 17, 'the Z13c check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'Z13c: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Z13c check exits cleanly', `exit ${out.status}`);
});

/* 98 — v05.38, Z14: "🔗 Open link" in an item's menu (PCF J57). tools/zab-open-link.mjs runs 98a–98c: a real tap on a link item in the band opens its menu with
   "🔗 Open link" first and a tap on that opens the address (390 / 820 / 1440 / Zab mode); an address mid-text, a Links Zab's stored url, no row without an address;
   DB untouched. */
await r.block('98-zab-open-link', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-open-link.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 9, 'the Z14 check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'Z14: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Z14 check exits cleanly', `exit ${out.status}`);
});

/* 99 — v05.40, Z15: the Zab bar's overflow "▸ N more", ＋ New Zab first, a 📰 News chip and view (PCF J60). tools/zab-bar-more.mjs runs 99a–99e: ＋ New Zab on screen,
   the fold lists every hidden Zab and keeps the open one, the News view groups fake headlines by channel (390 / 820 / 1440 / Zab mode), the Rail has a News bubble, DB untouched. */
await r.block('99-zab-bar-more', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-bar-more.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 15, 'the Z15 check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'Z15: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Z15 check exits cleanly', `exit ${out.status}`);
});

/* 100 — v05.41, P5: speed at the owner's scale, round 1 (PCF J61). tools/perf-p5.mjs runs 100a–100e on a 6,000-note Evernote-shaped notebook at the laptop and the phone ×4:
   no whole-notebook copy after opening a note (checkpoint on hide / 3,000 puts / 10 min only), a kill still boots with the edit, a click in the list moves the highlight without
   a redraw (page equals a whole draw), the sidebar's numbers equal the old counting and it is ≥ 3× faster, no page errors. */
await r.block('100-perf-p5', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./perf-p5.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 13, 'the P5 check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'P5: ' + row.label, row.detail);
  r.check(out.status === 0, 'the P5 check exits cleanly', `exit ${out.status}`);
});

/* 101 — v05.42, P6: a faster start, round 2 (PCF J61). tools/perf-p6.mjs runs 101a–101e on a 6,000-note Evernote-shaped notebook at the laptop and the phone ×4: no long task
   from the start to booted and booted sooner than the build before; an edit within a second of booted is stamped (only it), reaches the dirty set, undoes to the exact text,
   survives a kill; a received merge marks exactly what it changed; a cut-off noteHistory drops the older undo frames; no page errors. */
await r.block('101-perf-p6', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./perf-p6.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 13, 'the P6 check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'P6: ' + row.label, row.detail);
  r.check(out.status === 0, 'the P6 check exits cleanly', `exit ${out.status}`);
});

/* 102 — v05.43, R2 (PCF J65): a replica whose cursor has passed records it never kept is read again from the start. tools/reread-r2.mjs runs
   102a–102e (two devices on the S1 fake; B loses its own copy and keeps 16 replica records; the button from the real ⚙ menu at 390/820/1440). */
await r.block('102-reread-r2', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./reread-r2.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 12, 'the R2 re-read check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'R2: ' + row.label, row.detail);
  r.check(out.status === 0, 'the R2 re-read check exits cleanly', `exit ${out.status}`);
});

/* 103 — v05.44, J67: the keyboard no longer pans the note's bar off the top of a phone (viewport meta `interactive-widget=resizes-content`).
   tools/kb-j67.mjs runs 103a–103e (the meta; typing at the end of a long note with the keyboard up at 390 and 820; a Save File copy). */
await r.block('103-kb-j67', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./kb-j67.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 5, 'the J67 keyboard check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'J67: ' + row.label, row.detail);
  r.check(out.status === 0, 'the J67 keyboard check exits cleanly', `exit ${out.status}`);
});

/* 104 — v05.46, Z16: a 📰 News Zab of the owner's own (channels as items, tick, "Also scroll these Zabs", ▶ Scroll these).
   tools/zab-news-zab.mjs runs 104a–104e at 1440, 820, 390 (Rail) and Zab mode, against a FAKE news service. */
await r.block('104-zab-news-zab', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-news-zab.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the Z16 News Zab check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, 'Z16: ' + row.label, row.detail);
  r.check(out.status === 0, 'the Z16 News Zab check exits cleanly', `exit ${out.status}`);
});

/* 105 — v05.45, J71: the Cloud Sync window names the cloud project; "📋 Copy sync setup" copies project + notebook ID; pasting it on another device uses both. tools/sync-setup-j71.mjs runs 105a–105e at 390 / 820 / 1440. */
await r.block('105-sync-setup-j71', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sync-setup-j71.mjs', import.meta.url).pathname, ...[]], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 11, 'the sync-setup-j71.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '105: ' + row.label, row.detail);
  r.check(out.status === 0, 'the sync-setup-j71.mjs check exits cleanly', `exit ${out.status}`);
});

/* 106 — v05.45, J69: the sync path at size, two devices on the S1 fake, 3,000 notes in 60 folders (tools/sync-scale.mjs; --notes=12500 is the owner's size, run by hand): a new device receives all, an edit and a Trash move cross, a device that lost its own copy shows every note again, nothing but the deleted note is marked gone, then quiet. */
await r.block('106-sync-scale', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sync-scale.mjs', import.meta.url).pathname, ...['--notes=3000']], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 7, 'the sync-scale.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '106: ' + row.label, row.detail);
  r.check(out.status === 0, 'the sync-scale.mjs check exits cleanly', `exit ${out.status}`);
});

/* 107 — v05.47, J74 ①: "🖼 Keep every picture on this device" fetches, in the background, every picture this device lacks (notes and trashed notes), from a fake cloud holding the real bytes; off, offline, a missing picture, the day's share of reads; the switch from ⚙ → ☁ at 390 / 820 / 1440; storage protection asked. tools/pickeep-j74.mjs runs 107a–107h. */
await r.block('107-pickeep-j74', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./pickeep-j74.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 10, 'the pickeep-j74.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '107: ' + row.label, row.detail);
  r.check(out.status === 0, 'the pickeep-j74.mjs check exits cleanly', `exit ${out.status}`);
});

/* 108 — v05.48, J74 ②: the Mapping My Journey import — a fake WordPress site (REST headers, 100 a page, entity names, real PNG bytes, a 404 picture, an iframe, a script) read by the browser; the dry run counts exactly and writes nothing; folders at the same depth with exact names, ONE note per post in all its folders, pictures by reference, re-run adds nothing, Trash respected, numbering leaves the section alone, sync both ways, the owner's 1,464 / 586 scale on 9,000 notes. tools/mmj-import.mjs runs 108a–108i. */
await r.block('108-mmj-import', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./mmj-import.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 12, 'the mmj-import.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '108: ' + row.label, row.detail);
  r.check(out.status === 0, 'the mmj-import.mjs check exits cleanly', `exit ${out.status}`);
});

/* 109 — v05.49, J74 ③: keep Mapping My Journey and Siyagah matching — the same fake site, changed between checks: nothing runs without the section / switched off / offline; new category, post and page arrive; a rename and move follows unless the owner changed the folder; a changed post replaces an untouched note and only flags an edited one ("newer version", Show it); what the site lost is marked, never deleted, and clears when it returns; Trash and deleted folders stay gone; sync both ways and a second device agree; the dialog row at three sizes. tools/mmj-sync.mjs runs 109a–109i. */
await r.block('109-mmj-sync', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./mmj-sync.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 12, 'the mmj-sync.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '109: ' + row.label, row.detail);
  r.check(out.status === 0, 'the mmj-sync.mjs check exits cleanly', `exit ${out.status}`);
});

/* 110 — v05.50, J77: a tap on a link in a note's read view leaves its menu open (the document's menu closer, registered later on the same node, shut it in the same tick); a Mapping My Journey link also offers its GitHub copy. tools/link-j77.mjs runs 110a–110d at 390 / 820 / 1440. */
await r.block('110-link-j77', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./link-j77.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 10, 'the link-j77.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '110: ' + row.label, row.detail);
  r.check(out.status === 0, 'the link-j77.mjs check exits cleanly', `exit ${out.status}`);
});

/* 111 — v05.51, J71: the per-note reader's start — the replica is loaded in batches into exactly what the database holds; an open that never answers is given up, reported as "did not open" and tried again; Diagnostics name the starting step at 390 / 820 / 1440. tools/replica-load-j71.mjs runs 111a–111f. */
await r.block('111-replica-load-j71', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./replica-load-j71.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 13, 'the replica-load-j71.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '111: ' + row.label, row.detail);
  r.check(out.status === 0, 'the replica-load-j71.mjs check exits cleanly', `exit ${out.status}`);
});

/* 112 — v05.52, J82: the side pane and the note list pop out as windows (moved by their bar, resized from all sides and corners; a phone: a full-width sheet), a reload keeps them, ⇲ Dock puts them back; on the PC the dividers widen past the old limits and each pane can go full width. tools/pane-pop-j82.mjs runs 112a–112j at 390 / 820 / 1440. */
await r.block('112-pane-pop-j82', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./pane-pop-j82.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 24, 'the pane-pop-j82.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '112: ' + row.label, row.detail);
  r.check(out.status === 0, 'the pane-pop-j82.mjs check exits cleanly', `exit ${out.status}`);
});

/* 113 — v05.53, J08 W1: the note list draws only what is on screen; "Find in this list". tools/list-w1.mjs runs 113a–113j at 390 / 820 / 1440:
   the bar on a list over 300 notes only, finding by title or text (not markup), two words, &amp;, ✕ / Enter / Escape, nothing found, the
   sticky bar, Ctrl+F in the list vs in the note, an edit arriving keeps the find, another folder starts empty, the speed of finding in 9,000
   notes on a phone ×4, no writes, no page errors. Each printed ok/FAIL line becomes one check. */
await r.block('113-list-w1', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./list-w1.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 40, 'the list-w1.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '113: ' + row.label, row.detail);
  r.check(out.status === 0, 'the list-w1.mjs check exits cleanly', `exit ${out.status}`);
});

/* 114 — v05.54, J08 W2: the side pane with many folders. tools/tree-w2.mjs runs 114a–114f: with 800 folders and 27,000 notes the side pane
   (closed and open), the journal Smart View and the counts equal the build before; outside a draw nothing is remembered; rows off the screen
   are not laid out and a far row can be reached; opening a folder with 800 open is fast (phone ×4, laptop); no writes; no page errors. */
await r.block('114-tree-w2', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./tree-w2.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 18, 'the tree-w2.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '114: ' + row.label, row.detail);
  r.check(out.status === 0, 'the tree-w2.mjs check exits cleanly', `exit ${out.status}`);
});

/* 115 — v05.55, J86: "⚙ Zab settings" and which Zabs scroll. tools/zab-set-j86.mjs runs 115a–115f at 390 / 820 / 1440: in Zab mode the cards'
   "⚙ Settings" and the panel's ⚙ open the Zab-only settings on top; "All appearance settings…" and ✕; the plain Appearance afterwards; a Zab's
   menu "🎞 In the scrolling titles" (on, off, from "only the open Zab", band off); "Only the ones I tick" with two Zabs; no page errors. */
await r.block('115-zab-set-j86', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-set-j86.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 28, 'the zab-set-j86.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '115: ' + row.label, row.detail);
  r.check(out.status === 0, 'the zab-set-j86.mjs check exits cleanly', `exit ${out.status}`);
});
/* 116 — v05.56, J08 R3: a faster start. tools/boot-r3.mjs runs 116a–116h at 390 / 820 / 1440: after the page is hidden the next start paints the
   last screen (side pane, list, open note) before the notebook is read, inert, with nothing live in it; booted, it is gone and the panes are byte
   for byte a start without it; the start opens where the device left off (not a folder deleted since); none at another size, in Zab mode or
   before the notebook is in; never in DB, localStorage or the notebook record; the picture-migration scans give the old answer and pause. */
await r.block('116-boot-r3', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./boot-r3.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 43, 'the boot-r3.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '116: ' + row.label, row.detail);
  r.check(out.status === 0, 'the boot-r3.mjs check exits cleanly', `exit ${out.status}`);
});
/* 117 — v05.57, J08 R4 (rebuilt): the full copy only while the page is hidden. tools/hidden-r4.mjs runs 117a–117m: a visible page starts no
   checkpoint (no 10-minute timer, no 3,000-put trigger) and a reload still has every save; hiding, a save while hidden, pagehide write it; a
   failed open of the journal is asked again; the empty built-in notebook is no longer merged (byte for byte the merge's result); "Linked from"
   filled in after the start's first draw at 390 / 820 / 1440. (The withdrawn first design, the copy in pieces, used this number too: PR #247.) */
await r.block('117-hidden-r4', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./hidden-r4.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 19, 'the hidden-r4.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '117: ' + row.label, row.detail);
  r.check(out.status === 0, 'the hidden-r4.mjs check exits cleanly', `exit ${out.status}`);
});
/* 118 — v05.59, J92: this device's copy LOST by the browser (the site's whole IndexedDB storage emptied after a kill, seen by 52d under load).
   tools/lost-j92.mjs runs 118a–118f at 390 / 820 / 1440: the mark (`siyagah_had` cookie) set on a first start; the storage emptied behind the
   app's back → it says so (#idb-warn.lost, inside the screen), Hide / ⚠; the next start quiet; site data cleared on purpose → a plain start. */
await r.block('118-lost-j92', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./lost-j92.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 21, 'the lost-j92.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '118: ' + row.label, row.detail);
  r.check(out.status === 0, 'the lost-j92.mjs check exits cleanly', `exit ${out.status}`);
});
/* 119 — v05.61, J96 (the owner: "This is not ideal having a second card from a button"): 🎨 Colour and ↕ Spacing pressed inside the edit
   bar's card open their choices as a section of that same card. tools/card-j96.mjs, real clicks, 390 / 820 / 1440 and a pop-out window. */
await r.block('119-card-j96', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./card-j96.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the card-j96.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '119: ' + row.label, row.detail);
  r.check(out.status === 0, 'the card-j96.mjs check exits cleanly', `exit ${out.status}`);
});
/* 120 — v05.62, J98 R2: 🗄 MyDatabase — the owner's private cards from Siyagah/MyDB (a fake store routed in Playwright): the key, the notes and their
   folders, the owner's edits kept, a sandboxed copy of a page, the dialog at 390 / 820 / 1440. tools/mydb-r2.mjs. */
await r.block('120-mydb-r2', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./mydb-r2.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the mydb-r2.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '120: ' + row.label, row.detail);
  r.check(out.status === 0, 'the mydb-r2.mjs check exits cleanly', `exit ${out.status}`);
});

/* 121 — v05.63, J98 R3: recordings and videos → ↑ Upload to Drive, ▶ Play, ＋ Recording (a fake store with a `transfer` branch and a fake Drive, both
   routed in Playwright). tools/mydb-r3.mjs. */
await r.block('121-mydb-r3', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./mydb-r3.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the mydb-r3.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '121: ' + row.label, row.detail);
  r.check(out.status === 0, 'the mydb-r3.mjs check exits cleanly', `exit ${out.status}`);
});

/* 122 — v05.64, J100/J101: folder windows, the MyDatabase heading's rename, the Drive 401. tools/folder-win.mjs. */
await r.block('122-folder-win', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./folder-win.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the folder-win.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '122: ' + row.label, row.detail);
  r.check(out.status === 0, 'the folder-win.mjs check exits cleanly', `exit ${out.status}`);
});

/* 123 — v05.64 second pass: J100 A1–A5, J103 sections + one resize engine, J104 🎞 Scroll in Choose. tools/win-j103.mjs. */
await r.block('123-win-j103', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./win-j103.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the win-j103.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '123: ' + row.label, row.detail);
  r.check(out.status === 0, 'the win-j103.mjs check exits cleanly', `exit ${out.status}`);
});

/* 124 — v05.65 J108: every item menu on the one builder (groups with headings, everything shown). tools/menus-j108.mjs. */
await r.block('124-menus-j108', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./menus-j108.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 100, 'the menus-j108.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '124: ' + row.label, row.detail);
  r.check(out.status === 0, 'the menus-j108.mjs check exits cleanly', `exit ${out.status}`);
});

/* 125 — v05.65 J106 (one search) + J107 (Inside: for a new folder). tools/search-j106.mjs. */
await r.block('125-search-j106', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./search-j106.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 15, 'the search-j106.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '125: ' + row.label, row.detail);
  r.check(out.status === 0, 'the search-j106.mjs check exits cleanly', `exit ${out.status}`);
});

/* 126 — v05.66, J27 ① R1: 👁 Visitors on MMJ folders/notes + the shared copy notebooks/{nb}/mmj. tools/mmj-share.mjs. */
await r.block('126-mmj-share', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./mmj-share.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 40, 'the mmj-share.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '126: ' + row.label, row.detail);
  r.check(out.status === 0, 'the mmj-share.mjs check exits cleanly', `exit ${out.status}`);
});

/* 127 — v05.67 J111 (📂 Move to folder… in the folder menu) + J112 (the duplicate Evernote tree: stop it, and 🧹 Remove duplicates). tools/enx-dups.mjs. */
await r.block('127-enx-dups', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./enx-dups.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim() }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 40, 'the enx-dups.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '127: ' + row.label, row.detail);
  r.check(out.status === 0, 'the enx-dups.mjs check exits cleanly', `exit ${out.status}`);
});

/* 128 — v05.68, J27 ① R2: other apps change the real MMJ folders and notes (requests in notebooks/{nb}/mmjin applied by Siyagah) + the owner's new D6 (a folder that holds notes can be deleted, as one Trash group). tools/mmj-write.mjs. */
await r.block('128-mmj-write', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./mmj-write.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 85, 'the mmj-write.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '128: ' + row.label, row.detail);
  r.check(out.status === 0, 'the mmj-write.mjs check exits cleanly', `exit ${out.status}`);
});

/* 129 — v05.69, J27 ① R3: the visitors' copy notebooks/{nb}/pub (only 👁 vis:1 MMJ folders and notes, readable without sign-in). tools/mmj-pub.mjs. */
await r.block('129-mmj-pub', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./mmj-pub.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 35, 'the mmj-pub.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '129: ' + row.label, row.detail);
  r.check(out.status === 0, 'the mmj-pub.mjs check exits cleanly', `exit ${out.status}`);
});

/* 130 — v05.70, J116: a framed ＋ (quick new note with that Note Type) on every Note Type row. tools/nti-quick.mjs. */
await r.block('130-nti-quick', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./nti-quick.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the nti-quick.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '130: ' + row.label, row.detail);
  r.check(out.status === 0, 'the nti-quick.mjs check exits cleanly', `exit ${out.status}`);
});

/* 131 — v05.71, J117: faster search (plain-text cache, 150 ms pause, sliced search). tools/speed-j117.mjs. */
await r.block('131-speed-j117', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./speed-j117.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 15, 'the speed-j117.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '131: ' + row.label, row.detail);
  r.check(out.status === 0, 'the speed-j117.mjs check exits cleanly', `exit ${out.status}`);
});
await r.block('132-zab-edit-j121', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-edit-j121.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 300000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 28, 'the zab-edit-j121.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '132: ' + row.label, row.detail);
  r.check(out.status === 0, 'the zab-edit-j121.mjs check exits cleanly', `exit ${out.status}`);
});
/* 134 — v05.74, J124: every 🎨 Appearance section folds under its heading, an on/off switch (the owner: "it's now long").
   tools/theme-fold-j124.mjs runs 134a–134g at 390/820/1440, reached by a real tap on 🧰 → 🎨 Appearance. */
await r.block('134-theme-fold-j124', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./theme-fold-j124.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 300000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 24, 'the theme-fold-j124.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '134: ' + row.label, row.detail);
  r.check(out.status === 0, 'the theme-fold-j124.mjs check exits cleanly', `exit ${out.status}`);
});
/* 139 — v05.80, J135: ⬇ Export data as JSON backup on a big notebook, written piece by piece; ⬆ Import streams a big file back. tools/backup-big.mjs runs 139a–139e
   (the suite runs the small default, 60 MB of pictures; by hand: node tools/backup-big.mjs --mb=600). */
await r.block('139-backup-big', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./backup-big.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1800000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the backup-big.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '139: ' + row.label, row.detail);
  r.check(out.status === 0, 'the backup-big.mjs check exits cleanly', `exit ${out.status}`);
});
/* 141 — v05.82, J141: 📁 Manage folders resizes from 8 handles, moves by its title, goes ⛶ full screen; its own remembered place (siyagah-mb-attach-geom), the Folder Browser's untouched. tools/folders-rsz-j141.mjs runs 141a–141e at 390/820/1440. */
await r.block('141-folders-rsz', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./folders-rsz-j141.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 26 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the folders-rsz-j141.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '141: ' + row.label, row.detail);
  r.check(out.status === 0, 'the folders-rsz-j141.mjs check exits cleanly', `exit ${out.status}`);
});
/* 142 — v05.83, J143: a busy start or a long import must not say ☁ Offline (a late timer gets one grace; the label says why). tools/offline-j143.mjs runs 142a–142e. */
await r.block('142-offline-j143', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./offline-j143.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1800000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the offline-j143.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '142: ' + row.label, row.detail);
  r.check(out.status === 0, 'the offline-j143.mjs check exits cleanly', `exit ${out.status}`);
});
/* 140 — v05.81, J138: 📦 Save File on a big notebook keeps the pictures (the notes with references, each picture once as a block), written piece by piece; the copy opens from disk offline and shows them; Save File from inside the copy holds them too. tools/savefile-big.mjs runs 140a–140f (the suite runs the small default, 60 MB of pictures; by hand: node tools/savefile-big.mjs --mb=600). */
await r.block('140-savefile-big', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./savefile-big.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 2400000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the savefile-big.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '140: ' + row.label, row.detail);
  r.check(out.status === 0, 'the savefile-big.mjs check exits cleanly', `exit ${out.status}`);
});
/* 150 — v05.92, J140: the book/backup page (📦 Backup Export), 📄 Export PDF and ☁ Backup to Drive keep the pictures on a big notebook, written piece by piece (each picture once as a pk- block, references in the notes, a loader script); opens from disk offline; PDF prints after the pictures loaded; Drive uploads the same bytes (resumable over 5 MB); a missing picture is named; Import Backup brings the pictures back, an old inlined page imports as before. tools/bookpage-j140.mjs runs 150a–150h (the suite runs the small default, 60 MB of pictures; by hand: node tools/bookpage-j140.mjs --mb=600). */
await r.block('150-bookpage-j140', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./bookpage-j140.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 2400000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the bookpage-j140.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '150: ' + row.label, row.detail);
  r.check(out.status === 0, 'the bookpage-j140.mjs check exits cleanly', `exit ${out.status}`);
});
/* 151 — v05.93, J133 + J137: narrow a search word by word, the movable search from the middle pane, two menu pointers. tools/search-j133.mjs (registered in J223; it had been written and never run by the suite). */
await r.block('151-search-j133', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./search-j133.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 15, 'the search-j133.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '151: ' + row.label, row.detail);
  r.check(out.status === 0, 'the search-j133.mjs check exits cleanly', `exit ${out.status}`);
});
/* 152 — v05.94, J134: move one note, or many at once, to another folder (menu row, ☑ Choose, Ctrl/Shift-click, drag move / Ctrl = add; one persist, one undo frame). tools/move-j134.mjs. */
await r.block('152-move-j134', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./move-j134.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the move-j134.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '152: ' + row.label, row.detail);
  r.check(out.status === 0, 'the move-j134.mjs check exits cleanly', `exit ${out.status}`);
});
/* 154 — v05.95, J172: a JSON backup is never left as a 0-byte file (Wake Lock, Paused while hidden, an unfinished-job marker, the last 64 bytes read back, "Notes only", the Diagnostics picture line). tools/backup-j172.mjs. */
await r.block('154-backup-j172', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./backup-j172.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the backup-j172.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '154: ' + row.label, row.detail);
  r.check(out.status === 0, 'the backup-j172.mjs check exits cleanly', `exit ${out.status}`);
});
/* 155 — v05.96, J175: a write the cloud holds back (the free daily limit) is named, never silent; ☁ Send everything checks the cloud first and sends only what it lacks; a big unknown set is checked before it is written. tools/quota-j175.mjs runs 155a–155g. */
await r.block('155-quota-j175', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./quota-j175.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1800000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the quota-j175.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '155: ' + row.label, row.detail);
  r.check(out.status === 0, 'the quota-j175.mjs check exits cleanly', `exit ${out.status}`);
});
/* 156 — v05.97, J176: live inside the free cloud limits: the first read comes in pages and resumes, the automatic check re-reads the cloud at most once in 12 h, whole-notebook jobs keep a daily budget, a refused read is named. tools/budget-j176.mjs runs 156a–156g. */
await r.block('156-budget-j176', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./budget-j176.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 2400000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the budget-j176.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '156: ' + row.label, row.detail);
  r.check(out.status === 0, 'the budget-j176.mjs check exits cleanly', `exit ${out.status}`);
});
/* 157 — v05.98, J177: 🧹 Find duplicate notes: three lists, greyed exclusions, a scan that writes nothing, a CSV, Move to Trash (dup:1, tombstones, one Undo, a second device agrees), the daily limit, Empty only the duplicates, 28,000 notes at 390 px x4 CPU, three sizes. tools/dups-j177.mjs runs 157a–157g. */
await r.block('157-dups-j177', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./dups-j177.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 2400000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the dups-j177.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '157: ' + row.label, row.detail);
  r.check(out.status === 0, 'the dups-j177.mjs check exits cleanly', `exit ${out.status}`);
});
/* 159 — v05.99, J181: each section heading in the side pane shows "N folders · M notes" (exact counts, open = closed, updates on file / unfile / trash / folder made / moved / deleted / merge), 28,600 notes at 390 px x4 CPU, five sidebar colours' contrast, no wrap, save-update-reopen. tools/sec-counts-j181.mjs runs 159a–159e. */
await r.block('159-sec-counts-j181', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sec-counts-j181.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the sec-counts-j181.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '159: ' + row.label, row.detail);
  r.check(out.status === 0, 'the sec-counts-j181.mjs check exits cleanly', `exit ${out.status}`);
});
/* 160 — v06.00, J117 part 3: opening a note and the first screen at 28,600 notes. Opening a note saves only the head (no sweep of every record), pathOf is indexed, the first render counts folders once; the stamped-records oracle, the open-50-notes JSON check, save · update · reopen as the next version, three sizes. tools/speed-j117c.mjs runs 160a–160e. */
await r.block('160-speed-j117c', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./speed-j117c.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 12, 'the speed-j117c.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '160: ' + row.label, row.detail);
  r.check(out.status === 0, 'the speed-j117c.mjs check exits cleanly', `exit ${out.status}`);
});
/* 161 — v06.01, J186: "📱 Install Siyagah". Chromium's installability test (no errors); a held install prompt → a card at the top after the start, Install calls the browser's prompt, "Not now" = a 30-day cookie; an iPhone gets "How" → Share ▸ Add to Home Screen; nothing when installed; 390/820/1440 fit, contrast, DB unchanged. tools/install-j186.mjs runs 161a–161e. */
await r.block('161-install-j186', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./install-j186.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the install-j186.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '161: ' + row.label, row.detail);
  r.check(out.status === 0, 'the install-j186.mjs check exits cleanly', `exit ${out.status}`);
});
/* 162 — v06.03, J117 part 4: a save touches only the notes it changed. The autosave, a 30-note move and an import batch name their records (28,600 notes: 178 → 6, 193 → 18, 169 → 11 ms at 390 x4); the oracle (targeted + the full sweep = the full sweep alone), an in-place edit of an unnamed note stamped by a push / merge / checkpoint / pagehide and reaching the other device, 40 autosaves reloaded as the next version, three sizes. tools/speed-j117d.mjs runs 162a–162e. */
await r.block('162-speed-j117d', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./speed-j117d.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 14, 'the speed-j117d.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '162: ' + row.label, row.detail);
  r.check(out.status === 0, 'the speed-j117d.mjs check exits cleanly', `exit ${out.status}`);
});
/* 163 — v06.04, J188: a new device that reads the whole notebook says so (a card: N of about M, the estimate after 2 pages, gone at the end; 390/820/1440), shows notes as they arrive on a FRESH device only (a device that holds notes merges at the end; nothing is written to the cloud before the end), says when the window keeps nothing, resumes from the marker; the measurement table is printed. tools/firstread-j188.mjs runs 163a–163f (163f, v06.32: the head is the newest record, as on a real cloud, and is read first). */
await r.block('163-firstread-j188', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./firstread-j188.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the firstread-j188.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '163: ' + row.label, row.detail);
  r.check(out.status === 0, 'the firstread-j188.mjs check exits cleanly', `exit ${out.status}`);
});
/* 164 — v06.05, J178: the Links Zab — full screen (a phone; ⛶ on tablet / computer), the Filter card (choose / add / rename / delete), a Title box, real link titles (YouTube, Vimeo, noembed; the owner's title wins; a failure shows the short address), ✎ Title and → Note on the top line; 390/820/1440. tools/links-j178.mjs runs 164a–164g. */
await r.block('164-links-j178', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./links-j178.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 60, 'the links-j178.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '164: ' + row.label, row.detail);
  r.check(out.status === 0, 'the links-j178.mjs check exits cleanly', `exit ${out.status}`);
});
/* 138 — v05.79, J130: the Mapping My Journey keeping-matching reads the site in slices (10 a page, a yield between pages, the parse its own task); a fake site of 1,000 posts / 150 categories; no long task while reading at 390 ×4, the result byte-identical to the unsliced read at 3 sizes, zero requests to the real site. tools/mmj-slices.mjs runs 138a–138d. */
await r.block('138-mmj-slices', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./mmj-slices.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 15, 'the mmj-slices.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '138: ' + row.label, row.detail);
  r.check(out.status === 0, 'the mmj-slices.mjs check exits cleanly', `exit ${out.status}`);
});
/* 148 — v05.90, J162: a notebook over ~128 MB writes its full device copy in pieces (manifest last), boot reads either layout, kills inside the piece write, a missing/short piece warns and writes nothing, the older build still opens it, start time. tools/fullcopy-j162.mjs runs 148a–148h. */
await r.block('148-fullcopy-j162', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./fullcopy-j162.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 5400000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  for (const l of lines) if (/^\s*note\s/.test(l)) console.log(l);
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 16, 'the fullcopy-j162.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '148: ' + row.label, row.detail);
  r.check(out.status === 0, 'the fullcopy-j162.mjs check exits cleanly', 'exit ' + out.status);
});
/* 149 — v05.91, J147: links on every Zab item — add (several), small cards, open in a new tab, move to another Zab, delete + Restore, A (new note in a folder, full-screen chooser), B (add to a note), → Note, deck, sizes. tools/zab-links-j147.mjs runs 149a–149h at 390/820/1440. */
await r.block('149-zab-links-j147', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-links-j147.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1800000, maxBuffer: 1 << 26 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the zab-links-j147.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '149: ' + row.label, row.detail);
  r.check(out.status === 0, 'the zab-links-j147.mjs check exits cleanly', 'exit ' + out.status);
});
/* 147 — v05.89, J159: the cloud's per-note copy lacked most of the notebook — Send everything again, the automatic check, the pointer that is never overwritten, Diagnostics, an export never 0 bytes, the old-layout big backup, a stuck reader that says so. tools/recs-j159.mjs runs 147a–147g. */
await r.block('147-recs-j159', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./recs-j159.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 3000000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 25, 'the recs-j159.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '147: ' + row.label, row.detail);
  r.check(out.status === 0, 'the recs-j159.mjs check exits cleanly', 'exit ' + out.status);
});
/* 146 — v05.87, J154: Import → Merge leaves deleted notes, folders and sections deleted (box to bring notes back, second device, Save File / Automatic Backup copies, three sizes). tools/merge-j154.mjs runs 146a–146h. */
await r.block('146-merge-j154', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./merge-j154.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1800000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the merge-j154.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '146: ' + row.label, row.detail);
  r.check(out.status === 0, 'the merge-j154.mjs check exits cleanly', `exit ${out.status}`);
});
/* 145 — v05.86, J150: Disaster Preparedness (watchdog, Import Backup of every copy, the backup-copy bar, last backup, ✈ offline line, OneNote all-in). tools/disaster-j150.mjs runs 145a–145g. */
await r.block('145-disaster-j150', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./disaster-j150.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1800000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the disaster-j150.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '145: ' + row.label, row.detail);
  r.check(out.status === 0, 'the disaster-j150.mjs check exits cleanly', `exit ${out.status}`);
});
/* 144 — v05.85, J144: open on a new PC with only Google sign-in (the rule first, the built-in setup code second, off). tools/signin-j144.mjs runs 144a–144g. */
await r.block('144-signin-j144', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./signin-j144.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1800000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the signin-j144.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '144: ' + row.label, row.detail);
  r.check(out.status === 0, 'the signin-j144.mjs check exits cleanly', `exit ${out.status}`);
});
/* 143 — v05.84, J148: the 📥 OneNote import under throttling, with a renewed sign-in, saved every 25, reasons kept. tools/onenote-j148.mjs runs 143a–143f
   against its own FAKE Microsoft (sustained 429, a revoked token, a refresh grant, refused pages, 2,722 pages). */
await r.block('143-onenote-j148', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./onenote-j148.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 2400000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the onenote-j148.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '143: ' + row.label, row.detail);
  r.check(out.status === 0, 'the onenote-j148.mjs check exits cleanly', `exit ${out.status}`);
});
/* 137 — v05.78, J110 ②: 📥 OneNote import (Microsoft Graph, the owner's own sign-in, PKCE in a popup). tools/onenote-import.mjs runs 137a–137i at 390/820/1440
   against a FAKE Microsoft (the menu by a real tap, the sign-in and PKCE, the token in no storage, the dry run writes nothing, the import, dates, levels,
   pictures/files, 429, a second run, Trash/tombstones, the shared daily limit, an expired token, the popup-landing boot, 1,500 pages). */
await r.block('137-onenote-import', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./onenote-import.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 2400000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 80, 'the onenote-import.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '137: ' + row.label, row.detail);
  r.check(out.status === 0, 'the onenote-import.mjs check exits cleanly', `exit ${out.status}`);
});
/* 135 — v05.76, J110 ①: 📥 Keep import (Google Takeout ▸ Keep). tools/keep-import.mjs runs 135a–135g at 390/820/1440
   (the menu by a real tap, the dry run writes nothing, the import, the creation dates, a second run, Trash/tombstones, the cap, 3,000 notes). */
await r.block('135-keep-import', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./keep-import.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 100, 'the keep-import.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '135: ' + row.label, row.detail);
  r.check(out.status === 0, 'the keep-import.mjs check exits cleanly', `exit ${out.status}`);
});
/* 136 — v05.77, J128: ONE daily import limit for every import (Evernote counts Keep notes too). tools/imp-cap.mjs runs 136a–136e at 390/820/1440. */
await r.block('136-imp-cap', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./imp-cap.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the imp-cap.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '136: ' + row.label, row.detail);
  r.check(out.status === 0, 'the imp-cap.mjs check exits cleanly', `exit ${out.status}`);
});

/* 133 — v05.75, J117 part 2: deferred start-up jobs, cheaper Smart Views and MyWall. tools/speed-j117b.mjs. */
await r.block('133-speed-j117b', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./speed-j117b.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 25, 'the speed-j117b.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '133: ' + row.label, row.detail);
  r.check(out.status === 0, 'the speed-j117b.mjs check exits cleanly', `exit ${out.status}`);
});

/* 165 — v06.06, J168 + J171 + J169: the version row in a pop-up note window (one builder with Pane 3, every version action repaints every pop-up), 🏠 Section root and the search box in a ⧉ folder window, section counts on a section window's bar and in the Folder Browser; no note written by opening windows; save · update · reopen. tools/popwin-j168.mjs runs 165a–165f. */
await r.block('165-popwin-j168', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./popwin-j168.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the popwin-j168.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '165: ' + row.label, row.detail);
  r.check(out.status === 0, 'the popwin-j168.mjs check exits cleanly', `exit ${out.status}`);
});
/* 166 — v06.07, J170: a pop-up (⧉ folder/section window or note window) tucked into a chip by a double-click / double-tap on its bar; chips over the side pane / note pane on a computer, one bottom row above the Zab bar on a phone and tablet; reopen at the same box, ✕ closes, no note written, typing kept, keep1116. tools/tuck-j170.mjs runs 166a–166f. */
await r.block('166-tuck-j170', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./tuck-j170.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the tuck-j170.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '166: ' + row.label, row.detail);
  r.check(out.status === 0, 'the tuck-j170.mjs check exits cleanly', `exit ${out.status}`);
});
/* 167 — v06.08, J196: a head written over by another device no longer leaves Zabs out of the cloud (phone 18, computer 12). tools/zab-sync-j196.mjs. */
await r.block('167-zab-sync-j196', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-sync-j196.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 10, 'the zab-sync-j196.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '167: ' + row.label, row.detail);
  r.check(out.status === 0, 'the zab-sync-j196.mjs check exits cleanly', `exit ${out.status}`);
});
/* 168 — v06.10, J195 R1: the Calendar like Google Calendar — one expander (repeat rules, this / this-and-following / all), Google layout at 390 / 820 / 1440, time grid by real mouse and touch (create, move, resize, month drag), event dialog, reminders (card once, e-mail list), search, keys, old events unchanged (keep1116). tools/calendar-j195.mjs. */
await r.block('169-calendar-j195', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./calendar-j195.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 60, 'the calendar-j195.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '169: ' + row.label, row.detail);
  r.check(out.status === 0, 'the calendar-j195.mjs check exits cleanly', `exit ${out.status}`);
});
/* 168 — v06.09, J197: no Attach / Title / → Note buttons and no "Add link" box under a jot (all in ⋯); 🔥 Urgent · ❗ Important · 🚩 Priority marks. tools/zab-marks-j197.mjs runs 167a–167d. */
await r.block('168-zab-marks-j197', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-marks-j197.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the zab-marks-j197.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '168: ' + row.label, row.detail);
  r.check(out.status === 0, 'the zab-marks-j197.mjs check exits cleanly', `exit ${out.status}`);
});
/* 170 — v06.11, J199: ↩ Follow up mark (`fup`) on jots. tools/zab-followup-j199.mjs runs 170a–170c. */
await r.block('170-zab-followup-j199', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-followup-j199.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the zab-followup-j199.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '170: ' + row.label, row.detail);
  r.check(out.status === 0, 'the zab-followup-j199.mjs check exits cleanly', `exit ${out.status}`);
});
/* 171 — v06.12, J198: 🌐 Sites menu beside 🏠. tools/sites-j198.mjs runs 171a–171d. */
await r.block('171-sites-j198', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sites-j198.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the sites-j198.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '171: ' + row.label, row.detail);
  r.check(out.status === 0, 'the sites-j198.mjs check exits cleanly', `exit ${out.status}`);
});
/* 172 — v06.13, J200: the Details ICON of a pop-up note window (ⓘ at the right end of the format row; opens the Attach card + the rest of the Details strip). tools/details-icon-j200.mjs runs 171a–171d. */
await r.block('172-details-icon-j200', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./details-icon-j200.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the details-icon-j200.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '172: ' + row.label, row.detail);
  r.check(out.status === 0, 'the details-icon-j200.mjs check exits cleanly', `exit ${out.status}`);
});
/* 173 — v06.14, J201: the device-copy warning bar names the reason (why), Copy details, 🩺 row. tools/device-copy-why-j201.mjs. */
await r.block('173-device-copy-why-j201', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./device-copy-why-j201.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 40, 'the device-copy-why-j201.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '173: ' + row.label, row.detail);
  r.check(out.status === 0, 'the device-copy-why-j201.mjs check exits cleanly', `exit ${out.status}`);
});
await r.block('174-zab-row-btns-j203', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-row-btns-j203.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 30, 'the zab-row-btns-j203.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '174: ' + row.label, row.detail);
  r.check(out.status === 0, 'the zab-row-btns-j203.mjs check exits cleanly', `exit ${out.status}`);
});
/* 175 — v06.17, J204: one device-copy writer at a time, a sweep that deletes only what is older than the committed manifest, a read-back, and the rebuild of a DAMAGED copy from the cloud. tools/device-copy-repair-j204.mjs. */
await r.block('175-device-copy-repair-j204', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./device-copy-repair-j204.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1800000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 50, 'the device-copy-repair-j204.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '175: ' + row.label, row.detail);
  r.check(out.status === 0, 'the device-copy-repair-j204.mjs check exits cleanly', `exit ${out.status}`);
});
/* 176 — v06.22, J206: a device whose per-note reader stopped (its copy of the cloud could not be saved, or a failed start) went on sending but never
   received again, and looked "Live" (the owner's three devices, three different Quick Links). tools/zab-sync-j206.mjs. */
await r.block('176-zab-sync-j206', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./zab-sync-j206.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1200000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 22, 'the zab-sync-j206.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '176: ' + row.label, row.detail);
  r.check(out.status === 0, 'the zab-sync-j206.mjs check exits cleanly', `exit ${out.status}`);
});
/* 177 — v06.23 J207 (the owner: "Enable global search on particular section and folder, also search result filtering, narrowing down with
   words"): the 🔍 pop-up and the side-pane box search in one section or folder ("In: … ▾", and 🔍 Search in this folder / section in their
   menus) and filter the results by kind. tools/search-scope-j207.mjs. */
await r.block('177-search-scope-j207', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./search-scope-j207.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 80, 'the search-scope-j207.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '177: ' + row.label, row.detail);
  r.check(out.status === 0, 'the search-scope-j207.mjs check exits cleanly', `exit ${out.status}`);
});
/* 179 — v06.26, J208 R1a: the pack format (`_pkOf`, `_pkEnc`/`_pkDec`, `_pkMerge`, `_pkFit`), the switch (off) and the read/write counters; nothing wired into the sync. tools/sync-packs-j208.mjs. */
await r.block('179-sync-packs-j208', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sync-packs-j208.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 18, 'the sync-packs-j208.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '179: ' + row.label, row.detail);
  r.check(out.status === 0, 'the sync-packs-j208.mjs check exits cleanly', `exit ${out.status}`);
});
/* 178 — v06.24 J209 + J210 (the owner: "PC even doesn't show the folder open, new and 3 dot button"; on the phone "organise two top bars to one",
   ⧉ and ＋ into the ⋯ menu, 🔍 off the phone header only if it still does not fit): tools/sb-header-j210.mjs. */
await r.block('178-sb-header-j210', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sb-header-j210.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 40, 'the sb-header-j210.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '178: ' + row.label, row.detail);
  r.check(out.status === 0, 'the sb-header-j210.mjs check exits cleanly', `exit ${out.status}`);
});
/* 180 — v06.25 J224 (the owner's phone: slow to start, "Aw, Snap!" = out of memory): the cloud replica holds a note the device holds the same
   without a second copy of its text; merges, edits, conflicts and deletions still sync exactly as before: tools/replica-mem-j224.mjs. */
await r.block('180-replica-mem-j224', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./replica-mem-j224.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the replica-mem-j224.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '180: ' + row.label, row.detail);
  r.check(out.status === 0, 'the replica-mem-j224.mjs check exits cleanly', `exit ${out.status}`);
});
/* 181 — v06.27, J208 R1b: the pack WRITER (switched off): packs/{p} written beside recs in one transaction per pack, big entries as packparts, a failure never fails the push: tools/sync-packs-writer-j208.mjs. */
await r.block('181-sync-packs-writer-j208', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sync-packs-writer-j208.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 14, 'the sync-packs-writer-j208.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '181: ' + row.label, row.detail);
  r.check(out.status === 0, 'the sync-packs-writer-j208.mjs check exits cleanly', `exit ${out.status}`);
});
/* 184 — v06.31, J208 R1c: the pack KEEPER (257 v2 packs, each with its own w, written only from a complete replica) and the whole read from the packs (257 reads, then only the newer recs); switched off: tools/sync-packs-reader-j208.mjs. */
await r.block('184-sync-packs-reader-j208', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sync-packs-reader-j208.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the sync-packs-reader-j208.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '184: ' + row.label, row.detail);
  r.check(out.status === 0, 'the sync-packs-reader-j208.mjs check exits cleanly', `exit ${out.status}`);
});
/* 182 — v06.28: the whole-notebook copy ("blob") is no longer read on every opening, nor sent whole while a device catches up; a paged read holds each page's
   records that equal this device's at once; three devices' shares of the free limit fit inside it: tools/sync-loop-v0628.mjs. */
await r.block('182-sync-loop-v0628', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sync-loop-v0628.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 25, 'the sync-loop-v0628.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '182: ' + row.label, row.detail);
  r.check(out.status === 0, 'the sync-loop-v0628.mjs check exits cleanly', `exit ${out.status}`);
});
/* 183 — v06.28: 🏠 ▾ → 🆕 Version History (the owner's rule, 25 Dec 2026): the list opens, newest first, every entry "What's NEW in v…", the newest one is
   this build's version, it fits and scrolls at 390 / 820 / 1440: tools/version-history-v0628.mjs. */
await r.block('183-version-history-v0628', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./version-history-v0628.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 21, 'the version-history-v0628.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, row.label, row.detail);
  r.check(out.status === 0, 'the version-history-v0628.mjs check exits cleanly', `exit ${out.status}`);
});
/* 185 — v06.30, J07: Excel's functions in a note's table: tools/sheet-functions-j07.mjs. */
await r.block('185-sheet-functions-j07', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sheet-functions-j07.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 38, 'the sheet-functions-j07.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, row.label, row.detail);
  r.check(out.status === 0, 'the sheet-functions-j07.mjs check exits cleanly', `exit ${out.status}`);
});
/* 186 — v07.00, J208: the packs are ON as shipped; every device checks itself against the cloud, fetches what it lacks and sends again what the cloud never kept (390/820/1440). tools/sync-selfcheck-j208.mjs */
await r.block('186-sync-selfcheck-j208', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sync-selfcheck-j208.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || ''), lines = txt.split('\n'), rows = [];
  
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the sync-selfcheck-j208.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '186: ' + row.label, row.detail);
  r.check(out.status === 0, 'the sync-selfcheck-j208.mjs check exits cleanly', `exit ${out.status}`);
});
/* 187 — v07.00, J208: the app with the REAL Firebase library against the Firestore emulator, and the stand-in cloud held to the real library. tools/real-firestore.mjs */
await r.block('187-real-firestore', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./real-firestore.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 1500000, maxBuffer: 1 << 28 });
  const txt = (out.stdout || '') + (out.stderr || ''), lines = txt.split('\n'), rows = [];
  if (/^NOT RUN/m.test(txt)) { r.check(true, /^NOT RUN.*/m.exec(txt)[0]); return; }   /* no Java or no download here: said, never counted as tested */
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 14, 'the real-firestore.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, '187: ' + row.label, row.detail);
  r.check(out.status === 0, 'the real-firestore.mjs check exits cleanly', `exit ${out.status}`);
});
/* 188 — v07.01, J07: whole columns and rows in formulas, CSV files in and out: tools/sheet-csv-j07.mjs. */
await r.block('188-sheet-csv-j07', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sheet-csv-j07.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 54, 'the sheet-csv-j07.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, row.label, row.detail);
  r.check(out.status === 0, 'the sheet-csv-j07.mjs check exits cleanly', `exit ${out.status}`);
});
/* 189 — v07.02, J228: a new note's window and the side pane's edge tab: tools/window-handle-j228.mjs. */
await r.block('189-window-handle-j228', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./window-handle-j228.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 33, 'the window-handle-j228.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, row.label, row.detail);
  r.check(out.status === 0, 'the window-handle-j228.mjs check exits cleanly', `exit ${out.status}`);
});
/* 190 — v07.03, J229: a folder that was moved stays moved when a stale device saves its old copy: tools/folder-place-j229.mjs. */
await r.block('190-folder-place-j229', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./folder-place-j229.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27 });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 7, 'the folder-place-j229.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, row.label, row.detail);
  r.check(out.status === 0, 'the folder-place-j229.mjs check exits cleanly', `exit ${out.status}`);
});
/* 191 — v07.04, J07: several sheets in one table (tabs, stored shape, older build): tools/sheet-tabs-j07.mjs. */
await r.block('191-sheet-tabs-j07', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sheet-tabs-j07.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27, cwd: new URL('..', import.meta.url).pathname });
  const txt = (out.stdout || '') + (out.stderr || '');
  const lines = txt.split('\n');
  const rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 52, 'the sheet-tabs-j07.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, row.label, row.detail);
  r.check(out.status === 0, 'the sheet-tabs-j07.mjs check exits cleanly', `exit ${out.status}`);
});
/* 192 — v07.05, J07: formulas that read another sheet: tools/sheet-refs-j07.mjs. */
await r.block('192-sheet-refs-j07', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sheet-refs-j07.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27, cwd: new URL('..', import.meta.url).pathname });
  const txt = (out.stdout || '') + (out.stderr || ''), lines = txt.split('\n'), rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 70, 'the sheet-refs-j07.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, row.label, row.detail);
  r.check(out.status === 0, 'the sheet-refs-j07.mjs check exits cleanly', `exit ${out.status}`);
});
/* 193 — v07.07, J07: charts in a table: tools/sheet-charts-j07.mjs. */
await r.block('193-sheet-charts-j07', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sheet-charts-j07.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27, cwd: new URL('..', import.meta.url).pathname });
  const txt = (out.stdout || '') + (out.stderr || ''), lines = txt.split('\n'), rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 70, 'the sheet-charts-j07.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, row.label, row.detail);
  r.check(out.status === 0, 'the sheet-charts-j07.mjs check exits cleanly', `exit ${out.status}`);
});
/* 194 — v07.08, J07: Excel files in and out of a table: tools/sheet-xlsx-j07.mjs. */
await r.block('194-sheet-xlsx-j07', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sheet-xlsx-j07.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27, cwd: new URL('..', import.meta.url).pathname });
  const txt = (out.stdout || '') + (out.stderr || ''), lines = txt.split('\n'), rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 45, 'the sheet-xlsx-j07.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, row.label, row.detail);
  r.check(out.status === 0, 'the sheet-xlsx-j07.mjs check exits cleanly', `exit ${out.status}`);
});
/* 195 — v07.09, J07: the small table gaps: tools/sheet-gaps-j07.mjs. */
await r.block('195-sheet-gaps-j07', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./sheet-gaps-j07.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27, cwd: new URL('..', import.meta.url).pathname });
  const txt = (out.stdout || '') + (out.stderr || ''), lines = txt.split('\n'), rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 26, 'the sheet-gaps-j07.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, row.label, row.detail);
  r.check(out.status === 0, 'the sheet-gaps-j07.mjs check exits cleanly', `exit ${out.status}`);
});
/* 196 — v07.10, J208: Zabs, items and settings merge across devices: tools/head-merge-j208.mjs. */
await r.block('196-head-merge-j208', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./head-merge-j208.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27, cwd: new URL('..', import.meta.url).pathname });
  const txt = (out.stdout || '') + (out.stderr || ''), lines = txt.split('\n'), rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 10, 'the head-merge-j208.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, row.label, row.detail);
  r.check(out.status === 0, 'the head-merge-j208.mjs check exits cleanly', `exit ${out.status}`);
});
/* 197 — v07.10, J208: the check before sending carries on after the app is closed: tools/check-resume-j208.mjs. */
await r.block('198-jot-title-tags-j230', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./jot-j230.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27, cwd: new URL('..', import.meta.url).pathname });
  const txt = (out.stdout || '') + (out.stderr || ''), lines = txt.split('\n'), rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 20, 'the jot-j230.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, row.label, row.detail);
  r.check(out.status === 0, 'the jot-j230.mjs check exits cleanly', `exit ${out.status}`);
});
/* 198 above — v07.11, J230. */
await r.block('197-check-resume-j208', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = spawnSync(process.execPath, [new URL('./check-resume-j208.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 600000, maxBuffer: 1 << 27, cwd: new URL('..', import.meta.url).pathname });
  const txt = (out.stdout || '') + (out.stderr || ''), lines = txt.split('\n'), rows = [];
  lines.forEach((l, i) => { const m = /^\s*(ok|FAIL)\s{2,}(.*)$/.exec(l); if (m) rows.push({ ok: m[1] === 'ok', label: m[2], detail: (lines[i + 1] || '').trim().slice(0, 600) }); });
  r.check(/\d+\/\d+ passed/.test(txt) && rows.length >= 6, 'the check-resume-j208.mjs check ran to the end', txt.slice(-400));
  for (const row of rows) r.check(row.ok, row.label, row.detail);
  r.check(out.status === 0, 'the check-resume-j208.mjs check exits cleanly', `exit ${out.status}`);
});
/* ── run everything registered above, or a --only subset ─────────────────
   v04.49: every r.block() call above this line only REGISTERED a block —
   nothing has actually run yet. With no --only, every registered block runs
   in file order, exactly as before this round. `--only 15` (or
   `--only 6h,15b`, comma-separated, prefix-matched by blockIdMatches() —
   see harness.mjs) narrows the run to one section for cheap iteration while
   writing a check; a value matching nothing throws rather than silently
   reporting "0/0 passed". The number that belongs on a PR is always the
   UNFILTERED total — see tools/README.md — and finish() labels a filtered
   run's own output as partial so it can't be mistaken for the full suite. */
function parseOnlyArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--only') return (argv[i + 1] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (a.startsWith('--only=')) return a.slice('--only='.length).split(',').map((s) => s.trim()).filter(Boolean);
  }
  return null;
}

let runInfo;
try {
  runInfo = await r.run(parseOnlyArg(process.argv.slice(2)));
} catch (e) {
  console.error(String(e?.message ?? e));
  process.exit(1);
}
process.exit(r.finish(runInfo) ? 1 : 0);
