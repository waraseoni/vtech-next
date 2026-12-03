-- ═══════════════════════════════════════════════════════════════════════════
-- Recurring expense ↔ expense_list linking safety
--
-- Shop expense form se pending recurring bill link karne par wahi atomic
-- `record_expense_bill_payment` RPC chalti hai. Ye migration ensure karti hai
-- ki ek actual expense row do recurring bills ko settle na kare.
--
-- Additive + idempotent. Live DB par manually apply mat karein.
-- ═══════════════════════════════════════════════════════════════════════════

-- Purana non-unique index replace karo. Partial unique index NULL rows ko
-- allow karta hai (normal/ad-hoc expenses), par ek expense_id sirf ek bill me.
drop index if exists public.expense_bill_list_expense_idx;

create unique index if not exists expense_bill_list_expense_uniq
  on public.expense_bill_list (expense_id)
  where expense_id is not null;

notify pgrst, 'reload schema';
