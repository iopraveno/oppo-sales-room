# OPPO CZ sales room - Find X10 Series

Internal launch dashboard behind a shared password. It's a static site with a small password gate, hosted on Vercel.

- `public/` - the dashboard (`index.html`, `app.js`, `styles.css`), login page, fonts, d3
- `public/data/sales.json` - the only data file, built from the two Excel sources (no customer names or contacts)
- `middleware.js`, `api/login.js`, `api/logout.js`, `lib/auth.js` - password gate
- `tools/build_data.py` - turns the Excel files into `sales.json`
- `tools/dev-server.mjs` - local preview that behaves like Vercel

## One-time setup

1. **GitHub**: create a **private** repository (e.g. `oppo-sales-room`) and push this folder to it.
2. **Vercel**: Add New → Project → import that repository. Framework preset: *Other*. Leave the build command empty. The output directory comes from `vercel.json` (`public`).
3. **Password**: in the project, go to Settings → Environment Variables and add `DASHBOARD_PASSWORD` with a long password for Production (and Preview if you use it). Redeploy once after adding it.
4. Open the project URL. You get the login page, and after the password the dashboard. The session lasts 30 days.

Changing `DASHBOARD_PASSWORD` (plus a redeploy) logs everyone out.

## Updating the numbers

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
- Everything except `/login`, `/api/login`, `/api/logout`, `/fonts/*` and `/favicon.svg` requires the session cookie, including `sales.json`.
- Vercel's Hobby plan is for non-commercial use. A team or company dashboard formally needs the Pro plan.
