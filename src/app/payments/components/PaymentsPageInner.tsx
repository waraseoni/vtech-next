"use client";

import type { Client, PaymentAllocationView, PaymentRow } from "@/lib/server-payments";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import AdminPage from "@/app/components/AdminPage";
import { supabase } from "@/lib/supabase";
import { CanWrite } from "@/lib/viewOnly";
import { logActivity } from "@/lib/activity";
import { PAYMENT_MODES, PAYMENT_TYPES } from "@/lib/payment-enums";
import {
  fetchAllocationBills,
  recordPaymentWithAllocations,
} from "@/lib/payment-allocation-client";
import { isPaymentAllocationUiEnabled } from "@/lib/payment-allocation-flag";
import {
  validatePaymentAllocations,
  type BillAllocationOption,
  type PaymentAllocationDraft,
} from "@/lib/payment-allocation";
import PaymentAllocationPicker from "@/app/components/PaymentAllocationPicker";
import AllocationChips from "@/app/components/AllocationChips";
import {
  ChevronLeft,
  ChevronRight,
  IndianRupee,
  Loader2,
  Pencil,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  Trash2,
  X,
  Calendar,
  DollarSign,
} from "lucide-react";
import {
  todayIST,
  formatIST,
  startOfMonthIST,
  endOfMonthIST,
  parseISTDate,
  toISTDatePart,
} from "@/lib/dateUtils";
import { exportToCSV, printTable } from "@/lib/exportUtils";
import SearchableSelect from "@/components/SearchableSelect";
import { toast } from "@/lib/toast";
import { useRole } from "@/lib/useRole";
import { isAdminRole } from "@/lib/requireAdmin";
import { DataTable } from "@/components/ui";

type PaymentForm = {
  id: number | null;
  client_id: string;
  payment_date: string;
  amount: string;
  discount: string;
  payment_mode: string;
  payment_type: string;
  remarks: string;
};

// Step C UI kill-switch (NEXT_PUBLIC_PAYMENT_ALLOCATIONS_UI=0 → purana flow).
const ALLOC_UI = isPaymentAllocationUiEnabled();

const istToday = todayIST();

const fmtMoney = (value: number) =>
  `₹${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (date: string) =>
  formatIST(date.slice(0, 10), { day: "2-digit", month: "short", year: "numeric" });
const paymentCode = (id: number) => `PAY-${id}`;

const isOnAccountRow = (p: PaymentRow) =>
  (p.allocations?.length ?? 0) === 0 && !p.legacyJobId && !p.legacyBillNo && !p.loan_id;
const rowTypeLabel = (p: PaymentRow) => {
  if (p.payment_type) return p.payment_type;
  return isOnAccountRow(p) ? "On Account" : "Full";
};
const rowRefType = (p: PaymentRow): "job" | "sale" | "loan" | "none" => {
  if (p.loan_id) return "loan";
  if ((p.allocations ?? []).some((a) => a.sourceType === "job") || p.legacyJobId) return "job";
  if ((p.allocations ?? []).some((a) => a.sourceType === "sale") || p.legacyBillNo) return "sale";
  return "none";
};
const clientName = (c?: Client | null) =>
  c ? [c.firstname, c.middlename, c.lastname].filter(Boolean).join(" ").trim() : "-";

/**
 * Client-side refresh bhi server seed jaisa shape banata hai — nested relation
 * snake_case me aati hai, chips/picker ko camelCase chahiye.
 */
type RawPaymentRow = PaymentRow & {
  payment_allocations?: Array<{
    source_type: string;
    source_id: number;
    source_code: string | null;
    amount: number | string | null;
  }>;
  job_id?: string | null;
  bill_no?: string | null;
  payment_type?: string | null;
  loan_id?: number | null;
};

function normalizePaymentRow(raw: RawPaymentRow): PaymentRow {
  const allocations: PaymentAllocationView[] = (raw.payment_allocations ?? [])
    .filter(
      (a) =>
        (a.source_type === "job" || a.source_type === "sale") &&
        Number(a.source_id) > 0 &&
        Number(a.amount) > 0
    )
    .map((a) => ({
      sourceType: a.source_type as "job" | "sale",
      sourceId: Number(a.source_id),
      amount: Number(a.amount) || 0,
      sourceCode: a.source_code ?? null,
    }));
  const net = (Number(raw.amount) || 0) + (Number(raw.discount) || 0);
  const allocated = allocations.reduce((sum, a) => sum + a.amount, 0);
  const legacyJobId = raw.job_id ?? null;
  const legacyBillNo = raw.bill_no ?? null;
  const unallocated =
    allocations.length > 0
      ? Math.max(0, Math.round((net - allocated) * 100) / 100)
      : legacyJobId || legacyBillNo
        ? 0
        : Math.round(net * 100) / 100;
  return {
    id: Number(raw.id),
    client_id: Number(raw.client_id),
    payment_date: raw.payment_date ?? "",
    amount: Number(raw.amount) || 0,
    discount: raw.discount == null ? null : Number(raw.discount),
    payment_mode: raw.payment_mode ?? "",
    payment_type: raw.payment_type ?? null,
    loan_id: raw.loan_id == null ? null : Number(raw.loan_id),
    remarks: raw.remarks ?? null,
    allocations,
    unallocated,
    legacyJobId,
    legacyBillNo,
  };
}

/** Allocation na hone par purana job_id/bill_no hi reference chip banata hai. */
function referenceChips(p: PaymentRow): PaymentAllocationView[] {
  if (p.allocations?.length) return p.allocations;
  const code = p.legacyJobId || p.legacyBillNo;
  if (!code) return [];
  return [
    {
      sourceType: p.legacyJobId ? "job" : "sale",
      sourceId: 0,
      sourceCode: code,
      amount: (Number(p.amount) || 0) + (Number(p.discount) || 0),
      label: `${p.legacyJobId ? "Job #" : "Sale "}${code} (legacy)`,
    },
  ];
}

const chipUnallocated = (p: PaymentRow): number | undefined =>
  (p.allocations?.length ?? 0) === 0 && (p.legacyJobId || p.legacyBillNo) ? 0 : p.unallocated;

function getMonthRange(monthOffset: number, baseDate?: string) {
  const d = baseDate ? parseISTDate(baseDate) : new Date();
  d.setMonth(d.getMonth() + monthOffset);
  return { from: startOfMonthIST(d), to: endOfMonthIST(d) };
}

type PaymentsPageProps = {
  initialClients: Client[];
  initialPayments: PaymentRow[];
};

export default function PaymentsPageInner({ initialClients, initialPayments }: PaymentsPageProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const { role } = useRole();
  const isAdmin = isAdminRole(role);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [clients, setClients] = useState<Client[]>(initialClients);
  const [payments, setPayments] = useState<PaymentRow[]>(initialPayments);
  const [search, setSearch] = useState(searchParams.get("q") || "");
  const [clientFilter, setClientFilter] = useState(searchParams.get("client") || "all");
  const [modeFilter, setModeFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [refFilter, setRefFilter] = useState("all");
  const [fromDate, setFromDate] = useState(searchParams.get("from") || istToday);
  const [toDate, setToDate] = useState(searchParams.get("to") || istToday);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<PaymentForm>({
    id: null,
    client_id: "",
    payment_date: istToday,
    amount: "",
    discount: "0",
    payment_mode: "Cash",
    payment_type: "Full",
    remarks: "",
  });
  // Step C: create form ke liye bills + drafts (edit mode untouched).
  const [bills, setBills] = useState<BillAllocationOption[]>([]);
  const [allocations, setAllocations] = useState<PaymentAllocationDraft[]>([]);
  const [billErr, setBillErr] = useState("");
  const billFetchSeq = useRef(0);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptPayment, setReceiptPayment] = useState<PaymentRow | null>(null);
  const [itemsPerPage, setItemsPerPage] = useState(25);
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    const params = new URLSearchParams();
    if (search.trim()) params.set("q", search.trim());
    if (clientFilter !== "all") params.set("client", clientFilter);
    if (fromDate) params.set("from", fromDate);
    if (toDate) params.set("to", toDate);
    const qs = params.toString();
    if (qs !== searchParams.toString()) router.replace(qs ? `?${qs}` : "?", { scroll: false });
  }, [router, searchParams, search, clientFilter, fromDate, toDate]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [{ data: cData, error: cErr }, { data: pData, error: pErr }] = await Promise.all([
        supabase
          .from("client_list")
          .select("id, firstname, middlename, lastname, contact")
          .eq("delete_flag", 0)
          .order("firstname"),
        supabase
          .from("client_payments")
          .select("*, payment_allocations(source_type, source_id, source_code, amount)")
          .order("payment_date", { ascending: false })
          .order("id", { ascending: false })
          .limit(1000),
      ]);
      if (cErr) throw cErr;
      if (pErr) throw pErr;
      setClients((cData || []) as Client[]);
      setPayments(((pData || []) as RawPaymentRow[]).map(normalizePaymentRow));
    } catch (e) {
      console.error(e);
      setErr("Data load failed");
    } finally {
      setLoading(false);
    }
  }, []);

  const resetAllocationUi = useCallback(() => {
    billFetchSeq.current += 1;
    setBills([]);
    setAllocations([]);
    setBillErr("");
  }, []);

  // Client select ke baad hi bills fetch — read-only API, errors non-blocking.
  const loadBills = useCallback(async (clientId: number) => {
    const seq = ++billFetchSeq.current;
    try {
      const list = await fetchAllocationBills(clientId);
      if (seq !== billFetchSeq.current) return;
      setBills(list);
      setBillErr("");
    } catch (e) {
      if (seq !== billFetchSeq.current) return;
      setBills([]);
      setBillErr(e instanceof Error ? e.message : "Bills load nahi ho paye");
    }
  }, []);

  const clientMap = useMemo(() => {
    const m = new Map<number, Client>();
    clients.forEach((c) => m.set(c.id, c));
    return m;
  }, [clients]);

  const filtered = useMemo(() => {
    return payments.filter((p) => {
      const pd = p.payment_date.slice(0, 10);
      if (fromDate && pd < fromDate) return false;
      if (toDate && pd > toDate) return false;
      if (clientFilter !== "all" && p.client_id !== Number(clientFilter)) return false;
      if (modeFilter !== "all" && p.payment_mode !== modeFilter) return false;
      if (typeFilter !== "all" && rowTypeLabel(p) !== typeFilter) return false;
      if (refFilter !== "all" && rowRefType(p) !== refFilter) return false;
      if (!search.trim()) return true;
      const term = search.toLowerCase();
      const cn = clientName(clientMap.get(p.client_id));
      return (
        paymentCode(p.id).includes(term) ||
        cn.toLowerCase().includes(term) ||
        (p.payment_mode || "").toLowerCase().includes(term)
      );
    });
  }, [
    payments,
    fromDate,
    toDate,
    clientFilter,
    modeFilter,
    typeFilter,
    refFilter,
    search,
    clientMap,
  ]);

  const totalPages = itemsPerPage === -1 ? 1 : Math.ceil(filtered.length / itemsPerPage);
  const paginated = useMemo(
    () =>
      itemsPerPage === -1
        ? filtered
        : filtered.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage),
    [filtered, currentPage, itemsPerPage]
  );
  const handleItemsPerPage = (val: number) => {
    setItemsPerPage(val);
    setCurrentPage(1);
  };

  const totals = useMemo(
    () =>
      filtered.reduce(
        (a, p) => ({ amount: a.amount + p.amount, discount: a.discount + (p.discount || 0) }),
        { amount: 0, discount: 0 }
      ),
    [filtered]
  );

  const openCreate = () => {
    setForm({
      id: null,
      client_id: "",
      payment_date: istToday,
      amount: "",
      discount: "0",
      payment_mode: "Cash",
      payment_type: "Full",
      remarks: "",
    });
    resetAllocationUi();
    setModalOpen(true);
  };
  const openEdit = (p: PaymentRow) => {
    setForm({
      id: p.id,
      client_id: String(p.client_id),
      payment_date: p.payment_date.slice(0, 10),
      amount: String(p.amount),
      discount: String(p.discount || 0),
      payment_mode: p.payment_mode || "Cash",
      payment_type: "Full",
      remarks: p.remarks || "",
    });
    // Edit me allocations touch nahi karte — unlink/reconcile admin-only API.
    resetAllocationUi();
    setModalOpen(true);
  };
  const closeModal = () => {
    if (saving) return;
    setModalOpen(false);
    setForm({
      id: null,
      client_id: "",
      payment_date: istToday,
      amount: "",
      discount: "0",
      payment_mode: "Cash",
      payment_type: "Full",
      remarks: "",
    });
    resetAllocationUi();
  };

  const handleExportCSV = () => {
    const data = filtered.map((p) => ({
      ID: paymentCode(p.id),
      Date: fmtDate(p.payment_date),
      Client: clientName(clientMap.get(p.client_id)),
      Amount: p.amount,
      Discount: p.discount || 0,
      Mode: p.payment_mode,
      Remarks: p.remarks || "",
    }));
    exportToCSV(data, "payments");
  };
  const handlePrint = () => printTable("payments-table", "Payments Report");

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const cid = Number(form.client_id);
    const amt = Number(form.amount);
    if (!cid || !amt) {
      toast.error("Client & amount required");
      return;
    }
    setSaving(true);
    try {
      const disc = Number(form.discount) || 0;
      const remarks = form.remarks.trim() || null;
      let savedId: number | undefined = form.id ?? undefined;

      if (!form.id && ALLOC_UI) {
        // Step C: naya payment client + server validation ke baad atomic RPC se.
        const net = Math.round((amt + disc) * 100) / 100;
        const checked = validatePaymentAllocations(allocations, net, bills);
        if (!checked.ok) {
          toast.error(checked.errors.join(" "));
          setSaving(false);
          return;
        }
        const saved = await recordPaymentWithAllocations({
          clientId: cid,
          amount: amt,
          discount: disc,
          paymentDate: form.payment_date,
          paymentMode: form.payment_mode,
          paymentType: form.payment_type,
          remarks,
          allocations: checked.allocations,
        });
        savedId = saved.paymentId;
        void logActivity(
          "Added Payment",
          "Clients",
          savedId,
          `Client #${cid} | ₹${amt} (${form.payment_mode}) | ${form.remarks.trim() || "no remarks"} | allocated ₹${checked.allocated} | on account ₹${checked.unallocated}`
        );
        toast.success(
          saved.unallocated > 0 ? `Saved · ₹${saved.unallocated.toFixed(2)} on account` : "Saved"
        );
      } else {
        // Edit / kill-switch OFF — purana direct write bilkul waisa hi.
        const payload = {
          client_id: cid,
          payment_date: form.payment_date,
          amount: amt,
          discount: disc,
          payment_mode: form.payment_mode,
          remarks,
        };
        const { data: saved, error } = form.id
          ? await supabase
              .from("client_payments")
              .update(payload)
              .eq("id", form.id)
              .select("id")
              .single()
          : await supabase.from("client_payments").insert(payload).select("id").single();
        if (error) throw error;
        savedId = saved?.id ?? form.id ?? undefined;

        // STEP B: global payments page se bhi audit (pehle yahan koi log nahi tha).
        void logActivity(
          form.id ? "Updated Payment" : "Added Payment",
          "Clients",
          savedId,
          `Client #${cid} | ₹${amt} (${form.payment_mode}) | ${form.remarks.trim() || "no remarks"}`
        );
        toast.success(form.id ? "Updated" : "Saved");
      }
      closeModal();
      await loadData();
    } catch (e) {
      console.error(e);
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const deleteP = async (id: number) => {
    if (!isAdmin) {
      toast.error("Sirf admin payment delete kar sakta hai.");
      return;
    }
    if (!confirm("Delete payment?")) return;
    try {
      const res = await fetch(`/api/payments?id=${id}`, { method: "DELETE" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || "Delete failed");
      }
      toast.success("Deleted");
      await loadData();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    }
  };

  const viewReceipt = (p: PaymentRow) => {
    setReceiptPayment(p);
    setReceiptOpen(true);
  };
  const applyMonth = (offset: number) => {
    const r = getMonthRange(offset, fromDate);
    setFromDate(r.from);
    setToDate(r.to);
    setCurrentPage(1);
  };
  const reset = () => {
    const today = todayIST();
    setSearch("");
    setClientFilter("all");
    setModeFilter("all");
    setTypeFilter("all");
    setRefFilter("all");
    setFromDate(today);
    setToDate(today);
    setCurrentPage(1);
  };

  return (
    <AdminPage title="Payments" subtitle="Client payments management">
      {/* Glassy Header (PageHeader pattern: light me light gradient) */}
      <div className="relative overflow-hidden mb-6 border-b border-app bg-gradient-to-b from-white dark:from-[#111520] to-slate-50 dark:to-[#0d1117] rounded-[2rem] p-6 md:p-8">
        <div className="absolute -top-24 -left-20 w-64 h-64 bg-emerald-600/10 blur-[100px] rounded-full" />
        <div className="absolute top-40 -right-20 w-80 h-80 bg-purple-600/10 blur-[120px] rounded-full" />
        <div className="absolute top-20 left-1/3 w-40 h-40 bg-blue-600/8 blur-[80px] rounded-full" />

        <div className="relative z-10">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="flex items-center gap-5">
              <div className="relative">
                <div className="absolute inset-0 bg-emerald-500 blur-xl opacity-20 animate-pulse" />
                <div className="w-14 h-14 rounded-2xl bg-panel border border-app flex items-center justify-center shadow-2xl relative z-10">
                  <DollarSign size={28} className="text-emerald-400" />
                </div>
              </div>
              <div>
                <h1 className="text-2xl md:text-3xl font-black text-white tracking-tight flex items-center gap-3">
                  Client Payments
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 uppercase tracking-widest">
                    {filtered.length}
                  </span>
                </h1>
                <div className="flex items-center gap-2 mt-1.5">
                  <Calendar size={13} className="text-muted shrink-0" />
                  <p className="text-muted text-sm font-semibold truncate">
                    {fromDate && toDate ? `${fmtDate(fromDate)} - ${fmtDate(toDate)}` : "All time"}
                  </p>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/reports/daily-payments"
                className="flex items-center gap-2 px-4 py-2.5 bg-panel border border-app hover:bg-panel-2 text-white rounded-xl text-xs font-black transition-all"
              >
                <Calendar size={14} className="text-emerald-400" />
                Daily Payments
              </Link>
              <button
                onClick={openCreate}
                className="flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-black transition-all shadow-lg active:scale-95"
              >
                <Plus size={16} /> NEW PAYMENT
              </button>
            </div>
            <button
              onClick={handlePrint}
              className="flex items-center gap-2 px-4 py-2.5 bg-panel border border-app hover:bg-panel-2 text-muted rounded-xl text-xs font-black transition-all"
            >
              Print
            </button>
            <button
              onClick={handleExportCSV}
              className="flex items-center gap-2 px-4 py-2.5 bg-panel border border-app hover:bg-panel-2 text-muted rounded-xl text-xs font-black transition-all"
            >
              Export CSV
            </button>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-panel border border-app rounded-2xl p-5 mb-6">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div>
            <label className="block text-[10px] font-black uppercase tracking-wider text-muted mb-1.5">
              Search
            </label>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-2" />
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-3 py-2.5 bg-app border border-app rounded-xl text-sm text-white outline-none focus:border-purple-500/60 transition-all pl-9"
                placeholder="ID, client, mode..."
              />
            </div>
          </div>
          <div>
            <label className="block text-[10px] font-black uppercase tracking-wider text-muted mb-1.5">
              Client
            </label>
            <SearchableSelect
              value={clientFilter === "all" ? null : clientFilter}
              options={clients.map((c) => ({
                id: c.id,
                label: clientName(c),
                sub: c.contact || undefined,
              }))}
              onSelect={(v) => {
                setClientFilter(v || "all");
                setCurrentPage(1);
              }}
              placeholder="All Clients"
              clearLabel="All Clients"
              renderSelected={(opt) => (
                <div className="min-w-0">
                  <div className="font-bold text-white text-sm truncate">{opt.label}</div>
                  {opt.sub && <div className="text-[10px] text-muted truncate">{opt.sub}</div>}
                </div>
              )}
            />
          </div>
          <div>
            <label className="block text-[10px] font-black uppercase tracking-wider text-muted mb-1.5">
              From Date
            </label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3 py-2.5 bg-app border border-app rounded-xl text-sm text-white outline-none focus:border-purple-500/60 transition-all"
            />
          </div>
          <div>
            <label className="block text-[10px] font-black uppercase tracking-wider text-muted mb-1.5">
              To Date
            </label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3 py-2.5 bg-app border border-app rounded-xl text-sm text-white outline-none focus:border-purple-500/60 transition-all"
            />
          </div>
          <div>
            <label className="block text-[10px] font-black uppercase tracking-wider text-muted mb-1.5">
              Mode
            </label>
            <select
              value={modeFilter}
              onChange={(e) => {
                setModeFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3 py-2.5 bg-app border border-app rounded-xl text-sm text-white outline-none focus:border-purple-500/60 transition-all"
            >
              <option value="all">All Modes</option>
              {PAYMENT_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {mode}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-black uppercase tracking-wider text-muted mb-1.5">
              Type
            </label>
            <select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3 py-2.5 bg-app border border-app rounded-xl text-sm text-white outline-none focus:border-purple-500/60 transition-all"
            >
              <option value="all">All Types</option>
              {["Full", "Partial", "Advance", "On Account"].map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-black uppercase tracking-wider text-muted mb-1.5">
              Reference
            </label>
            <select
              value={refFilter}
              onChange={(e) => {
                setRefFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3 py-2.5 bg-app border border-app rounded-xl text-sm text-white outline-none focus:border-purple-500/60 transition-all"
            >
              <option value="all">All References</option>
              <option value="job">Job</option>
              <option value="sale">Sale</option>
              <option value="loan">Loan</option>
            </select>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            onClick={() => {
              setFromDate(istToday);
              setToDate(istToday);
              setCurrentPage(1);
            }}
            className="px-3 py-2 bg-app border border-app hover:bg-panel-2 rounded-xl text-xs font-bold text-muted transition-all"
          >
            Today
          </button>
          <button
            onClick={() => applyMonth(0)}
            className="px-3 py-2 bg-app border border-app hover:bg-panel-2 rounded-xl text-xs font-bold text-muted transition-all"
          >
            This Month
          </button>
          <button
            onClick={() => {
              const d = new Date(fromDate);
              d.setDate(d.getDate() - 1);
              const s = toISTDatePart(d);
              setFromDate(s);
              setToDate(s);
              setCurrentPage(1);
            }}
            className="px-3 py-2 bg-app border border-app hover:bg-panel-2 rounded-xl text-xs font-bold text-muted transition-all flex items-center gap-1"
          >
            <ChevronLeft size={14} /> Prev Day
          </button>
          <button
            onClick={() => {
              const d = new Date(toDate);
              d.setDate(d.getDate() + 1);
              const s = toISTDatePart(d);
              setFromDate(s);
              setToDate(s);
              setCurrentPage(1);
            }}
            className="px-3 py-2 bg-app border border-app hover:bg-panel-2 rounded-xl text-xs font-bold text-muted transition-all flex items-center gap-1"
          >
            Next Day <ChevronRight size={14} />
          </button>
          <button
            onClick={() => applyMonth(-1)}
            className="px-3 py-2 bg-app border border-app hover:bg-panel-2 rounded-xl text-xs font-bold text-muted transition-all flex items-center gap-1"
          >
            <ChevronLeft size={14} /> Prev Month
          </button>
          <button
            onClick={() => applyMonth(1)}
            className="px-3 py-2 bg-app border border-app hover:bg-panel-2 rounded-xl text-xs font-bold text-muted transition-all flex items-center gap-1"
          >
            Next Month <ChevronRight size={14} />
          </button>
          <button
            onClick={reset}
            className="px-3 py-2 bg-app border border-app hover:bg-panel-2 rounded-xl text-xs font-bold text-muted transition-all flex items-center gap-1"
          >
            <RotateCcw size={14} /> Reset
          </button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="bg-panel border border-app rounded-2xl p-4">
          <div className="inline-flex rounded-xl border px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-blue-400 bg-blue-500/10 border-blue-500/20">
            Total
          </div>
          <p className="mt-3 text-xl font-black text-white">{filtered.length}</p>
        </div>
        <div className="bg-panel border border-app rounded-2xl p-4">
          <div className="inline-flex rounded-xl border px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-400 bg-emerald-500/10 border-emerald-500/20">
            Amount
          </div>
          <p className="mt-3 text-xl font-black text-emerald-400">{fmtMoney(totals.amount)}</p>
        </div>
        <div className="bg-panel border border-app rounded-2xl p-4">
          <div className="inline-flex rounded-xl border px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-400 bg-amber-500/10 border-amber-500/20">
            Discount
          </div>
          <p className="mt-3 text-xl font-black text-amber-400">{fmtMoney(totals.discount)}</p>
        </div>
        <div className="bg-panel border border-app rounded-2xl p-4">
          <div className="inline-flex rounded-xl border px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-purple-400 bg-purple-500/10 border-purple-500/20">
            Net Received
          </div>
          <p className="mt-3 text-xl font-black text-purple-400">
            {fmtMoney(totals.amount + totals.discount)}
          </p>
        </div>
      </div>

      {err && (
        <div className="bg-panel border border-red-500/30 rounded-2xl p-4 text-sm text-red-400 mb-6">
          {err}
        </div>
      )}

      {/* Table */}
      <div className="bg-panel border border-app rounded-2xl overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="animate-spin text-purple-400" size={32} />
          </div>
        ) : paginated.length === 0 ? (
          <div className="px-4 py-12 text-center text-sm text-muted">No payments found</div>
        ) : (
          <>
            <DataTable<PaymentRow>
              data={paginated}
              columns={[
                {
                  key: "id",
                  header: "ID",
                  sortable: true,
                  render: (p) => (
                    <button
                      className="font-black text-purple-400 hover:text-purple-300"
                      onClick={() => viewReceipt(p)}
                    >
                      {paymentCode(p.id)}
                    </button>
                  ),
                },
                {
                  key: "payment_date",
                  header: "Date",
                  sortable: true,
                  render: (p) => <span className="text-muted">{fmtDate(p.payment_date)}</span>,
                },
                {
                  key: "client_id",
                  header: "Client",
                  sortable: true,
                  render: (p) => (
                    <span className="font-bold text-app-2">
                      {clientName(clientMap.get(p.client_id))}
                    </span>
                  ),
                },
                {
                  key: "amount",
                  header: "Amount",
                  align: "right",
                  render: (p) => (
                    <span className="font-black text-emerald-400">{fmtMoney(p.amount)}</span>
                  ),
                },
                {
                  key: "discount",
                  header: "Discount",
                  align: "right",
                  render: (p) => (
                    <span className="font-black text-amber-400">{fmtMoney(p.discount || 0)}</span>
                  ),
                },
                {
                  key: "payment_mode",
                  header: "Mode",
                  render: (p) => (
                    <span className="inline-flex rounded-full border border-blue-500/20 bg-blue-500/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-blue-300">
                      {p.payment_mode}
                    </span>
                  ),
                },
                {
                  key: "payment_type",
                  header: "Type",
                  render: (p) => {
                    const label = rowTypeLabel(p);
                    const isPartial = label === "Partial";
                    return (
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${
                          isPartial
                            ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                            : label === "On Account"
                              ? "border-violet-500/30 bg-violet-500/10 text-violet-300"
                              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                        }`}
                      >
                        {label}
                      </span>
                    );
                  },
                },
                ...(ALLOC_UI
                  ? [
                      {
                        key: "allocations",
                        header: "Reference / Allocation",
                        render: (p: PaymentRow) => (
                          <AllocationChips
                            allocations={referenceChips(p)}
                            unallocated={chipUnallocated(p)}
                          />
                        ),
                      },
                    ]
                  : []),
                {
                  key: "actions",
                  header: "Action",
                  align: "right",
                  render: (p) => (
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => viewReceipt(p)}
                        className="p-2 hover:bg-panel-2 rounded-lg text-muted hover:text-white"
                      >
                        <Receipt size={14} />
                      </button>
                      <button
                        onClick={() => openEdit(p)}
                        className="p-2 hover:bg-panel-2 rounded-lg text-muted hover:text-white"
                      >
                        <Pencil size={14} />
                      </button>
                      {isAdmin && (
                        <button
                          onClick={() => deleteP(p.id)}
                          title="Delete (admin only)"
                          className="p-2 hover:bg-panel-2 rounded-lg text-muted hover:text-red-400"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  ),
                },
              ]}
              keyField="id"
              emptyMessage="No payments found"
            />
            {/* Mobile Card View */}
            <div className="lg:hidden grid gap-3 p-3">
              {paginated.map((p) => (
                <div key={p.id} className="rounded-2xl border border-app bg-panel-2 p-4">
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div>
                      <button
                        className="text-sm font-black text-purple-400"
                        onClick={() => viewReceipt(p)}
                      >
                        {paymentCode(p.id)}
                      </button>
                      <div className="text-xs text-muted mt-1">{fmtDate(p.payment_date)}</div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex rounded-full border border-blue-500/20 bg-blue-500/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-blue-300">
                        {p.payment_mode}
                      </span>
                      <span className="inline-flex rounded-full border border-app px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-muted">
                        {rowTypeLabel(p)}
                      </span>
                    </div>
                  </div>
                  <div className="text-sm font-bold text-white mb-1">
                    {clientName(clientMap.get(p.client_id))}
                  </div>
                  <div className="text-xs text-muted mb-3">
                    {clientMap.get(p.client_id)?.contact || ""}
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs mb-3">
                    <div className="rounded-lg bg-app p-2">
                      <div className="text-muted">Amount</div>
                      <div className="font-black text-emerald-400">{fmtMoney(p.amount)}</div>
                    </div>
                    <div className="rounded-lg bg-app p-2">
                      <div className="text-muted">Discount</div>
                      <div className="font-black text-amber-400">{fmtMoney(p.discount || 0)}</div>
                    </div>
                  </div>
                  {p.remarks && (
                    <div className="text-xs text-muted mb-3 bg-app rounded-lg p-2">{p.remarks}</div>
                  )}
                  {ALLOC_UI && (
                    <div className="mb-3 rounded-lg bg-app p-2">
                      <p className="text-[10px] font-black uppercase tracking-wider text-muted-2 mb-1">
                        Reference / Allocation
                      </p>
                      <AllocationChips
                        allocations={referenceChips(p)}
                        unallocated={chipUnallocated(p)}
                      />
                    </div>
                  )}
                  <div className="flex gap-2">
                    <button
                      onClick={() => viewReceipt(p)}
                      className="flex-1 py-2 bg-app border border-app rounded-xl text-xs font-bold text-muted flex items-center justify-center gap-1"
                    >
                      <Receipt size={12} /> Receipt
                    </button>
                    <button
                      onClick={() => openEdit(p)}
                      className="flex-1 py-2 bg-app border border-app rounded-xl text-xs font-bold text-muted flex items-center justify-center gap-1"
                    >
                      <Pencil size={12} /> Edit
                    </button>
                    {isAdmin && (
                      <button
                        onClick={() => deleteP(p.id)}
                        title="Delete (admin only)"
                        className="py-2 px-3 bg-red-600/20 border border-red-500/30 rounded-xl text-xs font-bold text-red-400"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between flex-wrap gap-3 px-4 py-4 border-t border-app">
                <div className="flex items-center gap-2 text-xs text-muted">
                  <span>Show</span>
                  <select
                    value={itemsPerPage}
                    onChange={(e) => handleItemsPerPage(Number(e.target.value))}
                    className="bg-app border border-app rounded-lg px-2 py-1.5 text-white text-xs font-bold"
                  >
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={-1}>All</option>
                  </select>
                  <span>of {filtered.length} entries</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                    className="px-3 py-2 bg-app border border-app rounded-xl text-xs font-bold text-muted hover:bg-panel-2 disabled:opacity-40"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                    const pageNum =
                      totalPages <= 5
                        ? i + 1
                        : currentPage <= 3
                          ? i + 1
                          : currentPage >= totalPages - 2
                            ? totalPages - 4 + i
                            : currentPage - 2 + i;
                    return (
                      <button
                        key={pageNum}
                        onClick={() => setCurrentPage(pageNum)}
                        className={`px-3 py-2 rounded-xl text-xs font-bold transition-all ${currentPage === pageNum ? "bg-purple-600 text-white" : "bg-app border border-app text-muted hover:bg-panel-2"}`}
                      >
                        {pageNum}
                      </button>
                    );
                  })}
                  <button
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    disabled={currentPage === totalPages}
                    className="px-3 py-2 bg-app border border-app rounded-xl text-xs font-bold text-muted hover:bg-panel-2 disabled:opacity-40"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Add/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm">
          <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-app bg-panel shadow-2xl">
            <div className="flex items-center justify-between border-b border-app px-5 py-4">
              <div>
                <h3 className="text-base font-black text-white">
                  {form.id ? "Edit Payment" : "New Payment"}
                </h3>
                <p className="text-xs text-muted">Client payment details</p>
              </div>
              <button
                onClick={closeModal}
                className="rounded-xl p-2 text-muted hover:bg-white/[0.05] hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={save} className="space-y-4 px-5 py-5">
              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-muted mb-1.5">
                  Client
                </label>
                <SearchableSelect
                  value={form.client_id || null}
                  options={clients.map((c) => ({
                    id: c.id,
                    label: clientName(c),
                    sub: c.contact || undefined,
                  }))}
                  onSelect={(v) => {
                    setForm((p) => ({ ...p, client_id: v }));
                    resetAllocationUi();
                    if (ALLOC_UI && v) void loadBills(Number(v));
                  }}
                  placeholder="Select client..."
                  renderSelected={(opt) => (
                    <div className="min-w-0">
                      <div className="font-bold text-white text-sm truncate">{opt.label}</div>
                      {opt.sub && <div className="text-[10px] text-muted truncate">{opt.sub}</div>}
                    </div>
                  )}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-wider text-muted mb-1.5">
                    Date
                  </label>
                  <input
                    type="date"
                    value={form.payment_date}
                    onChange={(e) => setForm((p) => ({ ...p, payment_date: e.target.value }))}
                    className="w-full px-3 py-2.5 bg-app border border-app rounded-xl text-sm text-white outline-none focus:border-purple-500/60"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-wider text-muted mb-1.5">
                    Mode
                  </label>
                  <select
                    value={form.payment_mode}
                    onChange={(e) => setForm((p) => ({ ...p, payment_mode: e.target.value }))}
                    className="w-full px-3 py-2.5 bg-app border border-app rounded-xl text-sm text-white outline-none focus:border-purple-500/60"
                  >
                    {PAYMENT_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {mode}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {ALLOC_UI && !form.id && (
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-wider text-muted mb-1.5">
                    Payment Type
                  </label>
                  <select
                    value={form.payment_type}
                    onChange={(e) => setForm((p) => ({ ...p, payment_type: e.target.value }))}
                    className="w-full px-3 py-2.5 bg-app border border-app rounded-xl text-sm text-white outline-none focus:border-purple-500/60"
                  >
                    {PAYMENT_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-wider text-muted mb-1.5">
                    Amount
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.amount}
                    onChange={(e) => setForm((p) => ({ ...p, amount: e.target.value }))}
                    className="w-full px-3 py-2.5 bg-app border border-app rounded-xl text-sm text-white outline-none focus:border-purple-500/60"
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-wider text-muted mb-1.5">
                    Discount
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.discount}
                    onChange={(e) => setForm((p) => ({ ...p, discount: e.target.value }))}
                    className="w-full px-3 py-2.5 bg-app border border-app rounded-xl text-sm text-white outline-none focus:border-purple-500/60"
                    placeholder="0.00"
                  />
                </div>
              </div>
              {ALLOC_UI && !form.id && (
                <div className="rounded-xl border border-app bg-panel-2 p-3">
                  <PaymentAllocationPicker
                    bills={bills}
                    netAmount={(Number(form.amount) || 0) + (Number(form.discount) || 0)}
                    value={allocations}
                    onChange={setAllocations}
                    disabled={saving}
                  />
                  {billErr && (
                    <p className="mt-2 text-[10px] font-bold text-amber-300">
                      Bill state unavailable: {billErr}
                    </p>
                  )}
                </div>
              )}
              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-muted mb-1.5">
                  Remarks
                </label>
                <input
                  type="text"
                  value={form.remarks}
                  onChange={(e) => setForm((p) => ({ ...p, remarks: e.target.value }))}
                  className="w-full px-3 py-2.5 bg-app border border-app rounded-xl text-sm text-white outline-none focus:border-purple-500/60"
                  placeholder="Optional..."
                />
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="flex-1 px-4 py-3 bg-app border border-app rounded-xl text-sm font-bold text-muted hover:bg-panel-2"
                >
                  Cancel
                </button>
                {/* GEOFENCE (Tier A): staff bahar ho to save block + toast */}
                <CanWrite>
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex-1 px-4 py-3 bg-emerald-600 hover:bg-emerald-500 rounded-xl text-sm font-bold text-white disabled:opacity-50"
                  >
                    {saving ? (
                      <Loader2 className="animate-spin mx-auto" size={18} />
                    ) : form.id ? (
                      "Update"
                    ) : (
                      "Save"
                    )}
                  </button>
                </CanWrite>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Receipt Modal */}
      {receiptOpen && receiptPayment && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-app bg-panel shadow-2xl">
            <div className="flex items-center justify-between border-b border-app px-5 py-4">
              <div className="flex items-center gap-2 text-base font-black text-white">
                <IndianRupee size={18} /> Payment Receipt
              </div>
              <button
                onClick={() => setReceiptOpen(false)}
                className="px-3 py-2 bg-app border border-app rounded-xl text-xs font-bold text-muted hover:bg-panel-2"
              >
                <X size={13} className="mr-1 inline" /> Close
              </button>
            </div>
            <div className="p-5">
              <div className="rounded-2xl bg-white p-6 text-app">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <h3 className="text-xl font-black">V-Technologies</h3>
                    <p className="text-sm text-muted">Client Payment Receipt</p>
                  </div>
                  <div className="sm:text-right">
                    <div className="text-lg font-black">{paymentCode(receiptPayment.id)}</div>
                    <div className="text-sm text-muted">{fmtDate(receiptPayment.payment_date)}</div>
                  </div>
                </div>
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <div>
                    <div className="text-xs font-black uppercase tracking-wider text-muted">
                      Received From
                    </div>
                    <div className="mt-1 font-black">
                      {clientName(clientMap.get(receiptPayment.client_id))}
                    </div>
                    <div className="text-sm text-muted">
                      {clientMap.get(receiptPayment.client_id)?.contact || ""}
                    </div>
                  </div>
                  <div className="sm:text-right">
                    <div className="text-xs font-black uppercase tracking-wider text-muted">
                      Mode
                    </div>
                    <span className="mt-1 inline-flex rounded-full bg-sky-100 px-3 py-1 text-xs font-black text-sky-700">
                      {receiptPayment.payment_mode}
                    </span>
                  </div>
                </div>
                <table className="mt-5 w-full border-collapse text-sm">
                  <thead>
                    <tr className="border border-app-2 bg-slate-50">
                      <th className="border border-app-2 px-3 py-2 text-left font-black">
                        Description
                      </th>
                      <th className="border border-app-2 px-3 py-2 text-right font-black">
                        Amount
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border border-app-2">
                      <td className="border border-app-2 px-3 py-2 font-semibold">
                        Payment Received
                      </td>
                      <td className="border border-app-2 px-3 py-2 text-right font-black text-emerald-600">
                        {fmtMoney(receiptPayment.amount)}
                      </td>
                    </tr>
                    {(receiptPayment.discount || 0) > 0 && (
                      <tr className="border border-app-2">
                        <td className="border border-app-2 px-3 py-2 font-semibold">Discount</td>
                        <td className="border border-app-2 px-3 py-2 text-right font-black text-amber-600">
                          -{fmtMoney(receiptPayment.discount || 0)}
                        </td>
                      </tr>
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="border border-app-2 bg-panel-2">
                      <td className="border border-app-2 px-3 py-2 font-black">Total</td>
                      <td className="border border-app-2 px-3 py-2 text-right font-black text-lg text-emerald-600">
                        {fmtMoney(receiptPayment.amount + (receiptPayment.discount || 0))}
                      </td>
                    </tr>
                  </tfoot>
                </table>
                {ALLOC_UI &&
                  ((receiptPayment.allocations?.length ?? 0) > 0 ||
                    !!receiptPayment.unallocated) && (
                    <div className="mt-4 rounded-xl border border-app-2 bg-slate-50 px-3 py-2">
                      <p className="text-[10px] font-black uppercase tracking-wider text-muted mb-1">
                        Allocation breakdown
                      </p>
                      <AllocationChips
                        allocations={referenceChips(receiptPayment)}
                        unallocated={chipUnallocated(receiptPayment)}
                      />
                    </div>
                  )}
                {receiptPayment.remarks && (
                  <div className="mt-4 rounded-xl border border-app-2 bg-slate-50 px-3 py-2 text-xs text-muted">
                    <strong>Remarks:</strong> {receiptPayment.remarks}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminPage>
  );
}
