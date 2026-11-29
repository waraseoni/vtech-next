import { BookOpen } from "lucide-react";
import PageLoader from "@/components/PageLoader";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { ServerSeedProvider } from "@/app/components/ServerSeed";
import { fetchMechanicMonthLedgerSeed } from "../../mechanicMonthLedgerSeed";

// NAV PERF (audit, 29 Nov 2026): auth gate bahar, seed Suspense ke andar.
export const dynamic = "force-dynamic";

export default async function MechanicMonthLedgerLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const mechanicId = Number(id);
  const seedPromise = Number.isFinite(mechanicId)
    ? fetchStaffSeedData("Mechanic month ledger", (supabase) =>
        fetchMechanicMonthLedgerSeed(supabase, mechanicId)
      )
    : Promise.resolve(null);
  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<PageLoader icon={BookOpen} label="Loading ledger..." tone="blue" />}
    >
      {(seed) => (
        <ServerSeedProvider seedKey="mechanic-month-ledger" data={seed}>
          {children}
        </ServerSeedProvider>
      )}
    </SeedStream>
  );
}
