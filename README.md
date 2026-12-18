# EB Monthly Cost Dashboard

Upload the TWD **Bill Download** dump (.xlsx) → the site matches bills by **CA no. (Consumer ID)**, splits short / long bills by days into months, runs the checks, and saves everything so the whole team sees the same numbers.

* Hosting: **Netlify** (free) — static site, no build step.
* Database + login: **Supabase** (free) — Postgres + email/password sign-in.
* The Excel file is read inside the browser. Only the bill fields needed are saved (no PDFs, no full dump).

Open `index.html` with no keys in `config.js` and it runs in **demo mode** (no login, nothing saved) — handy to try it first.

---

## One-time setup (≈15 minutes)

### 1. Supabase (database + login)
1. Go to https://supabase.com → sign up → **New project** (any name, e.g. `eb-dashboard`, region **Mumbai (ap-south-1)**, set a DB password you keep safe).
2. Left menu **SQL Editor** → **New query** → paste everything from `supabase_setup.sql` → **Run**. You should see "Success".
3. **Authentication → Sign In / Providers** (or *Providers → Email*): keep Email on, and turn **off "Allow new users to sign up"** so only people you add can get in.
4. **Authentication → Users → Add user → Create new user**: enter email + password for each person (tick *Auto confirm user*).
5. **Project Settings → API** (or *Data API*): copy the **Project URL** and the **anon public** key.

### 2. Put the keys in the site
Open `config.js` and paste them:
```js
window.EB_CONFIG = {
  SUPABASE_URL: 'https://xxxxxxxx.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOi...',
};
```
The anon key is meant to be public — the database only answers signed-in users (row level security in the SQL).

### 2b. Supabase blocked on your network?
Many Indian networks (Jio, Airtel, ACT, some office firewalls) block `*.supabase.co`. The site never calls it from the browser: it calls `/sb/…` on your Netlify site and Netlify forwards it (see `netlify.toml`). So:
- In `netlify.toml`, replace `YOUR-PROJECT-REF` with your project id (the part before `.supabase.co`).
- Users only need the Netlify link to work.
- For the one-time Supabase setup (steps 1–5), if supabase.com won't open, use mobile hotspot / home Wi-Fi, or set DNS to 1.1.1.1.

### 3. Netlify (hosting)
Easiest: https://app.netlify.com/drop → drag the whole **site folder** (the one with `index.html`) onto the page. You get a link like `https://something.netlify.app`.
Rename it under *Site configuration → Change site name*. To update later, open the site → **Deploys** → drag the folder again.

(Or put the folder in a GitHub repo and "Import from Git" in Netlify — publish directory `.`, no build command.)

---

## Monthly use
1. **Store master** (first time, then whenever stores change): Store master tab → *Bulk update from Excel* — one row per consumer no. with Region, City, Store Name, Store Code, Project Code, Launch date, Launch Month, Closed date, Store owned by/Franchise/inhouse, Store Type, Standalone Co-located, Meter count, Cycle, EB Board Name / Landlord Name, Billing done in KWH/KVAH, Consumer No., MF, Load As per Agreement, Sanctioned Load (+ optional Store Status, EB Scope, Status Since, FR Monthly Amount, Remarks). Matched on Store Code; only columns in the file change, blank cells keep the old value; RAW EB works as it is. Or *+ Add store* / click a store to edit. Fields: store code, name, region, city, status (+ “since” date for Dark Mode / Temp Closed), EB scope (Zepto / LL reimbursement / Information NA / Franchise / Power NA (on DG)), store type, ownership, launch date, closed date, FR monthly amount, consumer nos (one per meter → meter count).
2. **Dump**: Upload → drop BillDetails .xlsx → check preview → Save. Re-uploading overlapping dates is safe.
3. **LL bills & manual**: add landlord bills (period from/to, amount, units, link), FR reimbursement for a month, or mark a store Power NA (on DG) for a month. One by one or bulk via the template.
4. **Dashboard**: total EB by month (actual / estimate / FR), bill status, region trend, ₹/unit, top stores, EB scope and city split, live store count. Click bars to drill.
5. **New months appear by themselves** — when a month starts it is added as a column; months whose bills are still coming show “bills pending”, and the KPI cards use the latest month with most bills in.
6. **Downloads**: complete workbook (summary, store status, store-month detail, store × month final/actual/units, all corrected bills, manual entries, store master) or one month (summary + store-wise + bills with the amount/units that fall in that month). Filters apply.
7. **RAW EB check**: upload the RAW EB sheet → bill-by-bill comparison with the dump (match / amount differs / dates differ / missing in dump / missing in RAW EB), click to list, export.
8. **Monthly summary**: your bill summary format, month on month, with filters (region, city, status, EB scope, store type). Click any number → stores behind it → click a store → month-wise detail, every bill with charges and PDF link.
9. **Checks** before sharing.

## Backdated bills
A dump with older bills (even months before anything uploaded so far) is fine: the bills are saved, the months are added on the left automatically, their cost goes to the right months, and any estimate for those days is replaced by the actual. A revised bill for the same consumer no. and same closing date replaces the older one (latest uploaded wins).

## Upgrading from an earlier version
Run `supabase_setup.sql` again — it only adds what is missing.

## Upgrading from v1
Run the new `supabase_setup.sql` again (it adds the new tables/columns and removes the old `eb_stores` table), replace the site files on Netlify (keep your `config.js`), then upload the store master.

## How the numbers are worked out
| Step | Rule |
|---|---|
| Match | Consumer ID ↔ store master consumer nos (leading zeros ignored). Several meters per store are added together. |
| Period | Previous Reading Date → Current Reading Date. Fallbacks: Expense Period → Current Reading Date − Days of Bill → month(s) before Bill Month (“period assumed”). Swapped dates corrected. |
| Amount | Amount Before Due Date (= RAW EB Total Charges); arrears / credit balance → Current Bill Amount. A bill above ₹25/unit **and** over 2.5× the CA’s usual daily cost is taken as usual daily cost × days (listed in Checks). |
| Day-wise split (default) | Cost per day × days in each month — every day lands in its own month, even 1 day. “RAW EB style” toggle keeps a normal 27–35-day bill wholly in its main month. |
| Missing days | Live Zepto / LL / Information NA stores: city-wise average full-month bill ÷ days × days with no bill (no bill at all, short bill, gap). City needs ≥2 fully billed stores, else region, else all-India; latest month without averages uses the previous month’s. Launch month with no bill: + ₹30,000 (setting). Replaced automatically when the bill arrives. |
| Franchise | FR monthly amount (store master) or FR manual entry, when there is no bill. Pro-rata in launch / close month. |
| Power NA (on DG) | no estimate. |
| Status per month | from launch date, closed date, status-since date. Only live days are estimated. |
| Bills received | each whole bill counted in the month holding most of its days (Total Amount Received / Units Billed / charges rows). |
| Control | sum of months = sum of bills (Checks → Control total). |

## Files
| File | What |
|---|---|
| `index.html`, `app.js` | the dashboard |
| `engine.js` | all calculation rules (one place to change logic) |
| `config.js` | your Supabase URL + key |
| `supabase_setup.sql` | tables (bills, store, meter, manual, uploads) + security, run once |
| `vendor/` | SheetJS, Chart.js, supabase-js (bundled, no CDN needed) |

Free-tier notes: Supabase pauses a free project after ~1 week with no visits — open the Supabase dashboard and click *Restore* if the site stops loading data. 500 MB database is enough for many years of bills (~10k rows ≈ 5 MB).
