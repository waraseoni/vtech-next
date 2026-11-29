import { Percent } from "lucide-react";
import PageLoader from "@/components/PageLoader";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { ServerSeedProvider } from "@/app/components/ServerSeed";
import { fetchCommissionSeed } from "../commissionSeed";

// NAV PERF (audit, 29 Nov 2026): auth gate bahar, seed Suspense ke andar.
export const dynamic = "force-dynamic";

export default async function CommissionLayout({ children }: { children: React.ReactNode }) {
  const seedPromise = fetchStaffSeedData("Mechanics commission", (supabase) =>
    fetchCommissionSeed(supabase)
  );
  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<PageLoader icon={Percent} label="Loading commission..." tone="purple" />}
    >
      {(seed) => (
        <ServerSeedProvider seedKey="mechanic-commission" data={seed}>
          {children}
        </ServerSeedProvider>
      )}
    </SeedStream>
  );
}
