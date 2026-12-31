// Staff ki vartman sthiti (ledger summary) — staff apni, admin kisi ki bhi.
// Balance formula salary report jaisa hi hai (lib/staff-ledger.ts).
import { NextRequest, NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/admin-supabase";
import { requireStaffWithRole } from "@/lib/api-auth";
import { fetchAll } from "@/lib/fetch-all";
import { parseData } from "@/lib/validation";
import { staffAdvanceSummaryQuerySchema } from "@/lib/validation/schemas/staffAdvance";
import {
  buildLoanViews,
  computeStaffBalance,
  staffEarned,
  monthKeyIST,
  round2,
  suggestEmi,
  type SalaryHistoryRow,
  type StaffAdvanceRow,
  type StaffAttendanceRow,
  type StaffCommissionRow,
  type StaffLoanPaymentRow,
  type StaffLoanRow,
} from "@/lib/staff-ledger";

const supabaseAdmin = getAdminSupabase();

export async function GET(req: NextRequest) {
  const session = await requireStaffWithRole();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const isAdmin = session.role === "admin" || session.role === "developer";

  const { searchParams } = new URL(req.url);
  const parsed = parseData(staffAdvanceSummaryQuerySchema, {
    mechanic_id: searchParams.get("mechanic_id") ?? undefined,
    month: searchParams.get("month") ?? undefined,
  });
  if (!parsed.ok) return parsed.response;

  let mechanicId: number | null = null;
  if (isAdmin && parsed.data.mechanic_id) {
    mechanicId = parsed.data.mechanic_id;
  } else {
    const { data: prof } = await supabaseAdmin
      .from("profiles")
      .select("mechanic_id")
      .eq("id", session.user.id)
      .maybeSingle();
    mechanicId = prof?.mechanic_id ?? null;
  }
  if (!mechanicId) {
    return NextResponse.json(
      {
        error:
          "Aapka account kisi staff se linked nahi hai — admin se profiles.mechanic_id set karwayein.",
      },
      { status: 400 }
    );
  }
  const mid = mechanicId;

  const [mechRes, att, comm, adv, hist, loansRes, loanPaysRes, reqRes] = await Promise.all([
    supabaseAdmin
      .from("mechanic_list")
      .select("id, firstname, middlename, lastname, daily_salary, designation, contact")
      .eq("id", mid)
      .maybeSingle(),
    fetchAll<StaffAttendanceRow>(
      supabaseAdmin
        .from("attendance_list")
        .select("mechanic_id, curr_date, status")
        .eq("mechanic_id", mid)
        .in("status", [1, 3])
    ),
    fetchAll<StaffCommissionRow & { date_completed?: string | null }>(
      supabaseAdmin
        .from("transaction_list")
        .select("mechanic_id, mechanic_commission_amount, date_completed")
        .eq("mechanic_id", mid)
        .eq("status", 5)
    ),
    fetchAll<StaffAdvanceRow>(
      supabaseAdmin
        .from("advance_payments")
        .select("id, mechanic_id, amount, date_paid, reason")
        .eq("mechanic_id", mid)
        .order("date_paid", { ascending: false })
    ),
    fetchAll<SalaryHistoryRow>(
      supabaseAdmin
        .from("mechanic_salary_history")
        .select("mechanic_id, salary, effective_date")
        .eq("mechanic_id", mid)
    ),
    supabaseAdmin
      .from("staff_loans")
      .select(
        "id, mechanic_id, request_id, principal_amount, emi_amount, start_month, status, note, created_at, closed_at"
      )
      .eq("mechanic_id", mid)
      .order("created_at", { ascending: false }),
    supabaseAdmin
      .from("staff_loan_payments")
      .select("id, loan_id, mechanic_id, month, amount, method, kind, note, created_at")
      .eq("mechanic_id", mid)
      .order("month", { ascending: false }),
    supabaseAdmin
      .from("staff_advance_requests")
      .select(
        "id, mechanic_id, amount, reason, needed_date, status, review_note, advance_payment_id, created_at"
      )
      .eq("mechanic_id", mid)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  if (loansRes.error?.code === "42P01" || reqRes.error?.code === "42P01") {
    return NextResponse.json(
      {
        error: "Migration pending — 20261231_staff_advance_loans.sql chalao",
        missing: true,
      },
      { status: 500 }
    );
  }

  const mech = mechRes.data;
  if (!mech) return NextResponse.json({ error: "Staff record nahi mila" }, { status: 404 });

  const defaultRate = Number(mech.daily_salary) || 0;
  const balance = computeStaffBalance({
    mechanicId: mid,
    defaultRate,
    history: hist || [],
    attendance: att || [],
    commissions: comm || [],
    advances: adv || [],
  });

  const loans = (loansRes.data ?? []) as StaffLoanRow[];
  const payments = (loanPaysRes.data ?? []) as StaffLoanPaymentRow[];
  const month = parsed.data.month || monthKeyIST();
  const loanViews = buildLoanViews(loans, payments, balance.advanceOutstanding, month);
  const activeLoan = loanViews.find((l) => !l.closed && l.status === "active") ?? null;
  const monthlySalary = round2(defaultRate * 30);
  const emiSuggestion = suggestEmi(balance.advanceOutstanding, monthlySalary);
  const emiDueTotal = round2(loanViews.reduce((s, l) => s + l.emiDue, 0));

  // Is mahine ka hisaab: earning − is mahine liya advance − EMI due = payable.
  // Purana outstanding alag rehta hai; wo har mahine EMI se hi kam hota hai.
  const monthAtt = (att || []).filter((a) => (a.curr_date || "").slice(0, 7) === month);
  const monthComm = (comm || []).filter((c) => (c.date_completed || "").slice(0, 7) === month);
  const monthEarned = staffEarned({
    mechanicId: mid,
    defaultRate,
    history: hist || [],
    attendance: monthAtt,
    commissions: monthComm,
  });
  const monthAdvRows = (adv || []).filter((a) => (a.date_paid || "").slice(0, 7) === month);
  const monthAdvanceTaken = round2(monthAdvRows.reduce((s, a) => s + (Number(a.amount) || 0), 0));
  const monthPayable = round2(Math.max(0, monthEarned.total - monthAdvanceTaken - emiDueTotal));
  const monthEmiRecorded = round2(
    (payments || [])
      .filter((p) => p.month === month)
      .reduce((s, p) => s + (Number(p.amount) || 0), 0)
  );

  return NextResponse.json({
    thisMonth: {
      month,
      earnedSalary: monthEarned.salary,
      commission: monthEarned.commission,
      earnedTotal: monthEarned.total,
      advanceTaken: monthAdvanceTaken,
      advanceCount: monthAdvRows.length,
      emiDue: emiDueTotal,
      emiRecorded: monthEmiRecorded,
      payable: monthPayable,
    },
    mechanic: {
      id: mech.id,
      name: [mech.firstname, mech.middlename, mech.lastname].filter(Boolean).join(" "),
      daily_salary: defaultRate,
      designation: mech.designation ?? null,
      contact: mech.contact ?? null,
    },
    month,
    balance,
    loans: loanViews,
    loanPayments: payments,
    activeLoan,
    emiDueTotal,
    emiSuggestion,
    requests: reqRes.data ?? [],
    entries: {
      advances: adv ?? [],
      commissions: comm ?? [],
      attendance: (att ?? []).slice(-60),
    },
  });
}
