import { Tag } from "lucide-react";
import PageLoader from "@/components/PageLoader";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { ServerSeedProvider } from "@/app/components/ServerSeed";
import { fetchBoxLabelsSeed } from "../boxLabelsSeed";

// NAV PERF (audit, 29 Nov 2026): auth gate bahar, seed Suspense ke andar.
export const dynamic = "force-dynamic";

export default async function BoxLabelsLayout({ children }: { children: React.ReactNode }) {
  const seedPromise = fetchStaffSeedData("Inventory box labels", (supabase) =>
    fetchBoxLabelsSeed(supabase)
  );
  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<PageLoader icon={Tag} label="Loading box labels..." tone="purple" />}
    >
      {(seed) => (
        <ServerSeedProvider seedKey="inventory-box-labels" data={seed}>
          {children}
        </ServerSeedProvider>
      )}
    </SeedStream>
  );
}
