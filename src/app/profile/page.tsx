import ProfileClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchProfileSeed } from "./profileSeed";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const seedPromise = fetchStaffSeedData("Profile", (supabase) => fetchProfileSeed(supabase));

  await requireStaffSeedAuth();
  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading...</div>}
    >
      {(initial) => <ProfileClient initial={initial} />}
    </SeedStream>
  );
}
