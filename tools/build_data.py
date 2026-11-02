"""Build public/data/sales.json from the two source workbooks.

Usage:
  python3 tools/build_data.py --sales "OPPO_X10_Series_-_Open_Sales.xlsx" \
      --mars "Order_details_including_SKU_information_....xlsx" \
      --out public/data/sales.json

--sales  partner sell-out workbook kept by the sales team (sheets "X10 Series detail",
         "X10 Series Total", "X9 Ultra Source")
--mars   order export from Mars ("Export Order Detail")

The output holds no customer names or contact details.
"""
import argparse, datetime as dt, json, re, sys, unicodedata, warnings
import openpyxl
import pandas as pd

warnings.filterwarnings("ignore")
MONTHS = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july",
                                      "august", "september", "october", "november", "december"], 1)}
PARTNERS = [  # key, display name, aliases (normalised)
    ("Alza", "Alza", ["alza"]),
    ("MP", "Mobil Pohotovost", ["mp", "mobil pohotovost", "mobilpohotovost"]),
    ("HuraMobil", "HuráMobil", ["huramobil", "hura mobil"]),
    ("iSpace", "iSpace", ["ispace"]),
    ("E-Store", "OPPO e-store", ["e-store", "estore", "e store", "eshop", "e-shop"]),
    ("Orange", "Orange", ["orange"]),
]
LAUNCH_ESHOP = "2026-09-10"


def norm(s):
    s = unicodedata.normalize("NFKD", str(s)).encode("ascii", "ignore").decode().lower().strip()
    return re.sub(r"\s+", " ", s)


def partner_key(name):
    n = norm(name)
    for key, _, aliases in PARTNERS:
        if n in aliases:
            return key
    return str(name).strip()


def parse_period(label, year):
    t = norm(label).replace("–", "-")
    m = re.fullmatch(r"(\d{1,2}) ([a-z]+) ?- ?(\d{1,2}) ([a-z]+)", t)
    if m:
        a = dt.date(year, MONTHS[m[2]], int(m[1])); b = dt.date(year, MONTHS[m[4]], int(m[3]))
        return a, b
    m = re.fullmatch(r"(\d{1,2}) ?- ?(\d{1,2}) ([a-z]+)", t)
    if m:
        return dt.date(year, MONTHS[m[3]], int(m[1])), dt.date(year, MONTHS[m[3]], int(m[2]))
    m = re.fullmatch(r"(\d{1,2}) ([a-z]+)", t)
    if m:
        d = dt.date(year, MONTHS[m[2]], int(m[1]))
        return d, d
    raise ValueError(f"Cannot read period label: {label!r}")


def parse_variant(name):
    m = re.match(r"(?:OPPO )?(Find X10(?: Pro Max)?) (\d+GB/\d+GB) (.+)", str(name).strip())
    if not m:
        return dict(model=str(name), storage="", color="", group=str(name))
    model, storage, color = m[1], m[2], m[3].strip()
    group = "X10 Pro Max" if "Pro Max" in model else f"X10 {storage.split('/')[1]}"
    return dict(model=model, storage=storage, color=color, group=group)


# ---------------------------------------------------------------- partner sell-out
def read_sales(path, year):
    wb = openpyxl.load_workbook(path, data_only=True)
    out = {}

    # X10 detail: blocks of [period label] / [header row] / rows with PartNo
    ws = wb["X10 Series detail"]
    rows = [list(r) for r in ws.iter_rows(values_only=True)]
    periods, cells, variants = [], [], {}
    i = 0
    while i < len(rows):
        r = rows[i]
        vals = [v for v in r if v is not None]
        nxt = rows[i + 1] if i + 1 < len(rows) else []
        if len(vals) == 1 and isinstance(vals[0], str) and "PartNo" in [str(v) for v in nxt if v is not None]:
            label = vals[0].strip()
            if norm(label) == "grand total":
                break
            hdr = [str(v).strip() if v is not None else None for v in nxt]
            c_part = hdr.index("PartNo"); c_model = hdr.index("Model")
            pcols = [(j, partner_key(h)) for j, h in enumerate(hdr) if h and j > c_model]
            start, end = parse_period(label, year)
            pi = len(periods)
            periods.append(dict(i=pi, label=label, start=start.isoformat(), end=end.isoformat(), days=(end - start).days + 1))
            i += 2
            while i < len(rows) and isinstance(rows[i][c_part], (int, float)):
                pn = str(int(rows[i][c_part])); nm = rows[i][c_model]
                variants.setdefault(pn, dict(partNo=pn, name=str(nm).strip(), **parse_variant(nm)))
                for j, key in pcols:
                    q = rows[i][j]
                    if q not in (None, "") and float(q) != 0:
                        cells.append(dict(p=pi, v=pn, partner=key, qty=int(q)))
                i += 1
            continue
        i += 1
    if not periods:
        sys.exit("No period blocks found in 'X10 Series detail'")

    # check against the Total sheet ("Celkem" row)
    tot = wb["X10 Series Total"]
    trows = [list(r) for r in tot.iter_rows(values_only=True)]
    hdr_i = next(k for k, r in enumerate(trows) if r and r[0] == "PartNo")
    hdr = [str(v).strip() if v is not None else None for v in trows[hdr_i]]
    total_row = next(r for r in trows[hdr_i:] if r and norm(r[0] or "") in ("celkem", "total"))
    checks = []
    for j, h in enumerate(hdr):
        if h and j > 1 and h != "Total" and partner_key(h) in {k for k, _, _ in PARTNERS}:
            mine = sum(c["qty"] for c in cells if c["partner"] == partner_key(h))
            theirs = total_row[j] or 0
            checks.append((h, mine, theirs))
    grand = sum(c["qty"] for c in cells)
    grand_theirs = total_row[hdr.index("Total")]
    bad = [c for c in checks if c[1] != c[2]] + ([("Total", grand, grand_theirs)] if grand != grand_theirs else [])
    if bad:
        print("WARNING: detail does not match Total sheet:", bad, file=sys.stderr)

    used = sorted({c["partner"] for c in cells} | {partner_key(h) for h in hdr if h and h not in ("PartNo", "Model", "Total")})
    out["x10"] = dict(launch=periods[0]["start"], periods=periods, variants=list(variants.values()), cells=cells,
                      check=dict(total=grand, total_sheet=grand_theirs, ok=not bad))

    # X9 Ultra pre-orders (flat table)
    if "X9 Ultra Source" in wb.sheetnames:
        ws = wb["X9 Ultra Source"]
        rows = [r for r in ws.iter_rows(values_only=True)]
        h = [str(v).strip() if v else "" for v in rows[0]]
        df = pd.DataFrame(rows[1:], columns=h).dropna(how="all")
        labels = list(dict.fromkeys(df["Date"].astype(str)))
        p9 = []
        for k, lab in enumerate(labels):
            a, b = parse_period(lab, year)
            p9.append(dict(i=k, label=lab, start=a.isoformat(), end=b.isoformat(), days=(b - a).days + 1))
        idx = {lab: k for k, lab in enumerate(labels)}
        c9 = []
        for _, r in df.iterrows():
            q = int(r["QTY"] or 0)
            if q:
                color = re.sub(r"^.*X9 Ultra\s*", "", str(r["Model"])).strip()
                c9.append(dict(p=idx[str(r["Date"])], color=color, partner=partner_key(r["Partner"]), qty=q, type=str(r["Type"])))
        out["x9u"] = dict(launch=p9[0]["start"], periods=p9, cells=c9)
    out["partners"] = [dict(key=k, name=n) for k, n, _ in PARTNERS if k in used or any(c["partner"] == k for c in out.get("x9u", {}).get("cells", []))]
    return out


# ---------------------------------------------------------------- Mars e-store export
INTERNAL_EMAIL = re.compile(r"(@oppo\.com$|@oppo-aed1\.cz$|^matykouril@|^123@123\.com$|^111@111\.cz$|^11111@cccz\.com$|^4u32y473@gmail\.com$)", re.I)


def mars_model(n):
    for key in ["Find X10 Pro Max", "Find X10", "Reno 16 Pro", "Reno 16", "Find X9 Ultra", "Find X9 Pro", "Enco Air5 Pro",
                "Enco Buds3", "Enco X4", "Watch S", "SUPERVOOC 100W", "SUPERVOOC 80W", "AIRVOOC 50W", "USB-A to Type-C"]:
        if key in n:
            return {"Watch S": "Watch S Air", "SUPERVOOC 100W": "SUPERVOOC 100W Power Adapter Kit", "SUPERVOOC 80W": "SUPERVOOC 80W Adapter",
                    "AIRVOOC 50W": "AIRVOOC 50W Magnetic Charger 2", "USB-A to Type-C": "USB-A to Type-C Cable 8A"}.get(key, key)
    return n.replace("OPPO ", "")


def mars_cat(m):
    if m.startswith(("Find", "Reno")): return "Smartphones"
    if m.startswith("Enco"): return "Audio"
    if m.startswith("Watch"): return "Wearables"
    return "Charging & accessories"


def read_mars(path):
    df = pd.read_excel(path)
    df["Order Date"] = pd.to_datetime(df["Order Date"], format="mixed")
    em = df["e-mail"].astype(str).str.strip().str.lower()
    df["internal"] = em.str.contains(INTERNAL_EMAIL) | df["order tag"].astype(str).str.contains("test_order") | df["full name"].astype(str).str.lower().str.contains("test")
    df["paid"] = df["Platform Payment No"].notna()
    df["rez"] = df["order tag"].astype(str).str.contains("deposit_pre_sale")
    df["paid_date"] = pd.to_datetime(df["Platform Payment No"].astype(str).str.split(";").str[-1].str[:14], format="%Y%m%d%H%M%S", errors="coerce")
    launch = pd.Timestamp(LAUNCH_ESHOP)

    pre = df["Order Date"] < launch
    after = df[~pre]; ext = after[~after["internal"]]
    paid = ext[ext["paid"]]
    real = paid[paid["Order Status"] != "Cancelled"].copy()
    pipeline = [
        dict(stage="All orders in the Mars export", orders=len(df), kind="start"),
        dict(stage="Created before launch (tests)", orders=int(pre.sum()), kind="out"),
        dict(stage="Internal and test orders", orders=int(after["internal"].sum()), kind="out"),
        dict(stage="Never paid", orders=int((~ext["paid"]).sum()), kind="out"),
        dict(stage="Paid, then cancelled or refunded", orders=int((paid["Order Status"] == "Cancelled").sum()), kind="out"),
        dict(stage="Real sales", orders=len(real), kind="result"),
    ]

    items, orders = [], []
    for _, r in real.sort_values("paid_date").iterrows():
        sp = lambda c: [x.strip() for x in str(r[c]).split(";")]
        names, price, qty, disc, net = sp("Item Name"), sp("Item Price"), sp("Item Qty Ordered"), sp("Item Discount"), sp("Item discounted total")
        lines = []
        for k in range(len(names)):
            m = mars_model(names[k]); q = int(qty[k]); n = float(net[k]); d = float(disc[k])
            gift = n == 0 and d > 0
            items.append(dict(order=r["Order Number"], model=m, category=mars_cat(m), name=names[k].replace("OPPO ", ""),
                              qty=q, list_price=float(price[k]), paid=n, discount=d, gift=gift))
            lines.append(f"{q}x {names[k].replace('OPPO ', '')}" + (" (gift)" if gift else ""))
        orders.append(dict(order=r["Order Number"], paid_date=r["paid_date"].strftime("%Y-%m-%d"),
                           channel="Rezervace" if r["rez"] else "Regular", items=" + ".join(lines),
                           discount=float(r["Order Discount"]), shipping=float(r["Order Shipping"]),
                           total=float(r["Order Grand Total"]), status=str(r["Order Status"])))
    it = pd.DataFrame(items); od = pd.DataFrame(orders)

    # reservation funnel (real customers only)
    b = df[df["rez"] & ~df["internal"]]
    bem = b["e-mail"].astype(str).str.strip().str.lower()
    bp = b[b["paid"]]; bpem = bp["e-mail"].astype(str).str.strip().str.lower()
    done = bp[bp["Order Status"] != "Cancelled"]; doneem = done["e-mail"].astype(str).str.strip().str.lower()
    canc = bp[bp["Order Status"] == "Cancelled"]
    rez_model = []
    first = bp["Item Name"].astype(str).str.split(";").str[0].map(mars_model)
    for m in first.value_counts().index:
        sel = bp[first == m]; selem = sel["e-mail"].astype(str).str.strip().str.lower()
        dsel = sel[sel["Order Status"] != "Cancelled"]
        rez_model.append(dict(model=m, deposit_customers=int(selem.nunique()),
                              bought=int(dsel["e-mail"].astype(str).str.strip().str.lower().nunique())))
    dep_by_day = bp.groupby(bp["Order Date"].dt.strftime("%Y-%m-%d")).size()

    # RRP per X10 group from list prices
    rrp = {}
    for _, x in it[~it.gift].iterrows():
        mm = re.search(r"(Find X10(?: Pro Max)?) .*?(\d+)GB \+ (\d+)GB", x["name"])
        if mm:
            grp = "X10 Pro Max" if "Pro Max" in mm[1] else f"X10 {mm[3]}GB"
            rrp[grp] = x["list_price"]

    revenue = float(od.total.sum())
    gifts = it[it.gift]
    return dict(
        launch=LAUNCH_ESHOP, last_day=od.paid_date.max(), pipeline=pipeline,
        kpi=dict(revenue=revenue, revenue_ex_vat=round(revenue / 1.21), orders=len(od), aov=round(revenue / len(od)),
                 units=int(it[~it.gift].qty.sum()), gift_units=int(gifts.qty.sum()), gift_value=float(gifts.list_price.mul(gifts.qty).sum()),
                 discount=float(it.discount.sum()), shipping=float(od.shipping.sum()),
                 accessory_orders=int(od.order.isin(it[it.category.isin(["Charging & accessories", "Audio"])].order).sum())),
        orders=orders,
        items=[dict(order=x["order"], model=x["model"], category=x["category"], name=x["name"], qty=int(x["qty"]),
                    list_price=x["list_price"], paid=x["paid"], discount=x["discount"], gift=bool(x["gift"])) for _, x in it.iterrows()],
        reservation=dict(started=int(bem.nunique()), deposit_customers=int(bpem.nunique()), deposits=len(bp),
                         bought=int(doneem.nunique()), refunded=int((canc["Order Refunded"] > 0).sum()),
                         refunded_amount=float(canc["Order Refunded"].sum()), not_refunded=int((canc["Order Refunded"] == 0).sum()),
                         by_model=rez_model, deposits_by_day=[dict(day=k, n=int(v)) for k, v in dep_by_day.items()]),
        rrp=rrp,
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sales", required=True); ap.add_argument("--mars", required=True); ap.add_argument("--out", required=True)
    ap.add_argument("--year", type=int, default=dt.date.today().year)
    a = ap.parse_args()
    data = read_sales(a.sales, a.year)
    data["eshop"] = read_mars(a.mars)
    rrp = {"X10 Pro Max": 44990.0, "X10 512GB": 36990.0, "X10 256GB": 31990.0}
    rrp.update(data["eshop"]["rrp"])
    for v in data["x10"]["variants"]:
        v["rrp"] = rrp.get(v["group"])
    x10_end = max(p["end"] for p in data["x10"]["periods"])
    data["meta"] = dict(built=dt.datetime.now().strftime("%Y-%m-%d %H:%M"), data_to=max(x10_end, data["eshop"]["last_day"]),
                        sell_out_to=x10_end, eshop_to=data["eshop"]["last_day"])
    json.dump(data, open(a.out, "w"), ensure_ascii=False, indent=0, separators=(",", ":"))
    c = data["x10"]["check"]
    print(f"X10 units {c['total']} (Total sheet {c['total_sheet']}, {'OK' if c['ok'] else 'MISMATCH'}); "
          f"periods {len(data['x10']['periods'])}; X9U cells {len(data.get('x9u', {}).get('cells', []))}; "
          f"e-store revenue {data['eshop']['kpi']['revenue']:,.0f} CZK from {data['eshop']['kpi']['orders']} orders")


if __name__ == "__main__":
    main()
