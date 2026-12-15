// Warehouse: stock of every item in the two Depoto accounts (B2C and B2B), with an approximate retail value.
//   GET  /api/warehouse              -> saved stock + prices (warehouse password or team password)
//   POST /api/warehouse {op:'sync'}  -> read both Depoto accounts now (lib/depoto.js; needs the DEPOTO_* settings)
//   POST /api/warehouse {op:'import', account, file, rows}  -> stock from a Depoto export (CSV/XLSX read in the browser)
//   POST /api/warehouse {op:'clear', account}               -> forget one account's stock
//   POST /api/warehouse {op:'prices', prices}               -> retail prices per EAN, sent by the sales dashboard
//   POST /api/warehouse {op:'price', key, price}            -> a retail price typed in for one item (null clears it)
//   GET  /api/warehouse?what=sp      -> SP: our own stock per EAN (B2C + B2B together), one reading per day, for the
//                                       sales room's partner breakdown and the PSI Data sheet
//   GET  with "Authorization: Bearer <CRON_SECRET>"         -> the daily cron runs a sync
// Retail value = stock × a price typed in on the page, otherwise the OPPO e-shop price (the price checker's daily
// e-shop reading by EAN), otherwise the price the sales dashboard worked out (oppo.com store price, then RRP).
import { storeReady, readBytes, writeBytes } from '../lib/runrates-store.js';
import { ACCOUNTS, accountConfig, readAccount } from '../lib/depoto.js';
import { roleOf } from '../lib/auth.js';
import { isCron } from './prices.js';

const FILE = 'runrates/warehouse.json';
const PW_FILE = 'runrates/pricewatch.json';
const FRESH = 10 * 864e5;
const MAX_ROWS = 20000;

const json = (o, status = 200) => new Response(JSON.stringify(o), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

async function readJson(name) {
  const b = await readBytes(name);
  if (!b) return null;
  try { return JSON.parse(b.toString('utf8')); } catch { return null; }
}
async function load() {
  const st = (await readJson(FILE)) || {};
  st.accounts ||= {};
  st.prices ||= {};
  return st;
}
// every save gets the next revision, so the page can ignore an answer older than what it already shows
const save = (st) => { st.rev = (st.rev || 0) + 1; return writeBytes(FILE, Buffer.from(JSON.stringify(st)), 'application/json'); };
async function mutate(fn) { const st = await load(); await fn(st); await save(st); return st; }

// SP = all stock on hand in Depoto (B2C + B2B) per EAN. The last reading of each day (Prague time) is kept,
// so the sales room can show the stock at the end of each week.
const pragueDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
function spNow(st) {
  const q = {};
  for (const a of Object.values(st.accounts || {})) for (const it of a.items || []) {
    if (!/^\d{6,14}$/.test(it.ean || '')) continue;
    const n = (it.depots || []).reduce((s, d) => s + (+d.stock || 0), 0);
    if (n) q[it.ean] = (q[it.ean] || 0) + n;
  }
  return q;
}
function snapshot(st) {
  st.snaps ||= {};
  st.snaps[pragueDay()] = { at: new Date().toISOString(), q: spNow(st) };
  const days = Object.keys(st.snaps).sort();
  for (const d of days.slice(0, Math.max(0, days.length - 420))) delete st.snaps[d];
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const cleanEan = (v) => { const s = String(v ?? '').trim().replace(/\.0+$/, ''); return /^\d{8,14}$/.test(s) ? s : (/^\d+(?:\.\d+)?e\+?\d+$/i.test(s) ? String(Math.round(+s)) : s); };
const num = (v) => { if (typeof v === 'number') return Number.isFinite(v) ? v : 0; const n = parseFloat(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };

// the price for one item: e-shop reading by EAN, then the dashboard's price by EAN, then by the same name
// the same key the page groups items by (EAN, else code, else name)
const keyOf = (it) => (it.ean ? 'e:' + it.ean : it.code ? 'c:' + it.code : 'n:' + norm(it.name));

// (label: the product's name in the sales room)
function priceOf(it, eshop, pushed, byName, manual) {
  const e = it.ean;
  const p = (e && pushed[e]) || byName.get(norm(it.name));
  const label = p?.n || undefined;
  // a price typed in on the warehouse page wins (products the e-shop doesn't price, like bigger storage versions)
  const m = manual[keyOf(it)];
  if (m && m.p != null) return { price: m.p, src: 'manual', label };
  const v = e && eshop[e];
  if (v && v.price != null && Date.now() - Date.parse(v.at) < FRESH) return { price: v.price, src: 'eshop', label };
  if (p && p.p != null) return { price: p.p, src: p.k === 'rrp' ? 'rrp' : 'eshop', label };
  return label ? { label } : null;
}

// st: the state just saved (answers right after a change don't read the file back)
async function publicState(role, st) {
  st ||= await load();
  const pw = (await readJson(PW_FILE)) || {};
  const eshop = pw.eshop || {};
  const pushed = st.prices || {};
  const byName = new Map();
  for (const v of Object.values(pushed)) if (v?.n && v.p != null) byName.set(norm(v.n), v);
  const accounts = ACCOUNTS.map(({ id, name }) => {
    const a = st.accounts[id] || {};
    const items = (a.items || []).map((it) => ({ ...it, ...(priceOf(it, eshop, pushed, byName, st.manual || {}) || {}) }));
    return { id, name, api: Boolean(accountConfig(id)), items, at: a.at || null, source: a.source || null, file: a.file || null, error: a.error || null, errorAt: a.errorAt || null };
  });
  return { rev: st.rev || 0, accounts, pricesAt: st.pricesAt || null, pricesHash: st.pricesHash || null, pricesN: Object.keys(pushed).length, eshopAt: pw.checkedAt || null, role };
}

async function sync() {
  const ids = ACCOUNTS.map((a) => a.id).filter((id) => accountConfig(id));
  if (!ids.length) return { ok: false, error: 'No Depoto account is set up yet (DEPOTO_B2C_USERNAME / DEPOTO_B2C_PASSWORD and the same for B2B).' };
  const res = await Promise.all(ids.map(async (id) => { try { return { id, r: await readAccount(id) }; } catch (e) { return { id, err: String(e.message || e) }; } }));
  const st = await mutate((st) => {
    for (const x of res) {
      const a = (st.accounts[x.id] ||= {});
      if (x.err) { a.error = x.err; a.errorAt = new Date().toISOString(); continue; }
      st.accounts[x.id] = { items: x.r.items, at: x.r.at, source: 'api' };
    }
    if (res.some((x) => !x.err)) snapshot(st);
  });
  return { ok: res.some((x) => !x.err), read: res.map((x) => ({ account: x.id, items: x.r?.items.length ?? null, error: x.err || null })), st };
}

// rows from an export: [{name, ean, code, depot, stock, reserved, available}] (the browser maps the columns)
function fromRows(rows) {
  const by = new Map();
  for (const r of rows.slice(0, MAX_ROWS)) {
    const name = String(r.name ?? '').trim().slice(0, 200);
    const ean = cleanEan(r.ean).slice(0, 20);
    const code = String(r.code ?? '').trim().slice(0, 60);
    if (!name && !ean && !code) continue;
    const key = ean || code || norm(name);
    let it = by.get(key);
    if (!it) by.set(key, (it = { id: null, name, ean, code, depots: [] }));
    if (!it.name && name) it.name = name;
    const stock = num(r.stock);
    const reserved = num(r.reserved);
    const available = r.available == null || r.available === '' ? stock - reserved : num(r.available);
    const depot = String(r.depot ?? '').trim().slice(0, 80);
    const d = it.depots.find((x) => x.name === depot);
    if (d) { d.stock += stock; d.reserved += reserved; d.available += available; }
    else it.depots.push({ id: null, name: depot, stock, reserved, available });
  }
  return [...by.values()];
}

export async function GET(request) {
  if (!storeReady()) return json({ error: 'No Blob store is connected to this Vercel project yet.' }, 503);
  if (isCron(request)) { const { st, ...out } = await sync(); return json(out); }
  if (new URL(request.url).searchParams.get('what') === 'sp') {
    const st = await load();
    const snaps = { ...(st.snaps || {}) };
    // stock from before the daily readings started counts as today's reading
    if (!Object.keys(snaps).length && Object.keys(st.accounts).length) snaps[pragueDay()] = { at: new Date().toISOString(), q: spNow(st) };
    return json({ snaps });
  }
  return json(await publicState(await roleOf(request)));
}

export async function POST(request) {
  if (!storeReady()) return json({ error: 'No Blob store is connected to this Vercel project yet.' }, 503);
  const role = await roleOf(request);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ error: 'Bad request' }, 400);
  const acc = ACCOUNTS.find((a) => a.id === body.account);

  if (body.op === 'sync') {
    const r = await sync();
    const { st, ...out } = r;
    return json({ ...out, state: await publicState(role, st) }, r.ok ? 200 : 502);
  }
  if (body.op === 'import') {
    if (!acc) return json({ error: 'Pick the account (B2C or B2B).' }, 400);
    if (!Array.isArray(body.rows) || !body.rows.length) return json({ error: 'The file has no rows.' }, 400);
    const items = fromRows(body.rows);
    if (!items.length) return json({ error: 'No SKU with a name, EAN or code was found in the file.' }, 400);
    const st = await mutate((st) => { st.accounts[acc.id] = { items, at: new Date().toISOString(), source: 'file', file: String(body.file || '').slice(0, 120) }; snapshot(st); });
    return json({ ok: true, items: items.length, state: await publicState(role, st) });
  }
  if (body.op === 'clear') {
    if (!acc) return json({ error: 'Pick the account (B2C or B2B).' }, 400);
    const st = await mutate((st) => { delete st.accounts[acc.id]; snapshot(st); });
    return json({ ok: true, state: await publicState(role, st) });
  }
  if (body.op === 'price') {
    // a retail price typed in for one item; empty clears it
    const key = String(body.key || '');
    if (!/^(e|c|n):.{1,200}$/.test(key)) return json({ error: 'Unknown SKU' }, 400);
    const raw = body.price;
    const p = raw === null || raw === '' ? null : Math.round(num(raw));
    if (p != null && !(p > 0 && p <= 1e6)) return json({ error: 'Enter a price in CZK, e.g. 32990.' }, 400);
    const st = await mutate((st) => { st.manual ||= {}; if (p == null) delete st.manual[key]; else st.manual[key] = { p, at: new Date().toISOString(), by: role }; });
    return json({ ok: true, state: await publicState(role, st) });
  }
  if (body.op === 'prices') {
    // only the sales dashboard works these out
    if (role !== 'sales') return json({ error: 'Unauthorized' }, 401);
    const src = body.prices && typeof body.prices === 'object' ? body.prices : {};
    const prices = {};
    for (const [ean, v] of Object.entries(src).slice(0, 5000)) {
      const p = +v?.p;
      if (!/^\d{6,14}$/.test(ean) || !Number.isFinite(p) || p <= 0 || p > 1e6) continue;
      prices[ean] = { p: Math.round(p), k: v.k === 'rrp' ? 'rrp' : 'eshop', n: String(v.n || '').slice(0, 120) };
    }
    if (!Object.keys(prices).length) return json({ ok: false, error: 'No prices' }, 400);
    await mutate((st) => { st.prices = prices; st.pricesAt = new Date().toISOString(); st.pricesHash = String(body.hash || '').slice(0, 20); });
    return json({ ok: true, n: Object.keys(prices).length });
  }
  return json({ error: 'Unknown op' }, 400);
}
