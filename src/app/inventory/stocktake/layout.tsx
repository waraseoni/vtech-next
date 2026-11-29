import { ClipboardCheck } from "lucide-react";
import PageLoader from "@/components/PageLoader";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { ServerSeedProvider } from "@/app/components/ServerSeed";
import { fetchStocktakeSeed } from "../stocktakeSeed";

// NAV PERF (audit, 29 Nov 2026): auth gate bahar, seed Suspense ke andar.
export const dynamic = "force-dynamic";

export default async function StocktakeLayout({ children }: { children: React.ReactNode }) {
  const seedPromise = fetchStaffSeedData("Inventory stocktake", (supabase) =>
    fetchStocktakeSeed(supabase)
  );
  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<PageLoader icon={ClipboardCheck} label="Loading stocktake..." tone="amber" />}
    >
      {(seed) => (
        <ServerSeedProvider seedKey="inventory-stocktake" data={seed}>
          {children}
        </ServerSeedProvider>
      )}
    </SeedStream>
  );
}
