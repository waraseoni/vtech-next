-- 20270102_po_item_estimate.sql
-- Internal-only per-item estimated unit cost (last purchase cost basis).

alter table public.purchase_order_items
  add column if not exists estimated_unit_cost numeric(12,2) not null default 0;

comment on column public.purchase_order_items.estimated_unit_cost is
  'Internal-only approximate per-item unit cost at PO creation. Never share with supplier.';