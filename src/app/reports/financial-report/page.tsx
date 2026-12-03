import FinancialReportClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchFinancialReportSeed } from "./financialReportSeed";

export const metadata = {
  title: "Workshop Financial Report — V-TECH",
};

export const dynamic = "force-dynamic";

export default async function FinancialReportPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const hasUrlFilter = !!params.from || !!params.to;

  // Sirf default view (current month) server par seed hota hai — URL filters par
  // client apna purana supabase fetch chalata hai.
  const seedPromise = hasUrlFilter
    ? Promise.resolve(null)
    : fetchStaffSeedData("Financial report", (supabase) => fetchFinancialReportSeed(supabase));

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading report...</div>}
    >
      {(initial) => <FinancialReportClient initial={initial} />}
    </SeedStream>
  );
}
