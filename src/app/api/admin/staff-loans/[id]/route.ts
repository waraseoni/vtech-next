// Admin loan actions — EMI record/edit/delete, loan edit/reopen/close.
// EMI ek recovery plan record hai; salary formula me alag deduction nahi hota.
// Har edit activity log me old → new jata hai. Closed loan pehle reopen karna padta hai.
import { NextRequest, NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/admin-supabase";
import { requireAdmin } from "@/lib/api-auth";
import { logActivity } from "@/lib/activity";
import { parseBody } from "@/lib/validation";
import { staffLoanActionSchema } from "@/lib/validation/schemas/staffAdvance";
import { loanPlanOutstanding, monthKeyIST, round2 } from "@/lib/staff-ledger";
import { todayIST } from "@/lib/dateUtils";

const supabaseAdmin = getAdminSupabase();

type LoanPaymentRow = {
  id: number;
  loan_id: number;
  month: string;
  amount: number | string;
  method?: string | null;
  kind?: string | null;
  note?: string | null;
};

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (!admin)
    return NextResponse.json({ error: "Sirf Admin change kar sakta hai" }, { status: 403 });

  const { id: idRaw } = await ctx.params;
  const id = Number(idRaw);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "Invalid loan id" }, { status: 400 });
  }

  const parsed = await parseBody(staffLoanActionSchema, req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const { data: loan, error: loanErr } = await supabaseAdmin
    .from("staff_loans")
    .select("id, mechanic_id, principal_amount, emi_amount, start_month, status, note")
    .eq("id", id)
    .maybeSingle();
  if (loanErr) return NextResponse.json({ error: loanErr.message }, { status: 500 });
  if (!loan) return NextResponse.json({ error: "Loan nahi mila" }, { status: 404 });

  const { data: paysData, error: paysErr } = await supabaseAdmin
    .from("staff_loan_payments")
    .select("id, loan_id, month, amount, method, kind, note")
    .eq("loan_id", id);
  if (paysErr) {
    if (paysErr.code === "42703") {
      return NextResponse.json(
        { error: "Migration pending — 20261231_staff_loan_prepayments.sql chalao" },
        { status: 500 }
      );
    }
    return NextResponse.json({ error: paysErr.message }, { status: 500 });
  }
  const pays = (paysData ?? []) as LoanPaymentRow[];

  const nowIso = new Date().toISOString();
  const principal = round2(Number(loan.principal_amount) || 0);

  /** Loan status ko payments ke hisaab se sync karo (0 → closed, >0 → active). */
  const syncLoanStatus = async (remaining: number) => {
    if (remaining <= 0) {
      if (loan.status === "active") {
        await supabaseAdmin
          .from("staff_loans")
          .update({ status: "closed", closed_at: nowIso })
          .eq("id", id)
          .eq("status", "active");
      }
    } else if (loan.status !== "active") {
      await supabaseAdmin
        .from("staff_loans")
        .update({ status: "active", closed_at: null })
        .eq("id", id);
    }
  };

  if (body.action === "close") {
    if (loan.status !== "active") {
      return NextResponse.json({ error: "Loan pehle hi closed/cancelled hai" }, { status: 409 });
    }
    const { error } = await supabaseAdmin
      .from("staff_loans")
      .update({ status: "closed", closed_at: nowIso })
      .eq("id", id)
      .eq("status", "active");
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    await logActivity(
      "Closed Staff Loan Plan",
      "Mechanics",
      loan.mechanic_id,
      `Loan #${id} closed`
    );
    return NextResponse.json({ ok: true, status: "closed" });
  }

  if (body.action === "reopen") {
    if (loan.status === "active") {
      return NextResponse.json({ error: "Loan pehle se active hai" }, { status: 409 });
    }
    const outstanding = loanPlanOutstanding(
      { ...loan, principal_amount: principal } as Parameters<typeof loanPlanOutstanding>[0],
      pays
    );
    if (outstanding <= 0) {
      return NextResponse.json(
        { error: "Poora loan recover ho chuka hai — reopen ki zarurat nahi" },
        { status: 409 }
      );
    }
    const { error } = await supabaseAdmin
      .from("staff_loans")
      .update({ status: "active", closed_at: null })
      .eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    await logActivity(
      "Reopened Staff Loan Plan",
      "Mechanics",
      loan.mechanic_id,
      `Loan #${id} reopened · outstanding ₹${outstanding}`
    );
    return NextResponse.json({ ok: true, status: "active", remaining: outstanding });
  }

  if (body.action === "update") {
    if (loan.status !== "active") {
      return NextResponse.json(
        { error: "Closed loan edit nahi hota — pehle Reopen karein." },
        { status: 409 }
      );
    }
    const oldPrincipal = principal;
    const oldEmi = round2(Number(loan.emi_amount) || 0);
    const oldStart = loan.start_month as string;
    const oldNote = (loan.note as string | null) ?? null;

    const newPrincipal =
      body.principal_amount != null ? round2(body.principal_amount) : oldPrincipal;
    const newEmi = body.emi_amount != null ? round2(body.emi_amount) : oldEmi;
    const newStart = body.start_month ?? oldStart;
    const newNote = body.note !== undefined ? body.note?.trim() || null : oldNote;

    if (newEmi > newPrincipal) {
      return NextResponse.json({ error: "EMI principal se zyada nahi ho sakti" }, { status: 400 });
    }
    const principalChanged = Math.abs(newPrincipal - oldPrincipal) > 0.001;
    if (principalChanged && pays.length > 0) {
      return NextResponse.json(
        {
          error:
            "Principal tab badal sakte hain jab koi EMI record na hui ho. EMI amount, start month ya note edit karein.",
        },
        { status: 400 }
      );
    }
    if (newStart !== oldStart && pays.length > 0) {
      const earliest = pays.map((p) => p.month).sort()[0];
      if (newStart > earliest) {
        return NextResponse.json(
          {
            error: `${earliest} ki EMI pehle se record hai — start month usse aage nahi ho sakta.`,
          },
          { status: 400 }
        );
      }
    }

    const { error } = await supabaseAdmin
      .from("staff_loans")
      .update({
        principal_amount: newPrincipal,
        emi_amount: newEmi,
        start_month: newStart,
        note: newNote,
      })
      .eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    await logActivity(
      "Edited Staff Loan Plan",
      "Mechanics",
      loan.mechanic_id,
      `Loan #${id} edit · Principal ₹${oldPrincipal} → ₹${newPrincipal} · EMI ₹${oldEmi} → ₹${newEmi} · Start ${oldStart} → ${newStart}${
        oldNote !== newNote ? ` · Note "${oldNote ?? ""}" → "${newNote ?? ""}"` : ""
      }`
    );
    return NextResponse.json({
      ok: true,
      loan: {
        id,
        principal_amount: newPrincipal,
        emi_amount: newEmi,
        start_month: newStart,
        note: newNote,
      },
    });
  }

  // ── prepay (lump-sum wapsi) ─────────────────────────────────────────────
  // Loan payment + (cash par) ledger credit dono ek request me; fail ho to rollback.
  if (body.action === "prepay") {
    if (loan.status !== "active") {
      return NextResponse.json(
        { error: "Loan active nahi hai — pehle Reopen karein." },
        { status: 409 }
      );
    }
    const remaining = loanPlanOutstanding(loan, pays);
    if (remaining <= 0) {
      return NextResponse.json(
        { error: "Loan ka plan outstanding 0 hai — loan close karein" },
        { status: 409 }
      );
    }
    const amt = round2(body.amount);
    if (amt > remaining + 0.001) {
      return NextResponse.json(
        { error: `Amount plan outstanding (₹${remaining}) se zyada hai` },
        { status: 400 }
      );
    }
    const payMonth = body.month || monthKeyIST();
    if (pays.some((p) => (p.kind || "emi") === "prepayment" && p.month === payMonth)) {
      return NextResponse.json(
        { error: `${payMonth} me prepayment pehle hi record hai` },
        { status: 409 }
      );
    }

    const { data: prepayRow, error: prepayErr } = await supabaseAdmin
      .from("staff_loan_payments")
      .insert({
        loan_id: id,
        mechanic_id: loan.mechanic_id,
        month: payMonth,
        amount: amt,
        method: body.method,
        kind: "prepayment",
        note: body.note?.trim() || null,
        recorded_by: admin.user.id,
      })
      .select("id")
      .single();
    if (prepayErr || !prepayRow) {
      if (prepayErr?.code === "23505") {
        return NextResponse.json(
          { error: `${payMonth} me prepayment pehle hi record hai` },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: prepayErr?.message || "Prepayment record fail" },
        { status: 500 }
      );
    }
    const prepayId = prepayRow.id as number;

    // Cash wapsi = shop ko paisa mila → ledger me negative advance_payments credit,
    // taaki salary/advance outstanding apne aap kam ho (salary formula same rehta hai).
    let ledgerCreditId: number | null = null;
    if (body.method === "cash") {
      const { data: creditRow, error: creditErr } = await supabaseAdmin
        .from("advance_payments")
        .insert({
          mechanic_id: loan.mechanic_id,
          amount: -amt,
          date_paid: todayIST(),
          reason: `Loan prepayment (cash) #${id}`,
        })
        .select("id")
        .single();
      if (creditErr || !creditRow) {
        await supabaseAdmin.from("staff_loan_payments").delete().eq("id", prepayId);
        return NextResponse.json(
          {
            error: `${creditErr?.message || "Ledger credit fail"} — prepayment rollback kar diya, koi entry nahi bani.`,
          },
          { status: 500 }
        );
      }
      ledgerCreditId = creditRow.id as number;
    }

    const oldEmi = round2(Number(loan.emi_amount) || 0);
    const newRemaining = round2(Math.max(0, remaining - amt));
    let newEmi = oldEmi;
    if (newRemaining <= 0) {
      await supabaseAdmin
        .from("staff_loans")
        .update({ status: "closed", closed_at: nowIso })
        .eq("id", id)
        .eq("status", "active");
    } else if (body.mode === "reduce_emi" && oldEmi > 0) {
      const monthsLeft = Math.max(1, Math.ceil(remaining / oldEmi));
      newEmi = round2(Math.min(oldEmi, Math.max(1, Math.ceil(newRemaining / monthsLeft))));
      if (Math.abs(newEmi - oldEmi) > 0.001) {
        const { error: upErr } = await supabaseAdmin
          .from("staff_loans")
          .update({ emi_amount: newEmi })
          .eq("id", id);
        if (upErr) {
          await supabaseAdmin.from("staff_loan_payments").delete().eq("id", prepayId);
          if (ledgerCreditId != null) {
            await supabaseAdmin.from("advance_payments").delete().eq("id", ledgerCreditId);
          }
          return NextResponse.json(
            { error: `${upErr.message} — prepayment rollback kar diya, koi entry nahi bani.` },
            { status: 500 }
          );
        }
      }
    }

    await logActivity(
      "Recorded Staff Loan Prepayment",
      "Mechanics",
      loan.mechanic_id,
      `Loan #${id} · Prepayment ₹${amt} (${body.method}, ${payMonth}) · remaining ₹${newRemaining} · EMI ₹${oldEmi} → ₹${newEmi}${
        ledgerCreditId != null ? ` · ledger credit #${ledgerCreditId}` : ""
      }`
    );
    return NextResponse.json({
      ok: true,
      payment_id: prepayId,
      ledger_credit_id: ledgerCreditId,
      remaining: newRemaining,
      new_emi: newEmi,
      loan_closed: newRemaining <= 0,
    });
  }

  if (body.action === "edit_emi") {
    const pay = pays.find((p) => p.id === body.payment_id);
    if (!pay) return NextResponse.json({ error: "EMI payment nahi mila" }, { status: 404 });

    const newMonth = body.month ?? pay.month;
    const newAmount = body.amount != null ? round2(body.amount) : round2(Number(pay.amount));
    const newMethod = body.method ?? pay.method ?? "salary";
    const newNote = body.note !== undefined ? body.note?.trim() || null : (pay.note ?? null);
    const payKind = pay.kind || "emi";

    if (
      newMonth !== pay.month &&
      pays.some((p) => p.id !== pay.id && (p.kind || "emi") === payKind && p.month === newMonth)
    ) {
      return NextResponse.json(
        {
          error: `${newMonth} ki ${payKind === "prepayment" ? "prepayment" : "EMI"} pehle hi record hai`,
        },
        { status: 409 }
      );
    }
    const otherTotal = round2(
      pays.filter((p) => p.id !== pay.id).reduce((s, p) => s + (Number(p.amount) || 0), 0)
    );
    const maxForThis = round2(principal - otherTotal);
    if (newAmount > maxForThis + 0.001) {
      return NextResponse.json(
        { error: `Amount plan outstanding (₹${maxForThis}) se zyada hai` },
        { status: 400 }
      );
    }
    const { error } = await supabaseAdmin
      .from("staff_loan_payments")
      .update({ month: newMonth, amount: newAmount, method: newMethod, note: newNote })
      .eq("id", pay.id)
      .eq("loan_id", id);
    if (error) {
      if (error.code === "23505") {
        return NextResponse.json(
          { error: `${newMonth} ki EMI pehle hi record hai` },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    const newRemaining = round2(Math.max(0, maxForThis - newAmount));
    await syncLoanStatus(newRemaining);
    await logActivity(
      "Edited Staff Loan EMI",
      "Mechanics",
      loan.mechanic_id,
      `Loan #${id} · EMI #${pay.id} edit · ${pay.month} ₹${Number(pay.amount)} (${pay.method ?? "salary"}) → ${newMonth} ₹${newAmount} (${newMethod}) · remaining ₹${newRemaining}`
    );
    return NextResponse.json({
      ok: true,
      remaining: newRemaining,
      loan_closed: newRemaining <= 0,
    });
  }

  if (body.action === "delete_emi") {
    const pay = pays.find((p) => p.id === body.payment_id);
    if (!pay) return NextResponse.json({ error: "EMI payment nahi mila" }, { status: 404 });
    const { error } = await supabaseAdmin
      .from("staff_loan_payments")
      .delete()
      .eq("id", pay.id)
      .eq("loan_id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const newRemaining = round2(
      Math.max(
        0,
        principal -
          pays.filter((p) => p.id !== pay.id).reduce((s, p) => s + (Number(p.amount) || 0), 0)
      )
    );
    await syncLoanStatus(newRemaining);
    await logActivity(
      "Deleted Staff Loan EMI",
      "Mechanics",
      loan.mechanic_id,
      `Loan #${id} · EMI #${pay.id} deleted · ${pay.month} ₹${Number(pay.amount)} · remaining ₹${newRemaining}`
    );
    return NextResponse.json({
      ok: true,
      remaining: newRemaining,
      loan_closed: newRemaining <= 0,
    });
  }

  // ── record_emi ──────────────────────────────────────────────────────────
  if (loan.status !== "active") {
    return NextResponse.json({ error: "Loan active nahi hai" }, { status: 409 });
  }
  const remaining = loanPlanOutstanding(loan, pays);
  if (remaining <= 0) {
    return NextResponse.json(
      { error: "Loan ka plan outstanding 0 hai — loan close karein" },
      { status: 409 }
    );
  }
  if (pays.some((p) => (p.kind || "emi") === "emi" && p.month === body.month)) {
    return NextResponse.json(
      { error: `${body.month} ki EMI pehle hi record ho chuki hai` },
      { status: 409 }
    );
  }

  const emi = Number(loan.emi_amount) || 0;
  const requested = body.amount != null ? round2(body.amount) : round2(Math.min(emi, remaining));
  if (requested <= 0)
    return NextResponse.json({ error: "Amount 0 se zyada hona chahiye" }, { status: 400 });
  if (requested > remaining + 0.001) {
    return NextResponse.json(
      { error: `Amount plan outstanding (₹${remaining}) se zyada hai` },
      { status: 400 }
    );
  }

  const { data: payRow, error: insErr } = await supabaseAdmin
    .from("staff_loan_payments")
    .insert({
      loan_id: id,
      mechanic_id: loan.mechanic_id,
      month: body.month,
      amount: requested,
      method: body.method,
      note: body.note?.trim() || null,
      recorded_by: admin.user.id,
    })
    .select("id, loan_id, month, amount, method, created_at")
    .single();
  if (insErr) {
    if (insErr.code === "23505") {
      return NextResponse.json(
        { error: `${body.month} ki EMI pehle hi record ho chuki hai` },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: insErr.message }, { status: 500 });
  }

  const newRemaining = round2(remaining - requested);
  if (newRemaining <= 0) {
    await supabaseAdmin
      .from("staff_loans")
      .update({ status: "closed", closed_at: nowIso })
      .eq("id", id)
      .eq("status", "active");
  }

  await logActivity(
    "Recorded Staff Loan EMI",
    "Mechanics",
    loan.mechanic_id,
    `Loan #${id} · ${body.month} · ₹${requested} (${body.method}) · remaining ₹${newRemaining}`
  );

  return NextResponse.json({
    ok: true,
    payment: payRow,
    remaining: newRemaining,
    loan_closed: newRemaining <= 0,
  });
}
