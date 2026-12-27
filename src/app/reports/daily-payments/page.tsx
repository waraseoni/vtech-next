import { redirect } from "next/navigation";
import { getServerSupabase, requireStaffWithRole } from "@/lib/api-auth";
import { fetchDailyPayments, type DailyPaymentsResult } from "@/lib/daily-payments-data";
import { todayIST } from "@/lib/dateUtils";
import { logger } from "@/lib/logger";
import DailyPaymentsBody from "./DailyPaymentsBody";

export const metadata = {
  title: "Daily Payments Report — V-TECH",
};

export const dynamic = "force-dynamic";

export default async function DailyPaymentsPage() {
  const session = await requireStaffWithRole();
  if (!session) redirect("/login");

  const date = todayIST();
  let initialData: DailyPaymentsResult | null = null;

  try {
    const supabase = await getServerSupabase();
    initialData = await fetchDailyPayments(supabase, date);
  } catch (err) {
    logger.error("Daily payments page data error:", err);
  }

  return <DailyPaymentsBody initialDate={date} initialData={initialData} />;
}
