#!/usr/bin/env node
/* tools/sheet-gaps-j07.mjs — v07.09, J07 (block 195): the small gaps in tables.
   195a CHOOSE with a list of positions; 195b while a formula is typed, another sheet's tab keeps the edit open and a tap there
   puts Sheet2!A1 in it (390 / 820 / 1440), Enter and Esc come back.
   node tools/sheet-gaps-j07.mjs */
import { seedDB, openApp } from './harness.mjs';
const results = []; const check = (ok, label, detail) => { results.push(!!ok); console.log(`${ok ? '  ok  ' : ' FAIL '} ${label}${detail !== undefined && !ok ? '\n         ' + String(detail).slice(0, 700) : ''}`); };
const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const sheet = (st) => '<p>Before</p><div class="sgx" contenteditable="false" data-sg="' + esc(JSON.stringify(st)) + '"><table class="sg-static"><tbody><tr><td>old</td></tr></tbody></table></div><p>After</p>';
const TWO = { v: 1, rows: 8, cols: 5, cells: { '0,0': { raw: '10' } }, colW: {}, more: [{ name: 'My bills', rows: 8, cols: 5, cells: { '0,0': { raw: '5' }, '1,0': { raw: '7' } }, colW: {} }] };
const cell = (r, c) => `#ed .sgx td[data-r="${r}"][data-c="${c}"]`;
const errs = [];
try {
  { const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() }), p = s.page;
    const g = await p.evaluate(() => {
      const st = { rows: 10, cols: 8, cells: Object.fromEntries(Object.entries({ '0,0': 'ant', '1,0': 'bee', '2,0': 'cat', '0,1': '1', '1,1': '2', '2,1': '3' }).map(([k, raw]) => [k, { raw }])) };
      const ev = (f) => { const v = SGE.evalFormula(st, f); return v && v.err ? v.err : v; };
      const out = { vl: ev('VLOOKUP(2,CHOOSE({1,2},B1:B3,A1:A3),2,FALSE)'), one: ev('CHOOSE(2,"a","b")'), sum: ev('SUM(CHOOSE(2,A1:A3,B1:B3))'), bad: ev('CHOOSE(3,"a","b")'),
        sw: ev('SUM(CHOOSE({1,2},B1:B3,B1:B3))'), badIn: ev('INDEX(CHOOSE({1,9},B1:B3,A1:A3),1,2)'), pad: ev('INDEX(CHOOSE({1,2},B1:B2,A1:A3),3,1)') };
      st.cells['0,3'] = { raw: '=CHOOSE({2,1},A1:A3,B1:B3)' }; const h = SGE.evaluate(st); out.spill = [h(0, 3), h(0, 4), h(2, 3), h(2, 4)];
      return out; });
    check(g.vl === 'bee', '195a VLOOKUP looks to the left through CHOOSE({1,2},…)', g.vl);
    check(g.one === 'b' && g.sum === 6 && g.bad === '#VALUE!', '195a one position works as before', JSON.stringify(g));
    check(g.sw === 12 && g.badIn === '#VALUE!' && g.pad === '#N/A', '195a a position that is not there is #VALUE!, a shorter range is padded with #N/A', JSON.stringify(g));
    check(JSON.stringify(g.spill) === JSON.stringify([1, 'ant', 3, 'cat']), '195a on its own it fills two columns', JSON.stringify(g.spill));
    errs.push(...s.errors); await s.close(); }
  for (const [W, H] of [[390, 844], [820, 1180], [1440, 900]]) {
    const db = seedDB(); db.articles[0].content = sheet(TWO);
    const s = await openApp({ viewport: { width: W, height: H }, db, hasTouch: W < 1200 }), p = s.page;
    await p.evaluate(() => { selArt('a1'); startEdit(); }); await p.waitForSelector(cell(0, 0));
    const tap = async (sel) => { await p.locator(sel).scrollIntoViewIfNeeded(); await (W < 1200 ? p.locator(sel).tap() : p.click(sel)); await p.waitForTimeout(60); };
    const st = () => p.evaluate(() => JSON.parse(document.querySelector('#ed .sgx').getAttribute('data-sg')));
    const bar = () => p.inputValue('#ed .sg-fx');
    const on = () => p.textContent('#ed .sg-tab.on');
    const open = async (r, c) => { await tap(cell(r, c)); await p.keyboard.type('='); };
    await open(1, 1); await tap('#ed .sg-tab[data-sh="1"]');
    check((await on()) === 'My bills' && (await bar()) === '=', `195b ${W}: the other sheet opens and the formula is still being written`, (await on()) + ' ' + (await bar()));
    await tap(cell(0, 0));
    check((await bar()) === "='My bills'!A1", `195b ${W}: a tap there puts the sheet and cell in`, await bar());
    check(await p.evaluate(() => !!document.querySelector('#ed .sgx td[data-r="0"][data-c="0"].sg-rf0')), `195b ${W}: the cell pointed at is outlined`);
    await p.keyboard.type('+'); await tap(cell(1, 0)); await p.keyboard.type('+'); await tap('#ed .sg-tab[data-sh="0"]'); await tap(cell(0, 0));
    check((await bar()) === "='My bills'!A1+'My bills'!A2+A1", `195b ${W}: back home a tap names no sheet`, await bar());
    await tap('#ed .sg-tab[data-sh="1"]'); await p.keyboard.press('Enter'); await p.waitForTimeout(100);
    let S = await st();
    check((await on()) === 'Sheet1' && S.cells['1,1'] && S.cells['1,1'].raw === "='My bills'!A1+'My bills'!A2+A1" && !S.more[0].cells['1,1'] && (await p.textContent(cell(1, 1))) === '22', `195b ${W}: Enter from the other sheet writes it where it was started`, JSON.stringify(S) + ' ' + (await on()));
    await open(2, 1); await tap('#ed .sg-tab[data-sh="1"]'); await tap(cell(1, 0)); await p.keyboard.press('Escape'); await p.waitForTimeout(100); S = await st();
    check((await on()) === 'Sheet1' && !S.cells['2,1'] && S.more[0].cells['1,0'].raw === '7', `195b ${W}: Esc comes back and writes nothing`, JSON.stringify(S));
    await tap(cell(3, 1)); await p.keyboard.type('12'); await tap('#ed .sg-tab[data-sh="1"]'); S = await st();
    check((await on()) === 'My bills' && S.cells['3,1'].raw === '12' && !S.more[0].cells['3,1'], `195b ${W}: a plain number is still saved when the tab is tapped`, JSON.stringify(S));
    errs.push(...s.errors); await s.close();
  }
} catch (e) { check(false, 'the check ran without an error', e.stack); }
check(!errs.length, 'no page errors', errs.slice(0, 4).join(' | '));
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
