#!/usr/bin/env node
/* tools/sheet-tabs-j07.mjs — v07.04, J07 (block 191): several sheets in one table.
   191a a one-sheet table is stored as before; 191b add, type, switch, rename, move, delete and undo by real taps at 390 / 820 / 1440;
   191c the saved note; 191d the previous build (origin/main) keeps the other sheets when it edits sheet 1.
   node tools/sheet-tabs-j07.mjs */
import { execSync } from 'node:child_process';
import { seedDB, openApp } from './harness.mjs';
const results = []; const check = (ok, label, detail) => { results.push(!!ok); console.log(`${ok ? '  ok  ' : ' FAIL '} ${label}${detail !== undefined && !ok ? '\n         ' + String(detail).slice(0, 700) : ''}`); };
const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const sheet = (st) => '<p>Before</p><div class="sgx" contenteditable="false" data-sg="' + esc(JSON.stringify(st)) + '"><table class="sg-static"><tbody><tr><td>old</td></tr></tbody></table></div><p>After</p>';
const ONE = { v: 1, rows: 8, cols: 5, cells: { '0,0': { raw: 'alpha' } }, colW: {} };
const cell = (r, c) => `#ed .sgx td[data-r="${r}"][data-c="${c}"]`;
const errs = [];
let kept = null;
try {
  for (const [W, H] of [[390, 844], [820, 1180], [1440, 900]]) {
    const db = seedDB(); db.articles[0].content = sheet(ONE);
    const s = await openApp({ viewport: { width: W, height: H }, db, hasTouch: W < 1200 }), p = s.page;
    await p.evaluate(() => { selArt('a1'); }); await p.waitForSelector('#p3c .sgx .sg-ui');
    check(await p.evaluate(() => document.querySelector('#p3c .sg-tabs').hidden), `191a ${W}: reading a one-sheet table shows no tab row`);
    await p.evaluate(() => { startEdit(); }); await p.waitForSelector(cell(0, 0));
    const tap = async (sel) => { await p.locator(sel).scrollIntoViewIfNeeded(); return W < 1200 ? p.locator(sel).tap() : p.click(sel); };
    const st = () => p.evaluate(() => JSON.parse(document.querySelector('#ed .sgx').getAttribute('data-sg')));
    const tabs = () => p.$$eval('#ed .sg-tabs button', (b) => b.map((x) => x.textContent + (x.classList.contains('on') ? '*' : '')).join(' '));
    const txt = (r, c) => p.textContent(cell(r, c));
    const type = async (r, c, v) => { await tap(cell(r, c)); await p.keyboard.type(v); await p.keyboard.press('Enter'); await p.waitForTimeout(80); };
    const menu = async (m) => { await tap('#ed .sg-tabm'); await tap(`#sg-menu [data-m="${m}"]`); await p.waitForTimeout(80); };
    check((await tabs()) === 'Sheet1* ⋯ ＋', `191a ${W}: editing shows Sheet1, ⋯ and ＋`, await tabs());
    check((await st()).more === undefined && (await st()).name === undefined, `191a ${W}: a one-sheet table gains no new key`, JSON.stringify(await st()));
    if (W < 1200) { const b = await p.$$eval('#ed .sg-tabs button', (x) => x.map((e) => { const r = e.getBoundingClientRect(); return [r.width, r.height]; })); check(b.every(([w, h]) => w >= 44 && h >= 44), `191a ${W}: every tab button is at least 44 by 44`, JSON.stringify(b)); }
    await tap('#ed .sg-taba'); await p.waitForTimeout(80);
    check((await tabs()) === 'Sheet1 Sheet2* ⋯ ＋' && (await txt(0, 0)) === '', `191b ${W}: ＋ adds an empty Sheet2 and opens it`, await tabs());
    await type(0, 0, '7'); await type(1, 0, '=A1*6');
    let S = await st();
    check(S.cells['0,0'].raw === 'alpha' && S.more.length === 1 && S.more[0].cells['1,0'].raw === '=A1*6' && (await txt(1, 0)) === '42', `191b ${W}: typing on Sheet2 goes to Sheet2, and its formula works`, JSON.stringify(S));
    await tap('#ed .sg-tab[data-sh="0"]'); await p.waitForTimeout(60);
    check((await txt(0, 0)) === 'alpha' && (await txt(1, 0)) === '' && JSON.stringify(await st()) === JSON.stringify(S), `191b ${W}: switching sheets shows the other one and changes nothing stored`, await txt(0, 0));
    await tap('#ed .sg-tab[data-sh="1"]'); await menu('shRen'); await p.waitForSelector('#sg-shn'); await p.fill('#sg-shn', 'sheet1'); await tap('#sg-shok');
    check(await p.isVisible('#sg-shn'), `191b ${W}: a name another sheet has is refused`);
    await p.fill('#sg-shn', ' Bills [2027] '); await tap('#sg-shok'); await p.waitForTimeout(80);
    check((await tabs()) === 'Sheet1 Bills 2027* ⋯ ＋', `191b ${W}: rename`, await tabs());
    await menu('shL'); S = await st();
    check((await tabs()) === 'Bills 2027* ⋯ Sheet1 ＋' && S.name === 'Bills 2027' && S.cells['0,0'].raw === '7' && S.more[0].name === 'Sheet1' && S.more[0].cells['0,0'].raw === 'alpha' && S.more[0].rows === 8, `191b ${W}: Move left makes it the first sheet, both keep their cells`, JSON.stringify(S));
    await tap('#ed .sg-tb [data-a="undo"]'); await p.waitForTimeout(80); S = await st();
    check((await tabs()) === 'Sheet1 Bills 2027* ⋯ ＋' && S.name === undefined && S.cells['0,0'].raw === 'alpha', `191b ${W}: ↶ puts the order back`, await tabs() + ' ' + JSON.stringify(S));
    await menu('shDel'); await tap('#sg-shx'); check((await st()).more.length === 1, `191b ${W}: Cancel deletes nothing`);
    await menu('shDel'); await tap('#sg-shok'); await p.waitForTimeout(80); S = await st();
    check((await tabs()) === 'Sheet1* ⋯ ＋' && S.more === undefined && S.cells['0,0'].raw === 'alpha', `191b ${W}: Delete takes the sheet out; one sheet is stored as before`, JSON.stringify(S));
    await tap('#ed .sg-tb [data-a="undo"]'); await p.waitForTimeout(80);
    check((await tabs()) === 'Sheet1 Bills 2027* ⋯ ＋' && (await txt(1, 0)) === '42', `191b ${W}: ↶ brings the deleted sheet back`, await tabs());
    const saved = await p.evaluate(() => { _flushEd(); const c = DB.articles.find((a) => a.id === 'a1').content, d = document.createElement('div'); d.innerHTML = c; const t = d.querySelector('.sg-static'); return { c, tb: t.tBodies.length, names: [...t.querySelectorAll('.sg-sn')].map((x) => x.textContent), txt: t.textContent, live: !!d.querySelector('.sg-ui') }; });
    check(saved.tb === 2 && saved.names.join() === 'Sheet1,Bills 2027' && /alpha/.test(saved.txt) && /42/.test(saved.txt) && !saved.live, `191c ${W}: the note holds every sheet's values under its name, and no controls`, JSON.stringify([saved.tb, saved.names, saved.txt, saved.live]));
    await p.evaluate(() => { saveArt(); }); await p.waitForTimeout(200); await p.waitForSelector('#p3c .sgx .sg-tabs');
    const rt = await p.$$eval('#p3c .sg-tabs button', (b) => b.map((x) => x.textContent).join(' '));
    await tap('#p3c .sg-tab[data-sh="1"]'); await p.waitForTimeout(60);
    check(rt === 'Sheet1 Bills 2027' && (await p.textContent('#p3c .sgx td[data-r="1"][data-c="0"]')) === '42', `191c ${W}: reading, the tabs switch sheets and there is no ＋ or ⋯`, rt);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); check(over <= 0, `191c ${W}: nothing sticks out sideways`, over);
    if (W === 1440) kept = saved.c;
    errs.push(...s.errors); await s.close();
  }
  /* 191d — the build before this one, served in place of this one */
  { const old = execSync('git show 664fd69:index.html', { maxBuffer: 1e8 });
    const db = seedDB(); db.articles[0].content = kept;
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db, initScript: () => { try { navigator.serviceWorker.register = () => new Promise(() => {}); } catch {} } }), p = s.page;
    await s.ctx.route((u) => u.pathname === '/' || u.pathname === '/index.html', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: old }));
    await p.reload(); await p.waitForFunction(() => window.__appBooted === true && !!document.getElementById('tree'));
    await p.evaluate((c) => { DB.articles.find((a) => a.id === 'a1').content = c; selArt('a1'); startEdit(); }, kept); await p.waitForSelector(cell(0, 0));
    const ver = await p.evaluate(() => document.querySelector('meta[name="app-version"]').content);
    const noTabs = await p.evaluate(() => !document.querySelector('.sg-tabs'));
    await p.click(cell(0, 1)); await p.keyboard.type('old build'); await p.keyboard.press('Enter'); await p.waitForTimeout(100);
    const S = await p.evaluate(() => JSON.parse(document.querySelector('#ed .sgx').getAttribute('data-sg')));
    check(ver === '07.03' && noTabs && S.cells['0,1'].raw === 'old build' && S.more && S.more[0].name === 'Bills 2027' && S.more[0].cells['1,0'].raw === '=A1*6', '191d the previous build edits sheet 1 and keeps the other sheet', ver + ' ' + noTabs + ' ' + JSON.stringify(S));
    errs.push(...s.errors); await s.close(); }
} catch (e) { check(false, 'the check ran to the end', e.stack); }
const bad = errs.filter((e) => !/ERR_TUNNEL|ERR_FILE_NOT_FOUND|Failed to load resource/.test(e)); check(!bad.length, 'no page errors', bad.join(' | '));
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);
