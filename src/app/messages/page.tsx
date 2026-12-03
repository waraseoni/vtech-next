import { MessageSquare } from "lucide-react";
import MessagesClient from "./client";
import PageLoader from "@/components/PageLoader";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchMessagesSeed } from "./messagesSeed";

export const metadata = {
  title: "Messages",
};

export const dynamic = "force-dynamic";

export default async function MessagesPage() {
  // Conversation directory (profiles + presence + last messages) server par
  // seed hota hai; `?to=` wali chat history pehle jaise client fetch karta hai.
  // NAV PERF: auth gate bahar, seed promise Suspense ke andar.
  const seedPromise = fetchStaffSeedData("Messages", (supabase) => fetchMessagesSeed(supabase));

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<PageLoader icon={MessageSquare} label="Loading Messages" />}
    >
      {(initial) => <MessagesClient initial={initial} />}
    </SeedStream>
  );
}
