import { NextRequest, NextResponse } from "next/server";
import { getServerSupabase, requireAdmin } from "@/lib/api-auth";
import { parseBody } from "@/lib/validation";
import { paymentAllocationReconcileSchema } from "@/lib/validation/schemas/payment";
import { normalizeMoney, validatePaymentAllocations } from "@/lib/payment-allocation";
import { allocationValidationResponse, rpcErrorResponse } from "@/lib/payment-allocation-api";

type Ctx = { params: Promise<{ id: string }> };

function parsePaymentId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Step C: admin/developer hi existing allocations reconcile kar sakta hai. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const admin = await requireAdmin();
  if (!admin) {
    return NextResponse.json(
      { error: "Sirf Admin ya Developer allocation reconcile kar sakta hai" },
      { status: 403 }
    );
  }

  const { id } = await ctx.params;
  const paymentId = parsePaymentId(id);
  if (paymentId == null) {
    return NextResponse.json({ error: "Valid payment ID chahiye" }, { status: 400 });
  }

  const parsed = await parseBody(paymentAllocationReconcileSchema, req);
  if (!parsed.ok) return parsed.response;

  const supabase = await getServerSupabase();
  const { data: payment, error: loadError } = await supabase
    .from("client_payments")
    .select("amount, discount, loan_id")
    .eq("id", paymentId)
    .maybeSingle();

  if (loadError) return rpcErrorResponse(loadError, "Payment load fail");
  if (!payment) {
    return NextResponse.json({ error: "Payment nahi mila" }, { status: 404 });
  }

  const input = parsed.data;
  if (payment.loan_id != null && input.allocations.length > 0) {
    return NextResponse.json(
      { error: "EMI payment ko allocations me nahi lana — collect-emi alag flow hai" },
      { status: 400 }
    );
  }

  const netAmount = normalizeMoney(Number(payment.amount) + Number(payment.discount ?? 0));
  const checked = validatePaymentAllocations(input.allocations, netAmount);
  if (!checked.ok) return allocationValidationResponse(checked);

  const { error } = await supabase.rpc("update_payment_allocations", {
    p_payment_id: paymentId,
    p_allocations: checked.allocations.map(({ sourceType, sourceId, amount }) => ({
      sourceType,
      sourceId,
      amount,
    })),
    p_reason: input.reason,
  });

  if (error) return rpcErrorResponse(error, "Allocation reconcile fail");

  return NextResponse.json({
    paymentId,
    netAmount,
    unallocated: checked.unallocated,
    allocations: checked.allocations,
  });
}
