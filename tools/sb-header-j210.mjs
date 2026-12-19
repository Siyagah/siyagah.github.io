#!/usr/bin/env node
/* tools/sb-header-j210.mjs — v06.24, J209 + J210 (block 178).
   The owner (PC screenshot): "PC even doesn't show the folder open, new and 3 dot button. Fix."
   The owner (phone screenshot): "Place the + and Folder open buttons under the dot button …, also organise two top bars to one. Close the gaps
   … If still not enough space, take off the search button from Mob ONLY".
   node tools/sb-header-j210.mjs

   178a  computer/tablet: every section heading shows ⧉ ＋ ⋯ WITHOUT hovering (opacity 1, inside the side pane)
   178b  phone: a section heading shows ⋯ only (⧉ and ＋ not displayed); the name gets the room
   178c  phone: ⋯ (a real tap) opens the section menu holding "🗗 Pop out into window" and "📁 New folder here", and both work
   178d  phone 390/412: the header is ONE row (no hd-stack; at 360 the 44 px buttons alone need ~405 px, so two rows there); 🏠 ▾ 🌐 Sites 🧰 ⚙ are on screen, ≥ 44 px, none overlapping
   178e  🔍 leaves the header only on a phone and only when it does not fit; the search box under the header stays; tablet/computer keep 🔍
   178f  no page errors */
import { openApp, report } from './harness.mjs';

const r = report('J209/J210 — section buttons always shown; one header row on a phone');
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

for (const [w, h, touch] of [[1440, 900, false], [820, 1180, true], [412, 915, true], [390, 844, true], [360, 780, true]]) {
  const t = `@${w}`, phone = w < 640;
  const app = await openApp({ viewport: { width: w, height: h }, hasTouch: touch });
  const p = app.page;
  try {
    await p.evaluate(() => { if (innerWidth < 1200) showPane('sb'); });
    await sleep(500);
    const sec = await p.evaluate(() => {
      const hd = document.querySelector('.sec[data-sid] .sec-hd');
      if (!hd) return null;
      const sb = document.getElementById('sb').getBoundingClientRect();
      const acts = [...hd.querySelectorAll('.sec-acts > .sec-act')].map((e) => {
        const b = e.getBoundingClientRect(), cs = getComputedStyle(e), pa = getComputedStyle(e.parentNode);
        return { t: e.textContent.trim(), shown: cs.display !== 'none' && b.width > 0 && +pa.opacity === 1, inside: b.left >= sb.left - 1 && b.right <= sb.right + 1 };
      });
      const nm = hd.querySelector('.sec-nm').getBoundingClientRect().width;
      return { acts, nm };
    });
    r.check(!!sec, `${t} 178 a section heading is drawn`, '');
    if (sec) {
      const shown = sec.acts.filter((a) => a.shown).map((a) => a.t).join(' ');
      if (!phone) r.check(shown === '⧉ ＋ ⋯' && sec.acts.every((a) => a.inside), `${t} 178a ⧉ ＋ ⋯ shown without hovering, inside the side pane`, JSON.stringify(sec.acts));
      else r.check(shown === '⋯', `${t} 178b a phone section heading shows ⋯ only (name ${Math.round(sec.nm)} px wide)`, JSON.stringify(sec.acts));
    }
    if (phone) {
      /* 178c — the real ⋯ tap */
      await p.locator('.sec[data-sid] .sec-hd .sec-acts > .sec-act:not(.sec-ax)').first().tap();
      await sleep(300);
      const menu = await p.evaluate(() => { const m = document.getElementById('ctx'); return m && m.style.display === 'block' ? m.innerText : ''; });
      r.check(/Pop out into window/.test(menu) && /New folder here/.test(menu), `${t} 178c ⋯ opens the section menu with "Pop out into window" and "New folder here"`, menu.slice(0, 200));
      await p.locator('#ctx .ci', { hasText: 'New folder here' }).first().tap();
      await sleep(400);
      const nf = await p.evaluate(() => { const i = [...document.querySelectorAll('input')].find((e) => e.offsetParent && e.getBoundingClientRect().width > 0 && !e.closest('#sb')); return { sec: ST.pendingSec, input: !!i }; });
      r.check(nf.sec === 'sec-1' && nf.input, `${t} 178c "New folder here" from ⋯ opens the New folder box for that section`, JSON.stringify(nf));
      await p.evaluate(() => { try { closeModal(); } catch (e) {} });
      await sleep(300);
      await p.evaluate(() => { if (innerWidth < 1200) showPane('sb'); });
      await sleep(300);
      await p.locator('.sec[data-sid] .sec-hd .sec-acts > .sec-act:not(.sec-ax)').first().tap();
      await sleep(300);
      await p.locator('#ctx .ci', { hasText: 'Pop out into window' }).first().tap();
      await sleep(600);
      const win = await p.evaluate(() => !!document.querySelector('.fwin:not(.fw-tk), .fw-win:not(.fw-tk), [id^="fwin"]'));
      r.check(win, `${t} 178c "Pop out into window" from ⋯ opens the section's window`, '');
      await p.evaluate(() => { document.querySelectorAll('.fwin,.fw-win,[id^="fwin"]').forEach((e) => e.remove()); });
    }
    /* 178d/178e — the header */
    await p.evaluate(() => { if (innerWidth < 1200) showPane('sb'); _sbFitHeader(); });
    await sleep(300);
    const hd = await p.evaluate(() => {
      const hd = document.querySelector('.sb-hd'), vw = innerWidth;
      const vis = (e) => { if (!e) return null; const b = e.getBoundingClientRect(), cs = getComputedStyle(e); return cs.display === 'none' || b.width === 0 ? null : { l: b.left, r: b.right, t: b.top, w: b.width, h: b.height }; };
      const els = { home: hd.querySelector('#sb-home-wrap .sb-act'), cv: hd.querySelector('.sb-home-cv'), sites: hd.querySelector('#sites-btn'), tools: hd.querySelector('#sb-tools-btn'), srch: hd.querySelector('.sb-srch') };
      const gear = [...hd.querySelectorAll('.sb-act')].find((e) => /⚙/.test(e.textContent));
      els.gear = gear;
      const o = {}; for (const k in els) o[k] = vis(els[k]);
      const box = document.querySelector('#sb-search, .sb-search, .sb-si')?.getBoundingClientRect();
      return { cls: hd.className, vw, o, hdH: hd.getBoundingClientRect().height, scroll: hd.scrollWidth - hd.clientWidth, box: box ? box.height : 0 };
    });
    const must = ['home', 'cv', 'sites', 'tools', 'gear'];
    if (phone) {
      /* 360: ≡ + logo + version + 🏠▾ + 🌐 Sites + 🧰 + ⚙ at the 44 px touch size need ~405 px even without 🔍 and the gaps: two rows is the honest fallback there */
      if (w >= 390) r.check(!/hd-stack/.test(hd.cls), `${t} 178d ONE header row on a phone (${Math.round(hd.hdH)} px tall; ${hd.cls})`, JSON.stringify(hd));
      const ok = must.every((k) => hd.o[k] && hd.o[k].l >= 0 && hd.o[k].r <= hd.vw + 0.5 && hd.o[k].h >= 44 && (k === 'cv' || hd.o[k].w >= 44));
      r.check(ok, `${t} 178d 🏠 ▾ 🌐 Sites 🧰 ⚙ on screen and ≥ 44 px tall`, JSON.stringify(hd.o));
      const xs = must.map((k) => hd.o[k]).filter(Boolean).sort((a, b) => a.l - b.l);
      r.check(xs.every((b, i) => i === 0 || b.l >= xs[i - 1].r - 0.5), `${t} 178d no two header buttons overlap`, JSON.stringify(xs));
      r.check(hd.scroll <= 0, `${t} 178d the header does not overflow`, `${hd.scroll} px`);
      r.check(!!hd.o.srch === !/hd-nosrch/.test(hd.cls), `${t} 178e 🔍 is hidden only by hd-nosrch (${hd.o.srch ? 'shown' : 'hidden'})`, hd.cls);
    } else {
      r.check(!!hd.o.srch && !/hd-nosrch/.test(hd.cls), `${t} 178e 🔍 stays in the header on a tablet/computer`, hd.cls);
    }
    r.check(hd.box > 0, `${t} 178e the search box under the header is there`, '');
    r.check(app.errors.length === 0, `${t} 178f no page errors`, app.errors.join(' | ').slice(0, 300));
  } catch (e) {
    r.check(false, `${t} 178 ran without throwing`, String(e && e.stack || e).slice(0, 400));
  }
  await app.close();
}
process.exit(r.finish() ? 1 : 0);
