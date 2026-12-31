#!/usr/bin/env node
/* tools/sheet-xlsx-j07.mjs — v07.08, J07 (block 194): Excel files (.xlsx) in and out of a table in a note, through the real button.
   The workbook opened is made by openpyxl, and by LibreOffice saving it again; the file Siyagah saves is read by both. Where neither program is
   installed, the file is made by Siyagah itself (round trip only) and the run says so.
   node tools/sheet-xlsx-j07.mjs */
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seedDB, openApp } from './harness.mjs';
const results = []; const check = (ok, label, detail) => { results.push(!!ok); console.log(`${ok ? '  ok  ' : ' FAIL '} ${label}${detail !== undefined && !ok ? '\n         ' + String(detail).slice(0, 700) : ''}`); };
const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const sheet = (st) => '<p>Before</p><div class="sgx" contenteditable="false" data-sg="' + esc(JSON.stringify({ v: 1, rows: 8, cols: 5, colW: {}, ...st })) + '"><table class="sg-static"><tbody><tr><td>old</td></tr></tbody></table></div><p>After</p>';
const dir = mkdtempSync(join(tmpdir(), 'xlsx-'));
const PY = new URL('./sheet-xlsx-j07.py', import.meta.url).pathname;
const py = (...a) => spawnSync('python3', ['-I', PY, ...a], { encoding: 'utf8' });
const hasPy = py('make', join(dir, 'made.xlsx')).status === 0;
const hasLO = hasPy && spawnSync('soffice', ['--version']).status === 0;
const lo = (from, to, out) => { spawnSync('soffice', ['--headless', '-env:UserInstallation=file://' + join(dir, 'lo'), '--convert-to', to, '--outdir', out, from], { timeout: 120000 }); };
if (!hasPy) console.log('  --   openpyxl is not installed here: the outside-program checks are skipped');
if (!hasLO) console.log('  --   LibreOffice is not installed here: its checks are skipped');
const errs = [];
try {
  for (const [W, H] of [[390, 844], [820, 1180], [1440, 900]]) {
    const db = seedDB(); db.articles[0].title = 'Bills: 2026/27'; db.articles[0].content = sheet({ cells: {} });
    const s = await openApp({ viewport: { width: W, height: H }, db, hasTouch: W < 1200 }), p = s.page;
    await p.evaluate(() => { selArt('a1'); startEdit(); }); await p.waitForSelector('#ed .sgx td[data-r="0"][data-c="0"]');
    await p.evaluate(() => { const o = toast; toast = (m, ...a) => { window.__said = m; return o(m, ...a); }; });
    const said = () => p.evaluate(() => window.__said || '');
    /* the whole table as the note holds it (state() is only the open sheet) */
    const st = () => p.evaluate(() => JSON.parse(document.querySelector('#ed .sgx').getAttribute('data-sg')));
    const tap = (sel) => W < 1200 ? p.locator(sel).tap() : p.click(sel);
    const menu = async (m) => { await p.locator('#ed .sg-tb [data-a="csv"]').scrollIntoViewIfNeeded(); await tap('#ed .sg-tb [data-a="csv"]'); };
    const open = async (buf, name = 'book.xlsx') => { await menu(); const [ch] = await Promise.all([p.waitForEvent('filechooser'), tap('#sg-menu [data-m="csvOpen"]')]); await ch.setFiles({ name, mimeType: 'application/octet-stream', buffer: buf }); await p.waitForTimeout(700); };
    const save = async () => { await menu(); const [dl] = await Promise.all([p.waitForEvent('download'), tap('#sg-menu [data-m="xlsxSave"]')]); return { n: dl.suggestedFilename(), b: readFileSync(await dl.path()) }; };
    if (W === 390) { await menu(); const box = await p.locator('#sg-menu').boundingBox(); check(box.x >= 0 && box.x + box.width <= W && box.y + box.height <= H && await p.locator('#sg-menu button').count() === 3, '194a 390: the File menu holds open, save Excel and save CSV, on the screen', JSON.stringify(box)); await p.keyboard.press('Escape'); await p.click('#ed .sgx td[data-r="7"][data-c="4"]'); }
    let made;
    if (hasPy) made = readFileSync(join(dir, 'made.xlsx'));
    else made = Buffer.from(await p.evaluate(async () => { const o = await _xlsxWrite([{ name: 'Money', st: { rows: 8, cols: 5, colW: {}, cells: { '0,0': { raw: 'Item' } } } }]); return Array.from(new Uint8Array(await o.blob.arrayBuffer())); }));
    const files = [['openpyxl', made]];
    if (hasLO && W === 1440) { const o = join(dir, 'lo-out'); lo(join(dir, 'made.xlsx'), 'xlsx', o); if (existsSync(join(o, 'made.xlsx'))) files.push(['LibreOffice', readFileSync(join(o, 'made.xlsx'))]); else check(false, '194 LibreOffice saved the workbook again'); }
    for (const [who, buf] of hasPy ? files : []) {
      const tag = `194b ${W} ${who}:`;
      await p.evaluate(() => { const sg = document.querySelector('#ed .sgx')._sg; });
      if (who !== 'openpyxl') { await p.evaluate(() => { const el = document.querySelector('#ed .sgx'); el._sg.destroy(); el.setAttribute('data-sg', JSON.stringify({ v: 1, rows: 8, cols: 5, cells: {}, colW: {} })); el.innerHTML = '<table class="sg-static"></table>'; _edColInit(document.getElementById('ed')); }); await p.waitForSelector('#ed .sgx td[data-r="0"][data-c="0"]'); }
      await open(buf);
      const S = await st(), all = [S].concat(S.more || []), c = (k) => S.cells[k] || {};
      check(all.map((x) => x.name).join('|') === 'Money|Other|My list', `${tag} the three sheets arrive with their names`, JSON.stringify(all.map((x) => x.name)) + ' ' + (await said()));
      check(c('1,1').raw === '1250.5' && c('1,1').fmt === 'currency' && c('1,4').fmt === 'percent' && c('2,1').fmt === 'int' && c('1,2').raw === '31/12/2026' && c('1,2').fmt === 'date', `${tag} money, percent, whole-number and date cells keep their kind`, JSON.stringify([c('1,1'), c('1,4'), c('2,1'), c('1,2')]));
      check(c('1,3').raw === "'0412" && c('2,3').raw === "'=not a formula" && c('6,0').raw === '9:30 pm' && c('6,1').raw === '9:30', `${tag} a code with a leading 0, text that looks like a formula and a time stay as they were`, JSON.stringify([c('1,3'), c('2,3'), c('6,0'), c('6,1')]));
      check(c('3,1').raw === '=SUM(B2:B3)' && c('3,2').raw === '=Other!A1*2' && c('9,0').raw === '=XLOOKUP("Food",A2:A3,B2:B3)' && c('9,2').raw === '=B8*2', `${tag} formulas arrive as formulas`, JSON.stringify([c('3,1'), c('3,2'), c('9,0'), c('9,2')]));
      check(c('0,0').b === 1 && c('1,0').i === 1 && c('0,1').al === 'c' && /^#FFF2CC$/i.test(c('0,1').bg) && c('3,0').bd === 'tb' && c('0,0').bg && c('0,0').bg !== '#1F3864', `${tag} bold, italic, centring, borders and fills; a dark fill is lightened`, JSON.stringify([c('0,0'), c('1,0'), c('0,1'), c('3,0')]));
      check(JSON.stringify(S.mg) === '[[5,0,5,2]]' && S.frz === 1 && S.colW[0] > 150, `${tag} the merged cells, the frozen row and the wide column`, JSON.stringify([S.mg, S.frz, S.colW]));
      const shown = await p.evaluate(() => { const sg = document.querySelector('#ed .sgx'); return ['3,1', '3,2', '3,3', '8,0', '8,4', '9,0'].map((k) => { const [r, col] = k.split(','); return sg.querySelector(`td[data-r="${r}"][data-c="${col}"]`).textContent; }); });
      check(shown[0] === '$1,570.50' || shown[0] === '1570.5', `${tag} the total is worked out`, shown[0]);
      check(shown[1] === '42' && shown[3] === '10' && shown[4] === '50' && shown[5] === '320', `${tag} another sheet, a formula that fills five cells and XLOOKUP show their answers`, JSON.stringify(shown));
      /* openpyxl leaves no answer in the file, so the cell is empty; LibreOffice writes #NAME? as its own answer, which is kept as it is */
      check(who === 'openpyxl' ? !/NoSuchThing/i.test(c('3,3').raw || '') && !/#NAME/.test(shown[2]) : /#NAME/.test(shown[2]), `${tag} a formula this table does not know takes the answer the file holds`, JSON.stringify([c('3,3'), shown[2], await said()]));
    }
    if (hasPy) {
      /* added after what is there, never over it */
      const before = await st(); await open(made); let S = await st();
      check((S.more || []).length === 5 && JSON.stringify(S.cells) === JSON.stringify(before.cells) && S.more[2].name === 'Money (2)' && S.more[3].cells['0,1'].raw === "='Money (2)'!B4+1" && /Added 3 sheets/.test(await said()), `194c ${W}: opening into a filled table adds the sheets after yours and renames them, formulas following`, JSON.stringify([(S.more || []).map((x) => x.name), S.more && S.more[3] && S.more[3].cells['0,1'], await said()]));
      await tap('#ed .sg-tb [data-a="undo"]'); check(JSON.stringify(await st()) === JSON.stringify(before), `194c ${W}: ↶ takes them all away again`);
      await open(Buffer.from('PK\x03\x04junk')); check(JSON.stringify(await st()) === JSON.stringify(before) && /could not be read/.test(await said()), `194c ${W}: a broken file changes nothing and says so`, await said());
      await open(Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0]), 'old.xls'); check(JSON.stringify(await st()) === JSON.stringify(before) && /\.xlsx/.test(await said()), `194c ${W}: an old .xls says to save it as .xlsx`, await said());
    }
    /* 194d — save, read it with the other programs, open it again */
    const before = await st(); const f = await save();
    check(f.n === 'Bills 2026 27.xlsx' && f.b.readUInt32LE(0) === 0x04034b50, `194d ${W}: Save as Excel downloads a file under the note's name`, f.n);
    const out = join(dir, `saved-${W}.xlsx`); writeFileSync(out, f.b);
    if (hasPy) {
      const r = py('read', out); let j = null; try { j = JSON.parse(r.stdout); } catch (e) {}
      check(!!j, `194d ${W}: openpyxl opens it`, r.stderr.slice(-500));
      if (j) { const m = j.Money.cells;
        check(Object.keys(j).join('|') === 'Money|Other|My list' && m.B4.v === '=SUM(B2:B3)' && m.C4.v === '=Other!A1*2' && m.A10.v === '=_xlfn.XLOOKUP("Food",A2:A3,B2:B3)' && m.A9.v[0] === 'array' && m.A9.v[1] === 'A9:E9' && j.Other.cells.C1.v === "='My list'!A1", `194d ${W}: its sheets and formulas are there, the new ones marked as Excel expects`, JSON.stringify([Object.keys(j), m.B4, m.A9, m.A10, j.Other.cells.C1]));
        check(m.B2.v === 1250.5 && /\$/.test(m.B2.f) && /%/.test(m.E2.f) && m.C2.v[0] === 'date' && m.C2.v[1].startsWith('2026-12-31') && m.D2.v === '0412' && m.D3.v === '=not a formula' && m.B7.v[1] === '09:30:00', `194d ${W}: numbers are numbers, dates are dates, text is text`, JSON.stringify([m.B2, m.C2, m.D2, m.D3, m.B7]));
        check(m.A1.b && m.A2.i && m.B1.al === 'center' && /FFF2CC$/i.test(m.B1.bg) && m.A4.bd === 'tb' && j.Money.merged.join() === 'A6:C6' && j.Money.frozen === 'A2' && j.Money.widthA > 20, `194d ${W}: the looks, the merge, the frozen row and the width`, JSON.stringify([m.A1, m.B1, m.A4, j.Money.merged, j.Money.frozen, j.Money.widthA])); }
    }
    if (hasLO && W === 1440) { const o = join(dir, 'csv'); lo(out, 'csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,false,false,false,-1', o);
      const read = (n) => { try { return readFileSync(join(o, `saved-1440-${n}.csv`), 'utf8'); } catch (e) { return ''; } };
      const a = read('Money'), b = read('Other'); check(/1,570\.50|1570\.5/.test(a) && /^Rent,/m.test(a) && /,42,/.test(a) && /320/.test(a) && /10,20,30,40,50/.test(a) && b.startsWith('21,') && !/#REF|Err:/.test(a + b) && (a + b).split('#NAME').length <= 2 /* the one unknown function in the file */, '194d 1440: LibreOffice opens it and works out the same answers', a + '\n---\n' + b); }
    await p.evaluate(() => { const el = document.querySelector('#ed .sgx'); el._sg.destroy(); el.setAttribute('data-sg', JSON.stringify({ v: 1, rows: 8, cols: 5, cells: {}, colW: {} })); el.innerHTML = '<table class="sg-static"></table>'; _edColInit(document.getElementById('ed')); }); await p.waitForSelector('#ed .sgx td[data-r="0"][data-c="0"]');
    await open(f.b); const again = await st();
    const pick = (S) => JSON.stringify([S].concat(S.more || []).map((x) => [x.name, x.frz, x.mg, Object.keys(x.cells).sort().map((k) => { const o = x.cells[k]; return [k, o.raw, o.fmt || '', o.b || 0, o.i || 0, o.al || '', o.bg || '', o.bd || '']; })]));
    check(pick(again) === pick(before), `194d ${W}: the saved file opens again with the same cells`, pick(before).slice(0, 340) + '\n' + pick(again).slice(0, 340));
    await p.evaluate(() => _flushEd()); const saved = await p.evaluate(() => { const d = document.createElement('div'); d.innerHTML = DB.articles.find((a) => a.id === 'a1').content; return { n: d.querySelectorAll('.sg-static tbody').length, live: !!d.querySelector('.sg-ui,.sg-csvin') }; });
    check(saved.n === (hasPy ? 3 : 1) && !saved.live, `194e ${W}: it is saved in the note, with no controls in it`, JSON.stringify(saved));
    errs.push(...s.errors); await s.close();
  }
  check(!errs.length, '194f no page errors', errs.join(' · '));
} catch (e) { check(false, '194 the check ran to the end', e.stack); }
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);
