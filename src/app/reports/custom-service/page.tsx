import CustomServiceClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchCustomServiceSeed } from "./custom-serviceSeed";

export const dynamic = "force-dynamic";

export default async function CustomServicePage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const { from, to } = await searchParams;
  // Sirf default range (this month) seed hoti hai — URL filters par client
  // apna purana supabase fetch chalata hai.
  const seedPromise =
    !from && !to
      ? fetchStaffSeedData("Custom service report", (supabase) => fetchCustomServiceSeed(supabase))
      : Promise.resolve(null);

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading report...</div>}
    >
      {(initial) => <CustomServiceClient initial={initial} />}
    </SeedStream>
  );
}
