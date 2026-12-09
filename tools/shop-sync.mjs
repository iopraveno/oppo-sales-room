#!/usr/bin/env node
// Shop sync: reads Alza and Planeo prices on this computer and sends them to the dashboard.
//
// Both shops turn the dashboard's server away (it runs in a data centre), but answer a normal internet
// connection. So this runs on a team member's Mac once a day:
//   - Alza through alza-mcp-community (recommended by Alza for price checking), which drives a real
//     browser on this machine. Off unless ALZA_MCP=1 is set (the installer asks). The first run downloads it
//     and its Chromium (~100 MB).
//   - Planeo (on Planeo's own suggestion) through a browser on this Mac, because it refuses plain automated
//     requests even from home connections: Google Chrome if installed, otherwise Playwright's Chromium. Its
//     product pages carry the price, stock and EAN as structured data. Only when PLANEO=1 (the installer asks
//     and installs the browser helper, playwright-core, into this folder).
// Prices go to the dashboard's price checker; while this keeps running, the server stops trying those shops,
// and if it stops for more than three days the dashboard falls back to Zboží.cz.
//
// Settings (environment, or ~/.oppo-sales-room/sync.env with KEY=value lines):
//   SITE                the dashboard address, e.g. https://oppo-sales-room.vercel.app
//   DASHBOARD_PASSWORD  the password to open the dashboard
//   UPLOAD_PASSWORD     the upload password (if the dashboard has one)
//   ALZA_MCP=1          also read Alza through alza-mcp-community
//   PLANEO=1            also read Planeo through a browser on this Mac
// Usage: node tools/shop-sync.mjs [--only alza|planeo] [--limit N] [--dry]
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { shopById, shopHome, ownsUrl, readOffer, readPromo, pageText, hrefs, looksBlocked, sameModel, usedReason } from '../lib/pricewatch.js';

const ENV_FILE = join(homedir(), '.oppo-sales-room', 'sync.env');
if (existsSync(ENV_FILE)) {
  for (const line of readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const ONLY = arg('--only');
const LIMIT = +arg('--limit') || 0;
const DRY = process.argv.includes('--dry');
const SITE = String(process.env.SITE || '').replace(/\/$/, '');
const ALZA_ON = process.env.ALZA_MCP === '1' || process.argv.includes('--alza');
// alza-mcp-community is not on npm yet (npx answers 404): tools/install-alza-mcp.sh builds it from GitHub into
// ~/.oppo-sales-room. npx is tried in case it gets published; the old alza-mcp (0.5, no code prices) is the fallback.
const ALZA_LOCAL = join(homedir(), '.oppo-sales-room', 'alza-mcp-community', 'dist', 'index.js');
const ALZA_CMDS = process.env.ALZA_MCP_CMD ? [process.env.ALZA_MCP_CMD.split(' ')]
  : [...(existsSync(ALZA_LOCAL) ? [[process.execPath, ALZA_LOCAL]] : []), ['npx', '-y', 'alza-mcp-community@latest'], ['npx', '-y', 'alza-mcp@latest']];
// Alza's OPPO listings: get_deals reads the price you pay now from them, including "cena s kódem" prices
const ALZA_LISTINGS = (process.env.ALZA_LISTINGS || 'https://www.alza.cz/mobily/oppo/18843445-v13431.htm https://www.alza.cz/oppo/v13431.htm').split(/\s+/).filter(Boolean);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- the dashboard ---------- */
async function login() {
  const r = await fetch(SITE + '/api/login', { method: 'POST', body: new URLSearchParams({ password: process.env.DASHBOARD_PASSWORD || '' }), redirect: 'manual' });
  const cookie = (r.headers.getSetCookie?.() || [r.headers.get('set-cookie')]).filter(Boolean).map((c) => c.split(';')[0]).join('; ');
  if (!cookie) throw new Error('Could not sign in to the dashboard. Check SITE and DASHBOARD_PASSWORD.');
  return cookie;
}
async function api(cookie, body) {
  const r = await fetch(SITE + '/api/pricewatch', {
    method: body ? 'POST' : 'GET',
    headers: { cookie, 'content-type': 'application/json', 'x-upload-key': process.env.UPLOAD_PASSWORD || '', 'x-by': encodeURIComponent('shop sync') },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `The dashboard answered HTTP ${r.status}`);
  return j;
}

/* ---------- matching ---------- */
// sameModel (lib/pricewatch.js): the shop's product must be the same model and storage as ours.
export { sameModel };
const cleanUrl = (u) => { try { const x = new URL(u); x.search = ''; x.hash = ''; return x.href; } catch { return u; } };

/* ---------- Alza through alza-mcp-community ---------- */
function startMcp(cmd) {
  const p = spawn(cmd[0], cmd.slice(1), { stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
  let buf = '';
  let id = 0;
  const wait = new Map();
  let errTail = '';
  p.stderr.on('data', (d) => { errTail = (errTail + d).slice(-600); if (process.env.SYNC_DEBUG) process.stderr.write(d); });
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.id != null && wait.has(m.id)) { const w = wait.get(m.id); wait.delete(m.id); m.error ? w.rej(new Error(m.error.message)) : w.res(m.result); }
    }
  });
  const exited = new Promise((r) => p.on('exit', r));
  const send = (o) => p.stdin.write(JSON.stringify(o) + '\n');
  const call = (method, params, ms = 180000) => new Promise((res, rej) => {
    const i = ++id;
    const t = setTimeout(() => { if (wait.delete(i)) rej(new Error(`${method} took too long`)); }, ms);
    wait.set(i, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    send({ jsonrpc: '2.0', id: i, method, params });
  });
  const me = {
    info: null,
    async start() {
      const r = await Promise.race([call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'oppo-sales-room-shop-sync', version: '1.0' } }, 600000), exited.then(() => { throw new Error(`did not start${errTail.trim() ? ': ' + errTail.trim().split('\n').slice(-2).join(' ') : ''}`); })]);
      me.info = r?.serverInfo || null;
      send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    },
    async tools() { try { return { tools: (await call('tools/list', {}, 60000))?.tools || [] }; } catch (e) { return { tools: [], err: e.message }; } },
    async tool(name, args) {
      const r = await call('tools/call', { name, arguments: args });
      if (r?.isError) throw new Error((r.content || []).map((c) => c.text).join(' ').slice(0, 300) || `${name} failed`);
      return r?.structuredContent || {};
    },
    close() { try { p.stdin.end(); p.kill(); } catch { /* already gone */ } },
  };
  return me;
}
const alzaAvail = (a) => { const s = String(a || '').toLowerCase(); if (!s) return null; if (/in stock|limited/.test(s)) return 'in'; if (/preorder/.test(s)) return 'pre'; if (/out of stock|discontinued|not purchasable/.test(s)) return 'out'; return 'order'; };

async function syncAlza(st, eans, names) {
  const shop = shopById('alza');
  log('Alza: starting alza-mcp-community (the first run downloads it and a browser, give it a few minutes)');
  let mcp = null;
  for (const cmd of ALZA_CMDS) {
    const m = startMcp(cmd);
    try { await m.start(); mcp = m; break; } catch (e) { m.close(); log(`Alza: ${cmd.join(' ')}: ${e.message}`); }
  }
  if (!mcp) throw new Error('alza-mcp-community could not be started');
  log(`Alza: ${mcp.info?.name || 'the Alza MCP server'} ${mcp.info?.version || ''} started`.replace(/\s+started$/, ' started'));
  const items = [];
  try {
    for (const ean of eans) {
      const link = st.links?.[`alza|${ean}`];
      if (link?.none) continue;
      const ours = names.get(ean) || '';
      try {
        let p = null;
        if (link?.code) p = (await mcp.tool('get_product', { code: link.code })).product || null;
        if (!p) {
          const list = (await mcp.tool('search_products', { query: ean, limit: 5 })).products || [];
          // new goods only: Alza also lists unpacked and used pieces under the same model
          p = list.find((x) => !x.condition && !usedReason({ name: x.name, url: x.url }) && /oppo/i.test(x.name) && sameModel(ours, x.name)) || null;
        }
        if (!p || p.price == null) { log(`Alza: ${ours || ean} not found`); continue; }
        const url = cleanUrl(p.url);
        if (!ownsUrl(shop, url)) { log(`Alza: ${p.name}: unexpected link ${url}`); continue; }
        items.push({ ean, url, code: p.code, name: p.name, price: p.price, promoPrice: p.priceNow, promoCode: p.promoCode, avail: alzaAvail(p.availability) });
        log(`Alza: ${p.name} ${p.price} Kč${p.promoCode ? ` (${p.priceNow} with ${p.promoCode})` : ''}, ${p.availability || '?'}`);
      } catch (e) {
        log(`Alza: ${ours || ean}: ${e.message}`);
        if (link?.url) items.push({ ean, url: link.url, err: e.message });
        if (/cloudflare|challenge/i.test(e.message)) { log('Alza: Cloudflare stopped the browser; trying again tomorrow.'); break; }
      }
    }
    await alzaCodes(mcp, items);
  } finally { mcp.close(); }
  return items;
}
// Prices with a discount code ("cena s kódem"): product details carry the shelf price only; alza-mcp-community's
// get_deals reads the price you can pay now (priceNow) and the code (promoCode) from listing pages.
async function alzaCodes(mcp, items) {
  const who = `${mcp.info?.name || 'the Alza MCP server'}${mcp.info?.version ? ' ' + mcp.info.version : ''}`;
  const { tools, err } = await mcp.tools();
  if (err) { log(`Alza: discount codes: the list of tools of ${who} could not be read: ${err}`); return; }
  const deals = tools.find((t) => t.name === 'get_deals');
  if (!deals) { log(`Alza: discount codes: ${who} has no get_deals tool (tools: ${tools.map((t) => t.name).join(', ') || 'none'}).`); return; }
  const params = Object.keys(deals.inputSchema?.properties || {});
  log(`Alza: discount codes from get_deals of ${who} (parameters: ${params.join(', ') || 'none listed'})`);
  // the old alza-mcp (0.5) reads shelf prices only and takes a category, not a listing link
  if (params.length && !params.includes('url')) { log(`Alza: discount codes: get_deals of ${who} takes no listing link; this version reads shelf prices only. Install alza-mcp-community with: bash tools/install-alza-mcp.sh`); return; }
  const byCode = new Map(), byUrl = new Map();
  for (const it of items) { if (it.err) continue; if (it.code) byCode.set(String(it.code), it); byUrl.set(cleanUrl(it.url), it); }
  let n = 0;
  for (const url of ALZA_LISTINGS) {
    try {
      const out = await mcp.tool('get_deals', { url, limit: 50 });
      const list = out.deals || out.items || out.products || [];
      log(`Alza: ${list.length} offers on ${url.replace(/^https:\/\/www\.alza\.cz/, '')}, ${list.filter((d) => d.promoCode).length} with a code`);
      for (const d of list) {
        const it = (d.code && byCode.get(String(d.code))) || (d.url && byUrl.get(cleanUrl(d.url)));
        const now = Number(d.priceNow);
        if (!it || !d.promoCode || !Number.isFinite(now) || now >= it.price || (it.promoPrice && it.promoPrice <= now)) continue;
        it.promoPrice = now; it.promoCode = String(d.promoCode); n++;
        log(`Alza: ${it.name} ${now} Kč with code ${d.promoCode}`);
      }
    } catch (e) { log(`Alza: discount codes from ${url}: ${e.message}`); }
  }
  if (!n) log('Alza: no discount-code prices on the OPPO listings today.');
}

/* ---------- Planeo: product pages in a browser ---------- */
// Planeo answers plain requests with HTTP 403, so its pages are opened in a headless browser on this Mac.
async function openBrowser() {
  let pw;
  try { pw = await import('playwright-core'); } catch {
    try { pw = await import('playwright'); } catch { throw new Error('the browser helper is missing: run  bash tools/install-mac-sync.sh  again and answer yes to Planeo'); }
  }
  const { chromium } = pw.default || pw;
  const tries = process.env.SYNC_CHROME ? [{ executablePath: process.env.SYNC_CHROME }] : [{ channel: 'chrome' }, {}];
  let browser = null, last = null;
  for (const opt of tries) { try { browser = await chromium.launch({ headless: true, ...opt }); break; } catch (e) { last = e; } }
  if (!browser) throw new Error(`no browser to open Planeo with (install Google Chrome): ${String(last?.message || last).split('\n')[0]}`);
  const ctx = await browser.newContext({ locale: 'cs-CZ' });
  const page = await ctx.newPage();
  return {
    async get(url) {
      try {
        const r = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
        return { status: r ? r.status() : 0, ok: r ? r.ok() : false, url: page.url(), text: await page.content() };
      } catch (e) { return { status: 0, ok: false, url, text: '', err: String(e.message || e).split('\n')[0] }; }
    },
    close: () => browser.close().catch(() => {}),
  };
}
async function readPlaneo(get, shop, url, ean) {
  const r = await get(url);
  if (looksBlocked(r)) throw new Error(`Planeo refused the page (HTTP ${r.status})`);
  if (!r.ok) return { err: r.err || `HTTP ${r.status}` };
  const o = readOffer(r.text, r.url, ean);
  if (o?.used) return { err: `not a new product: ${o.used}`, used: o.used };
  if (!o || o.price == null) return { err: 'no price on the page' };
  const promo = readPromo(pageText(r.text), o.price);
  return { url: cleanUrl(r.url), name: o.name, ean: o.ean, price: o.price, promoPrice: promo?.promoPrice ?? undefined, promoCode: promo?.promoCode, avail: o.avail };
}
async function findPlaneo(get, shop, ean, ours) {
  for (const q of [ean, ours.replace(/^oppo\s+/i, 'OPPO ')].filter(Boolean)) {
    const s = await get(`${shopHome(shop)}/vyhledavani$a1013-search?query=${encodeURIComponent(q)}`);
    if (looksBlocked(s)) throw new Error(`Planeo refused the search (HTTP ${s.status})`);
    if (!s.ok) continue;
    const links = hrefs(s.text, s.url, shop).filter((u) => /oppo/i.test(u) && !/vyhledavani|\/kosik|\/prihlaseni|#/.test(u) && !usedReason({ url: u })).slice(0, 4);
    for (const u of links) {
      const r = await readPlaneo(get, shop, u, ean);
      if (r.ean === ean) return r;
      await sleep(600);
    }
  }
  return null;
}
// products Planeo doesn't sell are looked up again after a week, not every day
const MISS_FILE = join(homedir(), '.oppo-sales-room', 'planeo-misses.json');
const readMisses = () => { try { return JSON.parse(readFileSync(MISS_FILE, 'utf8')); } catch { return {}; } };
async function syncPlaneo(st, eans, names) {
  const shop = shopById('planeo');
  const items = [];
  const misses = readMisses();
  const week = Date.now() - 7 * 864e5;
  const b = await openBrowser();
  log('Planeo: reading through a browser on this Mac');
  try {
    for (const ean of eans) {
      const link = st.links?.[`planeo|${ean}`];
      if (link?.none) continue;
      const ours = names.get(ean) || '';
      if (!link?.url && misses[ean] && Date.parse(misses[ean]) > week) continue;
      try {
        const r = link?.url ? await readPlaneo(b.get, shop, link.url, ean) : await findPlaneo(b.get, shop, ean, ours);
        if (!r) { misses[ean] = new Date().toISOString(); continue; }
        if (r.used) { items.push({ ean, url: link?.url, used: r.used }); log(`Planeo: ${ours || ean}: ${r.err}, unpaired`); continue; }
        if (r.err) { items.push({ ean, url: link?.url, err: r.err }); log(`Planeo: ${ours || ean}: ${r.err}`); continue; }
        items.push({ ean, ...r });
        log(`Planeo: ${r.name} ${r.price} Kč${r.promoCode ? ` (${r.promoPrice} with ${r.promoCode})` : ''}, ${r.avail || '?'}`);
      } catch (e) {
        log(`Planeo: ${e.message}`);
        if (/refused/.test(e.message)) break;
      }
      await sleep(900);
    }
  } finally { await b.close(); try { writeFileSync(MISS_FILE, JSON.stringify(misses)); } catch { /* not important */ } }
  return items;
}

/* ---------- run ---------- */
async function main() {
  if (!SITE) throw new Error(`Set SITE, DASHBOARD_PASSWORD and UPLOAD_PASSWORD (environment or ${ENV_FILE}).`);
  const cookie = await login();
  const st = await api(cookie);
  let eans = [...new Set((st.watch?.length ? st.watch : (st.products || []).map((p) => p.ean)).filter((e) => /^\d{8,14}$/.test(e)))];
  if (LIMIT) eans = eans.slice(0, LIMIT);
  const names = new Map((st.products || []).map((p) => [p.ean, p.name]));
  log(`${eans.length} products to check on ${SITE}`);
  for (const [id, fn] of [['alza', syncAlza], ['planeo', syncPlaneo]]) {
    if (ONLY && ONLY !== id) continue;
    if (id === 'alza' && !ALZA_ON) { log('alza: off (set ALZA_MCP=1 to read Alza through alza-mcp-community)'); continue; }
    if (id === 'planeo' && process.env.PLANEO !== '1' && ONLY !== 'planeo') { log('planeo: off, its prices come from Zboží.cz (set PLANEO=1 to read it through a browser)'); continue; }
    let items = [];
    try { items = await fn(st, eans, names); }
    catch (e) { log(`${id}: stopped: ${e.message}`); continue; }
    const ok = items.filter((i) => !i.err).length;
    if (DRY) { log(`${id}: ${ok} prices (dry run, nothing sent)`); continue; }
    if (!items.length) { log(`${id}: nothing to send`); continue; }
    const r = await api(cookie, { op: 'ingest', shop: id, items, agent: `shop-sync on ${hostname()}` });
    log(`${id}: sent ${items.length}, saved ${r.saved}`);
  }
}
main().catch((e) => { console.error(e.message || e); process.exit(1); });
