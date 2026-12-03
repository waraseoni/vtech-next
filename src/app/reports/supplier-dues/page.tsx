import SupplierDuesReportClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchSupplierDuesSeed } from "./supplierDuesSeed";

export const metadata = {
  title: "Supplier Dues Report - V-TECH",
};

export const dynamic = "force-dynamic";

export default async function SupplierDuesReportPage() {
  // Poora report ek hi default view hai (koi server filter nahi) — pehla paint
  // server seed se, fail hone par client apna purana fetch chalata hai.
  const seedPromise = fetchStaffSeedData("Supplier dues report", (supabase) =>
    fetchSupplierDuesSeed(supabase)
  );

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading report...</div>}
    >
      {(initial) => <SupplierDuesReportClient initial={initial} />}
    </SeedStream>
  );
}
