import { Suspense } from "react";
import { getServerSupabase, requireStaffWithRole } from "@/lib/api-auth";
import { redirect } from "next/navigation";
import { fetchExpensesPageData } from "@/lib/server-expenses";
import {
  canManageExpenses,
  fetchExpenseBillsPayload,
  isExpenseAdminRole,
} from "@/lib/server-expense-bills";
import { currentPeriodKey } from "@/lib/expense-bills";
import { todayIST } from "@/lib/dateUtils";
import { logger } from "@/lib/logger";
import type { ExpenseBillsPayload } from "@/lib/expense-bills";
import ExpensesPageInner from "./components/ExpensesPageInner";

// G3 migration: server component page. Data ab server par render-time fetch hota
// hai (cookie+RLS server client — service-role NEVER), phir interactive UI ko
// props ke roop me ExpensesPageInner (client component) ko milta hai. Pehla
// document SSR HTML me hi aata hai — client par ab initial fetch/loading nahi.
export const dynamic = "force-dynamic";

export default async function ExpensesPage() {
  const session = await requireStaffWithRole();
  if (!session) redirect("/login");

  const supabase = await getServerSupabase();
  const canManage = await canManageExpenses(supabase, session.user.id, session.role);

  const [pageData, recurring] = await Promise.all([
    fetchExpensesPageData(),
    canManage
      ? fetchExpenseBillsPayload(supabase, {
          period: currentPeriodKey(todayIST()),
          userId: session.user.id,
          role: session.role,
        }).catch((error: unknown) => {
          // Migration abhi apply nahi hui ho tab bhi Pay Outs page chalta rahe.
          logger.warn("expenses: recurring payload load failed —", error);
          return null;
        })
      : Promise.resolve(null),
  ]);

  const { mechanics, staffPayments, shopExpenses, supplierMap } = pageData;
  const initialRecurring: ExpenseBillsPayload | null =
    recurring && recurring.can_manage ? recurring : null;

  return (
    <Suspense fallback={<div className="min-h-screen" />}>
      <ExpensesPageInner
        initialMechanics={mechanics}
        initialStaffPayments={staffPayments}
        initialShopExpenses={shopExpenses}
        initialSupplierMap={supplierMap}
        initialRecurring={initialRecurring}
        canManageExpenses={canManage}
        isExpenseAdmin={isExpenseAdminRole(session.role)}
      />
    </Suspense>
  );
}
