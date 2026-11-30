import { NextRequest, NextResponse } from "next/server";
import { getServerSupabase, requireStaffWriter } from "@/lib/api-auth";
import { parseBody } from "@/lib/validation";
import { paymentCreateSchema } from "@/lib/validation/schemas/payment";
import { normalizeMoney, validatePaymentAllocations } from "@/lib/payment-allocation";
import { allocationValidationResponse, rpcErrorResponse } from "@/lib/payment-allocation-api";

/** Step C: staff create payment + multi job/sale allocations atomically. */
export async function POST(req: NextRequest) {
  const session = await requireStaffWriter(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session instanceof NextResponse) return session;

  const parsed = await parseBody(paymentCreateSchema, req);
  if (!parsed.ok) return parsed.response;

  const input = parsed.data;
  // Business credit = amount + discount. DB ka generated net_amount alag hai,
  // isliye use sirf response me business value ke liye calculate karte hain.
  const netAmount = normalizeMoney(input.amount + input.discount);
  const checked = validatePaymentAllocations(input.allocations, netAmount);
  if (!checked.ok) return allocationValidationResponse(checked);

  const supabase = await getServerSupabase();
  const { data: paymentId, error } = await supabase.rpc("record_payment_with_allocations", {
    p_client_id: input.clientId,
    p_amount: input.amount,
    p_discount: input.discount,
    p_payment_date: input.paymentDate,
    p_payment_mode: input.paymentMode,
    p_payment_type: input.paymentType,
    p_remarks: input.remarks ?? null,
    p_allocations: checked.allocations.map(({ sourceType, sourceId, amount }) => ({
      sourceType,
      sourceId,
      amount,
    })),
  });

  if (error) return rpcErrorResponse(error, "Payment save fail");
  if (!paymentId || !Number.isInteger(Number(paymentId))) {
    return NextResponse.json({ error: "Payment save fail: payment ID nahi mila" }, { status: 500 });
  }

  return NextResponse.json(
    {
      paymentId: Number(paymentId),
      netAmount,
      unallocated: checked.unallocated,
    },
    { status: 201 }
  );
}
