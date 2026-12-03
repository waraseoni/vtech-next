"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useSystemInfo } from "@/lib/queries/system-info";
import { directSaleOptions, type Sale } from "@/lib/queries/direct-sale";
import { useServerSeed } from "@/app/components/ServerSeed";
import { numberToWords } from "@/lib/utils";
import { substituteTemplate, firmVars, resolveTemplate } from "@/lib/whatsapp";
import { toast } from "@/lib/toast";
import { todayIST } from "@/lib/dateUtils";
import { PAYMENT_MODES } from "@/lib/payment-enums";
import {
  fetchAllocationBills,
  recordPaymentWithAllocations,
} from "@/lib/payment-allocation-client";
import { isPaymentAllocationUiEnabled } from "@/lib/payment-allocation-flag";
import {
  deriveBillPaymentState,
  validatePaymentAllocations,
  type BillAllocationOption,
} from "@/lib/payment-allocation";
import PaymentStateBadge from "@/app/components/PaymentStateBadge";
import PageLoader from "@/components/PageLoader";
import { WaPreviewModalLazy as WaPreviewModal } from "@/components/WaPreviewModalLazy";
import {
  ArrowLeft,
  Edit3,
  Printer,
  Phone,
  User,
  ShoppingBag,
  MapPin,
  Calendar,
  Clock,
  Hash,
  UserCog,
  Package,
  IndianRupee,
  Banknote,
  CreditCard,
  Smartphone,
  Building2,
  ChevronRight,
  CheckCircle2,
  Send,
  FileText,
  Info,
  Sparkles,
  Loader2,
  X,
} from "lucide-react";

// Step C UI kill-switch: OFF par ye naya payment flow hide rehta hai.
const ALLOC_UI = isPaymentAllocationUiEnabled();

// ─── Payment config ───────────────────────────────────────────────────────────
const PAY_CFG: Record<
  string,
  { icon: React.ElementType; color: string; bg: string; border: string }
> = {
  Cash: {
    icon: Banknote,
    color: "text-emerald-400",
    bg: "bg-emerald-500/10",
    border: "border-emerald-500/25",
  },
  Card: {
    icon: CreditCard,
    color: "text-blue-400",
    bg: "bg-blue-500/10",
    border: "border-blue-500/25",
  },
  UPI: {
    icon: Smartphone,
    color: "text-cyan-400",
    bg: "bg-cyan-500/10",
    border: "border-cyan-500/25",
  },
  "Bank Transfer": {
    icon: Building2,
    color: "text-amber-400",
    bg: "bg-amber-500/10",
    border: "border-amber-500/25",
  },
};
const getPayCfg = (m: string) =>
  PAY_CFG[m] || {
    icon: Banknote,
    color: "text-muted",
    bg: "bg-muted/10",
    border: "border-muted/25",
  };

// ─── Helpers ──────────────────────────────────────────────────────────────────
const fmtIST = (d: string, time = true) => {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(time ? { hour: "2-digit", minute: "2-digit", hour12: true } : {}),
  });
};

function InfoRow({
  label,
  value,
  muted = false,
}: {
  label: string;
  value: React.ReactNode;
  muted?: boolean;
}) {
  return (
    <div className="flex items-start justify-between py-2 border-b border-app last:border-0 gap-3">
      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-2 flex-shrink-0">
        {label}
      </span>
      <span className={`text-xs font-semibold text-right ${muted ? "text-muted" : "text-app-2"}`}>
        {value}
      </span>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
export default function ViewSalePage() {
  const params = useParams();
  const saleId = Number(params.id);
  const seed = useServerSeed<Sale>("direct-sale-view");

  const {
    data: sale,
    isPending: loading,
    refetch,
  } = useQuery({
    ...directSaleOptions(saleId),
    initialData: seed,
  });
  const sysInfo = useSystemInfo();
  // Step C: is sale ka allocation-backed bill + payment modal state.
  const [saleBill, setSaleBill] = useState<BillAllocationOption | null>(null);
  const [billErr, setBillErr] = useState("");
  const billSeq = useRef(0);
  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payDiscount, setPayDiscount] = useState("0");
  const [payMode, setPayMode] = useState("Cash");
  const [payDate, setPayDate] = useState(todayIST());
  const [payRemarks, setPayRemarks] = useState("");
  const [savingPay, setSavingPay] = useState(false);

  const loadSaleBill = useCallback(async (clientId: number, id: number) => {
    const seq = ++billSeq.current;
    try {
      const list = await fetchAllocationBills(clientId);
      if (seq !== billSeq.current) return;
      setSaleBill(list.find((b) => b.sourceType === "sale" && b.sourceId === id) ?? null);
      setBillErr("");
    } catch (err) {
      if (seq !== billSeq.current) return;
      setSaleBill(null);
      setBillErr(err instanceof Error ? err.message : "Bills load nahi ho paye");
    }
  }, []);

  useEffect(() => {
    if (!ALLOC_UI || !sale?.client_id) {
      billSeq.current += 1;
      setSaleBill(null);
      setBillErr("");
      return;
    }
    void loadSaleBill(sale.client_id, sale.id);
  }, [sale?.client_id, sale?.id, loadSaleBill]);

  // Sprint 3 #14: WA preview (direct open nahi)
  const [waPreview, setWaPreview] = useState<{ phone: string; msg: string } | null>(null);
  const openWaPreview = () => {
    if (!sale?.client_contact) return;
    const phone = sale.client_contact.replace(/\D/g, "");
    if (phone.length < 10) {
      toast.error("Valid mobile number nahi mila!");
      return;
    }
    const msg = substituteTemplate(resolveTemplate(sysInfo, "whatsapp_sale"), {
      client_name: sale.client_name || "Customer",
      sale_code: sale.sale_code,
      total_amount:
        "₹" + (sale.total_amount || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 }),
      ...firmVars(sysInfo),
    });
    setWaPreview({ phone, msg });
  };

  const printInvoice = () => {
    if (!sale) return;
    window.open(`/api/print-direct-sale-invoice?id=${sale.id}`, "_blank");
  };

  const openPayModal = () => {
    if (!sale) return;
    // Sale ke legacy mode ko API enum me map karo (Card jaise values invalid).
    setPayMode(
      (PAYMENT_MODES as readonly string[]).includes(sale.payment_mode) ? sale.payment_mode : "Cash"
    );
    setPayAmount("");
    setPayDiscount("0");
    setPayDate(todayIST());
    setPayRemarks("");
    setPayOpen(true);
  };

  const savePayment = async () => {
    if (!sale?.client_id) return;
    const amt = Number(payAmount);
    const disc = Number(payDiscount) || 0;
    if (!(amt > 0)) {
      toast.error("Valid amount enter karo!");
      return;
    }
    setSavingPay(true);
    try {
      const net = Math.round((amt + disc) * 100) / 100;
      const remaining = saleBill && saleBill.remaining > 0 ? saleBill.remaining : net;
      const checked = validatePaymentAllocations(
        [
          {
            sourceType: "sale",
            sourceId: sale.id,
            amount: Math.min(net, remaining),
            sourceCode: sale.sale_code,
            label: `Sale ${sale.sale_code}`,
          },
        ],
        net
      );
      if (!checked.ok) {
        toast.error(checked.errors.join(" "));
        setSavingPay(false);
        return;
      }
      const saved = await recordPaymentWithAllocations({
        clientId: sale.client_id,
        amount: amt,
        discount: disc,
        paymentDate: payDate || todayIST(),
        paymentMode: payMode,
        paymentType: "Full",
        remarks: payRemarks.trim() || null,
        // RPC is allocation se legacy `bill_no` = sale_code bhi bhar deta hai.
        allocations: checked.allocations,
      });
      toast.success(
        saved.unallocated > 0
          ? `Payment save ho gayi! ₹${saved.unallocated.toFixed(2)} on account.`
          : "Payment save ho gayi!"
      );
      setPayOpen(false);
      void refetch();
      void loadSaleBill(sale.client_id, sale.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Payment save nahi hua");
    } finally {
      setSavingPay(false);
    }
  };

  // ── Loading ────────────────────────────────────────────────────────────────
  if (loading) {
    return <PageLoader icon={ShoppingBag} label="Loading Invoice..." tone="emerald" />;
  }

  if (!sale) {
    return (
      <div className="min-h-screen theme-body flex items-center justify-center">
        <div className="text-center theme-card border border-app rounded-2xl p-10">
          <ShoppingBag size={40} className="mx-auto text-app mb-3" />
          <h2 className="text-xl font-black text-white">Sale not found</h2>
          <Link
            href="/direct-sales"
            className="text-blue-400 hover:text-blue-300 text-sm mt-3 inline-flex items-center gap-1"
          >
            <ArrowLeft size={14} /> Back to Sales
          </Link>
        </div>
      </div>
    );
  }

  const subtotal = sale.items.reduce((s, i) => s + i.total, 0);
  const PayIcon = getPayCfg(sale.payment_mode).icon;
  const payCfg = getPayCfg(sale.payment_mode);
  // Money state workflow/payment mode se alag — sirf allocation-backed bills se.
  const saleMoneyBill = saleBill ?? {
    sourceType: "sale" as const,
    sourceId: sale.id,
    sourceCode: sale.sale_code,
    label: `Sale ${sale.sale_code}`,
    billed: sale.total_amount,
    received: 0,
    remaining: sale.total_amount,
    state: deriveBillPaymentState(sale.total_amount, 0),
  };

  // ══════════════════════════════════════════════════════════════════════════
  return (
    <div className="min-h-screen theme-body font-sans pb-16">
      {/* ── HERO HEADER ── */}
      <div className="relative overflow-hidden border-b border-app">
        <div
          className="absolute inset-0 opacity-[0.025]"
          style={{
            backgroundImage: "radial-gradient(circle, currentColor 1px, transparent 1px)",
            backgroundSize: "24px 24px",
          }}
        />
        <div className="absolute -top-20 right-20 w-80 h-80 bg-emerald-600/6 rounded-full blur-3xl" />

        <div className="relative max-w-5xl mx-auto px-4 sm:px-6 py-5">
          {/* Breadcrumb */}
          <div className="flex items-center gap-1.5 text-[10px] text-app mb-4 font-bold uppercase tracking-wider">
            <Link href="/direct-sales" className="hover:text-muted transition-colors">
              Direct Sales
            </Link>
            <ChevronRight size={10} />
            <span className="text-muted">{sale.sale_code}</span>
          </div>

          <div className="flex flex-wrap items-start justify-between gap-4">
            {/* Left */}
            <div className="flex items-start gap-4">
              <Link
                href="/direct-sales"
                className="mt-1 p-2 theme-panel hover:bg-[var(--app-hover)] border border-app rounded-xl text-muted hover:text-app-2 transition-all flex-shrink-0"
              >
                <ArrowLeft size={16} />
              </Link>
              <div className="flex items-start gap-3">
                <div className="w-14 h-14 bg-gradient-to-br from-emerald-600 to-teal-700 rounded-2xl flex items-center justify-center shadow-2xl shadow-emerald-500/25 flex-shrink-0">
                  <FileText size={24} className="text-white" />
                </div>
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h1 className="text-2xl font-black text-white tracking-tight leading-none">
                      {sale.sale_code}
                    </h1>
                    <span
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-extrabold border ${payCfg.bg} ${payCfg.border} ${payCfg.color}`}
                    >
                      <PayIcon size={9} /> {sale.payment_mode}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 mt-1.5 flex-wrap">
                    <span className="flex items-center gap-1 text-[10px] text-muted-2 font-bold">
                      <Calendar size={9} /> {fmtIST(sale.date_created, false)}
                    </span>
                    <span className="flex items-center gap-1 text-[10px] text-muted-2 font-bold">
                      <Clock size={9} /> {fmtIST(sale.date_created).split(",")[1]?.trim()}
                    </span>
                    <span className="flex items-center gap-1 text-[10px] text-muted-2 font-bold">
                      <Hash size={9} /> ID: {sale.id}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center gap-2">
              {ALLOC_UI && (
                <button
                  onClick={openPayModal}
                  disabled={!sale.client_id}
                  title={
                    sale.client_id
                      ? "Is sale ke against payment record karein"
                      : "Walk-in sale — payment ke liye client chahiye"
                  }
                  className="flex items-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-sm font-extrabold shadow-lg shadow-emerald-500/20 transition-all active:scale-95"
                >
                  <IndianRupee size={14} /> Record Payment
                </button>
              )}
              <Link
                href={`/direct-sales/${sale.id}/edit`}
                className="flex items-center gap-1.5 px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-white rounded-xl text-sm font-extrabold shadow-lg shadow-amber-500/20 transition-all active:scale-95"
              >
                <Edit3 size={14} /> Edit
              </Link>
              <button
                onClick={printInvoice}
                className="flex items-center gap-1.5 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-extrabold shadow-lg shadow-blue-500/20 transition-all active:scale-95"
              >
                <Printer size={14} /> Print Invoice
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ── MAIN CONTENT ── */}
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 space-y-4">
        {/* ── COMPANY BANNER ── */}
        <div className="relative bg-gradient-to-r from-[var(--app-panel)] via-[var(--app-hover)] to-[var(--app-panel)] border border-app rounded-2xl px-6 py-5 overflow-hidden">
          <div className="absolute right-0 top-0 bottom-0 w-32 bg-gradient-to-l from-emerald-600/10 to-transparent" />
          <div className="absolute right-6 top-1/2 -translate-y-1/2 opacity-10">
            <Sparkles size={48} className="text-emerald-400" />
          </div>
          <div className="relative flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-black text-white tracking-tight">
                {sysInfo.name || "V-Technologies"}
              </h2>
              <div className="flex flex-wrap items-center gap-3 mt-1">
                {sysInfo.address && (
                  <span className="flex items-center gap-1 text-[11px] text-muted">
                    <MapPin size={9} /> {sysInfo.address}
                  </span>
                )}
                {sysInfo.contact && (
                  <span className="flex items-center gap-1 text-[11px] text-muted">
                    <Phone size={9} /> {sysInfo.contact}
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 bg-emerald-500/10 border border-emerald-500/20 px-3 py-2 rounded-xl">
              <CheckCircle2 size={14} className="text-emerald-400" />
              <span className="text-xs text-emerald-400 font-extrabold uppercase tracking-wider">
                Direct Sale Invoice
              </span>
            </div>
          </div>
        </div>

        {/* ── TWO COLUMN: Client + Invoice Details ── */}
        <div className="grid sm:grid-cols-2 gap-4">
          {/* Client card */}
          <div className="theme-card border border-app rounded-2xl overflow-hidden">
            <div className="flex items-center gap-2 px-5 py-3 border-b border-app theme-panel-2">
              <User size={12} className="text-blue-400" />
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-muted">
                Bill To
              </span>
            </div>
            <div className="px-5 py-1">
              <InfoRow
                label="Name"
                value={
                  sale.client_name ? (
                    <span className="text-white font-bold">{sale.client_name}</span>
                  ) : (
                    <span className="text-muted-2 italic">Walk-in Customer</span>
                  )
                }
              />
              {sale.client_contact && (
                <InfoRow
                  label="Phone"
                  value={
                    <div className="flex items-center gap-2">
                      <span>{sale.client_contact}</span>
                      <button
                        onClick={openWaPreview}
                        className="flex items-center gap-0.5 text-emerald-400 hover:text-emerald-300 transition-colors text-[10px] font-bold"
                      >
                        <Send size={9} /> WA
                      </button>
                    </div>
                  }
                />
              )}
              {sale.client_address && (
                <InfoRow
                  label="Address"
                  value={
                    <span className="text-xs leading-relaxed max-w-[180px] text-right">
                      {sale.client_address}
                    </span>
                  }
                />
              )}
              {!sale.client_contact && !sale.client_address && !sale.client_name && (
                <div className="py-4 text-center text-app text-xs">No client details</div>
              )}
            </div>
          </div>

          {/* Invoice details */}
          <div className="theme-card border border-app rounded-2xl overflow-hidden">
            <div className="flex items-center gap-2 px-5 py-3 border-b border-app theme-panel-2">
              <FileText size={12} className="text-emerald-400" />
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-muted">
                Invoice Details
              </span>
            </div>
            <div className="px-5 py-1">
              <InfoRow
                label="Invoice No"
                value={<span className="text-blue-400 font-extrabold">{sale.sale_code}</span>}
              />
              <InfoRow label="Date" value={fmtIST(sale.date_created, false)} />
              <InfoRow
                label="Time"
                value={fmtIST(sale.date_created).split(",")[1]?.trim() || "—"}
              />
              <InfoRow
                label="Staff"
                value={
                  <span className="flex items-center gap-1.5">
                    <UserCog size={10} className="text-muted-2" /> {sale.staff_name}
                  </span>
                }
              />
              <InfoRow
                label="Payment"
                value={
                  <span
                    className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${payCfg.bg} ${payCfg.border} ${payCfg.color}`}
                  >
                    <PayIcon size={8} /> {sale.payment_mode}
                  </span>
                }
              />
              {sale.last_editor_name && (
                <InfoRow
                  label="Last Edit"
                  muted
                  value={
                    <span className="text-[10px]">
                      {sale.last_editor_name} · {fmtIST(sale.last_edited_date!)}
                    </span>
                  }
                />
              )}
            </div>
          </div>
        </div>

        {/* ── ITEMS TABLE ── */}
        <div className="theme-card border border-app rounded-2xl overflow-hidden">
          <div className="flex items-center gap-2 px-5 py-3.5 border-b border-app theme-panel-2">
            <Package size={13} className="text-purple-400" />
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-muted">
              Items ({sale.items.length})
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-app">
                  {["#", "Product", "Qty", "Unit Price", "Total"].map((h, i) => (
                    <th
                      key={h}
                      className={`px-5 py-3 text-[10px] font-extrabold uppercase tracking-wider text-muted-2 ${
                        i === 0
                          ? "text-left w-10"
                          : i === 1
                            ? "text-left"
                            : i === 2
                              ? "text-center"
                              : "text-right"
                      }`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sale.items.map((item, idx) => (
                  <tr
                    key={item.id}
                    className="border-b border-app last:border-0 hover:bg-white/[0.02] transition-colors"
                  >
                    <td className="px-5 py-3.5 text-app text-xs">{idx + 1}</td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 bg-purple-500/10 border border-purple-500/20 rounded-lg flex items-center justify-center flex-shrink-0">
                          <Package size={12} className="text-purple-400" />
                        </div>
                        <span className="text-app-2 font-semibold text-sm">
                          {item.product_name}
                        </span>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-center">
                      <span className="text-xl font-black text-white">{item.qty}</span>
                      <span className="text-muted-2 text-xs ml-1">pcs</span>
                    </td>
                    <td className="px-5 py-3.5 text-right text-muted text-xs">
                      ₹{item.price.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-5 py-3.5 text-right font-black text-app-2">
                      ₹{item.total.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                ))}
                {sale.items.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-app">
                      No items found
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* ── BILL SUMMARY ── */}
        <div className="flex justify-end">
          <div className="w-full sm:w-80 theme-card border border-app rounded-2xl overflow-hidden">
            <div className="flex items-center gap-2 px-5 py-3 border-b border-app theme-panel-2">
              <IndianRupee size={12} className="text-teal-400" />
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-muted">
                Bill Summary
              </span>
            </div>
            <div className="px-5 py-3 space-y-2">
              <div className="flex justify-between items-center text-xs">
                <span className="text-muted-2">Subtotal ({sale.items.length} items)</span>
                <span className="text-muted font-bold">
                  ₹{subtotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                </span>
              </div>
              {subtotal !== sale.total_amount && (
                <div className="flex justify-between items-center text-xs">
                  <span className="text-muted-2">Adjustment</span>
                  <span
                    className={`font-bold ${sale.total_amount > subtotal ? "text-red-400" : "text-emerald-400"}`}
                  >
                    {sale.total_amount > subtotal ? "+" : ""}₹
                    {(sale.total_amount - subtotal).toLocaleString("en-IN", {
                      minimumFractionDigits: 2,
                    })}
                  </span>
                </div>
              )}
              <div className="border-t border-app pt-2 flex justify-between items-center">
                <span className="text-sm font-extrabold text-app-2">Grand Total</span>
                <span className="text-2xl font-black text-white">
                  ₹{sale.total_amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                </span>
              </div>
              {ALLOC_UI && (
                <>
                  <div className="grid grid-cols-3 gap-2 border-t border-app pt-2 text-center">
                    <div>
                      <p className="text-[9px] font-bold uppercase tracking-wider text-muted-2">
                        Bill
                      </p>
                      <p className="text-xs font-black text-app-2">
                        ₹
                        {saleMoneyBill.billed.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                      </p>
                    </div>
                    <div>
                      <p className="text-[9px] font-bold uppercase tracking-wider text-muted-2">
                        Received
                      </p>
                      <p className="text-xs font-black text-emerald-400">
                        ₹
                        {saleMoneyBill.received.toLocaleString("en-IN", {
                          minimumFractionDigits: 2,
                        })}
                      </p>
                    </div>
                    <div>
                      <p className="text-[9px] font-bold uppercase tracking-wider text-muted-2">
                        Remaining
                      </p>
                      <p className="text-xs font-black text-amber-300">
                        ₹
                        {Math.max(0, saleMoneyBill.remaining).toLocaleString("en-IN", {
                          minimumFractionDigits: 2,
                        })}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between border-t border-app pt-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-2">
                      Payment state
                    </span>
                    <PaymentStateBadge state={saleMoneyBill.state} />
                  </div>
                  {billErr && (
                    <p className="text-[10px] font-bold text-amber-300">
                      Bill state unavailable: {billErr}
                    </p>
                  )}
                </>
              )}
              <div className="theme-panel-2 border border-app rounded-xl px-3 py-2 mt-1">
                <p className="text-[10px] text-muted-2 leading-relaxed italic">
                  {numberToWords(sale.total_amount)} Rupees Only
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* ── REMARKS ── */}
        {sale.remarks && (
          <div className="flex items-start gap-3 bg-blue-500/5 border border-blue-500/15 rounded-xl px-4 py-3.5">
            <Info size={14} className="text-blue-400 flex-shrink-0 mt-0.5" />
            <div>
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-blue-400 block mb-0.5">
                Remarks
              </span>
              <p className="text-muted text-sm leading-relaxed">{sale.remarks}</p>
            </div>
          </div>
        )}

        {/* ── FOOTER NOTE ── */}
        <div className="flex items-center justify-center gap-2 py-4 border-t border-app">
          <CheckCircle2 size={12} className="text-app" />
          <p className="text-[11px] text-app font-medium">
            Goods sold are not returnable. Thank you for your business! —{" "}
            {sysInfo.name || "V-Technologies"}
          </p>
        </div>
      </div>

      {/* ══ RECORD PAYMENT (Step C) ══ */}
      {ALLOC_UI && payOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingPay) setPayOpen(false);
          }}
        >
          <div className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-app bg-panel shadow-2xl">
            <div className="flex items-center justify-between border-b border-app px-5 py-3.5 theme-panel-2">
              <h3 className="flex items-center gap-2 text-base font-black text-white">
                <IndianRupee size={16} className="text-emerald-400" /> Record Payment
              </h3>
              <button
                onClick={() => !savingPay && setPayOpen(false)}
                className="text-muted hover:text-white"
              >
                <X size={18} />
              </button>
            </div>
            <div className="space-y-4 p-5">
              <div className="rounded-xl border border-app bg-panel-2 px-3 py-2.5">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div>
                    <p className="text-[9px] font-bold uppercase tracking-wider text-muted-2">
                      Bill
                    </p>
                    <p className="text-xs font-black text-app-2">
                      ₹
                      {saleMoneyBill.billed.toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                      })}
                    </p>
                  </div>
                  <div>
                    <p className="text-[9px] font-bold uppercase tracking-wider text-muted-2">
                      Received
                    </p>
                    <p className="text-xs font-black text-emerald-400">
                      ₹
                      {saleMoneyBill.received.toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                      })}
                    </p>
                  </div>
                  <div>
                    <p className="text-[9px] font-bold uppercase tracking-wider text-muted-2">
                      Remaining
                    </p>
                    <p className="text-xs font-black text-amber-300">
                      ₹
                      {Math.max(0, saleMoneyBill.remaining).toLocaleString("en-IN", {
                        minimumFractionDigits: 2,
                      })}
                    </p>
                  </div>
                </div>
                <div className="mt-2 flex items-center justify-center gap-2 border-t border-app pt-2">
                  <PaymentStateBadge state={saleMoneyBill.state} />
                </div>
                <p className="mt-2 text-center text-[10px] text-muted">
                  Adjusted against Sale {sale.sale_code} · bill_no auto-linked
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-[10px] font-extrabold uppercase tracking-wider text-muted">
                    Amount (₹) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="w-full rounded-xl border border-app bg-app px-3 py-2.5 text-sm text-white outline-none focus:border-emerald-500/60"
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[10px] font-extrabold uppercase tracking-wider text-muted">
                    Discount (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={payDiscount}
                    onChange={(e) => setPayDiscount(e.target.value)}
                    className="w-full rounded-xl border border-app bg-app px-3 py-2.5 text-sm text-white outline-none focus:border-emerald-500/60"
                    placeholder="0.00"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-[10px] font-extrabold uppercase tracking-wider text-muted">
                    Payment Date
                  </label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full rounded-xl border border-app bg-app px-3 py-2.5 text-sm text-white outline-none focus:border-emerald-500/60 [color-scheme:light]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[10px] font-extrabold uppercase tracking-wider text-muted">
                    Mode
                  </label>
                  <select
                    value={payMode}
                    onChange={(e) => setPayMode(e.target.value)}
                    className="w-full rounded-xl border border-app bg-app px-3 py-2.5 text-sm text-white outline-none focus:border-emerald-500/60"
                  >
                    {PAYMENT_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {mode}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-[10px] font-extrabold uppercase tracking-wider text-muted">
                  Remarks
                </label>
                <input
                  type="text"
                  value={payRemarks}
                  onChange={(e) => setPayRemarks(e.target.value)}
                  placeholder="Optional..."
                  className="w-full rounded-xl border border-app bg-app px-3 py-2.5 text-sm text-white outline-none focus:border-emerald-500/60"
                />
              </div>
            </div>
            <div className="flex gap-3 border-t border-app theme-panel-2 px-5 py-4">
              <button
                onClick={() => setPayOpen(false)}
                disabled={savingPay}
                className="flex-1 rounded-xl border border-app bg-app py-3 text-sm font-bold text-muted hover:bg-panel-2 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={savePayment}
                disabled={savingPay}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {savingPay ? <Loader2 size={16} className="animate-spin" /> : null}
                {savingPay ? "Saving..." : "Save Payment"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══ WA PREVIEW (Sprint 3 #14) ══ */}
      {waPreview && (
        <WaPreviewModal
          title="Send WhatsApp Message"
          message={waPreview.msg}
          onMessageChange={(v) => setWaPreview({ ...waPreview, msg: v })}
          onSend={(finalText) => {
            window.open(
              `https://wa.me/91${waPreview.phone}?text=${encodeURIComponent(finalText)}`,
              "_blank"
            );
            setWaPreview(null);
          }}
          onClose={() => setWaPreview(null)}
        />
      )}
    </div>
  );
}
