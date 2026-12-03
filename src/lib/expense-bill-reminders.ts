import type { SupabaseClient } from "@supabase/supabase-js";
import { todayIST } from "@/lib/dateUtils";
import {
  dateDiffDays,
  expenseMoney,
  reminderStageForBill,
  type ReminderStage,
} from "@/lib/expense-bills";
import { expenseBillPeriods, ensureExpenseBills } from "@/lib/server-expense-bills";
import { sendPushToUsers } from "@/lib/push-send";
import { logger } from "@/lib/logger";

type Sb = SupabaseClient;
type DbRow = Record<string, unknown>;

type ReminderBill = {
  id: number;
  title: string;
  period_key: string;
  due_date: string;
  expected_amount: number;
  stage: ReminderStage;
  reminder_pre_sent_at: string | null;
  reminder_due_sent_at: string | null;
  reminder_overdue_sent_at: string | null;
};

const STAGE_COLUMN: Record<ReminderStage, string> = {
  pre: "reminder_pre_sent_at",
  due: "reminder_due_sent_at",
  overdue: "reminder_overdue_sent_at",
};

function addDays(date: string, days: number): string {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  const ms = Date.UTC(y, m - 1, d) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Daily cron:
 * 1. current + next month ke bills materialize karo (idempotent)
 * 2. due/overdue pending bills ke liye admins/devs + granted staff ko ek
 *    consolidated push bhejo
 * 3. push send hone par stage timestamp stamp karo — duplicate nahi.
 *
 * Push configured na ho / koi subscription na ho to stamp nahi hota; next run
 * retry karega. In-app dashboard hamesha available hai.
 */
export async function runExpenseBillReminders(
  supabase: Sb,
  today: string = todayIST()
): Promise<{
  periods: string[];
  inserted: number;
  bills: number;
  recipients: number;
  sent: number;
  failed: number;
}> {
  const periods = expenseBillPeriods(today);
  const inserted = await ensureExpenseBills(supabase, periods);

  const { data, error } = await supabase
    .from("expense_bill_list")
    .select(
      "id, title, period_key, due_date, expected_amount, status, reminder_pre_sent_at, reminder_due_sent_at, reminder_overdue_sent_at"
    )
    .eq("status", "pending")
    .lte("due_date", addDays(today, 3))
    .order("due_date", { ascending: true })
    .limit(200);
  if (error) throw error;

  const reminders: ReminderBill[] = [];
  for (const row of (data as DbRow[] | null) ?? []) {
    const stage = reminderStageForBill(
      {
        status: "pending",
        due_date: String(row.due_date ?? "").slice(0, 10),
        reminder_pre_sent_at: row.reminder_pre_sent_at
          ? String(row.reminder_pre_sent_at)
          : null,
        reminder_due_sent_at: row.reminder_due_sent_at ? String(row.reminder_due_sent_at) : null,
        reminder_overdue_sent_at: row.reminder_overdue_sent_at
          ? String(row.reminder_overdue_sent_at)
          : null,
      },
      today
    );
    if (!stage) continue;
    reminders.push({
      id: num(row.id),
      title: String(row.title ?? ""),
      period_key: String(row.period_key ?? ""),
      due_date: String(row.due_date ?? "").slice(0, 10),
      expected_amount: num(row.expected_amount),
      stage,
      reminder_pre_sent_at: null,
      reminder_due_sent_at: null,
      reminder_overdue_sent_at: null,
    });
  }

  if (reminders.length === 0) {
    return {
      periods,
      inserted,
      bills: 0,
      recipients: 0,
      sent: 0,
      failed: 0,
    };
  }

  const recipients = await fetchReminderRecipients(supabase);
  if (recipients.length === 0) {
    return {
      periods,
      inserted,
      bills: reminders.length,
      recipients: 0,
      sent: 0,
      failed: 0,
    };
  }

  const total = reminders.reduce((sum, bill) => sum + bill.expected_amount, 0);
  const overdue = reminders.filter((bill) => bill.stage === "overdue").length;
  const next = reminders[0];
  const more = reminders.length > 1 ? ` +${reminders.length - 1} aur` : "";
  const when =
    next.stage === "overdue"
      ? `overdue (${Math.abs(dateDiffDays(today, next.due_date))} din)`
      : next.stage === "due"
        ? "aaj due"
        : `${dateDiffDays(today, next.due_date)} din me due`;

  const result = await sendPushToUsers(recipients, {
    title: overdue > 0 ? "Recurring expense overdue" : "Recurring expense due",
    body: `${next.title} ${expenseMoney(next.expected_amount)} ${when}${more}. Total pending ${expenseMoney(total)}.`,
    url: `/expenses?tab=recurring&period=${next.period_key}`,
    tag: `expense-bills-${today}`,
  });

  if (result.sent > 0) {
    const byStage = new Map<ReminderStage, number[]>();
    for (const bill of reminders) {
      const list = byStage.get(bill.stage) ?? [];
      list.push(bill.id);
      byStage.set(bill.stage, list);
    }
    await Promise.all(
      [...byStage.entries()].map(async ([stage, ids]) => {
        const { error: stampError } = await supabase
          .from("expense_bill_list")
          .update({ [STAGE_COLUMN[stage]]: new Date().toISOString() })
          .in("id", ids);
        if (stampError) {
          logger.warn(`expense reminder stamp failed (${stage}):`, stampError.message);
        }
      })
    );
  }

  return {
    periods,
    inserted,
    bills: reminders.length,
    recipients: recipients.length,
    sent: result.sent,
    failed: result.failed,
  };
}

async function fetchReminderRecipients(supabase: Sb): Promise<string[]> {
  const [adminsRes, accessRes] = await Promise.all([
    supabase.from("profiles").select("id").in("role", ["admin", "developer"]),
    supabase.from("expense_access_list").select("user_id"),
  ]);
  if (adminsRes.error) throw adminsRes.error;
  // Access table optional ho sakti hai? Nahi — migration ise banati hai.
  if (accessRes.error) throw accessRes.error;

  const ids = new Set<string>();
  for (const row of (adminsRes.data as DbRow[] | null) ?? []) ids.add(String(row.id));
  for (const row of (accessRes.data as DbRow[] | null) ?? []) {
    if (row.user_id) ids.add(String(row.user_id));
  }
  return [...ids];
}
