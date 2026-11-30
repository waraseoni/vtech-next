-- ═══════════════════════════════════════════════════════════════════════════
-- Step C — Payment allocations (dedicated release)
--
-- client_payments  = cash event (kitna paisa aaya)
-- payment_allocations = bill adjustment (us paisa ka kis job/sale se hisaab hua)
--
-- Additive + idempotent. Live DB par manually apply mat karein — migration CI
-- aur test DB (.env.local) se hi verify karein. `.env.local.vtech` live DB hai.
--
-- NOTE: app business credit = amount + discount (client-due.ts / money tests).
-- DB ka generated `net_amount` column (amount - discount) is se alag hai;
-- isliye RPC kabhi net_amount me insert nahi karta aur cap amount+discount par
-- lagata hai, taaki balance formula bilkul unchanged rahe.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1) Enum ───────────────────────────────────────────────────────────────
do $$ begin
  if not exists (
    select 1 from pg_type
    where typname = 'payment_allocation_source_type'
      and typnamespace = 'public'::regnamespace
  ) then
    create type public.payment_allocation_source_type as enum ('job', 'sale');
  end if;
end $$;

-- ── 2) Table + constraints + indexes ──────────────────────────────────────
create table if not exists public.payment_allocations (
  id          bigint generated always as identity,
  payment_id  integer not null references public.client_payments(id) on delete cascade,
  source_type public.payment_allocation_source_type not null,
  source_id   bigint not null,
  source_code text,
  amount      numeric(10,2) not null,
  created_by  uuid,
  created_at  timestamptz not null default now(),
  updated_by  uuid,
  updated_at  timestamptz not null default now()
);

do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'payment_allocations_pkey'
      and conrelid = 'public.payment_allocations'::regclass
  ) then
    alter table only public.payment_allocations
      add constraint payment_allocations_pkey primary key (id);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'payment_allocations_amount_ck'
      and conrelid = 'public.payment_allocations'::regclass
  ) then
    alter table only public.payment_allocations
      add constraint payment_allocations_amount_ck check (amount > 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'payment_allocations_source_ck'
      and conrelid = 'public.payment_allocations'::regclass
  ) then
    alter table only public.payment_allocations
      add constraint payment_allocations_source_ck check (source_id > 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'payment_allocations_source_uniq'
      and conrelid = 'public.payment_allocations'::regclass
  ) then
    alter table only public.payment_allocations
      add constraint payment_allocations_source_uniq unique (payment_id, source_type, source_id);
  end if;
end $$;

create index if not exists payment_allocations_payment_idx
  on public.payment_allocations (payment_id);

create index if not exists payment_allocations_source_idx
  on public.payment_allocations (source_type, source_id);

-- ── 3) updated_at touch ───────────────────────────────────────────────────
create or replace function public.touch_payment_allocations()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  if auth.uid() is not null then
    new.updated_by = auth.uid();
  end if;
  return new;
end;
$$;

drop trigger if exists payment_allocations_touch on public.payment_allocations;
create trigger payment_allocations_touch
  before update on public.payment_allocations
  for each row execute function public.touch_payment_allocations();

-- ── 4) Role helpers ───────────────────────────────────────────────────────
create or replace function public.is_admin_or_developer()
returns boolean language sql security definer stable set search_path to public as $$
  select coalesce((select role from public.profiles where id = auth.uid()), '')
         in ('admin', 'developer');
$$;

-- ── 5) RLS ────────────────────────────────────────────────────────────────
alter table public.payment_allocations enable row level security;

drop policy if exists payment_allocations_select on public.payment_allocations;
create policy payment_allocations_select on public.payment_allocations
  for select to authenticated
  using (
    public.is_frontend_staff()
    or exists (
      select 1 from public.client_payments p
      where p.id = payment_id
        and p.client_id = public.get_my_client_id()
    )
  );

drop policy if exists payment_allocations_insert on public.payment_allocations;
create policy payment_allocations_insert on public.payment_allocations
  for insert to authenticated
  with check (public.is_frontend_staff());

drop policy if exists payment_allocations_update on public.payment_allocations;
create policy payment_allocations_update on public.payment_allocations
  for update to authenticated
  using (public.is_admin_or_developer())
  with check (public.is_admin_or_developer());

drop policy if exists payment_allocations_delete on public.payment_allocations;
create policy payment_allocations_delete on public.payment_allocations
  for delete to authenticated
  using (public.is_admin_or_developer());

-- ── 6) Atomic create RPC (security invoker — RLS/auth.uid() apply) ──────
create or replace function public.record_payment_with_allocations(
  p_client_id   integer,
  p_amount      numeric,
  p_discount    numeric,
  p_payment_date date,
  p_payment_mode public.payment_mode_type,
  p_payment_type public.payment_type_type,
  p_remarks     text,
  p_allocations jsonb
) returns integer
language plpgsql security invoker set search_path to public as $$
declare
  v_payment_id integer;
  v_credit numeric;
  v_total numeric := 0;
  v_alloc record;
  v_source_code text;
  v_legacy_job_id text;
  v_legacy_bill_no text;
  v_user_id integer;
begin
  if not public.is_frontend_staff() then
    raise exception 'permission denied: staff access required' using errcode = '42501';
  end if;
  if p_client_id is null or not exists (select 1 from public.client_list where id = p_client_id) then
    raise exception 'invalid client_id' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'amount must be positive' using errcode = '22023';
  end if;
  if coalesce(p_discount, 0) < 0 then
    raise exception 'discount cannot be negative' using errcode = '22023';
  end if;

  -- App-wide business credit. Generated net_amount is intentionally not used.
  v_credit := p_amount + coalesce(p_discount, 0);

  if p_allocations is null then
    p_allocations := '[]'::jsonb;
  end if;
  if jsonb_typeof(p_allocations) <> 'array' then
    raise exception 'allocations must be an array' using errcode = '22023';
  end if;

  if exists (
    select 1 from (
      select elem->>'sourceType' as st, elem->>'sourceId' as sid, count(*) as n
      from jsonb_array_elements(p_allocations) elem
      group by 1, 2
      having count(*) > 1
    ) d
  ) then
    raise exception 'duplicate allocation source' using errcode = '22023';
  end if;

  for v_alloc in
    select
      elem->>'sourceType' as source_type,
      nullif(elem->>'sourceId', '')::bigint as source_id,
      nullif(elem->>'amount', '')::numeric as amount
    from jsonb_array_elements(p_allocations) elem
  loop
    if v_alloc.source_type not in ('job', 'sale') then
      raise exception 'source_type must be job or sale' using errcode = '22023';
    end if;
    if v_alloc.source_id is null or v_alloc.source_id <= 0 then
      raise exception 'invalid allocation source_id' using errcode = '22023';
    end if;
    if v_alloc.amount is null or v_alloc.amount <= 0 then
      raise exception 'allocation amount must be positive' using errcode = '22023';
    end if;

    v_total := v_total + v_alloc.amount;

    if v_alloc.source_type = 'job' then
      select t.job_id into v_source_code
      from public.transaction_list t
      where t.id = v_alloc.source_id
        and t.client_name = p_client_id::text
        and coalesce(t.del_status, 0) = 0;
      if not found then
        raise exception 'job does not belong to this client' using errcode = '22023';
      end if;
      if v_legacy_job_id is null then v_legacy_job_id := v_source_code; end if;
    else
      select s.sale_code into v_source_code
      from public.direct_sales s
      where s.id = v_alloc.source_id
        and s.client_id = p_client_id;
      if not found then
        raise exception 'sale does not belong to this client' using errcode = '22023';
      end if;
      if v_legacy_bill_no is null then v_legacy_bill_no := v_source_code; end if;
    end if;
  end loop;

  if v_total > v_credit then
    raise exception 'allocation total exceeds payment credit' using errcode = '22023';
  end if;

  insert into public.client_payments (
    client_id, job_id, bill_no, payment_date, amount, discount,
    payment_mode, payment_type, remarks
  ) values (
    p_client_id, v_legacy_job_id, v_legacy_bill_no, p_payment_date, p_amount,
    coalesce(p_discount, 0), p_payment_mode, coalesce(p_payment_type, 'Full'::public.payment_type_type),
    nullif(trim(p_remarks), '')
  ) returning id into v_payment_id;

  for v_alloc in
    select
      elem->>'sourceType' as source_type,
      (elem->>'sourceId')::bigint as source_id,
      (elem->>'amount')::numeric as amount
    from jsonb_array_elements(p_allocations) elem
  loop
    if v_alloc.source_type = 'job' then
      select t.job_id into v_source_code from public.transaction_list t where t.id = v_alloc.source_id;
    else
      select s.sale_code into v_source_code from public.direct_sales s where s.id = v_alloc.source_id;
    end if;

    insert into public.payment_allocations (
      payment_id, source_type, source_id, source_code, amount, created_by
    ) values (
      v_payment_id,
      v_alloc.source_type::public.payment_allocation_source_type,
      v_alloc.source_id,
      v_source_code,
      v_alloc.amount,
      auth.uid()
    );
  end loop;

  select coalesce((select mechanic_id from public.profiles where id = auth.uid()), 0) into v_user_id;
  insert into public.activity_logs (user_id, action, module, meta_id, details, date_created)
  values (
    v_user_id,
    'Added Client Payment',
    'Clients',
    v_payment_id::text,
    format(
      'Client #%s | Rs.%s (%s, %s) | allocations: %s | %s',
      p_client_id, v_credit::text, p_payment_mode::text, p_payment_type::text,
      v_total::text, coalesce(nullif(trim(p_remarks), ''), 'no remarks')
    ),
    now()
  );

  return v_payment_id;
end;
$$;

-- ── 7) Admin/developer reconciliation RPC (old -> new audit) ─────────────
create or replace function public.update_payment_allocations(
  p_payment_id integer,
  p_allocations jsonb,
  p_reason text
) returns void
language plpgsql security invoker set search_path to public as $$
declare
  v_client_id integer;
  v_credit numeric;
  v_total numeric := 0;
  v_alloc record;
  v_source_code text;
  v_old jsonb;
  v_new jsonb;
  v_user_id integer;
begin
  if not public.is_admin_or_developer() then
    raise exception 'permission denied: admin or developer required' using errcode = '42501';
  end if;
  if p_reason is null or trim(p_reason) = '' then
    raise exception 'reason is required' using errcode = '22023';
  end if;
  if not exists (select 1 from public.client_payments where id = p_payment_id) then
    raise exception 'payment not found' using errcode = '22023';
  end if;

  select client_id, amount + coalesce(discount, 0)
  into v_client_id, v_credit
  from public.client_payments where id = p_payment_id;

  if p_allocations is null then
    p_allocations := '[]'::jsonb;
  end if;
  if jsonb_typeof(p_allocations) <> 'array' then
    raise exception 'allocations must be an array' using errcode = '22023';
  end if;

  if exists (
    select 1 from (
      select elem->>'sourceType' as st, elem->>'sourceId' as sid, count(*) as n
      from jsonb_array_elements(p_allocations) elem
      group by 1, 2
      having count(*) > 1
    ) d
  ) then
    raise exception 'duplicate allocation source' using errcode = '22023';
  end if;

  for v_alloc in
    select
      elem->>'sourceType' as source_type,
      nullif(elem->>'sourceId', '')::bigint as source_id,
      nullif(elem->>'amount', '')::numeric as amount
    from jsonb_array_elements(p_allocations) elem
  loop
    if v_alloc.source_type not in ('job', 'sale') then
      raise exception 'source_type must be job or sale' using errcode = '22023';
    end if;
    if v_alloc.source_id is null or v_alloc.source_id <= 0 then
      raise exception 'invalid allocation source_id' using errcode = '22023';
    end if;
    if v_alloc.amount is null or v_alloc.amount <= 0 then
      raise exception 'allocation amount must be positive' using errcode = '22023';
    end if;
    v_total := v_total + v_alloc.amount;

    if v_alloc.source_type = 'job' then
      if not exists (
        select 1 from public.transaction_list t
        where t.id = v_alloc.source_id
          and t.client_name = v_client_id::text
          and coalesce(t.del_status, 0) = 0
      ) then
        raise exception 'job does not belong to this client' using errcode = '22023';
      end if;
    elsif not exists (
      select 1 from public.direct_sales s
      where s.id = v_alloc.source_id and s.client_id = v_client_id
    ) then
      raise exception 'sale does not belong to this client' using errcode = '22023';
    end if;
  end loop;

  if v_total > v_credit then
    raise exception 'allocation total exceeds payment credit' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'sourceType', source_type,
    'sourceId', source_id,
    'sourceCode', source_code,
    'amount', amount
  ) order by source_type, source_id), '[]'::jsonb)
  into v_old
  from public.payment_allocations where payment_id = p_payment_id;

  delete from public.payment_allocations where payment_id = p_payment_id;

  for v_alloc in
    select
      elem->>'sourceType' as source_type,
      (elem->>'sourceId')::bigint as source_id,
      (elem->>'amount')::numeric as amount
    from jsonb_array_elements(p_allocations) elem
  loop
    if v_alloc.source_type = 'job' then
      select t.job_id into v_source_code from public.transaction_list t where t.id = v_alloc.source_id;
    else
      select s.sale_code into v_source_code from public.direct_sales s where s.id = v_alloc.source_id;
    end if;

    insert into public.payment_allocations (
      payment_id, source_type, source_id, source_code, amount, created_by
    ) values (
      p_payment_id,
      v_alloc.source_type::public.payment_allocation_source_type,
      v_alloc.source_id,
      v_source_code,
      v_alloc.amount,
      auth.uid()
    );
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object(
    'sourceType', source_type,
    'sourceId', source_id,
    'sourceCode', source_code,
    'amount', amount
  ) order by source_type, source_id), '[]'::jsonb)
  into v_new
  from public.payment_allocations where payment_id = p_payment_id;

  select coalesce((select mechanic_id from public.profiles where id = auth.uid()), 0) into v_user_id;
  insert into public.activity_logs (user_id, action, module, meta_id, details, date_created)
  values (
    v_user_id,
    'Reconciled Payment Allocations',
    'Clients',
    p_payment_id::text,
    format('Reason: %s | old: %s | new: %s', trim(p_reason), v_old::text, v_new::text),
    now()
  );
end;
$$;

-- ── 8) Grants (RPCs: authenticated only; no anon write path) ──────────────
grant select, insert, update, delete on table public.payment_allocations to authenticated;
grant select on table public.payment_allocations to anon;
grant all on table public.payment_allocations to service_role;
grant usage, select on sequence public.payment_allocations_id_seq to authenticated, service_role;

revoke all on function public.record_payment_with_allocations(
  integer, numeric, numeric, date, public.payment_mode_type,
  public.payment_type_type, text, jsonb
) from public, anon;
grant execute on function public.record_payment_with_allocations(
  integer, numeric, numeric, date, public.payment_mode_type,
  public.payment_type_type, text, jsonb
) to authenticated, service_role;

revoke all on function public.update_payment_allocations(integer, jsonb, text)
  from public, anon;
grant execute on function public.update_payment_allocations(integer, jsonb, text)
  to authenticated, service_role;

-- ── 9) Insert-only backfill (purana data overwrite/delete nahi) ───────────
-- job_id ya bill_no wale legacy payments ke liye ek allocation row. Ambiguous
-- (dono refs) rows ka default job allocation hai aur report me review ke liye
-- list honge. loan_id wale rows Phase 1 me bilkul touch nahi hote.
insert into public.payment_allocations (
  payment_id, source_type, source_id, source_code, amount, created_by
)
select
  p.id,
  'job'::public.payment_allocation_source_type,
  t.id,
  p.job_id,
  p.amount + coalesce(p.discount, 0),
  null
from public.client_payments p
join public.transaction_list t
  on t.job_id = p.job_id
 and t.client_name = p.client_id::text
 and coalesce(t.del_status, 0) = 0
where p.job_id is not null
  and p.loan_id is null
  and p.amount + coalesce(p.discount, 0) > 0
  and not exists (
    select 1 from public.payment_allocations a where a.payment_id = p.id
  )
on conflict (payment_id, source_type, source_id) do nothing;

insert into public.payment_allocations (
  payment_id, source_type, source_id, source_code, amount, created_by
)
select
  p.id,
  'sale'::public.payment_allocation_source_type,
  s.id,
  p.bill_no,
  p.amount + coalesce(p.discount, 0),
  null
from public.client_payments p
join public.direct_sales s
  on s.sale_code = p.bill_no
 and s.client_id = p.client_id
where p.job_id is null
  and p.bill_no is not null
  and p.loan_id is null
  and p.amount + coalesce(p.discount, 0) > 0
  and not exists (
    select 1 from public.payment_allocations a where a.payment_id = p.id
  )
on conflict (payment_id, source_type, source_id) do nothing;

notify pgrst, 'reload schema';
