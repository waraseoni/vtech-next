# PO Internal Estimate + Repeat PO — Implementation Plan

## Goal

Improve the purchase-order internal estimate feature with best practices and add a
"Repeat PO" option that auto-copies items with editable quantities.

## Phase 1 — Repeat PO (highest user value)

### 1.1 Repeat button on PO detail page
- Add a "Repeat PO" button next to Edit/Print on `/inventory/purchase-orders/[id]`.
- On click, store the PO's items + supplier + notes in sessionStorage under key
  `po_repeat_meta` and navigate to `/inventory/purchase-orders?repeat=1`.

### 1.2 List page repeat handling
- On mount, check `?repeat=1` query param.
- Read `po_repeat_meta` from sessionStorage, clear it.
- Set `initialDraft` with the PO's items (product_id, product_name, qty_ordered).
- Set `initialSupplierId` from the PO's supplier_id.
- Set `initialNotes` and `initialExpectedDate` from the PO.
- Open the CreatePOModal in create mode (not editing).

### 1.3 Modal changes
- Add `initialNotes` and `initialExpectedDate` props to CreatePOModal.
- Initialize notes and expectedDate from these when not editing.
- Existing add/remove line and qty edit already work.

## Phase 2 — Estimate best practices (quick wins)

### 2.1 Include expenses in detail estimate
- Add `expenses` to `currentCostEstimate` calculation on detail page.
- Update the "Current estimate" label to show item + expense breakdown.

### 2.2 Show basis source per item
- Add a small badge/tooltip on Est. Unit cell showing source: "Supplier latest",
  "Global latest", or "Cost price".

### 2.3 Missing-cost prompt
- When an item has no cost basis (estimate_basis = 0), show a warning icon
  with a link to update the product cost price.

### 2.4 Lock estimate after receive
- Once PO is received/partially received, disable "Update estimate" button.
- Show a note: "Estimate locked after first receive."

## Phase 3 — Estimate best practices (medium effort)

### 3.1 Item-level variance after receive
- Add "Est. vs Actual" diff column showing received unit cost vs saved estimate.
- Color-code: green if actual <= estimate, red if actual > estimate.

### 3.2 Estimate audit trail
- Add `estimate_updated_by` and `estimate_updated_at` columns to purchase_orders.
- Log who saved/updated and when in activity log.

### 3.3 Basis source display on detail page
- Show a small text under "Current estimate" indicating the basis used.

## Phase 4 — Estimate best practices (higher effort)

### 4.1 Historical accuracy dashboard
- Add a report page showing estimate vs actual across POs over time.

### 4.2 Supplier comparison for reorder
- Show latest cost by supplier for each product in the create modal.

### 4.3 Bulk recalculate old POs
- Add a button on PO list to recalculate estimates for all POs without one.

### 4.4 Management-only internal estimate report
- Export CSV/PDF with estimate, actual, variance by PO and item.

## Files to touch

- `src/app/inventory/purchase-orders/[id]/page.tsx` — Repeat button, basis source, missing-cost prompt, expense in estimate, lock estimate
- `src/app/inventory/purchase-orders/page.tsx` — Repeat handling, initialNotes/initialExpectedDate props
- `src/app/inventory/purchaseOrdersSeed.ts` — no change needed
- `docs/backup_restore_contract.md` — if new columns added (Phase 3.2)
- `src/lib/gemini-tools.ts` — update AI context if new features added

## Status

- Phase 1 (Repeat PO): implementing now
- Phase 2 (quick wins): implementing now
- Phase 3-4: planned, not started