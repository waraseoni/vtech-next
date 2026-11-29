import { MapPin } from "lucide-react";
import PageLoader from "@/components/PageLoader";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { ServerSeedProvider } from "@/app/components/ServerSeed";
import { fetchLocateSeed } from "../locateSeed";

// NAV PERF (audit, 29 Nov 2026): auth gate bahar, seed Suspense ke andar.
export const dynamic = "force-dynamic";

export default async function LocateLayout({ children }: { children: React.ReactNode }) {
  const seedPromise = fetchStaffSeedData("Inventory locate", (supabase) =>
    fetchLocateSeed(supabase)
  );
  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<PageLoader icon={MapPin} label="Loading locations..." tone="emerald" />}
    >
      {(seed) => (
        <ServerSeedProvider seedKey="inventory-locate" data={seed}>
          {children}
        </ServerSeedProvider>
      )}
    </SeedStream>
  );
}
