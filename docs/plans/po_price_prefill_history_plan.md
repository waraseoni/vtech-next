# Plan — PO Receive Price Prefill + Purchase Cost History (Phase 1 + Phase 2)

> Date: 2026-12-06
> Findings: `docs/PO_PRICE_PREFILL_HISTORY_FINDINGS.md`
> Goal: Receive modal me default cost/sale price dikhao; purchase history UI surface karo.
> Principle: Data `inventory_list` me pehle hai — Phase 1 frontend-only, Phase 2 optional schema.

---

## Phase 1 — Recommended (frontend-only, no migration)

### P1.1 Receive modal prefill (product cost + sell price)

**Files:**
- `src/app/inventory/purchase-orders/[id]/page.tsx` — detail receive
- `src/app/inventory/purchase-orders/page.tsx` — list ReceiveModal

**Changes:**

1. **Product query extend** (dono jagah, abhi sirf `id, name`):
   ```ts
   .from("product_list")
   .select("id, name, cost_price, price")
   ```
   - Detail page: `fetchPO` ke andar `prods` map me `cost_price` + `price` store karo
   - List page: `po-products` query (line ~958) ya receive ke waqt on-demand fetch

2. **Prefill on modal open** (abhi `setReceiveCosts({})` / `setCosts({})`):
   ```ts
   // har outstanding item ke liye default:
   setReceiveCosts(
     Object.fromEntries(
       items.filter(i => outstanding > 0).map(i => [i.product_id, {
         unit_cost: Number(productCostMap.get(i.product_id) ?? 0),
         sell_price: Number(productSellMap.get(i.product_id) ?? 0),
       }])
     )
   );
   ```
   - Prefill tabhi karo jab modal open ho (existing useEffect)
   - Agar `cost_price = 0` (product master me set nahi) → blank hi rahe (Unpriced flow same)

3. **Last-purchase hint** (optional, small):
   - `inventory_list` se latest `purchase_cost` + `stock_date` per product (receive open par ek query)
   - Price field ke neeche chhota text: `Last purchase: ₹100 · 15 Nov 2026`
   - Ye sirf **reference** hai — prefill source **`product_list.cost_price`** rahega

4. **UX guard:**
   - Prefill **visible default** hai, auto-submit nahi — user ko dikhta hai jo save hoga
   - Agar user prefill change kare → wahi value save (existing onChange same)
   - `allowUnpriced` logic same: prefill 0 ho to Unpriced path

**Acceptance:**
- [ ] Receive modal khule to har outstanding item me cost = `product_list.cost_price`, sell = `product_list.price` (jab set ho)
- [ ] Same price wale case me user sirf qty check karke submit kar sake
- [ ] Price alag ho to override kar sake, submit par wahi jaye
- [ ] cost_price = 0 wale product par blank + Unpriced flow intact
- [ ] Detail + list dono receive flows me same behaviour
- [ ] `npm run typecheck` ✅ + `npm run build` ✅

---

### P1.2 Stock-In History me purchase cost + supplier surface

**File:** `src/app/inventory/[id]/page.tsx` (+ `inventoryDetailSeed.ts` agar server seed chahiye)

**Changes:**

1. **Stock-In table columns** (abhi: `#, Date, Quantity, Place, Actions`):
   ```
   # | Date | Qty | Purchase Cost (₹/unit) | Line Total | Supplier | Place/PO | Actions
   ```
   - `purchase_cost` — `inventory_list` me already hai (`select("*")`)
   - Line Total = `quantity × purchase_cost`
   - Supplier: `supplier_id` → `supplier_list.name` join/fetch (ek query `.in("id", ids)`)

2. **Product header me last-purchase badge** (optional):
   ```
   Last purchase: ₹100 · 15 Nov 2026 (Supplier Name)
   ```
   - `stockIn` me `stock_date` desc order me pehla row with `purchase_cost > 0`

3. **Type update:** `StockIn` interface me add:
   ```ts
   purchase_cost: number;
   courier_charges?: number;
   ```

**Acceptance:**
- [ ] Product detail Stock-In History me har batch ka purchase cost dikhe
- [ ] Supplier naam dikhe (jab `supplier_id` set ho)
- [ ] Line total sahi (`qty × purchase_cost`)
- [ ] "Alag-alag khareedi me kitne me khareeda" — date-wise clear ho
- [ ] Purane rows (purchase_cost=0 ya null) gracefully handle ho

---

### P1.3 (Optional) Derived price-over-time view

**Sirf agar Phase 1.2 se satisfy na ho:**

- Product detail me chhota "Purchase Price Trend" section
- `inventory_list` rows (date asc) se sparkline/table:
  ```
  15 Nov 2026  ₹100  Qty 10  Supplier A  PO-123
  02 Dec 2026  ₹120  Qty 5   Supplier A  PO-145
  ```
- **No new table** — same data, better presentation

---

## Phase 2 — Optional (schema change, owner apply)

> Tabhi karo jab explicit **effective-dated cost audit trail** chahiye
> ("1 Jan se ₹100 tha, 15 Jan se ₹120") — WAC + inventory_list se nahi milta.

### P2.1 `product_cost_history` table

```sql
-- supabase/migrations/<date>_product_cost_history.sql
create table if not exists public.product_cost_history (
  id bigint generated always as identity primary key,
  product_id integer not null references public.product_list(id),
  cost_price numeric(15,2) not null,
  effective_date date not null default current_date,
  source text not null default 'po',  -- 'po' | 'manual' | 'correction'
  purchase_order_id bigint,
  supplier_id bigint,
  qty numeric(12,2),
  unit_cost numeric(12,2),
  notes text,
  date_created timestamp with time zone default now(),
  date_updated timestamp with time zone default now()
);
-- RLS + authenticated policy (project style)
-- Index: (product_id, effective_date desc)
```

**Golden Rule (AGENTS.md):** Schema change = backup/restore update bina bole:
- `docs/backup_restore_contract.md` me declare karo
- `src/lib/backupRestore.ts` ya `backupSchema.ts` (FK parent vs identity)
- `src/app/backup/page.tsx` static lists sync
- Gate: `npm run verify:data`

### P2.2 Write paths

1. **`receive_po_receipt` RPC** extend (ya app-level post-receive hook):
   - Agar `unit_cost ≠ product_list.cost_price` (current) → insert history row
   - `source='po'`, `purchase_order_id`, `supplier_id`, `qty`, `unit_cost`
2. **Product manual cost edit** (`source='manual'`)
3. **Price correction** (`src/lib/poPricing.ts`) → `source='correction'`

### P2.3 UI

- Product detail: "Cost History" tab/section — effective_date wise table
- Receive modal: "Will change cost from ₹X → ₹Y effective DATE" preview (optional)

### P2.4 AI context (AGENTS.md golden rule)

Agar naya table/field aaye:
- `src/lib/gemini-tools.ts` `buildSystemPrompt()` + tool descriptions + query clauses
- `src/lib/gemini-tools.test.ts` contract test clamp
- Naya searchable identifier ho to 5-jagah rule (jobSearchFilter etc.) — yahan product cost history sirf AI read tool ho sakta hai

---

## Execution Order (recommendation)

| Step | Ka | Owner action |
|---|---|---|
| 1 | P1.1 Receive prefill (detail + list) | — |
| 2 | P1.2 Stock-In History columns + supplier | — |
| 3 | Typecheck + build + focused tests | — |
| 4 | Commit/push | **Owner OK** |
| 5 | (Decide) P1.3 price trend UI | Owner |
| 6 | (Decide) P2 schema + RPC + backup surfaces | Owner apply migration |

---

## Out of Scope (abhi)

- ❌ Weighted-average costing method change (WAC → Last-Cost)
- ❌ Receive flow redesign ("PO me price nahi" intentional hai)
- ❌ Sell price auto-overwrite (first-receive preserve rule sahi hai)
- ❌ Supplier invoice auto-parse / GST match
- ❌ Backfill of historical purchase_cost (jo hai wahi truth)

---

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Prefill galat lage to user bhool jaye submit kare | Visible default + last-purchase hint; user edit kare to wahi save |
| `cost_price` WAC hai, "set cost" se match na kare pichhli khareedi se | Hint me last purchase alag dikhao; prefill source documented |
| Supplier name fetch fail | Graceful: `supplier_id` hi dikhao ya "—" |
| Purane stock-in rows `purchase_cost=0` | UI: `—` ya "N/A", line total skip |
| Phase 2 migration live DB par | Owner SQL Editor se apply (assistant nahi chalayega) |

---

## Test Plan

1. **Manual — Receive prefill:**
   - Product with `cost_price=100, price=150` → modal me 100/150 dikhe
   - Same price submit → PO total, inventory purchase_cost, WAC update correct
   - Override to 120 → save par 120, WAC shift
   - `cost_price=0` product → blank, Unpriced path
2. **Manual — Stock-In History:**
   - 2+ receipts alag price → dono rows me cost, supplier, date clear
   - Supplier null → graceful
3. **Automated:**
   - `npm run typecheck`
   - `npm run build`
   - Existing PO tests (agar koi ho) green
   - Phase 2 lage to: `npm run verify:data` + `npx vitest run src/lib/gemini-tools.test.ts`

---

## Status

| Phase | Status |
|---|---|
| P1.1 Receive prefill | ✅ Done (detail + list + seed mirror) |
| P1.2 Stock-In History surface | ✅ Done (cost, line total, supplier, stock-cost footer, last-purchase badge) |
| P1.3 Price trend (optional) | ⬜ Not started — P1.2 se mostly covered |
| P2 Cost history table (optional) | ⬜ Not started — owner decision |

### P1.1/P1.2 shipped (2026-12-06)

**Files changed:**
- `src/app/inventory/purchase-orders/[id]/page.tsx` — product query `cost_price, price`; receive open pe prefill; master-cost hint ("Product master: ₹X · changed")
- `src/app/inventory/purchase-orders/page.tsx` — POItem `master_cost/master_sell`; ReceiveStockModal prefill + hint; subtitle "Prices pre-filled from product master"
- `src/app/inventory/purchaseOrdersSeed.ts` — seed mirror (same fields)
- `src/app/inventory/[id]/page.tsx` — StockIn `purchase_cost/courier_charges`; supplier names fetch; table cols Purchase Cost / Line Total / Supplier / Place-PO; stock-cost footer; last-purchase badge
- `src/app/inventory/inventoryDetailSeed.ts` — seed mirror (same fields + `supplierNames`)

**Gates:** `npm run typecheck` ✅ · `npm run build` ✅ · eslint changed files ✅
