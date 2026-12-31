// Admin monthly salary payout — ek hi request me advance_payments payout entry
// aur staff_loan_payments EMI record. Server hi payable/EMI dobara compute karta
// hai (client ke numbers par bharosa nahi). Partial failure par payout row
// rollback (delete) hoti hai, aur ek month me duplicate payout block hota hai.
import { NextRequest, NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/admin-supabase";
import { requireAdmin } from "@/lib/api-auth";
import { logActivity } from "@/lib/activity";
import { parseBody } from "@/lib/validation";
import { staffMonthlyPayoutSchema } from "@/lib/validation/schemas/staffAdvance";
import { fetchAll } from "@/lib/fetch-all";
import { todayIST } from "@/lib/dateUtils";
import {
  buildLoanViews,
  computeStaffBalance,
  loanPlanOutstanding,
  round2,
  staffEarned,
  type SalaryHistoryRow,
  type StaffAdvanceRow,
  type StaffAttendanceRow,
  type StaffCommissionRow,
  type StaffLoanPaymentRow,
  type StaffLoanRow,
} from "@/lib/staff-ledger";

const supabaseAdmin = getAdminSupabase();

export async function POST(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin)
    return NextResponse.json({ error: "Sirf Admin payout kar sakta hai" }, { status: 403 });

  const parsed = await parseBody(staffMonthlyPayoutSchema, req);
  if (!parsed.ok) return parsed.response;
  const { mechanic_id, month, amount, deduct_emi, note } = parsed.data;
  const reqAmount = round2(amount);

  const [mechRes, att, comm, adv, hist, loansRes, loanPaysRes] = await Promise.all([
    supabaseAdmin
      .from("mechanic_list")
      .select("id, firstname, middlename, lastname, daily_salary")
      .eq("id", mechanic_id)
      .maybeSingle(),
    fetchAll<StaffAttendanceRow>(
      supabaseAdmin
        .from("attendance_list")
        .select("mechanic_id, curr_date, status")
        .eq("mechanic_id", mechanic_id)
        .in("status", [1, 3])
    ),
    fetchAll<StaffCommissionRow & { date_completed?: string | null }>(
      supabaseAdmin
        .from("transaction_list")
        .select("mechanic_id, mechanic_commission_amount, date_completed")
        .eq("mechanic_id", mechanic_id)
        .eq("status", 5)
    ),
    fetchAll<StaffAdvanceRow>(
      supabaseAdmin
        .from("advance_payments")
        .select("id, mechanic_id, amount, date_paid, reason")
        .eq("mechanic_id", mechanic_id)
    ),
    fetchAll<SalaryHistoryRow>(
      supabaseAdmin
        .from("mechanic_salary_history")
        .select("mechanic_id, salary, effective_date")
        .eq("mechanic_id", mechanic_id)
    ),
    supabaseAdmin
      .from("staff_loans")
      .select(
        "id, mechanic_id, principal_amount, emi_amount, start_month, status, note, created_at, closed_at"
      )
      .eq("mechanic_id", mechanic_id)
      .order("created_at", { ascending: false }),
    supabaseAdmin
      .from("staff_loan_payments")
      .select("id, loan_id, mechanic_id, month, amount, method, note, created_at")
      .eq("mechanic_id", mechanic_id),
  ]);

  if (loansRes.error?.code === "42P01") {
    return NextResponse.json(
      { error: "Migration pending — 20261231_staff_advance_loans.sql chalao" },
      { status: 500 }
    );
  }
  if (loansRes.error || loanPaysRes.error) {
    return NextResponse.json(
      { error: loansRes.error?.message || loanPaysRes.error?.message || "Loan load fail" },
      { status: 500 }
    );
  }

  const mech = mechRes.data;
  if (!mech) return NextResponse.json({ error: "Staff record nahi mila" }, { status: 404 });
  const staffName = [mech.firstname, mech.middlename, mech.lastname].filter(Boolean).join(" ");
  const defaultRate = Number(mech.daily_salary) || 0;

  // ── Server-side payable calc (wahi formula jo summary/UI dikhata hai) ──
  const balance = computeStaffBalance({
    mechanicId: mechanic_id,
    defaultRate,
    history: hist || [],
    attendance: att || [],
    commissions: comm || [],
    advances: adv || [],
  });
  const loans = (loansRes.data ?? []) as StaffLoanRow[];
  const payments = (loanPaysRes.data ?? []) as StaffLoanPaymentRow[];
  const loanViews = buildLoanViews(loans, payments, balance.advanceOutstanding, month);
  const activeLoanView = loanViews.find((l) => !l.closed && l.status === "active") ?? null;
  const activeLoan = activeLoanView
    ? (loans.find((l) => l.id === activeLoanView.id) ?? null)
    : null;
  const emiDueTotal = round2(loanViews.reduce((s, l) => s + l.emiDue, 0));

  const monthAtt = (att || []).filter((a) => (a.curr_date || "").slice(0, 7) === month);
  const monthComm = (comm || []).filter((c) => (c.date_completed || "").slice(0, 7) === month);
  const monthEarned = staffEarned({
    mechanicId: mechanic_id,
    defaultRate,
    history: hist || [],
    attendance: monthAtt,
    commissions: monthComm,
  });
  const monthAdvRows = (adv || []).filter((a) => (a.date_paid || "").slice(0, 7) === month);
  const monthAdvanceTaken = round2(monthAdvRows.reduce((s, a) => s + (Number(a.amount) || 0), 0));
  const base = round2(Math.max(0, monthEarned.total - monthAdvanceTaken));

  // ── Duplicate payout guard: ek month me ek hi monthly salary payout ──
  // Sirf reason prefix se check (date_paid range se nahi) — 1 tarikh ko pichhle
  // mahine ki salary pay karne par bhi duplicate pakda jaye.
  const reasonPrefix = `Salary Payout ${month}`;
  const { data: existingPayouts, error: dupErr } = await supabaseAdmin
    .from("advance_payments")
    .select("id, amount, date_paid, reason")
    .eq("mechanic_id", mechanic_id)
    .ilike("reason", `${reasonPrefix}%`)
    .limit(1);
  if (dupErr) return NextResponse.json({ error: dupErr.message }, { status: 500 });
  if (existingPayouts && existingPayouts.length > 0) {
    return NextResponse.json(
      {
        error: `${month} ka salary payout pehle ho chuka hai (payment #${existingPayouts[0].id}) — duplicate payout block kiya.`,
        payout_id: existingPayouts[0].id,
      },
      { status: 409 }
    );
  }

  if (base <= 0) {
    return NextResponse.json(
      { error: `${month} me koi payable nahi (earning − advance = 0).` },
      { status: 400 }
    );
  }
  if (reqAmount > base + 0.001) {
    return NextResponse.json(
      { error: `Payout amount is mahine ke base (₹${base}) se zyada hai.` },
      { status: 400 }
    );
  }

  // EMI sirf utni record hoti hai jitni payout se actually kati hai.
  const deducted = round2(Math.max(0, base - reqAmount));
  const emiToRecord = deduct_emi ? round2(Math.min(emiDueTotal, deducted)) : 0;
  if (reqAmount <= 0 && emiToRecord <= 0) {
    return NextResponse.json({ error: "Payout aur EMI dono 0 hain" }, { status: 400 });
  }

  // ── 1. Payout entry (advance_payments) ──
  let payoutId: number | null = null;
  if (reqAmount > 0) {
    const reasonSuffix = note?.trim() ? ` · ${note.trim()}` : "";
    const { data: payoutRow, error: payoutErr } = await supabaseAdmin
      .from("advance_payments")
      .insert({
        mechanic_id,
        amount: reqAmount,
        date_paid: todayIST(),
        reason: `${reasonPrefix}${reasonSuffix}`,
      })
      .select("id")
      .single();
    if (payoutErr || !payoutRow) {
      return NextResponse.json(
        { error: payoutErr?.message || "Payout entry fail" },
        { status: 500 }
      );
    }
    payoutId = payoutRow.id as number;
  }

  // ── 2. EMI record (staff_loan_payments) — fail ho to payout rollback ──
  let emiPaymentId: number | null = null;
  let remaining: number | null = null;
  if (emiToRecord > 0) {
    const fail = async (message: string, status = 500) => {
      if (payoutId != null) {
        await supabaseAdmin.from("advance_payments").delete().eq("id", payoutId);
      }
      return NextResponse.json(
        { error: `${message} — payout rollback kar diya, koi entry nahi bani.` },
        { status }
      );
    };

    if (!activeLoan) {
      return fail("Active loan nahi mila par EMI due hai", 409);
    }
    const planOutstanding = loanPlanOutstanding(activeLoan, payments);
    if (emiToRecord > planOutstanding + 0.001) {
      return fail(`EMI plan outstanding (₹${planOutstanding}) se zyada hai`, 400);
    }
    const { data: emiRow, error: emiErr } = await supabaseAdmin
      .from("staff_loan_payments")
      .insert({
        loan_id: activeLoan.id,
        mechanic_id,
        month,
        amount: emiToRecord,
        method: "salary",
        note: "Monthly payout se auto-deduct",
        recorded_by: admin.user.id,
      })
      .select("id")
      .single();
    if (emiErr || !emiRow) {
      if (emiErr?.code === "23505") {
        return fail(`${month} ki EMI pehle hi record ho chuki hai`, 409);
      }
      return fail(emiErr?.message || "EMI record fail");
    }
    emiPaymentId = emiRow.id as number;
    remaining = round2(planOutstanding - emiToRecord);
    if (remaining <= 0) {
      await supabaseAdmin
        .from("staff_loans")
        .update({ status: "closed", closed_at: new Date().toISOString() })
        .eq("id", activeLoan.id)
        .eq("status", "active");
    }
  }

  await logActivity(
    "Monthly Salary Payout",
    "Mechanics",
    mechanic_id,
    `Staff: ${staffName} | ${month} | Paid: ₹${reqAmount}${
      payoutId != null ? ` (Payment #${payoutId})` : ""
    }${emiToRecord > 0 ? ` | EMI deducted: ₹${emiToRecord}` : ""} | Earning ₹${monthEarned.total} · Advance ₹${monthAdvanceTaken}`
  );

  return NextResponse.json({
    ok: true,
    payout_id: payoutId,
    emi_payment_id: emiPaymentId,
    amount: reqAmount,
    emi_recorded: emiToRecord,
    emi_remaining: remaining,
    loan_closed: remaining != null && remaining <= 0,
    month,
  });
}
