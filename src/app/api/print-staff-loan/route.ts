import { NextRequest, NextResponse } from "next/server";

import { getAdminSupabase } from "@/lib/admin-supabase";
import { requireStaffWithRole } from "@/lib/api-auth";
import { getPrintShop } from "@/lib/print-shop";
import { fetchAll } from "@/lib/fetch-all";
import { printHtmlResponse } from "@/lib/print-html";
import {
  buildLoanViews,
  computeStaffBalance,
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
  if (!/^\d{4}-\d{2}$/.test(m)) return m;
  const d = new Date(m + "-01");
  return d.toLocaleString("en-IN", { month: "short", year: "numeric" });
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
      `<!DOCTYPE html><html><body style="font-family:Arial;padding:40px;text-align:center">
        <h2>Staff linked nahi hai</h2>
        <p style="color:#666">Admin se profiles.mechanic_id set karwayein.</p>
        <button onclick="window.close()" style="margin-top:20px;padding:10px 24px;background:#6c757d;color:#fff;border:none;border-radius:4px;cursor:pointer;font-size:14px">Close</button>
      </body></html>`,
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
      `<!DOCTYPE html><html><body style="font-family:Arial;padding:40px;text-align:center">
        <h2>Staff record nahi mila</h2>
        <button onclick="window.close()" style="margin-top:20px;padding:10px 24px;background:#6c757d;color:#fff;border:none;border-radius:4px;cursor:pointer;font-size:14px">Close</button>
      </body></html>`,
      { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }

  const name = [mech.firstname, mech.middlename, mech.lastname].filter(Boolean).join(" ");
  const defaultRate = Number(mech.daily_salary) || 0;
  const attendance = (attRes || []) as StaffAttendanceRow[];
  const commissions = (commRes || []) as StaffCommissionRow[];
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

  const loanViews = buildLoanViews(loans, payments, balance.advanceOutstanding, monthParam);

  const SHOP = await getPrintShop();

  // Loan rows HTML
  const loanRows = loanViews
    .map((l) => {
      const pays = payments.filter((p) => p.loan_id === l.id);
      const emiRows = pays
        .map(
          (p) => `<tr style="background:#f8f9fa">
            <td style="padding:6px 8px;border:1px solid #eee;font-size:11px">${fmtMonth(p.month)}</td>
            <td style="padding:6px 8px;border:1px solid #eee;font-size:11px">${(p.kind || "emi").toUpperCase()}</td>
            <td style="padding:6px 8px;border:1px solid #eee;text-align:right;font-size:11px">${inr(Number(p.amount) || 0)}</td>
            <td style="padding:6px 8px;border:1px solid #eee;font-size:11px">${p.method || "—"}</td>
            <td style="padding:6px 8px;border:1px solid #eee;font-size:11px">${p.note || "—"}</td>
            <td style="padding:6px 8px;border:1px solid #eee;font-size:11px">${fmtDate(p.created_at ?? null)}</td>
          </tr>`
        )
        .join("");
      return `
        <div class="card" style="margin-bottom:14px">
          <div style="padding:10px 14px;background:#f0f4ff;border-bottom:1px solid #ddd;display:flex;justify-content:space-between;align-items:center">
            <div>
              <strong>Loan #${l.id}</strong>
              <span style="margin-left:8px;font-size:11px;color:#666">Start ${l.startMonth} · Status ${l.status}${l.note ? " · " + l.note : ""}</span>
            </div>
            <span style="font-size:11px;font-weight:700;color:${l.closed ? "#059669" : "#2563eb"}">${l.closed ? "Closed" : "Active"}</span>
          </div>
          <div style="display:flex;gap:12px;padding:12px 14px;flex-wrap:wrap">
            <div class="mini"><div class="mini-label">Principal</div><div class="mini-val">${inr(l.principal)}</div></div>
            <div class="mini"><div class="mini-label">EMI / month</div><div class="mini-val">${inr(l.emi)}</div></div>
            <div class="mini"><div class="mini-label">Recorded</div><div class="mini-val">${inr(l.paid)}</div></div>
            <div class="mini"><div class="mini-label">Plan Outstanding</div><div class="mini-val" style="color:#dc2626">${inr(l.planOutstanding)}</div></div>
            <div class="mini"><div class="mini-label">Effective Outstanding</div><div class="mini-val" style="color:#dc2626">${inr(l.outstanding)}</div></div>
            <div class="mini"><div class="mini-label">EMI baki</div><div class="mini-val">${Number.isFinite(l.installmentsLeft) ? l.installmentsLeft : "—"}</div></div>
          </div>
          ${
            pays.length > 0
              ? `<table style="width:100%;border-collapse:collapse;font-size:11px">
                  <thead><tr style="background:#f8f9fa">
                    <th style="padding:6px 8px;border:1px solid #eee;text-align:left">Month</th>
                    <th style="padding:6px 8px;border:1px solid #eee;text-align:left">Kind</th>
                    <th style="padding:6px 8px;border:1px solid #eee;text-align:right">Amount</th>
                    <th style="padding:6px 8px;border:1px solid #eee;text-align:left">Method</th>
                    <th style="padding:6px 8px;border:1px solid #eee;text-align:left">Note</th>
                    <th style="padding:6px 8px;border:1px solid #eee;text-align:left">Date</th>
                  </tr></thead>
                  <tbody>${emiRows}</tbody>
                </table>`
              : `<p style="padding:10px 14px;font-size:11px;color:#666">Koi EMI / prepayment record nahi.</p>`
          }
        </div>`;
    })
    .join("");

  // Advance entries (top 50)
  const advRows = advances
    .slice(0, 50)
    .map(
      (a, i) => `<tr style="background:${i % 2 === 0 ? "#fff" : "#f8f9fa"}">
        <td style="padding:6px 8px;border:1px solid #eee;text-align:center;font-size:11px">${i + 1}</td>
        <td style="padding:6px 8px;border:1px solid #eee;font-family:monospace;font-size:11px">#${a.id}</td>
        <td style="padding:6px 8px;border:1px solid #eee;font-size:11px">${fmtDate(a.date_paid)}</td>
        <td style="padding:6px 8px;border:1px solid #eee;text-align:right;font-size:11px;color:#c0392b">${inr(Number(a.amount) || 0)}</td>
        <td style="padding:6px 8px;border:1px solid #eee;font-size:11px">${a.reason || "—"}</td>
      </tr>`
    )
    .join("");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>Staff Loan Statement — ${name}</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:Arial,sans-serif;font-size:13px;background:#f0f2f5;padding:20px;color:#212529}
    .wrap{max-width:900px;margin:0 auto}
    .card{background:#fff;border-radius:6px;box-shadow:0 1px 8px rgba(0,0,0,.1);margin-bottom:16px;overflow:hidden}
    .hdr{background:#001f3f;color:#fff;padding:16px 20px}
    .hdr h1{font-size:18px;font-weight:900;margin-bottom:2px}
    .hdr p{font-size:12px;opacity:.7}
    .stats{display:flex;gap:12px;padding:14px 20px;background:#f8f9fa;border-bottom:1px solid #dee2e6;flex-wrap:wrap}
    .stat{background:#fff;border:1px solid #dee2e6;border-radius:4px;padding:10px 16px;text-align:center;flex:1;min-width:110px}
    .stat-num{font-size:18px;font-weight:900;color:#001f3f}
    .stat-label{font-size:10px;color:#666;margin-top:2px;text-transform:uppercase;letter-spacing:.5px}
    .mini{background:#f8f9fa;border:1px solid #eee;border-radius:4px;padding:6px 10px;min-width:110px}
    .mini-label{font-size:9px;color:#666;text-transform:uppercase;letter-spacing:.4px}
    .mini-val{font-size:13px;font-weight:800;margin-top:2px}
    .info{background:#fff;border:1px solid #dee2e6;border-radius:4px;padding:10px 20px;margin:14px 20px;font-size:12px;font-weight:600}
    table{width:100%;border-collapse:collapse;font-size:12px}
    thead tr{background:#001f3f}
    th{padding:8px 6px;color:#fff;font-size:10px;font-weight:700;text-align:left}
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
      thead tr{background:#001f3f!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}
    }
  </style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <div class="hdr">
      <h1>🧾 ${SHOP.name} — Staff Loan Statement</h1>
      <p>Staff: ${name} · Month: ${fmtMonth(monthParam)} · Generated: ${fmtDate(new Date().toISOString())} · ${SHOP.mobile}</p>
    </div>
    <div class="info">
      ${name} | Daily Rate: ${inr(defaultRate)} | Designation: ${mech.designation || "—"} | Contact: ${mech.contact || "—"}
    </div>
    <div class="stats">
      <div class="stat"><div class="stat-num">${inr(balance.earnedTotal)}</div><div class="stat-label">Total Earned</div></div>
      <div class="stat"><div class="stat-num" style="color:#c0392b">${inr(balance.paidTotal)}</div><div class="stat-label">Total Paid / Advance</div></div>
      <div class="stat"><div class="stat-num" style="color:${balance.advanceOutstanding > 0 ? "#dc2626" : "#059669"}">${inr(balance.advanceOutstanding > 0 ? balance.advanceOutstanding : balance.payable)}</div><div class="stat-label">${balance.advanceOutstanding > 0 ? "Advance Outstanding" : "Payable"}</div></div>
      <div class="stat"><div class="stat-num">${loanViews.length}</div><div class="stat-label">Loans</div></div>
      <div class="stat"><div class="stat-num" style="color:#2563eb">${inr(loanViews.reduce((s, l) => s + l.planOutstanding, 0))}</div><div class="stat-label">Loan Plan Outstanding</div></div>
    </div>
  </div>

  <div class="card">
    <div style="padding:12px 20px;border-bottom:1px solid #dee2e6">
      <h2 style="font-size:14px;font-weight:800">Loan / EMI Details</h2>
    </div>
    <div style="padding:14px 20px">
      ${loanViews.length === 0 ? `<p style="font-size:12px;color:#666">Koi loan nahi.</p>` : loanRows}
    </div>
  </div>

  <div class="card">
    <div style="padding:12px 20px;border-bottom:1px solid #dee2e6">
      <h2 style="font-size:14px;font-weight:800">Advance / Payment History (latest 50)</h2>
    </div>
    ${
      advances.length === 0
        ? `<p style="padding:14px 20px;font-size:12px;color:#666">Koi advance entry nahi.</p>`
        : `<table>
            <thead><tr>
              <th style="width:5%">#</th>
              <th style="width:12%">Payment ID</th>
              <th style="width:16%">Date</th>
              <th style="width:18%;text-align:right">Amount</th>
              <th style="width:49%">Reason</th>
            </tr></thead>
            <tbody>${advRows}</tbody>
            <tfoot><tr style="background:#f0f4ff;font-weight:700">
              <td colspan="3" style="padding:8px;border:1px solid #dee2e6;text-align:right;font-size:12px">Total (${advances.length} records):</td>
              <td style="padding:8px;border:1px solid #dee2e6;text-align:right;font-size:12px;color:#c0392b">${inr(balance.paidTotal)}</td>
              <td style="border:1px solid #dee2e6"></td>
            </tr></tfoot>
          </table>`
    }
  </div>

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
