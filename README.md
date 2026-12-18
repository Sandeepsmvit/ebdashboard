# EB Monthly Cost Dashboard

Upload the TWD **Bill Download** dump (.xlsx) → bills are matched to stores by **CA no. (Consumer ID)**, every day's cost goes into its own month, missing days are estimated, checks run, and everything is saved so the whole team sees the same numbers.

* Everything runs on **Netlify** (free): the website, the login and the data (Netlify Blobs). No other service — the browser only talks to your own `*.netlify.app` link, so office networks that block Supabase etc. are not a problem.
* The Excel file is read inside the browser; only the bill fields needed are saved.

---

## Put it live (≈10 minutes)

1. **Netlify account** — go to https://app.netlify.com and sign up / log in with GitHub.
2. **Import the repo** — *Add new site* → *Import an existing project* → *GitHub* → pick **ebdashboard**.
   Branch `main`, **Build command: empty**, **Publish directory: `.`**, Functions directory: `netlify/functions` (already set in `netlify.toml`). Click **Deploy**.
3. **First admin login** — *Site configuration* → *Environment variables* → *Add a variable*:
   * `EB_ADMIN_EMAIL` = your email
   * `EB_ADMIN_PASSWORD` = a password (8+ characters)
   Then *Deploys* → *Trigger deploy* → *Deploy site* so it picks them up.
4. **Rename the link** — *Site configuration* → *Change site name* (e.g. `zepto-eb-dashboard` → `https://zepto-eb-dashboard.netlify.app`).
5. **Sign in** with that email + password. Go to *Upload & settings* → **Change my password**, then **Add user** for each colleague (email + temporary password, role User or Admin).
6. **Load data** — *Store master* → *Bulk update from Excel* → drop the **Store RAW** file (the 28 store columns, .xlsx / .csv / tab-separated .txt — `Store RAW dump.xlsx` is ready), then *Upload & settings* → drop the BillDetails dump → *Save*. *Download Store RAW dump* gives the same 28 columns (+ EB Scope) back for editing.

Every push to `main` on GitHub redeploys the site automatically; the data stays.

**Run it on your laptop instead** (optional): `npm install` then `node dev-server.mjs` → http://localhost:8888 (login `admin@local` / `changeme123`, data in `.data/`). Opening `index.html` directly runs a demo that saves nothing.

### Security
* Passwords are stored hashed; a login token lasts 7 days; 8 wrong passwords lock that email for 15 minutes.
* Removing a user or changing a password signs that user out everywhere.
* All data calls need a signed-in user. Only admins can add / remove users.
* The admin from the environment variables is created once; changing the variables later does not change an existing password (use *Change my password* or have another admin reset it).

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
| `netlify/functions/api.mjs` | login, users and data storage (Netlify Function + Netlify Blobs) |
| `netlify.toml`, `package.json` | Netlify settings |
| `dev-server.mjs` | run the same thing on your own computer |
| `config.js` | `FORCE_DEMO` switch only — nothing to fill in |
| `vendor/` | SheetJS, Chart.js (bundled, no CDN needed) |

Data is kept as JSON documents: one per bill month (`bills/2026-11` …) plus `stores`, `meters`, `manual`, `uploads`. Two people saving the same document at the same moment is detected and retried, never silently overwritten.
