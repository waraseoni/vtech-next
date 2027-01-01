# PO Internal Estimate Follow-ups — Plan

Goal: extend the internal-only PO cost estimate into a full internal planning/audit aid, without ever exposing prices or estimates to suppliers.

Rules:

- Estimate and all derived values are internal-only. Supplier print (`/api/print-purchase-order`) and WhatsApp message stay quantity-only.
- Free-tier only. No paid service.
- Schema change requires backup/restore surface updates and `npm run verify:data`.
- AI context update only if a new searchable field/route/business rule is added.

## Features (ranked)

1. Persist internal estimate on the PO (`estimated_total`).
2. Estimate vs actual comparison after receive.
3. Supplier price history per product.
4. Freight/expense inclusion in estimate.
5. Margin preview (cost vs selling price).
6. Internal-only CSV export.
7. Zero/missing cost alerts.
8. Supplier-specific cost basis.
9. Audit trail entry on PO create/update.
10. Quick reorder suggestions (phase 2, needs stock/alert integration).

## Phase 1 — Persist + compare + richer estimate (this pass)

### Schema

- Add `estimated_total numeric(15,2) not null default 0` to `purchase_orders`.
- Update `supabase/migrations/...` and final full schema.
- Update `src/app/backup/page.tsx` static column list and `docs/backup_restore_contract.md`.
- Run `npm run verify:data`.

### UI (Create/Edit PO modal)

- Products query: `id, name, cost_price, price, alert_quantity`.
- Latest purchase cost query: global from `inventory_list`.
- Supplier-specific latest purchase cost query: filter by selected supplier.
- Cost basis: supplier-specific latest → global latest → product `cost_price`.
- Estimate expenses input (internal only).
- Estimate table: product, cost basis, qty, amount, suggested qty (phase 2 placeholder).
- Margin preview: estimated selling value and margin.
- Zero-cost alert count.
- Price history: last 5 purchase costs for selected product.
- Export estimate CSV (client-side).
- Save `estimated_total` in create/edit payload.
- Activity log includes estimated total.

### List/Detail

- Show `estimated_total` vs `total_amount` where available (internal-only styling/label).

## Phase 1b — Detail page internal estimate (implemented)

- `/inventory/purchase-orders/{id}` par internal estimate card.
- Shows estimated total, actual total, variance.
- Old POs with no estimate: current product-cost estimate + save/update button.
- Item-level estimate (`estimated_unit_cost`) now stored and shown in detail table (Est. Unit, Actual Unit, Diff).
- Activity log entry on estimate save/update.
- Supplier print/WhatsApp unchanged.

## Phase 2 — Quick reorder suggestions

- Fetch available stock and alert_quantity per product.
- Suggest qty = max(0, alert_quantity - available).
- Keep optional/auto-fill only, never mandatory.

## Verification

- `npm run verify:data`
- `npx tsc --noEmit`
- `npx eslint` on changed files
- `npx prettier --check` on changed files
- Manual: supplier print/WhatsApp unchanged; estimate internal only.
  EOF
  echo done
