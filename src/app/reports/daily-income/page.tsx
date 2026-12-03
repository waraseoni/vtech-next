import DailyIncomeReportClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchDailyIncomeSeed } from "./dailyIncomeSeed";

export const metadata = {
  title: "Daily Income & Cash Flow Report — V-TECH",
};

export const dynamic = "force-dynamic";

export default async function DailyIncomeReportPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const hasUrlFilter = !!params.from || !!params.to;

  // Sirf default view (aaj) server par seed hota hai — URL filters par client
  // apna purana supabase fetch chalata hai.
  // NAV PERF: auth gate bahar, seed promise Suspense ke andar.
  const seedPromise = hasUrlFilter
    ? Promise.resolve(null)
    : fetchStaffSeedData("Daily income report", (supabase) => fetchDailyIncomeSeed(supabase));

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading report...</div>}
    >
      {(initial) => <DailyIncomeReportClient initial={initial} />}
    </SeedStream>
  );
}
