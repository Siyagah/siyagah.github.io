#!/usr/bin/env node
/* tools/sheet-charts-j07.mjs — v07.07, J07 (block 193): charts in a note's table.
   193a no chart, nothing new stored; 193b add / change / name / re-range / remove / undo by real taps at 390 / 820 / 1440;
   193c the saved note and the read view; 193d rows inserted and deleted move a chart; 193e what is drawn is right;
   193f the previous build (v07.06) keeps the charts when it edits a cell.   node tools/sheet-charts-j07.mjs */
import { execSync } from 'node:child_process';
import { seedDB, openApp } from './harness.mjs';
const results = []; const check = (ok, label, detail) => { results.push(!!ok); console.log(`${ok ? '  ok  ' : ' FAIL '} ${label}${detail !== undefined && !ok ? '\n         ' + String(detail).slice(0, 700) : ''}`); };
const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const sheet = (st) => '<p>Before</p><div class="sgx" contenteditable="false" data-sg="' + esc(JSON.stringify(st)) + '"><table class="sg-static"><tbody><tr><td>old</td></tr></tbody></table></div><p>After</p>';
const DATA = [['Month', 'Rent', 'Food'], ['Jan', '100', '50'], ['Feb', '200', '-20'], ['Mar', '150', '70']];
const cells = {}; DATA.forEach((row, r) => row.forEach((v, c) => { cells[r + ',' + c] = { raw: v }; }));
const ONE = { v: 1, rows: 8, cols: 5, cells, colW: {} };
const cell = (r, c) => `#ed .sgx td[data-r="${r}"][data-c="${c}"]`;
const errs = [];
let kept = null;
try {
  for (const [W, H] of [[390, 844], [820, 1180], [1440, 900]]) {
    const db = seedDB(); db.articles[0].content = sheet(ONE);
    const s = await openApp({ viewport: { width: W, height: H }, db, hasTouch: W < 1200 }), p = s.page;
    await p.evaluate(() => { selArt('a1'); }); await p.waitForSelector('#p3c .sgx .sg-ui');
    await p.evaluate(() => { startEdit(); }); await p.waitForSelector(cell(0, 0));
    const tap = async (sel) => { await p.locator(sel).first().scrollIntoViewIfNeeded(); return W < 1200 ? p.locator(sel).first().tap() : p.click(sel); };
    const st = () => p.evaluate(() => JSON.parse(document.querySelector('#ed .sgx').getAttribute('data-sg')));
    const charts = () => p.$$eval('#ed .sg-chart', (x) => x.map((e) => ({ path: e.querySelectorAll('svg path').length, circ: e.querySelectorAll('svg circle').length, text: [...e.querySelectorAll('svg text')].map((t) => t.textContent), label: e.querySelector('svg').getAttribute('aria-label'), w: e.querySelector('svg').getBoundingClientRect().width, box: e.getBoundingClientRect().width })));
    const add = async (type) => { await tap('#ed .sg-tb [data-a="chart"]'); await tap(`#sg-menu [data-m="add:${type}"]`); await p.waitForTimeout(100); };
    const menu = async (i, m) => { await tap(`#ed .sg-chm[data-chm="${i}"]`); await tap(`#sg-menu [data-m="ch:${i}:${m}"]`); await p.waitForTimeout(100); };
    check((await st()).ch === undefined && (await p.evaluate(() => document.querySelector('#ed .sg-charts').hidden)), `193a ${W}: a table with no chart shows no chart area and gains no key`);
    await tap(cell(0, 0)); await add('col');
    let S = await st(), C = await charts();
    check(S.ch && S.ch.length === 1 && S.ch[0].rng.join() === '0,0,3,2' && S.ch[0].type === 'col', `193b ${W}: one cell chosen, the chart reads everything filled`, JSON.stringify(S.ch));
    check(C.length === 1 && C[0].path === 6 && ['Rent', 'Food', 'Jan', 'Feb', 'Mar'].every((t) => C[0].text.includes(t)), `193b ${W}: six columns, both names in the legend, the months below`, JSON.stringify(C));
    check(C[0].w <= C[0].box + 1 && C[0].w >= 250, `193b ${W}: the chart fits its box`, JSON.stringify([C[0].w, C[0].box]));
    if (W < 1200) { const b = await p.$eval('#ed .sg-chm', (e) => { const r = e.getBoundingClientRect(); return [r.width, r.height]; }); check(b[0] >= 44 && b[1] >= 44, `193b ${W}: ⋯ is at least 44 by 44`, b); }
    await tap('#ed .sg-chart path[data-v]'); await p.waitForTimeout(60);
    check((await p.textContent('#ed .sg-chart .sg-chv:last-child')) === 'Rent, Jan: 100', `193b ${W}: a tap on a column says what it is`, await p.textContent('#ed .sg-chart .sg-chv:last-child'));
    await menu(0, 'line'); C = await charts(); check((await st()).ch[0].type === 'line' && C[0].circ === 6, `193b ${W}: make it a line chart`, JSON.stringify(C));
    await menu(0, 'bar'); C = await charts(); check((await st()).ch[0].type === 'bar' && C[0].path === 6 && /^Bar chart/.test(C[0].label), `193b ${W}: make it a bar chart`, JSON.stringify(C));
    await menu(0, 'pie'); C = await charts(); check((await st()).ch[0].type === 'pie' && C[0].path === 3 && C[0].text.some((t) => /44%/.test(t)), `193b ${W}: a pie takes the first column of numbers, with shares`, JSON.stringify(C));
    await menu(0, 'title'); await p.waitForSelector('#sg-cht'); await p.fill('#sg-cht', ' Rent <by> "month" '); await tap('#sg-chok'); await p.waitForTimeout(100);
    C = await charts(); check((await st()).ch[0].t === 'Rent <by> "month"' && C[0].text[0] === 'Rent <by> "month"' && !(await p.$('#ed by')), `193b ${W}: a name is shown as typed, never as markup`, JSON.stringify(C[0].text));
    await tap('#ed .sg-tb [data-a="undo"]'); await p.waitForTimeout(100); check((await st()).ch[0].t === undefined && (await st()).ch[0].type === 'pie', `193b ${W}: ↶ takes the name off`);
    await tap(cell(0, 0)); await p.evaluate(() => { const a = document.querySelector('#ed .sgx')._sg; void a; });
    await add('col'); check((await st()).ch.length === 2, `193b ${W}: a second chart`);
    await menu(1, 'del'); check((await st()).ch.length === 1, `193b ${W}: remove one`);
    await menu(0, 'del'); check((await st()).ch === undefined && (await p.evaluate(() => document.querySelector('#ed .sg-charts').hidden)), `193b ${W}: removing the last takes the key away`);
    await tap('#ed .sg-tb [data-a="undo"]'); await p.waitForTimeout(100); check((await st()).ch.length === 1, `193b ${W}: ↶ brings it back`);
    /* a value typed redraws the chart */
    await menu(0, 'col'); await tap(cell(1, 1)); await p.keyboard.type('900'); await p.keyboard.press('Enter'); await p.waitForTimeout(100);
    check((await p.$$eval('#ed .sg-chart path[data-v]', (x) => x.map((e) => e.getAttribute('data-v')))).includes('Rent, Jan: 900'), `193b ${W}: typing a number redraws the chart`);
    /* 193d rows */
    const rc = async (m) => { await tap('#ed .sg-tb [data-a="rc"]'); await tap(`#sg-menu [data-m="${m}"]`); await p.waitForTimeout(100); };
    await tap(cell(2, 0)); await rc('insRowA'); check((await st()).ch[0].rng.join() === '0,0,4,2', `193d ${W}: a row inserted inside grows the chart's cells`, JSON.stringify((await st()).ch));
    await tap(cell(2, 0)); await rc('delRow'); check((await st()).ch[0].rng.join() === '0,0,3,2', `193d ${W}: deleted again, back`, JSON.stringify((await st()).ch));
    await tap(cell(0, 0)); await rc('insColL'); check((await st()).ch[0].rng.join() === '0,1,3,3', `193d ${W}: a column inserted before moves it`, JSON.stringify((await st()).ch));
    await tap('#ed .sg-tb [data-a="undo"]'); await p.waitForTimeout(100);
    /* 193c */
    const saved = await p.evaluate(() => { _flushEd(); const c = DB.articles.find((a) => a.id === 'a1').content, d = document.createElement('div'); d.innerHTML = c; const t = d.querySelector('.sg-static'); return { c, svg: t.querySelectorAll('.sg-chr svg').length, tip: t.querySelectorAll('[data-v],title').length, live: !!d.querySelector('.sg-ui,.sg-chart') }; });
    check(saved.svg === 1 && saved.tip === 0 && !saved.live, `193c ${W}: the note holds the chart as a plain picture, no controls`, JSON.stringify([saved.svg, saved.tip, saved.live]));
    await p.evaluate(() => { saveArt(); }); await p.waitForTimeout(250); await p.waitForSelector('#p3c .sgx .sg-chart svg');
    const rd = await p.evaluate(() => ({ n: document.querySelectorAll('#p3c .sg-chart svg').length, menu: !!document.querySelector('#p3c .sg-chm'), stat: document.querySelector('#p3c .sg-static').hidden, over: document.documentElement.scrollWidth - innerWidth, dirty: DB.articles.find((a) => a.id === 'a1').content }));
    check(rd.n === 1 && !rd.menu && rd.stat && rd.dirty === saved.c, `193c ${W}: reading shows one live chart, no ⋯, and changes nothing`, JSON.stringify([rd.n, rd.menu, rd.stat, rd.dirty === saved.c]));
    check(rd.over <= 0, `193c ${W}: nothing sticks out sideways`, rd.over);
    if (W === 390 || W === 1440) await p.locator('#p3c .sg-charts').screenshot({ path: `${process.env.SHOTS || '/tmp'}/chart-${W}.png` }).catch(() => {});
    if (W === 1440) kept = saved.c;
    errs.push(...s.errors); await s.close();
  }
  /* 193e — the numbers behind the drawing */
  { const s = await openApp({ viewport: { width: 1440, height: 900 }, db: seedDB() }), p = s.page;
    const R = await p.evaluate(() => {
      const mk = (rows) => { const st = { rows: rows.length, cols: rows[0].length, cells: {} }; rows.forEach((r, i) => r.forEach((v, j) => { if (v !== '') st.cells[i + ',' + j] = { raw: v }; })); return st; };
      const data = (rows, type) => { const st = mk(rows), get = SGE.evaluate(st); return _sgChartData(st, get, { rng: [0, 0, st.rows - 1, st.cols - 1], type: type || 'col' }); };
      const d = document.createElement('div');
      const svg = (rows, type) => { const st = mk(rows); d.innerHTML = _sgChartSVG(st, SGE.evaluate(st), { rng: [0, 0, st.rows - 1, st.cols - 1], type }, 480, false); return d.querySelector('svg'); };
      return {
        years: data([['Year', 'Sales'], ['2025', '5'], ['2026', '7']]),
        nums: data([['1', '2'], ['3', '4']]),
        one: data([['5'], ['6'], ['text']]),
        many: data([['a', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10']]),
        neg: [...svg([['a', '-5'], ['b', '10']], 'col').querySelectorAll('path')].map((x) => x.getAttribute('d').startsWith('M')),
        nan: ['col', 'bar', 'line', 'pie'].map((t) => /NaN|undefined|Infinity/.test(svg([['a', '0'], ['b', '0']], t).outerHTML) || /NaN|undefined|Infinity/.test(svg([['x', 'y']], t).outerHTML) || /NaN|undefined|Infinity/.test(svg([['a', '=1/0'], ['b', '3']], t).outerHTML)),
        big: svg(Array.from({ length: 12 }, (_, i) => ['c' + i, String(i + 1)]), 'pie').querySelectorAll('path').length,
      };
    });
    check(R.years.cats.join() === '2025,2026' && R.years.series.length === 1 && R.years.series[0].name === 'Sales', '193e years in the first column are labels', JSON.stringify(R.years));
    check(R.nums.series.length === 2 && R.nums.cats.join() === '1,2', '193e numbers only: every column is a series', JSON.stringify(R.nums));
    check(R.one.series[0].vals.join() === '5,6,', '193e text among numbers is left out', JSON.stringify(R.one));
    check(R.many.series.length === 8 && R.many.more === 2, '193e at most eight series, and it says how many are left', JSON.stringify([R.many.series.length, R.many.more]));
    check(R.nan.every((x) => !x), '193e zeros, no numbers and errors draw nothing broken', JSON.stringify(R.nan));
    check(R.big === 8, '193e a pie keeps eight slices, the rest as Other', R.big);
    errs.push(...s.errors); await s.close(); }
  /* 193f — the build before this one, served in place of this one */
  { const old = execSync('git show f68b229:index.html', { maxBuffer: 1e8 });
    const db = seedDB(); db.articles[0].content = kept;
    const s = await openApp({ viewport: { width: 1440, height: 900 }, db, initScript: () => { try { navigator.serviceWorker.register = () => new Promise(() => {}); } catch {} } }), p = s.page;
    await s.ctx.route((u) => u.pathname === '/' || u.pathname === '/index.html', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: old }));
    await p.reload(); await p.waitForFunction(() => window.__appBooted === true && !!document.getElementById('tree'));
    await p.evaluate((c) => { DB.articles.find((a) => a.id === 'a1').content = c; selArt('a1'); startEdit(); }, kept); await p.waitForSelector(cell(0, 0));
    const ver = await p.evaluate(() => document.querySelector('meta[name="app-version"]').content);
    await p.click(cell(6, 1)); await p.keyboard.type('old build'); await p.keyboard.press('Enter'); await p.waitForTimeout(100);
    const S = await p.evaluate(() => JSON.parse(document.querySelector('#ed .sgx').getAttribute('data-sg')));
    check(ver === '07.06' && S.cells['6,1'].raw === 'old build' && S.cells['2,0'].raw === 'Feb' && S.ch && S.ch.length === 1, '193f the previous build edits a cell and keeps the charts', ver + ' ' + JSON.stringify(S));
    errs.push(...s.errors); await s.close(); }
} catch (e) { check(false, 'the check ran to the end', e.stack); }
const bad = errs.filter((e) => !/ERR_TUNNEL|ERR_FILE_NOT_FOUND|Failed to load resource/.test(e)); check(!bad.length, 'no page errors', bad.join(' | '));
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);
