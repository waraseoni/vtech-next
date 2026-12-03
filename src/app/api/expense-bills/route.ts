import { NextResponse } from "next/server";
import {
  enforceApiGeoGate,
  getServerSupabase,
  requireStaffWithRole,
  UNAUTHORIZED,
} from "@/lib/api-auth";
import { todayIST } from "@/lib/dateUtils";
import {
  addPeriods,
  currentPeriodKey,
  isPeriodKey,
  type ExpenseBillsPayload,
} from "@/lib/expense-bills";
import {
  canManageExpenses,
  closeExpenseMonth,
  createRecurringExpense,
  ensureExpenseBills,
  fetchExpenseBillsPayload,
  grantExpenseAccess,
  isExpenseAdminRole,
  markExpenseBillPaid,
  reopenExpenseMonth,
  reopenSkippedBill,
  revokeExpenseAccess,
  skipExpenseBill,
  syncPendingBillSnapshots,
  updateRecurringExpense,
  validateTemplateInput,
} from "@/lib/server-expense-bills";

export const dynamic = "force-dynamic";

type Session = { userId: string; role: string };

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

async function resolveManager(
  req: Request,
  opts: { mutating: boolean }
): Promise<
  | { session: Session; supabase: Awaited<ReturnType<typeof getServerSupabase>> }
  | { error: NextResponse }
> {
  const auth = await requireStaffWithRole();
  if (!auth) return { error: UNAUTHORIZED() };

  const supabase = await getServerSupabase();
  const allowed = await canManageExpenses(supabase, auth.user.id, auth.role);
  if (!allowed) {
    return {
      error: jsonError("Recurring expenses manage karne ki permission nahi hai.", 403),
    };
  }

  if (opts.mutating) {
    const geoGate = await enforceApiGeoGate(req, auth.role, auth.user.id);
    if (geoGate) return { error: geoGate };
  }

  return { session: { userId: auth.user.id, role: auth.role }, supabase };
}

export async function GET(req: Request) {
  const resolved = await resolveManager(req, { mutating: false });
  if ("error" in resolved) return resolved.error;

  const periodParam = new URL(req.url).searchParams.get("period") || "";
  const period = isPeriodKey(periodParam) ? periodParam : currentPeriodKey(todayIST());

  try {
    // Month navigation par selected period ke missing bills materialize karo.
    // Idempotent hai; closed month aur inactive templates skip hote hain.
    await ensureExpenseBills(resolved.supabase, [period]);
    const payload = await fetchExpenseBillsPayload(resolved.supabase, {
      period,
      userId: resolved.session.userId,
      role: resolved.session.role,
    });
    return NextResponse.json(
      { ok: true, data: payload },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return jsonError(
      error instanceof Error ? error.message : "Recurring expense data load nahi hua.",
      500
    );
  }
}

export async function POST(req: Request) {
  const resolved = await resolveManager(req, { mutating: true });
  if ("error" in resolved) return resolved.error;

  const { session, supabase } = resolved;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.action !== "string") {
    return jsonError("Action required hai.");
  }

  const action = body.action;
  const period = isPeriodKey(body.period) ? body.period : currentPeriodKey(todayIST());
  const isAdmin = isExpenseAdminRole(session.role);

  try {
    switch (action) {
      case "ensure": {
        const periods = [period, addPeriods(period, 1)];
        await ensureExpenseBills(supabase, periods);
        break;
      }

      case "save-template": {
        const input = validateTemplateInput(body.template);
        const rawId = Number(body.id);
        let id = Number.isFinite(rawId) && rawId > 0 ? rawId : 0;

        if (id) {
          await updateRecurringExpense(supabase, id, input, session.userId);
        } else {
          id = await createRecurringExpense(supabase, input, session.userId);
        }

        const periods = [period, addPeriods(period, 1)];
        await ensureExpenseBills(supabase, periods);
        await syncPendingBillSnapshots(supabase, { id, ...input }, periods);
        break;
      }

      case "archive-template": {
        const id = positiveInt(body.id);
        const { error } = await supabase
          .from("recurring_expense_list")
          .update({ is_active: false, updated_by: session.userId })
          .eq("id", id);
        if (error) throw error;
        break;
      }

      case "restore-template": {
        const id = positiveInt(body.id);
        const { error } = await supabase
          .from("recurring_expense_list")
          .update({ is_active: true, updated_by: session.userId })
          .eq("id", id);
        if (error) throw error;
        break;
      }

      case "pay": {
        await markExpenseBillPaid(supabase, {
          billId: positiveInt(body.billId),
          amount: Number(body.amount),
          paidOn: String(body.paidOn ?? "").slice(0, 10),
          remarks: body.remarks == null ? null : String(body.remarks),
        });
        break;
      }

      case "skip": {
        await skipExpenseBill(supabase, positiveInt(body.billId), String(body.reason ?? ""));
        break;
      }

      case "reopen-bill": {
        await reopenSkippedBill(supabase, positiveInt(body.billId));
        break;
      }

      case "close-month": {
        if (!isAdmin) return jsonError("Month close sirf admin/developer kar sakta hai.", 403);
        await closeExpenseMonth(
          supabase,
          period,
          session.userId,
          body.notes == null ? null : String(body.notes)
        );
        break;
      }

      case "reopen-month": {
        if (!isAdmin) return jsonError("Month reopen sirf admin/developer kar sakta hai.", 403);
        await reopenExpenseMonth(supabase, period);
        break;
      }

      case "grant-access": {
        if (!isAdmin) return jsonError("Staff access sirf admin/developer de sakta hai.", 403);
        const userId = String(body.userId ?? "");
        if (!isUuid(userId)) return jsonError("Valid staff user chuno.");
        const { data: profile, error } = await supabase
          .from("profiles")
          .select("id, role")
          .eq("id", userId)
          .maybeSingle();
        if (error) throw error;
        if (!profile || profile.role !== "staff") {
          return jsonError("Sirf staff role ko access diya ja sakta hai.");
        }
        await grantExpenseAccess(supabase, userId, session.userId);
        break;
      }

      case "revoke-access": {
        if (!isAdmin) return jsonError("Staff access sirf admin/developer hata sakta hai.", 403);
        const userId = String(body.userId ?? "");
        if (!isUuid(userId)) return jsonError("Valid staff user chuno.");
        await revokeExpenseAccess(supabase, userId);
        break;
      }

      default:
        return jsonError(`Unknown action: ${action}`);
    }

    const payload: ExpenseBillsPayload = await fetchExpenseBillsPayload(supabase, {
      period,
      userId: session.userId,
      role: session.role,
    });
    return NextResponse.json(
      { ok: true, data: payload },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Recurring expense action fail ho gaya.";
    const status = /permission denied/i.test(message) ? 403 : 400;
    return jsonError(message, status);
  }
}

function positiveInt(value: unknown): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Error("Valid id required hai.");
  return n;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
