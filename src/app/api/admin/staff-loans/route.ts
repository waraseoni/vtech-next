// Admin staff loans — list + create (outstanding advance ko EMI plan me badlo).
import { NextRequest, NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/admin-supabase";
import { requireAdmin } from "@/lib/api-auth";
import { logActivity } from "@/lib/activity";
import { parseBody } from "@/lib/validation";
import { staffLoanCreateSchema } from "@/lib/validation/schemas/staffAdvance";
import {
  buildLoanViews,
  computeStaffBalance,
  loanPlanOutstanding,
  monthKeyIST,
  round2,
  type SalaryHistoryRow,
  type StaffAdvanceRow,
  type StaffAttendanceRow,
  type StaffCommissionRow,
  type StaffLoanPaymentRow,
  type StaffLoanRow,
} from "@/lib/staff-ledger";
import { fetchAll } from "@/lib/fetch-all";

const supabaseAdmin = getAdminSupabase();

export async function GET(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "Sirf Admin dekh sakta hai" }, { status: 403 });
  const monthParam = req.nextUrl.searchParams.get("month");
  const reqMonth = monthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam) ? monthParam : null;

  const [loansRes, paysRes, mechsRes, att, comm, adv, hist] = await Promise.all([
    supabaseAdmin
      .from("staff_loans")
      .select(
        "id, mechanic_id, request_id, principal_amount, emi_amount, start_month, status, note, created_by, created_at, closed_at"
      )
      .order("created_at", { ascending: false })
      .limit(300),
    supabaseAdmin
      .from("staff_loan_payments")
      .select(
        "id, loan_id, mechanic_id, month, amount, method, kind, note, recorded_by, created_at"
      )
      .order("month", { ascending: false })
      .limit(1000),
    supabaseAdmin
      .from("mechanic_list")
      .select("id, firstname, middlename, lastname, daily_salary")
      .eq("delete_flag", 0),
    fetchAll<StaffAttendanceRow>(
      supabaseAdmin
        .from("attendance_list")
        .select("mechanic_id, curr_date, status")
        .in("status", [1, 3])
    ),
    fetchAll<StaffCommissionRow>(
      supabaseAdmin
        .from("transaction_list")
        .select("mechanic_id, mechanic_commission_amount")
        .eq("status", 5)
    ),
    fetchAll<StaffAdvanceRow>(
      supabaseAdmin.from("advance_payments").select("id, mechanic_id, amount, date_paid")
    ),
    fetchAll<SalaryHistoryRow>(
      supabaseAdmin.from("mechanic_salary_history").select("mechanic_id, salary, effective_date")
    ),
  ]);

  if (loansRes.error) {
    if (loansRes.error.code === "42P01")
      return NextResponse.json({ loans: [], payments: [], missing: true });
    return NextResponse.json({ error: loansRes.error.message }, { status: 500 });
  }
  if (paysRes.error) {
    if (paysRes.error.code === "42703") {
      return NextResponse.json(
        { error: "Migration pending — 20261231_staff_loan_prepayments.sql chalao" },
        { status: 500 }
      );
    }
    return NextResponse.json({ error: paysRes.error.message }, { status: 500 });
  }

  const loans = loansRes.data ?? [];
  const payments = paysRes.data ?? [];
  const mechanics = (mechsRes.data ?? []).map((m) => ({
    id: m.id,
    name: [m.firstname, m.middlename, m.lastname].filter(Boolean).join(" "),
    daily_salary: Number(m.daily_salary) || 0,
  }));
  const month = reqMonth || monthKeyIST();

  // Har active loan ke liye is mahine ki EMI due nikaalo (ledger outstanding ke saath).
  const activeLoans = loans.filter((l) => l.status === "active");
  const advOutByMech = new Map<number, number>();
  for (const l of activeLoans) {
    if (advOutByMech.has(l.mechanic_id)) continue;
    const mech = (mechsRes.data ?? []).find((m) => m.id === l.mechanic_id);
    const bal = computeStaffBalance({
      mechanicId: l.mechanic_id,
      defaultRate: Number(mech?.daily_salary) || 0,
      history: hist,
      attendance: att,
      commissions: comm,
      advances: adv,
    });
    advOutByMech.set(l.mechanic_id, bal.advanceOutstanding);
  }

  return NextResponse.json({
    month,
    loans: loans.map((l) => {
      const plan_outstanding = loanPlanOutstanding(l, payments);
      const advOut = advOutByMech.get(l.mechanic_id) ?? 0;
      const view = buildLoanViews(
        [l as StaffLoanRow],
        payments as StaffLoanPaymentRow[],
        advOut,
        month
      )[0];
      return {
        ...l,
        plan_outstanding,
        emi_due: view?.emiDue ?? 0,
      };
    }),
    payments,
    mechanics,
  });
}

export async function POST(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin)
    return NextResponse.json({ error: "Sirf Admin loan bana sakta hai" }, { status: 403 });

  const parsed = await parseBody(staffLoanCreateSchema, req);
  if (!parsed.ok) return parsed.response;
  const { mechanic_id, principal_amount, emi_amount, start_month, note } = parsed.data;

  const principal = round2(principal_amount);
  const emi = round2(emi_amount);
  if (emi > principal) {
    return NextResponse.json({ error: "EMI principal se zyada nahi ho sakti" }, { status: 400 });
  }

  const { data: active } = await supabaseAdmin
    .from("staff_loans")
    .select("id")
    .eq("mechanic_id", mechanic_id)
    .eq("status", "active")
    .limit(1);
  if (active && active.length > 0) {
    return NextResponse.json(
      { error: "Is staff ka pehle se active loan hai — pehle use close karein." },
      { status: 409 }
    );
  }

  const { data, error } = await supabaseAdmin
    .from("staff_loans")
    .insert({
      mechanic_id,
      principal_amount: principal,
      emi_amount: emi,
      start_month,
      status: "active",
      note: note?.trim() || null,
      created_by: admin.user.id,
    })
    .select("id, mechanic_id, principal_amount, emi_amount, start_month, status")
    .single();
  if (error) {
    if (error.code === "42P01") {
      return NextResponse.json(
        { error: "Migration pending — 20261231_staff_advance_loans.sql chalao" },
        { status: 500 }
      );
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  await logActivity(
    "Created Staff Loan Plan",
    "Mechanics",
    mechanic_id,
    `Loan #${data.id} · Principal ₹${principal} · EMI ₹${emi} · start ${start_month}`
  );
  return NextResponse.json({ ok: true, loan: data });
}
