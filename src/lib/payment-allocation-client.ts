import type { PaymentAllocationPayload } from "@/lib/validation/schemas/payment";
import type { BillAllocationOption } from "@/lib/payment-allocation";

/**
 * Browser → Step C API helper.
 *
 * `supabase.rpc()` browser Proxy se blocked hota hai (write RPC default-deny),
 * isliye allocation writes same-origin API routes se karte hain. Global fetch
 * write guard inhe geo headers automatically deta hai.
 */
export type PaymentCreateRequest = {
  clientId: number;
  amount: number;
  discount?: number;
  paymentDate: string;
  paymentMode: string;
  paymentType?: string;
  remarks?: string | null;
  allocations?: PaymentAllocationPayload[];
};

export type PaymentCreateResponse = {
  paymentId: number;
  netAmount: number;
  unallocated: number;
};

export type PaymentReconcileRequest = {
  reason: string;
  allocations: PaymentAllocationPayload[];
};

export type PaymentReconcileResponse = {
  paymentId: number;
  netAmount: number;
  unallocated: number;
  allocations: PaymentAllocationPayload[];
};

export async function fetchAllocationBills(clientId: number): Promise<BillAllocationOption[]> {
  const res = await fetch(`/api/payments/allocation-bills?clientId=${clientId}`);
  if (!res.ok) throw new Error(await readError(res, "Bills load nahi ho paye"));
  const body = (await res.json()) as { bills?: BillAllocationOption[] };
  return body.bills ?? [];
}

async function readError(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as {
    error?: string;
    issues?: Record<string, string[]>;
  } | null;
  const issueText = body?.issues ? Object.values(body.issues).flat().filter(Boolean).join(" ") : "";
  return body?.error || issueText || fallback;
}

export async function recordPaymentWithAllocations(
  payload: PaymentCreateRequest
): Promise<PaymentCreateResponse> {
  const res = await fetch("/api/payments", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await readError(res, "Payment save nahi ho payi"));
  return (await res.json()) as PaymentCreateResponse;
}

export async function reconcilePaymentAllocations(
  paymentId: number,
  payload: PaymentReconcileRequest
): Promise<PaymentReconcileResponse> {
  const res = await fetch(`/api/admin/payments/${paymentId}/allocations`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await readError(res, "Allocation reconcile nahi ho paya"));
  return (await res.json()) as PaymentReconcileResponse;
}
