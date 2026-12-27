#!/usr/bin/env node
/* tools/sheet-functions-j07.mjs — v06.30, J07 (block 185): Excel's functions in a note's table. The owner, 27 Dec 2026: "Enable all the standard functions of MS excel
   in the note pane." 185a: 350+ formulas give the answer LibreOffice Calc gave (sheet-functions-j07.json: an independent engine, not our own numbers). 185b: the
   newer array functions, which that LibreOffice lacks, against Excel's documented behaviour. 185c–g: the real grid, typed into, at 390 / 820 / 1440.
   node tools/sheet-functions-j07.mjs */
import { readFileSync } from 'node:fs';
import { seedDB, openApp } from './harness.mjs';
const results = []; const check = (ok, label, detail) => { results.push(!!ok); console.log(`${ok ? '  ok  ' : ' FAIL '} ${label}${detail !== undefined && !ok ? '\n         ' + String(detail).slice(0, 700) : ''}`); };
const REF = JSON.parse(readFileSync(new URL('./sheet-functions-j07.json', import.meta.url), 'utf8'));
const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const sheet = (cells, extra = {}) => '<p>Before</p><div class="sgx" contenteditable="false" data-sg="' + esc(JSON.stringify({ v: 1, rows: 10, cols: 6, cells, colW: {}, ...extra })) + '"><table class="sg-static"><tbody><tr><td>old</td></tr></tbody></table></div><p>After</p>';
const C = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [(+k.slice(1) - 1) + ',' + (k.charCodeAt(0) - 65), { raw: v }]));
const cell = (r, c) => `#ed .sgx td[data-r="${r}"][data-c="${c}"]`;
const ST = { rows: 20, cols: 10, cells: C({ A1: '1', B1: 'x', A2: '3', B2: 'y', A3: '3', B3: 'x', A4: '5', B4: 'z', A5: '4', B5: 'x' }) };
const ARR = {
  'SEQUENCE(2,3)': [[1, 2, 3], [4, 5, 6]], 'FILTER(A1:B5,B1:B5="x")': [[1, 'x'], [3, 'x'], [4, 'x']], 'FILTER(A1:A5,A1:A5>9,"none")': [['none']], 'FILTER(A1:A5,A1:A5>9)': [['#CALC!']],
  'SORT(A1:B5,1,-1)': [[5, 'z'], [4, 'x'], [3, 'y'], [3, 'x'], [1, 'x']], 'SORTBY(B1:B5,A1:A5,-1)': [['z'], ['x'], ['y'], ['x'], ['x']], 'UNIQUE(A1:A5)': [[1], [3], [5], [4]], 'UNIQUE(A1:A5,,TRUE)': [[1], [5], [4]],
  'TRANSPOSE(A1:B2)': [[1, 3], ['x', 'y']], 'TAKE(A1:B5,-2)': [[5, 'z'], [4, 'x']], 'DROP(A1:B5,3,1)': [['z'], ['x']], 'CHOOSECOLS(A1:B2,2,1)': [['x', 1], ['y', 3]], 'HSTACK(A1:A2,B1:B2)': [[1, 'x'], [3, 'y']], 'TOROW(A1:B2)': [[1, 'x', 3, 'y']],
  'WRAPROWS({1,2,3},2,0)': [[1, 2], [3, 0]], 'LET(x,5,y,x*2,x+y)': [[15]], 'LAMBDA(x,y,x*y)(3,4)': [[12]], 'LET(f,LAMBDA(n,n*n),f(6))': [[36]], 'MAP(A1:A3,LAMBDA(v,v^2))': [[1], [9], [9]], 'REDUCE(0,A1:A5,LAMBDA(a,v,a+v))': [[16]],
  'SCAN(0,A1:A5,LAMBDA(a,v,a+v))': [[1], [4], [7], [12], [16]], 'BYROW({1,2;3,4},LAMBDA(r,SUM(r)))': [[3], [7]], 'BYCOL({1,2;3,4},LAMBDA(c,MAX(c)))': [[3, 4]], 'MAKEARRAY(2,2,LAMBDA(r,c,r*10+c))': [[11, 12], [21, 22]],
  'TEXTSPLIT("a,b;c",",",";")': [['a', 'b'], ['c', '#N/A']], 'TEXTBEFORE("ab-cd-ef","-",-1)': [['ab-cd']], 'TEXTAFTER("ab-cd-ef","-",2)': [['ef']], 'REGEXEXTRACT("tel 0412 99","\\d+",1)': [['0412'], ['99']], 'REGEXREPLACE("a1b2","\\d","#")': [['a#b#']],
  'XLOOKUP("z",B1:B5,A1:B5)': [[5, 'z']], 'XLOOKUP("x",B1:B5,A1:A5,,0,-1)': [[4]], 'IF(A1:A5>3,"big","small")': [['small'], ['small'], ['small'], ['big'], ['big']], 'COUNTIF(B1:B5,{"x","y"})': [[3, 1]], 'MODE.MULT({1,1,2,2,3})': [[1], [2]],
  'DURATION(43282,54058,0.08,0.09,2,1)': [[10.919145281591927]], 'BINOM.DIST.RANGE(60,0.75,45,50)': [[0.52362979347189]], 'ACCRINT(39508,39691,39569,0.1,1000,2,0)': [[16.666666666666664]], 'AGGREGATE(14,6,A1:A5,2)': [[4]], '"9:30"+0': [[0.3958333333333333]], 'constructor(1)': [['#NAME?']],
};
const errs = [];
try {
  /* 185a, 185b */
  {
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
    const got = await s.page.evaluate(({ REF, ST, A }) => { const f = (v) => (v && v.err ? v.err : v), t0 = performance.now(); const a = REF.cases.map((c) => f(SGE.evalFormula(REF.st, c[0]))), b = A.map((k) => SGE.evalArray(ST, k).map((r) => r.map(f)));
      const big = { rows: 500, cols: 20, cells: {} }; for (let r = 0; r < 500; r++) for (let c = 0; c < 20; c++) big.cells[r + ',' + c] = { raw: c ? '=A' + (r + 1) + '*2+' + c : String(r) }; const t1 = performance.now(); const g = SGE.evaluate(big); for (let r = 0; r < 500; r++) for (let c = 0; c < 20; c++) g(r, c);
      const no = Object.keys(SGE.FN).filter((k) => !SGE.FN[k].desc || !SGE.FN[k].cat); return { a, b, n: Object.keys(SGE.FN).length, no, big: performance.now() - t1 }; }, { REF, ST, A: Object.keys(ARR) });
    const same = (x, y) => { const n = (v) => (typeof v === 'boolean' ? +v : v); x = n(x); y = n(y); return typeof x === 'number' && typeof y === 'number' ? Math.abs(x - y) <= 1e-8 * Math.max(1, Math.abs(y)) : String(x) === String(y); };
    const bad = REF.cases.map((c, i) => [c[0], c[1], got.a[i]]).filter((x) => !same(x[2], x[1]));
    check(REF.cases.length >= 350 && !bad.length, `185a ${REF.cases.length} formulas give LibreOffice Calc's answers`, bad.slice(0, 8).map((x) => `${x[0]}: ${x[2]} want ${x[1]}`).join(' · '));
    const badA = Object.entries(ARR).map(([k, w], i) => [k, w, got.b[i]]).filter(([, w, g]) => g.length !== w.length || !w.every((r, i) => r.length === g[i].length && r.every((v, j) => same(g[i][j], v))));
    check(!badA.length, `185b ${Object.keys(ARR).length} array, LAMBDA and newer functions give Excel's answers`, badA.map((x) => `${x[0]}: ${JSON.stringify(x[2])}`).join(' · '));
    check(got.n >= 480 && !got.no.length, `185b the library carries ${got.n} functions, each with a description`, got.no.join(' '));
    check(got.big < 1500, '185b 9,500 formulas are worked out in under 1.5 s', Math.round(got.big) + ' ms');
    errs.push(...s.errors); await s.close();
  }
  for (const [W, H] of [[390, 844], [820, 1180], [1440, 900]]) {
    const db = seedDB(); db.articles[0].content = sheet(C({ A1: '3', A2: '1', A3: '2', E1: 'Name', E2: 'x', E3: 'y', E4: 'x', F1: 'N', F2: '10', F3: '20', F4: '30' }), { flt: { r: 0, c1: 4, c2: 5, hide: { 4: ['y'] } } });
    const s = await openApp({ viewport: { width: W, height: H }, db }), p = s.page;
    await p.evaluate(() => { selArt('a1'); startEdit(); }); await p.waitForSelector(cell(0, 0));
    const type = async (r, c, t) => { await p.click(cell(r, c)); await p.keyboard.type(t); await p.keyboard.press('Enter'); await p.waitForTimeout(80); };
    const txt = (r, c) => p.textContent(cell(r, c));
    await type(0, 1, '=SORT(A1:A3)');
    const sp = [await txt(0, 1), await txt(1, 1), await txt(2, 1)];
    check(sp.join() === '1,2,3', `185c ${W}: a typed =SORT(A1:A3) fills the three cells below it`, sp.join());
    await type(0, 2, '=SUM(B1#)'); check((await txt(0, 2)) === '6', `185c ${W}: =SUM(B1#) adds the whole result`, await txt(0, 2));
    await type(0, 0, '9'); const sp2 = [await txt(0, 1), await txt(2, 1), await txt(0, 2)]; check(sp2.join() === '1,9,12', `185c ${W}: changing a source cell updates them all`, sp2.join());
    await type(1, 1, 'in the way'); const blk = [await txt(0, 1), await p.getAttribute(cell(0, 1), 'title')];
    check(blk[0] === '#SPILL!' && /empty cells/.test(blk[1]) && (await txt(1, 1)) === 'in the way', `185d ${W}: a filled cell in the way is never overwritten; the formula says why`, blk.join(' | '));
    await p.click(cell(1, 1)); await p.keyboard.press('Delete'); await p.waitForTimeout(80); check((await txt(2, 1)) === '9', `185d ${W}: clearing it brings the results back`, await txt(2, 1));
    await type(6, 2, '=SUBTOTAL(9,F2:F4)'); check((await txt(6, 2)) === '40', `185e ${W}: SUBTOTAL adds only the rows the filter shows (10 + 30)`, await txt(6, 2));
    await type(7, 2, '=EDATE(DATE(2026,1,31),1)'); check((await txt(7, 2)) === '28/02/2026', `185e ${W}: a date formula shows as a date`, await txt(7, 2));
    const fx = p.locator('#ed .sgx button[data-a="fn"], #ed .sgx [title*="unction"]').filter({ visible: true }).first(); await fx.click(); await p.waitForTimeout(150);
    await p.locator('#sg-fnp .sg-fnq').fill('xirr'); await p.waitForTimeout(100);
    const pan = await p.evaluate(() => { const e = document.getElementById('sg-fnp'), r = e.getBoundingClientRect(); return { on: !e.hidden, l: r.left, r: r.right, t: r.top, b: r.bottom, w: innerWidth, h: innerHeight, n: e.querySelectorAll('.sg-fi').length, x: !!e.querySelector('[data-fn="XIRR"]') }; });
    check(pan.on && pan.x && pan.l >= 0 && pan.r <= pan.w + 1 && pan.t >= 0 && pan.b <= pan.h + 1, `185f ${W}: the function list opens, finds XIRR and fits the screen`, JSON.stringify(pan));
    await p.locator('#sg-fnp .sg-fnq').fill('bessel'); await p.waitForTimeout(100); check((await p.locator('#sg-fnp .sg-fi').count()) === 4 && (await p.locator('#sg-fnp h4').textContent()) === 'Engineering', `185f ${W}: the new groups are in the list`);
    await p.locator('#sg-fnp .sg-fnx').click();
    await p.evaluate(() => { _flushEd(); persist(); }); const c = await p.evaluate(() => DB.articles.find((a) => a.id === 'a1').content);
    const snap = await p.evaluate((h) => { const d = document.createElement('div'); d.innerHTML = h; return [...d.querySelectorAll('.sg-static tr')].map((r) => r.cells[1] && r.cells[1].textContent).slice(0, 3).join(); }, c);
    check(snap === '1,2,9' && !/sg-ui/.test(c), `185g ${W}: the saved note's picture of the table holds the filled cells`, snap);
    const data = await p.evaluate((h) => { const d = document.createElement('div'); d.innerHTML = h; return JSON.parse(d.querySelector('.sgx').getAttribute('data-sg')).cells; }, c);
    check(!data['1,1'] && !data['2,1'] && data['0,1'].raw === '=SORT(A1:A3)', `185g ${W}: only the formula is stored, never its filled cells`, JSON.stringify(data['1,1']));
    errs.push(...s.errors); await s.close();
  }
} catch (e) { check(false, 'threw: ' + String((e && e.stack) || e).split('\n').slice(0, 4).join(' | ')); }
check(!errs.length, '185h no page errors', [...new Set(errs)].slice(0, 3).join(' · '));
const f = results.filter((x) => !x).length; console.log(`\n${results.length - f}/${results.length} passed${f ? ', ' + f + ' FAILED' : ''}`); process.exit(f ? 1 : 0);
