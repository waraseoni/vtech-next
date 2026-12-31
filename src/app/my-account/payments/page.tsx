"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Receipt, Loader2, AlertCircle, Inbox, Printer, RotateCcw } from "lucide-react";
import AllocationChips from "@/app/components/AllocationChips";
import { isPaymentAllocationUiEnabled } from "@/lib/payment-allocation-flag";
import { PAYMENT_MODES } from "@/lib/payment-enums";

type PaymentAllocation = {
  sourceType: "job" | "sale";
  sourceId: number;
  sourceCode?: string | null;
  amount: number;
};

type Payment = {
  id: number;
  amount: number;
  discount?: number | null;
  payment_date?: string | null;
  payment_mode?: string | null;
  remarks?: string | null;
  job_id?: string | null;
  loan_id?: number | null;
  billNo?: string | null;
  allocations?: PaymentAllocation[];
  unallocated?: number;
};

const inr = (v: number) => "₹" + Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: 2 });
const fmtDate = (d: string | null | undefined) =>
  d
    ? new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
    : "—";

export default function MyPaymentsPage() {
  const router = useRouter();
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [modeFilter, setModeFilter] = useState("all");
  const allocationUiEnabled = isPaymentAllocationUiEnabled();

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/client/payments");
        if (res.status === 401) {
          router.replace("/login");
          return;
        }
        if (!res.ok) throw new Error("payments failed");
        const data = await res.json();
        setPayments(data.payments || []);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Load nahi hua");
      } finally {
        setLoading(false);
      }
    })();
  }, [router]);

  const totalPaid = payments.reduce((s, p) => s + (p.amount || 0), 0);
  const hasFilters = fromDate !== "" || toDate !== "" || modeFilter !== "all";
  const filteredPayments = payments.filter((p) => {
    if (modeFilter !== "all" && p.payment_mode !== modeFilter) return false;
    const pd = (p.payment_date ?? "").slice(0, 10);
    if (fromDate && (!pd || pd < fromDate)) return false;
    if (toDate && (!pd || pd > toDate)) return false;
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="bg-panel border border-app rounded-2xl p-5 flex items-center gap-4">
        <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-700 flex items-center justify-center flex-shrink-0">
          <Receipt size={22} className="text-white" />
        </div>
        <div className="flex-1">
          <h1 className="text-xl font-black text-white">Meri Payments</h1>
          <p className="text-muted text-xs mt-1">Aapke kiye gaye payments ki history</p>
        </div>
        <div className="text-right">
          <p className="text-[10px] font-black uppercase tracking-widest text-muted-2">
            Total Paid
          </p>
          <p className="text-3xl font-black text-emerald-400">{inr(totalPaid)}</p>
        </div>
      </div>

      <div className="bg-panel border border-app rounded-2xl p-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-[10px] font-black uppercase tracking-wider text-muted-2 mb-1.5">
            From Date
          </label>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="px-3 py-2 bg-app border border-app rounded-xl text-sm text-white outline-none focus:border-emerald-500/60"
          />
        </div>
        <div>
          <label className="block text-[10px] font-black uppercase tracking-wider text-muted-2 mb-1.5">
            To Date
          </label>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="px-3 py-2 bg-app border border-app rounded-xl text-sm text-white outline-none focus:border-emerald-500/60"
          />
        </div>
        <div>
          <label className="block text-[10px] font-black uppercase tracking-wider text-muted-2 mb-1.5">
            Mode
          </label>
          <select
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value)}
            className="px-3 py-2 bg-app border border-app rounded-xl text-sm text-white outline-none focus:border-emerald-500/60"
          >
            <option value="all">All Modes</option>
            {PAYMENT_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {mode}
              </option>
            ))}
          </select>
        </div>
        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              setFromDate("");
              setToDate("");
              setModeFilter("all");
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-muted hover:text-white transition-colors"
          >
            <RotateCcw size={13} /> Reset
          </button>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2.5 bg-red-500/10 border border-red-500/30 text-red-400 text-sm font-semibold px-4 py-3 rounded-xl">
          <AlertCircle size={15} /> {error}
        </div>
      )}

      {loading ? (
        <div className="h-40 flex items-center justify-center text-muted-2">
          <Loader2 size={22} className="animate-spin" />
        </div>
      ) : filteredPayments.length === 0 ? (
        <div className="bg-panel border border-dashed border-app rounded-2xl p-10 text-center">
          <Inbox size={28} className="mx-auto text-app" />
          <p className="text-muted font-bold text-sm mt-3">
            {payments.length === 0
              ? "Abhi tak koi payment record nahi"
              : "Is filter ke liye koi payment nahi mili"}
          </p>
        </div>
      ) : (
        <div className="bg-panel border border-app rounded-2xl overflow-x-auto">
          <table className="w-full min-w-[640px]">
            <thead>
              <tr className="text-xs font-bold text-muted uppercase tracking-wider border-b border-app">
                <th className="px-4 py-3 text-left">Date</th>
                <th className="px-4 py-3 text-left">Mode</th>
                <th className="px-4 py-3 text-left">Job</th>
                <th className="px-4 py-3 text-right">Discount</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3 text-center">Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#21293d]">
              {filteredPayments.map((p) => (
                <tr key={p.id} className="hover:bg-white/5 transition-colors">
                  <td className="px-4 py-3 text-app-2 text-sm whitespace-nowrap">
                    {fmtDate(p.payment_date)}
                  </td>
                  <td className="px-4 py-3 text-muted text-sm">{p.payment_mode || "—"}</td>
                  <td className="px-4 py-3 text-muted text-sm">
                    <div>
                      {p.job_id
                        ? `#${p.job_id}`
                        : p.billNo
                          ? p.billNo
                          : p.loan_id
                            ? `Loan #${p.loan_id}`
                            : "—"}
                    </div>
                    {allocationUiEnabled && !p.loan_id && (
                      <div className="mt-1">
                        <AllocationChips
                          allocations={p.allocations ?? []}
                          unallocated={p.unallocated}
                        />
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right text-muted text-sm">
                    {p.discount ? inr(p.discount) : "—"}
                  </td>
                  <td className="px-4 py-3 text-right font-black text-emerald-400 whitespace-nowrap">
                    {inr(p.amount)}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <button
                      onClick={() =>
                        window.open(
                          `/api/print-payment-receipt?paymentId=${p.id}`,
                          "_blank",
                          "noopener"
                        )
                      }
                      title={`Payment receipt dekhein / print karein (PAY-${p.id})`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 transition-colors font-bold text-xs"
                    >
                      <Printer size={13} /> Receipt
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
