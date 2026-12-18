-- EB Monthly Cost Dashboard v2 — run once in Supabase → SQL Editor → New query → Run.
-- Safe to run again (creates only what is missing).

create table if not exists public.eb_uploads (
  id bigserial primary key, file_name text, uploaded_by text, uploaded_at timestamptz not null default now(),
  rows_read integer, bills_saved integer, skipped integer, total_amount numeric
);

-- one row per bill from the dump; key = CA | period from | period to | bill no (re-upload overwrites, never duplicates)
create table if not exists public.eb_bills (
  key text primary key, ca text not null, site_id text, branch_name text, board text, state text, bill_no text,
  bill_month date, issue_date date, period_from date not null, period_to date not null, days integer, period_src text,
  units numeric, abdd numeric, current_amt numeric, arrear numeric, uploaded_on date, pdf_link text, bill_flags text,
  energy numeric, fixed numeric, pf_penalty numeric, late_fee numeric, excess_load numeric, tod numeric, asd numeric, fuel numeric, duty numeric,
  upload_id bigint references public.eb_uploads(id) on delete set null,
  updated_at timestamptz not null default now()
);
-- v1 → v2 upgrade: add the charge columns if the table already existed
alter table public.eb_bills add column if not exists energy numeric;
alter table public.eb_bills add column if not exists fixed numeric;
alter table public.eb_bills add column if not exists pf_penalty numeric;
alter table public.eb_bills add column if not exists late_fee numeric;
alter table public.eb_bills add column if not exists excess_load numeric;
alter table public.eb_bills add column if not exists tod numeric;
alter table public.eb_bills add column if not exists asd numeric;
alter table public.eb_bills add column if not exists fuel numeric;
alter table public.eb_bills add column if not exists duty numeric;
create index if not exists eb_bills_ca_idx on public.eb_bills (ca);
create index if not exists eb_bills_upload_idx on public.eb_bills (upload_id);

-- store master: one row per store
create table if not exists public.eb_store (
  store_code text primary key, store_name text, region text, city text,
  status text,            -- Live / Upcoming / Dark Mode / Temp Closed / Perm. Closed
  status_since date,      -- for Dark Mode / Temp Closed
  eb_scope text,          -- Zepto / LL reimbursement / Information NA / Franchise / Power NA (on DG)
  store_type text, ownership text, launch_date date, closed_date date, fr_amount numeric, remarks text,
  updated_at timestamptz not null default now()
);

-- v3: more store-master columns (bulk update from Excel)
alter table public.eb_store add column if not exists project_code text;
alter table public.eb_store add column if not exists launch_month date;
alter table public.eb_store add column if not exists colocation text;      -- Standalone / Co-located
alter table public.eb_store add column if not exists meter_count integer;  -- as per records (checked against consumer nos)

-- meters: consumer no (CA) → store. ca = CA without leading zeros (matching key)
create table if not exists public.eb_meter (
  ca text primary key, ca_raw text, store_code text not null references public.eb_store(store_code) on delete cascade
);
alter table public.eb_meter add column if not exists cycle text;
alter table public.eb_meter add column if not exists eb_board text;          -- EB board name / landlord name
alter table public.eb_meter add column if not exists billing_unit text;      -- KWH / KVAH
alter table public.eb_meter add column if not exists mf numeric;
alter table public.eb_meter add column if not exists load_agreement text;
alter table public.eb_meter add column if not exists sanctioned_load text;
create index if not exists eb_meter_store_idx on public.eb_meter (store_code);

-- manual entries: LL / landlord bills not in the dump, FR reimbursement, Power NA months
create table if not exists public.eb_manual (
  id bigserial primary key,
  entry_type text not null,   -- ll_bill / other_bill / fr / power_na
  store_code text not null, ca text, period_from date, period_to date, month date,
  amount numeric, units numeric, link text, remarks text,
  created_by text, created_at timestamptz not null default now()
);

-- v1 table no longer used (store master moved to eb_store + eb_meter)
drop table if exists public.eb_stores;

create or replace function public.eb_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists eb_bills_touch on public.eb_bills;
create trigger eb_bills_touch before update on public.eb_bills for each row execute function public.eb_touch();
drop trigger if exists eb_store_touch on public.eb_store;
create trigger eb_store_touch before update on public.eb_store for each row execute function public.eb_touch();

-- Security: only signed-in users can read or change anything.
do $$
declare t text;
begin
  foreach t in array array['eb_uploads','eb_bills','eb_store','eb_meter','eb_manual'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "signed-in full access" on public.%I', t);
    execute format('create policy "signed-in full access" on public.%I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;
