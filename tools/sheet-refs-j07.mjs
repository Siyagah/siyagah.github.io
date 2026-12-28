#!/usr/bin/env node
/* tools/sheet-refs-j07.mjs — v07.05, J07 (block 192): formulas that read another sheet.
   192a the answers LibreOffice gives (tools/sheet-refs-j07.json); 192b errors, circles, spill and the rewriting of references;
   192c type them by real taps at 390 / 820 / 1440, then rename, insert a row and delete a sheet; 192d the previous build keeps them.
   node tools/sheet-refs-j07.mjs */
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { seedDB, openApp } from './harness.mjs';
const results = []; const check = (ok, label, detail) => { results.push(!!ok); console.log(`${ok ? '  ok  ' : ' FAIL '} ${label}${detail !== undefined && !ok ? '\n         ' + String(detail).slice(0, 700) : ''}`); };
const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const sheet = (st) => '<p>Before</p><div class="sgx" contenteditable="false" data-sg="' + esc(JSON.stringify(st)) + '"><table class="sg-static"><tbody><tr><td>old</td></tr></tbody></table></div><p>After</p>';
const REF = JSON.parse(readFileSync(new URL('./sheet-refs-j07.json', import.meta.url)));
const TWO = { v: 1, rows: 8, cols: 5, cells: { '0,0': { raw: '10' }, '1,0': { raw: '20' } }, colW: {}, more: [{ name: 'Bills', rows: 8, cols: 5, cells: { '0,0': { raw: '5' } }, colW: {} }] };
const cell = (r, c) => `#ed .sgx td[data-r="${r}"][data-c="${c}"]`;
const errs = [];
let kept = null;
try {
  { const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() }), p = s.page;
    const got = await p.evaluate((REF) => { const sh = REF.sheets.map((x) => ({ name: x.name, st: { name: x.name, rows: 20, cols: 8, cells: x.cells } }));
      return REF.cases.map((c) => { const v = SGE.evalFormula(sh[0].st, c[0].slice(1), sh); return v && v.err ? v.err : v; }); }, REF);
    REF.cases.forEach((c, i) => check(got[i] === c[1], `192a ${c[0]} = ${c[1]}`, got[i]));
    const g = await p.evaluate(() => {
      const mk = (cells) => ({ rows: 10, cols: 6, cells: Object.fromEntries(Object.entries(cells).map(([k, raw]) => [k, { raw }])) });
      const run = (a, b) => { const A = mk(a), B = mk(b), sh = [{ name: 'Sheet1', st: A }, { name: 'Bills', st: B }], [ga, gb] = SGE.evaluateAll(sh); const f = (v) => (v && v.err ? v.err : v); return { a: (r, c) => f(ga(r, c)), b: (r, c) => f(gb(r, c)), A, B, sh }; };
      const out = {};
      let x = run({ '0,0': '=Bills!A1' }, { '0,0': '=Sheet1!A1' }); out.circ = [x.a(0, 0), x.b(0, 0)];
      x = run({ '0,0': '=Nope!A1', '1,0': '=Bills!Z1', '2,0': '=Bills!', '3,0': '=SHEET()', '4,0': '=SHEETS()', '5,0': '=SHEET(Bills!A1)', '6,0': '=SHEET("bills")' }, {}); out.err = [0, 1, 2, 3, 4, 5, 6].map((r) => x.a(r, 0));
      x = run({ '0,0': '=Bills!A1:A3', '0,2': '=SUM(A1:A3)' }, { '0,0': '1', '1,0': '2', '2,0': '3' }); out.spill = [x.a(1, 0), x.a(2, 0), x.a(0, 2)];
      x = run({ '0,0': '=SUM(Bills!A1:A3)', '0,1': '=Bills!A2+1' }, { '0,0': '=SEQUENCE(3)' }); out.spillOther = [x.a(0, 0), x.a(0, 1), x.b(2, 0)];
      x = run({ '0,0': '=Bills!B1' }, { '0,0': '4', '0,1': '=A1*Sheet1!A2' , }); x.A.cells['1,0'] = { raw: '3' }; const h = SGE.evaluateAll(x.sh); out.chain = [h[0](0, 0), h[1](0, 1)];
      out.shift = SGE.shiftF('=Bills!A1+\'My s\'!$B$2+SUM(Bills!A:A)&"Bills!A1"', 1, 1);
      const me = (n) => n !== null && n.toLowerCase() === 'bills';
      out.ins = SGE.axisOp('=A2+Bills!A2+SUM(bills!A1:A3)+Other!A2', 'r', 0, 1, me);
      out.del = SGE.axisOp('=Bills!A1+SUM(Bills!A1:A3)+A1', 'r', 0, -1, me);
      out.own = SGE.axisOp('=A2+Bills!A2', 'r', 0, 1);
      out.ren = SGE.sheetRefs('=Bills!A1+SUM(bills!A:B)+Bills2!A1&"Bills!A1"', 'Bills', 'My bills');
      out.renQ = SGE.sheetRefs("='My bills'!A1:B2", 'My bills', 'Q1');
      out.gone = SGE.sheetRefs('=Bills!A1+SUM(Bills!A1:B2)+A1', 'Bills', null);
      out.goneEval = SGE.evalFormula(mk({}), out.gone.slice(1)).err;
      return out; });
    check(g.circ.join() === '#CIRC!,#CIRC!', '192b two sheets that read each other say #CIRC!', g.circ);
    check(JSON.stringify(g.err) === JSON.stringify(['#REF!', '#REF!', '#ERROR!', 1, 2, 2, 2]), '192b a sheet or cell that is not there, SHEET and SHEETS', JSON.stringify(g.err));
    check(JSON.stringify(g.spill) === JSON.stringify([2, 3, 6]), '192b a range from another sheet fills the cells below', JSON.stringify(g.spill));
    check(JSON.stringify(g.spillOther) === JSON.stringify([6, 3, 3]), '192b cells filled on the other sheet are read', JSON.stringify(g.spillOther));
    check(JSON.stringify(g.chain) === JSON.stringify([12, 12]), '192b there and back again', JSON.stringify(g.chain));
    check(g.shift === '=Bills!B2+\'My s\'!$B$2+SUM(Bills!B:B)&"Bills!A1"', '192b copying moves a reference and keeps its sheet', g.shift);
    check(g.ins === '=A2+Bills!A3+SUM(bills!A2:A4)+Other!A2', '192b a new row on Bills moves only what reads Bills', g.ins);
    check(g.del === '=#REF!+SUM(Bills!A1:A2)+A1', '192b a deleted row on Bills', g.del);
    check(g.own === '=A3+Bills!A2', '192b a new row on this sheet leaves other sheets’ references', g.own);
    check(g.ren === "='My bills'!A1+SUM('My bills'!A:B)+Bills2!A1&\"Bills!A1\"" && g.renQ === "='Q1'!A1:B2", '192b rename follows, quoted when the name needs it', g.ren + ' ' + g.renQ);
    check(g.gone === '=#REF!+SUM(#REF!)+A1' && g.goneEval === '#REF!', '192b a deleted sheet leaves #REF!', g.gone + ' ' + g.goneEval);
    errs.push(...s.errors); await s.close(); }
  for (const [W, H] of [[390, 844], [820, 1180], [1440, 900]]) {
    const db = seedDB(); db.articles[0].content = sheet(TWO);
    const s = await openApp({ viewport: { width: W, height: H }, db, hasTouch: W < 1200 }), p = s.page;
    await p.evaluate(() => { selArt('a1'); startEdit(); }); await p.waitForSelector(cell(0, 0));
    const tap = async (sel) => { await p.locator(sel).scrollIntoViewIfNeeded(); return W < 1200 ? p.locator(sel).tap() : p.click(sel); };
    const st = () => p.evaluate(() => JSON.parse(document.querySelector('#ed .sgx').getAttribute('data-sg')));
    const txt = (r, c) => p.textContent(cell(r, c));
    const type = async (r, c, v) => { await tap(cell(r, c)); await p.keyboard.type(v); await p.keyboard.press('Enter'); await p.waitForTimeout(80); };
    const go = async (i) => { await tap(`#ed .sg-tab[data-sh="${i}"]`); await p.waitForTimeout(60); };
    const menu = async (m) => { await tap('#ed .sg-tabm'); await tap(`#sg-menu [data-m="${m}"]`); await p.waitForTimeout(80); };
    await type(0, 1, '=Bills!A1*2'); await type(1, 1, '=SUM(Bills!A1:A3');
    check((await txt(0, 1)) === '10' && (await txt(1, 1)) === '5', `192c ${W}: typed on Sheet1, read from Bills (the bracket is closed for you)`, (await txt(0, 1)) + ' ' + (await txt(1, 1)));
    await go(1); await type(1, 0, '=Sheet1!A1+Sheet1!A2');
    check((await txt(1, 0)) === '30', `192c ${W}: and Bills reads Sheet1`, await txt(1, 0));
    await go(0); check((await txt(1, 1)) === '35', `192c ${W}: back on Sheet1 the total has moved on`, await txt(1, 1));
    await go(1); await menu('shRen'); await p.waitForSelector('#sg-shn'); await p.fill('#sg-shn', 'Home bills'); await tap('#sg-shok'); await p.waitForTimeout(100);
    let S = await st();
    check(S.cells['0,1'].raw === "='Home bills'!A1*2" && S.cells['1,1'].raw === "=SUM('Home bills'!A1:A3)", `192c ${W}: renaming the sheet changes the formulas`, JSON.stringify(S.cells));
    await tap(cell(0, 0)); await tap('#ed .sg-tb [data-a="rc"]'); await tap('#sg-menu [data-m="insRowA"]'); await p.waitForTimeout(100); S = await st();
    check(S.cells['0,1'].raw === "='Home bills'!A2*2" && S.cells['1,1'].raw === "=SUM('Home bills'!A2:A4)" && S.more[0].cells['2,0'].raw === '=Sheet1!A1+Sheet1!A2', `192c ${W}: a new row on that sheet: what reads it moves, its own formula to Sheet1 does not`, JSON.stringify([S.cells, S.more[0].cells]));
    await go(0); await tap(cell(0, 0)); await tap('#ed .sg-tb [data-a="rc"]'); await tap('#sg-menu [data-m="insRowA"]'); await p.waitForTimeout(100); S = await st();
    check(S.more[0].cells['2,0'].raw === '=Sheet1!A2+Sheet1!A3' && (await txt(1, 1)) === '10', `192c ${W}: a new row on Sheet1: the other sheet's formulas follow`, JSON.stringify(S.more[0].cells) + ' ' + (await txt(1, 1)));
    if (W === 1440) kept = await p.evaluate(() => { _flushEd(); return DB.articles.find((a) => a.id === 'a1').content; });
    await go(1); await menu('shDel'); await tap('#sg-shok'); await p.waitForTimeout(100); S = await st();
    check(S.cells['1,1'].raw === '=#REF!*2' && (await txt(1, 1)) === '#REF!' && !S.more, `192c ${W}: deleting the sheet leaves #REF!`, JSON.stringify(S.cells));
    await tap('#ed .sg-tb [data-a="undo"]'); await p.waitForTimeout(100); await go(0);
    check((await txt(1, 1)) === '10', `192c ${W}: ↶ brings the sheet and the formulas back`, await txt(1, 1));
    errs.push(...s.errors); await s.close();
  }
  /* 192d — the build before this one edits a table that reads another sheet */
  { const old = execSync('git show 99b467c:index.html', { maxBuffer: 1e8 });
    const db = seedDB();
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db, initScript: () => { try { navigator.serviceWorker.register = () => new Promise(() => {}); } catch {} } }), p = s.page;
    await s.ctx.route((u) => u.pathname === '/' || u.pathname === '/index.html', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: old }));
    await p.reload(); await p.waitForFunction(() => window.__appBooted === true && !!document.getElementById('tree'));
    await p.evaluate((c) => { DB.articles.find((a) => a.id === 'a1').content = c; selArt('a1'); startEdit(); }, kept); await p.waitForSelector(cell(0, 0));
    const ver = await p.evaluate(() => document.querySelector('meta[name="app-version"]').content);
    await p.click(cell(0, 2)); await p.keyboard.type('old build'); await p.keyboard.press('Enter'); await p.waitForTimeout(100);
    const S = await p.evaluate(() => JSON.parse(document.querySelector('#ed .sgx').getAttribute('data-sg')));
    check(ver === '07.04' && S.cells['0,2'].raw === 'old build' && S.cells['1,1'].raw === "='Home bills'!A2*2" && S.more[0].cells['2,0'].raw === '=Sheet1!A2+Sheet1!A3', '192d the previous build keeps the formulas as typed', ver + ' ' + JSON.stringify(S));
    errs.push(...s.errors); await s.close(); }
} catch (e) { check(false, 'the check ran to the end', e.stack); }
const bad = errs.filter((e) => !/ERR_TUNNEL|ERR_FILE_NOT_FOUND|Failed to load resource/.test(e)); check(!bad.length, 'no page errors', bad.join(' | '));
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);
