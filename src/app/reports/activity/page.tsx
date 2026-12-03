import ActivityLogClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchActivitySeed } from "./activitySeed";

export const metadata = {
  title: "System Activity Log — V-TECH",
};

export const dynamic = "force-dynamic";

export default async function ActivityLogPage() {
  // Default view (All Modules, koi search nahi) seed hota hai; filter/search
  // par client apna refetch chalata hai.
  // NAV PERF: auth gate bahar, seed promise Suspense ke andar.
  const seedPromise = fetchStaffSeedData("Activity log", (supabase) => fetchActivitySeed(supabase));

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading report...</div>}
    >
      {(initial) => <ActivityLogClient initial={initial} />}
    </SeedStream>
  );
}
