# Plan v2 — Client Payment Receipt Document System

**Date:** 2026-12-18 (v1) · 2026-12-27 (v2 improved — supersedes v1)
**Goal:** Client payment ke turant baad uski **प्रपत्र/रसीद (receipt)** print/share ho sake — proof of payment ke liye.
**Principle:** Saara data `client_payments` + `client_list` me already hai. **Zero schema change.** Repo ke established `print-*` route pattern ko follow karo — nayi JSON API + modal architecture nahi.

---

## 0. v1 se v2 me kya badla (changelog)

| # | v1 (draft) | v2 (improved) |
|---|---|---|
| 1 | JSON API `/api/client-payments/receipt/:id` + `ReceiptModal` component | **`/api/print-payment-receipt` HTML route** (20+ existing `print-*` routes jaisa) — `jsPDF` ki zarurat nahi, browser print → Save as PDF free |
| 2 | Auth: "RLS policy confirm karo" | **Explicit ownership check** — print routes `getAdminSupabase()` (RLS bypass) use karte hain, isliye client-portal access ke liye route me `payment.client_id === session.client_id` ka manual check **zaroori** |
| 3 | Receipt No. = `RPY-20261218-001` (date-based) | **`PAY-{id}`** — view page already `PAY-{p.id}` dikhata hai; same convention, zero migration |
| 4 | Section 7 me unrelated PO-plan files (copy-paste artifact) | Hata diye |
| 5 | Allocations ka koi zikr nahi | **Allocations breakdown table** receipt me — payment kis-kis bill ko settle karti hai (sabse bada content gap tha) |
| 6 | Template me firm header missing | `getPrintShop()` se firm name/address/phone/GSTIN |
| 7 | — | **Amount in words** — `src/lib/numberToWords.ts` already exists (zero cost) |
| 8 | — | **Balance After Payment** row ("Remaining Due: ₹X") |
| 9 | Client portal access "optional" | **P1 me promoted** — `/my-account/payments` me bhi receipt button |
| 10 | — | **Add-payment success flow** me one-tap receipt (save ke turant baad) |
| 11 | — | **WhatsApp share** (repo ke `waLink`/`WaPreviewModal` pattern se) |
| 12 | — | **AI context golden rule** (AGENTS.md): `buildSystemPrompt()` + contract test |
| 13 | — | **Re-print marking**: purana print → "Re-printed on {date}" note |
| 14 | Test plan thin | Vitest (label formatting + assembly) + route smoke test |
| 15 | Reference row formatting broken thi (`- Job: ... /- Sale:`) | Fix: proper reference matrix |

---

## 1. Current System State

### 1.1 Data already available ✅

| Source | Details |
|---|---|
| `client_payments` | `id, client_id, amount, discount, payment_mode, payment_date, remarks, loan_id, job_id, bill_no` |
| `payment_allocations` | payment ↔ job/sale bill mapping (source_type, source_id, source_code, amount) — Step C allocation system |
| `client_list` | `firstname, middlename, lastname, contact, email, address, opening_balance` |
| `client_loans` | loan reference ke liye `principal_amount, emi_amount` |
| `transaction_list` | job reference ke liye `job_id, code, item, amount, status` |
| Existing pages | `/clients/[id]/add-payment` (staff form), `/clients/[id]/view` (payments table + Edit/Delete buttons), `/my-account/payments` (client portal) |
| Print infra | `printHtmlResponse`, `getPrintShop` (firm header), `requireStaff`/`requireClient` (api-auth) |
| Helpers | `numberToWords.ts`, `waLink`/`WaPreviewModal`, `PAYMENT_MODES` enum, IST date utils |

### 1.2 Gaps ⬜

- Payment ka **koi receipt document nahi** — na template, na route, na button
- Add-payment ke baad client ke paas proof-of-payment kuch nahi jata
- Portal client khud receipt nahi nikal sakta

---

## 2. Design

### 2.1 Route (new — repo pattern follow karo)

**`GET /api/print-payment-receipt?paymentId=<n>`** → print-ready HTML (cream paper style, baaki print routes jaisa).

**Auth (dual-mode) — sabse important part:**
```
1. Staff session (requireStaff)            → kisi bhi payment ki receipt
2. Client session (requireClient)           → SIRF apni payment:
   payment = SELECT client_id FROM client_payments WHERE id = p
   if (payment.client_id !== session.profile.client_id) → 403
```
⚠️ **Kyun explicit check:** existing print routes `getAdminSupabase()` use karte hain jo **RLS bypass** karta hai. Client-portal case me RLS par bharosa kaafi nahi — route me ownership check likhna zaroori hai.

### 2.2 Receipt template (content)

```
┌──────────────────────────────────────────┐
│  [FIRM NAME]            ← getPrintShop()  │
│  address · phone · GSTIN (if set)         │
│                                            │
│         PAYMENT RECEIPT / प्राप्ति रसीद    │
│  Receipt No.: PAY-1057   Date: 27 Dec 2026 │
│                                            │
│  Received from: Mr. Raj Kumar             │
│  Contact: 9876543210                      │
│                                            │
│  Amount Received : ₹ 5,000.00             │
│  Discount        : ₹   200.00              │
│  Net Amount      : ₹ 5,200.00              │
│  (Rupees Five Thousand Two Hundred Only)   │
│  Payment Mode    : UPI                    │
│                                            │
│  ── Adjusted Against Bills ──              │
│  #JOB-28201 (Fan repair)    ₹ 3,000.00    │
│  DS-0045 (Direct sale)      ₹ 2,200.00    │
│  [Unallocated/On account    ₹ 0.00]       │
│                                            │
│  Remaining Due after this payment: ₹ 1,300 │
│                                            │
│  Remarks: Advance for repairs             │
│                                            │
│  Authorised Signatory          __________  │
│  (Received with thanks)                    │
│  [Re-printed on 28 Dec 2026] ← sirf re-print par │
└──────────────────────────────────────────┘
```

**Field matrix:**

| Field | Source | Null fallback |
|---|---|---|
| Receipt No. | `PAY-{client_payments.id}` | — (id always) |
| Date | `payment_date` (IST `fmtDate`) | — |
| Client | `client_list` naam | `#{client_id}` |
| Contact | `client_list.contact` | row hide |
| Amount/Discount/Net | `amount`, `discount`, `amount + discount` | discount=0 par row hide |
| Amount in words | `numberToWords(netAmount)` | — |
| Mode | `payment_mode` (PAYMENT_MODES) | — |
| **Allocations table** | `payment_allocations` → job `job_id`+item / sale `sale_code`; legacy `job_id`/`bill_no` bhi handle | "On account — no bills linked" |
| Remaining Due | opening_balance + billed(status=5 jobs + direct_sales) − Σ payments(credit) — **existing view-page formula reuse** | — |
| Reference (legacy) | `job_id` → Job / `bill_no` → Sale / `loan_id` → `LN-{id}` | — |
| Remarks | `remarks` | row hide |
| Firm header | `getPrintShop()` | — |
| Re-print note | sirf re-print par | — |

### 2.3 Entry points (buttons)

| Jagah | Kya | Priority |
|---|---|---|
| `/clients/[id]/view` payments table | Har row me 🖨 receipt icon (Edit/Delete ke paas) + **mobile cards me bhi** | P0 |
| Add-payment success flow | Save ke baad toast/action: **"Receipt print karein?"** → naye tab me route | P1 |
| `/my-account/payments` (portal) | Client apne har payment ka "Receipt" button (ownership check ke saath) | P1 |
| WhatsApp share | Receipt URL — `waLink` pattern | P1 |

**No new modal component** — `window.open("/api/print-payment-receipt?paymentId=X")` (baaki print routes ka hi pattern, `_blank` + print dialog auto).

---

## 3. AI Context (AGENTS.md golden rule — mandatory)

- `src/lib/gemini-tools.ts :: buildSystemPrompt()` — naya fact: payment receipt `PAY-{id}` se `/api/print-payment-receipt?paymentId=` par milti hai (staff sabki, client sirf apni), receipt me allocations + remaining due bhi.
- `src/lib/gemini-tools.test.ts` — prompt assert clamp karo.

---

## 4. Implementation Priority

| Priority | Task | Effort |
|---|---|---|
| **P0** | `/api/print-payment-receipt` route — staff auth + ownership-check client auth + template (firm header, allocations, words, remaining due, signature) | 4–5 h |
| **P0** | View page table + mobile cards me receipt buttons | 1 h |
| **P1** | Add-payment success flow one-tap receipt | 1 h |
| **P1** | Portal `/my-account/payments` me button | 1 h |
| **P1** | WhatsApp share | 1 h |
| **P1** | AI context + contract test | 1 h |
| **P2** | Re-print marking (edited payments) | 0.5 h |
| **P2** | Thermal/POS 58mm compact variant (Android app) | deferred |
| ~~P2~~ | ~~jsPDF/email~~ | **dropped** — browser Save-as-PDF + WhatsApp se cover |

**Total MVP: ~8-10 h (1.5–2 din gates + QA sawit)**

---

## 5. Files to Create/Modify

| File | Action |
|---|---|
| `src/app/api/print-payment-receipt/route.ts` | **New** — GET, dual auth, HTML template |
| `src/app/clients/[id]/view/page.tsx` | Receipt button: table rows + mobile cards (Edit/Delete ke saath) |
| `src/app/clients/[id]/add-payment/page.tsx` | Success flow me receipt prompt |
| `src/app/my-account/payments/page.tsx` | Portal me receipt button |
| `src/lib/gemini-tools.ts` + `gemini-tools.test.ts` | AI context + clamp |
| ~~`src/components/ReceiptModal.tsx`~~ | **Not needed** (v1 ka idea — print route pattern ne replace kiya) |

**Schema change: NONE. Backup/restore surfaces: NONE touch.**

---

## 6. Test Plan

1. **Unit (vitest):** reference/allocations label formatting, remaining-due assembly — pure helper
2. **Route smoke:** staff 200, client own 200, client doosri payment 403, anon 401
3. **Manual:** payment add → receipt → print; job/sale/loan/on-account har reference case; discount wali payment; purani (pre-allocation) payments — legacy `job_id`/`bill_no` fallback
4. **Gates:** `npm run typecheck` + `npm run build` + `npx vitest run src/lib/gemini-tools.test.ts`

---

## 7. Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Client doosre ki receipt dekh le | Route me **explicit client_id match** (RLS bypass hone par bhi) |
| Purani payments me allocations nahi | Legacy `job_id`/`bill_no` fallback → single-row allocations table |
| Payment edit/delete ke baad purani receipt | Re-print note; receipt par "as on date" wording |
| Detail missing | Har field ka null-fallback matrix (§2.2) |

---

## 8. Status

| Item | Status |
|---|---|
| Plan v2 (ye doc) — repo me saved | ✅ |
| `/api/print-payment-receipt` route (dual auth + template) | ✅ |
| View page receipt buttons (payments + loan EMI, table + mobile = 4 jagah) | ✅ |
| Add-payment success flow (toast action "Receipt") | ✅ |
| Portal receipt button (`/my-account/payments`) | ✅ |
| WhatsApp share (receipt page me text-summary shareWA button) | ✅ |
| AI context + contract test (gemini-tools 22/22) | ✅ |
| Gates: typecheck ✅ · build 142 pages ✅ · eslint ✅ · vitest 926/926 ✅ · anon smoke 401 ✅ | ✅ |
| Manual QA (login karke receipt print/dikhna) | ⬜ Owner |
| Commit/push | ⬜ Owner OK par |

### Implementation notes (2026-12-27)

- Receipt number = `PAY-{client_payments.id}` (view page convention se match)
- `toast.ts` wrapper me backward-compatible `action` support add hua (sirf `success` me)
- WhatsApp button receipt HTML ke andar hai — text summary share karta hai (receipt URL auth-dependent hai, isliye link nahi)
- Remaining Due = view-page service balance formula (opening + delivered jobs + direct sales − non-loan payments)

---

**End of Plan v2.**
