"use client";

import { useMemo, useState } from "react";
import type { BillAllocationOption, PaymentAllocationDraft } from "@/lib/payment-allocation";
import { validatePaymentAllocations } from "@/lib/payment-allocation";
import PaymentStateBadge from "./PaymentStateBadge";

const money = (n: number) =>
  `₹${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function PaymentAllocationPicker({
  bills,
  netAmount,
  value,
  onChange,
  disabled = false,
  compact = false,
}: {
  bills: ReadonlyArray<BillAllocationOption>;
  netAmount: number;
  value: PaymentAllocationDraft[];
  onChange: (next: PaymentAllocationDraft[]) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const [showSettled, setShowSettled] = useState(false);

  const checked = useMemo(
    () => new Map(value.map((a) => [`${a.sourceType}:${a.sourceId}`, a])),
    [value]
  );

  const settledCount = useMemo(
    () => bills.filter((b) => b.remaining <= 0.009).length,
    [bills]
  );

  const visibleBills = useMemo(() => {
    if (showSettled) return bills;
    return bills.filter((b) => {
      if (b.remaining > 0.009) return true;
      // Agar bill already selected draft mein hai to usse hide mat karo
      return checked.has(`${b.sourceType}:${b.sourceId}`);
    });
  }, [bills, showSettled, checked]);

  const summary = netAmount > 0 ? validatePaymentAllocations(value, netAmount) : null;
  const hasError = summary != null && !summary.ok && value.length > 0;

  const autoAllocate = () => {
    if (netAmount <= 0) return;
    let remaining = Math.round(netAmount * 100) / 100;
    const next: PaymentAllocationDraft[] = [];
    for (const bill of bills) {
      if (remaining <= 0.009) break;
      if (bill.remaining <= 0.009) continue;
      const take = Math.min(remaining, Math.round(bill.remaining * 100) / 100);
      if (take > 0) {
        next.push({
          sourceType: bill.sourceType,
          sourceId: bill.sourceId,
          amount: Math.round(take * 100) / 100,
          sourceCode: bill.sourceCode,
          label: bill.label,
        });
        remaining = Math.round((remaining - take) * 100) / 100;
      }
    }
    onChange(next);
  };

  const update = (bill: BillAllocationOption, amount: number | null) => {
    const key = `${bill.sourceType}:${bill.sourceId}`;
    const next = value.filter((a) => `${a.sourceType}:${a.sourceId}` !== key);
    if (amount != null && amount > 0) {
      next.push({
        sourceType: bill.sourceType,
        sourceId: bill.sourceId,
        amount,
        sourceCode: bill.sourceCode,
        label: bill.label,
      });
    }
    onChange(next);
  };

  const fullSettle = (bill: BillAllocationOption) => {
    const amount = Math.max(0, bill.remaining) || bill.billed;
    update(bill, amount);
  };

  return (
    <div className="space-y-2">
      {visibleBills.length === 0 && (
        <p className="text-[11px] text-muted">
          {settledCount > 0
            ? "Is client ke saare bills settled hain — payment On account save hogi."
            : "Is client ke paas adjust karne ke liye koi job/sale nahi hai — payment On account save hogi."}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        {!compact ? (
          <div className="space-y-0.5">
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-muted">
              Adjust against unsettled bills (optional)
            </p>
            <p className="text-[10px] leading-relaxed text-muted">
              Sirf unpaid / partial bills dikhaye jate hain. Ek payment multiple bills se adjust ho
              sakti hai.
            </p>
          </div>
        ) : (
          <span className="text-[10px] font-bold text-muted">
            Unsettled bills ({bills.length - settledCount})
          </span>
        )}
        <div className="flex shrink-0 items-center gap-2">
          {bills.length - settledCount > 0 && netAmount > 0 && (
            <button
              type="button"
              disabled={disabled}
              onClick={autoAllocate}
              className="rounded-lg border border-blue-500/30 bg-blue-500/10 px-2 py-1 text-[10px] font-bold text-blue-300 hover:bg-blue-500/20 disabled:opacity-40"
            >
              Auto-Allocate
            </button>
          )}
          {settledCount > 0 && (
            <button
              type="button"
              onClick={() => setShowSettled((prev) => !prev)}
              className="rounded-lg border border-app bg-panel-2 px-2 py-1 text-[10px] font-bold text-muted hover:text-white"
            >
              {showSettled ? "Hide settled" : `Show settled (${settledCount})`}
            </button>
          )}
          {!compact && (
            <p className="text-[10px] font-bold text-muted">Payment {money(netAmount)}</p>
          )}
        </div>
      </div>

      <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
        {visibleBills.map((bill) => {
          const key = `${bill.sourceType}:${bill.sourceId}`;
          const row = checked.get(key);
          return (
            <div
              key={key}
              className={`flex flex-wrap items-center gap-2 rounded-xl border px-2.5 py-2 ${
                row ? "border-blue-500/40 bg-blue-500/5" : "border-app bg-panel-2"
              }`}
            >
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={!!row}
                  disabled={disabled}
                  onChange={(e) =>
                    update(bill, e.target.checked ? bill.remaining || bill.billed : null)
                  }
                  className="h-4 w-4 accent-blue-500"
                />
                <span className="min-w-0">
                  <span className="block truncate text-[11px] font-bold text-white">
                    {bill.label}
                    {bill.legacy && (
                      <span className="ml-1 text-[9px] font-semibold text-amber-300">legacy</span>
                    )}
                  </span>
                  <span className="block text-[10px] text-muted">
                    Bill {money(bill.billed)} · Received {money(bill.received)} · Remaining{" "}
                    {money(Math.max(0, bill.remaining))}
                  </span>
                </span>
              </label>

              <PaymentStateBadge state={bill.state} />

              <input
                type="number"
                min="0"
                step="0.01"
                disabled={disabled || !row}
                value={row?.amount ?? ""}
                onChange={(e) => update(bill, Number(e.target.value))}
                placeholder="₹0.00"
                className="w-24 rounded-lg border border-app bg-app px-2 py-1.5 text-right text-[11px] font-bold text-white outline-none focus:border-blue-500/60 disabled:opacity-40"
              />
              <button
                type="button"
                disabled={disabled}
                onClick={() => fullSettle(bill)}
                className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1.5 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-40"
              >
                Full settle
              </button>
            </div>
          );
        })}
      </div>

      {summary?.ok && (
        <div className="rounded-lg border border-app bg-panel-2 px-2.5 py-2 text-[10px] font-semibold text-muted">
          <span>Allocated {money(summary.allocated)}</span>
          <span className="mx-2 text-app">•</span>
          <span>On account {money(summary.unallocated)}</span>
        </div>
      )}
      {hasError && summary && !summary.ok && (
        <p className="text-[10px] font-bold text-rose-300">{summary.errors.join(" ")}</p>
      )}
    </div>
  );
}
