-- ============================================================================
-- 20261231_staff_loan_prepayments.sql
-- Staff loan prepayment (lump-sum) support — staff_loan_payments.kind
--
--   * Ek loan me ek month me EMI + ek prepayment dono ho sakte hain.
--     Isliye purana UNIQUE (loan_id, month) hata kar
--     UNIQUE (loan_id, month, kind) banaya jata hai.
--   * kind: 'emi' (default, existing rows) | 'prepayment' (lump-sum wapsi).
--   * Koi naya table nahi, koi purana data change nahi (existing rows 'emi').
--   * Idempotent: baar baar run safe.
--
-- Apply: Supabase SQL Editor me run karo (ek baar). Verify:
--   select column_name, data_type from information_schema.columns
--   where table_schema='public' and table_name='staff_loan_payments' and column_name='kind';
-- ============================================================================

alter table public.staff_loan_payments
  add column if not exists kind text not null default 'emi';

alter table public.staff_loan_payments
  drop constraint if exists staff_loan_payments_kind_check;
alter table public.staff_loan_payments
  add constraint staff_loan_payments_kind_check check (kind in ('emi','prepayment'));

-- Purana unique (loan_id, month) hatao (constraint ya index, dono safe).
alter table public.staff_loan_payments
  drop constraint if exists staff_loan_payments_loan_id_month_key;
drop index if exists public.staff_loan_payments_loan_id_month_idx;

alter table public.staff_loan_payments
  drop constraint if exists staff_loan_payments_loan_id_month_kind_key;
alter table public.staff_loan_payments
  add constraint staff_loan_payments_loan_id_month_kind_key unique (loan_id, month, kind);

create index if not exists staff_loan_payments_loan_kind_idx
  on public.staff_loan_payments(loan_id, kind);

notify pgrst, 'reload schema';

select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'staff_loan_payments'
order by ordinal_position;
