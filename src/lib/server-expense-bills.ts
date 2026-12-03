import type { SupabaseClient } from "@supabase/supabase-js";
import { todayIST } from "@/lib/dateUtils";
import { logger } from "@/lib/logger";
import {
  addPeriods,
  buildBillInsert,
  buildPeriodSummary,
  currentPeriodKey,
  isPeriodKey,
  type ExpenseAccessRow,
  type ExpenseBill,
  type ExpenseBillsPayload,
  type ExpenseBillsWidgetData,
  type ExpenseFrequency,
  type ExpenseMonthClose,
  type RecurringExpense,
} from "@/lib/expense-bills";

/**
 * Recurring expenses — server data layer.
 *
 * Page/API reads cookie+RLS server client se hote hain (service-role NEVER for
 * user-facing reads). Cron hi service-role use karta hai, kyunki wahan user
 * session nahi hota.
 */

type Sb = SupabaseClient;

type DbRow = Record<string, unknown>;

const TEMPLATE_COLUMNS =
  "id, title, category, expected_amount, frequency, due_day, start_date, end_date, is_active, notes";
const BILL_COLUMNS =
  "id, recurring_id, period_key, title, category, expected_amount, due_date, status, paid_amount, paid_on, paid_at, expense_id, skip_reason, notes";

const FREQUENCIES = new Set<ExpenseFrequency>(["monthly", "quarterly", "half_yearly", "yearly"]);

export function isExpenseAdminRole(role: string | null | undefined): boolean {
  return role === "admin" || role === "developer";
}

export function isExpenseFrequency(value: unknown): value is ExpenseFrequency {
  return typeof value === "string" && FREQUENCIES.has(value as ExpenseFrequency);
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function mapTemplate(row: DbRow): RecurringExpense {
  return {
    id: num(row.id),
    title: String(row.title ?? ""),
    category: String(row.category ?? ""),
    expected_amount: num(row.expected_amount),
    frequency: (isExpenseFrequency(row.frequency) ? row.frequency : "monthly") as ExpenseFrequency,
    due_day: num(row.due_day) || 1,
    start_date: String(row.start_date ?? "").slice(0, 10),
    end_date: row.end_date ? String(row.end_date).slice(0, 10) : null,
    is_active: row.is_active !== false,
    notes: row.notes == null ? null : String(row.notes),
  };
}

function mapBill(row: DbRow): ExpenseBill {
  return {
    id: num(row.id),
    recurring_id: num(row.recurring_id),
    period_key: String(row.period_key ?? ""),
    title: String(row.title ?? ""),
    category: String(row.category ?? ""),
    expected_amount: num(row.expected_amount),
    due_date: String(row.due_date ?? "").slice(0, 10),
    status:
      row.status === "paid" || row.status === "skipped"
        ? (row.status as "paid" | "skipped")
        : "pending",
    paid_amount: row.paid_amount == null ? null : num(row.paid_amount),
    paid_on: row.paid_on ? String(row.paid_on).slice(0, 10) : null,
    paid_at: row.paid_at ? String(row.paid_at) : null,
    expense_id: row.expense_id == null ? null : num(row.expense_id),
    skip_reason: row.skip_reason == null ? null : String(row.skip_reason),
    notes: row.notes == null ? null : String(row.notes),
  };
}

/** Admin/developer ya explicit staff grant. */
export async function canManageExpenses(
  supabase: Sb,
  userId: string,
  role: string | null | undefined
): Promise<boolean> {
  if (isExpenseAdminRole(role)) return true;
  const { data, error } = await supabase
    .from("expense_access_list")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return false;
  return !!data;
}

export async function fetchExpenseBillsPayload(
  supabase: Sb,
  opts: { period: string; userId: string; role: string | null | undefined }
): Promise<ExpenseBillsPayload> {
  const period = isPeriodKey(opts.period) ? opts.period : currentPeriodKey(todayIST());
  const isAdmin = isExpenseAdminRole(opts.role);

  const [templatesRes, billsRes, closeRes, categoriesRes] = await Promise.all([
    supabase
      .from("recurring_expense_list")
      .select(TEMPLATE_COLUMNS)
      .order("is_active", { ascending: false })
      .order("title", { ascending: true }),
    supabase
      .from("expense_bill_list")
      .select(BILL_COLUMNS)
      .eq("period_key", period)
      .order("due_date", { ascending: true }),
    supabase
      .from("expense_month_close_list")
      .select("period_key, closed_at, closed_by, notes")
      .eq("period_key", period)
      .maybeSingle(),
    supabase
      .from("expense_list")
      .select("category")
      .order("date_created", { ascending: false })
      .limit(300),
  ]);

  if (templatesRes.error) throw templatesRes.error;
  if (billsRes.error) throw billsRes.error;
  if (closeRes.error) throw closeRes.error;
  // Categories optional hain — expense_list read fail ho to panel na tute.
  if (categoriesRes.error) {
    logger.warn("expense categories read failed:", categoriesRes.error.message);
  }

  const templates = ((templatesRes.data as DbRow[] | null) ?? []).map(mapTemplate);
  const bills = ((billsRes.data as DbRow[] | null) ?? []).map(mapBill);
  const monthClose = closeRes.data
    ? ({
        period_key: String(closeRes.data.period_key),
        closed_at: String(closeRes.data.closed_at),
        closed_by: closeRes.data.closed_by ? String(closeRes.data.closed_by) : null,
        notes: closeRes.data.notes == null ? null : String(closeRes.data.notes),
      } satisfies ExpenseMonthClose)
    : null;

  const categoryMap = new Map<string, string>();
  for (const row of (categoriesRes.data as DbRow[] | null) ?? []) {
    const cat = String(row.category ?? "").trim();
    if (!cat) continue;
    const key = cat.toLowerCase();
    if (!categoryMap.has(key)) categoryMap.set(key, cat);
  }
  for (const template of templates) {
    const key = template.category.trim().toLowerCase();
    if (key && !categoryMap.has(key)) categoryMap.set(key, template.category.trim());
  }

  const canManage = await canManageExpenses(supabase, opts.userId, opts.role);
  let staffAccess: ExpenseAccessRow[] = [];
  if (isAdmin) {
    staffAccess = await fetchStaffAccessRows(supabase);
  }

  return {
    period,
    templates,
    bills,
    month_close: monthClose,
    summary: buildPeriodSummary(bills, period, !!monthClose),
    categories: [...categoryMap.values()].sort((a, b) => a.localeCompare(b)),
    staff_access: staffAccess,
    can_manage: canManage,
    is_admin: isAdmin,
  };
}

async function fetchStaffAccessRows(supabase: Sb): Promise<ExpenseAccessRow[]> {
  const [staffRes, accessRes] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name, email, role")
      .eq("role", "staff")
      .order("full_name", { ascending: true }),
    supabase.from("expense_access_list").select("user_id, granted_at"),
  ]);

  if (staffRes.error) throw staffRes.error;
  if (accessRes.error) throw accessRes.error;

  const access = new Map<string, string>();
  for (const row of (accessRes.data as DbRow[] | null) ?? []) {
    access.set(String(row.user_id), String(row.granted_at ?? ""));
  }

  return ((staffRes.data as DbRow[] | null) ?? []).map((row) => {
    const id = String(row.id);
    return {
      user_id: id,
      full_name: String(row.full_name ?? row.email ?? "Staff"),
      email: row.email == null ? null : String(row.email),
      role: String(row.role ?? "staff"),
      granted: access.has(id),
      granted_at: access.get(id) ?? "",
    };
  });
}

/**
 * Idempotent: active templates ke liye diye gaye periods ke bills insert karo.
 * `ignoreDuplicates` ki wajah se paid/skipped bill kabhi overwrite nahi hota.
 */
export async function ensureExpenseBills(supabase: Sb, periods: string[]): Promise<number> {
  const validPeriods = [...new Set(periods.filter(isPeriodKey))];
  if (validPeriods.length === 0) return 0;

  // Closed month me naya bill nahi banta — warna "closed" register ke andar
  // silently pending bill aa jayega. Naya bill chahiye to month reopen karo.
  const { data: closedRows, error: closeError } = await supabase
    .from("expense_month_close_list")
    .select("period_key")
    .in("period_key", validPeriods);
  if (closeError) throw closeError;
  const closed = new Set(
    ((closedRows as DbRow[] | null) ?? []).map((row) => String(row.period_key ?? ""))
  );
  const openPeriods = validPeriods.filter((period) => !closed.has(period));
  if (openPeriods.length === 0) return 0;

  const { data, error } = await supabase
    .from("recurring_expense_list")
    .select(TEMPLATE_COLUMNS)
    .eq("is_active", true);
  if (error) throw error;

  const templates = ((data as DbRow[] | null) ?? []).map(mapTemplate);
  const rows = templates.flatMap((template) =>
    openPeriods
      .map((period) => buildBillInsert(template, period))
      .filter((row): row is NonNullable<typeof row> => !!row)
  );
  if (rows.length === 0) return 0;

  const { data: inserted, error: insertError } = await supabase
    .from("expense_bill_list")
    .upsert(rows, {
      onConflict: "recurring_id,period_key",
      ignoreDuplicates: true,
    })
    .select("id");
  if (insertError) throw insertError;
  return ((inserted as DbRow[] | null) ?? []).length;
}

/** Template edit ke baad pending bills ka snapshot refresh karo. */
export async function syncPendingBillSnapshots(
  supabase: Sb,
  template: RecurringExpense,
  periods: string[]
): Promise<void> {
  if (!template.is_active) return;
  await Promise.all(
    periods.filter(isPeriodKey).map(async (period) => {
      const row = buildBillInsert(template, period);
      if (!row) return;
      const { error } = await supabase
        .from("expense_bill_list")
        .update({
          title: row.title,
          category: row.category,
          expected_amount: row.expected_amount,
          due_date: row.due_date,
        })
        .eq("recurring_id", template.id)
        .eq("period_key", period)
        .eq("status", "pending");
      if (error) throw error;
    })
  );
}

export type TemplateInput = {
  title: string;
  category: string;
  expected_amount: number;
  frequency: ExpenseFrequency;
  due_day: number;
  start_date: string;
  end_date: string | null;
  notes: string | null;
  is_active: boolean;
};

export function validateTemplateInput(input: unknown): TemplateInput {
  const raw = (input ?? {}) as Record<string, unknown>;
  const title = String(raw.title ?? "").trim();
  const category = String(raw.category ?? "").trim();
  const amount = Number(raw.expected_amount);
  const frequency = raw.frequency;
  const dueDay = Number(raw.due_day);
  const startDate = String(raw.start_date ?? "").slice(0, 10);
  const endDateRaw = raw.end_date == null ? "" : String(raw.end_date).slice(0, 10);

  if (!title) throw new Error("Title required hai.");
  if (category.length < 2) throw new Error("Category required hai.");
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Amount valid nahi hai.");
  if (!isExpenseFrequency(frequency)) throw new Error("Frequency valid nahi hai.");
  if (!Number.isFinite(dueDay) || dueDay < 1 || dueDay > 31)
    throw new Error("Due day 1–31 ke beech hona chahiye.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw new Error("Start date valid nahi hai.");
  if (endDateRaw && !/^\d{4}-\d{2}-\d{2}$/.test(endDateRaw))
    throw new Error("End date valid nahi hai.");
  if (endDateRaw && endDateRaw < startDate)
    throw new Error("End date start date se pehle nahi ho sakti.");

  return {
    title,
    category,
    expected_amount: Math.round(amount * 100) / 100,
    frequency: frequency as ExpenseFrequency,
    due_day: Math.round(dueDay),
    start_date: startDate,
    end_date: endDateRaw || null,
    notes: raw.notes ? String(raw.notes).trim() || null : null,
    is_active: raw.is_active !== false,
  };
}

export async function createRecurringExpense(
  supabase: Sb,
  input: TemplateInput,
  userId: string
): Promise<number> {
  const { data, error } = await supabase
    .from("recurring_expense_list")
    .insert({ ...input, created_by: userId, updated_by: userId })
    .select("id")
    .single();
  if (error) throw error;
  return num((data as DbRow | null)?.id);
}

export async function updateRecurringExpense(
  supabase: Sb,
  id: number,
  input: TemplateInput,
  userId: string
): Promise<void> {
  const { error } = await supabase
    .from("recurring_expense_list")
    .update({ ...input, updated_by: userId })
    .eq("id", id);
  if (error) throw error;
}

export async function markExpenseBillPaid(
  supabase: Sb,
  opts: { billId: number; amount: number; paidOn: string; remarks: string | null }
): Promise<number> {
  if (!Number.isFinite(opts.amount) || opts.amount <= 0) {
    throw new Error("Amount positive hona chahiye.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.paidOn)) {
    throw new Error("Payment date valid nahi hai.");
  }
  const { data, error } = await supabase.rpc("record_expense_bill_payment", {
    p_bill_id: opts.billId,
    p_amount: Math.round(opts.amount * 100) / 100,
    p_paid_on: opts.paidOn,
    p_remarks: opts.remarks?.trim() || null,
  });
  if (error) throw error;
  return num(data);
}

/** Closed month ke bills freeze hain — pehle admin month reopen kare. */
async function assertBillPeriodOpen(supabase: Sb, billId: number): Promise<void> {
  const { data, error } = await supabase
    .from("expense_bill_list")
    .select("period_key")
    .eq("id", billId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Bill nahi mila.");
  const period = String(data.period_key ?? "");
  const { data: closed, error: closeError } = await supabase
    .from("expense_month_close_list")
    .select("period_key")
    .eq("period_key", period)
    .maybeSingle();
  if (closeError) throw closeError;
  if (closed) throw new Error(`${period} closed hai — pehle month reopen karo.`);
}

export async function skipExpenseBill(supabase: Sb, billId: number, reason: string): Promise<void> {
  const trimmed = reason.trim();
  if (trimmed.length < 2) throw new Error("Skip reason required hai.");
  await assertBillPeriodOpen(supabase, billId);
  const { data, error } = await supabase
    .from("expense_bill_list")
    .update({
      status: "skipped",
      skip_reason: trimmed,
      paid_amount: null,
      paid_on: null,
      paid_at: null,
      paid_by: null,
    })
    .eq("id", billId)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Bill pending nahi mila (already resolved ho sakta hai).");
}

export async function reopenSkippedBill(supabase: Sb, billId: number): Promise<void> {
  await assertBillPeriodOpen(supabase, billId);
  const { data, error } = await supabase
    .from("expense_bill_list")
    .update({ status: "pending", skip_reason: null })
    .eq("id", billId)
    .eq("status", "skipped")
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Sirf skipped bill reopen ho sakta hai.");
}

export async function closeExpenseMonth(
  supabase: Sb,
  period: string,
  userId: string,
  notes: string | null
): Promise<void> {
  if (!isPeriodKey(period)) throw new Error("Period valid nahi hai.");
  const { count, error: countError } = await supabase
    .from("expense_bill_list")
    .select("id", { count: "exact", head: true })
    .eq("period_key", period)
    .eq("status", "pending");
  if (countError) throw countError;
  if ((count ?? 0) > 0) {
    throw new Error(
      `${count} pending bill${count === 1 ? "" : "s"} resolve karo, phir month close karo.`
    );
  }

  const { error } = await supabase.from("expense_month_close_list").upsert(
    {
      period_key: period,
      closed_by: userId,
      closed_at: new Date().toISOString(),
      notes: notes?.trim() || null,
    },
    { onConflict: "period_key" }
  );
  if (error) throw error;
}

export async function reopenExpenseMonth(supabase: Sb, period: string): Promise<void> {
  const { error } = await supabase
    .from("expense_month_close_list")
    .delete()
    .eq("period_key", period);
  if (error) throw error;
}

export async function grantExpenseAccess(
  supabase: Sb,
  userId: string,
  grantedBy: string
): Promise<void> {
  const { error } = await supabase
    .from("expense_access_list")
    .upsert({ user_id: userId, granted_by: grantedBy }, { onConflict: "user_id" });
  if (error) throw error;
}

export async function revokeExpenseAccess(supabase: Sb, userId: string): Promise<void> {
  const { error } = await supabase.from("expense_access_list").delete().eq("user_id", userId);
  if (error) throw error;
}

/** Dashboard strip — current aur purane pending bills. */
export async function fetchExpenseBillsWidget(
  supabase: Sb,
  today: string = todayIST()
): Promise<ExpenseBillsWidgetData> {
  const period = currentPeriodKey(today);
  const { data, error } = await supabase
    .from("expense_bill_list")
    .select("id, title, period_key, due_date, expected_amount")
    .eq("status", "pending")
    .lte("period_key", period)
    .order("due_date", { ascending: true });
  if (error) throw error;

  const rows = (data as DbRow[] | null) ?? [];
  return {
    period_key: period,
    pending_count: rows.length,
    pending_amount: rows.reduce((sum, row) => sum + num(row.expected_amount), 0),
    overdue_count: rows.filter((row) => String(row.due_date ?? "").slice(0, 10) < today).length,
    items: rows.slice(0, 3).map((row) => ({
      id: num(row.id),
      title: String(row.title ?? ""),
      period_key: String(row.period_key ?? ""),
      due_date: String(row.due_date ?? "").slice(0, 10),
      expected_amount: num(row.expected_amount),
    })),
  };
}

/** Cron ke liye next period helper (current + 1). */
export function expenseBillPeriods(today: string = todayIST()): string[] {
  const current = currentPeriodKey(today);
  return [current, addPeriods(current, 1)];
}
