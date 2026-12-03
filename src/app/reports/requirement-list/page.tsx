import RequirementListClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchRequirementListSeed } from "./requirementListSeed";

export const metadata = {
  title: "Requirement List — V-TECH",
};

export const dynamic = "force-dynamic";

export default async function RequirementListReportPage() {
  // Page par URL filters nahi hain — poora default view server par seed hota hai.
  const seedPromise = fetchStaffSeedData("Requirement list report", (supabase) =>
    fetchRequirementListSeed(supabase)
  );

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading report...</div>}
    >
      {(initial) => <RequirementListClient initial={initial} />}
    </SeedStream>
  );
}
