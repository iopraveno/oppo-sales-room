#!/usr/bin/env node
// Shop sync: reads Alza prices on this computer and sends them to the dashboard.
//
// Alza turns the dashboard's server away (it runs in a data centre), but answers a normal internet connection.
// So this runs on a team member's Mac once a day and reads Alza through alza-mcp-community (recommended by Alza
// for price checking), which drives a real browser on this machine. Off unless ALZA_MCP=1 is set (the installer
// asks). tools/install-alza-mcp.sh installs it with its Chromium (~100 MB).
// Prices go to the dashboard's price checker; while this keeps running, the server stops trying Alza.
//
// Settings (environment, or ~/.oppo-sales-room/sync.env with KEY=value lines):
//   SITE                the dashboard address, e.g. https://oppo-sales-room.vercel.app
//   DASHBOARD_PASSWORD  the password to open the dashboard
//   UPLOAD_PASSWORD     the upload password (if the dashboard has one)
//   ALZA_MCP=1          read Alza through alza-mcp-community
// Usage: node tools/shop-sync.mjs [--only alza] [--limit N] [--dry]
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { shopById, ownsUrl, sameModel, usedReason } from '../lib/pricewatch.js';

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
// "fetch failed" alone says nothing: add the network reason (no internet, DNS, a VPN or firewall in the way)
const why = (e) => { const c = e?.cause; return [e?.message || String(e), c?.code || c?.message].filter(Boolean).join(': '); };
async function get(url, init, tries = 3) {
  for (let i = 1; ; i++) {
    try { return await fetch(url, { ...init, signal: AbortSignal.timeout(60000) }); }
    catch (e) { if (i >= tries) throw new Error(`${new URL(url).host} could not be reached (${why(e)})`); log(`${new URL(url).host}: ${why(e)}, trying again`); await sleep(10000); }
  }
}
async function login() {
  const r = await get(SITE + '/api/login', { method: 'POST', body: new URLSearchParams({ password: process.env.DASHBOARD_PASSWORD || '' }), redirect: 'manual' });
  const cookie = (r.headers.getSetCookie?.() || [r.headers.get('set-cookie')]).filter(Boolean).map((c) => c.split(';')[0]).join('; ');
  if (!cookie) throw new Error('Could not sign in to the dashboard. Check SITE and DASHBOARD_PASSWORD.');
  return cookie;
}
async function api(cookie, body) {
  const r = await get(SITE + '/api/pricewatch', {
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
// servers still open when this process ends (stopped by launchd, Ctrl+C or the 90-minute limit) are closed too
const OPEN = new Set();
process.on('exit', () => { for (const m of OPEN) m.close(); });
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => { log(`stopped (${sig})`); process.exit(1); });
function startMcp(cmd) {
  // its own process group: closing it also ends the browser and helpers it started, which otherwise keep this
  // process (and the daily job) running forever
  const p = spawn(cmd[0], cmd.slice(1), { stdio: ['pipe', 'pipe', 'pipe'], env: process.env, detached: process.platform !== 'win32' });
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
  const call = (method, params, ms = +process.env.SYNC_CALL_MS || 90000) => new Promise((res, rej) => {
    const i = ++id;
    const t = setTimeout(() => { if (wait.delete(i)) rej(new Error(`${method} took too long`)); }, ms);
    wait.set(i, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    send({ jsonrpc: '2.0', id: i, method, params });
  });
  const me = {
    info: null,
    pid: p.pid,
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
    // the last lines the server wrote, for the log when a call goes wrong
    tail: () => [...new Set(errTail.split('\n').map((l) => l.trim()).filter(Boolean).reverse())].slice(0, 2).reverse().join(' | ').slice(0, 300),
    close() {
      const kill = (sig) => { try { if (p.pid && process.platform !== 'win32') process.kill(-p.pid, sig); else p.kill(sig); } catch { /* already gone */ } };
      try { p.stdin.end(); } catch { /* already gone */ }
      kill('SIGTERM'); setTimeout(() => kill('SIGKILL'), 3000).unref();
      p.stdout.destroy(); p.stderr.destroy();
      OPEN.delete(me);
    },
  };
  OPEN.add(me);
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
  const run = { tried: 0, note: '' };
  let slow = 0;
  try {
    for (const ean of eans) {
      run.tried++;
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
        slow = 0;
        if (!p || p.price == null) { log(`Alza: ${ours || ean} not found`); continue; }
        const url = cleanUrl(p.url);
        if (!ownsUrl(shop, url)) { log(`Alza: ${p.name}: unexpected link ${url}`); continue; }
        items.push({ ean, url, code: p.code, name: p.name, price: p.price, promoPrice: p.priceNow, promoCode: p.promoCode, avail: alzaAvail(p.availability) });
        log(`Alza: ${p.name} ${p.price} Kč${p.promoCode ? ` (${p.priceNow} with ${p.promoCode})` : ''}, ${p.availability || '?'}`);
      } catch (e) {
        const tail = mcp.tail();
        log(`Alza: ${ours || ean}: ${e.message}${tail ? ` (the Alza server said: ${tail})` : ''}`);
        if (link?.url) items.push({ ean, url: link.url, err: e.message });
        if (/cloudflare|challenge|captcha|blocked|403/i.test(e.message + ' ' + tail)) { run.note = 'Alza stopped the browser (Cloudflare check); trying again tomorrow.'; log(`Alza: ${run.note}`); break; }
        // three in a row with no answer: Alza isn't answering the browser today, so stop instead of waiting hours
        if (/took too long/.test(e.message) && ++slow >= 3) { run.note = `Alza didn't answer the browser (3 products in a row took over 90 s)${tail ? `; the Alza server said: ${tail}` : ''}. Trying again tomorrow.`; log(`Alza: ${run.note}`); break; }
      }
    }
    if (!slow) await alzaCodes(mcp, items);
  } finally { mcp.close(); }
  items.run = run;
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

/* ---------- run ---------- */
async function main() {
  if (!SITE) throw new Error(`Set SITE, DASHBOARD_PASSWORD and UPLOAD_PASSWORD (environment or ${ENV_FILE}).`);
  const cookie = await login();
  const st = await api(cookie);
  let eans = [...new Set((st.watch?.length ? st.watch : (st.products || []).map((p) => p.ean)).filter((e) => /^\d{8,14}$/.test(e)))];
  if (LIMIT) eans = eans.slice(0, LIMIT);
  const names = new Map((st.products || []).map((p) => [p.ean, p.name]));
  log(`${eans.length} products to check on ${SITE}`);
  for (const [id, fn] of [['alza', syncAlza]]) {
    if (ONLY && ONLY !== id) continue;
    if (id === 'alza' && !ALZA_ON) { log('alza: off (set ALZA_MCP=1 to read Alza through alza-mcp-community)'); continue; }
    let items = [], note = '';
    try { items = await fn(st, eans, names); note = items.run?.note || ''; }
    catch (e) { note = e.message; log(`${id}: stopped: ${e.message}`); }
    const ok = items.filter((i) => !i.err).length;
    if (DRY) { log(`${id}: ${ok} prices (dry run, nothing sent)`); continue; }
    // every run is reported, also one that found nothing, so the dashboard shows why
    if (!ok && !note) note = `None of the ${eans.length} products was found on Alza.`;
    const r = await api(cookie, { op: 'ingest', shop: id, items, agent: `shop-sync on ${hostname()}`, run: { tried: items.run?.tried ?? 0, ok, note } });
    log(`${id}: sent ${items.length}, saved ${r.saved}${note ? ` (${note})` : ''}`);
  }
}
// whatever is still open (a browser that didn't close), the run ends here, so tomorrow's run can start
const STOP = setTimeout(() => { log('stopped after 90 minutes'); process.exit(1); }, 90 * 60000); STOP.unref();
main().then(() => process.exit(0), (e) => { console.error(e.message || e); process.exit(1); });
