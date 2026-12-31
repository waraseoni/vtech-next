"use client";
import { useState, useEffect, use, useRef } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { clientDetailKey } from "@/lib/queries/client-detail";
import {
  ArrowLeft,
  IndianRupee,
  Calendar,
  CreditCard,
  Receipt,
  CheckCircle2,
  Loader2,
  Wrench,
  ShoppingCart,
  Wallet,
  TrendingDown,
  Save,
} from "lucide-react";
import Link from "next/link";
import { toast } from "@/lib/toast";
import { logActivity } from "@/lib/activity";
import { PAYMENT_MODES } from "@/lib/payment-enums";
import { JOB_STATUS } from "@/lib/status-colors";
import { buildActiveLoans, type ActiveLoanOption } from "../../clientActionQueries";
import { useClientActionSeed } from "../ClientActionSeed";
import PaymentAllocationPicker from "@/app/components/PaymentAllocationPicker";
import { isPaymentAllocationUiEnabled } from "@/lib/payment-allocation-flag";
import {
  isSettledBill,
  validatePaymentAllocations,
  type BillAllocationOption,
  type PaymentAllocationDraft,
} from "@/lib/payment-allocation";
import {
  fetchAllocationBills,
  recordPaymentWithAllocations,
} from "@/lib/payment-allocation-client";

// ─────────────────────────────────────────────────────────────────────────────
// TIMEZONE HELPERS — IST (UTC+5:30)
// ─────────────────────────────────────────────────────────────────────────────
/**
 * BUG FIX 1: new Date().toISOString().split('T')[0] returns UTC date.
 * At 11:50 PM IST, UTC is already next day → wrong default date.
 * todayIST() uses Intl to get the actual current date in Asia/Kolkata.
 */
function todayIST(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const p: Record<string, string> = {};
  parts.forEach((x) => {
    p[x.type] = x.value;
  });
  return `${p.year}-${p.month}-${p.day}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────
const inr = (n: number) => "₹" + Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2 });

const inputCls =
  "w-full px-4 py-3 bg-panel-2 border border-app rounded-xl text-white font-bold text-sm placeholder:text-app outline-none focus:border-blue-500/60 focus:ring-1 focus:ring-blue-500/20 transition-all [color-scheme:dark]";

const labelCls =
  "flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.18em] text-muted mb-2";

// ─────────────────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────────────────
type JobOption = {
  id: number;
  job_id: string;
  code?: string;
  item: string;
  amount: number;
  status: number;
};
type SaleOption = { id: number; sale_code: string; total_amount: number };

// ─────────────────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────────────────
export default function AddPaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  const router = useRouter();
  const queryClient = useQueryClient();
  const clientId = parseInt(resolvedParams.id);
  const paySeed = useClientActionSeed("pay");
  // STEP C kill-switch: OFF me picker/API write nahi — purana direct insert hi chalega.
  const allocationUiEnabled = isPaymentAllocationUiEnabled();

  const [fetchingMeta, setFetchingMeta] = useState(!paySeed);
  const [loading, setLoading] = useState(false);
  const [clientName, setClientName] = useState(paySeed?.name ?? "");
  const [balance, setBalance] = useState<number | null>(paySeed ? paySeed.balance : null);
  const [allJobs, setAllJobs] = useState<JobOption[]>(paySeed?.jobs ?? []);
  // Settled jobs/sales (remaining<=0) hidden from selection — see filter effect below
  const [jobs, setJobs] = useState<JobOption[]>(paySeed?.jobs ?? []);
  const [allSales, setAllSales] = useState<SaleOption[]>(paySeed?.directSales ?? []);
  const [directSales, setDirectSales] = useState<SaleOption[]>(paySeed?.directSales ?? []);
  const [loans, setLoans] = useState<ActiveLoanOption[]>(paySeed?.loans ?? []);

  // STEP C: bill options + draft allocations. Loan flow inhe kabhi touch nahi karta.
  // Server seed available ho to pehli paint se picker ready — warna API fetch.
  const [allocationBills, setAllocationBills] = useState<BillAllocationOption[]>(
    paySeed?.allocationBills ?? []
  );
  const [allocations, setAllocations] = useState<PaymentAllocationDraft[]>([]);
  const [loadingBills, setLoadingBills] = useState(!paySeed?.allocationBills);
  const prefilledKeyRef = useRef("");
  const autoAmountRef = useRef<number | null>(null);

  // BUG FIX 1: default date = todayIST(), not toISOString().split('T')[0]
  const [amount, setAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(todayIST);
  const [discount, setDiscount] = useState("0");
  const [paymentMode, setPaymentMode] = useState("Cash");
  const [remarks, setRemarks] = useState("");
  const [referenceType, setReferenceType] = useState<"none" | "job" | "sale" | "loan">("none");
  const [selectedJobId, setSelectedJobId] = useState("");
  const [billNo, setBillNo] = useState("");
  const [selectedLoanId, setSelectedLoanId] = useState("");

  // ── FETCH ──────────────────────────────────────────────────────────────
  useEffect(() => {
    if (paySeed) return;
    const fetchData = async () => {
      setFetchingMeta(true);
      try {
        // BUG FIX 3: table = client_list (not "clients")
        // BUG FIX 4: columns = firstname/middlename/lastname (not "name")
        // BUG FIX 16: filter delete_flag = 0
        const { data: cd } = await supabase
          .from("client_list")
          .select("firstname, middlename, lastname, opening_balance")
          .eq("id", clientId)
          .eq("delete_flag", 0)
          .single();

        if (cd) {
          setClientName([cd.firstname, cd.middlename, cd.lastname].filter(Boolean).join(" "));

          // BUG FIX 12: calculate live balance to show context
          // Canonical PHP formula: sirf Delivered (status=5) jobs billed hote hain;
          // service payments (loan_id null/0) + active loans ka hisaab lagta hai.
          const [{ data: txns }, { data: sales }, { data: pays }, { data: loansData }] =
            await Promise.all([
              supabase
                .from("transaction_list")
                .select("amount")
                .eq("client_name", String(clientId))
                .eq("status", 5),
              supabase.from("direct_sales").select("total_amount").eq("client_id", clientId),
              supabase
                .from("client_payments")
                .select("amount, discount, loan_id")
                .eq("client_id", clientId),
              supabase
                .from("client_loans")
                .select(
                  "id, principal_amount, total_payable, emi_amount, loan_date, remarks, status"
                )
                .eq("client_id", clientId)
                .eq("status", 1)
                .order("loan_date", { ascending: false }),
            ]);
          const activeLoanIds = new Set((loansData || []).map((l) => l.id));
          let loanRepaid = 0;
          const repairBilled = (txns || []).reduce((s, j) => s + (j.amount || 0), 0);
          const directBilled = (sales || []).reduce((s, d) => s + (d.total_amount || 0), 0);
          let totalPaid = 0;
          (pays || []).forEach((p) => {
            const credit = p.amount + (p.discount || 0);
            if (!p.loan_id) totalPaid += credit;
            else if (activeLoanIds.has(p.loan_id)) loanRepaid += credit;
          });
          const loanGiven = (loansData || []).reduce((s, l) => s + (l.total_payable || 0), 0);
          setBalance(
            cd.opening_balance + repairBilled + directBilled - totalPaid + loanGiven - loanRepaid
          );
          setLoans(
            buildActiveLoans(
              (loansData || []) as Parameters<typeof buildActiveLoans>[0],
              (pays || []) as Parameters<typeof buildActiveLoans>[1]
            )
          );
        }

        // BUG FIX 5: table = transaction_list (not "jobs")
        // BUG FIX 6: item_name→item, final_bill→amount, created_at→date_created, client_id→client_name(text)
        // BUG FIX 7: status is numeric — Cancelled=4, Delivered=5 (not string values)
        // STEP B: delivered/cancelled jobs bhi dikhaayein — payment link ke liye sab zaroori hain.
        const { data: jobsData } = await supabase
          .from("transaction_list")
          .select("id, job_id, code, item, amount, status")
          .eq("client_name", String(clientId))
          .order("date_created", { ascending: false });
        setAllJobs(jobsData || []);

        // BUG FIX 8: created_at → date_created
        const { data: salesData } = await supabase
          .from("direct_sales")
          .select("id, sale_code, total_amount")
          .eq("client_id", clientId)
          .order("date_created", { ascending: false });
        setAllSales(salesData || []);
      } catch (err) {
        console.error("fetchData:", err instanceof Error ? err.message : JSON.stringify(err));
      } finally {
        setFetchingMeta(false);
      }
    };
    fetchData();
  }, [clientId, paySeed]);

  // STEP C: allocation bills read-only API se (server read helper isi route se
  // fetchClientAllocationData() call karta hai). Kill-switch OFF par koi network
  // nahi — purana form waise hi chalega.
  useEffect(() => {
    // Read-only bills legacy path (alloc UI OFF) me bhi load hote hain — settlement guard ke liye zaroori.
    if (!Number.isFinite(clientId) || clientId <= 0) return;
    // Seed safe hai (server RSC se aata hai) — extra round-trip ki zarurat nahi.
    if (paySeed?.allocationBills) {
      setAllocationBills(paySeed.allocationBills);
      setLoadingBills(false);
      return;
    }
    let alive = true;
    setLoadingBills(true);
    fetchAllocationBills(clientId)
      .then((rows) => {
        if (alive) setAllocationBills(rows);
      })
      .catch((err) => {
        // Bills load fail hone par form usable rehta hai — payment On account save ho sakti hai.
        console.error(
          "fetchAllocationBills:",
          err instanceof Error ? err.message : JSON.stringify(err)
        );
      })
      .finally(() => {
        if (alive) setLoadingBills(false);
      });
    return () => {
      alive = false;
    };
  }, [clientId, paySeed?.allocationBills]);

  // ── DERIVED ────────────────────────────────────────────────────────────
  const netAmount = (parseFloat(amount) || 0) + (parseFloat(discount) || 0);

  const remainingForJob = (jobId: number) =>
    allocationBills.find((b) => b.sourceType === "job" && b.sourceId === jobId)?.remaining;

  const remainingForSale = (saleCode: string) =>
    allocationBills.find((b) => b.sourceType === "sale" && b.sourceCode === saleCode)?.remaining;

  // ── BUG FIX BF1: Hide settled jobs/sales from selection ──
  // Seed aur API dono sirf unsettled bills bhejte hain (BF2), phir bhi
  // isSettledBill se defensive filter — settled kabhi select na ho.
  useEffect(() => {
    if (loadingBills) return;
    const unsettledJobIds = new Set(
      allocationBills
        .filter((b) => b.sourceType === "job" && !isSettledBill(b))
        .map((b) => Number(b.sourceId))
    );
    setJobs((allJobs || []).filter((j) => unsettledJobIds.has(j.id)));

    const unsettledSaleCodes = new Set(
      allocationBills
        .filter((b) => b.sourceType === "sale" && !isSettledBill(b))
        .map((b) => b.sourceCode ?? "")
        .filter(Boolean)
    );
    setDirectSales((allSales || []).filter((s) => unsettledSaleCodes.has(s.sale_code)));
  }, [allocationBills, allJobs, allSales, loadingBills]);

  const hiddenJobCount = Math.max(0, allJobs.length - jobs.length);
  const hiddenSaleCount = Math.max(0, allSales.length - directSales.length);
  const hiddenJobs = allJobs.filter((j) => !jobs.some((x) => x.id === j.id));

  /**
   * Job/sale select hote hi ek allocation prefill — user chahe to picker me
   * badal sakta hai. Amount badalne par sirf tab update karte hain jab draft
   * abhi bhi hamara auto-generated draft ho (manual edit overwrite nahi).
   */
  useEffect(() => {
    if (!allocationUiEnabled) return;
    if (referenceType !== "job" && referenceType !== "sale") return;
    const selected = referenceType === "job" ? selectedJobId : billNo;
    if (!selected) return;
    const key = `${referenceType}:${selected}`;
    // job_id/sale_code seed se aate hain — unhe allocation bill se match karo.
    const bill =
      referenceType === "job"
        ? (() => {
            const job = allJobs.find((j) => String(j.id) === selectedJobId);
            return job
              ? allocationBills.find((b) => b.sourceType === "job" && b.sourceId === job.id)
              : undefined;
          })()
        : allocationBills.find((b) => b.sourceType === "sale" && b.sourceCode === billNo);
    if (!bill) return;

    const cap = bill.remaining > 0 ? bill.remaining : bill.billed;
    const value = Math.min(Math.max(0, netAmount), cap > 0 ? cap : netAmount);
    const firstForRef = prefilledKeyRef.current !== key;
    // Amount pehle blank hone par bhi auto-empty draft track karna zaroori hai —
    // amount likhne par allocation apne aap populate ho jaye.
    const stillAuto =
      !firstForRef &&
      autoAmountRef.current != null &&
      ((allocations.length === 0 && autoAmountRef.current === 0) ||
        (allocations.length === 1 &&
          allocations[0].sourceType === bill.sourceType &&
          allocations[0].sourceId === bill.sourceId &&
          Math.abs(allocations[0].amount - autoAmountRef.current) < 0.005));
    if (firstForRef) {
      prefilledKeyRef.current = key;
    } else if (!stillAuto || Math.abs((allocations[0]?.amount ?? -1) - value) < 0.005) {
      // Manual edit ya pehle se same value — dobara setState mat karo.
      return;
    }

    autoAmountRef.current = value;
    setAllocations(
      value > 0
        ? [
            {
              sourceType: bill.sourceType,
              sourceId: bill.sourceId,
              amount: value,
              sourceCode: bill.sourceCode,
              label: bill.label,
            },
          ]
        : []
    );
  }, [
    allocationUiEnabled,
    referenceType,
    selectedJobId,
    billNo,
    allJobs,
    allocationBills,
    netAmount,
    allocations,
  ]);

  // ── SUBMIT ─────────────────────────────────────────────────────────────
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(amount);
    if (!amount || amt <= 0) {
      toast.error("Valid amount enter karo!");
      return;
    }
    if (referenceType === "job" && !selectedJobId) {
      toast.error("Job select karo!");
      return;
    }
    if (referenceType === "sale" && !billNo) {
      toast.error("Sale select karo!");
      return;
    }
    if (referenceType === "loan" && !selectedLoanId) {
      toast.error("Loan select karo!");
      return;
    }
    if (referenceType === "loan" && selectedLoanId) {
      const loan = loans.find((l) => String(l.id) === selectedLoanId);
      if (loan && amt > loan.balance) {
        toast.error(`Loan balance se zyada nahi! Max: ${inr(loan.balance)}`);
        return;
      }
    }

    setLoading(true);
    try {
      let referenceLabel = "No reference (On account)";
      let insertedId: number | undefined | null;

      // STEP C: non-loan payments allocation API se (cash + adjustment atomic).
      // Loan flow neeche wale direct insert me hi rehta hai — koi allocation nahi.
      if (allocationUiEnabled && referenceType !== "loan") {
        const checked = validatePaymentAllocations(allocations, netAmount, allocationBills);
        if (!checked.ok) {
          toast.error(checked.errors.join(" "));
          return;
        }
        if (referenceType === "job" && selectedJobId) {
          const job = allJobs.find((j) => String(j.id) === selectedJobId);
          referenceLabel = `Job #${job?.job_id ?? selectedJobId}`;
        } else if (referenceType === "sale" && billNo) {
          referenceLabel = `Sale ${billNo}`;
        }

        const saved = await recordPaymentWithAllocations({
          clientId,
          amount: amt,
          discount: parseFloat(discount) || 0,
          paymentDate,
          paymentMode,
          paymentType: "Full",
          remarks: remarks.trim() || null,
          // net_amount DB-generated hai — payload me kabhi nahi bhejte.
          allocations: checked.allocations,
        });
        insertedId = saved.paymentId;
      } else {
        const paymentData: Record<string, unknown> = {
          client_id: clientId,
          amount: amt,
          // BUG FIX 2: save with +05:30 offset so Supabase stores correct UTC
          // Plain "YYYY-MM-DD" → Supabase treats as UTC midnight → reads back as prev day in IST
          payment_date: `${paymentDate}T00:00:00+05:30`,
          discount: parseFloat(discount) || 0,
          // net_amount is GENERATED ALWAYS AS (amount + discount) in DB — never insert it
          payment_mode: paymentMode,
          remarks: remarks.trim() || null,
        };

        // ── BUG FIX BF3: Legacy path settlement guard (data integrity) ──
        // Settlement check hona chahiye taaki settled job/sale par dobara payment na ho sake.
        if (referenceType === "job" && selectedJobId) {
          const job = allJobs.find((j) => String(j.id) === selectedJobId);
          const jobBill = job
            ? allocationBills?.find((b) => b.sourceType === "job" && b.sourceId === job.id)
            : undefined;
          if (jobBill && isSettledBill(jobBill)) {
            setLoading(false);
            toast.error("Ye job fully settle ho chuka hai — dobara payment nahi daala ja sakta.");
            return;
          }
          paymentData.job_id = job?.job_id ?? null;
          referenceLabel = `Job #${job?.job_id ?? selectedJobId}`;
        } else if (referenceType === "sale" && billNo) {
          const saleBill = allocationBills?.find(
            (b) => b.sourceType === "sale" && b.sourceCode === billNo
          );
          if (saleBill && isSettledBill(saleBill)) {
            setLoading(false);
            toast.error("Ye sale fully settle ho chuka hai — dobara payment nahi daala ja sakta.");
            return;
          }
          paymentData.bill_no = billNo;
          referenceLabel = `Sale ${billNo}`;
        } else if (referenceType === "loan" && selectedLoanId) {
          const loan = loans.find((l) => String(l.id) === selectedLoanId);
          paymentData.loan_id = Number(selectedLoanId);
          // STEP B: payment_type enum me "Loan EMI" nahi hai — valid Full/Partial likho.
          paymentData.payment_type = loan && amt < loan.emi_amount ? "Partial" : "Full";
          referenceLabel = `Loan LN-${String(selectedLoanId).padStart(5, "0")}`;
        }

        const { data: inserted, error } = await supabase
          .from("client_payments")
          .insert([paymentData])
          .select("id")
          .single();
        if (error) throw error;
        insertedId = inserted?.id;
      }

      // STEP B: payment create par bhi audit — job view pehle se log karta tha.
      void logActivity(
        "Added Client Payment",
        "Clients",
        insertedId ?? clientId,
        `Client #${clientId} | ₹${netAmount.toFixed(2)} (${paymentMode}) | ${referenceLabel}`
      );

      toast.success("Payment save ho gayi! ✅", {
        duration: 8000,
        action:
          insertedId != null
            ? {
                label: "Receipt",
                onClick: () =>
                  window.open(
                    `/api/print-payment-receipt?paymentId=${insertedId}`,
                    "_blank",
                    "noopener"
                  ),
              }
            : undefined,
      });
      // BUG FIX 11: don't push + refresh (causes warning on unmounted component)
      // Use replace — navigates cleanly without stacking history
      //
      // PERF: pehle yahan `await invalidateQueries({refetchType:"all"})` tha —
      // view page to RSC layout se fresh seed lata hai (8 queries server par),
      // isliye browser me wahi 8 queries dobara await karna duplicate + serial
      // kaam tha (nav 400-700ms late). Ab cache sirf synchronously drop hota
      // hai (koi network nahi) — view mount par fresh seed use hota hai.
      queryClient.removeQueries({ queryKey: clientDetailKey(clientId) });
      router.replace(`/clients/${clientId}/view`);
    } catch (err) {
      console.error("insert error:", err instanceof Error ? err.message : JSON.stringify(err));
      toast.error(err instanceof Error ? err.message : "Payment save mein galti!");
    } finally {
      setLoading(false);
    }
  };

  // ─────────────────────────────────────────────────────────────────────────
  // RENDER
  // ─────────────────────────────────────────────────────────────────────────
  return (
    // BUG FIX 13: dark theme — bg-app matching rest of app
    <div className="min-h-screen bg-app text-white font-sans">
      <div className="max-w-2xl mx-auto p-4 md:p-6 space-y-4">
        {/* ── HEADER ──────────────────────────────────────────────────── */}
        <div className="relative overflow-hidden bg-panel rounded-3xl border border-app p-5">
          <div
            className="absolute inset-0 opacity-[0.025]"
            style={{
              backgroundImage: "radial-gradient(circle,#fff 1px,transparent 1px)",
              backgroundSize: "24px 24px",
            }}
          />
          <div className="absolute -top-12 -right-12 w-48 h-48 bg-emerald-600/8 rounded-full blur-3xl pointer-events-none" />
          <div className="relative flex items-center gap-4">
            <Link
              href={`/clients/${clientId}/view`}
              className="w-10 h-10 flex items-center justify-center bg-panel-2 border border-app hover:border-muted rounded-xl text-muted hover:text-white transition-all flex-shrink-0"
            >
              <ArrowLeft size={17} />
            </Link>
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <div className="w-11 h-11 bg-gradient-to-br from-emerald-500 to-emerald-700 rounded-xl flex items-center justify-center shadow-lg shadow-emerald-900/40 flex-shrink-0">
                <IndianRupee className="text-white" size={20} />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg font-black tracking-tight text-white leading-none">
                  Add Payment
                </h1>
                <p className="text-[10px] text-muted font-black uppercase tracking-[0.2em] mt-1 truncate">
                  {fetchingMeta ? "Loading…" : clientName || `Client #${clientId}`}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* ── BALANCE CONTEXT CARD (BUG FIX 12) ──────────────────────── */}
        {balance !== null && (
          <div
            className={`rounded-2xl border p-4 flex items-center gap-4 ${
              balance > 0
                ? "bg-red-500/8 border-red-500/20"
                : "bg-emerald-500/8 border-emerald-500/20"
            }`}
          >
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${
                balance > 0 ? "bg-red-500/15 text-red-400" : "bg-emerald-500/15 text-emerald-400"
              }`}
            >
              {balance > 0 ? <TrendingDown size={18} /> : <CheckCircle2 size={18} />}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[10px] font-black uppercase tracking-wider text-muted">
                {balance > 0 ? "Outstanding Balance (Due)" : "Advance / Credit"}
              </p>
              <p
                className={`text-xl font-black mt-0.5 ${balance > 0 ? "text-red-400" : "text-emerald-400"}`}
              >
                {inr(balance)}
              </p>
            </div>
            {balance > 0 && (
              <button
                type="button"
                onClick={() => setAmount(balance.toFixed(2))}
                className="text-[10px] font-black uppercase tracking-wider px-3 py-2 rounded-xl bg-red-500/15 border border-red-500/25 text-red-400 hover:bg-red-500/25 transition-all whitespace-nowrap flex-shrink-0"
              >
                Full Amount
              </button>
            )}
          </div>
        )}

        {/* ── FORM ────────────────────────────────────────────────────── */}
        <div className="bg-panel rounded-3xl border border-app p-5 md:p-6">
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Amount + Date */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>
                  <IndianRupee size={13} className="text-emerald-400" />
                  Amount Received <span className="text-red-400 ml-0.5">*</span>
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>
                  <Calendar size={13} className="text-blue-400" />
                  Payment Date <span className="text-red-400 ml-0.5">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className={inputCls}
                />
              </div>
            </div>

            {/* Discount + Net preview */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Discount (if any)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                  placeholder="0.00"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>
                  <Wallet size={13} className="text-violet-400" />
                  Net Amount (preview)
                </label>
                <div
                  className={`${inputCls} flex items-center gap-2 opacity-75 cursor-not-allowed`}
                >
                  <span className={netAmount >= 0 ? "text-emerald-400" : "text-red-400"}>
                    {amount ? inr(netAmount) : "—"}
                  </span>
                  {amount && parseFloat(discount) > 0 && (
                    <span className="text-app text-xs">
                      ({amount} + {discount})
                    </span>
                  )}
                </div>
                <p className="text-[9px] text-app mt-1 ml-1">Auto-calculated by database</p>
              </div>
            </div>

            {/* Payment Mode — pill buttons */}
            <div>
              <label className={labelCls}>
                <CreditCard size={13} className="text-blue-400" />
                Payment Mode <span className="text-red-400 ml-0.5">*</span>
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {PAYMENT_MODES.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setPaymentMode(mode)}
                    className={`py-2.5 px-3 rounded-xl text-xs font-black border transition-all ${
                      paymentMode === mode
                        ? "bg-blue-600 border-blue-500 text-white shadow-lg shadow-blue-600/20"
                        : "bg-panel-2 border-app text-muted hover:border-muted hover:text-app-2"
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            {/* Reference */}
            <div>
              <label className={labelCls}>
                <Receipt size={13} className="text-amber-400" />
                Reference (legacy link, optional)
              </label>
              <div className="flex gap-2 flex-wrap mb-3">
                {(["none", "job", "sale", "loan"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setReferenceType(t);
                      setSelectedJobId("");
                      setBillNo("");
                      setSelectedLoanId("");
                      // STEP C: purana prefill hatao — naya reference select hone par
                      // effect fresh allocation banayega (loan me koi allocation nahi).
                      prefilledKeyRef.current = "";
                      autoAmountRef.current = null;
                      setAllocations([]);
                    }}
                    className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black border transition-all ${
                      referenceType === t
                        ? "bg-amber-500/20 border-amber-500/30 text-amber-300"
                        : "bg-panel-2 border-app text-muted hover:border-muted hover:text-app-2"
                    }`}
                  >
                    {t === "none" && "No Reference"}
                    {t === "job" && (
                      <>
                        <Wrench size={11} />
                        Link to Job
                      </>
                    )}
                    {t === "sale" && (
                      <>
                        <ShoppingCart size={11} />
                        Link to Sale
                      </>
                    )}
                    {t === "loan" && (
                      <>
                        <Wallet size={11} />
                        Link to Loan
                      </>
                    )}
                  </button>
                ))}
              </div>

              {referenceType === "job" && (
                <select
                  value={selectedJobId}
                  onChange={(e) => {
                    prefilledKeyRef.current = "";
                    autoAmountRef.current = null;
                    setSelectedJobId(e.target.value);
                  }}
                  className={inputCls}
                >
                  <option value="">— Select a job —</option>
                  {jobs.length === 0 && <option disabled>No jobs found</option>}
                  {/* STEP B: saari jobs (Delivered/Cancelled sahit) + status label */}
                  {jobs.map((job) => (
                    <option key={job.id} value={String(job.id)}>
                      {job.job_id || `#${job.id}`}
                      {job.code ? ` [${job.code}]` : ""} — {job.item} — {inr(job.amount || 0)} ·{" "}
                      {JOB_STATUS[job.status]?.label ?? "Unknown"}
                      {allocationUiEnabled && remainingForJob(job.id) !== undefined && (
                        <> · Remaining {inr(remainingForJob(job.id)!)}</>
                      )}
                    </option>
                  ))}
                </select>
              )}

              {referenceType === "sale" && (
                <select
                  value={billNo}
                  onChange={(e) => {
                    prefilledKeyRef.current = "";
                    autoAmountRef.current = null;
                    setBillNo(e.target.value);
                  }}
                  className={inputCls}
                >
                  <option value="">— Select a sale —</option>
                  {directSales.length === 0 && <option disabled>No direct sales found</option>}
                  {directSales.map((sale) => (
                    <option key={sale.id} value={sale.sale_code}>
                      {sale.sale_code} — {inr(sale.total_amount)}
                      {remainingForSale(sale.sale_code) !== undefined && (
                        <> · Remaining {inr(remainingForSale(sale.sale_code)!)}</>
                      )}
                    </option>
                  ))}
                </select>
              )}

              {referenceType === "loan" && (
                <select
                  value={selectedLoanId}
                  onChange={(e) => setSelectedLoanId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">— Select an active loan —</option>
                  {loans.length === 0 && <option disabled>No active loans found</option>}
                  {loans.map((loan) => (
                    <option key={loan.id} value={String(loan.id)}>
                      LN-{String(loan.id).padStart(5, "0")} — {inr(loan.balance)} due
                    </option>
                  ))}
                </select>
              )}

              {(referenceType === "job" || referenceType === "sale") &&
                (referenceType === "job" ? hiddenJobCount : hiddenSaleCount) > 0 && (
                  <details className="mt-2 rounded-xl border border-app bg-panel-2/40 px-3 py-2">
                    <summary className="cursor-pointer text-[11px] font-bold text-emerald-400 select-none">
                      ✅ {referenceType === "job" ? hiddenJobCount : hiddenSaleCount}{" "}
                      {referenceType === "job" ? "jobs" : "sales"} already settled (hidden from
                      selection)
                    </summary>
                    {referenceType === "job" ? (
                      <div className="mt-2 space-y-1">
                        {hiddenJobs.map((j) => (
                          <div key={j.id} className="text-[11px] text-muted font-semibold">
                            {j.job_id || `#${j.id}`} — {j.item} · Settled
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="mt-2 space-y-1">
                        {allSales
                          .filter((s) => !directSales.some((x) => x.id === s.id))
                          .map((s) => (
                            <div key={s.id} className="text-[11px] text-muted font-semibold">
                              {s.sale_code} — {inr(s.total_amount)} · Settled
                            </div>
                          ))}
                      </div>
                    )}
                  </details>
                )}

              {allocationUiEnabled && referenceType === "none" && (
                <p className="mt-2 text-[10px] leading-relaxed text-muted">
                  On account payment — koi legacy job/sale link nahi. Neeche bills choose karke is
                  payment ko adjust kar sakte hain (multiple bills allowed).
                </p>
              )}
            </div>

            {/* STEP C: bill-wise adjustment. Loan reference me ye UI nahi —
                kill-switch OFF par bhi purana form same rehta hai. */}
            {allocationUiEnabled && referenceType !== "loan" && (
              <div className="rounded-2xl border border-app bg-panel-2/40 p-3">
                <PaymentAllocationPicker
                  bills={allocationBills}
                  netAmount={netAmount}
                  value={allocations}
                  onChange={setAllocations}
                  disabled={loading || loadingBills}
                />
              </div>
            )}

            {/* Remarks */}
            <div>
              <label className={labelCls}>Remarks</label>
              <textarea
                rows={3}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Koi notes ya reason…"
                className={`${inputCls} resize-none`}
              />
            </div>

            {/* Summary strip */}
            {amount && parseFloat(amount) > 0 && (
              <div className="bg-panel-2 rounded-2xl border border-app p-4 space-y-2.5">
                <p className="text-[10px] font-black uppercase tracking-wider text-muted-2">
                  Payment Summary
                </p>
                <div className="flex justify-between text-sm">
                  <span className="text-muted">Amount</span>
                  <span className="text-white font-bold">{inr(parseFloat(amount) || 0)}</span>
                </div>
                {parseFloat(discount) > 0 && (
                  <div className="flex justify-between text-sm">
                    <span className="text-muted">Discount</span>
                    <span className="text-amber-400 font-bold">− {inr(parseFloat(discount))}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm border-t border-app pt-2">
                  <span className="text-muted font-black">Net Received</span>
                  <span className="text-emerald-400 font-black text-base">{inr(netAmount)}</span>
                </div>
                {balance !== null && balance > 0 && (
                  <div className="flex justify-between text-sm">
                    <span className="text-muted">Remaining After</span>
                    <span
                      className={`font-black ${balance - netAmount > 0 ? "text-red-400" : "text-emerald-400"}`}
                    >
                      {inr(Math.max(0, balance - netAmount))}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-xs text-muted-2">
                  <span>Mode</span>
                  <span>{paymentMode}</span>
                </div>
              </div>
            )}

            {/* Submit */}
            <div className="flex items-center gap-3 pt-1">
              <button
                type="submit"
                disabled={loading}
                className="flex-1 py-3.5 bg-emerald-600 hover:bg-emerald-500 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-2xl font-black flex items-center justify-center gap-2 transition-all shadow-lg shadow-emerald-600/20 text-sm uppercase tracking-wide"
              >
                {loading ? (
                  <>
                    <Loader2 size={17} className="animate-spin" />
                    Saving…
                  </>
                ) : (
                  <>
                    <Save size={17} strokeWidth={2.5} />
                    Save Payment
                  </>
                )}
              </button>
              <Link
                href={`/clients/${clientId}/view`}
                className="px-6 py-3.5 bg-panel-2 border border-app hover:border-muted text-muted hover:text-white rounded-2xl font-bold text-sm transition-all no-underline"
              >
                Cancel
              </Link>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
