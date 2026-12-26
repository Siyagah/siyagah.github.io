#!/usr/bin/env node
/* tools/version-history-v0628.mjs — v06.28 (block 183): 🏠 ▾ → 🆕 Version History (the owner's rule, 25 Dec 2026: release notes live in the app).
   The menu row opens the list, newest first, each entry titled "What's NEW in v…"; the newest entry is THIS build's version (a release that forgets
   its entry fails here); the list fits and scrolls on a phone, a tablet and a computer; Close closes it.
   node tools/version-history-v0628.mjs [--shots DIR] */
import { openApp, seedDB } from './harness.mjs';
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : null;
const results = [];
const check = (ok, label, detail = '') => { results.push({ ok, label }); console.log((ok ? '  ok   ' : ' FAIL  ') + label + (detail ? '\n         ' + detail : '')); };
for (const vp of [{ n: 'phone', w: 390, h: 844, t: true }, { n: 'tablet', w: 820, h: 1180, t: true }, { n: 'computer', w: 1440, h: 900, t: false }]) {
  const s = await openApp({ viewport: { width: vp.w, height: vp.h }, db: seedDB(), hasTouch: vp.t });
  const thrown = []; s.page.on('pageerror', (e) => thrown.push(String(e).split('\n')[0]));
  try {
    await s.page.waitForTimeout(400);
    if (vp.w < 640) await s.page.evaluate(() => { if (!document.getElementById('sb').classList.contains('open') && typeof toggleSB === 'function' && document.getElementById('sb').getBoundingClientRect().right <= 0) toggleSB(); });
    await s.page.locator('.sb-home-cv').click();
    await s.page.waitForTimeout(250);
    const row = await s.page.evaluate(() => { const el = document.getElementById('vh-open'); if (!el) return null; const q = el.getBoundingClientRect(); return { vis: q.width > 0 && q.height > 0, h: Math.round(q.height), t: el.textContent.trim() }; });
    check(!!row && row.vis && /Version History/.test(row.t), `183 ${vp.n}: 🏠 ▾ shows "🆕 Version History"`, row ? `${row.t} · ${row.h}px tall` : 'no row');
    await s.page.locator('#vh-open').click();
    await s.page.waitForTimeout(300);
    const m = await s.page.evaluate(() => {
      const ov = document.getElementById('ov'), list = document.getElementById('vh-list'), mb = document.getElementById('mb');
      if (!list) return null;
      const ts = [...list.querySelectorAll('.vh-t')].map((x) => x.textContent), q = mb.getBoundingClientRect(), lq = list.getBoundingClientRect();
      const ver = document.querySelector('meta[name="app-version"]').content;
      return { open: ov.classList.contains('on'), ts, ver, menuShut: !document.getElementById('sb-home').classList.contains('open'),
        inView: q.left >= -1 && q.right <= innerWidth + 1 && q.top >= -1 && q.bottom <= innerHeight + 1, scrolls: getComputedStyle(list).overflowY === 'auto', lh: Math.round(lq.height), vw: innerWidth };
    });
    check(!!m && m.open && m.menuShut, `183 ${vp.n}: it opens the Version History and shuts the menu`);
    check(!!m && m.ts.length >= 2 && m.ts.every((t) => /^What’s NEW in v\d\d\.\d\d$/.test(t)), `183 ${vp.n}: every entry is titled "What's NEW in v…"`, m ? m.ts.join(' | ') : '');
    check(!!m && m.ts[0] === 'What’s NEW in v' + m.ver, `183 ${vp.n}: the newest entry is this build's version (v${m && m.ver})`);
    check(!!m && m.inView && m.scrolls, `183 ${vp.n}: the window fits the screen and its list scrolls`, m ? `list ${m.lh}px, screen ${m.vw}px wide` : '');
    if (shots) await s.page.screenshot({ path: `${shots}/vh-${vp.n}.png` });
    await s.page.locator('#mb button', { hasText: 'Close' }).click();
    await s.page.waitForTimeout(200);
    check(!(await s.page.evaluate(() => document.getElementById('ov').classList.contains('on'))), `183 ${vp.n}: Close closes it`);
  } catch (e) { check(false, `183 ${vp.n}: threw ${String(e).split('\n')[0]}`); }
  check(thrown.length === 0, `183 ${vp.n}: no page errors`, thrown.slice(0, 2).join(' · '));
  await s.close();
}
const fails = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - fails}/${results.length} passed${fails ? ', ' + fails + ' FAILED' : ''}`);
process.exit(fails ? 1 : 0);
