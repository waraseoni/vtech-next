-- 20270101_po_internal_estimate.sql
-- Internal-only approximate PO estimate persisted on the PO header.
-- Supplier-facing print/WhatsApp remain quantity-only.

alter table public.purchase_orders
  add column if not exists estimated_total numeric(15,2) not null default 0;

comment on column public.purchase_orders.estimated_total is
  'Internal-only approximate estimate (last purchase cost x qty + internal expenses). Never share with supplier.';