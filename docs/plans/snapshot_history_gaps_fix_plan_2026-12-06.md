# Snapshot-First History Gaps — Fix Plan

> Created: 2026-12-06
> Status: **Implemented & Verified** (2026-12-06)
> Companion docs:
> - `docs/PRODUCT_SERVICE_HISTORY_FINDINGS.md`
> - `docs/PRODUCT_SERVICE_HISTORY_FIX_PLAN.md`
>
> Trigger: Post-pull code review (`8c4fb109..5540e87e`) identified remaining live-first / missing-select spots after Phase 1 & Phase 2 (`ef68ba4d`, `3ff4dbab`).

---

## 1. Identified Gaps (7 spots)

| # | File | Gap | Impact |
| - | ---- | --- | ------ |
| 1 | `src/app/direct-sales/[id]/view/layout.tsx` (L71) | `direct_sale_items` `.select("id, product_id, qty, price")` omits `product_name` | SSR invoice seed always sees `product_name = undefined` and falls back to live `product_list.name` |
| 2 | `src/lib/queries/direct-sale.ts` (L68, L92) | `fetchDirectSale()` omits `product_name` from `.select()` and uses `pMap.get(i.product_id) \|\| "Unknown"` | Client navigation / React Query refetch overwrites SSR snapshot with live product name (or `"Unknown"` if deleted) |
| 3 | `src/lib/server-direct-sale.ts` (L132, L157) | `fetchSaleFormSeed()` omits `product_name` from `.select()` and maps `pMap.get(i.product_id) \|\| "Unknown Product"` | Opening `/direct-sales/[id]/edit` loads live master name into `SaleForm` and re-save overwrites the snapshot |
| 4 | `src/app/api/print-direct-sale-invoice/route.ts` (L148, L164) | Selects only `id, hsn` from `product_list`; `product_name: it.product_name` has no fallback | Null/blank `product_name` (legacy or un-backfilled rows) renders blank/null in printable invoice HTML |
| 5 | `src/app/api/print-custom-sales/route.ts` (L89) | Uses `product?.name \|\| tp.product_name \|\| "Unknown"` (live-first) | Printable Custom Sales report disagrees with UI/SSR (`custom-salesSeed.ts`) when a product is renamed |
| 6 | `src/app/api/print-monthly-sales/route.ts` (L94) | Uses `product?.name \|\| tp.product_name \|\| "Unknown"` (live-first) | Printable Monthly Sales report disagrees with UI/SSR (`monthly-salesSeed.ts`) when a product is renamed |
| 7 | `src/lib/ledger-data.ts` (L266, L305, L324) | `direct_sale_items` select omits `product_name`; walk-in/client sale item label uses live `productMap` only | Cash-flow / ledger report shows renamed or missing product name for historical direct sales |

---

## 2. Design & Implementation Plan

1. **Shared Snapshot Helper (`src/lib/snapshotName.ts`)**
   - `resolveSnapshotName(snapshotName, liveName, fallback = "Unknown")`: trims and returns `snapshotName` if non-empty, else `liveName` if non-empty, else `fallback`.
   - `fetchMissingProductNameMap(supabase, items)`: collects distinct `product_id`s only for rows lacking a non-empty `product_name` and fetches `id, name` from `product_list` (avoids unnecessary lookup when all rows have snapshots).

2. **Direct-Sale Readers & Print**
   - `src/app/direct-sales/[id]/view/layout.tsx`: select `product_name` on `direct_sale_items`; use `fetchMissingProductNameMap` + `resolveSnapshotName`.
   - `src/lib/queries/direct-sale.ts`: select `product_name` on `direct_sale_items`; use `fetchMissingProductNameMap` + `resolveSnapshotName`.
   - `src/lib/server-direct-sale.ts`: select `product_name` on `direct_sale_items`; use `fetchMissingProductNameMap` + `resolveSnapshotName(..., "Unknown Product")`.
   - `src/app/api/print-direct-sale-invoice/route.ts`: select `id, name, hsn` from `product_list`; map `product_name` with `resolveSnapshotName(it.product_name, nameMap[it.product_id])`.

3. **Sales Print Routes & Cash-Flow Ledger**
   - `src/app/api/print-custom-sales/route.ts`: switch to `resolveSnapshotName(tp.product_name, product?.name)`.
   - `src/app/api/print-monthly-sales/route.ts`: switch to `resolveSnapshotName(tp.product_name, product?.name)`.
   - `src/lib/ledger-data.ts`: add `product_name` to `direct_sale_items` select; resolve walk-in & client sale `product_name` snapshot-first (`firstItem?.product_name?.trim() || prod?.name || (items.length > 1 ? "Multiple Items" : null)`).

4. **Tests**
   - `src/lib/snapshotName.test.ts`: unit tests for `resolveSnapshotName` and `fetchMissingProductNameMap`.
   - `src/lib/queries/direct-sale.test.ts`: tests `fetchDirectSale` snapshot-first + live fallback when snapshot is null.
   - `src/lib/server-direct-sale.test.ts`: tests `fetchSaleFormSeed` snapshot-first on edit seed.
   - `src/app/api/print-custom-sales/route.test.ts` & `src/app/api/print-monthly-sales/route.test.ts`: verify printed HTML uses snapshot `product_name` over renamed master `product_list.name`.
   - `src/app/api/print-direct-sale-invoice/route.test.ts`: verify printed invoice HTML uses snapshot `product_name` and falls back to live name when snapshot is null.

5. **AI Context & Schema Rules (`AGENTS.md`)**
   - No DB schema/migration changes in this fix (all columns already exist from `20261205_direct_sale_item_name.sql`).
   - `src/lib/gemini-tools.ts` does not query `direct_sale_items`, `transaction_products`, or `transaction_services` (verified via grep) — no AI prompt/tool changes needed.

---

## 3. Verification Gates

- `npm run typecheck`
- `npx eslint` on all touched files
- `npx prettier --check --end-of-line auto` on all touched files
- `npx vitest run` (new focused tests + full suite)
- `npm run verify:data`
