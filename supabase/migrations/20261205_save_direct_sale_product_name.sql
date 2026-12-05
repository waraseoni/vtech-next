-- Update save_direct_sale RPC to persist product_name snapshot in direct_sale_items
create or replace function public.save_direct_sale(
    p_sale_id            integer default null,
    p_sale_code          text    default null,
    p_client_id          integer default null,
    p_mechanic_id        integer default null,
    p_payment_mode       text    default null,
    p_remarks            text    default null,
    p_last_edited_by     integer default null,
    p_last_edited_by_name text   default null,
    p_items              jsonb   default null
) returns integer
language plpgsql
security invoker
set search_path to public
as $$
declare
  v_id    integer;
  v_item  jsonb;
  v_total numeric(15,2) := 0;
  v_now   timestamp := (now() at time zone 'Asia/Kolkata');
begin
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Sale me kam se kam ek item chahiye.'
      using errcode = '22023';
  end if;

  if p_sale_id is null then
    if p_sale_code is null or btrim(p_sale_code) = '' then
      raise exception 'Naye sale ke liye sale_code zaroori hai.'
        using errcode = '22023';
    end if;

    insert into public.direct_sales (
      sale_code, client_id, mechanic_id, total_amount, payment_mode,
      remarks, last_edited_by, last_edited_by_name, last_edited_date,
      date_created
    ) values (
      btrim(p_sale_code), p_client_id, p_mechanic_id, 0, coalesce(p_payment_mode, 'Cash'),
      nullif(btrim(coalesce(p_remarks, '')), ''), p_last_edited_by,
      p_last_edited_by_name, v_now, v_now
    )
    returning id into v_id;
  else
    update public.direct_sales set
      client_id           = p_client_id,
      mechanic_id         = p_mechanic_id,
      payment_mode        = coalesce(p_payment_mode, 'Cash'),
      remarks             = nullif(btrim(coalesce(p_remarks, '')), ''),
      last_edited_by      = p_last_edited_by,
      last_edited_by_name = p_last_edited_by_name,
      last_edited_date    = v_now
    where id = p_sale_id
    returning id into v_id;

    if v_id is null then
      raise exception 'Sale #% nahi mila — edit nahi ho sakta.', p_sale_id
        using errcode = 'P0002';
    end if;

    delete from public.direct_sale_items where sale_id = p_sale_id;
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    insert into public.direct_sale_items (sale_id, product_id, product_name, qty, price)
    values (
      v_id,
      nullif(btrim(coalesce(v_item->>'product_id', '')), '')::integer,
      nullif(btrim(coalesce(v_item->>'product_name', '')), ''),
      (v_item->>'qty')::integer,
      coalesce((v_item->>'price')::numeric, 0)
    );
  end loop;

  select coalesce(sum(i.qty * i.price), 0) into v_total
  from public.direct_sale_items i
  where i.sale_id = v_id;

  update public.direct_sales set total_amount = v_total where id = v_id;

  return v_id;
end;
$$;

grant execute on function public.save_direct_sale(
  integer, text, integer, integer, text, text, integer, text, jsonb
) to authenticated;
