# Payments UX & Daily Payments Implementation Plan

## Goal
1. Like `daily-done` and `delivered` reports, provide a clear **Daily Payments** view showing which payments arrived today, under which head (`Job`, `Sale`, `On Account`, `Loan`), the associated ID, and whether the payment is `Full` or `Partial`.
2. Ensure **fully settled** jobs and sales (`remaining <= 0` / `state === "paid"` or `"overpaid"`) are excluded by default from payment allocation lists — only **unsettled** (unpaid or partial) jobs and sales should appear.
3. Keep `/payments` as the dedicated payment workspace (with Today's Payments, All Payments, and Pending Bills tabs) and add `/reports/daily-payments` as a focused daily report matching `daily-done` / `delivered`.

---

## Expert UX Improvements Included
- **Unsettled-only by default** in `PaymentAllocationPicker` with an optional `Show settled (N)` toggle for auditing.
- **Auto-Allocate (FIFO / Oldest First)** button in `PaymentAllocationPicker` to distribute a payment across pending bills in one click.
- **Clear badges** for both source (`Job #...`, `Sale ...`, `On Account`, `Loan`) and settlement (`Full`, `Partial`, `Overpaid`, `Unallocated`).
- **Pre-filled receive flow** (`/payments?client_id=X&job_id=Y&amount=Z`).
- **Mode-wise & Source-wise KPIs** (`Cash` / `UPI` / `Bank`, `Job` / `Sale` / `On Account`) plus CSV export and Print.

---

## Phases

### Phase 1: Settled Jobs/Sales Filtering
- Update `src/app/api/payments/allocation-bills/route.ts` to exclude settled bills by default (`remaining > 0`), with optional `?includeSettled=1`.
- Update `src/app/components/PaymentAllocationPicker.tsx` to:
  - Hide settled bills by default with an optional `Show settled (N)` toggle.
  - Add an `Auto-Allocate` button that fills pending bills in order up to the payment net amount.

### Phase 2: Dedicated Daily Payments View (`/reports/daily-payments`)
- Create `src/lib/daily-payments-data.ts` (cookie+RLS Supabase client) to fetch all payments for a given IST date (default today) and compute:
  - Source breakdown: `Job`, `Sale`, `On Account`, `Loan`
  - Linked IDs (`Job #...`, `Sale ...`, `PY-xxxx`)
  - Settlement status (`Full`, `Partial`, `Overpaid`, `On Account`)
  - KPI totals (total received, mode split, source split, full/partial counts)
- Create `src/app/reports/daily-payments/page.tsx` and `src/app/reports/daily-payments/DailyPaymentsBody.tsx` matching the `daily-done` / `delivered` pattern (date selector, source filter, settlement filter, search, print & CSV export).

### Phase 3: Dedicated Payments Page Upgrade (`/payments`)
- Update `src/app/payments/components/PaymentsPageInner.tsx` to provide quick navigation/tab context to **Today's Payments** (`/reports/daily-payments`) and a link from the report back to `/payments`.
- Keep existing CRUD, search, filters, and `AllocationChips` intact.

### Phase 4: AI Context & Verification (Golden Rules)
- No DB schema change required (uses existing `client_payments` and `payment_allocations`).
- Update `src/lib/gemini-tools.ts` (`buildSystemPrompt()`) and `src/lib/gemini-tools.test.ts` to document `/reports/daily-payments` and the unsettled-only allocation rule.
- Run focused Vitest tests:
  - `npx vitest run src/lib/payment-allocation-read.test.ts src/lib/payment-allocation.test.ts src/lib/gemini-tools.test.ts`
