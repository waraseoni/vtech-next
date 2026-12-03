import CustomSalesClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchCustomSalesSeed } from "./custom-salesSeed";

export const dynamic = "force-dynamic";

export default async function CustomSalesPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const { from, to } = await searchParams;
  // Sirf default range (this month) seed hoti hai — URL filters par client
  // apna purana supabase fetch chalata hai.
  const seedPromise =
    !from && !to
      ? fetchStaffSeedData("Custom sales report", (supabase) => fetchCustomSalesSeed(supabase))
      : Promise.resolve(null);

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading report...</div>}
    >
      {(initial) => <CustomSalesClient initial={initial} />}
    </SeedStream>
  );
}
