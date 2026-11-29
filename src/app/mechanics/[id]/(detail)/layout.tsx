import { User } from "lucide-react";
import PageLoader from "@/components/PageLoader";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { ServerSeedProvider } from "@/app/components/ServerSeed";
import { fetchMechanicDetailSeed } from "../../mechanicDetailSeed";

// NAV PERF (audit, 29 Nov 2026): auth gate bahar, seed Suspense ke andar.
export const dynamic = "force-dynamic";

export default async function MechanicDetailLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const mechanicId = Number(id);
  const seedPromise = Number.isFinite(mechanicId)
    ? fetchStaffSeedData("Mechanic detail", (supabase) =>
        fetchMechanicDetailSeed(supabase, mechanicId)
      )
    : Promise.resolve(null);
  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<PageLoader icon={User} label="Loading mechanic..." tone="purple" />}
    >
      {(seed) => (
        <ServerSeedProvider seedKey="mechanic-detail" data={seed}>
          {children}
        </ServerSeedProvider>
      )}
    </SeedStream>
  );
}
