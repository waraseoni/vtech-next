-- ═══════════════════════════════════════════════════════════════════════════
-- Fix: expense delete -> linked recurring bill reopen
--
-- 20261203_recurring_expenses.sql ka delete trigger AFTER DELETE tha, lekin
-- expense_bill_list.expense_id par FK `ON DELETE SET NULL` pehle expense_id ko
-- NULL kar deta tha. Isliye trigger ka `WHERE expense_id = old.id` match nahi
-- hota tha aur bill "paid" + expense_id NULL (inconsistent) reh jata tha.
--
-- Fix: BEFORE DELETE trigger. Trigger bill ko pending/clear karta hai, phir FK
-- ko match nahi milta (expense_id already null) — safe.
--
-- Idempotent. Test DB par apply karein; live DB par bina confirmation nahi.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.sync_expense_bill_from_expense()
returns trigger
language plpgsql
security definer
set search_path to public
as $$
begin
  if tg_op = 'DELETE' then
    update public.expense_bill_list
       set status = 'pending',
           paid_amount = null,
           paid_on = null,
           paid_at = null,
           paid_by = null,
           expense_id = null,
           updated_at = now()
     where expense_id = old.id;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    update public.expense_bill_list
       set paid_amount = new.amount,
           paid_on = new.date_created::date,
           updated_at = now()
     where expense_id = new.id;
    return new;
  end if;

  return null;
end;
$$;

drop trigger if exists expense_list_sync_bill_delete on public.expense_list;
create trigger expense_list_sync_bill_delete
  before delete on public.expense_list
  for each row execute function public.sync_expense_bill_from_expense();

notify pgrst, 'reload schema';
