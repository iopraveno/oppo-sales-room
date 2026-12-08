// Reads the official prices from the public OPPO CZ store page (https://www.oppo.com/cz/store/).
// The page is rendered on the server; every product tile is an <article> with a link to
// /cz/product/<slug>.P.<code>, a title, the current price and, when discounted, the RRP in <s>…</s>.
// RRP = the crossed-out price, or the shown price when nothing is crossed out.

export const STORE_URL = 'https://www.oppo.com/cz/store/';

const ENT = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '-', mdash: '-', minus: '-' };
const decode = (s) => String(s || '')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
const text = (html) => decode(String(html || '').replace(/<[^>]+>/g, ' ')).replace(/[\s   ]+/g, ' ').trim();
const prices = (t) => [...t.matchAll(/(?<![\p{L}\d])(\d{1,3}(?:[ .]\d{3})+|\d+)(?:,-|,00)?\s*Kč/gu)].map((m) => +m[1].replace(/[ .]/g, '')).filter((n) => n >= 10 && n < 1e6);
// Prices are read per text node, so a model number in the title ("Buds3") never merges with the price.
const nodePrices = (html) => String(html || '').split(/<[^>]+>/).flatMap((t) => prices(decode(t).replace(/[\s\u00a0\u202f\u2009]+/g, ' ')));
const LINK = /href="([^"]*\/cz\/product\/[^"]*?\.P\.(P\d+))[^"]*"/i;
const BADGES = /^((nové|novinka|zvýhodněné|není skladem|vyprodáno|new)\s+)+/i;
const cleanName = (s) => s.replace(BADGES, '').replace(/\s+(novinka|nové|new)$/i, '').trim();

function readPrices(html) {
  const strike = [...html.matchAll(/<(s|del|strike)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => nodePrices(m[2])[0]).filter(Boolean);
  const noStrike = html.replace(/<(s|del|strike)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const rest = text(noStrike);
  const price = nodePrices(noStrike)[0] ?? null;
  const was = strike[0] ?? null;
  if (price == null && was == null) return null;
  return {
    price: price ?? was,
    rrp: Math.max(was ?? 0, price ?? 0) || null,
    promoCode: /s\s+kódem\s+([A-Z0-9]{3,})/i.exec(rest)?.[1] || null,
    soldOut: /vyprodáno|není skladem/i.test(rest),
  };
}

function item(code, href, name, p) {
  if (!name || !p) return null;
  return { code, name: cleanName(name), url: href.startsWith('http') ? href : 'https://www.oppo.com' + href, ...p };
}

// One product tile (<article>): the title comes from the heading, data-name or the first link with text.
function fromArticle(html) {
  const link = LINK.exec(html);
  if (!link) return null;
  const h = /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(html);
  const dn = /data-name="([^"]+)"/i.exec(html);
  let name = text(h?.[1]) || decode(dn?.[1] || '');
  if (!name) {
    for (const m of html.matchAll(/<a\b[^>]*\/cz\/product\/[^>]*>([\s\S]*?)<\/a>/gi)) {
      const t = text(m[1]);
      if (t && !/koupit|detail/i.test(t)) { name = t; break; }
    }
  }
  return item(link[2], link[1], name, readPrices(html));
}

// Fallback if the page stops using <article>: a product link with text, then its prices up to the next title.
function fromLink(chunk) {
  const own = /^<a\b[^>]*>([\s\S]*?)<\/a>/i.exec(chunk);
  const link = LINK.exec(chunk);
  if (!own || !link) return null;
  const name = text(own[1]);
  if (!name || /koupit|detail/i.test(name)) return null;
  const after = chunk.slice(own[0].length);
  const end = after.search(/<article\b|<li\b|<h[1-6]\b|data-name=|\/cz\/product\//i);
  return item(link[2], link[1], name, readPrices(end >= 0 ? after.slice(0, end) : after.slice(0, 1500)));
}

export function parseStorePage(html) {
  // One pass, left to right, like a browser: a comment that mentions <script> must not swallow the page.
  const clean = String(html || '').replace(/<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script\s*>|<style\b[\s\S]*?<\/style\s*>/gi, ' ');
  const out = new Map();
  const add = (t) => {
    if (!t) return;
    const o = out.get(t.code);
    // The same product can sit in a banner and in the grid; keep the tile that shows a crossed-out RRP.
    if (!o || (o.rrp === o.price && t.rrp > t.price)) out.set(t.code, t);
  };
  for (const m of clean.matchAll(/<article\b[\s\S]*?<\/article>/gi)) add(fromArticle(m[0]));
  if (out.size < 3) for (const chunk of clean.split(/(?=<a\b[^>]*\/cz\/product\/)/i)) add(fromLink(chunk.slice(0, 6000)));
  return [...out.values()];
}

export async function fetchStorePrices() {
  const r = await fetch(STORE_URL, {
    headers: {
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      accept: 'text/html,application/xhtml+xml', 'accept-language': 'cs-CZ,cs;q=0.9,en;q=0.6',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(25000),
  });
  if (!r.ok) throw new Error(`oppo.com answered ${r.status}`);
  const items = parseStorePage(await r.text());
  if (items.length < 3) throw new Error('No prices found on oppo.com/cz/store. The page layout may have changed.');
  return items;
}
