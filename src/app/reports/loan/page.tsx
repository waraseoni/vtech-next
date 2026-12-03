import LoanReportClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchLoanReportSeed } from "./loanSeed";

export const dynamic = "force-dynamic";

export default async function LoanReportPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const { month } = await searchParams;
  // Sirf default view (current month) seed hota hai — URL `?month=` par
  // client apna purana supabase fetch chalata hai.
  const seedPromise = !month
    ? fetchStaffSeedData("Loan report", (supabase) => fetchLoanReportSeed(supabase))
    : Promise.resolve(null);

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading report...</div>}
    >
      {(initial) => <LoanReportClient initial={initial} />}
    </SeedStream>
  );
}
