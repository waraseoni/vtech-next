"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { todayIST } from "@/lib/dateUtils";
import { PAYMENT_MODES } from "@/lib/supplierPayments";
import {
  fetchSupplierLedgerData,
  type SupplierLedgerFirm,
  type SupplierLedgerSupplier,
} from "@/app/suppliers/supplierLedgerData";
import {
  displayLedgerRows,
  filterLedger,
  summariseLedger,
  type SupplierLedgerEntry,
  type SupplierLedgerEntryType,
} from "@/lib/supplierLedgerMath";
import { AlertTriangle, ChevronDown, ChevronUp, Filter, Printer, X } from "lucide-react";
import { toast } from "@/lib/toast";

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────
const inr = (n: number) =>
  "₹" +
  Math.abs(n).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const round2 = (n: number) => Math.round(n * 100) / 100;

function fmtDate(value: string): string {
  if (!value) return "—";
  const d = new Date(value.length === 10 ? `${value}T00:00:00+05:30` : value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

function fmtDateShort(value: string): string {
  if (!value) return "—";
  const d = new Date(value.length === 10 ? `${value}T00:00:00+05:30` : value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "2-digit",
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

function startOfMonthIST(): string {
  return `${todayIST().slice(0, 7)}-01`;
}

function lastMonthRange(): { from: string; to: string } {
  const [y, m] = todayIST().split("-").map(Number);
  const first = new Date(y, m - 2, 1);
  const last = new Date(y, m - 1, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  const fmt = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return { from: fmt(first), to: fmt(last) };
}

const ENTRY_TYPES: SupplierLedgerEntryType[] = ["purchase", "freight", "direct_freight", "payment"];

function parseTypes(raw: string | null): SupplierLedgerEntryType[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((t) => t.trim())
    .filter((t): t is SupplierLedgerEntryType =>
      ENTRY_TYPES.includes(t as SupplierLedgerEntryType)
    );
}

const TYPE_OPTIONS: { value: SupplierLedgerEntryType; label: string }[] = [
  { value: "purchase", label: "Purchase" },
  { value: "freight", label: "Supplier freight" },
  { value: "direct_freight", label: "Freight by us" },
  { value: "payment", label: "Payment" },
];

const PO_STATUS_OPTIONS = [
  { value: "all", label: "All PO statuses" },
  { value: "pending", label: "Pending" },
  { value: "ordered", label: "Ordered" },
  { value: "partially_received", label: "Partially received" },
  { value: "received", label: "Received" },
  { value: "cancelled", label: "Cancelled" },
];

const PO_STATUS_LABEL: Record<string, string> = {
  pending: "Pending",
  ordered: "Ordered",
  partially_received: "Partially received",
  received: "Received",
  cancelled: "Cancelled",
};

const TYPE_META: Record<SupplierLedgerEntryType, { label: string; bg: string; color: string }> = {
  purchase: { label: "Purchase", bg: "#dbeafe", color: "#1d4ed8" },
  freight: { label: "Supplier freight", bg: "#fef3c7", color: "#b45309" },
  direct_freight: { label: "Freight by us", bg: "#e0f2fe", color: "#0369a1" },
  payment: { label: "Payment", bg: "#dcfce7", color: "#15803d" },
};

const GST_PRESETS = [0, 5, 12, 18];
const GST_RATE_MIN = 0;
const GST_RATE_MAX = 100;
const GST_RATE_DEFAULT = 18;

function parseGstRate(raw: string | null): number {
  if (raw == null || raw.trim() === "") return GST_RATE_DEFAULT;
  const rate = Number(raw);
  return Number.isFinite(rate) && rate >= GST_RATE_MIN && rate <= GST_RATE_MAX
    ? round2(rate)
    : GST_RATE_DEFAULT;
}

const muted = { color: "#6b7280" } as const;
const tiny = { fontSize: 10, lineHeight: 1.45 } as const;

// ─────────────────────────────────────────────────────────────────────────────
// PAGE
// ─────────────────────────────────────────────────────────────────────────────
export default function SupplierLedgerPrintPage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const id = Number(params.id);
  const validId = Number.isFinite(id) && id > 0;

  const [from, setFrom] = useState(() => searchParams.get("from") || "");
  const [to, setTo] = useState(() => searchParams.get("to") || "");
  const [types, setTypes] = useState<SupplierLedgerEntryType[]>(() =>
    parseTypes(searchParams.get("types"))
  );
  const [poStatus, setPoStatus] = useState(() => searchParams.get("poStatus") || "all");
  const [paymentMode, setPaymentMode] = useState(() => searchParams.get("paymentMode") || "all");
  const [search, setSearch] = useState(() => searchParams.get("search") || "");
  const [minAmount, setMinAmount] = useState(() => searchParams.get("min") || "");
  const [maxAmount, setMaxAmount] = useState(() => searchParams.get("max") || "");
  const [onlyUnpriced, setOnlyUnpriced] = useState(() => searchParams.get("unpriced") === "1");
  const [gstMode, setGstMode] = useState<"gst" | "non_gst">(() =>
    searchParams.get("gst") === "gst" ? "gst" : "non_gst"
  );
  const urlGstRate = parseGstRate(searchParams.get("gstRate"));
  const [gstRate, setGstRate] = useState(urlGstRate);
  const [gstRateText, setGstRateText] = useState(String(urlGstRate));
  const [gstRateIsPreset, setGstRateIsPreset] = useState(
    () => GST_PRESETS.includes(urlGstRate) // 0/5/12/18 se bahar = Custom
  );
  const [filterOpen, setFilterOpen] = useState(true);

  const { data, isPending, isFetching, refetch } = useQuery({
    queryKey: ["supplier-ledger", id],
    queryFn: () => fetchSupplierLedgerData(supabase, id),
    staleTime: 30_000,
    enabled: validId,
  });

  const supplier = data?.supplier ?? null;
  const firm: SupplierLedgerFirm = data?.firm ?? {
    name: "V-Technologies",
    address: "",
    contact: "",
    email: "",
    gstin: "",
    logo: "",
  };
  const entries = useMemo(() => data?.entries ?? [], [data?.entries]);

  const summary = useMemo(() => summariseLedger(entries, { from, to }), [entries, from, to]);
  const allSummary = useMemo(() => summariseLedger(entries), [entries]);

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
  const filteredSummary = useMemo(() => summariseLedger(filtered), [filtered]);
  const rows = useMemo(() => displayLedgerRows(filtered), [filtered]);

  const isFiltered = Boolean(
    from ||
    to ||
    types.length > 0 ||
    (poStatus && poStatus !== "all") ||
    (paymentMode && paymentMode !== "all") ||
    search.trim() ||
    minAmount ||
    maxAmount ||
    onlyUnpriced
  );

  const periodDebit = rows.reduce((s, e) => s + e.debit, 0);
  const periodCredit = rows.reduce((s, e) => s + e.credit, 0);
  const periodInfo = rows.reduce((s, e) => s + (e.informational ? e.amount : 0), 0);

  const closing = summary.closing;
  const balanceType = closing > 0.005 ? "payable" : closing < -0.005 ? "advance" : "settled";

  // GST base bhi active filters (date/type/status/search) ko follow kare,
  // warna table filtered hota tha par GST summary purane totals dikhata tha.
  const gstBase = round2(
    filtered.reduce(
      (sum, entry) => (entry.type === "purchase" && !entry.informational ? sum + entry.debit : sum),
      0
    )
  );
  const gstAmount = round2((gstBase * gstRate) / 100);
  const cgstAmount = round2(gstAmount / 2);
  const sgstAmount = round2(gstAmount - cgstAmount);
  const gstTotal = round2(gstBase + gstAmount);

  const filterLabel = [
    from || to ? `${from ? fmtDate(from) : "start"} — ${to ? fmtDate(to) : "today"}` : "",
    types.length > 0 ? types.map((t) => TYPE_META[t].label).join(", ") : "",
    poStatus !== "all" ? `PO: ${PO_STATUS_LABEL[poStatus] || poStatus}` : "",
    paymentMode !== "all" ? `Mode: ${paymentMode}` : "",
    search.trim() ? `Search: ${search.trim()}` : "",
    minAmount ? `Min: ${inr(Number(minAmount))}` : "",
    maxAmount ? `Max: ${inr(Number(maxAmount))}` : "",
    onlyUnpriced ? "Only unpriced" : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const supplierName = supplier?.name || `Supplier #${id}`;

  const toggleType = (type: SupplierLedgerEntryType) =>
    setTypes((prev) => (prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]));

  const applyFilters = () => {
    if (from && to && from > to) {
      toast.error("'From' date, 'To' date se pehle hona chahiye!");
      return;
    }
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    if (types.length > 0) q.set("types", types.join(","));
    if (poStatus && poStatus !== "all") q.set("poStatus", poStatus);
    if (paymentMode && paymentMode !== "all") q.set("paymentMode", paymentMode);
    if (search.trim()) q.set("search", search.trim());
    if (minAmount) q.set("min", minAmount);
    if (maxAmount) q.set("max", maxAmount);
    if (onlyUnpriced) q.set("unpriced", "1");
    if (gstMode === "gst") {
      const parsed = gstRateText.trim() === "" ? NaN : Number(gstRateText);
      if (!Number.isFinite(parsed) || parsed < GST_RATE_MIN || parsed > GST_RATE_MAX) {
        toast.error(`GST rate ${GST_RATE_MIN}% se ${GST_RATE_MAX}% ke beech hona chahiye!`);
        return;
      }
      const finalRate = round2(parsed);
      setGstRate(finalRate);
      setGstRateText(String(finalRate));
      q.set("gst", "gst");
      q.set("gstRate", String(finalRate));
    }
    const qs = q.toString();
    router.replace(`/suppliers/${id}/ledger-print${qs ? `?${qs}` : ""}`, { scroll: false });
    setFilterOpen(false);
  };

  const clearFilters = () => {
    setFrom("");
    setTo("");
    setTypes([]);
    setPoStatus("all");
    setPaymentMode("all");
    setSearch("");
    setMinAmount("");
    setMaxAmount("");
    setOnlyUnpriced(false);
    setGstMode("non_gst");
    setGstRate(GST_RATE_DEFAULT);
    setGstRateText(String(GST_RATE_DEFAULT));
    setGstRateIsPreset(true);
    router.replace(`/suppliers/${id}/ledger-print`, { scroll: false });
    setFilterOpen(false);
  };

  const quickDate = (type: "7d" | "30d" | "thisMonth" | "lastMonth") => {
    if (type === "7d") {
      setFrom(minusDaysIST(6));
      setTo(todayIST());
      return;
    }
    if (type === "30d") {
      setFrom(minusDaysIST(29));
      setTo(todayIST());
      return;
    }
    if (type === "thisMonth") {
      setFrom(startOfMonthIST());
      setTo(todayIST());
      return;
    }
    const range = lastMonthRange();
    setFrom(range.from);
    setTo(range.to);
  };

  const handlePrint = () => {
    const el = document.getElementById("supplier-ledger-statement");
    if (!el) return;

    const cleanName = supplierName.replace(/[^a-zA-Z0-9]/g, "_");
    const win = window.open(
      "",
      `Supplier_Ledger_${cleanName}`,
      "width=980,height=760,scrollbars=yes"
    );
    if (!win) {
      toast.warning("Popup blocked! Browser settings mein popup allow karo.");
      return;
    }

    win.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Supplier_Ledger_${cleanName}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: Arial, sans-serif; font-size: 13px; color: #1f2937; background: #fff; padding: 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
    th, td { padding: 5px 6px; border: 1px solid #d1d5db; vertical-align: top; }
    thead tr { background: #001f3f !important; color: #fff !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    tfoot tr { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    tr { page-break-inside: avoid; }
    @page { margin: 1.2cm; size: A4 portrait; }
    @media print {
      body { padding: 0; }
      thead { display: table-header-group; }
      tfoot { display: table-row-group; }
      /* Content must never be clipped: balance column last me hai. */
      .ledger-table-wrap { overflow: visible !important; }
      table { width: 100% !important; table-layout: fixed !important; }
      th, td {
        white-space: normal !important;
        word-break: break-word !important;
        overflow-wrap: anywhere !important;
      }
      /* Type badge inline-block hai aur nowrap hota hai — print me
         "Freight · supplier paid" Reference column par overlap karta tha. */
      .ledger-type-badge {
        white-space: normal !important;
        word-break: break-word !important;
        overflow-wrap: anywhere !important;
      }
      th { font-size: 8px !important; padding: 4px 3px !important; }
      td { font-size: 8.5px !important; padding: 3px 3px !important; }
      th:nth-child(1) { width: 4%; }
      th:nth-child(2) { width: 9%; }
      th:nth-child(3) { width: 10%; }
      th:nth-child(4) { width: 11%; }
      th:nth-child(5) { width: 25%; }
      th:nth-child(6) { width: 10%; }
      th:nth-child(7) { width: 10%; }
      th:nth-child(8) { width: 10%; }
      th:nth-child(9) { width: 11%; }
    }
  </style>
</head>
<body>
${el.innerHTML}
</body>
</html>`);

    win.document.close();
    win.focus();
    win.onload = () => {
      win.print();
      win.onafterprint = () => win.close();
    };
    setTimeout(() => {
      if (win && !win.closed) {
        win.print();
        win.onafterprint = () => win.close();
      }
    }, 800);
  };

  if (!validId) {
    return (
      <div className="theme-body" style={{ minHeight: "100vh", padding: 24 }}>
        <div className="theme-panel" style={{ padding: 24, borderRadius: 8 }}>
          <p style={{ fontWeight: 700 }}>Supplier id valid nahi hai.</p>
          <button
            onClick={() => router.push("/suppliers")}
            className="theme-card"
            style={{ marginTop: 12, padding: "6px 14px", borderRadius: 6, cursor: "pointer" }}
          >
            Back to Suppliers
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="theme-body"
      style={{ minHeight: "100vh", fontFamily: "Arial,sans-serif", fontSize: 13 }}
    >
      {/* ── SCREEN TOOLBAR ───────────────────────────────────────────────── */}
      <div className="no-print theme-panel" style={{ borderBottom: "1px solid #e5e7eb" }}>
        <div style={{ maxWidth: 1120, margin: "0 auto", padding: "10px 14px" }}>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3">
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <button
                onClick={() => router.push(`/suppliers/${id}/ledger`)}
                className="theme-card"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "6px 12px",
                  borderRadius: 6,
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                <X size={14} /> Close
              </button>
              <span className="theme-heading" style={{ fontWeight: 800, fontSize: 15 }}>
                {supplierName} · Ledger Print
              </span>
              <span
                style={{
                  padding: "2px 8px",
                  borderRadius: 999,
                  fontSize: 9,
                  fontWeight: 800,
                  textTransform: "uppercase",
                  letterSpacing: 0.6,
                  background: gstMode === "gst" ? "#fee2e2" : "#e0f2fe",
                  color: gstMode === "gst" ? "#b91c1c" : "#0369a1",
                }}
              >
                {gstMode === "gst" ? "GST" : "Non-GST"}
              </span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <button
                onClick={() => refetch()}
                disabled={isFetching}
                className="theme-card"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "6px 12px",
                  borderRadius: 6,
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 600,
                  opacity: isFetching ? 0.6 : 1,
                }}
              >
                Refresh
              </button>
              <button
                onClick={() => setFilterOpen((v) => !v)}
                className={isFiltered ? "bg-blue-600 !text-white" : "theme-card theme-heading"}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "6px 14px",
                  borderRadius: 6,
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                <Filter size={13} />
                Filters {isFiltered ? "(On)" : ""}
                {filterOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
              <button
                onClick={handlePrint}
                disabled={isPending || !supplier}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "6px 18px",
                  background: "linear-gradient(135deg,#667eea,#764ba2)",
                  color: "#fff",
                  border: "none",
                  borderRadius: 6,
                  cursor: isPending || !supplier ? "not-allowed" : "pointer",
                  fontSize: 12,
                  fontWeight: 700,
                  boxShadow: "0 2px 8px rgba(102,126,234,0.4)",
                  opacity: isPending || !supplier ? 0.6 : 1,
                }}
              >
                <Printer size={14} /> Print Statement
              </button>
            </div>
          </div>

          {/* ── FILTERS ─────────────────────────────────────────────────── */}
          {filterOpen && (
            <div className="theme-panel-2" style={{ marginTop: 12, padding: 14, borderRadius: 8 }}>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Date range */}
                <div>
                  <div
                    className="theme-heading"
                    style={{ fontWeight: 700, fontSize: 12, marginBottom: 8 }}
                  >
                    Date Range
                  </div>
                  <div
                    style={{
                      display: "flex",
                      gap: 8,
                      alignItems: "center",
                      marginBottom: 8,
                      flexWrap: "wrap",
                    }}
                  >
                    <input
                      type="date"
                      value={from}
                      onChange={(e) => setFrom(e.target.value)}
                      className="theme-input"
                      style={{
                        flex: "1 1 0",
                        minWidth: 0,
                        padding: "6px 10px",
                        borderRadius: 6,
                        fontSize: 12,
                        colorScheme: "light dark",
                      }}
                    />
                    <span className="text-muted" style={{ fontWeight: 700 }}>
                      to
                    </span>
                    <input
                      type="date"
                      value={to}
                      onChange={(e) => setTo(e.target.value)}
                      min={from || undefined}
                      className="theme-input"
                      style={{
                        flex: "1 1 0",
                        minWidth: 0,
                        padding: "6px 10px",
                        borderRadius: 6,
                        fontSize: 12,
                        colorScheme: "light dark",
                      }}
                    />
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {(
                      [
                        { label: "7 Days", t: "7d" },
                        { label: "30 Days", t: "30d" },
                        { label: "This Month", t: "thisMonth" },
                        { label: "Last Month", t: "lastMonth" },
                      ] as const
                    ).map((q) => (
                      <button
                        key={q.t}
                        onClick={() => quickDate(q.t)}
                        className="theme-card text-blue-500 border border-blue-500/30"
                        style={{
                          padding: "3px 8px",
                          fontSize: 11,
                          borderRadius: 4,
                          cursor: "pointer",
                        }}
                      >
                        {q.label}
                      </button>
                    ))}
                    <button
                      onClick={() => {
                        setFrom("");
                        setTo("");
                      }}
                      className="theme-card theme-heading"
                      style={{
                        padding: "3px 8px",
                        fontSize: 11,
                        borderRadius: 4,
                        cursor: "pointer",
                      }}
                    >
                      All time
                    </button>
                  </div>
                </div>

                {/* GST format */}
                <div>
                  <div
                    className="theme-heading"
                    style={{ fontWeight: 700, fontSize: 12, marginBottom: 8 }}
                  >
                    Statement Format
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    <button
                      onClick={() => setGstMode("non_gst")}
                      style={{
                        padding: "5px 12px",
                        fontSize: 11,
                        borderRadius: 4,
                        cursor: "pointer",
                        fontWeight: gstMode === "non_gst" ? 800 : 400,
                        border: "1px solid #0369a1",
                        background: gstMode === "non_gst" ? "#0369a1" : "transparent",
                        color: gstMode === "non_gst" ? "#fff" : "#6b7280",
                      }}
                    >
                      Non-GST
                    </button>
                    <button
                      onClick={() => setGstMode("gst")}
                      style={{
                        padding: "5px 12px",
                        fontSize: 11,
                        borderRadius: 4,
                        cursor: "pointer",
                        fontWeight: gstMode === "gst" ? 800 : 400,
                        border: "1px solid #b91c1c",
                        background: gstMode === "gst" ? "#b91c1c" : "transparent",
                        color: gstMode === "gst" ? "#fff" : "#6b7280",
                      }}
                    >
                      GST
                    </button>
                    {gstMode === "gst" && (
                      <label
                        style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}
                      >
                        <span className="text-muted" style={{ fontSize: 11 }}>
                          Rate
                        </span>
                        <select
                          value={gstRateIsPreset ? String(gstRate) : "custom"}
                          onChange={(e) => {
                            if (e.target.value === "custom") {
                              setGstRateIsPreset(false);
                              setGstRateText(String(gstRate));
                              return;
                            }
                            const rate = Number(e.target.value);
                            setGstRateIsPreset(true);
                            setGstRate(rate);
                            setGstRateText(String(rate));
                          }}
                          className="theme-input"
                          style={{ padding: "5px 8px", borderRadius: 4, fontSize: 12 }}
                        >
                          {GST_PRESETS.map((r) => (
                            <option key={r} value={r}>
                              {r}%
                            </option>
                          ))}
                          <option value="custom">Custom…</option>
                        </select>
                        {!gstRateIsPreset && (
                          <>
                            <input
                              type="number"
                              min={GST_RATE_MIN}
                              max={GST_RATE_MAX}
                              step={0.01}
                              inputMode="decimal"
                              value={gstRateText}
                              onChange={(e) => {
                                const text = e.target.value;
                                setGstRateText(text);
                                const rate = Number(text);
                                if (
                                  text.trim() !== "" &&
                                  Number.isFinite(rate) &&
                                  rate >= GST_RATE_MIN &&
                                  rate <= GST_RATE_MAX
                                ) {
                                  setGstRate(round2(rate));
                                }
                              }}
                              placeholder="e.g. 7.5"
                              aria-label="Custom GST rate percent"
                              className="theme-input"
                              style={{
                                width: 82,
                                padding: "5px 8px",
                                borderRadius: 4,
                                fontSize: 12,
                              }}
                            />
                            <span className="text-muted" style={{ fontSize: 11 }}>
                              %
                            </span>
                          </>
                        )}
                      </label>
                    )}
                  </div>
                  <p className="text-muted" style={{ fontSize: 10, marginTop: 8 }}>
                    GST format mein firm/supplier GSTIN aur product HSN print hota hai. Rate preset
                    (0/5/12/18%) ya Custom me manual rate (0–100%) bhar sakte hain. GST tax summary
                    estimate hai — ledger due actual PO/payment amounts par based hai.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-3">
                <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <span className="text-muted" style={{ fontSize: 10, fontWeight: 700 }}>
                    PO status
                  </span>
                  <select
                    value={poStatus}
                    onChange={(e) => setPoStatus(e.target.value)}
                    className="theme-input"
                    style={{ padding: "6px 8px", borderRadius: 6, fontSize: 12 }}
                  >
                    {PO_STATUS_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <span className="text-muted" style={{ fontSize: 10, fontWeight: 700 }}>
                    Payment mode
                  </span>
                  <select
                    value={paymentMode}
                    onChange={(e) => setPaymentMode(e.target.value)}
                    className="theme-input"
                    style={{ padding: "6px 8px", borderRadius: 6, fontSize: 12 }}
                  >
                    <option value="all">All modes</option>
                    {PAYMENT_MODES.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <span className="text-muted" style={{ fontSize: 10, fontWeight: 700 }}>
                    Min amount
                  </span>
                  <input
                    type="number"
                    min={0}
                    inputMode="decimal"
                    value={minAmount}
                    onChange={(e) => setMinAmount(e.target.value)}
                    placeholder="0"
                    className="theme-input"
                    style={{ padding: "6px 8px", borderRadius: 6, fontSize: 12 }}
                  />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <span className="text-muted" style={{ fontSize: 10, fontWeight: 700 }}>
                    Max amount
                  </span>
                  <input
                    type="number"
                    min={0}
                    inputMode="decimal"
                    value={maxAmount}
                    onChange={(e) => setMaxAmount(e.target.value)}
                    placeholder="Any"
                    className="theme-input"
                    style={{ padding: "6px 8px", borderRadius: 6, fontSize: 12 }}
                  />
                </label>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 12 }}>
                <span className="text-muted" style={{ fontSize: 10, fontWeight: 800 }}>
                  Type
                </span>
                {TYPE_OPTIONS.map((t) => (
                  <button
                    key={t.value}
                    onClick={() => toggleType(t.value)}
                    style={{
                      padding: "3px 10px",
                      fontSize: 11,
                      borderRadius: 4,
                      cursor: "pointer",
                      fontWeight: types.includes(t.value) ? 700 : 400,
                      border: "1px solid #6b7280",
                      background: types.includes(t.value) ? "#374151" : "transparent",
                      color: types.includes(t.value) ? "#fff" : "#6b7280",
                    }}
                  >
                    {t.label}
                  </button>
                ))}
                <label
                  style={{
                    marginLeft: 4,
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 11,
                    fontWeight: 700,
                    color: "#b45309",
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={onlyUnpriced}
                    onChange={(e) => setOnlyUnpriced(e.target.checked)}
                    style={{ accentColor: "#f59e0b" }}
                  />
                  Only unpriced
                </label>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search PO code, product, note, mode…"
                  className="theme-input"
                  style={{
                    flex: "1 1 240px",
                    padding: "7px 10px",
                    borderRadius: 6,
                    fontSize: 12,
                  }}
                />
                <div style={{ display: "flex", gap: 8, marginLeft: "auto" }}>
                  <button
                    onClick={clearFilters}
                    className="theme-card theme-heading"
                    style={{
                      padding: "7px 16px",
                      borderRadius: 6,
                      cursor: "pointer",
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    Clear All
                  </button>
                  <button
                    onClick={applyFilters}
                    style={{
                      padding: "7px 20px",
                      background: "#001f3f",
                      color: "#fff",
                      border: "none",
                      borderRadius: 6,
                      cursor: "pointer",
                      fontSize: 12,
                      fontWeight: 700,
                    }}
                  >
                    Apply Filters
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── STATEMENT (screen + print) ───────────────────────────────────── */}
      <div
        id="supplier-ledger-statement"
        style={{
          maxWidth: 1120,
          margin: "16px auto",
          padding: "14px",
          background: "#fff",
          color: "#1f2937",
          borderRadius: 8,
          boxShadow: "0 0 20px rgba(0,0,0,0.12)",
        }}
      >
        {isPending ? (
          <div style={{ padding: 48, textAlign: "center", color: "#6b7280" }}>
            Loading supplier ledger…
          </div>
        ) : !supplier ? (
          <div style={{ padding: 48, textAlign: "center", color: "#6b7280" }}>
            Supplier nahi mila (delete ho gaya ho sakta hai).
          </div>
        ) : (
          <>
            <StatementHeader
              firm={firm}
              supplier={supplier}
              gstMode={gstMode}
              from={from}
              to={to}
              filterLabel={filterLabel}
            />

            <SupplierBalanceBox
              supplier={supplier}
              closing={closing}
              balanceType={balanceType}
              unpricedCount={summary.unpricedCount}
              gstMode={gstMode}
            />

            {summary.unpricedCount > 0 && (
              <div
                style={{
                  display: "flex",
                  gap: 8,
                  alignItems: "flex-start",
                  border: "1px solid #f59e0b",
                  background: "#fffbeb",
                  color: "#92400e",
                  borderRadius: 6,
                  padding: "8px 10px",
                  marginBottom: 12,
                  fontSize: 11,
                }}
              >
                <AlertTriangle size={14} style={{ marginTop: 1, flexShrink: 0 }} />
                <div>
                  <div style={{ fontWeight: 800 }}>
                    {summary.unpricedCount} received PO unpriced{" "}
                    {summary.unpricedCount === 1 ? "hai" : "hain"} — due ₹0 dikh raha hai.
                  </div>
                  <div style={tiny}>
                    PO khol kar “Enter Invoice Price” se purchase price daalo, tab due sahi post
                    hoga.
                  </div>
                </div>
              </div>
            )}

            <SummaryGrid
              title="Overall Account Summary (All Time)"
              items={[
                { label: "Total Purchases", value: inr(allSummary.purchases), color: "#b91c1c" },
                {
                  label: "Supplier Freight",
                  value: inr(allSummary.freight),
                  color: "#b45309",
                },
                { label: "Total Payments", value: inr(allSummary.payments), color: "#15803d" },
                {
                  label: "Closing Due",
                  value: inr(allSummary.closing),
                  color: allSummary.closing > 0 ? "#b91c1c" : "#15803d",
                },
                {
                  label: "Freight Paid By Us (Info)",
                  value: inr(allSummary.directFreight),
                  color: "#0369a1",
                },
                {
                  label: "Unpriced POs",
                  value: String(allSummary.unpricedCount),
                  color: allSummary.unpricedCount > 0 ? "#b45309" : "#6b7280",
                },
              ]}
            />

            {isFiltered && (
              <SummaryGrid
                title="Display Period Summary"
                items={[
                  { label: "Opening", value: inr(summary.opening), color: "#6b7280" },
                  {
                    label: "Purchases",
                    value: inr(filteredSummary.purchases),
                    color: "#b91c1c",
                  },
                  {
                    label: "Supplier Freight",
                    value: inr(filteredSummary.freight),
                    color: "#b45309",
                  },
                  { label: "Payments", value: inr(filteredSummary.payments), color: "#15803d" },
                  {
                    label: "Closing Due",
                    value: inr(summary.closing),
                    color: summary.closing > 0 ? "#b91c1c" : "#15803d",
                  },
                  {
                    label: "Freight Paid By Us (Info)",
                    value: inr(filteredSummary.directFreight),
                    color: "#0369a1",
                  },
                ]}
              />
            )}

            {gstMode === "gst" && (
              <div
                style={{
                  border: "1px solid #fecaca",
                  background: "#fef2f2",
                  borderRadius: 6,
                  padding: "10px 12px",
                  marginBottom: 14,
                }}
              >
                <div
                  style={{
                    fontSize: 11,
                    fontWeight: 800,
                    color: "#991b1b",
                    textTransform: "uppercase",
                    letterSpacing: 0.5,
                    marginBottom: 6,
                  }}
                >
                  GST Summary {isFiltered ? "(Filtered)" : "(All Time)"} — {gstRate}%
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                    gap: 6,
                    fontSize: 11,
                  }}
                >
                  <div>
                    <span style={muted}>Taxable Purchases: </span>
                    <b>{inr(gstBase)}</b>
                  </div>
                  <div>
                    <span style={muted}>CGST @ {gstRate / 2}%: </span>
                    <b>{inr(cgstAmount)}</b>
                  </div>
                  <div>
                    <span style={muted}>SGST @ {gstRate / 2}%: </span>
                    <b>{inr(sgstAmount)}</b>
                  </div>
                  <div>
                    <span style={muted}>Total GST: </span>
                    <b>{inr(gstAmount)}</b>
                  </div>
                  <div>
                    <span style={muted}>GST-Inclusive Purchases: </span>
                    <b>{inr(gstTotal)}</b>
                  </div>
                  <div>
                    <span style={muted}>Firm GSTIN: </span>
                    <b>{firm.gstin || "—"}</b>
                  </div>
                  <div>
                    <span style={muted}>Supplier GSTIN: </span>
                    <b>{supplier.gstin || "—"}</b>
                  </div>
                </div>
                <div style={{ ...tiny, ...muted, marginTop: 6 }}>
                  GST estimate: PO/invoice amount ko taxable value maan kar {gstRate}% lagaya gaya
                  hai. Actual supplier tax invoice se verify karein. Ledger due/settlement actual
                  PO/payment amounts par based hai — GST summary balance ko change nahi karta.
                </div>
              </div>
            )}

            <div className="ledger-table-wrap" style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 10.5 }}>
                <thead>
                  <tr style={{ background: "#001f3f", color: "#fff" }}>
                    {[
                      "#",
                      "Date",
                      "Type",
                      "Reference",
                      "Description / Products",
                      "Status / Mode",
                      "Debit (Dr)",
                      "Credit (Cr)",
                      "Balance",
                    ].map((h, i) => (
                      <th
                        key={h}
                        style={{
                          padding: "7px 6px",
                          fontSize: 9.5,
                          fontWeight: 700,
                          textTransform: "uppercase",
                          textAlign: i >= 6 ? "right" : i === 0 ? "center" : "left",
                          border: "1px solid rgba(255,255,255,0.2)",
                          letterSpacing: 0.4,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {from && (
                    <tr style={{ background: "#eef2ff" }}>
                      <td style={tdCenter}>—</td>
                      <td style={tdNowrap}>{fmtDateShort(from)}</td>
                      <td style={{ ...td, fontWeight: 700 }}>Opening</td>
                      <td style={td}>—</td>
                      <td style={td}>Balance brought forward</td>
                      <td style={td}>—</td>
                      <td style={tdRight}>{summary.opening > 0 ? inr(summary.opening) : "—"}</td>
                      <td style={tdRight}>
                        {summary.opening < 0 ? inr(Math.abs(summary.opening)) : "—"}
                      </td>
                      <td style={{ ...tdRight, fontWeight: 800 }}>
                        {inr(summary.opening)}
                        <span style={{ fontSize: 9, marginLeft: 2 }}>
                          {summary.opening > 0.005 ? "Dr" : summary.opening < -0.005 ? "Cr" : ""}
                        </span>
                      </td>
                    </tr>
                  )}

                  {rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={9}
                        style={{ ...td, textAlign: "center", padding: 24, color: "#6b7280" }}
                      >
                        <AlertTriangle
                          size={18}
                          style={{ verticalAlign: "middle", marginRight: 8, color: "#f59e0b" }}
                        />
                        No records found with current filters
                      </td>
                    </tr>
                  ) : (
                    rows.map((entry, index) => (
                      <LedgerRow key={entry.id} entry={entry} index={index + 1} gstMode={gstMode} />
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr style={{ background: "#f3f4f6", fontWeight: 700 }}>
                    <td colSpan={6} style={{ ...td, textAlign: "right" }}>
                      Period totals (filtered rows):
                    </td>
                    <td style={{ ...tdRight, color: "#b91c1c" }}>{inr(periodDebit)}</td>
                    <td style={{ ...tdRight, color: "#15803d" }}>{inr(periodCredit)}</td>
                    <td style={tdRight}>—</td>
                  </tr>
                  {periodInfo > 0.005 && (
                    <tr style={{ background: "#f8fafc" }}>
                      <td colSpan={9} style={{ ...td, fontSize: 10, color: "#64748b" }}>
                        Info only (not in due): {inr(periodInfo)} — includes freight paid by us and
                        cancelled PO amounts shown for history.
                      </td>
                    </tr>
                  )}
                  <tr style={{ background: "#001f3f", color: "#fff", fontWeight: 700 }}>
                    <td colSpan={8} style={{ ...td, textAlign: "right", fontSize: 12 }}>
                      CLOSING BALANCE (period end):
                    </td>
                    <td
                      style={{
                        ...tdRight,
                        fontSize: 14,
                        color:
                          closing > 0.005 ? "#fecaca" : closing < -0.005 ? "#bbf7d0" : "#e5e7eb",
                      }}
                    >
                      {inr(closing)}
                      <span style={{ fontSize: 10, marginLeft: 4 }}>
                        {closing > 0.005 ? "Dr" : closing < -0.005 ? "Cr" : "Settled"}
                      </span>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div style={{ ...tiny, ...muted, marginTop: 8 }}>
              Debit = supplier ko payable (purchase + supplier-paid freight). Credit = payment.
              Cancelled PO history me rehta hai par balance impact 0. Freight paid by us due me nahi
              — sirf information.
            </div>

            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "space-between",
                gap: 16,
                marginTop: 34,
                paddingTop: 12,
              }}
            >
              <div style={{ width: "100%", maxWidth: 220, textAlign: "center" }}>
                <div
                  style={{
                    borderTop: "1.5px solid #333",
                    paddingTop: 6,
                    fontSize: 11,
                    color: "#555",
                    fontWeight: 600,
                  }}
                >
                  Supplier Signature / Stamp
                </div>
              </div>
              <div style={{ width: "100%", maxWidth: 220, textAlign: "center" }}>
                <div
                  style={{
                    borderTop: "1.5px solid #333",
                    paddingTop: 6,
                    fontSize: 11,
                    color: "#555",
                    fontWeight: 600,
                  }}
                >
                  Authorized Signatory
                </div>
              </div>
            </div>

            <div
              style={{
                marginTop: 18,
                borderTop: "1px solid #e5e7eb",
                paddingTop: 8,
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "space-between",
                gap: 8,
                fontSize: 10,
                color: "#9ca3af",
              }}
            >
              <span>
                Generated: {fmtDate(todayIST())} — {firm.name}
              </span>
              <span>
                {from || to
                  ? `${from ? fmtDate(from) : "start"} – ${to ? fmtDate(to) : "today"}`
                  : "All Time"}
              </span>
            </div>
          </>
        )}
      </div>

      {/* ── PRINT STYLES (Ctrl+P fallback) ───────────────────────────────── */}
      <style>{`
        @media print {
          .no-print { display: none !important; }
          body, html { background: #fff !important; }
          #supplier-ledger-statement {
            box-shadow: none !important;
            border: none !important;
            margin: 0 !important;
            max-width: 100% !important;
            padding: 0 !important;
          }
          /* Last column Balance hai — global print CSS use hide karta hai,
             isliye statement ke andar use force-visible rakho. */
          #supplier-ledger-statement th:last-child,
          #supplier-ledger-statement td:last-child {
            display: table-cell !important;
          }
          #supplier-ledger-statement .ledger-table-wrap {
            overflow: visible !important;
          }
          #supplier-ledger-statement table {
            width: 100% !important;
            table-layout: fixed !important;
            page-break-inside: auto;
          }
          #supplier-ledger-statement th,
          #supplier-ledger-statement td {
            white-space: normal !important;
            word-break: break-word !important;
            overflow-wrap: anywhere !important;
          }
          #supplier-ledger-statement th {
            font-size: 8px !important;
            padding: 4px 3px !important;
          }
          #supplier-ledger-statement td {
            font-size: 8.5px !important;
            padding: 3px 3px !important;
          }
          #supplier-ledger-statement th:nth-child(1) { width: 4%; }
          #supplier-ledger-statement th:nth-child(2) { width: 9%; }
          #supplier-ledger-statement th:nth-child(3) { width: 10%; }
          #supplier-ledger-statement th:nth-child(4) { width: 11%; }
          #supplier-ledger-statement th:nth-child(5) { width: 25%; }
          #supplier-ledger-statement th:nth-child(6) { width: 10%; }
          #supplier-ledger-statement th:nth-child(7) { width: 10%; }
          #supplier-ledger-statement th:nth-child(8) { width: 10%; }
          #supplier-ledger-statement th:nth-child(9) { width: 11%; }
          tr { page-break-inside: avoid; }
          thead { display: table-header-group; }
          thead tr, tfoot tr { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          @page { margin: 1.2cm; size: A4 portrait; }
        }
      `}</style>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// STATEMENT PIECES
// ─────────────────────────────────────────────────────────────────────────────
function StatementHeader({
  firm,
  supplier,
  gstMode,
  from,
  to,
  filterLabel,
}: {
  firm: SupplierLedgerFirm;
  supplier: SupplierLedgerSupplier;
  gstMode: "gst" | "non_gst";
  from: string;
  to: string;
  filterLabel: string;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "space-between",
        alignItems: "flex-start",
        gap: 12,
        paddingBottom: 10,
        borderBottom: "3px solid #001f3f",
        marginBottom: 12,
      }}
    >
      <div>
        {firm.logo ? (
          /* eslint-disable-next-line @next/next/no-img-element -- print layout uses dynamic firm logo URL */
          <img
            src={firm.logo}
            alt="Logo"
            style={{ maxHeight: 54, maxWidth: 160, objectFit: "contain", marginBottom: 4 }}
          />
        ) : null}
        <div
          style={{
            fontSize: 22,
            fontWeight: 900,
            color: "#001f3f",
            textTransform: "uppercase",
            letterSpacing: 1,
          }}
        >
          {firm.name}
        </div>
        {firm.address && <div style={{ ...tiny, ...muted }}>{firm.address}</div>}
        {firm.contact && <div style={{ ...tiny, ...muted }}>Phone: {firm.contact}</div>}
        {firm.email && <div style={{ ...tiny, ...muted }}>Email: {firm.email}</div>}
        {gstMode === "gst" && firm.gstin && (
          <div style={{ ...tiny, marginTop: 2, fontWeight: 700, color: "#374151" }}>
            GSTIN: {firm.gstin}
          </div>
        )}
      </div>
      <div style={{ textAlign: "right" }}>
        <div style={{ fontSize: 24, fontWeight: 900, letterSpacing: 2, color: "#001f3f" }}>
          {gstMode === "gst" ? "SUPPLIER LEDGER — GST" : "SUPPLIER LEDGER"}
        </div>
        <div style={{ ...tiny, ...muted }}>Generated: {fmtDate(todayIST())}</div>
        <div style={{ ...tiny, ...muted }}>
          Period: {from ? fmtDate(from) : "All time"} — {to ? fmtDate(to) : "Today"}
        </div>
        {filterLabel && (
          <div style={{ ...tiny, ...muted, maxWidth: 360, marginLeft: "auto" }}>
            Filters: {filterLabel}
          </div>
        )}
        <div style={{ ...tiny, marginTop: 2, color: "#374151" }}>
          Supplier: <b>{supplier.name}</b>
        </div>
      </div>
    </div>
  );
}

function SupplierBalanceBox({
  supplier,
  closing,
  balanceType,
  unpricedCount,
  gstMode,
}: {
  supplier: SupplierLedgerSupplier;
  closing: number;
  balanceType: "payable" | "advance" | "settled";
  unpricedCount: number;
  gstMode: "gst" | "non_gst";
}) {
  const box =
    balanceType === "payable"
      ? { background: "linear-gradient(135deg,#ffebee,#ffcdd2)", border: "1px solid #ffcdd2" }
      : balanceType === "advance"
        ? { background: "linear-gradient(135deg,#e8f5e9,#c8e6c9)", border: "1px solid #c8e6c9" }
        : { background: "linear-gradient(135deg,#f5f5f5,#e0e0e0)", border: "1px solid #e0e0e0" };

  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "space-between",
        alignItems: "flex-start",
        gap: 14,
        marginBottom: 14,
      }}
    >
      <div style={{ minWidth: 280, flex: "1 1 320px" }}>
        <div
          style={{
            ...tiny,
            ...muted,
            textTransform: "uppercase",
            letterSpacing: 0.6,
            fontWeight: 700,
          }}
        >
          Supplier / Account
        </div>
        <div style={{ fontSize: 18, fontWeight: 900, color: "#001f3f", marginTop: 2 }}>
          {supplier.name}
        </div>
        {supplier.contact && (
          <div style={{ ...tiny, ...muted, marginTop: 2 }}>Phone: {supplier.contact}</div>
        )}
        {supplier.email && <div style={{ ...tiny, ...muted }}>Email: {supplier.email}</div>}
        {(supplier.address || supplier.city || supplier.state) && (
          <div style={{ ...tiny, ...muted }}>
            Address: {[supplier.address, supplier.city, supplier.state].filter(Boolean).join(", ")}
          </div>
        )}
        {gstMode === "gst" && (
          <div style={{ ...tiny, ...muted }}>GSTIN: {supplier.gstin || "—"}</div>
        )}
        {(supplier.bank_name || supplier.bank_account) && (
          <div style={{ ...tiny, ...muted }}>
            Bank: {supplier.bank_name || "—"}
            {supplier.bank_account ? ` · ${supplier.bank_account}` : ""}
            {supplier.bank_ifsc ? ` · ${supplier.bank_ifsc}` : ""}
          </div>
        )}
        {(supplier.credit_limit != null || supplier.payment_terms) && (
          <div style={{ ...tiny, ...muted }}>
            Terms:{" "}
            {[
              supplier.credit_limit != null
                ? `Credit limit ${inr(Number(supplier.credit_limit))}`
                : "",
              supplier.payment_terms || "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        )}
      </div>

      <div
        style={{
          ...box,
          padding: "12px 14px",
          borderRadius: 8,
          minWidth: 230,
          maxWidth: "100%",
          textAlign: "right",
        }}
      >
        <div
          style={{
            fontSize: 9,
            fontWeight: 700,
            textTransform: "uppercase",
            letterSpacing: 0.8,
            color: "#555",
          }}
        >
          {balanceType === "payable"
            ? "AMOUNT PAYABLE TO SUPPLIER"
            : balanceType === "advance"
              ? "ADVANCE / CREDIT WITH SUPPLIER"
              : unpricedCount > 0
                ? "UNPRICED POS — DUE PENDING"
                : "FULLY SETTLED"}
        </div>
        <div
          style={{
            fontSize: 26,
            fontWeight: 900,
            marginTop: 4,
            color:
              balanceType === "payable"
                ? "#c62828"
                : balanceType === "advance"
                  ? "#2e7d32"
                  : unpricedCount > 0
                    ? "#b45309"
                    : "#616161",
          }}
        >
          {inr(closing)}
        </div>
        <div style={{ fontSize: 9, color: "#777", marginTop: 2 }}>
          {balanceType === "payable"
            ? "Debit balance — supplier ko dena hai"
            : balanceType === "advance"
              ? "Credit balance — supplier ke paas advance hai"
              : unpricedCount > 0
                ? "Price missing — correction ke baad due post hoga"
                : "Account fully settled"}
        </div>
      </div>
    </div>
  );
}

function SummaryGrid({
  title,
  items,
}: {
  title: string;
  items: { label: string; value: string; color: string }[];
}) {
  return (
    <div
      style={{
        border: "1px solid #e5e7eb",
        background: "#f8fafc",
        borderRadius: 6,
        padding: "9px 12px",
        marginBottom: 12,
      }}
    >
      <div
        style={{
          fontSize: 10.5,
          fontWeight: 800,
          color: "#001f3f",
          marginBottom: 6,
          textTransform: "uppercase",
          letterSpacing: 0.4,
        }}
      >
        {title}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 6 }}>
        {items.map((item) => (
          <div key={item.label} style={{ fontSize: 10.5 }}>
            <span style={muted}>{item.label}: </span>
            <strong style={{ color: item.color }}>{item.value}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

function LedgerRow({
  entry,
  index,
  gstMode,
}: {
  entry: SupplierLedgerEntry;
  index: number;
  gstMode: "gst" | "non_gst";
}) {
  const meta = TYPE_META[entry.type];
  const rowBg = entry.informational
    ? "#fafafa"
    : entry.type === "payment"
      ? "#f0fdf4"
      : index % 2 === 0
        ? "#ffffff"
        : "#f8fafc";

  const modeLabel = entry.paymentMode
    ? PAYMENT_MODES.find((m) => m.value === entry.paymentMode)?.label || entry.paymentMode
    : "";

  return (
    <tr style={{ background: rowBg, opacity: entry.informational ? 0.82 : 1 }}>
      <td style={tdCenter}>{index}</td>
      <td style={tdNowrap}>{fmtDateShort(entry.date)}</td>
      <td style={td}>
        <span
          className="ledger-type-badge"
          style={{
            display: "inline-block",
            padding: "2px 6px",
            borderRadius: 3,
            fontSize: 8.5,
            fontWeight: 800,
            textTransform: "uppercase",
            letterSpacing: 0.3,
            background: meta.bg,
            color: meta.color,
            whiteSpace: "nowrap",
          }}
        >
          {meta.label}
        </span>
      </td>
      <td style={{ ...td, fontWeight: 700, whiteSpace: "nowrap" }}>{entry.reference}</td>
      <td style={td}>
        <div style={{ fontWeight: 600 }}>
          {entry.description}
          {entry.unpriced ? (
            <span style={{ color: "#b45309", fontWeight: 800 }}> · price missing</span>
          ) : null}
        </div>
        {entry.notes && <div style={{ ...tiny, ...muted }}>{entry.notes}</div>}
        {(entry.poDate || entry.receivedDate) && (
          <div style={{ ...tiny, ...muted }}>
            {entry.poDate ? `PO placed: ${fmtDate(entry.poDate)}` : ""}
            {entry.poDate && entry.receivedDate ? " · " : ""}
            {entry.receivedDate ? `Received: ${fmtDate(entry.receivedDate)}` : ""}
          </div>
        )}
        {entry.type !== "payment" && entry.informational && entry.amount > 0 && (
          <div style={{ ...tiny, color: "#0369a1", fontWeight: 700 }}>
            Memo: {inr(entry.amount)} (not in due)
          </div>
        )}
        {(entry.items?.length ?? 0) > 0 && (
          <div style={{ marginTop: 4 }}>
            {entry.items?.map((item) => (
              <div
                key={`${entry.id}-${item.productId}`}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: 9.5,
                  color: "#4b5563",
                  borderTop: "1px dotted #e5e7eb",
                  paddingTop: 2,
                  marginTop: 2,
                }}
              >
                <span>
                  {item.name}
                  {gstMode === "gst" && item.hsn ? ` · HSN ${item.hsn}` : ""} —{" "}
                  {item.qtyReceived > 0 ? item.qtyReceived : item.qtyOrdered} × {inr(item.unitCost)}
                </span>
                <span style={{ fontWeight: 700, color: "#111827", whiteSpace: "nowrap" }}>
                  {inr(item.lineTotal)}
                </span>
              </div>
            ))}
          </div>
        )}
      </td>
      <td style={td}>
        {entry.poStatus && (
          <div style={{ ...tiny, fontWeight: 700, color: "#374151" }}>
            {PO_STATUS_LABEL[entry.poStatus] || entry.poStatus}
          </div>
        )}
        {modeLabel && <div style={{ ...tiny, ...muted }}>Mode: {modeLabel}</div>}
        {entry.freightPaidBy && (
          <div style={{ ...tiny, ...muted }}>
            Freight: {entry.freightPaidBy === "supplier" ? "supplier" : "us"}
          </div>
        )}
      </td>
      <td
        style={{
          ...tdRight,
          color: entry.debit > 0 ? "#b91c1c" : "#9ca3af",
          fontWeight: entry.debit > 0 ? 700 : 400,
        }}
      >
        {entry.debit > 0 ? inr(entry.debit) : "—"}
      </td>
      <td
        style={{
          ...tdRight,
          color: entry.credit > 0 ? "#15803d" : "#9ca3af",
          fontWeight: entry.credit > 0 ? 700 : 400,
        }}
      >
        {entry.credit > 0 ? inr(entry.credit) : "—"}
      </td>
      <td
        style={{
          ...tdRight,
          fontWeight: 800,
          color: entry.balance > 0.005 ? "#b91c1c" : entry.balance < -0.005 ? "#15803d" : "#6b7280",
          whiteSpace: "nowrap",
        }}
      >
        {inr(entry.balance)}
        <span style={{ fontSize: 8.5, marginLeft: 2 }}>
          {entry.balance > 0.005 ? "Dr" : entry.balance < -0.005 ? "Cr" : ""}
        </span>
      </td>
    </tr>
  );
}

const td = {
  padding: "5px 6px",
  border: "1px solid #e5e7eb",
  verticalAlign: "top",
  fontSize: 10.5,
} as const;
const tdCenter = { ...td, textAlign: "center" } as const;
const tdRight = { ...td, textAlign: "right" } as const;
const tdNowrap = { ...td, whiteSpace: "nowrap" } as const;

// Keep ReactNode imported for future helper props (typed statement pieces).
export type _StatementNode = ReactNode;
