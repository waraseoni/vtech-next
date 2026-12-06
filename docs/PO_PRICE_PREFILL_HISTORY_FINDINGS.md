# PO Receive — Price Prefill + Purchase Cost History: Findings

> Date: 2026-12-06
> Owner ka sawal: Receive ke waqt item ke price field me pehle se set cost dikhaye;
> price same ho to theek, alag ho to us date se naya cost effective + item ki
> purchase price history bhi maintained rahe. Best practice suggest karo.

---

## 1. Vartman Sthiti (Current State)

### 1.1 PO lifecycle (aaj)

| Step | Kya hota hai | Price kahan |
|---|---|---|
| PO create | Supplier + items (qty) select | **Kahin nahi** — by design |
| PO ordered | Status update, supplier ko bheja | — |
| **Receive** | Qty + **unit_cost + sell_price** manually type | Receive modal (blank se) |
| Receive RPC | Stock-in + weighted-avg cost update | `inventory_list.purchase_cost` → `product_list.cost_price` |
| Post-receive | "Enter Invoice Price" correction | Same fields, `poPricing.ts` |

**By design:** `20260918_po_pricing_flow.sql` — *"PO me price nahi, receive ke waqt price enter ho."*
Ye intentional hai (supplier invoice aane par actual price pata chalta hai).

### 1.2 Receive modal — price fields aaj kaise bharte hain

**Source:** `src/app/inventory/purchase-orders/[id]/page.tsx` (detail) aur `page.tsx` (list ReceiveModal)

```
useEffect(open pe):
  setReceiveCosts({})   // ← blank start — product ka cost_price/price kabhi load hi nahi hota
```

- `product_list` sirf `select("id, name")` hota hai — **`cost_price` / `price` fetch hi nahi**
- Input: `value={uc || ""}` → user ko **har baar manually type** karna padta hai
- Agar price bhule → "Unpriced" checkbox (baad me correct karne ke liye)

**Pain:** Adhiktar items ka cost pehle se product master me set hai, phir bhi receive par
zero se type — time + typo risk + "Unpriced" flow ka unnecessary use.

### 1.3 Receive ke baad kya update hota hai (`receive_po_receipt` RPC)

| Field | Update rule |
|---|---|
| `inventory_list` (nayi row) | `purchase_cost = unit_cost + expense_per_unit`, `stock_date = current_date`, `supplier_id`, `purchase_order_id` |
| `purchase_order_items.unit_cost` | Sirf **pehli baar** set (0 ho to) |
| `product_list.cost_price` | **Weighted average** = Σ(qty × purchase_cost) / Σ(qty) over all `inventory_list` rows |
| `product_list.price` (sell) | **First receive** pe set (agar 0 ho), baad me preserve |
| `purchase_orders.total_amount` | Σ(qty_received × unit_cost) |

### 1.4 Purchase price history — data pehle se hai!

`inventory_list` **har stock-in batch** store karta hai:

```
product_id | quantity | stock_date | supplier_id | purchase_cost | purchase_order_id
```

Ye **de-facto purchase price history** hai — alag-alag khareedi me kitne me khareeda,
kisne, kab — sab `inventory_list` me hai.

**Par UI me surface nahi:**

| Surface | Kya dikhta hai | Kya missing hai |
|---|---|---|
| `/inventory/[id]` Stock-In History | Date, Qty, Place, PO ref | **`purchase_cost` nahi**, **supplier nahi**, total value nahi |
| `/inventory/[id]` header | Current `cost_price` + margin | Kab se effective, pichhli khareedi kya thi — nahi |
| Supplier ledger | PO-level amounts | Product-wise price-over-time nahi |
| Supplier purchases report | Avg unit cost (period) | Per-product history nahi |
| Receive modal | Blank inputs | Prefill nahi, last purchase price reference nahi |

**No `product_cost_history` table** exists (grep confirm).

### 1.5 Costing method aaj

**Weighted Average Cost (WAC)** — industry-standard, already implemented.
Naya khareed price milke average ko **gradually** shift karta hai — sudden "effective from date"
change nahi hota. (FIFO/LIFO/Last-Cost alag methods hain — abhi WAC hai.)

---

## 2. User Ki Soch vs Best Practice (Tulnatmak)

| # | User ki soch | Expert view |
|---|---|---|
| 1 | Receive par pehle se set cost dikhaye | ✅ **Bilkul sahi.** Standard UX (Tally, Zoho, Odoo sab last/default price prefill karte hain). |
| 2 | Agar price same → theek | ✅ Sahi — most common case. Prefill = 0 friction. |
| 3 | Agar price alag → us date se naya cost effective | ⚠️ **Partially.** Aaj WAC se cost_price update hota hai (average me mil jata hai), par "us date se effective" ka explicit log nahi. Agar supplier ne ₹100 → ₹120 kiya, to WAC dono ka blend dikhayega (purana stock bhi stock me hai). **Last-cost method** ya **effective-dated history** chahiye to alag design. |
| 4 | Item ki price history rahe (alag khareedi me kitne me) | ✅ **Data pehle se hai** (`inventory_list`). Sirf **UI surface** chahiye — naya table zaroori nahi basic ke liye. |

### Kya galat nahi hai (validation)

- User ne galat nahi socha — **default price + override + history** bilkul standard pattern hai.
- "History chahiye" — ye already exist karta hai, sirf dikh nahi raha.
- "Effective from date" — ye **method choice** ka sawal hai (WAC vs Last-Cost vs Effective-dated), galti nahi.

---

## 3. Expert Advice — Recommended Approach

### Principle: **Data pehle se hai; UX + surface karo; schema tabhi badlo jab zarurat ho.**

### 3.1 Recommended (Best Practice for this codebase)

**A. Receive modal prefill (highest value, no migration)**
- Open pe: `unit_cost = product.cost_price`, `sell_price = product.price`
- Visual cue: "Default cost ₹X — last purchase ₹Y (date)" chhota sa hint
- User same rakhe → 1 click; alag ho to override kare → WAC naturally update
- Product queries me `cost_price, price` add karna hoga (abhi sirf `id, name`)

**B. Purchase history surface (data exists, UI only)**
- Stock-In History table me columns add: **Purchase Cost (₹/unit)**, **Supplier**, **Line Total**
- Optional: product header me "Last purchase: ₹X on DATE (Supplier)" badge
- Ye hi "alag-alag khareedi me kitne me khareeda" ka jawab hai

**C. Costing method — WAC rehne do (recommendation)**
- WAC stock valuation ke liye correct hai (GST/audit friendly)
- "Naya price effective from date" ke liye **explicit history** dikhao, method mat badlo
- Agar future me "last purchase price" alag chahiye (procurement decision ke liye),
  to `inventory_list` se derived ho sakta hai — naya column nahi chahiye

### 3.2 Optional (Phase 2 — sirf agar explicit "cost changed on date" log chahiye)

`product_cost_history` table:
```sql
product_id | cost_price | effective_date | source (po/manual) | supplier_id | qty | unit_cost | notes
```
- Receive par: agar `unit_cost ≠ current cost_price` → row insert
- Manual product edit par bhi log
- Product page: "Cost History" timeline
- **Zarurat tabhi jab** user ko "1 Jan se cost ₹100 tha, 15 Jan se ₹120" jaisa
  **effective-dated audit trail** chahiye — WAC + inventory_list se nahi milta.

### 3.3 Kya NAHI karna chahiye

- ❌ Receive flow ka design ("PO me price nahi") mat todna — intentional hai
- ❌ Weighted-average costing mat badlo bina business decision ke
- ❌ Naya history table mat banao jab `inventory_list` se ho sakta hai (basic ke liye)
- ❌ Sell price auto-overwrite mat karo (first-receive rule already correct hai)
- ❌ Prefill ko "user ne approve kiya" mat assume karo — visible default rakho, submit par jo dikh raha hai wahi save ho

---

## 4. Vartman vs Proposed — Tulnatmak Vivechna

### 4.1 Receive Modal

| Aspect | Abhi (Current) | Proposed (After) |
|---|---|---|
| Price field open pe | Blank (`{}`) | **Prefill** `cost_price` + `price` |
| Product query | `id, name` | `id, name, cost_price, price` |
| User effort (same price) | Type karo har baar | **Dekho, confirm karo** (prefill accept) |
| User effort (price change) | Zero se type | Prefill dekho, **override** karo |
| Last purchase reference | Nahi | Chhota hint: "Last ₹X · DATE" |
| Unpriced misuse | Common (bhool gaye) | Kam (default dikh raha hai) |
| Risk | Typo, bhool jana | Prefill galat lage to user edit kare — visible |

### 4.2 Purchase History

| Aspect | Abhi | Proposed |
|---|---|---|
| Data (`inventory_list`) | ✅ Pura hai | ✅ Wahi |
| Stock-In History cols | Date, Qty, Place, PO | + **Purchase Cost**, **Supplier**, **Line Total** |
| "Kitne me khareeda" | DB me hai, UI me nahi | **Ek nazar me** product page par |
| Price-over-time view | Nahi | Derived from inventory_list (sort by date) |
| Supplier-wise price compare | Report-level avg only | Optional: per-product × per-supplier grouping |

### 4.3 Costing / Effective Date

| Aspect | Abhi | Proposed (Phase 1) | Proposed (Phase 2 optional) |
|---|---|---|---|
| `product_list.cost_price` | WAC | **WAC same** | WAC ya Last-Cost (owner decision) |
| "Effective from date" | Implicit (WAC blend) | History dates dikhao | Explicit `product_cost_history` |
| New price impact | Average me gradual | Same + history me clearly visible | Row insert with `effective_date` |
| Audit trail | inventory_list batch rows | + UI surface | + dedicated timeline |

### 4.4 Effort / Risk

| Phase | Scope | Migration? | Risk | Value |
|---|---|---|---|---|
| **Phase 1** (recommended) | Receive prefill + Stock-In History columns + last-purchase hint | ❌ No | Low (frontend only) | **High** — daily pain khatam |
| **Phase 2** (optional) | `product_cost_history` + product cost timeline UI | ✅ Yes (owner apply) | Medium | Medium — explicit effective-dated audit |
| **Not recommended now** | WAC → Last-Cost method change | Logic + backfill | **High** (stock valuation badlega) | Only if owner explicitly wants |

---

## 5. Data Flow Diagram (Abhi vs Proposed)

```
ABHI:
  Product Master (cost_price=100, price=150)
       │
       ▼  [koi link nahi]
  Receive Modal → blank → user types 100 (ya bhool jaye → Unpriced)
       │
       ▼
  receive_po_receipt → inventory_list.purchase_cost=100
       → product_list.cost_price = WAC(...)

PROPOSED (Phase 1):
  Product Master (cost_price=100, price=150)
       │
       ▼  [PREFILL]
  Receive Modal → unit_cost=100, sell_price=150 (visible default)
       │                    │
       │ same → submit      │ alag → user overrides (e.g. 120)
       ▼                    ▼
  receive_po_receipt → inventory_list row (date, supplier, cost)
       → product_list.cost_price = WAC (same as before)
       → Stock-In History UI me: date | qty | ₹120 | supplier | PO
```

---

## 6. Open Questions (Owner ke liye)

1. **Prefill source:** `product_list.cost_price` (WAC) ya **last purchase price**
   (`inventory_list` latest `purchase_cost`)? — Recommend: **cost_price** (stable),
   last-purchase ko hint me dikhao.
2. **Sell price bhi prefill kare?** — Recommend: haan (`product_list.price`),
   first-receive rule already preserve karta hai.
3. **Phase 2 (`product_cost_history`) abhi chahiye ya Phase 1 sufficient?**
   — Recommend: **pehle Phase 1**, real need dikhe tab Phase 2.
4. **Stock-In History me supplier name** — `supplier_list` join karna hoga
   (abhi sirf `supplier_id`).

---

## 7. References

- `supabase/migrations/20260816_inventory_purchase_orders.sql` — PO schema
- `supabase/migrations/20260918_po_pricing_flow.sql` — receive pricing + WAC
- `supabase/migrations/20260915_required_parts_receive_sync.sql` — latest `receive_po_receipt`
- `src/app/inventory/purchase-orders/[id]/page.tsx` — receive modal (detail)
- `src/app/inventory/purchase-orders/page.tsx` — ReceiveModal (list)
- `src/lib/poPricing.ts` — post-receive price correction
- `src/app/inventory/[id]/page.tsx` — Stock-In History (abhi purchase_cost nahi dikhata)
- `src/app/inventory/inventoryDetailSeed.ts` — inventory detail seed (`inventory_list` select *)

**Plan:** `docs/plans/po_price_prefill_history_plan.md`
