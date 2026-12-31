-- ============================================================================
-- 20261231_staff_advance_loans.sql
-- Staff advance request + admin approval + loan/EMI plan + EMI records
-- (docs/plans/staff_advance_loan_emi_plan_2026-12-31.md)
--
--   * 3 naye tables — koi purani table/column change nahi.
--   * staff_advance_requests = staff ki demand + reason + admin ka faisla.
--     Approve hone par hi advance_payments row banti hai (advance_payment_id link).
--   * staff_loans = bade advance ka EMI plan (0% interest).
--   * staff_loan_payments = mahine-wise EMI recovery record (loan_id + month unique).
--   * RLS: SELECT staff apni rows (admin/developer sab); INSERT/UPDATE/DELETE
--     ke liye koi authenticated policy NAHI → sirf service-role API routes.
--     Pattern: 20260926_staff_geofence_permit.sql.
--   * Idempotent: baar baar run safe.
--
-- Apply: Supabase SQL Editor me run karo (ek baar). Verify:
--   select table_name from information_schema.tables
--   where table_schema='public'
--     and table_name in ('staff_advance_requests','staff_loans','staff_loan_payments');
-- ============================================================================

-- ── 1) staff_advance_requests ──────────────────────────────────────────────
create table if not exists public.staff_advance_requests (
  id                 bigint generated always as identity,
  user_id            uuid not null references auth.users(id) on delete cascade,
  mechanic_id        int not null,
  amount             numeric(12,2) not null check (amount > 0),
  reason             text not null,
  needed_date        date null,
  status             text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  review_note        text null,
  reviewed_by        uuid null references auth.users(id),
  reviewed_at        timestamptz null,
  advance_payment_id int null,
  created_at         timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'staff_advance_requests_pkey'
      and conrelid = 'public.staff_advance_requests'::regclass
  ) then
    alter table only public.staff_advance_requests
      add constraint staff_advance_requests_pkey primary key (id);
  end if;
end $$;

create index if not exists staff_advance_requests_mechanic_idx
  on public.staff_advance_requests(mechanic_id, status);
create index if not exists staff_advance_requests_status_idx
  on public.staff_advance_requests(status, created_at);

-- ── 2) staff_loans ─────────────────────────────────────────────────────────
create table if not exists public.staff_loans (
  id               bigint generated always as identity,
  mechanic_id      int not null,
  request_id       bigint null references public.staff_advance_requests(id) on delete set null,
  principal_amount numeric(12,2) not null check (principal_amount > 0),
  emi_amount       numeric(12,2) not null check (emi_amount > 0),
  start_month      char(7) not null,
  status           text not null default 'active' check (status in ('active','closed','cancelled')),
  note             text null,
  created_by       uuid null references auth.users(id),
  created_at       timestamptz not null default now(),
  closed_at        timestamptz null
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'staff_loans_pkey'
      and conrelid = 'public.staff_loans'::regclass
  ) then
    alter table only public.staff_loans
      add constraint staff_loans_pkey primary key (id);
  end if;
end $$;

create index if not exists staff_loans_mechanic_idx
  on public.staff_loans(mechanic_id, status);

-- ── 3) staff_loan_payments ─────────────────────────────────────────────────
create table if not exists public.staff_loan_payments (
  id          bigint generated always as identity,
  loan_id     bigint not null references public.staff_loans(id) on delete cascade,
  mechanic_id int not null,
  month       char(7) not null,
  amount      numeric(12,2) not null check (amount > 0),
  method      text not null default 'salary' check (method in ('salary','cash')),
  note        text null,
  recorded_by uuid null references auth.users(id),
  created_at  timestamptz not null default now(),
  unique (loan_id, month)
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'staff_loan_payments_pkey'
      and conrelid = 'public.staff_loan_payments'::regclass
  ) then
    alter table only public.staff_loan_payments
      add constraint staff_loan_payments_pkey primary key (id);
  end if;
end $$;

create index if not exists staff_loan_payments_mechanic_idx
  on public.staff_loan_payments(mechanic_id, month);

-- ── 4) RLS ─────────────────────────────────────────────────────────────────
alter table public.staff_advance_requests enable row level security;
alter table public.staff_loans enable row level security;
alter table public.staff_loan_payments enable row level security;

-- Requests: staff apni row dekhe; admin/developer sab.
drop policy if exists rlslock_staff_advance_requests_read on public.staff_advance_requests;
create policy rlslock_staff_advance_requests_read on public.staff_advance_requests
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin_or_developer());

-- Loans: staff apne mechanic_id ki rows dekhe; admin/developer sab.
drop policy if exists rlslock_staff_loans_read on public.staff_loans;
create policy rlslock_staff_loans_read on public.staff_loans
  for select to authenticated
  using (
    public.is_admin_or_developer()
    or mechanic_id = (select p.mechanic_id from public.profiles p where p.id = auth.uid())
  );

-- EMI records: staff apne mechanic_id ki rows dekhe; admin/developer sab.
drop policy if exists rlslock_staff_loan_payments_read on public.staff_loan_payments;
create policy rlslock_staff_loan_payments_read on public.staff_loan_payments
  for select to authenticated
  using (
    public.is_admin_or_developer()
    or mechanic_id = (select p.mechanic_id from public.profiles p where p.id = auth.uid())
  );

-- Writes: sirf service-role API routes (authenticated ke liye koi write policy nahi).
grant all on table public.staff_advance_requests to anon;
grant all on table public.staff_advance_requests to authenticated;
grant all on table public.staff_advance_requests to service_role;
grant all on table public.staff_loans to anon;
grant all on table public.staff_loans to authenticated;
grant all on table public.staff_loans to service_role;
grant all on table public.staff_loan_payments to anon;
grant all on table public.staff_loan_payments to authenticated;
grant all on table public.staff_loan_payments to service_role;

grant usage on sequence public.staff_advance_requests_id_seq to anon, authenticated, service_role;
grant usage on sequence public.staff_loans_id_seq to anon, authenticated, service_role;
grant usage on sequence public.staff_loan_payments_id_seq to anon, authenticated, service_role;

-- ── 5) Reload PostgREST schema cache ───────────────────────────────────────
notify pgrst, 'reload schema';

-- ── 6) Report ──────────────────────────────────────────────────────────────
select table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name in ('staff_advance_requests','staff_loans','staff_loan_payments')
order by table_name, ordinal_position;
