import { describe, expect, it } from "vitest";
import {
  addPeriods,
  buildBillInsert,
  buildPeriodSummary,
  currentPeriodKey,
  dueDateForPeriod,
  isBillOverdue,
  isPeriodKey,
  reminderStageForBill,
  templateDueInPeriod,
  type ExpenseBill,
  type RecurringExpense,
} from "./expense-bills";

function template(overrides: Partial<RecurringExpense> = {}): RecurringExpense {
  return {
    id: 1,
    title: "Shop rent",
    category: "Rent",
    expected_amount: 10000,
    frequency: "monthly",
    due_day: 5,
    start_date: "2026-01-01",
    end_date: null,
    is_active: true,
    notes: null,
    ...overrides,
  };
}

type TestBill = ExpenseBill & {
  reminder_pre_sent_at?: string | null;
  reminder_due_sent_at?: string | null;
  reminder_overdue_sent_at?: string | null;
};

function bill(overrides: Partial<TestBill> = {}): TestBill {
  return {
    id: 1,
    recurring_id: 1,
    period_key: "2026-12",
    title: "Shop rent",
    category: "Rent",
    expected_amount: 10000,
    due_date: "2026-12-05",
    status: "pending",
    paid_amount: null,
    paid_on: null,
    paid_at: null,
    expense_id: null,
    skip_reason: null,
    notes: null,
    ...overrides,
  };
}

describe("period + due date math", () => {
  it("clamps due day 31 to the last day of short months", () => {
    expect(dueDateForPeriod("2026-02", 31)).toBe("2026-02-28");
    expect(dueDateForPeriod("2028-02", 31)).toBe("2028-02-29");
    expect(dueDateForPeriod("2026-04", 31)).toBe("2026-04-30");
    expect(dueDateForPeriod("2026-12", 31)).toBe("2026-12-31");
  });

  it("creates bills only on the frequency schedule", () => {
    const quarterly = template({ frequency: "quarterly", start_date: "2026-01-15" });
    expect(templateDueInPeriod(quarterly, "2026-01")).toBe(true);
    expect(templateDueInPeriod(quarterly, "2026-02")).toBe(false);
    expect(templateDueInPeriod(quarterly, "2026-04")).toBe(true);

    const yearly = template({ frequency: "yearly", start_date: "2026-03-01" });
    expect(templateDueInPeriod(yearly, "2026-03")).toBe(true);
    expect(templateDueInPeriod(yearly, "2027-03")).toBe(true);
    expect(templateDueInPeriod(yearly, "2027-02")).toBe(false);
  });

  it("respects start/end dates and inactive templates", () => {
    const limited = template({ start_date: "2026-02-01", end_date: "2026-04-30" });
    expect(templateDueInPeriod(limited, "2026-01")).toBe(false);
    expect(templateDueInPeriod(limited, "2026-03")).toBe(true);
    expect(templateDueInPeriod(limited, "2026-05")).toBe(false);
    expect(buildBillInsert(template({ is_active: false }), "2026-12")).toBeNull();
  });

  it("moves periods across year boundaries", () => {
    expect(addPeriods("2026-12", 1)).toBe("2027-01");
    expect(addPeriods("2026-01", -1)).toBe("2025-12");
    expect(currentPeriodKey("2026-12-03")).toBe("2026-12");
    expect(isPeriodKey("2026-13")).toBe(false);
  });
});

describe("reminder stages", () => {
  it("fires 3 days before, on due date and 3 days overdue once each", () => {
    expect(reminderStageForBill(bill({ due_date: "2026-12-08" }), "2026-12-05")).toBe("pre");
    expect(reminderStageForBill(bill({ due_date: "2026-12-05" }), "2026-12-05")).toBe("due");
    expect(reminderStageForBill(bill({ due_date: "2026-12-02" }), "2026-12-05")).toBe("overdue");

    expect(
      reminderStageForBill(
        bill({ due_date: "2026-12-08", reminder_pre_sent_at: "2026-12-05T08:00:00Z" }),
        "2026-12-05"
      )
    ).toBeNull();
    expect(
      reminderStageForBill(
        bill({ due_date: "2026-12-05", reminder_due_sent_at: "2026-12-05T08:00:00Z" }),
        "2026-12-05"
      )
    ).toBeNull();
    expect(
      reminderStageForBill(
        bill({ due_date: "2026-12-02", reminder_overdue_sent_at: "2026-12-05T08:00:00Z" }),
        "2026-12-05"
      )
    ).toBeNull();
  });

  it("skips paid/skipped bills and the 1-2 day overdue gap", () => {
    expect(reminderStageForBill(bill({ status: "paid" }), "2026-12-05")).toBeNull();
    expect(reminderStageForBill(bill({ status: "skipped" }), "2026-12-05")).toBeNull();
    expect(reminderStageForBill(bill({ due_date: "2026-12-04" }), "2026-12-05")).toBeNull();
  });
});

describe("period summary + overdue", () => {
  it("excludes skipped bills from expected total and counts overdue pending", () => {
    const summary = buildPeriodSummary(
      [
        bill({ id: 1, status: "paid", paid_amount: 9800, expected_amount: 10000 }),
        bill({ id: 2, status: "pending", expected_amount: 1200, due_date: "2026-12-01" }),
        bill({ id: 3, status: "pending", expected_amount: 800, due_date: "2026-12-20" }),
        bill({ id: 4, status: "skipped", expected_amount: 5000 }),
      ],
      "2026-12",
      false,
      "2026-12-10"
    );

    expect(summary.expected_total).toBe(12000);
    expect(summary.paid_total).toBe(9800);
    expect(summary.pending_total).toBe(2000);
    expect(summary.pending_count).toBe(2);
    expect(summary.overdue_count).toBe(1);
    expect(summary.paid_count).toBe(1);
    expect(summary.skipped_count).toBe(1);
  });

  it("marks only pending past-due bills as overdue", () => {
    expect(isBillOverdue(bill({ due_date: "2026-12-04" }), "2026-12-05")).toBe(true);
    expect(isBillOverdue(bill({ due_date: "2026-12-05" }), "2026-12-05")).toBe(false);
    expect(isBillOverdue(bill({ status: "paid", due_date: "2026-12-04" }), "2026-12-05")).toBe(
      false
    );
  });
});
