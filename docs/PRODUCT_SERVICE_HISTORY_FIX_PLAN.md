# Product/Service History Consistency — Fix Plan

> Created: 2026-12-05
> Status: **Phase 1 & Phase 2 implemented** (`ef68ba4d`, `3ff4dbab`, + gap fixes in `docs/plans/snapshot_history_gaps_fix_plan_2026-12-06.md`); Phase 3/4/5 pending owner decisions.
> Scope: purane jobs/sales ke naam/HSN ko snapshot-first banana (totals
> already safe), direct-sale product name snapshot, aur valuation-report
> semantics decisions.
>
> Findings + sujhav: `docs/PRODUCT_SERVICE_HISTORY_FINDINGS.md`
>
> **Read `docs/DATA_MIGRATION_NOTES.md` before any DB work** (AGENTS.md rule).
> Canonical schema: `supabase/migrations/20260913000000_final_full_schema_idempotent.sql`
> (new columns must be mirrored there + in a new incremental migration).

---

## 0. Goal / Non-goals

**Goal:** Product/service ka delete / rename / price-change karne par —

1. Purane job/sale ke **total** kabhi na badle (abhi bhi nahi badhte — regression
   lock karna).
2. Purane job/sale/print/report me **original naam** dikhe (abhi kuch jagah
   live master / "Unknown" aata hai).
3. Direct-sale invoice me bhi naam survive kare.

**Non-goals:**

- Purane totals ko live master se recalculate **nahi** karna.
- Master price change par purani rows update karne wala trigger **nahi**.
- Hard delete UI **nahi** add karna (soft delete hi rehne do).
- New business features (GST reports, stock valuation redesign) — sirf
  existing consistency gaps.

**Design principle:** har historical query me
`snapshot || live || "Unknown"` — **live-first nahi**.

---

## Phase 1 — Snapshot-first display consistency (no schema change)

Sabse pehle, bina migration ke. Exact edits:

| #   | File                                                               | Change                                                                                                                   |
| --- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| 1   | `src/app/reports/monthly-sales/monthly-salesSeed.ts` L92           | `product?.name \|\| tp.product_name \|\| "Unknown"` → **`tp.product_name \|\| product?.name \|\| "Unknown"`**            |
| 2   | `src/app/reports/monthly-sales/client.tsx` L152                    | same change (client mirror)                                                                                              |
| 3   | `src/app/reports/daily-sales/page.tsx` L138-175                    | `transaction_products` select me `product_name` add; `item.product_name \|\| prod?.name \|\| "Unknown"`                  |
| 4   | `src/app/reports/custom-sales/custom-salesSeed.ts` L40, L65        | select me `product_name` add; snapshot-first fallback                                                                    |
| 5   | `src/app/reports/custom-sales/client.tsx` L124, L150               | same (client mirror)                                                                                                     |
| 6   | `src/app/reports/custom-service/custom-serviceSeed.ts` L36-41, L64 | `transaction_services` select me `service_name` add; `service?.name \|\| ts.service_name \|\| "Unknown"`                 |
| 7   | `src/app/reports/custom-service/client.tsx` L134, L150             | same (client mirror)                                                                                                     |
| 8   | `src/app/api/print-custom-service/route.ts` L52-54, L86            | `service_name` select + snapshot-first fallback                                                                          |
| 9   | `src/app/api/public/job-status/route.ts` L152-155                  | services: `ts.service_name \|\| serviceNames[s.service_id] \|\| "Unknown"` (products already snapshot-first L175-176 ✅) |
| 10  | `src/app/api/print-job-status/route.ts` L145                       | same services snapshot-first                                                                                             |

**Note:** client.tsx aur seed dono same logic rakhte hain (SSR seed + client
fetch) — dono update karna zaroori hai, warna view aur print alag dikhega.

**Acceptance:**

- Master rename → purane job/report/print me **purana naam**.
- Master soft-delete → purane record me **purana naam** (na "Unknown").
- Totals har jagah same rahein (snapshot price).
- New job/sale me current naam/price.

**Tests (Phase 1):**

- Naya `src/app/reports/custom-service/custom-serviceSeed.test.ts` — mock
  supabase (pattern: `src/lib/attendance-derive.test.ts`):
  - snapshot present + master renamed → report me snapshot naam.
  - master soft-deleted → report me snapshot naam, total unchanged.
- Monthly-sales / custom-sales seed tests same pattern (snapshot-first lock).
- Job-status route test: service snapshot-first.

---

## Phase 2 — Direct Sale product name snapshot (schema change)

`direct_sale_items` me naam snapshot nahi hai → hard delete par invoice me
"Unknown". Fix:

### 2a. Migration (owner-applied, live DB read-only rule)

```sql
-- new incremental migration: supabase/migrations/20261205_direct_sale_item_name.sql
alter table public.direct_sale_items
  add column if not exists product_name text;

update public.direct_sale_items dsi
set product_name = pl.name
from public.product_list pl
where dsi.product_id = pl.id
  and dsi.product_name is null;
```

- Canonical schema file (`20260913000000_..._schema_idempotent.sql`) me bhi
  column mirror karo.
- Migration run **owner** karega (assistant live DB par read-only).

### 2b. Code

- `src/app/direct-sales/components/SaleForm.tsx`:
  - insert (L333-336) me `product_name` bhi save karo (row ke `product_name`
    se, ya `productsRef` se current naam).
  - edit save (L440+) me bhi.
  - load (L309-342): `product_name` select karo; `i.product_name ||
pMap.get(...) || "Unknown Product"`.
- `src/app/direct-sales/[id]/view/layout.tsx` L90-104:
  `i.product_name || pMap.get(i.product_id) || "Unknown"`.

### 2c. Backup/restore surfaces (AGENTS.md golden rule — isi commit me)

- `docs/backup_restore_contract.md` — `direct_sale_items` column list
  (L199-203 ke aas-paas) me `direct_sale_items.product_name` declare.
- `src/app/backup/page.tsx` L139 static fallback:
  `direct_sale_items: ["id", "sale_id", "product_id", "product_name", "qty", "price"]`.
- `src/lib/backupSchema.ts` — columns OpenAPI se aate hain; sirf confirm karo
  ki live schema me nayi column dikh rahi hai (generated/identity list me
  nahi aati).
- Gate: `npm run verify:data` (schema:drift + backup:contract) green.

**Acceptance:**

- Purani direct-sale invoice me naam snapshot rahe.
- Naya sale save → `product_name` snapshot.
- Backup me `direct_sale_items.product_name` present; purana backup restore
  par nayi column NULL rahe (purana data preserve, table delete nahi).

**Tests (Phase 2):**

- SaleForm insert payload test: `product_name` column present.
- Invoice view test: snapshot-first + fallback.
- `backupSchema.test.ts` / backup contract test: `direct_sale_items.product_name`
  declared (agar contract test enumerate karta hai).

---

## Phase 3 — HSN snapshot (optional — owner decision)

**Problem:** old invoice reprint par aaj ka HSN aata hai
(`print-bill`, `print-combined-invoice`, job view live `product_list`/
`service_list` se). Amount par asar nahi, GST audit par asar.

**Design (agar approve):**

```sql
alter table public.transaction_products add column if not exists hsn text;
alter table public.transaction_services add column if not exists hsn text;
-- backfill: master se purane rows ko current HSN
update public.transaction_products tp
set hsn = pl.hsn from public.product_list pl
where tp.product_id = pl.id and tp.hsn is null;
```

- Job save/edit: snapshot `hsn` (`jobs/new/page.tsx`, `jobs/[id]/edit/page.tsx`).
- Job view + prints: `snapshot || live` fallback
  (`jobViewQueries.ts`, `print-bill`, `print-combined-invoice`).
- Backup contract + `verify:data` same rule.
- Current HSN theek lage to **skip** — default recommendation: skip Phase 3
  jab tak GST requirement confirm na ho.

---

## Phase 4 — Hard-delete protection (optional)

Abhi `transaction_products` / `transaction_services` / `direct_sale_items`
par master ki FK nahi hai → SQL se hard delete possible.

**Options:**

1. FK `on delete restrict` — history referenced ho to master delete hi nahi.
   Migration se pehle orphan rows check karna padega.
2. DB trigger — hard delete par exception, soft delete allow.
3. Policy — sirf soft delete + restricted DB access (abhi yahi chal raha hai).

**Recommendation:** Phase 2 (snapshot) ke baad policy par chhodo; FK tab add
karo jab orphan-row audit ho jaye. P4 ko Phase 1-2 ke saath mat karo.

---

## Phase 5 — Valuation report semantics (owner decisions)

| Report                                               | Decision needed                                                                                                                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Financial Report → Current Stock Value               | live price **sahi** hai — no change (confirm)                                                                                                                                         |
| Financial Report → Stock Added Value (Selling Price) | `inventory_list.purchase_cost` use karo (actual cost) ya label "current price basis" clarify karo; historical selling price chahiye to `inventory_list.selling_price` snapshot column |
| Stock Valuation report                               | "Include discontinued" toggle add karo (discontinued/deleted stock ab report se gayab hota hai)                                                                                       |
| Requirement List                                     | active-only intentional — no change                                                                                                                                                   |

Yeh product/business decisions hain; Phase 1-2 ke baad alag ticket.

---

## Rollout

1. **Phase 1 commit** — sirf display changes + tests. Push owner OK ke baad.
2. **Phase 2 commit** — migration SQL + code + backup contract + verify:data.
   Migration run owner karega; assistant code side.
3. **Phase 3/4/5** — owner decisions ke baad.
4. Live DB: read-only rule — koi data write migration ke through owner only.

## Verification (har phase)

- `npm run typecheck`
- Focused ESLint: `npx eslint <changed files>`
- Prettier: `npx prettier --check <changed files>`
- `npx vitest run <focused tests>`
- Phase 2 ke baad: `npm run verify:data`
- Manual smoke: purane job view/print + custom-service report + direct-sale
  invoice (rename/delete master ko temporarily karo, snapshot naam check).

## AI context check (AGENTS.md golden rule)

`src/lib/gemini-tools.ts` me `direct_sale_items` / `transaction_products` /
`transaction_services` ka koi reference **nahi hai** (grep verify kiya) —
isliye AI prompt/tool/query change ki zarurat nahi. Agar Phase 2 me naya
searchable identifier aaye (product_name snapshot) to AI search clause add
karna — abhi koi nahi.

## Open questions (owner)

1. Phase 3 (HSN snapshot) chahiye ya skip?
2. Phase 4 (FK restrict) abhi ya orphan audit ke baad?
3. Stock Added Value report: `purchase_cost` ya "current price basis" label?
4. Stock Valuation me discontinued stock dikhana hai ya nahi?
