import { NextRequest, NextResponse } from "next/server";

import { getAdminSupabase } from "@/lib/admin-supabase";
import { requireStaffWithRole } from "@/lib/api-auth";
import { getPrintShop } from "@/lib/print-shop";
import { fetchAll } from "@/lib/fetch-all";
import { printHtmlResponse } from "@/lib/print-html";
import {
  computeStaffBalance,
  staffEarned,
  buildLoanViews,
  round2,
  type StaffAdvanceRow,
  type StaffAttendanceRow,
  type StaffCommissionRow,
  type StaffLoanPaymentRow,
  type StaffLoanRow,
  type SalaryHistoryRow,
} from "@/lib/staff-ledger";

const supabase = getAdminSupabase();

const inr = (n: number) =>
  "₹" +
  (Number(n) || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(iso));
}

function fmtMonth(m: string): string {
  if (!/^\\d{4}-\\d{2}$/.test(m)) return m;
  const d = new Date(m + "-01");
  return d.toLocaleString("en-IN", { month: "long", year: "numeric" });
}

export async function GET(req: NextRequest) {
  const session = await requireStaffWithRole();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized — pehle login karein" }, { status: 401 });
  }
  const isAdmin = session.role === "admin" || session.role === "developer";

  const url = new URL(req.url);
  const monthParam = url.searchParams.get("month") || new Date().toISOString().slice(0, 7);

  let mechanicId: number | null = null;
  if (isAdmin && url.searchParams.get("mechanic_id")) {
    const parsed = Number(url.searchParams.get("mechanic_id"));
    if (Number.isFinite(parsed) && parsed > 0) mechanicId = parsed;
  } else {
    const { data: prof } = await supabase
      .from("profiles")
      .select("mechanic_id")
      .eq("id", session.user.id)
      .maybeSingle();
    mechanicId = prof?.mechanic_id ?? null;
  }

  if (!mechanicId) {
    return new NextResponse(
      `<!DOCTYPE html><html><body style="font-family:Arial;padding:40px;text-align:center"><h2>Staff linked nahi hai</h2><button onclick="window.close()" style="margin-top:20px;padding:10px 24px;background:#6c757d;color:#fff;border:none;border-radius:4px;cursor:pointer">Close</button></body></html>`,
      { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }
  const mid = mechanicId;

  const [mechRes, attRes, commRes, advRes, histRes, loansRes, paysRes] = await Promise.all([
    supabase
      .from("mechanic_list")
      .select("id, firstname, middlename, lastname, daily_salary, designation, contact")
      .eq("id", mid)
      .maybeSingle(),
    fetchAll<StaffAttendanceRow>(
      supabase
        .from("attendance_list")
        .select("mechanic_id, curr_date, status")
        .eq("mechanic_id", mid)
        .in("status", [1, 3])
    ),
    fetchAll<StaffCommissionRow & { date_completed?: string | null }>(
      supabase
        .from("transaction_list")
        .select("mechanic_id, mechanic_commission_amount, date_completed")
        .eq("mechanic_id", mid)
        .eq("status", 5)
    ),
    fetchAll<StaffAdvanceRow>(
      supabase
        .from("advance_payments")
        .select("id, mechanic_id, amount, date_paid, reason")
        .eq("mechanic_id", mid)
        .order("date_paid", { ascending: false })
    ),
    fetchAll<SalaryHistoryRow>(
      supabase
        .from("mechanic_salary_history")
        .select("mechanic_id, salary, effective_date")
        .eq("mechanic_id", mid)
    ),
    supabase
      .from("staff_loans")
      .select(
        "id, mechanic_id, principal_amount, emi_amount, start_month, status, note, created_at, closed_at"
      )
      .eq("mechanic_id", mid)
      .order("created_at", { ascending: false }),
    supabase
      .from("staff_loan_payments")
      .select("id, loan_id, mechanic_id, month, amount, method, kind, note, created_at")
      .eq("mechanic_id", mid)
      .order("month", { ascending: false }),
  ]);

  const mech = mechRes.data;
  if (!mech) {
    return new NextResponse(
      `<!DOCTYPE html><html><body style="font-family:Arial;padding:40px;text-align:center"><h2>Staff record nahi mila</h2><button onclick="window.close()" style="margin-top:20px;padding:10px 24px;background:#6c757d;color:#fff;border:none;border-radius:4px;cursor:pointer">Close</button></body></html>`,
      { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }

  const name = [mech.firstname, mech.middlename, mech.lastname].filter(Boolean).join(" ");
  const defaultRate = Number(mech.daily_salary) || 0;
  const attendance = (attRes || []) as StaffAttendanceRow[];
  const commissions = (commRes || []) as (StaffCommissionRow & {
    date_completed?: string | null;
  })[];
  const advances = (advRes || []) as StaffAdvanceRow[];
  const history = (histRes || []) as SalaryHistoryRow[];
  const loans = (loansRes.data ?? []) as StaffLoanRow[];
  const payments = (paysRes.data ?? []) as StaffLoanPaymentRow[];

  const balance = computeStaffBalance({
    mechanicId: mid,
    defaultRate,
    history,
    attendance,
    commissions,
    advances,
  });

  const monthAtt = attendance.filter((a) => (a.curr_date || "").slice(0, 7) === monthParam);
  const monthComm = commissions.filter((c) => (c.date_completed || "").slice(0, 7) === monthParam);
  const monthEarned = staffEarned({
    mechanicId: mid,
    defaultRate,
    history,
    attendance: monthAtt,
    commissions: monthComm,
  });
  const monthAdvRows = advances.filter((a) => (a.date_paid || "").slice(0, 7) === monthParam);
  const monthAdvanceTaken = round2(monthAdvRows.reduce((s, a) => s + (Number(a.amount) || 0), 0));

  const loanViews = buildLoanViews(loans, payments, balance.advanceOutstanding, monthParam);
  const emiDueTotal = round2(loanViews.reduce((s, l) => s + l.emiDue, 0));
  const monthPayable = round2(Math.max(0, monthEarned.total - monthAdvanceTaken - emiDueTotal));

  const SHOP = await getPrintShop();

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>Salary Slip — ${name} — ${fmtMonth(monthParam)}</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:Arial,sans-serif;font-size:13px;background:#f0f2f5;padding:20px;color:#212529}
    .wrap{max-width:720px;margin:0 auto}
    .card{background:#fff;border-radius:6px;box-shadow:0 1px 8px rgba(0,0,0,.1);margin-bottom:16px;overflow:hidden}
    .hdr{background:#001f3f;color:#fff;padding:16px 20px}
    .hdr h1{font-size:18px;font-weight:900;margin-bottom:2px}
    .hdr p{font-size:12px;opacity:.7}
    .info{background:#f8f9fa;border-bottom:1px solid #dee2e6;padding:10px 20px;font-size:12px;font-weight:600}
    table{width:100%;border-collapse:collapse;font-size:12px}
    th,td{padding:8px 10px;border:1px solid #dee2e6}
    th{background:#001f3f;color:#fff;font-size:10px;font-weight:700;text-transform:uppercase}
    .total-row{background:#f0f4ff;font-weight:800}
    .actions{text-align:center;padding:16px;background:#f8f9fa;border-top:1px solid #dee2e6}
    .btn{padding:10px 22px;border:none;border-radius:4px;cursor:pointer;font-size:13px;font-weight:700;margin:4px;display:inline-flex;align-items:center;gap:6px}
    .btn-print{background:#28a745;color:#fff}
    .btn-close{background:#6c757d;color:#fff}
    .footer{text-align:center;color:#666;font-size:11px;padding:10px}
    @media print{
      @page{margin:.8cm;size:A4 portrait}
      body{background:#fff;padding:0}
      .actions{display:none!important}
      .card{box-shadow:none;border:1px solid #ddd}
      .hdr{background:#001f3f!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}
      th{background:#001f3f!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}
    }
  </style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <div class="hdr">
      <h1>🧾 ${SHOP.name} — Monthly Salary Slip</h1>
      <p>Staff: ${name} · Month: ${fmtMonth(monthParam)} · Generated: ${fmtDate(new Date().toISOString())} · ${SHOP.mobile}</p>
    </div>
    <div class="info">
      ${name} | Daily Rate: ${inr(defaultRate)} | Designation: ${mech.designation || "—"} | Contact: ${mech.contact || "—"}
    </div>
    <table>
      <thead><tr><th>Particular</th><th style="text-align:right">Amount (₹)</th></tr></thead>
      <tbody>
        <tr><td>Earned Salary (is mahine)</td><td style="text-align:right">${inr(monthEarned.salary)}</td></tr>
        <tr><td>Commission (is mahine)</td><td style="text-align:right">${inr(monthEarned.commission)}</td></tr>
        <tr class="total-row"><td>Total Earned</td><td style="text-align:right">${inr(monthEarned.total)}</td></tr>
        <tr><td>Advance Taken (is mahine)</td><td style="text-align:right;color:#c0392b">-${inr(monthAdvanceTaken)}</td></tr>
        <tr><td>EMI Due (is mahine)</td><td style="text-align:right;color:#c0392b">-${inr(emiDueTotal)}</td></tr>
        <tr class="total-row"><td>Payable (is mahine)</td><td style="text-align:right;color:#059669">${inr(monthPayable)}</td></tr>
      </tbody>
    </table>
  </div>

  <div class="card">
    <div style="padding:12px 20px;border-bottom:1px solid #dee2e6">
      <h2 style="font-size:14px;font-weight:800">All-time Summary</h2>
    </div>
    <table>
      <thead><tr><th>Particular</th><th style="text-align:right">Amount (₹)</th></tr></thead>
      <tbody>
        <tr><td>Total Earned (all-time)</td><td style="text-align:right">${inr(balance.earnedTotal)}</td></tr>
        <tr><td>Total Paid / Advance (all-time)</td><td style="text-align:right">${inr(balance.paidTotal)}</td></tr>
        <tr><td>Advance Outstanding</td><td style="text-align:right;color:${balance.advanceOutstanding > 0 ? "#dc2626" : "#059669"}">${inr(balance.advanceOutstanding)}</td></tr>
        <tr><td>Loan Plan Outstanding</td><td style="text-align:right">${inr(loanViews.reduce((s, l) => s + l.planOutstanding, 0))}</td></tr>
      </tbody>
    </table>
  </div>

  ${loanViews.length > 0 ? `<div class="card"><div style="padding:12px 20px;border-bottom:1px solid #dee2e6"><h2 style="font-size:14px;font-weight:800">Loan / EMI (selected month)</h2></div><table><thead><tr><th>Loan</th><th>EMI / month</th><th style="text-align:right">Plan Outst.</th><th style="text-align:right">EMI Due</th><th>Status</th></tr></thead><tbody>${loanViews.map((l) => `<tr><td>#${l.id}</td><td>${inr(l.emi)}</td><td style="text-align:right">${inr(l.planOutstanding)}</td><td style="text-align:right">${inr(l.emiDue)}</td><td>${l.closed ? "Closed" : "Active"}</td></tr>`).join("")}</tbody></table></div>` : ""}

  <div class="card">
    <div class="actions">
      <button onclick="window.print()" class="btn btn-print">🖨 Print</button>
      <button onclick="window.close()" class="btn btn-close">✕ Close</button>
    </div>
  </div>
  <div class="footer">${SHOP.name} | ${SHOP.address} | ${SHOP.mobile}</div>
</div>
<script>
document.addEventListener("keydown", e => {
  if (e.ctrlKey && e.key === "p") { e.preventDefault(); window.print(); }
  if (e.key === "Escape") window.close();
});
</script>
</body>
</html>`;

  return printHtmlResponse(html);
}
