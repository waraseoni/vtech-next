import YearlyReportClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchYearlySeed } from "./yearlySeed";

export const metadata = {
  title: "Monthly Profit/Loss Report — V-TECH",
};

export const dynamic = "force-dynamic";

export default async function YearlyReportPage() {
  // Default view = current year; year change par client apna fetch chalata hai.
  const seedPromise = fetchStaffSeedData("Yearly report", (supabase) => fetchYearlySeed(supabase));

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading report...</div>}
    >
      {(initial) => <YearlyReportClient initial={initial} />}
    </SeedStream>
  );
}
