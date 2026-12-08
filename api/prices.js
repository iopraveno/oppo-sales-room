// Official prices from oppo.com/cz/store.
//   GET  /api/prices   -> the last saved price list (needs the dashboard session, like everything else)
//   POST /api/prices   -> read the store page now and save it
//   GET  /api/prices with "Authorization: Bearer <CRON_SECRET>" -> the weekly Vercel cron refresh
// Each refresh keeps a short log of price changes, so the dashboard can show what moved and when.
import { safeEqual } from '../lib/auth.js';
import { readBytes, writeBytes, storeReady } from '../lib/runrates-store.js';
import { fetchStorePrices, STORE_URL } from '../lib/oppo-prices.js';
import SEED from '../lib/oppo-prices-seed.js';

// Prices read from the store on 8 Dec 2026, used until the first successful refresh.
const seed = async () => structuredClone(SEED);

const FILE = 'runrates/prices.json';
const KEEP_CHANGES = 300;
const MIN_GAP_MS = 2 * 60 * 1000;

const json = (o, status = 200) => new Response(JSON.stringify(o), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});
const notReady = () => json({ error: 'No Blob store is connected to this Vercel project yet.' }, 503);

export const isCron = (request) => {
  const s = process.env.CRON_SECRET;
  return Boolean(s) && safeEqual(request.headers.get('authorization') || '', `Bearer ${s}`);
};

async function readSaved() {
  const b = await readBytes(FILE);
  if (!b) return null;
  try { return JSON.parse(b.toString('utf8')); } catch { return null; }
}

async function refresh(by) {
  const saved = await readSaved();
  const prev = saved || await seed();
  if (saved?.fetchedAt && Date.now() - Date.parse(saved.fetchedAt) < MIN_GAP_MS) return { ...saved, fresh: true };
  let items;
  try { items = await fetchStorePrices(); }
  catch (e) {
    // keep the last good prices and remember why this read failed, so the page can say so
    const msg = String(e.message || e);
    await writeBytes(FILE, Buffer.from(JSON.stringify({ ...prev, lastError: msg, lastTryAt: new Date().toISOString() })), 'application/json');
    throw new Error(msg);
  }
  const at = new Date().toISOString();
  const old = new Map((prev?.items || []).map((i) => [i.code, i]));
  const changes = [];
  for (const i of items) {
    const o = old.get(i.code);
    if (!o) { if (prev) changes.push({ at, code: i.code, name: i.name, field: 'new', from: null, to: i.rrp }); continue; }
    for (const f of ['rrp', 'price']) if (o[f] !== i[f]) changes.push({ at, code: i.code, name: i.name, field: f, from: o[f], to: i[f] });
  }
  for (const [code, o] of old) if (!items.some((i) => i.code === code)) changes.push({ at, code, name: o.name, field: 'gone', from: o.rrp, to: null });
  const out = { source: STORE_URL, fetchedAt: at, by, items, changes: [...changes, ...(prev?.changes || [])].slice(0, KEEP_CHANGES) };
  await writeBytes(FILE, Buffer.from(JSON.stringify(out)), 'application/json');
  return out;
}

export async function GET(request) {
  if (!storeReady()) return notReady();
  if (isCron(request)) {
    try { const s = await refresh('weekly schedule'); return json({ ok: true, items: s.items.length, changes: s.changes.filter((c) => c.at === s.fetchedAt).length }); }
    catch (e) { return json({ error: String(e.message || e) }, 502); }
  }
  return json((await readSaved()) || await seed());
}

export async function POST(request) {
  if (!storeReady()) return notReady();
  let by = '';
  try { by = decodeURIComponent(request.headers.get('x-by') || '').slice(0, 60); } catch { by = ''; }
  try { return json(await refresh(by || 'someone')); }
  catch (e) { return json({ error: String(e.message || e) }, 502); }
}
