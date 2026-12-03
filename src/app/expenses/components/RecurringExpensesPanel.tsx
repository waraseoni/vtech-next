"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  IndianRupee,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  Save,
  ShieldCheck,
  SkipForward,
  Unlock,
  Users,
  X,
} from "lucide-react";
import {
  EXPENSE_FREQUENCIES,
  EXPENSE_FREQUENCY_LABELS,
  addPeriods,
  currentPeriodKey,
  expenseMoney,
  formatExpenseDate,
  formatPeriodLabel,
  isBillOverdue,
  isPeriodKey,
  type ExpenseBill,
  type ExpenseBillsPayload,
  type ExpenseFrequency,
  type RecurringExpense,
} from "@/lib/expense-bills";
import { todayIST } from "@/lib/dateUtils";
import { toast } from "@/lib/toast";

type Props = {
  initial: ExpenseBillsPayload | null;
  initialPeriod?: string;
  isAdmin: boolean;
};

type TemplateForm = {
  id: number | null;
  title: string;
  category: string;
  expected_amount: string;
  frequency: ExpenseFrequency;
  due_day: string;
  start_date: string;
  end_date: string;
  notes: string;
};

type PayForm = {
  bill: ExpenseBill;
  amount: string;
  paidOn: string;
  remarks: string;
};

type SkipForm = {
  bill: ExpenseBill;
  reason: string;
};

function emptyTemplate(): TemplateForm {
  return {
    id: null,
    title: "",
    category: "",
    expected_amount: "",
    frequency: "monthly",
    due_day: "5",
    start_date: todayIST(),
    end_date: "",
    notes: "",
  };
}

function toTemplateForm(template: RecurringExpense): TemplateForm {
  return {
    id: template.id,
    title: template.title,
    category: template.category,
    expected_amount: String(template.expected_amount || ""),
    frequency: template.frequency,
    due_day: String(template.due_day),
    start_date: template.start_date,
    end_date: template.end_date || "",
    notes: template.notes || "",
  };
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

export default function RecurringExpensesPanel({ initial, initialPeriod, isAdmin }: Props) {
  const startPeriod = isPeriodKey(initialPeriod)
    ? initialPeriod
    : initial?.period && isPeriodKey(initial.period)
      ? initial.period
      : currentPeriodKey(todayIST());

  const [data, setData] = useState<ExpenseBillsPayload | null>(initial);
  const [period, setPeriod] = useState(startPeriod);
  const [loading, setLoading] = useState(!initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [templateForm, setTemplateForm] = useState<TemplateForm | null>(null);
  const [payForm, setPayForm] = useState<PayForm | null>(null);
  const [skipForm, setSkipForm] = useState<SkipForm | null>(null);
  const [accessOpen, setAccessOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const today = todayIST();

  const loadPeriod = useCallback(async (nextPeriod: string) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/expense-bills?period=${encodeURIComponent(nextPeriod)}`, {
        cache: "no-store",
      });
      const json = await readJson(res);
      if (!res.ok) throw new Error(String(json.error || "Recurring expenses load nahi hue."));
      setData(json.data as ExpenseBillsPayload);
      setPeriod(nextPeriod);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Recurring expenses load nahi hue.");
    } finally {
      setLoading(false);
    }
  }, []);

  const runAction = useCallback(
    async (action: string, extra: Record<string, unknown> = {}) => {
      setBusy(true);
      setError("");
      try {
        const res = await fetch("/api/expense-bills", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, period, ...extra }),
        });
        const json = await readJson(res);
        if (!res.ok) throw new Error(String(json.error || "Action fail ho gaya."));
        setData(json.data as ExpenseBillsPayload);
        return true;
      } catch (e) {
        const message = e instanceof Error ? e.message : "Action fail ho gaya.";
        setError(message);
        toast.error(message);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [period]
  );

  // Pehli visit par bills materialize karo (idempotent), phir selected period load.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch("/api/expense-bills", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "ensure", period: startPeriod }),
        });
        const json = await readJson(res);
        if (!res.ok) throw new Error(String(json.error || "Recurring expenses load nahi hue."));
        if (!cancelled) {
          setData(json.data as ExpenseBillsPayload);
          setPeriod(startPeriod);
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Recurring expenses load nahi hue.");
          // Ensure fail ho to read-only GET fallback.
          await loadPeriod(startPeriod);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pendingBills = useMemo(
    () => (data?.bills ?? []).filter((bill) => bill.status === "pending"),
    [data]
  );
  const resolvedBills = useMemo(
    () => (data?.bills ?? []).filter((bill) => bill.status !== "pending"),
    [data]
  );
  const activeTemplates = useMemo(
    () => (data?.templates ?? []).filter((template) => template.is_active),
    [data]
  );
  const archivedTemplates = useMemo(
    () => (data?.templates ?? []).filter((template) => !template.is_active),
    [data]
  );

  const shiftPeriod = (delta: number) => {
    if (busy) return;
    void loadPeriod(addPeriods(period, delta));
  };

  const submitTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!templateForm) return;
    const ok = await runAction("save-template", {
      id: templateForm.id,
      template: {
        title: templateForm.title,
        category: templateForm.category,
        expected_amount: Number(templateForm.expected_amount),
        frequency: templateForm.frequency,
        due_day: Number(templateForm.due_day),
        start_date: templateForm.start_date,
        end_date: templateForm.end_date || null,
        notes: templateForm.notes || null,
        is_active: true,
      },
    });
    if (ok) {
      toast.success(
        templateForm.id ? "Recurring expense update ho gaya." : "Recurring expense add ho gaya."
      );
      setTemplateForm(null);
    }
  };

  const submitPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payForm) return;
    const ok = await runAction("pay", {
      billId: payForm.bill.id,
      amount: Number(payForm.amount),
      paidOn: payForm.paidOn,
      remarks: payForm.remarks,
    });
    if (ok) {
      toast.success("Payment record ho gaya — expense list me entry aa gayi.");
      setPayForm(null);
    }
  };

  const submitSkip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!skipForm) return;
    const ok = await runAction("skip", {
      billId: skipForm.bill.id,
      reason: skipForm.reason,
    });
    if (ok) {
      toast.success("Bill skip mark ho gaya.");
      setSkipForm(null);
    }
  };

  const archiveTemplate = async (template: RecurringExpense) => {
    if (!window.confirm(`"${template.title}" archive karein? Purane bills history me rahenge.`))
      return;
    const ok = await runAction("archive-template", { id: template.id });
    if (ok) toast.success("Template archive ho gaya.");
  };

  const restoreTemplate = async (template: RecurringExpense) => {
    const ok = await runAction("restore-template", { id: template.id });
    if (ok) toast.success("Template wapas active ho gaya.");
  };

  const closeMonth = async () => {
    if (!data) return;
    if (!isAdmin) {
      toast.error("Month close sirf admin/developer kar sakta hai.");
      return;
    }
    if (data.summary.pending_count > 0) {
      toast.error("Pehle pending bills paid ya skip karo.");
      return;
    }
    if (
      !window.confirm(
        `${formatPeriodLabel(period)} close karein? Iske baad naye bills sirf next month se aayenge.`
      )
    )
      return;
    const ok = await runAction("close-month", {});
    if (ok) toast.success("Month close ho gaya.");
  };

  const reopenMonth = async () => {
    if (!window.confirm(`${formatPeriodLabel(period)} reopen karein?`)) return;
    const ok = await runAction("reopen-month", {});
    if (ok) toast.success("Month reopen ho gaya.");
  };

  const toggleAccess = async (userId: string, granted: boolean) => {
    const ok = await runAction(granted ? "revoke-access" : "grant-access", { userId });
    if (ok) toast.success(granted ? "Staff access hat gaya." : "Staff access de diya.");
  };

  if (!data) {
    return (
      <div className="bg-panel border border-app rounded-2xl p-6 text-center space-y-2">
        {loading ? (
          <>
            <Loader2 className="animate-spin text-blue-400 mx-auto" size={22} />
            <p className="text-xs text-muted font-bold">Recurring expenses load ho rahe hain…</p>
          </>
        ) : (
          <>
            <AlertTriangle className="text-amber-400 mx-auto" size={22} />
            <p className="text-sm text-white font-bold">Recurring expenses available nahi hain.</p>
            <p className="text-[11px] text-muted">
              {error || "Migration apply hone ke baad ye tab chalega."}
            </p>
          </>
        )}
      </div>
    );
  }

  const summary = data.summary;
  const canClose = summary.pending_count === 0 && data.bills.length > 0;

  return (
    <div className="space-y-3.5">
      {/* Header + month navigation */}
      <div className="bg-panel border border-app rounded-2xl p-3 sm:p-3.5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 bg-gradient-to-tr from-violet-500 to-indigo-600 rounded-xl flex items-center justify-center shadow-md shadow-violet-500/20 border border-white/10 flex-shrink-0">
            <Repeat size={17} className="text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm sm:text-base font-black text-white tracking-tight">
                Recurring Expenses
              </h2>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-violet-500/10 border border-violet-500/20 text-violet-300">
                {formatPeriodLabel(period)}
              </span>
              {data.month_close && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/10 border border-emerald-500/20 text-emerald-300">
                  <Lock size={9} /> Closed
                </span>
              )}
            </div>
            <p className="text-[10px] sm:text-[11px] text-muted font-medium">
              Fixed bills pehle se track — paid/skip hone par hi month close.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 self-end sm:self-auto">
          <button
            onClick={() => shiftPeriod(-1)}
            disabled={busy}
            className="p-1.5 bg-app hover:bg-panel-2 border border-app rounded-xl text-muted hover:text-white transition-all disabled:opacity-50"
            title="Previous month"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            onClick={() => void loadPeriod(currentPeriodKey(today))}
            disabled={busy}
            className="px-3 py-1.5 bg-app hover:bg-panel-2 border border-app rounded-xl text-[10px] font-bold text-muted hover:text-white transition-all disabled:opacity-50"
          >
            This month
          </button>
          <button
            onClick={() => shiftPeriod(1)}
            disabled={busy}
            className="p-1.5 bg-app hover:bg-panel-2 border border-app rounded-xl text-muted hover:text-white transition-all disabled:opacity-50"
            title="Next month"
          >
            <ChevronRight size={14} />
          </button>
          <button
            onClick={() => setTemplateForm(emptyTemplate())}
            className="inline-flex items-center gap-1 px-3 py-1.5 bg-violet-600 hover:bg-violet-500 rounded-xl text-xs font-bold text-white transition-all shadow-sm active:scale-95 ml-1"
          >
            <Plus size={12} /> Add
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-panel border border-red-500/30 rounded-2xl p-3 text-xs text-red-400 font-bold">
          {error}
        </div>
      )}

      {/* Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-2.5">
        <SummaryCard
          label="Fixed (expected)"
          value={expenseMoney(summary.expected_total)}
          hint={`${data.bills.length} bill${data.bills.length === 1 ? "" : "s"}`}
          icon={<CalendarClock size={13} className="text-blue-400" />}
        />
        <SummaryCard
          label="Paid"
          value={expenseMoney(summary.paid_total)}
          hint={`${summary.paid_count} settled`}
          tone="text-emerald-400"
          icon={<CheckCircle2 size={13} className="text-emerald-400" />}
        />
        <SummaryCard
          label="Pending"
          value={expenseMoney(summary.pending_total)}
          hint={`${summary.pending_count} bill${summary.pending_count === 1 ? "" : "s"}`}
          tone={summary.pending_count > 0 ? "text-amber-400" : "text-white"}
          icon={<IndianRupee size={13} className="text-amber-400" />}
        />
        <SummaryCard
          label="Overdue"
          value={String(summary.overdue_count)}
          hint={summary.overdue_count > 0 ? "action chahiye" : "sab time par"}
          tone={summary.overdue_count > 0 ? "text-red-400" : "text-white"}
          icon={<AlertTriangle size={13} className="text-red-400" />}
        />
      </div>

      {/* Month close bar */}
      <div className="bg-panel border border-app rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="text-[11px] text-muted">
          {data.month_close ? (
            <>
              <span className="text-emerald-400 font-bold">Month closed</span>{" "}
              {formatExpenseDate(data.month_close.closed_at.slice(0, 10))} par. Reopen sirf
              admin/developer.
            </>
          ) : summary.pending_count > 0 ? (
            <>
              <span className="text-amber-400 font-bold">{summary.pending_count} pending</span> —
              inhe paid ya skip karke month close karo.
            </>
          ) : (
            "Sab fixed bills settle hain — month close kar sakte ho."
          )}
        </div>
        <div className="flex gap-1.5">
          {data.month_close ? (
            isAdmin ? (
              <button
                onClick={() => void reopenMonth()}
                disabled={busy}
                className="inline-flex items-center gap-1 px-3 py-1.5 bg-app hover:bg-panel-2 border border-app rounded-xl text-[10px] font-bold text-muted hover:text-white transition-all disabled:opacity-50"
              >
                <Unlock size={11} /> Reopen month
              </button>
            ) : null
          ) : (
            <button
              onClick={() => void closeMonth()}
              disabled={busy || !canClose || !isAdmin}
              className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 rounded-xl text-[10px] font-bold text-white transition-all disabled:opacity-40 disabled:cursor-not-allowed"
              title={
                !isAdmin
                  ? "Month close sirf admin/developer kar sakta hai"
                  : canClose
                    ? "Month close karo"
                    : "Pending bills pehle resolve karo"
              }
            >
              <Lock size={11} /> Close month
            </button>
          )}
          {isAdmin && (
            <button
              onClick={() => setAccessOpen(true)}
              className="inline-flex items-center gap-1 px-3 py-1.5 bg-app hover:bg-panel-2 border border-app rounded-xl text-[10px] font-bold text-muted hover:text-white transition-all"
            >
              <Users size={11} /> Staff access
            </button>
          )}
        </div>
      </div>

      {/* Pending bills */}
      <section className="space-y-2">
        <SectionTitle
          title="Pending bills"
          count={pendingBills.length}
          hint="Due date par reminder; paid hone par expense list me entry."
        />
        {pendingBills.length === 0 ? (
          <EmptyCard
            icon={<CheckCircle2 size={18} className="text-emerald-400" />}
            title="Koi pending bill nahi"
            text={
              activeTemplates.length === 0
                ? "Pehla recurring expense add karo — rent, electricity, internet."
                : "Is mahine ke saare fixed bills settle hain."
            }
          />
        ) : (
          <div className="grid gap-2">
            {pendingBills.map((bill) => {
              const overdue = isBillOverdue(bill, today);
              return (
                <div
                  key={bill.id}
                  className={`bg-panel border rounded-2xl p-3 sm:p-3.5 shadow-sm ${
                    overdue ? "border-red-500/35" : "border-app"
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-black text-white truncate">{bill.title}</p>
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/20 text-[9px] font-bold text-amber-300">
                          {bill.category}
                        </span>
                        {overdue && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-500/10 border border-red-500/25 text-[9px] font-bold text-red-300">
                            <AlertTriangle size={9} /> Overdue
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-muted mt-1 flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1">
                          <CalendarClock size={10} /> due {formatExpenseDate(bill.due_date)}
                        </span>
                        <span className="text-muted/60">·</span>
                        <span>{bill.period_key}</span>
                      </p>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap sm:justify-end">
                      <p className="text-base font-black text-amber-400 mr-1">
                        {expenseMoney(bill.expected_amount)}
                      </p>
                      <button
                        onClick={() =>
                          setPayForm({
                            bill,
                            amount: String(bill.expected_amount || ""),
                            paidOn: today,
                            remarks: `${bill.title} · ${bill.period_key}`,
                          })
                        }
                        disabled={busy}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 rounded-xl text-[10px] font-bold text-white transition-all active:scale-95 disabled:opacity-50"
                      >
                        <Check size={11} /> Mark paid
                      </button>
                      <button
                        onClick={() => setSkipForm({ bill, reason: "" })}
                        disabled={busy}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-app hover:bg-panel-2 border border-app rounded-xl text-[10px] font-bold text-muted hover:text-white transition-all disabled:opacity-50"
                      >
                        <SkipForward size={10} /> Skip
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* History */}
      <section className="space-y-2">
        <button
          onClick={() => setShowHistory((v) => !v)}
          className="flex items-center gap-2 text-[11px] font-bold text-muted hover:text-white transition-colors"
        >
          <ChevronRight
            size={12}
            className={`transition-transform ${showHistory ? "rotate-90" : ""}`}
          />
          Paid / skipped history ({resolvedBills.length})
        </button>
        {showHistory && (
          <div className="grid gap-2">
            {resolvedBills.length === 0 ? (
              <p className="text-[11px] text-muted px-1">Abhi koi resolved bill nahi.</p>
            ) : (
              resolvedBills.map((bill) => (
                <div
                  key={bill.id}
                  className="bg-panel border border-app rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-xs font-bold text-white truncate">{bill.title}</p>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                          bill.status === "paid"
                            ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-300"
                            : "bg-slate-500/10 border-slate-500/20 text-slate-300"
                        }`}
                      >
                        {bill.status === "paid" ? "Paid" : "Skipped"}
                      </span>
                    </div>
                    <p className="text-[10px] text-muted mt-0.5">
                      {bill.status === "paid"
                        ? `${expenseMoney(bill.paid_amount)} · ${formatExpenseDate(bill.paid_on)}`
                        : `Reason: ${bill.skip_reason || "—"}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <p className="text-xs font-black text-app-2">
                      {expenseMoney(bill.expected_amount)}
                    </p>
                    {bill.status === "skipped" && !data.month_close && (
                      <button
                        onClick={() => void runAction("reopen-bill", { billId: bill.id })}
                        disabled={busy}
                        className="inline-flex items-center gap-1 px-2 py-1 bg-app hover:bg-panel-2 border border-app rounded-lg text-[9px] font-bold text-muted hover:text-white transition-all disabled:opacity-50"
                      >
                        <RotateCcw size={9} /> Reopen
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </section>

      {/* Templates */}
      <section className="space-y-2">
        <SectionTitle
          title="Recurring templates"
          count={activeTemplates.length}
          hint="Har mahine inhi se bills bante hain."
        />
        <div className="grid gap-2">
          {activeTemplates.length === 0 ? (
            <EmptyCard
              icon={<Repeat size={18} className="text-violet-300" />}
              title="Abhi koi template nahi"
              text="Add dabao aur pehla fixed kharche ka template banao."
            />
          ) : (
            activeTemplates.map((template) => (
              <div
                key={template.id}
                className="bg-panel border border-app rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-xs font-bold text-white truncate">{template.title}</p>
                    <span className="px-1.5 py-0.5 rounded bg-violet-500/10 border border-violet-500/20 text-[9px] font-bold text-violet-300">
                      {template.category}
                    </span>
                    <span className="text-[9px] font-bold text-muted">
                      {EXPENSE_FREQUENCY_LABELS[template.frequency]} · day {template.due_day}
                    </span>
                  </div>
                  <p className="text-[10px] text-muted mt-0.5">
                    {expenseMoney(template.expected_amount)}
                    {template.notes ? ` · ${template.notes}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setTemplateForm(toTemplateForm(template))}
                    disabled={busy}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-app hover:bg-panel-2 border border-app rounded-lg text-[10px] font-bold text-muted hover:text-white transition-all disabled:opacity-50"
                  >
                    <Pencil size={10} /> Edit
                  </button>
                  <button
                    onClick={() => void archiveTemplate(template)}
                    disabled={busy}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-app hover:bg-red-500/10 border border-app hover:border-red-500/30 rounded-lg text-[10px] font-bold text-muted hover:text-red-300 transition-all disabled:opacity-50"
                  >
                    <Archive size={10} /> Archive
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {archivedTemplates.length > 0 && (
          <details className="bg-panel border border-app rounded-2xl p-3">
            <summary className="text-[11px] font-bold text-muted cursor-pointer">
              Archived templates ({archivedTemplates.length})
            </summary>
            <div className="mt-2 space-y-1.5">
              {archivedTemplates.map((template) => (
                <div
                  key={template.id}
                  className="flex items-center justify-between gap-2 bg-app border border-app rounded-xl px-2.5 py-1.5"
                >
                  <span className="text-[10px] text-muted truncate">
                    {template.title} · {expenseMoney(template.expected_amount)}
                  </span>
                  <button
                    onClick={() => void restoreTemplate(template)}
                    disabled={busy}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[9px] font-bold text-muted hover:text-white bg-panel border border-app transition-all disabled:opacity-50"
                  >
                    <RotateCcw size={9} /> Restore
                  </button>
                </div>
              ))}
            </div>
          </details>
        )}
      </section>

      {/* Template modal */}
      {templateForm && (
        <Modal
          title={templateForm.id ? "Edit recurring expense" : "Add recurring expense"}
          subtitle="Fixed kharche ka master — bills isi se banenge."
          icon={<Repeat size={15} />}
          onClose={() => !busy && setTemplateForm(null)}
        >
          <form onSubmit={submitTemplate} className="p-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Title" className="col-span-2">
                <input
                  required
                  value={templateForm.title}
                  onChange={(e) => setTemplateForm({ ...templateForm, title: e.target.value })}
                  placeholder="Shop rent"
                  className={inputCls}
                />
              </Field>
              <Field label="Category" className="col-span-2">
                <input
                  required
                  list="recurring-expense-categories"
                  value={templateForm.category}
                  onChange={(e) => setTemplateForm({ ...templateForm, category: e.target.value })}
                  placeholder="Rent / Electricity / Internet"
                  className={inputCls}
                />
                <datalist id="recurring-expense-categories">
                  {data.categories.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              </Field>
              <Field label="Expected amount">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={templateForm.expected_amount}
                  onChange={(e) =>
                    setTemplateForm({ ...templateForm, expected_amount: e.target.value })
                  }
                  placeholder="0.00"
                  className={inputCls}
                />
              </Field>
              <Field label="Due day (1–31)">
                <input
                  type="number"
                  min="1"
                  max="31"
                  value={templateForm.due_day}
                  onChange={(e) => setTemplateForm({ ...templateForm, due_day: e.target.value })}
                  className={inputCls}
                />
              </Field>
              <Field label="Frequency">
                <select
                  value={templateForm.frequency}
                  onChange={(e) =>
                    setTemplateForm({
                      ...templateForm,
                      frequency: e.target.value as ExpenseFrequency,
                    })
                  }
                  className={inputCls}
                >
                  {EXPENSE_FREQUENCIES.map((freq) => (
                    <option key={freq} value={freq}>
                      {EXPENSE_FREQUENCY_LABELS[freq]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Start date">
                <input
                  type="date"
                  required
                  value={templateForm.start_date}
                  onChange={(e) => setTemplateForm({ ...templateForm, start_date: e.target.value })}
                  className={inputCls}
                />
              </Field>
              <Field label="End date (optional)" className="col-span-2">
                <input
                  type="date"
                  value={templateForm.end_date}
                  onChange={(e) => setTemplateForm({ ...templateForm, end_date: e.target.value })}
                  className={inputCls}
                />
              </Field>
              <Field label="Notes (optional)" className="col-span-2">
                <textarea
                  rows={2}
                  value={templateForm.notes}
                  onChange={(e) => setTemplateForm({ ...templateForm, notes: e.target.value })}
                  placeholder="Landlord, meter no, etc."
                  className={`${inputCls} resize-none`}
                />
              </Field>
            </div>
            <div className="flex gap-2 pt-1">
              <button type="button" onClick={() => setTemplateForm(null)} className={cancelBtnCls}>
                Cancel
              </button>
              <button type="submit" disabled={busy} className={saveBtnCls}>
                {busy ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                {templateForm.id ? "Update" : "Add"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Pay modal */}
      {payForm && (
        <Modal
          title="Mark bill paid"
          subtitle={`${payForm.bill.title} · ${payForm.bill.period_key}`}
          icon={<CheckCircle2 size={15} />}
          onClose={() => !busy && setPayForm(null)}
        >
          <form onSubmit={submitPay} className="p-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Actual amount">
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={payForm.amount}
                  onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                  className={inputCls}
                />
              </Field>
              <Field label="Payment date">
                <input
                  type="date"
                  required
                  value={payForm.paidOn}
                  onChange={(e) => setPayForm({ ...payForm, paidOn: e.target.value })}
                  className={inputCls}
                />
              </Field>
            </div>
            <Field label="Remarks">
              <input
                value={payForm.remarks}
                onChange={(e) => setPayForm({ ...payForm, remarks: e.target.value })}
                className={inputCls}
              />
            </Field>
            <p className="text-[10px] text-muted bg-app border border-app rounded-xl p-2.5">
              Isse <span className="text-white font-bold">expense_list</span> me actual entry banegi
              aur bill paid ho jayega. Expected {expenseMoney(payForm.bill.expected_amount)}.
            </p>
            <div className="flex gap-2 pt-1">
              <button type="button" onClick={() => setPayForm(null)} className={cancelBtnCls}>
                Cancel
              </button>
              <button type="submit" disabled={busy} className={saveBtnCls}>
                {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                Record payment
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Skip modal */}
      {skipForm && (
        <Modal
          title="Skip this bill"
          subtitle={`${skipForm.bill.title} · ${skipForm.bill.period_key}`}
          icon={<SkipForward size={15} />}
          onClose={() => !busy && setSkipForm(null)}
        >
          <form onSubmit={submitSkip} className="p-4 space-y-3">
            <Field label="Reason (required)">
              <input
                required
                minLength={2}
                value={skipForm.reason}
                onChange={(e) => setSkipForm({ ...skipForm, reason: e.target.value })}
                placeholder="Landlord ne is mahine maaf kiya…"
                className={inputCls}
              />
            </Field>
            <p className="text-[10px] text-muted">
              Skip ka matlab expense nahi hua. Month close ke liye ye bill resolved mana jayega, par
              P&L me amount nahi jayega.
            </p>
            <div className="flex gap-2 pt-1">
              <button type="button" onClick={() => setSkipForm(null)} className={cancelBtnCls}>
                Cancel
              </button>
              <button type="submit" disabled={busy} className={saveBtnCls}>
                {busy ? <Loader2 size={13} className="animate-spin" /> : <SkipForward size={13} />}
                Skip bill
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Staff access modal */}
      {accessOpen && (
        <Modal
          title="Staff access"
          subtitle="Default sirf admin/developer. Zarurat ho to staff ko grant karo."
          icon={<Users size={15} />}
          onClose={() => !busy && setAccessOpen(false)}
        >
          <div className="p-4 space-y-2">
            {data.staff_access.length === 0 ? (
              <p className="text-[11px] text-muted">Koi staff profile nahi mili.</p>
            ) : (
              data.staff_access.map((staff) => (
                <div
                  key={staff.user_id}
                  className="flex items-center justify-between gap-2 bg-app border border-app rounded-xl px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">{staff.full_name}</p>
                    <p className="text-[10px] text-muted truncate">{staff.email || staff.role}</p>
                  </div>
                  <button
                    onClick={() => void toggleAccess(staff.user_id, staff.granted)}
                    disabled={busy}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[10px] font-bold border transition-all disabled:opacity-50 ${
                      staff.granted
                        ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300 hover:bg-emerald-500/20"
                        : "bg-panel border-app text-muted hover:text-white"
                    }`}
                  >
                    {staff.granted ? <ShieldCheck size={11} /> : <Lock size={11} />}
                    {staff.granted ? "Granted" : "Grant"}
                  </button>
                </div>
              ))
            )}
            <p className="text-[10px] text-muted pt-1">
              Granted staff recurring bills manage kar sakta hai, par month close aur access grant
              sirf admin/developer kar sakta hai.
            </p>
          </div>
        </Modal>
      )}
    </div>
  );
}

const inputCls =
  "w-full px-3 py-2 bg-app border border-app rounded-xl text-xs text-white outline-none focus:border-violet-500/60 transition-all placeholder:text-app [color-scheme:dark]";
const cancelBtnCls =
  "flex-1 py-2.5 bg-app hover:bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 hover:text-white transition-all active:scale-95";
const saveBtnCls =
  "flex-1 flex items-center justify-center gap-1.5 py-2.5 bg-violet-600 hover:bg-violet-500 rounded-xl text-xs font-bold text-white transition-all active:scale-95 shadow-sm disabled:opacity-50";

function SummaryCard({
  label,
  value,
  hint,
  tone = "text-white",
  icon,
}: {
  label: string;
  value: string;
  hint: string;
  tone?: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="bg-panel border border-app rounded-xl p-2.5 sm:p-3 shadow-sm">
      <div className="flex items-center justify-between text-muted mb-0.5">
        <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider">
          {label}
        </span>
        {icon}
      </div>
      <p className={`text-base sm:text-lg font-black tracking-tight ${tone}`}>{value}</p>
      <p className="text-[9px] text-muted">{hint}</p>
    </div>
  );
}

function SectionTitle({ title, count, hint }: { title: string; count: number; hint: string }) {
  return (
    <div className="flex items-end justify-between gap-2 px-0.5">
      <div>
        <h3 className="text-xs font-black text-white uppercase tracking-wider">
          {title} <span className="text-muted">({count})</span>
        </h3>
        <p className="text-[10px] text-muted">{hint}</p>
      </div>
    </div>
  );
}

function EmptyCard({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return (
    <div className="bg-panel border border-app rounded-2xl p-6 text-center space-y-1.5">
      <div className="mx-auto w-fit">{icon}</div>
      <p className="text-xs font-bold text-white">{title}</p>
      <p className="text-[10px] text-muted">{text}</p>
    </div>
  );
}

function Field({
  label,
  className = "",
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="block text-[9px] font-black uppercase tracking-wider text-muted mb-1">
        {label}
      </span>
      {children}
    </label>
  );
}

function Modal({
  title,
  subtitle,
  icon,
  onClose,
  children,
}: {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-150"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="bg-panel border border-app rounded-2xl w-full max-w-md shadow-2xl max-h-[90vh] overflow-y-auto animate-in zoom-in-95 duration-150">
        <div className="px-4 py-3.5 bg-app border-b border-app flex items-center justify-between sticky top-0 z-10">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-violet-500/20 border border-violet-500/30 flex items-center justify-center text-violet-300">
              {icon}
            </div>
            <div>
              <h3 className="font-black text-white text-sm">{title}</h3>
              <p className="text-[10px] text-muted">{subtitle}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-lg bg-panel border border-app text-muted hover:text-white flex items-center justify-center transition-colors"
          >
            <X size={14} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
