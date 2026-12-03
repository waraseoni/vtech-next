import { ClipboardList } from "lucide-react";
import JobsOldClient from "./client";
import PageLoader from "@/components/PageLoader";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchJobsOldMasters } from "./jobsOldSeed";

export const dynamic = "force-dynamic";

// Master lists (clients/mechanics/services/products) pehle mount par 4 queries
// se aate the — ab server par ek wave me. Seed fail ho to client apna purana
// fetchMaster() chalata hai.
export default async function JobsOldPage() {
  const seedPromise = fetchStaffSeedData("Jobs old entry", (supabase) =>
    fetchJobsOldMasters(supabase)
  );

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<PageLoader icon={ClipboardList} label="Loading Job Entry..." tone="blue" />}
    >
      {(initial) => <JobsOldClient initial={initial} />}
    </SeedStream>
  );
}
