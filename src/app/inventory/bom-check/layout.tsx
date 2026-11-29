import { ListChecks } from "lucide-react";
import PageLoader from "@/components/PageLoader";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { ServerSeedProvider } from "@/app/components/ServerSeed";
import { fetchBomCheckSeed } from "../bomCheckSeed";

// NAV PERF (audit, 29 Nov 2026): auth gate bahar, seed Suspense ke andar.
export const dynamic = "force-dynamic";

export default async function BomCheckLayout({ children }: { children: React.ReactNode }) {
  const seedPromise = fetchStaffSeedData("Inventory BOM check", (supabase) =>
    fetchBomCheckSeed(supabase)
  );
  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<PageLoader icon={ListChecks} label="Loading BOM check..." tone="cyan" />}
    >
      {(seed) => (
        <ServerSeedProvider seedKey="inventory-bom-check" data={seed}>
          {children}
        </ServerSeedProvider>
      )}
    </SeedStream>
  );
}
