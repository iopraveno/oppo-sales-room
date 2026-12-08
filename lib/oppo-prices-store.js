// Saved official prices from oppo.com/cz/store, shared by /api/prices and the daily price check.
import { readBytes, writeBytes } from './runrates-store.js';
import { fetchStorePrices, STORE_URL } from './oppo-prices.js';
import SEED from './oppo-prices-seed.js';

export const FILE = 'runrates/prices.json';
const KEEP_CHANGES = 300;
const MIN_GAP_MS = 2 * 60 * 1000;
// Prices read from the store on 8 Dec 2026, used until the first successful refresh.
export const seed = async () => structuredClone(SEED);

export async function readSaved() {
  const b = await readBytes(FILE);
  if (!b) return null;
  try { return JSON.parse(b.toString('utf8')); } catch { return null; }
}

export async function refresh(by) {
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

