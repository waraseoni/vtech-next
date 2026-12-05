-- Add product_name snapshot column to direct_sale_items
alter table public.direct_sale_items
  add column if not exists product_name text;

-- Backfill existing rows from product_list
update public.direct_sale_items dsi
set product_name = pl.name
from public.product_list pl
where dsi.product_id = pl.id
  and dsi.product_name is null;
