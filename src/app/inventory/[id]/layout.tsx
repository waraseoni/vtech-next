import { Package } from "lucide-react";
import PageLoader from "@/components/PageLoader";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { ServerSeedProvider } from "@/app/components/ServerSeed";
import { fetchInventoryDetailSeed } from "../inventoryDetailSeed";

// NAV PERF (audit, 29 Nov 2026): auth gate bahar, seed Suspense ke andar.
export const dynamic = "force-dynamic";

export default async function InventoryDetailLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const productId = Number(id);
  const seedPromise = Number.isFinite(productId)
    ? fetchStaffSeedData("Inventory detail", (supabase) =>
        fetchInventoryDetailSeed(supabase, productId)
      )
    : Promise.resolve(null);
  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<PageLoader icon={Package} label="Loading product..." tone="amber" />}
    >
      {(seed) => (
        <ServerSeedProvider seedKey="inventory-detail" data={seed}>
          {children}
        </ServerSeedProvider>
      )}
    </SeedStream>
  );
}
