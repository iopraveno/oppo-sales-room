// Price checker: reads the price and stock of OPPO products at the partner e-shops.
// Nothing here is shop-specific except the list below. Product pages are read from the structured data
// shops publish for Google and price comparators (JSON-LD Product/Offer, microdata, og/product meta tags),
// and product pages are found from each shop's sitemap (or, failing that, from OPPO links on its home page).
import { gunzipSync } from 'node:zlib';

export const SHOPS = [
  { id: 'alza', name: 'Alza', partner: 'Alza', domain: 'alza.cz', home: 'https://www.alza.cz' },
  { id: 'mp', name: 'Mobil Pohotovost', partner: 'Mobil Pohotovost', domain: 'mp.cz', home: 'https://www.mp.cz' },
  { id: 'hura', name: 'Hurá Mobil', partner: 'Hurá Mobil', domain: 'huramobil.cz', home: 'https://www.huramobil.cz' },
  { id: 'ispace', name: 'iSpace', partner: 'iSpace', domain: 'ispace.cz', home: 'https://www.ispace.cz' },
  { id: 'planeo', name: 'Planeo (Fast)', partner: 'Fast', domain: 'planeo.cz', home: 'https://www.planeo.cz' },
  // O2's e-shop is a Shopify store on eshop.o2.cz: its public product JSON carries price, stock and the EAN (barcode)
  { id: 'o2', name: 'O2', partner: 'O2', domain: 'o2.cz', home: 'https://eshop.o2.cz', shopify: true },
];
export const OPPO = { id: 'oppo', name: 'OPPO e-shop', partner: 'OPPO E-shop', domain: 'oppo.com', home: 'https://www.oppo.com' };
export const ZBOZI = { id: 'zbozi', name: 'Zboží.cz', domain: 'zbozi.cz', home: 'https://www.zbozi.cz' };
export const HEUREKA = { id: 'heureka', name: 'Heureka.cz', domain: 'heureka.cz', home: 'https://www.heureka.cz' };
export const shopById = (id) => (id === 'oppo' ? OPPO : id === 'zbozi' ? ZBOZI : SHOPS.find((s) => s.id === id)) || null;

// Local tests point every shop at a fake server: PRICEWATCH_TEST_ORIGIN=http://127.0.0.1:3200 -> /alza/..., /mp/...
const TEST = !process.env.VERCEL && process.env.PRICEWATCH_TEST_ORIGIN ? process.env.PRICEWATCH_TEST_ORIGIN.replace(/\/$/, '') : '';
export const shopHome = (s) => (TEST ? `${TEST}/${s.id}` : s.home);

// Only pages on the shop's own website are ever fetched (also after redirects).
export function ownsUrl(shop, url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.username || u.password) return false;
  if (TEST) return url.startsWith(`${TEST}/${shop.id}/`) || url === `${TEST}/${shop.id}`;
  if (u.protocol !== 'https:' || u.port) return false;
  const h = u.hostname.toLowerCase();
  return h === shop.domain || h.endsWith('.' + shop.domain);
}

const HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'cs-CZ,cs;q=0.9,en;q=0.7',
};

async function readCapped(r, max) {
  if (!r.body) return Buffer.alloc(0);
  const reader = r.body.getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(Buffer.from(value));
    n += value.length;
    if (n >= max) { await reader.cancel().catch(() => {}); break; }
  }
  return Buffer.concat(parts);
}

export async function getText(url, shop, { max = 8e6, timeout = 20000, headers = HEADERS, stop = null } = {}) {
  let u = url;
  for (let hop = 0; hop < 6; hop++) {
    if (!ownsUrl(shop, u)) { let host = ''; try { host = new URL(u).hostname; } catch { /* bad link */ } return { status: 0, ok: false, url: u, text: '', err: hop ? `the page redirected to ${host || 'another site'}` : 'the link leads outside the shop website' }; }
    let r;
    try { r = await fetch(u, { headers, redirect: 'manual', signal: AbortSignal.timeout(timeout) }); }
    catch (e) { return { status: 0, ok: false, url: u, text: '', err: e?.name === 'TimeoutError' ? 'the page did not answer in time' : 'could not connect' }; }
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc) {
      await r.body?.cancel().catch(() => {});
      const next = new URL(loc, u).href;
      if (stop?.(next)) return { status: r.status, ok: false, url: u, text: '', redirect: next };
      u = next; continue;
    }
    let buf = await readCapped(r, max).catch(() => Buffer.alloc(0));
    if (buf[0] === 0x1f && buf[1] === 0x8b) { try { buf = gunzipSync(buf, { maxOutputLength: 120e6 }); } catch { /* keep as is */ } }
    return { status: r.status, ok: r.ok, url: u, text: buf.toString('utf8') };
  }
  return { status: 0, ok: false, url: u, text: '', err: 'too many redirects' };
}

// A bot wall, not a page. A reCAPTCHA script on a normal page (newsletter forms) doesn't count.
const WALL_RE = /cf-chl|challenge-platform|cf_chl_opt|datadome|perimeterx|px-captcha|incapsula|access denied|request unsuccessful|nejste robot|are you a robot|just a moment\.\.\./i;
export const looksBlocked = (res) => [401, 403, 429].includes(res.status)
  || (res.status === 503 && (WALL_RE.test(res.text) || /captcha/i.test(res.text)))
  || (res.ok && res.text.length < 60000 && WALL_RE.test(res.text) && !/ld\+json|itemprop=|product:price/i.test(res.text));

/* ---------- reading a product page ---------- */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decodeEnt = (s) => String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const c = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1); return c ? String.fromCodePoint(c) : m; }
  return ENT[e.toLowerCase()] ?? m;
});
const stripSite = (n) => (n ? n.replace(/\s+[|–—]\s+[^|–—]*$/, '').trim() || n : n);
const clean = (s) => decodeEnt(String(s ?? '').replace(/<[^>]+>/g, ' ')).replace(/[\s  ]+/g, ' ').trim();

export function num(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).replace(/[\s   ]/g, '').replace(/kč|czk|,-$|\.-$/gi, '');
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(?:\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  else s = s.replace(/,/g, '');
  const m = s.match(/^-?\d+(?:\.\d+)?/);
  return m ? +m[0] : null;
}
const okPrice = (n) => (n != null && n >= 20 && n < 500000 ? Math.round(n * 100) / 100 : null);

export function availOf(v) {
  const s = String(v || '').toLowerCase().replace(/^https?:\/\/schema\.org\//, '').trim();
  if (!s) return null;
  if (/outofstock|soldout|discontinued|out of stock|^oos$|vyprodán|vyprodan|není skladem|neni skladem|nedostupn/.test(s)) return 'out';
  if (/preorder|presale|pre-order|předobjedn|predobjedn/.test(s)) return 'pre';
  if (/backorder|madetoorder|na objednávku|na objednavku|na dotaz/.test(s)) return 'order';
  if (/instock|instoreonly|limitedavailability|onlineonly|in stock|in_stock|skladem/.test(s)) return 'in';
  return null;
}

const eanOk = (s) => { const d = [...s].map(Number); const c = d.pop(); let t = 0; d.reverse().forEach((x, i) => { t += x * (i % 2 ? 1 : 3); }); return (10 - (t % 10)) % 10 === c; };
export function eanOf(v, strict = false) {
  let s = String(v ?? '').replace(/^\s*(?:ean|gtin\d*)\s*:\s*/i, '');
  if (!/^\s*\d[\d\s]*$/.test(s)) return null;
  s = s.replace(/\D/g, '');
  if (s.length === 14 && s[0] === '0') s = s.slice(1);
  if (s.length === 12) s = '0' + s;
  if (s.length !== 13 && s.length !== 8) return null;
  return !strict || eanOk(s) ? s : null;
}

const isType = (n, t) => [].concat(n?.['@type'] || []).some((x) => String(x).toLowerCase().replace(/^.*[/#]/, '') === t);
const SKIP_KEYS = new Set(['isRelatedTo', 'isSimilarTo', 'isAccessoryOrSparePartFor', 'isConsumableFor', 'itemListElement', 'review', 'breadcrumb', 'isVariantOf']);
function ldNodes(html) {
  const out = [];
  const walk = (v, d) => {
    if (d > 9 || v == null || typeof v !== 'object') return;
    if (Array.isArray(v)) { for (const x of v) walk(x, d + 1); return; }
    if (v['@type']) out.push(v);
    for (const [k, x] of Object.entries(v)) if (x && typeof x === 'object' && k !== 'offers' && !SKIP_KEYS.has(k)) walk(x, d + 1);
  };
  for (const m of html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    const txt = m[1].replace(/^\s*(?:<!--|\/\*\s*<!\[CDATA\[\s*\*\/)/, '').replace(/(?:-->|\/\*\s*\]\]>\s*\*\/)\s*$/, '').replace(/[\u0000-\u001f]+/g, ' ');
    try { walk(JSON.parse(txt), 0); } catch { /* broken block, skip it */ }
  }
  return out;
}

function offerList(p) {
  const out = [];
  for (const o of [].concat(p?.offers || [])) {
    if (!o || typeof o !== 'object') continue;
    if (isType(o, 'aggregateoffer')) { const subs = [].concat(o.offers || []).filter((x) => x && typeof x === 'object'); if (subs.length) out.push(...subs); else out.push(o); }
    else out.push(o);
  }
  return out;
}
const priceOfOffer = (o) => okPrice(num(o.price ?? [].concat(o.priceSpecification || []).find((x) => x?.price != null)?.price ?? o.lowPrice));
const czk = (o) => !o.priceCurrency || /czk|kč/i.test(o.priceCurrency);

function attrs(tag) {
  const a = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) a[m[1].toLowerCase()] = decodeEnt(m[2] ?? m[3] ?? m[4]);
  return a;
}

/* ---------- used, refurbished and unpacked goods ---------- */
// Mobil Pohotovost sells used phones under exactly the same name as new ones; only the link
// (…-b-pouzity-p-123, …-zanovni-p-123) and itemCondition: UsedCondition tell them apart. Only new goods are compared.
const NL = '\\p{L}\\p{N}';
const USED_WORDS = `(?:použit|pouzit)(?![ií](?![${NL}]))\\p{L}*|bazar\\p{L}*|zánovn\\p{L}*|zanovn\\p{L}*|rozbalen\\p{L}*|repasovan\\p{L}*|refurbished|refurb|renewed|second[ -]?hand|předváděc\\p{L}*|predvadec\\p{L}*|vystaven[ýáéoy]|ex[ -]?demo|demo ?kus|jako nov\\p{L}*|grade ?[abc][+-]?|stav:? ?[abc][+-]?`;
const USED_NAME = new RegExp(`(?<![${NL}])(?:${USED_WORDS}|výborný stav|velmi dobrý stav|dobrý stav)(?![${NL}])`, 'iu');
const USED_URL = new RegExp(`(?<![${NL}])(?:${USED_WORDS})(?![${NL}])`, 'iu');
const USED_COND = /used|refurbished|damaged/i;
// why a page or offer is not a new product, or null
export function usedReason({ name, url, cond, crumbs } = {}) {
  const c = [].concat(cond || []).map((x) => String(x?.['@id'] || x?.name || x || '')).join(' ');
  if (USED_COND.test(c)) return /refurb/i.test(c) ? 'marked as refurbished on the page' : /damaged/i.test(c) ? 'marked as damaged on the page' : 'marked as used on the page';
  const n = String(name || '').match(USED_NAME);
  if (n) return `the name says "${n[0]}"`;
  let path = '';
  try { path = decodeURIComponent(new URL(url, 'https://x.invalid').pathname); } catch { path = ''; }
  const u = path.replace(/[-_/.+]+/g, ' ').match(USED_URL);
  if (u) return `the link says "${u[0]}"`;
  for (const b of [].concat(crumbs || [])) { const m = String(b || '').match(USED_NAME); if (m) return `listed under "${b}"`; }
  return null;
}
const crumbsOf = (nodes) => nodes.filter((n) => isType(n, 'breadcrumblist')).flatMap((n) => [].concat(n.itemListElement || []).map((x) => x?.name || x?.item?.name || '')).filter(Boolean);

// Every product offer on a page: usually one, several when the page lists storage or colour versions.
// An offer that is used or refurbished carries `used` (the reason).
export function readOffers(html, pageUrl = '') {
  html = String(html || '');
  const nodes = ldNodes(html);
  const pageUsed = usedReason({ url: pageUrl, crumbs: crumbsOf(nodes) });
  const prods = [];
  for (const n of nodes) {
    if (isType(n, 'productgroup')) {
      for (const v of [].concat(n.hasVariant || [])) if (v && typeof v === 'object') prods.push({ ...v, name: v.name || n.name });
      if (n.offers) prods.push(n);
    } else if (isType(n, 'product') || isType(n, 'individualproduct')) prods.push(n);
  }
  const out = [];
  for (const p of prods) {
    const offers = offerList(p).filter(czk);
    const pe = eanOf(p.gtin13 ?? p.gtin ?? p.gtin14 ?? p.gtin12 ?? p.ean ?? p.productID) || eanOf(p.sku, true) || eanOf(p.mpn, true);
    const name = clean(p.name) || null;
    const url = typeof p.url === 'string' ? p.url : null;
    const used = (o, nm, u) => pageUsed || usedReason({ name: nm, url: u, cond: [o?.itemCondition, p.itemCondition] }) || undefined;
    if (!offers.length) { out.push({ name, ean: pe, price: null, avail: null, url, used: used(null, name, url) }); continue; }
    // separate offers that carry their own GTIN are versions; otherwise take the first priced offer
    const own = offers.filter((o) => eanOf(o.gtin13 ?? o.gtin ?? o.gtin14 ?? o.gtin12 ?? o.ean));
    if (own.length > 1) {
      for (const o of own) { const nm = clean(o.name || o.itemOffered?.name) || name; const u = typeof o.url === 'string' ? o.url : url; out.push({ name: nm, ean: eanOf(o.gtin13 ?? o.gtin ?? o.gtin14 ?? o.gtin12 ?? o.ean), price: priceOfOffer(o), avail: availOf(o.availability), url: u, used: used(o, nm, u) }); }
      continue;
    }
    // a page that offers the same product new and used (or unpacked): the new offer
    const fresh = offers.filter((x) => !USED_COND.test(String(x.itemCondition || '')));
    const pick = fresh.length ? fresh : offers;
    const o = pick.find((x) => priceOfOffer(x) != null) || pick[0];
    const u = url || (typeof o.url === 'string' ? o.url : null);
    out.push({ name, ean: pe || eanOf(o.gtin13 ?? o.gtin ?? o.gtin12 ?? o.ean), price: priceOfOffer(o), avail: availOf(o.availability), url: u, used: used(o, name, u) });
  }
  // de-duplicate (the same product is often described twice on one page)
  const seen = new Set();
  const uniq = out.filter((o) => { const k = `${o.ean}|${o.name}|${o.price}`; if (seen.has(k)) return false; seen.add(k); return true; });
  if (uniq.some((o) => o.price != null)) return uniq.filter((o) => o.price != null || o.ean);

  // no priced JSON-LD: microdata and meta tags
  const m = { name: uniq[0]?.name || null, ean: uniq[0]?.ean || null, price: null, avail: uniq[0]?.avail || null, url: null };
  let cond = '';
  for (const tag of html.match(/<[a-z]+\b[^>]*\b(?:itemprop|property|name)\s*=\s*["']?(?:price|availability|gtin1[234]?|gtin|og:title|product:price:amount|og:price:amount|product:availability|og:availability|product:ean|itemcondition|product:condition|og:condition)\b[^>]*>/gi) || []) {
    const a = attrs(tag);
    const key = (a.itemprop || a.property || a.name || '').toLowerCase();
    const val = a.content ?? a.href ?? a.value;
    if ((key === 'price' || key === 'product:price:amount' || key === 'og:price:amount') && m.price == null) m.price = okPrice(num(val));
    else if (/condition$/.test(key) && !cond) cond = String(val || '');
    else if (/availability$/.test(key) && !m.avail) m.avail = availOf(val);
    else if (/^gtin|ean$/.test(key) && !m.ean) m.ean = eanOf(val);
    else if (key === 'og:title' && !m.name) m.name = stripSite(clean(val));
  }
  if (m.price == null) { const t = html.match(/itemprop=["']?price["']?[^>]*>([^<]{1,40})</i); if (t) m.price = okPrice(num(clean(t[1]))); }
  if (!m.name) { const t = html.match(/<h1\b[^>]*>([\s\S]{1,300}?)<\/h1>/i) || html.match(/<title\b[^>]*>([\s\S]{1,300}?)<\/title>/i); if (t) m.name = stripSite(clean(t[1])) || null; }
  m.used = pageUsed || usedReason({ cond }) || uniq[0]?.used || usedReason({ name: m.name }) || undefined;
  return m.price != null ? [m] : uniq;
}

// The offer for one product page. wantEan picks the matching version when a page lists several.
export function readOffer(html, pageUrl = '', wantEan = null) {
  const all = readOffers(html, pageUrl);
  if (!all.length) return null;
  // new goods first: a page listing new and used versions is read as the new one
  const offers = all.some((x) => !x.used) ? all.filter((x) => !x.used) : all;
  const path = (u) => { try { const x = new URL(u, pageUrl || 'https://x.invalid'); return x.pathname.replace(/\/$/, '') + x.search; } catch { return ''; } };
  const o = (wantEan && offers.find((x) => x.ean === wantEan))
    || (pageUrl && offers.find((x) => x.url && path(x.url) === path(pageUrl)))
    || offers.find((x) => x.price != null) || offers[0];
  return { ...o, ...withVat(html, o.price), versions: offers.length };
}
// A price the page itself labels "bez DPH" (a shop can show prices without VAT, e.g. to visitors from abroad):
// the price with VAT shown next to it, or the price plus 21 %.
const KC_NUM = /(\d{1,3}(?:[ .]\d{3})+|\d+)(?:[.,]\d{1,2})?(?= ?(?:Kč|,-))/g;
export function withVat(html, price) {
  if (price == null) return {};
  const txt = pageText(html);
  const ex = [...txt.matchAll(/((?:\d{1,3}(?:[ .]\d{3})+|\d+)(?:[.,]\d{1,2})?) ?(?:Kč|,-) ?bez DPH/gi)].map((m) => num(m[1]));
  if (!ex.some((x) => x && Math.abs(x - price) <= 1)) return {};
  const inc = [...txt.matchAll(KC_NUM)].map((m) => num(m[0])).find((y) => y > price && Math.abs(y / price - 1.21) < 0.004);
  return { price: inc ?? Math.round(price * 1.21), vatAdded: true };
}

/* ---------- Shopify stores (O2) ---------- */
// Every Shopify store answers /products/<handle>.js with the variants: price in hundredths, availability, barcode.
const shopifyHandle = (url) => { try { return new URL(url).pathname.match(/\/products\/([^/?#]+)/)?.[1] || null; } catch { return null; } };
async function shopifyProduct(shop, handle) {
  const r = await getText(`${shopHome(shop)}/products/${handle}.js`, shop, { max: 2e6, headers: { ...HEADERS, accept: 'application/json' } });
  if (looksBlocked(r)) return { blocked: true, status: r.status };
  if (r.status === 404) return { gone: true };
  if (!r.ok) return { err: r.err || `HTTP ${r.status}` };
  let j; try { j = JSON.parse(r.text); } catch { return { err: 'unexpected answer' }; }
  const variants = (j.variants || []).map((v) => ({ id: v.id, ean: eanOf(v.barcode), price: okPrice(num(v.price) / 100), was: okPrice(num(v.compare_at_price) / 100), avail: v.available ? 'in' : 'out', name: clean(`${j.title}${v.title && v.title !== 'Default Title' ? ' ' + v.title : ''}`) }));
  return { title: clean(j.title), vendor: String(j.vendor || ''), handle, variants };
}
async function shopifyOppo(shop) {
  const handles = new Set();
  for (let page = 1; page <= 4; page++) {
    const r = await getText(`${shopHome(shop)}/collections/oppo/products.json?limit=250&page=${page}`, shop, { max: 8e6, headers: { ...HEADERS, accept: 'application/json' } });
    if (!r.ok) break;
    let j; try { j = JSON.parse(r.text); } catch { break; }
    const list = j.products || [];
    for (const p of list) if (p.handle && (/oppo/i.test(p.vendor || '') || /oppo/i.test(p.title || ''))) handles.add(p.handle);
    if (list.length < 250) break;
  }
  if (!handles.size) {
    const r = await getText(`${shopHome(shop)}/search/suggest.json?q=oppo&resources[type]=product&resources[limit]=10`, shop, { headers: { ...HEADERS, accept: 'application/json' } });
    try { for (const p of JSON.parse(r.text).resources?.results?.products || []) if (/oppo/i.test(p.title || '')) handles.add(p.handle); } catch { /* nothing */ }
  }
  return [...handles];
}

/* ---------- discount codes ---------- */
// "Kup s kódem ALZADNI15", "cena s kódem: 22 990 Kč", "sleva 500 Kč s kódem X", "-10 % se slevovým kódem X"
const CODE_KEY = /(?:se?\s+(?:slevov\S*\s+)?kódem|slevov\S*\s+kód\S*|promo\s*kód\S*|kup[oó]n\S*|voucher\S*|(?:použij|zadej)\S*\s+kód|kód\s+(?:na|pro)\s+slevu)\s*[:\-–]?\s*[„"'“]?/gi;
const CODE_VAL = /^([A-Z0-9][A-Z0-9_-]{2,19})(?![A-Za-z0-9])/;
export const pageText = (html) => decodeEnt(String(html || '').replace(/<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script\s*>|<style\b[\s\S]*?<\/style\s*>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/[\s\u00a0\u202f]+/g, ' ');
export function readPromo(text, price) {
  text = String(text || '');
  for (const m of text.matchAll(CODE_KEY)) {
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 30);
    const c = after.match(CODE_VAL);
    if (!c || !/[A-Z]/.test(c[1])) continue;
    const code = c[1];
    const win = text.slice(Math.max(0, m.index - 160), m.index + m[0].length + 160);
    let promoPrice = null;
    if (price) {
      // prices in the window, without the ones labelled "bez DPH"; the one right after the code is the code price
      const start = Math.max(0, m.index - 160), codeEnd = m.index + m[0].length + (c.index || 0) + c[0].length - start;
      const amounts = [...win.matchAll(/(\d{1,3}(?:[ .]\d{3})+|\d+)(?:[.,]\d{1,2})?(?:,-)?\s*Kč(?!\s*bez\s+DPH)/gi)].map((x) => ({ v: +x[1].replace(/[ .]/g, ''), at: x.index }));
      const ok = (a) => a < price && a >= price * 0.5;
      const cand = amounts.find((a) => a.at >= codeEnd && ok(a.v))?.v ?? amounts.filter((a) => ok(a.v)).map((a) => a.v).sort((x, y) => x - y)[0];
      const off = win.match(/(?:sleva|ušetř\S*|[-−])\s*(\d{1,3}(?:[ .]\d{3})*|\d+)(?:,-)?\s*Kč/i);
      const pct = win.match(/(?:[-−]|sleva\s+)(\d{1,2})\s*%|(\d{1,2})\s*%\s*(?:sleva|dolů|off)/i);
      if (cand) promoPrice = cand;
      else if (off && +off[1].replace(/[ .]/g, '') < price * 0.5) promoPrice = price - +off[1].replace(/[ .]/g, '');
      else if (pct) promoPrice = Math.round(price * (1 - (+(pct[1] || pct[2])) / 100));
    }
    return { promoCode: code, promoPrice: promoPrice && promoPrice < price ? promoPrice : null };
  }
  return null;
}

/* ---------- finding OPPO product pages ---------- */
// "kryt pro OPPO A79", "sklo na OPPO" and the like are other brands' accessories
const THIRD_URL = /(?:^|[-/_])(?:pro|na|for|do|kompatibiln\w*|compatible)[-_]oppo\b/i;
const THIRD_NAME = /\b(?:pro|na|for|do|kompatibiln\w*|compatible( with)?|určen\w* pro)\s+(?:telefony?\s+|mobily?\s+)?oppo\b/i;
export const oppoBrandName = (n) => /\boppo\b/i.test(n || '') && !THIRD_NAME.test(n || '');
const MODEL_HINT = /find|reno|pad|watch|enco|a\d|supervooc|airvooc|kit|case|pouzdro|kryt/i;
const mapScore = (u) => (/oppo/i.test(u) ? 6 : 0) + (/product|produkt|zbozi|goods|item|katalog|catalog|offer/i.test(u) ? 3 : 0)
  + (/categor|kategor|brand|znack|vyrobc|manufact/i.test(u) ? 1 : 0) - (/blog|clan|article|news|novink|image|video|static|cms|prodejn|pobock|store-?locator|faq|help|napoveda/i.test(u) ? 4 : 0);

const today = () => new Date().toISOString().slice(0, 10);
export async function pool(list, n, fn, deadline) {
  let i = 0;
  const run = async () => { while (i < list.length && Date.now() < deadline) { const x = list[i++]; await fn(x); } };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, run));
  return i;
}

// Looks for OPPO product pages on one shop. known = Set of EANs we sell; seen = {url: 'YYYY-MM-DD'} pages already looked at.
export async function discoverShop(shop, { known = new Set(), seen = {}, linked = new Set(), deadline = Date.now() + 40000, maxPages = 150 } = {}) {
  const home = shopHome(shop);
  const res = { status: 'ok', note: '', links: [], candidates: [], used: [], pages: 0, urls: 0, seen: {} };
  if (shop.shopify) {
    const handles = await shopifyOppo(shop);
    res.urls = handles.length;
    let blocked = 0;
    await pool(handles, 3, async (h) => {
      const p = await shopifyProduct(shop, h);
      res.pages++;
      if (p.blocked) { blocked++; return; }
      if (!p.variants) return;
      for (const v of p.variants) {
        const url = `${home}/products/${h}${p.variants.length > 1 ? `?variant=${v.id}` : ''}`;
        const why = usedReason({ name: v.name, url });
        if (why) { res.used.push({ url, name: v.name, why }); continue; }
        if (v.ean && known.has(v.ean)) res.links.push({ ean: v.ean, url, name: v.name, price: v.price, avail: v.avail });
        else if (v.price != null && oppoBrandName(v.name)) res.candidates.push({ url, name: v.name, ean: v.ean, price: v.price, avail: v.avail });
      }
    }, deadline - 2000);
    if (blocked && !res.links.length) return { ...res, status: 'blocked', note: `${shop.name} refuses automatic reading.` };
    if (!handles.length) res.note = 'No OPPO products found in the shop.';
    return res;
  }
  const urls = new Set();
  const robots = await getText(home + '/robots.txt', shop, { max: 400000, timeout: 15000 });
  if (looksBlocked(robots)) return { ...res, status: 'blocked', note: `${shop.name} refuses automatic reading (HTTP ${robots.status || 'error'}).` };
  let maps = robots.ok ? [...robots.text.matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)].map((m) => m[1].trim()).filter((u) => ownsUrl(shop, u)) : [];
  if (!maps.length) maps = [home + '/sitemap.xml'];
  const queue = maps.map((u) => ({ u, pr: 10 }));
  const done = new Set();
  let files = 0;
  while (queue.length && files < 30 && Date.now() < deadline - 10000 && urls.size < 3000) {
    queue.sort((a, b) => b.pr - a.pr);
    const { u } = queue.shift();
    if (done.has(u)) continue;
    done.add(u); files++;
    const r = await getText(u, shop, { max: 60e6, timeout: 25000 });
    if (!r.ok) continue;
    const index = /<sitemapindex\b/i.test(r.text.slice(0, 3000));
    for (const m of r.text.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/gi)) {
      const loc = decodeEnt(m[1]);
      if (!ownsUrl(shop, loc)) continue;
      if (index) queue.push({ u: loc, pr: mapScore(loc) });
      else if (/oppo/i.test(loc) && !THIRD_URL.test(loc)) { const why = usedReason({ url: loc }); if (why) res.used.push({ url: loc, why }); else urls.add(loc); }
    }
  }
  // no sitemap with OPPO pages: follow OPPO links from the home page (brand or category pages) one level down
  const listings = [];
  if (!urls.size && Date.now() < deadline - 8000) {
    const h = await getText(home + '/', shop, { max: 4e6 });
    if (looksBlocked(h)) return { ...res, status: 'blocked', note: `${shop.name} refuses automatic reading (HTTP ${h.status || 'error'}).` };
    for (const l of hrefs(h.text, h.url, shop)) if (/oppo/i.test(l) && !THIRD_URL.test(l) && !usedReason({ url: l })) listings.push(l);
  }
  for (const l of listings.slice(0, 4)) {
    if (Date.now() > deadline - 6000) break;
    const r = await getText(l, shop, { max: 4e6 });
    if (!r.ok) continue;
    if (readOffers(r.text, r.url).some((o) => o.price != null) && ldNodes(r.text).filter((n) => isType(n, 'product')).length === 1) urls.add(r.url);
    for (const x of hrefs(r.text, r.url, shop)) if (/oppo/i.test(x) && !THIRD_URL.test(x) && !usedReason({ url: x })) urls.add(x);
  }
  res.urls = urls.size;
  const cut = Date.now() - 30 * 864e5;
  const todo = [...urls].filter((u) => !linked.has(u) && !(seen[u] && Date.parse(seen[u]) > cut))
    .sort((a, b) => (MODEL_HINT.test(b) ? 1 : 0) - (MODEL_HINT.test(a) ? 1 : 0)).slice(0, maxPages);
  let blocked = 0;
  await pool(todo, 3, async (u) => {
    if (blocked >= 3) return;
    const r = await getText(u, shop);
    res.pages++;
    if (looksBlocked(r)) { blocked++; return; }
    if (!r.ok) return;
    res.seen[u] = today();
    const offers = readOffers(r.text, r.url);
    const onPage = offers.length === 1 ? knownEans(r.text, known) : [];
    for (const o of offers) {
      const ean = o.ean || (onPage.length === 1 ? onPage[0] : null);
      const url = o.url && ownsUrl(shop, safeUrl(o.url, r.url)) ? safeUrl(o.url, r.url) : r.url;
      if (o.used) { res.used.push({ url, name: o.name, why: o.used }); continue; }
      if (ean && known.has(ean)) res.links.push({ ean, url, name: o.name, price: o.price, avail: o.avail });
      else if (o.price != null && oppoBrandName(o.name)) res.candidates.push({ url, name: o.name, ean: ean || null, price: o.price, avail: o.avail });
    }
  }, deadline - 2000);
  if (blocked >= 3 && !res.links.length) return { ...res, status: 'blocked', note: `${shop.name} refuses automatic reading of product pages.` };
  if (!urls.size) res.note = 'No OPPO product pages found automatically. Add the links by hand.';
  return res;
}
const safeUrl = (u, base) => { try { return new URL(u, base).href; } catch { return base; } };
export function hrefs(html, base, shop) {
  const out = new Set();
  for (const m of String(html).matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#]+)["']/gi)) {
    const u = safeUrl(decodeEnt(m[1]), base);
    if (ownsUrl(shop, u)) out.add(u.replace(/#.*$/, ''));
  }
  return [...out];
}
function knownEans(html, known) {
  if (!known.size) return [];
  const hit = new Set();
  for (const m of String(html).matchAll(/(?<!\d)(\d{13})(?!\d)/g)) if (known.has(m[1])) hit.add(m[1]);
  return [...hit];
}

/* ---------- checking linked pages ---------- */
// links: [{key, shop, url, ean}] -> results keyed by key: {price, avail, name, versions, err, blocked}
export async function checkPages(links, { deadline = Date.now() + 40000, perShop = 2 } = {}) {
  const out = {};
  const byShop = new Map();
  for (const l of links) { const s = shopById(l.shop); if (!s) continue; if (!byShop.has(s)) byShop.set(s, []); byShop.get(s).push(l); }
  await Promise.all([...byShop].map(async ([shop, list]) => {
    let blocked = 0;
    await pool(list, perShop, async (l) => {
      if (blocked >= 2) { out[l.key] = { err: `${shop.name} refuses automatic reading`, blocked: true, skipped: true }; return; }
      const handle = shop.shopify ? shopifyHandle(l.url) : null;
      if (handle) {
        const p = await shopifyProduct(shop, handle);
        if (p.blocked) { blocked++; out[l.key] = { err: `${shop.name} refuses automatic reading (HTTP ${p.status})`, blocked: true }; return; }
        if (p.gone) { out[l.key] = { err: 'the page no longer exists', gone: true }; return; }
        if (p.err) { out[l.key] = { err: p.err }; return; }
        const vid = (() => { try { return new URL(l.url).searchParams.get('variant'); } catch { return null; } })();
        const v = p.variants.find((x) => l.ean && x.ean === l.ean) || p.variants.find((x) => String(x.id) === vid) || p.variants[0];
        if (!v || v.price == null) { out[l.key] = { err: 'no price found on the page' }; return; }
        const why = usedReason({ name: v.name, url: l.url });
        if (why) { out[l.key] = { err: `not a new product: ${why}`, used: why, url: l.url, name: v.name }; return; }
        out[l.key] = { price: v.price, avail: v.avail, name: v.name, ean: v.ean, versions: p.variants.length };
        return;
      }
      const r = await getText(l.url, shop);
      if (looksBlocked(r)) { blocked++; out[l.key] = { err: `${shop.name} refuses automatic reading (HTTP ${r.status})`, blocked: true }; return; }
      if (r.status === 404 || r.status === 410) { out[l.key] = { err: 'the page no longer exists', gone: true }; return; }
      if (!r.ok) { out[l.key] = { err: r.err || `HTTP ${r.status}` }; return; }
      const o = readOffer(r.text, r.url, l.ean);
      if (o?.used || (!o && usedReason({ url: r.url }))) { const why = o?.used || usedReason({ url: r.url }); out[l.key] = { err: `not a new product: ${why}`, used: why, url: l.url, name: o?.name }; return; }
      if (!o || (o.price == null && !o.avail)) { out[l.key] = { err: 'no price found on the page' }; return; }
      const promo = o.price != null ? readPromo(pageText(r.text), o.price) : null;
      out[l.key] = { price: o.price, avail: o.avail, name: o.name, ean: o.ean, versions: o.versions, promoCode: promo?.promoCode, promoPrice: promo?.promoPrice ?? undefined, all: l.all ? readOffers(r.text, r.url).filter((x) => x.ean).map(({ ean, price, avail, name }) => ({ ean, price, avail, name })) : undefined };
    }, deadline);
  }));
  return out;
}

/* ---------- Zboží.cz: the shops' offers for shops that can't be read directly ---------- */
// Zboží.cz shows the offers of every shop that lists a product, with price and stock. Its product pages carry the
// data as JSON (__NEXT_DATA__). Its robots.txt keeps bots off the search (/hledej/) but allows product pages
// (/vyrobek/<name>/ and ?varianta=…), so products are opened by their page name, derived from the model name,
// and never searched. Pages carry no EANs: a product is matched by model and storage.
// It is read with an honest bot user agent (a plain one first, a browser-compatible one if the first is turned away).
const BOTS = [
  { 'user-agent': 'OPPO-CZ-sales-room/1.0 (daily price check of OPPO products)', accept: 'text/html,application/xhtml+xml', 'accept-language': 'cs-CZ,cs;q=0.9' },
  { 'user-agent': 'Mozilla/5.0 (compatible; OPPO-CZ-sales-room/1.0; daily price check)', accept: 'text/html,application/xhtml+xml', 'accept-language': 'cs-CZ,cs;q=0.9' },
];
const COMP_SHOPS = [[/^alza(\.cz)?$/i, 'alza'], [/mobil\s*pohotovost|^mp\.cz$/i, 'mp'], [/hur[aá]\s*mobil|^huramobil(\.cz)?$/i, 'hura'], [/^i?space(\.cz)?$/i, 'ispace'], [/^planeo(\.cz)?$/i, 'planeo'], [/^o2(\.cz)?$|^o2 czech|^eshop\.o2\.cz$/i, 'o2']];
export const compShop = (name) => COMP_SHOPS.find(([re]) => re.test(String(name || '').trim()))?.[1] || null;
const compAvail = (a) => { const s = String(a || '').toLowerCase(); if (!s || /unknown/.test(s)) return null; if (/in_stock|instock|skladem/.test(s)) return 'in'; if (/pre/.test(s)) return 'pre'; if (/out|sold|not_available|unavailable/.test(s)) return 'out'; return 'order'; };
const nextData = (html) => { const m = String(html).match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/); if (!m) return null; try { return JSON.parse(m[1])?.props?.pageProps || null; } catch { return null; } };
export const romOfName = (n) => {
  const s = String(n || '');
  const p = s.match(/(\d+)\s*(?:GB)?\s*[/+]\s*(\d+)\s*(GB|TB)/i); // 16/512 GB, 512+16GB, 16/1 TB
  if (p) { const v = Math.max(+p[1], +p[2] * (/tb/i.test(p[3]) ? 1024 : 1)); return v >= 64 ? v : null; }
  const all = [...s.matchAll(/(\d+)\s*(GB|TB)\b/gi)].map((m) => +m[1] * (/tb/i.test(m[2]) ? 1024 : 1)).filter((v) => v >= 64);
  return all.length ? Math.max(...all) : null;
};

/* ---------- matching models by name ---------- */
// The product must be the same model and storage (a page or search can return a near miss).
const mnorm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\b(reno|pad|watch|band|buds|enco|air)\s+(\d+)(?!\s*(?:gb|tb|mm|w)\b)/g, '$1$2');
const modelToks = (n) => mnorm(n).split(/[^a-z0-9]+/).filter((t) => /\d/.test(t) && /[a-z]/.test(t) && !/^\d+(gb|tb|g|mah|w|mm|hz|m|a)$/.test(t) && !/^[45]g$/.test(t) && !/^cph\d+$/.test(t));
const VARIANT = /\b(pro|ultra|max|plus|lite|mini|neo|fe|fs)\b/g;
export function sameModel(ours, theirs) {
  const a = modelToks(ours), b = new Set(modelToks(theirs));
  if (a.length && !a.every((t) => b.has(t))) return false;
  const va = [...new Set(mnorm(ours).match(VARIANT) || [])].sort().join(), vb = [...new Set(mnorm(theirs).match(VARIANT) || [])].sort().join();
  if (va !== vb) return false;
  const ra = romOfName(ours), rb = romOfName(theirs);
  return !ra || !rb || ra === rb;
}

// Zboží.cz page names to try for a model: "A7 Pro 5G" -> oppo-a7-pro-5g, oppo-a7-pro; "Reno16 5G" -> oppo-reno16-5g, oppo-reno-16-5g
export function zboziSlugs(model, type = '') {
  const base = mnorm(String(model || '').replace(/^\s*oppo\s+/i, '')).replace(/[^a-z0-9]+/g, ' ').trim();
  if (!base) return [];
  const words = base.split(' ');
  const forms = new Set();
  const add = (ws) => { if (ws.length) forms.add('oppo-' + ws.join('-')); };
  const split = (ws) => ws.flatMap((w) => (/^[a-z]+\d+$/.test(w) && !/^[a-z]\d+$/.test(w) ? w.match(/^([a-z]+)(\d+)$/).slice(1) : [w]));
  add(words);
  const no5g = words.filter((w) => !/^[45]g$/.test(w));
  if (no5g.length !== words.length) add(no5g); else if (/^(reno|a\d)/.test(words[0])) add([...words, '5g']);
  add(split(words));
  // no storage in the name (earbuds, watches, cases): drop trailing words, which are usually the colour
  if (!/phone|tablet/i.test(type) && !romOfName(model)) for (let n = words.length - 1; n >= 2 && forms.size < 6; n--) add(words.slice(0, n));
  return [...forms].slice(0, 6);
}

async function zboziGet(url) {
  let last = null;
  for (const headers of BOTS) {
    const r = await getText(url, ZBOZI, { headers, max: 6e6 });
    if (/cmp\.seznam|nastaveni-souhlasu|souhlas/i.test(r.err || '')) { last = { err: 'Zboží.cz answered with its cookie consent page (cmp.seznam.cz) instead of the product' }; continue; }
    if (looksBlocked(r)) { last = { err: `Zboží.cz refused the page (HTTP ${r.status})`, blocked: true }; continue; }
    return { r };
  }
  return last;
}
// Offers and versions on a Zboží.cz product page (/vyrobek/<name>/ or ?varianta=…).
export async function zboziPage(url) {
  for (let i = 0; i < 2; i++) {
    const g = await zboziGet(url);
    if (!g.r) return g;
    const { r } = g;
    if (r.status === 404 || r.status === 410) return { err: 'the Zboží.cz page does not exist', gone: true };
    if (!r.ok) return { err: r.err || `HTTP ${r.status}` };
    const pp = nextData(r.text);
    const d = pp?.data;
    if (pp && !d) return { err: 'the Zboží.cz page does not exist', gone: true };
    if (!d?.offers) continue; // Zboží sometimes answers with an empty shell; ask again
    const offers = (d.offers.items || []).map((o) => {
      const price = okPrice(num(o.price) / 100);
      const notes = (Array.isArray(o.extraMessages) ? o.extraMessages : []).filter((x) => x?.text).map((x) => ({ type: String(x.type || ''), text: clean(x.text).slice(0, 120) }));
      const promo = readPromo([o.name, ...notes.map((x) => x.text)].join(' · '), price);
      const gift = notes.filter((x) => /gift|cashback/i.test(x.type + ' ' + x.text)).map((x) => x.text).join('; ') || undefined;
      const used = usedReason({ name: o.name, url: typeof o.url === 'string' ? o.url : '', cond: [o.condition, o.itemCondition, o.productCondition, o.state, o.isBazaar || o.bazaar ? 'used' : ''] });
      return { shop: compShop(o.shop?.name), shopName: String(o.shop?.name || ''), price, avail: compAvail(o.availability), name: clean(o.name).slice(0, 140), promoCode: promo?.promoCode, promoPrice: promo?.promoPrice ?? undefined, gift, used };
    }).filter((o) => o.price != null && !o.used).map(({ used, ...o }) => o);
    const home = shopHome(ZBOZI);
    const variants = (d.variants || []).map((v) => ({ name: clean(v.name), url: typeof v.url === 'string' && v.url.startsWith('/') ? home + v.url : null, offers: v.offerCount || 0, price: okPrice(num(v.price) / 100), rom: romOfName(v.name), selected: !!v.selected })).filter((v) => v.url);
    const sel = d.selectedVariant || (d.variants || []).find((v) => v.selected) || null;
    return { url, name: clean(d.name), variant: sel ? clean(sel.name) : null, rom: romOfName(sel?.name || d.name), offers, variants, shops: d.offers.shopCount ?? null };
  }
  return { err: 'no offers found on the Zboží.cz page' };
}

// One of our products (model name, storage) on Zboží.cz: the model page (known, pasted, or found by its page name),
// then the colour versions with the same storage. Offers: the best one per shop across those versions.
export async function zboziProduct({ model, rom, type, url, known }) {
  let page = null, err = null;
  const names = [];
  if (url || known) {
    page = await zboziPage(url || known);
    if (page.err) { if (url || !page.gone) return { err: page.err, gone: page.gone, blocked: page.blocked }; page = null; }
  }
  // accessories are not looked up by name: "Find X10 Aramid Case" shortened would land on the phone
  if (!page && /^acc/i.test(type || '')) return { none: true, note: 'accessories are not looked up by name; paste the link if Zboží.cz lists it' };
  if (!page) {
    for (const slug of zboziSlugs(model, type)) {
      const u = `${shopHome(ZBOZI)}/vyrobek/${slug}/`;
      names.push(slug);
      const p = await zboziPage(u);
      if (p.blocked || /consent/.test(p.err || '')) return { err: p.err, blocked: p.blocked };
      if (p.err) { if (!p.gone) err = p.err; continue; }
      if (sameModel(model, p.name.replace(/,.*$/, ''))) { page = p; break; }
    }
    if (!page) return err ? { err } : { none: true, names };
  }
  // the colour versions with our storage (the page itself is one of them when its version matches)
  const reads = [];
  if (!rom || !page.rom || page.rom === rom || url?.includes('varianta=')) reads.push(page);
  if (rom && !url?.includes('varianta=')) {
    const more = page.variants.filter((v) => v.rom === rom && v.url !== page.url && !(page.rom === rom && v.selected)).sort((a, b) => b.offers - a.offers).slice(0, reads.length ? 1 : 2);
    for (const v of more) { const p = await zboziPage(v.url); if (!p.err) reads.push(p); }
  }
  if (!reads.length) return { none: true, url: page.url, name: page.name, note: `no ${rom >= 1024 ? rom / 1024 + ' TB' : rom + ' GB'} version on Zboží.cz` };
  const best = {};
  for (const p of reads) for (const o of p.offers) {
    if (!o.shop) continue;
    const eff = o.promoPrice ?? o.price;
    const cur = best[o.shop];
    if (!cur || (o.avail === 'in') > (cur.avail === 'in') || ((o.avail === 'in') === (cur.avail === 'in') && eff < (cur.promoPrice ?? cur.price))) best[o.shop] = { ...o, url: p.url, variant: p.variant };
  }
  return { url: (url && !url.includes('varianta=') ? url : null) || page.url.replace(/\?.*$/, ''), name: page.name.replace(/,.*$/, ''), versions: reads.map((p) => p.variant || p.name), offers: Object.values(best), allShops: [...new Set(reads.flatMap((p) => p.offers.map((o) => o.shopName)))].length };
}

/* ---------- Heureka.cz: the shops' offers for shops that can't be read directly ---------- */
// Heureka.cz lists every shop's offer for a product, Planeo's too. Only product pages are read: they live on
// category subdomains (mobilni-telefony.heureka.cz/oppo-find-x9-pro-16gb-512gb-titanium-charcoal/) and robots.txt
// allows them. Search and filter pages are not (a page name that doesn't exist redirects to the search, which is
// never followed). The page name comes from our product name (model, storage, colour); the offers are in the page
// data (__NEXT_DATA__ → productDetail.offers). Read with the honest bot user agent.
const HEUREKA_CAT = { phone: 'mobilni-telefony', tablet: 'tablety', watch: 'chytre-hodinky', audio: 'sluchatka' };
export const heurekaCat = (type) => HEUREKA_CAT[String(type || '').toLowerCase()] || null;
const heurekaUrl = (cat, slug) => (TEST ? `${shopHome(HEUREKA)}/${cat}/${slug}/` : `https://${cat}.heureka.cz/${slug}/`);
const slugOf = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
// page names for our products: "Find X10 Pro Max 12GB/512GB Titanium Grey" -> oppo-find-x10-pro-max-12gb-512gb-titanium-grey
export function heurekaSlugs(names) {
  const out = new Set();
  for (const n of [].concat(names || [])) {
    const base = String(n || '').replace(/^\s*oppo\s+/i, '').replace(/\s*\(.*?\)\s*/g, ' ');
    if (!base.trim()) continue;
    out.add('oppo-' + slugOf(base));
    const joined = slugOf(mnorm(base));
    if (joined && 'oppo-' + joined !== 'oppo-' + slugOf(base)) out.add('oppo-' + joined);
  }
  return [...out].slice(0, 6);
}
const heurekaAvail = (t) => { const s = String(t || '').toUpperCase(); if (!s) return null; if (s === 'IN_STOCK') return 'in'; if (/PRE_?ORDER/.test(s)) return 'pre'; if (/OUT_OF_STOCK|UNAVAILABLE|NOT_AVAILABLE|SOLD_OUT/.test(s)) return 'out'; return 'order'; };
// a redirect to anything but another product page means the page name doesn't exist (Heureka sends it to the search)
const heurekaStop = (next) => { try { const u = new URL(next); return !!u.search || u.pathname.includes(';') || !/^\/(?:heureka\/[a-z-]+\/)?[a-z0-9-]+\/$/.test(u.pathname) || /^www\./.test(u.hostname); } catch { return true; } };
export async function heurekaPage(url) {
  const r = await getText(url, HEUREKA, { headers: BOTS[0], max: 8e6, stop: heurekaStop });
  if (r.redirect && !/[?&]h(?:%5B|\[)fraze|;q:/i.test(r.redirect)) { let to = r.redirect; try { const x = new URL(r.redirect); to = x.hostname + x.pathname; } catch { /* keep */ } return { blocked: true, err: `Heureka.cz sent the server to ${to}` }; }
  if (r.redirect || r.status === 404 || r.status === 410) return { gone: true, err: 'the Heureka.cz page does not exist' };
  if (looksBlocked(r)) return { blocked: true, err: `Heureka.cz refused the page (HTTP ${r.status})` };
  if (!r.ok) return { err: r.err || `HTTP ${r.status}` };
  const pd = nextData(r.text)?.initialData?.productDetail;
  if (!pd?.product) return { err: 'no product data on the Heureka.cz page' };
  const o = pd.offers || {};
  const seen = new Set();
  const offers = [...(o.bidding || []), ...(o.highlighted || []), ...(o.regular || []), ...(o.topOffer ? [o.topOffer] : [])].filter((x) => x?.shop?.name).map((x) => {
    const price = okPrice(num(x.price));
    const name = clean(x.name).slice(0, 140);
    return { shop: compShop(x.shop.name), shopName: String(x.shop.name), price, avail: heurekaAvail(x.availability?.type), name, used: usedReason({ name }) };
  }).filter((x) => x.price != null && !x.used && !seen.has(x.shopName + x.price) && seen.add(x.shopName + x.price)).map(({ used, ...x }) => x);
  const name = clean(pd.product.name);
  return { url: r.url, name, rom: romOfName(name), offers, more: Math.max(0, (o.regularCount || 0) - (o.regular || []).length) };
}
// One of our products (model + storage) on Heureka.cz: the page pasted in the dashboard or found before, else the
// pages named after our colour versions. Offers: the best one per shop across the pages read (at most two).
export async function heurekaProduct({ model, rom, type, names, url, known }) {
  const reads = [];
  const tried = [];
  if (url || known) {
    const p = await heurekaPage(url || known);
    if (p.blocked || (url && p.err)) return { err: p.err, blocked: p.blocked, gone: p.gone };
    if (!p.err) reads.push(p);
  }
  const cat = heurekaCat(type);
  if (!reads.length && !cat) return { none: true, note: 'accessories are only read from a pasted Heureka.cz link' };
  if (cat && !url) {
    for (const slug of heurekaSlugs(names?.length ? names : [model])) {
      if (reads.length >= 2) break;
      const u = heurekaUrl(cat, slug);
      if (reads.some((p) => p.url === u)) continue;
      tried.push(slug);
      const p = await heurekaPage(u);
      if (p.blocked) return { err: p.err, blocked: true };
      if (p.err) continue;
      if (sameModel(model, p.name) && (!rom || !p.rom || p.rom === rom)) reads.push(p);
    }
  }
  if (!reads.length) return { none: true, names: tried };
  const best = {};
  for (const p of reads) for (const o of p.offers) {
    if (!o.shop) continue;
    const cur = best[o.shop];
    if (!cur || (o.avail === 'in') > (cur.avail === 'in') || ((o.avail === 'in') === (cur.avail === 'in') && o.price < cur.price)) best[o.shop] = { ...o, url: p.url, variant: p.name };
  }
  return { url: reads[0].url, name: reads[0].name, versions: reads.map((p) => p.name), offers: Object.values(best), allShops: new Set(reads.flatMap((p) => p.offers.map((o) => o.shopName))).size, names: tried.length ? tried : undefined };
}
