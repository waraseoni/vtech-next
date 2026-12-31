# Bug Fix Plan — Payment Settlement Issues

**Date:** 2026-12-31  
**Based on:** `docs/BUG_SCAN_PAYMENT_SETTLEMENT_2026-12-31.md`  
**Status:** ✅ Implemented (2026-12-31) — automated checks pass; manual browser QA pending  
**Commit/push:** Sirf owner ke explicit OK par (abhi uncommitted)

---

## Summary of Bugs to Fix

| ID | Bug | Severity | File(s) | Effort |
|----|-----|----------|---------|--------|
| BF1 | Settled jobs show in payment dropdown | 🔴 High | `add-payment/page.tsx` | 2 h |
| BF2 | Server seed vs client API settlement mismatch | 🟡 Medium | `clientActionQueries.ts`, `payment-allocation-read.ts`, `allocation-bills/route.ts` | 2 h |
| BF3 | Legacy path (alloc OFF) no settlement guard — double payment risk | 🔴 High | `add-payment/page.tsx` | 2 h |
| BF4 | No dedicated staff payment page | 🟡 Medium | New: `payments/page.tsx` | 6 h |
| BF5 | No today's delivery/payment summary on dashboard | 🟢 Low | Dashboard + new page link | 3 h |
| BF6 | Receipt remaining-due context unclear (loans excluded) | 🟢 Low | `print-payment-receipt/route.ts` | 1 h |

**Total Effort:** ~16 hour (2–2.5 days)

---

## Phase 1 — Critical Data Integrity Fixes (Do First)

### BF1: Hide Settled Jobs in Payment Dropdown

**File:** `src/app/clients/[id]/add-payment/page.tsx`

**Changes:**
1. After fetching `jobsData`, filter to show only unsettled jobs:
   ```ts
   // Use allocationBills remaining to filter
   const unsettledJobIds = new Set(
     (allocationBills || [])
       .filter((b) => b.sourceType === "job" && b.remaining > 0.009)
       .map((b) => Number(b.sourceId))
   );
   const unsettledJobs = (jobsData || []).filter((j) => unsettledJobIds.has(j.id));
   setJobs(unsettledJobs);
   ```
2. Show a collapsed section: "✅ X jobs already settled (hidden from selection)" — expandable
3. Sales dropdown: same filter using `allocationBills` where `sourceType === "sale"`

**Acceptance:**
- Settled job does not appear in job select dropdown
- Count badge shows hidden settled count

---

### BF3: Legacy Path Settlement Guard (High Priority — Data Integrity)

**File:** `src/app/clients/[id]/add-payment/page.tsx` (lines 386-413)

**Changes:**
Before `client_payments.insert` in legacy path (`else` block), add check:

```ts
// Legacy settlement guard
if (referenceType === "job" && selectedJobId) {
  const job = jobs.find((j) => String(j.id) === selectedJobId);
  const jobBill = allocationBills?.find(
    (b) => b.sourceType === "job" && b.sourceId === job.id
  );
  if (jobBill && jobBill.remaining <= 0.009) {
    toast.error("Ye job fully settle ho chuka hai — dobara payment nahi daala ja sakta.");
    setLoading(false);
    return;
  }
  paymentData.job_id = job?.job_id ?? null;
}
if (referenceType === "sale" && billNo) {
  const saleBill = allocationBills?.find(
    (b) => b.sourceType === "sale" && b.sourceCode === billNo
  );
  if (saleBill && saleBill.remaining <= 0.009) {
    toast.error("Ye sale fully settle ho chuka hai — dobara payment nahi daala ja sakta.");
    setLoading(false);
    return;
  }
  paymentData.bill_no = billNo;
}
```

**Acceptance:**
- Settled job/sale cannot be selected in legacy path
- Clear toast error explaining why blocked

---

### BF2: Consistent Settlement Filter (Seed + API)

**Files:**
- `src/app/clients/clientActionQueries.ts` — `loadPaymentAllocationBills()`
- `src/app/lib/payment-allocation-read.ts` — `buildClientAllocationData()`
- `src/app/api/payments/allocation-bills/route.ts`

**Changes:**
1. Create shared helper in `src/lib/payment-allocation.ts`:
   ```ts
   export function isSettledBill(bill: BillAllocationOption): boolean {
     return bill.remaining <= 0.009;
   }
   ```
2. `loadPaymentAllocationBills`: filter settled bills before returning (or add `includeSettled` param consistent with API)
3. API route: default `includeSettled=false` (already implemented — verify)
4. Ensure both return same `remaining` values

**Acceptance:**
- Server seed and client API return identical settled/unsettled bills
- No data mismatch between paySeed and fetch

---

## Phase 2 — New Features

### BF4: Dedicated Staff Payment Page

**New files:**
- `src/app/payments/page.tsx` — Server component with seed
- `src/app/payments/page.seed.ts` — Server seed logic

**Columns:**
| Date | Client | Ref ID | Type | Amount | Discount | Mode | Full/Partial | Staff | Receipt |

**Filters:**
- Date range (default: today)
- Client search
- Mode: Cash/UPI/Cheque/Bank/PhonePe
- Type: Full/Partial/On account
- Reference type: Job/Sale/Loan

**Actions per row:** Print Receipt, Edit (staff/admin), Delete (admin)

**Acceptance:**
- Page loads without error
- Filters work correctly
- Receipt button opens `/api/print-payment-receipt?paymentId=X`

---

### BF5: Dashboard "Today" Card

**File:** Existing dashboard page

**Card shows:**
- Today's deliveries (status=5 jobs): count + amount
- Today's payments: count + total
- Mode chips: Cash ₹x, UPI ₹y, Cheque ₹z
- Link to `/payments`

**Acceptance:**
- Card visible on dashboard
- Numbers match `/payments` page today filter

---

### BF6: Receipt Remaining-Due Label Clarity

**File:** `src/app/api/print-payment-receipt/route.ts`

**Change:**  
Label change from "Remaining Due" to "Service/Parts Due (loans excluded)" — clear context.

**Acceptance:**
- Receipt shows clear due label

---

## Implementation Order

| Priority | Task | Depends On |
|----------|------|------------|
| P0 | BF3 — Legacy settlement guard (data integrity) | — |
| P0 | BF1 — Hide settled jobs in dropdown | BF3 |
| P0 | BF2 — Seed/API settlement consistency | BF1 |
| P1 | BF4 — Dedicated `/payments` page | BF2 |
| P1 | BF5 — Dashboard today card | BF4 |
| P1 | BF6 — Receipt label clarity | — |

---

## 💡 Expert UX Advice — Payment Flow (Incorporated in Plan)

| Area | Recommendation | Where Implemented |
|------|---------------|-------------------|
| **Settled jobs hide** | Payment selection mein sirf `remaining > 0` wale jobs/sales dikhein. Settled ko "✅ Settled" badge ke sath alag collapsible section mein ya totally hide karo. | BF1 (add-payment dropdown filter) |
| **Dedicated payment page** | `/payments` (staff) — filters: date, mode (Cash/UPI/Cheque), type (job/sale/loan), full/partial, client search. | BF4 (new page) |
| **Today's dashboard card** | Ek "Today" card: aaj kitni delivery hui (status=5), aaj kitne payment aaye, mode-wise split, pending collection. | BF5 (dashboard card) |
| **Full/Partial badge** | Payment row par "Full"/"Partial" badge dikhe (allocation vs billed compare se). | BF4 (`/payments` page row badge) |
| **Payment ID + reference** | Har payment row me `PAY-{id}` + linked Job/Sale ID prominent dikhe. | BF4 (`/payments` page + receipt route) |
| **Prevent double pay** | Settled job select karne par disable/toast: "Ye job fully settle ho chuka hai." | BF3 (legacy path guard + BF1 dropdown) |
| **Client portal** | `/my-account/payments` me receipt button + date range filter + mode filter. | BF4 (portal integration) |
| **Receipt context** | "Remaining Due" label ko "Service/Parts Due (loans excluded)" se replace karo. | BF6 (receipt route label) |

---

## Implementation Status (2026-12-31)

| ID | Status | Notes |
|----|--------|-------|
| BF1 | ✅ Done | Dropdown me sirf unsettled jobs/sales; settled list `<details>` section me |
| BF2 | ✅ Done | Shared `isSettledBill()`; seed + API dono same filter |
| BF3 | ✅ Done | Legacy path null-safe guard + `isSettledBill` check |
| BF4 | ✅ Done | `/payments` page pehle se repo me tha — usme missing filters, Type badge, `PAY-{id}`, Today default, admin-only delete add kiya |
| BF5 | ✅ Done | Dashboard Today card (`fetchTodaySummary`) |
| BF6 | ✅ Done | Receipt label "Service/Parts Due (loans excluded)" + settled status line |

**Extra fixes (UX plan + review se):**
- Allocation over-remaining guard: `validatePaymentAllocations()` optional bills list leta hai; bill ke remaining se zyada / settled / unavailable bill par payment block.
- `DELETE /api/payments?id=X`: admin/developer-only (staff ko 403), test ke saath. UI bhi isi API ko call karta hai.
- `/reports/daily-payments`: Prev Day / Next Day / Today (Reset) navigation buttons.
- `/my-account/payments` (client portal): date range + mode filter.

**Skipped / Notes:**
- **Staff column** (`/payments`): DB me `client_payments` me staff/created_by column nahi hai; DB change allowed nahi tha, isliye skip.
- **Settled/unsettled toggle** (`/payments`): payments list par iska matlab nahi banta (ye bills ka concept hai), isliye skip.
- **Pending collection clients count** (dashboard): sirf amount dikhta hai (`get_due_stats`); count ke liye extra query/RPC chahiye, isliye abhi skip.
- BF1 ka "Show settled" picker button: settled bills ab seed/API se hi nahi aate, isliye picker me wo button effectively inactive hai. Settled list add-payment dropdown ke expandable section me hai.
- Plan me `/payments` ko "New file" likha tha, par page pehle se committed tha.

## Gates (Definition of Done)

- [x] `npm run typecheck` — 0 errors
- [x] `npm run build` — success (143/143 static pages)
- [x] `npm test` — all tests pass (102 files, 928 tests)
- [x] Focused AI test: `npx vitest run src/lib/gemini-tools.test.ts` — pass (AI prompt me change nahi kiya; koi naya searchable identifier/DB field nahi)
- [ ] Manual: add-payment page — settled job cannot be selected (toast shows)
- [ ] Manual: add-payment page — unsettled job selectable, remaining shown
- [ ] Manual: `/payments` page loads, filters work, receipt button opens
- [ ] Manual: Dashboard today card shows correct numbers
- [ ] Manual: Receipt due label clear

---

## Risks & Mitigations

| Risk | Mitigation |
|------|------------|
| Settled filter blocks genuine "advance payment" | "On account" (none reference) always allowed; check only on job/sale select |
| Legacy users dislike behavior change | Clear toast message explains block reason |
| API vs seed mismatch persists | Single shared `isSettledBill` helper used in both |
| Settled jobs needed for reference/history | Keep in expandable "Settled jobs" section, not hidden permanently |

---

**End of Plan.**
