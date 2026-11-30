import { NextResponse } from "next/server";

import { getServerSupabase, requireClient } from "@/lib/api-auth";
import { logger } from "@/lib/logger";
import { normalizeMoney } from "@/lib/payment-allocation";

type PaymentAllocationRow = {
  source_type: string;
  source_id: number;
  source_code?: string | null;
  amount: number | null;
};

type ClientPaymentRow = {
  id: number;
  amount: number | null;
  discount: number | null;
  payment_date?: string | null;
  payment_mode?: string | null;
  remarks?: string | null;
  job_id?: string | null;
  loan_id?: number | null;
  bill_no?: string | null;
  payment_allocations?: PaymentAllocationRow[] | null;
};

// Client ke apne payments (sirf uske client_id ke) — read-only, cookie+RLS.
export async function GET() {
  const client = await requireClient();
  if (!client) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const supabase = await getServerSupabase();
  const { data, error } = await supabase
    .from("client_payments")
    .select(
      "id, amount, discount, payment_date, payment_mode, remarks, job_id, loan_id, bill_no, payment_allocations(source_type, source_id, source_code, amount)"
    )
    .eq("client_id", client.profile.client_id)
    .order("payment_date", { ascending: false })
    .limit(200);

  if (error) {
    logger.error("client/payments lookup failed:", error.message);
    return NextResponse.json(
      { error: "Payments fetch nahi ho paye. Dobara try karein." },
      { status: 500 }
    );
  }

  const payments = ((data ?? []) as unknown as ClientPaymentRow[]).map((p) => {
    const allocations = (p.payment_allocations ?? [])
      .filter(
        (a) =>
          (a.source_type === "job" || a.source_type === "sale") &&
          Number(a.source_id) > 0 &&
          Number(a.amount) > 0
      )
      .map((a) => ({
        sourceType: a.source_type as "job" | "sale",
        sourceId: Number(a.source_id),
        sourceCode: a.source_code ?? undefined,
        amount: normalizeMoney(Number(a.amount ?? 0)),
      }));

    const credit = normalizeMoney(Number(p.amount ?? 0) + Number(p.discount ?? 0));
    const allocated = allocations.reduce((sum, a) => sum + normalizeMoney(a.amount), 0);
    const hasLegacyRef = !!p.job_id || !!p.bill_no;
    const unallocated =
      p.loan_id != null || allocations.length > 0 || hasLegacyRef
        ? Math.max(0, normalizeMoney(credit - allocated))
        : credit;

    return {
      id: p.id,
      amount: p.amount,
      discount: p.discount,
      payment_date: p.payment_date ?? null,
      payment_mode: p.payment_mode ?? null,
      remarks: p.remarks ?? null,
      job_id: p.job_id ?? null,
      loan_id: p.loan_id ?? null,
      billNo: p.bill_no ?? null,
      allocations,
      unallocated,
    };
  });

  return NextResponse.json({ payments });
}
