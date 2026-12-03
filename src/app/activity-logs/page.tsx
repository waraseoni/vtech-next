import ActivityLogsClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchActivityLogsSeed } from "./activityLogsSeed";

export const metadata = {
  title: "System Activity Logs — V-TECH",
};

export const dynamic = "force-dynamic";

export default async function ActivityLogsPage() {
  // Default view (All Modules, page 0, 25 rows) server par seed hota hai;
  // filter/search/page change par client apna fetch chalata hai.
  // NAV PERF: auth gate bahar, seed promise Suspense ke andar.
  const seedPromise = fetchStaffSeedData("Activity logs", (supabase) =>
    fetchActivityLogsSeed(supabase)
  );

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading...</div>}
    >
      {(initial) => <ActivityLogsClient initial={initial} />}
    </SeedStream>
  );
}
