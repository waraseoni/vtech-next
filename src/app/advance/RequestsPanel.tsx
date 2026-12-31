"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, X, Loader2, Clock, CheckCircle2, XCircle, MessageCircle } from "lucide-react";
import { toast } from "@/lib/toast";
import { monthKeyIST, round2, suggestEmi } from "@/lib/staff-ledger";
import { todayIST } from "@/lib/dateUtils";
import { openWhatsApp } from "@/lib/whatsapp";
import { staffAdvanceMessage } from "@/lib/staff-whatsapp";

export type ApprovedInfo = { paymentDate: string; paymentId?: number; amount?: number };

type MechanicLite = {
  id: number;
  firstname: string;
  middlename?: string | null;
  lastname: string;
  daily_salary?: number;
  contact?: string | null;
};

type AdvRequest = {
  id: number;
  mechanic_id: number;
  amount: number;
  reason: string;
  needed_date: string | null;
  status: "pending" | "approved" | "rejected" | "cancelled";
  review_note: string | null;
  advance_payment_id: number | null;
  paid_date?: string | null;
  created_at: string;
};

const inr = (n: number) =>
  "₹" +
  (Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
    : "—";

const STATUS_STYLE: Record<AdvRequest["status"], string> = {
  pending: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  approved: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  rejected: "bg-red-500/15 text-red-400 border-red-500/30",
  cancelled: "bg-slate-700/40 text-muted border-app",
};

export default function RequestsPanel({
  mechanics,
  onChanged,
}: {
  mechanics: MechanicLite[];
  onChanged?: (info?: ApprovedInfo) => void;
}) {
  const [rows, setRows] = useState<AdvRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [acting, setActing] = useState<number | null>(null);
  const [modal, setModal] = useState<{ req: AdvRequest; action: "approve" | "reject" } | null>(
    null
  );
  const [payDate, setPayDate] = useState(todayIST());
  const [note, setNote] = useState("");
  const [createLoan, setCreateLoan] = useState(false);
  const [loanMonths, setLoanMonths] = useState("4");
  const [loanEmi, setLoanEmi] = useState("");
  const [notifyWa, setNotifyWa] = useState(true);

  const mechById = useMemo(() => {
    const m = new Map<number, MechanicLite>();
    mechanics.forEach((x) => m.set(x.id, x));
    return m;
  }, [mechanics]);
  const nameOf = (mid: number) => {
    const m = mechById.get(mid);
    return m ? [m.firstname, m.middlename, m.lastname].filter(Boolean).join(" ") : `Staff #${mid}`;
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/staff/advance-requests");
      if (!res.ok) throw new Error((await res.json()).error || "Load failed");
      const j = await res.json();
      setRows(j.requests ?? []);
      setMissing(!!j.missing);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Requests load nahi hui");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openApprove = (req: AdvRequest) => {
    setPayDate(todayIST());
    setNote("");
    setCreateLoan(false);
    setLoanMonths("4");
    setLoanEmi("");
    setNotifyWa(!!mechById.get(req.mechanic_id)?.contact);
    setModal({ req, action: "approve" });
  };

  const suggested = useMemo(() => {
    if (!modal) return { emi: 0, capped: false };
    const mech = mechById.get(modal.req.mechanic_id);
    const monthly = (Number(mech?.daily_salary) || 0) * 30;
    return suggestEmi(Number(modal.req.amount) || 0, monthly, Number(loanMonths) || 4);
  }, [modal, mechById, loanMonths]);

  const submitDecision = async () => {
    if (!modal) return;
    const { req, action } = modal;
    if (action === "reject" && !note.trim()) {
      toast.error("Reject karne ke liye note likhein");
      return;
    }
    setActing(req.id);
    try {
      const payload: Record<string, unknown> =
        action === "approve"
          ? {
              action: "approve",
              payment_date: payDate,
              review_note: note.trim() || null,
              ...(createLoan
                ? {
                    create_loan: true,
                    loan_months: Number(loanMonths) || 4,
                    loan_emi: round2(Number(loanEmi || suggested.emi) || 0),
                    loan_start_month: monthKeyIST(),
                  }
                : {}),
            }
          : { action: "reject", review_note: note.trim() };
      const res = await fetch(`/api/admin/advance-requests/${req.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Action failed");
      toast.success(
        action === "approve"
          ? `Advance ${inr(req.amount)} pay ho gaya${j.loan ? " + loan plan ban gaya" : ""}`
          : "Request reject ho gayi"
      );
      setModal(null);
      await load();
      if (action === "approve") {
        const contact = mechById.get(req.mechanic_id)?.contact;
        if (notifyWa && contact) {
          openWhatsApp(
            contact,
            staffAdvanceMessage({
              name: nameOf(req.mechanic_id),
              amount: req.amount,
              datePaid: payDate,
              paymentId: j.advance_payment_id,
              reason: req.reason,
            })
          );
        }
        onChanged?.({
          paymentDate: payDate,
          paymentId: j.advance_payment_id,
          amount: req.amount,
        });
      } else {
        onChanged?.();
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed");
    } finally {
      setActing(null);
    }
  };

  const pending = rows.filter((r) => r.status === "pending");
  const history = rows.filter((r) => r.status !== "pending");

  return (
    <div className="space-y-4">
      {missing && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs font-bold text-amber-300">
          Tables abhi DB me nahi hain — migration{" "}
          <span className="font-mono">20261231_staff_advance_loans.sql</span> chalao.
        </div>
      )}
      <div className="bg-panel border border-app rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-app flex items-center justify-between">
          <div>
            <h2 className="text-sm font-black text-white flex items-center gap-2">
              <Clock size={15} className="text-amber-400" /> Pending Requests ({pending.length})
            </h2>
            <p className="text-[11px] text-muted mt-0.5">
              Staff ne maanga hai — approve karte hi advance pay + entry ban jayegi.
            </p>
          </div>
          <button
            onClick={load}
            className="px-3 py-1.5 bg-panel-2 border border-app rounded-lg text-[11px] font-bold text-muted hover:text-white"
          >
            Refresh
          </button>
        </div>
        {loading ? (
          <div className="py-10 flex justify-center">
            <Loader2 size={18} className="animate-spin text-blue-400" />
          </div>
        ) : pending.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs font-bold text-muted-2">
            Koi pending request nahi hai
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-panel-2">
                  {["Date", "Staff", "Amount", "Reason", "Needed", "Action"].map((h) => (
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
                {pending.map((r) => (
                  <tr key={r.id} className="border-t border-app/50">
                    <td className="px-3 py-2.5 text-xs text-muted">{fmtDate(r.created_at)}</td>
                    <td className="px-3 py-2.5 text-xs font-bold text-app-2">
                      {nameOf(r.mechanic_id)}
                    </td>
                    <td className="px-3 py-2.5 text-xs font-black text-amber-400">
                      {inr(r.amount)}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-muted max-w-[260px] whitespace-pre-wrap">
                      {r.reason}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-muted">{fmtDate(r.needed_date)}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => openApprove(r)}
                          disabled={acting === r.id}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 rounded-lg text-[10px] font-bold text-white disabled:opacity-50"
                        >
                          <Check size={11} /> Approve &amp; Pay
                        </button>
                        <button
                          onClick={() => {
                            setNote("");
                            setModal({ req: r, action: "reject" });
                          }}
                          disabled={acting === r.id}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-red-500/20 border border-red-500/30 hover:bg-red-500/30 rounded-lg text-[10px] font-bold text-red-400 disabled:opacity-50"
                        >
                          <X size={11} /> Reject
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

      {history.length > 0 && (
        <div className="bg-panel border border-app rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-app">
            <h2 className="text-sm font-black text-white">Recent Decisions</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-panel-2">
                  {["Date", "Staff", "Amount", "Reason", "Status", "Note / Payment"].map((h) => (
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
                {history.map((r) => (
                  <tr key={r.id} className="border-t border-app/50">
                    <td className="px-3 py-2.5 text-xs text-muted">{fmtDate(r.created_at)}</td>
                    <td className="px-3 py-2.5 text-xs font-bold text-app-2">
                      {nameOf(r.mechanic_id)}
                    </td>
                    <td className="px-3 py-2.5 text-xs font-bold text-app-2">{inr(r.amount)}</td>
                    <td className="px-3 py-2.5 text-xs text-muted max-w-[220px]">{r.reason}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${STATUS_STYLE[r.status]}`}
                      >
                        {r.status === "approved" ? (
                          <CheckCircle2 size={10} />
                        ) : r.status === "rejected" ? (
                          <XCircle size={10} />
                        ) : null}
                        {r.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-muted">
                      {r.review_note || "—"}
                      {r.advance_payment_id ? ` · payment #${r.advance_payment_id}` : ""}
                      {r.status === "approved" && r.paid_date && (
                        <button
                          onClick={() =>
                            onChanged?.({
                              paymentDate: r.paid_date as string,
                              paymentId: r.advance_payment_id ?? undefined,
                              amount: r.amount,
                            })
                          }
                          className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-500/15 border border-emerald-500/30 rounded text-[10px] font-bold text-emerald-400 hover:bg-emerald-500/25"
                        >
                          Entry dekho
                        </button>
                      )}
                      {r.status === "approved" &&
                        r.paid_date &&
                        mechById.get(r.mechanic_id)?.contact && (
                          <button
                            onClick={() =>
                              openWhatsApp(
                                mechById.get(r.mechanic_id)?.contact as string,
                                staffAdvanceMessage({
                                  name: nameOf(r.mechanic_id),
                                  amount: r.amount,
                                  datePaid: r.paid_date as string,
                                  paymentId: r.advance_payment_id,
                                  reason: r.reason,
                                })
                              )
                            }
                            className="ml-1.5 inline-flex items-center gap-1 px-2 py-0.5 bg-green-500/15 border border-green-500/30 rounded text-[10px] font-bold text-green-400 hover:bg-green-500/25"
                            title="WhatsApp par bhejo"
                          >
                            <MessageCircle size={10} /> WhatsApp
                          </button>
                        )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {modal && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-app bg-panel shadow-2xl p-5">
            <div className="flex shrink-0 items-center justify-between mb-4">
              <h3 className="font-black text-white">
                {modal.action === "approve" ? "Approve & Pay Advance" : "Reject Request"}
              </h3>
              <button
                onClick={() => setModal(null)}
                className="w-8 h-8 flex items-center justify-center bg-panel-2 rounded-lg text-muted hover:text-white"
              >
                <X size={14} />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
              <div className="rounded-xl border border-app bg-panel-2 p-3 text-xs">
                <p className="font-bold text-white">
                  {nameOf(modal.req.mechanic_id)} · {inr(modal.req.amount)}
                </p>
                <p className="text-muted mt-1 whitespace-pre-wrap">{modal.req.reason}</p>
              </div>
              {modal.action === "approve" && (
                <>
                  <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] font-bold text-emerald-300">
                    Approve karte hi {inr(modal.req.amount)} ki advance entry ban jayegi aur Entries
                    tab + Expenses me dikhegi.
                  </p>
                  <div>
                    <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                      Payment Date *
                    </label>
                    <input
                      type="date"
                      value={payDate}
                      onChange={(e) => setPayDate(e.target.value)}
                      className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                    />
                  </div>
                  <label className="flex items-start gap-2 rounded-xl border border-app bg-panel-2 p-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={notifyWa}
                      disabled={!mechById.get(modal.req.mechanic_id)?.contact}
                      onChange={(e) => setNotifyWa(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span className="text-xs font-bold text-app-2">
                      Approve ke baad staff ko WhatsApp par batao
                      <span className="block text-[10px] font-medium text-muted mt-0.5">
                        {mechById.get(modal.req.mechanic_id)?.contact
                          ? "WhatsApp chat payment ID ke saath khulegi."
                          : "Staff ka contact number nahi hai — pehle profile me add karein."}
                      </span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2 rounded-xl border border-app bg-panel-2 p-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={createLoan}
                      onChange={(e) => {
                        setCreateLoan(e.target.checked);
                        setLoanEmi("");
                      }}
                      className="mt-0.5"
                    />
                    <span className="text-xs font-bold text-app-2">
                      Loan / EMI plan banao
                      <span className="block text-[10px] font-medium text-muted mt-0.5">
                        Bada advance — monthly EMI se wapsi (0% interest).
                      </span>
                    </span>
                  </label>
                  {createLoan && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                          Tenure (months)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={36}
                          value={loanMonths}
                          onChange={(e) => {
                            setLoanMonths(e.target.value);
                            setLoanEmi("");
                          }}
                          className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                          EMI (₹)
                        </label>
                        <input
                          type="number"
                          step="any"
                          value={loanEmi || suggested.emi || ""}
                          onChange={(e) => setLoanEmi(e.target.value)}
                          className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                        />
                      </div>
                      <p className="col-span-2 text-[10px] text-muted">
                        Suggestion: {inr(suggested.emi)} / month
                        {suggested.capped ? " (salary ke 25% par capped)" : ""}
                      </p>
                    </div>
                  )}
                </>
              )}
              <div>
                <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                  {modal.action === "reject" ? "Reject Reason *" : "Note (optional)"}
                </label>
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={2}
                  className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                />
              </div>
            </div>
            <div className="flex shrink-0 gap-3 border-t border-app pt-3">
              <button
                onClick={submitDecision}
                disabled={acting === modal.req.id}
                className={`flex-1 py-2.5 rounded-xl text-xs font-bold text-white flex items-center justify-center gap-2 disabled:opacity-50 ${
                  modal.action === "approve"
                    ? "bg-emerald-600 hover:bg-emerald-500"
                    : "bg-red-600 hover:bg-red-500"
                }`}
              >
                {acting === modal.req.id ? (
                  <>
                    <Loader2 size={13} className="animate-spin" /> Saving…
                  </>
                ) : modal.action === "approve" ? (
                  "Approve & Pay"
                ) : (
                  "Reject Request"
                )}
              </button>
              <button
                onClick={() => setModal(null)}
                className="px-6 py-2.5 bg-panel-2 border border-app text-muted rounded-xl text-xs font-bold hover:text-white"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
