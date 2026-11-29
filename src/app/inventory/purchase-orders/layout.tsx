import { ClipboardList } from "lucide-react";
import PageLoader from "@/components/PageLoader";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { ServerSeedProvider } from "@/app/components/ServerSeed";
import { fetchPurchaseOrdersSeed } from "../purchaseOrdersSeed";

// NAV PERF (audit, 29 Nov 2026): auth gate bahar, seed Suspense ke andar.
export const dynamic = "force-dynamic";

export default async function PurchaseOrdersLayout({ children }: { children: React.ReactNode }) {
  const seedPromise = fetchStaffSeedData("Inventory purchase orders", (supabase) =>
    fetchPurchaseOrdersSeed(supabase)
  );
  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<PageLoader icon={ClipboardList} label="Loading purchase orders..." tone="blue" />}
    >
      {(seed) => (
        <ServerSeedProvider seedKey="inventory-purchase-orders" data={seed}>
          {children}
        </ServerSeedProvider>
      )}
    </SeedStream>
  );
}
