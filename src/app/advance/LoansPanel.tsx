"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Landmark,
  Loader2,
  Plus,
  X,
  CheckCircle2,
  MessageCircle,
  Wand2,
  BellRing,
  Pencil,
  RotateCcw,
  Trash2,
  List,
  Printer,
} from "lucide-react";
import { toast } from "@/lib/toast";
import { monthKeyIST, round2, suggestEmi, installmentsLeft } from "@/lib/staff-ledger";
import { openWhatsApp } from "@/lib/whatsapp";
import {
  staffLoanPlanMessage,
  staffEmiMessage,
  staffEmiReminderMessage,
  staffPrepaymentMessage,
  fmtLoanMonth,
} from "@/lib/staff-whatsapp";
import SearchableSelect from "@/components/SearchableSelect";
import { addMonthKey, currentMonthKey } from "@/components/MonthNav";

type MechanicLite = {
  id: number;
  firstname: string;
  middlename?: string | null;
  lastname: string;
  daily_salary?: number;
  contact?: string | null;
};
type Loan = {
  id: number;
  mechanic_id: number;
  principal_amount: number;
  emi_amount: number;
  start_month: string;
  status: string;
  note: string | null;
  plan_outstanding: number;
  emi_due?: number;
  created_at: string;
};
type LoanPayment = {
  id: number;
  loan_id: number;
  month: string;
  amount: number;
  method: string;
  kind?: string | null;
  note: string | null;
  created_at: string;
};

const inr = (n: number) =>
  "₹" +
  (Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Outstanding ke liye months nikalo taaki EMI salary ke 25% cap ke andar rahe. */
function monthsForCap(outstanding: number, monthlySalary: number): number {
  const out = Math.max(0, outstanding);
  if (out <= 0) return 1;
  const cap = monthlySalary > 0 ? monthlySalary * 0.25 : 0;
  if (cap <= 0) return 12;
  return Math.min(36, Math.max(1, Math.ceil(out / cap)));
}

export default function LoansPanel({
  mechanics,
  month: monthProp,
}: {
  mechanics: MechanicLite[];
  month?: string;
}) {
  const month = monthProp || monthKeyIST();
  const [loans, setLoans] = useState<Loan[]>([]);
  const [payments, setPayments] = useState<LoanPayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  // Loan edit / reopen + recorded EMI edit/delete
  const [editLoan, setEditLoan] = useState<Loan | null>(null);
  const [editForm, setEditForm] = useState({
    principal: "",
    emi: "",
    start_month: "",
    note: "",
  });
  const [editMonths, setEditMonths] = useState("");
  const [editNotifyWa, setEditNotifyWa] = useState(true);

  // Prepayment (lump-sum wapsi) modal
  const [prepayLoan, setPrepayLoan] = useState<Loan | null>(null);
  const [prepayForm, setPrepayForm] = useState({
    amount: "",
    method: "cash",
    mode: "reduce_tenure",
    month: monthKeyIST(),
    note: "",
  });
  const [prepayNotifyWa, setPrepayNotifyWa] = useState(true);
  const [emiListLoan, setEmiListLoan] = useState<Loan | null>(null);
  const [editEmi, setEditEmi] = useState<{
    id: number;
    month: string;
    amount: string;
    method: string;
    note: string;
  } | null>(null);

  const [newOpen, setNewOpen] = useState(false);
  const [convertMode, setConvertMode] = useState(false);
  const [newNotifyWa, setNewNotifyWa] = useState(true);
  const [emiNotifyWa, setEmiNotifyWa] = useState(true);
  const [newForm, setNewForm] = useState({
    mechanic_id: "",
    principal: "",
    months: "4",
    emi: "",
    start_month: monthKeyIST(),
    note: "",
  });
  const [outstandingInfo, setOutstandingInfo] = useState<{
    outstanding: number;
    monthlySalary: number;
    activeLoanId: number | null;
  } | null>(null);
  const [outstandingLoading, setOutstandingLoading] = useState(false);
  const [emiModal, setEmiModal] = useState<Loan | null>(null);
  const [emiForm, setEmiForm] = useState({
    month: monthKeyIST(),
    amount: "",
    method: "salary",
    note: "",
  });

  const mechById = useMemo(() => {
    const m = new Map<number, MechanicLite>();
    mechanics.forEach((x) => m.set(x.id, x));
    return m;
  }, [mechanics]);
  const nameOf = (mid: number) => {
    const m = mechById.get(mid);
    return m ? [m.firstname, m.middlename, m.lastname].filter(Boolean).join(" ") : `Staff #${mid}`;
  };
  const contactOf = (mid: number) => mechById.get(mid)?.contact || null;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/staff-loans?month=${encodeURIComponent(month)}`);
      if (!res.ok) throw new Error((await res.json()).error || "Load failed");
      const j = await res.json();
      setLoans(j.loans ?? []);
      setPayments(j.payments ?? []);
      setMissing(!!j.missing);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Loans load nahi hue");
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    load();
  }, [load]);

  const resetNewForm = () => {
    setNewForm({
      mechanic_id: "",
      principal: "",
      months: "4",
      emi: "",
      start_month: monthKeyIST(),
      note: "",
    });
    setOutstandingInfo(null);
    setConvertMode(false);
  };

  const fetchOutstanding = useCallback(
    async (mechanicId: number, opts?: { autoFill?: boolean }) => {
      setOutstandingInfo(null);
      setOutstandingLoading(true);
      try {
        const res = await fetch(`/api/staff/advance-summary?mechanic_id=${mechanicId}`);
        if (!res.ok) return;
        const j = await res.json();
        const outstanding = round2(Number(j.balance?.advanceOutstanding) || 0);
        const monthlySalary = round2(
          Number(j.mechanic?.daily_salary || mechById.get(mechanicId)?.daily_salary || 0) * 30
        );
        const activeLoan = (j.loans ?? []).find(
          (l: { status: string; closed: boolean }) => l.status === "active" && !l.closed
        );
        const info = {
          outstanding,
          monthlySalary,
          activeLoanId: activeLoan ? Number(activeLoan.id) : null,
        };
        setOutstandingInfo(info);
        if (opts?.autoFill && outstanding > 0 && !info.activeLoanId) {
          const months = monthsForCap(outstanding, monthlySalary);
          setNewForm((prev) =>
            prev.mechanic_id !== String(mechanicId)
              ? prev
              : {
                  ...prev,
                  principal: String(outstanding),
                  months: String(months),
                  emi: "",
                  note: prev.note || "Purana advance outstanding loan me converted",
                }
          );
        }
      } catch {
        /* outstanding info optional hai */
      } finally {
        setOutstandingLoading(false);
      }
    },
    [mechById]
  );

  const newSuggestion = useMemo(() => {
    const mech = mechById.get(Number(newForm.mechanic_id));
    const monthly = (Number(mech?.daily_salary) || 0) * 30;
    return suggestEmi(Number(newForm.principal) || 0, monthly, Number(newForm.months) || 4);
  }, [newForm.mechanic_id, newForm.principal, newForm.months, mechById]);

  const applyOutstanding = () => {
    if (!outstandingInfo || outstandingInfo.outstanding <= 0) return;
    const months = monthsForCap(outstandingInfo.outstanding, outstandingInfo.monthlySalary);
    setNewForm((prev) => ({
      ...prev,
      principal: String(outstandingInfo.outstanding),
      months: String(months),
      emi: "",
      note: prev.note || "Purana advance outstanding loan me converted",
    }));
  };

  const createLoan = async () => {
    setBusy("create");
    try {
      const mechanicId = Number(newForm.mechanic_id);
      const principal = Number(newForm.principal);
      const emi = Number(newForm.emi || newSuggestion.emi);
      const res = await fetch("/api/admin/staff-loans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mechanic_id: mechanicId,
          principal_amount: principal,
          emi_amount: emi,
          start_month: newForm.start_month,
          note: newForm.note.trim() || null,
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Loan create fail");
      toast.success("Loan / EMI plan ban gaya");
      const loanId = j.loan?.id as number | undefined;
      const contact = contactOf(mechanicId);
      setNewOpen(false);
      resetNewForm();
      if (newNotifyWa && contact) {
        openWhatsApp(
          contact,
          staffLoanPlanMessage({
            name: nameOf(mechanicId),
            loanId,
            principal,
            emi,
            months: installmentsLeft(principal, emi),
            startMonth: newForm.start_month,
          })
        );
      }
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Loan create fail");
    } finally {
      setBusy(null);
    }
  };

  const openEmi = (loan: Loan, dueAmount?: number) => {
    setEmiForm({
      month: monthKeyIST(),
      amount: String(
        round2(
          Math.min(Number(dueAmount ?? loan.emi_amount) || 0, Number(loan.plan_outstanding) || 0)
        )
      ),
      method: "salary",
      note: "",
    });
    setEmiNotifyWa(!!contactOf(loan.mechanic_id));
    setEmiModal(loan);
  };

  const recordEmi = async () => {
    if (!emiModal) return;
    setBusy("emi");
    try {
      const res = await fetch(`/api/admin/staff-loans/${emiModal.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "record_emi",
          month: emiForm.month,
          amount: Number(emiForm.amount),
          method: emiForm.method,
          note: emiForm.note.trim() || null,
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "EMI record fail");
      toast.success(
        `EMI ${inr(Number(emiForm.amount))} record ho gayi${j.loan_closed ? " — loan closed" : ""}`
      );
      const contact = contactOf(emiModal.mechanic_id);
      const info = {
        name: nameOf(emiModal.mechanic_id),
        loanId: emiModal.id,
        month: emiForm.month,
        amount: Number(emiForm.amount),
        remaining: Number(j.remaining) || 0,
      };
      setEmiModal(null);
      if (emiNotifyWa && contact) {
        openWhatsApp(contact, staffEmiMessage(info));
      }
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "EMI record fail");
    } finally {
      setBusy(null);
    }
  };

  const closeLoan = async (loan: Loan) => {
    if (!confirm(`${nameOf(loan.mechanic_id)} ka loan #${loan.id} close karna hai?`)) return;
    setBusy(`close-${loan.id}`);
    try {
      const res = await fetch(`/api/admin/staff-loans/${loan.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "close" }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Close fail");
      toast.success("Loan close ho gaya");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Close fail");
    } finally {
      setBusy(null);
    }
  };

  const sendEmiReminder = (loan: Loan) => {
    const contact = contactOf(loan.mechanic_id);
    if (!contact) {
      toast.error(`${nameOf(loan.mechanic_id)} ka WhatsApp number nahi hai`);
      return;
    }
    openWhatsApp(
      contact,
      staffEmiReminderMessage({
        name: nameOf(loan.mechanic_id),
        loanId: loan.id,
        month,
        amount: Number(loan.emi_due) || 0,
        remaining: Number(loan.plan_outstanding) || 0,
      })
    );
  };

  const remindAllDue = () => {
    const targets = dueLoans.filter((l) => contactOf(l.mechanic_id));
    if (targets.length === 0) {
      toast.error("Kisi due staff ka WhatsApp number nahi hai");
      return;
    }
    targets.forEach((l) => sendEmiReminder(l));
    toast.success(`${targets.length} staff ke liye WhatsApp reminder khula`);
  };

  const openEditLoan = (loan: Loan) => {
    setEditLoan(loan);
    setEditForm({
      principal: String(loan.principal_amount),
      emi: String(loan.emi_amount),
      start_month: loan.start_month,
      note: loan.note || "",
    });
    setEditMonths("");
    setEditNotifyWa(!!contactOf(loan.mechanic_id));
  };

  const openPrepay = (loan: Loan) => {
    setPrepayLoan(loan);
    setPrepayForm({
      amount: "",
      method: "cash",
      mode: "reduce_tenure",
      month: monthKeyIST(),
      note: "",
    });
    setPrepayNotifyWa(!!contactOf(loan.mechanic_id));
  };

  const savePrepay = async () => {
    if (!prepayLoan) return;
    setBusy("prepay");
    try {
      const res = await fetch(`/api/admin/staff-loans/${prepayLoan.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "prepay",
          amount: Number(prepayForm.amount),
          method: prepayForm.method,
          mode: prepayForm.mode,
          month: prepayForm.month,
          note: prepayForm.note.trim() || null,
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Prepayment fail");
      toast.success(
        `Prepayment ${inr(Number(prepayForm.amount))} record ho gayi${
          j.loan_closed
            ? " — loan closed"
            : j.new_emi !== prepayLoan.emi_amount
              ? ` · nayi EMI ${inr(j.new_emi)}`
              : ""
        }`
      );
      const contact = contactOf(prepayLoan.mechanic_id);
      const info = {
        name: nameOf(prepayLoan.mechanic_id),
        loanId: prepayLoan.id,
        amount: Number(prepayForm.amount),
        method: prepayForm.method,
        remaining: Number(j.remaining) || 0,
        emi: Number(j.new_emi) || Number(prepayLoan.emi_amount) || 0,
        monthsLeft: installmentsLeft(Number(j.remaining) || 0, Number(j.new_emi) || 0),
        closed: !!j.loan_closed,
      };
      setPrepayLoan(null);
      if (prepayNotifyWa && contact) openWhatsApp(contact, staffPrepaymentMessage(info));
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Prepayment fail");
    } finally {
      setBusy(null);
    }
  };

  const saveLoanEdit = async () => {
    if (!editLoan) return;
    setBusy("edit-loan");
    try {
      const res = await fetch(`/api/admin/staff-loans/${editLoan.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          principal_amount: Number(editForm.principal),
          emi_amount: Number(editForm.emi),
          start_month: editForm.start_month,
          note: editForm.note.trim() || null,
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Loan edit fail");
      toast.success("Loan plan update ho gaya");
      const contact = contactOf(editLoan.mechanic_id);
      const newPrincipal = round2(Number(editForm.principal) || 0);
      const newEmi = round2(Number(editForm.emi) || 0);
      const newOutstanding = Math.max(0, round2(newPrincipal - editPaid));
      const info = {
        name: nameOf(editLoan.mechanic_id),
        loanId: editLoan.id,
        principal: newPrincipal,
        emi: newEmi,
        startMonth: editForm.start_month,
        outstanding: newOutstanding,
        months: installmentsLeft(newOutstanding, newEmi),
      };
      setEditLoan(null);
      if (editNotifyWa && contact) openWhatsApp(contact, staffLoanPlanMessage(info));
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Loan edit fail");
    } finally {
      setBusy(null);
    }
  };

  const reopenLoan = async (loan: Loan) => {
    if (!confirm(`Loan #${loan.id} (${nameOf(loan.mechanic_id)}) reopen karna hai?`)) return;
    setBusy(`reopen-${loan.id}`);
    try {
      const res = await fetch(`/api/admin/staff-loans/${loan.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reopen" }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Reopen fail");
      toast.success("Loan reopen ho gaya — ab edit kar sakte hain");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Reopen fail");
    } finally {
      setBusy(null);
    }
  };

  const openEmiList = (loan: Loan) => {
    setEmiListLoan(loan);
    setEditEmi(null);
  };

  const startEditEmi = (p: LoanPayment) => {
    setEditEmi({
      id: p.id,
      month: p.month,
      amount: String(p.amount),
      method: p.method || "salary",
      note: p.note || "",
    });
  };

  const saveEmiEdit = async () => {
    if (!emiListLoan || !editEmi) return;
    setBusy("edit-emi");
    try {
      const res = await fetch(`/api/admin/staff-loans/${emiListLoan.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "edit_emi",
          payment_id: editEmi.id,
          month: editEmi.month,
          amount: Number(editEmi.amount),
          method: editEmi.method,
          note: editEmi.note.trim() || null,
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "EMI edit fail");
      toast.success(`EMI update ho gayi${j.loan_closed ? " — loan closed" : ""}`);
      setEditEmi(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "EMI edit fail");
    } finally {
      setBusy(null);
    }
  };

  const deleteEmi = async (p: LoanPayment) => {
    if (!emiListLoan) return;
    if (!confirm(`${p.month} ki EMI ${inr(Number(p.amount))} delete karni hai?`)) return;
    setBusy(`del-emi-${p.id}`);
    try {
      const res = await fetch(`/api/admin/staff-loans/${emiListLoan.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete_emi", payment_id: p.id }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "EMI delete fail");
      toast.success("EMI delete ho gayi");
      setEditEmi(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "EMI delete fail");
    } finally {
      setBusy(null);
    }
  };

  const sendLoanWhatsApp = (loan: Loan) => {
    const contact = contactOf(loan.mechanic_id);
    if (!contact) return;
    openWhatsApp(
      contact,
      staffLoanPlanMessage({
        name: nameOf(loan.mechanic_id),
        loanId: loan.id,
        principal: Number(loan.principal_amount),
        emi: Number(loan.emi_amount),
        months: installmentsLeft(Number(loan.plan_outstanding), Number(loan.emi_amount)),
        startMonth: loan.start_month,
        outstanding: Number(loan.plan_outstanding),
      })
    );
  };

  const active = loans.filter((l) => l.status === "active");
  const dueLoans = active
    .filter((l) => (Number(l.emi_due) || 0) > 0)
    .sort((a, b) => (Number(b.emi_due) || 0) - (Number(a.emi_due) || 0));
  const dueTotal = round2(dueLoans.reduce((s, l) => s + (Number(l.emi_due) || 0), 0));
  const closed = loans.filter((l) => l.status !== "active");
  const paysFor = (loanId: number) => payments.filter((p) => p.loan_id === loanId);

  // Overdue EMI = active loan jisme start_month se current month tak koi month ka
  // EMI record nahi hua aur plan_outstanding > 0.
  const overdueMonthsOf = (loan: Loan): string[] => {
    if (loan.status !== "active" || (Number(loan.plan_outstanding) || 0) <= 0) return [];
    const paidMonths = new Set(paysFor(loan.id).map((p) => p.month));
    const out: string[] = [];
    let m = loan.start_month;
    const now = currentMonthKey();
    let guard = 0;
    while (m <= now && guard < 24) {
      if (!paidMonths.has(m)) out.push(m);
      if (m === now) break;
      m = addMonthKey(m, 1);
      guard++;
    }
    return out;
  };
  const overdueLoans = active
    .map((l) => ({ loan: l, months: overdueMonthsOf(l) }))
    .filter((x) => x.months.length > 0);
  const overdueLoanCount = overdueLoans.length;
  const overdueMonthCount = overdueLoans.reduce((s, x) => s + x.months.length, 0);
  const selectedMech = mechById.get(Number(newForm.mechanic_id));
  const selectedHasContact = !!selectedMech?.contact;
  const editPaid = editLoan
    ? round2(paysFor(editLoan.id).reduce((s, p) => s + (Number(p.amount) || 0), 0))
    : 0;
  const editPrincipalNum = round2(Number(editForm.principal) || 0);
  const editEmiNum = round2(Number(editForm.emi) || 0);
  const editNewOutstanding = Math.max(0, round2(editPrincipalNum - editPaid));
  const editInstallmentsLeft =
    editNewOutstanding > 0 && editEmiNum > 0 ? Math.ceil(editNewOutstanding / editEmiNum) : 0;
  const editPays = editLoan ? paysFor(editLoan.id) : [];
  const editMonthlySalary = editLoan
    ? round2((Number(mechById.get(editLoan.mechanic_id)?.daily_salary) || 0) * 30)
    : 0;
  const editCap = editMonthlySalary > 0 ? round2(editMonthlySalary * 0.25) : 0;
  // Lagbhag end month: start se paid EMI months skip karke aaj/current se count.
  const editEndMonth = (() => {
    if (!editLoan || !editForm.start_month || editInstallmentsLeft <= 0) return null;
    const paidMonths = new Set(
      editPays.filter((p) => (p.kind || "emi") === "emi").map((p) => p.month)
    );
    let m = editForm.start_month;
    while (paidMonths.has(m)) m = addMonthKey(m, 1);
    const nowKey = currentMonthKey();
    if (m < nowKey) m = nowKey;
    while (paidMonths.has(m)) m = addMonthKey(m, 1);
    return addMonthKey(m, editInstallmentsLeft - 1);
  })();

  const prepayRemaining = prepayLoan ? round2(Number(prepayLoan.plan_outstanding) || 0) : 0;
  const prepayAmt = round2(Number(prepayForm.amount) || 0);
  const prepayOldEmi = prepayLoan ? round2(Number(prepayLoan.emi_amount) || 0) : 0;
  const prepayNewRemaining = Math.max(0, round2(prepayRemaining - prepayAmt));
  const prepayMonthsBefore = prepayOldEmi > 0 ? Math.ceil(prepayRemaining / prepayOldEmi) : 0;
  const prepayNewEmi =
    prepayNewRemaining <= 0
      ? prepayOldEmi
      : prepayForm.mode === "reduce_emi" && prepayOldEmi > 0
        ? round2(
            Math.min(
              prepayOldEmi,
              Math.max(1, Math.ceil(prepayNewRemaining / Math.max(1, prepayMonthsBefore)))
            )
          )
        : prepayOldEmi;
  const prepayMonthsAfter =
    prepayNewRemaining > 0 && prepayNewEmi > 0 ? Math.ceil(prepayNewRemaining / prepayNewEmi) : 0;

  return (
    <div className="space-y-4">
      {missing && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs font-bold text-amber-300">
          Tables abhi DB me nahi hain — migration{" "}
          <span className="font-mono">20261231_staff_advance_loans.sql</span> chalao.
        </div>
      )}
      {overdueLoanCount > 0 && (
        <div className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs font-bold text-red-300 flex flex-wrap items-center justify-between gap-2">
          <span>
            ⚠ {overdueLoanCount} active loan(s) me {overdueMonthCount} month(s) ka EMI record nahi
            hua — overdue.
          </span>
          <span className="text-red-200/80 font-medium">
            {overdueLoans
              .slice(0, 3)
              .map((x) => `${nameOf(x.loan.mechanic_id)} #${x.loan.id}`)
              .join(", ")}
            {overdueLoans.length > 3 ? ` +${overdueLoans.length - 3}` : ""}
          </span>
        </div>
      )}
      <div className="flex items-center justify-between bg-panel border border-app rounded-2xl px-4 py-3">
        <div>
          <h2 className="text-sm font-black text-white flex items-center gap-2">
            <Landmark size={15} className="text-indigo-400" /> Staff Loans &amp; EMI
          </h2>
          <p className="text-[11px] text-muted mt-0.5">
            EMI ek recovery plan hai — salary formula me alag deduction nahi hota.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={load}
            className="px-3 py-1.5 bg-panel-2 border border-app rounded-lg text-[11px] font-bold text-muted hover:text-white"
          >
            Refresh
          </button>
          <button
            onClick={() => {
              setConvertMode(true);
              setNewNotifyWa(true);
              resetNewForm();
              setConvertMode(true);
              setNewOpen(true);
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-[11px] font-bold text-white"
          >
            <Wand2 size={12} /> Convert Outstanding
          </button>
          <button
            onClick={() => {
              resetNewForm();
              setNewNotifyWa(true);
              setNewOpen(true);
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 rounded-lg text-[11px] font-bold text-white"
          >
            <Plus size={12} /> New Loan
          </button>
        </div>
      </div>

      <div className="bg-panel border border-app rounded-2xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-app">
          <div>
            <h3 className="text-xs font-black text-white flex items-center gap-1.5">
              <BellRing size={13} className="text-amber-400" /> EMI Due — {fmtLoanMonth(month)}
              <span className="text-amber-400">({dueLoans.length})</span>
            </h3>
            <p className="text-[11px] text-muted mt-0.5">
              {dueLoans.length === 0
                ? "Is mahine kisi staff ki EMI due nahi hai."
                : `Kul due: ${inr(dueTotal)} — WhatsApp par reminder bhejo.`}
            </p>
          </div>
          {dueLoans.length > 0 && (
            <button
              onClick={remindAllDue}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 rounded-lg text-[11px] font-bold text-white"
            >
              <MessageCircle size={12} /> Sabko Remind karo
            </button>
          )}
        </div>
        {loading ? (
          <div className="py-6 flex justify-center">
            <Loader2 size={16} className="animate-spin text-blue-400" />
          </div>
        ) : dueLoans.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs font-bold text-muted-2">
            Is mahine koi EMI due nahi
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-panel-2">
                  {["Staff", "Loan", "EMI Due", "Plan Outstanding", "Action"].map((h) => (
                    <th
                      key={h}
                      className="px-3 py-2.5 text-[10px] font-black uppercase text-muted-2 tracking-widest text-left"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dueLoans.map((l) => (
                  <tr key={l.id} className="border-t border-app/50">
                    <td className="px-3 py-2.5 text-xs font-bold text-app-2">
                      {nameOf(l.mechanic_id)}
                      <span
                        className={`block text-[10px] font-medium ${
                          contactOf(l.mechanic_id) ? "text-emerald-400" : "text-amber-400"
                        }`}
                      >
                        {contactOf(l.mechanic_id) || "WhatsApp number nahi hai"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-muted">
                      #{l.id} · start {l.start_month}
                    </td>
                    <td className="px-3 py-2.5 text-xs font-black text-amber-400">
                      {inr(Number(l.emi_due) || 0)}
                      <span className="block text-[10px] font-medium text-muted">
                        EMI {inr(l.emi_amount)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-muted">{inr(l.plan_outstanding)}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          onClick={() => openEmi(l, Number(l.emi_due) || 0)}
                          className="flex items-center gap-1 px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-[10px] font-bold text-white"
                        >
                          <CheckCircle2 size={11} /> Record EMI
                        </button>
                        <button
                          onClick={() => sendEmiReminder(l)}
                          disabled={!contactOf(l.mechanic_id)}
                          className="flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 rounded-lg text-[10px] font-bold text-white"
                        >
                          <MessageCircle size={11} /> Reminder bhejo
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-panel border border-app rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-app text-xs font-black text-white">
          Active Loans ({active.length})
        </div>
        {loading ? (
          <div className="py-10 flex justify-center">
            <Loader2 size={18} className="animate-spin text-blue-400" />
          </div>
        ) : active.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs font-bold text-muted-2">
            Koi active loan nahi
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-panel-2">
                  {[
                    "Staff",
                    "Principal",
                    "EMI / month",
                    "Start",
                    "Plan Outstanding",
                    "Recorded",
                    "Action",
                  ].map((h) => (
                    <th
                      key={h}
                      className="px-3 py-2.5 text-[10px] font-black uppercase text-muted-2 tracking-widest text-left"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {active.map((l) => {
                  const pays = paysFor(l.id);
                  return (
                    <tr key={l.id} className="border-t border-app/50 align-top">
                      <td className="px-3 py-2.5 text-xs font-bold text-app-2">
                        {nameOf(l.mechanic_id)}
                        {overdueMonthsOf(l).length > 0 && (
                          <span className="block text-[10px] font-bold text-red-400">
                            Overdue: {overdueMonthsOf(l).length} month(s)
                          </span>
                        )}
                        {l.note && (
                          <span className="block text-[10px] text-muted font-medium">{l.note}</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-xs font-bold text-app-2">
                        {inr(l.principal_amount)}
                      </td>
                      <td className="px-3 py-2.5 text-xs font-bold text-indigo-300">
                        {inr(l.emi_amount)}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-muted">{l.start_month}</td>
                      <td className="px-3 py-2.5 text-xs font-black text-amber-400">
                        {inr(l.plan_outstanding)}
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-muted">
                        {pays.length === 0
                          ? "—"
                          : pays
                              .slice(0, 4)
                              .map((p) => `${p.month}: ${inr(p.amount)} (${p.method})`)
                              .join(" · ")}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => openEmi(l)}
                            className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 rounded-lg text-[10px] font-bold text-white"
                          >
                            Record EMI
                          </button>
                          {contactOf(l.mechanic_id) && (
                            <button
                              onClick={() => sendLoanWhatsApp(l)}
                              className="w-7 h-7 flex items-center justify-center bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 rounded-lg hover:bg-emerald-500/30 transition-all"
                              title="WhatsApp par EMI plan bhejo"
                            >
                              <MessageCircle size={11} />
                            </button>
                          )}
                          <button
                            onClick={() =>
                              window.open(
                                `/api/print-staff-loan?mechanic_id=${l.mechanic_id}`,
                                "_blank"
                              )
                            }
                            className="w-7 h-7 flex items-center justify-center bg-panel-2 border border-app text-muted rounded-lg hover:text-white transition-all"
                            title="Staff loan statement print karo"
                          >
                            <Printer size={11} />
                          </button>
                          <button
                            onClick={() => openEditLoan(l)}
                            className="w-7 h-7 flex items-center justify-center bg-blue-500/20 border border-blue-500/30 text-blue-400 rounded-lg hover:bg-blue-500/30 transition-all"
                            title="Loan plan edit karo"
                          >
                            <Pencil size={11} />
                          </button>
                          <button
                            onClick={() => openPrepay(l)}
                            className="px-2.5 py-1.5 bg-amber-600 hover:bg-amber-500 rounded-lg text-[10px] font-bold text-white"
                            title="Lump-sum prepayment record karo"
                          >
                            Prepay
                          </button>
                          <button
                            onClick={() => openEmiList(l)}
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-panel-2 border border-app rounded-lg text-[10px] font-bold text-muted hover:text-white"
                            title="Recorded EMI / prepayment edit / delete"
                          >
                            <List size={11} /> EMIs{pays.length > 0 ? ` (${pays.length})` : ""}
                          </button>
                          <button
                            onClick={() => closeLoan(l)}
                            disabled={busy === `close-${l.id}`}
                            className="px-2.5 py-1.5 bg-panel-2 border border-app rounded-lg text-[10px] font-bold text-muted hover:text-white disabled:opacity-50"
                          >
                            Close
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {closed.length > 0 && (
        <div className="bg-panel border border-app rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-app text-xs font-black text-white">
            Closed / Cancelled ({closed.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-panel-2">
                  {["Staff", "Principal", "EMI", "Start", "Outstanding", "Status", "Action"].map(
                    (h) => (
                      <th
                        key={h}
                        className="px-3 py-2.5 text-[10px] font-black uppercase text-muted-2 tracking-widest text-left"
                      >
                        {h}
                      </th>
                    )
                  )}
                </tr>
              </thead>
              <tbody>
                {closed.map((l) => (
                  <tr key={l.id} className="border-t border-app/50">
                    <td className="px-3 py-2.5 text-xs font-bold text-app-2">
                      {nameOf(l.mechanic_id)}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-muted">{inr(l.principal_amount)}</td>
                    <td className="px-3 py-2.5 text-xs text-muted">{inr(l.emi_amount)}</td>
                    <td className="px-3 py-2.5 text-xs text-muted">{l.start_month}</td>
                    <td className="px-3 py-2.5 text-xs text-muted">{inr(l.plan_outstanding)}</td>
                    <td className="px-3 py-2.5 text-xs text-muted uppercase">{l.status}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => openEmiList(l)}
                          className="flex items-center gap-1 px-2.5 py-1.5 bg-panel-2 border border-app rounded-lg text-[10px] font-bold text-muted hover:text-white"
                          title="Recorded EMI edit / delete"
                        >
                          <List size={11} /> EMIs
                        </button>
                        {Number(l.plan_outstanding) > 0 && (
                          <button
                            onClick={() => reopenLoan(l)}
                            disabled={busy === `reopen-${l.id}`}
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-amber-500/20 border border-amber-500/30 rounded-lg text-[10px] font-bold text-amber-300 hover:bg-amber-500/30 disabled:opacity-50"
                            title="Reopen karke edit karo"
                          >
                            <RotateCcw size={11} /> Reopen
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {newOpen && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-app bg-panel shadow-2xl p-5">
            <div className="flex shrink-0 items-center justify-between mb-4">
              <h3 className="font-black text-white">
                {convertMode ? "Convert Outstanding → Loan" : "New Loan / EMI Plan"}
              </h3>
              <button
                onClick={() => {
                  setNewOpen(false);
                  resetNewForm();
                }}
                className="w-8 h-8 flex items-center justify-center bg-panel-2 rounded-lg text-muted hover:text-white"
              >
                <X size={14} />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
              {convertMode && (
                <p className="text-[10px] text-indigo-300 bg-indigo-500/10 border border-indigo-500/30 rounded-xl px-3 py-2">
                  Staff choose karo — purana advance outstanding apne aap principal me bhar jayega.
                  Loan naya paisa nahi hai, sirf recovery plan hai.
                </p>
              )}
              <div>
                <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                  Staff *
                </label>
                <SearchableSelect
                  value={newForm.mechanic_id || null}
                  options={mechanics.map((m) => ({
                    id: m.id,
                    label: [m.firstname, m.middlename, m.lastname].filter(Boolean).join(" "),
                  }))}
                  onSelect={(v) => {
                    setNewForm({
                      ...newForm,
                      mechanic_id: v,
                      principal: "",
                      emi: "",
                      months: "4",
                      note: "",
                    });
                    if (v) void fetchOutstanding(Number(v), { autoFill: convertMode });
                  }}
                  placeholder="Select Staff"
                />
              </div>

              {outstandingLoading && (
                <p className="text-[10px] text-muted flex items-center gap-1.5">
                  <Loader2 size={11} className="animate-spin" /> Outstanding check ho raha hai…
                </p>
              )}
              {outstandingInfo && !outstandingLoading && (
                <div className="rounded-xl border border-app bg-panel-2 p-2.5 text-[10px] space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">Purana advance outstanding</span>
                    <span className="font-black text-amber-400">
                      {inr(outstandingInfo.outstanding)}
                    </span>
                  </div>
                  {outstandingInfo.activeLoanId ? (
                    <p className="text-amber-300 font-bold">
                      Is staff ka active loan #{outstandingInfo.activeLoanId} hai — pehle use close
                      karein.
                    </p>
                  ) : outstandingInfo.outstanding > 0 ? (
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-muted">
                        Suggestion:{" "}
                        {monthsForCap(outstandingInfo.outstanding, outstandingInfo.monthlySalary)}{" "}
                        months (EMI salary ke 25% ke andar)
                      </span>
                      <button
                        type="button"
                        onClick={applyOutstanding}
                        className="shrink-0 px-2 py-1 bg-indigo-600 hover:bg-indigo-500 rounded-md text-[10px] font-bold text-white"
                      >
                        Use
                      </button>
                    </div>
                  ) : (
                    <p className="text-muted">Koi advance outstanding nahi hai.</p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                    Principal (₹) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={newForm.principal}
                    onChange={(e) => {
                      setNewForm({ ...newForm, principal: e.target.value, emi: "" });
                    }}
                    className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                    Start Month *
                  </label>
                  <input
                    type="month"
                    value={newForm.start_month}
                    onChange={(e) => setNewForm({ ...newForm, start_month: e.target.value })}
                    className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                    Tenure (months)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={36}
                    value={newForm.months}
                    onChange={(e) => {
                      setNewForm({ ...newForm, months: e.target.value, emi: "" });
                    }}
                    className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                    EMI (₹) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={newForm.emi || newSuggestion.emi || ""}
                    onChange={(e) => setNewForm({ ...newForm, emi: e.target.value })}
                    className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                  />
                </div>
              </div>
              <p className="text-[10px] text-muted">
                Suggestion: {inr(newSuggestion.emi)} / month
                {newSuggestion.capped ? " (salary ke 25% par capped)" : ""}
              </p>
              <div>
                <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                  Note
                </label>
                <input
                  type="text"
                  value={newForm.note}
                  onChange={(e) => setNewForm({ ...newForm, note: e.target.value })}
                  className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                />
              </div>
              <label
                className={`flex items-center gap-2 text-[11px] font-bold ${
                  selectedHasContact ? "text-emerald-300" : "text-muted-2"
                }`}
              >
                <input
                  type="checkbox"
                  checked={newNotifyWa && selectedHasContact}
                  disabled={!selectedHasContact}
                  onChange={(e) => setNewNotifyWa(e.target.checked)}
                  className="accent-emerald-500"
                />
                {selectedHasContact
                  ? "Loan banne ke baad staff ko WhatsApp par plan bhejo"
                  : "Staff ka WhatsApp number nahi hai"}
              </label>
            </div>
            <div className="flex shrink-0 gap-3 border-t border-app pt-3">
              <button
                onClick={createLoan}
                disabled={
                  busy === "create" ||
                  !newForm.mechanic_id ||
                  !newForm.principal ||
                  !!outstandingInfo?.activeLoanId
                }
                className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-500 rounded-xl text-xs font-bold text-white disabled:opacity-50"
              >
                {busy === "create" ? "Saving…" : "Create Loan"}
              </button>
              <button
                onClick={() => {
                  setNewOpen(false);
                  resetNewForm();
                }}
                className="px-6 py-2.5 bg-panel-2 border border-app text-muted rounded-xl text-xs font-bold hover:text-white"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {emiModal && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-app bg-panel shadow-2xl p-5">
            <div className="flex shrink-0 items-center justify-between mb-4">
              <h3 className="font-black text-white flex items-center gap-2">
                <CheckCircle2 size={15} className="text-emerald-400" /> Record EMI
              </h3>
              <button
                onClick={() => setEmiModal(null)}
                className="w-8 h-8 flex items-center justify-center bg-panel-2 rounded-lg text-muted hover:text-white"
              >
                <X size={14} />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
              <div className="rounded-xl border border-app bg-panel-2 p-3 text-xs">
                <p className="font-bold text-white">
                  {nameOf(emiModal.mechanic_id)} · Loan #{emiModal.id}
                </p>
                <p className="text-muted mt-0.5">
                  EMI {inr(emiModal.emi_amount)} / month · Plan outstanding{" "}
                  {inr(emiModal.plan_outstanding)}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                    Month *
                  </label>
                  <input
                    type="month"
                    value={emiForm.month}
                    onChange={(e) => setEmiForm({ ...emiForm, month: e.target.value })}
                    className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                    Amount (₹) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={emiForm.amount}
                    onChange={(e) => setEmiForm({ ...emiForm, amount: e.target.value })}
                    className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                  />
                </div>
              </div>
              <div>
                <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                  Method
                </label>
                <select
                  value={emiForm.method}
                  onChange={(e) => setEmiForm({ ...emiForm, method: e.target.value })}
                  className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                >
                  <option value="salary">Salary se recovered</option>
                  <option value="cash">Cash diya</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                  Note
                </label>
                <input
                  type="text"
                  value={emiForm.note}
                  onChange={(e) => setEmiForm({ ...emiForm, note: e.target.value })}
                  className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                />
              </div>
              {contactOf(emiModal.mechanic_id) && (
                <label className="flex items-center gap-2 text-[11px] font-bold text-emerald-300">
                  <input
                    type="checkbox"
                    checked={emiNotifyWa}
                    onChange={(e) => setEmiNotifyWa(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  EMI record hone ke baad staff ko WhatsApp receipt bhejo
                </label>
              )}
            </div>
            <div className="flex shrink-0 gap-3 border-t border-app pt-3">
              <button
                onClick={recordEmi}
                disabled={busy === "emi"}
                className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-500 rounded-xl text-xs font-bold text-white disabled:opacity-50"
              >
                {busy === "emi" ? "Saving…" : "Record EMI"}
              </button>
              <button
                onClick={() => setEmiModal(null)}
                className="px-6 py-2.5 bg-panel-2 border border-app text-muted rounded-xl text-xs font-bold hover:text-white"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {editLoan && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-app bg-panel shadow-2xl p-5">
            <div className="flex shrink-0 items-center justify-between mb-4">
              <h3 className="font-black text-white flex items-center gap-2">
                <Pencil size={14} className="text-blue-400" /> Edit Loan #{editLoan.id}
              </h3>
              <button
                onClick={() => setEditLoan(null)}
                className="w-8 h-8 flex items-center justify-center bg-panel-2 rounded-lg text-muted hover:text-white"
              >
                <X size={14} />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
              <div className="rounded-xl border border-app bg-panel-2 p-3 text-[10px] space-y-1">
                <p className="font-bold text-white text-xs">
                  {nameOf(editLoan.mechanic_id)} · Loan #{editLoan.id}
                </p>
                <div className="flex justify-between">
                  <span className="text-muted">
                    Ab tak record EMI ({paysFor(editLoan.id).length})
                  </span>
                  <span className="font-bold text-emerald-400">{inr(editPaid)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Naya outstanding</span>
                  <span className="font-black text-amber-400">{inr(editNewOutstanding)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Nayi EMI × tenure</span>
                  <span className="font-bold text-indigo-300">
                    {editInstallmentsLeft > 0
                      ? `${editInstallmentsLeft} EMI${editEndMonth ? ` · end ${fmtLoanMonth(editEndMonth)}` : ""}`
                      : "—"}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                    Principal (₹) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={editForm.principal}
                    disabled={editPaid > 0}
                    onChange={(e) => setEditForm({ ...editForm, principal: e.target.value })}
                    className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50 disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                    Tenure (months) — EMI suggest
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={editMonths}
                    placeholder="e.g. 30"
                    onChange={(e) => {
                      const v = e.target.value;
                      setEditMonths(v);
                      const m = Math.trunc(Number(v) || 0);
                      if (m > 0) {
                        const base = Math.max(0, round2(editPrincipalNum - editPaid));
                        let emi = Math.ceil(base / m);
                        if (editCap > 0 && emi > editCap) emi = Math.ceil(editCap);
                        setEditForm((prev) => ({ ...prev, emi: String(emi) }));
                      }
                    }}
                    className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                    EMI (₹) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={editForm.emi}
                    onChange={(e) => setEditForm({ ...editForm, emi: e.target.value })}
                    className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                    Start Month *
                  </label>
                  <input
                    type="month"
                    value={editForm.start_month}
                    onChange={(e) => setEditForm({ ...editForm, start_month: e.target.value })}
                    className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                    Note
                  </label>
                  <input
                    type="text"
                    value={editForm.note}
                    onChange={(e) => setEditForm({ ...editForm, note: e.target.value })}
                    className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                  />
                </div>
              </div>
              {editCap > 0 && (
                <p className="text-[10px] text-muted">
                  Salary cap (25%): {inr(editCap)} / month. Tenure dalne par EMI isi cap ke andar
                  suggest hoti hai.
                </p>
              )}
              {editPaid > 0 && (
                <p className="text-[10px] text-amber-300/90">
                  Payment record ho chuki hai — principal edit nahi ho sakta. EMI amount, start
                  month ya note sudhar sakte hain.
                </p>
              )}
              {editLoan && contactOf(editLoan.mechanic_id) && (
                <label className="flex items-center gap-2 text-[11px] font-bold text-emerald-300">
                  <input
                    type="checkbox"
                    checked={editNotifyWa}
                    onChange={(e) => setEditNotifyWa(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  Nayi EMI schedule staff ko WhatsApp par bhejo
                </label>
              )}
              <p className="text-[10px] text-muted">
                Badlav sirf aage ki EMI par lagu hoga. Har edit activity log me old → new record
                hota hai.
              </p>
            </div>
            <div className="flex shrink-0 gap-3 border-t border-app pt-3">
              <button
                onClick={saveLoanEdit}
                disabled={
                  busy === "edit-loan" ||
                  editPrincipalNum <= 0 ||
                  editEmiNum <= 0 ||
                  editEmiNum > editPrincipalNum ||
                  !editForm.start_month
                }
                className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-500 rounded-xl text-xs font-bold text-white disabled:opacity-50"
              >
                {busy === "edit-loan" ? "Saving…" : "Save Changes"}
              </button>
              <button
                onClick={() => setEditLoan(null)}
                className="px-6 py-2.5 bg-panel-2 border border-app text-muted rounded-xl text-xs font-bold hover:text-white"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {prepayLoan && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-app bg-panel shadow-2xl p-5">
            <div className="flex shrink-0 items-center justify-between mb-4">
              <h3 className="font-black text-white">
                Prepayment / Lump-sum · Loan #{prepayLoan.id}
              </h3>
              <button
                onClick={() => setPrepayLoan(null)}
                className="w-8 h-8 flex items-center justify-center bg-panel-2 rounded-lg text-muted hover:text-white"
              >
                <X size={14} />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
              <div className="rounded-xl border border-app bg-panel-2 p-3 text-[10px] space-y-1">
                <p className="font-bold text-white text-xs">
                  {nameOf(prepayLoan.mechanic_id)} · EMI {inr(prepayOldEmi)}/month
                </p>
                <div className="flex justify-between">
                  <span className="text-muted">Plan outstanding</span>
                  <span className="font-black text-amber-400">{inr(prepayRemaining)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted">Abhi bachi EMI</span>
                  <span className="font-bold text-indigo-300">{prepayMonthsBefore} EMI</span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                    Amount (₹) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    min={1}
                    value={prepayForm.amount}
                    onChange={(e) => setPrepayForm({ ...prepayForm, amount: e.target.value })}
                    className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                    Receipt Month
                  </label>
                  <input
                    type="month"
                    value={prepayForm.month}
                    onChange={(e) => setPrepayForm({ ...prepayForm, month: e.target.value })}
                    className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                  />
                </div>
              </div>
              <div>
                <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                  Paisa kaise aaya
                </label>
                <select
                  value={prepayForm.method}
                  onChange={(e) => setPrepayForm({ ...prepayForm, method: e.target.value })}
                  className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                >
                  <option value="cash">Cash / UPI se wapsi (ledger me credit entry banegi)</option>
                  <option value="salary">Salary se extra kata</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                  Re-adjust kaise karein
                </label>
                <label className="flex items-center gap-2 text-[11px] font-bold text-app-2">
                  <input
                    type="radio"
                    name="prepay-mode"
                    checked={prepayForm.mode === "reduce_tenure"}
                    onChange={() => setPrepayForm({ ...prepayForm, mode: "reduce_tenure" })}
                    className="accent-indigo-500"
                  />
                  EMI same, tenure kam ({inr(prepayOldEmi)} ×{" "}
                  {prepayNewRemaining > 0 ? prepayMonthsAfter : 0})
                </label>
                <label className="flex items-center gap-2 text-[11px] font-bold text-app-2">
                  <input
                    type="radio"
                    name="prepay-mode"
                    checked={prepayForm.mode === "reduce_emi"}
                    onChange={() => setPrepayForm({ ...prepayForm, mode: "reduce_emi" })}
                    className="accent-indigo-500"
                  />
                  Tenure same, EMI kam ({inr(prepayNewEmi)} × {prepayMonthsAfter || "—"})
                </label>
              </div>
              <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-2.5 text-[10px] text-indigo-200 space-y-0.5">
                <div className="flex justify-between">
                  <span>Naya outstanding</span>
                  <span className="font-black text-amber-300">{inr(prepayNewRemaining)}</span>
                </div>
                <div className="flex justify-between">
                  <span>{prepayNewRemaining <= 0 ? "Loan" : "Nayi EMI"}</span>
                  <span className="font-bold text-indigo-100">
                    {prepayNewRemaining <= 0
                      ? "Poora chuk gaya — closed"
                      : `${inr(prepayNewEmi)} / month`}
                  </span>
                </div>
                {prepayNewRemaining > 0 && (
                  <div className="flex justify-between">
                    <span>Ab bachi EMI</span>
                    <span className="font-bold text-indigo-100">{prepayMonthsAfter} EMI</span>
                  </div>
                )}
              </div>
              <div>
                <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                  Note
                </label>
                <input
                  type="text"
                  value={prepayForm.note}
                  onChange={(e) => setPrepayForm({ ...prepayForm, note: e.target.value })}
                  className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                  placeholder="e.g. Bonus se wapsi"
                />
              </div>
              {contactOf(prepayLoan.mechanic_id) && (
                <label className="flex items-center gap-2 text-[11px] font-bold text-emerald-300">
                  <input
                    type="checkbox"
                    checked={prepayNotifyWa}
                    onChange={(e) => setPrepayNotifyWa(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  Prepayment receipt aur nayi schedule WhatsApp par bhejo
                </label>
              )}
              <p className="text-[10px] text-muted">
                Cash wapsi par ledger me credit entry bhi apne aap banti hai, taaki advance
                outstanding kam ho.
              </p>
            </div>
            <div className="flex shrink-0 gap-3 border-t border-app pt-3">
              <button
                onClick={savePrepay}
                disabled={
                  busy === "prepay" || prepayAmt <= 0 || prepayAmt > prepayRemaining + 0.001
                }
                className="flex-1 py-2.5 bg-amber-600 hover:bg-amber-500 rounded-xl text-xs font-bold text-white disabled:opacity-50"
              >
                {busy === "prepay" ? "Saving…" : "Record Prepayment"}
              </button>
              <button
                onClick={() => setPrepayLoan(null)}
                className="px-6 py-2.5 bg-panel-2 border border-app text-muted rounded-xl text-xs font-bold hover:text-white"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {emiListLoan && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-app bg-panel shadow-2xl p-5">
            <div className="flex shrink-0 items-center justify-between mb-4">
              <h3 className="font-black text-white flex items-center gap-2">
                <List size={15} className="text-indigo-400" /> Recorded EMI · Loan #{emiListLoan.id}
              </h3>
              <button
                onClick={() => {
                  setEmiListLoan(null);
                  setEditEmi(null);
                }}
                className="w-8 h-8 flex items-center justify-center bg-panel-2 rounded-lg text-muted hover:text-white"
              >
                <X size={14} />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
              <p className="text-[11px] text-muted">
                {nameOf(emiListLoan.mechanic_id)} · Principal {inr(emiListLoan.principal_amount)} ·
                Outstanding {inr(emiListLoan.plan_outstanding)}
              </p>
              {paysFor(emiListLoan.id).length === 0 ? (
                <p className="py-6 text-center text-xs font-bold text-muted-2">
                  Koi EMI record nahi hui
                </p>
              ) : (
                <div className="space-y-1.5">
                  {paysFor(emiListLoan.id).map((p) =>
                    editEmi?.id === p.id ? (
                      <div
                        key={p.id}
                        className="rounded-xl border border-blue-500/30 bg-blue-500/5 p-2.5 space-y-2"
                      >
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <div>
                            <label className="text-[9px] font-black uppercase text-muted-2 block mb-1">
                              Month
                            </label>
                            <input
                              type="month"
                              value={editEmi.month}
                              onChange={(e) => setEditEmi({ ...editEmi, month: e.target.value })}
                              className="w-full px-2 py-1.5 bg-panel-2 border border-app rounded-lg text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                            />
                          </div>
                          <div>
                            <label className="text-[9px] font-black uppercase text-muted-2 block mb-1">
                              Amount (₹)
                            </label>
                            <input
                              type="number"
                              step="any"
                              value={editEmi.amount}
                              onChange={(e) => setEditEmi({ ...editEmi, amount: e.target.value })}
                              className="w-full px-2 py-1.5 bg-panel-2 border border-app rounded-lg text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                            />
                          </div>
                          <div>
                            <label className="text-[9px] font-black uppercase text-muted-2 block mb-1">
                              Method
                            </label>
                            <select
                              value={editEmi.method}
                              onChange={(e) => setEditEmi({ ...editEmi, method: e.target.value })}
                              className="w-full px-2 py-1.5 bg-panel-2 border border-app rounded-lg text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                            >
                              <option value="salary">Salary</option>
                              <option value="cash">Cash</option>
                            </select>
                          </div>
                          <div>
                            <label className="text-[9px] font-black uppercase text-muted-2 block mb-1">
                              Note
                            </label>
                            <input
                              type="text"
                              value={editEmi.note}
                              onChange={(e) => setEditEmi({ ...editEmi, note: e.target.value })}
                              className="w-full px-2 py-1.5 bg-panel-2 border border-app rounded-lg text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                            />
                          </div>
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            onClick={saveEmiEdit}
                            disabled={busy === "edit-emi"}
                            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 rounded-lg text-[10px] font-bold text-white disabled:opacity-50"
                          >
                            {busy === "edit-emi" ? "Saving…" : "Save"}
                          </button>
                          <button
                            onClick={() => setEditEmi(null)}
                            className="px-3 py-1.5 bg-panel-2 border border-app rounded-lg text-[10px] font-bold text-muted hover:text-white"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        key={p.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-app bg-panel-2 px-3 py-2 text-[11px]"
                      >
                        <div>
                          <span className="font-bold text-white">{p.month}</span> ·{" "}
                          <span className="font-black text-emerald-400">
                            {inr(Number(p.amount))}
                          </span>{" "}
                          <span className="text-muted">({p.method || "salary"})</span>{" "}
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase ${
                              (p.kind || "emi") === "prepayment"
                                ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                                : "bg-indigo-500/15 text-indigo-300 border-indigo-500/30"
                            }`}
                          >
                            {(p.kind || "emi") === "prepayment" ? "Prepayment" : "EMI"}
                          </span>
                          {p.note && <span className="block text-[10px] text-muted">{p.note}</span>}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => startEditEmi(p)}
                            className="w-7 h-7 flex items-center justify-center bg-blue-500/20 border border-blue-500/30 text-blue-400 rounded-lg hover:bg-blue-500/30"
                            title="EMI edit karo"
                          >
                            <Pencil size={11} />
                          </button>
                          <button
                            onClick={() => deleteEmi(p)}
                            disabled={busy === `del-emi-${p.id}`}
                            className="w-7 h-7 flex items-center justify-center bg-red-500/20 border border-red-500/30 text-red-400 rounded-lg hover:bg-red-500/30 disabled:opacity-50"
                            title="EMI delete karo"
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>
                    )
                  )}
                </div>
              )}
              <p className="text-[10px] text-muted pt-1">
                EMI edit/delete ke baad plan outstanding aur loan status (closed/open) apne aap sync
                hote hain. Har change activity log me jata hai.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
