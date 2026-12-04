-- ═══════════════════════════════════════════════════════════════════════════
-- 20261204_purchase_order_freight_payer.sql
--
-- Supplier khata / ledger ke liye freight ownership.
--
--   purchase_orders.expenses       = PO-level freight/handling/packing amount
--   purchase_orders.freight_paid_by = 'us'       → humne direct pay kiya
--                                     'supplier' → supplier ne pay kiya, isliye
--                                                  wo amount supplier due me
--                                                  add hogi.
--
-- Default 'us' rakha gaya hai taaki purane POs ka behaviour na badle
-- (pehle expenses supplier due me include nahi hote the).
--
-- Idempotent → repeat run safe. Apply: Supabase SQL Editor.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.purchase_orders
  add column if not exists freight_paid_by text not null default 'us';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'purchase_orders_freight_paid_by_check'
      and conrelid = 'public.purchase_orders'::regclass
  ) then
    alter table only public.purchase_orders
      add constraint purchase_orders_freight_paid_by_check
      check (freight_paid_by in ('us', 'supplier'));
  end if;
end $$;

notify pgrst, 'reload schema';
