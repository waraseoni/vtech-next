# Bug Scan Findings — Payment & Settlement System

**Date:** 2026-12-31  
**Scanner:** Manual code review + automated gates  
**Scope:** Client payment flow, settlement logic, receipt system, allocation UI  
**Automated gates:** typecheck ✅ | vitest 926/926 ✅ | build ✅  

---

## Executive Summary

Automated gates pass, lekin manual code review mein **5 confirmed bugs/gaps** mile jo payment data integrity aur UX ko affect karte hain. Sabse critical: **settled jobs payment selection mein dikhte hain** aur **legacy path mein koi settlement guard nahi** (double payment risk).

---

## Findings Detail

### F1 — Settled Jobs/Sales Payment Dropdown Mein Dikhte Hain

**Severity:** 🔴 High  
**Location:** `src/app/clients/[id]/add-payment/page.tsx` (lines 196-201)  
**Status:** Confirmed

**Problem:**  
`jobs` select dropdown mein `transaction_list` ki **sabhi** rows load hoti hain — bhale hi wo fully settled hon (`remaining = 0`). User settled job select kar sakta hai, jiske liye `cap = 0` hota hai, aur confirmation confusing hoti hai.

**Code:**
```ts
// Line 196-201 — NO status filter, NO settled check
const { data: jobsData } = await supabase
  .from("transaction_list")
  .select("id, job_id, code, item, amount, status")
  .eq("client_name", String(clientId))
  .order("date_created", { ascending: false });
setJobs(jobsData || []);
```

**Impact:**  
- Staff settled job par payment daalne ki koshish karta hai → cap 0 → error/confusion  
- Double payment ka psychological risk  
- Settlement state UI se hidden hai

**Expected:**  
Sirf unsettled jobs (`remaining > 0`) dikhne chahiye, settled jobs ko alag "✅ Settled" section mein ya totally hide karna chahiye.

---

### F2 — Server Seed Aur Client API Mein Settlement Filter Inconsistent

**Severity:** 🟡 Medium  
**Location:**  
- `src/app/clients/clientActionQueries.ts` — `loadPaymentAllocationBills()` (lines 196-220)  
- `src/app/lib/payment-allocation-read.ts` — `buildClientAllocationData()`  
- `src/app/api/payments/allocation-bills/route.ts` (lines 16-21)

**Problem:**  
- **Server seed** (`loadPaymentAllocationBills`): `buildClientAllocationData` settled filter **nahi** karta — settled bills (remaining=0) bhi bhej deta hai  
- **Client API** (`fetchAllocationBills`): `includeSettled` param nahi bhejta, isliye API settle filter karta hai (`remaining > 0.009`)  
- **Result:** paySeed (server side) aur client-side fetch mein data mismatch hota hai

**Impact:**  
- Pay seed mein settled jobs dikhte hain, API call karne par nahi — UI flicker/inconsistency  
- Debug karein toh developer ko confuse karta hai

**Expected:**  
Ek hi settlement helper dono jagah use ho, default `includeSettled=false`.

---

### F3 — Legacy Path (Allocation UI OFF) Mein Koi Settlement Check Nahi

**Severity:** 🔴 High  
**Location:** `src/app/clients/[id]/add-payment/page.tsx` (lines 386-413)

**Problem:**  
Jab `allocationUiEnabled` false ho (purana direct insert path), `client_payments.insert` mein `job_id`/`bill_no` save hota hai, lekin **koi check nahi** ki selected job/sale fully settled hai ya nahi.

**Code:**
```ts
// Line 386-413 — Koi settlement guard nahi
if (referenceType === "job" && selectedJobId) {
  const job = jobs.find((j) => String(j.id) === selectedJobId);
  paymentData.job_id = job?.job_id ?? null;
  // ... sirf insert, koi remaining check nahi
}
```

**Impact:**  
- Double payment ho sakti hai (settled job par dobara payment)  
- Data integrity compromise  
- Audit trail galat hoga

**Expected:**  
Insert se pehle check — agar selected job/sale settled hai → toast error + block.

---

### F4 — Koi Dedicated Payment Page Nahi

**Severity:** 🟡 Medium  
**Location:** N/A (missing feature)

**Problem:**  
Payments sirf client view page (`/clients/[id]/view`) par bikhare hain. Staff ke liye koi central page nahi hai jahan sab clients ke payments ek saath dekh sake, filter kar sake, ya export kar sake.

**Impact:**  
- Staff ko har client page individually kholna padta hai payment check karne ke liye  
- Aaj ka total collection, mode-wise split, pending collection — koi dashboard nahi  
- Dispute resolution mushkil

**Expected:**  
Dedicated staff page `/payments` with filters: date, client, mode, type (job/sale/loan), full/partial.

---

### F5 — Today's Delivery/Payment Summary Missing

**Severity:** 🟢 Low  
**Location:** Dashboard pages

**Problem:**  
Dashboard mein koi "Today" card nahi jo dikhaye:
- Aaj kitni jobs deliver hui (status=5)
- Aaj kaunse payment aaye, kitne amount
- Mode-wise split (Cash/UPI/Cheque)
- Pending collection count

**Impact:**  
- Staff ko din ka hisaab nikalne ke liye reports mein jana padta hai  
- Real-time visibility ki kami

**Expected:**  
Dashboard par "Today" card with quick stats + link to `/payments`.

---

### F6 — Remaining Due Formula (Receipt) Loan Context Clear Nahi

**Severity:** 🟢 Low  
**Location:** `src/app/api/print-payment-receipt/route.ts` (lines 137-161)

**Problem:**  
Receipt ka "Remaining Due" formula loan payments ko exclude karta hai (`.is("loan_id", null)`), jo technically correct hai (loan alag track hota hai), lekin UI par ye clear nahi hota ki ye due sirf "service/parts" ka hai.

**Impact:**  
- Client confuse ho sakta hai ki due kitna hai (loan including ya excluding)

**Expected:**  
Receipt par label clear ho: "Service/Parts Due" ya "Total Due (incl. loans)".

---

## 💡 Expert UX Advice — Payment Flow

| Area | Recommendation | Rationale |
|------|---------------|-----------|
| **Settled jobs hide** | Payment selection mein sirf `remaining > 0` wale jobs/sales dikhein. Settled ko "✅ Settled" badge ke sath alag collapsible section mein ya totally hide karo. | Staff ko settled job par galti se payment daalne se bachata hai; cognitive load kam hota hai. |
| **Dedicated payment page** | `/payments` (staff) — filters: date, mode (Cash/UPI/Cheque), type (job/sale/loan), full/partial, client search. | Payments abhi sirf client view page par bikhare hain; staff ko har client page alag kholna padta hai. |
| **Today's dashboard card** | Ek "Today" card: aaj kitni delivery hui (status=5), aaj kitne payment aaye, mode-wise split, pending collection. | Staff ko din ka hisaab turant mile, reports mein na jana pade. |
| **Full/Partial badge** | Payment row par "Full"/"Partial" badge dikhe (allocation vs billed compare se). | Ek nazar mein pata chale ki payment complete thi ya partial. |
| **Payment ID + reference** | Har payment row me `PAY-{id}` + linked Job/Sale ID prominent dikhe. | Dispute resolution aur tracking mein madad milti hai. |
| **Prevent double pay** | Settled job select karne par disable/toast: "Ye job fully settle ho chuka hai." | Data integrity aur user confidence dono badhte hain. |
| **Client portal** | `/my-account/payments` me receipt button + date range filter + mode filter. | Client khud 24x7 receipt nikal sake, shop ko call na karna pade. |
| **Receipt context** | "Remaining Due" label ko "Service/Parts Due (loans excluded)" se replace karo. | Client confuse na ho ki due loan include hai ya nahi. |

---

## Automated Gate Status

| Gate | Result |
|------|--------|
| `npm run typecheck` | ✅ Pass (0 errors) |
| `npm test` (vitest) | ✅ 926/926 pass |
| `npm run build` | ✅ 142 pages build |
| ESLint (changed files) | ✅ Pass |

---

## Risk Assessment

| Bug | Data Integrity Risk | UX Risk | Fix Complexity |
|-----|--------------------|---------|----------------|
| F1 | Medium | High | Low |
| F2 | Low | Medium | Low |
| F3 | 🔴 High | High | Low |
| F4 | Low | High | Medium |
| F5 | Low | Low | Low |
| F6 | Low | Low | Low |

---

## Related Files

- `src/app/clients/[id]/add-payment/page.tsx` — Main payment form (F1, F3, F6 related)
- `src/app/clients/clientActionQueries.ts` — Server seed (F2)
- `src/app/lib/payment-allocation-read.ts` — Allocation calculation logic (F2)
- `src/app/api/payments/allocation-bills/route.ts` — Client API (F2)
- `src/app/api/print-payment-receipt/route.ts` — Receipt route (F6)
- `src/lib/payment-allocation.ts` — Validation logic
- `src/app/clients/[id]/view/page.tsx` — Client view payments table

---

**End of Findings.**
