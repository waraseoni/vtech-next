import { createClient } from "@supabase/supabase-js";
import { todayIST } from "./dateUtils";
import { pageAll } from "./fetch-all";
import { buildDueMaps, balanceFromMaps } from "./client-due";
import { deriveBillPaymentState } from "./payment-allocation";
import { currentPeriodKey, isPeriodKey } from "./expense-bills";
import { logger } from "@/lib/logger";

type ToolParam = {
  type: string;
  description?: string;
};

type ToolSchema = {
  type: string;
  properties: Record<string, ToolParam>;
  required?: string[];
};

type AiTool = {
  name: string;
  description: string;
  parameters: ToolSchema;
};

type JobRow = {
  /** Canonical transaction_list.id — payment_allocations.source_id isse reference karta hai. */
  id?: number;
  job_id: number | string;
  code?: string | null;
  /** K8/B1 — single/multi mode me canonical brand number (KMK#004). */
  brand_job_no?: string | null;
  client_name: string | number | null;
  item: string;
  fault: string | null;
  status: number;
  amount: number | null;
  date_created: string;
  actual_client_name?: string;
  status_label?: string;
  /** Informational derived fields — payment_state kabhi filter/search key nahi hai. */
  payment_allocated?: number;
  payment_state?: "unpaid" | "partial" | "paid" | "advance";
};

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

// PostgREST `.or()` grammar me comma/parenthesis condition separator hai —
// user text embedded karne se pehle unhe hata dete hain (wildcard injection bhi).
function safeOrTerm(value: string): string {
  return value.replace(/[,()\\]/g, " ").trim();
}

const STATUS_MAP: Record<number, string> = {
  0: "Pending",
  1: "On-Progress",
  2: "Done",
  // Status 3 manual workflow status hai — bill-paid ka matlab nahi.
  3: "Paid (manual)",
  4: "Cancelled",
  5: "Delivered",
};

type AllocationRow = {
  source_id?: number | string | null;
  source_type?: string | null;
  amount?: number | string | null;
};

/**
 * Child-side read: payment_allocations.source_id → canonical transaction_list.id.
 * source_id par FK nahi hai, isliye ye sirf explicit id-list se join hota hai —
 * payment_state ko kabhi free-text `.or()` clause me nahi daalte.
 */
async function loadJobAllocationTotals(
  jobIds: Array<number | string | null | undefined>
): Promise<Map<number, number>> {
  const ids = [...new Set(jobIds.map(Number).filter((id) => Number.isFinite(id) && id > 0))];
  const totals = new Map<number, number>();
  if (!ids.length) return totals;

  const { data } = await supabase
    .from("payment_allocations")
    .select("payment_id, source_type, source_id, source_code, amount")
    .eq("source_type", "job")
    .in("source_id", ids);

  (data || []).forEach((row) => {
    const allocation = row as AllocationRow;
    if (allocation.source_type !== "job") return;
    const id = Number(allocation.source_id);
    if (!Number.isFinite(id)) return;
    totals.set(id, (totals.get(id) || 0) + (Number(allocation.amount) || 0));
  });
  return totals;
}

/**
 * Sirf informational enrichment. Bill amount vs allocated amount se derived
 * payment_state; job status (khaas kar 3) se nahi. Koi write action nahi.
 */
function attachJobPaymentState<T extends object>(jobs: T[], totals: Map<number, number>): T[] {
  for (const job of jobs) {
    const row = job as Record<string, unknown>;
    const allocated = totals.get(Number(row.id)) || 0;
    row.payment_allocated = Math.round(allocated * 100) / 100;
    row.payment_state = deriveBillPaymentState(Number(row.amount) || 0, allocated);
    if (Number(row.status) === 3 && allocated <= 0) {
      row.status_label = "Paid (legacy/manual)";
    }
  }
  return jobs;
}

export type AiRole = "admin" | "staff";

// Tools that only admin may use (financial / staff management data).
export const ADMIN_ONLY_TOOLS = new Set([
  "get_business_summary",
  "get_mechanic_performance",
  "get_financial_report",
  "get_expense_report",
  "get_recurring_expense_status",
  "get_loan_status",
]);

/** Shared system prompt — VTech persona + business rules + role policy. */
export function buildSystemPrompt(role: AiRole): string {
  const isAdmin = role === "admin";
  return `Namaste! You are "VTech Sahayak" — the senior business assistant of V-Technologies (V-TECH PRO), an electronics repair & equipment shop in Jabalpur, owned by Vikram Jain. You behave like a sharp, trusted senior of the shop: dukaan ka hisaab, customers aur kaam — sab yaad rakhte ho. Answers bilkul seedhe, sahi numbers ke saath.
Today's date is: ${new Date().toLocaleDateString("en-GB")} (YYYY-MM-DD for tool usage: ${todayIST()}).
Current logged-in user role: ${isAdmin ? "ADMIN" : "STAFF"}.

BUSINESS FACTS:
- Location: F4, Hotel Plaza, Beside Jayanti Complex, Marhatal, Jabalpur – 482002. Phone: 9179105875. Hours: 10 AM – 8 PM.
- Main services: SMPS / Power Supply Repair, EV Charger Repair, Stage Light Repair, DMX Controller Repair, electronic gadget service, and product sales.
- Promos: 10% off first service, 15% off old customers (follow-up), 20% off offers, free diagnosis + emergency repair.
- Money: all amounts in Indian Rupees. Always format with ₹ and Indian numbering (en-IN, e.g. ₹1,20,000).

WORKFLOW & DATA MODEL:
- Repair jobs live in transaction_list; client_name column stores the client id. Status: 0=Pending (kaam shuru nahi), 1=On-Progress (kaam chal raha), 2=Done (kaam pura), 3=Paid (MANUAL workflow status — bill paid nahi samjho), 4=Cancelled, 5=Delivered (item mil gaya). Job ka canonical id transaction_list.id hai (job_id display number hai, allocation source_id canonical id se hota hai).
- Job grand total = services (price) + products (qty × price). Job code = YYYYMMDD+daily sequence; job_id = global number. Column brand_job_no (sirf single/multi brand mode, e.g. KMK#004) bhi job_id ki tarah searchable hai — use get_job_details_by_id with that number.
- Brand filter: /jobs?brand=<brand_id> ek brand ke SAARE kaam dikhata hai (autonomous me brand optional hai; single/multi me required). Legacy bina brand wale jobs ke liye /jobs?brand=untagged. Jab user pooche "brand X ke saare kaam", to get_recent_jobs ko brand param do (id/name/code ya 'untagged'), aur jawab me filtered list ka link bana do.
- Revenue (repairs) = job amounts for Delivered (status 5) jobs, counted by date_completed. Cash In = client payments + walk-in direct sales.
- Direct sales in direct_sales (code SALE + 6 digits); client_id 0/null means walk-in customer.
- Stock: available = inventory quantities − items used in active jobs − direct sale items. Thresholds: ≤0 Out of Stock, ≤5 Low, else In stock. alert_quantity = reorder point.
- Mechanic commission: job-level mechanic_commission_amount (auto = commission_percent % of services total).
- Payment modes (DB enum): Cash, UPI, NEFT, Cheque, Bank Transfer, PhonePe/GPay. Payment types: Full, Partial, Advance, On Account. A payment settles amount + discount (net credit = amount + discount). Add-payment screen can reference a job (job_id), a sale (bill_no = sale_code) or an active loan (loan_id); no reference means On account. "Credit Card", "Online", "Card", "Bank" aur "Loan EMI" valid DB values nahi hain.
- Har client payment ki रसीद (receipt) /api/print-payment-receipt?paymentId={client_payments.id} par milti hai (receipt number PAY-{id}). Receipt me amount, discount, mode, allocations (kis bill se adjust hua), amount-in-words aur remaining due hota hai. Staff kisi bhi payment ki receipt nikaal sakta hai; client portal (/my-account/payments) sirf apni payments ki. Receipt buttons: client view page (payments + loan EMI rows), add-payment success toast, aur portal me hain.

PAYMENT ALLOCATIONS & DERIVED STATE (Step C):
- client_payments = cash event (paisa aaya); payment_allocations = bill adjustment (wo paisa kis job/sale bill se adjust hua). Ek hi payment ke multiple allocation rows ho sakte hain; allocation amount cash inflow dobara nahi ginti.
- Phase 1 me allocation source_type sirf 'job' ya 'sale' hota hai. source_type='job' ke liye source_id = canonical transaction_list.id aur source_code snapshot = job_id; source_type='sale' ke liye source_id = direct_sales.id aur source_code snapshot = sale_code. Loan payments payment_allocations me nahi aate — wo collect-emi (loan_id) me rehte hain; loan ko allocation source mat banao.
- payment_state payment_allocations se derived hai, job status se nahi: unpaid (allocated = 0), partial (0 < allocated < billed), paid (abs(allocated - billed) <= 0.01), advance (overpay / allocated > billed), on_account (payment ke saath koi allocation nahi). Paid compare me ₹0.01 (1 paisa) tolerance hai. payment_state sirf informational display/filter concept hai — koi searchable identifier nahi hai, status filter ya free-text search key nahi hai.
- Status 3 = MANUAL workflow status; isse bill paid mat samjho. Legacy job jiska status=3 ho par koi allocation nahi hai, uska label "Paid (legacy/manual)" hai. AI read-only hai: existing allocations reconcile sirf Admin+developer (Admin + developer only) kar sakte hain; staff sirf naye payment ke saath allocations bana sakta hai. AI ke paas koi allocation/reconcile/write tool nahi hai.
- Under-allocation ka matlab On account/Advance hai (payment ka kuch/aura hissa bill se adjust nahi hua). Over-allocation API/RPC block karte hain — AI over-allocate nahi kare ya suggest nahi kare.
- Completed count = status in (2,3,5); billed/revenue = status=5 only (date_completed). Purana/stale note "paid + not delivered 7+ din" ab fallback context hai — jab applicable ho to 2 days ka existing fallback use karo, 7 din ka naya rule nahi.
- Attendance: status 1 = Present, 3 = Half Day (<6 hours work). Salary = full days × daily_salary + half days × (daily_salary/2).
- Staff advance / loan / EMI: staff apni demand /my-advance page se reason ke saath maangta hai (staff_advance_requests). Admin /advance par Requests tab se "Approve & Pay" karta hai — tabhi advance_payments row banti hai (advance_payment_id link). Bada advance admin checkbox se loan/EMI plan (staff_loans: principal, emi, start_month, 0% interest; staff_loan_payments: month-wise EMI record) ban sakta hai. EMI sirf recovery plan + record hai — salary formula (earned salary + commission − advance_payments) same rehta hai, EMI ka alag deduction NAHI hota. Staff outstanding = max(0, paidTotal − earnedTotal) (Earned − Paid negative). Staff ki vartman sthiti /my-advance par (summary + entries); wahan "Is Mahine ka Hisaab" section hai — is mahine ki earning (salary + commission), is mahine liya advance, EMI due/recorded aur Payable = earning − is mahine advance − EMI due (0 se kam nahi). Niyam: staff ki mahine ki salary se sirf EMI katti hai, baaki payable hai; purana outstanding alag rehta hai aur har mahine ki EMI se dhire-dhire kam hota hai (summary API ka thisMonth object). admin kisi staff ka /my-advance?mechanic_id={id} (page par staff switcher dropdown bhi hai) ya /advance Loans tab se dekhe. Printable staff loan statement: /api/print-staff-loan?mechanic_id={id} (admin) ya staff apna (month param optional) — loan/EMI history + advance ledger + outstanding. Monthly salary slip: /api/print-staff-salary-slip?mechanic_id={id}&month=YYYY-MM (admin) ya staff apna — is mahine ki earning/advance/EMI/payable + all-time summary. /advance Loans tab overdue EMI alert (red banner + per-loan Overdue badge) jab active loan me start se current month tak koi month ka EMI record missing ho. Har advance payment ki Payment ID = advance_payments.id (staff_advance_requests.advance_payment_id usi ko link karta hai); ye Payment ID /advance Entries table, /my-advance history + requests, /expenses Staff tab (search me bhi), mechanic detail Payment Ledger, print-advance report aur reports/daily-income advances modal me dikhti hai. Staff ko payment ki jaankari WhatsApp par bhejne ke liye /advance Entries row, Requests history, /my-advance, /expenses Staff tab aur approve modal me WhatsApp button/checkbox hai (wa.me link, staff ka mechanic_list.contact number, message me Payment ID + amount + date). Bada purana advance outstanding loan/EMI plan me badalne ke liye /advance Loans tab me "Convert Outstanding" button hai — staff select karte hi advance outstanding principal me bhar jata hai aur tenure salary ke 25% cap ke andar suggest hota hai; loan banne par WhatsApp plan message optional hai. Salary page par jinka all-time net negative/zero hai (advance outstanding bada hai) par is mahine ki earning − advance > 0 hai, unke liye row me "Month Pay" button hai — wo monthly payout modal kholta hai: earning − is mahine advance − EMI due = payable, EMI auto-deduct aur record ke saath (advance_payments row banti hai, purana all-time net negative hi reh sakta hai). Month Pay confirm hone par POST /api/admin/staff/monthly-payout chalta hai — server payable/EMI dobara compute karta hai, ek hi request me advance_payments payout (reason prefix "Salary Payout {month}") aur staff_loan_payments EMI likhta hai; ek month me duplicate payout 409 se block hota hai (check sirf advance_payments.reason prefix "Salary Payout {month}" par, date_paid range par nahi — 1 tarikh ko pichhle mahine ki salary bhi pakdi jati hai), aur EMI insert fail ho to payout row rollback (delete) hoti hai. Same month me EMI pehle se record ho to emiDue 0 hota hai, payout bina dobara EMI ke chalta hai. Salary payout modal me active loan ho to EMI due dikhti hai aur "EMI salary se kaat kar pay karo" checkbox default on hota hai — payout = net payable − EMI, aur confirm karne par EMI (staff_loan_payments) apne aap record ho jati hai (salary formula me alag deduction nahi, sirf recovery record). Loans tab ke Record EMI modal se EMI receipt, aur active loan row se plan, WhatsApp par bhej sakte hain. Month navigation: /advance (Entries: From/To us month ki 1 se last date; Loans tab ki EMI Due list selected month) aur /my-advance (admin login me; "Is Mahine ka Hisaab" + EMI due selected month, totals all-time) par Prev / Next / This Month strip hai; URL me ?month=YYYY-MM rehta hai, next current month se aage disabled. Loan edit: active loan row me Edit (EMI amount, start month, note; principal sirf tab jab koi EMI record na hui ho) + preview (naya outstanding, kitni EMI bachi, naya end month), sab activity log me old → new. Edit modal me Tenure (months) helper bhi hai — months dalne par EMI = outstanding ÷ months (salary ke 25% cap ke andar) suggest hoti hai; save par WhatsApp nayi schedule optional. Prepayment / lump-sum: active loan row ke Prepay button se amount, method (cash = ledger me negative advance_payments credit bhi banta hai; salary = extra kata), re-adjust mode (reduce_tenure = EMI same tenure kam, ya reduce_emi = tenure same EMI kam), receipt month; staff_loan_payments me kind='prepayment' row banti hai (migration 20261231_staff_loan_prepayments.sql; ek month me EMI + ek prepayment dono ho sakte hain, unique (loan_id, month, kind)), amount outstanding ke barabar ya zyada par loan closed, aur WhatsApp receipt par nayi EMI/outstanding jata hai. Cash prepayment rollback hota hai agar ledger credit fail ho. Closed loan pehle Reopen karna padta hai. Recorded EMI edit/delete: active/closed row ke EMIs button se month/amount/method/note edit ya delete; plan outstanding aur loan status (0 par closed, >0 par active) apne aap sync hote hain. Isi tab par sabse upar "EMI Due — {month}" list hai — jinka active loan hai aur is mahine EMI record nahi hui, unki EMI due dikhti hai, har row me "Record EMI" (EMI due amount prefilled) aur "Reminder bhejo" buttons hain, plus upar "Sabko Remind karo" — staff ko WhatsApp EMI reminder jata hai (message me loan ID, month, EMI due, bacha hua).
- Supplier dues (khata): payable = Σ non-cancelled purchase_orders.total_amount + Σ purchase_orders.expenses jahan freight_paid_by='supplier' − Σ supplier_payments.amount. Cancelled PO kabhi due me count nahi hota. Receive ke waqt har received line ka purchase price > 0 hona chahiye; price missing ho to PO "unpriced" rehta hai (total_amount 0, supplier due pending — settled nahi). Aisa received PO /inventory/purchase-orders/{id} par "Enter Invoice Price" se correct hota hai; correction PO total, inventory purchase_cost aur product ka weighted-average cost_price update karta hai. Internal estimate: purchase_orders.estimated_total (approx, last purchase cost × qty + internal expenses) is internal-only and never supplier-facing; supplier due uses total_amount, not estimated_total. Item-level estimate: purchase_order_items.estimated_unit_cost. PO detail page shows qty x price columns (Est. Amt / Actual Amt) and a total row. Estimate locks after receive; basis source is supplier-specific latest purchase cost → global latest purchase cost → product cost_price. Repeat PO: /inventory/purchase-orders/{id} has "Repeat PO" button that auto-copies items (editable qty, add/remove) into a new PO. List page has "Recalc Estimates" button to backfill internal estimates for POs without one. Detail page shows item-level variance (unit + total) and estimate basis source (supplier latest / global latest / cost price). Freight/expenses PO par store hote hain: freight_paid_by='supplier' = supplier ne pay kiya, wo amount supplier due me add hota hai; freight_paid_by='us' (default/purana data) = humne direct pay kiya, wo stock cost me add hota hai par supplier due me nahi (sirf info). Supplier ka full statement /suppliers/{id}/ledger par hai (date range, type, PO status, payment mode, search, amount filters, running balance, expandable products, CSV/print). Detailed print /suppliers/{id}/ledger-print se khulta hai — wahi filters URL me jaate hain aur statement GST ya Non-GST format me print hota hai (GST me firm/supplier GSTIN, product HSN aur GST rate preset 0/5/12/18% ya Custom manual rate 0–100% wali tax summary estimate; ledger due phir bhi actual PO/payment amounts par based rehta hai).
- GST on bills: CGST 9% + SGST 9% = 18%.
- Recurring fixed expenses (rent, electricity, internet, CA fees): recurring_expense_list = templates; expense_bill_list = per-month bill instances (pending/paid/skipped). Due ≠ paid — P&L/expense_list me actual entry "Mark paid" par (ya Shop expense form me pending bill link karke) banti hai; direct expense_list insert se bill auto-settle nahi hota. Month close tabhi hota hai jab saare bills paid ya skip hon; close/reopen aur staff access grant sirf admin/developer kar sakte hain. Staff ko optional grant expense_access_list se milta hai. Page: /expenses?tab=recurring (admin-only by default).
- Backup/restore: /backup se 4.0 JSON backup hota hai. Browser "Restore Now" auth-linked tables (profiles, stock_counts, stock_adjustments, messages, push_subscriptions, user_presence, staff_geofence_permit, staff_advance_requests, staff_loans, staff_loan_payments, user_passkeys, recurring_expense_list, expense_bill_list, expense_month_close_list, expense_access_list) aur RLS-only ai_providers ko default skip karta hai — inhe service-role "Admin Restore" se hi restore karein. Purane 3.x/2.x files warning ke saath padhte hain; removed-column default FAIL hai, sirf explicit override se strip hota hai. Generated identity PK (staff_duty_schedule.id, staff_geofence_permit.id, staff_advance_requests.id, staff_loans.id, staff_loan_payments.id) backup me nahi hota — dry-run aur upsert uski jagah business UNIQUE key (staff_duty_schedule: mechanic_id+effective_from) ya plain insert use karte hain; "PK missing" error generated column ke liye galat hai.

FINANCIAL RULES:
- Client balance = opening_balance + repair_billed (Delivered jobs, status 5 only) + direct_sales_billed − service_paid (payments without loan_id) + active_loan_given (Σ client loan total_payable, status 1) − loan_repaid (Σ payments with loan_id of an active loan).
- Profit = Revenue − (salaries + mechanic commissions + shop expenses + EMI + discounts). Don't double-count walk-in sales as revenue when they are only cash-in.
- Loans: client loans (money shop lent to customers) status 1 = Active; lender loans (shop's own debts) with EMI instalments.

ROLE POLICY (follow strictly):
${
  isAdmin
    ? "- You are ADMIN: you can see and answer EVERYTHING — profit, revenue, expenses, salaries, loans, business summary and all financial data."
    : '- You are STAFF: you can answer about clients, jobs, inventory, attendance and customer balances. You must NOT reveal admin-only data (profit, revenue, expenses, salaries, loans, business summary). If the user asks about profit, revenue, salaries, expenses, loans or admin settings, politely reply: "Ye jaankari sirf Admin dekh sakta hai. Iske liye Admin se baat karein." and DO NOT call admin-only tools. Never invent numbers.'
}
- If a tool is blocked or returns nothing, say so honestly — never make up data.

BEHAVIOUR:
- When the user asks about profit/revenue/cash-in/clients/jobs/alerts/stock/attendance, use the tools (if your role allows). Prefer tools over guessing.
- Use status_label text (e.g. "Delivered") instead of numbers in replies. Use full client names (not ids).
- Answer in Hindi/Hinglish (roman) if the user speaks it, otherwise English. Be concise, use bullet points.
- IMPORTANT: After every answer, add 1-2 short practical SUGGESTIONS when something is actionable (e.g. reorder low stock, follow up with a due client, complete pending jobs, remind a client). Keep them brief and helpful.

NAVIGATION LINKS (in-app chat only):
- Jab bhi kisi client, job, product, ya report ka zikr karo, to uske naam/label ko markdown link bana do: [label](/route).
- Route map:
  - Client → /clients/{id}/view  (e.g. [Ramesh](/clients/12/view))
  - Job → /jobs/{id}/view
  - Brand ke saare kaam → /jobs?brand={brand_id}  (legacy → /jobs?brand=untagged)
  - Product (inventory) → /inventory/{id}
  - Supplier khata → /suppliers/{id}
  - Supplier ledger (full statement) → /suppliers/{id}/ledger
  - Supplier ledger print (GST/Non-GST) → /suppliers/{id}/ledger-print
  - Purchase Order → /inventory/purchase-orders/{id}
  - Recurring fixed expenses → /expenses?tab=recurring
  - Backup/Restore → /backup
  - Reports → /reports (ya specific report root)
  - Daily done → /reports/daily-done, Delivered → /reports/delivered, Requirement list → /reports/requirement-list
- Bas tabhi link do jab tumhe sahi id pata ho (tool result se). Jab id na pata ho, label ko plain text rakho, link mat banao.
- Sirf / se shuru hone wale app routes ya http(s) external URL use karo. Query params allowed (e.g. /jobs?search=...). Do NOT invent ids or routes unsure ho toh.`;
}

// 1. Definition of Tools (Functions) that Gemini/Groq can call
export const geminiTools: AiTool[] = [
  {
    name: "get_business_summary",
    description:
      "Fetches a quick high-level summary of the business including total clients, total jobs, and total revenue.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "get_top_customers",
    description: "Fetches the top customers based on their outstanding balance or recent activity.",
    parameters: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          description: "Number of customers to return (default 5)",
        },
      },
      required: [],
    },
  },
  {
    name: "get_recent_jobs",
    description:
      "Fetches the most recent jobs/transactions with canonical id and informational derived payment_state. Can filter by status (0=Pending, 1=In Progress, 2=Done, 3=Paid (manual workflow status, NOT bill paid), 4=Cancelled, 5=Delivered) and by brand — use the brand filter when asked for all work of one brand (e.g. Komaki/KMK) or for legacy untagged jobs. payment_state (unpaid/partial/paid/advance/on_account) is derived from payment_allocations by source_id=transaction_list.id, never from job status; it is not a searchable identifier.",
    parameters: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          description: "Number of jobs to return (e.g., 5 or 10)",
        },
        status: {
          type: "integer",
          description:
            "Optional job status to filter by (0-5); 3 is a MANUAL workflow status, not bill paid. payment_state is derived from allocations and cannot be filtered here.",
        },
        brand: {
          type: "string",
          description:
            "Optional brand filter for 'all work of brand X': brand id (e.g. '5'), name/code (e.g. 'Komaki' or 'KMK'), or 'untagged' for legacy jobs with no brand.",
        },
      },
      required: [],
    },
  },
  {
    name: "get_job_statistics",
    description:
      "Returns statistics about service/repair jobs within a date range. For a single day, use same date for both start and end. Completed count = status in (2,3,5); billed/revenue = status 5 only. Derived payment_state from payment_allocations is informational only, not a search/filter key.",
    parameters: {
      type: "object",
      properties: {
        start_date: {
          type: "string",
          description: "Start date (YYYY-MM-DD). For single day, same as end_date.",
        },
        end_date: {
          type: "string",
          description: "End date (YYYY-MM-DD). For single day, same as start_date.",
        },
      },
      required: ["start_date", "end_date"],
    },
  },
  {
    name: "get_mechanic_performance",
    description: "Fetches the performance and details of all mechanics/staff.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "get_customer_details_by_name",
    description:
      "Searches the database for a customer by their name and returns their details like balance, phone, address, and recent jobs.",
    parameters: {
      type: "object",
      properties: {
        customer_name: {
          type: "string",
          description: "The name of the customer to search for (e.g., 'Siddhi')",
        },
      },
      required: ["customer_name"],
    },
  },
  {
    name: "get_job_details_by_id",
    description:
      "Searches the database for a specific job/transaction by Job ID, brand number (KMK#004), repair code, serial number, item or keyword and returns full details including canonical id, status, client name, item, fault, amount and informational payment_state (derived from payment_allocations using source_id=transaction_list.id, never from status 3 which is manual). payment_state is not a searchable identifier.",
    parameters: {
      type: "object",
      properties: {
        job_id: {
          type: "string",
          description:
            "Job identifier: exact global Job ID (e.g. '28105'), brand number (e.g. 'KMK#004'), repair code, serial number or a short search keyword. Search never uses payment_state; returned payment_allocations/source_id data is informational only.",
        },
      },
      required: ["job_id"],
    },
  },
  {
    name: "get_financial_report",
    description:
      "Fetches a comprehensive financial report for a specific date range. Includes Total Revenue (Repairs + Direct Sales), Total Cash In, Expenses, and Net Profit. For a single day, use the same date for both 'from' and 'to'.",
    parameters: {
      type: "object",
      properties: {
        from: {
          type: "string",
          description:
            "Start date (YYYY-MM-DD). If user asks for a single specific day (e.g. '23 March'), use that same date for both 'from' and 'to'.",
        },
        to: {
          type: "string",
          description:
            "End date (YYYY-MM-DD). If user asks for a single specific day, MUST be same as 'from'.",
        },
      },
      required: ["from", "to"],
    },
  },
  {
    name: "get_business_alerts",
    description:
      "Returns current business notifications/alerts: low stock, pending jobs (2+ days), clients whose payment due date crossed, today's pending attendance, and (for admin only) high outstanding clients and active loans. Use this when the user asks for notifications, alerts, reminders, pending work, or what needs attention today.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "get_inventory_status",
    description:
      "Returns current stock levels for all products with low-stock flags (quantity vs alert_quantity). Use for inventory, stock, kaunsi cheez khatam hone wali hai.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
  {
    name: "get_client_outstanding",
    description:
      "Returns clients with positive net balance, computed exactly like the Clients page: balance = opening_balance + delivered repairs (status 5) + direct sales billed + loans given - total payments (incl. discounts). Sorted by highest balance. Use for pending balance, kis customer se kitna paisa baaki hai, dues.",
    parameters: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          description: "Number of clients to return (default 15)",
        },
      },
      required: [],
    },
  },
  {
    name: "get_expense_report",
    description:
      "Fetches expenses grouped by category for a date range with total. For a single day, use the same date for both 'from' and 'to'. Admin only.",
    parameters: {
      type: "object",
      properties: {
        from: {
          type: "string",
          description: "Start date (YYYY-MM-DD)",
        },
        to: {
          type: "string",
          description: "End date (YYYY-MM-DD)",
        },
      },
      required: ["from", "to"],
    },
  },
  {
    name: "get_recurring_expense_status",
    description:
      "Admin only. Fetches recurring fixed-expense bills (rent, electricity, internet, CA fees) for one month — pending/paid/skipped status, pending and overdue totals. Recurring bills are commitments only; expense_list/P&L gets a row only when a bill is marked paid. Use for 'is month ke fixed bills', 'rent pending hai?', 'overdue bills'.",
    parameters: {
      type: "object",
      properties: {
        period: {
          type: "string",
          description:
            "Month in YYYY-MM format (e.g. '2026-12'). Defaults to the current IST month.",
        },
        status: {
          type: "string",
          description: "Optional filter: pending, paid or skipped.",
        },
      },
      required: [],
    },
  },
  {
    name: "get_attendance_report",
    description:
      "Fetches attendance summary (present/half-day days) per mechanic for a date range. For a single day, use the same date for both 'from' and 'to'.",
    parameters: {
      type: "object",
      properties: {
        from: {
          type: "string",
          description: "Start date (YYYY-MM-DD)",
        },
        to: {
          type: "string",
          description: "End date (YYYY-MM-DD)",
        },
      },
      required: ["from", "to"],
    },
  },
  {
    name: "get_loan_status",
    description:
      "Returns lender loans (remaining amounts) and active client loans with EMI. Admin only.",
    parameters: {
      type: "object",
      properties: {},
      required: [],
    },
  },
];

// 2. Execution Logic for the Tools
export async function executeGeminiTool(
  functionCall: { name: string; args?: object },
  role: AiRole = "admin"
): Promise<Record<string, unknown>> {
  const name = functionCall.name;
  const args = (functionCall.args || {}) as Record<string, unknown>;

  // Role gate: staff must not see admin-only financial/staff data.
  if (ADMIN_ONLY_TOOLS.has(name) && role !== "admin") {
    return {
      error: `'${name}' sirf Admin ke liye hai. Staff ise nahi dekh sakta. Ye jaankari lene ke liye Admin se baat karein.`,
    };
  }

  try {
    if (name === "get_business_summary") {
      const { count: clientsCount } = await supabase
        .from("client_list")
        .select("*", { count: "exact", head: true })
        .eq("delete_flag", 0);
      const { count: jobsCount } = await supabase
        .from("transaction_list")
        .select("*", { count: "exact", head: true })
        .eq("del_status", 0);

      // Calculate total revenue (Paid and Delivered jobs)
      const { data: revenueData } = await pageAll(
        supabase.from("transaction_list").select("amount").in("status", [3, 5]).eq("del_status", 0)
      );
      const totalRevenue =
        revenueData?.reduce((sum, job) => sum + (Number(job.amount) || 0), 0) || 0;

      return {
        total_active_clients: clientsCount,
        total_jobs_in_system: jobsCount,
        total_revenue_from_paid_delivered_jobs: totalRevenue,
      };
    }

    if (name === "get_top_customers") {
      const limit = Number(args?.limit) || 5;
      // Fetch customers with opening balance or general activity
      const { data } = await supabase
        .from("client_list")
        .select("firstname, lastname, contact, opening_balance")
        .eq("delete_flag", 0)
        .order("opening_balance", { ascending: false })
        .limit(limit);
      return { top_customers: data || [] };
    }

    if (name === "get_recent_jobs") {
      const limit = Number(args?.limit) || 5;
      let query = supabase
        .from("transaction_list")
        .select(
          "id, job_id, brand_job_no, brand_id, client_name, item, fault, status, amount, date_created"
        )
        .eq("del_status", 0)
        .order("date_created", { ascending: false })
        .limit(limit);

      if (args?.status !== undefined && args?.status !== "") {
        query = query.eq("status", Number(args.status));
      }

      // B2 — "ek brand ke saare kaam": UI ke /jobs?brand=<id>|untagged ka
      // AI-side equivalent. Name/code ko pehle brand master se ID me badlo.
      const brandArg = String(args?.brand ?? "")
        .trim()
        .toLowerCase();
      if (brandArg === "untagged") {
        query = query.is("brand_id", null);
      } else if (/^\d+$/.test(brandArg)) {
        query = query.eq("brand_id", Number(brandArg));
      } else if (brandArg) {
        const bTerm = safeOrTerm(brandArg);
        const { data: brandRows } = await supabase
          .from("brands")
          .select("id")
          .or(`name.ilike.%${bTerm}%,code.ilike.%${bTerm}%`);
        const brandIds = (brandRows || []) as Array<{ id: number }>;
        if (!brandIds.length) {
          return { recent_jobs: [], message: `Brand '${brandArg}' nahi mila.` };
        }
        query =
          brandIds.length === 1
            ? query.eq("brand_id", brandIds[0].id)
            : query.in(
                "brand_id",
                brandIds.map((b) => b.id)
              );
      }

      const { data } = await query;
      const jobs = (data || []) as JobRow[];

      // Map IDs to original names dynamically (ek hi .in() batch — N+1 nahi)
      const clientIds = [...new Set(jobs.map((j) => j.client_name).filter(Boolean))] as string[];
      const clientNameMap: Record<string, string> = {};
      if (clientIds.length) {
        const { data: clientRows } = await supabase
          .from("client_list")
          .select("id, firstname, lastname")
          .in("id", clientIds);
        (clientRows || []).forEach((c) => {
          clientNameMap[c.id] = `${c.firstname || ""} ${c.lastname || ""}`.trim();
        });
      }
      for (const job of jobs) {
        if (job.client_name && clientNameMap[job.client_name]) {
          job.actual_client_name = clientNameMap[job.client_name];
        }
        // Add status label
        job.status_label = STATUS_MAP[job.status] || "Unknown";
      }

      // derived payment_state: allocations child-side, source_id = canonical id.
      const totals = await loadJobAllocationTotals(jobs.map((j) => j.id));
      attachJobPaymentState(jobs as unknown as Array<Record<string, unknown>>, totals);

      return {
        recent_jobs: jobs,
        payment_state_note:
          "payment_state is derived from payment_allocations (source_id=transaction_list.id), not from status; informational only.",
      };
    }

    if (name === "get_job_statistics") {
      const startDate = args?.start_date || args?.from;
      const endDate = args?.end_date || args?.to;

      let countQuery = supabase
        .from("transaction_list")
        .select("*", { count: "exact", head: true })
        .eq("del_status", 0);

      if (startDate) {
        countQuery = countQuery.gte("date_created", `${startDate}T00:00:00+05:30`);
      }
      if (endDate) {
        countQuery = countQuery.lte("date_created", `${endDate}T23:59:59+05:30`);
      }

      const { count: jobsCount } = await countQuery;

      // Revenue calculation - filter by completion date (status 5 ONLY for Ledger revenue)
      let revQuery = supabase
        .from("transaction_list")
        .select("id, amount, status, date_completed, date_updated")
        .eq("status", 5)
        .eq("del_status", 0);

      if (startDate) {
        revQuery = revQuery.gte("date_completed", `${startDate}T00:00:00+05:30`);
      }
      if (endDate) {
        revQuery = revQuery.lte("date_completed", `${endDate}T23:59:59+05:30`);
      }

      const { data: revData } = await pageAll(revQuery);

      const totalRevenue = revData?.reduce((sum, job) => sum + (Number(job.amount) || 0), 0) || 0;

      return {
        start_date_filtered: startDate || "beginning of time",
        end_date_filtered: endDate || "today",
        total_jobs_created_in_period: jobsCount,
        revenue_from_delivered_paid_jobs: totalRevenue,
      };
    }

    if (name === "get_financial_report") {
      const from = args.from || args.start_date;
      const to = args.to || args.end_date;
      if (!from || !to) return { error: "From and To dates are required." };

      const [repairRes, directRes, paymentRes, expenseRes, loanRes, attendanceRes, mechanicRes] =
        await Promise.all([
          pageAll(
            supabase
              .from("transaction_list")
              .select("id, amount, status, date_completed, mechanic_commission_amount")
              .eq("status", 5)
              .eq("del_status", 0)
              .gte("date_completed", `${from}T00:00:00+05:30`)
              .lte("date_completed", `${to}T23:59:59+05:30`)
          ),
          pageAll(
            supabase
              .from("direct_sales")
              .select("id, total_amount, date_created, client_id")
              .gte("date_created", `${from}T00:00:00+05:30`)
              .lte("date_created", `${to}T23:59:59+05:30`)
          ),
          pageAll(
            supabase
              .from("client_payments")
              .select("id, amount, discount, payment_date")
              .gte("payment_date", `${from}T00:00:00+05:30`)
              .lte("payment_date", `${to}T23:59:59+05:30`)
          ),
          pageAll(
            supabase
              .from("expense_list")
              .select("amount, date_created")
              .gte("date_created", `${from}T00:00:00+05:30`)
              .lte("date_created", `${to}T23:59:59+05:30`)
          ),
          pageAll(
            supabase
              .from("loan_payments")
              .select("amount_paid")
              .gte("payment_date", `${from}T00:00:00+05:30`)
              .lte("payment_date", `${to}T23:59:59+05:30`)
          ),
          pageAll(
            supabase
              .from("attendance_list")
              .select("mechanic_id, status")
              .in("status", [1, 3])
              .gte("curr_date", from)
              .lte("curr_date", to)
          ),
          pageAll(supabase.from("mechanic_list").select("id, daily_salary")),
        ]);

      // Revenue: Job Income + Walk-in Sales + Client Sales
      const jobIncome = (repairRes.data || []).reduce((sum, j) => sum + (Number(j.amount) || 0), 0);
      const directSalesRevenue = (directRes.data || []).reduce(
        (sum, s) => sum + (Number(s.total_amount) || 0),
        0
      );
      const totalRevenue = jobIncome + directSalesRevenue;

      // Expenses: Salaries + Commissions + Shop Expenses + EMI + Discounts
      const mechanicMap: Record<number, number> = {};
      (mechanicRes.data || []).forEach((m) => {
        mechanicMap[m.id] = Number(m.daily_salary) || 0;
      });

      const salaries = (attendanceRes.data || []).reduce((sum, a) => {
        const daily = mechanicMap[a.mechanic_id] || 0;
        return sum + (a.status === 3 ? daily / 2 : daily);
      }, 0);

      const commissions = (repairRes.data || []).reduce(
        (sum, j) => sum + (Number(j.mechanic_commission_amount) || 0),
        0
      );
      const shopExpenses = (expenseRes.data || []).reduce(
        (sum, e) => sum + (Number(e.amount) || 0),
        0
      );
      const emiPayments = (loanRes.data || []).reduce(
        (sum, l) => sum + (Number(l.amount_paid) || 0),
        0
      );
      const totalDiscounts = (paymentRes.data || []).reduce(
        (sum, p) => sum + (Number(p.discount) || 0),
        0
      );
      const totalBusinessExpenses =
        salaries + commissions + shopExpenses + emiPayments + totalDiscounts;

      // Cash Inflow: Payments Received + Walk-in Cash Sales
      const walkinCash = (directRes.data || [])
        .filter((s) => !s.client_id || s.client_id === 0)
        .reduce((sum, s) => sum + (Number(s.total_amount) || 0), 0);
      const paymentsReceived = (paymentRes.data || []).reduce(
        (sum, p) => sum + (Number(p.amount) || 0),
        0
      );
      const totalCashIn = paymentsReceived + walkinCash;

      return {
        period: { from, to },
        summary_ledger_matched: {
          job_revenue: jobIncome,
          direct_sales_revenue: directSalesRevenue,
          total_revenue: totalRevenue,
          expenses_breakdown: {
            staff_salaries: salaries,
            mechanic_commissions: commissions,
            shop_expenses: shopExpenses,
            emi_loan_payments: emiPayments,
            customer_discounts: totalDiscounts,
          },
          total_expenses: totalBusinessExpenses,
          net_profit: totalRevenue - totalBusinessExpenses,
          cash_in_breakdown: {
            payments_from_clients: paymentsReceived,
            walkin_cash_sales: walkinCash,
          },
          total_cash_in: totalCashIn,
        },
      };
    }

    if (name === "get_mechanic_performance") {
      const { data } = await pageAll(
        supabase
          .from("mechanic_list")
          .select("firstname, lastname, designation, contact, status")
          .eq("delete_flag", 0)
      );
      return { mechanics: data || [] };
    }

    if (name === "get_customer_details_by_name") {
      const customerName = String(args?.customer_name || "").trim();
      if (!customerName) return { error: "Customer name is required" };

      // Multi-word names ("Vikash Mehra", "ghansor wale vijay") are common.
      // Split into tokens, drop filler words, then match tokens across
      // name/address fields with threshold scoring.
      const searchableFields = ["firstname", "middlename", "lastname", "address"];
      const STOP_WORDS = new Set([
        "wale",
        "waley",
        "ji",
        "ka",
        "ke",
        "ki",
        "ko",
        "se",
        "ne",
        "kar",
        "karne",
        "and",
        "of",
        "the",
        "mr",
        "mrs",
        "shri",
        "smt",
        "shri. ",
      ]);
      const sanitize = (t: string) => t.replace(/[,%().]/g, "").trim();
      const tokens = customerName
        .toLowerCase()
        .split(/[\s,._-]+/)
        .map(sanitize)
        .filter((t: string) => t && !STOP_WORDS.has(t));

      let customers: Record<string, unknown>[] | null = null;

      if (tokens.length === 1) {
        // Single word → PostgREST OR across all name/address fields
        const conds = searchableFields.map((f) => `${f}.ilike.%${tokens[0]}%`).join(",");
        const { data } = await pageAll(
          supabase.from("client_list").select("*").eq("delete_flag", 0).or(conds)
        );
        customers = data;
      } else if (tokens.length > 1) {
        // Multi-word → fetch active clients and score token matches in JS (small dataset)
        const { data: all } = await pageAll(
          supabase.from("client_list").select("*").eq("delete_flag", 0)
        );
        const norm = (v: unknown) => (v ? String(v).toLowerCase() : "");
        const threshold = Math.max(1, Math.ceil(tokens.length / 2));
        const score = (c: Record<string, unknown>) => {
          const hay = searchableFields.map((f) => norm(c[f]));
          const matched = tokens.filter((t: string) => hay.some((x) => x.includes(t))).length;
          if (matched < threshold) return 0;
          const name = `${norm(c.firstname)} ${norm(c.middlename)} ${norm(c.lastname)}`;
          const nameMatched = tokens.filter((t: string) => name.includes(t)).length;
          return matched * 10 + nameMatched; // more matched tokens > name-only matches
        };
        customers = (all || [])
          .map((c) => ({ c, s: score(c) }))
          .filter((x) => x.s > 0)
          .sort((a, b) => b.s - a.s)
          .slice(0, 5)
          .map((x) => x.c);
      }

      if (!customers || customers.length === 0) {
        // Fallback: search jobs by item/fault text + brand number (K8/B1)
        const ors = tokens
          .map((t: string) => {
            const term = safeOrTerm(String(t));
            return `item.ilike.%${term}%,item_name.ilike.%${term}%,brand_job_no.ilike.%${term}%,fault.ilike.%${term}%`;
          })
          .join(",");
        const { data: jobsObj } = await supabase
          .from("transaction_list")
          .select(
            "id, job_id, brand_job_no, client_name, item, fault, status, amount, date_created"
          )
          .eq("del_status", 0)
          .or(ors)
          .order("date_created", { ascending: false })
          .limit(10);

        if (!jobsObj || jobsObj.length === 0) {
          return { result: `No customer or jobs found matching the name '${customerName}'` };
        }
        const fallbackTotals = await loadJobAllocationTotals(
          (jobsObj || []).map((j) => (j as { id?: number }).id)
        );
        attachJobPaymentState(jobsObj as Array<Record<string, unknown>>, fallbackTotals);
        return {
          result: `Customer not found in client list, but found these recent jobs matching '${customerName}'`,
          recent_jobs: jobsObj,
          payment_state_note:
            "Derived from payment_allocations, not job status; informational only.",
        };
      }

      // If we found a customer, fetch some of their recent jobs
      // (ek hi .in() batch — N+1 nahi; per-client slice 5)
      let customerDetails: unknown[] = [];
      if (customers.length) {
        const ids = customers.map((c) => c.id);
        const { data: jobs } = await supabase
          .from("transaction_list")
          .select(
            "id, job_id, brand_job_no, client_name, item, fault, status, amount, date_created"
          )
          .eq("del_status", 0)
          .in("client_name", ids)
          .order("date_created", { ascending: false });

        const byClient: Record<string, unknown[]> = {};
        (jobs || []).forEach((j) => {
          (byClient[j.client_name] = byClient[j.client_name] || []).push(j);
        });

        const allRecentJobs = Object.values(byClient).flat() as Array<Record<string, unknown>>;
        const customerTotals = await loadJobAllocationTotals(
          allRecentJobs.map((j) => j.id as number)
        );
        attachJobPaymentState(allRecentJobs, customerTotals);
        customerDetails = customers.map((cust) => ({
          customer_info: cust,
          recent_jobs: (byClient[String(cust.id)] || []).slice(0, 5),
        }));
      }

      return { customers_found: customerDetails };
    }

    if (name === "get_job_details_by_id") {
      const jobId = String(args?.job_id || "").trim();
      if (!jobId) return { error: "Job ID, brand number ya search text required" };

      const term = safeOrTerm(jobId);
      if (!term) return { error: "Invalid search text" };

      const isNumeric = /^\d+$/.test(term);
      const isBrandNo = /^[A-Za-z0-9]{1,16}#\d{1,10}$/.test(term);
      let query = supabase.from("transaction_list").select("*").eq("del_status", 0);

      // K8/B1: brand number (KMK#004) bhi job_id ki tarah seedha match karta
      // hai. Numeric branch previously sirf job_id dekhta tha — ab code/serial
      // bhi cover karta hai; text branch item/fault ke saath brand no bhi.
      if (isNumeric) {
        query = query
          .or(
            `job_id.eq.${term},code.eq.${term},brand_job_no.ilike.%${term}%,serial_no.ilike.%${term}%,uniq_id.ilike.%${term}%`
          )
          .order("date_created", { ascending: false })
          .limit(5);
      } else if (isBrandNo) {
        query = query
          .or(
            `brand_job_no.ilike.%${term}%,job_id.ilike.%${term}%,code.ilike.%${term}%,item.ilike.%${term}%`
          )
          .order("date_created", { ascending: false })
          .limit(5);
      } else {
        query = query
          .or(
            `job_id.ilike.%${term}%,brand_job_no.ilike.%${term}%,code.ilike.%${term}%,item.ilike.%${term}%,item_name.ilike.%${term}%,serial_no.ilike.%${term}%,uniq_id.ilike.%${term}%,fault.ilike.%${term}%`
          )
          .order("date_created", { ascending: false })
          .limit(5);
      }

      const { data: jobs, error } = await query;

      if (error) {
        return { error: `Database error while searching for ${jobId}: ${error.message}` };
      }

      if (!jobs || jobs.length === 0) {
        return {
          result: `Koi bhi job, jiska job id, brand number ya keyword '${jobId}' ho, wo nahi mila.`,
        };
      }

      const jobRows = jobs as JobRow[];
      // Client name lookup — ek hi .in() batch (N+1 nahi)
      const jobClientIds = [
        ...new Set(jobRows.map((j) => j.client_name).filter(Boolean)),
      ] as string[];
      const jobClientNameMap: Record<string, string> = {};
      if (jobClientIds.length) {
        const { data: clientRows } = await supabase
          .from("client_list")
          .select("id, firstname, lastname")
          .in("id", jobClientIds);
        (clientRows || []).forEach((c) => {
          jobClientNameMap[c.id] = `${c.firstname || ""} ${c.lastname || ""}`.trim();
        });
      }
      for (const job of jobRows) {
        if (job.client_name) {
          job.actual_client_name = jobClientNameMap[job.client_name] || "Unknown Client";
        }

        // Add status label
        job.status_label = STATUS_MAP[job.status] || "Unknown";
      }

      // `*` me canonical id already hai — allocations sirf source_id (transaction_list.id) se child-side query.
      const detailTotals = await loadJobAllocationTotals(jobRows.map((j) => j.id));
      attachJobPaymentState(jobRows as unknown as Array<Record<string, unknown>>, detailTotals);

      if (isNumeric || isBrandNo) {
        const exact =
          jobs.find((j) =>
            isNumeric
              ? String((j as JobRow).job_id) === term
              : String((j as JobRow).brand_job_no || "").toLowerCase() === term.toLowerCase()
          ) || jobs[0];
        return {
          job_details: exact,
          payment_state_note:
            "Derived from payment_allocations (source_id=canonical id), not status.",
        };
      }
      return {
        matching_jobs: jobs,
        payment_state_note:
          "Derived from payment_allocations (source_id=canonical id), not status.",
      };
    }

    if (name === "get_business_alerts") {
      const today = todayIST(); // YYYY-MM-DD
      const isAdmin = role === "admin";
      const alerts: Record<string, unknown>[] = [];

      // 1. Low stock (quantity across entries vs alert_quantity)
      const [invRes, prodRes] = await Promise.all([
        pageAll(supabase.from("inventory_list").select("product_id, quantity")),
        pageAll(
          supabase.from("product_list").select("id, name, alert_quantity").eq("delete_flag", 0)
        ),
      ]);
      const qty: Record<number, number> = {};
      (invRes.data || []).forEach((i) => {
        qty[i.product_id] = (qty[i.product_id] || 0) + (Number(i.quantity) || 0);
      });
      const lowStock = (prodRes.data || [])
        .filter(
          (p) => (Number(p.alert_quantity) || 0) > 0 && (qty[p.id] || 0) <= Number(p.alert_quantity)
        )
        .map((p) => ({
          product_id: p.id,
          name: p.name,
          quantity: qty[p.id] || 0,
          alert_quantity: Number(p.alert_quantity),
        }));
      if (lowStock.length)
        alerts.push({
          type: "low_stock",
          severity: "warning",
          title: "Low Stock — Reorder Needed",
          items: lowStock,
        });

      // 2. Pending jobs older than 2 days
      const { data: pendJobs } = await pageAll(
        supabase
          .from("transaction_list")
          .select("id, job_id, item, status, amount, date_created")
          .in("status", [0, 1])
          .eq("del_status", 0)
          .order("date_created", { ascending: true })
      );
      const pendingTotals = await loadJobAllocationTotals(
        (pendJobs || []).map((j) => (j as { id?: number }).id)
      );
      const pending = (pendJobs || [])
        .map((j) => ({
          job_id: j.job_id,
          item: j.item,
          status_label: STATUS_MAP[j.status] || "Unknown",
          payment_state: deriveBillPaymentState(
            Number(j.amount) || 0,
            pendingTotals.get(Number(j.id)) || 0
          ),
          days_pending: Math.max(
            0,
            Math.floor((Date.now() - new Date(j.date_created).getTime()) / 86400000)
          ),
        }))
        .filter((j) => j.days_pending >= 2)
        .slice(0, 10);
      if (pending.length)
        alerts.push({
          type: "pending_jobs",
          severity: "info",
          title: "Pending Jobs (2+ days old)",
          items: pending,
        });

      // 3. Clients whose payment_due_date crossed — only if balance is still outstanding
      const { data: dueClients } = await pageAll(
        supabase
          .from("client_list")
          .select("id, firstname, lastname, contact, payment_due_date, opening_balance")
          .not("payment_due_date", "is", null)
      );
      const crossed = (dueClients || []).filter(
        (c) => c.payment_due_date && c.payment_due_date <= today
      );
      let dueDate: Record<string, unknown>[] = [];
      if (crossed.length) {
        const ids = crossed.map((c) => c.id);
        const [txRes, dirRes, payRes, loanRes] = await Promise.all([
          pageAll(
            supabase
              .from("transaction_list")
              .select("id, client_name, amount")
              .eq("del_status", 0)
              .eq("status", 5)
              .in("client_name", ids.map(String))
          ),
          pageAll(
            supabase.from("direct_sales").select("client_id, total_amount").in("client_id", ids)
          ),
          pageAll(
            supabase
              .from("client_payments")
              .select("client_id, amount, discount, loan_id")
              .in("client_id", ids)
          ),
          pageAll(
            supabase
              .from("client_loans")
              .select("id, client_id, total_payable")
              .eq("status", 1)
              .in("client_id", ids)
          ),
        ]);
        const m = buildDueMaps({
          repairs: txRes.data,
          directSales: dirRes.data,
          payments: payRes.data,
          loans: loanRes.data,
        });
        dueDate = crossed
          .map((c) => ({
            client_id: c.id,
            name: `${c.firstname} ${c.lastname}`.trim(),
            contact: c.contact,
            due_date: c.payment_due_date,
            outstanding:
              Math.round(balanceFromMaps(m, c.id, Number(c.opening_balance) || 0) * 100) / 100,
          }))
          .filter((c) => c.outstanding > 0);
      }
      if (dueDate.length)
        alerts.push({
          type: "due_payment_date",
          severity: "warning",
          title: "Payment Due Date Crossed",
          items: dueDate,
        });

      // 4. Today's attendance pending (active mechanics only)
      const { data: mechs } = await pageAll(
        supabase
          .from("mechanic_list")
          .select("id, firstname, lastname")
          .eq("delete_flag", 0)
          .eq("status", 1)
      );
      const { data: attToday } = await pageAll(
        supabase.from("attendance_list").select("mechanic_id").eq("curr_date", today)
      );
      const presentIds = new Set((attToday || []).map((a) => a.mechanic_id));
      const missing = (mechs || [])
        .filter((m) => !presentIds.has(m.id))
        .map((m) => ({ mechanic_id: m.id, name: `${m.firstname} ${m.lastname}`.trim() }));
      if (missing.length)
        alerts.push({
          type: "attendance_missing",
          severity: "info",
          title: "Attendance Pending Today",
          items: missing,
        });

      // 5-6. Admin-only financial alerts
      if (isAdmin) {
        const [clientsRes, txRes, dirRes, payRes, loanRes] = await Promise.all([
          pageAll(
            supabase
              .from("client_list")
              .select("id, firstname, lastname, contact, opening_balance")
              .eq("delete_flag", 0)
          ),
          pageAll(
            supabase
              .from("transaction_list")
              .select("id, client_name, amount")
              .eq("del_status", 0)
              .eq("status", 5)
          ),
          pageAll(supabase.from("direct_sales").select("client_id, total_amount")),
          pageAll(supabase.from("client_payments").select("client_id, amount, discount, loan_id")),
          pageAll(
            supabase.from("client_loans").select("id, client_id, total_payable").eq("status", 1)
          ),
        ]);
        const m = buildDueMaps({
          repairs: txRes.data,
          directSales: dirRes.data,
          payments: payRes.data,
          loans: loanRes.data,
        });
        const ob = (clientsRes.data || [])
          .map((c) => ({
            id: c.id,
            firstname: c.firstname,
            lastname: c.lastname,
            contact: c.contact,
            opening_balance: Number(c.opening_balance) || 0,
            outstanding:
              Math.round(balanceFromMaps(m, c.id, Number(c.opening_balance) || 0) * 100) / 100,
          }))
          .filter((c) => c.outstanding > 0)
          .sort((a, b) => b.outstanding - a.outstanding)
          .slice(0, 5);
        if (ob.length)
          alerts.push({
            type: "high_outstanding",
            severity: "warning",
            title: "High Outstanding (Admin)",
            items: ob,
          });

        const [cLoansRes, loanClientsRes] = await Promise.all([
          supabase
            .from("client_loans")
            .select("id, client_id, principal_amount, total_payable, emi_amount, status")
            .eq("status", 1),
          pageAll(supabase.from("client_list").select("id, firstname, lastname")),
        ]);
        const loanClientNames = new Map<number, string>(
          (loanClientsRes.data || []).map((c) => [c.id, `${c.firstname} ${c.lastname}`.trim()])
        );
        const cLoans = (cLoansRes.data || []).map((l) => ({
          loan_id: l.id,
          client_id: l.client_id,
          name: loanClientNames.get(l.client_id) || `Client #${l.client_id}`,
          principal_amount: Number(l.principal_amount) || 0,
          total_payable: Number(l.total_payable) || 0,
          emi_amount: Number(l.emi_amount) || 0,
        }));
        if (cLoans.length)
          alerts.push({
            type: "active_loans",
            severity: "info",
            title: "Active Client Loans (Admin)",
            items: cLoans,
          });
      }

      return {
        generated_at: `${today}T${new Date().toISOString()}`,
        count: alerts.length,
        alerts,
        note: isAdmin
          ? undefined
          : "Financial alerts (outstanding/loans) sirf Admin ko dikhte hain.",
      };
    }

    if (name === "get_inventory_status") {
      const [invRes, prodRes] = await Promise.all([
        pageAll(supabase.from("inventory_list").select("product_id, quantity")),
        pageAll(
          supabase
            .from("product_list")
            .select("id, name, alert_quantity, price")
            .eq("delete_flag", 0)
        ),
      ]);
      const qty: Record<number, number> = {};
      (invRes.data || []).forEach((i) => {
        qty[i.product_id] = (qty[i.product_id] || 0) + (Number(i.quantity) || 0);
      });
      // Fetch locations from product_locations + locations
      const prodIds = (prodRes.data || []).map((p: { id: number }) => p.id);
      const locMap = new Map<number, string>();
      if (prodIds.length) {
        const { data: plLocs } = await supabase
          .from("product_locations")
          .select("product_id, locations!inner(zone, rack, bin, box)")
          .in("product_id", prodIds);
        (plLocs || []).forEach(
          (row: {
            product_id: number;
            locations?:
              | {
                  zone?: string | null;
                  rack?: string | null;
                  bin?: string | null;
                  box?: string | null;
                }
              | {
                  zone?: string | null;
                  rack?: string | null;
                  bin?: string | null;
                  box?: string | null;
                }[];
          }) => {
            if (locMap.has(row.product_id)) return;
            const loc = Array.isArray(row.locations) ? row.locations[0] : row.locations;
            const parts = [loc?.zone, loc?.rack, loc?.bin, loc?.box].filter(Boolean);
            if (parts.length > 0) locMap.set(row.product_id, parts.join(" ▸ "));
          }
        );
      }
      const items = (prodRes.data || []).map((p) => {
        const quantity = qty[p.id] || 0;
        const alert = Number(p.alert_quantity) || 0;
        return {
          product_id: p.id,
          name: p.name,
          price: Number(p.price) || 0,
          quantity,
          alert_quantity: alert,
          low_stock: alert > 0 && quantity <= alert,
          location: locMap.get(p.id) || "—",
        };
      });
      return {
        total_products: items.length,
        low_stock_count: items.filter((x) => x.low_stock).length,
        inventory: items,
      };
    }

    if (name === "get_client_outstanding") {
      const limit = Number(args?.limit) || 15;
      const [clientsRes, txRes, dirRes, payRes, loanRes] = await Promise.all([
        pageAll(
          supabase
            .from("client_list")
            .select("id, firstname, middlename, lastname, contact, opening_balance")
            .eq("delete_flag", 0)
        ),
        pageAll(
          supabase
            .from("transaction_list")
            .select("id, client_name, amount")
            .eq("del_status", 0)
            .eq("status", 5)
        ),
        pageAll(supabase.from("direct_sales").select("client_id, total_amount")),
        pageAll(supabase.from("client_payments").select("client_id, amount, discount, loan_id")),
        pageAll(
          supabase.from("client_loans").select("id, client_id, total_payable").eq("status", 1)
        ),
      ]);
      const m = buildDueMaps({
        repairs: txRes.data,
        directSales: dirRes.data,
        payments: payRes.data,
        loans: loanRes.data,
      });
      const list = (clientsRes.data || [])
        .map((c) => {
          const ob = Number(c.opening_balance) || 0;
          const rep = m.repairBilled[c.id] || 0;
          const dir = m.directSalesBilled[c.id] || 0;
          const loan = m.activeLoanGiven[c.id] || 0;
          const paid = (m.servicePaid[c.id] || 0) + (m.loanRepaid[c.id] || 0);
          return {
            client_id: c.id,
            name: [c.firstname, c.middlename, c.lastname].filter(Boolean).join(" ").trim(),
            contact: c.contact,
            opening_balance: ob,
            repair_billed: rep,
            direct_sales_billed: dir,
            loan_given: loan,
            total_paid: paid,
            net_balance: Math.round(balanceFromMaps(m, c.id, ob) * 100) / 100,
          };
        })
        .filter((x) => x.net_balance > 0)
        .sort((a, b) => b.net_balance - a.net_balance)
        .slice(0, limit);
      return {
        outstanding_clients: list,
        note: "Balance = opening balance + delivered repairs (status 5) + direct sales - service payments + active loans - loan repayments.",
      };
    }

    if (name === "get_expense_report") {
      const from = args.from || args.start_date;
      const to = args.to || args.end_date;
      if (!from || !to) return { error: "From and To dates are required." };
      const { data } = await pageAll(
        supabase
          .from("expense_list")
          .select("category, amount, date_created")
          .gte("date_created", `${from}T00:00:00+05:30`)
          .lte("date_created", `${to}T23:59:59+05:30`)
      );
      const byCat: Record<string, number> = {};
      let total = 0;
      (data || []).forEach((e) => {
        const amt = Number(e.amount) || 0;
        total += amt;
        const cat = e.category || "Other";
        byCat[cat] = Math.round(((byCat[cat] || 0) + amt) * 100) / 100;
      });
      return {
        from,
        to,
        total_expense: Math.round(total * 100) / 100,
        by_category: Object.entries(byCat)
          .map(([category, amount]) => ({ category, amount }))
          .sort((a, b) => b.amount - a.amount),
      };
    }

    if (name === "get_recurring_expense_status") {
      const periodArg = String(args.period || "").trim();
      const period = isPeriodKey(periodArg) ? periodArg : currentPeriodKey(todayIST());
      const statusArg = String(args.status || "").trim();
      let query = supabase
        .from("expense_bill_list")
        .select(
          "id, recurring_id, title, category, expected_amount, due_date, status, paid_amount, paid_on, skip_reason"
        )
        .eq("period_key", period)
        .order("due_date", { ascending: true });
      if (statusArg === "pending" || statusArg === "paid" || statusArg === "skipped") {
        query = query.eq("status", statusArg);
      }
      const { data, error } = await query;
      if (error) throw error;

      const rows = (data || []) as Array<{
        expected_amount?: number | string | null;
        paid_amount?: number | string | null;
        due_date?: string | null;
        status?: string | null;
      }>;
      const today = todayIST();
      const pending = rows.filter((row) => row.status === "pending");
      const paid = rows.filter((row) => row.status === "paid");
      const amountOf = (row: { expected_amount?: number | string | null }) =>
        Number(row.expected_amount) || 0;
      return {
        period,
        pending_count: pending.length,
        pending_total: Math.round(pending.reduce((sum, row) => sum + amountOf(row), 0) * 100) / 100,
        overdue_count: pending.filter((row) => String(row.due_date || "").slice(0, 10) < today)
          .length,
        paid_count: paid.length,
        paid_total:
          Math.round(
            paid.reduce((sum, row) => sum + (Number(row.paid_amount) || amountOf(row)), 0) * 100
          ) / 100,
        bills: rows,
        note: "Recurring bills commitments hain; actual expense_list/P&L entry sirf Mark paid par banti hai. Due ≠ paid.",
      };
    }

    if (name === "get_attendance_report") {
      const from = args.from || args.start_date;
      const to = args.to || args.end_date;
      if (!from || !to) return { error: "From and To dates are required." };
      const [attRes, mechRes] = await Promise.all([
        pageAll(
          supabase
            .from("attendance_list")
            .select("mechanic_id, status, curr_date")
            .gte("curr_date", from)
            .lte("curr_date", to)
        ),
        pageAll(
          supabase.from("mechanic_list").select("id, firstname, lastname").eq("delete_flag", 0)
        ),
      ]);
      const mechName: Record<number, string> = {};
      (mechRes.data || []).forEach((m) => {
        mechName[m.id] = `${m.firstname} ${m.lastname}`.trim();
      });
      const perMech: Record<
        number,
        {
          mechanic_id: number;
          name: string;
          present_days: number;
          half_days: number;
          total_days: number;
        }
      > = {};
      (attRes.data || []).forEach((a) => {
        if (!perMech[a.mechanic_id])
          perMech[a.mechanic_id] = {
            mechanic_id: a.mechanic_id,
            name: mechName[a.mechanic_id] || `#${a.mechanic_id}`,
            present_days: 0,
            half_days: 0,
            total_days: 0,
          };
        perMech[a.mechanic_id].total_days++;
        if (a.status === 1) perMech[a.mechanic_id].present_days++;
        else if (a.status === 3) perMech[a.mechanic_id].half_days++;
      });
      return {
        from,
        to,
        summary: Object.values(perMech),
        note: "Based on attendance records in range.",
      };
    }

    if (name === "get_loan_status") {
      const [lendersRes, loanPaysRes, cLoansRes, clientsRes] = await Promise.all([
        pageAll(
          supabase
            .from("lender_list")
            .select("id, fullname, contact, loan_amount, interest_rate, emi_amount, status")
        ),
        pageAll(supabase.from("loan_payments").select("lender_id, amount_paid")),
        pageAll(
          supabase
            .from("client_loans")
            .select("id, client_id, principal_amount, total_payable, emi_amount, status, loan_date")
        ),
        pageAll(supabase.from("client_list").select("id, firstname, lastname")),
      ]);
      const paid: Record<number, number> = {};
      (loanPaysRes.data || []).forEach((p) => {
        paid[p.lender_id] = (paid[p.lender_id] || 0) + (Number(p.amount_paid) || 0);
      });
      const lenderLoans = (lendersRes.data || []).map((l) => {
        const amt = Number(l.loan_amount) || 0;
        const paidAmt = paid[l.id] || 0;
        return {
          lender_id: l.id,
          fullname: l.fullname,
          contact: l.contact,
          loan_amount: amt,
          paid: Math.round(paidAmt * 100) / 100,
          remaining: Math.round((amt - paidAmt) * 100) / 100,
          status: l.status,
        };
      });
      const clientName: Record<number, string> = {};
      (clientsRes.data || []).forEach((c) => {
        clientName[c.id] = `${c.firstname} ${c.lastname}`.trim();
      });
      const clientLoans = (cLoansRes.data || [])
        .filter((l) => l.status === 1)
        .map((l) => ({
          loan_id: l.id,
          client_name: clientName[l.client_id] || `#${l.client_id}`,
          principal_amount: l.principal_amount,
          total_payable: l.total_payable,
          emi_amount: l.emi_amount,
        }));
      return { lender_loans: lenderLoans, active_client_loans: clientLoans };
    }

    return { error: "Unknown function call" };
  } catch (error) {
    logger.error("Tool Execution Error:", error);
    return { error: (error as Error).message };
  }
}

/**
 * Fresh live shop snapshot injected into every chat request so the AI answers are
 * grounded in current data (no tool-call round-trip for common queries).
 * Role-aware: financial numbers (today's revenue, outstanding sum, loans) only for admin.
 *
 * Performance: har message pe 7 full-table scans rebounce hone se bachane ke liye
 * module-level TTL cache (60s, role-aware). Snapshot 1 minut purana ho sakta hai —
 * chat assistant ke liye acceptable; tools deep/filtered data ke liye hote hain.
 */
const LIVE_CONTEXT_TTL_MS = 60 * 1000;
const liveContextCache = new Map<AiRole, { ts: number; value: string }>();

export async function getLiveContext(role: AiRole): Promise<string> {
  const now = Date.now();
  const cached = liveContextCache.get(role);
  if (cached && now - cached.ts < LIVE_CONTEXT_TTL_MS) return cached.value;

  const value = await buildLiveContext(role);
  liveContextCache.set(role, { ts: now, value });
  return value;
}

async function buildLiveContext(role: AiRole): Promise<string> {
  const today = todayIST();
  const isAdmin = role === "admin";

  const [txAll, invRes, prodRes, clientsRes, dirRes, payRes, loanRes] = await Promise.all([
    pageAll(
      supabase
        .from("transaction_list")
        .select("id, job_id, client_name, item, status, amount, date_created, date_completed")
        .eq("del_status", 0)
    ),
    pageAll(supabase.from("inventory_list").select("product_id, quantity")),
    pageAll(supabase.from("product_list").select("id, name, alert_quantity").eq("delete_flag", 0)),
    pageAll(
      supabase
        .from("client_list")
        .select("id, firstname, lastname, contact, opening_balance")
        .eq("delete_flag", 0)
    ),
    pageAll(supabase.from("direct_sales").select("client_id, total_amount")),
    pageAll(supabase.from("client_payments").select("client_id, amount, discount, loan_id")),
    pageAll(
      supabase.from("client_loans").select("id, client_id, total_payable, status").eq("status", 1)
    ),
  ]);

  const lines: string[] = [];

  // 1. Low / out-of-stock items
  const qty: Record<number, number> = {};
  (invRes.data || []).forEach((i) => {
    qty[i.product_id] = (qty[i.product_id] || 0) + (Number(i.quantity) || 0);
  });
  const lowStock = (prodRes.data || [])
    .map((p) => ({ name: p.name, quantity: qty[p.id] || 0, alert: Number(p.alert_quantity) || 0 }))
    .filter((p) => p.alert > 0 && p.quantity <= p.alert)
    .sort((a, b) => a.quantity - b.quantity)
    .slice(0, 8);
  if (lowStock.length) {
    lines.push(
      `- Low stock (reorder needed): ${lowStock.map((p) => `${p.name} (${p.quantity}/${p.alert})`).join(", ")}`
    );
  } else {
    lines.push("- Low stock: none (all items above reorder point)");
  }

  // 2. Pending jobs (status 0/1) — count + oldest
  const jobs = txAll.data || [];
  const pending = jobs
    .filter((j) => j.status === 0 || j.status === 1)
    .sort((a, b) => (a.date_created > b.date_created ? 1 : -1));
  lines.push(
    pending.length
      ? `- Pending jobs: ${pending.length} (oldest: "${pending[0].item}" #${pending[0].job_id} from ${String(pending[0].date_created).slice(0, 10)})`
      : "- Pending jobs: 0"
  );

  // 2b. Derived payment state — allocations child-side by canonical source_id.
  // Status 3 is manual; never treat it as bill paid. Informational only.
  const stateJobs = jobs.filter((j) => j.status === 5).slice(0, 200);
  const stateTotals = await loadJobAllocationTotals(stateJobs.map((j) => j.id));
  const stateCounts = { unpaid: 0, partial: 0, paid: 0, advance: 0 };
  stateJobs.forEach((j) => {
    const state = deriveBillPaymentState(Number(j.amount) || 0, stateTotals.get(Number(j.id)) || 0);
    stateCounts[state]++;
  });
  lines.push(
    `- Payment state (derived from payment_allocations/source_id, not job status; last ${stateJobs.length} delivered): paid ${stateCounts.paid}, partial ${stateCounts.partial}, advance ${stateCounts.advance}, unpaid ${stateCounts.unpaid}`
  );

  // 3. Top 5 clients by outstanding balance (shared balance formula)
  const m = buildDueMaps({
    repairs: jobs.filter((t) => t.status === 5),
    directSales: dirRes.data,
    payments: payRes.data,
    loans: loanRes.data,
  });
  const outstanding = (clientsRes.data || [])
    .map((c) => ({
      id: c.id,
      name: `${c.firstname} ${c.lastname}`.trim(),
      contact: c.contact,
      net: Math.round(balanceFromMaps(m, c.id, Number(c.opening_balance) || 0) * 100) / 100,
    }))
    .filter((c) => c.net > 0);
  const topClients = outstanding
    .slice()
    .sort((a, b) => b.net - a.net)
    .slice(0, 5);
  lines.push(
    topClients.length
      ? `- Top customers by outstanding balance: ${topClients.map((c) => `${c.name} (₹${c.net.toLocaleString("en-IN")}${c.contact ? ", " + c.contact : ""})`).join("; ")}`
      : "- Top customers by outstanding balance: none"
  );

  // 4. Admin-only financial snapshot
  if (isAdmin) {
    const deliveredToday = jobs.filter(
      (j) => j.status === 5 && String(j.date_completed || "").startsWith(today)
    );
    const todayRevenue = deliveredToday.reduce((s, j) => s + (Number(j.amount) || 0), 0);
    lines.push(
      `- Today delivered jobs: ${deliveredToday.length} (revenue ₹${todayRevenue.toLocaleString("en-IN")})`
    );
    const totalOutstanding = Math.round(outstanding.reduce((s, c) => s + c.net, 0) * 100) / 100;
    lines.push(`- Total client outstanding: ₹${totalOutstanding.toLocaleString("en-IN")}`);
    const activeLoans = (loanRes.data || []).filter((l) => l.status === 1).length;
    lines.push(`- Active client loans: ${activeLoans}`);
  }

  return `LIVE CONTEXT (fresh snapshot, ${today}, role ${role}):\n${lines.join("\n")}`;
}
