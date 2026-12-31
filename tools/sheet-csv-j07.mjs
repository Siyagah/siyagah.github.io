#!/usr/bin/env node
/* tools/sheet-csv-j07.mjs — v07.01, J07 (block 188): whole columns and rows in a table's formulas, CSV files in and out, dates that do not exist.
   188a the engine; 188b real typing and taps; 188c a real file opened through the button; 188d a real download, and the same file opened again; 188e refusals.
   node tools/sheet-csv-j07.mjs */
import { readFileSync } from 'node:fs';
import { seedDB, openApp } from './harness.mjs';
const results = []; const check = (ok, label, detail) => { results.push(!!ok); console.log(`${ok ? '  ok  ' : ' FAIL '} ${label}${detail !== undefined && !ok ? '\n         ' + String(detail).slice(0, 700) : ''}`); };
const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const C = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [(+k.slice(1) - 1) + ',' + (k.charCodeAt(0) - 65), { raw: v }]));
const sheet = (cells, extra = {}) => '<p>Before</p><div class="sgx" contenteditable="false" data-sg="' + esc(JSON.stringify({ v: 1, rows: 8, cols: 5, cells, colW: {}, ...extra })) + '"><table class="sg-static"><tbody><tr><td>old</td></tr></tbody></table></div><p>After</p>';
const cell = (r, c) => `#ed .sgx td[data-r="${r}"][data-c="${c}"]`;
const errs = [];
try {
  { const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() });
    const g = await s.page.evaluate((cells) => { const st = { rows: 8, cols: 5, cells, colW: {} }, f = (x) => { const v = SGE.evalFormula(st, x); return v && v.err ? v.err : v; };
      const big = { rows: 500, cols: 20, cells: {} }; for (let r = 0; r < 500; r++) for (let c = 0; c < 20; c++) big.cells[r + ',' + c] = { raw: c < 10 ? String(r) : '=SUM(' + SGE.colName(c - 10) + ':' + SGE.colName(c - 10) + ')+' + r }; const t0 = performance.now(), gg = SGE.evaluate(big); for (let r = 0; r < 500; r++) for (let c = 0; c < 20; c++) gg(r, c);
      return { v: ['SUM(A:A)', 'SUM($A:$B)', 'SUM(B:A)', 'SUM(2:2)', 'SUM(1:3)', 'COUNTIF(C:C,"x")', 'SUMIF(C:C,"x",A:A)', 'VLOOKUP(3,A:B,2,0)', 'XLOOKUP("y",C:C,A:A)', 'ROWS(A:A)', 'COLUMNS(1:1)', 'SUM(INDIRECT("A:A"))', 'SUM(OFFSET(A:A,0,1))', 'INDEX(B:B,2)', 'SUM(ZZ:ZZ)', '"A:A"', 'SUBTOTAL(9,A:A)', 'SUM(A:A5)'].map(f),
        ax: [['c', 0, 1], ['c', 1, 1], ['c', 0, -1], ['c', 1, -1], ['r', 0, 3], ['r', 0, -1]].map((a) => SGE.axisOp('=SUM(A:$B)+SUM(2:$3)+A1&"A:A"', ...a)), sh: [SGE.shiftF('=SUM(A:$B)+SUM(2:$3)', 1, 1), SGE.shiftF('=SUM(A:A)', 0, -1)], big: performance.now() - t0,
        d: ['12/31/2026', '31/2/2026', '2026-02-30', '29/2/2028', '31/12/2026', '2026-12-31'].map((x) => typeof SGE.literal(x)),
        raw: ['0412 345 678', '0412345678', '+61412345678', '4111111111111111111', '12E5', '0.5', '-0.5', '09:30', '01/02/2026', "'hi", '1,234.50', 'a\nb', ''].map(_csvRaw),
        ps: ['a,b\r\n1,"x, ""y"""\r\n', 'a;b;c\n1,5;2;3\n', 'a\tb\n1\t2', '\uFEFFsep=;\na;b', '"two\nlines",z\n\n\n', 'a,b,\n,,'].map(_csvParse) }; }, C({ A1: '1', A2: '2', A3: '3', B1: '10', B2: '20', B3: '30', C1: 'x', C2: 'y', C3: 'x' }));
    const want = [6, 66, 66, 22, 66, 2, 4, 30, 2, 8, 5, 6, 60, 20, '#REF!', 'A:A', 6, '#ERROR!'];
    check(JSON.stringify(g.v) === JSON.stringify(want), '188a 18 whole-column and whole-row formulas', JSON.stringify(g.v));
    check(g.ax.join('\n') === ['=SUM(B:$C)+SUM(2:$3)+B1&"A:A"', '=SUM(A:$C)+SUM(2:$3)+A1&"A:A"', '=SUM(A:$A)+SUM(2:$3)+#REF!&"A:A"', '=SUM(A:$A)+SUM(2:$3)+A1&"A:A"', '=SUM(A:$B)+SUM(5:$6)+A4&"A:A"', '=SUM(A:$B)+SUM(1:$2)+#REF!&"A:A"'].join('\n'), '188a inserting or deleting a row or column keeps them pointing at the same cells', g.ax.join('\n'));
    check(g.sh.join() === '=SUM(B:$B)+SUM(3:$3),=SUM(#REF!)', '188a a copied formula moves them, $ holds them', g.sh.join()); check(g.big < 6000, '188a 5,000 whole-column totals over 500 rows stay quick', Math.round(g.big) + ' ms');
    check(g.d.join() === 'string,string,string,number,number,number', '188a a date that does not exist stays text; real ones are dates', g.d.join());
    check(JSON.stringify(g.raw) === JSON.stringify(["'0412 345 678", "'0412345678", "'+61412345678", "'4111111111111111111", "'12E5", '0.5', '-0.5', '09:30', '01/02/2026', "''hi", '1,234.50', 'a b', '']), '188a phone numbers, card numbers and codes are kept as text', JSON.stringify(g.raw));
    check(JSON.stringify(g.ps) === JSON.stringify([[['a', 'b'], ['1', 'x, "y"']], [['a', 'b', 'c'], ['1,5', '2', '3']], [['a', 'b'], ['1', '2']], [['a', 'b']], [['two\nlines', 'z']], [['a', 'b', '']]]), '188a quotes, semicolons, tabs, sep= and blank last lines are read', JSON.stringify(g.ps));
    errs.push(...s.errors); await s.close(); }
  for (const [W, H] of [[390, 844], [820, 1180], [1440, 900]]) {
    const db = seedDB(); db.articles[0].title = 'Bills: 2026/27'; db.articles[0].content = sheet(C({ A1: '1', A2: '2', A3: '3', B1: '10', D1: 'keep' }));
    const s = await openApp({ viewport: { width: W, height: H }, db, hasTouch: W < 1200 }), p = s.page;
    await p.evaluate(() => { selArt('a1'); startEdit(); }); await p.waitForSelector(cell(0, 0));
    const txt = (r, c) => p.textContent(cell(r, c)), st = () => p.evaluate(() => document.querySelector('#ed .sgx')._sg.state());
    const tap = (sel) => W < 1200 ? p.locator(sel).tap() : p.click(sel);
    await p.click(cell(4, 2)); await p.keyboard.type('=SUM('); await tap('#ed .sgx th.sg-ch[data-c="0"]'); await p.waitForTimeout(60); const mid = await p.evaluate(() => { const e = document.querySelector('#ed .sg-ced'); return e.hidden ? document.querySelector('#ed .sg-fx').value : e.value; });
    await p.keyboard.type(')'); await p.keyboard.press('Enter'); await p.waitForTimeout(80);
    check(mid === '=SUM(A:A' && (await txt(4, 2)) === '6', `188b ${W}: tapping the letter A while typing a formula puts A:A in it, and it adds the column`, mid + ' → ' + (await txt(4, 2)));
    await p.click(cell(5, 0)); await p.keyboard.type('4'); await p.keyboard.press('Enter'); await p.waitForTimeout(80); check((await txt(4, 2)) === '10', `188b ${W}: a number added lower down counts at once`, await txt(4, 2));
    if (W === 1440) { await p.click(cell(4, 3)); await p.keyboard.type('=COUNT('); const a = await p.locator('#ed .sgx th.sg-rh[data-r="0"]').boundingBox(), b = await p.locator('#ed .sgx th.sg-rh[data-r="1"]').boundingBox(); await p.mouse.move(a.x + 9, a.y + 9); await p.mouse.down(); await p.mouse.move(b.x + 9, b.y + 9, { steps: 3 }); await p.mouse.up(); await p.keyboard.type(')'); await p.keyboard.press('Enter'); await p.waitForTimeout(80);
      const f = (await st()).cells['4,3']; check(f && f.raw === '=COUNT(1:2)' && (await txt(4, 3)) === '3', '188b 1440: dragging over two row numbers puts 1:2 in it', JSON.stringify(f)); await p.click(cell(4, 3)); await p.keyboard.press('Delete'); }
    const said = () => p.evaluate(() => window.__said || '');
    await p.evaluate(() => { const o = toast; toast = (m, ...a) => { window.__said = m; return o(m, ...a); }; });
    /* 188c — a real file through the real button */
    const csv = (f) => ({ name: 'bank.csv', mimeType: 'text/csv', buffer: Buffer.isBuffer(f) ? f : Buffer.from(f) });
    const open = async (f) => { await p.locator('#ed .sg-tb [data-a="csv"]').scrollIntoViewIfNeeded(); await tap('#ed .sg-tb [data-a="csv"]'); const box = await p.locator('#sg-menu').boundingBox(); const [ch] = await Promise.all([p.waitForEvent('filechooser'), tap('#sg-menu [data-m="csvOpen"]')]); await ch.setFiles(csv(f)); await p.waitForTimeout(400); return box; };
    await p.click(cell(1, 3)); const box = await open('Date,Payee,Phone,Amount\r\n31/12/2026,"Smith, Jo",0412345678,"$1,250.00"\r\n12/31/2026,"He said ""hi""",,-3.5\r\n' + Array.from({ length: 10 }, (_, i) => `1/1/2027,p${i},x,${i}\r\n`).join(''));
    let S = await st(); const rd = async (r) => { const o = []; for (let c = 3; c < 7; c++) o.push(await txt(r, c)); return o.join('|'); };
    check(box.x >= 0 && box.x + box.width <= W && box.y >= 0 && box.y + box.height <= H, `188c ${W}: the CSV menu is on the screen`, JSON.stringify(box));
    check(S.rows === 14 && S.cols === 7 && (await rd(2)) === '31/12/2026|Smith, Jo|0412345678|$1,250.00' && (await rd(3)) === '12/31/2026|He said "hi"||-3.5', `188c ${W}: a CSV file opens from the selected cell, the table grows to fit it`, [S.rows, S.cols, await rd(2), await rd(3)].join(' · '));
    check((await txt(0, 3)) === 'keep' && (await txt(4, 2)) === '10', `188c ${W}: the rest of the table is untouched`, (await txt(0, 3)) + ' ' + (await txt(4, 2)));
    await p.evaluate(() => { _flushEd && _flushEd(); }); const saved = await p.evaluate(() => { const d = document.createElement('div'); d.innerHTML = DB.articles.find((a) => a.id === 'a1').content; return { t: d.textContent, live: !!d.querySelector('.sg-ui,.sg-csvin') }; }); check(/Smith, Jo/.test(saved.t) && !saved.live, `188c ${W}: it is saved in the note, with no controls in it`, JSON.stringify(saved).slice(0, 200));
    /* 188d — save, then open the saved file in an empty place */
    const save = async () => { await tap('#ed .sg-tb [data-a="csv"]'); const [dl] = await Promise.all([p.waitForEvent('download'), tap('#sg-menu [data-m="csvSave"]')]); return { n: dl.suggestedFilename(), t: readFileSync(await dl.path(), 'utf8') }; };
    const f1 = await save(); check(f1.n === 'Bills 2026 27.csv' && f1.t.charCodeAt(0) === 0xFEFF && f1.t.includes('31/12/2026,"Smith, Jo",0412345678,"$1,250.00"\r\n') && f1.t.includes('"He said ""hi"""'), `188d ${W}: Save as CSV downloads the table under the note's name`, f1.n + '\n' + f1.t.slice(0, 300));
    await p.evaluate(() => { const sg = document.querySelector('#ed .sgx')._sg; }); await p.click(cell(0, 0)); await p.keyboard.press('Control+a'); await p.keyboard.press('Delete'); await p.click(cell(0, 0)); await open(f1.t); const f2 = await save(); check(f2.t === f1.t, `188d ${W}: the saved file opens again and saves the same, byte for byte`, f2.t.slice(0, 300));
    /* 188e — undo, limits, refusals */
    await p.click(cell(0, 0)); const b4 = JSON.stringify(await st()); await open('new\n'); check((await txt(0, 0)) === 'new' && /1 filled cell was replaced/.test(await said()), `188e ${W}: opening over a filled cell says so`, await said()); await tap('#ed .sg-tb [data-a="undo"]'); check(JSON.stringify(await st()) === b4, `188e ${W}: ↶ brings the table back exactly`);
    await open(Array.from({ length: 700 }, (_, i) => 'r' + i).join('\n')); S = await st(); check(S.rows === 500 && S.cells['499,0'].raw === 'r499' && /Only the first 500 of 700 rows/.test(await said()), `188e ${W}: a file of 700 rows fills the 500 a table can hold and says so`, S.rows + ' ' + (await said())); await tap('#ed .sg-tb [data-a="undo"]');
    await open(Buffer.from([0x63, 0x61, 0x66, 0xE9, 0x0A])); check((await txt(0, 0)) === 'café', `188e ${W}: a file from an older Excel (Windows alphabet) reads right`, await txt(0, 0)); await tap('#ed .sg-tb [data-a="undo"]');
    /* v07.08: a file that starts like a zip is now read as Excel, whatever its name, so the broken one here says it cannot be read */
    const b5 = JSON.stringify(await st()); await open(Buffer.from('PK\x03\x04\x00\x00\x00zip')); check(JSON.stringify(await st()) === b5 && /could not be read/.test(await said()), `188e ${W}: a broken .xlsx renamed to .csv is refused, with the reason, and changes nothing`, await said());
    check((await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && !document.querySelector('.sg-csvin'))), `188e ${W}: no sideways scroll, nothing left behind`);
    /* 188f — the read view: a right click (a long press) saves too */
    await p.evaluate(() => { saveArt(); }); await p.waitForSelector('#p3c .sgx .sg-ui.sg-read'); await p.locator('#p3c .sgx td[data-r="1"][data-c="1"]').click({ button: 'right' });
    const [d3] = await Promise.all([p.waitForEvent('download'), tap('#sg-menu [data-m="csvSave"]')]); check(readFileSync(await d3.path(), 'utf8') === f1.t && !(await p.$('#sg-menu [data-m="csvOpen"]')), `188f ${W}: the read view saves the same file, and offers no way to change the table`);
    errs.push(...s.errors); await s.close();
  }
  check(errs.length === 0, '188 no page errors', errs.slice(0, 3).join(' | '));
} catch (e) { check(false, '188 threw: ' + String(e && e.stack || e).slice(0, 600)); }
console.log(`${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);
