// Staff advance request API — staff apni demand submit kare, admin sab dekhe.
// Plan: docs/plans/staff_advance_loan_emi_plan_2026-12-31.md
// Writes service-role se (RLS: staff sirf apni rows SELECT kar sakta hai).
import { NextRequest, NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/admin-supabase";
import { requireStaffWithRole, requireStaffWriter } from "@/lib/api-auth";
import { logActivity } from "@/lib/activity";
import { parseBody } from "@/lib/validation";
import { staffAdvanceRequestCreateSchema } from "@/lib/validation/schemas/staffAdvance";

const supabaseAdmin = getAdminSupabase();

export async function GET() {
  const session = await requireStaffWithRole();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const isAdmin = session.role === "admin" || session.role === "developer";

  let q = supabaseAdmin
    .from("staff_advance_requests")
    .select(
      "id, user_id, mechanic_id, amount, reason, needed_date, status, review_note, reviewed_by, reviewed_at, advance_payment_id, created_at"
    )
    .order("created_at", { ascending: false })
    .limit(200);

  if (!isAdmin) {
    const { data: prof } = await supabaseAdmin
      .from("profiles")
      .select("mechanic_id")
      .eq("id", session.user.id)
      .maybeSingle();
    const mechanicId = prof?.mechanic_id;
    if (!mechanicId) return NextResponse.json({ requests: [] });
    q = q.eq("mechanic_id", mechanicId);
  }

  const { data, error } = await q;
  if (error) {
    if (error.code === "42P01") return NextResponse.json({ requests: [], missing: true });
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Approved requests ke liye payment date attach karo — UI se seedha Entries
  // tab me us date par jump kar sake (date filter ke bahar bhi).
  const rows = data ?? [];
  const payIds = rows
    .map((r) => r.advance_payment_id)
    .filter((id): id is number => typeof id === "number");
  const paidDateById = new Map<number, string>();
  if (payIds.length > 0) {
    const { data: pays } = await supabaseAdmin
      .from("advance_payments")
      .select("id, date_paid")
      .in("id", payIds);
    (pays ?? []).forEach((p) => paidDateById.set(p.id, p.date_paid));
  }

  return NextResponse.json({
    requests: rows.map((r) => ({
      ...r,
      paid_date: r.advance_payment_id ? (paidDateById.get(r.advance_payment_id) ?? null) : null,
    })),
  });
}

export async function POST(req: NextRequest) {
  const writer = await requireStaffWriter(req);
  if (!writer) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (writer instanceof NextResponse) return writer;

  const parsed = await parseBody(staffAdvanceRequestCreateSchema, req);
  if (!parsed.ok) return parsed.response;
  const { amount, reason, needed_date } = parsed.data;

  const { data: prof } = await supabaseAdmin
    .from("profiles")
    .select("role, mechanic_id")
    .eq("id", writer.user.id)
    .maybeSingle();
  const mechanicId = prof?.mechanic_id;
  if (!mechanicId) {
    return NextResponse.json(
      {
        error:
          "Aapka account kisi staff se linked nahi hai — admin se profiles.mechanic_id set karwayein.",
      },
      { status: 400 }
    );
  }

  const { data, error } = await supabaseAdmin
    .from("staff_advance_requests")
    .insert({
      user_id: writer.user.id,
      mechanic_id: mechanicId,
      amount,
      reason,
      needed_date: needed_date || null,
      status: "pending",
    })
    .select("id, mechanic_id, amount, reason, needed_date, status, created_at")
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
    "Requested Staff Advance",
    "Mechanics",
    mechanicId,
    `₹${amount} · ${reason.slice(0, 120)}${needed_date ? ` · needed ${needed_date}` : ""}`
  );

  return NextResponse.json({ ok: true, request: data });
}
