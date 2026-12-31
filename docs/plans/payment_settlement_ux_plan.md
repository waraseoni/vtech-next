# Plan — Payment Settlement UX + Dedicated Payment Page

**Date:** 2026-12-31  
**Status:** ✅ Implemented (2026-12-31) — automated checks pass; manual browser QA pending  
**Goal:**  
1. Aaj kitni jobs deliver/done hui — dikhai degi.  
2. Aaj kaunse payment aaye, kis mode se (job/sale/loan), ID kya hai, full ya partial — sab ek page par.  
3. Fully settled jobs/sales payment selection list se **hide** hon (solo unsettled dikhe).  
4. Staff ke liye dedicated `/payments` page (abhi payments sirf client view par bikhare hain).  

**Principle:** "Settled = payment list se out" — jab tak user explicitly "show settled" na chuna ho.

---

## 1. Current State (Audit)

| Item | Status | Bug/Gap |
|------|--------|---------|
| Add-payment job select | ⚠️ Sabhi jobs dikhte hain (settled bhi) | Settled job select possible, cap=0 → confusing |
| Server seed `allocationBills` | ⚠️ Settled filter nahi | Client API vs seed data mismatch |
| Legacy path (alloc UI OFF) | ❌ Koi settlement check nahi | Double payment risk |
| Dedicated payment page | ❌ Nahi hai | Payments sirf client view par |
| Today's delivery/payment summary | ❌ Nahi hai | Staff ko aaj ka hisaab nahi milta |
| Full/Partial badge | ⚠️ Sirf allocation chips | Payment row par explicit badge nahi |
| Receipt (pichla plan) | ✅ Ban chuka hai | `print-payment-receipt` route live |

---

## 2. Scope (In / Out)

**In:**
- `add-payment/page.tsx`: job/sale dropdown me `remaining > 0` filter + settled badge
- `loadPaymentAllocationBills` + `fetchClientAllocationData`: settled filter consistent (seed aur API dono)
- Legacy path (alloc OFF): settlement guard before insert
- **Naya page:** `/payments` — staff payment listing + filters + export
- **Naya page/section:** `/dashboard` ka "Today" card — deliveries + payments aaj ke
- Payment row me Full/Partial badge + `PAY-{id}` + reference ID
- Receipt button pehle se hai (pichle plan se) — yahan reuse

**Out:**
- Loan EMI collection (alag page hai, chhedna nahi)
- Thermal printer / POS hardware
- Multi-currency

---

## 3. Design Details

### 3.1 Settlement filter logic (shared helper)
Naya helper `src/lib/payment-allocation.ts` me (ya existing file me add):

```ts
export function isSettled(bill: BillAllocationOption): boolean {
  return bill.remaining <= 0.009;
}
```

- Job settled hoga jab `received >= billed` (allocation se).
- Sale settled hoga jab `received >= total_amount`.
- Legacy (no allocation rows): `job_id`/`bill_no` wale payments ka sum compare karke.

### 3.2 add-payment page changes
- `jobs` select: sirf wo jobs jinhe `remainingForJob(job.id) > 0` ho. Settled jobs ko alag "✅ Settled jobs (hidden)" count me dikhao (optional expandable).
- `directSales` select: sirf unsettled sales (`remaining > 0`).
- Legacy path (alloc UI OFF): insert se pehle check — agar selected job/sale settled hai → toast error + block.
- Submit par: agar allocation total > remaining → block (over-payment guard).

### 3.3 Dedicated `/payments` page (staff)
Route: `src/app/payments/page.tsx` (server component + seed)  
Columns:
| Date | Client | Ref ID | Ref Type (Job/Sale/Loan) | Amount | Discount | Mode | Type (Full/Partial) | Staff | Receipt |

Filters:
- Date range (default: today)
- Client search
- Mode (Cash/UPI/Cheque/Bank/PhonePe)
- Type (Full/Partial/On account)
- Reference type (Job/Sale/Loan)
- Settled/unsettled toggle

Actions per row: Print Receipt (reuse `/api/print-payment-receipt`), Edit (staff/admin), Delete (admin).

### 3.4 Dashboard "Today" card
Existing dashboard me naya card:
- Aaj ki deliveries (status=5 jobs) — count + amount
- Aaj ke payments — count + total amount, mode-wise chips (Cash ₹x, UPI ₹y...)
- Pending collection (remaining due > 0 clients count)

---

## 4. Files to Create / Modify

| File | Action |
|------|--------|
| `src/app/payments/page.tsx` | **New** — staff payment listing page |
| `src/app/payments/page.seed.ts` | **New** — server seed for payments page |
| `src/app/clients/[id]/add-payment/page.tsx` | Settled filter + block guard + remaining badge |
| `src/app/clients/clientActionQueries.ts` | `fetchClientPaymentSeed` jobs filter settled |
| `src/app/clients/[id]/ClientActionSeed.tsx` | (if seed structure changes) |
| `src/lib/payment-allocation.ts` | `isSettled` helper + settlement logic |
| `src/lib/payment-allocation-read.ts` | `buildClientAllocationData` — consistent settled handling |
| `src/app/api/payments/allocation-bills/route.ts` | Default `includeSettled=false` (already hai, verify) |
| `src/app/layout.tsx` or dashboard | Add "Today" card link to `/payments` |
| `docs/plans/client_payment_receipt_plan.md` | Reference update (optional) |

---

## 5. Implementation Order (Phases) — Status

| Phase | Kaam | Status |
|-------|------|--------|
| **P1** | `isSettled` helper + seed/API consistent filter (`isSettledBill`) | ✅ Done |
| **P1** | add-payment page: job/sale dropdown settled filter + legacy block guard | ✅ Done (seed ab settled bills filter karta hai) |
| **P2** | `/payments` staff page + filters | ✅ Done — page pehle se repo me tha; missing filters, Today default, admin-only delete add kiya |
| **P2** | Dashboard "Today" card (deliveries + payments) | ✅ Done (`fetchTodaySummary`) |
| **P3** | Full/Partial badge on payment rows + receipt link + `PAY-{id}` | ✅ Done |
| **P3** | Manual QA + typecheck/build/tests | ⚠️ Automated done (typecheck, build, 928 tests pass); manual browser QA pending |

**Extra fixes (review se):**
- Allocation over-remaining guard: kisi bill ke `remaining` se zyada / settled / unavailable bill par payment block (add-payment + `/payments` form).
- `DELETE /api/payments?id=X`: admin/developer-only (staff ko 403), test ke saath; UI isi API ko call karta hai.
- `/reports/daily-payments`: Prev Day / Next Day / Today (Reset) buttons.
- `/my-account/payments` (client portal): From/To date + Mode filter + Reset.

**Skipped / Notes:**
- **Staff column** (`/payments`): DB me `client_payments` me staff/created_by column nahi hai; DB change allowed nahi tha, isliye skip.
- **Settled/unsettled toggle** (`/payments`): payments list par iska matlab nahi banta (ye bills ka concept hai), isliye skip.
- **Pending collection clients count** (dashboard Today card): sirf amount dikhta hai (`get_due_stats`); count ke liye extra query/RPC chahiye, isliye abhi skip.
- **Show settled picker button:** settled bills seed/API se filter ho gaye, isliye `PaymentAllocationPicker` ka "Show settled" button practically inactive hai. Settled jobs/sales list add-payment dropdown ke expandable section me dikhti hai.
- `/payments` page pehle se maujood tha, isliye naya page/seed nahi banaya.

---

## 6. Gates (Definition of Done)

- [x] `npm run typecheck` ✅
- [x] `npm run build` ✅ (143/143 static pages)
- [x] `npm test` (vitest) ✅ (102 files, 928 tests)
- [ ] Manual: add-payment page me settled job select karne par block ho
- [ ] Manual: `/payments` page load ho, filters kaam karein
- [ ] Manual: receipt button payment row se khule
- [ ] Manual: Dashboard Today card aur `/payments` Today ke numbers match karein
- [ ] Manual: `/reports/daily-payments` Prev/Next/Today buttons aur `/my-account/payments` filters kaam karein

---

## 7. Risks

| Risk | Mitigation |
|------|------------|
| Settled filter se genuine "advance payment" block ho jaye | "On account" (none reference) hamesha allow rahega; sirf job/sale select pe settlement check |
| Legacy users (alloc UI OFF) ko behavior change pasand na aaye | Guard sirf insert par, message clear dega |
| API vs seed data mismatch | Ek hi helper (`isSettled`) dono jagah use karega |

---

**End of Plan.**
