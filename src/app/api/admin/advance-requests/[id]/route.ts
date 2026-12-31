// Admin advance request decision (approve & pay / reject).
// Approve hone par hi advance_payments row banti hai + request se link hoti hai.
// Optional: usi waqt loan/EMI plan bhi ban sakta hai.
import { NextRequest, NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/admin-supabase";
import { requireAdmin } from "@/lib/api-auth";
import { logActivity } from "@/lib/activity";
import { parseBody } from "@/lib/validation";
import { advanceRequestDecisionSchema } from "@/lib/validation/schemas/staffAdvance";
import { monthKeyIST, round2, suggestEmi } from "@/lib/staff-ledger";
import { todayIST } from "@/lib/dateUtils";

const supabaseAdmin = getAdminSupabase();

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (!admin)
    return NextResponse.json({ error: "Sirf Admin decide kar sakta hai" }, { status: 403 });

  const { id: idRaw } = await ctx.params;
  const id = Number(idRaw);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "Invalid request id" }, { status: 400 });
  }

  const parsed = await parseBody(advanceRequestDecisionSchema, req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const { data: request, error: reqErr } = await supabaseAdmin
    .from("staff_advance_requests")
    .select("id, user_id, mechanic_id, amount, reason, status")
    .eq("id", id)
    .maybeSingle();
  if (reqErr) {
    if (reqErr.code === "42P01") {
      return NextResponse.json(
        { error: "Migration pending — 20261231_staff_advance_loans.sql chalao" },
        { status: 500 }
      );
    }
    return NextResponse.json({ error: reqErr.message }, { status: 500 });
  }
  if (!request) return NextResponse.json({ error: "Request nahi mili" }, { status: 404 });
  if (request.status !== "pending") {
    return NextResponse.json(
      { error: "Ye request pehle hi resolve ho chuki hai" },
      { status: 409 }
    );
  }

  const nowIso = new Date().toISOString();

  if (body.action === "reject") {
    const { data: updated, error } = await supabaseAdmin
      .from("staff_advance_requests")
      .update({
        status: "rejected",
        review_note: body.review_note?.trim() || null,
        reviewed_by: admin.user.id,
        reviewed_at: nowIso,
      })
      .eq("id", id)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!updated)
      return NextResponse.json({ error: "Request pehle hi resolve ho chuki hai" }, { status: 409 });
    await logActivity(
      "Rejected Staff Advance Request",
      "Mechanics",
      request.mechanic_id,
      `₹${request.amount} · ${body.review_note?.trim() || ""}`
    );
    return NextResponse.json({ ok: true, status: "rejected" });
  }

  // ── Approve & Pay ────────────────────────────────────────────────────────
  const amount = round2(Number(request.amount) || 0);
  const paymentDate = body.payment_date || todayIST();
  const reason = `Advance: ${request.reason}${body.review_note?.trim() ? ` · ${body.review_note.trim()}` : ""}`;

  const { data: payment, error: payErr } = await supabaseAdmin
    .from("advance_payments")
    .insert({
      mechanic_id: request.mechanic_id,
      amount,
      date_paid: paymentDate,
      reason: reason.slice(0, 500),
    })
    .select("id")
    .single();
  if (payErr) return NextResponse.json({ error: payErr.message }, { status: 500 });

  const { data: updated, error: updErr } = await supabaseAdmin
    .from("staff_advance_requests")
    .update({
      status: "approved",
      review_note: body.review_note?.trim() || null,
      reviewed_by: admin.user.id,
      reviewed_at: nowIso,
      advance_payment_id: payment.id,
    })
    .eq("id", id)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (updErr || !updated) {
    // Double-approve race: inserted payment ko wapas hatao (orphan na bane).
    await supabaseAdmin.from("advance_payments").delete().eq("id", payment.id);
    if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 });
    return NextResponse.json({ error: "Request pehle hi resolve ho chuki hai" }, { status: 409 });
  }

  await logActivity(
    "Approved Staff Advance Request",
    "Mechanics",
    request.mechanic_id,
    `₹${amount} · ${request.reason.slice(0, 120)}${body.review_note?.trim() ? ` · ${body.review_note.trim()}` : ""}`
  );

  let loan: {
    id: number;
    principal_amount: number;
    emi_amount: number;
    start_month: string;
  } | null = null;
  if (body.create_loan) {
    const startMonth = body.loan_start_month || monthKeyIST();
    const { data: mech } = await supabaseAdmin
      .from("mechanic_list")
      .select("daily_salary")
      .eq("id", request.mechanic_id)
      .maybeSingle();
    const monthlySalary = (Number(mech?.daily_salary) || 0) * 30;
    const suggested = suggestEmi(amount, monthlySalary, body.loan_months ?? 4);
    const emi = round2(body.loan_emi ?? suggested.emi);
    if (emi <= 0 || emi > amount) {
      return NextResponse.json(
        { error: "EMI amount valid nahi hai (0 se zyada aur principal se kam/barabar ho)" },
        { status: 400 }
      );
    }
    const { data: loanRow, error: loanErr } = await supabaseAdmin
      .from("staff_loans")
      .insert({
        mechanic_id: request.mechanic_id,
        request_id: id,
        principal_amount: amount,
        emi_amount: emi,
        start_month: startMonth,
        status: "active",
        note: body.review_note?.trim() || null,
        created_by: admin.user.id,
      })
      .select("id, principal_amount, emi_amount, start_month")
      .single();
    if (loanErr) {
      return NextResponse.json(
        {
          error: `Advance pay ho gaya (request #${id}), par loan plan save nahi hua: ${loanErr.message}`,
        },
        { status: 500 }
      );
    }
    loan = loanRow;
    await logActivity(
      "Created Staff Loan Plan",
      "Mechanics",
      request.mechanic_id,
      `Loan #${loanRow.id} · Principal ₹${amount} · EMI ₹${emi} · start ${startMonth}`
    );
  }

  return NextResponse.json({
    ok: true,
    status: "approved",
    advance_payment_id: payment.id,
    loan,
  });
}
