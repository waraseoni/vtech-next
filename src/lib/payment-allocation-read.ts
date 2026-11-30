import {
  buildBillAllocationOptions,
  normalizeMoney,
  type AllocationBill,
  type BillAllocationOption,
  type PaymentAllocationDraft,
} from "@/lib/payment-allocation";

/** DB read ke liye neutral shapes — server helper inhe Supabase rows se banata hai. */
export type AllocationJobSource = {
  id: number;
  job_id?: string | null;
  code?: string | null;
  item?: string | null;
  amount?: number | null;
  status?: number | null;
};

export type AllocationSaleSource = {
  id: number;
  sale_code?: string | null;
  total_amount?: number | null;
};

export type AllocationPaymentSource = {
  id: number;
  amount: number | null;
  discount: number | null;
  job_id?: string | null;
  bill_no?: string | null;
  loan_id?: number | null;
  allocations?: ReadonlyArray<{
    source_type: string;
    source_id: number;
    source_code?: string | null;
    amount: number | null;
  }>;
};

export type PaymentAllocationRead = {
  paymentId: number;
  allocations: PaymentAllocationDraft[];
  unallocated: number;
  legacy: { jobId: string | null; billNo: string | null };
};

export type ClientAllocationData = {
  bills: BillAllocationOption[];
  payments: Record<number, PaymentAllocationRead>;
};

function credit(row: AllocationPaymentSource): number {
  return normalizeMoney(Number(row.amount ?? 0) + Number(row.discount ?? 0));
}

/**
 * Allocation rows se bill/payment breakdown banata hai. Kisi bill ke liye
 * allocation row na ho to legacy `job_id`/`bill_no` se fallback karta hai —
 * purana data achaak se "Unpaid" na dikhne pane ke liye.
 */
export function buildClientAllocationData(
  jobs: ReadonlyArray<AllocationJobSource>,
  sales: ReadonlyArray<AllocationSaleSource>,
  payments: ReadonlyArray<AllocationPaymentSource>
): ClientAllocationData {
  const allAllocations = payments.flatMap((p) =>
    (p.allocations ?? [])
      .filter(
        (a) =>
          (a.source_type === "job" || a.source_type === "sale") &&
          Number(a.amount) > 0 &&
          Number(a.source_id) > 0
      )
      .map<PaymentAllocationDraft>((a) => ({
        sourceType: a.source_type as "job" | "sale",
        sourceId: Number(a.source_id),
        amount: normalizeMoney(Number(a.amount)),
        sourceCode: a.source_code ?? null,
      }))
  );

  const bills: AllocationBill[] = [
    ...jobs
      .filter((j) => j.job_id)
      .map<AllocationBill>((j) => ({
        sourceType: "job",
        sourceId: Number(j.id),
        sourceCode: String(j.job_id),
        label: `Job #${j.job_id}${j.item ? ` · ${j.item}` : ""}`,
        billed: Number(j.amount ?? 0),
      })),
    ...sales
      .filter((s) => s.sale_code)
      .map<AllocationBill>((s) => ({
        sourceType: "sale",
        sourceId: Number(s.id),
        sourceCode: String(s.sale_code),
        label: `Sale ${s.sale_code}`,
        billed: Number(s.total_amount ?? 0),
      })),
  ];

  const dedicatedBills = new Set(allAllocations.map((a) => `${a.sourceType}:${a.sourceId}`));
  const legacyTotals = new Map<string, number>();

  // Legacy fallback: sirf un bills ke liye jinhe abhi tak allocation nahi mila.
  // Ek bill se multiple purane payments ho sakte hain — unhe sum karna zaroori hai.
  for (const p of payments) {
    if (p.loan_id != null) continue;
    const key = p.job_id
      ? `job:${jobs.find((j) => String(j.job_id) === p.job_id)?.id}`
      : p.bill_no
        ? `sale:${sales.find((s) => String(s.sale_code) === p.bill_no)?.id}`
        : null;
    if (!key || key.endsWith("undefined") || dedicatedBills.has(key)) continue;
    legacyTotals.set(key, normalizeMoney((legacyTotals.get(key) ?? 0) + credit(p)));
  }

  for (const [key, amount] of legacyTotals) {
    const [sourceType, sourceId] = key.split(":");
    const bill = bills.find((b) => b.sourceType === sourceType && String(b.sourceId) === sourceId);
    if (bill) {
      allAllocations.push({
        sourceType: bill.sourceType,
        sourceId: bill.sourceId,
        amount,
        sourceCode: bill.sourceCode,
      });
    }
  }

  const billOptions = buildBillAllocationOptions(bills, allAllocations).map((bill) => ({
    ...bill,
    legacy: legacyTotals.has(`${bill.sourceType}:${bill.sourceId}`),
  }));

  const byPayment: Record<number, PaymentAllocationRead> = {};
  for (const p of payments) {
    const rows = (p.allocations ?? [])
      .filter((a) => a.source_type === "job" || a.source_type === "sale")
      .map<PaymentAllocationDraft>((a) => ({
        sourceType: a.source_type as "job" | "sale",
        sourceId: Number(a.source_id),
        amount: normalizeMoney(Number(a.amount ?? 0)),
        sourceCode: a.source_code ?? null,
      }));
    const allocated = rows.reduce((sum, a) => sum + normalizeMoney(a.amount), 0);
    const hasLegacyRef = !!p.job_id || !!p.bill_no;
    byPayment[Number(p.id)] = {
      paymentId: Number(p.id),
      allocations: rows,
      unallocated:
        p.loan_id != null || rows.length > 0 || hasLegacyRef
          ? Math.max(0, normalizeMoney(credit(p) - allocated))
          : credit(p),
      legacy: { jobId: p.job_id ?? null, billNo: p.bill_no ?? null },
    };
  }

  return { bills: billOptions, payments: byPayment };
}
