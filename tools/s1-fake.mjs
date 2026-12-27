/* tools/s1-fake.mjs — v04.91: the fake Firestore + multi-device plumbing of sync-s1.mjs, copied (lines 25–237 of it,
   unchanged) so sync-s1d.mjs can use the same cloud. Keep the two in step if the fake ever changes. */
import { seedDB } from './harness.mjs';
import { assembleRecs, canonDB, diffDB } from './s1-assemble.mjs';
const FAKE_SDK = String.raw`(function(){
  if (window.firebase && window.firebase.__fake) return;
  const apps = {};
  const fb = window.firebase = { __fake: true,
    initializeApp(cfg, name){ const k = name || '[DEFAULT]'; apps[k] = { name: k, options: cfg, delete: async () => { delete apps[k]; } }; return apps[k]; },
    app(name){ const a = apps[name || '[DEFAULT]']; if (!a){ const e = new Error('No Firebase App'); e.code = 'app/no-app'; throw e; } return a; },
    get apps(){ return Object.values(apps); } };
  const listeners = {};
  /* v04.89 — Timestamps and query listeners (where('at','>',x).orderBy('at'),
     docChanges(), metadata.hasPendingWrites). A stored server time is
     {__ts:[seconds,nanos]} and reaches the app as a Timestamp. */
  class TS { constructor(s, n){ this.seconds = s; this.nanoseconds = n; } toMillis(){ return this.seconds * 1000 + this.nanoseconds / 1e6; } }
  /* v04.93 — Firestore Bytes: {__bytes: base64} across the binding */
  class FB { constructor(b){ this.__bytes = b; } toUint8Array(){ const s = atob(this.__bytes), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
    static fromUint8Array(u){ let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return new FB(btoa(s)); } }
  const conv = (d) => { if (d == null) return d; const o = JSON.parse(JSON.stringify(d)); for (const k of Object.keys(o)) if (o[k] && o[k].__ts) o[k] = new TS(o[k].__ts[0], o[k].__ts[1]); else if (o[k] && typeof o[k].__bytes === 'string') o[k] = new FB(o[k].__bytes); return o; };
  const snap = (d) => ({ exists: d != null, data: () => (d == null ? undefined : conv(d)) });
  const mkErr = (e) => { const x = new Error(e.message); x.code = e.code; return x; };
  window.__fsDeliver = (path, data) => { (listeners[path] || []).forEach((cb) => { try { cb(snap(data)); } catch (e) { console.error(e); } }); };
  let qid = 0; const qls = {};
  window.__fsDeliverQ = (id, changes) => { const l = qls[id]; if (!l) return;
    try { l.cb({ docChanges: () => changes.map((c) => ({ type: c.type, doc: { id: c.id, data: () => conv(c.data), metadata: { hasPendingWrites: !!c.pending } } })) }); } catch (e) { console.error(e); } };
  window.__fsDeliverQErr = (id, e) => { const l = qls[id]; if (l && l.err) l.err(mkErr(e)); };
  function query(path, cur, after, lim, le){ const q = { orderBy(){ return q; }, limit: (n) => query(path, cur, after, n, le), where: (f, op, v) => { if (f !== 'at' || op !== '<=') throw new Error('the stand-in knows only at <='); return query(path, cur, after, lim, [v.seconds, v.nanoseconds]); },   /* v07.00: a time range */
    startAfter: (s) => { const t = s.data().at; return query(path, cur, [t.seconds, t.nanoseconds, s.id], lim, le); },   /* v05.97 · J176: the paged first read */
    async get(opts){ const r = await window.__fsListAt(path, (opts && opts.source) || 'default', [cur.seconds, cur.nanoseconds], after || null, lim || 0, le || null); if (r.error) throw mkErr(r.error); const docs = r.docs.map((x) => ({ id: x.id, data: () => conv(x.d), metadata: { hasPendingWrites: false } })); return { size: docs.length, docs, forEach: (cb) => docs.forEach(cb), docChanges: () => docs.map((doc) => ({ type: 'added', doc })) }; },
    onSnapshot(cb, err){ const id = ++qid; qls[id] = { cb, err }; window.__fsListenQ(id, path, [cur.seconds, cur.nanoseconds]); return () => { delete qls[id]; window.__fsUnlistenQ(id); }; } }; return q; }
  function docRef(path){ return { _path: path, id: path.split('/').pop(),
    collection: (n) => collRef(path + '/' + n),
    async get(opts){ const r = await window.__fsGet(path, (opts && opts.source) || 'default'); if (r.error) throw mkErr(r.error); return snap(r.data); },
    async set(data, opts){ const r = await window.__fsCommit([{ t: 'set', p: path, d: JSON.parse(JSON.stringify(data)), m: !!(opts && opts.merge) }]); if (r.error) throw mkErr(r.error); },
    onSnapshot(cb){ (listeners[path] = listeners[path] || []).push(cb); window.__fsListen(path); return () => { listeners[path] = (listeners[path] || []).filter((x) => x !== cb); }; } }; }
  let eqid = 0; const eqls = {};
  window.__fsDeliverEq = (id, rows) => { const l = eqls[id]; if (!l) return; try { l.cb({ docs: rows.map((x) => ({ id: x.id, data: () => conv(x.d) })), size: rows.length }); } catch (e) { console.error(e); } };
  window.__fsDeliverEqErr = (id, e) => { const l = eqls[id]; if (l && l.err) l.err(mkErr(e)); };
  function eqQuery(path, f, v, lim){ const q = { limit: (n) => eqQuery(path, f, v, n),
    async get(){ const r = await window.__fsListEq(path, f, v, lim || 0); const rows = r.docs.map((x) => ({ id: x.id, data: () => conv(x.d) })); return { size: rows.length, docs: rows, forEach: (cb) => rows.forEach(cb) }; },
    onSnapshot(cb, err){ const id = ++eqid; eqls[id] = { cb, err }; window.__fsListenEq(id, path, f, v, lim || 0); return () => { delete eqls[id]; window.__fsUnlistenEq(id); }; } }; return q; }
  /* v05.96 · J175 — orderBy(documentId()).limit(n).startAfter(doc).get({source}) pages through a collection by id */
  function pq(path, after, lim){ return { orderBy: () => pq(path, after, lim), limit: (n) => pq(path, after, n), startAfter: (s) => pq(path, s && s.id, lim),
    async get(opts){ const r = await window.__fsList(path, (opts && opts.source) || 'default', after || '', lim || 0); if (r.error) throw mkErr(r.error); const rows = r.docs.map((x) => ({ id: x.id, data: () => conv(x.d) })); return { size: rows.length, docs: rows, forEach: (cb) => rows.forEach(cb) }; } }; }
  function collRef(path){ return { doc: (id) => docRef(path + '/' + id), orderBy: () => pq(path, '', 0), where: (f, op, v) => (op === '==' ? eqQuery(path, f, v, 0) : query(path, v)),
    async get(){ const r = await window.__fsList(path); const rows = r.docs.map((x) => ({ id: x.id, data: () => conv(x.d) })); return { size: rows.length, forEach: (cb) => rows.forEach(cb) }; } }; }
  function batch(){ const ops = []; const b = {
    set(ref, data){ ops.push({ t: 'set', p: ref._path, d: JSON.parse(JSON.stringify(data)) }); return b; },
    delete(ref){ ops.push({ t: 'del', p: ref._path }); return b; },
    async commit(){ const r = await window.__fsCommit(ops); if (r.error) throw mkErr(r.error); } }; return b; }
  async function runTransaction(fn){ for (let i = 0; i < 8; i++) { const ops = [], exp = {}; const tx = { async get(ref){ const r = await window.__fsGet(ref._path, 'default'); if (r.error) throw mkErr(r.error); exp[ref._path] = r.ver || 0; return snap(r.data); }, update(ref, data){ ops.push({ t: 'set', p: ref._path, d: JSON.parse(JSON.stringify(data)), m: true }); return tx; }, set(ref, data){ ops.push({ t: 'set', p: ref._path, d: JSON.parse(JSON.stringify(data)) }); return tx; } }; const res = await fn(tx); if (!ops.length) return res; const r = await window.__fsCommit(ops, exp); if (!r.error) return res; if (r.error.code !== 'aborted') throw mkErr(r.error); } throw new Error('transaction kept aborting'); }
  const fs = { collection: (n) => collRef(n), batch, runTransaction, settings(){} };
  fb.firestore = function(){ return fs; };
  fb.firestore.FieldValue = { serverTimestamp: () => ({ __sts: 1 }), increment: (n) => ({ __inc: n }) };   /* v05.27 — S4c: the usage counter */
  fb.firestore.Timestamp = TS;
  fb.firestore.FieldPath = { documentId: () => ({ __docId: 1 }) };   /* v05.96 · J175 */
  fb.firestore.Blob = FB;
  fb.auth = function(){ return { setPersistence: async () => {}, signInWithPopup: async () => ({}), signOut: async () => {},
    currentUser: { uid: 'u-s1', getIdToken: async () => 'fake-token' }, onAuthStateChanged(cb){ setTimeout(() => cb({ uid: 'u-s1', email: 'owner@example.invalid' }), 30); return () => {}; } }; };
  fb.auth.Auth = { Persistence: { LOCAL: 'local' } };
  fb.auth.GoogleAuthProvider = function(){};
})();`;

const NB = 'notebooks/nb-s1';
const MAX_DOC = 1024 * 1024, MAX_REQ = 10 * 1024 * 1024;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(ok, label, detail = '') {
  results.push({ ok, label });
  console.log((ok ? '  ok   ' : ' FAIL  ') + label + (detail ? '\n         ' + detail : ''));
}

/* One cloud (a Node Map) shared by the devices of a scenario. */
function makeCloud() {
  const cloud = { store: new Map(), devices: [], log: [], commits: 0, refuse: [], refuseRead: [], reads: [], ver: new Map(), lastMs: 0 };
  const deliverTo = (d, path) => {
    if (d.offline || !d.listens.has(path)) return;
    const data = cloud.store.has(path) ? cloud.store.get(path) : null;
    setTimeout(() => { d.page.evaluate(([p, x]) => window.__fsDeliver && window.__fsDeliver(p, x), [path, data]).catch(() => {}); }, 40 + Math.floor(Math.random() * 120));
  };
  /* v04.89 — query listeners. Each device's deliveries go out in order (one
     chain per device), like a real listener's; a doc is re-sent only when its
     write counter moved since the last time it was sent on that listener. */
  const tsCmp = (a, b) => (a[0] - b[0]) || (a[1] - b[1]);
  cloud.refusedRead = (path) => cloud.refuseRead.some((pre) => path.includes(pre));
  cloud.deliverQ = (d, id, initial) => {
    const sub = d.qsubs.get(id); if (!sub || d.offline || d.holdQ) return;
    if (cloud.refusedRead(sub.path)) {
      d.qchain = d.qchain.then(() => d.page.evaluate(([i, e]) => window.__fsDeliverQErr && window.__fsDeliverQErr(i, e), [id, { code: 'permission-denied', message: 'Missing or insufficient permissions.' }]).catch(() => {}));
      d.qsubs.delete(id); return;
    }
    const rows = [];
    for (const [p, v] of cloud.store) {
      if (!p.startsWith(sub.path + '/') || p.slice(sub.path.length + 1).includes('/')) continue;
      if (!v.at || !v.at.__ts || tsCmp(v.at.__ts, sub.cur) <= 0) continue;
      rows.push([p, v]);
    }
    rows.sort((a, b) => tsCmp(a[1].at.__ts, b[1].at.__ts));
    const changes = [];
    for (const [p, v] of rows) {
      const ver = cloud.ver.get(p);
      if (sub.sent.get(p) === ver) continue;
      changes.push({ type: sub.sent.has(p) ? 'modified' : 'added', id: p.split('/').pop(), data: v });
      sub.sent.set(p, ver);
    }
    if (!changes.length && !initial) return;   /* a real listener always fires once at the start, even with nothing */
    d.qDelivered += changes.length;
    d.qChangeLog.push(...changes.map((c) => ({ id: c.id, at: c.data.at.__ts })));
    d.qchain = d.qchain.then(async () => { await sleep(40 + Math.floor(Math.random() * 100)); await d.page.evaluate(([i, c]) => window.__fsDeliverQ && window.__fsDeliverQ(i, c), [id, changes]).catch(() => {}); });
  };
  /* A device's own write shows up on its own listener at once, as a pending
     write whose server time is not known yet (the SDK's latency compensation). */
  cloud.deliverPending = (d, ops) => {
    for (const [id, sub] of d.qsubs) {
      const changes = ops.filter((o) => o.t === 'set' && o.p.slice(0, o.p.lastIndexOf('/')) === sub.path).map((o) => ({ type: 'added', id: o.p.split('/').pop(), data: { ...o.d, at: null }, pending: true }));
      if (changes.length) d.page.evaluate(([i, c]) => window.__fsDeliverQ && window.__fsDeliverQ(i, c), [id, changes]).catch(() => {});
    }
  };
  cloud.eqRows = (sub) => { const rows = []; for (const [p, v] of cloud.store) { if (!p.startsWith(sub.path + '/') || p.slice(sub.path.length + 1).includes('/')) continue; if (v[sub.f] !== sub.v) continue; rows.push({ id: p.split('/').pop(), d: v }); if (sub.lim && rows.length >= sub.lim) break; } return rows; };
  cloud.deliverEq = (d, only) => { if (d.offline) return; for (const [id, sub] of d.eqsubs) { if (only != null && only !== id) continue; const rows = cloud.eqRows(sub); const sig = JSON.stringify(rows.map((r) => [r.id, cloud.ver.get(sub.path + '/' + r.id)])); if (sub.sig === sig && only == null) continue; sub.sig = sig; d.qchain = d.qchain.then(async () => { await sleep(30 + Math.floor(Math.random() * 60)); await d.page.evaluate(([i, r]) => window.__fsDeliverEq && window.__fsDeliverEq(i, r), [id, rows]).catch(() => {}); }); } };
  cloud.reconnect = (d) => { for (const p of d.listens) deliverTo(d, p); for (const id of d.qsubs.keys()) cloud.deliverQ(d, id); };
  cloud.apply = (ops, committer, exp) => {
    if (exp) for (const [p, v] of Object.entries(exp)) if ((cloud.ver.get(p) || 0) !== v) return { error: { code: 'aborted', message: 'transaction aborted' } };
    if (ops.some((o) => cloud.refuse.some((pre) => o.p.includes(pre)))) return { error: { code: 'permission-denied', message: 'Missing or insufficient permissions.' } };
    let total = 0;
    for (const o of ops) if (o.t === 'set') {
      let raw = 0;   /* v04.93 — Bytes count as raw bytes, as Firestore counts them */
      const s = Buffer.byteLength(JSON.stringify(o.d, (k, v) => { if (v && typeof v === 'object' && typeof v.__bytes === 'string') { raw += Math.floor(v.__bytes.length * 3 / 4); return ''; } return v; })) + raw;
      if (s > MAX_DOC) return { error: { code: 'invalid-argument', message: 'document over 1 MiB at ' + o.p } };
      total += s;
    }
    if (total > MAX_REQ) return { error: { code: 'invalid-argument', message: 'request over 10 MiB' } };
    /* Strictly increasing commit times, shared by every doc of one commit. */
    const ms = Math.max(Date.now(), cloud.lastMs + 1); cloud.lastMs = ms;
    const at = { __ts: [Math.floor(ms / 1000), (ms % 1000) * 1e6] };
    if (committer) cloud.deliverPending(committer, ops);
    for (const o of ops) {
      if (o.t === 'del') { cloud.store.delete(o.p); cloud.log.push({ t: 'del', p: o.p, dev: committer && committer.name }); continue; }
      let d = JSON.parse(JSON.stringify(o.d));
      if (o.m) { const old = cloud.store.get(o.p) || {}; for (const k of Object.keys(d)) if (d[k] && typeof d[k].__inc === 'number') d[k] = (typeof old[k] === 'number' ? old[k] : 0) + d[k].__inc; d = { ...old, ...d }; }   /* v05.27 — set(…, {merge:true}) and FieldValue.increment */
      for (const k of Object.keys(d)) if (d[k] && d[k].__sts) d[k] = at;
      cloud.store.set(o.p, d);
      cloud.ver.set(o.p, (cloud.ver.get(o.p) || 0) + 1);
      cloud.log.push({ t: 'set', p: o.p, bytes: Buffer.byteLength(JSON.stringify(d)), dev: committer && committer.name, gone: !!d.gone, ms });
    }
    cloud.commits++;
    const touched = new Set(ops.map((o) => o.p));
    for (const dv of cloud.devices) {
      for (const p of touched) deliverTo(dv, p);
      for (const id of dv.qsubs.keys()) cloud.deliverQ(dv, id);
      cloud.deliverEq(dv);
    }
    return {};
  };
  return cloud;
}
async function addDevice(browser, base, cloud, name, viewport, touch, seed, opts = {}) {
  const ctx = await browser.newContext(touch ? { viewport, hasTouch: true, isMobile: true } : { viewport });
  await ctx.route('**gstatic.com/**', (r) => (d.sdkBlock ? r.abort() : r.fulfill({ status: 200, contentType: 'text/javascript', body: FAKE_SDK })));   /* v05.86 (J150): d.sdkBlock holds the SDK back */
  for (const p of ['**googleapis.com/**', '**firebaseapp.com/**', '**firebaseio.com/**']) await ctx.route(p, (r) => r.abort());
  const cfg = { firebaseConfig: { apiKey: 'fake', projectId: 'fake', authDomain: 'fake', appId: 'fake' }, notebookId: 'nb-s1' };
  /* v05.79 · J130 — a request to the real mappingmyjourney.com is a counted error (in d.errors), never a silent block. Registered first, so a check that serves
     a fake site with its own later route wins; only a request nobody served reaches this one. */
  const realSiteHit = (r) => { d.errors.push('real-site request: ' + r.request().url()); r.abort(); };
  await ctx.route('**://mappingmyjourney.com/**', realSiteHit);
  await ctx.route('**://*.mappingmyjourney.com/**', realSiteHit);
  await ctx.addInitScript('window.__pkFirstMs = 99999999;');   /* v07.00: the packs are ON as shipped, but the keeper's own timer waits for the checks that are about it (they set __pkFirstMs or call _pkKeep) */
  if (opts.init) await ctx.addInitScript(opts.init);   /* v05.97 · J176: page-side test hooks that survive a reload (__bigReads, __s1PageRetry…) */
  if (opts.builtinOff) await ctx.addInitScript('window.__builtinOff = true;');   /* v05.87: _BUILTIN_ON ships true; a check that is not about the built-in sign-in turns it off */
  await ctx.addInitScript(([db, c, recsOnly, noCfg]) => {
    /* noCfg (v05.85, J144): a fresh browser with no sync config of its own */
    try { if (!localStorage.getItem('my-notebook-v1')) localStorage.setItem('my-notebook-v1', JSON.stringify(db)); if (!noCfg) localStorage.setItem('siyagah-sync-v1', JSON.stringify(c)); } catch {}
    if (recsOnly) window.__s1RecsOnly = true;   /* test-only: this device does not read the blob */
  }, [seed, cfg, !!opts.recsOnly, !!opts.noCfg]);
  const d = { name, ctx, offline: false, eqsubs: new Map(), listens: new Set(), errors: [], dieAfterRec: null, qsubs: new Map(), qchain: Promise.resolve(), qDelivered: 0, qChangeLog: [], partHook: null, holdQ: !!opts.holdQ, failListAfter: opts.failListAfter != null ? opts.failListAfter : null, failCode: opts.failCode || null, sdkBlock: !!opts.blockSdk, grace: opts.grace || 1500 };
  await ctx.exposeBinding('__fsGet', async (_s, path, src) => {
    if ((d.offline || d.failReads) && src !== 'cache') return { error: { code: 'unavailable', message: 'Failed to get document because the client is offline.' } };   /* v05.96 · J175: d.failReads = server reads fail */
    if (cloud.refusedRead(path)) return { error: { code: 'permission-denied', message: 'Missing or insufficient permissions.' } };
    if (d.partHook && /\/recparts\//.test(path)) { const h = d.partHook; d.partHook = null; await h(path); }
    cloud.reads.push({ p: path, dev: d.name });
    if (d.hangPacksAfter != null && /\/packs\/\d/.test(path)) { if (d.hangPacksAfter <= 0) await new Promise(() => {}); d.hangPacksAfter--; }   /* v06.30 · J208 R1c: a page closed half-way through the whole read */
    await sleep(10 + Math.random() * 30);
    return { data: cloud.store.has(path) ? cloud.store.get(path) : null, ver: cloud.ver.get(path) || 0 };
  });
  await ctx.exposeBinding('__fsListEq', async (_s, path, f, v, lim) => { await sleep(10); if (d.offline) return { docs: [] }; return { docs: cloud.eqRows({ path, f, v, lim }) }; });
  await ctx.exposeBinding('__fsListenEq', async (_s, id, path, f, v, lim) => { d.eqsubs.set(id, { path, f, v, lim, sig: null }); setTimeout(() => cloud.deliverEq(d, id), 50); });
  await ctx.exposeBinding('__fsUnlistenEq', async (_s, id) => { d.eqsubs.delete(id); });
  await ctx.exposeBinding('__fsList', async (_s, path, src, after, lim) => { await sleep(10);
    if (lim) {   /* v05.96 · J175 — a paged server read: d.failReads fails it; d.failListAfter = n lets n pages through, then fails */
      if (d.offline || d.failReads || (d.failListAfter != null && d.failListAfter <= 0)) return { error: { code: 'unavailable', message: 'Failed to get documents from server.' } };
      if (d.failListAfter != null) d.failListAfter--;
    }
    let docs = []; for (const [p, v] of cloud.store) if (p.startsWith(path + '/') && !p.slice(path.length + 1).includes('/')) docs.push({ id: p.split('/').pop(), d: v });
    if (lim) { docs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)); if (after) docs = docs.filter((x) => x.id > after); docs = docs.slice(0, lim); cloud.pagedReads = (cloud.pagedReads || 0) + 1; }
    cloud.reads.push({ p: path + '/*', dev: d.name }); return { docs }; });
  /* v05.97 · J176 — where('at','>',x).orderBy('at').limit(n).startAfter(doc).get({source}): the paged first read. Rows in (at, id) order; d.failReads / d.offline / d.failListAfter (n pages
     let through, then fail) fail it with d.failCode (default 'unavailable'); cloud.pagedAt counts the pages, cloud.pageLog says which ones. Mirrors s1-fake.mjs / sync-s1.mjs. */
  await ctx.exposeBinding('__fsListAt', async (_s, path, src, cur, after, lim, le) => { await sleep(10 + (cloud.pageDelay || 0));   /* v06.04 · J188: cloud.pageDelay = how long the (stand-in) server takes to answer one page */
    if (d.offline || d.failReads || (d.failListAfter != null && d.failListAfter <= 0)) return { error: { code: d.failCode || 'unavailable', message: 'Failed to get documents from server.' } };
    if (d.failListAfter != null) d.failListAfter--;
    const cmp = (a, b) => (a[0] - b[0]) || (a[1] - b[1]);
    let rows = []; for (const [p, v] of cloud.store) { if (!p.startsWith(path + '/') || p.slice(path.length + 1).includes('/')) continue; if (!v.at || !v.at.__ts || cmp(v.at.__ts, cur) <= 0 || (le && cmp(v.at.__ts, le) > 0)) continue; rows.push({ id: p.split('/').pop(), d: v }); }
    rows.sort((a, b) => cmp(a.d.at.__ts, b.d.at.__ts) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (after) rows = rows.filter((x) => { const c = cmp(x.d.at.__ts, [after[0], after[1]]); return c > 0 || (c === 0 && x.id > after[2]); });
    if (lim) rows = rows.slice(0, lim);
    cloud.pagedAt = (cloud.pagedAt || 0) + 1; (cloud.pageLog = cloud.pageLog || []).push({ dev: d.name, after: after ? after[2] : null, n: rows.length });
    cloud.reads.push({ p: path + '/*at', dev: d.name }); return { docs: rows }; });
  /* v07.00 · J208 — the count is a plain web request (the real library has no count()): POST …/documents/notebooks/{nb}:runAggregationQuery, answered as Firestore answers it */
  await ctx.route('**/firestore.googleapis.com/**:runAggregationQuery', async (r) => {
    const H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization, content-type', 'access-control-allow-methods': 'POST' }, rq = r.request();
    if (rq.method() === 'OPTIONS') return r.fulfill({ status: 200, headers: H, body: '' });
    if (d.offline || d.failReads) return r.abort();
    if (rq.headers().authorization !== 'Bearer fake-token') return r.fulfill({ status: 403, headers: H, body: '{}' });
    const q = JSON.parse(rq.postData()).structuredAggregationQuery, wh = q.structuredQuery.where, path = decodeURIComponent(/documents\/(.*):run/.exec(rq.url())[1]) + '/' + q.structuredQuery.from[0].collectionId;
    const fs = (wh.compositeFilter ? wh.compositeFilter.filters : [wh]).map((x) => x.fieldFilter), ts = (t) => { const m = /^(.*)\.(\d+)Z$/.exec(t); return [Date.parse(m[1] + 'Z') / 1000, +m[2].padEnd(9, '0')]; }, cmp = (a, b) => (a[0] - b[0]) || (a[1] - b[1]); let n = 0;
    const ok = (t) => fs.every((f) => { const c = cmp(t, ts(f.value.timestampValue)); if (f.op === 'GREATER_THAN') return c > 0; if (f.op === 'LESS_THAN_OR_EQUAL') return c <= 0; throw new Error('op ' + f.op); });
    for (const [p, v] of cloud.store) { if (!p.startsWith(path + '/') || p.slice(path.length + 1).includes('/')) continue; if (v.at && v.at.__ts && ok(v.at.__ts)) n++; }
    cloud.counts = (cloud.counts || 0) + 1; cloud.reads.push({ p: path + '/*count', dev: d.name, n: Math.ceil(n / 1000) || 1 });
    return r.fulfill({ status: 200, headers: H, contentType: 'application/json', body: JSON.stringify([{ result: { aggregateFields: { n: { integerValue: String(n) } } }, done: true }]) });
  });
  await ctx.exposeBinding('__fsListen', async (_s, path) => { d.listens.add(path); const data = cloud.store.has(path) ? cloud.store.get(path) : null; setTimeout(() => d.page.evaluate(([p, x]) => window.__fsDeliver && window.__fsDeliver(p, x), [path, data]).catch(() => {}), 50); });
  await ctx.exposeBinding('__fsListenQ', async (_s, id, path, cur) => { d.qsubs.set(id, { path, cur, sent: new Map() }); setTimeout(() => cloud.deliverQ(d, id, true), 50); });
  await ctx.exposeBinding('__fsUnlistenQ', async (_s, id) => { d.qsubs.delete(id); });
  await ctx.exposeBinding('__fsCommit', async (_s, ops, exp) => {
    /* Offline: the SDK queues the write and lands it on reconnect. */
    while (d.offline) await sleep(100);
    while (d.holdCommits) await sleep(100);   /* v05.96 · J175: the free daily limit — the SDK keeps the commit queued */
    await sleep(10 + Math.random() * 30);
    /* A phone killed mid-seed: let `dieAfterRec` commits that touch recs land,
       then hang every later one of those forever (the blob is not touched). */
    if (d.dieAfterRec != null && ops.some((o) => /\/recs?(parts)?\//.test(o.p))) {
      if (d.dieAfterRec <= 0) await new Promise(() => {});
      d.dieAfterRec--;
    }
    const res = cloud.apply(ops, d, exp);
    /* test hook (51r): the commit lands, but this device is not told until released */
    if (d.holdAfterRec && !res.error && ops.some((o) => o.t === 'set' && o.p.endsWith('/recs/articles~a-big') && o.d.g)) { const h = d.holdAfterRec; d.holdAfterRec = null; await h; }
    return res;
  });
  const page = await ctx.newPage();
  d.page = page;
  if (opts.throttle) { d.cdp = await ctx.newCDPSession(page); await d.cdp.send('Emulation.setCPUThrottlingRate', { rate: opts.throttle }); }   /* v04.90 measurements: a phone's CPU */
  if (opts.clock) await page.clock.install({ time: opts.clock });   /* v05.11 (71a): a fake clock, installed before the page loads; it still runs in real time until the test moves it */
  page.on('dialog', (x) => x.accept().catch(() => {}));
  page.on('pageerror', (e) => d.errors.push('pageerror: ' + e));
  page.on('console', (m) => { if (m.type() === 'error' && !/net::ERR_FAILED/.test(m.text())) d.errors.push('console: ' + m.text()); });
  await page.goto(base + (opts.path || '/'), { waitUntil: 'domcontentloaded' });
  await boot(d);
  cloud.devices.push(d);
  return d;
}
async function boot(d) {
  await d.page.waitForFunction(() => window.__appBooted === true && !!document.getElementById('tree'));
  await d.page.evaluate((g) => { window.__toasts = []; const _t = toast; toast = (m, ...rest) => { window.__toasts.push(String(m)); try { return _t(m, ...rest); } catch (e) {} }; if (g) _S1_GRACE_MS = g; }, d.grace);
}
async function reopen(d) { d.qsubs.clear(); d.qDelivered = 0; d.qChangeLog = []; await d.page.reload({ waitUntil: 'domcontentloaded' }); await boot(d); }

/* v05.26 (P4) — the APP's long tasks, without the fake cloud's own work. Install in the page BEFORE the thing to measure; it records every long
   task [start, dur] and the time the fake SDK spends cloning data in batch.set / doc.set / commit (the part of a write that real Firestore does
   on its own threads); probeRead() returns the tasks with that time taken out. Nothing the app does is hidden: only those three calls. */
function probeInstall() {
  window.__pr = { lt: [], fake: [] };
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__pr.lt.push([e.startTime, e.duration]))).observe({ entryTypes: ['longtask'] }); } catch (e) {}
  const rec = (t0) => window.__pr.fake.push([t0, performance.now() - t0]);
  const fs = firebase.firestore();
  const ob = fs.batch.bind(fs);
  fs.batch = function () { const b = ob(), os = b.set, oc = b.commit; b.set = function () { const t = performance.now(); const r = os.apply(this, arguments); rec(t); return r; }; b.commit = function () { const t = performance.now(); const r = oc.apply(this, arguments); rec(t); return r; }; return b; };
  const wrapRef = (ref) => { const os = ref.set, oc = ref.collection; if (os) ref.set = function () { const t = performance.now(); const r = os.apply(this, arguments); rec(t); return r; }; if (oc) ref.collection = function () { return wrapColl(oc.apply(this, arguments)); }; return ref; };
  const wrapColl = (c) => { const od = c.doc; c.doc = function () { return wrapRef(od.apply(this, arguments)); }; return c; };
  const oc0 = fs.collection; fs.collection = function () { return wrapColl(oc0.apply(this, arguments)); };
}
function probeRead(from = 0) {
  const p = window.__pr, ov = (s, e) => p.fake.reduce((a, [t, d]) => a + Math.max(0, Math.min(e, t + d) - Math.max(s, t)), 0);
  return p.lt.filter(([s]) => s >= from).map(([s, d]) => ({ start: Math.round(s), dur: Math.round(d), fake: Math.round(ov(s, s + d)), app: Math.round(d - ov(s, s + d)) }));
}
const on = (d, fn, arg) => d.page.evaluate(fn, arg);
const recWrites = (cloud, from) => cloud.log.slice(from).filter((o) => o.t === 'set' && o.p.startsWith(NB + '/recs/')).map((o) => o.p.slice((NB + '/recs/').length));
const partWrites = (cloud, from) => cloud.log.slice(from).filter((o) => o.t === 'set' && o.p.startsWith(NB + '/recparts/'));
/* Nothing in flight on this device and nothing written for 1.5s. */
async function quiet(cloud, d, ms = 30000) {
  const t0 = Date.now(); let last = cloud.log.length, since = Date.now();
  while (Date.now() - t0 < ms) {
    await sleep(250);
    const busy = await on(d, () => !!_s1Busy || !!_pushInFlight || !!_syncPushTimer || !!_s1KickTimer || _pullInFlight).catch(() => true);
    if (cloud.log.length !== last || busy) { last = cloud.log.length; since = Date.now(); }
    else if (Date.now() - since > 1500) return true;
  }
  return false;
}
const push = (cloud, d) => on(d, () => { persist(); flushPendingPush(); }).then(() => sleep(300)).then(() => quiet(cloud, d));
const liveDB = (d) => on(d, () => JSON.parse(JSON.stringify(DB)));
const stat = (d) => on(d, () => JSON.parse(JSON.stringify(window._s1Stat)));
async function waitSeeded(cloud, d, ms = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if ((await stat(d)).seeded) { await quiet(cloud, d); return true; } await sleep(300); }
  return false;
}
async function assembleEquals(cloud, d) {
  const dev = await liveDB(d);
  const { db, missingParts } = assembleRecs(cloud.store, NB);
  if (!db) return { ok: false, why: 'no _head~0 rec', dev };
  const ok = missingParts === 0 && canonDB(db) === canonDB(dev);
  return { ok, why: ok ? '' : (missingParts ? missingParts + ' parts missing' : diffDB(db, dev)), dev, db };
}
async function freshDevice(browser, base, vp, seed = seedDB(), cloud = makeCloud()) {
  const d = await addDevice(browser, base, cloud, 'dev', { width: vp.w, height: vp.h }, vp.touch, seed);
  return { cloud, d };
}
export { probeInstall, probeRead, FAKE_SDK, NB, MAX_DOC, MAX_REQ, sleep, results, check, makeCloud, addDevice, boot, reopen, on, recWrites, partWrites, quiet, push, liveDB, stat, waitSeeded, assembleEquals, freshDevice };
