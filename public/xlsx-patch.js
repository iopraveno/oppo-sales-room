// Edits the team's own Runrates workbook directly in its XML, so everything else in it stays exactly
// as they built it: DOS sheets, PSI Data formulas, Mapping, colours, filters, frozen panes.
// The partner Source sheets get rows: the weeks the dashboard has that the workbook doesn't
// (or has with different numbers) are written in that sheet's own column layout.
// Needs fflate (window.fflate). Works the same in the browser and in Node (for tests).
(function (root) {
  'use strict';
  const td = new TextDecoder(), te = new TextEncoder();
  const decode = (s) => String(s).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const encode = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  const attrs = (tag) => { const o = {}; for (const m of tag.matchAll(/([\w:]+)="([^"]*)"/g)) o[m[1]] = m[2]; return o; };
  const colNum = (l) => { let n = 0; for (const c of l) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
  const colLet = (n) => { let s = ''; n++; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  const ROW_RE = /<row\b[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g;
  const CELL_RE = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;

  function open(bytes) {
    const files = root.fflate.unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    const text = (p) => (files[p] ? td.decode(files[p]) : '');
    const rels = {};
    for (const m of text('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)) { const a = attrs(m[0]); rels[a.Id] = a.Target; }
    const sheets = {};
    for (const m of text('xl/workbook.xml').matchAll(/<sheet\b[^>]*>/g)) {
      const a = attrs(m[0]); const t = rels[a['r:id']]; if (!t) continue;
      sheets[decode(a.name)] = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
    }
    const ss = [];
    for (const m of text('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      ss.push(decode([...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join('')));
    }
    return { files, sheets, ss, text };
  }

  function cellsOf(rowXml, ss) {
    const out = [];
    for (const m of rowXml.matchAll(CELL_RE)) {
      const a = attrs(m[1]); const ref = /^([A-Z]+)(\d+)$/.exec(a.r || ''); if (!ref) continue;
      const i = colNum(ref[1]); const inner = m[2] || ''; let v = null;
      const raw = /<v>([\s\S]*?)<\/v>/.exec(inner);
      if (a.t === 's') v = raw ? ss[+raw[1]] ?? '' : '';
      else if (a.t === 'inlineStr') v = decode([...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
      else if (a.t === 'str' || a.t === 'e') v = raw ? decode(raw[1]) : '';
      else if (a.t === 'b') v = raw ? raw[1] === '1' : null;
      else v = raw ? Number(raw[1]) : null;
      out[i] = { v, s: a.s, t: a.t, f: /<f\b/.test(inner) };
    }
    return out;
  }

  // header + data rows as plain values; plus the style and type of each column in the last data row
  function read(book, name) {
    const path = book.sheets[name]; if (!path) return null;
    const xml = book.text(path); const body = /<sheetData>([\s\S]*?)<\/sheetData>/.exec(xml);
    const rows = body ? [...body[1].matchAll(ROW_RE)].map((m) => cellsOf(m[0], book.ss)) : [];
    const header = (rows[0] || []).map((c) => (c ? String(c.v ?? '') : ''));
    const data = rows.slice(1).filter((r) => r.some((c) => c && c.v !== null && c.v !== ''));
    const last = data[data.length - 1] || [];
    return {
      header, rows: data.map((r) => header.map((_, i) => (r[i] ? r[i].v : null))),
      styles: header.map((_, i) => (last[i] ? last[i].s : undefined)),
      types: header.map((_, i) => { let n = 0, s = 0; for (const r of data.slice(-200)) { const c = r[i]; if (!c || c.v == null || c.v === '') continue; if (typeof c.v === 'number') n++; else s++; } return n >= s ? 'n' : 's'; }),
    };
  }

  function cellXml(col, r, v, s) {
    const ref = colLet(col) + r; const st = s != null ? ` s="${s}"` : '';
    if (v == null || v === '') return s != null ? `<c r="${ref}"${st}/>` : '';
    if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}"${st}><v>${v}</v></c>`;
    return `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${encode(v)}</t></is></c>`;
  }

  // Rows of our own in a sheet full of formulas (PSI Data): our earlier rows (keyOf gives them a key) are
  // rewritten in place, or blanked when they're gone; new ones go after the last row. No other row moves,
  // so every formula keeps pointing where it did. p: { name, upsert: true, firstRow, keyOf(values), rows: [{ key, cells }] }
  function upsertXml(book, path, p) {
    const xml = book.text(path);
    const m = /<sheetData>([\s\S]*?)<\/sheetData>/.exec(xml); if (!m) return xml;
    const rows = [...m[1].matchAll(ROW_RE)].map((x) => x[0]);
    const rowNo = (row) => +(attrs(/<row\b[^>]*?>/.exec(row)?.[0] || '').r || 0);
    // the look of a data row: the styles of the last row that has the most cells
    let styles = [], best = 0;
    for (const row of rows.slice(-50)) { const c = cellsOf(row, book.ss); const n = c.filter(Boolean).length; if (rowNo(row) >= p.firstRow && n >= best) { best = n; styles = c.map((x) => x && x.s); } }
    const want = new Map(p.rows.map((r) => [r.key, r]));
    const rowXml = (n, cells) => { let out = ''; cells.forEach((v, i) => { if (v != null && v !== '') out += cellXml(i, n, v, styles[i]); }); return `<row r="${n}">${out}</row>`; };
    let maxR = 0, maxCol = 0; const out = [];
    for (const row of rows) {
      const r = rowNo(row); if (r > maxR) maxR = r;
      if (r >= p.firstRow) {
        const key = p.keyOf(cellsOf(row, book.ss).map((c) => (c ? c.v : null)));
        if (key != null) {
          const w = want.get(key);
          out.push(w ? rowXml(r, w.cells) : `<row r="${r}"/>`);
          want.delete(key); continue;
        }
      }
      out.push(row);
    }
    for (const w of want.values()) { maxR++; out.push(rowXml(maxR, w.cells)); }
    for (const r of p.rows) maxCol = Math.max(maxCol, r.cells.length - 1);
    let next = xml.slice(0, m.index) + `<sheetData>${out.join('')}</sheetData>` + xml.slice(m.index + m[0].length);
    next = next.replace(/<dimension ref="([A-Z]+)1:([A-Z]+)\d+"\s*\/>/, (_, a, b) => `<dimension ref="${a}1:${colNum(b) >= maxCol ? b : colLet(maxCol)}${maxR}"/>`);
    // the filter on the header row covers the new rows too
    next = next.replace(/(<autoFilter\b[^>]*?\bref="[A-Z]+\d+:[A-Z]+)(\d+)"/, (all, a, n) => (+n < maxR ? `${a}${maxR}"` : all));
    return next;
  }

  // plan: [{ name, weekCol, replace: [weekCode…], rows: [[value…]] }] or an upsert (see upsertXml)
  function write(book, plan) {
    const files = { ...book.files };
    for (const p of plan) {
      const path = book.sheets[p.name]; if (!path) continue;
      if (p.upsert) { files[path] = te.encode(upsertXml(book, path, p)); continue; }
      if (!p.rows.length && !p.replace.length) continue;
      const xml = book.text(path);
      const m = /<sheetData>([\s\S]*?)<\/sheetData>/.exec(xml); if (!m) continue;
      const drop = new Set(p.replace);
      const rows = [...m[1].matchAll(ROW_RE)].map((x) => x[0]);
      const styles = (read(book, p.name) || {}).styles || [];
      // a replaced week goes back where it was, so the sheet stays in week order; new weeks go at the end
      const byCode = new Map();
      for (const vals of p.rows) { const k = String(vals[p.weekCol] ?? '').trim(); if (!byCode.has(k)) byCode.set(k, []); byCode.get(k).push(vals); }
      let n = 0, maxCol = 0; const out = [];
      const emit = (vals) => { n++; let cells = ''; vals.forEach((v, i) => { if (i > maxCol) maxCol = i; cells += cellXml(i, n, v, styles[i]); }); out.push(`<row r="${n}">${cells}</row>`); };
      for (const row of rows) {
        const r = +(attrs(/<row\b[^>]*>/.exec(row)?.[0] || /<row\b[^>]*\/>/.exec(row)?.[0] || '').r || 0);
        if (r > 1) {
          const c = cellsOf(row, book.ss)[p.weekCol]; const code = String(c?.v ?? '').trim();
          if (c && drop.has(code)) { if (byCode.has(code)) { byCode.get(code).forEach(emit); byCode.delete(code); } continue; }
          if (!/<c\b/.test(row)) continue; // empty spacer rows are dropped so the data stays continuous
        }
        n++;
        if (r === n) { out.push(row); continue; }
        if (/<f\b/.test(row)) throw new Error(`${p.name} has formulas in its rows; it can't be renumbered safely`);
        out.push(row.replace(/(<row\b[^>]*?\br=")\d+"/, `$1${n}"`).replace(/(<c\b[^>]*?\br="[A-Z]+)\d+"/g, `$1${n}"`));
      }
      for (const list of byCode.values()) list.forEach(emit);
      let next = xml.slice(0, m.index) + `<sheetData>${out.join('')}</sheetData>` + xml.slice(m.index + m[0].length);
      next = next.replace(/<dimension ref="([A-Z]+)1:([A-Z]+)\d+"\s*\/>/, (_, a, b) => `<dimension ref="${a}1:${colNum(b) >= maxCol ? b : colLet(maxCol)}${n}"/>`);
      files[path] = te.encode(next);
    }
    // the formulas in PSI Data and the DOS sheets recalculate when the file is opened
    const wb = book.text('xl/workbook.xml');
    let wb2 = /<calcPr\b/.test(wb) ? wb.replace(/<calcPr\b([^>]*?)\/>/, (all, a) => (/fullCalcOnLoad/.test(a) ? all : `<calcPr${a} fullCalcOnLoad="1"/>`)) : wb.replace('</workbook>', '<calcPr fullCalcOnLoad="1"/></workbook>');
    files['xl/workbook.xml'] = te.encode(wb2);
    return root.fflate.zipSync(files, { level: 6 });
  }

  root.XlsxPatch = { open, read, write, colLet, colNum };
})(typeof self !== 'undefined' ? self : globalThis);
