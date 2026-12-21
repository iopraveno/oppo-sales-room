# OPPO CZ sales room

Internal dashboards behind a shared password, hosted on Vercel:

- `/` - runrates: weekly sell-out, stock and runrates for all partners and the e-shop, updated by uploading the partner reports in the browser
- `/launch` - the Find X10 Series launch tracker (static data file, updated with `tools/build_data.py`), kept for reference and linked as "X10 launch" in the top bar. The old `/runrates` address redirects to `/`.

- `public/` - the runrates page (`index.html`, `runrates.js`), the launch tracker (`launch.html`, `app.js`), shared `styles.css`, login page, fonts, vendored libraries
- `public/data/sales.json` - the only data file, built from the two Excel sources (no customer names or contacts)
- `middleware.js`, `api/login.js`, `api/logout.js`, `lib/auth.js` - password gate
- `api/runrates.js`, `lib/runrates-store.js` - stores the runrates dataset in a private Vercel Blob store, with version history
- `api/prices.js`, `lib/oppo-prices.js`, `lib/oppo-prices-store.js` - official prices from oppo.com/cz/store
- `api/pricewatch.js`, `lib/pricewatch.js` - the price checker (partner e-shops vs the OPPO e-shop), run by a daily cron
- `tools/build_data.py` - turns the Excel files into `sales.json`
- `tools/dev-server.mjs` - local preview that behaves like Vercel

## One-time setup

1. **GitHub**: create a **private** repository (e.g. `oppo-sales-room`) and push this folder to it.
2. **Vercel**: Add New → Project → import that repository. Framework preset: *Other*. Leave the build command empty. The output directory comes from `vercel.json` (`public`).
3. **Password**: in the project, go to Settings → Environment Variables and add `DASHBOARD_PASSWORD` with a long password for Production (and Preview if you use it). Redeploy once after adding it.
4. Open the project URL. You get the login page, and after the password the dashboard. The session lasts 30 days.

Changing `DASHBOARD_PASSWORD` (plus a redeploy) logs everyone out.

## Runrates (home page)

### One-time setup

1. **Blob store**: in the Vercel project open Storage, create a **Blob** store with **private** access and connect it to this project (all environments). Vercel adds the credentials to the project's environment variables.
2. **Upload password** (optional but recommended): add `UPLOAD_PASSWORD` in Settings → Environment Variables. Everyone with the dashboard password can view; only people who also know the upload password can publish. Without it, anyone signed in can publish.
3. **Daily price check**: add `CRON_SECRET` (any long random string) in Settings → Environment Variables. Vercel sends it with the daily cron in `vercel.json` (`/api/pricewatch`, 04:23 UTC, so 05:23 in winter and 06:23 in summer in Prague), which reads the official prices from oppo.com/cz/store and every linked partner product page. Without it the cron is refused, and prices only refresh with the buttons.
4. Redeploy once.
5. Open the site, go to the *Data* tab, enter your name and the upload password, drop the latest `Runrates_OPPO.xlsx` (it brings the history and the product mapping), check the preview and press **Publish update**. If the workbook already contains the latest week, that is all; the partner files start with the next week.
6. In *Official prices from oppo.com* press **Refresh now** once.

### Every week

Every report covers Monday to Sunday (ISO weeks). On Monday, open the *Data* tab and drop last week's files. Nothing else is needed: the Runrates workbook only has to be uploaded once.

| Partner | File | How it is read |
|---|---|---|
| IRD | `OPPO_report.xlsx` (STOCK + SELL-OUT) | STOCK = sell-through, stock, delivery (sell-in); SELL-OUT = invoices by customer |
| Setos + iSpace | `Denni_report_OPPO_obrat_a_sklad.xls` | Sklad = Setos stock and "Výdej posledních 7 dní"; Obrat = iSpace sell-out for the report week, with FAST, NetComp, Alza and Jswin left out (they report on their own or are us) |
| Mobil Pohotovost | `Produkt_Detail_crosstab…xlsx`, `Table_1.xlsx` | "Price" file = stock, "Price with VAT" file = sell-out; PROMO and used items left out; matched by name |
| Hurá Mobil | `huramobil-report.xlsx` | sell-out summed per EAN, stock taken once; BAZ/ROZ items left out |
| Fast | `FAST_OPPO_yyyyww.CSV` | week from the date range in the header |
| O2 | `OPPO_Wxx.xlsx` | pivot by model and colour; colours matched to EANs |
| Orange | screenshot, different every time | *Type in a partner's week by hand*: pick Orange and the week, paste the screenshot next to the grid (Ctrl+V / ⌘V, it stays in the browser) and type sell-out and stock per product. `supplier_report_orange.xlsx` is still read if it ever comes as a file |
| Alza | raw export `…prijmy_vydeje_skladem.csv` or the Source layout | Množství výdej = sell-out, Množství skladem konec = stock, week from the Začátek date; any other layout can be mapped once in the page |
| E-shop orders | Mars "Export Order Detail" | paid, not cancelled orders, each in the week of its order date; test, internal and refunded orders left out; names, e-mails, phones and addresses are dropped in the browser and never stored |
| E-shop stock | Depoto product export (sheet Produkty) | Skladem (ks) per EAN, virtual products left out; the file has no date, so it takes the week of the other files |
| Promotions | `OPPO_…_Promotion.xlsx` | sheet Calc: channel, product, promo RRP, SOA, period |

Files without a date (Mobil Pohotovost, Hurá Mobil, e-shop stock) get the week of the other files, or last week; the page marks them "week assumed" so the week can be changed before publishing. A file for a week that is already published replaces that partner's week (for Mobil Pohotovost the stock and sell-out files separately).

Weeks go in order. A week taken from the file name (Mobil Pohotovost, Hurá Mobil, O2, e-shop stock, saved column mappings) that hasn't finished yet becomes the last finished week, and one that would skip weeks becomes the week after the partner's newest one; the file shows it ("W52 → W51" and why), and its week box overrides it. A week chosen by hand or read from the dates in the file is kept, with a red tag when it hasn't finished yet or skips a week.

**Fixing one partner** (*Report coverage*, **Fix** next to the partner): move everything of one week to another week (what was in the target week is replaced), delete a week, or put the partner back the way it was before its last update (or in any kept version). Only that partner changes, the others stay as they are. A fix waits in the update like a new file: check "What this update changes" and publish. The e-shop's weeks come from its order dates, so they aren't moved; going back works for it too.

Every publish is stored as a version; *Update history* can restore any of the last 30 (the whole dataset, every partner). Product pairings and cleaning rules made in the page are part of the dataset, so they apply for the whole team.

**Finding your way around.** The week picker at the top left (‹ › or the arrow keys) chooses the week every tab shows; *compared with* sets what all the changes are measured against: the week before, 4 weeks earlier, the same week last year, the average of the 4 weeks before, or any week. *Compare* puts two weeks side by side by partner and by product, with the biggest movers. The search finds products, series, partners, e-shop orders and weeks (W45, 45, 26W45 or a date like 24.11.). Partner, category and series filters apply to every tab; the address in the browser always holds the tab, week, comparison and filters, so *Copy link* shares exactly what you see.

**Several weeks summed.** Next to the week picker, *from* sums several weeks (e.g. from W45 to W48): the overview, Compare, Partners and market share then show the period added together, compared with a period of the same length (the weeks before, 4 weeks earlier, last year, or the average of the 4 periods before). Stock is what partners reported in the last week. Typing *W45-W48* into the search does the same. The link keeps it (`n=`).

**Filters and detail.** Partner and category chips work like ticks: *All* ticks every chip, a click unticks one (e.g. the e-shop) and a second click ticks it back; unticking everything means All again. Clicking a partner in a chart still focuses on that partner alone. *Detail* switches between **Master** (default: every colour on its own row) and **Basic** (colours of the same model, storage and type merged) in the runrates, compare, market share and days-of-stock views, and in each product's detail (Basic adds up all colours of the model there). The detail's partner table shows days of stock per partner and a total row.

**Days of stock by model** on the overview lists every product with stock or sales in the chosen week, sorted by name (X9 together, X10 together, Reno together) or by days, with its own category filter.

**Runrate period.** The runrate box on the overview is marked *Average* and says which weeks it averages, with a small bar per week and the average next to them. *Period* picks 2, 4, 6, 8 or 12 weeks, or any first week up to 26 weeks back; the period always ends with the chosen week. The same period is used for days of stock, the runrate tab (runrate, "vs prev" and the trend) and each product's detail, and it is kept in the link (`rw=`) and in the browser. The Excel export keeps the workbook's own 4-week formulas.

**Official prices** come from oppo.com/cz/store (`lib/oppo-prices.js`, `api/prices.js`). RRP is the crossed-out price, or the shown price when there is no discount. The store shows one price per model, which is its base version; bigger storage versions take the Standard RRP from the promotion plan. The prices give the RRP column and *Value / wk* in the runrates table, *Sell-out value* on the overview, the RRP line in each product's detail and the RRP column in the Excel mapping sheet. Each refresh keeps a log of price changes. If OPPO redesigns the store page and no prices are found, nothing is overwritten and the page says so.

**Price checker** (the *Prices* tab, `api/pricewatch.js`, `lib/pricewatch.js`) puts the price and stock of each product at Alza, Mobil Pohotovost, Hurá Mobil, iSpace and O2 next to the OPPO e-shop. It lists the price differences (with an optional threshold) and everything that's out of stock, and keeps a price history per shop.
- *Find product pages* looks for OPPO product pages on each shop: first in the shop's sitemap, otherwise through OPPO links on its home page. Pages are read from the structured data shops publish for Google and price comparators (JSON-LD, microdata, product meta tags). A page is paired with our product by EAN; pages without an EAN are paired by model, storage and type when exactly one product fits, the rest wait under *Pages to pair*. Third-party accessories ("kryt pro OPPO…") are skipped.
- **O2**'s e-shop is a Shopify store (eshop.o2.cz). Its OPPO products come from the store's OPPO collection and every product is read from Shopify's public product JSON (`/products/<handle>.js`), which carries the price, the stock and the EAN.
- Any link can also be pasted by hand in the product's detail, marked as *not sold here*, or removed. Links are only ever followed on the shop's own domain.
- *Check now* reads everything again; the daily cron does the same every morning and also searches one shop for new pages, a different one each day.
- **Prices without VAT**: the functions run in Frankfurt (`regions: ["fra1"]` in `vercel.json`; Vercel's default is Washington, D.C.), so shops see a visitor from the EU. A price the page itself labels "bez DPH" is replaced by the price with VAT shown next to it, or gets 21 % added.
- A shop that turns automatic reading away (Alza does) shows *blocks reading*; Alza's prices come from the shop sync on a Mac. Planeo, Zboží.cz and Heureka.cz are not used: Planeo refuses any automated reading (even its robots.txt), Zboží.cz does not allow taking its data without Seznam's written consent, and Heureka.cz turns the server away. Planeo's prices would need a feed or permission from Planeo.
- **Shop sync on a Mac** (`tools/shop-sync.mjs`): Alza turns the dashboard's server away (it runs in a data centre) but answers a normal internet connection, so a team member's Mac reads it once a day and sends the prices to the dashboard. Alza is read through [alza-mcp-community](https://github.com/lukabudik/alza-mcp-community), recommended by Alza for price checking; it drives a real browser on the Mac and is off unless `ALZA_MCP=1` is set. Product details carry the shelf price only, so prices with a discount code ("cena s kódem") come from its `get_deals` tool, which reads the price you pay now and the code from Alza's OPPO listings (`ALZA_LISTINGS`). That needs alza-mcp-community 0.6 or newer, which is not on npm (npx answers 404): `bash tools/install-alza-mcp.sh` downloads it from GitHub at a fixed commit, builds it and sets up its browser in `~/.oppo-sales-room/alza-mcp-community` (the Mac installer runs it when Alza is turned on), and the sync uses that copy. Without it the sync falls back to the older `alza-mcp` 0.5 from npm, which reads shelf prices only, and the log says so. While the sync keeps running, the server stops trying Alza. The Alza card says when the Mac last read it.
  - Setup (once, needs Node.js 20 to 24 and a clone of this repository): `bash tools/install-mac-sync.sh`. Node 25 and newer hang while unpacking the headless browser the Alza reader uses (Playwright 1.59 stops at "extracting archive"); with such a Node the installer uses a Node 24 or 22 from Homebrew installed next to it (`brew install node@24`), or the one in `NODE=/path/to/node`, for the browser download and the daily job. It asks for the dashboard address, the dashboard password, the upload password and whether to read Alza (it then installs alza-mcp-community), saves them to `~/.oppo-sales-room/sync.env` (readable only by you) and adds a launchd job that runs every morning at 6:40 (or when the Mac wakes up). Log: `~/.oppo-sales-room/sync.log`. Remove it with `bash tools/install-mac-sync.sh --remove`.
  - Run it by hand from the repository folder: `node tools/shop-sync.mjs` (`--only alza`, `--dry` to read without sending, `SYNC_DEBUG=1` to see everything alza-mcp-community writes).
  - Every run reports to the dashboard, also one that read nothing: the Alza card says when it ran, on which computer, how many prices it read and what went wrong ("Mac sync failing"). "Mac sync late" means no run for over 3 days: the Mac was off in the mornings, or the job is stuck. A run always ends: after three products in a row that Alza doesn't answer within 90 s it stops for the day, it closes the browser and helpers that alza-mcp-community started, and it ends itself after 90 minutes at the latest. Older versions could stay running after the browser was left open, which kept the daily job "running" and blocked every later run.
  - Updating: with a git clone, `git pull`. With a ZIP download from GitHub (a folder like `oppo-sales-room-main`), download it again, replace the folder and run `bash tools/install-mac-sync.sh` from it (it keeps the settings, restarts the job and offers a run now). Check the job with `launchctl print gui/$(id -u)/cz.oppo.sales-room.shop-sync | grep -E "state|last exit"`. The installer first stops a run that is still going, with the Alza server and browser it started, and the Alza install removes a lock that an interrupted browser download left behind ("An active lockfile is found").
  - Writes need the upload password, like publishing data.
- **Discount codes**: when a shop page says "s kódem XYZ" (with a price, an amount or a percentage off), the price with the code is used and shown with the code; the OPPO e-shop store tiles work the same way ("17 490 Kč, 19 990 Kč without, code PPRO2500"). A difference of a crown (or 0.1 % on expensive items) counts as the same price.
- **Out of stock** shows the latest stock of the same product at IRD and Setos next to each line, so it's clear whether the sell-through channel can refill it.
- **Other storage sizes**: versions of our models that we don't sell (for example 256 GB when we sell 512 GB) get their own rows, marked "not in our data". They come from shop pages that match a model we sell but not its storage. A page of a model we don't sell at all can be added under *Pages to pair* with *New product*.
- **New goods only**: used, refurbished and unpacked pieces are never compared. Mobil Pohotovost lists them under exactly the same name as new phones, so they are told apart by the link (`…-b-pouzity-p-…`, `…-zanovni-p-…`), by `itemCondition` on the page (`UsedCondition`, `RefurbishedCondition`) and by words in the name ("rozbaleno", "repasovaný", "bazar"). Such pages are skipped when searching, unpaired as soon as they are recognised (even when paired by hand) and remembered, so they are not found or paired again. A page the checker misses can be marked with *Used* in the product detail; *Remove* unpairs a page and keeps it from being paired again by itself.
- **Start over**: each shop card has *Start over*, and the header has one for every shop. It forgets the shop's links (also the ones paired by hand), prices, price history and searches, then finds the product pages and reads the prices again. Pages known to be used stay remembered, end of life stays, and starting every shop over keeps the Alza links read by the shop sync on a computer (it checks them every day). Two clicks: the first one asks.
- **End of life**: a product or a whole model family (e.g. Reno15, marked by default) can be marked as no longer sold in its detail; it then disappears from the alerts and the table (the *End of life* chip shows them).
- The OPPO e-shop price is the store price (one per model); bigger storage versions are compared with the Standard RRP from the promotion plan and marked "RRP". The OPPO product pages load the prices of the other storage versions only through the store's internal API, which the checker doesn't use.

**Download Excel** gives the team's own Runrates workbook back, updated. The workbook uploaded through the page (the one with PSI Data and Mapping) is kept as the layout (`runrates/template.xlsx`, `public/xlsx-patch.js`). On download, the dashboard compares each partner Source sheet with its own data week by week and writes only the weeks that are missing or different, in that sheet's own columns; DOS sheets, PSI Data, Mapping, colours and filters stay exactly as they are, and Excel recalculates everything when the file opens. Products that the workbook's Mapping doesn't know yet are listed after the download; the workbook's own "Kontrola nových modelů" panel shows them too, so they can be added there as before. The e-shop has no sheet in that workbook and stays in the dashboard. Without an uploaded workbook, the download falls back to a generated workbook in the same classic layout. The formulas in the workbook look up week codes as "26" + week, so a new workbook is needed for 2027.

**SP (our own Depoto stock)**: once the warehouse has stock (Depoto API or an imported export), every product's detail shows an extra row **SP** under the total in "By partner, last 6 weeks": all stock on hand in Depoto, B2C and B2B together, at the end of each week. It isn't added to the total, which stays channel stock. The warehouse keeps the last reading of each day (`runrates/warehouse.json`, the daily cron makes sure there is one); a week's SP stock is the last reading inside that week, otherwise the first one in the three days after it, so weeks before the readings started stay empty. In the Excel download SP goes into **PSI Data** as rows with Type "Warehouse", Partner "SP" and Type_1 "W/H", one per EAN with the stock in the week columns (the same model names as the other rows). W/H and not INV, because the DOS sheets add up the INV rows as channel stock. The workbook's existing rows aren't touched: SP rows from an earlier download are rewritten in place, new ones go at the end. In the generated workbook SP also fills the DOS sheets' "W/H Stock" rows.

**Market share**: the Partners tab shows each partner's share of sell-out in the chosen week and over four weeks (distributors as a share of sell-through), and a product × partner table of shares. The Compare tab shows the change in share, and the product detail shows each partner's share of that product.

## Warehouse (`/warehouse`)

Stock of the two Depoto accounts (B2C and B2B) side by side, merged by EAN (one row per SKU), with the total and an approximate retail value. Filters: search (name, EAN, code), account, product type, warehouse (when an account has more than one), on hand or available (without reserved pieces) and in stock only. The row at the bottom of the table adds up what the filters show; the cards at the top always count everything. **Export to Excel** downloads the table as it is shown.

Who can open it:

- `WAREHOUSE_PASSWORD` (Settings → Environment Variables) opens the warehouse and nothing else: the sales pages and their data answer 401 or send the browser back to `/warehouse`.
- The team password (`DASHBOARD_PASSWORD`) opens everything, the warehouse included, without the second password: **Warehouse ↗** in the sales top bar.

Where the stock comes from:

- **Depoto API** (the way to use): add a Depoto user for each account, ideally one made just for this that can only read, and set `DEPOTO_B2C_USERNAME`, `DEPOTO_B2C_PASSWORD`, `DEPOTO_B2B_USERNAME`, `DEPOTO_B2B_PASSWORD`, then redeploy. Stock is read every morning (cron `/api/warehouse`, 05:47 UTC), whenever the page opens and the saved stock is older than 10 minutes, and with **Sync with Depoto**. The default server is `https://server1.depoto.cz`; `DEPOTO_URL` changes it. The sign-in uses the OAuth client of Depoto's official PHP library; if Depoto gives you your own client, set `DEPOTO_CLIENT_ID` and `DEPOTO_CLIENT_SECRET`. If a read fails, the page shows why and keeps the last stock.
- **File import** (until the API is set up, or as a fallback): Depoto → Produkty → export, then **Import file** on the B2C or B2B card. Both accounts export a file with the same name, so the card you press decides which account it is. The page reads `Název`, `Kód`, `Ean`, `Skladem (ks)`, `V rezervaci (ks)` and `Dostupných (ks)`, and skips virtual products. With the API connected, the next sync replaces an imported file.

Retail value = pieces × the same OPPO e-shop price incl. VAT that the Prices tab shows for the model (the price checker's daily e-shop reading, then the oppo.com store price); only where the e-shop has no price, the Standard RRP from the promotion plan, marked "RRP". Opening the sales room sends those prices to the warehouse (`runrates/warehouse.json`) for every EAN of each model, and finds warehouse SKUs it doesn't know by EAN by their name (model, storage, type). They stay current as long as someone opens the dashboard now and then. SKUs with no price are counted in the cards.

Some products have no e-shop price at all: the OPPO e-shop lists only the base version of a phone (Find X10 at the 12GB/256GB price; the 512GB price loads only through the store's internal API, which isn't used), and some products aren't sold there (Watch S Air). Where the promotion plan has no Standard RRP either, click **Set price** in the table and type the price in; it's marked "manual", wins over the automatic price and stays until it's cleared (empty the field). Both passwords can do this.

Names come from Depoto, tidied up: no "OPPO", no model codes (CPH…) and region marks (EU, OEU, Europe), storage always written as 12GB/512GB.

## Updating the launch tracker (`/launch`)

Two inputs:

- `--sales`: the sales team's *OPPO X10 Series - Open Sales* workbook (sheets `X10 Series detail`, `X10 Series Total`, `X9 Ultra Source`)
- `--mars`: the Mars order export (*Export Order Detail*)

```bash
python3 tools/build_data.py \
  --sales "OPPO_X10_Series_-_Open_Sales.xlsx" \
  --mars  "Order_details_including_SKU_information_....xlsx" \
  --out public/data/sales.json --year 2026
git commit -am "Data update" && git push
```

Vercel redeploys automatically after the push. The script checks the detail sheet against the `Total` sheet and prints a warning if they differ. The dashboard's Notes section shows the same check.

New reporting periods in the detail sheet (a new date block with the same layout) are picked up automatically, and so are new partner columns. Partner names are matched in `PARTNERS` in `build_data.py`.

## Local preview

```bash
npm install
DASHBOARD_PASSWORD=test node tools/dev-server.mjs
# http://localhost:3000
```

## Notes

- Keep the repository private: `public/data/sales.json` is committed to it.
- Everything except `/login`, `/api/login`, `/api/logout`, `/fonts/*` and `/favicon.svg` requires the session cookie, including `sales.json`. The one exception is the daily cron, which may call `/api/pricewatch`, `/api/prices` and `/api/warehouse` with `Authorization: Bearer <CRON_SECRET>`. The warehouse cookie (`WAREHOUSE_PASSWORD`) opens only `/warehouse`, `/api/warehouse`, the styles and the Excel library.
- Vercel's Hobby plan is for non-commercial use. A team or company dashboard formally needs the Pro plan.
