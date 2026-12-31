# Staff Advance Request, Admin Approval, Loan/EMI aur Staff Ledger — Expert Advice + Plan (2026-12-31)

**Status:** DRAFT — plan only, koi code/DB change nahi hua. Owner ke OK par phase-wise implement hoga.
**User demand:** Staff advance ki demand software se maange (reason ke saath) → admin approve kare → payment ke baad staff ke advance/expenses me add ho → bada advance loan banana, monthly EMI se wapsi → staff ko uski vartman sthiti (ledger) dikhe.

---

## 1. Aaj kya hai (codebase facts)

| Cheez                           | Kahan                                                                         | Kya hota hai                                                                                                                                                                                                                                                                                       |
| ------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Advance payment record          | `advance_payments` (id, mechanic_id, amount, date_paid, reason, date_created) | Har paisa jo staff ko diya jata hai — advance, **salary payout bhi yahin insert hota hai** (`SalaryPageInner.handlePayout`, `ExpensesPageInner.saveStaffPayment`, `/advance` page, `mechanics/[id]` detail page)                                                                                   |
| Salary formula                  | `SalaryPageInner`, `server-salary.ts`, `print-salary`, ledger seeds           | `oldBalance = pichhle mahine tak earned + commission − advance`; `netTotal = oldBalance + earnedCurr + commCurr − advCurr`                                                                                                                                                                         |
| Matlab                          | —                                                                             | Staff ko diya gaya har paisa "advance" column me paid maana jata hai. Earned se zyada paid ho gaya to `netTotal` negative = **staff par baaki (recover karna hai)**, jo agle mahine `oldBalance` me carry hota hai. Ye already loan jaisa kaam karta hai — bas schedule/EMI ka koi record nahi hai |
| Advance page                    | `/advance`                                                                    | Admin/staff sirf entry add/edit/delete karta hai. Koi request/approval state nahi                                                                                                                                                                                                                  |
| Expenses me staff payout        | `/expenses` → `advance_payments` tab                                          | Wahi records dikhte hain. `expense_list` me alag se dalne par **double count** hoga                                                                                                                                                                                                                |
| Staff ledger (admin dekhta hai) | `/mechanics/[id]/ledger`, `/mechanics/ledger/[id]`, `/mechanics/[id]` detail  | Read-only earned/commission/advance per day. Staff ke liye apna page nahi                                                                                                                                                                                                                          |
| Profile mapping                 | `profiles.mechanic_id`                                                        | Staff login → `mechanic_list.id` ka mapping already hai                                                                                                                                                                                                                                            |
| Approval + RLS pattern          | `staff_geofence_permit` migration + `/api/admin/geofence-permit`              | Service-role API route (`requireAdmin`), browser read-only RLS — isi pattern ko follow karenge                                                                                                                                                                                                     |
| Geofence write gate             | `src/lib/viewOnly.tsx`, `lib/writeGuard.ts`                                   | Staff office ke bahar (permit ke bina) koi write nahi kar sakta — request submit par bhi yahi lagega                                                                                                                                                                                               |
| Backup/restore rule             | `AGENTS.md`, `docs/backup_restore_contract.md`                                | Naya table/column = usi kaam me contract + `backupRestore.ts` + `backupSchema.ts` + backup page lists + converter update + `npm run verify:data`                                                                                                                                                   |
| AI rule                         | `AGENTS.md`, `src/lib/gemini-tools.ts`                                        | Naya workflow/table/route = `buildSystemPrompt()` + tool descriptions update + `gemini-tools.test.ts`                                                                                                                                                                                              |

**Formula ka nichod:** Advance dena = cash out. Staff ki kamai = credit. Isliye "advance chukana" ka matlab naya paisa lena nahi, balki **aane wali salary se uski recovery** hai. EMI ka matlab hai us recovery ka ek fixed monthly plan aur uska record.

---

## 2. Expert advice (best practice) — kya karna chahiye aur kya nahi

1. **Advance ko `expense_list` me alag se na dalein.** Advance/salary payout pehle se `advance_payments` me hai aur Expenses page usi ko dikhata hai. `expense_list` me bhi dalne se ek hi paisa do jagah expense ginega. P&L me salary expense tabhi ginti hai jab kamai hoti hai (earned), payment nahi — isliye existing model sahi hai, use na chhedein.
2. **EMI ko dusri baar deduct na karein.** Salary formula pehle hi earned − advance karta hai. Agar EMI ki alag se negative entry `advance_payments` me dalein to double deduction ho jayega. Sahi tarika: EMI = **recovery plan + record** jo existing outstanding (negative balance) ke upar chalta hai, aur salary page/slip par dikhta hai.
3. **Naya "request" state purane data me na milayein.** Request/approval alag table me rakhein. Approve hone par hi ek normal `advance_payments` row bane aur usme request ka link (id) save ho. Isse purani reports/print/salary logic bilkul untouched rehti hai, aur reject/pending request kabhi paisa nahi ban sakti.
4. **Ek hi approve step rakhein: "Approve & Pay".** Chhote shop me approval aur cash dena saath hi hota hai. Do state (approved → paid) se sirf confusion aur latakti requests badhti hain. Approve karte waqt date (default aaj) aur amount confirm ho, usi me `advance_payments` insert ho.
5. **Staff khud approve nahi kar sakta.** Requests sirf service-role API route se likhein (staff = apni request, admin/developer = sab). Browser RLS: staff sirf apni rows `SELECT` kar sake. Admin apna hi request bhi na bana sake to bhi theek (admin direct entry kar sakta hai).
6. **Loan auto-convert na karein, admin ko hint dikhayein.** Jab outstanding ek mahine ki salary se zyada ho jaye (ya admin khud chahe) to approve/pay karte waqt checkbox "Loan / EMI plan banao" dikhe. Default EMI = outstanding ÷ 3–6 mahine, lekin **EMI ≤ 25–30% of monthly salary** wale rule se suggest ho. Interest **0%** rakhein — ye staff welfare hai, lending business nahi. Simple rakhein.
7. **EMI policy:** Har mahine recovery = `min(EMI, us mahine ki available kamai)` — kabhi salary negative na ho. Agar kamai kam hai to jitna bana utna recover, baaki outstanding aage carry. Ye aaj ke formula jaisa hi hai, bas ab schedule/remaining installments dikhenge. Agar aap "sirf EMI hi kaatein, zyada nahi" (cap) chahte hain, wo alag decision hai (neeche Q3) — default recommend nahi, kyunki usse staff ka udhaar lamba khinchta hai.
8. **Ek hi balance helper banayein.** Balance/outstanding/EMI ka math ek pure lib (`src/lib/staff-ledger.ts`) me ho, jise salary page, advance page, staff self page aur print use karein. Abhi formula codebase me kai jagah copy hai — naya copy na banayein.
9. **Tomso/golden rule:** purane `advance_payments` rows/edit/delete na chhedein. Loan plan sirf naya data hai.
10. **Staff ledger = sirf dikhana, koi edit nahi.** Staff khud apni kamai/advance/loan/EMI aur "ab meri sthiti" dekhe aur print kar sake. Admin ke liye wahi page "view as staff" ke liye khul sakta hai.
11. **Audit + geofence:** request submit, approve, reject, loan create, EMI record — sab `logActivity` me (module `Mechanics`) aur staff writes existing geofence guard se hi chalein. Request submit ke liye bhi `CanWrite` rakhein.
12. **Backup/restore aur AI:** naye 3 tables par `AGENTS.md` ke dono golden rules lagenge (contract + restore order + prompt). Migration user Supabase SQL Editor me apply karega (jaise pichhli migrations).

---

## 3. Proposed design

### 3.1 Naye tables (3) — sab additive, purane me koi change nahi

```sql
-- 1) Staff advance ki demand + admin ka faisla
create table if not exists public.staff_advance_requests (
  id                 bigint generated always as identity primary key,
  user_id            uuid not null references auth.users(id) on delete cascade, -- jisne maanga
  mechanic_id        int  not null,             -- staff (mechanic_list.id)
  amount             numeric(12,2) not null check (amount > 0),
  reason             text not null,             -- zaroori: kyun chahiye
  needed_date        date null,                 -- kab chahiye (optional)
  status             text not null default 'pending'
                     check (status in ('pending','approved','rejected','cancelled')),
  review_note        text,                      -- admin ka note / reject reason
  reviewed_by        uuid references auth.users(id),
  reviewed_at        timestamptz,
  advance_payment_id int null,                  -- approve hone par bani advance_payments.id
  created_at         timestamptz not null default now()
);
create index ... on staff_advance_requests(mechanic_id, status);
create index ... on staff_advance_requests(status, created_at);

-- 2) Loan / EMI plan (bade advance par)
create table if not exists public.staff_loans (
  id              bigint generated always as identity primary key,
  mechanic_id     int not null,
  request_id      bigint null references staff_advance_requests(id) on delete set null,
  principal_amount numeric(12,2) not null check (principal_amount > 0),
  emi_amount       numeric(12,2) not null check (emi_amount > 0),
  start_month      char(7) not null,             -- 'YYYY-MM' (IST)
  status           text not null default 'active' check (status in ('active','closed','cancelled')),
  note             text,
  created_by       uuid references auth.users(id),
  created_at       timestamptz not null default now(),
  closed_at        timestamptz
);
create index ... on staff_loans(mechanic_id, status);

-- 3) EMI recovery / repayment entries (ek mahine me ek loan ki ek entry)
create table if not exists public.staff_loan_payments (
  id           bigint generated always as identity primary key,
  loan_id      bigint not null references staff_loans(id) on delete cascade,
  mechanic_id  int not null,
  month        char(7) not null,                 -- 'YYYY-MM'
  amount       numeric(12,2) not null check (amount > 0),
  method       text not null default 'salary' check (method in ('salary','cash')),
  note         text,
  recorded_by  uuid references auth.users(id),
  created_at   timestamptz not null default now(),
  unique (loan_id, month)
);
```

- RLS: `staff_advance_requests` — staff apni rows `SELECT` (`user_id = auth.uid()`), admin/developer sab; writes sirf service-role API. `staff_loans` / `staff_loan_payments` — staff apni `mechanic_id` rows `SELECT`, admin sab; writes service-role API. `staff_geofence_permit` jaisa hi pattern, grants anon/authenticated/service_role + `NOTIFY pgrst, 'reload schema'`.
- `advance_payments` me koi column nahi jodna (purana schema/sync untouched). Request↔payment link `staff_advance_requests.advance_payment_id` me hai.

### 3.2 Balance / outstanding ka math (pure lib)

```
earnedTotal   = Σ attendance (status 1 full, 3 half, rate effective-date se) + Σ commission (status 5)
paidTotal     = Σ advance_payments.amount (mechanic-wise)
netBalance    = earnedTotal + commissionTotal − paidTotal   // + = dena hai, − = staff se lena hai
outstanding   = max(0, −netBalance)                          // staff par baaki advance
```

- Salary report ka `netTotal` isi formula se aata hai — lib wahi numbers degi, naya logic nahi.
- Loan outstanding = `principal_amount − Σ staff_loan_payments.amount` (same mechanic, same principle: paid entries hi record hain).
- EMI suggestion: `emi = min(round(outstanding / months), 0.25 × monthlySalary)`, `months` default 4; admin badal sakta hai.
- Har mahine salary page par: "Is mahine EMI due ₹X · Loan outstanding ₹Y · Advance outstanding ₹Z". Recovery hamesha `min(EMI, us mahine ka net payable jo bachta hai)` se zyada nahi. EMI mark karna ek click (ya salary payout ke saath auto-suggest) → `staff_loan_payments` row; outstanding kam; loan 0 hone par status `closed`.
- Ye **koi naya deduction nahi** karta — sirf dikhata aur record karta hai.

### 3.3 Flow

```
Staff (naya page: /my-advance)
  └─ "Advance Request" form: amount, reason (required), needed date (optional)
        → insert staff_advance_requests (status pending) + logActivity
Admin (/advance → "Requests" tab; ya /advance?tab=requests)
  ├─ Pending list: kaun, kitna, kyun, kab maanga, aaj tak kitna advance/outstanding
  ├─ Approve & Pay (date + amount prefilled) →
  │     advance_payments insert (reason: request reason + note)
  │     request = approved, advance_payment_id link, reviewed_by/at
  │     (optional) "Loan / EMI plan banao": staff_loans row
  └─ Reject (note zaroori) → status rejected, review_note
Staff apna page par status dekhe; approve hone par advance/outstanding/EMI schedule update
Salary payout par EMI reminder/suggestion + "EMI record karo" (salary/cash)
```

### 3.4 Staff ki "vartman sthiti" (ledger) — `/my-advance` (ya "Mera Hisaab")

- Cards: Is mahine ki kamai · Total advance liya · **Advance outstanding (₹, jo wapas karna hai)** · Active loan + EMI + remaining installments · agla EMI month.
- List: recent earned/commission/advance/EMI entries (date, type, amount, running balance) — `mechanics/[id]/ledger` ka read-only simplified version.
- Print button (statement PDF/print, `print-mechanic-ledger` jaisa hi).
- Admin ke liye: `/advance` me "Loans" tab (active/closed, EMI recorded, outstanding) aur staff row par "Mera Hisaab dekho" link (ya same component, `mechanic_id` param se).

### 3.5 Routes / menu (naya)

| Kya                           | Route                                                                             | Kaun                                                                                                            |
| ----------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Advance request + apna hisaab | `/my-advance`                                                                     | Staff (apna) + admin/developer (staff select karke view)                                                        |
| Requests + Loans tabs         | `/advance` (existing page me tabs)                                                | Staff sirf apni request dekh sake? — recommend: `/advance` admin-only content; staff ka interface `/my-advance` |
| API: requests                 | `/api/staff/advance-requests` (POST submit; GET own/all)                          | requireStaffWriter / requireAdmin                                                                               |
| API: decision                 | `/api/admin/advance-requests/[id]` (PATCH approve/reject)                         | requireAdmin                                                                                                    |
| API: loans                    | `/api/admin/staff-loans` (POST create/close; POST `.../[id]/payments` EMI record) | requireAdmin                                                                                                    |

Sidebar: staff ke liye Finance/People group me "Mera Advance" link (admin ko bhi dikhe); koi module key change nahi (naya route `people` module ke andar).

---

## 4. Owner decisions (recommended default, OK milte hi implement)

| #   | Sawaal                                            | Recommended                                                                                                  |
| --- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Q1  | Approve ke saath payment ek hi step?              | **Haan** — "Approve & Pay" (amount + date confirm)                                                           |
| Q2  | Reason lazmi?                                     | **Haan** — bina reason request submit na ho                                                                  |
| Q3  | EMI recovery: jitna ho sake utna ya sirf EMI cap? | **Jitna available ho utna** (min(EMI, available)), kabhi negative salary nahi; cap chahein to option baad me |
| Q4  | Loan auto-convert?                                | **Nahi** — admin checkbox se, outstanding > 1 month salary par hint                                          |
| Q5  | Interest?                                         | **0%**                                                                                                       |
| Q6  | EMI default tenure                                | **4 mahine** (admin badal sake), EMI ≤ 25% monthly salary ka hint                                            |
| Q7  | Staff ko pura ledger dikhe ya summary?            | **Summary + entries + print** (read-only, apna hi data)                                                      |
| Q8  | Staff direct `/advance` page use kare?            | **Nahi** — staff ke liye `/my-advance`; `/advance` admin-only entry                                          |

---

## 5. Phases

| Phase  | Kaam                                                                                                                                                                               | Files (naye/edits)                                                                                                                                                                                                                                 | Gate                                                                  |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| **P0** | Owner decisions Q1–Q8                                                                                                                                                              | is doc me note                                                                                                                                                                                                                                     | —                                                                     |
| **P1** | Pure lib + tests: earned/paid/net/outstanding, EMI suggestion, loan outstanding, month EMI due                                                                                     | `src/lib/staff-ledger.ts` (new), `src/lib/staff-ledger.test.ts` (new)                                                                                                                                                                              | vitest new tests                                                      |
| **P2** | Migration 3 tables + RLS + grants; backup/restore surfaces (contract, `backupRestore.ts` order, `backupSchema.ts` identity cols, `resetSequence.ts`, backup page lists, converter) | `supabase/migrations/20261231_staff_advance_loans.sql`, `docs/backup_restore_contract.md`, `src/lib/backupRestore.ts`, `src/lib/backupSchema.ts`, `src/lib/resetSequence.ts`, `src/app/backup/page.tsx`, `public/tools/vtech_mysql_converter.html` | `npm run verify:data`                                                 |
| **P3** | API routes (requests submit/list, approve/reject, loans create/EMI record/close) — service-role, `requireStaffWriter`/`requireAdmin`, geofence gate, `logActivity`                 | `src/app/api/staff/advance-requests/route.ts`, `src/app/api/admin/advance-requests/[id]/route.ts`, `src/app/api/admin/staff-loans/route.ts`, `src/app/api/admin/staff-loans/[id]/route.ts` (new)                                                   | tsc + eslint                                                          |
| **P4** | Admin UI: `/advance` me Requests tab (approve+pay+loan checkbox), Loans tab; Salary page par EMI/outstanding line + "EMI record karo"; salary slip/print par EMI note              | `src/app/advance/page.tsx`, `src/app/mechanics/salary/components/SalaryPageInner.tsx`, `src/app/api/print-salary/route.ts`                                                                                                                         | manual browser check                                                  |
| **P5** | Staff page `/my-advance`: request form (reason), apni requests, sthiti cards, entries, EMI schedule, print; sidebar link; route guard                                              | `src/app/my-advance/page.tsx` (new), `src/app/my-advance/print/route.ts` (new, optional), `src/config/sidebar-items.ts`, maybe `src/lib/modules.ts` (allowed path only)                                                                            | browser staff + admin                                                 |
| **P6** | AI context + tests + docs: `gemini-tools.ts` prompt/tool facts (naya workflow), `gemini-tools.test.ts`; final gates                                                                | `src/lib/gemini-tools.ts`, `src/lib/gemini-tools.test.ts`                                                                                                                                                                                          | prettier, eslint, tsc, vitest, `npm run build`, `npm run verify:data` |

**Effort:** P1–P3 ~1–1.5 din, P4–P5 ~1–1.5 din, P6 ~0.5 din. Har phase alag commit (user OK par), migration P2 me user SQL Editor me apply karega.

---

## 6. Testing plan

- **Lib tests:** earned/commission/advance balance; `netBalance` positive/negative; `outstanding`; EMI suggestion cap (25% salary, min 1); `min(EMI, available)`; loan outstanding = principal − payments; loan closed; month EMI due; 0% interest; rounding (2 decimal).
- **API:** staff apni request hi bana sake; dusre ki request par 403; staff approve na kar sake; admin approve → `advance_payments` row + link ek hi baar (double-click par duplicate na bane — status check); reject par koi payment row na bane; geofence outside block.
- **Manual browser:** staff request (reason) → admin list me dikhe → approve&pay → `/advance` aur `/expenses` me row dikhe → salary report `netTotal` pehle jaisa sahi → loan plan → salary page par EMI/outstanding → EMI record → outstanding kam → staff `/my-advance` par sthiti aur print.
- **Regression:** salary payout, `/advance` manual add/edit/delete, `/mechanics/[id]/ledger`, print-advance, print-salary — sab pehle jaisa.

---

## 7. Risks / dhyan

| Risk                                    | Bachav                                                                              |
| --------------------------------------- | ----------------------------------------------------------------------------------- |
| EMI double deduction                    | EMI sirf record + display; salary formula untouched                                 |
| Request pending → paisa bina approval   | Payment row sirf approve API me banti hai                                           |
| Duplicate approve (double click)        | Status `pending` check + single server handler; `advance_payment_id` ek hi baar set |
| Purana data/regression                  | Koi purani table/column change nahi; naye tables add-only                           |
| Loan vs advance outstanding ka mismatch | Ek hi lib se dono calculate; loan principal ≤ us waqt ka outstanding (server check) |
| Backup/restore drift                    | P2 me `npm run verify:data` gate                                                    |
| Staff bahar se request na kar sake      | Existing geofence rule (office/permit) — consistent                                 |

---

## 8. Not in scope (abhi nahi)

- Interest/compound loan, penalty, auto salary deduction se payout cap (Q3 cap), multi-loan per staff (v1: ek active loan), WhatsApp/email notifications, admin ke liye alag "request inbox" page, client portal pages, `advance_payments` schema change, old data migration.

---

## 9. Implementation update (2026-12-31) — P1–P6 done (migration apply pending)

**Best-practice updates jo implementation me apply hue:**

- **EMI semantics (double-count se bachav):** `staff_loan_payments` EMI **record** hai; salary formula (`earned + commission − advance_payments`) untouched hai. Real outstanding = ledger ka `max(0, paid − earned)`; loan ka effective outstanding = `min(plan outstanding, ledger advance outstanding)` (lib `loanEffectiveOutstanding`). Isliye jab salary netting se advance apne aap recover ho jaye to loan bhi settled dikhta hai. Koi alag deduction nahi hota.
- **Approve & Pay ek step:** approve par `advance_payments` row + request link (`advance_payment_id`) ek hi API handler me; double-click/race par dusri baar 409 + orphan payment rollback (delete).
- **Loan plan:** approve modal me checkbox + tenure + EMI (0% interest; `suggestEmi` = outstanding/months, 25% monthly wage par capped). `/advance` → Loans tab se alag loan bhi ban sakta hai (ek staff ka ek active loan).
- **Server validation:** request submit sirf staff (profile `mechanic_id` linked, reason lazmi, geofence write gate `requireStaffWriter`); approve/reject/loans sirf admin/developer (`requireAdmin`); reject note lazmi; EMI amount plan outstanding se zyada nahi; ek month me ek EMI (`UNIQUE (loan_id, month)`).
- **Backup/restore (AGENTS golden rule):** teeno tables auth-linked hain (`user_id`, `reviewed_by`, `created_by`, `recorded_by` → auth UUID remap), identity PK (`id`) strip hota hai, `staff_loan_payments` ka business UNIQUE key (`loan_id, month`) restore conflict key hai. Contract, `backupRestore.ts` order, `backupSchema.ts`, `backupAuthRestore.ts`, `resetSequence.ts`, backup page fallback list, converter lists, CLI generated map — sab update. Migration DDL full-schema file me bhi append (schema drift gate green).
- **AI context:** `gemini-tools.ts` prompt me staff advance/loan/EMI workflow + `/my-advance` + backup auth-linked list; `gemini-tools.test.ts` me contract clamp.
- **Routes:** `/my-advance` (staff apna hisaab + request; admin `?mechanic_id=` se kisi staff ka bhi dekh sakta hai), `/advance` me tabs (Entries / Requests / Loans-EMI), salary payout modal me active loan EMI due + "EMI record karo". Sidebar me "My Advance" top link (staff + admin).

**Files:**

- Lib + tests: `src/lib/staff-ledger.ts`, `src/lib/staff-ledger.test.ts`
- Validation: `src/lib/validation/schemas/staffAdvance.ts`
- APIs: `src/app/api/staff/advance-requests/route.ts`, `src/app/api/admin/advance-requests/[id]/route.ts`, `src/app/api/admin/staff-loans/route.ts`, `src/app/api/admin/staff-loans/[id]/route.ts`, `src/app/api/staff/advance-summary/route.ts`
- UI: `src/app/advance/RequestsPanel.tsx`, `src/app/advance/LoansPanel.tsx`, `src/app/advance/page.tsx`, `src/app/advance/layout.tsx`, `src/app/my-advance/page.tsx`, `src/app/mechanics/salary/components/SalaryPageInner.tsx`, `src/config/sidebar-items.ts`
- DB: `supabase/migrations/20261231_staff_advance_loans.sql` + full-schema append
- Backup/AI: `docs/backup_restore_contract.md`, `src/lib/backupRestore.ts`, `src/lib/backupSchema.ts`, `src/lib/backupAuthRestore.ts`, `src/lib/resetSequence.ts`, `src/app/backup/page.tsx`, `scripts/supabase-json-backup.mjs`, `public/tools/vtech_mysql_converter.html`, `src/lib/gemini-tools.ts`, `src/lib/gemini-tools.test.ts`

**Status / QA:**

- `npm run verify:data` (schema drift + backup contract) pass.
- Focused vitest: `staff-ledger.test.ts`, `backupRestore.test.ts`, `backupAuthRestore.test.ts`, `backupSchema.test.ts`, `gemini-tools.test.ts` pass.
- `eslint` touched files pass, `tsc --noEmit` pass, `npm run build` pass (naye routes compiled: `/my-advance`, `/api/staff/*`, `/api/admin/staff-loans*`, `/api/admin/advance-requests/[id]`).
- **Pending (user action):** Supabase SQL Editor me `supabase/migrations/20261231_staff_advance_loans.sql` apply karein (uske bina APIs "Migration pending" 500 dete hain; UI missing-table notice dikhati hai). Uske baad browser QA: staff request → admin approve&pay → entries/expenses me row → loan plan → EMI record → staff `/my-advance` sthiti.
