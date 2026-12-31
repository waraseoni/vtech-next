/**
 * Staff advance / loan / EMI ledger — pure math (no I/O).
 * Plan: docs/plans/staff_advance_loan_emi_plan_2026-12-31.md
 *
 * IMPORTANT (design rule): salary report ka formula wahi hai —
 *   netBalance = earned (salary + commission) − paid (advance_payments)
 * netBalance < 0  → staff par advance outstanding (staff se lena hai)
 * netBalance > 0  → shop ne staff ko dena hai
 * EMI ek recovery plan + record hai; salary formula me alag deduction NAHI
 * hota (warna double count ho jayega). Loan ka "plan outstanding" aur ledger
 * ka "advance outstanding" dono dikhaye jaate hain; real lena-dena ledger wala hai.
 */

export type StaffAttendanceRow = { mechanic_id: number; curr_date: string; status: number };
export type StaffCommissionRow = {
  mechanic_id: number;
  mechanic_commission_amount: number | string;
};
export type StaffAdvanceRow = {
  id?: number;
  mechanic_id: number;
  amount: number | string;
  date_paid: string;
  reason?: string | null;
};
export type SalaryHistoryRow = {
  mechanic_id: number;
  salary: number | string;
  effective_date: string;
};

export type StaffLoanRow = {
  id: number;
  mechanic_id: number;
  principal_amount: number | string;
  emi_amount: number | string;
  start_month: string; // YYYY-MM
  status: string; // active | closed | cancelled
  note?: string | null;
  created_at?: string | null;
  closed_at?: string | null;
};

export type StaffLoanPaymentRow = {
  id?: number;
  loan_id: number;
  mechanic_id?: number;
  month: string; // YYYY-MM
  amount: number | string;
  method?: string | null;
  kind?: string | null; // emi | prepayment
  note?: string | null;
  created_at?: string | null;
};

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/** Effective-dated daily wage — latest history row with effective_date <= day. */
export function effectiveRate(
  history: SalaryHistoryRow[],
  mechanicId: number,
  dateStr: string,
  defaultRate: number
): number {
  let best: SalaryHistoryRow | null = null;
  for (const h of history) {
    if (h.mechanic_id !== mechanicId) continue;
    if (h.effective_date > dateStr) continue;
    if (!best || h.effective_date > best.effective_date) best = h;
  }
  return best ? Number(best.salary) || 0 : Number(defaultRate) || 0;
}

/** Salary + commission earned by one staff member (all-time rows passed in). */
export function staffEarned(input: {
  mechanicId: number;
  defaultRate: number;
  history: SalaryHistoryRow[];
  attendance: StaffAttendanceRow[];
  commissions: StaffCommissionRow[];
}): { salary: number; commission: number; total: number } {
  const { mechanicId, defaultRate, history, attendance, commissions } = input;
  let salary = 0;
  for (const a of attendance) {
    if (a.mechanic_id !== mechanicId) continue;
    if (a.status !== 1 && a.status !== 3) continue;
    const rate = effectiveRate(history, mechanicId, a.curr_date, defaultRate);
    salary += a.status === 1 ? rate : rate / 2;
  }
  let commission = 0;
  for (const c of commissions) {
    if (c.mechanic_id !== mechanicId) continue;
    commission += Number(c.mechanic_commission_amount) || 0;
  }
  salary = round2(salary);
  commission = round2(commission);
  return { salary, commission, total: round2(salary + commission) };
}

export type StaffBalance = {
  earnedSalary: number;
  commission: number;
  earnedTotal: number;
  paidTotal: number;
  /** earned − paid. + = shop ko dena hai, − = staff se lena hai. */
  netBalance: number;
  /** staff se lena hai (advance outstanding). */
  advanceOutstanding: number;
  /** shop ne staff ko dena hai. */
  payable: number;
  advanceCount: number;
};

/** Core staff position from salary ledger rows (all-time). */
export function computeStaffBalance(input: {
  mechanicId: number;
  defaultRate: number;
  history: SalaryHistoryRow[];
  attendance: StaffAttendanceRow[];
  commissions: StaffCommissionRow[];
  advances: StaffAdvanceRow[];
}): StaffBalance {
  const earned = staffEarned(input);
  let paid = 0;
  let advanceCount = 0;
  for (const a of input.advances) {
    if (a.mechanic_id !== input.mechanicId) continue;
    const amt = Number(a.amount) || 0;
    if (amt === 0) continue;
    paid += amt;
    advanceCount++;
  }
  paid = round2(paid);
  const netBalance = round2(earned.total - paid);
  return {
    earnedSalary: earned.salary,
    commission: earned.commission,
    earnedTotal: earned.total,
    paidTotal: paid,
    netBalance,
    advanceOutstanding: netBalance < 0 ? Math.abs(netBalance) : 0,
    payable: netBalance > 0 ? netBalance : 0,
    advanceCount,
  };
}

/** IST month key (YYYY-MM). */
export function monthKeyIST(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  return `${y}-${m}`;
}

/**
 * EMI suggestion: outstanding / months, capped at 25% of monthly wage.
 * 0% interest — ye staff welfare plan hai, lending business nahi.
 */
export function suggestEmi(
  outstanding: number,
  monthlySalary: number,
  months = 4
): { emi: number; months: number; cap: number; capped: boolean } {
  const out = round2(Math.max(0, outstanding));
  const m = Math.max(1, Math.trunc(months) || 1);
  const cap = monthlySalary > 0 ? round2(monthlySalary * 0.25) : 0;
  let emi = m > 0 ? round2(out / m) : out;
  let capped = false;
  if (cap > 0 && emi > cap) {
    emi = cap;
    capped = true;
  }
  if (emi > out) emi = out;
  if (out > 0 && emi < 1) emi = Math.min(1, out);
  return { emi: round2(emi), months: m, cap, capped };
}

export function loanPaid(loanId: number, payments: StaffLoanPaymentRow[]): number {
  let total = 0;
  for (const p of payments) {
    if (p.loan_id !== loanId) continue;
    total += Number(p.amount) || 0;
  }
  return round2(total);
}

/** Plan outstanding = principal − recorded EMI/recoveries (never negative). */
export function loanPlanOutstanding(loan: StaffLoanRow, payments: StaffLoanPaymentRow[]): number {
  const principal = round2(Number(loan.principal_amount) || 0);
  return Math.max(0, round2(principal - loanPaid(loan.id, payments)));
}

/**
 * Real outstanding = min(plan outstanding, ledger advance outstanding).
 * Ledger me earnings se jo auto-recovery hoti hai wo plan se pehle bhi ho sakti hai.
 */
export function loanEffectiveOutstanding(
  loan: StaffLoanRow,
  payments: StaffLoanPaymentRow[],
  advanceOutstanding: number
): number {
  return round2(
    Math.max(0, Math.min(loanPlanOutstanding(loan, payments), Math.max(0, advanceOutstanding)))
  );
}

export function installmentsLeft(outstanding: number, emi: number): number {
  const out = round2(Math.max(0, outstanding));
  const e = round2(Number(emi) || 0);
  if (out <= 0) return 0;
  if (e <= 0) return Infinity;
  return Math.ceil(out / e);
}

/** Is mahine ki EMI due (active loan, start_month <= month, is month koi entry nahi). */
export function emiDueThisMonth(
  loan: StaffLoanRow,
  payments: StaffLoanPaymentRow[],
  month: string,
  advanceOutstanding: number
): number {
  if (loan.status !== "active") return 0;
  if (loan.start_month > month) return 0;
  if (payments.some((p) => p.loan_id === loan.id && p.month === month)) return 0;
  const eff = loanEffectiveOutstanding(loan, payments, advanceOutstanding);
  if (eff <= 0) return 0;
  return round2(Math.min(Number(loan.emi_amount) || 0, eff));
}

export type StaffLoanView = {
  id: number;
  mechanicId: number;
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
};

/** View-model for UI (staff page, admin loans tab, salary payout modal). */
export function buildLoanViews(
  loans: StaffLoanRow[],
  payments: StaffLoanPaymentRow[],
  advanceOutstanding: number,
  month: string
): StaffLoanView[] {
  return loans.map((loan) => {
    const principal = round2(Number(loan.principal_amount) || 0);
    const paid = loanPaid(loan.id, payments);
    const planOutstanding = Math.max(0, round2(principal - paid));
    const outstanding = loanEffectiveOutstanding(loan, payments, advanceOutstanding);
    const closed =
      loan.status === "closed" ||
      loan.status === "cancelled" ||
      (loan.status === "active" && (planOutstanding <= 0 || outstanding <= 0));
    return {
      id: loan.id,
      mechanicId: loan.mechanic_id,
      principal,
      emi: round2(Number(loan.emi_amount) || 0),
      startMonth: loan.start_month,
      status: loan.status,
      note: loan.note ?? null,
      paid,
      recovered: round2(principal - outstanding),
      planOutstanding,
      outstanding,
      installmentsLeft: installmentsLeft(outstanding, Number(loan.emi_amount) || 0),
      emiDue: emiDueThisMonth(loan, payments, month, advanceOutstanding),
      closed,
    };
  });
}

/** Month list for EMI schedule preview (YYYY-MM, n months from start). */
export function monthSequence(startMonth: string, count: number): string[] {
  const m = /^(\d{4})-(\d{2})$/.exec(startMonth);
  if (!m) return [];
  let y = Number(m[1]);
  let mo = Number(m[2]);
  const out: string[] = [];
  for (let i = 0; i < Math.max(0, count); i++) {
    out.push(`${y}-${String(mo).padStart(2, "0")}`);
    mo++;
    if (mo > 12) {
      mo = 1;
      y++;
    }
  }
  return out;
}
