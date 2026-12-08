// Price checker for the partner e-shops and the OPPO e-shop.
//   GET  /api/pricewatch                    -> saved state (links, latest prices, history, shop status)
//   POST /api/pricewatch {op:'check'}       -> read the OPPO store and every linked product page now
//   POST /api/pricewatch {op:'discover', shop}  -> look for OPPO product pages on one shop
//   POST /api/pricewatch {op:'link', shop, ean, url | none}  -> set, clear or mark "not sold" by hand
//   POST /api/pricewatch {op:'links', items}    -> add links paired in the dashboard
//   POST /api/pricewatch {op:'dismiss', shop, url}  -> forget a found page that isn't ours
//   POST /api/pricewatch {op:'products', items, hash}  -> the EANs we sell (so pages can be paired by EAN)
//   GET  with "Authorization: Bearer <CRON_SECRET>" -> the daily run (Vercel cron)
import { storeReady, readBytes, writeBytes } from '../lib/runrates-store.js';
import { refresh as refreshStore, readSaved as readStore, seed as storeSeed } from '../lib/oppo-prices-store.js';
import { SHOPS, OPPO, shopById, ownsUrl, discoverShop, checkPages } from '../lib/pricewatch.js';
import { isCron } from './prices.js';

const FILE = 'runrates/pricewatch.json';
const BUDGET_MS = 50000; // the function may run 60 s (vercel.json)
const HIST = 80;
const json = (o, status = 200) => new Response(JSON.stringify(o), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

const blank = () => ({ v: 1, checkedAt: null, shops: {}, links: {}, latest: {}, history: {}, eshop: {}, candidates: {}, products: [], productsHash: '', seen: {}, ignored: {}, rot: 0, running: null });
async function load() {
  const b = await readBytes(FILE);
  if (!b) return blank();
  try { return { ...blank(), ...JSON.parse(b.toString('utf8')) }; } catch { return blank(); }
}
const save = (st) => writeBytes(FILE, Buffer.from(JSON.stringify(st)), 'application/json');
// Long runs fetch first and write after; re-reading right before the write keeps links someone added meanwhile.
async function mutate(fn) { const st = await load(); const r = await fn(st); await save(st); return r ?? st; }

function publicState(st, extra = {}) {
  const { seen, ignored, ...rest } = st;
  return { ...rest, shopList: [...SHOPS, OPPO].map(({ id, name, partner, domain }) => ({ id, name, partner, domain })), ...extra };
}

function record(st, key, r, at) {
  const day = at.slice(0, 10);
  const prev = st.latest[key] || {};
  if (r.err) { st.latest[key] = { ...prev, err: r.err, tried: at, blocked: r.blocked || undefined, gone: r.gone || undefined }; return; }
  const { all, skipped, ...keep } = r;
  st.latest[key] = { ...keep, at, tried: at };
  const h = st.history[key] || (st.history[key] = []);
  const a = r.avail === 'in' ? 1 : r.avail ? 0 : null;
  const last = h[h.length - 1];
  if (last && last[1] === r.price && last[2] === a) return;
  if (last && last[0] === day) h[h.length - 1] = [day, r.price, a]; else h.push([day, r.price, a]);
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

function linkList(st, only) {
  const out = [];
  for (const [key, l] of Object.entries(st.links)) {
    if (!l?.url || l.none || (only && !only.has(key))) continue;
    const [shop, ean] = key.split('|');
    if (!shopById(shop) || shop === 'oppo') continue;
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
    return { st, left, checked: Object.keys(results).filter((k) => !k.startsWith('oppo|')).length };
  });
}

async function runDiscover(shop, { deadline, by = '' }) {
  const st0 = await load();
  const known = new Set((st0.products || []).map((p) => p.ean));
  const linked = new Set([...Object.entries(st0.links).filter(([k, l]) => k.startsWith(shop.id + '|') && l?.url).map(([, l]) => l.url), ...(st0.ignored[shop.id] || [])]);
  const r = await discoverShop(shop, { known, seen: st0.seen[shop.id] || {}, linked, deadline });
  const at = new Date().toISOString();
  return mutate((st) => {
    let added = 0;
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
    st.candidates[shop.id] = [...cand.values()].filter((c) => !linkedNow.has(c.url) && !ign.has(c.url)).slice(-150);
    // pages looked at: skipped for 30 days, forgotten after 60
    const seen = { ...(st.seen[shop.id] || {}), ...r.seen };
    const cut = Date.now() - 60 * 864e5;
    st.seen[shop.id] = Object.fromEntries(Object.entries(seen).filter(([, d]) => Date.parse(d) > cut).slice(-2500));
    const prev = st.shops[shop.id] || {};
    const status = r.status === 'blocked' ? 'blocked' : r.links.length ? 'ok' : (prev.status && prev.status !== 'blocked' ? prev.status : 'new');
    st.shops[shop.id] = { ...prev, status, discAt: at, found: r.links.length, added, pages: r.pages, urls: r.urls, discNote: r.note || '', note: r.status === 'blocked' ? r.note : prev.note };
    st.running = null;
    return { st, found: r.links.length, added, candidates: r.candidates.length, status: r.status, note: r.note };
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
  if (!isCron(request)) return json(publicState(await load()));
  // daily run: OPPO store + every linked page, then (time permitting) look for new pages on one shop in turn
  const t0 = Date.now();
  const deadline = t0 + BUDGET_MS;
  await lock('daily check');
  try {
    const c = await runCheck({ deadline: deadline - 14000, by: 'daily check' });
    let d = null;
    if (Date.now() < deadline - 12000) {
      const st = await load();
      const shop = SHOPS[(st.rot || 0) % SHOPS.length];
      await mutate((s) => { s.rot = ((s.rot || 0) + 1) % SHOPS.length; });
      d = await runDiscover(shop, { deadline, by: 'daily check' });
      d = { shop: shop.id, found: d.found, added: d.added };
    }
    return json({ ok: true, checked: c.checked, left: c.left, discovered: d });
  } catch (e) {
    await unlock();
    return json({ error: String(e.message || e) }, 500);
  }
}

const EAN_RE = /^\d{8,14}$/;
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
        const r = await runCheck({ deadline, by, refresh: !body.continue });
        return json(publicState(r.st, { left: r.left, checked: r.checked }));
      }
      const r = await runDiscover(shop, { deadline: deadline - 12000, by });
      // read the pages that were just paired by name/EAN in earlier runs but never checked
      return json(publicState(r.st, { found: r.found, added: r.added, newCandidates: r.candidates, discStatus: r.status, discNote: r.note }));
    } catch (e) { await unlock(); return json({ error: String(e.message || e) }, 500); }
  }

  if (op === 'link') {
    const shop = shopById(String(body.shop || ''));
    const ean = String(body.ean || '');
    if (!shop || shop.id === 'oppo' || !EAN_RE.test(ean)) return json({ error: 'Unknown shop or product.' }, 400);
    const key = `${shop.id}|${ean}`;
    const url = String(body.url || '').trim();
    if (url && !ownsUrl(shop, url)) return json({ error: `That link isn't on ${shop.domain}.` }, 400);
    const at = new Date().toISOString();
    await mutate((st) => {
      if (body.none) st.links[key] = { none: true, at, by: by || undefined };
      else if (!url) { delete st.links[key]; delete st.latest[key]; }
      else st.links[key] = { url, src: 'manual', at, by: by || undefined };
      if (url) st.candidates[shop.id] = (st.candidates[shop.id] || []).filter((c) => c.url !== url);
    });
    if (!url) return json(publicState(await load()));
    const r = await runCheck({ deadline: Date.now() + 25000, only: new Set([key]), refresh: false });
    return json(publicState(r.st, { result: r.st.latest[key] || null }));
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
        if (!shop || shop.id === 'oppo' || !EAN_RE.test(ean) || !ownsUrl(shop, url)) continue;
        const key = `${shop.id}|${ean}`;
        if (st.links[key]) continue;
        st.links[key] = { url, src: 'match', at, by: by || undefined };
        st.candidates[shop.id] = (st.candidates[shop.id] || []).filter((c) => c.url !== url);
        ks.add(key);
      }
      return ks;
    });
    if (!keys.size) return json(publicState(await load(), { added: 0 }));
    const r = await runCheck({ deadline, only: keys, refresh: false });
    return json(publicState(r.st, { added: keys.size }));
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
    const st = await mutate((s) => { s.products = items; s.productsHash = String(body.hash || '').slice(0, 64); });
    return json(publicState(st));
  }

  return json({ error: 'Unknown operation.' }, 400);
}
