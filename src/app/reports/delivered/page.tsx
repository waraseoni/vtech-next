import DeliveredReportClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchDeliveredSeed } from "./deliveredSeed";

export const metadata = {
  title: "Delivered Items Report - V-TECH",
};

export const dynamic = "force-dynamic";

export default async function DeliveredReportPage({
  searchParams,
}: {
  searchParams: Promise<{ from_date?: string; to_date?: string; client_id?: string }>;
}) {
  const { from_date, to_date, client_id } = await searchParams;
  // Sirf default view (aaj, all clients) seed hota hai — URL filters par
  // client apna fetch chalata hai.
  // NAV PERF: auth gate bahar, seed promise Suspense ke andar.
  const seedPromise =
    !from_date && !to_date && !client_id
      ? fetchStaffSeedData("Delivered report", (supabase) => fetchDeliveredSeed(supabase))
      : Promise.resolve(null);

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading report...</div>}
    >
      {(initial) => (
        <DeliveredReportClient
          fromDate={from_date}
          toDate={to_date}
          clientId={client_id}
          initial={initial}
        />
      )}
    </SeedStream>
  );
}
