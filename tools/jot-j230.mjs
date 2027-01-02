#!/usr/bin/env node
/* tools/jot-j230.mjs — v07.11, J230 (block 198): a title box and tags for a new item in a Zab, at 390 / 820 / 1440. */
import { openApp, report, seedDB } from './harness.mjs';

const r = report('J230 — title and tags for a new item');
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const seed = () => { const d = seedDB('2026-10-01T00:00:00.000Z'); d.theme = Object.assign({}, d.theme, { zabPhoneLayout: 'bar' }); return d; };
const items = (p, pid) => p.evaluate((i) => JSON.parse(JSON.stringify(DB.jeb.filter((x) => x.pocketId === i))), pid);

for (const [w, h, touch] of [[390, 844, true], [820, 1180, true], [1440, 900, false]]) {
  const t = `@${w}`;
  const app = await openApp({ viewport: { width: w, height: h }, db: seed(), hasTouch: touch });
  const p = app.page;
  const open = async (pid) => { await p.evaluate((i) => jebOpenPanel(i), pid); await p.waitForSelector('#jeb-panel.on #jeb-add-in'); await sleep(400); };
  try {
    await open('jp-idea');
    const g = await p.evaluate(() => { const box = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { w: b.width, h: b.height, r: b.right }; }; return { t: box('#jeb-title-in'), b: box('#jeb-panel .jeb-add-tag'), iw: innerWidth, sw: document.documentElement.scrollWidth }; });
    const min = w < 640 ? 44 : 40;
    r.check(g.t.w > 150 && g.b.w >= min && g.b.h >= min && g.b.r <= g.iw && g.sw <= g.iw, `198a${t} a Title box and a 🏷 button in an ordinary Zab, nothing off the side`, JSON.stringify(g));

    const n0 = (await items(p, 'jp-idea')).length;
    await p.locator('#jeb-panel .jeb-add-tag').click();
    await p.waitForSelector('#jeb-att #ja-q-in');
    r.check(await p.evaluate(() => !document.querySelector('#jeb-att .ja-tabs').getBoundingClientRect().width), `198b${t} the picker offers tags only`);
    await p.locator('#ja-q-in').fill('work'); await p.locator('#jeb-att .ja-create').click(); await sleep(200);
    await p.locator('#jeb-att .ja-x').click(); await sleep(200);
    const chips = () => p.evaluate(() => [...document.querySelectorAll('#jeb-panel .jeb-add-tags button')].map((b) => b.dataset.tag).join());
    r.check((await chips()) === 'work' && (await items(p, 'jp-idea')).length === n0, `198c${t} the tag waits under the box; nothing is added yet`, await chips());

    await p.locator('#jeb-title-in').fill('  My title '); await p.locator('#jeb-title-in').press('Enter'); await sleep(200);
    r.check((await p.evaluate(() => document.activeElement.id)) === 'jeb-add-in' && (await items(p, 'jp-idea')).length === n0, `198d${t} Enter on a title goes on to the text`);
    await p.locator('#jeb-add-in').fill('The text'); await p.locator('#jeb-panel [data-act=add]').click(); await sleep(500);
    const a = (await items(p, 'jp-idea')).find((x) => x.text === 'The text');
    r.check(a && a.title === 'My title' && JSON.stringify(a.tags) === '["work"]', `198e${t} Add gives the item its title and tag`, JSON.stringify(a));
    const after = await p.evaluate((id) => ({ chips: document.querySelectorAll('#jeb-panel .jeb-add-tags button').length, ti: document.getElementById('jeb-title-in').value, row: (document.querySelector(`#jeb-panel .jeb-it[data-iid="${id}"]`) || {}).textContent || '' }), a && a.id);
    r.check(!after.chips && after.ti === '' && after.row.includes('My title') && after.row.includes('work'), `198f${t} the boxes are emptied and the row shows title and tag`, JSON.stringify(after));

    await p.locator('#jeb-title-in').fill('Only a title'); await p.locator('#jeb-panel [data-act=add]').click(); await sleep(500);
    const o = (await items(p, 'jp-idea')).find((x) => x.text === 'Only a title');
    r.check(o && !('title' in o) && !o.tags.length, `198g${t} a title alone becomes the item's text`, JSON.stringify(o));

    await p.locator('#jeb-panel .jeb-add-tag').click(); await p.locator('#ja-q-in').fill('gone'); await p.locator('#jeb-att .ja-create').click(); await p.locator('#jeb-att .ja-x').click(); await sleep(200);
    await p.locator('#jeb-panel .jeb-add-tags button').click(); await sleep(200);
    r.check((await chips()) === '', `198h${t} a tap on the waiting tag removes it`);

    for (const pid of ['jp-task', 'jp-shop']) {
      await open(pid);
      await p.locator('#jeb-title-in').fill('Head ' + pid); await p.locator('#jeb-add-in').fill('body ' + pid); await p.locator('#jeb-add-in').press('Enter'); await sleep(500);
      const x = (await items(p, pid)).find((i) => i.text === 'body ' + pid);
      const shown = await p.evaluate((n) => [...document.querySelectorAll('#jeb-panel .jeb-ttl')].some((e) => e.textContent === n), 'Head ' + pid);
      r.check(x && x.title === 'Head ' + pid && shown, `198i${t} ${pid}: the title is kept and shown`, JSON.stringify(x));
    }

    await open('jp-link');
    const nl = (await items(p, 'jp-link')).length;
    await p.locator('#jeb-title-in').fill('No address'); await p.locator('#jeb-panel [data-act=add]').click(); await sleep(400);
    r.check((await items(p, 'jp-link')).length === nl, `198j${t} a links Zab still needs the address`);
  } catch (e) { r.fail(`198${t} ran`, String(e.message || e).slice(0, 400)); }
  r.check(!app.errors.length, `198k${t} no page errors`, app.errors.join(' | ').slice(0, 400));
  await app.close();
}
process.exit(r.finish() ? 1 : 0);
