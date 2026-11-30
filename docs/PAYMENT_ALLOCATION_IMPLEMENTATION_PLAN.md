# Payment Allocation System — Implementation Plan

**Date:** 29 Nov 2026  
**Status:** **PLAN ONLY — payment implementation abhi nahi. Owner-approved sequencing: pehle nav/menu/commit → phir low-risk fixes → phir Phase 1.**  
**Findings + comparison + recommendation:** [`docs/PAYMENT_ALLOCATION_FINDINGS.md`](./PAYMENT_ALLOCATION_FINDINGS.md) (section 11)

> Ye plan owner ke saath hui discussion ka final crystallised version hai.  
> Code/migration/DB/AI-context changes **tabhi** shuru honge jab owner “implement karo” kahega.  
> Is commit me sirf nav/menu/perf + ye do docs hain; payment code/migration isme **nahi** hai.  
> Payment implementation ke liye commit/push tabhi hoga jab owner final OK dega.

---

## 0. Locked decisions

| #   | Decision                                      | Value                                                        |
| --- | --------------------------------------------- | ------------------------------------------------------------ |
| 1   | Nayi payment me allocation kaun karega        | **Staff**                                                    |
| 2   | Existing allocation edit/unlink kaun karega   | **Admin + developer**, server-side enforce                   |
| 3   | Ek payment kitne sources se link ho sakta hai | **Multiple**                                                 |
| 4   | Allowed source types (Phase 1)                | **`job` + `sale` only**                                      |
| 5   | Loan handling                                 | **Alag `collect-emi` flow**; mixed loan+job nahi             |
| 6   | Unallocated amount                            | **On account / Advance**                                     |
| 7   | Job `status=3 Paid`                           | Allocation-backed “settle” flow; **silent auto-change nahi** |
| 8   | WhatsApp mapping `3 → delivered`              | **Touch nahi karna**                                         |
| 9   | Balance formula                               | **Unchanged**                                                |
| 10  | Purana data                                   | **Backfill insert-only**; koi delete/overwrite nahi          |

### 0.1 Owner-approved sequencing (29 Nov 2026)

Poora fayde/nuksan comparison aur meri recommendation [`PAYMENT_ALLOCATION_FINDINGS.md` section 11](./PAYMENT_ALLOCATION_FINDINGS.md#11-implement-vs-no-implement-comparison--owner-recommendation) me save hai. Owner ne wahi sequencing accept kiya:

1. **A (abhi):** pending nav/menu/perf + docs commit.
2. **B (alag chhota change — implementation complete, gates pending):** dropdown filter hataana, enum verify/align, add-payment loan option, payment-create audit log, AI prompt sync — bina schema change. Detail: [`PAYMENT_ALLOCATION_FINDINGS.md` section 12](./PAYMENT_ALLOCATION_FINDINGS.md#12-step-b-execution-log-29-nov-2026-owner-approved). Loan badge client view me pehle se tha, verify kiya gaya.
3. **C (dedicated release):** ye poora Phase 1 plan — migration, RPC/API, UI, admin reconcile, Paid settle flow, AI sync, QA matrix.
4. **D (future):** loan allocations + canonical FK + mixed split.

Isliye neeche diya gaya task order **execution order nahi**, balki Phase 1 ka **implementation blueprint** hai. Step B pehle hoga, uske baad Step C.

---

## 1. Architecture

### 1.1 Concept split

```text
client_payments        = cash event  (kitna paisa aaya, kab, kaise)
payment_allocations    = bill adjustment (us paisa ka kis job/sale se adjustment hua)
```

### 1.2 Table spec (additive)

Proposed migration: `supabase/migrations/20261129_payment_allocations.sql`

```sql
create type public.payment_allocation_source_type as enum ('job', 'sale');

create table if not exists public.payment_allocations (
  id             bigint generated always as identity primary key,
  payment_id     integer not null references public.client_payments(id) on delete cascade,
  source_type    public.payment_allocation_source_type not null,
  source_id      bigint not null,           -- transaction_list.id | direct_sales.id
  source_code    text,                      -- job_id / sale_code snapshot (legacy readable)
  amount         numeric(10,2) not null check (amount > 0),
  created_by     uuid,
  created_at     timestamptz not null default now(),
  updated_by     uuid,
  updated_at     timestamptz not null default now()
);

create index if not exists payment_allocations_payment_idx
  on public.payment_allocations (payment_id);

create index if not exists payment_allocations_source_idx
  on public.payment_allocations (source_type, source_id);
```

### 1.3 Validation rules (server-side, RPC me)

1. `sum(amount) <= payment.amount + payment.discount` (`net_amount` generated column padho, insert mat karo).
2. Har allocation ka source usi client ka hona chahiye:
   - job → `transaction_list.client_name = String(payment.client_id)`
   - sale → `direct_sales.client_id = payment.client_id`
3. Negative/zero allocation block.
4. `source_type='job'` me `source_id` canonical `transaction_list.id`; display ke liye `source_code = job_id`.
5. `source_type='sale'` me `source_id = direct_sales.id`; `source_code = sale_code`.
6. Over-allocation block, under-allocation allowed → “On account”.
7. Same payment par do allocation rows same `(source_type, source_id)` rakhein to merge ya reject — UI me duplicate row nahi, par DB-level unique constraint bhi recommended:

```sql
unique (payment_id, source_type, source_id)
```

### 1.4 RLS

Role helper naya banana padega (currently `public.is_frontend_staff()` hai, admin/developer helper nahi mila):

```sql
create or replace function public.is_admin_or_developer()
returns boolean language sql stable as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('admin','developer')
  );
$$;
```

Policies (idempotent `drop if exists` ke saath):

| Operation | Role                                                                         |
| --------- | ---------------------------------------------------------------------------- |
| SELECT    | staff OR client who owns parent payment                                      |
| INSERT    | `is_frontend_staff()` (staff new payment ke saath allocation bana sakta hai) |
| UPDATE    | `is_admin_or_developer()`                                                    |
| DELETE    | `is_admin_or_developer()`                                                    |

> UI hide karna supplementary hai; asli enforcement DB + server API me.

### 1.5 Atomic write RPC

Browser se multi-table transaction possible nahi. Isliye:

```text
record_payment_with_allocations(
  p_client_id, p_amount, p_discount, p_payment_date,
  p_payment_mode, p_payment_type, p_remarks,
  p_allocations jsonb
) → payment_id
```

- `security invoker` — RLS apply hoti hai, service-role bypass nahi.
- Payment insert + allocation inserts + optional status-3 settle + audit log ek hi call me.
- API route: `POST /api/payments`.

Admin reconciliation:

```text
update_payment_allocations(
  p_payment_id, p_allocations jsonb, p_reason text
)
```

- Role check `is_admin_or_developer()`
- Old → new snapshot ko `activity_logs` me audit karega
- API route: `PATCH /api/admin/payments/[id]/allocations`

---

## 2. Backfill (purane data ke liye)

Sirf **insert** — koi payment update/delete nahi.

| Purana row                         | Backfill action                                                                                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `job_id` not null                  | 1 job allocation, `amount = net_amount`; `source_code = job_id`; `source_id` resolve karo `transaction_list.job_id` + client se; match na ho to `source_id` null mark + review report |
| `bill_no` not null, `job_id` null  | 1 sale allocation, `source_code = bill_no`; `source_id` resolve `direct_sales.sale_code` + client se                                                                                  |
| `loan_id` not null                 | **Backfill nahi** — legacy column se chalta rehta hai (Phase 1 loan allocations me nahi)                                                                                              |
| `job_id` + `bill_no` dono not null | Auto-guess nahi — `needs_review` report me daalo; default sirf job allocation                                                                                                         |
| Koi ref nahi                       | Koi allocation nahi — “On account”                                                                                                                                                    |

Backfill report: `docs/reports/payment_allocation_backfill_2026-11-30.md` (implementation waqt generate kiya gaya), jisme unresolved/ambiguous rows ki list ho.

**Verification query (implementation ke baad chalani):**

```sql
select
  count(*) filter (where job_id is not null and not exists (
    select 1 from payment_allocations a
    where a.payment_id = p.id and a.source_type = 'job'
  )) as missing_job_backfill,
  count(*) filter (where bill_no is not null and job_id is null and not exists (
    select 1 from payment_allocations a
    where a.payment_id = p.id and a.source_type = 'sale'
  )) as missing_sale_backfill
from client_payments p;
```

Dono `0` hona chahiye (ambiguous rows review ke baad).

---

## 3. Derived payment state (pure helper)

Naya pure module: `src/lib/payment-allocation.ts`

```ts
type BillPaymentState =
  | "unpaid" // allocated = 0
  | "partial" // 0 < allocated < billed
  | "paid" // allocated = billed (1 paisa tolerance)
  | "advance"; // allocated > billed

type PaymentAllocationState =
  | "on_account" // koi allocation nahi
  | "fully_allocated"
  | "partially_allocated";
```

Rules:

- Paise-safe compare: `Math.abs(allocated - billed) <= 0.01` → `paid`.
- overpay block nahi — `advance` badge.
- Job status `3` se payment state derive **mat** karna; allocations se derive karna.
- Legacy job jiska status 3 hai par allocation nahi → UI me `Paid (legacy/manual)` + admin reconcile CTA.

---

## 4. UX spec

### 4.1 Add-payment page

`src/app/clients/[id]/add-payment/page.tsx`

**Changes:**

- `.not("status","in","(4,5)")` hataana — saari jobs.
- Job option label: `job_id · code · item · ₹amount · status · remaining`.
- Searchable combobox (native `<select>` replace), 50 recent + type-to-search.
- Reference control: `[On account] [Job] [Sale]` (Phase 1 me Loan nahi).
- New section **“Adjust against bills”** with rows:

```text
[ ] Job #28201   Bill ₹5,000   Received ₹2,000   Remaining ₹3,000   [ ₹3,000 ] [Full settle]
[ ] Sale S-104   Bill ₹1,500   Received ₹0       Remaining ₹1,500   [ ₹1,500 ] [Full settle]
```

- Summary:

```text
Payment ₹6,000
→ Job #28201 ₹3,000
→ Sale S-104 ₹1,500
→ On account ₹1,500
```

**Acceptance:**

- Staff multi-allocation save kar sakta hai.
- Sum > net → save block + inline error.
- Sum < net → “On account” automatically shown, valid.
- `net_amount` payload me nahi bheja jata.

### 4.2 Job view

`src/app/jobs/[id]/view/page.tsx`

- “Record Payment” modal source prefilled → allocation auto-set to that job.
- Modal me dikhe: `Bill ₹X · Received ₹Y · Remaining ₹Z`.
- Job status modal me “Paid” selected par:
  - fully settled → direct status 3
  - nahi → “Settle bill” drawer, allocation prefilled, save ke baad status 3
  - cancel → status unchanged
- Payment state badge alag (emerald “Paid” money badge) workflow badge ke saath.
- Fully settle hone par non-blocking prompt: “Status Paid mark karein?” — Yes/No.

### 4.3 Direct sale view

`src/app/direct-sales/[id]/view/page.tsx`

- Naya “Record Payment” button.
- Modal same pattern, source `sale` prefilled.
- Save: `bill_no = sale_code`, allocation `source_type='sale'`, `source_id=sale.id`.
- Sale par payment state badge dikhana.

### 4.4 Client view

`src/app/clients/[id]/view/page.tsx`

- Naya tab **“Bills & Adjustments”**:

| Bill | Total | Received | Remaining | State |
| ---- | ----: | -------: | --------: | ----- |

- Payment rows me chips: `[Job #28201 ₹3,000] [Sale S-104 ₹1,500]`.
- Loan payment tab me `LN-xxxxx` badge bhi dikhana.
- Reconcile / Unlink button sirf tab dikhe jab role `admin` ya `developer` ho (server-provided role flag se).
- Existing amount/date/mode/type/bill_no edit staff ke liye wahi rahe.

### 4.5 Global payments

`src/app/payments/components/PaymentsPageInner.tsx`

- Form me allocation picker (add-payment jaisa).
- Table me reference chips column.
- `server-payments.ts :: PaymentRow` type me `allocations` field add karna.
- Receipt/print me breakdown lines.

### 4.6 Client portal

`src/app/api/client/payments/route.ts`

- `.select()` me `bill_no` add karna (abhi nahi hai) taaki client ko sale reference dikhe.
- Naya field: `allocations` (read-only) — client apne payments ka breakdown dekh sake.

---

## 5. `status=3 Paid` integration rules

| Situation                                                  | Expected behaviour                                                             |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------ |
| User status modal me “Paid” chunta hai, bill fully settled | Status 3 set, audit log                                                        |
| User “Paid” chunta hai, bill partially/na paid             | Settle drawer khule; allocation save ke baad status 3                          |
| Payment se bill fully settle hua, status 3 nahi            | Prompt “Mark Paid?” (non-blocking)                                             |
| Status 3 hai, allocation nahi (legacy)                     | Badge `Paid (legacy/manual)` + admin reconcile CTA                             |
| Status 3 → 4/5 transition                                  | Puran behaviour same; payment state alag dikhta rahe                           |
| WhatsApp template                                          | `3 → whatsapp_status_delivered` **unchanged**                                  |
| Balance formula                                            | `status=5` hi billed — unchanged                                               |
| Stale alert                                                | Purana 2/3 fallback rahe; naya signal `paid + not delivered 7+ din` add karein |
| Completed count                                            | Purana 2/3/5 count unchanged; alag `paid_from_allocations` metric add karein   |

**Kabhi nahi:** allocation se status 3 ko silently set/clear karna. Isse WhatsApp, stale alerts aur reports affect hote hain.

---

## 6. API contract

### `POST /api/payments` (staff)

```json
{
  "clientId": 12,
  "amount": 6000,
  "discount": 0,
  "paymentDate": "2026-11-29",
  "paymentMode": "UPI",
  "paymentType": "Partial",
  "remarks": "Partial settlement",
  "allocations": [
    { "sourceType": "job", "sourceId": 101, "amount": 3000 },
    { "sourceType": "job", "sourceId": 105, "amount": 1500 },
    { "sourceType": "sale", "sourceId": 77, "amount": 1500 }
  ]
}
```

Response: `{ paymentId, netAmount, unallocated }`.

### `PATCH /api/admin/payments/[id]/allocations` (admin + developer)

```json
{
  "reason": "Wrong job linked at entry",
  "allocations": [
    { "sourceType": "job", "sourceId": 101, "amount": 2500 },
    { "sourceType": "sale", "sourceId": 77, "amount": 3500 }
  ]
}
```

Rules:

- Role check server-side (`is_admin_or_developer()`), 403 otherwise.
- Old → new snapshot audit.
- Over-allocation block.
- Same client invariant.

---

## 7. AGENTS.md compliance checklist

### Schema change = backup/restore update

- [ ] `docs/backup_restore_contract.md` me `payment_allocations` columns declare karo
- [ ] `src/lib/backupRestore.ts` FK-first order: `client_payments` → `payment_allocations`
- [ ] `src/app/backup/page.tsx` static fallback/converter lists sync
- [ ] Purana backup naye schema par restore me naye table preserve ho (already fixed pattern follow)
- [ ] `npm run verify:data`

### Project change = AI context update

Naya concept `payment_state` aur `payment_allocations` AI ko batana padega:

- [ ] `src/lib/gemini-tools.ts :: buildSystemPrompt()` me naya fact:
  - `3=Paid` manual status
  - payment state allocations se derived
  - allocation sirf job/sale (Phase 1)
- [ ] `geminiTools` tool description + parameter description me `payment_state`
- [ ] `executeGeminiTool()` affected `.select()`/`.or()`/`.eq()` clauses
- [ ] Naya searchable/filter key hone se 5 surfaces sync:
  1. `jobSearchFilter()`
  2. navbar search (`useNavbarSearch.ts`)
  3. public tracker `/api/public/job-status`
  4. `get_jobs_stats()` RPC
  5. AI executor
- [ ] `src/lib/gemini-tools.test.ts` me prompt + schema + query clause clamp
- [ ] Focused test: `npx vitest run src/lib/gemini-tools.test.ts`

---

## 8. Files to touch (implementation waqt)

**New**

- `supabase/migrations/20261129_payment_allocations.sql`
- `supabase/migrations/20261129_payment_allocations_backfill.sql` (ya same file me DO block)
- `src/lib/payment-allocation.ts`
- `src/lib/payment-allocation.test.ts`
- `src/app/api/payments/route.ts`
- `src/app/api/admin/payments/[id]/allocations/route.ts`
- `docs/reports/payment_allocation_backfill_2026-11-30.md`

**Modified**

- `docs/backup_restore_contract.md`
- `src/lib/backupRestore.ts`
- `src/app/backup/page.tsx`
- `src/app/clients/clientActionQueries.ts`
- `src/app/clients/clientDetailQueries.ts`
- `src/lib/server-payments.ts`
- `src/app/clients/[id]/add-payment/page.tsx`
- `src/app/clients/[id]/view/page.tsx`
- `src/app/jobs/[id]/view/page.tsx`
- `src/app/jobs/JobsBody.tsx`
- `src/app/direct-sales/[id]/view/page.tsx`
- `src/app/payments/components/PaymentsPageInner.tsx`
- `src/app/api/client/payments/route.ts`
- `src/lib/gemini-tools.ts`
- `src/lib/gemini-tools.test.ts`
- `src/lib/dashboard-shared.ts` / `src/lib/status-colors.ts` (sirf naya payment-state helper import, labels same)
- `src/app/jobs/jobListQueries.ts` (payment filter + refined stale signal)

---

## 9. Ordered task breakdown

1. **Enum sanity check (pehla step)** — live DB me `payment_mode_type` / `payment_type_type` verify karo; `Credit Card` / `Loan EMI` mismatch fix karo ya UI options align karo.
2. **Migration + RLS + helper + indexes** — additive, idempotent.
3. **Backfill + report** — insert-only; ambiguous rows flag.
4. **Backup contract sync** — `verify:data` green.
5. **Pure helper + unit tests** — `payment-allocation.ts`.
6. **RPC + API routes** — `record_payment_with_allocations`, `update_payment_allocations`, audit.
7. **Add-payment UX** — sab jobs, searchable picker, allocation rows.
8. **Job view** — prefilled allocation, payment badge, Paid-status settle flow.
9. **Sale view** — naya record-payment flow.
10. **Client view** — Bills tab, chips, admin reconcile gate.
11. **Global payments + portal** — picker, chips, `bill_no`/allocations read.
12. **AI context sync** — 5 surfaces + test.
13. **Full gates + manual QA** — niche.

---

## 10. Test plan

### Unit

- `derivePaymentState` — unpaid / partial / paid(0.01 tolerance) / advance
- over-allocation validation
- backfill mapping (job / sale / loan / ambiguous / empty ref)
- role matrix helper (`is_admin_or_developer` equivalent in TS tests)

### Integration / contract

- `npm run verify:data`
- `npx vitest run src/lib/gemini-tools.test.ts`
- Existing money-logic tests (`client-due.test.ts`, `money-logic.integration.test.ts`) — balance unchanged证明

### Manual QA matrix

| Case                                     | Expected                                 |
| ---------------------------------------- | ---------------------------------------- |
| Staff creates payment with 3 allocations | Save, chips, balance unchanged           |
| Sum > net                                | Blocked with inline error                |
| Sum < net                                | “On account” shown                       |
| Job view payment                         | Job auto-allocated, badge updates        |
| Sale view payment                        | Sale auto-allocated via `bill_no`        |
| EMI payment                              | `loan_id` set, allocations empty         |
| Staff tries reconcile existing           | 403                                      |
| Admin/developer reconciles               | Audit old→new                            |
| Legacy status 3 no allocation            | `Paid (legacy/manual)` badge             |
| Mark Paid with partial allocation        | Settle drawer, cancel = no status change |
| Client portal                            | Sale ref + allocation breakdown visible  |
| Backup/restore                           | `payment_allocations` preserved          |

---

## 11. Gates

```powershell
npm run verify:data
npm run typecheck
npx eslint <changed files>
npx prettier --check --end-of-line auto <changed files>
git diff --check
npx vitest run src/lib/gemini-tools.test.ts
npm run build
```

Commit/push sirf owner confirmation ke baad.

---

## 12. Risks & mitigations

| Risk                                        | Mitigation                                                               |
| ------------------------------------------- | ------------------------------------------------------------------------ |
| Status 3 auto-change galat WhatsApp bhej de | Silent change nahi; explicit settle + prompt; template mapping untouched |
| Mixed loan payment balance toot jaye        | Phase 1 me loan allocations banned; alag EMI flow                        |
| Purana ambiguous data galat allocate ho     | Auto-guess nahi; review report                                           |
| Staff UI chhupa kar DB se edit kare         | RLS update/delete admin+developer only                                   |
| `net_amount` generated column insert error  | RPC/payload me kabhi bheja hi nahi                                       |
| Enum mismatch write fail                    | Step 1 me live verify + fix                                              |
| Backfill report node skip ho                | Verification query 0 honi chahiye                                        |
| AI purani jaankari par jawab de             | 5-surface sync + contract test                                           |

---

## 13. Definition of done

- [ ] Saari jobs dropdown me dikhti hain (delivered sahit)
- [ ] Ek payment multiple job/sale allocations ke saath save hota hai
- [ ] Job/sale view se payment auto-linked
- [ ] Client view me bill-wise remaining
- [ ] Reconcile/unlink sirf admin+developer, server-side enforce, audit
- [ ] Status 3 Paid meaningful par non-destructive
- [ ] Loan flow aur balance formula unchanged
- [ ] Backup contract + AI context sync
- [ ] Saare gates green
- [ ] Owner confirmation ke baad hi commit/push

---

## 14. Phase 2 (abhi nahi)

- Loan bhi `payment_allocations` me lana → saare balance readers + AI prompt update
- `reference_type + reference_id` canonical model ya `job_ref_id` / `sale_id` FK
- Ek payment ka split across loan + job + sale
- Purane text columns ka gradual sunset

---

_End of plan. Implementation abhi shuru nahi karna._
