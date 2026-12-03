import { Suspense } from "react";
import { getServerSupabase, requireStaffWithRole, type ServerUser } from "@/lib/api-auth";
import { redirect } from "next/navigation";
import { fetchDashboardBatches, fetchDashboardProfile } from "@/lib/server-dashboard";
import {
  canManageExpenses,
  ensureExpenseBills,
  fetchExpenseBillsWidget,
} from "@/lib/server-expense-bills";
import { currentPeriodKey } from "@/lib/expense-bills";
import { todayIST } from "@/lib/dateUtils";
import { logger } from "@/lib/logger";
import DashboardBody from "./DashboardBody";
import { DashboardSkeleton } from "./DashboardSkeleton";

export const dynamic = "force-dynamic";

type SessionInfo = {
  user: ServerUser;
  role: string;
};

async function DashboardContent({ session }: { session: SessionInfo }) {
  const supabase = await getServerSupabase();
  const canManage = await canManageExpenses(supabase, session.user.id, session.role);
  const recurringPromise: Promise<Awaited<ReturnType<typeof fetchExpenseBillsWidget>> | null> =
    canManage
      ? (async () => {
          try {
            // Page-load ensure (idempotent) — cron chhoot jaye to bhi strip bhare.
            await ensureExpenseBills(supabase, [currentPeriodKey(todayIST())]);
            return await fetchExpenseBillsWidget(supabase);
          } catch (error) {
            // Migration/grants abhi missing ho to dashboard core chalta rahe.
            logger.warn("dashboard: recurring expenses widget failed —", error);
            return null;
          }
        })()
      : Promise.resolve(null);

  const [batches, profile, recurringExpenses] = await Promise.all([
    fetchDashboardBatches(),
    fetchDashboardProfile({
      userId: session.user.id,
      userRole: session.role,
      userFullName: (session.user.user_metadata?.full_name as string | undefined) ?? null,
      userEmail: session.user.email ?? null,
    }),
    recurringPromise,
  ]);

  return <DashboardBody initial={{ profile, ...batches, recurringExpenses }} />;
}

export default async function DashboardPage() {
  const session = await requireStaffWithRole();
  if (!session) redirect("/login");

  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <DashboardContent session={session} />
    </Suspense>
  );
}
