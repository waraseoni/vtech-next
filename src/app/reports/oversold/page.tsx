import OversoldReportClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchOversoldSeed } from "./oversoldSeed";

export const metadata = {
  title: "Oversold Stock Report - V-TECH",
};

export const dynamic = "force-dynamic";

export default async function OversoldReportPage() {
  // Koi server filter nahi — pehla paint server seed se (read-only stock RPC),
  // fail hone par client apna purana fetch chalata hai.
  const seedPromise = fetchStaffSeedData("Oversold report", (supabase) =>
    fetchOversoldSeed(supabase)
  );

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading report...</div>}
    >
      {(initial) => <OversoldReportClient initial={initial} />}
    </SeedStream>
  );
}
