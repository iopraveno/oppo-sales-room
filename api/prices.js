// Official prices from oppo.com/cz/store.
//   GET  /api/prices   -> the last saved price list (needs the dashboard session, like everything else)
//   POST /api/prices   -> read the store page now and save it
//   GET  /api/prices with "Authorization: Bearer <CRON_SECRET>" -> refresh (the daily cron runs /api/pricewatch, which does this too)
// Each refresh keeps a short log of price changes, so the dashboard can show what moved and when.
import { safeEqual } from '../lib/auth.js';
import { storeReady } from '../lib/runrates-store.js';
import { readSaved, refresh, seed } from '../lib/oppo-prices-store.js';

const json = (o, status = 200) => new Response(JSON.stringify(o), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});
const notReady = () => json({ error: 'No Blob store is connected to this Vercel project yet.' }, 503);

export const isCron = (request) => {
  const s = process.env.CRON_SECRET;
  return Boolean(s) && safeEqual(request.headers.get('authorization') || '', `Bearer ${s}`);
};

export async function GET(request) {
  if (!storeReady()) return notReady();
  if (isCron(request)) {
    try { const s = await refresh('schedule'); return json({ ok: true, items: s.items.length, changes: s.changes.filter((c) => c.at === s.fetchedAt).length }); }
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
