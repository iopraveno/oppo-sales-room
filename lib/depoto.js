// Depoto (depoto.cz): the warehouse system. It has a GraphQL API with OAuth2 sign-in (the same as its official
// PHP client, github.com/TomAtomCZ/depotoPhpClient): POST /oauth/v2/token with a Depoto user's name and password,
// then POST /graphql with the token. Products carry their stock per warehouse (quantities → depot, quantityStock,
// quantityReservation, quantityAvailable).
//
// Settings (Vercel environment variables), one Depoto account each:
//   DEPOTO_B2C_USERNAME, DEPOTO_B2C_PASSWORD   the B2C account
//   DEPOTO_B2B_USERNAME, DEPOTO_B2B_PASSWORD   the B2B account
//   DEPOTO_URL                                  optional, default https://server1.depoto.cz
//   DEPOTO_CLIENT_ID, DEPOTO_CLIENT_SECRET      optional; default: the client of Depoto's official PHP library
// Best a Depoto user made for this that can only read.

export const ACCOUNTS = [
  { id: 'b2c', name: 'B2C' },
  { id: 'b2b', name: 'B2B' },
];
const DEFAULT_URL = 'https://server1.depoto.cz';
const DEFAULT_CLIENT = { id: '23_47gmzz2fhsw08gs0o480gks0o8c484kgw4sw0k00s0scsgs0cg', secret: '3jwvev86i30g4w0kckc4ss4gokc48sko4s884wsk0g44wcsg0w' };
const MAX_PAGES = 60;

export function accountConfig(id) {
  const k = id.toUpperCase();
  const username = process.env[`DEPOTO_${k}_USERNAME`];
  const password = process.env[`DEPOTO_${k}_PASSWORD`];
  if (!username || !password) return null;
  return {
    username, password,
    url: String(process.env[`DEPOTO_${k}_URL`] || process.env.DEPOTO_URL || DEFAULT_URL).replace(/\/$/, ''),
    clientId: process.env.DEPOTO_CLIENT_ID || DEFAULT_CLIENT.id,
    clientSecret: process.env.DEPOTO_CLIENT_SECRET || DEFAULT_CLIENT.secret,
  };
}

async function post(url, init, timeout = 25000) {
  for (let i = 0; i < 2; i++) {
    let r;
    try { r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) }); }
    catch (e) { throw new Error(e.name === 'TimeoutError' ? `Depoto did not answer in ${timeout / 1000} s` : `Depoto could not be reached (${new URL(url).host})`); }
    // Depoto limits the load per user: 429 with Retry-After; one wait of up to 5 s
    if (r.status === 429 && i === 0) {
      const wait = Math.min(5, Math.max(1, +r.headers.get('retry-after') || 1));
      await new Promise((res) => setTimeout(res, wait * 1000));
      continue;
    }
    return r;
  }
}

async function token(cfg) {
  const r = await post(`${cfg.url}/oauth/v2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8', accept: 'application/json' },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: 'password', username: cfg.username, password: cfg.password }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.access_token) {
    if (r.status >= 400 && r.status < 500) throw new Error(`Depoto did not accept the sign-in (HTTP ${r.status}${j?.error_description ? ': ' + j.error_description : j?.error ? ': ' + j.error : ''})`);
    throw new Error(`Depoto sign-in failed (HTTP ${r.status})`);
  }
  return j.access_token;
}

async function gql(cfg, tok, query) {
  const r = await post(`${cfg.url}/graphql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${tok}` },
    body: JSON.stringify({ query }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok && !j) throw new Error(`Depoto answered HTTP ${r.status}`);
  const err = j?.errors?.[0]?.message || j?.error?.message || (typeof j?.error === 'string' ? j.error : null);
  if (err) { const e = new Error(`Depoto: ${err}`); e.gql = true; throw e; }
  return j?.data || {};
}

const FIELDS = 'id name ean code quantities { depot { id name } quantityStock quantityReservation quantityAvailable }';
const num = (v) => (Number.isFinite(+v) ? +v : 0);

// Every product of one account with its stock per warehouse.
export async function readAccount(id) {
  const cfg = accountConfig(id);
  if (!cfg) return { off: true };
  const tok = await token(cfg);
  const items = [];
  let paged = true;
  for (let page = 1; page <= MAX_PAGES; page++) {
    let d;
    try {
      d = await gql(cfg, tok, paged ? `query { products(page: ${page}) { items { ${FIELDS} } paginator { current endPage totalCount } } }` : `query { products { items { ${FIELDS} } } }`);
    } catch (e) {
      // a server without paging in this form: one list
      if (e.gql && paged && page === 1 && /page|paginator/i.test(e.message)) { paged = false; page = 0; continue; }
      throw e;
    }
    const list = d.products?.items || [];
    for (const p of list) {
      const depots = (p.quantities || []).map((q) => ({ id: q.depot?.id ?? null, name: String(q.depot?.name || ''), stock: num(q.quantityStock), reserved: num(q.quantityReservation), available: num(q.quantityAvailable) }));
      items.push({ id: p.id, name: String(p.name || '').trim(), ean: String(p.ean || '').trim(), code: String(p.code || '').trim(), depots });
    }
    const pg = d.products?.paginator;
    if (!paged || !list.length || (pg && pg.endPage != null && page >= +pg.endPage)) break;
  }
  return { items, at: new Date().toISOString(), source: 'api', server: cfg.url };
}
