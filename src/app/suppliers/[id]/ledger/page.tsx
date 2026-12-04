"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import AdminPage from "@/app/components/AdminPage";
import PageLoader from "@/components/PageLoader";
import { supabase } from "@/lib/supabase";
import { fetchSupplierLedgerData } from "@/app/suppliers/supplierLedgerData";
import { todayIST } from "@/lib/dateUtils";
import { downloadBlob } from "@/lib/nativePrint";
import { toast } from "@/lib/toast";
import { PAYMENT_MODES } from "@/lib/supplierPayments";
import {
  displayLedgerRows,
  filterLedger,
  summariseLedger,
  type SupplierLedgerEntry,
  type SupplierLedgerEntryType,
} from "@/lib/supplierLedgerMath";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Download,
  Filter,
  Printer,
  RefreshCw,
  Search,
  Truck,
  Wallet,
  X,
} from "lucide-react";

const TYPE_META: Record<
  SupplierLedgerEntryType,
  { label: string; cls: string; icon: typeof Truck }
> = {
  purchase: {
    label: "Purchase",
    cls: "bg-blue-500/10 text-blue-400 border-blue-500/20",
    icon: Truck,
  },
  freight: {
    label: "Freight · supplier paid",
    cls: "bg-amber-500/10 text-amber-400 border-amber-500/20",
    icon: Truck,
  },
  direct_freight: {
    label: "Freight · paid by us",
    cls: "bg-sky-500/10 text-sky-400 border-sky-500/20",
    icon: Truck,
  },
  payment: {
    label: "Payment",
    cls: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
    icon: Wallet,
  },
};

const PO_STATUS_OPTIONS = [
  { value: "all", label: "All PO statuses" },
  { value: "pending", label: "Pending" },
  { value: "ordered", label: "Ordered" },
  { value: "partially_received", label: "Partially received" },
  { value: "received", label: "Received" },
  { value: "cancelled", label: "Cancelled" },
];

const TYPE_OPTIONS: { value: SupplierLedgerEntryType; label: string }[] = [
  { value: "purchase", label: "Purchase" },
  { value: "freight", label: "Supplier freight" },
  { value: "direct_freight", label: "Freight by us" },
  { value: "payment", label: "Payment" },
];

const inr = (n: number) =>
  "₹" +
  Math.abs(n).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

function fmtDate(iso: string): string {
  if (!iso) return "—";
  const d = new Date(`${iso}T00:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

function minusDaysIST(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function startOfMonth(): string {
  return `${todayIST().slice(0, 7)}-01`;
}

function csvCell(value: unknown): string {
  const s = String(value ?? "");
  return `"${s.replace(/"/g, '""')}"`;
}

const INPUT_CLS =
  "w-full rounded-lg border border-app bg-panel-2 px-2.5 py-2 text-xs text-app-2 outline-none focus:border-emerald-500/60";

export default function SupplierLedgerPage() {
  const params = useParams();
  const id = Number(params.id);
  const validId = Number.isFinite(id) && id > 0;

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [types, setTypes] = useState<SupplierLedgerEntryType[]>([]);
  const [poStatus, setPoStatus] = useState("all");
  const [paymentMode, setPaymentMode] = useState("all");
  const [search, setSearch] = useState("");
  const [minAmount, setMinAmount] = useState("");
  const [maxAmount, setMaxAmount] = useState("");
  const [onlyUnpriced, setOnlyUnpriced] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [showFilters, setShowFilters] = useState(true);

  const {
    data,
    isPending,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ["supplier-ledger", id],
    queryFn: () => fetchSupplierLedgerData(supabase, id),
    staleTime: 30_000,
    enabled: validId,
  });

  const supplier = data?.supplier ?? null;
  const entries = useMemo(() => data?.entries ?? [], [data?.entries]);

  const summary = useMemo(() => summariseLedger(entries, { from, to }), [entries, from, to]);

  const filterValues = useMemo(
    () => ({
      from,
      to,
      types,
      poStatus,
      paymentMode,
      search,
      minAmount: minAmount ? Number(minAmount) : null,
      maxAmount: maxAmount ? Number(maxAmount) : null,
      onlyUnpriced,
    }),
    [from, to, types, poStatus, paymentMode, search, minAmount, maxAmount, onlyUnpriced]
  );

  const filtered = useMemo(() => filterLedger(entries, filterValues), [entries, filterValues]);
  const rows = useMemo(() => displayLedgerRows(filtered), [filtered]);

  const toggleType = (type: SupplierLedgerEntryType) =>
    setTypes((prev) => (prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]));

  const toggleExpanded = (entryId: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(entryId)) next.delete(entryId);
      else next.add(entryId);
      return next;
    });

  const resetFilters = () => {
    setFrom("");
    setTo("");
    setTypes([]);
    setPoStatus("all");
    setPaymentMode("all");
    setSearch("");
    setMinAmount("");
    setMaxAmount("");
    setOnlyUnpriced(false);
  };

  const exportCsv = async () => {
    if (!supplier || rows.length === 0) {
      toast.warning("Export ke liye koi row nahi hai.");
      return;
    }
    const header = [
      "Date",
      "Type",
      "Reference",
      "Description",
      "PO Status",
      "Payment Mode",
      "Freight Paid By",
      "Debit",
      "Credit",
      "Balance",
      "Products",
    ];
    const lines = rows.map((e) =>
      [
        e.date,
        TYPE_META[e.type].label,
        e.reference,
        e.description,
        e.poStatus || "",
        e.paymentMode || "",
        e.freightPaidBy || "",
        e.debit || "",
        e.credit || "",
        e.balance,
        (e.items || []).map((i) => `${i.name} x${i.qtyReceived || i.qtyOrdered}`).join("; "),
      ]
        .map(csvCell)
        .join(",")
    );
    const csv = [header.map(csvCell).join(","), ...lines].join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    await downloadBlob(
      blob,
      `supplier-ledger-${supplier.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${todayIST()}.csv`
    );
    toast.success("CSV export ho gaya.");
  };

  const printHref = useMemo(() => {
    const params = new URLSearchParams();
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (types.length > 0) params.set("types", types.join(","));
    if (poStatus && poStatus !== "all") params.set("poStatus", poStatus);
    if (paymentMode && paymentMode !== "all") params.set("paymentMode", paymentMode);
    if (search.trim()) params.set("search", search.trim());
    if (minAmount) params.set("min", minAmount);
    if (maxAmount) params.set("max", maxAmount);
    if (onlyUnpriced) params.set("unpriced", "1");
    const q = params.toString();
    return `/suppliers/${id}/ledger-print${q ? `?${q}` : ""}`;
  }, [id, from, to, types, poStatus, paymentMode, search, minAmount, maxAmount, onlyUnpriced]);

  if (!validId) {
    return (
      <AdminPage title="Supplier Ledger" subtitle="Invalid supplier">
        <div className="text-sm text-muted">Supplier id valid nahi hai.</div>
      </AdminPage>
    );
  }

  return (
    <AdminPage title={supplier ? `${supplier.name} · Ledger` : "Supplier Ledger"} subtitle="Khata">
      <div className="space-y-4">
        {/* ── Header ── */}
        <div className="flex items-center justify-between gap-2 flex-wrap no-print">
          <Link
            href={`/suppliers/${id}`}
            className="text-sm text-muted hover:text-white flex items-center gap-1 transition-colors"
          >
            <ArrowLeft size={14} /> Back to Supplier
          </Link>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => refetch()}
              disabled={isFetching}
              className="flex items-center gap-1.5 px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-muted hover:text-app-2 transition-colors disabled:opacity-50"
            >
              <RefreshCw size={13} className={isFetching ? "animate-spin" : ""} /> Refresh
            </button>
            <button
              onClick={exportCsv}
              className="flex items-center gap-1.5 px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-muted hover:text-app-2 transition-colors"
            >
              <Download size={13} /> CSV
            </button>
            <Link
              href={printHref}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-3 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold transition-colors"
            >
              <Printer size={13} /> Print
            </Link>
          </div>
        </div>

        {isPending ? (
          <PageLoader icon={BookOpen} label="loading supplier ledger..." tone="emerald" />
        ) : !supplier ? (
          <div className="bg-panel border border-app rounded-2xl p-6 text-sm text-muted">
            Supplier nahi mila (delete ho gaya ho sakta hai).
          </div>
        ) : (
          <>
            {/* ── Print header ── */}
            <div className="hidden print:block">
              <div className="flex items-center justify-between border-b-2 border-slate-800 pb-2">
                <div>
                  <div className="text-2xl font-black">{data?.firm.name}</div>
                  <div className="text-sm">Supplier Ledger / Khata — {supplier.name}</div>
                </div>
                <div className="text-right text-xs">
                  Generated: {fmtDate(todayIST())}
                  {from || to ? (
                    <div>
                      Period: {from ? fmtDate(from) : "start"} — {to ? fmtDate(to) : "today"}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            {/* ── Summary ── */}
            <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-6">
              <SummaryCard
                label="Opening"
                value={inr(summary.opening)}
                hint={from ? fmtDate(from) + " se pehle" : "Period start"}
                tone="neutral"
              />
              <SummaryCard
                label="Purchases"
                value={inr(summary.purchases)}
                hint="Goods billed in period"
                tone="blue"
              />
              <SummaryCard
                label="Supplier freight"
                value={inr(summary.freight)}
                hint="Supplier ne pay kiya — due me"
                tone="amber"
              />
              <SummaryCard
                label="Payments"
                value={inr(summary.payments)}
                hint="Is period me pay kiya"
                tone="emerald"
              />
              <SummaryCard
                label="Closing due"
                value={inr(summary.closing)}
                hint="Period end balance"
                tone={summary.closing > 0 ? "rose" : "emerald"}
              />
              <SummaryCard
                label="Freight by us"
                value={inr(summary.directFreight)}
                hint="Info only — due me nahi"
                tone="sky"
              />
            </div>

            {summary.unpricedCount > 0 && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-300 no-print">
                <AlertTriangle size={15} className="mt-0.5 flex-shrink-0" />
                <div>
                  <p className="font-bold">
                    {summary.unpricedCount} received PO unpriced{" "}
                    {summary.unpricedCount === 1 ? "hai" : "hain"} — due ₹0 dikh raha hai.
                  </p>
                  <p className="mt-0.5 text-amber-200/80">
                    PO khol kar “Enter Invoice Price” se purchase price daalo, tab due sahi
                    post hoga.{" "}
                    <Link href={`/suppliers/${id}`} className="underline font-bold">
                      Supplier page
                    </Link>
                  </p>
                </div>
              </div>
            )}

            {/* ── Filters ── */}
            <div className="bg-panel border border-app rounded-2xl overflow-hidden no-print">
              <button
                onClick={() => setShowFilters((v) => !v)}
                className="w-full flex items-center justify-between px-4 py-3 text-left"
              >
                <span className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-muted-2">
                  <Filter size={13} /> Filters
                  {(from || to || types.length > 0 || search || onlyUnpriced) && (
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[9px] text-emerald-400">
                      active
                    </span>
                  )}
                </span>
                {showFilters ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </button>

              {showFilters && (
                <div className="border-t border-app p-4 space-y-3">
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="From">
                      <input
                        type="date"
                        value={from}
                        onChange={(e) => setFrom(e.target.value)}
                        className={INPUT_CLS}
                      />
                    </Field>
                    <Field label="To">
                      <input
                        type="date"
                        value={to}
                        onChange={(e) => setTo(e.target.value)}
                        className={INPUT_CLS}
                      />
                    </Field>
                    <div className="flex flex-wrap gap-1.5">
                      <QuickBtn
                        onClick={() => {
                          setFrom(startOfMonth());
                          setTo(todayIST());
                        }}
                      >
                        This month
                      </QuickBtn>
                      <QuickBtn
                        onClick={() => {
                          setFrom(minusDaysIST(29));
                          setTo(todayIST());
                        }}
                      >
                        Last 30 days
                      </QuickBtn>
                      <QuickBtn
                        onClick={() => {
                          setFrom("");
                          setTo("");
                        }}
                      >
                        All time
                      </QuickBtn>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <Field label="PO status">
                      <select
                        value={poStatus}
                        onChange={(e) => setPoStatus(e.target.value)}
                        className={INPUT_CLS}
                      >
                        {PO_STATUS_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Payment mode">
                      <select
                        value={paymentMode}
                        onChange={(e) => setPaymentMode(e.target.value)}
                        className={INPUT_CLS}
                      >
                        <option value="all">All modes</option>
                        {PAYMENT_MODES.map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Min amount">
                      <input
                        type="number"
                        min={0}
                        inputMode="decimal"
                        value={minAmount}
                        onChange={(e) => setMinAmount(e.target.value)}
                        placeholder="0"
                        className={INPUT_CLS}
                      />
                    </Field>
                    <Field label="Max amount">
                      <input
                        type="number"
                        min={0}
                        inputMode="decimal"
                        value={maxAmount}
                        onChange={(e) => setMaxAmount(e.target.value)}
                        placeholder="Any"
                        className={INPUT_CLS}
                      />
                    </Field>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-muted-2">
                      Type
                    </span>
                    {TYPE_OPTIONS.map((t) => (
                      <button
                        key={t.value}
                        onClick={() => toggleType(t.value)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                          types.includes(t.value)
                            ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-400"
                            : "border-app bg-panel-2 text-muted hover:text-app-2"
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                    <label className="ml-1 flex cursor-pointer items-center gap-1.5 text-[11px] font-bold text-amber-400">
                      <input
                        type="checkbox"
                        checked={onlyUnpriced}
                        onChange={(e) => setOnlyUnpriced(e.target.checked)}
                        className="accent-amber-500"
                      />
                      Only unpriced
                    </label>
                  </div>

                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="Search" className="min-w-[220px] flex-1">
                      <div className="relative">
                        <Search
                          size={13}
                          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted"
                        />
                        <input
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                          placeholder="PO code, product, note, mode…"
                          className={`${INPUT_CLS} pl-8`}
                        />
                      </div>
                    </Field>
                    <button
                      onClick={resetFilters}
                      className="flex items-center gap-1.5 px-3 py-2 bg-panel-2 border border-app rounded-lg text-xs font-bold text-muted hover:text-app-2 transition-colors"
                    >
                      <X size={12} /> Reset
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* ── Ledger table ── */}
            <div className="bg-panel border border-app rounded-2xl overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-app px-4 py-3">
                <div className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-muted-2">
                  <CalendarDays size={13} /> Statement
                  <span className="rounded-full bg-panel-2 px-2 py-0.5 text-[10px] font-bold text-muted">
                    {rows.length} entries
                  </span>
                </div>
                <div className="text-[11px] text-muted no-print">
                  Debit = due badha · Credit = payment
                </div>
              </div>

              {rows.length === 0 ? (
                <div className="p-8 text-center text-sm text-muted">
                  Is filter par koi ledger entry nahi hai.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[860px] text-left text-xs">
                    <thead className="bg-panel-2 text-[10px] uppercase tracking-widest text-muted-2">
                      <tr>
                        <th className="px-3 py-2.5 font-black">Date</th>
                        <th className="px-3 py-2.5 font-black">Type</th>
                        <th className="px-3 py-2.5 font-black">Reference</th>
                        <th className="px-3 py-2.5 font-black">Details</th>
                        <th className="px-3 py-2.5 text-right font-black">Debit</th>
                        <th className="px-3 py-2.5 text-right font-black">Credit</th>
                        <th className="px-3 py-2.5 text-right font-black">Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((entry) => {
                        const meta = TYPE_META[entry.type];
                        const Icon = meta.icon;
                        const canExpand = (entry.items?.length ?? 0) > 0;
                        const isOpen = expanded.has(entry.id);
                        return (
                          <FragmentRow
                            key={entry.id}
                            entry={entry}
                            meta={meta}
                            Icon={Icon}
                            canExpand={canExpand}
                            isOpen={isOpen}
                            onToggle={() => toggleExpanded(entry.id)}
                            supplierId={id}
                          />
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-4 border-t border-app px-4 py-3 text-xs">
                <span className="text-muted">
                  Period debit: <b className="text-app-2">{inr(summary.purchases + summary.freight)}</b>
                </span>
                <span className="text-muted">
                  Period credit: <b className="text-emerald-400">{inr(summary.payments)}</b>
                </span>
                <span className="text-muted">
                  Closing due:{" "}
                  <b className={summary.closing > 0 ? "text-rose-400" : "text-emerald-400"}>
                    {inr(summary.closing)}
                  </b>
                </span>
              </div>
            </div>

            <p className="text-[10px] text-muted-2 px-1">
              Supplier-paid freight due me add hota hai. Humne direct pay kiya freight sirf
              information ke liye dikhta hai — balance par asar nahi. Cancelled PO history me
              rehta hai par payable nahi.
            </p>
          </>
        )}
      </div>

    </AdminPage>
  );
}

function Field({
  label,
  children,
  className = "",
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`flex flex-col gap-1 ${className}`}>
      <span className="text-[9px] font-black uppercase tracking-widest text-muted-2">{label}</span>
      {children}
    </label>
  );
}

function QuickBtn({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="rounded-lg border border-app bg-panel-2 px-2.5 py-2 text-[11px] font-bold text-muted hover:text-app-2 transition-colors"
    >
      {children}
    </button>
  );
}

function SummaryCard({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint: string;
  tone: "neutral" | "blue" | "amber" | "emerald" | "rose" | "sky";
}) {
  const tones: Record<string, string> = {
    neutral: "text-app-2",
    blue: "text-blue-400",
    amber: "text-amber-400",
    emerald: "text-emerald-400",
    rose: "text-rose-400",
    sky: "text-sky-400",
  };
  return (
    <div className="bg-panel border border-app rounded-xl px-3 py-2.5">
      <p className="text-[9px] font-black uppercase tracking-widest text-muted-2">{label}</p>
      <p className={`mt-1 text-base font-black ${tones[tone]}`}>{value}</p>
      <p className="mt-0.5 text-[9px] text-muted-2 leading-tight">{hint}</p>
    </div>
  );
}

function FragmentRow({
  entry,
  meta,
  Icon,
  canExpand,
  isOpen,
  onToggle,
  supplierId,
}: {
  entry: SupplierLedgerEntry;
  meta: { label: string; cls: string; icon: typeof Truck };
  Icon: typeof Truck;
  canExpand: boolean;
  isOpen: boolean;
  onToggle: () => void;
  supplierId: number;
}) {
  const linkedHref =
    entry.poId != null ? `/inventory/purchase-orders/${entry.poId}` : `/suppliers/${supplierId}`;

  return (
    <>
      <tr
        className={`border-t border-app/60 ${
          entry.informational ? "opacity-70" : ""
        } ${canExpand ? "cursor-pointer hover:bg-panel-2/50" : ""}`}
        onClick={canExpand ? onToggle : undefined}
      >
        <td className="whitespace-nowrap px-3 py-2.5 text-muted">{fmtDate(entry.date)}</td>
        <td className="px-3 py-2.5">
          <span
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[9px] font-black uppercase tracking-wide ${meta.cls}`}
          >
            <Icon size={10} /> {meta.label}
          </span>
        </td>
        <td className="px-3 py-2.5">
          <Link
            href={linkedHref}
            className="font-bold text-app-2 hover:text-emerald-400 transition-colors"
            onClick={(e) => e.stopPropagation()}
          >
            {entry.reference}
          </Link>
        </td>
        <td className="px-3 py-2.5">
          <div className="flex items-center gap-1.5">
            {canExpand && (
              <span className="text-muted">
                {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              </span>
            )}
            <span className={entry.unpriced ? "text-amber-400 font-bold" : "text-muted"}>
              {entry.description}
            </span>
          </div>
          {entry.notes && <div className="mt-0.5 text-[10px] text-muted-2">{entry.notes}</div>}
        </td>
        <td className="px-3 py-2.5 text-right font-bold text-app-2">
          {entry.debit > 0 ? inr(entry.debit) : <span className="text-muted-2">—</span>}
        </td>
        <td className="px-3 py-2.5 text-right font-bold text-emerald-400">
          {entry.credit > 0 ? inr(entry.credit) : <span className="text-muted-2">—</span>}
        </td>
        <td
          className={`whitespace-nowrap px-3 py-2.5 text-right font-black ${
            entry.balance > 0 ? "text-rose-400" : "text-emerald-400"
          }`}
        >
          {inr(entry.balance)}
        </td>
      </tr>

      {canExpand && isOpen && (
        <tr className="bg-panel-2/40">
          <td colSpan={7} className="px-4 py-2">
            <div className="rounded-xl border border-app bg-panel px-3 py-2">
              <p className="mb-1.5 text-[9px] font-black uppercase tracking-widest text-muted-2">
                Products in {entry.reference}
              </p>
              {(entry.poDate || entry.receivedDate) && (
                <p className="mb-1.5 text-[10px] text-muted">
                  {entry.poDate ? `PO placed: ${fmtDate(entry.poDate)}` : ""}
                  {entry.poDate && entry.receivedDate ? " · " : ""}
                  {entry.receivedDate ? `Received: ${fmtDate(entry.receivedDate)}` : ""}
                </p>
              )}
              <div className="space-y-1">
                {entry.items?.map((it) => (
                  <div
                    key={`${entry.id}-${it.productId}`}
                    className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="font-bold text-app-2">{it.name}</span>
                    <span className="text-muted">
                      {it.qtyReceived > 0
                        ? `${it.qtyReceived} received`
                        : `${it.qtyOrdered} ordered`}{" "}
                      × {inr(it.unitCost)}
                    </span>
                    <span className="font-black text-app-2">{inr(it.lineTotal)}</span>
                  </div>
                ))}
              </div>
              {entry.unpriced && (
                <p className="mt-1.5 text-[10px] font-bold text-amber-400">
                  Invoice price missing — PO detail par “Enter Invoice Price” use karo.
                </p>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
