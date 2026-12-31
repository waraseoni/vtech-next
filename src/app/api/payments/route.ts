import { NextRequest, NextResponse } from "next/server";
import { getServerSupabase, requireStaffWriter } from "@/lib/api-auth";
import { parseBody } from "@/lib/validation";
import { paymentCreateSchema } from "@/lib/validation/schemas/payment";
import { normalizeMoney, validatePaymentAllocations } from "@/lib/payment-allocation";
import { allocationValidationResponse, rpcErrorResponse } from "@/lib/payment-allocation-api";
import { fetchClientAllocationData } from "@/lib/server-payment-allocations";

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
  let checked = validatePaymentAllocations(input.allocations, netAmount);
  if (!checked.ok) return allocationValidationResponse(checked);

  // Bill-level guard (RPC sirf payment credit check karta hai, bill remaining nahi):
  // settled / unavailable bill ya remaining se zyada allocation API se bhi block.
  if (checked.allocations.length > 0) {
    let bills: Awaited<ReturnType<typeof fetchClientAllocationData>>["bills"];
    try {
      ({ bills } = await fetchClientAllocationData(input.clientId));
    } catch (err) {
      return NextResponse.json(
        { error: `Bills load fail: ${err instanceof Error ? err.message : "unknown"}` },
        { status: 500 }
      );
    }
    const billChecked = validatePaymentAllocations(input.allocations, netAmount, bills);
    if (!billChecked.ok) return allocationValidationResponse(billChecked);
    checked = billChecked;
  }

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

/** DELETE /api/payments?id=X — sirf admin/developer payment delete kar sakta hai. */
export async function DELETE(req: NextRequest) {
  const session = await requireStaffWriter(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session instanceof NextResponse) return session;

  if (session.role !== "admin" && session.role !== "developer") {
    return NextResponse.json(
      { error: "Sirf admin payment delete kar sakta hai" },
      { status: 403 }
    );
  }

  const rawId = req.nextUrl.searchParams.get("id");
  const id = Number(rawId);
  if (!rawId || !Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "Valid payment id chahiye" }, { status: 400 });
  }

  const supabase = await getServerSupabase();
  const { data, error } = await supabase
    .from("client_payments")
    .delete()
    .eq("id", id)
    .select("id")
    .maybeSingle();

  if (error) return rpcErrorResponse(error, "Payment delete fail");
  if (!data) return NextResponse.json({ error: "Payment nahi mila" }, { status: 404 });

  return NextResponse.json({ ok: true, id });
}
