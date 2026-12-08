(() => {
  'use strict';
  const RM = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DAY = 864e5;
  const C = {
    accent: '#34e89e', series: '#f4f7f5', x9: '#9aa4a0', bad: '#ff6b6b', good: '#34e89e', muted: '#8a958f', line: 'rgba(255,255,255,.075)', bg: '#060807',
    partner: { Alza: '#5b8cff', MP: '#2fd5ef', HuraMobil: '#f472b6', iSpace: '#a78bfa', 'E-Store': '#34e89e', Orange: '#ff8a3d' },
    group: { 'X10 Pro Max': '#34e89e', 'X10 512GB': '#9ff0cc', 'X10 256GB': '#e6efe9' },
    phone: { 'titanium grey': '#8d9196', 'luna white': '#ecebe5', 'mist grey': '#b8bcc1', 'glacier blue': '#9fc4ea', 'glow coral': '#f2a28f', tundra: '#6f7568', orange: '#d9692c' }
  };
  const pcol = (k) => C.partner[k] || '#cfd8d3';
  const gcol = (g) => C.group[g] || '#cfd8d3';
  const phcol = (name) => C.phone[String(name).toLowerCase()] || '#cfd8d3';

  // ---------- formatting ----------
  const fInt = d3.format(',');
  const f = {
    int: (v) => fInt(Math.round(v)),
    one: (v) => (Math.round(v * 10) / 10).toLocaleString('en', { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    pct: (v) => d3.format('.0%')(v),
    pct1: (v) => d3.format('.1%')(v),
    pp: (v) => `${v > 0 ? '+' : '−'}${Math.abs(Math.round(v * 100))} pp`,
    sgn: (v) => `${v > 0 ? '+' : '−'}${d3.format('.0%')(Math.abs(v))}`,
    czk: (v) => `${fInt(Math.round(v))} CZK`,
    czkM: (v) => `${(v / 1e6).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}M CZK`,
    czkK: (v) => `${fInt(Math.round(v / 1000))}k CZK`,
    date: d3.utcFormat('%-d %b'),
    dateY: d3.utcFormat('%-d %b %Y')
  };
  const pd = (s) => new Date(String(s).slice(0, 10) + 'T00:00:00Z');
  const shortPeriod = (p) => {
    const s = pd(p.start), e = pd(p.end);
    if (+s === +e) return f.date(s);
    if (s.getUTCMonth() === e.getUTCMonth()) return `${s.getUTCDate()}-${f.date(e)}`;
    return `${f.date(s)}-${f.date(e)}`;
  };
  const $ = (id) => document.getElementById(id);
  const txt = (id, s) => { const el = $(id); if (el) el.textContent = s; };

  // build rich text safely from parts: strings, or [text, className]
  const rich = (el, parts) => {
    if (typeof el === 'string') el = $(el);
    if (!el) return;
    el.replaceChildren(...parts.map((p) => {
      if (Array.isArray(p)) { const b = document.createElement(p[1] === 'em' ? 'em' : 'b'); if (p[1] && p[1] !== 'em' && p[1] !== 'b') b.className = p[1]; b.textContent = p[0]; return b; }
      return document.createTextNode(p);
    }));
  };

  // ---------- tooltip ----------
  const tip = $('tip');
  const showTip = (ev, head, rows) => {
    tip.replaceChildren();
    const h = document.createElement('div'); h.className = 't-h'; h.textContent = head; tip.append(h);
    for (const r of rows) {
      const row = document.createElement('div'); row.className = 't-r';
      const l = document.createElement('span');
      if (r.color) { const i = document.createElement('i'); i.style.background = r.color; l.append(i); }
      l.append(document.createTextNode(r.label));
      const v = document.createElement('b'); v.textContent = r.value;
      row.append(l, v); tip.append(row);
    }
    tip.classList.add('on');
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = ev.clientX + 16, y = ev.clientY + 14;
    if (x + tw > window.innerWidth - 8) x = ev.clientX - tw - 16;
    if (y + th > window.innerHeight - 8) y = ev.clientY - th - 14;
    tip.style.left = Math.max(8, x) + 'px'; tip.style.top = Math.max(8, y) + 'px';
  };
  const hideTip = () => tip.classList.remove('on');

  // ---------- chart registry (redraw on resize) ----------
  const charts = [];
  let firstPass = true;
  const chart = (id, fn) => { const el = $(id); if (!el) return; charts.push([el, fn]); fn(el, !RM); };
  let rz;
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { hideTip(); charts.forEach(([el, fn]) => fn(el, false)); }, 160); });

  const svgIn = (el, h) => {
    el.replaceChildren();
    const w = Math.max(260, el.clientWidth);
    const svg = d3.select(el).append('svg').attr('width', '100%').attr('viewBox', `0 0 ${w} ${h}`).attr('height', h).style('display', 'block').style('overflow', 'visible');
    return { svg, w, h };
  };
  const measure = (svg, texts, cls) => {
    const g = svg.append('g');
    const ws = texts.map((t) => g.append('text').attr('class', cls).text(t).node().getComputedTextLength());
    g.remove();
    return ws;
  };
  const nudge = (items, minGap, lo, hi) => { // items: {y}, sorted spread
    items.sort((a, b) => a.y - b.y);
    for (let i = 1; i < items.length; i++) if (items[i].y - items[i - 1].y < minGap) items[i].y = items[i - 1].y + minGap;
    const over = items.length ? items[items.length - 1].y - hi : 0;
    if (over > 0) { items[items.length - 1].y -= over; for (let i = items.length - 2; i >= 0; i--) if (items[i + 1].y - items[i].y < minGap) items[i].y = items[i + 1].y - minGap; }
    if (items.length && items[0].y < lo) { const d = lo - items[0].y; items.forEach((it) => (it.y += d)); }
    return items;
  };
  const drawIn = (sel, animate, delay = 0) => {
    if (!animate) return;
    sel.each(function () {
      const len = this.getTotalLength();
      d3.select(this).attr('stroke-dasharray', `${len} ${len}`).attr('stroke-dashoffset', len)
        .transition().delay(delay).duration(1500).ease(d3.easeCubicOut).attr('stroke-dashoffset', 0)
        .on('end', function () { d3.select(this).attr('stroke-dasharray', null); });
    });
  };
  const countUp = (el, value, fmt, dur = 1100) => {
    if (!el) return;
    if (RM) { el.textContent = fmt(value); return; }
    const t0 = performance.now();
    const step = (t) => { const k = Math.min(1, (t - t0) / dur); el.textContent = fmt(value * d3.easeCubicOut(k)); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  };

  // =====================================================================
  // analytics
  // =====================================================================
  function analyse(D) {
    const X = D.x10;
    const launch = pd(X.launch);
    const V = new Map(X.variants.map((v) => [v.partNo, v]));
    const cells = X.cells.map((c) => ({ ...c, group: V.get(c.v).group, color: V.get(c.v).color, variant: V.get(c.v) }));
    const dayIdx = (d, L) => Math.round((d - L) / DAY) + 1;
    const total = d3.sum(cells, (c) => c.qty);
    const groupsOrder = ['X10 Pro Max', 'X10 512GB', 'X10 256GB'].filter((g) => cells.some((c) => c.group === g))
      .concat([...new Set(cells.map((c) => c.group))].filter((g) => !['X10 Pro Max', 'X10 512GB', 'X10 256GB'].includes(g)));

    const P = X.periods.map((p) => {
      const pc = cells.filter((c) => c.p === p.i);
      const units = d3.sum(pc, (c) => c.qty);
      return {
        ...p, s: pd(p.start), e: pd(p.end), dStart: dayIdx(pd(p.start), launch), dEnd: dayIdx(pd(p.end), launch), units, perDay: units / p.days,
        short: shortPeriod(p),
        byPartner: d3.rollup(pc, (v) => d3.sum(v, (c) => c.qty), (c) => c.partner),
        byGroup: d3.rollup(pc, (v) => d3.sum(v, (c) => c.qty), (c) => c.group)
      };
    });
    const daysElapsed = d3.max(P, (p) => p.dEnd);
    const lastDate = d3.max(P, (p) => p.e);

    const cum = (periods, fn) => { let c = 0; return [{ day: 0, v: 0 }].concat(periods.map((p) => ({ day: p.dEnd, v: (c += fn(p)), p }))); };
    const sSeries = cum(P, (p) => p.units);
    const sPM = cum(P, (p) => p.byGroup.get('X10 Pro Max') || 0);

    let x9 = null;
    if (D.x9u && D.x9u.cells.length) {
      const L9 = pd(D.x9u.launch);
      const P9 = D.x9u.periods.map((p) => {
        const pc = D.x9u.cells.filter((c) => c.p === p.i);
        return { ...p, s: pd(p.start), e: pd(p.end), dEnd: dayIdx(pd(p.end), L9), units: d3.sum(pc, (c) => c.qty),
          byPartner: d3.rollup(pc, (v) => d3.sum(v, (c) => c.qty), (c) => c.partner), short: shortPeriod(p) };
      });
      const s = cum(P9, (p) => p.units);
      const tot = d3.sum(P9, (p) => p.units);
      const byPartner = d3.rollup(D.x9u.cells, (v) => d3.sum(v, (c) => c.qty), (c) => c.partner);
      const dayOne = P9[0] && P9[0].dEnd === 1 ? P9[0].units : null;
      x9 = { launch: L9, P: P9, s, total: tot, byPartner, dayOne };
    }
    const at = (series, day) => { const pt = series.find((p) => p.day === day); return pt ? pt.v : null; };
    const stepAt = (series, day) => { let v = 0; for (const p of series) if (p.day <= day) v = p.v; return v; };
    let cmp = null;
    if (x9) {
      const d10 = new Set(sPM.map((p) => p.day));
      const common = x9.s.filter((p) => p.day > 0 && d10.has(p.day)).map((p) => p.day);
      if (common.length) {
        const day = d3.max(common);
        cmp = { day, pm: at(sPM, day), series: at(sSeries, day), x9: at(x9.s, day) };
        cmp.pmVs = cmp.pm / cmp.x9 - 1; cmp.seriesVs = cmp.series / cmp.x9 - 1;
        cmp.date10 = new Date(+launch + (day - 1) * DAY); cmp.date9 = new Date(+x9.launch + (day - 1) * DAY);
      }
    }

    // daily pace (periods spread evenly)
    const daily = [];
    for (const p of P) for (let d = p.dStart; d <= p.dEnd; d++) {
      daily.push({ day: d, date: new Date(+launch + (d - 1) * DAY), units: p.units / p.days, p });
    }
    const w1 = daily.filter((d) => d.day <= 7), after = daily.filter((d) => d.day > 7);
    const pace = {
      w1: w1.length ? d3.sum(w1, (d) => d.units) / w1.length : null, w1Units: d3.sum(w1, (d) => d.units), w1Days: w1.length,
      after: after.length ? d3.sum(after, (d) => d.units) / after.length : null, afterUnits: d3.sum(after, (d) => d.units), afterDays: after.length
    };
    pace.current = pace.after ?? pace.w1;
    pace.change = pace.after != null && pace.w1 ? pace.after / pace.w1 - 1 : null;
    const day30 = daysElapsed < 30 ? { units: total + pace.current * (30 - daysElapsed), date: new Date(+launch + 29 * DAY) } : null;
    const single = P.filter((p) => p.days === 1);
    const best = single.length ? single.reduce((a, b) => (b.units > a.units ? b : a)) : P.reduce((a, b) => (b.perDay > a.perDay ? b : a));
    const dayOne = P[0].dEnd === 1 ? P[0].units : null;

    // partners
    const pTot = d3.rollup(cells, (v) => d3.sum(v, (c) => c.qty), (c) => c.partner);
    const partners = D.partners.map((p) => ({ ...p, units: pTot.get(p.key) || 0, share: (pTot.get(p.key) || 0) / total,
      x9units: x9 ? x9.byPartner.get(p.key) || 0 : null, x9share: x9 ? (x9.byPartner.get(p.key) || 0) / x9.total : null }))
      .filter((p) => p.units > 0 || (p.x9units || 0) > 0)
      .sort((a, b) => b.units - a.units);
    const top = partners[0];
    const shifts = x9 ? partners.filter((p) => p.x9units > 0).map((p) => ({ ...p, d: p.share - p.x9share })).sort((a, b) => a.d - b.d) : [];

    // groups / mix
    const isW1 = (c) => P[c.p].dEnd <= 7;
    const groups = groupsOrder.map((g) => {
      const gc = cells.filter((c) => c.group === g);
      const units = d3.sum(gc, (c) => c.qty);
      const rrp = (X.variants.find((v) => v.group === g) || {}).rrp || 0;
      const colors = d3.rollups(gc, (v) => d3.sum(v, (c) => c.qty), (c) => c.color).map(([color, u]) => ({ color, units: u, share: u / units })).sort((a, b) => b.units - a.units);
      const w1u = d3.sum(gc.filter(isW1), (c) => c.qty), afu = d3.sum(gc.filter((c) => !isW1(c)), (c) => c.qty);
      return { g, units, share: units / total, rrp, value: units * rrp, colors, w1u, afu };
    });
    const w1Tot = d3.sum(cells.filter(isW1), (c) => c.qty), afTot = total - w1Tot;
    groups.forEach((g) => { g.w1share = w1Tot ? g.w1u / w1Tot : null; g.afshare = afTot ? g.afu / afTot : null; });
    const value = d3.sum(groups, (g) => g.value);

    // variant x partner matrix
    const variants = X.variants.map((v) => ({ ...v, units: d3.sum(cells.filter((c) => c.v === v.partNo), (c) => c.qty),
      byPartner: d3.rollup(cells.filter((c) => c.v === v.partNo), (vv) => d3.sum(vv, (c) => c.qty), (c) => c.partner) }))
      .sort((a, b) => groupsOrder.indexOf(a.group) - groupsOrder.indexOf(b.group) || b.units - a.units);

    // e-store
    const E = D.eshop;
    const x10Items = E.items.filter((i) => /^Find X10/.test(i.model) && !i.gift);
    const x10Group = (name) => { const m = name.match(/(Find X10(?: Pro Max)?).*?(\d+)GB \+ (\d+)GB/); return m ? (/Pro Max/.test(m[1]) ? 'X10 Pro Max' : `X10 ${m[3]}GB`) : null; };
    const eGroups = d3.rollup(x10Items, (v) => d3.sum(v, (i) => i.qty), (i) => x10Group(i.name));
    const eX10 = d3.sum(x10Items, (i) => i.qty);
    const x10Orders = new Set(x10Items.map((i) => i.order));
    const rezOrders = new Set(E.orders.filter((o) => o.channel === 'Rezervace').map((o) => o.order));
    const eX10Rez = [...x10Orders].filter((o) => rezOrders.has(o)).length;

    return { D, launch, lastDate, daysElapsed, P, total, cells, sSeries, sPM, x9, cmp, daily, pace, day30, best, dayOne,
      partners, top, shifts, groups, value, variants, groupsOrder, E, eX10, eGroups, x10Orders, eX10Rez, stepAt };
  }

  // =====================================================================
  // render: overview
  // =====================================================================
  function renderOverview(M) {
    const { total, daysElapsed, launch, lastDate, groups, value, pace, cmp, top, D } = M;
    const pm = groups.find((g) => g.g === 'X10 Pro Max');
    txt('freshness', `Data to ${f.dateY(pd(D.meta.data_to))}`);
    txt('big-days', `Day ${daysElapsed}`);
    countUp($('big-units'), total, f.int);
    txt('big-sub', `${f.date(launch)} - ${f.dateY(lastDate)} · all channels incl. OPPO e-store`);
    rich('lede', [
      'In the first ', [`${daysElapsed} days`], ' of open sales, partners and the OPPO e-store sold ', [`${f.int(total)} Find X10 Series phones`],
      ', worth about ', [f.czkM(value)], ' at RRP. ',
      ...(pm ? ['The Pro Max is ', [f.pct(pm.share)], ' of units. '] : []),
      ...(cmp ? ['On day ', [String(cmp.day)], ' the Pro Max stood at ', [`${f.int(cmp.pm)} units`], ' against ', [f.int(cmp.x9)], ' for the X9 Ultra at the same point.'] : [])
    ]);

    if (pm) {
      countUp($('k-pm'), pm.units, f.int);
      txt('k-pm-n', `${f.pct(pm.share)} of units` + (pm.w1share != null && pm.afshare != null ? ` · ${f.pct(pm.w1share)} launch week → ${f.pct(pm.afshare)} since` : ''));
      requestAnimationFrame(() => ($('k-pm-b').style.width = `${pm.share * 100}%`));
    }
    txt('k-val', f.czkM(value));
    txt('k-val-n', `${f.int(total)} units × RRP incl. VAT`);
    if (cmp) {
      txt('k-vs-l', `Pro Max vs X9 Ultra, day ${cmp.day}`);
      const el = $('k-vs'); el.textContent = f.sgn(cmp.pmVs); el.className = 'k-val ' + (cmp.pmVs < 0 ? 'down' : 'up');
      txt('k-vs-n', `${f.int(cmp.pm)} vs ${f.int(cmp.x9)} units · whole series ${f.sgn(cmp.seriesVs)}`);
    } else { txt('k-vs', 'n/a'); txt('k-vs-n', 'No X9 Ultra data in the workbook'); }
    txt('k-pace', `${f.one(pace.current)}/day`);
    txt('k-pace-n', pace.change != null ? `since launch week · ${f.sgn(pace.change)} vs ${f.one(pace.w1)}/day` : `launch week average`);
    if (pace.change != null) $('k-pace').classList.add(pace.change < 0 ? 'down' : 'up');
    txt('k-top', top.name);
    txt('k-top-n', `${f.pct(top.share)} of units · ${f.int(top.units)} units`);
    requestAnimationFrame(() => ($('k-top-b').style.width = `${top.share * 100}%`));

    chart('spark', (el, animate) => {
      const { svg, w, h } = svgIn(el, 84);
      const d = M.daily;
      const x = d3.scaleLinear([d[0].day - 0.5, d[d.length - 1].day + 0.5], [0, w]);
      const y = d3.scaleLinear([0, d3.max(d, (v) => v.units) * 1.1], [h - 14, 4]);
      const id = 'spk' + Math.random().toString(36).slice(2, 7);
      const gr = svg.append('defs').append('linearGradient').attr('id', id).attr('x1', 0).attr('x2', 0).attr('y1', 0).attr('y2', 1);
      gr.append('stop').attr('offset', 0).attr('stop-color', C.accent).attr('stop-opacity', 0.35);
      gr.append('stop').attr('offset', 1).attr('stop-color', C.accent).attr('stop-opacity', 0);
      const bw = Math.max(2, (w / d.length) * 0.62);
      svg.append('g').selectAll('rect').data(d).join('rect')
        .attr('x', (v) => x(v.day) - bw / 2).attr('width', bw).attr('rx', Math.min(3, bw / 2))
        .attr('y', animate ? h - 14 : (v) => y(v.units)).attr('height', animate ? 0 : (v) => h - 14 - y(v.units))
        .attr('fill', (v) => (v.day <= 7 ? C.accent : 'rgba(52,232,158,.45)'))
        .call((s) => animate && s.transition().delay((v, i) => 300 + i * 40).duration(700).ease(d3.easeCubicOut).attr('y', (v) => y(v.units)).attr('height', (v) => h - 14 - y(v.units)));
      svg.append('text').attr('class', 'lbl-muted').attr('x', 0).attr('y', h - 1).text(f.date(d[0].date));
      svg.append('text').attr('class', 'lbl-muted').attr('x', w).attr('y', h - 1).attr('text-anchor', 'end').text(f.date(d[d.length - 1].date));
      svg.append('text').attr('class', 'lbl-muted').attr('x', w / 2).attr('y', h - 1).attr('text-anchor', 'middle').text('units per day');
      svg.append('rect').attr('width', w).attr('height', h).attr('fill', 'transparent')
        .on('pointermove', (ev) => { const [px] = d3.pointer(ev); const v = d[Math.max(0, Math.min(d.length - 1, Math.round(x.invert(px)) - d[0].day))];
          showTip(ev, `Day ${v.day} · ${f.date(v.date)}`, [{ label: v.p.days > 1 ? `avg over ${v.p.short}` : 'Units', value: f.one(v.units) }]); })
        .on('pointerleave', hideTip);
    });
  }

  // =====================================================================
  // race
  // =====================================================================
  function renderRace(M) {
    const { sSeries, sPM, x9, cmp, total, dayOne, day30, pace, launch } = M;
    if (cmp) {
      rich('race-h', ['The Pro Max is ', [`${f.pct(Math.abs(cmp.pmVs))} ${cmp.pmVs < 0 ? 'behind' : 'ahead of'}`], ' the X9 Ultra on day ', [String(cmp.day)],
        '. The whole X10 Series is ', [`${f.pct(Math.abs(cmp.seriesVs))} ${cmp.seriesVs < 0 ? 'behind' : 'ahead'}`], '.']);
    } else rich('race-h', ['Cumulative sales since open sales']);

    const ins = $('race-ins'); ins.replaceChildren();
    const card = (num, parts, cls = '') => {
      const d = document.createElement('div'); d.className = `insight reveal ${cls}`;
      const n = document.createElement('div'); n.className = 'i-num'; n.textContent = num;
      const t = document.createElement('div'); t.className = 'i-txt'; rich(t, parts);
      d.append(n, t); return d;
    };
    if (cmp) ins.append(card(`${f.int(cmp.series)} vs ${f.int(cmp.x9)}`, ['The ', ['whole X10 Series'], ` on day ${cmp.day} (${f.date(cmp.date10)}) against the `, ['X9 Ultra alone'], ` on its day ${cmp.day} (${f.date(cmp.date9)}).`], cmp.seriesVs < 0 ? 'alert' : 'accent'));
    if (dayOne != null) ins.append(card(f.pct(dayOne / total), ['of all units sold on ', ['day 1'], ` (${f.int(dayOne)} units on ${f.date(launch)})` + (x9 && x9.dayOne ? `. The X9 Ultra did ${f.int(x9.dayOne)} on its day 1.` : '.')]));
    if (day30) ins.append(card(`≈ ${f.int(day30.units)}`, ['units by ', ['day 30'], ` (${f.date(day30.date)}) if the pace since launch week holds at `, [`${f.one(pace.current)}/day`], '. A straight-line outlook, not a forecast.'], 'accent'));
    if (x9) ins.append(card(f.int(x9.total), ['units for the X9 Ultra by its day ', [String(x9.s[x9.s.length - 1].day)], '. ' + (sSeries[sSeries.length - 1].day < x9.s[x9.s.length - 1].day ? 'Its later days are not reached yet.' : '')]));

    chart('c-race', (el, animate) => {
      const H = el.clientWidth < 560 ? 300 : 380;
      el.style.height = H + 'px';
      const { svg, w, h } = svgIn(el, H);
      const lines = [
        { key: 'X10 Series', s: sSeries, color: C.series, width: 2.4 },
        { key: 'X10 Pro Max', s: sPM, color: C.accent, width: 2.8, glow: true },
        ...(x9 ? [{ key: 'X9 Ultra', s: x9.s, color: C.x9, width: 2, dash: '5 5' }] : [])
      ];
      const maxDay = d3.max(lines, (l) => l.s[l.s.length - 1].day);
      const maxV = d3.max(lines, (l) => d3.max(l.s, (p) => p.v));
      const y = d3.scaleLinear([0, maxV], [0, 1]).nice();
      const ticks = y.ticks(5);
      const lw = d3.max(measure(svg, ticks.map(fInt), 'tick-lbl'));
      const endLbl = lines.map((l) => `${l.key}  ${f.int(l.s[l.s.length - 1].v)}`);
      const ew = d3.max(measure(svg, endLbl, 'lbl-strong'));
      const m = { t: 16, r: Math.min(ew + 18, w * 0.38), b: 34, l: lw + 12 };
      y.range([h - m.b, m.t]);
      const x = d3.scaleLinear([0, maxDay], [m.l, w - m.r]);

      const id = 'race' + Math.random().toString(36).slice(2, 7);
      const defs = svg.append('defs');
      const gr = defs.append('linearGradient').attr('id', id + 'g').attr('x1', 0).attr('x2', 0).attr('y1', 0).attr('y2', 1);
      [[0, .28], [.5, .07], [1, 0]].forEach(([o, a]) => gr.append('stop').attr('offset', o).attr('stop-color', C.accent).attr('stop-opacity', a));
      const fl = defs.append('filter').attr('id', id + 'f').attr('x', '-20%').attr('y', '-20%').attr('width', '140%').attr('height', '140%');
      fl.append('feGaussianBlur').attr('stdDeviation', 5).attr('result', 'b');
      const mg = fl.append('feMerge'); mg.append('feMergeNode').attr('in', 'b'); mg.append('feMergeNode').attr('in', 'SourceGraphic');

      svg.append('g').selectAll('line').data(ticks).join('line').attr('class', 'grid-ln').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y).attr('y2', y);
      svg.append('g').selectAll('text').data(ticks).join('text').attr('class', 'tick-lbl').attr('x', m.l - 10).attr('y', y).attr('dy', '0.32em').attr('text-anchor', 'end').text(fInt);
      const xt = x.ticks(Math.min(maxDay, Math.max(4, Math.floor((w - m.l - m.r) / 60)))).filter(Number.isInteger);
      svg.append('g').selectAll('text').data(xt).join('text').attr('class', 'tick-lbl').attr('x', x).attr('y', h - m.b + 18).attr('text-anchor', 'middle').text((d) => d);
      svg.append('text').attr('class', 'lbl-muted').attr('x', w - m.r).attr('y', h - 2).attr('text-anchor', 'end').text('days since sales opened');
      svg.append('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', h - m.b).attr('y2', h - m.b).attr('stroke', 'rgba(255,255,255,.18)');

      const line = d3.line().x((p) => x(p.day)).y((p) => y(p.v));
      svg.append('path').datum(sPM).attr('fill', `url(#${id}g)`).attr('d', d3.area().x((p) => x(p.day)).y0(h - m.b).y1((p) => y(p.v)))
        .attr('opacity', animate ? 0 : 1).call((s) => animate && s.transition().delay(700).duration(900).attr('opacity', 1));

      // gap marker
      if (cmp) {
        const gx = x(cmp.day);
        const g = svg.append('g').attr('opacity', animate ? 0 : 1);
        g.append('line').attr('x1', gx).attr('x2', gx).attr('y1', y(cmp.x9)).attr('y2', y(cmp.pm)).attr('stroke', C.bad).attr('stroke-width', 1.5).attr('stroke-dasharray', '2 3');
        const lab = f.sgn(cmp.pmVs);
        const tw = measure(svg, [lab], 'lbl-strong')[0];
        const ly = (y(cmp.x9) + y(cmp.pm)) / 2;
        const left = gx - tw - 26 > m.l;
        const bx = left ? gx - tw - 22 : gx + 8;
        g.append('rect').attr('x', bx).attr('y', ly - 12).attr('width', tw + 14).attr('height', 24).attr('rx', 12).attr('fill', 'rgba(255,107,107,.14)').attr('stroke', 'rgba(255,107,107,.4)');
        g.append('text').attr('class', 'lbl-strong').attr('x', bx + 7).attr('y', ly).attr('dy', '0.35em').style('fill', C.bad).text(lab);
        if (animate) g.transition().delay(1500).duration(500).attr('opacity', 1);
      }

      for (const l of lines) {
        const p = svg.append('path').datum(l.s).attr('fill', 'none').attr('stroke', l.color).attr('stroke-width', l.width)
          .attr('stroke-linecap', 'round').attr('stroke-linejoin', 'round').attr('d', line);
        if (l.dash) p.attr('stroke-dasharray', l.dash); else drawIn(p, animate, l.key === 'X10 Pro Max' ? 150 : 0);
        if (l.glow) p.attr('filter', `url(#${id}f)`);
        if (l.dash && animate) p.attr('opacity', 0).transition().duration(900).attr('opacity', 1);
        svg.append('g').selectAll('circle').data(l.s.slice(1)).join('circle').attr('cx', (q) => x(q.day)).attr('cy', (q) => y(q.v)).attr('r', 3.2)
          .attr('fill', C.bg).attr('stroke', l.color).attr('stroke-width', 1.6)
          .attr('opacity', animate ? 0 : 1).call((s) => animate && s.transition().delay((q, i) => 500 + i * 90).duration(300).attr('opacity', 1));
      }
      // end labels
      const ends = nudge(lines.map((l, i) => ({ l, i, y: y(l.s[l.s.length - 1].v), x: x(l.s[l.s.length - 1].day) })), 18, m.t + 6, h - m.b - 4);
      for (const e of ends) {
        const t = svg.append('text').attr('x', Math.min(e.x + 10, w - m.r + 10)).attr('y', e.y).attr('dy', '0.35em');
        t.append('tspan').attr('class', 'lbl').style('fill', e.l.color).text(e.l.key + '  ');
        t.append('tspan').attr('class', 'lbl-strong').text(f.int(e.l.s[e.l.s.length - 1].v));
      }

      // hover
      const cross = svg.append('line').attr('y1', m.t).attr('y2', h - m.b).attr('stroke', 'rgba(255,255,255,.25)').attr('stroke-dasharray', '3 3').style('display', 'none');
      svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', w - m.l - m.r).attr('height', h - m.t - m.b).attr('fill', 'transparent')
        .on('pointermove', (ev) => {
          const [px] = d3.pointer(ev);
          const day = Math.max(1, Math.min(maxDay, Math.round(x.invert(px))));
          cross.attr('x1', x(day)).attr('x2', x(day)).style('display', null);
          const d10 = new Date(+launch + (day - 1) * DAY);
          const rows = lines.map((l) => {
            const last = l.s[l.s.length - 1].day;
            const v = day > last ? null : M.stepAt(l.s, day);
            const exact = l.s.some((q) => q.day === day);
            return { color: l.color, label: l.key, value: v == null ? 'not reached' : `${f.int(v)}${exact ? '' : ' *'}` };
          });
          showTip(ev, `Day ${day} · X10 ${f.date(d10)}` + (x9 ? ` · X9U ${f.date(new Date(+x9.launch + (day - 1) * DAY))}` : ''), rows.concat(rows.some((r) => r.value.endsWith('*')) ? [{ label: '* last reported period', value: '' }] : []));
        })
        .on('pointerleave', () => { cross.style('display', 'none'); hideTip(); });
    });
  }

  // =====================================================================
  // momentum
  // =====================================================================
  function renderMomentum(M) {
    const { pace, P, daily, partners, best, launch } = M;
    if (pace.change != null) rich('mom-h', ['Daily sales ', [pace.change < 0 ? 'cooled' : 'grew'], ' from ', [`${f.one(pace.w1)} a day`], ' in launch week to ', [`${f.one(pace.after)}`], ` since (${f.sgn(pace.change)})`]);
    else rich('mom-h', ['Launch week so far: ', [`${f.one(pace.w1)} units a day`]]);

    const leg = $('leg-partners'); leg.replaceChildren();
    const order = partners.filter((p) => p.units > 0);
    for (const p of order) { const s = document.createElement('span'); const i = document.createElement('i'); i.style.background = pcol(p.key); s.append(i, document.createTextNode(p.key === 'E-Store' ? 'E-store' : p.name)); leg.append(s); }

    const ins = $('mom-ins'); ins.replaceChildren();
    const card = (num, parts, cls = '') => { const d = document.createElement('div'); d.className = `insight reveal ${cls}`; const n = document.createElement('div'); n.className = 'i-num'; n.textContent = num; const t = document.createElement('div'); t.className = 'i-txt'; rich(t, parts); d.append(n, t); return d; };
    ins.append(card(`${f.one(pace.w1)}/day`, ['Launch week, days 1-' + pace.w1Days + ': ', [`${f.int(pace.w1Units)} units`], '.'], 'accent'));
    if (pace.after != null) ins.append(card(`${f.one(pace.after)}/day`, [`Since launch week, days 8-${M.daysElapsed}: `, [`${f.int(pace.afterUnits)} units`], `, ${f.sgn(pace.change)} against launch week.`], pace.change < -0.3 ? 'alert' : ''));
    ins.append(card(f.int(best.units), ['Best single day: ', [f.date(best.s)], best.byPartner.get('Alza') ? `, Alza ${f.int(best.byPartner.get('Alza'))} of them.` : '.']));
    const last = P[P.length - 1];
    ins.append(card(`${f.one(last.perDay)}/day`, ['Latest period ', [last.short], ` (${last.days} ${last.days > 1 ? 'days' : 'day'}, ${f.int(last.units)} units).`]));

    chart('c-pace', (el, animate) => {
      const H = el.clientWidth < 560 ? 280 : 340; el.style.height = H + 'px';
      const { svg, w, h } = svgIn(el, H);
      const keys = order.map((p) => p.key);
      const rows = P.map((p) => { const r = { p }; keys.forEach((k) => (r[k] = (p.byPartner.get(k) || 0) / p.days)); return r; });
      const stack = d3.stack().keys(keys).offset(d3.stackOffsetNone)(rows);
      const maxY = d3.max(rows, (r) => d3.sum(keys, (k) => Math.max(0, r[k])));
      const y = d3.scaleLinear([0, Math.max(maxY, pace.w1 || 0)], [0, 1]).nice();
      const ticks = y.ticks(5);
      const lw = d3.max(measure(svg, ticks.map((t) => f.int(t)), 'tick-lbl'));
      const m = { t: 22, r: 8, b: 30, l: lw + 12 };
      y.range([h - m.b, m.t]);
      const x = d3.scaleUtc([P[0].s, new Date(+P[P.length - 1].e + DAY)], [m.l, w - m.r]);
      svg.append('g').selectAll('line').data(ticks).join('line').attr('class', 'grid-ln').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y).attr('y2', y);
      svg.append('g').selectAll('text').data(ticks).join('text').attr('class', 'tick-lbl').attr('x', m.l - 10).attr('y', y).attr('dy', '0.32em').attr('text-anchor', 'end').text((t) => f.int(t));
      const nDays = Math.round((x.domain()[1] - x.domain()[0]) / DAY);
      const every = Math.max(1, Math.ceil(nDays / Math.max(3, Math.floor((w - m.l - m.r) / 56))));
      const dticks = d3.range(nDays).filter((i) => i % every === 0).map((i) => new Date(+P[0].s + i * DAY));
      svg.append('g').selectAll('text').data(dticks).join('text').attr('class', 'tick-lbl').attr('x', (d) => x(new Date(+d + DAY / 2))).attr('y', h - m.b + 18).attr('text-anchor', 'middle').text(f.date);
      const gap = Math.min(4, (x(new Date(+P[0].s + DAY)) - x(P[0].s)) * 0.12);
      const layer = svg.append('g');
      stack.forEach((s) => {
        layer.append('g').selectAll('rect').data(s).join('rect')
          .attr('x', (d) => x(d.data.p.s) + gap).attr('width', (d) => Math.max(1, x(new Date(+d.data.p.e + DAY)) - x(d.data.p.s) - gap * 2))
          .attr('y', (d) => (animate ? h - m.b : y(Math.max(d[0], d[1])))).attr('height', (d) => (animate ? 0 : Math.abs(y(d[0]) - y(d[1]))))
          .attr('fill', pcol(s.key)).attr('rx', 2)
          .call((sel) => animate && sel.transition().delay((d, i) => 200 + i * 70).duration(800).ease(d3.easeCubicOut).attr('y', (d) => y(Math.max(d[0], d[1]))).attr('height', (d) => Math.abs(y(d[0]) - y(d[1]))));
      });
      // averages
      const refs = [];
      if (pace.w1 != null) refs.push({ a: P[0].s, b: new Date(+launch + Math.min(7, M.daysElapsed) * DAY), v: pace.w1, label: `launch week ${f.one(pace.w1)}/day` });
      if (pace.after != null) refs.push({ a: new Date(+launch + 7 * DAY), b: new Date(+P[P.length - 1].e + DAY), v: pace.after, label: `since ${f.one(pace.after)}/day` });
      for (const r of refs) {
        const g = svg.append('g').attr('opacity', animate ? 0 : 1);
        g.append('line').attr('x1', x(r.a)).attr('x2', x(r.b)).attr('y1', y(r.v)).attr('y2', y(r.v)).attr('stroke', '#fff').attr('stroke-width', 1.4).attr('stroke-dasharray', '5 4');
        const tw = measure(svg, [r.label], 'lbl-strong')[0];
        const tx = Math.min(Math.max(x(r.a) + 4, m.l), w - m.r - tw - 4);
        g.append('text').attr('class', 'lbl-strong').attr('x', tx).attr('y', y(r.v) - 7).text(r.label).style('paint-order', 'stroke').style('stroke', C.bg).style('stroke-width', 4);
        if (animate) g.transition().delay(1200).duration(500).attr('opacity', 1);
      }
      svg.append('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', h - m.b).attr('y2', h - m.b).attr('stroke', 'rgba(255,255,255,.18)');
      svg.append('g').selectAll('rect').data(P).join('rect').attr('x', (p) => x(p.s)).attr('width', (p) => x(new Date(+p.e + DAY)) - x(p.s)).attr('y', m.t).attr('height', h - m.t - m.b).attr('fill', 'transparent')
        .on('pointermove', (ev, p) => {
          const rowsT = keys.filter((k) => p.byPartner.get(k)).map((k) => ({ color: pcol(k), label: (M.D.partners.find((q) => q.key === k) || {}).name || k, value: `${f.int(p.byPartner.get(k))}` }));
          showTip(ev, `${p.label}${p.days > 1 ? ` · ${p.days} days` : ''}`, [{ label: 'Units in period', value: f.int(p.units) }, { label: 'Per day', value: f.one(p.perDay) }, ...rowsT]);
        })
        .on('pointerleave', hideTip);
    });

    // heatmap partner x period
    const t = $('t-heat'); t.replaceChildren();
    const thead = t.createTHead().insertRow();
    const th = (s, cls) => { const c = document.createElement('th'); c.textContent = s; if (cls) c.className = cls; thead.append(c); };
    th('Channel'); P.forEach((p) => th(p.short, 'c')); th('Total', 'r'); th('Share', 'r');
    const maxPD = d3.max(order, (pp) => d3.max(P, (p) => (p.byPartner.get(pp.key) || 0) / p.days)) || 1;
    const tb = t.createTBody();
    for (const pp of order) {
      const r = tb.insertRow();
      const c0 = r.insertCell(); const sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = pcol(pp.key); c0.append(sw, document.createTextNode(pp.name)); c0.style.whiteSpace = 'nowrap';
      for (const p of P) {
        const u = p.byPartner.get(pp.key) || 0; const c = r.insertCell(); c.className = 'h tnum';
        c.textContent = u ? f.int(u) : '·';
        const k = Math.max(0, u / p.days / maxPD);
        c.style.background = u > 0 ? d3.color(pcol(pp.key)).copy({ opacity: 0.1 + 0.75 * Math.sqrt(k) }).formatRgb() : u < 0 ? 'rgba(255,107,107,.18)' : 'transparent';
        if (k > 0.55) c.style.color = '#06110c';
        c.title = `${pp.name} · ${p.label}: ${u} units (${f.one(u / p.days)}/day)`;
      }
      const ct = r.insertCell(); ct.className = 'r'; ct.textContent = f.int(pp.units); ct.style.fontWeight = 600;
      const cs = r.insertCell(); cs.className = 'r'; cs.textContent = f.pct(pp.share);
    }
    const rt = tb.insertRow(); rt.className = 'tot';
    rt.insertCell().textContent = 'All channels';
    P.forEach((p) => { const c = rt.insertCell(); c.className = 'c'; c.textContent = f.int(p.units); });
    const c1 = rt.insertCell(); c1.className = 'r'; c1.textContent = f.int(M.total);
    const c2 = rt.insertCell(); c2.className = 'r'; c2.textContent = '100%';
  }

  // =====================================================================
  // channels
  // =====================================================================
  function renderChannels(M) {
    const { partners, top, shifts, x9, total } = M;
    const drop = shifts[0];
    rich('ch-h', [[top.name], ' carries ', [f.pct(top.share)], ' of the launch' + (drop && drop.d < -0.05 ? '. ' : '.'),
      ...(drop && drop.d < -0.05 ? [[drop.name], ' fell from ', [f.pct(drop.x9share)], ' of the X9 Ultra launch to ', [f.pct(drop.share)], '.'] : [])]);

    chart('c-partners', (el, animate) => {
      const list = partners.filter((p) => p.units !== 0);
      const rowH = 46; const H = list.length * rowH + 4;
      const { svg, w } = svgIn(el, H);
      const x = d3.scaleLinear([0, d3.max(list, (p) => p.units)], [0, w]);
      list.forEach((p, i) => {
        const y0 = i * rowH;
        const g = svg.append('g');
        g.append('text').attr('class', 'lbl').attr('x', 0).attr('y', y0 + 15).text(p.name);
        const v = g.append('text').attr('x', w).attr('y', y0 + 15).attr('text-anchor', 'end');
        v.append('tspan').attr('class', 'lbl-strong').text(f.int(p.units));
        v.append('tspan').attr('class', 'lbl-muted').text(`   ${f.pct1(p.share)}`);
        g.append('rect').attr('x', 0).attr('y', y0 + 24).attr('width', w).attr('height', 10).attr('rx', 5).attr('fill', 'rgba(255,255,255,.05)');
        g.append('rect').attr('x', 0).attr('y', y0 + 24).attr('height', 10).attr('rx', 5).attr('fill', pcol(p.key))
          .attr('width', animate ? 0 : Math.max(4, x(p.units)))
          .call((s) => animate && s.transition().delay(150 + i * 90).duration(900).ease(d3.easeCubicOut).attr('width', Math.max(4, x(p.units))));
        g.append('rect').attr('x', 0).attr('y', y0).attr('width', w).attr('height', rowH).attr('fill', 'transparent')
          .on('pointermove', (ev) => showTip(ev, p.name, [{ label: 'X10 Series units', value: f.int(p.units) }, { label: 'Share', value: f.pct1(p.share) },
            ...(x9 ? [{ label: 'X9 Ultra launch units', value: f.int(p.x9units) }, { label: 'X9 Ultra share', value: f.pct1(p.x9share) }] : [])]))
          .on('pointerleave', hideTip);
      });
    });

    if (x9) chart('c-dumbbell', (el, animate) => {
      const list = partners.slice().sort((a, b) => Math.max(b.share, b.x9share) - Math.max(a.share, a.x9share));
      const rowH = 46; const H = list.length * rowH + 22;
      const { svg, w } = svgIn(el, H);
      const x = d3.scaleLinear([0, d3.max(list, (p) => Math.max(p.share, p.x9share))], [8, w - 8]).nice();
      const xt = x.ticks(4);
      svg.append('g').selectAll('text').data(xt).join('text').attr('class', 'tick-lbl').attr('x', x).attr('y', 10).attr('text-anchor', 'middle').text(f.pct);
      svg.append('g').selectAll('line').data(xt).join('line').attr('class', 'grid-ln').attr('x1', x).attr('x2', x).attr('y1', 18).attr('y2', H);
      list.forEach((p, i) => {
        const y0 = 22 + i * rowH;
        const g = svg.append('g');
        g.append('text').attr('class', 'lbl').attr('x', 0).attr('y', y0 + 14).text(p.name);
        const d = p.share - p.x9share;
        const t = g.append('text').attr('x', w).attr('y', y0 + 14).attr('text-anchor', 'end');
        t.append('tspan').attr('class', 'lbl-muted').text(p.x9units ? `${f.pct(p.x9share)} → ` : 'new · ');
        t.append('tspan').attr('class', 'lbl-strong').text(f.pct(p.share));
        t.append('tspan').attr('class', 'lbl-muted').style('fill', Math.abs(d) < 0.005 ? C.muted : d < 0 ? C.bad : C.good).text(`  ${f.pp(d)}`);
        const cy = y0 + 30;
        g.append('line').attr('x1', x(p.x9share)).attr('x2', animate ? x(p.x9share) : x(p.share)).attr('y1', cy).attr('y2', cy)
          .attr('stroke', d < 0 ? 'rgba(255,107,107,.55)' : 'rgba(52,232,158,.55)').attr('stroke-width', 3).attr('stroke-linecap', 'round')
          .call((s) => animate && s.transition().delay(200 + i * 90).duration(900).ease(d3.easeCubicOut).attr('x2', x(p.share)));
        g.append('circle').attr('cx', x(p.x9share)).attr('cy', cy).attr('r', 5.5).attr('fill', C.x9);
        g.append('circle').attr('cx', animate ? x(p.x9share) : x(p.share)).attr('cy', cy).attr('r', 6.5).attr('fill', C.accent).attr('stroke', C.bg).attr('stroke-width', 2)
          .call((s) => animate && s.transition().delay(200 + i * 90).duration(900).ease(d3.easeCubicOut).attr('cx', x(p.share)));
        g.append('rect').attr('x', 0).attr('y', y0).attr('width', w).attr('height', rowH).attr('fill', 'transparent')
          .on('pointermove', (ev) => showTip(ev, p.name, [{ color: C.x9, label: 'X9 Ultra', value: `${f.int(p.x9units)} · ${f.pct1(p.x9share)}` }, { color: C.accent, label: 'X10 Series', value: `${f.int(p.units)} · ${f.pct1(p.share)}` }]))
          .on('pointerleave', hideTip);
      });
    });
    else $('c-dumbbell').closest('.card').hidden = true;

    const box = $('ch-ins'); box.replaceChildren();
    const card = (num, parts, cls = '') => { const d = document.createElement('div'); d.className = `insight reveal ${cls}`; const n = document.createElement('div'); n.className = 'i-num'; n.textContent = num; const t = document.createElement('div'); t.className = 'i-txt'; rich(t, parts); d.append(n, t); return d; };
    box.append(card(f.pct(top.share), ['of units through ', [top.name], x9 ? `. For the X9 Ultra it was ${f.pct(top.x9share)}, so the launch leans harder on one partner.` : '.'], 'accent'));
    if (drop && drop.d < -0.05) box.append(card(`${f.int(drop.units)} vs ${f.int(drop.x9units)}`, [`units through `, [drop.name], ` for the X10 Series against the X9 Ultra launch (${f.sgn(drop.units / drop.x9units - 1)}).`], 'alert'));
    const es = partners.find((p) => p.key === 'E-Store');
    if (es) box.append(card(f.int(es.units), ['units through the ', ['OPPO e-store'], ` (${f.pct1(es.share)})` + (M.eX10Rez === M.x10Orders.size && M.x10Orders.size ? ', all of them Rezervace customers who paid a deposit in advance.' : '.')]));
    const others = partners.filter((p) => p.key !== top.key);
    if (!es) box.append(card(f.int(d3.sum(others, (p) => p.units)), ['units through all other channels together.']));
  }

  // =====================================================================
  // mix
  // =====================================================================
  function renderMix(M) {
    const { groups, total, P, variants, partners } = M;
    const pm = groups.find((g) => g.g === 'X10 Pro Max');
    if (pm && pm.w1share != null && pm.afshare != null && pm.afshare < pm.w1share - 0.08) {
      rich('mix-h', ['The Pro Max leads with ', [f.pct(pm.share)], ', but its share fell from ', [f.pct(pm.w1share)], ' in launch week to ', [f.pct(pm.afshare)], ' since, as buyers moved to the base Find X10.']);
    } else if (pm) rich('mix-h', ['The Pro Max is ', [f.pct(pm.share)], ' of all units, worth ', [f.czkM(pm.value)], ' at RRP.']);

    const mb = $('mixbar'); mb.replaceChildren();
    groups.forEach((g) => {
      const d = document.createElement('div'); d.style.background = gcol(g.g); d.style.flexGrow = RM ? g.share : 0.0001; d.style.flexBasis = '0';
      d.textContent = `${g.g.replace('X10 ', '')} ${f.pct(g.share)}`; d.title = `${g.g}: ${g.units} units`;
      mb.append(d);
      if (!RM) setTimeout(() => (d.style.flexGrow = g.share), 250);
    });
    const mc = $('mix-cards'); mc.replaceChildren();
    groups.forEach((g) => {
      const d = document.createElement('div'); d.className = 'insight';
      const n = document.createElement('div'); n.className = 'i-num'; n.textContent = f.int(g.units);
      const sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = gcol(g.g); sw.style.marginLeft = '10px';
      n.append(sw);
      const t = document.createElement('div'); t.className = 'i-txt';
      rich(t, [[g.g.replace('X10 ', 'Find X10 ')], ` · ${f.pct(g.share)} of units`]);
      t.append(document.createElement('br'));
      t.append(document.createTextNode(`${f.czkM(g.value)} at RRP (${f.czk(g.rrp)} each)`));
      if (g.w1share != null && g.afshare != null) { t.append(document.createElement('br')); t.append(document.createTextNode(`Share: ${f.pct(g.w1share)} launch week → ${f.pct(g.afshare)} since`)); }
      d.append(n, t); mc.append(d);
    });

    const lg = $('leg-groups'); lg.replaceChildren();
    groups.forEach((g) => { const s = document.createElement('span'); const i = document.createElement('i'); i.style.background = gcol(g.g); s.append(i, document.createTextNode(g.g.replace('X10 ', ''))); lg.append(s); });

    chart('c-shift', (el, animate) => {
      const { svg, w, h } = svgIn(el, 300);
      const m = { t: 8, r: 4, b: 40, l: 36 };
      const x = d3.scaleBand(P.map((p) => p.i), [m.l, w - m.r]).padding(0.22);
      const y = d3.scaleLinear([0, 1], [h - m.b, m.t]);
      [0, 0.25, 0.5, 0.75, 1].forEach((t) => {
        svg.append('line').attr('class', 'grid-ln').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(t)).attr('y2', y(t));
        svg.append('text').attr('class', 'tick-lbl').attr('x', m.l - 8).attr('y', y(t)).attr('dy', '0.32em').attr('text-anchor', 'end').text(f.pct(t));
      });
      const keys = groups.map((g) => g.g);
      const rows = P.map((p) => { const r = { p }; keys.forEach((k) => (r[k] = p.units ? Math.max(0, p.byGroup.get(k) || 0) / d3.sum(keys, (kk) => Math.max(0, p.byGroup.get(kk) || 0)) : 0)); return r; });
      const st = d3.stack().keys(keys)(rows);
      st.forEach((s) => {
        svg.append('g').selectAll('rect').data(s).join('rect')
          .attr('x', (d) => x(d.data.p.i)).attr('width', x.bandwidth()).attr('fill', gcol(s.key)).attr('rx', 2)
          .attr('y', (d) => y(d[1])).attr('height', (d) => Math.max(0, y(d[0]) - y(d[1]) - 1.5))
          .attr('opacity', animate ? 0 : 1).call((sel) => animate && sel.transition().delay((d, i) => 150 + i * 70).duration(600).attr('opacity', 1));
        svg.append('g').selectAll('text').data(s.filter((d) => y(d[0]) - y(d[1]) > 18 && x.bandwidth() > 30)).join('text')
          .attr('x', (d) => x(d.data.p.i) + x.bandwidth() / 2).attr('y', (d) => (y(d[0]) + y(d[1])) / 2).attr('dy', '0.35em').attr('text-anchor', 'middle')
          .style('fill', '#06110c').style('font-size', '11px').style('font-weight', 600).text((d) => f.pct(d[1] - d[0]));
      });
      const labs = P.map((p) => p.short);
      const lw = d3.max(measure(svg, labs, 'tick-lbl'));
      const rot = lw > x.step() - 4;
      svg.append('g').selectAll('text').data(P).join('text').attr('class', 'tick-lbl')
        .attr('transform', (p) => `translate(${x(p.i) + x.bandwidth() / 2},${h - m.b + 16})${rot ? ' rotate(-28)' : ''}`).attr('text-anchor', rot ? 'end' : 'middle').text((p) => p.short);
      svg.append('g').selectAll('rect').data(P).join('rect').attr('x', (p) => x(p.i)).attr('width', x.bandwidth()).attr('y', m.t).attr('height', h - m.t - m.b).attr('fill', 'transparent')
        .on('pointermove', (ev, p) => showTip(ev, `${p.label} · ${f.int(p.units)} units`, keys.map((k) => ({ color: gcol(k), label: k, value: `${f.int(p.byGroup.get(k) || 0)} · ${p.units ? f.pct((p.byGroup.get(k) || 0) / p.units) : '-'}` }))))
        .on('pointerleave', hideTip);
    });

    const co = $('colors'); co.replaceChildren();
    groups.forEach((g) => {
      const row = document.createElement('div'); row.className = 'crow';
      const top = document.createElement('div'); top.className = 'c-top';
      const b = document.createElement('b'); b.textContent = g.g.replace('X10 ', 'Find X10 ');
      const s = document.createElement('span'); s.textContent = `${f.int(g.units)} units`;
      top.append(b, s);
      const bar = document.createElement('div'); bar.className = 'cbar';
      const lg2 = document.createElement('div'); lg2.className = 'clegend';
      g.colors.forEach((c) => {
        const seg = document.createElement('div'); seg.style.background = phcol(c.color); seg.style.width = RM ? `${c.share * 100}%` : '0%'; seg.style.transition = 'width 1.1s cubic-bezier(.2,.8,.2,1)'; seg.title = `${c.color}: ${c.units}`;
        bar.append(seg); if (!RM) setTimeout(() => (seg.style.width = `${c.share * 100}%`), 300);
        const l = document.createElement('span'); const sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = phcol(c.color);
        l.append(sw, document.createTextNode(`${c.color} ${f.pct(c.share)} (${c.units})`)); lg2.append(l);
      });
      row.append(top, bar, lg2); co.append(row);
    });

    const t = $('t-matrix'); t.replaceChildren();
    const ch = partners.filter((p) => p.units > 0);
    const hr = t.createTHead().insertRow();
    const th = (s, cls) => { const c = document.createElement('th'); c.textContent = s; if (cls) c.className = cls; hr.append(c); };
    th('Variant'); th('Storage'); ch.forEach((p) => th(p.key === 'E-Store' ? 'E-store' : p.key === 'HuraMobil' ? 'HuráMobil' : p.key, 'c')); th('Total', 'r'); th('Share', 'r'); th('Value at RRP', 'r');
    const maxU = d3.max(variants, (v) => d3.max(ch, (p) => v.byPartner.get(p.key) || 0)) || 1;
    const tb = t.createTBody();
    for (const v of variants) {
      const r = tb.insertRow();
      const c0 = r.insertCell(); const sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = phcol(v.color);
      c0.append(sw, document.createTextNode(`${v.model} ${v.color}`)); c0.style.whiteSpace = 'nowrap';
      const c1 = r.insertCell(); c1.textContent = v.storage.replace('12GB/', ''); c1.style.color = 'var(--muted)';
      for (const p of ch) {
        const u = v.byPartner.get(p.key) || 0; const c = r.insertCell(); c.className = 'h tnum'; c.textContent = u ? f.int(u) : '·';
        const k = Math.max(0, u / maxU);
        c.style.background = u > 0 ? `rgba(52,232,158,${0.08 + 0.72 * Math.sqrt(k)})` : 'transparent';
        if (k > 0.5) c.style.color = '#06110c';
      }
      const ct = r.insertCell(); ct.className = 'r'; ct.style.fontWeight = 600; ct.textContent = f.int(v.units);
      const cs = r.insertCell(); cs.className = 'r'; cs.textContent = f.pct1(v.units / total);
      const cv = r.insertCell(); cv.className = 'r'; cv.textContent = v.rrp ? f.czkK(v.units * v.rrp) : '-';
    }
    const rt = tb.insertRow(); rt.className = 'tot';
    rt.insertCell().textContent = 'All variants'; rt.insertCell();
    ch.forEach((p) => { const c = rt.insertCell(); c.className = 'c'; c.textContent = f.int(p.units); });
    const a = rt.insertCell(); a.className = 'r'; a.textContent = f.int(total);
    const b2 = rt.insertCell(); b2.className = 'r'; b2.textContent = '100%';
    const c3 = rt.insertCell(); c3.className = 'r'; c3.textContent = f.czkK(M.value);
  }

  // =====================================================================
  // e-store
  // =====================================================================
  function renderEstore(M) {
    const E = M.E, K = E.kpi, R = E.reservation;
    const rez = E.orders.filter((o) => o.channel === 'Rezervace'); const reg = E.orders.filter((o) => o.channel !== 'Rezervace');
    const rezRev = d3.sum(rez, (o) => o.total);
    const es = M.partners.find((p) => p.key === 'E-Store');
    rich('es-h', ['The e-store took ', [f.czk(K.revenue)], ' from ', [`${K.orders} orders`], '. ', [f.pct(rezRev / K.revenue)], ' of it came from the Rezervace.']);
    rich('es-p', [`Since the e-store opened on ${f.dateY(pd(E.launch))}. `, ...(M.x10Orders.size ? [`${M.eX10Rez} of ${M.x10Orders.size} Find X10 orders came through the Rezervace pre-sale. Outside it, regular orders are mostly audio and charging accessories (${reg.length} orders, ${f.czk(d3.sum(reg, (o) => o.total))}).`] : [])]);

    countUp($('e-rev'), K.revenue, f.czk);
    txt('e-rev-n', `${f.czk(K.revenue_ex_vat)} excl. VAT`);
    txt('e-ord', f.int(K.orders)); txt('e-ord-n', `${rez.length} Rezervace · ${reg.length} regular`);
    txt('e-aov', f.czk(K.aov));
    if (es) { txt('e-share', f.pct1(es.share)); txt('e-share-n', `${f.int(es.units)} of ${f.int(M.total)} X10 Series units`); requestAnimationFrame(() => ($('e-share-b').style.width = `${Math.max(es.share * 100, 1)}%`)); }
    txt('e-conv', f.pct1(R.bought / R.deposit_customers)); txt('e-conv-n', `${R.bought} of ${R.deposit_customers} customers who paid a deposit`);
    $('e-conv').classList.add(R.bought / R.deposit_customers < 0.25 ? 'down' : 'up');

    // cumulative revenue
    chart('c-erev', (el, animate) => {
      const { svg, w, h } = svgIn(el, el.clientWidth < 560 ? 280 : 360);
      const start = pd(E.launch), end = pd(E.last_day);
      const byDay = d3.rollup(E.orders, (v) => ({ rev: d3.sum(v, (o) => o.total), n: v.length }), (o) => o.paid_date);
      const dep = new Map(R.deposits_by_day.map((d) => [d.day, d.n]));
      const rows = []; let c = 0;
      for (let d = new Date(start); d <= end; d = new Date(+d + DAY)) { const k = d.toISOString().slice(0, 10); const v = byDay.get(k); c += v ? v.rev : 0; rows.push({ d, k, rev: v ? v.rev : 0, n: v ? v.n : 0, cum: c, dep: dep.get(k) || 0 }); }
      const y = d3.scaleLinear([0, c], [0, 1]).nice(); const ticks = y.ticks(4);
      const lw = d3.max(measure(svg, ticks.map((t) => (t >= 1e3 ? `${fInt(t / 1e3)}k` : fInt(t))), 'tick-lbl'));
      const m = { t: 28, r: 14, b: 28, l: lw + 12 };
      y.range([h - m.b, m.t]);
      const x = d3.scaleUtc([start, end], [m.l, w - m.r]);
      const yd = d3.scaleLinear([0, d3.max(rows, (r) => r.dep) || 1], [0, (h - m.t - m.b) * 0.28]);
      ticks.forEach((t) => { svg.append('line').attr('class', 'grid-ln').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(t)).attr('y2', y(t)); svg.append('text').attr('class', 'tick-lbl').attr('x', m.l - 10).attr('y', y(t)).attr('dy', '0.32em').attr('text-anchor', 'end').text(t >= 1e3 ? `${fInt(t / 1e3)}k` : fInt(t)); });
      const xa = svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${h - m.b})`).call(d3.axisBottom(x).ticks(Math.max(3, Math.floor((w - m.l - m.r) / 80))).tickFormat(f.date).tickSizeOuter(0));
      xa.attr('font-size', null).attr('font-family', null);
      const bw = Math.max(1.5, (w - m.l - m.r) / rows.length * 0.6);
      svg.append('g').selectAll('rect').data(rows.filter((r) => r.dep)).join('rect').attr('x', (r) => x(r.d) - bw / 2).attr('width', bw)
        .attr('y', (r) => h - m.b - yd(r.dep)).attr('height', (r) => yd(r.dep)).attr('fill', 'rgba(91,140,255,.55)').attr('rx', 1);
      const id = 'er' + Math.random().toString(36).slice(2, 7);
      const gr = svg.append('defs').append('linearGradient').attr('id', id).attr('x1', 0).attr('x2', 0).attr('y1', 0).attr('y2', 1);
      [[0, .3], [.6, .05], [1, 0]].forEach(([o, a]) => gr.append('stop').attr('offset', o).attr('stop-color', C.accent).attr('stop-opacity', a));
      svg.append('path').datum(rows).attr('fill', `url(#${id})`).attr('d', d3.area().x((r) => x(r.d)).y0(h - m.b).y1((r) => y(r.cum)).curve(d3.curveStepAfter));
      const ln = svg.append('path').datum(rows).attr('fill', 'none').attr('stroke', C.accent).attr('stroke-width', 2.4).attr('stroke-linejoin', 'round').attr('d', d3.line().x((r) => x(r.d)).y((r) => y(r.cum)).curve(d3.curveStepAfter));
      drawIn(ln, animate);
      const ev = [];
      if (R.deposits_by_day.length) ev.push([pd(R.deposits_by_day[0].day), 'Rezervace opens']);
      ev.push([M.launch, 'Open sales']);
      let lastRight = -Infinity, row = 0;
      ev.filter(([d]) => d >= start && d <= end).forEach(([d, label]) => {
        const ex = x(d); svg.append('line').attr('x1', ex).attr('x2', ex).attr('y1', m.t - 6).attr('y2', h - m.b).attr('stroke', 'rgba(255,255,255,.3)').attr('stroke-dasharray', '3 4');
        const tw = measure(svg, [label], 'lbl-muted')[0];
        const anchorEnd = ex + 6 + tw > w - m.r;
        const x0 = anchorEnd ? ex - 6 - tw : ex + 6;
        row = x0 < lastRight + 8 ? row + 1 : 0; lastRight = x0 + tw;
        svg.append('text').attr('class', 'lbl-muted').attr('x', anchorEnd ? ex - 6 : ex + 6).attr('y', m.t - 12 + row * 14).attr('text-anchor', anchorEnd ? 'end' : 'start').text(label);
      });
      const lastR = rows[rows.length - 1];
      svg.append('text').attr('class', 'lbl-strong').attr('x', x(lastR.d)).attr('y', y(lastR.cum) + 20).attr('text-anchor', 'end').text(f.czk(lastR.cum)).style('paint-order', 'stroke').style('stroke', C.bg).style('stroke-width', 4);
      const dot = svg.append('circle').attr('r', 4).attr('fill', C.accent).attr('stroke', C.bg).attr('stroke-width', 2).style('display', 'none');
      const bis = d3.bisector((r) => r.d).center;
      svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', w - m.l - m.r).attr('height', h - m.t - m.b).attr('fill', 'transparent')
        .on('pointermove', (e) => { const [px] = d3.pointer(e); const r = rows[bis(rows, x.invert(px))]; dot.attr('cx', x(r.d)).attr('cy', y(r.cum)).style('display', null);
          showTip(e, f.dateY(r.d), [{ color: C.accent, label: 'Running total', value: f.czk(r.cum) }, { label: 'Paid that day', value: r.n ? `${f.czk(r.rev)} · ${r.n} ${r.n > 1 ? 'orders' : 'order'}` : '-' }, ...(r.dep ? [{ color: '#5b8cff', label: 'Deposits paid', value: String(r.dep) }] : [])]); })
        .on('pointerleave', () => { dot.style('display', 'none'); hideTip(); });
    });

    chart('c-funnel', (el, animate) => {
      const st = [{ s: 'Started a Rezervace', v: R.started }, { s: 'Paid the deposit', v: R.deposit_customers }, { s: 'Paid the balance', v: R.bought }];
      const rowH = 50; const { svg, w } = svgIn(el, st.length * rowH);
      const x = d3.scaleLinear([0, st[0].v], [0, w]);
      const drops = st.map((d, i) => (i ? st[i - 1].v - d.v : 0)); const md = d3.max(drops);
      st.forEach((d, i) => {
        const y0 = i * rowH; const g = svg.append('g');
        g.append('text').attr('class', 'lbl').attr('x', 0).attr('y', y0 + 14).text(d.s);
        const t = g.append('text').attr('x', w).attr('y', y0 + 14).attr('text-anchor', 'end');
        t.append('tspan').attr('class', 'lbl-strong').text(f.int(d.v));
        if (i) t.append('tspan').attr('class', 'lbl-muted').style('fill', drops[i] === md ? C.bad : C.muted).text(`   −${f.int(drops[i])} (${f.pct(drops[i] / st[i - 1].v)})`);
        g.append('rect').attr('x', 0).attr('y', y0 + 24).attr('width', w).attr('height', 14).attr('rx', 7).attr('fill', 'rgba(255,255,255,.05)');
        g.append('rect').attr('x', 0).attr('y', y0 + 24).attr('height', 14).attr('rx', 7).attr('fill', i === st.length - 1 ? C.accent : 'rgba(52,232,158,.5)')
          .attr('width', animate ? 0 : Math.max(6, x(d.v))).call((s) => animate && s.transition().delay(200 + i * 160).duration(900).ease(d3.easeCubicOut).attr('width', Math.max(6, x(d.v))));
      });
    });
    const rz = $('es-rez'); rz.replaceChildren();
    const mk = (num, parts, cls = '') => { const d = document.createElement('div'); d.className = `insight ${cls}`; const n = document.createElement('div'); n.className = 'i-num'; n.style.fontSize = '24px'; n.textContent = num; const t = document.createElement('div'); t.className = 'i-txt'; rich(t, parts); d.append(n, t); return d; };
    const byM = R.by_model.map((b) => `${b.model.replace('Find ', '')} ${f.pct(b.bought / b.deposit_customers)}`).join(' · ');
    rz.append(mk(`${R.deposits} deposits`, [`from ${R.deposit_customers} customers. Conversion by model: `, [byM], '.']));
    rz.append(mk(f.czk(R.refunded_amount), [`refunded to ${R.refunded} deposits. `, ...(R.not_refunded ? [[`${R.not_refunded} cancelled ${R.not_refunded > 1 ? 'deposits have' : 'deposit has'} no refund recorded in Mars`, 'b'], ', worth checking against payments.'] : [])], R.not_refunded ? 'alert' : ''));

    chart('c-eprod', (el, animate) => {
      const list = d3.rollups(E.items, (v) => ({ rev: d3.sum(v, (i) => i.paid), units: d3.sum(v, (i) => i.qty), gift: v.every((i) => i.gift) }), (i) => i.model)
        .map(([model, v]) => ({ model, ...v })).filter((r) => r.rev > 0).sort((a, b) => b.rev - a.rev);
      const rowH = 44; const { svg, w } = svgIn(el, list.length * rowH);
      const x = d3.scaleLinear([0, d3.max(list, (r) => r.rev)], [0, w]);
      list.forEach((r, i) => {
        const y0 = i * rowH; const g = svg.append('g');
        g.append('text').attr('class', 'lbl').attr('x', 0).attr('y', y0 + 14).text(r.model);
        const t = g.append('text').attr('x', w).attr('y', y0 + 14).attr('text-anchor', 'end');
        t.append('tspan').attr('class', 'lbl-strong').text(f.czk(r.rev)); t.append('tspan').attr('class', 'lbl-muted').text(`   ${r.units} pcs`);
        g.append('rect').attr('x', 0).attr('y', y0 + 23).attr('width', w).attr('height', 9).attr('rx', 4.5).attr('fill', 'rgba(255,255,255,.05)');
        g.append('rect').attr('x', 0).attr('y', y0 + 23).attr('height', 9).attr('rx', 4.5).attr('fill', /^Find|^Reno/.test(r.model) ? C.accent : '#2fd5ef')
          .attr('width', animate ? 0 : Math.max(4, x(r.rev))).call((s) => animate && s.transition().delay(150 + i * 80).duration(800).ease(d3.easeCubicOut).attr('width', Math.max(4, x(r.rev))));
      });
    });

    chart('c-emix', (el, animate) => {
      const gs = M.groups.map((g) => g.g);
      const eTot = d3.sum(gs, (g) => M.eGroups.get(g) || 0);
      const retail = M.cells.filter((c) => c.partner !== 'E-Store'); const rTot = d3.sum(retail, (c) => c.qty);
      const rows = gs.map((g) => ({ g, e: eTot ? (M.eGroups.get(g) || 0) / eTot : 0, r: rTot ? d3.sum(retail.filter((c) => c.group === g), (c) => c.qty) / rTot : 0, eu: M.eGroups.get(g) || 0 }));
      const rowH = 64; const { svg, w } = svgIn(el, rows.length * rowH);
      const x = d3.scaleLinear([0, 1], [0, w - 44]);
      rows.forEach((r, i) => {
        const y0 = i * rowH; const g = svg.append('g');
        g.append('text').attr('class', 'lbl').attr('x', 0).attr('y', y0 + 14).text(r.g.replace('X10 ', 'Find X10 '));
        [[r.e, C.accent, 'E-store'], [r.r, C.x9, 'Retail partners']].forEach(([v, col, lab], k) => {
          const yy = y0 + 22 + k * 15;
          g.append('rect').attr('x', 0).attr('y', yy).attr('height', 10).attr('rx', 5).attr('fill', col).attr('width', animate ? 0 : Math.max(3, x(v)))
            .call((s) => animate && s.transition().delay(150 + i * 100).duration(800).ease(d3.easeCubicOut).attr('width', Math.max(3, x(v))));
          g.append('text').attr('class', k ? 'lbl-muted' : 'lbl-strong').attr('x', Math.max(3, x(v)) + 6).attr('y', yy + 5).attr('dy', '0.35em').text(f.pct(v));
        });
        g.append('rect').attr('x', 0).attr('y', y0).attr('width', w).attr('height', rowH).attr('fill', 'transparent')
          .on('pointermove', (e) => showTip(e, r.g, [{ color: C.accent, label: 'E-store', value: `${f.pct1(r.e)} (${r.eu} pcs)` }, { color: C.x9, label: 'Retail partners', value: f.pct1(r.r) }])).on('pointerleave', hideTip);
      });
      const pmr = rows.find((r) => r.g === 'X10 Pro Max');
      if (pmr) rich('es-mix-note', ['E-store buyers picked the Pro Max ', [f.pct(pmr.e)], ' of the time, against ', [f.pct(pmr.r)], ' at retail partners. Green bars: e-store, grey: retail partners.']);
    });

    // orders table
    txt('es-count', String(E.orders.length));
    const t = $('t-orders'); t.replaceChildren();
    const hr = t.createTHead().insertRow();
    [['Order'], ['Paid'], ['Type'], ['Items'], ['Discount', 'r'], ['Total', 'r'], ['Mars status']].forEach(([s, c]) => { const th = document.createElement('th'); th.textContent = s; if (c) th.className = c; hr.append(th); });
    const tb = t.createTBody();
    for (const o of E.orders) {
      const r = tb.insertRow();
      r.insertCell().textContent = o.order;
      const c1 = r.insertCell(); c1.textContent = f.date(pd(o.paid_date)); c1.style.whiteSpace = 'nowrap';
      const c2 = r.insertCell(); const pl = document.createElement('span'); pl.className = 'pill' + (o.channel === 'Rezervace' ? ' g' : ''); pl.textContent = o.channel; c2.append(pl);
      const c3 = r.insertCell(); c3.textContent = o.items; c3.style.minWidth = '18rem';
      const c4 = r.insertCell(); c4.className = 'r'; c4.textContent = o.discount ? f.czk(o.discount) : '-';
      const c5 = r.insertCell(); c5.className = 'r'; c5.style.fontWeight = 600; c5.textContent = f.czk(o.total);
      r.insertCell().textContent = o.status;
    }
  }

  // =====================================================================
  // notes
  // =====================================================================
  function renderNotes(M) {
    const ck = M.D.x10.check;
    txt('n-check', ck.ok ? `${f.int(ck.total)} units in the detail match the Total sheet.` : `the detail shows ${ck.total} units but the Total sheet says ${ck.total_sheet}. Check the workbook.`);
    txt('n-launch', f.dateY(M.launch)); txt('n-launch9', M.x9 ? f.dateY(M.x9.launch) : 'n/a');
    txt('n-rrp', M.groups.map((g) => `${g.g} ${f.czk(g.rrp)}`).join(', '));
    txt('n-elaunch', f.dateY(pd(M.E.launch)));
    const es = M.partners.find((p) => p.key === 'E-Store');
    txt('n-recon', es ? (es.units === M.eX10 ? `E-store units in the partner workbook (${es.units}) match the Find X10 phones in the Mars export (${M.eX10}).` : `E-store units in the partner workbook (${es.units}) differ from the Find X10 phones in the Mars export (${M.eX10}). Daily allocation may also differ by a day, because Mars dates orders by final payment.`) : 'No e-store column in the partner workbook.');
    txt('foot-l', `Sell-out to ${f.dateY(pd(M.D.meta.sell_out_to))} · e-store to ${f.dateY(pd(M.D.meta.eshop_to))} · updated ${M.D.meta.built}`);
  }

  // =====================================================================
  // page behaviour
  // =====================================================================
  function behaviour() {
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
    document.querySelectorAll('.reveal').forEach((el) => io.observe(el));
    const links = [...document.querySelectorAll('#nav a')];
    const secs = links.map((a) => document.querySelector(a.getAttribute('href'))).filter(Boolean);
    const spy = new IntersectionObserver((es) => {
      es.forEach((e) => { if (e.isIntersecting) links.forEach((a) => a.classList.toggle('on', a.getAttribute('href') === '#' + e.target.id)); });
    }, { rootMargin: '-45% 0px -50% 0px' });
    secs.forEach((s) => spy.observe(s));
  }

  fetch('/data/sales.json', { credentials: 'same-origin', cache: 'no-store' })
    .then((r) => { if (r.status === 401) { location.href = '/login?next=/launch'; throw new Error('auth'); } return r.json(); })
    .then((D) => {
      const M = analyse(D);
      renderOverview(M); renderRace(M); renderMomentum(M); renderChannels(M); renderMix(M); renderEstore(M); renderNotes(M);
      behaviour();
      firstPass = false;
    })
    .catch((e) => { if (e.message !== 'auth') { console.error(e); txt('freshness', 'Data failed to load'); } });
})();
