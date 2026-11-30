import type { PaymentAllocationDraft } from "@/lib/payment-allocation";

const money = (n: number) =>
  `₹${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Payment row ke neeche read-only breakdown chips. */
export default function AllocationChips({
  allocations,
  unallocated,
}: {
  allocations: ReadonlyArray<
    Pick<PaymentAllocationDraft, "sourceType" | "sourceId" | "amount" | "sourceCode" | "label">
  >;
  unallocated?: number;
}) {
  if (allocations.length === 0 && !unallocated) {
    return <span className="text-[10px] font-semibold text-muted">On account</span>;
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {allocations.map((a, i) => {
        const code = a.sourceCode || String(a.sourceId);
        const label = a.label || (a.sourceType === "job" ? `Job #${code}` : `Sale ${code}`);
        return (
          <span
            key={`${a.sourceType}:${a.sourceId}:${i}`}
            className="rounded-md border border-blue-300 bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-200"
          >
            {label} · {money(a.amount)}
          </span>
        );
      })}
      {unallocated != null && unallocated > 0.004 && (
        <span className="rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          On account · {money(unallocated)}
        </span>
      )}
    </div>
  );
}
