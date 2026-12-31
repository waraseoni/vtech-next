"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import AdminPage from "@/app/components/AdminPage";
import { supabase } from "@/lib/supabase";
import {
  fetchDailyPayments,
  type DailyPaymentRow,
  type DailyPaymentSettlement,
  type DailyPaymentSourceKind,
  type DailyPaymentsResult,
} from "@/lib/daily-payments-data";
import { exportToCSV, printTable } from "@/lib/exportUtils";
import { formatIST, parseISTDate, toISTDatePart, todayIST } from "@/lib/dateUtils";
import { toast } from "@/lib/toast";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
} from "lucide-react";

const money = (n: number) =>
  `₹${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const SOURCE_LABELS: Record<DailyPaymentSourceKind, string> = {
  job: "Job",
  sale: "Sale",
  loan: "Loan",
  on_account: "On Account",
  mixed: "Job + Sale",
};

const SETTLEMENT_STYLES: Record<DailyPaymentSettlement, { label: string; cls: string }> = {
  full: {
    label: "Full",
    cls: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  },
  partial: {
    label: "Partial",
    cls: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  },
  overpaid: {
    label: "Overpaid",
    cls: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  },
  on_account: {
    label: "On Account",
    cls: "border-slate-500/30 bg-slate-500/10 text-slate-300",
  },
};

export default function DailyPaymentsBody({
  initialDate,
  initialData,
}: {
  initialDate: string;
  initialData: DailyPaymentsResult | null;
}) {
  const [date, setDate] = useState(initialDate);
  const [data, setData] = useState<DailyPaymentsResult | null>(initialData);
  const [loading, setLoading] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<"all" | DailyPaymentSourceKind>("all");
  const [settlementFilter, setSettlementFilter] = useState<"all" | DailyPaymentSettlement>("all");
  const [search, setSearch] = useState("");

  const loadDate = useCallback(async (nextDate: string) => {
    setLoading(true);
    try {
      const res = await fetchDailyPayments(supabase, nextDate);
      setData(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Daily payments load fail");
    } finally {
      setLoading(false);
    }
  }, []);

  const handleDateChange = (nextDate: string) => {
    if (!nextDate) return;
    setDate(nextDate);
    void loadDate(nextDate);
  };

  const shiftDate = (days: number) => {
    const d = parseISTDate(date);
    d.setDate(d.getDate() + days);
    handleDateChange(toISTDatePart(d));
  };

  const filteredRows = useMemo(() => {
    const rows = data?.rows ?? [];
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (sourceFilter !== "all" && r.sourceKind !== sourceFilter) return false;
      if (settlementFilter !== "all" && r.settlement !== settlementFilter) return false;
      if (!q) return true;
      const allocText = r.allocations
        .map((a) => `${a.sourceType} ${a.sourceCode ?? a.sourceId}`)
        .join(" ")
        .toLowerCase();
      return (
        r.code.toLowerCase().includes(q) ||
        r.clientName.toLowerCase().includes(q) ||
        r.paymentMode.toLowerCase().includes(q) ||
        (r.legacyJobId ?? "").toLowerCase().includes(q) ||
        (r.legacyBillNo ?? "").toLowerCase().includes(q) ||
        allocText.includes(q)
      );
    });
  }, [data, sourceFilter, settlementFilter, search]);

  const summary = data?.summary;

  const formatLinkedIds = (r: DailyPaymentRow): string => {
    if (r.allocations.length > 0) {
      return r.allocations
        .map((a) =>
          a.sourceType === "job"
            ? `Job #${a.sourceCode ?? a.sourceId} (${money(a.amount)})`
            : `Sale ${a.sourceCode ?? a.sourceId} (${money(a.amount)})`
        )
        .join(", ");
    }
    if (r.legacyJobId) return `Job #${r.legacyJobId}`;
    if (r.legacyBillNo) return `Sale ${r.legacyBillNo}`;
    if (r.loanId != null) return `Loan #${r.loanId}`;
    return "On Account";
  };

  const handleExport = () => {
    if (filteredRows.length === 0) return;
    const csvRows = filteredRows.map((r) => ({
      "Payment ID": r.code,
      Client: r.clientName,
      Mad: SOURCE_LABELS[r.sourceKind],
      "Linked ID": formatLinkedIds(r),
      Status: SETTLEMENT_STYLES[r.settlement].label,
      Mode: r.paymentMode,
      Amount: r.amount.toFixed(2),
      Discount: r.discount.toFixed(2),
      Unallocated: r.unallocated.toFixed(2),
      Remarks: r.remarks,
    }));
    exportToCSV(csvRows, `daily-payments-${date}.csv`);
  };

  const handlePrint = () => {
    if (filteredRows.length === 0) return;
    printTable(
      "daily-payments-table",
      `Daily Payments — ${formatIST(date, { day: "2-digit", month: "short", year: "numeric" })}`
    );
  };

  return (
    <AdminPage
      title="Daily Payments"
      subtitle="Aaj aayi hui payments — mad (Job / Sale / On Account), linked ID aur Full/Partial status"
    >
      <div className="mb-4 flex flex-wrap items-center justify-end gap-2">
        <Link
          href="/payments"
          className="rounded-xl border border-app bg-panel-2 px-3 py-2 text-xs font-bold text-white hover:bg-panel"
        >
          All Payments →
        </Link>
        <button
          type="button"
          onClick={() => void loadDate(date)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-xl border border-app bg-panel-2 px-3 py-2 text-xs font-bold text-white hover:bg-panel disabled:opacity-50"
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          Refresh
        </button>
        <button
          type="button"
          onClick={handleExport}
          disabled={filteredRows.length === 0}
          className="inline-flex items-center gap-1.5 rounded-xl border border-app bg-panel-2 px-3 py-2 text-xs font-bold text-white hover:bg-panel disabled:opacity-40"
        >
          <Download className="h-3.5 w-3.5" />
          CSV
        </button>
        <button
          type="button"
          onClick={handlePrint}
          disabled={filteredRows.length === 0}
          className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-bold text-white hover:bg-blue-500 disabled:opacity-40"
        >
          <Printer className="h-3.5 w-3.5" />
          Print
        </button>
      </div>
      {/* KPI Cards */}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-2xl border border-app bg-panel p-3.5">
          <p className="text-[10px] font-black uppercase tracking-wider text-muted">
            Total Received
          </p>
          <p className="mt-1 text-lg font-black text-white">{money(summary?.totalReceived ?? 0)}</p>
          <p className="text-[10px] text-muted">{summary?.count ?? 0} payments</p>
        </div>
        <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-3.5">
          <p className="text-[10px] font-black uppercase tracking-wider text-emerald-300">
            Job Payments
          </p>
          <p className="mt-1 text-lg font-black text-emerald-200">
            {money(summary?.jobTotal ?? 0)}
          </p>
          <p className="text-[10px] text-muted">Full: {summary?.fullCount ?? 0}</p>
        </div>
        <div className="rounded-2xl border border-blue-500/20 bg-blue-500/5 p-3.5">
          <p className="text-[10px] font-black uppercase tracking-wider text-blue-300">
            Direct Sale
          </p>
          <p className="mt-1 text-lg font-black text-blue-200">{money(summary?.saleTotal ?? 0)}</p>
          <p className="text-[10px] text-muted">Partial: {summary?.partialCount ?? 0}</p>
        </div>
        <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-3.5">
          <p className="text-[10px] font-black uppercase tracking-wider text-amber-300">
            On Account
          </p>
          <p className="mt-1 text-lg font-black text-amber-200">
            {money(summary?.onAccountTotal ?? 0)}
          </p>
          <p className="text-[10px] text-muted">Count: {summary?.onAccountCount ?? 0}</p>
        </div>
        <div className="rounded-2xl border border-app bg-panel p-3.5 col-span-2 lg:col-span-1">
          <p className="text-[10px] font-black uppercase tracking-wider text-muted">Mode Split</p>
          <div className="mt-1 space-y-0.5 text-[11px] font-semibold text-white">
            <div className="flex justify-between">
              <span className="text-muted">Cash</span>
              <span>{money(summary?.cashTotal ?? 0)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">UPI</span>
              <span>{money(summary?.upiTotal ?? 0)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Bank</span>
              <span>{money(summary?.bankTotal ?? 0)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-app bg-panel p-3">
        <div className="flex items-center gap-1.5 rounded-xl border border-app bg-panel-2 px-2.5 py-1.5">
          <Calendar className="h-3.5 w-3.5 text-muted" />
          <input
            type="date"
            value={date}
            onChange={(e) => handleDateChange(e.target.value)}
            className="bg-transparent text-xs font-bold text-white outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => shiftDate(-1)}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-xl border border-app bg-panel-2 px-2.5 py-1.5 text-xs font-bold text-muted hover:text-white hover:bg-panel disabled:opacity-50"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Prev Day
        </button>
        <button
          type="button"
          onClick={() => shiftDate(1)}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-xl border border-app bg-panel-2 px-2.5 py-1.5 text-xs font-bold text-muted hover:text-white hover:bg-panel disabled:opacity-50"
        >
          Next Day
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => handleDateChange(todayIST())}
          disabled={loading || date === todayIST()}
          className="inline-flex items-center gap-1 rounded-xl border border-app bg-panel-2 px-2.5 py-1.5 text-xs font-bold text-muted hover:text-white hover:bg-panel disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Today (Reset)
        </button>
        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value as "all" | DailyPaymentSourceKind)}
          className="rounded-xl border border-app bg-panel-2 px-2.5 py-1.5 text-xs font-bold text-white outline-none"
        >
          <option value="all">All Heads (Mad)</option>
          <option value="job">Job</option>
          <option value="sale">Direct Sale</option>
          <option value="mixed">Job + Sale</option>
          <option value="on_account">On Account</option>
          <option value="loan">Loan</option>
        </select>
        <select
          value={settlementFilter}
          onChange={(e) => setSettlementFilter(e.target.value as "all" | DailyPaymentSettlement)}
          className="rounded-xl border border-app bg-panel-2 px-2.5 py-1.5 text-xs font-bold text-white outline-none"
        >
          <option value="all">All Status</option>
          <option value="full">Full</option>
          <option value="partial">Partial</option>
          <option value="overpaid">Overpaid</option>
          <option value="on_account">On Account</option>
        </select>
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search PY id, client, job #, sale code..."
            className="w-full rounded-xl border border-app bg-panel-2 py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-muted outline-none focus:border-blue-500/60"
          />
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-2xl border border-app bg-panel">
        <table id="daily-payments-table" className="w-full min-w-[760px] text-left text-xs">
          <thead className="border-b border-app bg-panel-2 text-[10px] font-black uppercase tracking-wider text-muted">
            <tr>
              <th className="px-3.5 py-2.5">Payment ID</th>
              <th className="px-3.5 py-2.5">Client</th>
              <th className="px-3.5 py-2.5">Mad (Source)</th>
              <th className="px-3.5 py-2.5">Linked Job / Sale ID</th>
              <th className="px-3.5 py-2.5">Status</th>
              <th className="px-3.5 py-2.5">Mode</th>
              <th className="px-3.5 py-2.5 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-app">
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-xs text-muted">
                  {loading ? "Loading payments..." : "Is date ke liye koi payment nahi mili."}
                </td>
              </tr>
            ) : (
              filteredRows.map((r) => {
                const badge = SETTLEMENT_STYLES[r.settlement];
                return (
                  <tr key={r.id} className="hover:bg-panel-2/60">
                    <td className="px-3.5 py-2.5 font-mono font-bold text-white">{r.code}</td>
                    <td className="px-3.5 py-2.5 font-semibold text-white">
                      <Link href={`/clients/${r.clientId}`} className="hover:text-blue-300">
                        {r.clientName}
                      </Link>
                    </td>
                    <td className="px-3.5 py-2.5">
                      <span className="rounded-lg border border-app bg-panel-2 px-2 py-0.5 text-[10px] font-bold text-white">
                        {SOURCE_LABELS[r.sourceKind]}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {r.allocations.length > 0 ? (
                          r.allocations.map((a, idx) => (
                            <span
                              key={`${a.sourceType}-${a.sourceId}-${idx}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-app bg-panel-2 px-2 py-0.5 text-[10px] font-semibold text-white"
                            >
                              {a.sourceType === "job"
                                ? `Job #${a.sourceCode ?? a.sourceId}`
                                : `Sale ${a.sourceCode ?? a.sourceId}`}
                              <span className="text-muted">({money(a.amount)})</span>
                            </span>
                          ))
                        ) : (
                          <span className="text-[11px] text-muted">{formatLinkedIds(r)}</span>
                        )}
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5">
                      <span
                        className={`inline-block rounded-lg border px-2 py-0.5 text-[10px] font-bold ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-muted">{r.paymentMode}</td>
                    <td className="px-3.5 py-2.5 text-right font-black text-emerald-300">
                      {money(r.amount)}
                      {r.discount > 0 && (
                        <span className="block text-[10px] font-semibold text-muted">
                          Disc {money(r.discount)}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </AdminPage>
  );
}
