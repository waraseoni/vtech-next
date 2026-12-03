import DueRemindersClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchDueRemindersSeed } from "./dueRemindersSeed";

export const metadata = {
  title: "Due Reminders — V-TECH",
};

export const dynamic = "force-dynamic";

export default async function DueRemindersReportPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; from?: string; to?: string }>;
}) {
  const params = await searchParams;

  // Default view (all dues, koi date filter nahi) server par seed hota hai —
  // URL filters ho to client apna purana fetch chalata hai.
  // NAV PERF: auth gate bahar, seed promise Suspense ke andar.
  const seedPromise =
    !params.status && !params.from && !params.to
      ? fetchStaffSeedData("Due reminders report", (supabase) => fetchDueRemindersSeed(supabase))
      : Promise.resolve(null);

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading report...</div>}
    >
      {(initial) => <DueRemindersClient initial={initial} />}
    </SeedStream>
  );
}
