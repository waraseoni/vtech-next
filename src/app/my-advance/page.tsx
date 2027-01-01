"use client";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import {
  HandCoins,
  Loader2,
  Printer,
  Send,
  CheckCircle2,
  XCircle,
  Clock,
  Landmark,
  AlertCircle,
  MessageCircle,
} from "lucide-react";
import { toast } from "@/lib/toast";
import { monthSequence } from "@/lib/staff-ledger";
import { openWhatsApp } from "@/lib/whatsapp";
import { staffAdvanceMessage } from "@/lib/staff-whatsapp";
import { useRole } from "@/lib/useRole";
import { supabase } from "@/lib/supabase";
import SearchableSelect from "@/components/SearchableSelect";
import MonthNav, { currentMonthKey, isValidMonthKey } from "@/components/MonthNav";

type Summary = {
  mechanic: {
    id: number;
    name: string;
    daily_salary: number;
    designation: string | null;
    contact?: string | null;
  };
  month: string;
  balance: {
    earnedSalary: number;
    commission: number;
    earnedTotal: number;
    paidTotal: number;
    netBalance: number;
    advanceOutstanding: number;
    payable: number;
    advanceCount: number;
  };
  loans: {
    id: number;
    principal: number;
    emi: number;
    startMonth: string;
    status: string;
    note: string | null;
    paid: number;
    recovered: number;
    planOutstanding: number;
    outstanding: number;
    installmentsLeft: number;
    emiDue: number;
    closed: boolean;
  }[];
  loanPayments: {
    id: number;
    loan_id: number;
    month: string;
    amount: number;
    method: string;
    note: string | null;
    created_at: string;
  }[];
  emiDueTotal: number;
  thisMonth: {
    month: string;
    earnedSalary: number;
    commission: number;
    earnedTotal: number;
    advanceTaken: number;
    advanceCount: number;
    emiDue: number;
    emiRecorded: number;
    payable: number;
  };
  emiSuggestion: { emi: number; months: number; cap: number; capped: boolean };
  requests: {
    id: number;
    amount: number;
    reason: string;
    needed_date: string | null;
    status: string;
    review_note: string | null;
    advance_payment_id: number | null;
    created_at: string;
  }[];
  entries: {
    advances: { id: number; amount: number; date_paid: string; reason: string | null }[];
    commissions: { mechanic_commission_amount: number | string }[];
    attendance: { curr_date: string; status: number }[];
  };
};

const inr = (n: number) =>
  "₹" +
  (Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
    : "—";

function MyAdvanceContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const adminMid = searchParams.get("mechanic_id");
  const { role } = useRole();
  const isAdmin = role === "admin" || role === "developer";
  const urlMonth = searchParams.get("month");
  const [month, setMonth] = useState(isValidMonthKey(urlMonth) ? urlMonth : currentMonthKey());
  const [data, setData] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [mechanics, setMechanics] = useState<{ id: number; name: string }[]>([]);
  const [error, setError] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [neededDate, setNeededDate] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const p = new URLSearchParams();
      if (adminMid) p.set("mechanic_id", adminMid);
      p.set("month", month);
      const res = await fetch(`/api/staff/advance-summary?${p.toString()}`);
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Load failed");
      setData(j);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    } finally {
      setLoading(false);
    }
  }, [adminMid, month]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    (async () => {
      const { data: rows } = await supabase
        .from("mechanic_list")
        .select("id, firstname, middlename, lastname")
        .eq("status", 1)
        .eq("delete_flag", 0);
      if (cancelled) return;
      setMechanics(
        (rows || []).map(
          (m: { id: number; firstname: string; middlename: string | null; lastname: string }) => ({
            id: m.id,
            name: [m.firstname, m.middlename, m.lastname].filter(Boolean).join(" "),
          })
        )
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const changeStaff = (id: string | null) => {
    const p = new URLSearchParams(window.location.search);
    if (id) p.set("mechanic_id", id);
    else p.delete("mechanic_id");
    if (month) p.set("month", month);
    router.push(`${window.location.pathname}?${p.toString()}`);
  };

  const changeMonth = (m: string) => {
    setMonth(m);
    try {
      const p = new URLSearchParams(window.location.search);
      p.set("month", m);
      window.history.replaceState(null, "", `${window.location.pathname}?${p.toString()}`);
    } catch {
      /* URL sync optional hai */
    }
  };

  const submitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amount || Number(amount) <= 0) {
      toast.error("Valid amount dalo");
      return;
    }
    if (reason.trim().length < 3) {
      toast.error("Reason likhna zaroori hai");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/staff/advance-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: Number(amount),
          reason: reason.trim(),
          needed_date: neededDate || null,
        }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "Request submit nahi hui");
      toast.success("Advance request admin ko bhej di gayi");
      setAmount("");
      setReason("");
      setNeededDate("");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Request submit nahi hui");
    } finally {
      setSubmitting(false);
    }
  };

  const combinedEntries = useMemo(() => {
    if (!data) return [];
    const list: {
      id?: number;
      date: string;
      label: string;
      sub: string;
      amount: number;
      tone: string;
    }[] = [];
    data.entries.advances.forEach((a) =>
      list.push({
        id: a.id,
        date: a.date_paid,
        label: "Advance / Payment liya",
        sub: a.reason || "—",
        amount: Number(a.amount) || 0,
        tone: "text-rose-400",
      })
    );
    const attendance = data.entries.attendance;
    // Commission dates ledger me nahi aate — total card me dikhte hain.
    void attendance;
    return list.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 60);
  }, [data]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 size={24} className="animate-spin text-blue-400" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-2.5 bg-red-500/10 border border-red-500/30 text-red-400 text-sm font-semibold px-4 py-3 rounded-xl">
          <AlertCircle size={16} className="mt-0.5" /> {error || "Data load nahi hua"}
        </div>
        <p className="text-xs text-muted">
          Staff account ke liye ye page profile se linked hone par khulta hai. Admin{" "}
          <Link href="/advance" className="text-blue-400 font-bold">
            /advance → Requests / Loans
          </Link>{" "}
          se sab dekh sakta hai.
        </p>
      </div>
    );
  }

  const b = data.balance;
  const activeLoans = data.loans.filter((l) => !l.closed && l.status === "active");

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between print:hidden">
        <div>
          <h1 className="text-lg font-black text-white flex items-center gap-2">
            <HandCoins size={18} className="text-emerald-400" /> My Advance &amp; Hisaab
          </h1>
          <p className="text-xs text-muted mt-0.5">
            {data.mechanic.name} · ₹{data.mechanic.daily_salary}/day · {data.month}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {isAdmin && mechanics.length > 0 && (
            <SearchableSelect
              value={adminMid ? Number(adminMid) : null}
              options={mechanics.map((m) => ({ id: m.id, label: m.name }))}
              onSelect={(v) => changeStaff(v)}
              placeholder="Select Staff"
              clearLabel="My account"
            />
          )}
          {isAdmin && <MonthNav month={month} onChange={changeMonth} />}
          <button
            onClick={load}
            className="px-3 py-2 bg-panel border border-app rounded-xl text-xs font-bold text-muted hover:text-white"
          >
            Refresh
          </button>
          <button
            onClick={() => window.print()}
            className="flex items-center gap-2 px-4 py-2 bg-panel border border-app rounded-xl text-xs font-bold text-muted hover:text-white hover:border-blue-500/40"
          >
            <Printer size={13} /> Print
          </button>
          <button
            onClick={() => {
              const p = new URLSearchParams();
              if (adminMid) p.set("mechanic_id", adminMid);
              p.set("month", month);
              window.open(`/api/print-staff-loan?${p.toString()}`, "_blank");
            }}
            className="flex items-center gap-2 px-4 py-2 bg-panel border border-app rounded-xl text-xs font-bold text-muted hover:text-white hover:border-blue-500/40"
            title="Staff loan statement print karo"
          >
            <Printer size={13} /> Loan Statement
          </button>
          <button
            onClick={() => {
              const p = new URLSearchParams();
              if (adminMid) p.set("mechanic_id", adminMid);
              p.set("month", month);
              window.open(`/api/print-staff-salary-slip?${p.toString()}`, "_blank");
            }}
            className="flex items-center gap-2 px-4 py-2 bg-panel border border-app rounded-xl text-xs font-bold text-muted hover:text-white hover:border-blue-500/40"
            title="Is mahine ka salary slip print karo"
          >
            <Printer size={13} /> Salary Slip
          </button>
        </div>
      </div>

      {data.emiDueTotal > 0 && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs font-bold text-amber-300">
          {data.month} EMI due: {inr(data.emiDueTotal)} — admin salary/payment ke waqt record
          karega.
        </div>
      )}

      {/* Is mahine ka hisaab: salary se sirf EMI katti hai, baaki payable */}
      {data.thisMonth && (
        <div className="bg-panel border border-app rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-app flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-black text-white">
              Is Mahine ka Hisaab (₹) — {data.thisMonth.month}
            </h2>
            <span className="text-[10px] font-bold text-muted">
              Payable = Earning − Advance liya − EMI due
            </span>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 p-4">
            <div className="rounded-xl border border-app bg-panel-2 p-3">
              <p className="text-[10px] font-black uppercase tracking-widest text-muted">
                Is Mahine Ki Earning
              </p>
              <p className="text-lg font-black text-emerald-400 mt-1">
                {inr(data.thisMonth.earnedTotal)}
              </p>
              <p className="text-[10px] text-muted mt-1">
                Salary {inr(data.thisMonth.earnedSalary)} · Commission{" "}
                {inr(data.thisMonth.commission)}
              </p>
            </div>
            <div className="rounded-xl border border-app bg-panel-2 p-3">
              <p className="text-[10px] font-black uppercase tracking-widest text-muted">
                Is Mahine Advance Liya
              </p>
              <p className="text-lg font-black text-app-2 mt-1">
                {inr(data.thisMonth.advanceTaken)}
              </p>
              <p className="text-[10px] text-muted mt-1">{data.thisMonth.advanceCount} entries</p>
            </div>
            <div className="rounded-xl border border-app bg-panel-2 p-3">
              <p className="text-[10px] font-black uppercase tracking-widest text-muted">
                EMI (is mahine)
              </p>
              <p className="text-lg font-black text-indigo-300 mt-1">
                {inr(
                  data.thisMonth.emiDue > 0 ? data.thisMonth.emiDue : data.thisMonth.emiRecorded
                )}
              </p>
              <p className="text-[10px] text-muted mt-1">
                {data.thisMonth.emiDue > 0
                  ? "Due — salary se kategi"
                  : data.thisMonth.emiRecorded > 0
                    ? "Record ho chuki"
                    : "Koi EMI nahi"}
              </p>
            </div>
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
              <p className="text-[10px] font-black uppercase tracking-widest text-muted">
                Is Mahine Payable
              </p>
              <p className="text-lg font-black text-emerald-400 mt-1">
                {inr(data.thisMonth.payable)}
              </p>
              <p className="text-[10px] text-muted mt-1">Earning − Advance − EMI</p>
            </div>
          </div>
          <p className="px-4 pb-3 text-[11px] text-muted">
            Purana outstanding {inr(b.advanceOutstanding)} alag hai. Har mahine ki EMI plan ke
            hisaab se katne par wahi dhire-dhire kam hoga — salary ka baaki hissa aapko payable hai.
          </p>
        </div>
      )}

      {/* Position cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-panel border border-app rounded-2xl p-4">
          <p className="text-[10px] font-black uppercase tracking-widest text-muted">
            Total Earned
          </p>
          <p className="text-xl font-black text-emerald-400 mt-1">{inr(b.earnedTotal)}</p>
          <p className="text-[10px] text-muted mt-1">
            Salary {inr(b.earnedSalary)} · Commission {inr(b.commission)}
          </p>
        </div>
        <div className="bg-panel border border-app rounded-2xl p-4">
          <p className="text-[10px] font-black uppercase tracking-widest text-muted">
            Total Paid / Advance
          </p>
          <p className="text-xl font-black text-white mt-1">{inr(b.paidTotal)}</p>
          <p className="text-[10px] text-muted mt-1">{b.advanceCount} entries</p>
        </div>
        <div
          className={`rounded-2xl p-4 border ${
            b.advanceOutstanding > 0
              ? "bg-red-500/10 border-red-500/30"
              : "bg-emerald-500/10 border-emerald-500/30"
          }`}
        >
          <p className="text-[10px] font-black uppercase tracking-widest text-muted">
            {b.advanceOutstanding > 0 ? "Advance Outstanding (dena hai)" : "Payable (milna hai)"}
          </p>
          <p
            className={`text-xl font-black mt-1 ${
              b.advanceOutstanding > 0 ? "text-red-400" : "text-emerald-400"
            }`}
          >
            {inr(b.advanceOutstanding > 0 ? b.advanceOutstanding : b.payable)}
          </p>
          <p className="text-[10px] text-muted mt-1">Earned − Paid</p>
        </div>
        <div className="bg-panel border border-app rounded-2xl p-4">
          <p className="text-[10px] font-black uppercase tracking-widest text-muted">Active Loan</p>
          {activeLoans.length === 0 ? (
            <p className="text-xl font-black text-white mt-1">—</p>
          ) : (
            <>
              <p className="text-xl font-black text-indigo-300 mt-1">
                {inr(activeLoans[0].emi)}
                <span className="text-xs text-muted">/mo</span>
              </p>
              <p className="text-[10px] text-muted mt-1">
                Outstanding {inr(activeLoans[0].outstanding)} ·{" "}
                {Number.isFinite(activeLoans[0].installmentsLeft)
                  ? `${activeLoans[0].installmentsLeft} EMI baki`
                  : "—"}
              </p>
            </>
          )}
        </div>
      </div>

      {/* Request form */}
      {!adminMid && (
        <div className="bg-panel border border-app rounded-2xl p-4 print:hidden">
          <h2 className="text-sm font-black text-white mb-3">Advance Request</h2>
          <form
            onSubmit={submitRequest}
            className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
          >
            <div className="sm:col-span-3">
              <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                Amount (₹) *
              </label>
              <input
                type="number"
                step="any"
                min={1}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                placeholder="e.g. 2000"
              />
            </div>
            <div className="sm:col-span-5">
              <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                Reason *
              </label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
                placeholder="Kyun chahiye? (zaroori)"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="text-[10px] font-black uppercase text-muted-2 tracking-widest block mb-1">
                Needed By
              </label>
              <input
                type="date"
                value={neededDate}
                onChange={(e) => setNeededDate(e.target.value)}
                className="w-full px-3 py-2 bg-panel-2 border border-app rounded-xl text-xs font-bold text-app-2 outline-none focus:border-blue-500/50"
              />
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={submitting}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-xl text-xs font-bold text-white"
              >
                {submitting ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                Request
              </button>
            </div>
          </form>
          <p className="text-[10px] text-muted mt-2">
            Request admin ke paas jayegi. Approve hone par paisa advance/payment me add hoga. Office
            ke bahar (permit ke bina) request submit nahi hogi.
          </p>
        </div>
      )}

      {/* Requests */}
      <div className="bg-panel border border-app rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-app">
          <h2 className="text-sm font-black text-white">My Requests ({data.requests.length})</h2>
        </div>
        {data.requests.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs font-bold text-muted-2">
            Abhi koi request nahi
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-panel-2">
                  {["Date", "Amount", "Reason", "Needed", "Status", "Payment ID", "Admin Note"].map(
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
                {data.requests.map((r) => (
                  <tr key={r.id} className="border-t border-app/50">
                    <td className="px-3 py-2.5 text-xs text-muted">{fmtDate(r.created_at)}</td>
                    <td className="px-3 py-2.5 text-xs font-black text-app-2">{inr(r.amount)}</td>
                    <td className="px-3 py-2.5 text-xs text-muted max-w-[240px] whitespace-pre-wrap">
                      {r.reason}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-muted">{fmtDate(r.needed_date)}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${
                          r.status === "approved"
                            ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                            : r.status === "rejected"
                              ? "bg-red-500/15 text-red-400 border-red-500/30"
                              : "bg-amber-500/15 text-amber-400 border-amber-500/30"
                        }`}
                      >
                        {r.status === "approved" ? (
                          <CheckCircle2 size={10} />
                        ) : r.status === "rejected" ? (
                          <XCircle size={10} />
                        ) : (
                          <Clock size={10} />
                        )}
                        {r.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-xs">
                      {r.advance_payment_id ? (
                        <span className="font-mono font-bold text-blue-300 bg-blue-500/10 border border-blue-500/25 rounded-md px-1.5 py-0.5 text-[11px]">
                          #{r.advance_payment_id}
                        </span>
                      ) : (
                        <span className="text-muted-2">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-muted">{r.review_note || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Loans */}
      {data.loans.length > 0 && (
        <div className="bg-panel border border-app rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-app flex items-center gap-2">
            <Landmark size={15} className="text-indigo-400" />
            <h2 className="text-sm font-black text-white">Loan / EMI Plan ({data.loans.length})</h2>
          </div>
          <div className="divide-y divide-app/60">
            {data.loans.map((l) => {
              const pays = data.loanPayments.filter((p) => p.loan_id === l.id);
              const schedule =
                l.status === "active"
                  ? monthSequence(
                      l.startMonth,
                      Math.min(24, Number.isFinite(l.installmentsLeft) ? l.installmentsLeft : 0)
                    )
                  : [];
              return (
                <div key={l.id} className="p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-black text-white">
                      Loan #{l.id} · Principal {inr(l.principal)}
                      <span className="text-muted font-medium"> · EMI {inr(l.emi)}/month</span>
                    </p>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${
                        l.closed
                          ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                          : "bg-indigo-500/15 text-indigo-300 border-indigo-500/30"
                      }`}
                    >
                      {l.closed ? "Closed" : "Active"}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted">
                    Start {l.startMonth} · Outstanding {inr(l.outstanding)} · Recovered{" "}
                    {inr(l.recovered)}
                    {!l.closed && Number.isFinite(l.installmentsLeft)
                      ? ` · ${l.installmentsLeft} EMI baki`
                      : ""}
                    {l.note ? ` · ${l.note}` : ""}
                  </p>
                  {pays.length > 0 && (
                    <p className="text-[11px] text-emerald-400">
                      Recorded:{" "}
                      {pays.map((p) => `${p.month} ${inr(p.amount)} (${p.method})`).join(" · ")}
                    </p>
                  )}
                  {schedule.length > 0 && (
                    <p className="text-[10px] text-muted-2">Agle mahine: {schedule.join(", ")}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Entry history */}
      <div className="bg-panel border border-app rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-app">
          <h2 className="text-sm font-black text-white">Advance / Payment History</h2>
        </div>
        {combinedEntries.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs font-bold text-muted-2">Koi entry nahi</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-panel-2">
                  {["Date", "Payment ID", "Type", "Note", "Amount", "Action"].map((h) => (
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
                {combinedEntries.map((e, i) => (
                  <tr key={e.id ?? i} className="border-t border-app/50">
                    <td className="px-3 py-2.5 text-xs text-muted">{fmtDate(e.date)}</td>
                    <td className="px-3 py-2.5 text-xs">
                      {e.id != null ? (
                        <span className="font-mono font-bold text-blue-300 bg-blue-500/10 border border-blue-500/25 rounded-md px-1.5 py-0.5 text-[11px]">
                          #{e.id}
                        </span>
                      ) : (
                        <span className="text-muted-2">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-xs font-bold text-app-2">{e.label}</td>
                    <td className="px-3 py-2.5 text-xs text-muted">{e.sub}</td>
                    <td className={`px-3 py-2.5 text-xs font-black ${e.tone}`}>{inr(e.amount)}</td>
                    <td className="px-3 py-2.5">
                      {e.id != null && data.mechanic.contact ? (
                        <button
                          onClick={() =>
                            openWhatsApp(
                              data.mechanic.contact as string,
                              staffAdvanceMessage({
                                name: data.mechanic.name,
                                amount: e.amount,
                                datePaid: e.date,
                                paymentId: e.id,
                                reason: e.sub,
                              })
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 bg-green-500/15 border border-green-500/30 rounded text-[10px] font-bold text-green-400 hover:bg-green-500/25 print:hidden"
                          title="Staff ko WhatsApp par bhejo"
                        >
                          <MessageCircle size={10} /> WhatsApp
                        </button>
                      ) : (
                        <span className="text-muted-2 text-xs print:hidden">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default function MyAdvancePage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-24">
          <Loader2 size={24} className="animate-spin text-blue-400" />
        </div>
      }
    >
      <MyAdvanceContent />
    </Suspense>
  );
}
