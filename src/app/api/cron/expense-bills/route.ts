import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/admin-supabase";
import { runExpenseBillReminders } from "@/lib/expense-bill-reminders";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * Vercel cron: recurring expense bills materialize + due/overdue push.
 *
 * Setup:
 *   Vercel env: CRON_SECRET=<random>
 *   vercel.json: /api/cron/expense-bills @ 08:00 IST
 *
 * Manual test (values print mat karo):
 *   curl -H "Authorization: Bearer $CRON_SECRET" https://<host>/api/cron/expense-bills
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET configured nahi hai — recurring reminders disabled." },
      { status: 503 }
    );
  }

  const provided = req.headers.get("authorization") || "";
  if (provided !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await runExpenseBillReminders(getAdminSupabase());
    return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logger.warn("expense bill cron failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Recurring expense cron failed." },
      { status: 500 }
    );
  }
}
