// Price checker for the partner e-shops and the OPPO e-shop.
//   GET  /api/pricewatch                    -> saved state (links, latest prices, history, shop status)
//   POST /api/pricewatch {op:'check'}       -> read the OPPO store and every linked product page now
//   POST /api/pricewatch {op:'discover', shop}  -> look for OPPO product pages on one shop
//   POST /api/pricewatch {op:'link', shop, ean, url | none}  -> set, clear or mark "not sold" by hand
//   POST /api/pricewatch {op:'links', items}    -> add links paired in the dashboard
//   POST /api/pricewatch {op:'dismiss', shop, url}  -> forget a found page that isn't ours
//   POST /api/pricewatch {op:'eol', key, on}    -> mark a model family ('family:reno15') or a product as end of life
//   POST /api/pricewatch {op:'products', items, watch, models, hash}  -> the EANs we sell (pages are paired by EAN), the ones to
//        watch, and the products on the Prices tab (model + storage) to look up on Zboží.cz
//   POST /api/pricewatch {op:'zlink', key, url}  -> the Zboží.cz page of one product, pasted by hand
//   POST /api/pricewatch {op:'reset', shop | 'all'}  -> start a shop (or every shop) over: forget its links, prices and searches
// Used, refurbished and unpacked goods (Mobil Pohotovost's …-b-pouzity-…, …-zanovni-…) are never compared: such pages
// are unpaired as soon as they are recognised and remembered, so they are not found or paired again.
// Shops that can't be read directly (Alza) and products without a link get their offer from Zboží.cz.
//   POST /api/pricewatch {op:'ingest', shop, items}  -> prices read on someone's computer (tools/shop-sync.mjs: Alza via
//        alza-mcp-community, Planeo by plain reading); needs the upload password like publishing data
//   GET  with "Authorization: Bearer <CRON_SECRET>" -> the daily run (Vercel cron)
import { storeReady, readBytes, writeBytes } from '../lib/runrates-store.js';
import { refresh as refreshStore, readSaved as readStore, seed as storeSeed } from '../lib/oppo-prices-store.js';
import { SHOPS, OPPO, ZBOZI, HEUREKA, shopById, ownsUrl, discoverShop, checkPages, zboziProduct, heurekaProduct, pool, usedReason } from '../lib/pricewatch.js';
import { isCron } from './prices.js';
import { safeEqual } from '../lib/auth.js';

const FILE = 'runrates/pricewatch.json';
const BUDGET_MS = 50000; // the function may run 60 s (vercel.json)
const HIST = 80;
const json = (o, status = 200) => new Response(JSON.stringify(o), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

const blank = () => ({ v: 1, checkedAt: null, shops: {}, links: {}, latest: {}, history: {}, eshop: {}, candidates: {}, products: [], watch: [], models: [], productsHash: '', zr: {}, zlinks: {}, compAt: null, eol: ['family:reno15'], seen: {}, ignored: {}, used: {}, rot: 0, running: null });
async function load() {
  const b = await readBytes(FILE);
  if (!b) return blank();
  try { return { ...blank(), ...JSON.parse(b.toString('utf8')) }; } catch { return blank(); }
}
const save = (st) => writeBytes(FILE, Buffer.from(JSON.stringify(st)), 'application/json');
// Long runs fetch first and write after; re-reading right before the write keeps links someone added meanwhile.
async function mutate(fn) { const st = await load(); scrub(st); const r = await fn(st); await save(st); return r ?? st; }

/* ---------- used goods ---------- */
// st.used[shop][url] = {why, name, at}: pages that sell used, refurbished or unpacked goods
function markUsed(st, shop, url, why, name, at) {
  if (!url) return;
  const m = st.used[shop] || (st.used[shop] = {});
  if (!m[url]) m[url] = { why: String(why || 'used').slice(0, 120), name: name ? String(name).slice(0, 140) : undefined, at };
  const keys = Object.keys(m);
  if (keys.length > 600) for (const k of keys.slice(0, keys.length - 600)) delete m[k];
}
const isUsed = (st, shop, url) => !!(url && st.used?.[shop]?.[url]);
// unpair a page that turned out to be used; its prices go too (they were never the new product's)
function dropUsed(st, key, why, at) {
  const l = st.links[key];
  const [shop] = key.split('|');
  markUsed(st, shop, l?.url, why, l?.name || st.latest[key]?.name, at);
  delete st.links[key]; delete st.latest[key]; delete st.history[key];
  const sh = st.shops[shop] || (st.shops[shop] = {});
  sh.usedRemoved = (sh.usedRemoved || 0) + 1; sh.usedAt = at;
}
// links and found pages whose link or name already says used (…-b-pouzity-…, "rozbaleno"): out, without reading them
function scrub(st, at = new Date().toISOString()) {
  let n = 0;
  st.used = st.used || {};
  for (const [key, l] of Object.entries(st.links || {})) {
    if (!l?.url) continue;
    const [shop] = key.split('|');
    const why = usedReason({ url: l.url, name: l.name || st.latest?.[key]?.name }) || (isUsed(st, shop, l.url) && l.src !== 'manual' ? st.used[shop][l.url].why : null);
    if (why) { dropUsed(st, key, why, at); n++; }
  }
  for (const [shop, list] of Object.entries(st.candidates || {})) {
    const keep = (list || []).filter((c) => { const why = isUsed(st, shop, c.url) ? 'known' : usedReason({ url: c.url, name: c.name }); if (why && why !== 'known') markUsed(st, shop, c.url, why, c.name, at); return !why; });
    if (keep.length !== (list || []).length) { st.candidates[shop] = keep; n++; }
  }
  return n;
}

function publicState(st, extra = {}) {
  const { seen, ignored, used, ...rest } = st;
  const usedN = Object.fromEntries(Object.entries(used || {}).map(([k, m]) => [k, Object.keys(m || {}).length]));
  return { ...rest, usedN, zboziOn: ZBOZI_ON, compSite: SITE ? { id: SITE.id, name: SITE.name } : null, shopList: [...SHOPS, OPPO, ZBOZI].map(({ id, name, partner, domain }) => ({ id, name, partner, domain })), ...extra };
}

function record(st, key, r, at) {
  const day = at.slice(0, 10);
  const prev = st.latest[key] || {};
  if (r.err) { st.latest[key] = { ...prev, err: r.err, tried: at, blocked: r.blocked || undefined, gone: r.gone || undefined }; return; }
  const { all, skipped, ...keep } = r;
  st.latest[key] = { ...keep, at, tried: at };
  pushHist(st, key, r.price, r.avail, day);
}
// one point per change (and at most one per day): [day, price, in stock 1/0/null]
function pushHist(st, key, price, avail, day) {
  const h = st.history[key] || (st.history[key] = []);
  const a = avail === 'in' ? 1 : avail ? 0 : null;
  const last = h[h.length - 1];
  if (last && last[1] === price && last[2] === a) return;
  if (last && last[0] === day) h[h.length - 1] = [day, price, a]; else h.push([day, price, a]);
  if (h.length > HIST) h.splice(0, h.length - HIST);
}

// The OPPO store list (oppo.com/cz/store) is the e-shop's own price for each model.
function recordStore(st, store) {
  if (!store?.items?.length) return;
  for (const i of store.items) record(st, `oppo|${i.code}`, { price: i.price, rrp: i.rrp, avail: i.soldOut ? 'out' : 'in', name: i.name, url: i.url, promoCode: i.promoCode || undefined }, store.fetchedAt || new Date().toISOString());
}

async function storeList(doRefresh, by) {
  if (doRefresh) { try { return await refreshStore(by); } catch { /* keep the saved list */ } }
  return (await readStore()) || await storeSeed();
}

// shops read from a computer (shop-sync) are skipped while that keeps running: the server is turned away there
const SYNC_FRESH = 3 * 864e5;
const synced = (st, shop) => st.shops?.[shop]?.via === 'sync' && Date.now() - (Date.parse(st.shops[shop].syncAt || 0) || 0) < SYNC_FRESH;
function linkList(st, only) {
  const out = [];
  for (const [key, l] of Object.entries(st.links)) {
    if (!l?.url || l.none || (only && !only.has(key))) continue;
    const [shop, ean] = key.split('|');
    if (!shopById(shop) || shop === 'oppo' || (!only && synced(st, shop))) continue;
    out.push({ key, shop, ean, url: l.url });
  }
  const t = (k) => Date.parse(st.latest[k]?.tried || 0) || 0;
  return out.sort((a, b) => t(a.key) - t(b.key));
}

function applyChecks(st, results, at) {
  const stat = {};
  for (const [key, r] of Object.entries(results)) {
    const [shop] = key.split('|');
    if (shop === 'oppo') {
      // product pages of the OPPO e-shop: prices of the storage/colour versions, when the page lists them with EANs
      for (const v of r.all || []) if (v.ean && v.price != null) st.eshop[v.ean] = { price: v.price, avail: v.avail, name: v.name, code: key.split('|')[1], at };
      continue;
    }
    // a used or refurbished page is unpaired (when it is still the page that was read)
    if (r.used) { if (st.links[key]?.url === r.url) dropUsed(st, key, r.used, at); continue; }
    if (r.skipped && st.latest[key]) { st.latest[key].tried = at; } else record(st, key, r, at);
    const s = stat[shop] || (stat[shop] = { ok: 0, err: 0, blocked: 0 });
    if (r.blocked) s.blocked++; else if (r.err) s.err++; else s.ok++;
  }
  for (const [id, s] of Object.entries(stat)) {
    const prev = st.shops[id] || {};
    const status = s.ok ? 'ok' : s.blocked ? 'blocked' : 'error';
    st.shops[id] = { ...prev, status, checkedAt: at, ok: s.ok, err: s.err + s.blocked, note: status === 'blocked' ? `${shopById(id).name} refuses automatic reading. Prices from there can't be checked from the server.` : status === 'error' ? 'Product pages could not be read; open a link to check it still works.' : '' };
  }
}

async function runCheck({ deadline, only = null, refresh = true, by = '' }) {
  const store = await storeList(refresh && !only, by || 'price check');
  const st0 = await load();
  const list = linkList(st0, only);
  const oppoPages = only ? [] : (store.items || []).filter((i) => i.url && ownsUrl(OPPO, i.url)).map((i) => ({ key: `oppo|${i.code}`, shop: 'oppo', url: i.url, all: true }));
  const results = await checkPages([...list, ...oppoPages], { deadline });
  const at = new Date().toISOString();
  const left = list.filter((l) => !results[l.key]).length;
  return mutate((st) => {
    if (!only) recordStore(st, store);
    applyChecks(st, results, at);
    if (!only) st.checkedAt = at;
    st.running = null;
    return { st, left, results, checked: Object.keys(results).filter((k) => !k.startsWith('oppo|')).length };
  });
}

async function runDiscover(shop, { deadline, by = '' }) {
  const st0 = await load();
  const known = new Set((st0.products || []).map((p) => p.ean));
  const linked = new Set([...Object.entries(st0.links).filter(([k, l]) => k.startsWith(shop.id + '|') && l?.url).map(([, l]) => l.url), ...(st0.ignored[shop.id] || []), ...Object.keys(st0.used?.[shop.id] || {})]);
  const r = await discoverShop(shop, { known, seen: st0.seen[shop.id] || {}, linked, deadline });
  const at = new Date().toISOString();
  return mutate((st) => {
    let added = 0;
    for (const u of r.used || []) {
      markUsed(st, shop.id, u.url, u.why, u.name, at);
      for (const [k, l] of Object.entries(st.links)) if (k.startsWith(shop.id + '|') && l?.url === u.url) dropUsed(st, k, u.why, at);
    }
    for (const l of r.links) {
      const key = `${shop.id}|${l.ean}`;
      const cur = st.links[key];
      if (cur?.none || cur?.src === 'manual') continue;
      if (!cur || cur.url !== l.url) { st.links[key] = { url: l.url, src: 'auto', at, by: by || undefined }; added++; }
      record(st, key, { price: l.price, avail: l.avail, name: l.name, ean: l.ean }, at);
    }
    const linkedNow = new Set(Object.values(st.links).map((l) => l?.url).filter(Boolean));
    const ign = new Set(st.ignored[shop.id] || []);
    const cand = new Map((st.candidates[shop.id] || []).map((c) => [c.url, c]));
    for (const c of r.candidates) cand.set(c.url, { ...c, at });
    st.candidates[shop.id] = [...cand.values()].filter((c) => !linkedNow.has(c.url) && !ign.has(c.url) && !isUsed(st, shop.id, c.url)).slice(-150);
    // pages looked at: skipped for 30 days, forgotten after 60
    const seen = { ...(st.seen[shop.id] || {}), ...r.seen };
    const cut = Date.now() - 60 * 864e5;
    st.seen[shop.id] = Object.fromEntries(Object.entries(seen).filter(([, d]) => Date.parse(d) > cut).slice(-2500));
    const prev = st.shops[shop.id] || {};
    const status = r.status === 'blocked' ? 'blocked' : r.links.length ? 'ok' : (prev.status && prev.status !== 'blocked' ? prev.status : 'new');
    st.shops[shop.id] = { ...prev, status, discAt: at, found: r.links.length, added, pages: r.pages, urls: r.urls, usedSkipped: (r.used || []).length, discNote: r.note || '', note: r.status === 'blocked' ? r.note : prev.note };
    st.running = null;
    return { st, found: r.links.length, added, used: (r.used || []).length, candidates: r.candidates.length, status: r.status, note: r.note };
  });
}

// A comparison site fills the gaps (Planeo, Alza when the shop sync is off): every product on the Prices tab (model +
// storage) once a day. Its page is the one pasted in the dashboard, the one found before, or found by its page name;
// the sites are never searched (robots.txt).
// Heureka.cz by default (HEUREKA_READ=0 turns it off). Zboží.cz does not allow taking data from its database without
// Seznam's written consent and sends the server to a Seznam login; ZBOZI_READ=1 uses it instead once there is consent.
const ZBOZI_ON = process.env.ZBOZI_READ === '1';
const SITE = ZBOZI_ON ? ZBOZI : process.env.HEUREKA_READ === '0' ? null : HEUREKA;
const onSite = (u) => !!(u && SITE && ownsUrl(SITE, u));
const COMP_FRESH = 20 * 3600e3;
const NONE_RETRY = 3 * 864e5;
const zModels = (st) => (st.models || []).filter((m) => m?.key && m.model);
async function zRead(st0, m) {
  const pasted = onSite(st0.zlinks?.[m.key]) ? st0.zlinks[m.key] : null;
  const prev = st0.zr?.[m.key];
  const known = !pasted && prev?.site === SITE.id && prev.url && !prev.none ? prev.url : null;
  const args = { model: m.model, rom: m.rom || null, type: m.type, names: m.names || [], url: pasted, known };
  return { ...(await (SITE.id === 'heureka' ? heurekaProduct(args) : zboziProduct(args))), pasted: pasted || undefined, site: SITE.id };
}
function zSave(st, res, at) {
  st.zr = st.zr || {};
  for (const [k, r] of Object.entries(res)) {
    const cur = st.zr[k];
    st.zr[k] = r.err && cur?.offers?.length && !r.gone ? { ...cur, err: r.err, tried: at } : { ...r, at: r.err ? cur?.at : at, tried: at };
    // price history of the shops' offers on the comparison site, so Alza and Planeo get a history too
    for (const o of r.offers || []) if (o.shop) pushHist(st, `z|${o.shop}|${k}`, o.price, o.avail, at.slice(0, 10));
  }
}
async function runCompare({ deadline, force = false }) {
  if (!SITE) {
    // nothing is read; offers read earlier are dropped so no old price is shown
    const st = await mutate((s) => { if (s.zr && Object.keys(s.zr).length) s.zr = {}; delete s.comp; delete s.compx; s.shops.cmp = { status: 'off' }; s.running = null; });
    return { st, left: 0, done: 0 };
  }
  const st0 = await load();
  const models = zModels(st0);
  const zr = st0.zr || {};
  const tried = (k) => Date.parse(zr[k]?.tried || 0) || 0;
  const pastedOf = (k) => (onSite(st0.zlinks?.[k]) ? st0.zlinks[k] : undefined);
  const due = (m) => force || zr[m.key]?.site !== SITE.id || pastedOf(m.key) !== zr[m.key]?.pasted || Date.now() - tried(m.key) > (zr[m.key]?.none ? NONE_RETRY : COMP_FRESH);
  // a site that turned the server away is asked again after a week, not every day (Start over asks at once)
  const cmp = st0.shops?.cmp;
  if (!force && cmp?.site === SITE.id && cmp.status === 'blocked' && Date.now() - (Date.parse(cmp.checkedAt || 0) || 0) < 7 * 864e5) {
    const st = await mutate((s) => { s.running = null; });
    return { st, left: 0, done: 0 };
  }
  const todo = models.filter(due).sort((a, b) => tried(a.key) - tried(b.key));
  const res = {};
  let blocked = 0;
  await pool(todo, SITE.id === 'heureka' ? 2 : 3, async (m) => {
    if (blocked >= 2) return;
    const r = await zRead(st0, m);
    if (r.blocked || /consent/.test(r.err || '')) blocked++;
    res[m.key] = r;
  }, deadline - 4000);
  const at = new Date().toISOString();
  return mutate((st) => {
    zSave(st, res, at);
    const keys = new Set(models.map((m) => m.key));
    for (const k of Object.keys(st.zr)) if (!keys.has(k) && Date.now() - (Date.parse(st.zr[k].tried || 0) || 0) > 7 * 864e5) delete st.zr[k];
    delete st.comp; delete st.compx; // the old results by EAN (from the search)
    const okN = Object.values(res).filter((r) => r.offers?.length).length;
    // why nothing came back, for the shop card
    const errs = {};
    for (const r of Object.values(res)) if (r.err) errs[r.err] = (errs[r.err] || 0) + 1;
    const topErr = Object.entries(errs).sort((x, y) => y[1] - x[1])[0];
    const noneN = Object.values(res).filter((r) => r.none).length;
    // results from the other site (Zboží.cz before) are dropped
    for (const k of Object.keys(st.zr)) if (st.zr[k].site !== SITE.id) delete st.zr[k];
    const prevS = st.shops.cmp?.site === SITE.id ? st.shops.cmp : {};
    delete st.shops.zbozi;
    st.shops.cmp = { ...prevS, site: SITE.id, status: blocked >= 2 ? 'blocked' : okN || !todo.length ? 'ok' : (prevS.status || 'new'), checkedAt: todo.length ? at : prevS.checkedAt, found: Object.values(st.zr).filter((c) => c.offers?.length).length,
      ...(todo.length ? { lastErr: topErr ? `${topErr[0]} (${topErr[1]}×)` : undefined, lastNone: noneN || undefined, lastOk: okN } : {}) };
    if (todo.length) st.compAt = at;
    st.running = null;
    return { st, left: todo.filter((m) => !res[m.key]).length, done: Object.keys(res).length };
  });
}

async function lock(op) {
  return mutate((st) => {
    if (st.running && Date.now() - Date.parse(st.running.at) < 65000) return { busy: st.running };
    st.running = { op, at: new Date().toISOString() };
    return { busy: null };
  });
}
const unlock = () => mutate((st) => { st.running = null; }).catch(() => {});

export async function GET(request) {
  if (!storeReady()) return json({ error: 'No Blob store is connected to this Vercel project yet.' }, 503);
  if (!isCron(request)) {
    const st = await load();
    // pages already known to be used (from their link) are unpaired on the first look, not at the next check
    if (scrub(st)) await save(st).catch(() => {});
    return json(publicState(st));
  }
  // daily run: OPPO store + every linked page, then (time permitting) look for new pages on one shop in turn
  const t0 = Date.now();
  const deadline = t0 + BUDGET_MS;
  await lock('daily check');
  try {
    const c = await runCheck({ deadline: deadline - 30000, by: 'daily check' });
    const z = await runCompare({ deadline: deadline - 12000 });
    let d = null;
    if (Date.now() < deadline - 12000) {
      const st = await load();
      const shop = SHOPS[(st.rot || 0) % SHOPS.length];
      await mutate((s) => { s.rot = ((s.rot || 0) + 1) % SHOPS.length; });
      d = await runDiscover(shop, { deadline, by: 'daily check' });
      d = { shop: shop.id, found: d.found, added: d.added };
    }
    return json({ ok: true, checked: c.checked, left: c.left, zbozi: { done: z.done, left: z.left }, discovered: d });
  } catch (e) {
    await unlock();
    return json({ error: String(e.message || e) }, 500);
  }
}

const EAN_RE = /^\d{8,14}$/;
const ID_RE = /^(?:\d{8,14}|x-[a-z0-9-]{2,80})$/;
export async function POST(request) {
  if (!storeReady()) return json({ error: 'No Blob store is connected to this Vercel project yet.' }, 503);
  let by = '';
  try { by = decodeURIComponent(request.headers.get('x-by') || '').slice(0, 60); } catch { by = ''; }
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  const op = String(body?.op || '');
  const deadline = Date.now() + BUDGET_MS;

  if (op === 'check' || op === 'discover') {
    const shop = op === 'discover' ? shopById(String(body.shop || '')) : null;
    if (op === 'discover' && (!shop || shop.id === 'oppo')) return json({ error: 'Unknown shop.' }, 400);
    const l = await lock(op);
    if (l.busy) return json(publicState(await load(), { busy: l.busy }), 409);
    try {
      if (op === 'check') {
        const r = await runCheck({ deadline: deadline - 22000, by, refresh: !body.continue });
        const z = await runCompare({ deadline });
        return json(publicState(z.st, { left: r.left + z.left, checked: r.checked, compared: z.done }));
      }
      const r = await runDiscover(shop, { deadline: deadline - 12000, by });
      // read the pages that were just paired by name/EAN in earlier runs but never checked
      return json(publicState(r.st, { found: r.found, added: r.added, newCandidates: r.candidates, discStatus: r.status, discNote: r.note }));
    } catch (e) { await unlock(); return json({ error: String(e.message || e) }, 500); }
  }

  if (op === 'link') {
    const shop = shopById(String(body.shop || ''));
    const ean = String(body.ean || '');
    if (!shop || shop.id === 'oppo' || shop.id === 'zbozi' || !ID_RE.test(ean)) return json({ error: 'Unknown shop or product.' }, 400);
    const key = `${shop.id}|${ean}`;
    const url = String(body.url || '').trim();
    if (url && !ownsUrl(shop, url)) return json({ error: `That link isn't on ${shop.domain}.` }, 400);
    const why = url ? usedReason({ url }) : null;
    if (why) return json({ error: `That page sells a used or unpacked product (${why}). Only new products are compared; paste the link to the new one.` }, 400);
    const at = new Date().toISOString();
    await mutate((st) => {
      const name = String(body.name || '').slice(0, 140) || undefined;
      const old = st.links[key]?.url;
      if (body.none) st.links[key] = { none: true, at, by: by || undefined };
      else if (!url && body.used && old) dropUsed(st, key, `marked as used${by ? ' by ' + by : ''}`, at);
      else if (!url) {
        delete st.links[key]; delete st.latest[key];
        // a removed page is not found or paired again by itself (pasting it back by hand still works)
        if (old) st.ignored[shop.id] = [...new Set([...(st.ignored[shop.id] || []), old])].slice(-500);
      } else {
        st.links[key] = { url, src: 'manual', at, by: by || undefined, name };
        st.ignored[shop.id] = (st.ignored[shop.id] || []).filter((u) => u !== url);
      }
      if (url) st.candidates[shop.id] = (st.candidates[shop.id] || []).filter((c) => c.url !== url);
    });
    if (!url) return json(publicState(await load()));
    const r = await runCheck({ deadline: Date.now() + 25000, only: new Set([key]), refresh: false });
    const u = r.results?.[key];
    return json(publicState(r.st, { result: r.st.latest[key] || (u?.used ? { used: u.used, err: u.err } : null) }));
  }

  if (op === 'links') {
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 100);
    const at = new Date().toISOString();
    const keys = await mutate((st) => {
      const ks = new Set();
      for (const it of items) {
        const shop = shopById(String(it?.shop || ''));
        const ean = String(it?.ean || '');
        const url = String(it?.url || '').trim();
        if (!shop || shop.id === 'oppo' || shop.id === 'zbozi' || !ID_RE.test(ean) || !ownsUrl(shop, url)) continue;
        if (isUsed(st, shop.id, url) || usedReason({ url, name: it.name })) continue;
        const key = `${shop.id}|${ean}`;
        if (st.links[key]) continue;
        st.links[key] = { url, src: it.src === 'new' ? 'new' : 'match', at, by: by || undefined, name: String(it.name || '').slice(0, 140) || undefined };
        st.candidates[shop.id] = (st.candidates[shop.id] || []).filter((c) => c.url !== url);
        ks.add(key);
      }
      return ks;
    });
    if (!keys.size) return json(publicState(await load(), { added: 0 }));
    const r = await runCheck({ deadline, only: keys, refresh: false });
    return json(publicState(r.st, { added: keys.size }));
  }

  if (op === 'ingest') {
    if (process.env.UPLOAD_PASSWORD && !safeEqual(request.headers.get('x-upload-key') || '', process.env.UPLOAD_PASSWORD)) return json({ error: 'The upload password is wrong.' }, 403);
    const shop = shopById(String(body.shop || ''));
    if (!shop || shop.id === 'oppo' || shop.id === 'zbozi') return json({ error: 'Unknown shop.' }, 400);
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 600);
    const at = new Date().toISOString();
    const n = (v) => { const x = Number(v); return Number.isFinite(x) && x >= 20 && x < 500000 ? Math.round(x * 100) / 100 : null; };
    let saved = 0;
    const st = await mutate((s) => {
      for (const it of items) {
        const ean = String(it?.ean || '');
        const url = String(it?.url || '').trim();
        if (!ID_RE.test(ean) || (url && !ownsUrl(shop, url))) continue;
        const key = `${shop.id}|${ean}`;
        const cur = s.links[key];
        if (cur?.none) continue;
        const why = (it.used ? String(it.used).slice(0, 120) : null) || usedReason({ url, name: it.name }) || (it.condition ? usedReason({ cond: String(it.condition) }) : null);
        if (why) { if (cur?.url && cur.url === url) dropUsed(s, key, why, at); else markUsed(s, shop.id, url, why, it.name, at); continue; }
        if (!cur || (cur.src !== 'manual' && url && cur.url !== url)) { if (!url) continue; s.links[key] = { url, src: 'sync', at, code: it.code ? String(it.code).slice(0, 40) : undefined }; }
        else if (it.code && !cur.code) cur.code = String(it.code).slice(0, 40);
        if (it.err) { record(s, key, { err: String(it.err).slice(0, 160) }, at); continue; }
        const price = n(it.price);
        if (price == null) continue;
        const promo = n(it.promoPrice);
        record(s, key, { price, promoPrice: promo != null && promo < price ? promo : undefined, promoCode: it.promoCode ? String(it.promoCode).slice(0, 24) : undefined, avail: ['in', 'out', 'order', 'pre'].includes(it.avail) ? it.avail : null, name: String(it.name || '').slice(0, 140) || undefined }, at);
        saved++;
      }
      s.shops[shop.id] = { ...(s.shops[shop.id] || {}), via: 'sync', syncAt: at, syncN: saved, syncAgent: String(body.agent || '').slice(0, 80) || undefined };
    });
    return json(publicState(st, { saved }));
  }

  if (op === 'reset') {
    // start over: the shop's links (also the ones paired by hand), prices, history, found pages and searches are
    // forgotten; the next search and check fill them in again. Pages known to be used stay remembered, end of life
    // stays. For every shop at once, the links read by the shop sync on a computer (Alza) are kept: it checks them daily.
    const all = body.shop === 'all';
    const ids = all ? SHOPS.map((x) => x.id) : SHOPS.some((x) => x.id === body.shop) ? [String(body.shop)] : null;
    if (!ids) return json({ error: 'Unknown shop.' }, 400);
    const l = await lock('reset');
    if (l.busy) return json(publicState(await load(), { busy: l.busy }), 409);
    const at = new Date().toISOString();
    let gone = 0;
    let st;
    try { st = await mutate((s) => {
      for (const id of ids) {
        const keep = (k) => all && s.links[k]?.src === 'sync';
        for (const k of Object.keys(s.links)) if (k.startsWith(id + '|') && !keep(k)) { delete s.links[k]; gone++; }
        for (const k of Object.keys(s.latest)) if (k.startsWith(id + '|') && !s.links[k]) delete s.latest[k];
        for (const k of Object.keys(s.history)) if ((k.startsWith(id + '|') && !s.links[k]) || k.startsWith(`z|${id}|`)) delete s.history[k];
        delete s.candidates[id]; delete s.seen[id]; delete s.ignored[id];
        const prev = s.shops[id] || {};
        s.shops[id] = { via: prev.via, syncAt: prev.syncAt, syncN: prev.syncN, syncAgent: prev.syncAgent, resetAt: at, resetBy: by || undefined };
      }
      if (all) { s.zr = {}; delete s.comp; delete s.compx; s.compAt = null; delete s.shops.zbozi; s.shops.cmp = {}; for (const k of Object.keys(s.history)) if (k.startsWith('z|')) delete s.history[k]; }
      s.running = null;
    }); } catch (e) { await unlock(); return json({ error: String(e.message || e) }, 500); }
    return json(publicState(st, { reset: ids, removed: gone }));
  }

  if (op === 'zlink') {
    if (!SITE) return json({ error: 'No comparison site is read.' }, 400);
    // the comparison-site page of one product, pasted by hand ('' goes back to finding it by name)
    const key = String(body.key || '');
    const url = String(body.url || '').trim().replace(/#.*$/, '');
    if (!key || key.length > 160) return json({ error: 'Bad request.' }, 400);
    let clean = '';
    try { const u = new URL(url); const v = u.searchParams.get('varianta'); clean = `${u.origin}${u.pathname.replace(/\/?$/, '/')}${SITE.id === 'zbozi' && v ? `?varianta=${v}` : ''}`; } catch { clean = ''; }
    // product pages only, the tracking parameters dropped: zbozi.cz/vyrobek/<name>/ (?varianta=…) or <category>.heureka.cz/<name>/
    const okPath = SITE.id === 'zbozi' ? /^https?:\/\/[^/]+(?:\/zbozi)?\/vyrobek\/[a-z0-9-]+\/(?:\?varianta=[a-z0-9-]+)?$/i : /^https?:\/\/(?:(?!www\.)[a-z-]+\.heureka\.cz|[^/]+\/heureka\/[a-z-]+)\/[a-z0-9-]+\/$/i;
    if (url && (!clean || !onSite(url) || !okPath.test(clean))) return json({ error: SITE.id === 'zbozi' ? 'Paste the link to a product page on zbozi.cz (zbozi.cz/vyrobek/…).' : 'Paste the link to a product page on Heureka.cz (for example mobilni-telefony.heureka.cz/oppo-…/).' }, 400);
    const st0 = await mutate((s) => { s.zlinks = s.zlinks || {}; if (clean) s.zlinks[key] = clean; else delete s.zlinks[key]; });
    const m = zModels(st0).find((x) => x.key === key);
    if (!m) return json(publicState(st0));
    const r = await zRead(st0, m);
    const at = new Date().toISOString();
    const st = await mutate((s) => { zSave(s, { [key]: r }, at); });
    return json(publicState(st, { result: st.zr[key] }));
  }

  if (op === 'eol') {
    const key = String(body.key || '');
    if (!/^(family|row):[\w|. -]{1,160}$/.test(key)) return json({ error: 'Bad request.' }, 400);
    const st = await mutate((s) => { const set = new Set(s.eol || []); if (body.on) set.add(key); else set.delete(key); s.eol = [...set].slice(-300); });
    return json(publicState(st));
  }

  if (op === 'dismiss') {
    const shop = shopById(String(body.shop || ''));
    const url = String(body.url || '');
    if (!shop || shop.id === 'oppo') return json({ error: 'Unknown shop.' }, 400);
    const st = await mutate((s) => {
      s.candidates[shop.id] = (s.candidates[shop.id] || []).filter((c) => c.url !== url);
      s.ignored[shop.id] = [...new Set([...(s.ignored[shop.id] || []), url])].slice(-500);
    });
    return json(publicState(st));
  }

  if (op === 'products') {
    const items = (Array.isArray(body.items) ? body.items : []).filter((p) => EAN_RE.test(String(p?.ean || ''))).slice(0, 1000)
      .map((p) => ({ ean: String(p.ean), name: String(p.name || '').slice(0, 120) }));
    const watch = (Array.isArray(body.watch) ? body.watch : []).map(String).filter((e) => EAN_RE.test(e)).slice(0, 400);
    // the products on the Prices tab (model name and storage), looked up on Zboží.cz
    const models = (Array.isArray(body.models) ? body.models : []).filter((m) => m && typeof m.key === 'string' && m.key.length <= 160 && typeof m.model === 'string').slice(0, 300)
      .map((m) => ({ key: m.key, model: m.model.slice(0, 100), rom: Number.isFinite(+m.rom) && +m.rom > 0 ? +m.rom : null, type: String(m.type || '').slice(0, 12), names: (Array.isArray(m.names) ? m.names : []).filter((n) => typeof n === 'string').slice(0, 4).map((n) => n.slice(0, 120)) }));
    const st = await mutate((s) => { s.products = items; s.watch = watch; if (Array.isArray(body.models)) s.models = models; s.productsHash = String(body.hash || '').slice(0, 64); });
    return json(publicState(st));
  }

  return json({ error: 'Unknown operation.' }, 400);
}
