import SupplierPurchasesReportClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchSupplierPurchasesSeed } from "./supplierPurchasesSeed";

export const metadata = {
  title: "Supplier Purchases Report - V-TECH",
};

export const dynamic = "force-dynamic";

export default async function SupplierPurchasesReportPage() {
  // Default view (is mahine) server par seed hota hai — date filter badalne par
  // client apna purana fetch chalata hai.
  const seedPromise = fetchStaffSeedData("Supplier purchases report", (supabase) =>
    fetchSupplierPurchasesSeed(supabase)
  );

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading report...</div>}
    >
      {(initial) => <SupplierPurchasesReportClient initial={initial} />}
    </SeedStream>
  );
}
