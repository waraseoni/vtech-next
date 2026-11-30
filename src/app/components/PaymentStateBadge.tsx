import type { BillPaymentState } from "@/lib/payment-allocation";

const STATE_META: Record<BillPaymentState, { label: string; cls: string }> = {
  unpaid: { label: "Unpaid", cls: "border-slate-500/40 bg-slate-500/10 text-slate-300" },
  partial: { label: "Partial", cls: "border-amber-500/40 bg-amber-500/10 text-amber-300" },
  paid: { label: "Paid", cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" },
  advance: { label: "Advance", cls: "border-sky-500/40 bg-sky-500/10 text-sky-300" },
};

/**
 * Money state — job workflow status se ALAG. Legacy status 3 (manual Paid)
 * par allocation nahi ho to misleading "Paid" badge instead of money state.
 */
export default function PaymentStateBadge({
  state,
  legacyStatus,
}: {
  state: BillPaymentState;
  legacyStatus?: number | null;
}) {
  const isLegacyManual = legacyStatus === 3 && state === "unpaid";
  const meta = isLegacyManual
    ? { label: "Paid (legacy/manual)", cls: "border-amber-500/40 bg-amber-500/10 text-amber-300" }
    : STATE_META[state];

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${meta.cls}`}
    >
      {meta.label}
    </span>
  );
}
