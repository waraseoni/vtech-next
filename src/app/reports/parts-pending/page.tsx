import PartsPendingReportClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchPartsPendingSeed } from "./partsPendingSeed";

export const metadata = {
  title: "Waiting for Parts Report - V-TECH",
};

export const dynamic = "force-dynamic";

export default async function PartsPendingReportPage() {
  // Koi server filter nahi — pehla paint server seed se, fail hone par client
  // apna purana fetch chalata hai.
  const seedPromise = fetchStaffSeedData("Parts pending report", (supabase) =>
    fetchPartsPendingSeed(supabase)
  );

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading report...</div>}
    >
      {(initial) => <PartsPendingReportClient initial={initial} />}
    </SeedStream>
  );
}
