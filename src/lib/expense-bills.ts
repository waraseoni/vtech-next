/**
 * Recurring expense types + pure date helpers.
 *
 * Client-safe (no supabase / next imports) — API, server data layer aur UI
 * dono isi module ko use karte hain, taaki period/due-date math ek jagah rahe.
 */

export type ExpenseFrequency = "monthly" | "quarterly" | "half_yearly" | "yearly";
export type ExpenseBillStatus = "pending" | "paid" | "skipped";
export type ReminderStage = "pre" | "due" | "overdue";

export const EXPENSE_FREQUENCIES: ExpenseFrequency[] = [
  "monthly",
  "quarterly",
  "half_yearly",
  "yearly",
];

export const EXPENSE_FREQUENCY_LABELS: Record<ExpenseFrequency, string> = {
  monthly: "Monthly",
  quarterly: "Quarterly",
  half_yearly: "Half-yearly",
  yearly: "Yearly",
};

export const EXPENSE_BILL_STATUS_LABELS: Record<ExpenseBillStatus, string> = {
  pending: "Pending",
  paid: "Paid",
  skipped: "Skipped",
};

export type RecurringExpense = {
  id: number;
  title: string;
  category: string;
  expected_amount: number;
  frequency: ExpenseFrequency;
  due_day: number;
  start_date: string;
  end_date: string | null;
  is_active: boolean;
  notes: string | null;
};

export type ExpenseBill = {
  id: number;
  recurring_id: number;
  period_key: string;
  title: string;
  category: string;
  expected_amount: number;
  due_date: string;
  status: ExpenseBillStatus;
  paid_amount: number | null;
  paid_on: string | null;
  paid_at: string | null;
  expense_id: number | null;
  skip_reason: string | null;
  notes: string | null;
};

export type ExpenseMonthClose = {
  period_key: string;
  closed_at: string;
  closed_by: string | null;
  notes: string | null;
};

export type ExpenseAccessRow = {
  user_id: string;
  granted_at: string;
  full_name: string;
  email: string | null;
  role: string;
  granted: boolean;
};

export type ExpensePeriodSummary = {
  period_key: string;
  expected_total: number;
  paid_total: number;
  pending_total: number;
  pending_count: number;
  overdue_count: number;
  paid_count: number;
  skipped_count: number;
  is_closed: boolean;
};

export type ExpenseBillsWidgetItem = {
  id: number;
  title: string;
  period_key: string;
  due_date: string;
  expected_amount: number;
};

export type ExpenseBillsWidgetData = {
  period_key: string;
  pending_count: number;
  pending_amount: number;
  overdue_count: number;
  items: ExpenseBillsWidgetItem[];
};

export type ExpenseBillsPayload = {
  period: string;
  templates: RecurringExpense[];
  bills: ExpenseBill[];
  month_close: ExpenseMonthClose | null;
  summary: ExpensePeriodSummary;
  categories: string[];
  /** Admin/developer only — staff grant list. */
  staff_access: ExpenseAccessRow[];
  can_manage: boolean;
  is_admin: boolean;
};

const PERIOD_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isPeriodKey(value: unknown): value is string {
  return typeof value === "string" && PERIOD_RE.test(value);
}

/** `YYYY-MM-DD` / timestamp → `YYYY-MM`. */
export function periodKeyOf(value: string | Date): string {
  if (value instanceof Date) {
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, "0");
    return `${y}-${m}`;
  }
  return value.slice(0, 7);
}

export function currentPeriodKey(today: string): string {
  return periodKeyOf(today);
}

export function addPeriods(period: string, delta: number): string {
  if (!isPeriodKey(period)) throw new Error(`invalid period: ${period}`);
  const [y, m] = period.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Due day 31 → Feb me 28/29, April me 30. */
export function dueDateForPeriod(period: string, dueDay: number): string {
  if (!isPeriodKey(period)) throw new Error(`invalid period: ${period}`);
  const [y, m] = period.split("-").map(Number);
  const day = Math.min(Math.max(Math.round(dueDay) || 1, 1), daysInMonth(y, m));
  return `${period}-${String(day).padStart(2, "0")}`;
}

const FREQUENCY_MONTHS: Record<ExpenseFrequency, number> = {
  monthly: 1,
  quarterly: 3,
  half_yearly: 6,
  yearly: 12,
};

export function frequencyMonths(frequency: ExpenseFrequency): number {
  return FREQUENCY_MONTHS[frequency] ?? 1;
}

/** Template is period me due hai ya nahi (start/end + frequency). */
export function templateDueInPeriod(
  template: Pick<RecurringExpense, "start_date" | "end_date" | "frequency">,
  period: string
): boolean {
  if (!isPeriodKey(period)) return false;
  const start = periodKeyOf(template.start_date);
  const end = template.end_date ? periodKeyOf(template.end_date) : null;
  if (period < start) return false;
  if (end && period > end) return false;

  const [sy, sm] = start.split("-").map(Number);
  const [py, pm] = period.split("-").map(Number);
  const diff = (py - sy) * 12 + (pm - sm);
  if (diff < 0) return false;
  return diff % frequencyMonths(template.frequency) === 0;
}

export type BillInsert = {
  recurring_id: number;
  period_key: string;
  title: string;
  category: string;
  expected_amount: number;
  due_date: string;
};

export function buildBillInsert(
  template: RecurringExpense,
  period: string
): BillInsert | null {
  if (!template.is_active || !templateDueInPeriod(template, period)) return null;
  return {
    recurring_id: template.id,
    period_key: period,
    title: template.title,
    category: template.category,
    expected_amount: Number(template.expected_amount) || 0,
    due_date: dueDateForPeriod(period, template.due_day),
  };
}

/** Date-only difference: b - a (days). Timezone-independent. */
export function dateDiffDays(a: string, b: string): number {
  const parse = (v: string) => {
    const [y, m, d] = v.slice(0, 10).split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((parse(b) - parse(a)) / 86_400_000);
}

export function isBillOverdue(
  bill: Pick<ExpenseBill, "status" | "due_date">,
  today: string
): boolean {
  return bill.status === "pending" && dateDiffDays(today, bill.due_date) < 0;
}

/**
 * Cron reminder stage — duplicate push na ho isliye `reminder_*_sent_at`
 * callers check/stamp karte hain. Due se 3 din pehle, due date par, aur
 * 3 din overdue hone par.
 */
export function reminderStageForBill(
  bill: Pick<
    ExpenseBill,
    "status" | "due_date"
  > & {
    reminder_pre_sent_at?: string | null;
    reminder_due_sent_at?: string | null;
    reminder_overdue_sent_at?: string | null;
  },
  today: string
): ReminderStage | null {
  if (bill.status !== "pending") return null;
  const diff = dateDiffDays(today, bill.due_date.slice(0, 10));
  if (diff <= -3 && !bill.reminder_overdue_sent_at) return "overdue";
  if (diff === 0 && !bill.reminder_due_sent_at) return "due";
  if (diff >= 1 && diff <= 3 && !bill.reminder_pre_sent_at) return "pre";
  return null;
}

export function formatPeriodLabel(period: string): string {
  if (!isPeriodKey(period)) return period;
  const [y, m] = period.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

export function formatExpenseDate(value: string | null | undefined): string {
  if (!value) return "—";
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return value;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function expenseMoney(value: number | null | undefined): string {
  return (
    "₹" +
    Number(value || 0).toLocaleString("en-IN", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    })
  );
}

export function buildPeriodSummary(
  bills: ExpenseBill[],
  period: string,
  isClosed: boolean,
  today: string = todayForOverdue()
): ExpensePeriodSummary {
  let expected = 0;
  let paid = 0;
  let pending = 0;
  let pendingCount = 0;
  let overdueCount = 0;
  let paidCount = 0;
  let skippedCount = 0;

  for (const bill of bills) {
    const expectedAmount = Number(bill.expected_amount) || 0;
    if (bill.status === "paid") {
      paid += Number(bill.paid_amount) || 0;
      paidCount += 1;
      expected += expectedAmount;
    } else if (bill.status === "skipped") {
      skippedCount += 1;
    } else {
      expected += expectedAmount;
      pending += expectedAmount;
      pendingCount += 1;
      if (bill.due_date.slice(0, 10) < today.slice(0, 10)) overdueCount += 1;
    }
  }

  return {
    period_key: period,
    expected_total: expected,
    paid_total: paid,
    pending_total: pending,
    pending_count: pendingCount,
    overdue_count: overdueCount,
    paid_count: paidCount,
    skipped_count: skippedCount,
    is_closed: isClosed,
  };
}

/** UI-only helper — actual comparison server par IST date se hota hai. */
function todayForOverdue(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
