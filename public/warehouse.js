// Warehouse: stock of the B2C and B2B Depoto accounts, merged by EAN, with an approximate retail value.
(() => {
'use strict';
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const NB = ' ';
const fmt = (n) => (n == null || !isFinite(n) ? '–' : Math.round(n).toLocaleString('en-US').replace(/,/g, NB));
const czk = (n) => (n == null || !isFinite(n) ? '–' : fmt(n) + '\u00A0Kč');
const czkShort = (n) => (n == null || !isFinite(n) ? '–' : Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(2) + '\u00A0M\u00A0Kč' : czk(n));
const when = (t) => { const d = new Date(t); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); };
const load = (k, d) => { try { const v = localStorage.getItem('oppo-wh-' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
const store = (k, v) => { try { localStorage.setItem('oppo-wh-' + k, JSON.stringify(v)); } catch (e) {} };

const ACC = [{ id: 'b2c', name: 'B2C' }, { id: 'b2b', name: 'B2B' }];
const TYPES = [['all', 'All'], ['Phone', 'Phones'], ['Tablet', 'Tablets'], ['Watch', 'Watches'], ['Audio', 'Audio'], ['ACC', 'Accessories']];
const W = {
  st: null, busy: '',
  f: { q: '', acc: 'all', type: 'all', depot: '', measure: load('measure', 'stock'), inStock: load('inStock', true) },
  sort: load('sort', { k: 'total', d: -1 }),
};

function toast(t, ms = 3800) { const el = $('#toast'); el.textContent = t; el.style.display = 'block'; clearTimeout(toast.h); toast.h = setTimeout(() => { el.style.display = 'none'; }, ms); }

// Depoto names, readable: no "OPPO", no model codes and region marks, storage always as 12GB/512GB,
// and names that came URL-encoded (Find+X10+Glow+Coral) with their spaces back
function cleanName(s) {
  let n = String(s || '').trim();
  if (/%[0-9a-f]{2}/i.test(n)) { try { n = decodeURIComponent(n.replace(/\+/g, ' ')); } catch (e) {} }
  n = n.replace(/(\S)\+(?=\S)/g, '$1 ');
  n = n.replace(/^OPPO\s+/i, '').replace(/\bCPH\d{4}\b/gi, '').replace(/\b(?:Europe|EUUN|OEU|EU|EEA)\b/g, '');
  n = n.replace(/\b(\d+)\s*GB\s*(?:\+|\/|\s)\s*(\d+)\s*(GB|TB)\b/gi, (m, a, b, u) => { a = +a; b = +b; u = u.toUpperCase(); if (u === 'GB' && a > b) [a, b] = [b, a]; return `${a}GB/${b}${u}`; });
  return n.replace(/\s{2,}/g, ' ').trim();
}

function typeOf(name) {
  const n = norm(name);
  if (/\bwatch\b|\bband\b/.test(n)) return 'Watch';
  if (/\bpad\b/.test(n)) return 'Tablet';
  if (/\benco\b|\bbuds\b/.test(n)) return 'Audio';
  if (/\b(case|cover|cable|charger|adapter|kit|glass|protector|teleconvertor|stand|strap|power bank|powerbank|kryt|kabel|nabijecka|sklo|pouzdro)\b/.test(n)) return 'ACC';
  if (/\d+\s*(gb|tb)\b/.test(n)) return 'Phone';
  return 'ACC';
}

/* ---------- data ---------- */
async function api(body) {
  const r = await fetch('/api/warehouse', body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  if (r.status === 401) { location.href = '/login?next=/warehouse'; throw new Error('Signed out'); }
  const j = await r.json().catch(() => ({}));
  // an answer that started before a later change (a slow sync, say) must not bring old prices back
  const ns = body ? j.state : r.ok ? j : null;
  if (ns && (!W.st || (ns.rev || 0) >= (W.st.rev || 0))) W.st = ns;
  if (!r.ok) throw new Error(j.error || j.read?.map((x) => x.error).filter(Boolean).join('; ') || 'HTTP ' + r.status);
  return j;
}

const qty = (d, m) => (m === 'available' ? d.available : d.stock);

// one row per product (EAN, else code, else name) across both accounts
function rows() {
  const by = new Map();
  for (const a of W.st?.accounts || []) {
    for (const it of a.items || []) {
      const key = it.ean ? 'e:' + it.ean : it.code ? 'c:' + it.code : 'n:' + norm(it.name);
      let r = by.get(key);
      if (!r) by.set(key, (r = { key, ean: it.ean || '', code: it.code || '', names: {}, label: '', price: null, src: '', q: { b2c: 0, b2b: 0 }, depots: new Set() }));
      r.names[a.id] = it.name;
      if (!r.code && it.code) r.code = it.code;
      if (it.label && !r.label) r.label = it.label;
      const rank = { manual: 3, eshop: 2, rrp: 1 };
      if (it.price != null && (r.price == null || (rank[it.src] || 0) > (rank[r.src] || 0))) { r.price = it.price; r.src = it.src; }
      for (const d of it.depots || []) {
        if (d.name) r.depots.add(d.name);
        if (W.f.depot && d.name !== W.f.depot) continue;
        r.q[a.id] += qty(d, W.f.measure);
      }
    }
  }
  const out = [...by.values()];
  for (const r of out) {
    r.name = cleanName(r.names.b2c) || cleanName(r.names.b2b) || cleanName(r.label) || r.ean || r.code;
    r.alt = [...new Set(Object.values(r.names).map(cleanName))].filter((n) => n && n !== r.name);
    r.type = typeOf([r.name, ...r.alt].join(' '));
  }
  return out;
}

const accOn = (id) => W.f.acc === 'all' || W.f.acc === id;
const total = (r) => (accOn('b2c') ? r.q.b2c : 0) + (accOn('b2b') ? r.q.b2b : 0);

function shown(all) {
  const q = norm(W.f.q);
  const toks = q ? q.split(' ') : [];
  let v = all.filter((r) => {
    if (W.f.type !== 'all' && r.type !== W.f.type) return false;
    if (W.f.inStock && total(r) <= 0) return false;
    if (W.f.acc !== 'all' && !(W.f.acc in r.names)) return false;
    if (toks.length) { const hay = norm([r.name, ...r.alt, r.ean, r.code].join(' ')); if (!toks.every((t) => hay.includes(t))) return false; }
    return true;
  });
  const { k, d } = W.sort;
  const val = (r) => (k === 'name' ? r.name : k === 'b2c' ? r.q.b2c : k === 'b2b' ? r.q.b2b : k === 'price' ? (r.price ?? -1) : k === 'value' ? (r.price != null ? r.price * total(r) : -1) : total(r));
  v.sort((a, b) => { const x = val(a), y = val(b); return (typeof x === 'string' ? x.localeCompare(y) : x - y) * d || a.name.localeCompare(b.name); });
  return v;
}

/* ---------- render ---------- */
function render() {
  const st = W.st;
  if (!st) return;
  // not while a price is being typed in: it would wipe the field; done when the field closes
  if (document.querySelector('#tblWrap .pin')) { W.later = true; return; }
  W.later = false;
  $('#toSales').hidden = st.role !== 'sales';
  const accs = st.accounts || [];
  const anyApi = accs.some((a) => a.api);
  $('#sync').hidden = !anyApi;
  $('#sync').disabled = !!W.busy;
  $('#sync').textContent = W.busy === 'sync' ? 'Reading Depoto…' : 'Sync with Depoto';
  const newest = accs.map((a) => a.at).filter(Boolean).sort().pop();
  $('#fresh').textContent = newest ? 'Stock ' + when(newest) : 'No stock yet';

  const all = rows();
  const m = W.f.measure;

  // totals of everything (the filters below the cards don't change these)
  const sum = { b2c: 0, b2b: 0 }, cnt = { b2c: 0, b2b: 0 };
  let value = 0, noPrice = 0, items = 0;
  for (const r of all) {
    for (const a of ACC) { sum[a.id] += r.q[a.id]; if (r.q[a.id] > 0) cnt[a.id]++; }
    const t = Math.max(0, r.q.b2c) + Math.max(0, r.q.b2b);
    if (t > 0) { items++; if (r.price != null) value += r.price * t; else noPrice += t; }
  }
  const word = m === 'available' ? 'available' : 'on hand';
  $('#kpis').innerHTML = [
    ['All pieces ' + word, fmt(sum.b2c + sum.b2b), `${fmt(items)} SKUs in stock${W.f.depot ? ' · ' + esc(W.f.depot) : ''}`],
    ['B2C', fmt(sum.b2c), `${fmt(cnt.b2c)} SKUs in stock`],
    ['B2B', fmt(sum.b2b), `${fmt(cnt.b2b)} SKUs in stock`],
    ['Retail value, approx.', value || !noPrice ? czkShort(value) : '–', !st.pricesAt && noPrice ? (st.role === 'sales' ? 'No prices yet: open the sales room once and come back' : 'No prices yet: someone from sales needs to open the sales room once') : noPrice ? `${fmt(noPrice)} pieces have no price, set it in the table` : 'at OPPO e-shop prices incl. VAT'],
  ].map(([l, v, n]) => `<div class="kpi"><div class="k-label">${l}</div><div class="k-val">${v}</div><div class="k-note">${n}</div></div>`).join('');

  // where the stock comes from
  $('#srcs').innerHTML = accs.map((a) => {
    const n = (a.items || []).length, inS = (a.items || []).filter((it) => (it.depots || []).some((d) => d.stock > 0)).length;
    const src = a.source === 'api' ? 'Depoto API' : a.source === 'file' ? 'File import' : '';
    const line = a.at ? `${src}${a.file ? ' · ' + esc(a.file) : ''} · ${when(a.at)} · ${fmt(n)} SKUs, ${fmt(inS)} in stock` : (a.api ? 'Not read yet' : 'No stock yet. Import the Depoto product export (Produkty).');
    const err = a.error ? `<p class="err">${esc(a.error)}${a.errorAt ? ' (' + when(a.errorAt) + ')' : ''}</p>` : '';
    const btns = `<button class="btn sm${a.api ? ' ghost' : ''}" data-imp="${a.id}" ${W.busy ? 'disabled' : ''}>${a.api ? 'Import file instead' : 'Import file'}</button>` +
      (a.source === 'file' ? `<button class="btn sm ghost" data-clear="${a.id}" ${W.busy ? 'disabled' : ''}>Remove</button>` : '');
    return `<div class="src"><div><h3>${esc(a.name)}${a.api ? '<span class="tag">API connected</span>' : ''}</h3><p>${line}</p>${err}</div><div class="b">${btns}</div></div>`;
  }).join('') + (anyApi ? '' : `<p class="note" style="grid-column:1/-1">Depoto isn't connected yet, so stock comes from the export file (Depoto → Produkty → export). Once the Depoto logins are set in Vercel (<code>DEPOTO_B2C_USERNAME</code>, <code>DEPOTO_B2C_PASSWORD</code> and the same for B2B), stock reads by itself every morning and whenever this page opens.</p>`);

  // filters
  $('#fAcc').innerHTML = [['all', 'B2C + B2B'], ...ACC.map((a) => [a.id, a.name])].map(([k, l]) => `<button data-acc="${k}" class="${W.f.acc === k ? 'on' : ''}">${l}</button>`).join('');
  $('#fType').innerHTML = TYPES.map(([k, l]) => `<button data-type="${k}" class="${W.f.type === k ? 'on' : ''}">${l}</button>`).join('');
  $('#fMeasure').innerHTML = [['stock', 'On hand'], ['available', 'Available']].map(([k, l]) => `<button data-m="${k}" class="${m === k ? 'on' : ''}">${l}</button>`).join('');
  $('#fStock').checked = W.f.inStock;
  const depots = [...new Set(all.flatMap((r) => [...r.depots]))].sort();
  const ds = $('#fDepot');
  ds.hidden = depots.length < 2;
  if (depots.length < 2 && W.f.depot) W.f.depot = '';
  ds.innerHTML = `<option value="">All warehouses</option>` + depots.map((d) => `<option ${d === W.f.depot ? 'selected' : ''}>${esc(d)}</option>`).join('');

  // table
  const v = shown(all);
  W.view = v;
  const showB2c = accOn('b2c'), showB2b = accOn('b2b');
  if (!all.length) { $('#tblWrap').innerHTML = `<div class="empty">No stock yet. ${anyApi ? 'Press Sync with Depoto.' : 'Import the Depoto export for B2C and B2B above.'}</div>`; return; }
  const th = (k, l, cls = '') => `<th class="s ${cls}${W.sort.k === k ? ' on' : ''}" data-sort="${k}">${l}${W.sort.k === k ? (W.sort.d < 0 ? ' ↓' : ' ↑') : ''}</th>`;
  const cell = (n) => `<td class="r${n === 0 ? ' z' : n < 0 ? ' neg' : ''}">${fmt(n)}</td>`;
  let tB2c = 0, tB2b = 0, tAll = 0, tVal = 0, tNo = 0;
  const body = v.map((r) => {
    const t = total(r);
    tB2c += r.q.b2c; tB2b += r.q.b2b; tAll += t;
    const val = r.price != null ? r.price * Math.max(0, t) : null;
    if (val != null) tVal += val; else if (t > 0) tNo += t;
    const sub = [r.ean, r.code].filter(Boolean).join(' · ');
    const title = r.alt.length ? ` title="${esc(r.alt.join(' | '))}"` : '';
    return `<tr><td class="nm"${title}>${esc(r.name)}<small>${esc(sub)}</small></td><td class="opt">${esc(TYPES.find((x) => x[0] === r.type)?.[1] || '')}</td>` +
      (showB2c ? cell(r.q.b2c) : '') + (showB2b ? cell(r.q.b2b) : '') + `<td class="r"><b>${fmt(t)}</b></td>` +
      `<td class="r pc" data-key="${esc(r.key)}" data-p="${r.src === 'manual' ? r.price : ''}">${r.price != null ? `<button class="pe" data-setp="1" title="${r.src === 'manual' ? 'Price typed in here. Click to change; clear it to use the e-shop price again.' : 'Click to type in a different price'}">${czk(r.price)}</button>` + (r.src === 'rrp' ? '<span class="tag">RRP</span>' : r.src === 'manual' ? '<span class="tag">manual</span>' : '') : `<button class="btn sm ghost" data-setp="1">Set price</button>`}</td><td class="r">${val != null ? czk(val) : '–'}</td></tr>`;
  }).join('');
  $('#tblWrap').innerHTML = v.length ? `<table class="tbl"><thead><tr>${th('name', 'SKU')}<th class="opt">Type</th>${showB2c ? th('b2c', 'B2C', 'r') : ''}${showB2b ? th('b2b', 'B2B', 'r') : ''}${th('total', 'Total', 'r')}${th('price', 'Retail price', 'r')}${th('value', 'Retail value', 'r')}</tr></thead>` +
    `<tbody>${body}</tbody><tfoot><tr><td>Total of ${fmt(v.length)} SKU${v.length === 1 ? '' : 's'} shown${tNo ? `<small>${fmt(tNo)} pieces without a price</small>` : ''}</td><td class="opt"></td>${showB2c ? `<td class="r">${fmt(tB2c)}</td>` : ''}${showB2b ? `<td class="r">${fmt(tB2b)}</td>` : ''}<td class="r">${fmt(tAll)}</td><td></td><td class="r">${czk(tVal)}</td></tr></tfoot></table>`
    : `<div class="empty">Nothing matches the filters.</div>`;
  $('#footL').textContent = st.pricesAt ? `Prices from the sales room ${when(st.pricesAt)} (${fmt(st.pricesN)} products)` : 'No prices from the sales room yet';
}

/* ---------- prices typed in ---------- */
function editPrice(td) {
  if (td.querySelector('input')) return;
  const r = (W.view || []).find((x) => x.key === td.dataset.key);
  const keep = td.innerHTML;
  td.innerHTML = `<input class="pin" type="text" inputmode="numeric" placeholder="CZK" value="${r?.price != null ? r.price : ''}" aria-label="Retail price in CZK">`;
  const inp = td.querySelector('input');
  inp.focus(); inp.select();
  let done = false;
  const finish = async (save) => {
    if (done) return; done = true;
    const v = inp.value.replace(/[^\d]/g, '');
    const before = r?.price != null ? String(r.price) : '';
    const close = () => { td.innerHTML = keep; if (W.later) render(); };
    if (!save || v === before) return close();
    // clearing a price typed in before brings the automatic price back; clearing an automatic one does nothing
    if (!v && !td.dataset.p) return close();
    inp.disabled = true;
    try { await api({ op: 'price', key: td.dataset.key, price: v || null }); toast(v ? `Price set: ${czk(+v)}` : 'Typed-in price removed'); }
    catch (e) { toast(String(e.message || e), 6000); }
    td.innerHTML = '';
    render();
  };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') finish(false); });
  inp.addEventListener('blur', () => finish(true));
}

/* ---------- import ---------- */
function loadScript(src, ready) { return new Promise((res, rej) => { if (ready()) return res(); const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); }); }
const xlsxReady = () => loadScript('/vendor/xlsx.full.min.js', () => window.XLSX);

// finds the columns of a Depoto export (Název, Kód, Ean, Skladem (ks), V rezervaci (ks), Dostupných (ks)) or a similar sheet
function mapCols(head) {
  const H = head.map(norm), used = new Set();
  const find = (...res) => { for (const re of res) { const i = H.findIndex((h, j) => h && re.test(h) && !used.has(j)); if (i >= 0) { used.add(i); return i; } } return -1; };
  const m = {};
  m.virtual = find(/^virtualni/, /^virtual/);
  m.reserved = find(/^v rezervaci/, /rezerv/, /reserv/);
  m.available = find(/^dostupn/, /^available/, /k dispozici/);
  m.transit = find(/na ceste/, /transit/);
  m.stock = find(/^skladem/, /^stock/, /on hand/, /^mnozstvi/, /^quantity/, /^qty/, /^pocet/);
  m.ean = find(/^ean$/, /^ean ?13$/, /barcode|carovy kod|gtin/, /^ean/);
  m.code = find(/^kod$/, /^code$/, /^sku$/, /katalog/, /^kod/);
  m.name = find(/^nazev$/, /^name$/, /^produkt$/, /^product$/, /nazev/, /name/);
  m.depot = find(/^sklad$/, /^depot/, /^warehouse/);
  return m;
}

async function importFile(acc, file) {
  W.busy = 'import'; render();
  try {
    await xlsxReady();
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    let best = null;
    for (const name of wb.SheetNames) {
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null });
      for (let i = 0; i < Math.min(15, aoa.length); i++) {
        const m = mapCols((aoa[i] || []).map((x) => String(x ?? '')));
        if ((m.name >= 0 || m.ean >= 0) && (m.stock >= 0 || m.available >= 0)) { best = { aoa, i, m }; break; }
      }
      if (best) break;
    }
    if (!best) throw new Error('No stock column found. Use the Depoto product export (it has Název, Ean and Skladem (ks)).');
    const { aoa, i, m } = best;
    const at = (r, k) => (m[k] >= 0 ? r[m[k]] : null);
    const out = [];
    for (const r of aoa.slice(i + 1)) {
      if (!r || !r.some((x) => x != null && x !== '')) continue;
      if (m.virtual >= 0 && /^(ano|yes|true|1)$/i.test(String(at(r, 'virtual') ?? '').trim())) continue;
      const ean = at(r, 'ean');
      out.push({ name: at(r, 'name'), ean: typeof ean === 'number' ? String(Math.round(ean)) : ean, code: at(r, 'code') == null ? '' : String(at(r, 'code')), depot: at(r, 'depot'), stock: at(r, 'stock') ?? at(r, 'available'), reserved: at(r, 'reserved'), available: at(r, 'available') });
    }
    const name = ACC.find((a) => a.id === acc).name;
    const prev = W.st.accounts.find((a) => a.id === acc);
    const j = await api({ op: 'import', account: acc, file: file.name, rows: out });
    const pcs = out.reduce((s, r) => s + (+r.stock || 0), 0);
    toast(`${name}: imported ${fmt(j.items)} SKUs, ${fmt(pcs)} pieces on hand, from ${file.name}.${prev?.api ? ' The next Depoto sync replaces it.' : ''}`, 6000);
  } catch (e) { toast('Import failed: ' + (e.message || e), 7000); }
  W.busy = ''; render();
}

/* ---------- export ---------- */
async function exportXlsx() {
  try {
    await xlsxReady();
    const v = W.view || [];
    const showB2c = accOn('b2c'), showB2b = accOn('b2b');
    const head = ['SKU', 'EAN', 'Code', 'Type', ...(showB2c ? ['B2C'] : []), ...(showB2b ? ['B2B'] : []), 'Total', 'Retail price (CZK)', 'Price source', 'Retail value (CZK)'];
    const data = v.map((r) => { const t = total(r); return [r.name, r.ean, r.code, TYPES.find((x) => x[0] === r.type)?.[1] || '', ...(showB2c ? [r.q.b2c] : []), ...(showB2b ? [r.q.b2b] : []), t, r.price ?? '', r.price == null ? '' : r.src === 'rrp' ? 'RRP' : r.src === 'manual' ? 'Typed in' : 'OPPO e-shop', r.price != null ? r.price * Math.max(0, t) : '']; });
    const n = head.length, totRow = new Array(n).fill('');
    totRow[0] = 'Total';
    for (let c = 4; c < n; c++) if (!['Retail price (CZK)', 'Price source'].includes(head[c])) totRow[c] = data.reduce((s, r) => s + (+r[c] || 0), 0);
    const ws = XLSX.utils.aoa_to_sheet([head, ...data, totRow]);
    ws['!cols'] = head.map((h, i) => ({ wch: i === 0 ? 46 : i < 3 ? 15 : 12 }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Warehouse');
    XLSX.writeFile(wb, `OPPO warehouse ${new Date().toISOString().slice(0, 10)}${W.f.measure === 'available' ? ' available' : ''}.xlsx`);
  } catch (e) { toast('Export failed: ' + (e.message || e)); }
}

/* ---------- sync ---------- */
async function sync(quiet) {
  if (W.busy) return;
  W.busy = 'sync'; render();
  try {
    const j = await api({ op: 'sync' });
    const bad = (j.read || []).filter((x) => x.error);
    if (!quiet || bad.length) toast(bad.length ? 'Depoto: ' + bad.map((x) => `${x.account.toUpperCase()} ${x.error}`).join('; ') : `Read from Depoto: ${(j.read || []).map((x) => `${x.account.toUpperCase()} ${fmt(x.items)} SKUs`).join(', ')}.`, bad.length ? 8000 : 3800);
  } catch (e) { if (!quiet) toast(String(e.message || e), 8000); }
  W.busy = ''; render();
}

/* ---------- events ---------- */
document.addEventListener('click', (e) => {
  const b = e.target.closest('button,th[data-sort]');
  if (!b) return;
  if (b.dataset.setp) return editPrice(b.closest('td'));
  if (b.id === 'sync') return sync(false);
  if (b.id === 'export') return exportXlsx();
  if (b.dataset.imp) { const f = $('#file'); f.dataset.acc = b.dataset.imp; f.value = ''; return f.click(); }
  if (b.dataset.clear) {
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Remove, sure?'; setTimeout(() => { if (b.isConnected) { b.dataset.armed = ''; b.textContent = 'Remove'; } }, 4000); return; }
    W.busy = 'clear'; render();
    return api({ op: 'clear', account: b.dataset.clear }).catch((x) => toast(String(x.message || x))).finally(() => { W.busy = ''; render(); });
  }
  if (b.dataset.acc) { W.f.acc = b.dataset.acc; return render(); }
  if (b.dataset.type) { W.f.type = b.dataset.type; return render(); }
  if (b.dataset.m) { W.f.measure = b.dataset.m; store('measure', W.f.measure); return render(); }
  if (b.dataset.sort) { const k = b.dataset.sort; W.sort = W.sort.k === k ? { k, d: -W.sort.d } : { k, d: k === 'name' ? 1 : -1 }; store('sort', W.sort); return render(); }
});
$('#file').addEventListener('change', (e) => { const f = e.target.files?.[0]; if (f) importFile(e.target.dataset.acc, f); });
$('#q').addEventListener('input', (e) => { W.f.q = e.target.value; clearTimeout(W.qh); W.qh = setTimeout(render, 120); });
$('#fStock').addEventListener('change', (e) => { W.f.inStock = e.target.checked; store('inStock', W.f.inStock); render(); });
$('#fDepot').addEventListener('change', (e) => { W.f.depot = e.target.value; render(); });

(async () => {
  try { await api(); } catch (e) { $('#fresh').textContent = 'Could not load'; $('#tblWrap').innerHTML = `<div class="empty">${esc(e.message || e)}</div>`; return; }
  render();
  // read Depoto when the saved stock is older than 10 minutes
  const stale = (W.st.accounts || []).some((a) => a.api && (!a.at || Date.now() - Date.parse(a.at) > 10 * 6e4));
  if (stale) sync(true);
})();
})();
