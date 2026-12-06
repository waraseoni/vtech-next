# Product & Service — Historical Jobs/Sales Findings (delete / rename / price change)

> Created: 2026-12-05
> Scope: jab kisi **product** ya **service** ko delete / rename / price-change
> karein, to purane jobs aur sales ke **total, naam aur reports** par kya asar
> padta hai — aur kahan fix zaroori hai.
>
> Companion plan: `docs/PRODUCT_SERVICE_HISTORY_FIX_PLAN.md` (Phase 1 & 2 implemented; follow-up snapshot gaps resolved in `docs/plans/snapshot_history_gaps_fix_plan_2026-12-06.md`).
>
> **Read `docs/DATA_MIGRATION_NOTES.md` before any DB work** (AGENTS.md rule).

---

## 1. Base model — snapshots hain, live links nahi

Jis din job/sale save hoti hai, us din ka naam/price/total us row me lock ho
jata hai. Master table (`product_list` / `service_list`) sirf naye
jobs/sales ke liye hota hai.

| Table                                       | Kya snapshot hota hai                                               |
| ------------------------------------------- | ------------------------------------------------------------------- |
| `transaction_products`                      | `product_id`, **`product_name`**, `qty`, **`price`**                |
| `transaction_services`                      | `service_id`, **`service_name`**, **`price`**                       |
| `transaction_list.amount`                   | Job ka grand total                                                  |
| `direct_sale_items`                         | `product_id`, `qty`, `price` — **`product_name` snapshot nahi hai** |
| `direct_sales.total_amount`                 | Sale ka total                                                       |
| `product_list.price` / `service_list.price` | Live master price                                                   |

Schema refs: `supabase/migrations/20260913000000_final_full_schema_idempotent.sql`
(`product_list` L342, `service_list` L407, `direct_sale_items` L172,
`direct_sales` L182, `transaction_products` L503, `transaction_services` L513).

---

## 2. Totals par asar — DONO safe (no fix needed)

| Action                        | Purana job total | Purana direct-sale total | New job/sale        |
| ----------------------------- | ---------------- | ------------------------ | ------------------- |
| Price change                  | ❌ Nahi badlega  | ❌ Nahi badlega          | ✅ Naya price       |
| Name change                   | ❌ Nahi badlega  | ❌ Nahi badlega          | ✅ Naya naam        |
| Delete (soft `delete_flag=1`) | ❌ Nahi badlega  | ❌ Nahi badlega          | ❌ Dropdown me nahi |
| Status inactive (`status=0`)  | ❌ Nahi badlega  | ❌ Nahi badlega          | ❌ Nahi milega      |

**Proof:**

- Job view: `jobs/[id]/view/jobViewQueries.ts` — products `p.product_name ||
pm[p.product_id]` (snapshot-first) aur services `s.service_name ||
sm[s.service_id]`; total `transaction_list.amount` se.
- Job edit: `jobs/[id]/edit/page.tsx` L403-429 — `transaction_services` /
  `transaction_products` se stored `service_name`/`product_name` + `price`
  load hota hai; re-save par wahi wapas insert hota hai (L899+).
- Direct sale: `direct_sales.total_amount` + `direct_sale_items.price` snapshot;
  `direct-sales/components/SaleForm.tsx` edit mode bhi stored price load karta
  hai (L309-342).
- Financial report: `transaction_services.price`, `transaction_products.qty
  - price`, `direct_sales.total_amount` — sab snapshot.
- Koi trigger/cascade master price ko purani rows me copy nahi karta
  (sirf `date_updated` moddatetime trigger hai).

---

## 3. Naam/display par asar — yahan inconsistency hai

### Product

| Surface                                      | Name change                   | Soft delete                                     | Hard delete (SQL)                          |
| -------------------------------------------- | ----------------------------- | ----------------------------------------------- | ------------------------------------------ |
| Job view                                     | ✅ Purana snapshot naam       | ✅ Safe                                         | ✅ Snapshot                                |
| Job edit                                     | ✅ Purana snapshot            | ✅ Safe                                         | ✅ Snapshot                                |
| Monthly Sales report                         | ❌ **Naya naam** (live-first) | ✅ Snapshot fallback                            | ✅ Snapshot                                |
| Daily Sales report                           | ❌ Naya naam                  | ✅ Safe (no delete filter)                      | ❌ **"Unknown"** (snapshot select hi nahi) |
| Custom Sales report                          | ❌ Naya naam                  | ❌ **"Unknown"** (`delete_flag=0`, no fallback) | ❌ "Unknown"                               |
| Direct Sale invoice                          | ❌ Naya naam                  | ✅ Safe (no delete filter)                      | ❌ **"Unknown"** (name snapshot hi nahi)   |
| Oversold report                              | ❌ Naya naam                  | ✅ Safe                                         | ❌ "Unknown"                               |
| Public / Print Job Status                    | ✅ Snapshot-first             | ✅ Safe                                         | ✅ Snapshot                                |
| Old invoice HSN (bill / combined / job view) | ❌ **Naya HSN** (live lookup) | ✅ Safe                                         | ❌ Blank                                   |

### Service

| Surface                            | Name change                  | Soft delete                                     | Hard delete  |
| ---------------------------------- | ---------------------------- | ----------------------------------------------- | ------------ |
| Job view / edit                    | ✅ Purana snapshot           | ✅ Safe                                         | ✅ Snapshot  |
| Custom Service report              | ❌ **Naya naam**             | ❌ **"Unknown"** (`delete_flag=0`, no fallback) | ❌ "Unknown" |
| Print Custom Service               | ❌ Naya naam                 | ❌ **"Unknown"**                                | ❌ "Unknown" |
| Public / Print Job Status          | ❌ **Naya naam** (live-only) | ✅ Safe                                         | ❌ "Unknown" |
| Financial report (service revenue) | ✅ Snapshot price            | ✅ Safe                                         | ✅ Safe      |
| Old invoice HSN                    | ❌ Naya HSN                  | ✅ Safe                                         | ❌ Blank     |

### Exact problem spots (files + line refs)

| File                                                                                         | Issue                                                                                |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `src/app/reports/monthly-sales/monthly-salesSeed.ts` L92 + `client.tsx` L152                 | `product?.name \|\| tp.product_name` — live-first                                    |
| `src/app/reports/daily-sales/page.tsx` L138-175                                              | `transaction_products` se `product_name` select hi nahi; `prod?.name \|\| "Unknown"` |
| `src/app/reports/custom-sales/custom-salesSeed.ts` L40, L65 + `client.tsx` L124, L150        | snapshot name select nahi; `product?.name \|\| "Unknown"`                            |
| `src/app/reports/custom-service/custom-serviceSeed.ts` L36-41, L64 + `client.tsx` L134, L150 | `transaction_services` se `service_name` select nahi; `service?.name \|\| "Unknown"` |
| `src/app/api/print-custom-service/route.ts` L52-54, L86                                      | same — snapshot name missing                                                         |
| `src/app/api/public/job-status/route.ts` L134-155                                            | services live-only (products snapshot-first ✅ L175-176)                             |
| `src/app/api/print-job-status/route.ts` L135-145, L168                                       | same — services live-only                                                            |
| `src/app/direct-sales/[id]/view/layout.tsx` L90-104                                          | `direct_sale_items` me naam snapshot hi nahi; live lookup                            |
| `src/app/jobs/[id]/view/jobViewQueries.ts` L205-206, L234-237                                | HSN live `product_list`/`service_list` se                                            |
| `src/app/api/print-bill/route.ts` L136-144, L159-172                                         | HSN live; naam snapshot ✅                                                           |
| `src/app/api/print-combined-invoice/route.ts` L184-200, L240-249                             | HSN live; naam snapshot ✅                                                           |

### Delete semantics (current UI)

- Product delete: `src/app/products/page.tsx:141` → `update({ delete_flag: 1 })`
  (**soft delete**, row rehti hai).
- Product status: `:149` → `status = 0 | 1` (inactive).
- Service delete: `src/app/services/page.tsx:143` → `delete_flag = 1`.
- Service status: `:150`.

Koi **hard delete** UI me nahi hai. Lekin `transaction_products`,
`transaction_services`, `direct_sale_items` par master ki **FK nahi hai** —
SQL/backup tool se hard delete possible hai. (`job_required_parts` ki FK
`on delete set null` hai; `stock_counts`/`stock_adjustments` cascade.)
Isliye soft-delete-only policy + UI abhi safe hai, par DB-level hard delete
se history toot sakti hai.

---

## 4. Reports jahan price change se figure badalta hai (sirf product valuation)

| Report                                                   | Behaviour                                                                      | Asar                                                                                             |
| -------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Financial Report → **Current Stock Value**               | live `product_list.price` × net qty                                            | Price change → figure change. **Sahi hai** (current stock = current price).                      |
| Financial Report → **Stock Added Value (Selling Price)** | historical `inventory_list.quantity` × **aaj ka live selling price**           | ❌ Purane mahine ki report bhi price change se badalti hai — historical accounting ke liye galat |
| Stock Valuation report                                   | `.eq("delete_flag",0).eq("status",1)`; value = `available × avg_purchase_cost` | Discontinued/deleted product ka bacha stock **gayab** (DB data safe); price change se asar nahi  |
| Requirement List                                         | active products only                                                           | Intentional (reorder list)                                                                       |

---

## 5. Sujhav (recommendations) — P1…P5

**Design principle:** har historical query me
`snapshot || live || "Unknown"` — **live-first nahi**.

### P1 — Display consistency (no schema change) — sabse pehle

| File                                                          | Change                                                                            |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `reports/monthly-sales/monthly-salesSeed.ts` + `client.tsx`   | `tp.product_name \|\| product?.name \|\| "Unknown"`                               |
| `reports/daily-sales/page.tsx`                                | select me `product_name` add; `item.product_name \|\| prod?.name \|\| "Unknown"`  |
| `reports/custom-sales/custom-salesSeed.ts` + `client.tsx`     | select me `product_name` add; snapshot-first                                      |
| `reports/custom-service/custom-serviceSeed.ts` + `client.tsx` | select me `service_name` add; `service?.name \|\| ts.service_name \|\| "Unknown"` |
| `api/print-custom-service/route.ts`                           | same `service_name` select + fallback                                             |
| `api/public/job-status/route.ts`                              | services me `ts.service_name \|\| serviceNames[...]`                              |
| `api/print-job-status/route.ts`                               | same services snapshot-first                                                      |

### P2 — Direct Sale product name snapshot (schema change)

`direct_sale_items.product_name` add karna padega (abhi naam snapshot hi
nahi hai, isliye hard delete par "Unknown"):

```sql
alter table public.direct_sale_items
  add column if not exists product_name text;

update public.direct_sale_items dsi
set product_name = pl.name
from public.product_list pl
where dsi.product_id = pl.id
  and dsi.product_name is null;
```

- `SaleForm.tsx` insert/update me `product_name` save karo.
- Invoice view: `i.product_name || pMap.get(i.product_id) || "Unknown"`.
- **Backup contract (AGENTS.md golden rule):** `docs/backup_restore_contract.md`
  (L199-203 jaisi column list) me `direct_sale_items.product_name` declare;
  `src/app/backup/page.tsx:139` static fallback columns update; `npm run
verify:data` gate.
- Short-term alternative: soft-delete-only policy bhi kaafi hai (current
  invoice lookup me `delete_flag` filter nahi hai), lekin snapshot better hai.

### P3 — HSN snapshot (optional, GST audit ke liye)

Old invoice reprint par **aaj ka HSN** aata hai. Agar original HSN chahiye:
`transaction_products.hsn` + `transaction_services.hsn` columns add, job
save par snapshot, print/view me `snapshot || live`. Schema change →
backup contract + `verify:data`. Skip agar current HSN theek hai (amount par
asar nahi).

### P4 — Hard-delete protection (optional)

Master ki FK (`on delete restrict`) ya DB trigger — accidental hard delete
se history bachane ke liye. Migration se pehle orphan rows check. Ya
policy: sirf soft delete + restricted DB access (abhi yahi chal raha hai).

### P5 — Valuation report semantics (owner decision)

- Current stock value → live price **sahi**, mat badlo.
- Stock Added Value → `inventory_list.purchase_cost` use karo ya label
  "current price basis" clarify karo. Historical selling price chahiye to
  `inventory_list.selling_price` snapshot column.
- Stock Valuation → "Include discontinued" toggle add karo.

---

## 6. Kya BILKUL nahi karna chahiye

1. ❌ Master price change par purane `transaction_*` rows update karne wala
   trigger — invoices/ledger/GST mismatch.
2. ❌ Job/sale total ko live master se recalculate karna — audit khatam.
3. ❌ Hard delete UI se — soft delete hi rakho.
4. ❌ Reports me live-first name — historical record me snapshot-first.

---

## 7. Bottom line

- **Amounts/totals:** product + service dono me **100% safe** — delete,
  rename, price change se purane job/sale totals nahi badalte.
- **Naam:** kuch reports/prints live master se aate hain → P1 se fix.
- **Direct sale naam:** snapshot nahi hai → P2 se fix.
- **HSN:** old invoice par live → GST audit chahiye to P3.
- **Valuation reports:** price change se historical stock-added value
  badalta hai → P5 me decide karo.
