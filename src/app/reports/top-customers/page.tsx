import TopCustomersClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchTopCustomersSeed } from "./topCustomersSeed";

export const metadata = {
  title: "Top Customers Report — V-TECH",
};

export const dynamic = "force-dynamic";

export default async function TopCustomersPage() {
  // Page ka koi URL filter nahi — default "All Time" view seed hota hai;
  // filter/month change par client apna fetch chalata hai.
  const seedPromise = fetchStaffSeedData("Top customers report", (supabase) =>
    fetchTopCustomersSeed(supabase)
  );

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading report...</div>}
    >
      {(initial) => <TopCustomersClient initial={initial} />}
    </SeedStream>
  );
}
