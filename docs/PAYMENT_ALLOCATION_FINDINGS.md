# Payment / Reference UX — Detailed Findings

**Date:** 29 Nov 2026  
**Status:** Research + recommendation. Is payment analysis ke liye **koi code, migration, DB ya AI-context change nahi kiya gaya**. (Isi branch me alag nav/menu/perf changes hain — wo is payment plan se unrelated hain.)  
**Implementation plan:** [`docs/PAYMENT_ALLOCATION_IMPLEMENTATION_PLAN.md`](./PAYMENT_ALLOCATION_IMPLEMENTATION_PLAN.md)  
**Comparison + recommendation:** [Section 11](#11-implement-vs-no-implement-comparison--owner-recommendation)

> Hinglish convention: purana data purane rules se padho, naya data naye rules se likho.  
> Reference numbers lines ke hain jo 29 Nov 2026 ko padhi gayi thi — aage code badalne par line numbers shift ho sakte hain.

---

## 1. Executive summary

Owner ka current mental model sahi hai:

> Client ke khate me **jobs**, **direct sales** aur **loans** se debit hota hai; **payment** se credit hota hai.

Lekin implementation me “payment kis debit se adjust hua” kaise track hota hai, wo jagah jagah alag hai:

| Source      | Column                    | Type                                                     | Kanonical FK?                              |
| ----------- | ------------------------- | -------------------------------------------------------- | ------------------------------------------ |
| Job         | `client_payments.job_id`  | `varchar(50)` — human-readable job number, jaise `28201` | ❌                                         |
| Direct Sale | `client_payments.bill_no` | `varchar(50)` — `sale_code`                              | ❌ (`sale_id` column hi nahi hai)          |
| Loan        | `client_payments.loan_id` | `integer`                                                | FK-ish, par constraint verify karna padega |

Is fragmentation ki wajah se:

1. Add-payment page ka job dropdown **sari jobs nahi dikhata** — exact reason: `.not("status","in","(4,5)")`.
2. Sale reference sirf text `bill_no` me likha jata hai; sale view se payment record karne ka option nahi.
3. Add-payment me **loan reference option hi nahi** hai.
4. Global `/payments` page reference likhta hi nahi.
5. Job view me payment auto-link **pehle se hai**, par uska COBRA history/remaining nahi dikhta.
6. Payment edit/delete har staff ko mila hai; RLS bhi `is_frontend_staff()` allow karta hai.
7. `status=3 (Paid)` job me exist karti hai par uska payment se koi logical link nahi.
8. Ek payment ko **ek se zyada job/sale** me baantne ka koi arrangement nahi — yahi sabse bada missing piece hai.

---

## 2. Current data model (DB)

### 2.1 `client_payments` columns

Source: `supabase/migrations/20260913000000_final_full_schema_idempotent.sql` lines ~154-165, ~745-757; `docs/backup_restore_contract.md` lines 168-180.

```text
id                integer PK / sequence
client_id         integer
job_id            varchar(50)      -- job NUMBER, internal PK nahi
loan_id           integer
bill_no           varchar(50)      -- sale_code / optional invoice text
payment_date      date
amount            numeric(10,2)
discount          numeric(10,2) default 0
net_amount        numeric(10,2) GENERATED ALWAYS AS (amount + discount)
payment_mode      payment_mode_type enum
payment_type      payment_type_type enum
remarks           text
created_at        timestamp
```

**Important:** `net_amount` DB-generated hai — kisi bhi insert/update me isko bhejna nahi.

### 2.2 Enums

`supabase/migrations/20260913000000_final_full_schema_idempotent.sql` lines 49-71:

```text
payment_mode_type = Cash | UPI | NEFT | Cheque | Bank Transfer | PhonePe/GPay
payment_type_type = Full | Partial | Advance | On Account
```

### 2.3 Enum inconsistencies — VERIFIED (test DB) + Step B me fix

29 Nov 2026 ko **sirf test DB** (`.env.local.test`, ref `gzopjezdrnarplfcijyv`) ke PostgREST OpenAPI schema se enum values read kiye gaye — **live DB par koi query/change nahi hua**:

```text
payment_mode_type = Cash | UPI | NEFT | Cheque | Bank Transfer | PhonePe/GPay
payment_type_type = Full | Partial | Advance | On Account
```

Migration wala schema hi live/test dono me tha. Code me ye invalid values mile the (sab write fail kar sakte the):

| Jagah                                               | Pehle likha tha                       | Enum me? | Step B fix                                 |
| --------------------------------------------------- | ------------------------------------- | -------- | ------------------------------------------ |
| `src/app/clients/[id]/collect-emi/page.tsx`         | `payment_type: "Loan EMI"` / `"Cash"` | ❌       | `Full` / `Partial` / `On Account`          |
| `src/app/clients/[id]/add-payment/page.tsx`         | `payment_mode: "Credit Card"` option  | ❌       | `PAYMENT_MODES` constant se 6 valid values |
| `src/app/payments/components/PaymentsPageInner.tsx` | `Online`, `Card`, `Bank` options      | ❌       | `PAYMENT_MODES` constant se 6 valid values |
| `src/app/clients/[id]/view/page.tsx` edit modal     | `Credit Card` option                  | ❌       | `PAYMENT_MODES` constant se 6 valid values |

Single source of truth: `src/lib/payment-enums.ts`. AI prompt aur contract test bhi isi ke mutabik update hue.

### 2.4 RLS

- `20260911_rls_lockdown.sql:376-383` aur final schema `:2304-2305`:

```sql
create policy portal_client_payments_staff on public.client_payments
  to authenticated using (public.is_frontend_staff())
  with check (public.is_frontend_staff());
```

- Client portal read policy alag hai (`portal_client_payments_client_own`).
- `profiles.role` CHECK: `admin | staff | client | developer` (final schema `:379`).
- **Isliye UI me button chhupa dena security nahi hai** — har staff RLS se direct UPDATE kar sakta hai. Admin-only reconciliation ke liye server-side role check aur/ya nayi RLS policy zaroori hai.

### 2.5 Indexes

- `client_payments_client_date_idx` — `(client_id, payment_date desc)`
- `client_payments_date_id_idx` — `(payment_date desc, id desc)` (Nov 2026 migration)

Nayi allocations table ke liye `payment_id` aur `(source_type, source_id)` indexes add karne honge.

---

## 3. Current write flows — jagah jagah

| #   | Entry point                                                 | Kya likhta hai                                                            | Auto-link? | Problem                                                                |
| --- | ----------------------------------------------------------- | ------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------- |
| 1   | `src/app/jobs/[id]/view/page.tsx:689-729`                   | `job_id = job.job_id`, `client_id`, `payment_type`, `bill_no`, mode, date | ✅ Job se  | Modal hai, par “is job par ab tak kitna mila / kitna baki” nahi dikhta |
| 2   | `src/app/direct-sales/[id]/view/page.tsx`                   | Kuch nahi — sirf `sale.payment_mode` displayed                            | ❌         | Sale view se payment record karne ka button hi nahi                    |
| 3   | `src/app/clients/[id]/add-payment/page.tsx:184-234`         | `job_id` OR `bill_no`; loan option nahi                                   | Partial    | Job dropdown filtered; sale text ref; loan missing                     |
| 4   | `src/app/clients/[id]/collect-emi/page.tsx:140-175`         | `loan_id` + `payment_type: "Loan EMI"`                                    | ✅ Loan se | Enum mismatch (upar dekho)                                             |
| 5   | `src/app/payments/components/PaymentsPageInner.tsx:231-251` | Sirf amount/date/discount/mode/remarks                                    | ❌         | Reference likha hi nahi; edit bhi same payload                         |
| 6   | `src/app/components/EditPaymentModal.tsx:47-71`             | amount/date/discount/mode/remarks                                         | ❌         | Legacy/alternate modal — reference fields nahi                         |
| 7   | `src/app/clients/[id]/view/page.tsx:784-841`                | amount/date/discount/mode/type/bill_no/remarks                            | ❌         | `job_id` / `loan_id` edit nahi hote; role gate nahi                    |

### 3.1 Add-payment reference UI

`src/app/clients/[id]/add-payment/page.tsx:409-480`:

```text
[No Reference] [Link to Job] [Link to Sale]
```

- Job select: `value = String(job.id)`, display `job_id [code] — item — amount`
- Sale select: `value = sale.sale_code`, save `bill_no = sale_code`
- Submit me (`:205-212`):

```ts
if (referenceType === "job" && selectedJobId) {
  const job = jobs.find((j) => String(j.id) === selectedJobId);
  paymentData.job_id = job?.job_id ?? null;
} else if (referenceType === "sale" && billNo) {
  paymentData.bill_no = billNo;
}
```

`paymentData` me `payment_type` nahi hai — DB default `Full` lagta hai.

### 3.2 Job dropdown ka exact root cause

Dono jagah yahi filter hai:

- `src/app/clients/clientActionQueries.ts:183-196` (server seed)
- `src/app/clients/[id]/add-payment/page.tsx:157-163` (browser fallback)

```ts
.from("transaction_list")
.select("id, job_id, code, item, amount, status")
.eq("client_name", String(clientId))
.not("status", "in", "(4,5)")
.order("date_created", { ascending: false })
```

`status 4 = Cancelled`, `status 5 = Delivered`. Yani **Delivered jobs dropdown me nahi** — jabki delivered job ka bill bana hota hai aur usse payment link karna sabse zarurat hoti hai. Yahi owner ki complaint ka technical reason hai.

Additional detail: `transaction_list.client_name` text column me client id store hota hai (`String(clientId)`) — ye PHP-legacy convention hai, naya code isi ko padh raha hai. Naye reference me canonical client FK nahi hai; isko bhi future Phase 2 me consider karna.

---

## 4. Balance math — kya badalta hai, kya nahi

Canonical formula (`src/app/clients/clientActionQueries.ts:69-85`, `src/lib/client-due.ts`, `src/lib/gemini-tools.ts:97`):

```text
balance =
  opening_balance
  + repair_billed        -- sirf status=5 (Delivered) jobs
  + direct_sales_billed
  - service_paid         -- payments jinka loan_id null/0
  + active_loan_given    -- client_loans status=1
  - loan_repaid          -- payments jinka loan_id active loan se match
```

### Critical implication

| Link type                  | Balance par asar                                         |
| -------------------------- | -------------------------------------------------------- |
| Payment → Job (`job_id`)   | **Nahi** — generic credit rehta hai                      |
| Payment → Sale (`bill_no`) | **Nahi** — generic credit rehta hai                      |
| Payment → Loan (`loan_id`) | **Haan** — generic credit se loan repayment ban jata hai |

Isliye:

- Job/sale allocations add karna **money math ke liye safe** hai.
- Loan ko kisi mixed payment me shamil karna ho to poore balance readers + AI prompt update karne padenge. Phase 1 me ye **non-goal** hai.
- Mixed payment me `loan_id` set karke “ek hissa job, ek hissa loan” likhne se galat classification hoga — avoid.

---

## 5. Owner ka multi-bill scenario (asli requirement)

Example:

| Bill       |  Total | Pehle received | Remaining |
| ---------- | -----: | -------------: | --------: |
| Job #28201 | ₹5,000 |         ₹2,000 |    ₹3,000 |
| Job #28205 | ₹2,500 |             ₹0 |    ₹2,500 |
| Sale S-104 | ₹1,500 |             ₹0 |    ₹1,500 |

Client ne ab ₹6,000 diye, ₹1,000 baad me dega.

Sahi handling:

```text
Payment ₹6,000
→ Job #28201   ₹3,000
→ Job #28205   ₹1,500
→ Sale S-104   ₹1,500
→ On account   ₹0
```

Baad me ₹1,000:

```text
→ Job #28205   ₹1,000
```

Iske liye single `job_id` ya `bill_no` column kaafi nahi. **Child allocation lines** chahiye. Amount se auto-guess karna galat hoga — do bills ki amount same ho sakti hai; galat allocation money me sabse bada nuksaan hai.

Note: Direct sale ke multiple **items** ek hi `direct_sales` row (sale_code) me grouped hote hain — allocation **sale invoice** par karein, item par nahi.

---

## 6. `status = 3 (Paid)` — unused / incoherent

### 6.1 Kahan define hai

- `src/lib/status-colors.ts:25-68` → `JOB_STATUS[3] = { label: "Paid", emerald }`
- `src/lib/status-colors.ts:80-86` → `PENDING_JOB_STATUS[3] = "Paid"`
- `src/lib/dashboard-shared.ts:61-65` → `STATUS_META` me `Paid`
- `src/hooks/useNavbarSearch.ts:197-205` → search result tag `3: "Paid"`
- `src/lib/gemini-tools.ts:50-54, 84, 158` → prompt/tool me `3=Paid (bill chuka)`
- `src/app/jobs/JobsBody.tsx:1264-1273` → status dropdown me `<option value="3">Paid</option>`
- `src/app/jobs/[id]/view/page.tsx:192` → explanation `"Bill chuka diya gaya hai"`
- `src/app/jobs/[id]/view/page.tsx:613-654` → status update handler (sirf `status` + `date_updated` likhta hai)

### 6.2 Kya galat hai

- Status 3 manually set hota hai; `client_payments` se uska koi validation/link nahi.
- Status 3 hone par bhi job ka “kitna payment mila / kitna baki” nahi dikhta.
- Status 3 = Paid aur status 5 = Delivered ke beech workflow linear dikhaya jata hai (`[1,2,3,4,5].filter(s <= job.status)`), par business me payment delivery se pehle ya baad dono ho sakta hai.
- `status 3` stale alert (`jobListQueries.ts:548,580` — statuses 2/3, 7+ din) aur completed counts (`jobListQueries.ts:359`, statuses 2/3/5) me jaata hai — isliye silent auto-change risky.
- WhatsApp mapping `src/app/jobs/[id]/view/page.tsx:228-236`: **`3 → whatsapp_status_delivered`** (legacy PHP). Ye mapping badalna nahi — warna galat messages jayenge.
- Balance formula sirf `status=5` ko billed maanta hai — status 3 par badalne se revenue nahi badhta (ye theek hai, change nahi karna).

### 6.3 Recommended meaning

Workflow status aur payment state alag dikhaayein:

```text
Workflow:  Pending / In-Progress / Done / Paid / Cancelled / Delivered
Payment:   Unpaid / Partial / Paid / Advance / On account
```

Payment state allocations se derive hoga, status 3 se nahi. Status 3 ko “settable via settle flow” banayein, par silent auto-change nahi.

---

## 7. Role/audit findings

- `src/app/clients/[id]/view/page.tsx` me payment Edit/Delete buttons kisi role check ke bina render hote hain (`:1937-1950`, `:2008-2021`, `:2083-2095`).
- `handleDeletePayment` (`:785-794`) aur `handleUpdatePayment` (`:812-841`) direct browser Supabase client se chalte hain.
- RLS `is_frontend_staff()` sab staff ko allow karta hai — UI-only gate ineffective.
- Job view payment create `logActivity("Added Job Payment", ...)` karta hai (`:713-718`), par add-payment / global payments / collect-emi me comparable audit nahi.
- `activity_logs` dual-era rules hain (`docs/DATA_MIGRATION_NOTES.md`) — naye logs canonical `transaction_list.id` ko `meta_id` me likhne honge.

---

## 8. Other observations

- `src/app/api/client/payments/route.ts:16` client portal ko `job_id, loan_id` to bhejta hai, **bill_no nahi** — sale reference client portal me invisible hai.
- `server-payments.ts` `PaymentRow` type me reference columns hi nahi — global payments page reference dikhana ho to type expand karna padega.
- `clientDetailQueries.ts:181-187` payments query `job_id, bill_no, loan_id` select karti hai, par UI me loan badge nahi dikhta (`:1904-1951`).
- Add-payment page IST date handling sahi hai (`${paymentDate}T00:00:00+05:30`) — naya flow isi convention ko follow kare.

---

## 9. Decisions locked with owner

| Sawaal                                          | Final jawab                                                                 |
| ----------------------------------------------- | --------------------------------------------------------------------------- |
| Admin-only link/unlink me developer bhi?        | **Haan — admin + developer**                                                |
| Nayi payment me staff allocation kar sakta hai? | **Haan**                                                                    |
| Existing allocation edit/unlink kaun?           | **Sirf admin + developer**, server-side enforce                             |
| Ek payment ka ek ref ya multiple?               | **Multiple job + sale allocations**                                         |
| Loan ko mixed payment me shamil karein?         | **Nahi — Phase 1 non-goal**                                                 |
| Abhi implement karein?                          | **Nahi — pehle current nav/menu commit, phir low-risk fixes, phir Phase 1** |

Owner ne 29 Nov 2026 ko meri sequencing recommendation accept ki: **pahle pending nav/menu/perf changes commit karo, payment implementation alag release me karo.**

---

## 10. Top recommendations (short)

1. Add `payment_allocations` child table — payment cash event, allocation bill adjustment.
2. Job dropdown se `.not(status in 4,5)` hataayein; saari jobs + search + status/remaining chip.
3. Add-payment me `Loan` option alag rakhin; sale abhi `bill_no` me, future me `sale_id` FK.
4. Job/sale view se payment auto-allocate karein — user ko dropdown na dikhayein.
5. Global payments page me bhi allocation picker + reference chips.
6. Admin+developer reconciliation API + audit log; UI-only gate nahi.
7. `status=3 Paid` ko allocation-backed “settle” flow se meaningful banayein; silent auto-change nahi; WhatsApp mapping untouched.
8. Purane data ka allocation backfill sirf insert — koi delete/overwrite nahi.
9. AGENTS rules follow: schema change = backup contract sync; new field/filter = AI context sync + `verify:data`.
10. Commit/push sirf owner confirmation ke baad.

---

## 11. Implement vs No-Implement — comparison + owner recommendation

**Context:** Owner ne poocha — “payment updates implement karna kitna uchit hai? lagu karne se kya fayde/nuksan? lagu na kare to kya fayde/nuksan?” Neeche wahi comparison aur meri expert recommendation record ki ja rahi hai (29 Nov 2026).

### 11.1 Abhi implement karna kitna uchit hai?

| Perspective                              | Rating                         |
| ---------------------------------------- | ------------------------------ |
| Zarurat (business/UX)                    | ⭐⭐⭐⭐⭐ — bahut zarurat hai |
| Abhi turant timing                       | ⭐⭐ — thoda jaldi hai         |
| Current nav/menu/perf tree ke saath mix  | ❌ — bilkul nahi               |
| Alag dedicated release me implement karo | ✅ — sahi tarika               |

**Reason:** working tree me already public menu + nav-perf + `loading.tsx` changes pending hain. Unke upar money-feature add karne se regression isolate karna mushkil, rollback tough, release slow aur QA focus split hoga. Isliye pehle current kaam close karna zaroori hai.

### 11.2 Implement karne ke fayde

**Business / UX**

1. **Multi-bill partial payment sahi ho jayega** — ek payment ₹6,000 ko 2 jobs + 1 sale me baant sakte hain (abhi possible nahi).
2. **Har bill ka remaining clear dikhega** — `Job #28201 → remaining ₹3,000` jaise details client view me dikhenge.
3. **Delivered jobs dropdown me aa jayengi** — owner ki sabse badi complaint ka direct fix (`.not(status in 4,5)` hataana).
4. **Sale view se payment record ho sakega** — abhi sale par sirf `payment_mode` dikhta hai, action nahi.
5. **Job view ka auto-link aur strong hoga** — modal me “ab tak ₹X mila, ₹Y baki” dikh sakta hai.
6. **Role discipline aayegi** — staff naya payment + allocation bana sakta hai; existing allocation badalna sirf **admin + developer**, audit ke saath.
7. **`status=3 Paid` meaningful hoga** — payment se linked, par WhatsApp/stale/report side effects se bachaya hua.
8. **AI sahi jawab dega** — `gemini-tools` ko naya `payment_state` pata hoga; “kaunsi job paid hai?” par galat jawab nahi.
9. **Client portal transparent hoga** — client apne payment ka breakdown dekh sakta hai.
10. **Future foundation** — Phase 2 me loan allocations, canonical FK, split accounting aasan hoga.

**Technical**

- Reference text (`job_id`, `bill_no`) ke upar canonical allocation rows.
- Audit old → new; server-side validation se over-allocation block.
- Backup/restore contract clean; reports me alag payment-state metric.

### 11.3 Implement karne ke nuksan / risks

**Money risks ⚠️**

1. **Galat allocation = galat hisaab** — ek payment do jobs me galat baant diya to per-bill remaining galat; client dispute ho sakta hai.
2. **Loan mix risky** — isliye Phase 1 me loan allocations non-goal. Galati se mixed payment me `loan_id` set ho gaya to balance double-count ho sakta hai.
3. **Enum mismatches already hain** — `Credit Card` aur `Loan EMI` enum me nahi; verify/fix na kiya to writes fail ho sakte hain.
4. **Purana ambiguous data** — kuch rows me `job_id` + `bill_no` dono ho sakte hain; auto-guess galat, review report zaruri.

**Operational risks**

5. **Migration + RLS + backup contract** — schema change hai; `verify:data`, backup contract, restore drill zaruri. Service-role bypass nahi.
6. **Status 3 ke side effects** — WhatsApp template (`3 → delivered`), stale alert aur completed count affect hote hain; silent auto-change risky.
7. **Multi-table atomicity** — browser se payment + allocations atomic nahi; RPC chahiye (extra design/test kaam).
8. **QA burden zyada** — staff create, admin edit, legacy data, overpay, partial, sale, job, EMI, portal, print — bada matrix.
9. **Current changes ke saath mix** — abhi implement kiya to nav/menu aur payment regression alag nahi honge.
10. **Staff behaviour change** — nayi “Adjust against bills” UX samjhani padegi; pehle din galtiyan possible.

### 11.4 Implement NA karne ke fayde

1. Money flow stable rehta hai — balance formula, RLS, reports, WhatsApp unchanged.
2. Current nav/menu/perf changes turant close ho sakte hain — release fast.
3. Migration risk zero — koi schema/RLS/backup contract touch nahi.
4. UX validate karne ka time milta hai — allocation example aur rules deep-check kar sakte hain.
5. Data review ka time milta hai — purane ambiguous payments ki list pehle dekh sakte hain.
6. Owner ka pichhla decision (“sirf plan save karo”) follow hota hai.

### 11.5 Implement NA karne ke nuksan / risks

1. Dropdown bug bana rehta hai — delivered jobs nahi dikhengi; complaint repeat.
2. Sale se payment nahi — sale view me payment action nahi.
3. Add-payment me loan nahi — loan sirf `collect-emi` se; user confuse.
4. Multi-bill payment manual — staff ko amount “On account” rakhna padega ya galat ref chunna padega.
5. Per-bill remaining nahi — client dispute par jawaab costly.
6. Audit gap — staff reference chupke se badal sakta hai; old → new history nahi.
7. AI purani jaankari par chalta hai — “Paid jobs” par incomplete/galat jawab.
8. `Paid` status fakel lagta hai — status 3 manual, payment se proof nahi.
9. Volume badhne par manual reconciliation cost badhegi.

### 11.6 Meri recommended sequencing (owner ne accept kiya)

| Step  | Kya                                                                                                                                                             | Kab                                      |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| **A** | Pending nav/menu/perf changes confirm + commit (is commit me docs bhi hain)                                                                                     | **Abhi**                                 |
| **B** | Chhote low-risk payment fixes, bina schema change: dropdown filter hataana, enum verify/align, loan badge, add-payment me loan option, payment-create audit log | Alag chhota change, confirmation ke baad |
| **C** | Full Phase 1 allocation system: table + RPC + API + UI + admin reconcile + Paid settle flow + AI sync + full QA                                                 | Dedicated release                        |
| **D** | Phase 2: loan allocations, canonical `job_ref_id` / `sale_id` FK, loan+job+sale split                                                                           | Future                                   |

### 11.7 Safety rules (har payment step ke liye)

- **Current env reality (30 Nov 2026): `.env.local` = test DB (`gzop…`), `.env.local.vtech` = live DB (`rkly…`).** Live DB par koi read/write/change nahi — testing sirf `.env.local` par. Purane notes me `.env.local` live tha; ab wo label `.env.local.vtech` par hai.
- Migration additive + insert-only backfill; koi payment delete/overwrite nahi.
- `net_amount` generated column payload/RPC me kabhi nahi bhejna.
- Feature flag se UI rollout control: `NEXT_PUBLIC_PAYMENT_ALLOCATIONS_UI=0` par naya UI hide, APIs/RLS unchanged.
- `npm run verify:data` + typecheck + lint + tests + build.
- Commit/push sirf owner confirmation ke baad.
- WhatsApp mapping `3 → delivered` unchanged.

### 11.8 Final recommendation (recorded)

> **Full payment updates implement karna uchit hai — lekin abhi usi working tree me nahi.**
>
> Sabse balanced rasta: **pehle current changes close karo → phir chhote low-risk payment fixes → phir allocation system ko alag release me, test DB + full gates ke saath.**
>
> “Sab kuch abhi ek hi baar me karo” technically possible hai, par meri expert ray iske **khilaf** hai: money code aur pending UI changes ka mix rollback ko mushkil bana deta hai.

---

## 12. Step B execution log (29 Nov 2026, owner-approved)

Owner ne Step B shuru karne ki ijazat di. **Koi migration/schema/RLS change nahi; live DB par koi query/change nahi.**

| #   | Fix                                                                                                                    | Status               |
| --- | ---------------------------------------------------------------------------------------------------------------------- | -------------------- |
| 1   | Add-payment + server seed se `.not("status","in","(4,5)")` hataaya — ab saari jobs dikhti hain (status label ke saath) | ✅                   |
| 2   | `src/lib/payment-enums.ts` banaya — 6 valid payment modes + 4 valid payment types                                      | ✅                   |
| 3   | Add-payment / global payments / client view edit / collect-emi mode options enum ke mutabik                            | ✅                   |
| 4   | Collect-emi `payment_type` ab `Full` / `Partial` / `On Account` (pehle invalid `"Loan EMI"` / `"Cash"`)                | ✅                   |
| 5   | Add-payment me **Loan** reference option (existing `loan_id`, active loans with remaining)                             | ✅                   |
| 6   | Client view me loan badge pehle se tha (`LN-xxxxx`) — verify kiya, duplicate change nahi kiya                          | ✅ (already present) |
| 7   | Payment create par `activity_logs` — add-payment, collect-emi aur global payments me fire-and-forget `logActivity`     | ✅                   |
| 8   | `gemini-tools.ts` prompt + contract test ko valid enum/reference facts se sync                                         | ✅                   |
| 9   | Gates: `verify:data`, typecheck, ESLint, Prettier, focused AI test, money tests, build, `git diff --check`             | ✅ green             |

**DB access note (historical):** enum verification ke liye sirf test DB (`.env.local.test`, ref `gzop...`) ka PostgREST OpenAPI schema pada gaya. Us samay `.env.local` live DB tha aur uspar ek read-only connection attempt DNS fail ho gaya tha — koi query/insert/update/delete nahi hua. **Ab (30 Nov) `.env.local` test DB aur `.env.local.vtech` live DB hai; Step C ka schema verify bhi sirf `.env.local` par hua.**

---

_Ye document analysis + recommendation + Step B execution record hai. Full Phase 1 implementation steps alag plan document me hain._
