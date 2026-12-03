import StockValuationReportClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchStockValuationSeed } from "./stockValuationSeed";

export const metadata = {
  title: "Stock Valuation Report — V-TECH",
};

export const dynamic = "force-dynamic";

export default async function StockValuationReportPage() {
  // Koi filter nahi — poora report default view hai, isliye hamesha seed.
  const seedPromise = fetchStaffSeedData("Stock valuation report", (supabase) =>
    fetchStockValuationSeed(supabase)
  );

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading report...</div>}
    >
      {(initial) => <StockValuationReportClient initial={initial} />}
    </SeedStream>
  );
}
