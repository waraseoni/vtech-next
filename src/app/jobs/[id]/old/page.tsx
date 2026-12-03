import { ClipboardList } from "lucide-react";
import JobsOldClient from "./client";
import PageLoader from "@/components/PageLoader";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchJobsOldEditSeed } from "../../old/jobsOldSeed";

export const dynamic = "force-dynamic";

// Edit route: masters + job row + uske services/products server par seed hote
// hain. Job na mile / seed fail ho to `initial` null — client apna fetchJob()
// chalata hai jo `/jobs` par redirect karta hai (purana behaviour).
export default async function JobsOldEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const numId = Number(id?.trim());

  const seedPromise =
    Number.isFinite(numId) && numId > 0
      ? fetchStaffSeedData("Jobs old edit", (supabase) => fetchJobsOldEditSeed(supabase, numId))
      : Promise.resolve(null);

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
