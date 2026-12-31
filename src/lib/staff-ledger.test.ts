import { describe, it, expect } from "vitest";
import {
  effectiveRate,
  staffEarned,
  computeStaffBalance,
  suggestEmi,
  loanPlanOutstanding,
  loanEffectiveOutstanding,
  installmentsLeft,
  emiDueThisMonth,
  buildLoanViews,
  monthSequence,
  monthKeyIST,
  round2,
  type StaffLoanRow,
  type StaffLoanPaymentRow,
} from "./staff-ledger";

const loan = (over: Partial<StaffLoanRow> = {}): StaffLoanRow => ({
  id: 1,
  mechanic_id: 7,
  principal_amount: 20000,
  emi_amount: 5000,
  start_month: "2026-12",
  status: "active",
  ...over,
});

describe("effectiveRate", () => {
  const hist = [
    { mechanic_id: 7, salary: 500, effective_date: "2026-01-01" },
    { mechanic_id: 7, salary: 600, effective_date: "2026-11-01" },
  ];
  it("uses the latest effective rate on or before the day", () => {
    expect(effectiveRate(hist, 7, "2026-10-31", 400)).toBe(500);
    expect(effectiveRate(hist, 7, "2026-11-01", 400)).toBe(600);
  });
  it("falls back to default rate when no history", () => {
    expect(effectiveRate(hist, 8, "2026-11-01", 450)).toBe(450);
  });
});

describe("staffEarned", () => {
  it("counts full day = rate, half day = rate/2, ignores other statuses", () => {
    const e = staffEarned({
      mechanicId: 7,
      defaultRate: 400,
      history: [],
      attendance: [
        { mechanic_id: 7, curr_date: "2026-12-01", status: 1 },
        { mechanic_id: 7, curr_date: "2026-12-02", status: 3 },
        { mechanic_id: 7, curr_date: "2026-12-03", status: 0 },
        { mechanic_id: 9, curr_date: "2026-12-01", status: 1 },
      ],
      commissions: [
        { mechanic_id: 7, mechanic_commission_amount: "250.50" },
        { mechanic_id: 9, mechanic_commission_amount: 999 },
      ],
    });
    expect(e.salary).toBe(600);
    expect(e.commission).toBe(250.5);
    expect(e.total).toBe(850.5);
  });
});

describe("computeStaffBalance", () => {
  const base = {
    mechanicId: 7,
    defaultRate: 500,
    history: [],
    attendance: [{ mechanic_id: 7, curr_date: "2026-12-01", status: 1 }], // 500 earned
    commissions: [],
    advances: [{ mechanic_id: 7, amount: 2000, date_paid: "2026-11-20" }], // 2000 paid
  };
  it("negative net = advance outstanding (staff owes shop)", () => {
    const b = computeStaffBalance(base);
    expect(b.earnedTotal).toBe(500);
    expect(b.paidTotal).toBe(2000);
    expect(b.netBalance).toBe(-1500);
    expect(b.advanceOutstanding).toBe(1500);
    expect(b.payable).toBe(0);
    expect(b.advanceCount).toBe(1);
  });
  it("positive net = payable to staff", () => {
    const b = computeStaffBalance({
      ...base,
      advances: [{ mechanic_id: 7, amount: 200, date_paid: "2026-12-02" }],
    });
    expect(b.netBalance).toBe(300);
    expect(b.payable).toBe(300);
    expect(b.advanceOutstanding).toBe(0);
  });
  it("ignores other staff rows and zero-amount rows", () => {
    const b = computeStaffBalance({
      ...base,
      advances: [
        ...base.advances,
        { mechanic_id: 9, amount: 9999, date_paid: "2026-12-01" },
        { mechanic_id: 7, amount: 0, date_paid: "2026-12-01" },
      ],
    });
    expect(b.paidTotal).toBe(2000);
    expect(b.advanceCount).toBe(1);
  });
});

describe("suggestEmi", () => {
  it("divides outstanding by months when under the 25% wage cap", () => {
    const r = suggestEmi(20000, 30000, 4); // 5000 vs cap 7500
    expect(r.emi).toBe(5000);
    expect(r.capped).toBe(false);
  });
  it("caps at 25% of monthly salary", () => {
    const r = suggestEmi(20000, 10000, 4); // 5000 > cap 2500
    expect(r.emi).toBe(2500);
    expect(r.capped).toBe(true);
    expect(r.cap).toBe(2500);
  });
  it("never exceeds outstanding and handles zero", () => {
    expect(suggestEmi(0, 30000).emi).toBe(0);
    expect(suggestEmi(100, 0, 4).emi).toBe(25);
  });
});

describe("loan outstanding & EMI due", () => {
  const payments: StaffLoanPaymentRow[] = [
    { loan_id: 1, month: "2026-12", amount: 5000 },
    { loan_id: 2, month: "2026-12", amount: 9999 },
  ];
  it("plan outstanding = principal − recorded payments", () => {
    expect(loanPlanOutstanding(loan(), payments)).toBe(15000);
  });
  it("effective outstanding never exceeds ledger advance outstanding", () => {
    expect(loanEffectiveOutstanding(loan(), payments, 15000)).toBe(15000);
    expect(loanEffectiveOutstanding(loan(), payments, 12000)).toBe(12000);
    expect(loanEffectiveOutstanding(loan(), payments, 0)).toBe(0);
  });
  it("EMI due is 0 when this month already recorded", () => {
    expect(emiDueThisMonth(loan(), payments, "2026-12", 15000)).toBe(0);
  });
  it("EMI due is min(emi, effective outstanding) for an unpaid month", () => {
    expect(emiDueThisMonth(loan(), payments, "2027-01", 15000)).toBe(5000);
    expect(emiDueThisMonth(loan(), payments, "2027-01", 3000)).toBe(3000);
    expect(emiDueThisMonth(loan(), payments, "2027-01", 0)).toBe(0);
  });
  it("EMI due is 0 before start month and for non-active loans", () => {
    expect(emiDueThisMonth(loan(), [], "2026-11", 20000)).toBe(0);
    expect(emiDueThisMonth(loan({ status: "closed" }), [], "2027-01", 20000)).toBe(0);
  });
});

describe("installmentsLeft", () => {
  it("uses ceil and handles zero/invalid", () => {
    expect(installmentsLeft(15000, 5000)).toBe(3);
    expect(installmentsLeft(12000, 5000)).toBe(3);
    expect(installmentsLeft(0, 5000)).toBe(0);
    expect(installmentsLeft(100, 0)).toBe(Infinity);
  });
});

describe("buildLoanViews", () => {
  it("marks loan settled when ledger shows no advance outstanding", () => {
    const views = buildLoanViews([loan()], [], 0, "2027-01");
    expect(views[0].outstanding).toBe(0);
    expect(views[0].recovered).toBe(20000);
    expect(views[0].closed).toBe(true);
    expect(views[0].emiDue).toBe(0);
  });
  it("shows EMI due and remaining installments for active loan", () => {
    const views = buildLoanViews([loan()], [], 16000, "2027-01");
    expect(views[0].outstanding).toBe(16000);
    expect(views[0].emiDue).toBe(5000);
    expect(views[0].installmentsLeft).toBe(4);
    expect(views[0].closed).toBe(false);
  });
  it("keeps closed loans closed", () => {
    const views = buildLoanViews([loan({ status: "closed" })], [], 20000, "2027-01");
    expect(views[0].closed).toBe(true);
    expect(views[0].emiDue).toBe(0);
  });
});

describe("month helpers", () => {
  it("monthSequence rolls over years", () => {
    expect(monthSequence("2026-11", 4)).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(monthSequence("bad", 2)).toEqual([]);
  });
  it("monthKeyIST returns YYYY-MM", () => {
    expect(monthKeyIST(new Date("2026-12-31T20:00:00Z"))).toMatch(/^\d{4}-\d{2}$/);
  });
  it("round2", () => {
    expect(round2(10.005)).toBe(10.01);
    expect(round2(NaN)).toBe(0);
  });
});
