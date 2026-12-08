// Runrates dataset API. The middleware already requires the dashboard session cookie.
//   GET  /api/runrates?what=meta        -> current version, who updated it, history
//   GET  /api/runrates                  -> latest dataset (gzip-compressed JSON, decompressed in the browser)
//   GET  /api/runrates?what=version&v=… -> an older version
//   POST /api/runrates                  -> publish a new dataset (gzip body); needs UPLOAD_PASSWORD if set
//   POST /api/runrates?op=restore&v=…   -> make an older version current again
// Every publish is kept as a version (last 30), so a bad upload can be rolled back.
import { safeEqual } from '../lib/auth.js';
import { readBytes, writeBytes, removeBytes, storeReady } from '../lib/runrates-store.js';

const DATA = 'runrates/latest.json.gz';
const META = 'runrates/meta.json';
const HIST = (v) => `runrates/history/${v}.json.gz`;
const KEEP = 30;
const MAX_BYTES = 4 * 1024 * 1024;
const VERSION_RE = /^[\w-]{6,80}$/;

const json = (o, status = 200) => new Response(JSON.stringify(o), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});
const notReady = () => json({
  error: 'No Blob store is connected to this Vercel project yet. In Vercel open Storage, create a private Blob store, connect it to this project and redeploy.',
}, 503);
const decode = (s, max) => { try { return decodeURIComponent(s || '').slice(0, max); } catch { return ''; } };
const keyRequired = () => Boolean(process.env.UPLOAD_PASSWORD);
const keyOk = (req) => !process.env.UPLOAD_PASSWORD || safeEqual(req.headers.get('x-upload-key') || '', process.env.UPLOAD_PASSWORD);
const publicMeta = (m) => ({
  version: m?.version || null, updatedAt: m?.updatedAt || null, updatedBy: m?.updatedBy || null, size: m?.size || 0, summary: m?.summary || '',
  history: (m?.history || []).map(({ version, at, by, size, summary, restoredFrom }) => ({ version, at, by, size, summary, restoredFrom: restoredFrom || null })),
});

async function readMeta() {
  const b = await readBytes(META);
  if (!b) return null;
  try { return JSON.parse(b.toString('utf8')); } catch { return null; }
}

export async function GET(request) {
  if (!storeReady()) return notReady();
  const url = new URL(request.url);
  const what = url.searchParams.get('what');
  const meta = await readMeta();
  if (what === 'meta') return json({ ...publicMeta(meta), uploadKeyRequired: keyRequired() });
  let name = DATA;
  if (what === 'version') {
    const v = url.searchParams.get('v') || '';
    if (!VERSION_RE.test(v)) return json({ error: 'Bad version id' }, 400);
    name = HIST(v);
  }
  const buf = await readBytes(name);
  if (!buf) return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  return new Response(buf, { status: 200, headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-version': meta?.version || '' } });
}

export async function POST(request) {
  if (!storeReady()) return notReady();
  if (!keyOk(request)) {
    await new Promise((r) => setTimeout(r, 800));
    return json({ error: 'The upload password is wrong.' }, 403);
  }
  const url = new URL(request.url);
  const op = url.searchParams.get('op') || 'publish';
  const meta = (await readMeta()) || { version: null, history: [] };
  const by = decode(request.headers.get('x-by'), 80) || 'unknown';
  if ((meta.version || '') !== (request.headers.get('x-base-version') || '')) {
    return json({ error: 'conflict', current: publicMeta(meta) }, 409);
  }

  let buf; let summary; let restoredFrom = null;
  if (op === 'restore') {
    const v = url.searchParams.get('v') || '';
    if (!VERSION_RE.test(v)) return json({ error: 'Bad version id' }, 400);
    buf = await readBytes(HIST(v));
    if (!buf) return json({ error: 'That version is no longer stored.' }, 404);
    const h = (meta.history || []).find((x) => x.version === v);
    summary = `Restored the version from ${h ? h.at.slice(0, 16).replace('T', ' ') + ' UTC' : v}${h ? ` by ${h.by}` : ''}`;
    restoredFrom = v;
  } else {
    buf = Buffer.from(await request.arrayBuffer());
    if (buf.length < 20 || buf[0] !== 0x1f || buf[1] !== 0x8b) return json({ error: 'The body must be gzip-compressed JSON.' }, 400);
    if (buf.length > MAX_BYTES) return json({ error: 'The dataset is too large.' }, 413);
    summary = decode(request.headers.get('x-summary'), 600);
  }

  const at = new Date().toISOString();
  const version = at.replace(/[:.]/g, '-') + '-' + Math.random().toString(36).slice(2, 6);
  await writeBytes(HIST(version), buf, 'application/gzip');
  await writeBytes(DATA, buf, 'application/gzip');
  const history = [{ version, at, by, size: buf.length, summary, restoredFrom }, ...(meta.history || [])];
  const next = { version, updatedAt: at, updatedBy: by, size: buf.length, summary, history: history.slice(0, KEEP) };
  await writeBytes(META, Buffer.from(JSON.stringify(next)), 'application/json');
  for (const old of history.slice(KEEP)) { try { await removeBytes(HIST(old.version)); } catch { /* already gone */ } }
  return json({ ...publicMeta(next), uploadKeyRequired: keyRequired() });
}
